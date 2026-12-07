import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import { startTestHttpServer } from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

const PASSWORD = 'robot-pass-integration';
const REGISTRY = {
  id: 12,
  location: 'Delhi',
  namespace: 'teamimages1',
  namespace_size: null,
  registry_endpoint: 'registry.example.test',
  username: 'robot$teamimages1+ci'
};

function ok(data: unknown, code = 200) {
  return { body: { code, data, errors: {}, message: 'OK' }, status: code };
}

describe('tir registry against a fake TIR API', () => {
  it('creates a registry, reads its login and lists tags', async () => {
    const server = await startTestHttpServer({
      'GET /gpu/container_registry/12/': () => ok(REGISTRY),
      'GET /gpu/container_registry/12/namespace-repository-artifacts/': () =>
        ok([
          {
            digest: 'sha256:1111aaaa',
            push_time: '2026-11-01T10:00:00Z',
            size: 812.5,
            tags: [{ name: '1.4', push_time: '2026-11-01T10:00:00Z' }]
          }
        ]),
      'GET /gpu/container_registry/12/namespace-secret/': () =>
        ok({ password: PASSWORD, username: 'robot$teamimages1+ci' }),
      'POST /gpu/container_registry/': () => ok(REGISTRY, 201)
    });
    const tempHome = await createTempHome();
    const run = (args: string[]) =>
      runBuiltCli(args, {
        env: {
          HOME: tempHome.path,
          [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
        }
      });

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

      const created = await run([
        '--json',
        'tir',
        'registry',
        'create',
        '--name',
        'teamimages1',
        '--username',
        'ci'
      ]);
      expect(created.exitCode).toBe(0);
      expect(created.stdout).not.toContain(PASSWORD);
      expect(JSON.parse(created.stdout)).toMatchObject({
        items: [{ host: 'registry.example.test', id: 12 }]
      });

      const credential = await run([
        '--json',
        'tir',
        'registry',
        'credential',
        'get',
        '12'
      ]);
      expect(credential.exitCode).toBe(0);
      expect(JSON.parse(credential.stdout)).toMatchObject({
        item: { host: 'registry.example.test', password: PASSWORD }
      });

      const tags = await run([
        '--json',
        'tir',
        'registry',
        'tag',
        'list',
        '12',
        '--repository',
        'trainer'
      ]);
      expect(tags.exitCode).toBe(0);
      expect(tags.stdout).not.toContain(PASSWORD);
      expect(JSON.parse(tags.stdout)).toMatchObject({
        items: [
          {
            image: 'registry.example.test/teamimages1/trainer@sha256:1111aaaa',
            tag: '1.4'
          }
        ],
        repository: 'trainer'
      });

      for (const request of server.requests) {
        expect(request.query).toMatchObject({ location: 'Delhi' });
      }
      const tagRequest = server.requests.find((request) =>
        request.pathname.endsWith('/namespace-repository-artifacts/')
      );
      expect(tagRequest?.query).toMatchObject({ repository_name: 'trainer' });
    } finally {
      await server.close();
      await tempHome.cleanup();
    }
  });
});
