import {
  resolveStoredTirCredentials,
  type CredentialResolutionStore,
  type ResolvedTirCredentials
} from '../../config/index.js';
import {
  confirmByTypingUnlessForced,
  confirmUnlessForced
} from '../../core/confirm.js';
import {
  AppError,
  CliError,
  EXIT_CODES,
  type ExitCode
} from '../../core/errors.js';
import {
  normalizePositiveId,
  normalizeRequiredString
} from '../../core/normalize.js';
import { parseWaitTimeout, waitForStatus } from '../../core/waiter.js';
import {
  afterWrite,
  formatAddedCost,
  formatTirCommand,
  isOutcomeUnknown,
  rebuildError,
  tirApiText,
  tirWaitTimeoutError,
  toTirStatus
} from '../api.js';
import {
  listTirPlans,
  type TirPlanClient,
  type TirPlanItem
} from '../plan/index.js';
import type { TirVectorDbClient, TirVectorDbCreateBody } from './client.js';
import type {
  TirVectorDbApiGauge,
  TirVectorDbApiItem,
  TirVectorDbApiMetric,
  TirVectorDbApiSnapshotCreated,
  TirVectorDbApiPrice,
  TirVectorDbApiSnapshot,
  TirVectorDbContextOptions,
  TirVectorDbCreateCommandResult,
  TirVectorDbCreateOptions,
  TirVectorDbCredentialCommandResult,
  TirVectorDbCredentialItem,
  TirVectorDbCustomSku,
  TirVectorDbDeleteCommandResult,
  TirVectorDbDeleteOptions,
  TirVectorDbDetailItem,
  TirVectorDbGetCommandResult,
  TirVectorDbInterval,
  TirVectorDbListCommandResult,
  TirVectorDbListItem,
  TirVectorDbMetricGetCommandResult,
  TirVectorDbMetricGetOptions,
  TirVectorDbMetricListCommandResult,
  TirVectorDbMetricListItem,
  TirVectorDbMetricName,
  TirVectorDbMetricPoint,
  TirVectorDbMetricSeriesItem,
  TirVectorDbMetricUnit,
  TirVectorDbPlan,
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
const MAX_DISK_SIZE_GB = 1000;
const MAX_NODES = 10;
const MIN_NODES = 3;
const NAME_MAX_LENGTH = 50;
const COLLECTION_NAME_MAX_LENGTH = 255;
const VECTOR_DB_NAME_PATTERN = /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/;

const DISTANCE_CHOICES: Readonly<Record<string, string>> = {
  cosine: 'Cosine',
  dot: 'Dot',
  euclid: 'Euclid',
  manhattan: 'Manhattan'
};

export const TIR_VECTOR_DB_METRICS: Readonly<
  Record<TirVectorDbMetricName, { api: string; unit: TirVectorDbMetricUnit }>
> = {
  cpu_utilization: {
    api: 'container_cpu_usage_seconds_total',
    unit: 'percent'
  },
  grpc_avg_duration_seconds: {
    api: 'grpc_responses_avg_duration_seconds',
    unit: 'seconds'
  },
  grpc_failed_requests: {
    api: 'grpc_responses_fail_total',
    unit: 'count'
  },
  grpc_requests: { api: 'grpc_responses_total', unit: 'count' },
  memory_used: { api: 'container_memory_usage_bytes', unit: 'bytes' },
  pending_operations: {
    api: 'cluster_pending_operations_total',
    unit: 'count'
  },
  rest_avg_duration_seconds: {
    api: 'rest_responses_avg_duration_seconds',
    unit: 'seconds'
  },
  rest_failed_requests: {
    api: 'rest_responses_fail_total',
    unit: 'count'
  },
  rest_requests: { api: 'rest_responses_total', unit: 'count' }
};

export const TIR_VECTOR_DB_METRIC_NAMES = Object.keys(
  TIR_VECTOR_DB_METRICS
) as TirVectorDbMetricName[];

export const TIR_VECTOR_DB_INTERVALS: readonly TirVectorDbInterval[] = [
  '5m',
  '1h',
  '1d',
  '7d',
  '30d'
];

// The API sends 30 days as 1mn.
const INTERVAL_TO_WIRE: Readonly<Record<TirVectorDbInterval, string>> = {
  '30d': '1mn',
  '1d': '1d',
  '1h': '1h',
  '5m': '5m',
  '7d': '7d'
};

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

type VectorDbOperation =
  | 'create'
  | 'credential-get'
  | 'delete'
  | 'get'
  | 'list'
  | 'metric-get'
  | 'metric-list'
  | 'plan-list'
  | 'resize'
  | 'scale'
  | 'snapshot-create'
  | 'snapshot-delete'
  | 'snapshot-list'
  | 'snapshot-restore'
  | 'start'
  | 'stop';

interface ErrorContext {
  credentials?: ResolvedTirCredentials;
  id?: number;
  name?: string;
  operation: VectorDbOperation;
  snapshotId?: number;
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
    return await this.resizeDisk(
      client,
      credentials,
      id,
      current,
      options.disk
    );
  }

  async scale(
    vectorDbId: string,
    options: TirVectorDbScaleOptions
  ): Promise<TirVectorDbScaleCommandResult> {
    const id = assertVectorDbId(vectorDbId);
    const { client, credentials } = await this.clients(options);
    const current = await this.readVectorDb(client, id, credentials);
    assertNotRestoreFailed(current, id);
    return await this.scaleNodes(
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
      items: await this.readSnapshots(client, id, credentials),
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
    await this.assertHasCollections(client, id);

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

    const snapshot = await this.findSnapshot(client, id, sid, credentials);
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

    const snapshot = await this.findSnapshot(client, id, sid, credentials);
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

  private async readSnapshots(
    client: TirVectorDbClient,
    id: number,
    credentials: ResolvedTirCredentials
  ): Promise<TirVectorDbSnapshotItem[]> {
    try {
      const rows = await client.listSnapshots(id);
      return [...rows]
        .sort((left, right) => right.id - left.id)
        .map(toSnapshotItem);
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'snapshot-list'
      });
    }
  }

  private async findSnapshot(
    client: TirVectorDbClient,
    id: number,
    snapshotId: number,
    credentials: ResolvedTirCredentials
  ): Promise<TirVectorDbSnapshotItem> {
    const snapshots = await this.readSnapshots(client, id, credentials);
    const snapshot = snapshots.find((candidate) => candidate.id === snapshotId);
    if (snapshot === undefined) {
      throw snapshotNotFoundError(id, snapshotId);
    }
    return snapshot;
  }

  private async assertHasCollections(
    client: TirVectorDbClient,
    id: number
  ): Promise<void> {
    // Refuse only a count that parses to 0; "" or a failed read defers to the
    // backend, so a stray Failed snapshot can never be created for nothing.
    let value: unknown;
    try {
      const gauge = await client.getGauge(id, 'collections_total');
      value = gauge.collections_total;
    } catch {
      return;
    }
    if (toNumber(value) === 0) {
      throw new AppError('This database has no collections to snapshot.', {
        code: 'TIR_VECTOR_DB_NO_COLLECTIONS',
        exitCode: EXIT_CODES.general,
        suggestion:
          'Create one with the Qdrant client first, then take the snapshot.'
      });
    }
  }

  private async scaleNodes(
    client: TirVectorDbClient,
    credentials: ResolvedTirCredentials,
    id: number,
    current: TirVectorDbDetailItem,
    nodesText: string,
    force: boolean | undefined
  ): Promise<TirVectorDbScaleCommandResult> {
    const nodes = parseNodeCount(nodesText);
    const currentNodes = current.node_count;
    if (currentNodes !== null && nodes < currentNodes) {
      throw new CliError(`--nodes must be above ${currentNodes}.`, {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Nodes cannot be removed; pass a larger count.'
      });
    }
    if (nodes === currentNodes) {
      return {
        action: 'scale',
        cancelled: false,
        changed: false,
        item: current,
        node_count: currentNodes,
        vector_db_id: id,
        waited: false
      };
    }
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }

    const confirmed = await confirmUnlessForced(
      this.dependencies,
      force,
      nodeQuestion(id, nodes, currentNodes, current)
    );
    if (!confirmed) {
      return {
        action: 'scale',
        cancelled: true,
        changed: false,
        item: current,
        node_count: currentNodes,
        vector_db_id: id,
        waited: false
      };
    }

    try {
      const updated = toDetailVectorDbItem(
        await client.updateReplicas(id, nodes)
      );
      return {
        action: 'scale',
        cancelled: false,
        changed: true,
        item: updated,
        node_count: updated.node_count ?? nodes,
        vector_db_id: id,
        waited: false
      };
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'scale'
      });
    }
  }

  private async resizeDisk(
    client: TirVectorDbClient,
    credentials: ResolvedTirCredentials,
    id: number,
    current: TirVectorDbDetailItem,
    diskText: string
  ): Promise<TirVectorDbResizeCommandResult> {
    const disk = parseDiskSize(diskText);
    const currentDisk = current.disk_size_gb;
    if (currentDisk !== null && disk < currentDisk) {
      throw new CliError(
        `--disk must be at least ${currentDisk} GB and at most ${MAX_DISK_SIZE_GB} GB.`,
        {
          code: 'USAGE',
          exitCode: EXIT_CODES.usage,
          suggestion: 'Disks cannot shrink; pass the current size or more.'
        }
      );
    }
    if (disk > MAX_DISK_SIZE_GB) {
      throw new CliError(
        `--disk must be at least ${currentDisk ?? 10} GB and at most ${MAX_DISK_SIZE_GB} GB.`,
        {
          code: 'USAGE',
          exitCode: EXIT_CODES.usage,
          suggestion: `Pass a size up to ${MAX_DISK_SIZE_GB} GB.`
        }
      );
    }
    if (disk === currentDisk) {
      return {
        action: 'resize',
        changed: false,
        disk_size_gb: disk,
        item: current,
        vector_db_id: id,
        waited: false
      };
    }
    if (current.status !== 'running') {
      throw notRunningError(id, current.status);
    }

    const warnings = [diskWarning(currentDisk, disk)];
    try {
      const updated = toDetailVectorDbItem(await client.updateDisk(id, disk));
      return {
        action: 'resize',
        changed: true,
        disk_size_gb: disk,
        item: updated,
        vector_db_id: id,
        waited: false,
        warnings
      };
    } catch (error: unknown) {
      throw rewriteVectorDbError(error, {
        credentials,
        id,
        operation: 'resize'
      });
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
        const snapshots = await this.readSnapshots(client, id, credentials);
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
      // The key store or the platform can block the one action that ends
      // billing, so a 412 falls back to the list row and the delete still
      // goes out.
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

export function toListVectorDbItem(
  raw: TirVectorDbApiItem
): TirVectorDbListItem {
  return {
    created_at: raw.created_at ?? null,
    dashboard_url: raw.dashboard_url ?? '',
    disk_size_gb: toNumber(raw.disk_size),
    id: raw.id,
    name: raw.name,
    status: toTirStatus(raw.status ?? ''),
    type: raw.vectordb_type ?? 'Qdrant',
    updated_at: raw.updated_at ?? null
  };
}

export function toDetailVectorDbItem(
  raw: TirVectorDbApiItem
): TirVectorDbDetailItem {
  const isPrivate =
    raw.private_cloud_id !== null && raw.private_cloud_id !== undefined;
  return {
    cluster_type: isPrivate ? 'private' : 'e2e',
    created_at: raw.created_at ?? null,
    custom_sku: isPrivate ? toCustomSku(raw.custom_sku) : null,
    dashboard_url: raw.dashboard_url ?? '',
    disk_size_gb: toNumber(raw.disk_size),
    endpoint_url: raw.endpoint_url ?? null,
    id: raw.id,
    location: raw.location ?? null,
    name: raw.name,
    node_count: toNumber(raw.replicas),
    plan: isPrivate ? null : toPlan(raw),
    private_cloud_name: raw.private_cloud_name ?? null,
    status: toTirStatus(raw.status ?? ''),
    type: raw.vectordb_type ?? 'Qdrant',
    updated_at: raw.updated_at ?? null
  };
}

export function toSnapshotItem(
  raw: TirVectorDbApiSnapshot
): TirVectorDbSnapshotItem {
  return {
    id: raw.id,
    name: `Snapshot-${raw.id}`,
    restoring: raw.restoring_status === true,
    snapshot_time: raw.snapshot_time ?? null,
    status: toTirStatus(raw.status ?? '')
  };
}

export function toCredentialItem(
  raw: TirVectorDbApiItem & {
    api_key?: string | null;
    read_only_api_key?: string | null;
  }
): TirVectorDbCredentialItem {
  return {
    api_key: raw.api_key ?? '',
    dashboard_url: raw.dashboard_url ?? '',
    endpoint_url: raw.endpoint_url ?? null,
    read_only_api_key: raw.read_only_api_key ?? ''
  };
}

function toPlan(raw: TirVectorDbApiItem): TirVectorDbPlan | null {
  const specs = raw.sku_details?.specs;
  const price = raw.sku_details?.plan;
  if (specs === undefined || specs === null) {
    return price === undefined || price === null
      ? null
      : toPlanFromPrice(price);
  }
  return toPlanFromSpecs(specs, price);
}

function toPlanFromSpecs(
  specs: NonNullable<NonNullable<TirVectorDbApiItem['sku_details']>['specs']>,
  price: TirVectorDbApiPrice | null | undefined
): TirVectorDbPlan {
  return {
    currency: price?.currency ?? null,
    gpu: toNumber(specs.gpu) ?? 0,
    gpu_memory_gb: toNumber(specs.gpu_memory) ?? 0,
    memory_gb: toNumber(specs.memory),
    name: specs.name ?? null,
    plan_id: toNumber(price?.sku_item_price_id),
    series: specs.series ?? null,
    sku_type: price?.sku_type ?? null,
    unit_price: toNumber(price?.unit_price),
    vcpu: toNumber(specs.cpu)
  };
}

function toPlanFromPrice(price: TirVectorDbApiPrice): TirVectorDbPlan {
  return {
    currency: price.currency ?? null,
    gpu: 0,
    gpu_memory_gb: 0,
    memory_gb: null,
    name: null,
    plan_id: toNumber(price.sku_item_price_id),
    series: null,
    sku_type: price.sku_type ?? null,
    unit_price: toNumber(price.unit_price),
    vcpu: null
  };
}

function toCustomSku(
  raw: TirVectorDbApiItem['custom_sku']
): TirVectorDbCustomSku | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  return {
    memory_gb: toNumber(raw.memory_gb ?? raw.memory),
    vcpu: toNumber(raw.vcpu ?? raw.cpu)
  };
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function gaugeMetrics(gauge: TirVectorDbApiGauge): TirVectorDbMetricListItem[] {
  return [
    { label: 'cluster_peers', source: 'cluster_peers_total' },
    { label: 'collections', source: 'collections_total' },
    { label: 'vectors', source: 'collections_vector_total' }
  ].map(({ label, source }) => ({
    name: label,
    unit: 'count' as const,
    value: toNumber(gauge[source])
  }));
}

function metricSeries(
  data: TirVectorDbApiMetric
): TirVectorDbMetricSeriesItem[] {
  const direct = asSeries(data);
  if (direct !== undefined) {
    return [{ node: null, points: toPoints(direct) }];
  }

  return Object.entries(data as Record<string, unknown>)
    .filter(([, value]) => value !== null && typeof value === 'object')
    .map(([node, value]) => ({
      node,
      points: toPoints(asSeries(value) ?? { values: [], time: [] })
    }));
}

type SeriesLabel = number | string | null | undefined;

function asSeries(
  value: unknown
): { time: SeriesLabel[]; values: SeriesLabel[] } | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const time = record.time_series;
  const values = record.value_series;
  if (!Array.isArray(time) || !Array.isArray(values)) {
    return undefined;
  }
  return { time: time as SeriesLabel[], values: values as SeriesLabel[] };
}

function toPoints(series: {
  time: SeriesLabel[];
  values: SeriesLabel[];
}): TirVectorDbMetricPoint[] {
  return series.time.map((label, index) => ({
    label: label === null || label === undefined ? null : String(label),
    time: null,
    value: toNumber(series.values[index])
  }));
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

function assertVectorDbId(value: string): number {
  return normalizePositiveId(value, 'Vector database ID', '<vectorDbId>');
}

function assertSnapshotId(value: string): number {
  return normalizePositiveId(value, 'Snapshot ID', '<snapshotId>');
}

function assertVectorDbName(value: string): string {
  const name = normalizeRequiredString(value, 'Vector database name', '--name');
  if (name.length > NAME_MAX_LENGTH || !VECTOR_DB_NAME_PATTERN.test(name)) {
    throw new CliError(`Vector database name "${name}" is not allowed.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Use lowercase letters, digits and hyphens; start and end with a letter or digit; at most 50 characters.'
    });
  }
  return name;
}

function assertCollectionName(value: string): string {
  const name = normalizeRequiredString(
    value,
    'Collection name',
    '--collection-name'
  );
  if (name.length > COLLECTION_NAME_MAX_LENGTH) {
    throw new CliError(
      `Collection name must be at most ${COLLECTION_NAME_MAX_LENGTH} characters.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Pass a shorter --collection-name.'
      }
    );
  }
  return name;
}

function parseNodeCount(value: string): number {
  const text = value.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < MIN_NODES || parsed > MAX_NODES) {
    throw new CliError(
      `Node count must be a whole number from ${MIN_NODES} to ${MAX_NODES}.`,
      {
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass --nodes ${MIN_NODES} to ${MAX_NODES}.`
      }
    );
  }
  return parsed;
}

function parseDiskSize(value: string): number {
  const text = value.trim();
  if (!/^\d+$/.test(text)) {
    throw new CliError('--disk must be a whole number of GB.', {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass a size in whole GB, such as --disk 100.'
    });
  }
  return Number(text);
}

function parseMinimumInteger(
  value: string,
  label: string,
  flag: string,
  min: number
): number {
  const text = value.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new CliError(`${label} must be a whole number of at least ${min}.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: `Pass ${flag} ${min} or more.`
    });
  }
  return parsed;
}

