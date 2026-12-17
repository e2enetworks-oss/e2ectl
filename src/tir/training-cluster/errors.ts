// Training cluster failures: the API texts worth a clearer message, and the
// errors the service raises itself. Internal texts (model names, chart
// versions, node names, infrastructure replies) are replaced, never shown.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  formatTirCommand,
  isOutcomeUnknown,
  rebuildError,
  tirApiText
} from '../api.js';
import { statusLabel } from './normalizers.js';

export interface TrainingErrorContext {
  id?: number;
  location: string;
  name?: string;
  projectId: string;
}

interface Rule {
  build(error: AppError, context: TrainingErrorContext): AppError;
  // The API text is internal (a model name, chart or infrastructure
  // detail): drop it from the details too.
  internal?: boolean;
  pattern: RegExp;
}

export function tcCommand(argumentsText: string): string {
  return `\`${formatTirCommand(`training-cluster ${argumentsText}`)}\``;
}

const CHECK_BEFORE_RETRY = (context: TrainingErrorContext): string =>
  `Check ${tcCommand(`get ${context.id ?? '<id>'}`)} and ${tcCommand(`node list ${context.id ?? '<id>'}`)} before you retry.`;

// First match wins. The API text is read from errors (and the message, for
// replies that carry it there).
const RULES: Rule[] = [
  {
    build: (error, context) => notFoundError(error, context),
    pattern: /Cluster does not exist/i
  },
  {
    build: (error, context) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_NAME_TAKEN',
        message: `A training cluster named ${context.name ?? ''} already exists in this project. It may be in another location, or a failed or terminated cluster.`,
        suggestion: `Delete it (${tcCommand('delete <id>')}) or choose another name.`
      }),
    internal: true,
    pattern: /with the same name already exists/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_UNAVAILABLE',
        message: 'Training clusters cannot be created here right now.',
        suggestion: 'Try later or contact support.'
      }),
    internal: true,
    pattern: /"chart_version"/
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_RETIRED_VERSION',
        message:
          'This cluster runs a Slurm version that no longer accepts changes.',
        suggestion: 'Terminate it and create a new one.'
      }),
    internal: true,
    pattern: /is no longer supported|cannot render against operator/i
  },
  {
    build: (error, context) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_UNAVAILABLE',
        message: `Training clusters cannot be changed in ${context.location} right now.`,
        suggestion: 'Try later or contact support.'
      }),
    internal: true,
    pattern: /No active Slurm configuration|in admin\b/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_CREATE_FAILED',
        message:
          'TIR could not reserve the nodes, so the cluster was not created and nothing is billed. A failed record with this name was left behind and keeps the name.',
        suggestion: `Delete it (find its id with ${tcCommand('list')}, then ${tcCommand('delete <id>')}) or use another name.`
      }),
    pattern: /Cluster creation failed/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_NO_CAPACITY',
        message: 'Not enough free nodes for this request right now.',
        suggestion: `Ask for fewer nodes or another plan (${tcCommand('plan list')}).`
      }),
    pattern: /Inventory not available|Cluster SKUs not found/i
  },
  // Before the plan rule: a credit refusal can arrive under the plan field.
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_INSUFFICIENT_CREDIT',
        suggestion: 'Add credits in the TIR console, then retry.'
      }),
    pattern: /Insufficient Credits/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_PLAN_UNAVAILABLE',
        message: 'That plan is not available for this training cluster here.',
        suggestion: `Run ${tcCommand('plan list')}.`
      }),
    pattern: /sku_item_price_id|sku_id is either|Cluster plan not available/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_IMAGE_UNAVAILABLE',
        message: 'That image version is not available.',
        suggestion: `Run ${tcCommand('image list')}.`
      }),
    pattern: /image_version_id. missing or invalid/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_BUSY',
        suggestion: 'Retry in a minute.'
      }),
    pattern: /VPC IP Attach is currently in progress/i
  },
  {
    build: (error, context) =>
      rebuildError(error, {
        code: 'TIR_WRITE_UNCERTAIN',
        message:
          'TIR could not apply the Slurm configuration, and restoring the previous one also failed. Support has been told.',
        suggestion: `Check ${tcCommand(`slurm-config get ${context.id ?? '<id>'}`)} before you retry.`
      }),
    pattern: /restoring the previous one also failed/i
  },
  {
    build: (error, context) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_LAST_IP',
        message: `Training cluster ${context.id ?? ''} needs at least one public IP.`,
        suggestion: `Attach another reserved IP first with ${tcCommand(`reserved-ip attach ${context.id ?? '<id>'} --reserved-ip-id <id>`)}.`
      }),
    pattern: /At least one IP \(reserved or floating\)/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_ALERT_UNUSABLE',
        message:
          'That alert is not a training cluster alert in this project and location.',
        suggestion: `Run \`${formatTirCommand('alert list --resource-type training-cluster')}\`.`
      }),
    pattern: /Alert is invalid for this training cluster/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_ALERT_UNUSABLE',
        message: 'A GPU alert can be attached only to a GPU training cluster.',
        suggestion: 'Choose an alert on another metric.'
      }),
    pattern: /GPU metrics can only be attached to GPU training clusters/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_LOGS_UNAVAILABLE',
        message: "TIR could not read the cluster's logs right now.",
        suggestion: 'Retry in a minute.'
      }),
    pattern: /Failed to fetch (cluster pods|pod logs)/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_METRICS_UNAVAILABLE',
        message: "TIR could not read the cluster's GPU metrics right now.",
        suggestion: 'Retry in a minute.'
      }),
    pattern: /Failed to retrieve GPU monitoring data/i
  },
  {
    build: (error, context) =>
      rebuildError(error, {
        code: 'TIR_NOT_FOUND',
        message: `Training cluster ${context.id ?? ''} reports no nodes yet.`,
        suggestion: `Check ${tcCommand(`node list ${context.id ?? '<id>'}`)}.`
      }),
    pattern: /No nodes found for this cluster/i
  },
  {
    build: (error, context) =>
      rebuildError(error, {
        code: 'TIR_WRITE_UNCERTAIN',
        message: 'TIR could not apply the change. It may be partly applied.',
        suggestion: CHECK_BEFORE_RETRY(context)
      }),
    pattern:
      /Failed to update cluster on infrastructure|Node labelling failure/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE',
        message: "The cluster's scheduler did not answer.",
        suggestion: 'Check the cluster is Running, then retry.'
      }),
    pattern: /Failed to fetch (jobs|partitions) from Slurm/i
  },
  {
    build: (error, context) =>
      rebuildError(error, {
        code: 'TIR_NOT_FOUND',
        message: `That node is not a node of training cluster ${context.id ?? ''}.`,
        suggestion: `Run ${tcCommand(`node list ${context.id ?? '<id>'}`)}.`
      }),
    pattern: /Node does not belong/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE',
        suggestion: undefined
      }),
    pattern: /already rebooting/i
  },
  {
    build: (error) =>
      new AppError('TIR could not reboot the node.', {
        cause: error,
        code: 'API_REQUEST_FAILED',
        exitCode: error.exitCode,
        suggestion: 'Try again or contact support.',
        ...(error.httpStatus === undefined
          ? {}
          : { httpStatus: error.httpStatus })
      }),
    pattern: /Failed to trigger node reboot/i
  },
  {
    build: (error, context) =>
      rebuildError(error, {
        code: 'TIR_NOT_FOUND',
        suggestion: `See what is mounted with ${tcCommand(`sfs list ${context.id ?? '<id>'}`)} (or pfs list, dataset list).`
      }),
    pattern: /Storage is not currently mounted/i
  },
  {
    build: (error, context) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_LOGIN_HOME_VOLUME',
        message: "This volume holds the login users' home directories.",
        suggestion: `Turn off Login User Management first with ${tcCommand(`login disable ${context.id ?? '<id>'}`)}.`
      }),
    pattern: /used for persistent login/i
  },
  {
    build: (error) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_STORAGE_UNUSABLE',
        message:
          'That storage cannot be mounted: it must be ready and in this project and location (datasets must be object-storage datasets).',
        suggestion:
          'Check it with tir sfs list, tir pfs list or tir dataset list.'
      }),
    pattern: /not found or not allowed to be mount/i
  }
];

