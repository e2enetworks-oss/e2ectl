// container dataset, sfs and pfs: what is mounted on a container, and
// mounting or unmounting it.
import { normalizePositiveIds } from '../../core/normalize.js';
import { formatTirCommand, withDoneIds } from '../api.js';
import { parseNotebookMountFlag } from '../notebook/index.js';
import { assertUniqueMountPaths, type TirMount } from '../mount.js';
import { assertPfsLocation } from '../pfs/index.js';
import {
  isRunning,
  requireIds,
  RESTART_WARNING,
  type AttachContext
} from './attach.js';
import { containerError, usageError } from './checks.js';
import type {
  TirContainerDatasetAttachResult,
  TirContainerDatasetIdsOptions,
  TirContainerDatasetItem,
  TirContainerDatasetListResult,
  TirContainerPfsAttachResult,
  TirContainerPfsIdsOptions,
  TirContainerPfsItem,
  TirContainerPfsListResult,
  TirContainerSfsAttachResult,
  TirContainerSfsIdsOptions,
  TirContainerSfsItem,
  TirContainerSfsListResult
} from './types.js';

export async function datasetList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirContainerDatasetListResult> {
  const rows = await context.client.listMountedDatasets(context.ref.id);
  return {
    action: 'dataset-list',
    container_id: context.ref.id,
    items: rows.map((row): TirContainerDatasetItem => ({
      id: row.id,
      mount_path: `/datasets/${row.name}`,
      name: row.name
    }))
  };
}

