// What is attached to a training cluster: SSH keys, storage mounts, a VPC
// and alert rules.
import { confirmUnlessForced } from '../../core/confirm.js';
import { normalizePositiveIds } from '../../core/normalize.js';
import { withDoneIds } from '../api.js';
import { assertPfsLocation } from '../pfs/index.js';
import * as attach from './attach.js';
import { assertClusterId, assertOwnKeys, assertSshKeyIds } from './checks.js';
import { RUNNING } from './constants.js';
import {
  act,
  call,
  type Context,
  contextFor,
  contextFrom,
  isCluster,
  read,
  readGated,
  resolveCredentials
} from './context.js';
import { tcCommand, usageError } from './errors.js';
import {
  loginKeys,
  toClusterDetailItem,
  toStorageItem
} from './normalizers.js';
import type { TirTrainingClusterServiceDependencies } from './service.js';
import {
  assertDetachable,
  mountBody,
  parseMounts,
  STORAGE,
  STORAGE_TYPES,
  storageValues
} from './storage.js';
import type {
  TirTrainingClusterAlertChangeResult,
  TirTrainingClusterAlertListResult,
  TirTrainingClusterAlertOptions,
  TirTrainingClusterApiItem,
  TirTrainingClusterApiStorage,
  TirTrainingClusterContextOptions,
  TirTrainingClusterSshKeyOptions,
  TirTrainingClusterSshKeyResult,
  TirTrainingClusterStorageChangeResult,
  TirTrainingClusterStorageListResult,
  TirTrainingClusterStorageOptions,
  TirTrainingClusterStorageType,
  TirTrainingClusterVpcChangeResult,
  TirTrainingClusterVpcGetResult,
  TirTrainingClusterVpcIpChangeResult,
  TirTrainingClusterVpcIpListResult,
  TirTrainingClusterVpcIpOptions,
  TirTrainingClusterVpcOptions
} from './types.js';

export class TirTrainingClusterAttachService {
  constructor(
    private readonly dependencies: TirTrainingClusterServiceDependencies
  ) {}

  // ---- ssh keys ----

  async sshKeyAttach(
    clusterId: string,
    options: TirTrainingClusterSshKeyOptions
  ): Promise<TirTrainingClusterSshKeyResult> {
    const id = assertClusterId(clusterId);
    const ids = assertSshKeyIds(options.sshKeyId);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await readGated(context, id, RUNNING, 'Changing SSH keys');
    const current = loginKeys(cluster).map((key) => key.pk);
    const added = ids.filter((keyId) => !current.includes(keyId));
    const skipped = ids.filter((keyId) => current.includes(keyId));
    const result = sshKeyResult(
      'ssh-key-attach',
      id,
      ids,
      cluster,
      skipped,
      'already on'
    );

    if (added.length === 0) {
      return result;
    }

    // Only the caller's own keys are sent. Keys other members attached stay.
    await assertOwnKeys(
      this.dependencies.createTirSshKeyClient(context.credentials),
      added
    );
    const updated = await act(context, id, {
      action: 'update_ssh_keys',
      ssh_key_ids: [...current, ...added]
    });
    return { ...result, done_ids: added, keys: keysOf(updated, cluster) };
  }

  async sshKeyDetach(
    clusterId: string,
    options: TirTrainingClusterSshKeyOptions
  ): Promise<TirTrainingClusterSshKeyResult> {
    const id = assertClusterId(clusterId);
    const ids = assertSshKeyIds(options.sshKeyId);
    const context = await contextFor(this.dependencies, options, id);
    const cluster = await readGated(context, id, RUNNING, 'Changing SSH keys');
    const keys = loginKeys(cluster);
    const removed = keys.filter((key) => ids.includes(key.pk));
    const skipped = ids.filter(
      (keyId) => !keys.some((key) => key.pk === keyId)
    );
    const result = {
      ...sshKeyResult('ssh-key-detach', id, ids, cluster, skipped, 'not on'),
      cancelled: false
    };

    if (removed.length === 0) {
      return result;
    }
    if (removed.length === keys.length) {
      throw usageError(
        `Training cluster ${cluster.name} (${id}) needs at least one SSH key.`,
        `Attach another key first with ${tcCommand(`ssh-key attach ${id} --ssh-key-id <id>`)}.`
      );
    }

    const labels = removed.map((key) => `${key.label ?? ''} (${key.pk})`);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach SSH keys ${labels.join(', ')}? They lose SSH access to ${cluster.name}.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    const removedIds = removed.map((key) => key.pk);
    const updated = await act(context, id, {
      action: 'update_ssh_keys',
      ssh_key_ids: keys
        .map((key) => key.pk)
        .filter((keyId) => !removedIds.includes(keyId))
    });
    return { ...result, done_ids: removedIds, keys: keysOf(updated, cluster) };
  }

