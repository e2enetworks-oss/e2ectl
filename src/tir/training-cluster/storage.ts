// SFS, PFS and dataset mounts: the flags and the checks against what is
// mounted.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveIds } from '../../core/normalize.js';
import {
  assertUniqueMountPaths,
  parseMountFlag,
  type TirMount
} from '../mount.js';
import { tcCommand, usageError } from './errors.js';
import type {
  TirTrainingClusterApiItem,
  TirTrainingClusterApiStorage,
  TirTrainingClusterMountBody,
  TirTrainingClusterStorageOptions,
  TirTrainingClusterStorageType
} from './types.js';

interface StorageKind {
  add: string;
  flag: string;
  label: string;
  listKey: string;
  remove: string;
}

export const STORAGE: Record<TirTrainingClusterStorageType, StorageKind> = {
  dataset: {
    add: 'add_dataset',
    flag: '--dataset-id',
    label: 'Dataset',
    listKey: 'dataset_mount_list',
    remove: 'remove_dataset'
  },
  pfs: {
    add: 'add_pfs',
    flag: '--pfs-id',
    label: 'PFS',
    listKey: 'pfs_mount_list',
    remove: 'remove_pfs'
  },
  sfs: {
    add: 'add_sfs',
    flag: '--sfs-id',
    label: 'SFS',
    listKey: 'sfs_mount_list',
    remove: 'remove_sfs'
  }
};
export const STORAGE_TYPES: TirTrainingClusterStorageType[] = [
  'sfs',
  'pfs',
  'dataset'
];

// "<id>:<path>" values of one storage type: the path is required, each id
// once.
export function parseMounts(
  type: TirTrainingClusterStorageType,
  values: string[] | undefined
): TirMount[] {
  const { flag, label } = STORAGE[type];
  const mounts = (values ?? []).map((value) =>
    parseMountFlag(value, { noun: label })
  );
  normalizePositiveIds(
    mounts.map((mount) => String(mount.id)),
    `${label} ID`,
    flag
  );
  assertUniqueMountPaths(mounts);
  return mounts;
}

export function storageValues(
  type: TirTrainingClusterStorageType,
  options: TirTrainingClusterStorageOptions
): string[] {
  return (
    { dataset: options.datasetId, pfs: options.pfsId, sfs: options.sfsId }[
      type
    ] ?? []
  );
}

export function mountBody(
  type: TirTrainingClusterStorageType,
  mount: TirMount,
  rows: TirTrainingClusterApiStorage[],
  mounted: Record<
    TirTrainingClusterStorageType,
    TirTrainingClusterApiStorage[]
  >,
  id: number
): TirTrainingClusterMountBody {
  const { label } = STORAGE[type];
  const row = rows.find((candidate) => candidate.id === mount.id);
  if (row === undefined) {
    // The id was checked against the API, not the command line: this is a
    // not-found (exit 1), as when create resolves the same id.
    throw new CliError(
      type === 'dataset'
        ? `Dataset ${mount.id} cannot be mounted: it is not in this project and location, or it is a disk. Clusters mount only object storage datasets.`
        : `${label} ${mount.id} is not in this project and location.`,
      {
        code: 'TIR_NOT_FOUND',
        exitCode: EXIT_CODES.general,
        suggestion: `Run \`e2ectl ${type} list${type === 'dataset' ? ' --type eos' : ''}\`.`
      }
    );
  }
  if (row.is_mounted === true) {
    throw usageError(
      `${label} ${mount.id} is already mounted on training cluster ${id}.`,
      `Run ${tcCommand(`${type} list ${id}`)}.`
    );
  }
  const clash = STORAGE_TYPES.flatMap((other) => mounted[other]).find(
    (existing) => existing.mount_path === mount.path
  );
  if (clash !== undefined) {
    throw usageError(
      `Mount path "${mount.path}" is already used by ${clash.name} on training cluster ${id}.`,
      'Pick another path.'
    );
  }
  return { id: mount.id, mount_path: mount.path, name: row.name };
}

export function assertDetachable(
  type: TirTrainingClusterStorageType,
  ids: number[],
  mounted: Record<
    TirTrainingClusterStorageType,
    TirTrainingClusterApiStorage[]
  >,
  id: number,
  cluster: Pick<TirTrainingClusterApiItem, 'ldap_by_default'>
): TirTrainingClusterApiStorage[] {
  const { label } = STORAGE[type];
  const rows = ids.map((storageId) => {
    const row = mounted[type].find((candidate) => candidate.id === storageId);
    if (row === undefined) {
      throw new CliError(
        `${label} ${storageId} is not mounted on training cluster ${id}.`,
        {
          code: 'TIR_NOT_FOUND',
          exitCode: EXIT_CODES.general,
          suggestion: `Run ${tcCommand(`${type} list ${id}`)}.`
        }
      );
    }
    if (row.is_persistent_storage === true) {
      throw new CliError(
        `${label} ${storageId} holds the login users' home directories.`,
        {
          code: 'TIR_TRAINING_CLUSTER_LOGIN_HOME_VOLUME',
          exitCode: EXIT_CODES.general,
          suggestion:
            cluster.ldap_by_default === true
              ? 'This cluster has had login users from the start, so it keeps this volume until the cluster is deleted.'
              : `Turn off Login User Management first with ${tcCommand(`login disable ${id}`)}.`
        }
      );
    }
    return row;
  });

  const total = STORAGE_TYPES.reduce(
    (sum, other) => sum + mounted[other].length,
    0
  );
  if (total - rows.length < 1) {
    throw usageError(
      `Training cluster ${id} needs at least one mounted SFS, PFS or dataset.`,
      'Attach another storage first, then detach this one.'
    );
  }
  return rows;
}
