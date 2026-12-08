import type { TirDatasetItem } from '../../../../src/tir/dataset/types.js';
import { renderTirDatasetResult } from '../../../../src/tir/dataset/formatter.js';

const DATASET: TirDatasetItem = {
  bucket: 'training-data',
  created_at: '2026-12-01T10:00:00Z',
  encryption: 'none',
  endpoint: 'https://objectstore.example.com',
  id: 41,
  mounted: true,
  mount_path: '/mnt/data',
  name: 'training-data',
  size_gb: 200,
  status: 'Active',
  type: 'eos',
  volume_mode: 'filesystem'
};

function render(result: Parameters<typeof renderTirDatasetResult>[0]): string {
  return renderTirDatasetResult(result, false);
}

describe('renderTirDatasetResult', () => {
  it('prints JSON when asked', () => {
    expect(
      renderTirDatasetResult({ action: 'get', item: DATASET }, true)
    ).toContain('"action": "get"');
  });

  it('renders every action and both table row shapes', () => {
    const block: TirDatasetItem = {
      ...DATASET,
      bucket: null,
      id: 42,
      mounted: false,
      name: 'scratch',
      status: null,
      type: 'disk',
      volume_mode: 'block'
    };
    const unknown: TirDatasetItem = {
      ...DATASET,
      id: 43,
      mounted: null,
      name: 'unknown'
    };

    expect(render({ action: 'list', items: [] })).toContain(
      'No datasets found'
    );
    const table = render({ action: 'list', items: [DATASET, block, unknown] });
    expect(table).toContain('disk (block)');
    expect(table).toContain('scratch');
    expect(table).toContain('unknown');
    expect(render({ action: 'get', item: DATASET })).toContain('training-data');
    expect(
      render({ action: 'create', items: [DATASET], waited: false })
    ).toContain('Created dataset.');
    expect(
      render({
        action: 'update',
        changed: true,
        dataset_id: 41,
        item: DATASET,
        waited: false
      })
    ).toContain('Resized dataset 41');
    expect(
      render({
        action: 'update',
        changed: false,
        dataset_id: 41,
        item: DATASET,
        waited: false
      })
    ).toContain('training-data');
    expect(
      render({
        action: 'delete',
        cancelled: true,
        dataset_id: 41,
        waited: false
      })
    ).toContain('Deletion cancelled');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        dataset_id: 41,
        waited: false
      })
    ).toContain('Deleted dataset 41');
  });

  it('renders credentials without leaking them onto the command line', () => {
    const output = render({
      action: 'credential-get',
      dataset_id: 41,
      item: {
        access_key: 'AKIAEXAMPLE',
        bucket: 'training-data',
        endpoint: 'https://objectstore.example.com',
        secret_key: 'secret-example'
      }
    });
    expect(output).toContain('Bucket:     training-data');
    expect(output).toContain('mc alias set dataset-41');
    expect(output).not.toContain(
      'mc alias set dataset-41 https://objectstore.example.com AKIAEXAMPLE'
    );
  });
});
