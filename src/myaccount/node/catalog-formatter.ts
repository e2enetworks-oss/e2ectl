// Human-readable output for node os list and node plan list.
import { buildTable } from '../../core/table.js';
import { formatMyAccountCommand } from '../api.js';
import {
  CUSTOM_STORAGE_DEFAULT_DISK_GB,
  formatCustomStorageDiskHint,
  isCustomStorageSeries
} from './custom-storage.js';
import type {
  NodeCatalogBillingType,
  NodeCatalogGpuSummary,
  NodeCatalogOsEntry,
  NodeCatalogPlanItem,
  NodeCatalogPlansQuery,
  NodeCatalogPlansSummary,
  NodeCommandResult
} from './types.js';

export function formatNodeCatalogOsTable(
  entries: NodeCatalogOsEntry[]
): string {
  const showSoftwareVersion = entries.some((entry) =>
    hasVisibleValue(entry.software_version)
  );
  const table = buildTable({
    head: showSoftwareVersion
      ? ['Display Category', 'Category', 'OS', 'OS Version', 'Software Version']
      : ['Display Category', 'Category', 'OS', 'OS Version']
  });

  for (const entry of entries) {
    table.push(
      showSoftwareVersion
        ? [
            entry.display_category,
            entry.category,
            entry.os,
            entry.os_version,
            entry.software_version
          ]
        : [entry.display_category, entry.category, entry.os, entry.os_version]
    );
  }

  return table.toString();
}

export function formatNodeCatalogPlansTable(
  items: NodeCatalogPlanItem[]
): string {
  const table = buildTable({
    head: [
      '#',
      'SKU',
      'Plan',
      'Image',
      'vCPU',
      'RAM',
      'GPU',
      'Disk',
      'Hourly',
      'Available'
    ]
  });

  items.forEach((item) => {
    table.push([
      String(item.row),
      item.sku,
      item.plan,
      item.image,
      formatCell(item.config.vcpu),
      formatMemory(item.config.ram),
      formatGpu(item.config.gpu),
      formatDisk(item.config.disk_gb, item.config.series),
      formatHourlyPrice(item.hourly.price_per_hour, item.currency),
      item.available_inventory ? 'yes' : 'no'
    ]);
  });

  return table.toString();
}

export function formatNodeCatalogCommittedOptionsTable(
  items: NodeCatalogPlanItem[]
): string {
  const table = buildTable({
    head: [
      'Config #',
      'SKU',
      'Config',
      'Committed Plan ID',
      'Term',
      'Total Price'
    ]
  });

  for (const item of items) {
    for (const option of item.committed_options) {
      table.push([
        String(item.row),
        item.sku,
        formatConfigSummary(item),
        String(option.id),
        formatCommittedTerm(option.days),
        formatPrice(option.total_price, item.currency)
      ]);
    }
  }

  return table.toString();
}

function formatGpu(gpu: NodeCatalogGpuSummary | null): string {
  if (gpu === null) {
    return '';
  }

  return gpu.count === null ? gpu.type : `${gpu.count}x ${gpu.type}`;
}

function formatCell(value: number | string | null | undefined): string {
  return value == null ? '' : String(value);
}

function formatConfigSummary(item: NodeCatalogPlanItem): string {
  return [
    formatQuantity(item.config.vcpu, 'vCPU'),
    formatQuantity(trimNumericString(item.config.ram), 'GB'),
    formatDisk(item.config.disk_gb, item.config.series)
  ]
    .filter((part) => part.length > 0)
    .join(' / ');
}

function formatCommittedTerm(days: number | null): string {
  return days === null ? '' : `${days} days`;
}

function formatDisk(
  value: number | null,
  series: string | null | undefined
): string {
  if (value === 0 && isCustomStorageSeries(series)) {
    return 'N/A';
  }

  return formatQuantity(value, 'GB');
}

function formatHourlyPrice(
  value: number | null,
  currency: string | null
): string {
  if (value === null) {
    return '';
  }

  const price = currency === null ? String(value) : `${value} ${currency}`;
  return `${price}/hr`;
}

function formatMemory(value: string | null): string {
  const normalizedValue = trimNumericString(value);
  return normalizedValue === null ? '' : `${normalizedValue} GB`;
}

function formatPrice(
  value: number | null | undefined,
  currency: string | null | undefined
): string {
  if (value === undefined || value === null) {
    return '';
  }

  return currency == null ? String(value) : `${value} ${currency}`;
}

function hasVisibleValue(value: string): boolean {
  return value.trim().length > 0;
}

export function formatNodeCatalogOsResult(
  result: Extract<NodeCommandResult, { action: 'os-list' }>
): string {
  const entries = result.entries;
  if (entries.length === 0) {
    return 'No OS catalog rows found.\n';
  }

  return (
    `${formatNodeCatalogOsTable(entries)}\n\nUse one row with:\n` +
    `${formatMyAccountCommand('node plan list --display-category <value> --category <value> --os <value> --os-version <value>')}\n`
  );
}

export function formatNodeCatalogPlansResult(
  result: Extract<NodeCommandResult, { action: 'plan-list' }>
): string {
  const filterSummary = formatNodeCatalogFilterSummary(result.query);
  const familySummary = formatNodeCatalogFamiliesSummary(
    result.summary,
    result.items
  );
  if (result.items.length === 0) {
    return [filterSummary, familySummary, formatNodeCatalogEmptyMessage(result)]
      .filter((section) => section.length > 0)
      .join('\n\n')
      .concat('\n');
  }

  const sections = [
    filterSummary,
    ...(familySummary.length === 0 ? [] : [familySummary]),
    'Candidate Configs',
    formatNodeCatalogPlansTable(result.items)
  ];

  if (result.query.billing_type !== 'hourly') {
    sections.push(formatCommittedOptionsSection(result.items));
  }

  sections.push(
    formatNodeCatalogCreateExamples(result.items, result.query.billing_type)
  );

  return `${sections.join('\n\n')}\n`;
}

