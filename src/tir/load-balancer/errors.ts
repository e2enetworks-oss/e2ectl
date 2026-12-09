// The API's known load balancer failures as public codes and next steps.
// Control flow never depends on these texts: they only pick a clearer
// message. A sentence that names an internal part of the platform is
// replaced whole.
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand, rebuildError, tirApiText } from '../api.js';

export interface ErrorContext {
  // The load balancer the command acts on.
  id?: number;
  // A backend group, rule or certificate the command names.
  childId?: number;
  kind?: 'backend group' | 'certificate' | 'domain' | 'rule';
  location?: string;
  name?: string;
  planId?: number;
  projectId?: string;
}

interface Rule {
  code: string;
  exitCode?: 1 | 2;
  message?: (context: ErrorContext, text: string) => string;
  pattern: RegExp;
  status?: number;
  suggestion?: (context: ErrorContext) => string;
}

const PRODUCT = 'load-balancer';

// Backend words a customer never sees: the load balancer's API object names,
// generic words for the platform's own machinery, and a raw upstream status
// ("returned non-200").
const INTERNAL_NAME =
  /gateway|target[ _-]?group|data plane|workflows?|clusters?|namespace|\bpods?\b|returned non-\d{3}/i;
// The upper-case object name the API puts in a few sentences.
const INTERNAL_CODE = /\bCERTIFICATE\b/;

// The transport's own detail lines name the public API path; keep them.
const TRANSPORT_LINE = /^(?:HTTP status|Path|Request URL):/;

export function hasInternalName(text: string): boolean {
  return INTERNAL_NAME.test(text) || INTERNAL_CODE.test(text);
}

// The API's sentence when it is safe to show, else the fallback.
export function publicText(
  text: string | null | undefined,
  fallback: string
): string {
  if (text === null || text === undefined || text.trim() === '') {
    return '';
  }
  return hasInternalName(text) ? fallback : text.trim();
}

export function cmd(text: string): string {
  return `\`${formatTirCommand(`${PRODUCT} ${text}`)}\``;
}

function lbId(context: ErrorContext): string {
  return context.id === undefined ? '<load-balancer-id>' : String(context.id);
}

export function notFoundMessage(context: ErrorContext): string {
  const where =
    context.projectId === undefined
      ? ''
      : ` in project ${context.projectId} (${context.location ?? 'no location'})`;
  return `Load balancer ${lbId(context)} was not found${where}.`;
}

function nameTaken(context: ErrorContext): string {
  const name = context.name === undefined ? '' : ` named ${context.name}`;
  switch (context.kind) {
    case 'backend group':
      return `A backend group${name} already exists on this load balancer.`;
    case 'rule':
      return `A rule${name} already exists on this load balancer.`;
    case 'certificate':
      return `A certificate${name} already exists in this project.`;
    default:
      return `A load balancer${name} already exists in this project.`;
  }
}

