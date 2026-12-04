import { buildTable } from '../../core/table.js';

import { formatMyAccountCommand } from '../api.js';
import { formatSnapshotResult } from '../snapshot/index.js';
import { stableStringify, type JsonValue } from '../../core/json.js';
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
  NodeCreateResult,
  NodeDetails,
  NodeSummary
} from './types.js';
import type {
  NodeCreateBillingSummary,
  NodeActionStatusSummary,
  NodeCommandResult,
  NodePowerOffCommandResult,
  NodePowerOnCommandResult,
  NodeProtectionCommandResult,
  NodeRebootCommandResult,
  NodeResolvedSshKeySummary,
  NodeSaveImageCommandResult,
  NodeSnapshotCommandResult,
  NodeCatalogPlansSummary
} from './service.js';

export function renderNodeSnapshotResult(
  result: NodeSnapshotCommandResult,
  json: boolean
): string {
  if (json) {
    return result.action === 'image-create'
      ? renderImageCreateJson(result)
      : renderJson(result);
  }

  if (result.action !== 'image-create') {
    return formatSnapshotResult('node', result.node_id, result);
  }

  return `Saving snapshot ${result.snapshot_id} of node ${result.node_id} as image "${result.image_name}". The node is not changed.\nWhen it shows in ${formatMyAccountCommand('image list')}, create a node from it with ${formatMyAccountCommand('node create --image <catalog-image> --saved-image-template-id <template-id>')}.\n`;
}

export function renderNodeResult(
  result: NodeCommandResult,
  json: boolean
): string {
  return json ? renderNodeJson(result) : renderNodeHuman(result);
}

export function formatNodesTable(nodes: NodeSummary[]): string {
  const table = buildTable({
    head: ['ID', 'Name', 'Status', 'Plan', 'Public IP', 'Private IP']
  });

  for (const node of nodes) {
    table.push([
      String(node.id),
      node.name,
      node.status,
      node.plan,
      node.public_ip_address ?? '',
      node.private_ip_address ?? ''
    ]);
  }

  return table.toString();
}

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

export function formatNodeDetails(node: NodeDetails): string {
  const rows: Array<[string, string]> = [
    ['ID', String(node.id)],
    ['Name', node.name],
    ['Status', node.status],
    ['Plan', node.plan],
    ['Public IP', node.public_ip_address ?? ''],
    ['Private IP', node.private_ip_address ?? ''],
    ['Location', node.location ?? ''],
    ['Created At', node.created_at ?? ''],
    ['Disk', node.disk ?? ''],
    ['Memory', node.memory ?? ''],
    ['vCPUs', node.vcpus ?? ''],
    [
      'Deletion Protection',
      node.is_accidental_protection === true ? 'on' : 'off'
    ]
  ];

  return rows.map(([label, value]) => `${label}: ${value}`).join('\n');
}