function formatCommittedOptionsSection(items: NodeCatalogPlanItem[]): string {
  const hasCommittedOptions = items.some(
    (item) => item.committed_options.length > 0
  );

  if (!hasCommittedOptions) {
    return 'Committed Options by Config\nNo committed options found for the selected configs.';
  }

  return `Committed Options by Config\n${formatNodeCatalogCommittedOptionsTable(items)}`;
}

function formatNodeCatalogFilterSummary(query: NodeCatalogPlansQuery): string {
  const filters = [
    `OS=${query.os} ${query.osversion}`,
    `Billing=${query.billing_type}`
  ];

  if (query.family !== undefined) {
    filters.push(`Family=${query.family}`);
  }

  if (query.gpu_type !== undefined) {
    filters.push(`GPU=${query.gpu_type}`);
  }

  if (query.min_vcpu !== undefined) {
    filters.push(`vCPU>=${query.min_vcpu}`);
  }

  if (query.min_ram_gb !== undefined) {
    filters.push(`RAM>=${query.min_ram_gb} GB`);
  }

  return `Filters: ${filters.join(', ')}`;
}

function formatNodeCatalogFamiliesSummary(
  summary: NodeCatalogPlansSummary | undefined,
  items: NodeCatalogPlanItem[]
): string {
  const availableFamilies =
    summary?.available_families ?? collectVisibleFamiliesFromItems(items);

  return availableFamilies.length === 0
    ? ''
    : `Available Families: ${availableFamilies.join(', ')}`;
}

function formatNodeCatalogEmptyMessage(
  result: Extract<NodeCommandResult, { action: 'plan-list' }>
): string {
  const emptyReason = result.summary?.empty_reason;

  switch (emptyReason) {
    case 'no_committed':
      return 'No committed plan options found for the selected OS row.';
    case 'no_committed_for_family':
      return `No committed plan options found for family ${result.query.family}.`;
    case 'no_family_match':
      return `No configs were found for family ${result.query.family}.`;
    case 'no_filter_match':
      return 'No configs match the --gpu-type, --min-vcpu and --min-ram filters. Loosen or drop a filter.';
    case 'no_plans':
      return 'No plans found for the selected OS row.';
    default:
      return formatFallbackNodeCatalogEmptyMessage(result.query);
  }
}

function formatNodeCatalogCreateExamples(
  items: NodeCatalogPlanItem[],
  billingType: NodeCatalogBillingType
): string {
  const committedExample = findCommittedCreateExample(items);
  const hourlyExampleItem = committedExample?.item ?? items[0]!;
  const exampleLines = [
    `Create hourly from config #${hourlyExampleItem.row}:`,
    buildHourlyCreateExample(hourlyExampleItem)
  ];

  if (items.some((item) => isCustomStorageSeries(item.config.series))) {
    exampleLines.push(
      '',
      `E1/E1WC configs also require --disk <size-gb>. ${formatCustomStorageDiskHint()}`
    );
  }

  if (billingType !== 'hourly') {
    if (committedExample === undefined) {
      exampleLines.push(
        '',
        'Committed create example unavailable because the selected configs returned no committed options.'
      );
    } else {
      exampleLines.push(
        '',
        `Create committed from config #${committedExample.item.row}:`,
        buildCommittedCreateExample(
          committedExample.item,
          committedExample.option.id
        )
      );
    }
  }

  return exampleLines.join('\n');
}

function findCommittedCreateExample(items: NodeCatalogPlanItem[]):
  | {
      item: NodeCatalogPlanItem;
      option: NodeCatalogPlanItem['committed_options'][number];
    }
  | undefined {
  for (const item of items) {
    const option = item.committed_options[0];
    if (option !== undefined) {
      return { item, option };
    }
  }

  return undefined;
}

function buildHourlyCreateExample(item: NodeCatalogPlanItem): string {
  return formatMyAccountCommand(buildNodeCreateExample(item));
}

function buildCommittedCreateExample(
  item: NodeCatalogPlanItem,
  committedPlanId: number
): string {
  return (
    `${formatMyAccountCommand(buildNodeCreateExample(item))} ` +
    `--billing-type committed --committed-plan-id ${committedPlanId}`
  );
}

function buildNodeCreateExample(item: NodeCatalogPlanItem): string {
  return [
    'node',
    'create',
    '--name',
    '<name>',
    '--plan',
    item.plan,
    '--image',
    item.image,
    ...(isCustomStorageSeries(item.config.series)
      ? ['--disk', String(CUSTOM_STORAGE_DEFAULT_DISK_GB)]
      : [])
  ].join(' ');
}

function formatQuantity(value: number | string | null, unit: string): string {
  if (value === null) {
    return '';
  }

  return `${value} ${unit}`;
}

function trimNumericString(value: string | null): string | null {
  if (value === null) {
    return null;
  }

  const normalizedValue = Number.parseFloat(value);
  return Number.isFinite(normalizedValue) ? normalizedValue.toString() : value;
}

function collectVisibleFamiliesFromItems(
  items: NodeCatalogPlanItem[]
): string[] {
  return [...new Set(items.map((item) => item.config.family))]
    .filter((family): family is string => family !== null)
    .sort((left, right) => left.localeCompare(right));
}

function formatFallbackNodeCatalogEmptyMessage(
  query: NodeCatalogPlansQuery
): string {
  if (query.family !== undefined) {
    return `No configs were found for family ${query.family}.`;
  }

  return query.billing_type === 'committed'
    ? 'No committed plan options found for the selected OS row.'
    : 'No plans found for the selected OS row.';
}