function parseDistance(value: string): string {
  const normalized = value.trim().toLowerCase();
  const canonical = DISTANCE_CHOICES[normalized];
  if (canonical === undefined) {
    throw new CliError(`Distance "${value}" is not allowed.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Use one of: cosine, euclid, dot, manhattan.'
    });
  }
  return canonical;
}

function parseMetricName(value: string): TirVectorDbMetricName {
  if (value in TIR_VECTOR_DB_METRICS) {
    return value as TirVectorDbMetricName;
  }
  throw new CliError(`Metric "${value}" is not known.`, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion: `Use one of: ${TIR_VECTOR_DB_METRIC_NAMES.join(', ')}.`
  });
}

function parseInterval(value: string): TirVectorDbInterval {
  if ((TIR_VECTOR_DB_INTERVALS as readonly string[]).includes(value)) {
    return value as TirVectorDbInterval;
  }
  throw new CliError(`Interval "${value}" is not allowed.`, {
    code: 'USAGE',
    exitCode: EXIT_CODES.usage,
    suggestion: `Use one of: ${TIR_VECTOR_DB_INTERVALS.join(', ')}.`
  });
}

function readWaitTimeout(options: TirVectorDbWaitOptions): number | undefined {
  return options.wait === true
    ? parseWaitTimeout(options.waitTimeout)
    : undefined;
}

function readTestPollIntervalMs(): number | undefined {
  const value = Number(process.env[POLL_INTERVAL_ENV_VAR]);
  return Number.isInteger(value) && value > 0
    ? Math.max(value, MIN_TEST_POLL_INTERVAL_MS)
    : undefined;
}

function nodeQuestion(
  id: number,
  nodes: number,
  currentNodes: number | null,
  current: TirVectorDbDetailItem
): string {
  const change =
    currentNodes === null
      ? `Grow vector database ${current.name} (${id}) to ${nodes} nodes?`
      : `Grow vector database ${current.name} (${id}) from ${currentNodes} to ${nodes} nodes?`;
  const cost = formatAddedCost({
    added: nodes - (currentNodes ?? 0),
    currency: current.plan?.currency,
    price: current.plan?.unit_price,
    unit: 'node',
    upTo: currentNodes === null
  });
  return `${change} ${cost} Nodes cannot be removed later. New nodes start empty; existing data is not moved to them. Continue?`;
}

function diskWarning(currentDisk: number | null, newDisk: number): string {
  return `Growing every node's disk from ${currentDisk ?? '?'} to ${newDisk} GB adds a monthly disk charge on every node for the extra GB that continues while the database exists, stopped or not, and cannot be undone.`;
}

function assertNotRestoreFailed(item: TirVectorDbDetailItem, id: number): void {
  if (item.status === 'restore_failed') {
    throw restoreFailedError(id);
  }
}

function assertRunning(item: TirVectorDbDetailItem, id: number): void {
  assertNotRestoreFailed(item, id);
  if (item.status !== 'running') {
    throw notRunningError(id, item.status);
  }
}

function restoreFailedError(id: number): AppError {
  return new AppError(
    `Vector database ${id} is in Restore Failed and keeps billing its nodes.`,
    {
      code: 'TIR_VECTOR_DB_RESTORE_FAILED',
      details: [`Vector database ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Contact E2E support, or delete it with \`${formatTirCommand(`vector-db delete ${id}`)}\`.`
    }
  );
}

function notRunningError(id: number, status: string): AppError {
  return new AppError(
    `Vector database ${id} is ${status}; this needs it running.`,
    {
      code: 'TIR_NOT_RUNNING',
      details: [`Vector database ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`vector-db get ${id}`)}\`, and start it if it is stopped.`
    }
  );
}

function notStoppedError(id: number, status: string): AppError {
  return new AppError(
    `Vector database ${id} is ${status}; it can be started only when stopped.`,
    {
      code: 'TIR_VECTOR_DB_NOT_STOPPED',
      details: [`Vector database ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Check \`${formatTirCommand(`vector-db get ${id}`)}\`.`
    }
  );
}

function snapshotNotReadyError(snapshotId: number, status: string): AppError {
  return new AppError(
    `Snapshot ${snapshotId} is ${status}; only a created snapshot can be restored.`,
    {
      code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY',
      details: [`Snapshot ID: ${snapshotId}`],
      exitCode: EXIT_CODES.general,
      suggestion: 'Wait for it to finish, then try again.'
    }
  );
}

function snapshotNotReadyToDeleteError(
  snapshotId: number,
  snapshot: TirVectorDbSnapshotItem
): AppError {
  const state = snapshot.restoring ? 'restoring' : snapshot.status;
  return new AppError(
    `Snapshot ${snapshotId} cannot be deleted while it is ${state} or restoring; if it is listed, the delete did not go through.`,
    {
      code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY',
      details: [`Snapshot ID: ${snapshotId}`],
      exitCode: EXIT_CODES.general,
      suggestion: 'Wait for it to finish, then try again.'
    }
  );
}

function snapshotNotFoundError(id: number, snapshotId: number): AppError {
  return new AppError(
    `Snapshot ${snapshotId} was not found on vector database ${id}.`,
    {
      code: 'TIR_NOT_FOUND',
      details: [`Snapshot ID: ${snapshotId}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand(`vector-db snapshot list ${id}`)}\` to see the snapshots.`
    }
  );
}

function vectorDbNotFoundError(
  id: number,
  credentials: ResolvedTirCredentials | undefined
): AppError {
  const project = credentials?.project_id ?? 'this project';
  const location = credentials?.location ?? 'this location';
  return new AppError(
    `Vector database ${id} was not found in project ${project} (${location}).`,
    {
      code: 'TIR_NOT_FOUND',
      details: [`Vector database ID: ${id}`],
      exitCode: EXIT_CODES.general,
      suggestion: `Run \`${formatTirCommand('vector-db list')}\` to see the databases in this project and location.`
    }
  );
}

interface RewriteRule {
  make: (error: AppError, context: ErrorContext) => AppError;
  pattern: RegExp;
}

function rebuild(
  error: AppError,
  changes: {
    code?: string;
    doneIds?: number[];
    exitCode?: ExitCode;
    message?: string;
    suggestion?: string;
  }
): AppError {
  return rebuildError(error, {
    code: changes.code ?? error.code,
    ...(changes.doneIds === undefined ? {} : { doneIds: changes.doneIds }),
    ...(changes.exitCode === undefined ? {} : { exitCode: changes.exitCode }),
    ...(changes.message === undefined ? {} : { message: changes.message }),
    suggestion: changes.suggestion
  });
}

const DETERMINISTIC_ERRORS: readonly RewriteRule[] = [
  {
    // On this refusal E2E has not saved or billed the new size.
    make: (error) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_RESIZE_FAILED',
        message:
          'E2E could not change the disk size. The database keeps its old size and price.',
        suggestion:
          'If you just added nodes, wait a few minutes and try again. Contact E2E support if it keeps failing.'
      }),
    pattern: /Qdrant Disk Size updation failed/i
  },
  {
    // On this refusal E2E has not saved or billed the new node count.
    make: (error) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_SCALE_FAILED',
        message:
          'E2E could not add the nodes. The node count and price stay the same.',
        suggestion:
          'Wait a few minutes and try again. Contact E2E support if it keeps failing.'
      }),
    pattern: /VectorDB updation failed/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_NAME_TAKEN',
        message: `A vector database named ${context.name ?? ''} already exists in this project.`,
        suggestion: 'Choose another --name.'
      }),
    pattern: /same name already exists/i
  },
  {
    make: (error) =>
      rebuild(error, {
        code: 'TIR_INSUFFICIENT_CREDIT',
        suggestion: 'Add credit in the console, then run the command again.'
      }),
    pattern: /Insufficient Credits/i
  },
  {
    make: (error) =>
      rebuild(error, {
        code: 'TIR_NO_CAPACITY',
        suggestion: `Try again later, or pick a plan with available: true in \`${formatTirCommand('vector-db plan list')}\`.`
      }),
    pattern: /Inventory temporarily unavailable/i
  },
  {
    make: (error) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_NO_COLLECTIONS',
        message: 'This database has no collections to snapshot.',
        suggestion:
          'Create one with the Qdrant client first, then take the snapshot.'
      }),
    pattern: /No Collection is present in cluster/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_SNAPSHOT_IN_PROGRESS',
        message: 'A snapshot is being created.',
        suggestion:
          context.id === undefined
            ? 'Wait for it, then try again.'
            : `Wait for it, or check \`${formatTirCommand(`vector-db snapshot list ${context.id}`)}\`.`
      }),
    pattern: /Snapshot creation in progress/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_SNAPSHOT_NOT_READY',
        message:
          context.snapshotId === undefined
            ? 'The snapshot is not ready.'
            : `Snapshot ${context.snapshotId} is not ready; only a created snapshot can be used.`,
        suggestion: 'Wait for it to finish, then try again.'
      }),
    pattern:
      /Snapshot Not Created|Snapshot Deletion Failed|Snapshot cannot be restored/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_NOT_RUNNING',
        message:
          context.id === undefined
            ? 'The vector database is not running; this needs it running.'
            : `Vector database ${context.id} is not running; this needs it running.`,
        suggestion:
          context.id === undefined
            ? 'Start it first.'
            : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`, and start it if it is stopped.`
      }),
    pattern: /NOT in RUNNING state/i
  },
  {
    make: (error, context) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_NOT_STOPPED',
        message:
          context.id === undefined
            ? 'The vector database is not stopped; it can be started only when stopped.'
            : `Vector database ${context.id} is not stopped; it can be started only when stopped.`,
        suggestion:
          context.id === undefined
            ? 'Stop it first.'
            : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`.`
      }),
    pattern: /NOT in STOPPED state/i
  },
  {
    make: (error) =>
      rebuild(error, {
        code: 'TIR_VECTOR_DB_DISK_PRICING',
        message: 'Disk pricing is not available right now.',
        suggestion: 'Contact E2E support.'
      }),
    pattern: /Storage SkuItemPrice not found/i
  }
];

