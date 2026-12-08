import type {
  ApiEnvelope,
  ApiRequestOptions,
  ApiTransport
} from '../../../../src/http/index.js';
import { TirRegistryApiClient } from '../../../../src/tir/registry/client.js';

interface Call {
  method: 'DELETE' | 'GET' | 'POST' | 'REQUEST';
  options: unknown;
  path?: string;
}

function stub(responses: ApiEnvelope<unknown>[]) {
  const calls: Call[] = [];
  let index = 0;
  const reply = () => {
    const response = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return Promise.resolve(response);
  };
  const transport = {
    delete: (path: string, options?: unknown) => {
      calls.push({ method: 'DELETE', options, path });
      return reply();
    },
    get: (path: string, options?: unknown) => {
      calls.push({ method: 'GET', options, path });
      return reply();
    },
    post: (path: string, options?: unknown) => {
      calls.push({ method: 'POST', options, path });
      return reply();
    },
    request: (options: ApiRequestOptions<unknown>) => {
      calls.push({ method: 'REQUEST', options });
      return reply();
    }
  } as unknown as ApiTransport;
  return { calls, transport };
}

const envelope = (data: unknown, extra: Record<string, unknown> = {}) =>
  ({
    code: 200,
    data,
    errors: {},
    message: 'OK',
    ...extra
  }) as ApiEnvelope<unknown>;

describe('TirRegistryApiClient', () => {
  it('uses the registry, repository and artifact routes', async () => {
    const { calls, transport } = stub([envelope({})]);
    const client = new TirRegistryApiClient(transport);

    await client.listRegistries();
    await client.getRegistry(9);
    await client.createRegistry({ name: 'team', username: 'owner' });
    await client.getSecret(9);
    await client.listArtifacts(9, 'team/app');
    await client.deleteArtifact(9, 'team/app', 'sha256:abc', 'latest');
    await client.deleteRepository(9, 'team/app');
    await client.listImageApps();
    await client.deleteRegistry(9);

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/container_registry/' },
      { method: 'GET', options: undefined, path: '/container_registry/9/' },
      {
        method: 'POST',
        options: { body: { name: 'team', username: 'owner' } },
        path: '/container_registry/'
      },
      {
        method: 'GET',
        options: undefined,
        path: '/container_registry/9/namespace-secret/'
      },
      {
        method: 'GET',
        options: { query: { repository_name: 'team/app' } },
        path: '/container_registry/9/namespace-repository-artifacts/'
      },
      {
        method: 'DELETE',
        options: {
          query: {
            reference: 'sha256:abc',
            repository_name: 'team/app',
            tag: 'latest'
          }
        },
        path: '/container_registry/9/namespace-repository-artifacts/'
      },
      {
        method: 'DELETE',
        options: { query: { repository_name: 'team/app' } },
        path: '/container_registry/9/namespace-repository/'
      },
      { method: 'GET', options: undefined, path: '/gpu_service/image_apps/' },
      { method: 'DELETE', options: undefined, path: '/container_registry/9/' }
    ]);
  });

  it('reads a registry and a missing secret falls back to an empty object', async () => {
    const { transport } = stub([
      envelope({ id: 9, namespace: 'team' }),
      envelope(null)
    ]);
    const client = new TirRegistryApiClient(transport);

    await expect(client.getRegistry(9)).resolves.toEqual({
      id: 9,
      namespace: 'team'
    });
    await expect(client.getSecret(9)).resolves.toEqual({});
  });

  it('treats a non-list artifact reply as empty', async () => {
    const { transport } = stub([envelope({})]);
    const client = new TirRegistryApiClient(transport);

    await expect(client.listArtifacts(9, 'team/app')).resolves.toEqual([]);
  });

  it('pages repositories and reads total_count beside data', async () => {
    const repositories = [{ artifact_count: 2, name: 'team/app' }];
    const { calls, transport } = stub([
      envelope(repositories, { total_count: 12 })
    ]);
    const client = new TirRegistryApiClient(transport);

    await expect(client.listRepositories(9, 2, 10)).resolves.toEqual({
      repositories,
      totalCount: 12
    });
    expect(calls).toEqual([
      {
        method: 'GET',
        options: { query: { page: '2', page_size: '10' } },
        path: '/container_registry/9/namespace-repository/'
      }
    ]);
  });

  it('treats a non-list repository reply as empty with no total', async () => {
    const { transport } = stub([envelope({})]);
    const client = new TirRegistryApiClient(transport);

    await expect(client.listRepositories(9, 1, 10)).resolves.toEqual({
      repositories: [],
      totalCount: 0
    });
  });
});
