import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { waitForStatus } from '../../core/waiter.js';
import { afterWrite, formatTirCommand, tirWaitTimeoutError } from '../api.js';
import {
  listTirPlans,
  type TirPlanClient,
  type TirPlanItem
} from '../plan/index.js';
import { resizeDisk, scaleNodes } from './capacity.js';
import type { TirVectorDbClient, TirVectorDbCreateBody } from './client.js';
import {
  assertNotRestoreFailed,
  assertRunning,
  notRunningError,
  notStoppedError,
  restoreFailedError,
  rewriteVectorDbError,
  snapshotNotReadyError,
  snapshotNotReadyToDeleteError,
  type VectorDbOperation
} from './errors.js';
import {
  toCredentialItem,
  toDetailVectorDbItem,
  toListVectorDbItem,
  toSnapshotItem
} from './mappers.js';
import {
  gaugeMetrics,
  INTERVAL_TO_WIRE,
  metricSeries,
  TIR_VECTOR_DB_METRICS
} from './metrics.js';
import {
  assertCollectionName,
  assertSnapshotId,
  assertVectorDbId,
  assertVectorDbName,
  MIN_NODES,
  parseDistance,
  parseInterval,
  parseMetricName,
  parseMinimumInteger,
  parseNodeCount,
  readWaitTimeout
} from './normalizers.js';
import {
  assertHasCollections,
  findSnapshot,
  readSnapshots
} from './snapshot.js';
import type {
  TirVectorDbApiGauge,
  TirVectorDbApiItem,
  TirVectorDbApiMetric,
  TirVectorDbApiSnapshotCreated,
  TirVectorDbContextOptions,
  TirVectorDbCreateCommandResult,
  TirVectorDbCreateOptions,
  TirVectorDbCredentialCommandResult,
  TirVectorDbDeleteCommandResult,
  TirVectorDbDeleteOptions,
  TirVectorDbDetailItem,
  TirVectorDbGetCommandResult,
  TirVectorDbListCommandResult,
  TirVectorDbMetricGetCommandResult,
  TirVectorDbMetricGetOptions,
  TirVectorDbMetricListCommandResult,
  TirVectorDbPlanListCommandResult,
  TirVectorDbResizeCommandResult,
  TirVectorDbResizeOptions,
  TirVectorDbScaleCommandResult,
  TirVectorDbScaleOptions,
  TirVectorDbSnapshotCreateCommandResult,
  TirVectorDbSnapshotDeleteCommandResult,
  TirVectorDbSnapshotDeleteOptions,
  TirVectorDbSnapshotItem,
  TirVectorDbSnapshotListCommandResult,
  TirVectorDbSnapshotRestoreCommandResult,
  TirVectorDbSnapshotRestoreOptions,
  TirVectorDbStateCommandResult,
  TirVectorDbStateOptions,
  TirVectorDbWaitOptions
} from './types.js';

export const VECTOR_DB_DEFAULT_WAIT_TIMEOUT = '30m';
export const VECTOR_DB_SNAPSHOT_CREATE_WAIT_TIMEOUT = '60m';
export const VECTOR_DB_SNAPSHOT_RESTORE_WAIT_TIMEOUT = '90m';

const VECTOR_DB_POLL_INTERVAL_MS = 15_000;
const SNAPSHOT_POLL_INTERVAL_MS = 30_000;
const MIN_TEST_POLL_INTERVAL_MS = 1_000;
const POLL_INTERVAL_ENV_VAR = 'E2ECTL_TEST_TIR_POLL_INTERVAL_MS';

const DEFAULT_COLLECTION_NAME = 'default-collection';
const DEFAULT_REPLICATION_FACTOR = 3;
const DISK_SIZE_AT_CREATE_GB = 30;

export interface TirVectorDbServiceDependencies {
  confirm(message: string): Promise<boolean>;
  createTirPlanClient(credentials: ResolvedTirCredentials): TirPlanClient;
  createTirVectorDbClient(
    credentials: ResolvedTirCredentials
  ): TirVectorDbClient;
  isInteractive: boolean;
  // Test-only: how often --wait polls, in milliseconds.
  pollIntervalMs?: number;
  progress(line: string): void;
  prompt(message: string): Promise<string>;
  store: CredentialResolutionStore;
}

