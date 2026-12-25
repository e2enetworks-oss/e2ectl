import { createServer } from 'node:net';

import { MYACCOUNT_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import { seedDefaultProfile } from '../../helpers/config-fixtures.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

const API = '/myaccount/api/v1';
const BUCKETS = `${API}/storage/buckets/`;

interface JsonError {
  error: {
    code: string;
    details: string[];
    exit_code: number;
    message: string;
    next_step: string | null;
  };
}

async function withApi(
  routes: Record<string, HttpRouteHandler>,
  test: (
    run: (args: string[]) => ReturnType<typeof runBuiltCli>,
    server: TestHttpServer
  ) => Promise<void>
): Promise<void> {
  const server = await startTestHttpServer(routes);
  try {
    await withBaseUrl(`${server.baseUrl}${API}`, (run) => test(run, server));
  } finally {
    await server.close();
  }
}

async function withBaseUrl(
  baseUrl: string,
  test: (
    run: (args: string[]) => ReturnType<typeof runBuiltCli>
  ) => Promise<void>
): Promise<void> {
  const tempHome = await createTempHome();
  try {
    await seedDefaultProfile(tempHome);
    await test((args) =>
      runBuiltCli(['myaccount', 'eos', ...args], {
        env: { HOME: tempHome.path, [MYACCOUNT_BASE_URL_ENV_VAR]: baseUrl }
      })
    );
  } finally {
    await tempHome.cleanup();
  }
}

function parseError(stderr: string): JsonError['error'] {
  return (JSON.parse(stderr) as JsonError).error;
}

// A port nothing listens on, so every request is refused at once.
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === 'string') {
    throw new Error('Could not reserve a port.');
  }
  return address.port;
}

