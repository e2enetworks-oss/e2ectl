// Health check failures: the API texts worth a clearer message, and the
// errors the service raises itself.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { rebuildError, tirApiText } from '../api.js';
import {
  rewriteTrainingError,
  tcCommand,
  withoutApiText,
  type TrainingErrorContext
} from './errors.js';

interface Rule {
  build(error: AppError, id: number): AppError;
  pattern: RegExp;
}

const RULES: Rule[] = [
  {
    build: (error, id) => nodeBusy(error, id),
    pattern:
      /already has health checks in progress|not idle in Slurm|not known to Slurm/i
  },
  {
    build: (error) =>
      withoutApiText(
        rebuildError(error, {
          code: 'TIR_TRAINING_CLUSTER_HEALTH_UNAVAILABLE',
          message: 'One of these checks cannot run on this cluster.',
          suggestion: `Run ${tcCommand('health-check list')}.`
        })
      ),
    pattern: /health checks? .*(is not available|are not supported)/i
  },
  {
    build: (error, id) =>
      rebuildError(error, {
        code: 'TIR_NOT_RUNNING',
        message: `Health checks can be run only while training cluster ${id} is Running.`,
        suggestion: `Check ${tcCommand(`get ${id}`)}.`
      }),
    pattern: /once the cluster is Running/i
  },
  {
    build: (error, id) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE',
        message: "The cluster's scheduler did not answer.",
        suggestion: `Check ${tcCommand(`get ${id}`)}, then retry.`
      }),
    pattern: /Failed to fetch nodes from Slurm/i
  },
  {
    build: (error, id) =>
      rebuildError(error, {
        code: 'TIR_NOT_FOUND',
        message: `Training cluster ${id} has no such health check run.`,
        suggestion: `Find run ids with ${tcCommand(`health-check run list ${id}`)} or ${tcCommand(`health-check node list ${id}`)}.`
      }),
    pattern: /No such health check run|node of this health check run/i
  },
  {
    build: (error, id) =>
      rebuildError(error, {
        code: 'TIR_NOT_FOUND',
        message: `That node is not a node of training cluster ${id}.`,
        suggestion: `Run ${tcCommand(`health-check node list ${id}`)}.`
      }),
    pattern: /No such node on this cluster|not part of this cluster/i
  },
  {
    build: (error, id) =>
      rebuildError(error, {
        code: 'TIR_TRAINING_CLUSTER_HEALTH_SCHEDULED',
        message: scheduleExistsText(id),
        suggestion: scheduleExistsHint(id)
      }),
    pattern: /already has a health check schedule/i
  }
];

export function rewriteHealthCheckError(
  error: unknown,
  context: TrainingErrorContext & { id: number }
): unknown {
  if (error instanceof AppError) {
    const text = `${tirApiText(error)} ${error.message}`;
    const rule = RULES.find((candidate) => candidate.pattern.test(text));
    if (rule !== undefined) {
      return rule.build(error, context.id);
    }
  }
  return rewriteTrainingError(error, context);
}

// The API's own text names the nodes and why, so it is kept in the details.
function nodeBusy(error: AppError, id: number): AppError {
  return rebuildError(error, {
    code: 'TIR_TRAINING_CLUSTER_HEALTH_NODE_BUSY',
    message:
      'The checks did not start: they run only on nodes that are idle and not being checked already.',
    suggestion: `See the node states with ${tcCommand(`node list ${id}`)}, and leave out the nodes that are in use.`
  });
}

export function underCheckError(id: number, names: string[]): CliError {
  return new CliError(
    `${names.join(', ')} ${names.length === 1 ? 'has' : 'have'} health checks in progress.`,
    {
      code: 'TIR_TRAINING_CLUSTER_HEALTH_NODE_BUSY',
      exitCode: EXIT_CODES.general,
      suggestion: `Leave ${names.length === 1 ? 'it' : 'them'} out, or wait until ${tcCommand(`health-check run list ${id}`)} no longer shows the run.`
    }
  );
}

export function unsupportedError(cluster: {
  id: number;
  name: string;
}): CliError {
  return new CliError(
    `Training cluster ${cluster.name} (${cluster.id}) has no GPUs, so it has no health checks.`,
    {
      code: 'TIR_TRAINING_CLUSTER_HEALTH_UNAVAILABLE',
      exitCode: EXIT_CODES.general,
      suggestion: 'Health checks run on GPU training clusters only.'
    }
  );
}

export function noSlurmNodesError(id: number): CliError {
  return new CliError(
    `Slurm shows no nodes of training cluster ${id} right now.`,
    {
      code: 'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE',
      exitCode: EXIT_CODES.general,
      suggestion: `Check the node states with ${tcCommand(`node list ${id}`)}, then retry.`
    }
  );
}

export function unknownNodeError(id: number, names: string[]): CliError {
  return new CliError(
    `${names.join(', ')} ${names.length === 1 ? 'is not a node' : 'are not nodes'} of training cluster ${id}.`,
    {
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Run ${tcCommand(`health-check node list ${id}`)}.`
    }
  );
}

// Turning a schedule on or off names no node, so a refused node is a saved one
// that has left the cluster.
export function savedNodesError(error: unknown, id: number): unknown {
  const names =
    error instanceof AppError
      ? /not part of this cluster: ([^"\]}]+)/i.exec(tirApiText(error))?.[1]
      : undefined;
  if (names === undefined) {
    return error;
  }
  return new CliError(
    `The schedule names nodes that are no longer in training cluster ${id}: ${names}.`,
    {
      cause: error,
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion: `Choose its nodes again with ${tcCommand(`health-check schedule update ${id} --node-name <node>`)}, then retry.`
    }
  );
}

export function noScheduleError(id: number): CliError {
  return new CliError(`Training cluster ${id} has no health check schedule.`, {
    code: 'TIR_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Create one with ${tcCommand(`health-check schedule create ${id} --node-name ALL`)}.`
  });
}

export function scheduleExistsError(id: number): CliError {
  return new CliError(scheduleExistsText(id), {
    code: 'TIR_TRAINING_CLUSTER_HEALTH_SCHEDULED',
    exitCode: EXIT_CODES.general,
    suggestion: scheduleExistsHint(id)
  });
}

function scheduleExistsText(id: number): string {
  return `Training cluster ${id} already has a health check schedule; it can have only one.`;
}

function scheduleExistsHint(id: number): string {
  return `Change it with ${tcCommand(`health-check schedule update ${id}`)}.`;
}

export function runWaitTimeoutError(id: number, runId: number): AppError {
  return new AppError(
    `Health check run ${runId} on training cluster ${id} is still going.`,
    {
      code: 'TIR_WAIT_TIMEOUT',
      exitCode: EXIT_CODES.general,
      suggestion: `It carries on. Check it with ${tcCommand(`health-check run get ${id} --run-id ${runId}`)}.`
    }
  );
}