function rewriteVectorDbError(error: unknown, context: ErrorContext): unknown {
  const rewritten = rewriteVectorDbMessage(error, context);
  return rewritten instanceof AppError ? scrubDetails(rewritten) : rewritten;
}

const INTERNAL_DETAIL_NAMES: [RegExp, string][] = [
  [/Qdrant Disk Size updation failed/gi, 'The disk change failed'],
  [/VectorDB/gi, 'vector database']
];

// Every branch keeps the backend text in details, so clean them last.
function scrubDetails(error: AppError): AppError {
  const details = error.details.map((line) =>
    INTERNAL_DETAIL_NAMES.reduce(
      (text, [pattern, name]) => text.replace(pattern, name),
      line
    )
  );
  if (details.every((line, index) => line === error.details[index])) {
    return error;
  }
  return rebuildError(error, {
    code: error.code,
    details,
    suggestion: error.suggestion
  });
}

function rewriteVectorDbMessage(
  error: unknown,
  context: ErrorContext
): unknown {
  if (!(error instanceof AppError)) {
    return error;
  }
  if (error.httpStatus === 404) {
    return rewriteNotFound(error, context);
  }

  const text = tirApiText(error);
  for (const rule of DETERMINISTIC_ERRORS) {
    if (
      !isOutcomeUnknown(error) &&
      (rule.pattern.test(text) || rule.pattern.test(error.message))
    ) {
      return rule.make(error, context);
    }
  }

  if (error.code === 'TIR_WRITE_UNCERTAIN') {
    const rewritten = rewriteUncertainWrite(error, context);
    return rewritten === error ? rewriteInternalNames(error) : rewritten;
  }
  if (error.code === 'API_REQUEST_FAILED') {
    const rewritten = rewriteUpstreamRead(error, text, context);
    return rewritten === error ? rewriteInternalNames(error) : rewritten;
  }
  return rewriteInternalNames(error);
}

