import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

async function runAgainst(
  handlers: Record<string, HttpRouteHandler>,
  args: string[]
) {
  const server = await startTestHttpServer(handlers);
  const tempHome = await createTempHome();

  try {
    await tempHome.writeConfig({
      default: 'work',
      profiles: {
        work: {
          api_key: 'work-key',
          auth_token: 'work-token',
          tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
        }
      }
    });
    const result = await runBuiltCli(args, {
      env: {
        HOME: tempHome.path,
        [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
      }
    });
    return { ...result, requests: server.requests };
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

const CLUSTER = {
  id: 31,
  location: 'Delhi',
  name: 'gpu-pool',
  nodes_count: 2,
  nodes_distribution: [
    {
      private_cloud: { free_nodes_count: 1, nodes_count: 1 },
      project: { project_id: 91011, project_name: 'research' }
    }
  ],
  sku_details: {
    plan: { sku_item_price_id: 812, sku_type: 'hourly', unit_price: 250 },
    specs: { gpu: '8', gpu_card_type: 'H100' }
  },
  status: 'ready',
  unassigned_nodes_count: 1
};

describe('tir private-cluster against a fake TIR API', () => {
  it('adds a node to the configured project by sending its new total', async () => {
    const result = await runAgainst(
      {
        'GET /gpu/private-cluster/31/': () => ({
          body: { code: 200, data: CLUSTER, errors: {}, message: 'OK' }
        }),
        'PUT /gpu/private-cluster/31/actions/': () => ({
          body: {
            code: 200,
            data: { ...CLUSTER, unassigned_nodes_count: 0 },
            errors: {},
            message: 'OK'
          }
        })
      },
      [
        '--json',
        'tir',
        'private-cluster',
        'allocation',
        'add',
        '31',
        '--nodes',
        '1'
      ]
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      action: 'allocation-add',
      allocated_nodes: 2,
      project_id: 91011
    });
    const put = result.requests[1];
    expect(put?.method).toBe('PUT');
    expect(put?.query).toMatchObject({
      action: 'move_nodes',
      active_iam: '1234',
      location: 'Delhi'
    });
    expect(JSON.parse(put?.body ?? '')).toEqual({
      nodes_distribution: [{ nodes_count: 2, project_id: 91011 }]
    });
  });

  it('names the services that block a delete', async () => {
    const result = await runAgainst(
      {
        'DELETE /gpu/private-cluster/31/': () => ({
          body: {
            code: 412,
            data: {},
            errors:
              'Cannot delete Private Cluster with existing services: Endpoints: llm (Running).',
            message: 'Precondition Failed'
          },
          status: 412
        }),
        'GET /gpu/private-cluster/31/': () => ({
          body: { code: 200, data: CLUSTER, errors: {}, message: 'OK' }
        })
      },
      ['--json', 'tir', 'private-cluster', 'delete', '31', '--force']
    );

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: {
        code: 'TIR_PRIVATE_CLUSTER_IN_USE',
        message: 'Private cluster 31 still runs: Endpoints: llm (Running).'
      }
    });
  });
});
