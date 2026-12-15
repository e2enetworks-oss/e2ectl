import { buildTable } from '../../core/table.js';
import type { TirPlanItem } from './types.js';

// The human table of a product's plan list. freeNodes adds the count the
// private-cluster screen shows opposite availability.
export function renderTirPlanTable(
  items: TirPlanItem[],
  options: { freeNodes?: boolean } = {}
): string {
  if (items.length === 0) {
    return 'No TIR plans found.\n';
  }

  const freeNodes = options.freeNodes === true;
  const table = buildTable({
    head: [
      'Name',
      'Series',
      'vCPU',
      'Memory',
      'GPU',
      'Hourly Plan ID',
      'Price/Hour',
      'Committed Options',
      'Available',
      ...(freeNodes ? ['Free Nodes'] : [])
    ]
  });
  for (const item of items) {
    table.push([
      item.name,
      formatSeries(item),
      item.vcpu === null ? '' : String(item.vcpu),
      item.memory ?? '',
      formatGpu(item.gpu),
      item.hourly === null ? '' : String(item.hourly.plan_id),
      formatPrice(item),
      String(item.committed.length),
      item.available ? 'yes' : 'no',
      ...(freeNodes
        ? [item.available_nodes === null ? '' : String(item.available_nodes)]
        : [])
    ]);
  }

  return `${table.toString()}\nCommitted plan ids and prices are in --json.\n`;
}

// The console gives IndiaAI plans their own tab; the API files them under
// their standard series (GPU), which --json keeps.
function formatSeries(item: TirPlanItem): string {
  return item.variant?.toLowerCase() === 'indiaai' ? 'IndiaAI' : item.series;
}

function formatGpu(gpu: TirPlanItem['gpu']): string {
  if (gpu === null) {
    return '';
  }

  return gpu.count === null ? gpu.type : `${gpu.count}x ${gpu.type}`;
}

function formatPrice(item: TirPlanItem): string {
  if (item.hourly === null || item.hourly.price === null) {
    return '';
  }

  return `${item.hourly.price} ${item.currency ?? ''}`.trim();
}