// Unknown backend texts can still carry a product token. Replace the whole
// message, and clean the details, so no internal name reaches the user.
function rewriteInternalNames(error: AppError): AppError {
  const token = /VectorDB|Qdrant Disk Size updation/i;
  const text = `${error.message}\n${tirApiText(error)}\n${error.details.join('\n')}`;
  if (!token.test(text)) {
    return error;
  }
  return rebuildError(error, {
    code: error.code,
    message: 'The vector database request failed.',
    suggestion: error.suggestion
  });
}

function rewriteNotFound(error: AppError, context: ErrorContext): AppError {
  if (
    context.snapshotId !== undefined &&
    /snapshot/i.test(`${error.message}\n${tirApiText(error)}`)
  ) {
    return context.id === undefined
      ? error
      : snapshotNotFoundError(context.id, context.snapshotId);
  }
  if (context.id === undefined) {
    return error;
  }
  return vectorDbNotFoundError(context.id, context.credentials);
}

const UNCERTAIN_WRITE: Readonly<
  Partial<
    Record<
      VectorDbOperation,
      (
        context: ErrorContext,
        text: string
      ) => { message: string; suggestion: string }
    >
  >
> = {
  create: (_context, text) => ({
    message: /couldn't complete your request right now/i.test(text)
      ? 'The vector database may have been created.'
      : 'The vector database may or may not have been created.',
    suggestion: `Check \`${formatTirCommand('vector-db list')}\` before running create again.`
  }),
  delete: () => ({
    message: 'The delete may have gone through.',
    suggestion: `Check \`${formatTirCommand('vector-db list')}\`; if the database is still listed, retry, and contact support if it repeats.`
  }),
  resize: (context) => ({
    message: 'The disk change may have gone through.',
    suggestion:
      context.id === undefined
        ? 'Check the database before running it again.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`; if you just added nodes, wait a few minutes and try again.`
  }),
  scale: (context) => ({
    message: 'The node change may have gone through.',
    suggestion:
      context.id === undefined
        ? 'Check the database before running it again.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\` before retrying.`
  }),
  'snapshot-create': (context) => ({
    message: 'The snapshot may have been started.',
    suggestion:
      context.id === undefined
        ? 'Check the snapshot list before retrying.'
        : `Check \`${formatTirCommand(`vector-db snapshot list ${context.id}`)}\` before retrying.`
  }),
  'snapshot-restore': (context) => ({
    message:
      'The restore may have started and failed. If the database is in Restore Failed, contact support or delete it.',
    suggestion:
      context.id === undefined
        ? 'Check the database before retrying.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`.`
  }),
  start: (context) => ({
    message: 'The database may have started.',
    suggestion:
      context.id === undefined
        ? 'Check the database before retrying.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`.`
  }),
  stop: (context) => ({
    message: 'The database may have stopped.',
    suggestion:
      context.id === undefined
        ? 'Check the database before retrying.'
        : `Check \`${formatTirCommand(`vector-db get ${context.id}`)}\`.`
  })
};

