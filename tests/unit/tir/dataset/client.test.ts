import { TirDatasetApiClient } from '../../../../src/tir/dataset/client.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const DATASET = {
  id: 41,
  name: 'training-data',
  status: 'Active'
};

describe('TirDatasetApiClient', () => {
  it('uses the dataset and bucket-name routes', async () => {
    const { calls, transport } = createStubTransport([]);
    const client = new TirDatasetApiClient(transport);

    await client.listDatasets();
    await client.getDataset(41);
    await client.createDataset({ name: 'training-data' });
    await client.resizeDataset(41, 200);
    await client.checkBucketName('training-data');
    await client.deleteDataset(41);

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/datasets/' },
      { method: 'GET', options: undefined, path: '/datasets/41/' },
      {
        method: 'POST',
        options: { body: { name: 'training-data' } },
        path: '/datasets/'
      },
      {
        method: 'REQUEST',
        options: {
          body: { pvc: { disk_size: 200 } },
          method: 'PUT',
          path: '/datasets/41/'
        }
      },
      {
        method: 'GET',
        options: { query: { bucket_name: 'training-data' } },
        path: '/datasets/bucket-name-availability/'
      },
      { method: 'DELETE', options: undefined, path: '/datasets/41/' }
    ]);
  });

  it('unwraps the response envelope for reads and writes', async () => {
    const { transport } = createStubTransport(DATASET);
    const client = new TirDatasetApiClient(transport);

    await expect(client.listDatasets()).resolves.toEqual(DATASET);
    await expect(client.getDataset(41)).resolves.toEqual(DATASET);
    await expect(
      client.createDataset({ name: 'training-data' })
    ).resolves.toEqual(DATASET);
    await expect(client.checkBucketName('training-data')).resolves.toEqual(
      DATASET
    );
  });
});
