import { stableStringify } from '../../../src/core/json.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

describe('profile list json process flow', () => {
  it('prints the saved profiles with the deterministic json contract', async () => {
    const tempHome = await createTempHome();

    try {
      await tempHome.writeConfig({
        default: 'prod',
        profiles: {
          dev: {
            api_key: 'dev-api-key-1111',
            auth_token: 'dev-auth-token-2222',
            myaccount: { location: 'Chennai', project_id: '12345' }
          },
          prod: {
            api_key: 'prod-api-key-3333',
            auth_token: 'prod-auth-token-4444',
            myaccount: { location: 'Delhi', project_id: '98765' }
          }
        }
      });

      const result = await runBuiltCli(['--json', 'profile', 'list'], {
        env: {
          HOME: tempHome.path
        }
      });

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(
        `${stableStringify({
          action: 'list',
          default: 'prod',
          profiles: [
            {
              api_key: '****1111',
              auth_token: '****2222',
              is_default: false,
              myaccount: { location: 'Chennai', project_id: '12345' },
              name: 'dev',
              tir: null
            },
            {
              api_key: '****3333',
              auth_token: '****4444',
              is_default: true,
              myaccount: { location: 'Delhi', project_id: '98765' },
              name: 'prod',
              tir: null
            }
          ]
        })}\n`
      );
    } finally {
      await tempHome.cleanup();
    }
  });
});
