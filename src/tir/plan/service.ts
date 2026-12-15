import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { formatTirCommand } from '../api.js';
import type { TirPlanClient } from './client.js';
import type {
  TirPlanApiGroups,
  TirPlanApiItem,
  TirPlanItem,
  TirPlanQuery
} from './types.js';

// The plans of one product, as rows. imageListCommand names the product's
// image list for an image version TIR does not know, such as
// "container image list".
export async function listTirPlans(
  client: TirPlanClient,
  query: TirPlanQuery,
  imageListCommand: string
): Promise<TirPlanItem[]> {
  return flattenPlanGroups(
    await listPlansOrExplain(client, query, imageListCommand)
  );
}

async function listPlansOrExplain(
  client: TirPlanClient,
  query: TirPlanQuery,
  imageListCommand: string
): Promise<TirPlanApiGroups> {
  const { imageVersionId } = query;
  try {
    return await client.listPlans(query);
  } catch (error: unknown) {
    // TIR answers 400, naming the image version, for one it does not know.
    if (
      imageVersionId !== undefined &&
      error instanceof AppError &&
      error.httpStatus === 400 &&
      [error.message, ...error.details].some((text) =>
        /image version/i.test(text)
      )
    ) {
      throw new CliError(`TIR does not know image version ${imageVersionId}.`, {
        cause: error,
        code: 'TIR_IMAGE_VERSION_NOT_FOUND',
        details: error.details,
        exitCode: EXIT_CODES.usage,
        suggestion: `Run \`${formatTirCommand(imageListCommand)}\` and pass a listed version id with --image-version-id.`
      });
    }

    throw error;
  }
}

// The reply groups plans by series, beside a few yes/no flags.
export function flattenPlanGroups(groups: TirPlanApiGroups): TirPlanItem[] {
  return Object.entries(groups).flatMap(([series, plans]) =>
    Array.isArray(plans) ? plans.map((plan) => toTirPlanItem(plan, series)) : []
  );
}

// One plan row for every TIR product. series is the group the plan came in,
// for a reply that does not repeat it on each plan.
export function toTirPlanItem(plan: TirPlanApiItem, series = ''): TirPlanItem {
  const prices = plan.plans ?? [];
  const hourly = prices.find((price) => price.sku_type === 'hourly');
  const lbCapacity = summarizeLbCapacity(plan);

  return {
    available: plan.is_inventory_available === true,
    available_nodes: plan.available_inventory_count ?? null,
    committed: prices
      .filter((price) => price.sku_type === 'committed')
      .map((price) => ({
        days: price.committed_days ?? null,
        plan_id: price.sku_item_price_id,
        price: price.unit_price ?? null
      })),
    currency: prices[0]?.currency ?? null,
    gpu: summarizeGpu(plan),
    hourly:
      hourly === undefined
        ? null
        : {
            plan_id: hourly.sku_item_price_id,
            price: hourly.unit_price ?? null
          },
    ...(lbCapacity === undefined ? {} : { lb_capacity: lbCapacity }),
    memory: plan.memory ?? null,
    name: plan.name,
    series: plan.series ?? series,
    sku_id: plan.sku_id ?? null,
    variant: plan.variant ?? null,
    vcpu: parseCount(plan.cpu)
  };
}

// Only the three known capacity keys, each a number; an unknown future key or
// a value of the wrong type never reaches --json. Off-LB plans, and a capacity
// object with nothing usable left, are omitted.
function summarizeLbCapacity(plan: TirPlanApiItem): TirPlanItem['lb_capacity'] {
  const capacity = plan.lb_capacity;
  if (capacity === undefined || capacity === null) {
    return undefined;
  }

  const summary = {
    ...(typeof capacity.requests === 'number'
      ? { requests: capacity.requests }
      : {}),
    ...(typeof capacity.connections === 'number'
      ? { connections: capacity.connections }
      : {}),
    ...(typeof capacity.bandwidth_mbps === 'number'
      ? { bandwidth_mbps: capacity.bandwidth_mbps }
      : {})
  };

  return Object.keys(summary).length === 0 ? undefined : summary;
}

function summarizeGpu(plan: TirPlanApiItem): TirPlanItem['gpu'] {
  const type = plan.gpu_card_type;
  if (type === undefined || type === null || type.trim() === '') {
    return null;
  }

  return {
    count: parseCount(plan.gpu),
    memory: plan.gpu_memory ?? null,
    type
  };
}

function parseCount(value: string | null | undefined): number | null {
  if (value === undefined || value === null || !/^\d+$/.test(value.trim())) {
    return null;
  }

  return Number(value);
}
