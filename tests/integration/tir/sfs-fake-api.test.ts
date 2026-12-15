import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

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

describe('tir sfs against a fake TIR API', () => {
  it('reports an SFS in use as in use, naming the container and cluster', async () => {
    const result = await runAgainst(
      {
        'DELETE /gpu/distributed_jobs/sfs/9/': () => ({
          body: {
            code: 404,
            data: {},
            errors:
              'delete cannot be performed on SFS. The following services are using SFS : [ instance: (trainer-nb) ][ slinky clusters: (c1)]',
            message: 'Bad Request'
          },
          status: 404
        })
      },
      ['--json', 'tir', 'sfs', 'delete', '9', '--force']
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: {
        code: 'TIR_SFS_IN_USE',
        message:
          'SFS 9 is mounted on: [ instance: (trainer-nb) ][ training clusters: (c1)].'
      }
    });
    expect(result.stderr).not.toMatch(/slinky/i);
    expect(result.requests[0]?.query).toMatchObject({
      active_iam: '1234',
      location: 'Delhi',
      project_id: '91011'
    });
  });
});
