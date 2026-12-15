import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

const TOKEN = 'hf_FAKEintegrationTOKEN0123456789';

const ROW = {
  created_at: '2026-12-01T10:00:00Z',
  created_by: { email: 'owner@example.test' },
  id: 812,
  integration_details: {},
  integration_type: 'hugging_face',
  name: 'hf-gated',
  project_id: 91011,
  updated_at: '2026-12-01T10:00:00Z'
};

function reply(data: unknown, code = 200): ReturnType<HttpRouteHandler> {
  return { body: { code, data, errors: {}, message: 'OK' }, status: code };
}

function failure(errors: unknown, code = 400): ReturnType<HttpRouteHandler> {
  return {
    body: { code, data: {}, errors, message: 'Bad Request' },
    status: code
  };
}

async function runAgainst(
  handlers: Record<string, HttpRouteHandler>,
  args: (tokenPath: string) => string[],
  stdin?: string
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
    const tokenPath = await tempHome.writeImportFile('hf-token', TOKEN);
    const result = await runBuiltCli(args(tokenPath), {
      env: {
        HOME: tempHome.path,
        [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
      },
      ...(stdin === undefined ? {} : { stdin })
    });
    return { ...result, requests: server.requests };
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

describe('tir external-integration against a fake TIR API', () => {
  it('creates a Hugging Face integration from a token file and never prints the token', async () => {
    const result = await runAgainst(
      { 'POST /gpu/integrations/': () => reply(ROW, 201) },
      (tokenPath) => [
        '--json',
        'tir',
        'external-integration',
        'create',
        '--type',
        'hugging-face',
        '--name',
        'hf-gated',
        '--token-file',
        tokenPath
      ]
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      action: 'create',
      items: [{ id: 812, name: 'hf-gated', type: 'hugging-face' }]
    });
    const request = result.requests[0];
    expect(request?.query).toMatchObject({
      location: 'Delhi',
      project_id: '91011'
    });
    expect(JSON.parse(request?.body ?? '{}')).toEqual({
      integration_details: { hugging_face_token: TOKEN },
      integration_type: 'hugging_face',
      name: 'hf-gated'
    });
    expect(result.stdout).not.toContain(TOKEN);
    expect(result.stderr).not.toContain(TOKEN);
  });

  it('reads the token from stdin and keeps it out of a rejected-token error', async () => {
    const result = await runAgainst(
      {
        'POST /gpu/integrations/': () =>
          failure({
            integration_details: ['Failed to validate huggingface token'],
            echoed: TOKEN
          })
      },
      () => [
        'tir',
        'external-integration',
        'create',
        '--type',
        'hugging-face',
        '--name',
        'hf-gated',
        '--token-file',
        '-'
      ],
      `${TOKEN}\n`
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Hugging Face did not accept the token.');
    expect(JSON.parse(result.requests[0]?.body ?? '{}')).toMatchObject({
      integration_details: { hugging_face_token: TOKEN }
    });
    expect(result.stdout).not.toContain(TOKEN);
    expect(result.stderr).not.toContain(TOKEN);
  });

  it('explains a duplicate name', async () => {
    const result = await runAgainst(
      {
        'POST /gpu/integrations/': () =>
          failure({
            name: [
              'Integration with the same name already exists in the Project.'
            ]
          })
      },
      (tokenPath) => [
        '--json',
        'tir',
        'external-integration',
        'create',
        '--type',
        'github',
        '--name',
        'hf-gated',
        '--token-file',
        tokenPath
      ]
    );

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { code: 'TIR_EXTERNAL_INTEGRATION_NAME_TAKEN' }
    });
    expect(result.stderr).not.toContain(TOKEN);
  });

  it('deletes with --force after reading the integration', async () => {
    const result = await runAgainst(
      {
        'DELETE /gpu/integrations/812/': () => reply({}),
        'GET /gpu/integrations/812/': () => reply(ROW, 201)
      },
      () => [
        '--json',
        'tir',
        'external-integration',
        'delete',
        '812',
        '--force'
      ]
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      action: 'delete',
      cancelled: false,
      integration_id: 812,
      waited: false
    });
    expect(result.requests.map((request) => request.method)).toEqual([
      'GET',
      'DELETE'
    ]);
  });

  it('refuses delete without --force under --json', async () => {
    const result = await runAgainst(
      { 'GET /gpu/integrations/812/': () => reply(ROW, 201) },
      () => ['--json', 'tir', 'external-integration', 'delete', '812']
    );

    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { code: 'CONFIRMATION_REQUIRED' }
    });
    expect(result.requests.some((request) => request.method === 'DELETE')).toBe(
      false
    );
  });

  it('reports a missing integration', async () => {
    const result = await runAgainst(
      {
        'GET /gpu/integrations/99/': () =>
          failure('Invalid Request! Integration not found', 404)
      },
      () => ['--json', 'tir', 'external-integration', 'delete', '99', '--force']
    );

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { code: 'TIR_NOT_FOUND' }
    });
  });
});