  // ---- storage ----

  async storageList(
    type: TirTrainingClusterStorageType,
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterStorageListResult> {
    const id = assertClusterId(clusterId);
    const context = await this.storageContext(type, options, id);
    await readGated(context, id, RUNNING, 'Storage');
    const rows = await call(context, (c) => c.listStorage(id, type, true));
    return {
      action: `${type}-list`,
      items: rows.map((row) => toStorageItem(row, type)),
      training_cluster_id: id
    };
  }

  async storageAttach(
    type: TirTrainingClusterStorageType,
    clusterId: string,
    options: TirTrainingClusterStorageOptions
  ): Promise<TirTrainingClusterStorageChangeResult> {
    const id = assertClusterId(clusterId);
    const mounts = parseMounts(type, storageValues(type, options));
    if (mounts.length === 0) {
      throw usageError(
        `Pass ${STORAGE[type].flag} <id>:<path>.`,
        `For example ${STORAGE[type].flag} 77:/mnt/data.`
      );
    }
    const context = await this.storageContext(type, options, id);
    await readGated(context, id, RUNNING, 'Storage');
    const [rows, mounted] = await Promise.all([
      call(context, (c) => c.listStorage(id, type, false)),
      this.mountedStorage(context, id)
    ]);
    const body = mounts.map((mount) =>
      mountBody(type, mount, rows, mounted, id)
    );

    await act(context, id, {
      action: STORAGE[type].add,
      [STORAGE[type].listKey]: body
    });
    const ids = mounts.map((mount) => mount.id);
    return {
      action: `${type}-attach`,
      done_ids: ids,
      ids,
      training_cluster_id: id,
      type
    };
  }

  async storageDetach(
    type: TirTrainingClusterStorageType,
    clusterId: string,
    options: TirTrainingClusterStorageOptions
  ): Promise<TirTrainingClusterStorageChangeResult> {
    const id = assertClusterId(clusterId);
    const { flag, label } = STORAGE[type];
    const ids = normalizePositiveIds(
      storageValues(type, options),
      `${label} ID`,
      flag
    );
    if (ids.length === 0) {
      throw usageError(`Pass ${flag} <id>.`, `For example ${flag} 77.`);
    }
    const context = await this.storageContext(type, options, id);
    const cluster = await readGated(context, id, RUNNING, 'Storage');
    const mounted = await this.mountedStorage(context, id);
    const detaching = assertDetachable(type, ids, mounted, id, cluster);
    const result = {
      action: `${type}-detach` as const,
      cancelled: false,
      done_ids: [] as number[],
      ids,
      training_cluster_id: id,
      type
    };

    const paths = detaching.map((row) => row.mount_path ?? row.name);
    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Detach ${label} ${ids.join(', ')} from training cluster ${cluster.name} (${id})? Jobs using ${paths.join(', ')} lose access.`
    );
    if (!confirmed) {
      return { ...result, cancelled: true };
    }

    return { ...result, done_ids: await this.detach(context, type, id, ids) };
  }

  // ---- VPC IPs and alert rules ----

  async vpcIpList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterVpcIpListResult> {
    return await attach.vpcIpList(this.attachContext(clusterId, options));
  }

  async vpcGet(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterVpcGetResult> {
    return await attach.vpcGet(this.attachContext(clusterId, options));
  }

  async vpcAttach(
    clusterId: string,
    options: TirTrainingClusterVpcOptions
  ): Promise<TirTrainingClusterVpcChangeResult> {
    return await attach.vpcAttach(
      this.attachContext(clusterId, options),
      options
    );
  }

  async vpcDetach(
    clusterId: string,
    options: TirTrainingClusterVpcOptions
  ): Promise<TirTrainingClusterVpcChangeResult> {
    return await attach.vpcDetach(
      this.attachContext(clusterId, options),
      options
    );
  }

  async vpcIpDetach(
    clusterId: string,
    options: TirTrainingClusterVpcIpOptions
  ): Promise<TirTrainingClusterVpcIpChangeResult> {
    return await attach.vpcIpDetach(
      this.attachContext(clusterId, options),
      options
    );
  }

  async alertList(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): Promise<TirTrainingClusterAlertListResult> {
    return await attach.alertList(this.attachContext(clusterId, options));
  }

  async alertAttach(
    clusterId: string,
    options: TirTrainingClusterAlertOptions
  ): Promise<TirTrainingClusterAlertChangeResult> {
    return await attach.alertAttach(
      this.attachContext(clusterId, options),
      options
    );
  }

  async alertDetach(
    clusterId: string,
    options: TirTrainingClusterAlertOptions
  ): Promise<TirTrainingClusterAlertChangeResult> {
    return await attach.alertDetach(
      this.attachContext(clusterId, options),
      options
    );
  }

  // ---- helpers ----

  private async detach(
    context: Context,
    type: TirTrainingClusterStorageType,
    id: number,
    ids: number[]
  ): Promise<number[]> {
    // Datasets go in one call, so it is all or nothing.
    if (type === 'dataset') {
      try {
        await act(context, id, {
          action: 'remove_dataset',
          dataset_ids: ids
        });
      } catch (error: unknown) {
        throw withDoneIds(error, []);
      }
      return ids;
    }

    // SFS and PFS take one id per call: stop at the first failure and say
    // which ones are already detached.
    const done: number[] = [];
    for (const storageId of ids) {
      try {
        await act(context, id, {
          action: STORAGE[type].remove,
          [`${type}_id`]: storageId
        });
      } catch (error: unknown) {
        throw withDoneIds(error, done);
      }
      done.push(storageId);
    }
    return done;
  }

  private attachContext(
    clusterId: string,
    options: TirTrainingClusterContextOptions
  ): (action?: string) => Promise<attach.AttachContext> {
    const id = assertClusterId(clusterId);
    return async (action) => {
      const context = await contextFor(this.dependencies, options, id);
      return {
        call: (run) => call(context, run),
        cluster:
          action === undefined
            ? await read(context, id)
            : await readGated(context, id, RUNNING, action),
        confirm: (force, question) =>
          confirmUnlessForced(this.dependencies, force, question),
        id,
        vpcs: this.dependencies.createTirVpcClient(context.credentials)
      };
    };
  }

  private async mountedStorage(
    context: Context,
    id: number
  ): Promise<
    Record<TirTrainingClusterStorageType, TirTrainingClusterApiStorage[]>
  > {
    const [sfs, pfs, dataset] = await Promise.all(
      STORAGE_TYPES.map((type) =>
        call(context, (c) => c.listStorage(id, type, true))
      )
    );
    return { dataset: dataset!, pfs: pfs!, sfs: sfs! };
  }

  private async storageContext(
    type: TirTrainingClusterStorageType,
    options: TirTrainingClusterContextOptions,
    id: number
  ): Promise<Context> {
    const credentials = await resolveCredentials(this.dependencies, options);
    // The console offers PFS in Delhi only; checked before any call.
    if (type === 'pfs') {
      assertPfsLocation(credentials.location);
    }
    const context = contextFrom(this.dependencies, credentials);
    context.errors.id = id;
    return context;
  }
}

function keysOf(
  data: unknown,
  fallback: TirTrainingClusterApiItem
): TirTrainingClusterSshKeyResult['keys'] {
  return toClusterDetailItem(isCluster(data) ? data : fallback).ssh_keys ?? [];
}

function sshKeyResult(
  action: 'ssh-key-attach' | 'ssh-key-detach',
  id: number,
  ids: number[],
  cluster: TirTrainingClusterApiItem,
  skipped: number[],
  verb: string
): TirTrainingClusterSshKeyResult {
  return {
    action,
    done_ids: [],
    keys: toClusterDetailItem(cluster).ssh_keys ?? [],
    ssh_key_ids: ids,
    training_cluster_id: id,
    ...(skipped.length === 0
      ? {}
      : {
          warnings: [
            `SSH key${skipped.length === 1 ? '' : 's'} ${skipped.join(', ')} ${skipped.length === 1 ? 'is' : 'are'} ${verb} training cluster ${id}; nothing to do for ${skipped.length === 1 ? 'it' : 'them'}.`
          ]
        })
  };
}
