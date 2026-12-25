// Endpoint autoscaling: change the worker range and its metric, or turn it
// off at a fixed worker count.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizeMinimumInteger } from '../../core/normalize.js';
import { afterWrite } from '../api.js';
import { addedWorkers, currentMin } from './billing.js';
import {
  assertCustomMetric,
  assertEndpointId,
  readAutoscaleMetric,
  readTarget,
  usage
} from './checks.js';
import { readDefaultedInteger } from './create.js';
import { normalizedStatus, numberOr, toItem } from './mappers.js';
import { ask, declined, preRead } from './read.js';
import type { TirEndpointServiceDependencies } from './service.js';
import type {
  TirEndpointAutoscaleDisableOptions,
  TirEndpointAutoscaleUpdateOptions,
  TirEndpointStateCommandResult
} from './types.js';

export async function autoscaleUpdate(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointAutoscaleUpdateOptions
): Promise<TirEndpointStateCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  if (normalizedStatus(read.raw) === 'stopped') {
    throw new CliError(
      'Autoscaling cannot change while the endpoint is stopped.',
      {
        code: 'TIR_ENDPOINT_NOT_RUNNING',
        exitCode: EXIT_CODES.general,
        suggestion: 'Start the endpoint first.'
      }
    );
  }
  if (read.raw.framework === 'vllm_pd') {
    throw usage(
      'Autoscaling is not supported for this framework.',
      'Change it in the console.'
    );
  }
  const min = normalizeMinimumInteger(
    options.minWorkers,
    'Minimum workers',
    '--min-workers',
    0
  );
  const max = normalizeMinimumInteger(
    options.maxWorkers,
    'Maximum workers',
    '--max-workers',
    1
  );
  if (min > max) {
    throw usage(
      '--min-workers cannot be greater than --max-workers.',
      'Lower one.'
    );
  }
  const committed = numberOr(read.raw.committed_replicas) ?? 0;
  if (min < committed) {
    throw new CliError(
      `Cannot downscale below the committed worker count of ${committed}.`,
      {
        code: 'TIR_ENDPOINT_COMMITTED',
        exitCode: EXIT_CODES.general,
        suggestion: 'Keep --min-workers at or above the committed count.'
      }
    );
  }
  const metric = readAutoscaleMetric(options, min);
  assertCustomMetric(
    read.raw.framework ?? '',
    metric.customMetric,
    (read.raw.framework_auto_scale_metrics ?? []).map(
      (entry) => entry.metric_key
    )
  );
  const target = readTarget(options.threshold);
  const body = {
    action: 'update_auto_scale',
    auto_scale_policy: {
      initial_cooldown_period: readDefaultedInteger(
        options.initialCooldown,
        'Initial cooldown (seconds)',
        '--initial-cooldown',
        30,
        86_400,
        300
      ),
      is_hold_queue: metric.metric !== 'custom',
      max_replicas: max,
      min_replicas: min,
      rules: [
        {
          condition_type: 'limit',
          ...(metric.customMetric === undefined
            ? {}
            : { custom_metric_name: metric.customMetric }),
          metric: metric.metric,
          value: target
        }
      ],
      stability_period: readDefaultedInteger(
        options.stabilityPeriod,
        'Stability period (seconds)',
        '--stability-period',
        1,
        1800,
        60
      )
    }
  };
  const before = currentMin(read.raw);
  if (
    min > before &&
    !(await ask(
      dependencies,
      `Raise the minimum workers of model endpoint ${read.raw.name} from ${before} to ${min}? ${await addedWorkers(dependencies, read, min - before)} Continue?`,
      options.force
    ))
  ) {
    return declined('autoscale-update', id, read.raw, read.credentials);
  }
  await read.client.endpointAction(id, body);
  const item = await afterWrite(id, async () => {
    return toItem(await read.client.getEndpoint(id), read.credentials, true);
  });
  return {
    action: 'autoscale-update',
    auto_scale: { enabled: true, max, min },
    changed: true,
    endpoint_id: id,
    item,
    waited: false,
    warnings:
      min > before
        ? ['Raising the minimum reserves capacity and may add billing.']
        : []
  };
}

export async function autoscaleDisable(
  dependencies: TirEndpointServiceDependencies,
  endpointId: string,
  options: TirEndpointAutoscaleDisableOptions
): Promise<TirEndpointStateCommandResult> {
  const id = assertEndpointId(endpointId);
  const read = await preRead(dependencies, id, options);
  const workers = normalizeMinimumInteger(
    options.workers,
    'Workers',
    '--workers',
    1
  );
  const added = workers - currentMin(read.raw);
  const cost =
    added > 0 ? ` ${await addedWorkers(dependencies, read, added)}` : '';
  if (
    !(await ask(
      dependencies,
      `Set model endpoint ${read.raw.name} to ${workers} worker${workers === 1 ? '' : 's'} and turn autoscaling off?${cost} Continue?`,
      options.force
    ))
  ) {
    return declined('autoscale-disable', id, read.raw, read.credentials);
  }
  await read.client.endpointAction(id, {
    action: 'disable_auto_scale',
    replicas: workers
  });
  const item = await afterWrite(id, async () => {
    return toItem(await read.client.getEndpoint(id), read.credentials, true);
  });
  return {
    action: 'autoscale-disable',
    auto_scale: { enabled: false, max: workers, min: workers },
    changed: true,
    endpoint_id: id,
    item,
    waited: false
  };
}
