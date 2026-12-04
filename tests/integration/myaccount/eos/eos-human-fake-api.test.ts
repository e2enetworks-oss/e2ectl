import { MYACCOUNT_BASE_URL_ENV_VAR } from '../../../../src/app/runtime.js';
import { seedDefaultProfile } from '../../../helpers/config-fixtures.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../../helpers/http-server.js';
import { runBuiltCli } from '../../../helpers/process.js';
import { createTempHome } from '../../../helpers/temp-home.js';

const API = '/myaccount/api/v1';
const KEY = {
  access_key: 'AKEXAMPLE',
  disabled: false,
  id: 77,
  secret_key: 'listed-secret',
  tag: 'ci2026'
};
const WRITER = { id: 5, role: { name: 'Bucket Writer' }, user: KEY };

function ok(data: unknown, message = 'OK') {
  return { body: { code: 200, data, errors: {}, message } };
}

async function withEosApi(
  routes: Record<string, HttpRouteHandler>,
  test: (
    run: (args: string[]) => ReturnType<typeof runBuiltCli>
  ) => Promise<void>
): Promise<void> {
  const server = await startTestHttpServer(routes);
  const tempHome = await createTempHome();
  try {
    await seedDefaultProfile(tempHome);
    await test((args) =>
      runBuiltCli(['myaccount', 'eos', ...args], {
        env: {
          HOME: tempHome.path,
          [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}${API}`
        }
      })
    );
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

describe('eos human output against a fake MyAccount API', () => {
  it('prints tables and next steps for every bucket, key and access command', async () => {
    await withEosApi(
      {
        [`GET ${API}/storage/buckets/`]: () =>
          ok([
            {
              created_at: '2026-01-02',
              name: 'e2ectl-test',
              status: 'ACTIVE',
              used_MB: 12
            },
            { name: 'fresh-bucket', used_MB: null }
          ]),
        [`POST ${API}/storage/buckets/e2ectl-test/`]: () =>
          ok({ name: 'e2ectl-test', status: 'NEW' }),
        [`DELETE ${API}/storage/buckets/e2ectl-test/`]: () =>
          ok({}, 'Bucket deletion is in progress.'),
        [`GET ${API}/storage/core/list/users/`]: () =>
          ok([KEY, { access_key: 'AKOLD', disabled: true, id: 78 }]),
        [`POST ${API}/storage/core/users/`]: () =>
          ok({
            ...KEY,
            minio_host_url: 'objectstore.example.com',
            secret_key: 'new-secret'
          }),
        [`DELETE ${API}/storage/core/users/`]: () => ({
          body: { code: 200, data: {}, errors: '', message: 'deleted' }
        }),
        [`GET ${API}/storage/bucket_perms/`]: () =>
          ok([
            WRITER,
            {
              id: 6,
              role: { name: 'Custom Role' },
              user: { access_key: 'AKOLD', id: 78 }
            }
          ]),
        [`PUT ${API}/storage/bucket_perms/`]: () => ok([WRITER]),
        [`DELETE ${API}/storage/bucket_perm/5/`]: () => ok({}, 'Removed')
      },
      async (run) => {
        const buckets = await run(['bucket', 'list']);
        expect(buckets.exitCode).toBe(0);
        expect(buckets.stdout).toContain('Used (MB)');
        expect(buckets.stdout).toMatch(
          /e2ectl-test\s.*ACTIVE\s.*12\s.*2026-01-02/
        );
        expect(buckets.stdout).toContain('fresh-bucket');

        const created = await run(['bucket', 'create', 'e2ectl-test']);
        expect(created.stdout).toBe(
          'Created bucket e2ectl-test.\nGive a key access with e2ectl myaccount eos access grant e2ectl-test --access-key <key> --role writer.\n'
        );

        const deleted = await run([
          'bucket',
          'delete',
          'e2ectl-test',
          '--force'
        ]);
        expect(deleted.stdout).toBe(
          'Deleting bucket e2ectl-test and its objects. E2E finishes this in the background; it leaves eos bucket list when done.\n'
        );

        const keys = await run(['key', 'list']);
        expect(keys.exitCode).toBe(0);
        expect(keys.stdout).toMatch(/77\s.*ci2026\s.*AKEXAMPLE\s.*no/);
        expect(keys.stdout).toMatch(/78\s.*AKOLD\s.*yes/);
        expect(keys.stdout).not.toContain('listed-secret');

        const key = await run(['key', 'create', '--name', 'ci2026']);
        expect(key.stdout).toBe(
          [
            'Created access key "ci2026".',
            'Access key: AKEXAMPLE',
            'Secret key: new-secret',
            'Endpoint:   objectstore.example.com',
            'Save the secret key now; e2ectl shows it only here.',
            ''
          ].join('\n')
        );

        const keyDeleted = await run(['key', 'delete', 'AKEXAMPLE', '--force']);
        expect(keyDeleted.stdout).toBe('Deleted access key AKEXAMPLE.\n');

        const access = await run(['access', 'list', 'e2ectl-test']);
        expect(access.stdout).toContain('Key Name');
        expect(access.stdout).toMatch(/5\s.*ci2026\s.*AKEXAMPLE\s.*writer/);
        // A role the CLI has no name for is shown as E2E names it.
        expect(access.stdout).toMatch(/6\s.*AKOLD\s.*Custom Role/);
        expect(access.stdout).not.toContain('listed-secret');

        const granted = await run([
          'access',
          'grant',
          'e2ectl-test',
          '--access-key',
          'AKEXAMPLE',
          '--role',
          'writer'
        ]);
        expect(granted.stdout).toMatch(/AKEXAMPLE\s.*writer/);

        const revoked = await run([
          'access',
          'revoke',
          'e2ectl-test',
          '--access-key',
          'AKEXAMPLE'
        ]);
        expect(revoked.stdout).toBe(
          'Access key AKEXAMPLE can no longer use bucket e2ectl-test.\n'
        );
      }
    );
  });

  it('says so when there are no buckets, keys or access entries', async () => {
    await withEosApi(
      {
        [`GET ${API}/storage/buckets/`]: () => ok([]),
        [`GET ${API}/storage/core/list/users/`]: () => ok([]),
        [`GET ${API}/storage/bucket_perms/`]: () => ok([])
      },
      async (run) => {
        expect((await run(['bucket', 'list'])).stdout).toBe(
          'No buckets found.\n'
        );
        expect((await run(['key', 'list'])).stdout).toBe(
          'No access keys found.\n'
        );
        expect((await run(['access', 'list', 'e2ectl-test'])).stdout).toBe(
          'No keys have access to bucket e2ectl-test.\n'
        );
      }
    );
  });

  it('rejects bad names and unknown keys before changing anything', async () => {
    await withEosApi(
      {
        [`GET ${API}/storage/core/list/users/`]: () => ok([KEY]),
        [`GET ${API}/storage/bucket_perms/`]: () => ok([WRITER]),
        [`POST ${API}/storage/core/users/`]: () =>
          ok({ ...KEY, secret_key: '' })
      },
      async (run) => {
        const badBucket = await run(['bucket', 'create', 'Bad_Bucket']);
        expect(badBucket.exitCode).toBe(2);
        expect(badBucket.stderr).toBe(
          'Error: "Bad_Bucket" is not a valid bucket name.\n\nNext step: Use 3 to 63 lowercase letters, digits, dots and dashes, starting and ending with a letter or digit.\n'
        );

        const badKeyName = await run(['key', 'create', '--name', 'ci-2026']);
        expect(badKeyName.exitCode).toBe(2);
        expect(badKeyName.stderr).toContain(
          'Error: Access key name "ci-2026" is not allowed.'
        );

        const unknownKey = await run(['key', 'delete', 'AKMISSING', '--force']);
        expect(unknownKey.exitCode).toBe(2);
        expect(unknownKey.stderr).toBe(
          'Error: Access key AKMISSING was not found.\n\nNext step: Run e2ectl myaccount eos key list and pass a listed access key.\n'
        );

        const notGranted = await run([
          'access',
          'revoke',
          'e2ectl-test',
          '--access-key',
          'AKOTHER'
        ]);
        expect(notGranted.exitCode).toBe(2);
        expect(notGranted.stderr).toBe(
          'Error: Access key AKOTHER has no access to bucket e2ectl-test.\n\nNext step: Run e2ectl myaccount eos access list e2ectl-test to see which keys can use it.\n'
        );

        // The key exists without its secret; creating again makes a second.
        const noSecret = await run([
          '--json',
          'key',
          'create',
          '--name',
          'ci2026'
        ]);
        expect(noSecret.exitCode).toBe(1);
        expect(noSecret.stdout).toBe('');
        expect(JSON.parse(noSecret.stderr)).toMatchObject({
          error: {
            code: 'EOS_KEY_SECRET_MISSING',
            exit_code: 1,
            next_step:
              'Delete it with e2ectl myaccount eos key delete AKEXAMPLE and create another.'
          }
        });
      }
    );
  });
});
