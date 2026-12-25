import {
  MYACCOUNT_BASE_URL_ENV_VAR,
  TIR_BASE_URL_ENV_VAR
} from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

const API = '/myaccount/api/v1';

function ok(data: unknown): ReturnType<HttpRouteHandler> {
  return { body: { code: 200, data, errors: {}, message: 'OK' } };
}

const ACCOUNTS = `GET ${API}/gpu/users/iam-accounts/`;
const PROJECTS = `GET ${API}/gpu/projects/`;
const KEY_CHECK = `GET ${API}/iam/multi-crn/`;

async function withConfigure(
  routes: Record<string, HttpRouteHandler>,
  test: (
    run: (
      args: string[],
      env?: Record<string, string | undefined>
    ) => ReturnType<typeof runBuiltCli>,
    tempHome: TempHome
  ) => Promise<void>
): Promise<void> {
  const server = await startTestHttpServer(routes);
  const tempHome = await createTempHome();
  try {
    await test(
      (args, env = {}) =>
        runBuiltCli(args, {
          env: {
            E2E_API_KEY: 'env-key-1234',
            E2E_AUTH_TOKEN: 'env-token-5678',
            HOME: tempHome.path,
            [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}${API}`,
            [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}${API}/gpu`,
            ...env
          }
        }),
      tempHome
    );
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

function jsonError(stderr: string) {
  return (
    JSON.parse(stderr) as {
      error: {
        code: string;
        details: string[];
        exit_code: number;
        message: string;
        next_step: string | null;
      };
    }
  ).error;
}

const TIR_FLAGS = [
  '--tir-account-id',
  '11',
  '--tir-project-id',
  '33',
  '--tir-location',
  'Delhi'
];

describe('e2ectl configure failures against fake APIs', () => {
  it('saves nothing when E2E refuses the key and token', async () => {
    await withConfigure(
      {
        [KEY_CHECK]: () => ({
          body: { message: 'Invalid API key' },
          status: 401
        })
      },
      async (run, tempHome) => {
        const result = await run(['--json', 'configure', ...TIR_FLAGS]);

        expect(result.exitCode).toBe(3);
        expect(jsonError(result.stderr)).toMatchObject({
          code: 'INVALID_CREDENTIALS',
          message: 'The API key and token were not accepted.',
          next_step:
            'Create a new key and token in TIR (Account settings > Project Management > Personal Access Tokens) or MyAccount (API & IAM), then run `e2ectl configure` again.'
        });
        expect(result.stderr).not.toContain('env-key-1234');
        expect((await tempHome.readConfig()).profiles).toEqual({});
      }
    );
  });

  it('asks for the key in the environment when there is no terminal', async () => {
    await withConfigure({}, async (run) => {
      const result = await run(['configure', ...TIR_FLAGS], {
        E2E_API_KEY: undefined,
        E2E_AUTH_TOKEN: undefined
      });

      expect(result.exitCode).toBe(3);
      expect(result.stderr).toBe(
        'Error: No api key given.\n\nNext step: Set E2E_API_KEY and E2E_AUTH_TOKEN, or run `e2ectl configure` in a terminal. Keys are never passed as flags.\n'
      );
    });
  });

  it('refuses a profile name every object already has', async () => {
    await withConfigure({}, async (run) => {
      const result = await run([
        'configure',
        '--profile',
        'constructor',
        ...TIR_FLAGS
      ]);

      expect(result.exitCode).toBe(2);
      expect(result.stderr).toBe(
        'Error: "constructor" cannot be a profile name.\n\nNext step: Pass a profile name such as work with --profile, or leave it out.\n'
      );
    });
  });

  it('updates an existing profile and prints --json', async () => {
    await withConfigure(
      {
        [KEY_CHECK]: () => ok([]),
        [ACCOUNTS]: () =>
          ok([
            { has_tir_access: true, id: 11, owner: { email: 'o@example.com' } }
          ]),
        [PROJECTS]: () => ok([{ project_id: 33, project_name: 'research' }])
      },
      async (run, tempHome) => {
        await tempHome.writeConfig({
          default: 'work',
          profiles: {
            work: {
              api_key: 'old-key',
              auth_token: 'old-token',
              myaccount: { location: 'Chennai', project_id: '46' }
            }
          }
        });

        const result = await run(['--json', 'configure', ...TIR_FLAGS]);

        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
          action: 'configure',
          platforms: [
            {
              account: { id: 11 },
              location: 'Delhi',
              platform: 'tir',
              project: { id: 33 }
            }
          ],
          profile: 'work'
        });
        // The new key replaces the old one; the MyAccount setup is kept.
        expect((await tempHome.readConfig()).profiles.work).toMatchObject({
          api_key: 'env-key-1234',
          myaccount: { location: 'Chennai', project_id: '46' },
          tir: { account_id: '11', location: 'Delhi', project_id: '33' }
        });
      }
    );
  });

  it('lists every value still needed when they are not given as flags', async () => {
    await withConfigure({ [KEY_CHECK]: () => ok([]) }, async (run) => {
      const result = await run(['--json', 'configure', '--platform', 'tir']);

      expect(result.exitCode).toBe(2);
      const error = jsonError(result.stderr);
      expect(error.code).toBe('MISSING_SETUP_VALUE');
      expect(error.message).toBe('No TIR account, project and location given.');
      expect(error.details).toEqual([
        expect.stringMatching(/^Add --tir-account-id <id> \(see `.+`\)$/),
        expect.stringMatching(/^Add --tir-project-id <id> \(see `.+`\)$/),
        'Add --tir-location Delhi|Chennai|Chennai3'
      ]);
    });
  });

  it('refuses an account the key cannot use', async () => {
    await withConfigure(
      {
        [KEY_CHECK]: () => ok([]),
        [ACCOUNTS]: () =>
          ok([
            { has_tir_access: true, id: 12, owner: { email: 'o@example.com' } }
          ])
      },
      async (run) => {
        const result = await run(['--json', 'configure', ...TIR_FLAGS]);

        expect(result.exitCode).toBe(2);
        expect(jsonError(result.stderr)).toMatchObject({
          code: 'SETUP_ACCOUNT_NOT_FOUND',
          message: 'TIR account 11 is not one your key can use.'
        });
      }
    );
  });

  it('refuses an account that does not have TIR turned on', async () => {
    await withConfigure(
      {
        [KEY_CHECK]: () => ok([]),
        [ACCOUNTS]: () =>
          ok([
            {
              has_tir_access: false,
              id: 11,
              owner: { email: 'o@example.com' }
            }
          ])
      },
      async (run) => {
        const result = await run(['--json', 'configure', ...TIR_FLAGS]);

        expect(result.exitCode).toBe(2);
        expect(jsonError(result.stderr)).toMatchObject({
          code: 'SETUP_ACCOUNT_DISABLED',
          message: 'TIR is not turned on for account 11.'
        });
      }
    );
  });

  it('says to create a project first when the account has none', async () => {
    await withConfigure(
      {
        [KEY_CHECK]: () => ok([]),
        [ACCOUNTS]: () =>
          ok([
            { has_tir_access: true, id: 11, owner: { email: 'o@example.com' } }
          ]),
        [PROJECTS]: () => ok([])
      },
      async (run) => {
        const result = await run(['configure', ...TIR_FLAGS]);

        expect(result.exitCode).toBe(2);
        expect(result.stderr).toBe(
          'Error: There are no TIR projects in account 11.\n\nNext step: Create a project on TIR first, then run configure again.\n'
        );
      }
    );
  });
});

describe('platform configure without a saved profile', () => {
  it('says to save a key first when no profile exists', async () => {
    await withConfigure({}, async (run) => {
      const result = await run([
        'myaccount',
        'configure',
        '--project-id',
        '46',
        '--location',
        'Delhi'
      ]);

      expect(result.exitCode).toBe(4);
      expect(result.stderr).toBe(
        'Error: There is no saved profile to keep this setting in.\n\nNext step: Run `e2ectl configure --myaccount-project-id <id> --myaccount-location <location>` to save the key and token (from E2E_API_KEY and E2E_AUTH_TOKEN) and this context in one profile.\n'
      );
    });
  });

  it('names the --profile that does not exist', async () => {
    await withConfigure({}, async (run, tempHome) => {
      await tempHome.writeConfig({
        default: 'work',
        profiles: { work: { api_key: 'k-1234', auth_token: 't-5678' } }
      });

      const result = await run([
        'myaccount',
        'configure',
        '--profile',
        'nope',
        '--project-id',
        '46',
        '--location',
        'Delhi'
      ]);

      expect(result.exitCode).toBe(4);
      expect(result.stderr).toContain('Error: Profile "nope" was not found.');
      expect(result.stderr).toContain('--profile nope');
    });
  });
});
