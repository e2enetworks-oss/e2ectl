import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

// A saved profile that points TIR at Chennai3 and MyAccount at Chennai.
async function runInChennai3(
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
          myaccount: { location: 'Chennai', project_id: '77' },
          tir: { account_id: '1234', location: 'Chennai3', project_id: '91011' }
        }
      }
    });
    const result = await runBuiltCli(['--json', ...args], {
      env: {
        HOME: tempHome.path,
        [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
      }
    });
    return { requests: server.requests, result };
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

const SFS_LIST = 'GET /gpu/distributed_jobs/sfs/';

describe('Chennai3 against a fake TIR API', () => {
  it('sends Chennai3 from the saved profile', async () => {
    const { requests, result } = await runInChennai3(
      {
        [SFS_LIST]: () => ({
          body: { code: 200, data: [], errors: {}, message: 'OK' }
        })
      },
      ['tir', 'sfs', 'list']
    );

    expect(result.stderr).toBe('');
    expect(result.exitCode).toBe(0);
    expect(requests[0]?.query).toMatchObject({ location: 'Chennai3' });
  }, 30_000);

  it('refuses a product it does not have and sends nothing', async () => {
    const { requests, result } = await runInChennai3({}, ['tir', 'vm', 'list']);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      'VMs are offered in Delhi and Chennai only. Use --location Delhi or Chennai.'
    );
    expect(requests).toEqual([]);
  }, 30_000);

  it('says the location may not be open when the API refuses it', async () => {
    const text =
      "You don't have permission to access this service. Please verify your policy or project.";
    const { result } = await runInChennai3(
      {
        [SFS_LIST]: () => ({
          body: { code: 403, data: {}, errors: text, message: text },
          status: 403
        })
      },
      ['tir', 'sfs', 'list']
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('TIR_FORBIDDEN');
    expect(result.stderr).toContain('Chennai3 is not open to this account');
  }, 30_000);

  it('is not a MyAccount location', async () => {
    const { result } = await runInChennai3({}, [
      'myaccount',
      'node',
      'list',
      '--location',
      'Chennai3'
    ]);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('INVALID_LOCATION');
  }, 30_000);
});
