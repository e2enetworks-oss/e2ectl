import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
  handlers:
    | Record<string, HttpRouteHandler>
    | ((baseUrl: string) => Record<string, HttpRouteHandler>),
  args: string[]
) {
  // The same server stands in for TIR and for the presigned storage links;
  // it reads the routes at request time, so they can name its address.
  const routes: Record<string, HttpRouteHandler> = {};
  const server = await startTestHttpServer(routes);
  Object.assign(
    routes,
    typeof handlers === 'function' ? handlers(server.baseUrl) : handlers
  );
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
    // Ok on the first read: the unit tests cover the steps in between.
    const result = await runAgainst(
      {
        'GET /gpu/datasets/31/': () => ok({ ...DATASET, status: 'OK' }),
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
    expect(result.stderr).toBe('Dataset 31: ok\n');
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

  it('uploads and downloads a file through presigned links it never prints', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'e2ectl-dataset-transfer-'));
    const file = join(dir, 'train.csv');
    await writeFile(file, 'a,b\n1,2\n');
    let stored = '';
    const handlers = (baseUrl: string) => ({
      'GET /gpu/datasets/31/': () => ok({ ...DATASET, status: 'OK' }),
      'GET /gpu/datasets/31/objects/urls/': () =>
        ok(
          `${baseUrl}/store/imagenet-sub/data/train.csv?X-Amz-Signature=LINK-SECRET`
        ),
      'GET /store/imagenet-sub/data/train.csv': () => ({
        body: stored,
        status: 200
      }),
      'PUT /store/imagenet-sub/data/train.csv': (request: { body: string }) => {
        stored = request.body;
        return { body: '', status: 200 };
      }
    });

    const upload = await runAgainst(handlers, [
      '--json',
      'tir',
      'dataset',
      'object',
      'upload',
      '31',
      '--file',
      file,
      '--folder',
      'data'
    ]);
    expect(upload.exitCode).toBe(0);
    expect(JSON.parse(upload.stdout)).toEqual({
      action: 'object-upload',
      dataset_id: 31,
      object_name: 'data/train.csv',
      size_bytes: 8
    });
    expect(stored).toBe('a,b\n1,2\n');
    const urlCall = upload.requests.find((request) =>
      request.pathname.endsWith('/objects/urls/')
    );
    expect(urlCall?.query).toMatchObject({
      action: 'upload',
      file_name: 'data/train.csv'
    });
    const put = upload.requests.find((request) => request.method === 'PUT');
    expect(put?.headers.authorization).toBeUndefined();
    expect(put?.query.apikey).toBeUndefined();

    const output = join(dir, 'copy.csv');
    const download = await runAgainst(handlers, [
      'tir',
      'dataset',
      'object',
      'download',
      '31',
      '--object-name',
      'data/train.csv',
      '--destination',
      output
    ]);
    expect(download.exitCode).toBe(0);
    expect(download.stdout).toBe(`Saved data/train.csv to ${output} (8 B).\n`);
    expect(await readFile(output, 'utf8')).toBe('a,b\n1,2\n');

    const again = await runAgainst(handlers, [
      'tir',
      'dataset',
      'object',
      'download',
      '31',
      '--object-name',
      'data/train.csv',
      '--destination',
      output
    ]);
    expect(again.exitCode).toBe(2);
    expect(again.stderr).toContain('--force');

    // No terminal here, so no progress line either.
    expect(upload.stderr).toBe('');
    expect(download.stderr).toBe('');
    for (const result of [upload, download, again]) {
      expect(`${result.stdout}${result.stderr}`).not.toContain('LINK-SECRET');
    }
  }, 30_000);
});
