import {
  resolveStoredCredentials,
  type ConfigFile,
  type ResolvedCredentials
} from '../../config/index.js';
import { formatMyAccountCommand } from '../api.js';
import { confirmUnlessForced } from '../../core/confirm.js';
import { CliError, EXIT_CODES, isAppError } from '../../core/errors.js';
import { normalizeSnapshotId, toSnapshotItem } from '../snapshot/index.js';
import {
  assertCanDelete,
  assertCanGrowTo,
  assertListedSize,
  assertVolumeId,
  requireAttachedVmId
} from './checks.js';
import type { VolumeClient } from './client.js';
import {
  buildVolumeCreateRequest,
  normalizeCreatedVolume,
  normalizeVolumeCreateBilling,
  normalizeVolumeCreatePayloadInput,
  resolveVolumeCommittedPlan,
  selectVolumeCreatePlan,
  summarizeRequestedVolume,
  summarizeResolvedVolumePlan,
  summarizeVolumeCreateBilling
} from './create.js';
import {
  normalizeVolumeDetailItem,
  normalizeVolumeListItem
} from './mappers.js';
import { normalizePositiveInteger } from './normalizers.js';
import { summarizeVolumePlans } from './plans.js';
import type {
  VolumeContextOptions,
  VolumeCreateCommandResult,
  VolumeCreateOptions,
  VolumeDeleteCommandResult,
  VolumeDeleteOptions,
  VolumeGetCommandResult,
  VolumeListCommandResult,
  VolumePlansCommandResult,
  VolumePlansOptions,
  VolumeResizeCommandResult,
  VolumeResizeOptions,
  VolumeSnapshotCommandResult,
  VolumeSnapshotDeleteOptions,
  VolumeSummary
} from './types.js';
import { normalizeRequiredString } from '../../core/normalize.js';

const VOLUME_LIST_PAGE_SIZE = 100;
const VOLUME_LIST_MAX_PAGES = 500;

interface VolumeStore {
  readonly configPath: string;
  read(): Promise<ConfigFile>;
}

export interface VolumeServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createVolumeClient(credentials: ResolvedCredentials): VolumeClient;
  isInteractive: boolean;
  store: VolumeStore;
}

export class VolumeService {
  constructor(private readonly dependencies: VolumeServiceDependencies) {}

  async createVolume(
    options: VolumeCreateOptions
  ): Promise<VolumeCreateCommandResult> {
    const input = normalizeVolumeCreatePayloadInput(options);
    const billing = normalizeVolumeCreateBilling(options, input.sizeGb);

    const client = await this.createClient(options);
    const plans = summarizeVolumePlans(await client.listVolumePlans());
    const selectedPlan = selectVolumeCreatePlan(plans, input.sizeGb);
    const committedPlan = resolveVolumeCommittedPlan(selectedPlan, billing);
    const request = buildVolumeCreateRequest(input, billing, selectedPlan.iops);
    const result = await client.createVolume(request);

    return {
      action: 'create',
      billing: summarizeVolumeCreateBilling(billing, committedPlan),
      requested: summarizeRequestedVolume(input),
      resolved_plan: summarizeResolvedVolumePlan(selectedPlan),
      volume: normalizeCreatedVolume(result)
    };
  }

  async deleteVolume(
    volumeId: string,
    options: VolumeDeleteOptions
  ): Promise<VolumeDeleteCommandResult> {
    const normalizedVolumeId = assertVolumeId(volumeId);

    if (!(options.force ?? false)) {
      assertCanDelete(this.dependencies.isInteractive, 'volume');
      const confirmed = await this.dependencies.confirm(
        `Delete volume ${normalizedVolumeId}? This cannot be undone.`
      );

      if (!confirmed) {
        return {
          action: 'delete',
          cancelled: true,
          volume_id: normalizedVolumeId
        };
      }
    }

    const client = await this.createClient(options);

    try {
      const result = await client.deleteVolume(normalizedVolumeId);

      return {
        action: 'delete',
        cancelled: false,
        message: result.message,
        volume_id: normalizedVolumeId
      };
    } catch (error: unknown) {
      if (isVolumeDeleteTimeout(error)) {
        try {
          if (!(await volumeStillExists(client, normalizedVolumeId))) {
            return {
              action: 'delete',
              cancelled: false,
              message: 'Block Storage Deleted',
              volume_id: normalizedVolumeId
            };
          }
        } catch {
          // Fall through to preserve the original delete timeout when
          // reconciliation cannot determine the final state.
        }
      }

      throw error;
    }
  }

  async getVolume(
    volumeId: string,
    options: VolumeContextOptions
  ): Promise<VolumeGetCommandResult> {
    const normalizedVolumeId = assertVolumeId(volumeId);
    const client = await this.createClient(options);

    return {
      action: 'get',
      volume: normalizeVolumeDetailItem(
        await client.getVolume(normalizedVolumeId)
      )
    };
  }

