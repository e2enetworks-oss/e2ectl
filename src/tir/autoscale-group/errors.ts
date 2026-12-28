// The API's known Auto Scaling Group failures as public codes and next steps. A
// sentence that does not help the user is replaced whole.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import {
  formatTirCommand,
  hasInternalName,
  rebuildError,
  TIR_MACHINE_NAMES,
  tirApiText,
  withDoneIds
} from '../api.js';
import { NOUN, PRODUCT } from './constants.js';
import { failureText } from './mappers.js';
import type { TirAutoscaleGroupItem } from './types.js';

export interface ErrorContext {
  // The group the command acts on.
  id?: number;
  name?: string;
  // Which side resource the command changes, where a text is shared.
  operation?: 'security-group';
  planId?: number;
}

interface Rule {
  code: string | ((context: ErrorContext) => string);
  message?: (context: ErrorContext, text: string) => string;
  pattern: RegExp;
  // A 5xx is only remapped by a rule that says so.
  serverError?: boolean;
  suggestion?: (context: ErrorContext) => string;
}

const GROUP = 'autoscale-group';

function cmd(text: string): string {
  return `\`${formatTirCommand(text)}\``;
}

function idOr(context: ErrorContext, placeholder = '<groupId>'): string {
  return context.id === undefined ? placeholder : String(context.id);
}

function groupNoun(context: ErrorContext): string {
  return context.id === undefined
    ? 'The Auto Scaling Group'
    : `Auto Scaling Group ${context.id}`;
}