function rewriteUncertainWrite(
  error: AppError,
  context: ErrorContext
): AppError {
  const build = UNCERTAIN_WRITE[context.operation];
  if (build === undefined) {
    return error;
  }
  const { message, suggestion } = build(context, tirApiText(error));
  return rebuild(error, { message, suggestion });
}

function rewriteUpstreamRead(
  error: AppError,
  text: string,
  context: ErrorContext
): AppError {
  if (/server connection error/i.test(text)) {
    return rebuild(error, {
      message: 'Metrics are not available right now. Try again.',
      suggestion: 'Try again.'
    });
  }
  if (/couldn't complete your request right now/i.test(text)) {
    return rebuild(error, {
      message: 'The API keys could not be read right now. Try again.',
      suggestion: 'Try again.'
    });
  }
  if (/Error while fetching VectorDB details/i.test(text)) {
    return rebuild(error, {
      message:
        context.operation === 'list'
          ? 'Could not read vector databases from the platform right now. Try again.'
          : context.id === undefined
            ? 'Could not read the vector database from the platform right now. Try again.'
            : `Could not read vector database ${context.id} from the platform right now. It may be in error; check \`${formatTirCommand('vector-db list')}\`. Try again.`,
      suggestion: 'Try again.'
    });
  }
  return error;
}
