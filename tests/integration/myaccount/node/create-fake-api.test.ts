import { MYACCOUNT_BASE_URL_ENV_VAR } from '../../../../src/app/runtime.js';
import { stableStringify } from '../../../../src/core/json.js';
import { seedDefaultProfile } from '../../../helpers/config-fixtures.js';
import { runBuiltCli } from '../../../helpers/process.js';
import { startTestHttpServer } from '../../../helpers/http-server.js';
import { createTempHome } from '../../../helpers/temp-home.js';

function buildCreateResponse() {
  return {
    code: 200,
    data: {
      node_create_response: [
        {
          created_at: '2026-03-11T10:00:00Z',
          id: 205,
          location: 'Delhi',
          name: 'demo-node',
          plan: 'C3.8GB',
          private_ip_address: '10.0.0.2',
          public_ip_address: '1.1.1.2',
          status: 'Creating'
        }
      ],
      total_number_of_node_created: 1,
      total_number_of_node_requested: 1
    },
    errors: {},
    message: 'OK'
  };
}

describe('node create against a fake MyAccount API', () => {
  it('sends the default hourly create payload and emits deterministic json', async () => {
    const server = await startTestHttpServer({
      'POST /myaccount/api/v1/nodes/': () => ({
        body: buildCreateResponse()
      })
    });
    const tempHome = await createTempHome();

    try {
      await seedDefaultProfile(tempHome);

      const result = await runBuiltCli(
        [
          '--json',
          'myaccount',
          'node',
          'create',
          '--name',
          'demo-node',
          '--plan',
          'plan-123',
          '--image',
          'Ubuntu-24.04-Distro'
        ],
        {
          env: {
            HOME: tempHome.path,
            [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}/myaccount/api/v1`
          }
        }
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(
        `${stableStringify({
          action: 'create',
          billing: {
            billing_type: 'hourly'
          },
          created: 1,
          items: [
            {
              created_at: '2026-03-11T10:00:00Z',
              id: 205,
              location: 'Delhi',
              name: 'demo-node',
              plan: 'C3.8GB',
              private_ip_address: '10.0.0.2',
              public_ip_address: '1.1.1.2',
              status: 'Creating'
            }
          ],
          requested: 1
        })}\n`
      );

      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]).toMatchObject({
        method: 'POST',
        pathname: '/myaccount/api/v1/nodes/',
        query: {
          apikey: 'prod-api-key',
          location: 'Delhi',
          project_id: '98765'
        }
      });
      expect(JSON.parse(server.requests[0]!.body)).toEqual({
        backups: false,
        default_public_ip: false,
        disable_password: true,
        enable_bitninja: false,
        image: 'Ubuntu-24.04-Distro',
        is_ipv6_availed: false,
        is_saved_image: false,
        label: 'default',
        name: 'demo-node',
        number_of_instances: 1,
        plan: 'plan-123',
        ssh_keys: [],
        start_scripts: []
      });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });

  it('resolves saved ssh key ids before sending raw ssh_keys in the create payload', async () => {
    const server = await startTestHttpServer({
      'GET /myaccount/api/v1/ssh_keys/': () => ({
        body: {
          code: 200,
          data: [
            {
              label: 'admin',
              pk: 12,
              ssh_key: 'ssh-ed25519 AAAA admin@example.com',
              timestamp: '14-Mar-2026'
            },
            {
              label: 'deploy',
              pk: 13,
              ssh_key: 'ssh-ed25519 BBBB deploy@example.com',
              timestamp: '14-Mar-2026'
            }
          ],
          errors: {},
          message: 'OK'
        }
      }),
      'POST /myaccount/api/v1/nodes/': () => ({
        body: buildCreateResponse()
      })
    });
    const tempHome = await createTempHome();

    try {
      await seedDefaultProfile(tempHome);

      const result = await runBuiltCli(
        [
          '--json',
          'myaccount',
          'node',
          'create',
          '--name',
          'demo-node',
          '--plan',
          'plan-123',
          '--image',
          'Ubuntu-24.04-Distro',
          '--ssh-key-id',
          '12',
          '--ssh-key-id',
          '13',
          '--ssh-key-id',
          '12'
        ],
        {
          env: {
            HOME: tempHome.path,
            [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}/myaccount/api/v1`
          }
        }
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(
        `${stableStringify({
          action: 'create',
          billing: {
            billing_type: 'hourly'
          },
          created: 1,
          items: [
            {
              created_at: '2026-03-11T10:00:00Z',
              id: 205,
              location: 'Delhi',
              name: 'demo-node',
              plan: 'C3.8GB',
              private_ip_address: '10.0.0.2',
              public_ip_address: '1.1.1.2',
              status: 'Creating'
            }
          ],
          requested: 1
        })}\n`
      );
      expect(server.requests).toHaveLength(2);
      expect(server.requests[0]).toMatchObject({
        method: 'GET',
        pathname: '/myaccount/api/v1/ssh_keys/',
        query: {
          apikey: 'prod-api-key',
          location: 'Delhi',
          project_id: '98765'
        }
      });
      expect(JSON.parse(server.requests[1]!.body)).toEqual({
        backups: false,
        default_public_ip: false,
        disable_password: true,
        enable_bitninja: false,
        image: 'Ubuntu-24.04-Distro',
        is_ipv6_availed: false,
        is_saved_image: false,
        label: 'default',
        name: 'demo-node',
        number_of_instances: 1,
        plan: 'plan-123',
        ssh_keys: [
          'ssh-ed25519 AAAA admin@example.com',
          'ssh-ed25519 BBBB deploy@example.com'
        ],
        start_scripts: []
      });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });

  it('sends cn_id and auto_renew for committed node creation', async () => {
    const server = await startTestHttpServer({
      'POST /myaccount/api/v1/nodes/': () => ({
        body: buildCreateResponse()
      })
    });
    const tempHome = await createTempHome();

    try {
      await seedDefaultProfile(tempHome);

      const result = await runBuiltCli(
        [
          '--json',
          'myaccount',
          'node',
          'create',
          '--name',
          'demo-node',
          '--plan',
          'plan-123',
          '--image',
          'Ubuntu-24.04-Distro',
          '--billing-type',
          'committed',
          '--committed-plan-id',
          '2711'
        ],
        {
          env: {
            HOME: tempHome.path,
            [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}/myaccount/api/v1`
          }
        }
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(
        `${stableStringify({
          action: 'create',
          billing: {
            billing_type: 'committed',
            committed_plan_id: 2711,
            post_commit_behavior: 'auto-renew'
          },
          created: 1,
          items: [
            {
              created_at: '2026-03-11T10:00:00Z',
              id: 205,
              location: 'Delhi',
              name: 'demo-node',
              plan: 'C3.8GB',
              private_ip_address: '10.0.0.2',
              public_ip_address: '1.1.1.2',
              status: 'Creating'
            }
          ],
          requested: 1
        })}\n`
      );
      expect(server.requests).toHaveLength(1);
      expect(JSON.parse(server.requests[0]!.body)).toEqual({
        backups: false,
        cn_id: 2711,
        cn_status: 'auto_renew',
        default_public_ip: false,
        disable_password: true,
        enable_bitninja: false,
        image: 'Ubuntu-24.04-Distro',
        is_ipv6_availed: false,
        is_saved_image: false,
        label: 'default',
        name: 'demo-node',
        number_of_instances: 1,
        plan: 'plan-123',
        ssh_keys: [],
        start_scripts: []
      });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });

  it('sends cn_id and hourly_billing for --post-commit-behavior hourly', async () => {
    const server = await startTestHttpServer({
      'POST /myaccount/api/v1/nodes/': () => ({
        body: buildCreateResponse()
      })
    });
    const tempHome = await createTempHome();

    try {
      await seedDefaultProfile(tempHome);

      const result = await runBuiltCli(
        [
          '--json',
          'myaccount',
          'node',
          'create',
          '--name',
          'demo-node',
          '--plan',
          'plan-123',
          '--image',
          'Ubuntu-24.04-Distro',
          '--billing-type',
          'committed',
          '--committed-plan-id',
          '2711',
          '--post-commit-behavior',
          'hourly'
        ],
        {
          env: {
            HOME: tempHome.path,
            [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}/myaccount/api/v1`
          }
        }
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(
        `${stableStringify({
          action: 'create',
          billing: {
            billing_type: 'committed',
            committed_plan_id: 2711,
            post_commit_behavior: 'hourly'
          },
          created: 1,
          items: [
            {
              created_at: '2026-03-11T10:00:00Z',
              id: 205,
              location: 'Delhi',
              name: 'demo-node',
              plan: 'C3.8GB',
              private_ip_address: '10.0.0.2',
              public_ip_address: '1.1.1.2',
              status: 'Creating'
            }
          ],
          requested: 1
        })}\n`
      );
      expect(server.requests).toHaveLength(1);
      expect(JSON.parse(server.requests[0]!.body)).toEqual({
        backups: false,
        cn_id: 2711,
        cn_status: 'hourly_billing',
        default_public_ip: false,
        disable_password: true,
        enable_bitninja: false,
        image: 'Ubuntu-24.04-Distro',
        is_ipv6_availed: false,
        is_saved_image: false,
        label: 'default',
        name: 'demo-node',
        number_of_instances: 1,
        plan: 'plan-123',
        ssh_keys: [],
        start_scripts: []
      });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });

  it('passes disk through for custom-storage node creation', async () => {
    const server = await startTestHttpServer({
      'POST /myaccount/api/v1/nodes/': () => ({
        body: buildCreateResponse()
      })
    });
    const tempHome = await createTempHome();

    try {
      await seedDefaultProfile(tempHome);

      const result = await runBuiltCli(
        [
          '--json',
          'myaccount',
          'node',
          'create',
          '--name',
          'demo-node',
          '--plan',
          'E1-2vCPU-6RAM-0DISK-E1.6GB-Ubuntu-24.04-Delhi',
          '--image',
          'Ubuntu-24.04-Distro',
          '--disk',
          '150'
        ],
        {
          env: {
            HOME: tempHome.path,
            [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}/myaccount/api/v1`
          }
        }
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(server.requests).toHaveLength(1);
      expect(JSON.parse(server.requests[0]!.body)).toEqual({
        backups: false,
        default_public_ip: false,
        disk: 150,
        disable_password: true,
        enable_bitninja: false,
        image: 'Ubuntu-24.04-Distro',
        is_ipv6_availed: false,
        is_saved_image: false,
        label: 'default',
        name: 'demo-node',
        number_of_instances: 1,
        plan: 'E1-2vCPU-6RAM-0DISK-E1.6GB-Ubuntu-24.04-Delhi',
        ssh_keys: [],
        start_scripts: []
      });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });

  it('sends the saved image id and marks the payload as a saved-image create', async () => {
    const server = await startTestHttpServer({
      'POST /myaccount/api/v1/nodes/': () => ({
        body: buildCreateResponse()
      })
    });
    const tempHome = await createTempHome();

    try {
      await seedDefaultProfile(tempHome);

      const result = await runBuiltCli(
        [
          '--json',
          'myaccount',
          'node',
          'create',
          '--name',
          'demo-node',
          '--plan',
          'plan-123',
          '--image',
          'Ubuntu-24.04-Distro',
          '--saved-image-template-id',
          '1001'
        ],
        {
          env: {
            HOME: tempHome.path,
            [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}/myaccount/api/v1`
          }
        }
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(
        `${stableStringify({
          action: 'create',
          billing: {
            billing_type: 'hourly'
          },
          created: 1,
          items: [
            {
              created_at: '2026-03-11T10:00:00Z',
              id: 205,
              location: 'Delhi',
              name: 'demo-node',
              plan: 'C3.8GB',
              private_ip_address: '10.0.0.2',
              public_ip_address: '1.1.1.2',
              status: 'Creating'
            }
          ],
          requested: 1
        })}\n`
      );

      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]).toMatchObject({
        method: 'POST',
        pathname: '/myaccount/api/v1/nodes/',
        query: {
          apikey: 'prod-api-key',
          location: 'Delhi',
          project_id: '98765'
        }
      });
      expect(JSON.parse(server.requests[0]!.body)).toEqual({
        backups: false,
        default_public_ip: false,
        disable_password: true,
        enable_bitninja: false,
        image: 'Ubuntu-24.04-Distro',
        is_ipv6_availed: false,
        is_saved_image: true,
        label: 'default',
        name: 'demo-node',
        number_of_instances: 1,
        plan: 'plan-123',
        saved_image_template_id: '1001',
        ssh_keys: [],
        start_scripts: []
      });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });
});