const RULES: Rule[] = [
  {
    code: 'TIR_NOT_FOUND',
    message: (context) => `${groupNoun(context)} was not found.`,
    pattern: /Autoscale Group not found/i,
    suggestion: () => `Pass an id from ${cmd(`${GROUP} list`)}.`
  },
  {
    code: 'TIR_NOT_FOUND',
    message: () => 'That schedule was not found on this group.',
    pattern: /Scheduled Policy not found/i,
    suggestion: (context) =>
      `Run ${cmd(`${GROUP} schedule list ${idOr(context)}`)}.`
  },
  {
    code: 'TIR_NOT_FOUND',
    message: () => 'That alert is not attached to this group.',
    pattern: /Attached alert not found/i,
    suggestion: (context) =>
      `Run ${cmd(`${GROUP} alert list ${idOr(context)}`)}.`
  },
  {
    code: 'TIR_NOT_FOUND',
    pattern: /is not a node in this autoscale group/i,
    suggestion: (context) =>
      `Pass a current VM name from ${cmd(`${GROUP} vm list ${idOr(context)}`)}.`
  },
  {
    code: 'TIR_NOT_FOUND',
    pattern: /Backup snapshot .* not found or not ready/i,
    suggestion: () =>
      `Pass a ready snapshot from ${cmd('vm snapshot list')}, or a running VM from ${cmd('vm list')} with --vm-id.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_SOURCE',
    pattern: /exists but is not ready yet/i,
    suggestion: () => 'Wait until the snapshot is ready, then try again.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_SOURCE',
    pattern: /source VM has been deleted/i,
    suggestion: () => 'Use another snapshot.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_GPU_SOURCE',
    pattern: /is a GPU \S+; Autoscale Groups only support/i,
    suggestion: () =>
      'Auto Scaling Groups take CPU-only sources. Pick a CPU VM or snapshot.'
  },
  {
    code: 'TIR_NOT_FOUND',
    pattern: /\bVM \d+ not found/i,
    suggestion: () => `Pass a running VM from ${cmd('vm list')}.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_STATE',
    pattern: /VM must be Running to create/i,
    suggestion: () =>
      'Start the VM, or take a snapshot of it and pass --snapshot-id.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_SOURCE',
    pattern: /Snapshots are not supported for this plan/i,
    suggestion: () => 'Use a VM or snapshot whose plan supports snapshots.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_STATE',
    pattern: /rescue mode|recovery mode/i,
    suggestion: () => 'Turn off recovery mode on the source VM first.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_PLAN',
    message: (context) =>
      context.planId === undefined
        ? 'The plan is not an hourly CPU VM plan.'
        : `Plan ${context.planId} is not an hourly CPU VM plan.`,
    pattern: /sku_item_price_id|plan, which autoscale groups/i,
    suggestion: () => `Run ${cmd(`${GROUP} plan list`)}.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_DISK',
    message: (_context, text) => {
      const floor = /disk_size_gb must be at least (\d+)/i.exec(text)?.[1];
      return floor === undefined
        ? 'The disk size was refused.'
        : `The disk must be at least ${floor} GB, the source disk size.`;
    },
    pattern: /disk_size_gb/i,
    suggestion: () =>
      'Pass --disk from the source disk size up to 500 GB, or leave it out.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_NAME_TAKEN',
    message: (context) =>
      context.name === undefined
        ? 'An Auto Scaling Group with that name already exists in this project.'
        : `An Auto Scaling Group named "${context.name}" already exists in this project.`,
    pattern: /already exists in this project/i,
    suggestion: () => 'Pick another --name.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_SSH',
    pattern: /ssh_key_ids are invalid/i,
    suggestion: () => `Pass your own key ids from ${cmd('ssh-key list')}.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_SSH',
    pattern: /must remain attached while SSH is enabled/i,
    suggestion: () => 'Attach another security group first.'
  },
  {
    code: (context) =>
      context.operation === 'security-group'
        ? 'TIR_AUTOSCALE_GROUP_SG'
        : 'TIR_AUTOSCALE_GROUP_SSH',
    pattern: /must be attached to the node when SSH is enabled/i,
    suggestion: (context) =>
      context.operation === 'security-group'
        ? `Attach another security group first: ${cmd(`${GROUP} security-group attach ${idOr(context)} --security-group-id <id>`)}.`
        : `Pass --security-group-id with a group from ${cmd('security-group list')} that opens port 22.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_STATE',
    pattern: /SSH keys can only be updated/i,
    suggestion: () => 'Wait until the group is running or stopped.'
  },
  {
    code: 'TIR_NOT_FOUND',
    pattern: /VPC not found|Subnet not found in this VPC/i,
    suggestion: () => `Run ${cmd('vpc list')}.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_VPC',
    pattern: /no free IP address|has room for|room for \d+ replica/i,
    suggestion: () =>
      'Lower --max-vms, or choose a VPC with a free IP for every VM the group can grow to.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_VPC',
    pattern: /Could not set up the project's VPC/i,
    suggestion: () => 'Nothing was launched. Try again.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_VPC',
    pattern: /VPC is not available in this region/i,
    suggestion: () => "Leave out --vpc-id to use the project's default network."
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_VPC',
    pattern:
      /already attached to a VPC|not attached to this VPC|cannot be detached/i,
    suggestion: (context) =>
      `Check with ${cmd(`${GROUP} vpc get ${idOr(context)}`)}; to move the group, attach another VPC.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_STATE',
    pattern:
      /Running or Stopped to change its VPC|Only a Running, Stopped or Failed group|Only Running groups can be|Only Stopped groups can be/i,
    suggestion: (context) =>
      `Check its status with ${cmd(`${GROUP} get ${idOr(context)}`)}.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_STATE',
    pattern: /Alerts can be attached once/i,
    suggestion: (context) =>
      `Start the group first: ${cmd(`${GROUP} start ${idOr(context)}`)}.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_ALERT',
    pattern: /Alert is invalid for this autoscale group/i,
    suggestion: () =>
      `Use an alert from ${cmd('alert list --resource-type autoscale-group')}.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_ALERT',
    pattern: /already attached to this autoscale group/i,
    suggestion: (context) =>
      `It is already attached; see ${cmd(`${GROUP} alert list ${idOr(context)}`)}.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_NOT_RELAUNCHABLE',
    pattern: /can be relaunched|no usable backup snapshot/i,
    suggestion: () =>
      'Only a stuck Creating group or a failed group that never ran can be relaunched. Otherwise delete it and create it again.'
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_DELETE_PENDING',
    message: (context) =>
      `The delete of ${groupNoun(context)} did not start; it stays in deleting.`,
    pattern: /Failed to start autoscale teardown/i,
    serverError: true,
    suggestion: (context) =>
      `Run ${cmd(`${GROUP} delete ${idOr(context)}`)} again.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_SCHEDULE',
    pattern:
      /target_max_replicas|target_min_replicas|cron_expression|duration_seconds|timezone_name/i,
    suggestion: () =>
      'A schedule needs a five-field UTC cron, a count below the maximum, and a hold from 1m to 30d or permanent.'
  },
  {
    code: 'TIR_NOT_FOUND',
    pattern: /Security group not found/i,
    suggestion: () => `Run ${cmd('security-group list')}.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_SG',
    pattern:
      /Security group already exists|Security group addition failed|removal failed/i,
    suggestion: (context) =>
      `Check with ${cmd(`${GROUP} security-group list ${idOr(context)}`)}, then try again.`
  },
  {
    code: 'TIR_AUTOSCALE_GROUP_INVALID',
    pattern:
      /must be between|must be a positive integer|must be an integer|must be one of|must be greater than|cannot exceed the platform limit|is required|No SSH keys provided|maximum of \d+ security groups/i,
    suggestion: () => 'Check the values against the command help.'
  }
];

// The status's public sentence, for a reply whose text does not help the user.
function publicSentence(error: AppError): string {
  if (error.code === 'TIR_WRITE_UNCERTAIN') {
    return 'TIR could not finish the request; the change may or may not have gone through.';
  }
  if (error.httpStatus === 404) {
    return 'TIR could not find that resource.';
  }
  return (error.httpStatus ?? 0) >= 500
    ? 'TIR could not finish the request.'
    : 'TIR refused the request.';
}

// Maps a failed call to this product's code and next step. Leaves alone what
// is already sorted elsewhere: a 403, a retryable read, an uncertain write
// with no rule of its own.
export function explainError(
  error: unknown,
  context: ErrorContext = {}
): unknown {
  if (!(error instanceof AppError) || !remappable(error)) {
    return error;
  }
  const status = error.httpStatus ?? 0;
  const text = `${tirApiText(error)} ${error.message}`;
  const rule = RULES.find(
    (candidate) =>
      candidate.pattern.test(text) &&
      (status < 500 || candidate.serverError === true)
  );
  const details = error.details.filter(
    (line) => !hasInternalName(line, TIR_MACHINE_NAMES)
  );
  const safeMessage = hasInternalName(error.message, TIR_MACHINE_NAMES)
    ? publicSentence(error)
    : error.message;

  if (rule === undefined) {
    return safeMessage === error.message &&
      details.length === error.details.length
      ? error
      : rebuildError(error, {
          code: error.code,
          details,
          message: safeMessage,
          suggestion: error.suggestion
        });
  }

  const code = typeof rule.code === 'string' ? rule.code : rule.code(context);
  return rebuildError(error, {
    code,
    details,
    message: rule.message?.(context, text) ?? safeMessage,
    suggestion: rule.suggestion?.(context) ?? error.suggestion
  });
}

// A 403 is sorted by the shared mapping and a retryable read must stay
// retryable; everything else with an HTTP status is this product's to name.
function remappable(error: AppError): boolean {
  const status = error.httpStatus;
  return (
    status !== undefined &&
    status !== 401 &&
    status !== 403 &&
    error.exitCode !== EXIT_CODES.network
  );
}

// The 403 texts that mean the same thing for every route say the wrong
// thing for a route guarded by another product's permission.
export function explainForbidden(
  error: unknown,
  message: string,
  suggestion: string
): unknown {
  return error instanceof AppError && error.code === 'TIR_FORBIDDEN'
    ? rebuildError(error, { code: error.code, message, suggestion })
    : error;
}

export function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

export function groupError(
  code: string,
  message: string,
  suggestion: string
): CliError {
  return new CliError(message, {
    code,
    exitCode: EXIT_CODES.general,
    suggestion
  });
}

// A read whose failure is explained in the group's words.
export async function read<T>(
  call: () => Promise<T>,
  context: ErrorContext
): Promise<T> {
  try {
    return await call();
  } catch (error: unknown) {
    throw explainError(error, context);
  }
}

// A write that may have run names the group it was for; a refusal does not.
export function uncertainWrite(error: unknown, id: number): unknown {
  return error instanceof AppError && error.code === 'TIR_WRITE_UNCERTAIN'
    ? withDoneIds(error, [id])
    : error;
}

export function launchFailure(item: TirAutoscaleGroupItem): AppError {
  const kind = item.failure?.kind ?? null;
  const reason =
    item.failure?.reason ?? item.progress?.message ?? failureText(kind);
  return groupError(
    'TIR_AUTOSCALE_GROUP_FAILED',
    `${NOUN} ${item.id} failed: ${reason}`,
    nextStepFor(item.id, kind)
  );
}

function nextStepFor(id: number, kind: string | null): string {
  const relaunch = `\`${formatTirCommand(`${PRODUCT} relaunch ${id}`)}\``;
  const remove = `\`${formatTirCommand(`${PRODUCT} delete ${id}`)}\``;
  switch (kind) {
    case 'credit':
      return `Add credit in the console, then run ${relaunch}.`;
    case 'inventory':
      return `Try a smaller --min-vms or another plan, or wait and run ${relaunch}.`;
    case 'config':
      return `Check the settings with \`${formatTirCommand(`${PRODUCT} get ${id}`)}\`, fix them with update, then run ${relaunch}.`;
    case 'quota':
      return `Ask for less with update, then run ${relaunch}.`;
    default:
      return `Run ${relaunch}, or delete it with ${remove}.`;
  }
}
