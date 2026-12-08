import { MYACCOUNT_BASE_URL_ENV_VAR } from '../../../../src/app/runtime.js';
import { stableStringify } from '../../../../src/core/json.js';
import { seedDefaultProfile } from '../../../helpers/config-fixtures.js';
import { runBuiltCli } from '../../../helpers/process.js';
import { startTestHttpServer } from '../../../helpers/http-server.js';
import { createTempHome } from '../../../helpers/temp-home.js';

describe('ssh-key create from stdin against a fake MyAccount API', () => {
  it('reads stdin when --public-key-file - is used', async () => {
    const server = await startTestHttpServer({
      'GET /myaccount/api/v1/ssh_keys/': () => ({
        body: { code: 200, data: [], errors: {}, message: 'OK' }
      }),
      'POST /myaccount/api/v1/ssh_keys/': () => ({
        body: {
          code: 200,
          data: {
            label: 'demo',
            pk: 15399,
            project_id: '98765',
            ssh_key: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ demo@laptop',
            timestamp: '19-Feb-2025'
          },
          errors: {},
          message: 'OK'
        }
      })
    });
    const tempHome = await createTempHome();

    try {
      await seedDefaultProfile(tempHome);

      const result = await runBuiltCli(
        [
          '--json',
          'myaccount',
          'ssh-key',
          'create',
          '--name',
          'demo',
          '--public-key-file',
          '-'
        ],
        {
          env: {
            HOME: tempHome.path,
            [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}/myaccount/api/v1`
          },
          stdin: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ demo@laptop\n'
        }
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(
        `${stableStringify({
          action: 'create',
          created: true,
          item: {
            attached_nodes: 0,
            created_at: '19-Feb-2025',
            id: 15399,
            label: 'demo',
            project_id: '98765',
            project_name: null,
            public_key: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ demo@laptop',
            type: 'RSA'
          }
        })}\n`
      );

      expect(server.requests).toHaveLength(2);
      expect(server.requests[0]?.method).toBe('GET');
      expect(JSON.parse(server.requests[1]!.body)).toEqual({
        label: 'demo',
        ssh_key: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ demo@laptop'
      });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });

  it('refuses a private key on stdin with exit 2, no echo and no request', async () => {
    const server = await startTestHttpServer({});
    const tempHome = await createTempHome();

    try {
      await seedDefaultProfile(tempHome);

      const result = await runBuiltCli(
        [
          '--json',
          'myaccount',
          'ssh-key',
          'create',
          '--name',
          'demo',
          '--public-key-file',
          '-'
        ],
        {
          env: {
            HOME: tempHome.path,
            [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}/myaccount/api/v1`
          },
          stdin:
            '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRETBODY\n-----END OPENSSH PRIVATE KEY-----\n'
        }
      );

      expect(result.exitCode).toBe(2);
      expect(
        (
          JSON.parse(result.stderr || result.stdout) as {
            error: { code: string };
          }
        ).error.code
      ).toBe('PRIVATE_KEY_REJECTED');
      expect(result.stdout).not.toContain('SECRETBODY');
      expect(result.stderr).not.toContain('SECRETBODY');
      expect(server.requests).toHaveLength(0);
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });
});
