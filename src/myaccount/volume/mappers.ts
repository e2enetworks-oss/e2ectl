// Turns API volume responses into command results.
import { normalizeOptionalString } from './normalizers.js';
import type {
  VolumeAttachmentItem,
  VolumeDetailItem,
  VolumeListItem,
  VolumeSummary
} from './types.js';

export function normalizeVolumeListItem(item: VolumeSummary): VolumeListItem {
  const attachment = normalizeAttachment(item.vm_detail);
  const sizeLabel = normalizeOptionalString(item.size_string) ?? null;

  return {
    attached: attachment !== null,
    attachment,
    id: item.block_id,
    name: item.name,
    size_gb: parseSizeLabelToGb(sizeLabel),
    size_label: sizeLabel,
    status: item.status
  };
}

export function normalizeVolumeDetailItem(
  item: VolumeSummary
): VolumeDetailItem {
  return {
    ...normalizeVolumeListItem(item),
    exporting_to_eos: item.is_block_storage_exporting_to_eos ?? false,
    snapshot_exists: item.snapshot_exist ?? false
  };
}

function normalizeAttachment(
  attachment: VolumeSummary['vm_detail']
): VolumeAttachmentItem | null {
  if (attachment === undefined) {
    return null;
  }

  const normalized: VolumeAttachmentItem = {
    node_id: attachment.node_id ?? null,
    vm_id: attachment.vm_id ?? null,
    vm_name: normalizeOptionalString(attachment.vm_name) ?? null
  };

  return normalized.node_id === null &&
    normalized.vm_id === null &&
    normalized.vm_name === null
    ? null
    : normalized;
}

function parseSizeLabelToGb(sizeLabel: string | null): number | null {
  if (sizeLabel === null) {
    return null;
  }

  const match = /^([\d.]+)\s*(GB|TB)$/i.exec(sizeLabel);
  if (match === null) {
    return null;
  }

  const numericValue = Number(match[1]);
  if (!Number.isFinite(numericValue)) {
    return null;
  }

  const unit = match[2];
  if (unit === undefined) {
    return null;
  }

  return unit.toUpperCase() === 'TB'
    ? Math.round(numericValue * 1000)
    : Math.round(numericValue);
}
