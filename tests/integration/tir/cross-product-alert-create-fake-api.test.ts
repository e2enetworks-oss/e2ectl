import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

function ok(data: unknown, code = 200): ReturnType<HttpRouteHandler> {
  return { body: { code, data, errors: {}, message: 'Success' }, status: code };
}

const NEW_TYPES: [string, string, string][] = [
  ['endpoint', 'inference_service', 'cpu'],
  ['load-balancer', 'gateway_service', 'lb_error_rate'],
  ['autoscale-group', 'autoscale_group', 'cpu'],
  ['database', 'dbaas', 'cpu']
];

describe('tir alert create for each new resource type', () => {
  let server: TestHttpServer | undefined;
  let tempHome: TempHome;

  async function start(
    handlers: Record<string, HttpRouteHandler>
  ): Promise<Record<string, string>> {
    server = await startTestHttpServer(handlers);
    tempHome = await createTempHome();
    await tempHome.writeConfig({
      default: 'work',
      profiles: {
        work: {
          api_key: 'work-key-1234',
          auth_token: 'work-token',
          tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
        }
      }
    });
    return {
      HOME: tempHome.path,
      [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
    };
  }

  afterEach(async () => {
    await server?.close();
    await tempHome.cleanup();
    server = undefined;
  });

  it.each(NEW_TYPES)(
    'sends the API resource_type and metric for %s',
    async (cliType, apiType, metric) => {
      const env = await start({
        'POST /gpu/alerts/': (request) => {
          const body = JSON.parse(request.body) as Record<string, unknown>;
          return ok(
            {
              attached_resources: [],
              created_at: '2026-12-09T09:00:00Z',
              evaluate_for: '5m',
              id: 14,
              location_key: 'Delhi',
              metric_type_key: body.metric_type,
              metric_type_unit: '%',
              monitoring_groups: [{ id: 3, name: 'oncall' }],
              name: body.name,
              operator_key: body.operator,
              resource_type_key: body.resource_type,
              severity_key: body.severity,
              threshold_value: body.threshold_value
            },
            201
          );
        }
      });

      const result = await runBuiltCli(
        [
          '--json',
          'tir',
          'alert',
          'create',
          '--name',
          'rule',
          '--resource-type',
          cliType,
          '--metric',
          metric,
          '--operator',
          '>',
          '--threshold',
          '1',
          '--severity',
          'critical',
          '--group-id',
          '3'
        ],
        { env }
      );

      expect(result.exitCode).toBe(0);
      const posts = server!.requests.filter(
        (request) => request.method === 'POST'
      );
      expect(posts).toHaveLength(1);
      expect(JSON.parse(posts[0]!.body)).toMatchObject({
        metric_type: metric,
        resource_type: apiType
      });
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'create',
        items: [{ resource_type: cliType }],
        waited: false
      });
    }
  );
});
