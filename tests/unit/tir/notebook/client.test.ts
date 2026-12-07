import { TirNotebookApiClient } from '../../../../src/tir/notebook/index.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

describe('TirNotebookApiClient', () => {
  it('lists one kind with the advanced search flag, or every notebook without', async () => {
    const { calls, transport } = createStubTransport([]);
    const client = new TirNotebookApiClient(transport);
    await client.listNotebooks('container');
    await client.listNotebooks();

    expect(calls).toEqual([
      {
        method: 'GET',
        options: { query: { is_advanced_search: 'true', kind: 'container' } },
        path: '/notebooks/'
      },
      { method: 'GET', options: { query: {} }, path: '/notebooks/' }
    ]);
  });

  it('sends each write to its route', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirNotebookApiClient(transport);
    await client.runAction(4821, 'start');
    await client.runAction(4821, 'rename', { name: 'a1' });
    await client.updatePlan(4821, { sku_item_price_id: 1700 });
    await client.updateImage(4821, {
      image_type: 'pre-built',
      image_version_id: 12
    });
    await client.resizeDisk(4821, 500);
    await client.deleteNotebook(4821, true);
    await client.restoreSavedImage(4821, 55);
    await client.deleteSavedImage(4821, 55);
    await client.createSavedImage(4821, {
      image_name: 'torch-env',
      image_tag: 'latest',
      registry_namespace_id: 301
    });
    await client.createNotebook({
      cluster_type: 'tir-cluster',
      disk_size_in_gb: 30,
      image_type: 'public',
      instance_type: 'paid_usage',
      kind: 'container',
      name: 'a1',
      sku_item_price_id: 1700
    });

    expect(calls).toEqual([
      {
        method: 'REQUEST',
        options: {
          body: {},
          method: 'PUT',
          path: '/notebooks/4821/actions/',
          query: { action: 'start' }
        }
      },
      {
        method: 'REQUEST',
        options: {
          body: { name: 'a1' },
          method: 'PUT',
          path: '/notebooks/4821/actions/',
          query: { action: 'rename' }
        }
      },
      {
        method: 'REQUEST',
        options: {
          body: { sku_item_price_id: 1700 },
          method: 'PUT',
          path: '/notebooks/4821/'
        }
      },
      {
        method: 'REQUEST',
        options: {
          body: { image_type: 'pre-built', image_version_id: 12 },
          method: 'PUT',
          path: '/notebooks/4821/image_update/'
        }
      },
      {
        method: 'REQUEST',
        options: {
          body: { size: 500 },
          method: 'PUT',
          path: '/notebooks/4821/pvc/upgrade/'
        }
      },
      {
        method: 'DELETE',
        options: { query: { reserve_public_ip: 'true' } },
        path: '/notebooks/4821/'
      },
      {
        method: 'REQUEST',
        options: {
          body: {},
          method: 'PUT',
          path: '/notebooks/4821/save_image/55/restore/'
        }
      },
      {
        method: 'DELETE',
        options: undefined,
        path: '/notebooks/4821/save_image/55/'
      },
      {
        method: 'POST',
        options: {
          body: {
            image_name: 'torch-env',
            image_tag: 'latest',
            registry_namespace_id: 301
          }
        },
        path: '/notebooks/4821/save_image/'
      },
      expect.objectContaining({ method: 'POST', path: '/notebooks/' })
    ]);
  });

  it('reads logs, events, metrics, saved images and the disk limit', async () => {
    const { calls, transport } = createStubTransport({
      pod_events: [{ reason: 'Pulling' }]
    });
    const client = new TirNotebookApiClient(transport);
    await client.getLogs(4821, { lines: 50 });
    expect(await client.getEvents(4821)).toEqual([{ reason: 'Pulling' }]);
    await client.getMetrics(4821, '1mn');
    await client.listSavedImages(4821);
    await client.getNotebook(4821);
    expect(await client.getDiskSizeLimit()).toBeUndefined();

    expect(calls.map((call) => [call.path, call.options])).toEqual([
      [
        '/notebooks/4821/logs/',
        { query: { last_n_lines: '50', last_n_seconds: undefined } }
      ],
      ['/notebooks/4821/events/', undefined],
      ['/notebooks/4821/metrics/gauge/all/', { query: { interval: '1mn' } }],
      ['/notebooks/4821/save_image/', undefined],
      ['/notebooks/4821/', undefined],
      ['/datasets/', { query: { page_no: '1', per_page: '1' } }]
    ]);
  });
});
