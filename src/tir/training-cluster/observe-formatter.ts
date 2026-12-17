import { buildTable } from '../../core/table.js';
import { tcCommand } from './errors.js';
import type {
  TirTrainingClusterMetricGetResult,
  TirTrainingClusterMetricItem,
  TirTrainingClusterMetricListResult
} from './types.js';

export function renderMetricList(
  result: TirTrainingClusterMetricListResult
): string {
  const cluster = buildTable({ head: ['Metric', 'Value', 'Unit'] });
  // One row per node, or per GPU of a node, with a column per metric.
  const rows = new Map<string, TirTrainingClusterMetricItem[]>();
  for (const item of result.items) {
    if (item.node === null) {
      cluster.push([item.label, formatValue(item.value), item.unit]);
      continue;
    }
    const name = item.gpu === null ? item.node : `${item.node} ${item.gpu}`;
    rows.set(name, [...(rows.get(name) ?? []), item]);
  }

  const id = result.training_cluster_id;
  const footer = `GPU figures are averages over the last ${result.interval}; counts are current. For a metric over time, run ${tcCommand(`metric get ${id} --metric <key>`)}.\n`;
  const [first] = rows.values();
  if (first === undefined) {
    return `${cluster.toString()}\n${footer}`;
  }
  const nodes = buildTable({
    head: ['Node', ...first.map((item) => `${item.label} (${item.unit})`)]
  });
  for (const [name, items] of rows) {
    nodes.push([name, ...items.map((item) => formatValue(item.value))]);
  }
  return `${cluster.toString()}\n${nodes.toString()}\n${footer}`;
}

export function renderMetricGet(
  result: TirTrainingClusterMetricGetResult
): string {
  const lines = result.items.map(({ node, points }) => {
    const last = points.at(-1);
    const name = node === null ? result.metric : `${result.metric} (${node})`;
    return last === undefined
      ? `${name}: no data`
      : `${name}: ${formatValue(last.value)} ${result.unit} at ${last.label}`;
  });
  return lines.length === 0
    ? 'No nodes report this metric.\n'
    : `${lines.join('\n')}\nUse --json for the series.\n`;
}

function formatValue(value: number | null): string {
  return value === null ? '-' : String(value);
}
