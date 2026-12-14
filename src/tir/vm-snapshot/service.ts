import {
  resolveStoredTirCredentials,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, EXIT_CODES } from '../../core/errors.js';
import {
  normalizeListFilter,
  normalizePositiveId
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import { afterWrite, toTirStatus } from '../api.js';
import { listAutoscaleGroupSnapshotRefs } from '../autoscale-group/index.js';
import {
  readCompute,
  type ReadComputeOptions,
  type TirNotebookApiItem
} from '../notebook/index.js';
import type { TirVmSnapshotClient } from './client.js';
import {
  cmd,
  explainError,
  normalizeCron,
  normalizeRetention,
  normalizeSnapshotName,
  snapshotError,
  snapshotNotFoundError,
  uncertainSnapshotWrite,
  usageError
} from './checks.js';
import {
  isUsable,
  RESTORE_FAILED_TEXT,
  SNAPSHOT_FAILED_TEXT,
  toRestoreItem,
  toScheduleItem,
  toSnapshotItem
} from './mappers.js';
import type {
  TirVmSnapshotApiItem,
  TirVmSnapshotContextOptions,
  TirVmSnapshotCreateCommandResult,
  TirVmSnapshotCreateOptions,
  TirVmSnapshotDeleteCommandResult,
  TirVmSnapshotDeleteOptions,
  TirVmSnapshotItem,
  TirVmSnapshotLaunchSource,
  TirVmSnapshotListCommandResult,
  TirVmSnapshotListOptions,
  TirVmSnapshotRestoreCommandResult,
  TirVmSnapshotRestoreItem,
  TirVmSnapshotRestoreOptions,
  TirVmSnapshotRuntime,
  TirVmSnapshotScheduleGetCommandResult,
  TirVmSnapshotScheduleItem,
  TirVmSnapshotScheduleUpdateCommandResult,
  TirVmSnapshotScheduleUpdateOptions,
  TirVmSnapshotUpdateCommandResult,
  TirVmSnapshotUpdateOptions,
  TirVmSnapshotWaitOptions
} from './types.js';

export const VM_SNAPSHOT_CREATE_WAIT_TIMEOUT = '15m';
export const VM_SNAPSHOT_RESTORE_WAIT_TIMEOUT = '20m';

const CREATE_INTERVAL_MS = 5_000;
const RESTORE_INTERVAL_MS = 10_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';

export const VM_SNAPSHOT_STATUSES = ['pending', 'ready', 'failed'];
export const VM_SNAPSHOT_TYPES = ['manual', 'scheduled'];
// The console offers a snapshot only of a running or stopped VM.
const SNAPSHOT_VM_STATUSES = ['ready', 'stopped'];

// Snapshot writes are not blocked by an abuse flag; recovery mode and the
// E2E lock still refuse them.
const WRITE: ReadComputeOptions = { allowBlocked: true, write: true };

// The VM detail carries whether its plan can be snapshotted.
type SnapshotVm = TirNotebookApiItem & { is_snapshot_allowed?: boolean | null };

interface Context {
  client: TirVmSnapshotClient;
  credentials: ResolvedTirCredentials;
}

export class TirVmSnapshotService {
  constructor(private readonly runtime: TirVmSnapshotRuntime) {}

  async list(
    options: TirVmSnapshotListOptions
  ): Promise<TirVmSnapshotListCommandResult> {
    const vmId =
      options.vmId === undefined
        ? undefined
        : normalizePositiveId(options.vmId, 'VM ID', '--vm-id');
    const name = options.name?.trim().toLowerCase();
    const statuses = readChoices(
      options.status,
      VM_SNAPSHOT_STATUSES,
      '--status'
    );
    const types = readChoices(options.type, VM_SNAPSHOT_TYPES, '--type');
    const { client } = await this.context(options);
    const items = (await listProject(client))
      .map(toSnapshotItem)
      .filter(
        (item) =>
          (vmId === undefined || item.vm_id === vmId) &&
          (name === undefined || item.name.toLowerCase().includes(name)) &&
          (statuses === undefined || statuses.includes(item.status)) &&
          (types === undefined || types.includes(item.snapshot_type ?? ''))
      );
    return {
      action: 'snapshot-list',
      items,
      ...(vmId === undefined ? {} : { vm_id: vmId })
    };
  }

  async create(
    vmIdText: string,
    options: TirVmSnapshotCreateOptions
  ): Promise<TirVmSnapshotCreateCommandResult> {
    const vmId = normalizePositiveId(vmIdText, 'VM ID', '<vmId>');
    const name =
      options.name === undefined
        ? undefined
        : normalizeSnapshotName(options.name, false);
    const timeoutMs = readWaitTimeout(options, VM_SNAPSHOT_CREATE_WAIT_TIMEOUT);
    const context = await this.context(options);
    const vm = await this.readVm(context.credentials, vmId, WRITE);
    assertCanSnapshot(vm, vmId);
    if (name !== undefined) {
      await assertNameFree(context.client, vmId, name);
    }

    let raw: TirVmSnapshotApiItem;
    try {
      raw = await context.client.createSnapshot(
        vmId,
        name === undefined ? {} : { snapshot_name: name }
      );
    } catch (error: unknown) {
      throw uncertainSnapshotWrite(
        explainError(error, { name, vmId }),
        'The snapshot request may not have completed.',
        `Check ${cmd(`vm snapshot list --vm-id ${vmId}`)} before trying again.`
      );
    }

    const item = toSnapshotItem(raw);
    if (timeoutMs === undefined) {
      return { action: 'snapshot-create', items: [item], waited: false };
    }
    const ready = await afterWrite(item.id, () =>
      this.waitForSnapshot(context.client, vmId, item.id, timeoutMs)
    );
    return { action: 'snapshot-create', items: [ready], waited: true };
  }

  async update(
    snapshotIdText: string,
    options: TirVmSnapshotUpdateOptions
  ): Promise<TirVmSnapshotUpdateCommandResult> {
    const id = normalizePositiveId(
      snapshotIdText,
      'Snapshot ID',
      '<snapshotId>'
    );
    const name = normalizeSnapshotName(options.name, true);
    const context = await this.context(options);
    const snapshot = await findSnapshot(context.client, id);
    if (snapshot.vm_id === null || snapshot.vm_deleted) {
      throw snapshotError(
        'TIR_VM_SNAPSHOT_VM_GONE',
        'The source VM no longer exists, so this snapshot cannot be renamed.',
        `Launch a VM from it with ${cmd(`vm create --snapshot-id ${id}`)}, or delete it with ${cmd(`vm snapshot delete ${id}`)}.`
      );
    }
    const result = {
      action: 'snapshot-update' as const,
      snapshot_id: id,
      waited: false
    };
    if (snapshot.name === name) {
      return { ...result, changed: false, item: snapshot };
    }

    const vmId = snapshot.vm_id;
    await this.readVm(context.credentials, vmId, WRITE);
    try {
      const raw = await context.client.renameSnapshot(vmId, id, name);
      return { ...result, changed: true, item: toSnapshotItem(raw) };
    } catch (error: unknown) {
      throw explainError(error, { name, snapshotId: id, vmId });
    }
  }

  async delete(
    snapshotIdText: string,
    options: TirVmSnapshotDeleteOptions
  ): Promise<TirVmSnapshotDeleteCommandResult> {
    const id = normalizePositiveId(
      snapshotIdText,
      'Snapshot ID',
      '<snapshotId>'
    );
    const context = await this.context(options);
    const snapshot = await findSnapshot(context.client, id);
    const warnings = await this.groupWarnings(context.credentials, id);
    const question = [
      `Delete snapshot ${snapshot.name} (${id})? This cannot be undone. Snapshots share data with the VM's disk, so deleting one may free less space than its size suggests.`,
      ...warnings,
      'Continue?'
    ].join(' ');
    const result = {
      action: 'snapshot-delete' as const,
      snapshot_id: id,
      waited: false,
      ...(warnings.length === 0 ? {} : { warnings })
    };
    if (
      !(await confirmByTypingUnlessForced(
        this.runtime,
        options.force,
        question,
        'snapshot name',
        snapshot.name
      ))
    ) {
      return { ...result, cancelled: true, message: null };
    }

    try {
      const message = await context.client.deleteSnapshot(id);
      return { ...result, cancelled: false, message };
    } catch (error: unknown) {
      throw uncertainSnapshotWrite(
        explainError(error, { snapshotId: id }),
        'The snapshot delete may not have completed.',
        `Check ${cmd('vm snapshot list')} before trying again.`
      );
    }
  }

  async restore(
    snapshotIdText: string,
    options: TirVmSnapshotRestoreOptions
  ): Promise<TirVmSnapshotRestoreCommandResult> {
    const id = normalizePositiveId(
      snapshotIdText,
      'Snapshot ID',
      '<snapshotId>'
    );
    const timeoutMs = readWaitTimeout(
      options,
      VM_SNAPSHOT_RESTORE_WAIT_TIMEOUT
    );
    const context = await this.context(options);
    const snapshot = await findSnapshot(context.client, id);
    if (snapshot.vm_id === null || snapshot.vm_deleted) {
      throw snapshotError(
        'TIR_VM_SNAPSHOT_VM_GONE',
        "The snapshot's VM no longer exists.",
        `Launch a VM from it with ${cmd(`vm create --snapshot-id ${id}`)}, or delete it with ${cmd(`vm snapshot delete ${id}`)}.`
      );
    }
    if (!isUsable(snapshot)) {
      throw snapshotError(
        'TIR_VM_SNAPSHOT_NOT_READY',
        `Snapshot ${id} is not ready to restore.`,
        'Wait for it to finish, or choose a ready snapshot.'
      );
    }

    const vmId = snapshot.vm_id;
    const vm = await this.readVm(context.credentials, vmId, WRITE);
    // Two restores at once would rebuild one disk twice.
    const running = (await context.client.listRestores(vmId)).some(
      (restore) => toTirStatus(restore.status ?? '') === 'restoring'
    );
    if (running) {
      throw snapshotError(
        'TIR_VM_SNAPSHOT_RESTORE_IN_PROGRESS',
        'A restore is already running for this VM.',
        'Wait for it to finish.'
      );
    }

    const stopped = toTirStatus(vm.status) === 'stopped';
    const question = [
      `Restoring snapshot ${snapshot.name} (${id}) overwrites VM ${vm.name} (${vmId})'s disk. Changes since the snapshot was taken are permanently lost, and the VM stays offline until the restore finishes.`,
      ...(stopped
        ? [
            `VM ${vm.name} is stopped now; a restore may start it again and bill it, so check ${cmd(`vm get ${vmId}`)} and stop it if needed.`
          ]
        : []),
      'Continue?'
    ].join(' ');
    const result = {
      action: 'snapshot-restore' as const,
      item: null,
      snapshot_id: id,
      vm_id: vmId,
      waited: false
    };
    if (!(await confirmUnlessForced(this.runtime, options.force, question))) {
      return { ...result, cancelled: true, restore_id: null };
    }

    let restoreId: number;
    try {
      const started = await context.client.restoreSnapshot(vmId, id);
      restoreId = started.restore_id ?? started.id;
    } catch (error: unknown) {
      throw explainError(error, { snapshotId: id, vmId });
    }
    if (timeoutMs === undefined) {
      return { ...result, cancelled: false, restore_id: restoreId };
    }
    const item = await afterWrite(restoreId, () =>
      this.waitForRestore(context.client, vmId, id, restoreId, timeoutMs)
    );
    return {
      ...result,
      cancelled: false,
      item,
      restore_id: restoreId,
      waited: true
    };
  }

  async scheduleGet(
    vmIdText: string,
    options: TirVmSnapshotContextOptions
  ): Promise<TirVmSnapshotScheduleGetCommandResult> {
    const vmId = normalizePositiveId(vmIdText, 'VM ID', '<vmId>');
    const context = await this.context(options);
    await this.readVm(context.credentials, vmId, {});
    return {
      action: 'snapshot-schedule-get',
      item: await readSchedule(context.client, vmId),
      vm_id: vmId
    };
  }

  async scheduleUpdate(
    vmIdText: string,
    options: TirVmSnapshotScheduleUpdateOptions
  ): Promise<TirVmSnapshotScheduleUpdateCommandResult> {
    const vmId = normalizePositiveId(vmIdText, 'VM ID', '<vmId>');
    const flags = readScheduleFlags(vmId, options);
    const context = await this.context(options);
    const vm = await this.readVm(context.credentials, vmId, WRITE);
    // A save replaces every field, so whatever is left out keeps its
    // current value.
    const current = await readSchedule(context.client, vmId);
    const result = (
      changed: boolean,
      item: TirVmSnapshotScheduleItem,
      cancelled = false
    ): TirVmSnapshotScheduleUpdateCommandResult => ({
      action: 'snapshot-schedule-update',
      cancelled,
      changed,
      item,
      vm_id: vmId,
      waited: false
    });

    if (flags === 'disable') {
      return current.enabled
        ? result(
            true,
            await saveSchedule(context.client, vmId, {
              ...current,
              enabled: false
            })
          )
        : result(false, current);
    }

    const next = nextSchedule(vm, vmId, current, flags);
    if (next === undefined) {
      return result(false, current);
    }
    if (!(await this.confirmPrune(context.client, vmId, next, options.force))) {
      return result(false, current, true);
    }
    return result(true, await saveSchedule(context.client, vmId, next));
  }

  // A keep count below the ready scheduled snapshots deletes the oldest at
  // the next run, so it asks first.
  private async confirmPrune(
    client: TirVmSnapshotClient,
    vmId: number,
    next: TirVmSnapshotScheduleItem,
    force: boolean | undefined
  ): Promise<boolean> {
    const kept = countScheduled(await client.listVmSnapshots(vmId));
    if (next.retention >= kept) {
      return true;
    }
    const pruned = kept - next.retention;
    return await confirmUnlessForced(
      this.runtime,
      force,
      `The next scheduled run deletes the ${pruned} oldest scheduled snapshot${pruned === 1 ? '' : 's'}. Continue?`
    );
  }

  private async waitForSnapshot(
    client: TirVmSnapshotClient,
    vmId: number,
    id: number,
    timeoutMs: number
  ): Promise<TirVmSnapshotItem> {
    const result = await waitForStatus<TirVmSnapshotItem>({
      describe: (item) => item.progress?.stage ?? item.status,
      isDone: isUsable,
      isFailed: (item) => item.status === 'failed',
      label: `Snapshot ${id}`,
      poll: { intervalMs: this.intervalMs(CREATE_INTERVAL_MS), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: async () => {
        const raw = (await client.listVmSnapshots(vmId)).find(
          (candidate) => candidate.id === id
        );
        if (raw === undefined) {
          throw snapshotNotFoundError(id);
        }
        return toSnapshotItem(raw);
      }
    });
    if (result === undefined) {
      throw new AppError(
        `Snapshot ${id} is still being taken and may still finish.`,
        {
          code: 'TIR_WAIT_TIMEOUT',
          exitCode: EXIT_CODES.general,
          suggestion: `Check ${cmd(`vm snapshot list --vm-id ${vmId}`)}; if it failed, delete it with ${cmd(`vm snapshot delete ${id}`)} and take it again.`
        }
      );
    }
    if (result.failed) {
      const reason = result.value.progress?.reason ?? SNAPSHOT_FAILED_TEXT;
      throw snapshotError(
        'TIR_VM_SNAPSHOT_FAILED',
        `Snapshot ${id} failed: ${reason.replace(/\.$/, '')}.`,
        `Delete it with ${cmd(`vm snapshot delete ${id}`)} and take it again.`
      );
    }
    return result.value;
  }

  private async waitForRestore(
    client: TirVmSnapshotClient,
    vmId: number,
    snapshotId: number,
    restoreId: number,
    timeoutMs: number
  ): Promise<TirVmSnapshotRestoreItem> {
    const result = await waitForStatus<TirVmSnapshotRestoreItem>({
      describe: (item) => item.progress?.stage ?? item.status,
      isDone: (item) => item.status === 'restored',
      isFailed: (item) => item.status === 'failed',
      label: `Restore ${restoreId}`,
      poll: { intervalMs: this.intervalMs(RESTORE_INTERVAL_MS), timeoutMs },
      progress: (line) => {
        this.runtime.stderr.write(line);
      },
      read: async () => {
        const raw = (await client.listRestores(vmId)).find(
          (candidate) => candidate.id === restoreId
        );
        if (raw === undefined) {
          throw snapshotError(
            'TIR_NOT_FOUND',
            `Restore ${restoreId} of VM ${vmId} is no longer listed.`,
            `Check ${cmd(`vm get ${vmId}`)}.`
          );
        }
        return toRestoreItem(raw);
      }
    });
    if (result === undefined) {
      throw new AppError(
        `VM ${vmId} is still restoring from snapshot ${snapshotId} and stays offline until it finishes.`,
        {
          code: 'TIR_WAIT_TIMEOUT',
          exitCode: EXIT_CODES.general,
          suggestion: `Check ${cmd(`vm get ${vmId}`)}.`
        }
      );
    }
    if (result.failed) {
      const reason = result.value.error ?? RESTORE_FAILED_TEXT;
      throw snapshotError(
        'TIR_VM_SNAPSHOT_RESTORE_FAILED',
        `Restoring VM ${vmId} from snapshot ${snapshotId} failed: ${reason.replace(/\.$/, '')}.`,
        `The VM may be offline. Check ${cmd(`vm get ${vmId}`)}; retry when the region has capacity.`
      );
    }
    return result.value;
  }

  // The warning for each Auto Scaling Group that clones from this snapshot.
  // A failed read does not stop the delete.
  private async groupWarnings(
    credentials: ResolvedTirCredentials,
    snapshotId: number
  ): Promise<string[]> {
    try {
      const groups = await listAutoscaleGroupSnapshotRefs(
        this.runtime.createTirAutoscaleGroupClient(credentials)
      );
      return groups
        .filter(
          (group) =>
            group.snapshot_id === snapshotId && group.status !== 'deleting'
        )
        .map(
          (group) =>
            `Auto Scaling Group ${group.name} (${group.id}) was created from this snapshot; it cannot be relaunched without it.`
        );
    } catch {
      this.runtime.stderr.write(
        'Could not check whether an Auto Scaling Group was created from this snapshot.\n'
      );
      return [];
    }
  }

  private async readVm(
    credentials: ResolvedTirCredentials,
    vmId: number,
    options: ReadComputeOptions
  ): Promise<SnapshotVm> {
    return await readCompute(
      this.runtime.createTirNotebookClient(credentials),
      {
        id: vmId,
        kind: 'vm',
        location: credentials.location ?? '',
        projectId: credentials.project_id ?? ''
      },
      options
    );
  }

  private intervalMs(fallback: number): number {
    return this.runtime.pollIntervalMs ?? readTestPollIntervalMs() ?? fallback;
  }

  private async context(
    options: TirVmSnapshotContextOptions
  ): Promise<Context> {
    const credentials = await resolveStoredTirCredentials(
      this.runtime.store,
      options,
      'project'
    );
    return {
      client: this.runtime.createTirVmSnapshotClient(credentials),
      credentials
    };
  }
}

// For `tir vm create --snapshot-id`: the snapshot's image version and disk
// floor, refused when it cannot be launched from. The source VM may be gone.
export async function getSnapshotLaunchSource(
  client: TirVmSnapshotClient,
  id: number
): Promise<TirVmSnapshotLaunchSource> {
  const raw = (await client.listProjectSnapshots()).find(
    (candidate) => candidate.id === id
  );
  if (raw === undefined) {
    throw snapshotNotFoundError(id);
  }
  const item = toSnapshotItem(raw);
  if (!isUsable(item)) {
    throw snapshotError(
      'TIR_VM_SNAPSHOT_NOT_READY',
      `Snapshot ${id} is not ready yet.`,
      'Wait, or choose a ready snapshot.'
    );
  }
  if (!raw.volume_snapshot_ref) {
    throw snapshotError(
      'TIR_VM_SNAPSHOT_UNAVAILABLE',
      `Snapshot ${id} has no disk copy to launch from.`,
      'Take a new snapshot.'
    );
  }
  if (item.image === null) {
    throw snapshotError(
      'TIR_VM_SNAPSHOT_NO_IMAGE',
      'The source image for this snapshot is no longer known, so a new VM cannot be launched from it.',
      `Choose another snapshot from ${cmd('vm snapshot list')}.`
    );
  }
  return {
    disk_floor_gb:
      item.disk_size_gb === null ? null : Math.ceil(item.disk_size_gb),
    id,
    image_version_id: item.image.version_id
  };
}

async function listProject(
  client: TirVmSnapshotClient
): Promise<TirVmSnapshotApiItem[]> {
  try {
    return await client.listProjectSnapshots();
  } catch (error: unknown) {
    throw explainError(error);
  }
}

async function findSnapshot(
  client: TirVmSnapshotClient,
  id: number
): Promise<TirVmSnapshotItem> {
  const raw = (await listProject(client)).find(
    (candidate) => candidate.id === id
  );
  if (raw === undefined) {
    throw snapshotNotFoundError(id);
  }
  return toSnapshotItem(raw);
}

// Plan first, then the console's status gate: the API takes a snapshot of a
// VM in any state, and one still launching or deleting fails later.
function assertCanSnapshot(vm: SnapshotVm, vmId: number): void {
  if (vm.is_snapshot_allowed === false) {
    throw snapshotError(
      'TIR_VM_SNAPSHOT_PLAN_UNSUPPORTED',
      "This VM's plan does not support snapshots.",
      'Snapshots work on VMs with a CPU or GPU plan.'
    );
  }
  const status = toTirStatus(vm.status);
  if (!SNAPSHOT_VM_STATUSES.includes(status)) {
    throw snapshotError(
      'TIR_VM_SNAPSHOT_VM_STATE',
      `Snapshot can be taken while the VM is running or stopped. VM ${vmId} is ${status.replace(/_/g, ' ')}.`,
      `Check it with ${cmd(`vm get ${vmId}`)}.`
    );
  }
}

// A failed snapshot does not hold its name.
async function assertNameFree(
  client: TirVmSnapshotClient,
  vmId: number,
  name: string
): Promise<void> {
  const taken = (await client.listVmSnapshots(vmId)).some(
    (raw) => raw.name === name && toTirStatus(raw.status ?? '') !== 'failed'
  );
  if (taken) {
    throw snapshotError(
      'TIR_VM_SNAPSHOT_NAME_TAKEN',
      `A snapshot named '${name}' already exists.`,
      'Choose another name, or delete the old one.'
    );
  }
}

async function readSchedule(
  client: TirVmSnapshotClient,
  vmId: number
): Promise<TirVmSnapshotScheduleItem> {
  try {
    return toScheduleItem(await client.getSchedule(vmId));
  } catch (error: unknown) {
    throw explainError(error, { vmId });
  }
}

// Every field is sent: the API resets any it is not given.
async function saveSchedule(
  client: TirVmSnapshotClient,
  vmId: number,
  schedule: TirVmSnapshotScheduleItem
): Promise<TirVmSnapshotScheduleItem> {
  try {
    return toScheduleItem(
      await client.updateSchedule(vmId, {
        snapshot_enabled: schedule.enabled,
        snapshot_retention_count: schedule.retention,
        snapshot_schedule_cron: schedule.cron
      })
    );
  } catch (error: unknown) {
    throw explainError(error, { vmId });
  }
}

interface ScheduleFlags {
  cron: string | undefined;
  retention: number | undefined;
}

// Exactly one mode: --disable alone, or --cron and/or --retention.
function readScheduleFlags(
  vmId: number,
  options: TirVmSnapshotScheduleUpdateOptions
): ScheduleFlags | 'disable' {
  const disable = options.disable === true;
  const asked = options.cron !== undefined || options.retention !== undefined;
  if (disable === asked) {
    throw usageError(
      disable
        ? '--disable cannot be combined with --cron or --retention.'
        : 'Pass --cron, --retention or --disable.',
      `Turn automatic snapshots on with ${cmd(`vm snapshot schedule update ${vmId} --cron '0 2 * * *'`)}, or off with --disable alone.`
    );
  }
  if (disable) {
    return 'disable';
  }
  return {
    cron: options.cron === undefined ? undefined : normalizeCron(options.cron),
    retention:
      options.retention === undefined
        ? undefined
        : normalizeRetention(options.retention)
  };
}

// The schedule to save, or undefined when it is already that. Turning it on
// needs a cron and passes the same checks as a snapshot; editing a schedule
// that is on does not.
function nextSchedule(
  vm: SnapshotVm,
  vmId: number,
  current: TirVmSnapshotScheduleItem,
  flags: ScheduleFlags
): TirVmSnapshotScheduleItem | undefined {
  if (!current.enabled) {
    if (flags.cron === undefined) {
      throw usageError(
        'Give `--cron` to turn automatic snapshots on.',
        `For example ${cmd(`vm snapshot schedule update ${vmId} --cron '0 2 * * *'`)}.`
      );
    }
    assertCanSnapshot(vm, vmId);
  }
  const next = {
    ...current,
    cron: flags.cron ?? current.cron,
    enabled: true,
    retention: flags.retention ?? current.retention
  };
  return current.enabled &&
    next.cron === current.cron &&
    next.retention === current.retention
    ? undefined
    : next;
}

// Only ready scheduled snapshots are pruned to the retention count.
function countScheduled(rows: TirVmSnapshotApiItem[]): number {
  return rows
    .map(toSnapshotItem)
    .filter((item) => item.snapshot_type === 'scheduled' && isUsable(item))
    .length;
}

function readChoices(
  values: string[] | undefined,
  allowed: string[],
  flag: string
): string[] | undefined {
  if (values === undefined) {
    return undefined;
  }
  const chosen = normalizeListFilter(values).map((value) =>
    value.toLowerCase()
  );
  const unknown = chosen.find((value) => !allowed.includes(value));
  if (unknown !== undefined) {
    throw usageError(
      `${flag} takes ${allowed.join(', ')}, not "${unknown}".`,
      `Pass ${flag} ${allowed[0] ?? ''}, or a comma list.`
    );
  }
  return chosen;
}

function readWaitTimeout(
  options: TirVmSnapshotWaitOptions,
  defaultTimeout: string
): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout ?? defaultTimeout)
    : undefined;
}

function readTestPollIntervalMs(): number | undefined {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : undefined;
}
