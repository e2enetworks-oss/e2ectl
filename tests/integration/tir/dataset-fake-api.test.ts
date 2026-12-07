import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

const SECRET = 'S3CR3T-integration-only';

const DATASET = {
  access_key: { access_key: 'AKTEST31', secret_key: SECRET },
  bucket: {
    bucket_name: 'imagenet-sub',
    endpoint: 'https://objectstore.example.test'
  },
  created_at: '2026-11-02T10:00:00Z',
  created_by: { email: 'acme@example.com' },
  encryption_enable: false,
  id: 31,
  name: 'imagenet-sub',
  status: 'Pending',
  storage_type: 'managed'
};

function ok(data: unknown, code = 200): ReturnType<HttpRouteHandler> {
  return {
    body: { code, data, errors: {}, message: 'OK' },
    status: code
  };
}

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

describe('tir dataset against a fake TIR API', () => {
  it('creates an object storage dataset and waits, with no secret on stdout', async () => {
    const statuses = ['Pending', 'OK'];
    const result = await runAgainst(
      {
        'GET /gpu/datasets/31/': () =>
          ok({ ...DATASET, status: statuses.shift() ?? 'OK' }),
        'GET /gpu/datasets/bucket-name-availability/': () =>
          ok({ is_available: true }),
        'POST /gpu/datasets/': () => ok(DATASET, 201)
      },
      [
        '--json',
        'tir',
        'dataset',
        'create',
        '--name',
        'imagenet-sub',
        '--type',
        'eos',
        '--wait'
      ]
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      action: 'create',
      items: [{ bucket: 'imagenet-sub', id: 31, status: 'ok', type: 'eos' }],
      waited: true
    });
    expect(result.stdout).not.toContain(SECRET);
    expect(result.stderr).toContain('Dataset 31: pending');
    expect(result.stderr).toContain('Dataset 31: ok');
    expect(result.stderr).not.toContain(SECRET);

    const check = result.requests.find((request) =>
      request.pathname.endsWith('/bucket-name-availability/')
    );
    expect(check?.query).toMatchObject({ bucket_name: 'imagenet-sub' });
    const create = result.requests.find((request) => request.method === 'POST');
    expect(JSON.parse(create?.body ?? '{}')).toMatchObject({
      bucket_name: 'imagenet-sub',
      name: 'imagenet-sub',
      storage_type: 'managed'
    });
  }, 30_000);

  it('strips keys from the list, in a table and in JSON', async () => {
    const handlers = {
      'GET /gpu/datasets/': () => ok([{ ...DATASET, status: 'OK' }])
    };

    for (const args of [
      ['tir', 'dataset', 'list'],
      ['--json', 'tir', 'dataset', 'list']
    ]) {
      const result = await runAgainst(handlers, args);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('imagenet-sub');
      expect(result.stdout).not.toContain(SECRET);
      expect(result.stdout).not.toContain('AKTEST31');
      expect(result.stdout).not.toContain('acme@example.com');
    }
  });
});