  async listVolumePlans(
    options: VolumePlansOptions
  ): Promise<VolumePlansCommandResult> {
    const client = await this.createClient(options);
    const requestedSizeGb =
      options.size === undefined
        ? null
        : normalizePositiveInteger(options.size, 'Size', '--size');
    const availableOnly = options.availableOnly ?? false;
    const summarizedPlans = summarizeVolumePlans(
      await client.listVolumePlans()
    );
    const sizeMatchedPlans =
      requestedSizeGb === null
        ? summarizedPlans
        : summarizedPlans.filter((plan) => plan.size_gb === requestedSizeGb);

    if (requestedSizeGb !== null && sizeMatchedPlans.length === 0) {
      throw new CliError(
        `No volume plan matches ${requestedSizeGb} GB in the selected location.`,
        {
          code: 'VOLUME_PLAN_NOT_FOUND',
          exitCode: EXIT_CODES.usage,
          suggestion: `Run ${formatMyAccountCommand('volume plan list')} to inspect available sizes, then retry with one of the listed GB values.`
        }
      );
    }

    const filteredPlans = availableOnly
      ? sizeMatchedPlans.filter((plan) => plan.available)
      : sizeMatchedPlans;

    if (
      requestedSizeGb !== null &&
      availableOnly &&
      sizeMatchedPlans.length > 0 &&
      filteredPlans.length === 0
    ) {
      throw new CliError(
        `Volume size ${requestedSizeGb} GB is currently unavailable in inventory.`,
        {
          code: 'UNAVAILABLE_VOLUME_PLAN',
          exitCode: EXIT_CODES.usage,
          suggestion:
            'Remove --available-only to inspect that size, or choose another size marked as available.'
        }
      );
    }

    return {
      action: 'plan-list',
      filters: {
        available_only: availableOnly,
        size_gb: requestedSizeGb
      },
      items: filteredPlans,
      total_count: filteredPlans.length
    };
  }

  async listVolumes(
    options: VolumeContextOptions
  ): Promise<VolumeListCommandResult> {
    const client = await this.createClient(options);
    const items: VolumeSummary[] = [];
    let currentPage = 1;
    let totalCount = 0;
    let totalPageNumber = 1;

    do {
      const page = await client.listVolumes(currentPage, VOLUME_LIST_PAGE_SIZE);
      items.push(...page.items);
      totalCount = page.total_count ?? items.length;
      totalPageNumber = page.total_page_number ?? 1;
      currentPage += 1;

      if (currentPage > VOLUME_LIST_MAX_PAGES) {
        throw new CliError(
          `Volume list exceeded the maximum page limit (${VOLUME_LIST_MAX_PAGES}).`,
          {
            code: 'PAGINATION_LIMIT_EXCEEDED',
            exitCode: EXIT_CODES.general,
            suggestion:
              'The API returned an unexpectedly large result set. Retry the command or contact support.'
          }
        );
      }
    } while (currentPage <= totalPageNumber);

    return {
      action: 'list',
      items: items.map((item) => normalizeVolumeListItem(item)),
      total_count: totalCount,
      total_page_number: totalPageNumber
    };
  }