const RULES: Rule[] = [
  {
    code: 'TIR_NOT_FOUND',
    message: (context) =>
      `Rule ${context.childId ?? ''} was not found on load balancer ${lbId(context)}.`,
    pattern: /Rule not found/i,
    status: 404,
    suggestion: (context) => `Run ${cmd(`rule list ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_NOT_FOUND',
    message: () => 'That certificate was not found in this project.',
    pattern: /Certificate (?:'\d+' was )?not found/i,
    suggestion: () => `Run ${cmd('certificate list')}.`
  },
  {
    code: 'TIR_NOT_FOUND',
    message: notFoundMessage,
    pattern: /[\s\S]/,
    status: 404,
    suggestion: () => `Run ${cmd('list')}.`
  },
  {
    code: 'TIR_LOAD_BALANCER_NAME_TAKEN',
    message: (context) => nameTaken(context),
    pattern: /with the same name already exists/i,
    suggestion: () => 'Pick another name.'
  },
  {
    code: 'TIR_LOAD_BALANCER_PLAN_NOT_OFFERED',
    exitCode: 2,
    message: (context) =>
      `${context.planId === undefined ? 'The plan' : `Plan ${context.planId}`} is not a web load balancer plan in ${context.location ?? 'this location'}.`,
    pattern:
      /not available for load balancers in this region|does not fit a \w+ load balancer/i,
    suggestion: () => `Pick a plan id from ${cmd('plan list')}.`
  },
  {
    code: 'TIR_INSUFFICIENT_CREDIT',
    message: () => 'The account does not have enough credit for this plan.',
    pattern: /insufficient credits/i,
    suggestion: () => 'Add credit in MyAccount, then run the command again.'
  },
  {
    code: 'TIR_NOT_RUNNING',
    message: (context) =>
      `Load balancer ${lbId(context)} must be running to change its plan.`,
    pattern: /must be Running to resize/i,
    suggestion: (context) => `Check it with ${cmd(`get ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_LOAD_BALANCER_COMMITTED',
    message: () =>
      'The plan of a committed load balancer is fixed until its term ends.',
    pattern: /cannot change until its term ends/i,
    suggestion: (context) =>
      `Check the term end with ${cmd(`get ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_LOAD_BALANCER_NOT_SUPPORTED',
    exitCode: 2,
    message: (context) => notSupportedMessage(lbId(context)),
    pattern: /Only load balancers can be resized/i,
    suggestion: (context) => `Check it with ${cmd(`get ${lbId(context)}`)}.`
  },
  {
    code: 'USAGE',
    exitCode: 2,
    message: () => 'Plan and instance count are unchanged.',
    pattern: /Choose a different plan or HA setting/i,
    suggestion: () => 'Pass a different --plan-id, or --ha / --no-ha.'
  },
  {
    code: 'USAGE',
    exitCode: 2,
    message: () => 'The committed plan and end-of-term choice do not match.',
    pattern: /committed term ends|next_sku_item_price_id must be/i,
    suggestion: () => `Check ${cmd('plan list --json')}.`
  },
  {
    code: 'TIR_WRITE_UNCERTAIN',
    message: (context) =>
      `Load balancer ${lbId(context)} may already be deleting.`,
    pattern: /Failed to delete load balancer/i,
    suggestion: (context) => `Check ${cmd(`get ${lbId(context)}`)} in a minute.`
  },
  {
    code: 'TIR_NOT_RUNNING',
    message: (context) =>
      `Load balancer ${lbId(context)} is not running yet. Add rules once it is running.`,
    pattern: /has no data plane yet/i,
    suggestion: (context) =>
      `Wait with ${cmd(`get ${lbId(context)}`)}, then try again.`
  },
  {
    code: 'TIR_NOT_FOUND',
    message: (context, text) =>
      `Backend group ${/'(\d+)'/.exec(text)?.[1] ?? ''} is not on load balancer ${lbId(context)}.`,
    pattern: /was not found \(or is not active\) on this load balancer/i,
    suggestion: (context) =>
      `Run ${cmd(`backend-group list ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_LOAD_BALANCER_PROTOCOL_MIX',
    message: () =>
      'A rule cannot mix HTTP, HTTPS and gRPC backend groups. Change the rule first.',
    pattern: /must use the same protocol|would mix protocols/i,
    suggestion: (context) => `Check ${cmd(`rule list ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_NOT_FOUND',
    message: (context) =>
      `Backend group ${context.childId ?? ''} was not found on load balancer ${lbId(context)}.`,
    pattern: /Target group not found/i,
    suggestion: (context) =>
      `Run ${cmd(`backend-group list ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_LOAD_BALANCER_IN_USE',
    message: (context) =>
      `Backend group ${context.childId ?? ''} is used by a rule. Update or delete that rule first.`,
    pattern: /still referenced by a routing rule/i,
    suggestion: (context) => `Run ${cmd(`rule list ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_LOAD_BALANCER_SECURITY_GROUP_FAILED',
    message: () =>
      'The security group change did not complete. Re-read the list; some groups may be attached.',
    pattern: /Security group (?:addition|removal) failed/i,
    suggestion: (context) =>
      `Run ${cmd(`security-group list ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_NOT_RUNNING',
    message: (context) =>
      `Load balancer ${lbId(context)} is not running. Alerts can be attached once it is running.`,
    pattern: /Load balancer is not ready/i,
    suggestion: (context) => `Check it with ${cmd(`get ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_WRITE_UNCERTAIN',
    message: () => 'The alert change may not have completed.',
    pattern: /Failed to (?:attach|detach) the alert/i,
    suggestion: (context) => `Check ${cmd(`alert list ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_LOAD_BALANCER_ALERT_MISMATCH',
    message: () =>
      'The alert is not a load-balancer alert in this project and location, or it is already attached.',
    pattern:
      /Alert is invalid for this load balancer|Alert is already attached|metric type is not supported|Alert project and load balancer project/i,
    suggestion: () =>
      `Pick one from \`${formatTirCommand('alert list --resource-type load-balancer')}\`.`
  },
  {
    code: 'TIR_LOAD_BALANCER_DOMAIN_TAKEN',
    message: (context) =>
      `Another load balancer already serves ${context.name ?? 'this domain'}.`,
    pattern: /is already attached to another load balancer/i,
    suggestion: () => 'Remove it there first, or use another domain.'
  },
  {
    code: 'USAGE',
    exitCode: 2,
    message: (context) =>
      `The certificate does not cover ${context.name ?? 'this domain'}.`,
    pattern: /does not cover/i,
    suggestion: () => `Pick a certificate from ${cmd('certificate list')}.`
  },
  {
    code: 'TIR_WRITE_UNCERTAIN',
    message: () => 'The domain may be saved but not serving yet.',
    pattern: /Failed to apply the custom domain/i,
    suggestion: (context) =>
      `Check ${cmd(`domain get ${lbId(context)}`)} before retrying.`
  },
  {
    code: 'TIR_NOT_FOUND',
    message: (context) =>
      `Load balancer ${lbId(context)} has no custom domain.`,
    pattern: /No custom domain is configured/i,
    suggestion: (context) => `Check ${cmd(`domain get ${lbId(context)}`)}.`
  },
  {
    code: 'TIR_LOAD_BALANCER_CERT_IN_USE',
    message: () => 'The certificate is still used by a load balancer.',
    pattern: /still attached to a load balancer/i,
    suggestion: () =>
      `Remove the custom domain that uses it first; see ${cmd('certificate list')}.`
  },
  {
    code: 'USAGE',
    exitCode: 2,
    pattern: /is not a valid domain name|Use your own domain|cert_mode/i,
    suggestion: () => 'Pass a domain you own, such as api.example.com.'
  }
];