// The one place training failures get their code and text.
export function rewriteTrainingError(
  error: unknown,
  context: TrainingErrorContext
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }

  if (error.code === 'TIR_FORBIDDEN') {
    return rebuildError(error, {
      code: error.code,
      message: `TIR refused this request: your role in project ${context.projectId} cannot do this with training clusters, or ${context.location} is not enabled for this account.`,
      suggestion: 'Ask a project admin.'
    });
  }

  if (error.code === 'TIR_FREE_LIMIT') {
    // Training clusters do not count toward the free-credit limit; say what
    // does, so the next step is the right resource.
    const limit = /limit of (\d+)/i.exec(
      `${tirApiText(error)} ${error.message}`
    )?.[1];
    return rebuildError(error, {
      code: error.code,
      message: `Your account is on free credits and has reached its limit of ${limit === undefined ? '' : `${limit} `}running containers and endpoints.`,
      suggestion:
        'Stop one of the running containers or endpoints, or verify a payment method.'
    });
  }

  const text = `${tirApiText(error)} ${error.message}`;
  const rule = RULES.find((candidate) => candidate.pattern.test(text));
  if (rule === undefined) {
    return error;
  }

  const rewritten = rule.build(error, context);
  if (isOutcomeUnknown(error) && rewritten.code !== 'TIR_WRITE_UNCERTAIN') {
    return withoutApiText(
      rebuildError(error, {
        code: error.code,
        message: 'TIR did not confirm the change. It may have gone through.',
        suggestion:
          context.id === undefined
            ? `Check ${tcCommand('list')} before you retry.`
            : CHECK_BEFORE_RETRY(context)
      })
    );
  }
  return rule.internal === true ? withoutApiText(rewritten) : rewritten;
}

