import { TirAccountApiClient } from '../../../src/tir/account/client.js';
import { TirImageApiClient } from '../../../src/tir/image/client.js';
import { TirPlanApiClient } from '../../../src/tir/plan/client.js';
import { TirProjectApiClient } from '../../../src/tir/project/client.js';
import { createStubTransport } from '../../helpers/stub-transport.js';

describe('TIR API clients', () => {
  it('lists accounts without a project context', async () => {
    const { calls, transport } = createStubTransport();
    await new TirAccountApiClient(transport).listAccounts();

    expect(calls).toEqual([
      {
        method: 'GET',
        options: { includeProjectContext: false },
        path: '/users/iam-accounts/'
      }
    ]);
  });

  it('lists projects of one account', async () => {
    const { calls, transport } = createStubTransport();
    await new TirProjectApiClient(transport).listProjects('11');

    expect(calls).toEqual([
      {
        method: 'GET',
        options: { includeProjectContext: false, query: { active_iam: '11' } },
        path: '/projects/'
      }
    ]);
  });

  it('lists images by app name, with no category', async () => {
    const { calls, transport } = createStubTransport();
    const client = new TirImageApiClient(transport);
    await client.listImages({ notAppName: 'vm' });
    await client.listImages({ appName: 'vm' });

    expect(calls.map((call) => call.options)).toEqual([
      {
        query: {
          app_name: undefined,
          is_advanced_search: 'true',
          not_app_name: 'vm'
        }
      },
      {
        query: {
          app_name: 'vm',
          is_advanced_search: 'true',
          not_app_name: undefined
        }
      }
    ]);
    expect(calls[0]?.path).toBe('/gpu_service/image/');
  });

  it('lists plans for a product, kind and image version', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirPlanApiClient(transport);
    await client.listPlans({ service: 'notebook' });
    await client.listPlans({ imageVersionId: 42, service: 'vm' });
    await client.listPlans({ kind: 'storage', service: 'kubernetes' });

    expect(calls.map((call) => call.options)).toEqual([
      {
        query: {
          framework: undefined,
          image_version_id: undefined,
          kind: undefined,
          service: 'notebook'
        }
      },
      {
        query: {
          framework: undefined,
          image_version_id: '42',
          kind: undefined,
          service: 'vm'
        }
      },
      {
        query: {
          framework: undefined,
          image_version_id: undefined,
          kind: 'storage',
          service: 'kubernetes'
        }
      }
    ]);
  });

  it('sends a framework and every new plan service', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirPlanApiClient(transport);
    await client.listPlans({
      framework: 'vllm',
      service: 'inference_service'
    });
    await client.listPlans({ service: 'dbaas' });
    await client.listPlans({ service: 'vector_db' });
    await client.listPlans({ service: 'gateway_service' });

    expect(calls.map((call) => call.options)).toEqual([
      {
        query: {
          framework: 'vllm',
          image_version_id: undefined,
          kind: undefined,
          service: 'inference_service'
        }
      },
      {
        query: {
          framework: undefined,
          image_version_id: undefined,
          kind: undefined,
          service: 'dbaas'
        }
      },
      {
        query: {
          framework: undefined,
          image_version_id: undefined,
          kind: undefined,
          service: 'vector_db'
        }
      },
      {
        query: {
          framework: undefined,
          image_version_id: undefined,
          kind: undefined,
          service: 'gateway_service'
        }
      }
    ]);
  });
});

describe('TIR project member client', () => {
  it('lists the members of one project with the project context', async () => {
    const { calls, transport } = createStubTransport([]);
    await new TirProjectApiClient(transport).listMembers('33');

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/projects/33/members/' }
    ]);
  });
});