export function formatNodeCreateResult(result: NodeCreateResult): string {
  const lines = [
    `Requested: ${result.total_number_of_node_requested}`,
    `Created: ${result.total_number_of_node_created}`
  ];

  if (result.node_create_response.length > 0) {
    lines.push('', formatNodesTable(result.node_create_response));
  }

  return lines.join('\n');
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

function formatNodeActionSummary(result: NodeActionStatusSummary): string[] {
  return [
    `Action ID: ${result.action_id}`,
    `Status: ${result.status}`,
    `Created At: ${result.created_at}`,
    ...(result.image_id === null ? [] : [`Image ID: ${result.image_id}`])
  ];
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

function formatResolvedSshKeys(keys: NodeResolvedSshKeySummary[]): string {
  return keys.map((key) => `${key.label} (${key.id})`).join(', ');
}

function formatNodeCreateBilling(billing: NodeCreateBillingSummary): string[] {
  return [
    `Billing Type: ${billing.billing_type}`,
    ...(billing.committed_plan_id === undefined
      ? []
      : [`Committed Plan ID: ${billing.committed_plan_id}`]),
    ...(billing.post_commit_behavior === undefined
      ? []
      : [`Post-Commit Behavior: ${billing.post_commit_behavior}`])
  ];
}

function hasVisibleValue(value: string): boolean {
  return value.trim().length > 0;
}

// Attach and detach results share a similar shape, so they are rendered in a
// separate switch to keep each switch short.
type NodeAttachmentCommandResult = Extract<
  NodeCommandResult,
  {
    action:
      | 'security-group-attach'
      | 'security-group-detach'
      | 'ssh-key-attach'
      | 'volume-attach'
      | 'volume-detach'
      | 'vpc-attach'
      | 'vpc-detach';
  }
>;

function renderNodeHuman(result: NodeCommandResult): string {
  if (isSimpleNodeAction(result)) {
    return formatNodeSimpleActionResult(result);
  }

  switch (result.action) {
    case 'os-list':
      return formatNodeCatalogOsResult(result);
    case 'plan-list':
      return formatNodeCatalogPlansResult(result);
    case 'create':
      return (
        formatNodeCreateBilling(result.billing)
          .concat('', [formatNodeCreateResult(result.result)])
          .concat(
            result.node === undefined
              ? []
              : [
                  '',
                  `Node ${result.node.id} is running.`,
                  formatNodeDetails(result.node)
                ]
          )
          .join('\n') + '\n'
      );
    case 'delete':
      return formatNodeDeleteResult(result);
    case 'get':
      return `${formatNodeDetails(result.node)}\n`;
    case 'list':
      return result.nodes.length === 0
        ? 'No nodes found.\n'
        : `${formatNodesTable(sortNodeSummariesById(result.nodes))}\n`;
    case 'public-ip-detach':
      return formatNodePublicIpDetachResult(result);
    case 'image-create':
      return (
        [
          `Requested save image for node ${result.node_id} as ${result.image_name}.`
        ]
          .concat(formatNodeActionSummary(result.result))
          .join('\n') + '\n'
      );
    case 'upgrade':
      return formatNodeUpgradeResult(result);
    default:
      return renderNodeAttachmentHuman(result);
  }
}

// Actions whose result is only the node and the action status.
type NodeSimpleActionResult =
  | NodePowerOffCommandResult
  | NodePowerOnCommandResult
  | NodeProtectionCommandResult
  | NodeRebootCommandResult;

const SIMPLE_ACTION_LABELS: Record<NodeSimpleActionResult['action'], string> = {
  'power-off': 'Requested power off',
  'power-on': 'Requested power on',
  protect: 'Turned on deletion protection',
  reboot: 'Requested reboot',
  unprotect: 'Turned off deletion protection'
};

function isSimpleNodeAction(
  result: NodeCommandResult
): result is NodeSimpleActionResult {
  return result.action in SIMPLE_ACTION_LABELS;
}

function formatNodeSimpleActionResult(result: NodeSimpleActionResult): string {
  return (
    [`${SIMPLE_ACTION_LABELS[result.action]} for node ${result.node_id}.`]
      .concat(formatNodeActionSummary(result.result))
      .join('\n') + '\n'
  );
}

function renderNodeAttachmentHuman(
  result: NodeAttachmentCommandResult
): string {
  switch (result.action) {
    case 'security-group-attach':
      return (
        [
          `Requested security-group attach for node ${result.node_id}.`,
          `Security Group IDs: ${result.security_group_ids.join(', ')}`,
          `Message: ${result.result.message}`
        ].join('\n') + '\n'
      );
    case 'security-group-detach':
      return (
        [
          `Requested security-group detach for node ${result.node_id}.`,
          `Security Group IDs: ${result.security_group_ids.join(', ')}`,
          `Message: ${result.result.message}`
        ].join('\n') + '\n'
      );
    case 'ssh-key-attach':
      return (
        [
          `Requested SSH key attach for node ${result.node_id}.`,
          `SSH Keys: ${formatResolvedSshKeys(result.ssh_keys)}`
        ]
          .concat(formatNodeActionSummary(result.result))
          .join('\n') + '\n'
      );
    case 'volume-attach':
      return (
        [
          `Requested volume attach for node ${result.node_id}.`,
          `Volume ID: ${result.volume.id}`,
          `Message: ${result.result.message}`
        ].join('\n') + '\n'
      );
    case 'volume-detach':
      return (
        [
          `Requested volume detach for node ${result.node_id}.`,
          `Volume ID: ${result.volume.id}`,
          `Message: ${result.result.message}`
        ].join('\n') + '\n'
      );
    case 'vpc-attach':
      return formatNodeVpcResult(result);
    case 'vpc-detach':
      return formatNodeVpcResult(result);
  }
}

function formatNodeCatalogOsResult(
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

function formatNodeCatalogPlansResult(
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

function formatNodeVpcResult(
  result: Extract<NodeCommandResult, { action: 'vpc-attach' | 'vpc-detach' }>
): string {
  const verb = result.action === 'vpc-attach' ? 'attach' : 'detach';
  const lines = [
    `Requested VPC ${verb} for node ${result.node_id}.`,
    `VPC ID: ${result.vpc.id}`,
    `VPC Name: ${result.vpc.name}`
  ];

  if (result.vpc.subnet_id !== null) {
    lines.push(`Subnet ID: ${result.vpc.subnet_id}`);
  }

  if (result.vpc.private_ip !== null) {
    lines.push(`Private IP: ${result.vpc.private_ip}`);
  }

  lines.push(`Message: ${result.result.message}`);

  return `${lines.join('\n')}\n`;
}

function renderNodeJson(result: NodeCommandResult): string {
  if (isSimpleNodeAction(result)) {
    return renderJson({
      action: result.action,
      node_id: result.node_id,
      result: normalizeNodeActionJson(result.result)
    });
  }

  switch (result.action) {
    case 'os-list':
      return renderJson({
        action: 'os-list',
        entries: result.entries
      });
    case 'plan-list':
      return renderNodeCatalogPlansJson(result);
    case 'create':
      return renderNodeCreateJson(result);
    case 'delete':
      return renderNodeDeleteJson(result);
    case 'get':
      return renderJson({
        action: 'get',
        node: result.node
      });
    case 'list':
      return renderJson({
        action: 'list',
        items: sortNodeSummariesById(result.nodes),
        total_count: result.total_count ?? null,
        total_page_number: result.total_page_number ?? null
      });
    case 'public-ip-detach':
      return renderNodePublicIpDetachJson(result);
    case 'image-create':
      return renderImageCreateJson(result);
    case 'upgrade':
      return renderNodeUpgradeJson(result);
    default:
      return renderNodeAttachmentJson(result);
  }
}

function renderNodeAttachmentJson(result: NodeAttachmentCommandResult): string {
  switch (result.action) {
    case 'security-group-attach':
      return renderJson({
        action: 'security-group-attach',
        node_id: result.node_id,
        result: {
          message: result.result.message
        },
        security_group_ids: result.security_group_ids
      });
    case 'security-group-detach':
      return renderJson({
        action: 'security-group-detach',
        node_id: result.node_id,
        result: {
          message: result.result.message
        },
        security_group_ids: result.security_group_ids
      });
    case 'ssh-key-attach':
      return renderJson({
        action: 'ssh-key-attach',
        node_id: result.node_id,
        result: normalizeNodeActionJson(result.result),
        ssh_keys: result.ssh_keys.map((key) => ({
          id: key.id,
          label: key.label
        }))
      });
    case 'volume-attach':
      return renderJson({
        action: 'volume-attach',
        node_id: result.node_id,
        node_vm_id: result.node_vm_id,
        result: {
          message: result.result.message
        },
        volume: {
          id: result.volume.id
        }
      });
    case 'volume-detach':
      return renderJson({
        action: 'volume-detach',
        node_id: result.node_id,
        node_vm_id: result.node_vm_id,
        result: {
          message: result.result.message
        },
        volume: {
          id: result.volume.id
        }
      });
    case 'vpc-attach':
      return renderJson({
        action: 'vpc-attach',
        node_id: result.node_id,
        result: {
          message: result.result.message,
          project_id: result.result.project_id
        },
        vpc: {
          id: result.vpc.id,
          name: result.vpc.name,
          private_ip: result.vpc.private_ip,
          subnet_id: result.vpc.subnet_id
        }
      });
    case 'vpc-detach':
      return renderJson({
        action: 'vpc-detach',
        node_id: result.node_id,
        result: {
          message: result.result.message,
          project_id: result.result.project_id
        },
        vpc: {
          id: result.vpc.id,
          name: result.vpc.name,
          private_ip: result.vpc.private_ip,
          subnet_id: result.vpc.subnet_id
        }
      });
  }
}

function renderNodeCatalogPlansJson(
  result: Extract<NodeCommandResult, { action: 'plan-list' }>
): string {
  return renderJson({
    action: 'plan-list',
    items: result.items.map((item) => ({
      available_inventory: item.available_inventory,
      committed_options: item.committed_options.map((option) => ({
        days: option.days,
        id: option.id,
        name: option.name,
        total_price: option.total_price
      })),
      config: {
        disk_gb: item.config.disk_gb,
        family: item.config.family,
        gpu: item.config.gpu,
        ram: item.config.ram,
        series: item.config.series,
        vcpu: item.config.vcpu
      },
      currency: item.currency,
      hourly: {
        minimum_billing_amount: item.hourly.minimum_billing_amount,
        price_per_hour: item.hourly.price_per_hour,
        price_per_month: item.hourly.price_per_month
      },
      image: item.image,
      plan: item.plan,
      row: item.row,
      sku: item.sku
    })),
    query: result.query
  });
}

function renderNodeCreateJson(
  result: Extract<NodeCommandResult, { action: 'create' }>
): string {
  return renderJson({
    action: 'create',
    billing: {
      billing_type: result.billing.billing_type,
      ...(result.billing.committed_plan_id === undefined
        ? {}
        : {
            committed_plan_id: result.billing.committed_plan_id
          }),
      ...(result.billing.post_commit_behavior === undefined
        ? {}
        : {
            post_commit_behavior: result.billing.post_commit_behavior
          })
    },
    created: result.result.total_number_of_node_created,
    ...(result.node === undefined ? {} : { node: result.node }),
    items: result.result.node_create_response,
    requested: result.result.total_number_of_node_requested
  });
}

function renderNodeDeleteJson(
  result: Extract<NodeCommandResult, { action: 'delete' }>
): string {
  return renderJson(
    result.cancelled
      ? {
          action: 'delete',
          cancelled: true,
          node_id: result.node_id,
          reserve_public_ip_requested: result.reserve_public_ip_requested
        }
      : {
          action: 'delete',
          cancelled: false,
          message: result.message ?? '',
          node_id: result.node_id,
          reserve_public_ip_requested: result.reserve_public_ip_requested
        }
  );
}

function renderNodePublicIpDetachJson(
  result: Extract<NodeCommandResult, { action: 'public-ip-detach' }>
): string {
  return renderJson(
    'cancelled' in result
      ? {
          action: 'public-ip-detach',
          cancelled: true,
          node_id: result.node_id,
          public_ip: result.public_ip
        }
      : {
          action: 'public-ip-detach',
          message: result.message,
          node_id: result.node_id,
          public_ip: result.public_ip
        }
  );
}

function renderNodeUpgradeJson(
  result: Extract<NodeCommandResult, { action: 'upgrade' }>
): string {
  return renderJson(
    'cancelled' in result
      ? {
          action: 'upgrade',
          cancelled: true,
          image_kept: result.image_kept,
          node_id: result.node_id,
          requested: {
            image: result.requested.image,
            plan: result.requested.plan
          }
        }
      : {
          action: 'upgrade',
          details: {
            location: result.details.location,
            new_node_image_id: result.details.new_node_image_id,
            old_node_image_id: result.details.old_node_image_id,
            vm_id: result.details.vm_id
          },
          image_kept: result.image_kept,
          message: result.message,
          node_id: result.node_id,
          requested: {
            image: result.requested.image,
            plan: result.requested.plan
          }
        }
  );
}

// Both ways of creating an image (from the node, or from one of its
// snapshots with --snapshot-id) emit the same keys; each fills what its API
// call returns and leaves the rest null.
function renderImageCreateJson(
  result:
    | NodeSaveImageCommandResult
    | Extract<NodeSnapshotCommandResult, { action: 'image-create' }>
): string {
  return renderJson({
    action: 'image-create',
    image_name: result.image_name,
    message: 'message' in result ? result.message : null,
    node_id: result.node_id,
    result: 'result' in result ? normalizeNodeActionJson(result.result) : null,
    snapshot_id: 'snapshot_id' in result ? result.snapshot_id : null
  });
}

function renderJson(value: unknown): string {
  return `${stableStringify(value as JsonValue)}\n`;
}

function formatNodeDeleteResult(
  result: Extract<NodeCommandResult, { action: 'delete' }>
): string {
  if (result.cancelled) {
    return 'Deletion cancelled.\n';
  }

  const lines = [
    `Requested deletion for node ${result.node_id}.`,
    'The node may remain visible as Terminating for a short time.',
    ...formatOptionalApiMessage(result.message)
  ];

  if (result.reserve_public_ip_requested) {
    lines.push('Reserved Public IP: requested.');
  }

  return `${lines.join('\n')}\n`;
}

function formatNodeUpgradeResult(
  result: Extract<NodeCommandResult, { action: 'upgrade' }>
): string {
  if ('cancelled' in result) {
    return (
      [
        'Node upgrade cancelled.',
        `Node ID: ${result.node_id}`,
        `Target Plan: ${result.requested.plan}`,
        `Target Image: ${formatTargetImage(result)}`
      ].join('\n') + '\n'
    );
  }

  const lines = [
    `Requested node upgrade for node ${result.node_id}.`,
    `Target Plan: ${result.requested.plan}`,
    `Target Image: ${formatTargetImage(result)}`,
    `Message: ${result.message}`
  ];

  if (result.details.vm_id !== null) {
    lines.push(`VM ID: ${result.details.vm_id}`);
  }

  if (result.details.location !== null) {
    lines.push(`Location: ${result.details.location}`);
  }

  if (result.details.old_node_image_id !== null) {
    lines.push(`Old Node Image ID: ${result.details.old_node_image_id}`);
  }

  if (result.details.new_node_image_id !== null) {
    lines.push(`New Node Image ID: ${result.details.new_node_image_id}`);
  }

  return `${lines.join('\n')}\n`;
}

function formatTargetImage(
  result: Extract<NodeCommandResult, { action: 'upgrade' }>
): string {
  return result.image_kept
    ? `${result.requested.image} (kept from the node)`
    : result.requested.image;
}

function formatOptionalApiMessage(message: string | undefined): string[] {
  const normalized = message?.trim();
  if (normalized === undefined || normalized.length === 0) {
    return [];
  }

  return normalized.toLowerCase() === 'success'
    ? []
    : [`Message: ${normalized}`];
}

function formatNodePublicIpDetachResult(
  result: Extract<NodeCommandResult, { action: 'public-ip-detach' }>
): string {
  if ('cancelled' in result) {
    return (
      [
        `Cancelled public IP detach for node ${result.node_id}.`,
        `Public IP: ${result.public_ip}`
      ].join('\n') + '\n'
    );
  }

  return (
    [
      `Requested public IP detach for node ${result.node_id}.`,
      `Public IP: ${result.public_ip}`,
      `Message: ${result.message}`,
      'Warning: This node may no longer be publicly reachable.'
    ].join('\n') + '\n'
  );
}

function sortNodeSummariesById(nodes: NodeSummary[]): NodeSummary[] {
  return [...nodes].sort((left, right) => left.id - right.id);
}

function normalizeNodeActionJson(result: NodeActionStatusSummary): JsonValue {
  return {
    action_id: result.action_id,
    created_at: result.created_at,
    image_id: result.image_id,
    status: result.status
  };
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
