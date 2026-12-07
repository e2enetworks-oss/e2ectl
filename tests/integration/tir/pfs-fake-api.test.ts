import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import { startTestHttpServer } from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

const PFS = {
  created_at: '2026-11-02T10:00:00Z',
  created_by: 4242,
  disk_size: 2000,
  id: 14,
  location: 'Delhi',
  name: 'scratch',
  set_up_progress: 0,
  status: 'Pending'
};

describe('tir pfs against a fake TIR API', () => {
  it('creates a PFS and waits until it is ok, with progress on stderr', async () => {
    const listReplies = [
      { ...PFS, set_up_progress: 60, status: 'initializing' },
      { ...PFS, set_up_progress: 100, status: 'OK' }
    ];
    const server = await startTestHttpServer({
      'GET /gpu/pfs/': () => ({
        body: {
          code: 200,
          data: [listReplies.shift() ?? listReplies[0]],
          errors: {},
          message: 'OK'
        }
      }),
      'POST /gpu/pfs/': () => ({
        body: { code: 201, data: PFS, errors: {}, message: 'Created' },
        status: 201
      })
    });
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
      const result = await runBuiltCli(
        [
          '--json',
          'tir',
          'pfs',
          'create',
          '--name',
          'scratch',
          '--size',
          '2000',
          '--wait'
        ],
        {
          env: {
            HOME: tempHome.path,
            [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
          }
        }
      );

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'create',
        items: [{ id: 14, progress: 100, status: 'ok' }],
        waited: true
      });
      expect(result.stdout).not.toContain('4242');
      expect(result.stderr).toContain('PFS 14: initializing (60%)');
      expect(result.stderr).toContain('PFS 14: ok (100%)');

      const create = server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(create?.body ?? '{}')).toEqual({
        disk_size: 2000,
        name: 'scratch'
      });
      expect(create?.query).toMatchObject({ location: 'Delhi' });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  }, 30_000);
});