export async function datasetAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerDatasetIdsOptions
): Promise<TirContainerDatasetAttachResult> {
  const ids = requireIds(options.datasetId, 'Dataset ID', '--dataset-id');
  const context = await load();
  await assertDatasetsMountable(context, ids);
  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      options.force,
      `Attach datasets ${ids.join(', ')} to container ${context.ref.id}? This restarts the container.`
    ))
  ) {
    return {
      action: 'dataset-attach',
      cancelled: true,
      done_ids: [],
      container_id: context.ref.id,
      dataset_ids: ids
    };
  }

  try {
    await context.client.attachDatasets(context.ref.id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  return {
    action: 'dataset-attach',
    cancelled: false,
    done_ids: ids,
    container_id: context.ref.id,
    dataset_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function datasetDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerDatasetIdsOptions
): Promise<TirContainerDatasetAttachResult> {
  const ids = requireIds(options.datasetId, 'Dataset ID', '--dataset-id');
  const context = await load();
  const { id } = context.ref;
  const running = isRunning(context.raw);
  if (
    !(await context.confirm(
      options.force,
      `Detach datasets ${ids.join(', ')} from container ${id}?${running ? ' This restarts the container.' : ''}`
    ))
  ) {
    return {
      action: 'dataset-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
      dataset_ids: ids
    };
  }

  try {
    await context.client.detachDatasets(id, ids);
  } catch (error: unknown) {
    throw withDoneIds(error, []);
  }
  return {
    action: 'dataset-detach',
    cancelled: false,
    done_ids: ids,
    container_id: id,
    dataset_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function sfsList(
  context: Pick<AttachContext, 'client' | 'ref'>
): Promise<TirContainerSfsListResult> {
  const rows = await context.client.listMountedSfs(context.ref.id);
  return {
    action: 'sfs-list',
    container_id: context.ref.id,
    items: rows.map((row): TirContainerSfsItem => ({
      id: row.id,
      mount_path: row.sfs_path ?? null,
      name: row.name
    }))
  };
}

export async function sfsAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerSfsIdsOptions
): Promise<TirContainerSfsAttachResult> {
  const mounts = readMounts(options.sfsId, 'SFS', '/mnt/sfs');
  const context = await load();
  await assertPathsFree(context, mounts);
  return await mountSfsMounts(context, mounts, options.force);
}

export async function sfsDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerSfsIdsOptions
): Promise<TirContainerSfsAttachResult> {
  const ids = requireIds(options.sfsId, 'SFS ID', '--sfs-id');
  const context = await load();
  const { id } = context.ref;
  const running = isRunning(context.raw);
  if (
    !(await context.confirm(
      options.force,
      `Detach SFS ${ids.join(', ')} from container ${id}?${running ? ' This restarts the container.' : ''}`
    ))
  ) {
    return {
      action: 'sfs-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
      sfs_ids: ids
    };
  }

  const done: number[] = [];
  for (const sfsId of ids) {
    try {
      await context.client.unmountSfs(id, sfsId);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(sfsId);
  }
  return {
    action: 'sfs-detach',
    cancelled: false,
    done_ids: done,
    container_id: id,
    sfs_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

export async function pfsList(
  context: Pick<AttachContext, 'client' | 'credentials' | 'ref'>
): Promise<TirContainerPfsListResult> {
  assertPfsLocation(context.credentials.location);
  const rows = await context.client.listMountedPfs(context.ref.id);
  return {
    action: 'pfs-list',
    container_id: context.ref.id,
    items: rows.map((row): TirContainerPfsItem => ({
      id: row.id,
      mount_path: row.pfs_path ?? null,
      name: row.name,
      read_only: row.read_only === true
    }))
  };
}

export async function pfsAttach(
  load: () => Promise<AttachContext>,
  options: TirContainerPfsIdsOptions
): Promise<TirContainerPfsAttachResult> {
  const mounts = readMounts(options.pfsId, 'PFS', '/mnt/pfs');
  const context = await load();
  assertPfsLocation(context.credentials.location);
  await assertPfsExist(context, mounts);
  await assertPathsFree(context, mounts);
  return await mountPfsMounts(
    context,
    mounts,
    options.force,
    options.pfsReadOnly === true
  );
}

export async function pfsDetach(
  load: () => Promise<AttachContext>,
  options: TirContainerPfsIdsOptions
): Promise<TirContainerPfsAttachResult> {
  const ids = requireIds(options.pfsId, 'PFS ID', '--pfs-id');
  const context = await load();
  const { id } = context.ref;
  assertPfsLocation(context.credentials.location);
  const running = isRunning(context.raw);
  if (
    !(await context.confirm(
      options.force,
      `Detach PFS ${ids.join(', ')} from container ${id}?${running ? ' This restarts the container.' : ''}`
    ))
  ) {
    return {
      action: 'pfs-detach',
      cancelled: true,
      done_ids: [],
      container_id: id,
      pfs_ids: ids
    };
  }

  const done: number[] = [];
  for (const pfsId of ids) {
    try {
      await context.client.unmountPfs(id, pfsId);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(pfsId);
  }
  return {
    action: 'pfs-detach',
    cancelled: false,
    done_ids: done,
    container_id: id,
    pfs_ids: ids,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

function readMounts(
  values: string[] | undefined,
  noun: 'PFS' | 'SFS',
  defaultPath: string
): TirMount[] {
  const raw = values ?? [];
  if (raw.length === 0) {
    throw usageError(
      `Pass --${noun.toLowerCase()}-id <id>[:<path>].`,
      `For example --${noun.toLowerCase()}-id 77:/mnt/data.`
    );
  }
  const mounts = raw.map((value) =>
    parseNotebookMountFlag(value, { defaultPath, noun })
  );
  // normalizePositiveIds refuses a repeated id; keep the parsed paths.
  normalizePositiveIds(
    mounts.map((mount) => String(mount.id)),
    `${noun} ID`,
    `--${noun.toLowerCase()}-id`
  );
  assertUniqueMountPaths(mounts);
  return mounts;
}

// One shape for one mount or many: always a list.
function mountsField(mounts: TirMount[]): {
  mounts: { id: number; path: string }[];
} {
  return {
    mounts: mounts.map((mount) => ({ id: mount.id, path: mount.path }))
  };
}

async function assertPathsFree(
  context: AttachContext,
  mounts: TirMount[]
): Promise<void> {
  const [sfs, pfs] = await Promise.all([
    context.client.listMountedSfs(context.ref.id),
    context.client.listMountedPfs(context.ref.id)
  ]);
  const used = new Set(
    [
      ...sfs.map((row) => row.sfs_path),
      ...pfs.map((row) => row.pfs_path)
    ].filter((path): path is string => path !== null && path !== undefined)
  );
  const clash = mounts.find((mount) => used.has(mount.path));
  if (clash !== undefined) {
    throw usageError(
      `Mount path "${clash.path}" is already used by another mount on container ${context.ref.id}.`,
      'Give this mount a different path.'
    );
  }
}

async function assertDatasetsMountable(
  context: AttachContext,
  ids: number[]
): Promise<void> {
  const datasets = await context.runtime
    .createTirDatasetClient(context.credentials)
    .listDatasets();
  for (const id of ids) {
    const dataset = datasets.find((row) => row.id === id);
    if (dataset === undefined) {
      throw containerError(
        'TIR_NOT_FOUND',
        `Dataset ${id} was not found in project ${context.ref.projectId} (${context.ref.location}).`,
        `Run \`${formatTirCommand('dataset list')}\`.`
      );
    }
    if (
      dataset.storage_type === 'pvc' &&
      dataset.pvc?.volume_mode?.toLowerCase() === 'block'
    ) {
      throw usageError(
        `${dataset.name} is a Block dataset: it can only be attached to a VM.`,
        'Pick an object storage or filesystem dataset for a container.'
      );
    }
  }
}

async function assertPfsExist(
  context: AttachContext,
  mounts: TirMount[]
): Promise<void> {
  const pfs = await context.runtime
    .createTirPfsClient(context.credentials)
    .listPfs();
  const missing = mounts.find(
    (mount) => !pfs.some((row) => row.id === mount.id)
  );
  if (missing !== undefined) {
    throw containerError(
      'TIR_NOT_FOUND',
      `PFS ${missing.id} was not found in project ${context.ref.projectId} (${context.ref.location}).`,
      `Run \`${formatTirCommand('pfs list')}\`.`
    );
  }
}

async function mountSfsMounts(
  context: AttachContext,
  mounts: TirMount[],
  force: boolean | undefined
): Promise<TirContainerSfsAttachResult> {
  const { id } = context.ref;
  const ids = mounts.map((mount) => mount.id);
  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      force,
      `Attach SFS ${ids.join(', ')} to container ${id}? This restarts the container.`
    ))
  ) {
    return {
      action: 'sfs-attach',
      cancelled: true,
      done_ids: [],
      container_id: id,
      sfs_ids: ids
    };
  }

  const done: number[] = [];
  for (const mount of mounts) {
    try {
      await context.client.mountSfs(id, mount.id, mount.path);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(mount.id);
  }
  return {
    action: 'sfs-attach',
    cancelled: false,
    done_ids: done,
    container_id: id,
    sfs_ids: ids,
    ...mountsField(mounts),
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}

async function mountPfsMounts(
  context: AttachContext,
  mounts: TirMount[],
  force: boolean | undefined,
  readOnly: boolean
): Promise<TirContainerPfsAttachResult> {
  const { id } = context.ref;
  const ids = mounts.map((mount) => mount.id);
  const running = isRunning(context.raw);
  if (
    running &&
    !(await context.confirm(
      force,
      `Attach PFS ${ids.join(', ')} to container ${id}? This restarts the container.`
    ))
  ) {
    return {
      action: 'pfs-attach',
      cancelled: true,
      done_ids: [],
      container_id: id,
      pfs_ids: ids
    };
  }

  const done: number[] = [];
  for (const mount of mounts) {
    try {
      await context.client.mountPfs(id, mount.id, mount.path, readOnly);
    } catch (error: unknown) {
      throw withDoneIds(error, done);
    }
    done.push(mount.id);
  }
  return {
    action: 'pfs-attach',
    cancelled: false,
    done_ids: done,
    container_id: id,
    pfs_ids: ids,
    ...mountsField(mounts),
    read_only: readOnly,
    ...(running ? { warnings: [RESTART_WARNING] } : {})
  };
}