interface Clients {
  client: TirVectorDbClient;
  credentials: ResolvedTirCredentials;
  planClient: TirPlanClient;
}

export class TirVectorDbService {
  constructor(private readonly dependencies: TirVectorDbServiceDependencies) {}

  async listPlans(
    options: TirVectorDbContextOptions
  ): Promise<TirVectorDbPlanListCommandResult> {
    const { planClient } = await this.clients(options);
    return { action: 'plan-list', items: await vectorDbPlans(planClient) };
  }

  async list(
    options: TirVectorDbContextOptions
  ): Promise<TirVectorDbListCommandResult> {
    const { client, credentials } = await this.clients(options);
    try {
      const rows = await client.listVectorDbs();
      return { action: 'list', items: rows.map(toListVectorDbItem) };
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, { credentials, operation: 'list' });
    }
  }

  async get(
    vectorDbId: string,
    options: TirVectorDbContextOptions
  ): Promise<TirVectorDbGetCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    return {
      action: 'get',
      item: await this.readVectorDb(client, id, credentials)
    };
  }

  async create(
    options: TirVectorDbCreateOptions
  ): Promise<TirVectorDbCreateCommandResult> {
    const name = assertVectorDbName(options.name);
    const replicas = parseNodeCount(options.nodes ?? String(MIN_NODES));
    const collectionName = assertCollectionName(
      options.collectionName ?? DEFAULT_COLLECTION_NAME
    );
    const vectorSize = parseMinimumInteger(
      options.vectorSize ?? '1',
      'Vector size',
      '--vector-size',
      1
    );
    const shardNumber = parseMinimumInteger(
      options.shardNumber ?? '1',
      'Shard number',
      '--shard-number',
      1
    );
    const replicationFactor = parseMinimumInteger(
      options.replicationFactor ?? String(DEFAULT_REPLICATION_FACTOR),
      'Replication factor',
      '--replication-factor',
      DEFAULT_REPLICATION_FACTOR
    );
    const distance = parseDistance(options.distance ?? 'cosine');
    const planId = normalizePositiveId(options.planId, 'Plan ID', '--plan-id');

    const { client, credentials, planClient } = await this.clients(options);
    const plans = await vectorDbPlans(planClient);
    if (!plans.some((plan) => plan.hourly?.plan_id === planId)) {
      throw new CliError(
        `Plan ${planId} is not offered for vector databases in ${credentials.location ?? 'this location'}.`,
        {
          code: 'USAGE',
          exitCode: EXIT_CODES.usage,
          suggestion: `Run \`${formatTirCommand('vector-db plan list')}\` and pass a listed hourly plan id with --plan-id.`
        }
      );
    }

    const body: TirVectorDbCreateBody = {
      collections: {
        collection_name: collectionName,
        replication_factor: replicationFactor,
        shard_number: shardNumber,
        sharding_method: 'auto',
        vectors: { distance, size: vectorSize }
      },
      disk_size: DISK_SIZE_AT_CREATE_GB,
      is_pvc_encrypted: options.encryptDisk === true,
      name,
      replicas,
      sku_item_price_id: planId,
      vectordb_type: 'Qdrant'
    };

    let created: TirVectorDbApiItem;
    try {
      created = await client.createVectorDb(body);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        name,
        operation: 'create'
      });
    }

    const id = created.id;
    const timeoutMs = readWaitTimeout(options);
    if (timeoutMs === undefined) {
      return {
        action: 'create',
        items: [toDetailVectorDbItem(created)],
        waited: false
      };
    }

    const item = await afterWrite(
      id,
      async () =>
        await this.waitForRunning(
          client,
          id,
          credentials,
          timeoutMs,
          'It may have failed to deploy; it is billed while it exists.'
        )
    );
    return { action: 'create', items: [item], waited: true };
  }

  async resize(
    vectorDbId: string,
    options: TirVectorDbResizeOptions
  ): Promise<TirVectorDbResizeCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    const current = await this.readVectorDb(client, id, credentials);
    assertNotRestoreFailed(current, id);
    return await resizeDisk(client, credentials, id, current, options.disk);
  }

  async scale(
    vectorDbId: string,
    options: TirVectorDbScaleOptions
  ): Promise<TirVectorDbScaleCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    const current = await this.readVectorDb(client, id, credentials);
    assertNotRestoreFailed(current, id);
    return await scaleNodes(
      this.dependencies,
      client,
      credentials,
      id,
      current,
      options.nodes,
      options.force
    );
  }

  async start(
    vectorDbId: string,
    options: TirVectorDbStateOptions
  ): Promise<TirVectorDbStateCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    const current = await this.readVectorDb(client, id, credentials);
    assertNotRestoreFailed(current, id);
    const status = current.status;

    if (status === 'running' || status === 'deploying') {
      return {
        action: 'start',
        changed: false,
        item: current,
        vector_db_id: id,
        waited: false
      };
    }
    if (status !== 'stopped') {
      throw notStoppedError(id, status);
    }

    try {
      await client.startVectorDb(id);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'start'
      });
    }
    return await this.afterStateWrite(
      client,
      credentials,
      id,
      'start',
      options
    );
  }

  async stop(
    vectorDbId: string,
    options: TirVectorDbStateOptions
  ): Promise<TirVectorDbStateCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    const current = await this.readVectorDb(client, id, credentials);
    assertNotRestoreFailed(current, id);
    const status = current.status;

    if (status === 'stopped' || status === 'stopping') {
      return {
        action: 'stop',
        changed: false,
        item: current,
        vector_db_id: id,
        waited: false
      };
    }
    if (status !== 'running') {
      throw notRunningError(id, status);
    }

    try {
      await client.stopVectorDb(id);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, { credentials, id, operation: 'stop' });
    }
    return await this.afterStateWrite(client, credentials, id, 'stop', options);
  }

  async delete(
    vectorDbId: string,
    options: TirVectorDbDeleteOptions
  ): Promise<TirVectorDbDeleteCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    const name = await this.readNameForDelete(client, id, credentials);

    const target =
      name === undefined ? `vector database ${id}` : `vector database ${name}`;
    // Without a name to type (it could not be read), type its ID.
    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete ${target}? Every collection and snapshot is deleted, the data cannot be recovered, and all charges for it stop. Continue?`,
      name === undefined ? 'vector database ID' : 'vector database name',
      name ?? String(id)
    );
    if (!confirmed) {
      return {
        action: 'delete',
        cancelled: true,
        vector_db_id: id,
        waited: false
      };
    }

    try {
      await client.deleteVectorDb(id);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'delete'
      });
    }
    return {
      action: 'delete',
      cancelled: false,
      vector_db_id: id,
      waited: false
    };
  }

  async snapshotList(
    vectorDbId: string,
    options: TirVectorDbContextOptions
  ): Promise<TirVectorDbSnapshotListCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    await this.readVectorDb(client, id, credentials);
    return {
      action: 'snapshot-list',
      items: await readSnapshots(client, id, credentials),
      vector_db_id: id
    };
  }

  async snapshotCreate(
    vectorDbId: string,
    options: TirVectorDbWaitOptions & TirVectorDbContextOptions
  ): Promise<TirVectorDbSnapshotCreateCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    const current = await this.readVectorDb(client, id, credentials);
    assertNotRestoreFailed(current, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }
    await assertHasCollections(client, id);

    const warnings = [
      'A snapshot stores a copy of every collection and is billed by its size per month until you delete it.'
    ];
    let created: TirVectorDbApiSnapshotCreated;
    try {
      created = await client.createSnapshot(id);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'snapshot-create'
      });
    }

    const snapshotId = created.snapshot_id;
    const scheduled = toSnapshotItem({
      id: snapshotId,
      snapshot_time: created.snapshot_time ?? null,
      status: 'Creating'
    });
    const timeoutMs = readWaitTimeout(options);
    if (timeoutMs === undefined) {
      return {
        action: 'snapshot-create',
        items: [scheduled],
        vector_db_id: id,
        waited: false,
        warnings
      };
    }

    const item = await afterWrite(
      snapshotId,
      async () =>
        await this.waitForSnapshot(
          client,
          id,
          snapshotId,
          credentials,
          timeoutMs
        )
    );
    return {
      action: 'snapshot-create',
      items: [item],
      vector_db_id: id,
      waited: true,
      warnings
    };
  }

  async snapshotRestore(
    vectorDbId: string,
    snapshotId: string,
    options: TirVectorDbSnapshotRestoreOptions
  ): Promise<TirVectorDbSnapshotRestoreCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const sid = assertSnapshotId(snapshotId);
    const { client, credentials } = await this.clients(options);
    const current = await this.readVectorDb(client, id, credentials);
    assertNotRestoreFailed(current, id);
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }

    const snapshot = await findSnapshot(client, id, sid, credentials);
    if (snapshot.status !== 'created') {
      throw snapshotNotReadyError(sid, snapshot.status);
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      options.force,
      `Restore snapshot ${sid} (taken ${snapshot.snapshot_time ?? 'unknown time'}) onto vector database ${current.name}? Every collection in the snapshot goes back to that time, and changes made since are lost. Scaling and the dashboard are blocked while it restores. Continue?`
    );
    if (!confirmed) {
      return {
        action: 'snapshot-restore',
        cancelled: true,
        changed: false,
        item: current,
        snapshot_id: sid,
        vector_db_id: id,
        waited: false
      };
    }

    try {
      await client.restoreSnapshot(id, sid);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'snapshot-restore',
        snapshotId: sid
      });
    }

    const timeoutMs = readWaitTimeout(options);
    const item = await afterWrite(id, async () => {
      if (timeoutMs === undefined) {
        return await this.readVectorDb(client, id, credentials);
      }
      return await this.waitForRunning(
        client,
        id,
        credentials,
        timeoutMs,
        'The restore may have failed or its completion hook never arrived. Check it and contact E2E support if it stays Restoring.'
      );
    });
    return {
      action: 'snapshot-restore',
      cancelled: false,
      changed: true,
      item,
      snapshot_id: sid,
      vector_db_id: id,
      waited: timeoutMs !== undefined
    };
  }

  async snapshotDelete(
    vectorDbId: string,
    snapshotId: string,
    options: TirVectorDbSnapshotDeleteOptions
  ): Promise<TirVectorDbSnapshotDeleteCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const sid = assertSnapshotId(snapshotId);
    const { client, credentials } = await this.clients(options);
    await this.readVectorDb(client, id, credentials);

    const snapshot = await findSnapshot(client, id, sid, credentials);
    if (snapshot.status !== 'created' || snapshot.restoring) {
      throw snapshotNotReadyToDeleteError(sid, snapshot);
    }

    const confirmed = await confirmByTypingUnlessForced(
      this.dependencies,
      options.force,
      `Delete snapshot ${sid}? Its stored copy is removed and cannot be restored. Continue?`,
      'snapshot name',
      snapshot.name
    );
    if (!confirmed) {
      return {
        action: 'snapshot-delete',
        cancelled: true,
        snapshot_id: sid,
        vector_db_id: id,
        waited: false
      };
    }

    try {
      await client.deleteSnapshot(id, sid);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'snapshot-delete',
        snapshotId: sid
      });
    }
    return {
      action: 'snapshot-delete',
      cancelled: false,
      snapshot_id: sid,
      vector_db_id: id,
      waited: false
    };
  }

  async metricList(
    vectorDbId: string,
    options: TirVectorDbContextOptions
  ): Promise<TirVectorDbMetricListCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    const current = await this.readVectorDb(client, id, credentials);
    assertRunning(current, id);

    let gauge: TirVectorDbApiGauge;
    try {
      gauge = await client.getGaugeAll(id);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'metric-list'
      });
    }
    return {
      action: 'metric-list',
      items: gaugeMetrics(gauge),
      vector_db_id: id
    };
  }

  async metricGet(
    vectorDbId: string,
    options: TirVectorDbMetricGetOptions
  ): Promise<TirVectorDbMetricGetCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const metric = parseMetricName(options.metric);
    const interval = parseInterval(options.interval);
    const { client, credentials } = await this.clients(options);
    const current = await this.readVectorDb(client, id, credentials);
    assertRunning(current, id);

    const definition = TIR_VECTOR_DB_METRICS[metric];
    let data: TirVectorDbApiMetric;
    try {
      data = await client.getMetric(
        id,
        definition.api,
        INTERVAL_TO_WIRE[interval]
      );
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'metric-get'
      });
    }

    return {
      action: 'metric-get',
      interval,
      items: metricSeries(data),
      metric,
      unit: definition.unit,
      vector_db_id: id
    };
  }

  async credentialGet(
    vectorDbId: string,
    options: TirVectorDbContextOptions
  ): Promise<TirVectorDbCredentialCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    let raw: TirVectorDbApiItem;
    try {
      raw = await client.getVectorDb(id);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'credential-get'
      });
    }
    return {
      action: 'credential-get',
      item: toCredentialItem(raw),
      vector_db_id: id
    };
  }

  private async clients(options: TirVectorDbContextOptions): Promise<Clients> {
    const credentials = await resolveStoredTirCredentials(
      this.dependencies.store,
      options,
      'project'
    );
    return {
      client: this.dependencies.createTirVectorDbClient(credentials),
      credentials,
      planClient: this.dependencies.createTirPlanClient(credentials)
    };
  }

  private async readVectorDb(
    client: TirVectorDbClient,
    id: number,
    credentials: ResolvedTirCredentials,
    operation: VectorDbOperation = 'get'
  ): Promise<TirVectorDbDetailItem> {
    try {
      return toDetailVectorDbItem(await client.getVectorDb(id));
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, { credentials, id, operation });
    }
  }

  private async afterStateWrite(
    client: TirVectorDbClient,
    credentials: ResolvedTirCredentials,
    id: number,
    action: 'start' | 'stop',
    options: TirVectorDbStateOptions
  ): Promise<TirVectorDbStateCommandResult> {
    const timeoutMs = readWaitTimeout(options);
    const item = await afterWrite(id, async () => {
      if (timeoutMs === undefined) {
        return await this.readVectorDb(client, id, credentials, action);
      }
      return action === 'stop'
        ? await this.waitForStopped(client, id, credentials, timeoutMs)
        : await this.waitForRunning(
            client,
            id,
            credentials,
            timeoutMs,
            'It may have failed to deploy; it is billed while it exists.'
          );
    });
    return {
      action,
      changed: true,
      item,
      vector_db_id: id,
      waited: timeoutMs !== undefined
    };
  }

  private async waitForRunning(
    client: TirVectorDbClient,
    id: number,
    credentials: ResolvedTirCredentials,
    timeoutMs: number,
    note: string
  ): Promise<TirVectorDbDetailItem> {
    const result = await waitForStatus({
      describe: (item) => item.status,
      isDone: (item) => item.status === 'running',
      isFailed: (item) =>
        item.status === 'error' || item.status === 'restore_failed',
      label: `Vector database ${id}`,
      poll: {
        intervalMs: this.intervalMs(VECTOR_DB_POLL_INTERVAL_MS),
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () => await this.readVectorDb(client, id, credentials)
    });

    if (result === undefined) {
      throw tirWaitTimeoutError({
        id,
        note,
        noun: 'Vector database',
        product: 'vector-db'
      });
    }
    if (result.failed) {
      if (result.value.status === 'restore_failed') {
        throw restoreFailedError(id);
      }
      throw new AppError(`Vector database ${id} failed.`, {
        code: 'TIR_VECTOR_DB_FAILED',
        details: [`Status: ${result.value.status}`],
        exitCode: EXIT_CODES.general,
        suggestion: `Check \`${formatTirCommand(`vector-db get ${id}`)}\`; delete it with \`${formatTirCommand(`vector-db delete ${id}`)}\` if you do not need it.`
      });
    }
    return result.value;
  }

  private async waitForStopped(
    client: TirVectorDbClient,
    id: number,
    credentials: ResolvedTirCredentials,
    timeoutMs: number
  ): Promise<TirVectorDbDetailItem> {
    const result = await waitForStatus({
      describe: (item) => item.status,
      isDone: (item) => item.status === 'stopped',
      isFailed: (item) => item.status === 'error',
      label: `Vector database ${id}`,
      poll: {
        intervalMs: this.intervalMs(VECTOR_DB_POLL_INTERVAL_MS),
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () => await this.readVectorDb(client, id, credentials)
    });

    if (result === undefined) {
      throw tirWaitTimeoutError({
        id,
        noun: 'Vector database',
        product: 'vector-db'
      });
    }
    if (result.failed) {
      throw new AppError(`Vector database ${id} failed to stop.`, {
        code: 'TIR_VECTOR_DB_FAILED',
        details: [`Status: ${result.value.status}`],
        exitCode: EXIT_CODES.general,
        suggestion: `Check \`${formatTirCommand(`vector-db get ${id}`)}\`.`
      });
    }
    return result.value;
  }

  private async waitForSnapshot(
    client: TirVectorDbClient,
    id: number,
    snapshotId: number,
    credentials: ResolvedTirCredentials,
    timeoutMs: number
  ): Promise<TirVectorDbSnapshotItem> {
    const result = await waitForStatus({
      describe: (item) => item.status,
      isDone: (item) => item.status === 'created',
      isFailed: (item) => item.status === 'failed',
      label: `Snapshot ${snapshotId}`,
      poll: {
        intervalMs: this.intervalMs(SNAPSHOT_POLL_INTERVAL_MS),
        timeoutMs
      },
      progress: (line) => {
        this.dependencies.progress(line);
      },
      read: async () => {
        const snapshots = await readSnapshots(client, id, credentials);
        return (
          snapshots.find((candidate) => candidate.id === snapshotId) ?? {
            id: snapshotId,
            name: `Snapshot-${snapshotId}`,
            restoring: false,
            snapshot_time: null,
            status: 'unknown'
          }
        );
      }
    });

    if (result === undefined) {
      throw new AppError(`Snapshot ${snapshotId} is still being created.`, {
        code: 'TIR_WAIT_TIMEOUT',
        doneIds: [snapshotId],
        exitCode: EXIT_CODES.general,
        suggestion: `Check \`${formatTirCommand(`vector-db snapshot list ${id}`)}\`; delete it with \`${formatTirCommand(`vector-db snapshot delete ${id} ${snapshotId}`)}\` if you do not need it.`
      });
    }
    if (result.failed) {
      throw new AppError(`Snapshot ${snapshotId} failed.`, {
        code: 'TIR_VECTOR_DB_SNAPSHOT_FAILED',
        doneIds: [snapshotId],
        exitCode: EXIT_CODES.general,
        suggestion: `Check \`${formatTirCommand(`vector-db snapshot list ${id}`)}\`; delete it with \`${formatTirCommand(`vector-db snapshot delete ${id} ${snapshotId}`)}\` to end its charge.`
      });
    }
    return result.value;
  }

  private async readNameForDelete(
    client: TirVectorDbClient,
    id: number,
    credentials: ResolvedTirCredentials
  ): Promise<string | undefined> {
    try {
      return (await this.readVectorDb(client, id, credentials, 'delete')).name;
    } catch (error: unknown) {
      // On a 412 the list row is used, so the delete still goes out.
      if (error instanceof AppError && error.httpStatus === 412) {
        try {
          const rows = await client.listVectorDbs();
          return rows.find((row) => row.id === id)?.name;
        } catch {
          return undefined;
        }
      }
      throw error;
    }
  }

  private intervalMs(fallback: number): number {
    return (
      this.dependencies.pollIntervalMs ?? readTestPollIntervalMs() ?? fallback
    );
  }
}

async function vectorDbPlans(
  planClient: TirPlanClient
): Promise<TirPlanItem[]> {
  const plans = await listTirPlans(
    planClient,
    { service: 'vector_db' },
    'vector-db plan list'
  );
  // A committed price is billed in full on every usage row, so only an hourly
  // plan may reach create; the SKU list may also carry committed prices.
  return plans
    .filter((plan) => plan.series === 'CPU' && plan.hourly !== null)
    .map((plan) => ({ ...plan, committed: [] }));
}

function readTestPollIntervalMs(): number | undefined {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : undefined;
}