  async resizeVolume(
    volumeId: string,
    options: VolumeResizeOptions
  ): Promise<VolumeResizeCommandResult> {
    const normalizedVolumeId = assertVolumeId(volumeId);
    const sizeGb = normalizePositiveInteger(options.size, 'Size', '--size');
    const client = await this.createClient(options);
    const [volume, plans] = await Promise.all([
      client.getVolume(normalizedVolumeId),
      client.listVolumePlans()
    ]);
    const vmId = requireAttachedVmId(volume, normalizedVolumeId);
    const currentSizeGb = normalizeVolumeDetailItem(volume).size_gb;

    assertCanGrowTo(sizeGb, currentSizeGb, normalizedVolumeId);
    assertListedSize(sizeGb, summarizeVolumePlans(plans));

    const outcome = {
      action: 'resize' as const,
      previous_size_gb: currentSizeGb,
      size_gb: sizeGb,
      volume_id: normalizedVolumeId
    };
    // Volumes only grow, and the bigger size is billed, so ask first.
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Grow volume ${normalizedVolumeId} to ${sizeGb} GB? A volume cannot be shrunk again.`
    );
    if (!confirmed) {
      return { ...outcome, cancelled: true, message: null };
    }

    const result = await client.resizeVolume(normalizedVolumeId, {
      block_storage_size: sizeGb,
      name: volume.name,
      vm_id: vmId
    });

    return {
      ...outcome,
      cancelled: false,
      message: result.message
    };
  }

  async listSnapshots(
    volumeId: string,
    options: VolumeContextOptions
  ): Promise<VolumeSnapshotCommandResult> {
    const normalizedVolumeId = assertVolumeId(volumeId);
    const client = await this.createClient(options);
    // The list answers empty for a volume that does not exist, so look the
    // volume up too, to report a wrong id.
    const [, items] = await Promise.all([
      client.getVolume(normalizedVolumeId),
      client.listSnapshots(normalizedVolumeId)
    ]);

    return {
      action: 'snapshot-list',
      items: items.map((item) => toSnapshotItem(item, 'snapshot_id')),
      volume_id: normalizedVolumeId
    };
  }

  async createSnapshot(
    volumeId: string,
    options: VolumeContextOptions & { name: string }
  ): Promise<VolumeSnapshotCommandResult> {
    const normalizedVolumeId = assertVolumeId(volumeId);
    const name = normalizeRequiredString(options.name, 'Name', '--name');
    const client = await this.createClient(options);
    requireAttachedVmId(
      await client.getVolume(normalizedVolumeId),
      normalizedVolumeId
    );
    const result = await client.createSnapshot(normalizedVolumeId, name);

    return {
      action: 'snapshot-create',
      message: result.message,
      name,
      volume_id: normalizedVolumeId
    };
  }

  async deleteSnapshot(
    volumeId: string,
    snapshotId: string,
    options: VolumeSnapshotDeleteOptions
  ): Promise<VolumeSnapshotCommandResult> {
    const normalizedVolumeId = assertVolumeId(volumeId);
    const normalizedSnapshotId = normalizeSnapshotId(snapshotId, 'snapshot_id');

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Delete snapshot ${normalizedSnapshotId} of volume ${normalizedVolumeId}? This cannot be undone.`
    );
    if (!confirmed) {
      return {
        action: 'snapshot-delete',
        cancelled: true,
        snapshot_id: normalizedSnapshotId,
        volume_id: normalizedVolumeId
      };
    }

    const client = await this.createClient(options);
    const result = await client.deleteSnapshot(
      normalizedVolumeId,
      normalizedSnapshotId
    );

    return {
      action: 'snapshot-delete',
      cancelled: false,
      message: result.message,
      snapshot_id: normalizedSnapshotId,
      volume_id: normalizedVolumeId
    };
  }

  // The safe restore: E2E saves the snapshot as a new volume; the existing
  // volume is not changed.
  async saveSnapshotAsVolume(
    volumeId: string,
    snapshotId: string,
    options: VolumeContextOptions & { name: string }
  ): Promise<VolumeSnapshotCommandResult> {
    const normalizedVolumeId = assertVolumeId(volumeId);
    const normalizedSnapshotId = normalizeSnapshotId(snapshotId, 'snapshot_id');
    const name = normalizeRequiredString(options.name, 'Name', '--name');
    const client = await this.createClient(options);
    const vmId = requireAttachedVmId(
      await client.getVolume(normalizedVolumeId),
      normalizedVolumeId
    );
    const result = await client.saveSnapshotAsVolume(normalizedVolumeId, {
      name,
      snapshot_id: Number(normalizedSnapshotId),
      vm_id: vmId
    });

    return {
      action: 'snapshot-restore',
      message: result.message,
      snapshot_id: normalizedSnapshotId,
      volume_id: normalizedVolumeId,
      volume_name: name
    };
  }

  private async createClient(
    options: VolumeContextOptions
  ): Promise<VolumeClient> {
    const credentials = await resolveStoredCredentials(
      this.dependencies.store,
      options
    );

    return this.dependencies.createVolumeClient(credentials);
  }
}

async function volumeStillExists(
  client: VolumeClient,
  volumeId: number
): Promise<boolean> {
  let currentPage = 1;
  let totalPageNumber = 1;

  do {
    const page = await client.listVolumes(currentPage, VOLUME_LIST_PAGE_SIZE);
    if (page.items.some((item) => item.block_id === volumeId)) {
      return true;
    }

    totalPageNumber = page.total_page_number ?? 1;
    currentPage += 1;

    if (currentPage > VOLUME_LIST_MAX_PAGES) {
      throw new CliError(
        `Volume list exceeded the maximum page limit (${VOLUME_LIST_MAX_PAGES}).`,
        {
          code: 'PAGINATION_LIMIT_EXCEEDED',
          exitCode: EXIT_CODES.general,
          suggestion:
            'The API returned an unexpectedly large result set. Retry the command or contact support.'
        }
      );
    }
  } while (currentPage <= totalPageNumber);

  return false;
}

function isVolumeDeleteTimeout(error: unknown): boolean {
  return isAppError(error) && error.code === 'API_TIMEOUT';
}
