// Snapshot reads shared by the snapshot commands: the newest-first list, one
// snapshot by id, and the check that there is something to snapshot.
import type { ResolvedTirCredentials } from '../../config/index.js';
import { AppError, EXIT_CODES } from '../../core/errors.js';
import type { TirVectorDbClient } from './client.js';
import { rewriteVectorDbError, snapshotNotFoundError } from './errors.js';
import { toNumber, toSnapshotItem } from './mappers.js';
import type { TirVectorDbSnapshotItem } from './types.js';

export async function readSnapshots(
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

export async function findSnapshot(
  client: TirVectorDbClient,
  id: number,
  snapshotId: number,
  credentials: ResolvedTirCredentials
): Promise<TirVectorDbSnapshotItem> {
  const snapshots = await readSnapshots(client, id, credentials);
  const snapshot = snapshots.find((candidate) => candidate.id === snapshotId);
  if (snapshot === undefined) {
    throw snapshotNotFoundError(id, snapshotId);
  }
  return snapshot;
}

export async function assertHasCollections(
  client: TirVectorDbClient,
  id: number
): Promise<void> {
  // Refuse only a count that parses to 0; for "" or a failed read the API
  // decides.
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