export function withoutApiText(error: AppError): AppError {
  return new AppError(error.message, {
    cause: error,
    code: error.code,
    exitCode: error.exitCode,
    ...(error.httpStatus === undefined ? {} : { httpStatus: error.httpStatus }),
    ...(error.suggestion === undefined ? {} : { suggestion: error.suggestion })
  });
}

function notFoundError(
  error: AppError,
  context: TrainingErrorContext
): AppError {
  return rebuildError(error, {
    code: 'TIR_NOT_FOUND',
    message: `Training cluster ${context.id ?? ''} is not in project ${context.projectId} (${context.location}).`,
    suggestion: `Run ${tcCommand('list')}.`
  });
}

export function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

// A client-side status gate: the API would accept the change in any
// status, the console offers it only in some.
export function notRunningError(
  cluster: { id: number; name: string; status: string },
  allowed: string[],
  action: string
): CliError {
  return new CliError(
    `Training cluster ${cluster.name} (${cluster.id}) is ${statusLabel(cluster.status)}. ${action} is available only when it is ${allowed.map(statusLabel).join(', ')}.`,
    {
      code: 'TIR_NOT_RUNNING',
      exitCode: EXIT_CODES.general,
      suggestion: `Check ${tcCommand(`get ${cluster.id}`)}.`
    }
  );
}

// A Slurm configuration the cluster could not apply is rolled back by the
// API, so nothing changed. Only that 412 reply says so: a timeout or 5xx may
// have been applied, and stays TIR_WRITE_UNCERTAIN.
export function slurmWriteError(error: unknown, id: number): unknown {
  if (
    !(error instanceof AppError) ||
    error.code !== 'TIR_WRITE_UNCERTAIN' ||
    error.httpStatus !== 412
  ) {
    return error;
  }
  if (/restoring the previous one/i.test(error.message)) {
    return error;
  }
  return rebuildError(error, {
    code: 'TIR_TRAINING_CLUSTER_SLURM_CONFIG_FAILED',
    message: `Training cluster ${id} could not apply the Slurm configuration; the previous configuration was restored.`,
    suggestion:
      'Check the settings against the slurm.conf reference, then retry, or contact support.'
  });
}