// The product's failures named, and every internal name removed. A 401, a
// 403 and a retryable read pass through as the shared mapping made them.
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
      status < 500 &&
      (candidate.status === undefined || candidate.status === status)
  );
  const details = error.details.filter(
    (line) => TRANSPORT_LINE.test(line) || !hasInternalName(line)
  );
  const safeMessage = hasInternalName(error.message)
    ? 'The load balancer API refused the request.'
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

  return rebuildError(error, {
    code: rule.code,
    details,
    ...(rule.exitCode === undefined
      ? {}
      : {
          exitCode: rule.exitCode === 2 ? EXIT_CODES.usage : EXIT_CODES.general
        }),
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

export function notSupportedMessage(id: number | string): string {
  return `Load balancer ${id} is a legacy or network (TCP) load balancer; this command supports web load balancers only.`;
}

export function usageError(message: string, suggestion: string): CliError {
  return new CliError(message, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion
  });
}

export function lbError(
  code: string,
  message: string,
  suggestion: string,
  exitCode: 1 | 2 = 1
): CliError {
  return new CliError(message, {
    code,
    exitCode: exitCode === 2 ? EXIT_CODES.usage : EXIT_CODES.general,
    suggestion
  });
}

// The error with the given done ids, for a multi-id change that stopped.
export function withDoneIds(error: unknown, doneIds: number[]): unknown {
  return error instanceof AppError
    ? rebuildError(error, {
        code: error.code,
        doneIds,
        exitCode:
          error.exitCode === EXIT_CODES.network
            ? EXIT_CODES.general
            : error.exitCode,
        suggestion: error.suggestion
      })
    : error;
}