describe('MyAccount transport through the built CLI', () => {
  it('reports a 200 web page as an unexpected reply, shows a preview and hides the key', async () => {
    await withApi(
      {
        [`GET ${BUCKETS}`]: () => ({
          body: '<html>Login again, prod-api-key expired</html>'
        })
      },
      async (run, server) => {
        const result = await run(['--json', 'bucket', 'list']);

        expect(result.exitCode).toBe(5);
        expect(result.stdout).toBe('');
        const error = parseError(result.stderr);
        expect(error).toMatchObject({
          code: 'INVALID_API_RESPONSE',
          message: 'The MyAccount API returned an unexpected response shape.',
          next_step:
            'Retry the command and inspect the API response if the issue persists.'
        });
        expect(error.details).toEqual([
          'HTTP status: 200 OK',
          `Path: /storage/buckets/`,
          expect.stringMatching(
            /^Request URL: http:\/\/127\.0\.0\.1:\d+\/myaccount\/api\/v1\/storage\/buckets\/\?apikey=%5BREDACTED%5D&project_id=98765&location=Delhi$/
          ),
          'The API returned a non-JSON error page.'
        ]);
        expect(result.stderr).not.toContain('prod-api-key');
        expect(result.stderr).not.toContain('Login again');
        // A reply that cannot be read is not retried.
        expect(server.requests).toHaveLength(1);
      }
    );
  });

  it('treats an empty reply to a create as a change that may have happened', async () => {
    await withApi(
      { [`POST ${BUCKETS}e2ectl-test/`]: () => ({ body: '' }) },
      async (run) => {
        const result = await run(['bucket', 'create', 'e2ectl-test']);

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(
          'Error: The MyAccount API returned an unexpected response shape.'
        );
        expect(result.stderr).not.toContain('Response preview');
        expect(result.stderr).toContain(
          'Next step: The change may have gone through. Check with the matching list or get command before running it again.'
        );
      }
    );
  });

  it('reads every failure field E2E sends into the details', async () => {
    await withApi(
      {
        [`GET ${BUCKETS}`]: () => ({
          body: {
            code: 400,
            detail: 'Bucket quota reached',
            errors: { name: ['taken'] },
            message: '',
            status_code: 400
          },
          status: 400
        })
      },
      async (run) => {
        const result = await run(['--json', 'bucket', 'list']);

        expect(result.exitCode).toBe(1);
        const error = parseError(result.stderr);
        expect(error.code).toBe('API_REQUEST_FAILED');
        // The empty message falls back to detail.
        expect(error.message).toBe(
          'MyAccount API request failed: Bucket quota reached'
        );
        expect(error.details).toEqual(
          expect.arrayContaining([
            'HTTP status: 400 Bad Request',
            'API status_code: 400',
            'API code: 400',
            'Detail: Bucket quota reached',
            'Errors: {"name":["taken"]}'
          ])
        );
        expect(error.next_step).toBe('Check the request inputs and try again.');
      }
    );
  });

  it('uses the errors text when E2E sends no message', async () => {
    await withApi(
      {
        [`GET ${BUCKETS}`]: () => ({
          body: { errors: 'Project is suspended' },
          status: 409
        })
      },
      async (run) => {
        const result = await run(['bucket', 'list']);

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(
          'Error: MyAccount API request failed: Project is suspended'
        );
        expect(result.stderr).toContain('- Errors: "Project is suspended"');
      }
    );
  });

  it('falls back to a generic message for a failure with nothing to say', async () => {
    await withApi(
      { [`GET ${BUCKETS}`]: () => ({ body: {}, status: 418 }) },
      async (run) => {
        const result = await run(['bucket', 'list']);

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(
          'Error: MyAccount API request failed: Unexpected API error'
        );
        expect(result.stderr).toContain("- HTTP status: 418 I'm a Teapot");
      }
    );
  });

  it('does not echo a failed reply that is not JSON', async () => {
    await withApi(
      {
        [`POST ${BUCKETS}e2ectl-test/`]: () => ({
          body: `Bad Gateway ${'x'.repeat(200)}`,
          status: 502
        })
      },
      async (run, server) => {
        const result = await run(['--json', 'bucket', 'create', 'e2ectl-test']);

        // A create is never retried: it may have gone through.
        expect(server.requests).toHaveLength(1);
        expect(result.exitCode).toBe(1);
        const error = parseError(result.stderr);
        expect(error.message).toBe(
          'MyAccount API request failed: Unexpected API error'
        );
        expect(error.details).toContain(
          'The API returned a non-JSON error page.'
        );
        expect(result.stderr).not.toContain('x'.repeat(20));
        expect(error.next_step).toBe(
          'The change may have gone through. Check with the matching list or get command before running it again.'
        );
      }
    );
  });

  it('retries a GET once after a server error, then exits 5', async () => {
    await withApi(
      {
        [`GET ${BUCKETS}`]: () => ({
          body: { message: 'Service Unavailable' },
          status: 503
        })
      },
      async (run, server) => {
        const result = await run(['--json', 'bucket', 'list']);

        expect(server.requests).toHaveLength(2);
        expect(result.exitCode).toBe(5);
        expect(parseError(result.stderr)).toMatchObject({
          code: 'API_REQUEST_FAILED',
          exit_code: 5
        });
      }
    );
  });

  it('exits 3 when E2E answers "No client found" for an unknown key', async () => {
    await withApi(
      {
        [`GET ${BUCKETS}`]: () => ({
          body: { code: 404, data: {}, errors: {}, message: 'No client found' },
          status: 404
        })
      },
      async (run) => {
        const result = await run(['bucket', 'list']);

        expect(result.exitCode).toBe(3);
        expect(result.stderr).toContain(
          'Error: MyAccount API request failed: No client found'
        );
      }
    );
  });

  it('exits 3 with a key-and-token next step on 401 and 403', async () => {
    for (const status of [401, 403]) {
      await withApi(
        {
          [`GET ${BUCKETS}`]: () => ({
            body: { message: 'Invalid token' },
            status
          })
        },
        async (run) => {
          const result = await run(['bucket', 'list']);

          expect(result.exitCode).toBe(3);
          expect(result.stderr).toContain(
            'Next step: Check the API key and token this command used, then run it again. E2E_API_KEY and E2E_AUTH_TOKEN, when set, are used instead of a saved profile unless --profile is passed. To save a new key and token, run `e2ectl configure --platform myaccount`.'
          );
        }
      );
    }
  });

  it('retries a refused GET once and says the network failed, without the key', async () => {
    const port = await closedPort();

    await withBaseUrl(`http://127.0.0.1:${port}${API}`, async (run) => {
      const list = await run(['--json', 'bucket', 'list']);

      expect(list.exitCode).toBe(5);
      const error = parseError(list.stderr);
      expect(error).toMatchObject({
        code: 'API_NETWORK_ERROR',
        message: 'The MyAccount API request could not be completed.',
        next_step:
          'Check network access and API availability, then retry the command.'
      });
      expect(error.details[0]).toMatch(/^Reason: /);
      expect(error.details[1]).toContain('apikey=%5BREDACTED%5D');
      expect(list.stderr).not.toContain('prod-api-key');

      const create = await run(['bucket', 'create', 'e2ectl-test']);
      expect(create.exitCode).toBe(1);
      expect(create.stderr).toContain(
        'Next step: The change may have gone through. Check with the matching list or get command before running it again.'
      );
    });
  });
});
