import type { ConfigFile } from '../../../src/config/index.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, readJsonFile } from '../../helpers/temp-home.js';

describe('profile set-default process flow', () => {
  it('switches the saved default alias', async () => {
    const tempHome = await createTempHome();

    try {
      await tempHome.writeConfig({
        default: 'prod',
        profiles: {
          prod: {
            api_key: 'prod-api-key',
            auth_token: 'prod-auth-token'
          },
          staging: {
            api_key: 'staging-api-key',
            auth_token: 'staging-auth-token'
          }
        }
      });

      const result = await runBuiltCli(['profile', 'set-default', 'staging'], {
        env: {
          HOME: tempHome.path
        }
      });

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe('Set "staging" as the default profile.\n');
      expect(await readJsonFile<ConfigFile>(tempHome.configPath)).toEqual({
        default: 'staging',
        profiles: {
          prod: {
            api_key: 'prod-api-key',
            auth_token: 'prod-auth-token'
          },
          staging: {
            api_key: 'staging-api-key',
            auth_token: 'staging-auth-token'
          }
        }
      });
    } finally {
      await tempHome.cleanup();
    }
  });

  it('fails cleanly when the alias does not exist', async () => {
    const tempHome = await createTempHome();

    try {
      const result = await runBuiltCli(['profile', 'set-default', 'missing'], {
        env: {
          HOME: tempHome.path
        }
      });

      expect(result.exitCode).toBe(4);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe(
        'Error: Profile "missing" was not found.\n\nNext step: Run `e2ectl profile list` to see the saved profiles.\n'
      );
    } finally {
      await tempHome.cleanup();
    }
  });
});
