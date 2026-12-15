import { AppError } from '../../../../src/core/errors.js';
import type { ApiTransport } from '../../../../src/http/index.js';
import { TirVectorDbApiClient } from '../../../../src/tir/vector-db/index.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

describe('tir vector-db client', () => {
  it('lists, gets and creates on the vector-db path', async () => {
    const { calls, transport } = createStubTransport([]);
    const client = new TirVectorDbApiClient(transport);

    await client.listVectorDbs();
    await client.getVectorDb(7001);
    await client.createVectorDb({
      collections: {
        collection_name: 'default-collection',
        replication_factor: 3,
        shard_number: 1,
        sharding_method: 'auto',
        vectors: { distance: 'Cosine', size: 1 }
      },
      disk_size: 30,
      is_pvc_encrypted: false,
      name: 'qdrant-search',
      replicas: 3,
      sku_item_price_id: 4101,
      vectordb_type: 'Qdrant'
    });

    expect(calls.map((call) => call.method)).toEqual(['GET', 'GET', 'POST']);
    expect(calls.map((call) => call.path)).toEqual([
      '/vector_db/',
      '/vector_db/7001/',
      '/vector_db/'
    ]);
    expect(calls[2]?.options).toMatchObject({
      body: {
        disk_size: 30,
        name: 'qdrant-search',
        replicas: 3,
        sku_item_price_id: 4101,
        vectordb_type: 'Qdrant'
      }
    });
  });

  it('updates nodes and the disk on their own paths', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirVectorDbApiClient(transport);

    await client.updateReplicas(7001, 5);
    await client.updateDisk(7001, 100);

    expect(calls[0]).toEqual({
      method: 'REQUEST',
      options: {
        body: { replicas: 5 },
        method: 'PUT',
        path: '/vector_db/7001/'
      }
    });
    expect(calls[1]).toEqual({
      method: 'REQUEST',
      options: {
        body: { disk_size: 100 },
        method: 'PUT',
        path: '/vector_db/7001/pvcs/'
      }
    });
  });

  it('starts, stops and deletes', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirVectorDbApiClient(transport);

    await client.startVectorDb(7001);
    await client.stopVectorDb(7001);
    await client.deleteVectorDb(7001);

    expect(calls[0]).toEqual({
      method: 'REQUEST',
      options: {
        method: 'PUT',
        path: '/vector_db/7001/actions/',
        query: { action: 'start' }
      }
    });
    expect(calls[1]).toEqual({
      method: 'REQUEST',
      options: {
        method: 'PUT',
        path: '/vector_db/7001/actions/',
        query: { action: 'stop' }
      }
    });
    expect(calls[2]).toEqual({
      method: 'DELETE',
      options: undefined,
      path: '/vector_db/7001/'
    });
  });

  it('lists, creates, restores and deletes snapshots', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirVectorDbApiClient(transport);

    await client.listSnapshots(7001);
    await client.createSnapshot(7001);
    await client.restoreSnapshot(7001, 9001);
    await client.deleteSnapshot(7001, 9001);

    expect(calls[0]?.path).toBe('/vector_db/7001/snapshot/');
    expect(calls[1]?.path).toBe('/vector_db/7001/snapshot/');
    expect(calls[2]).toEqual({
      method: 'REQUEST',
      options: {
        method: 'PUT',
        path: '/vector_db/7001/snapshot/9001/restore/'
      }
    });
    expect(calls[3]?.path).toBe('/vector_db/7001/snapshot/9001/');
  });

  it('reads the gauge and a monitor series', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirVectorDbApiClient(transport);

    await client.getGaugeAll(7001);
    await client.getGauge(7001, 'collections_total');
    await client.getMetric(7001, 'rest_responses_total', '1mn');

    expect(calls[0]?.path).toBe('/vector_db/7001/metrics/gauge/all/');
    expect(calls[1]?.path).toBe(
      '/vector_db/7001/metrics/gauge/collections_total/'
    );
    expect(calls[2]).toEqual({
      method: 'GET',
      options: { query: { interval: '1mn' } },
      path: '/vector_db/7001/metrics/rest_responses_total/'
    });
  });

  it('maps an upstream 412 to a retryable read, and a write to uncertain', async () => {
    const read = failingTransport(412, 'Error while fetching VectorDB details');
    await expect(
      new TirVectorDbApiClient(read).getVectorDb(7001)
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });

    const write = failingTransport(412, 'VectorDB creation failed');
    await expect(
      new TirVectorDbApiClient(write).createVectorDb({
        collections: {
          collection_name: 'c',
          replication_factor: 3,
          shard_number: 1,
          sharding_method: 'auto',
          vectors: { distance: 'Cosine', size: 1 }
        },
        disk_size: 30,
        is_pvc_encrypted: false,
        name: 'x',
        replicas: 3,
        sku_item_price_id: 4101,
        vectordb_type: 'Qdrant'
      })
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
  });

  it('passes a 404 and a 403 through unchanged', async () => {
    const notFound = failingTransport(
      404,
      'Invalid request! VectorDB Not Found'
    );
    await expect(
      new TirVectorDbApiClient(notFound).getVectorDb(7001)
    ).rejects.toMatchObject({ code: 'NOT_REMAPPED', httpStatus: 404 });

    const forbidden = failingTransport(
      403,
      "You don't have permission to access this service."
    );
    await expect(
      new TirVectorDbApiClient(forbidden).listVectorDbs()
    ).rejects.toMatchObject({ code: 'NOT_REMAPPED', httpStatus: 403 });
  });
});

function failingTransport(status: number, text: string): ApiTransport {
  const error = new AppError(text, {
    apiErrors: text,
    code: 'NOT_REMAPPED',
    exitCode: 1,
    httpStatus: status
  });
  const reject = (): Promise<never> => Promise.reject(error);

  return {
    delete: reject,
    get: reject,
    post: reject,
    request: reject
  };
}
