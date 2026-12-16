import { AppError } from '../../../../src/core/errors.js';
import type { ApiTransport } from '../../../../src/http/index.js';
import { explainError } from '../../../../src/tir/load-balancer/errors.js';
import { TirLoadBalancerApiClient } from '../../../../src/tir/load-balancer/index.js';
import { getVmRef, listVmRefs } from '../../../../src/tir/vm/index.js';
import type { TirNotebookClient } from '../../../../src/tir/notebook/index.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';
import { apiError } from './harness.js';

const LB = '/gateway/9001/';

describe('TirLoadBalancerApiClient', () => {
  it('reads with GET from the right paths', async () => {
    const { calls, transport } = createStubTransport([]);
    const client = new TirLoadBalancerApiClient(transport);

    await client.listLoadBalancers();
    await client.getLoadBalancer(9001);
    await client.listGroups(9001);
    await client.getGroup(9001, 7001);
    await client.listRules(9001);
    await client.getRule(9001, 8001);
    await client.getDomain(9001);
    await client.listCertificates();
    await client.getMetricSummary(9001, '1h');
    await client.getMetric(9001, 'request_count', '5m');
    await client.listSecurityGroups(9001);
    await client.listAlerts(9001);

    expect(calls.map((call) => [call.method, call.path, call.options])).toEqual(
      [
        ['GET', '/gateway/', { query: {} }],
        ['GET', LB, { query: {} }],
        ['GET', `${LB}target-groups/`, { query: {} }],
        ['GET', `${LB}target-groups/7001/`, { query: {} }],
        ['GET', `${LB}rules/`, { query: {} }],
        ['GET', `${LB}rules/8001/`, { query: {} }],
        ['GET', `${LB}custom-domain/`, { query: {} }],
        ['GET', '/gateway/certificates/', { query: {} }],
        ['GET', `${LB}metrics_summary/`, { query: { interval: '1h' } }],
        ['GET', `${LB}metrics/request_count/`, { query: { interval: '5m' } }],
        ['GET', `${LB}security-groups/`, { query: {} }],
        ['GET', `${LB}alerts/`, { query: {} }]
      ]
    );
  });

  it('writes with the right method, path and body', async () => {
    const { calls, transport } = createStubTransport({ id: 1 });
    const client = new TirLoadBalancerApiClient(transport);

    await client.createLoadBalancer({ name: 'web' });
    await client.updateLoadBalancer(9001, { name: 'shop' });
    await client.resizeLoadBalancer(9001, { ha: false });
    await client.deleteLoadBalancer(9001);
    await client.createGroup(9001, { name: 'p' });
    await client.updateGroup(9001, 7001, { port: 81 });
    await client.deleteGroup(9001, 7001);
    await client.createRule(9001, { route_name: 'r' });
    await client.updateRule(9001, 8001, { route_name: 's' });
    await client.deleteRule(9001, 8001);
    await client.setDomain(9001, { domain: 'api.example.com' });
    await client.deleteDomain(9001);
    await client.createCertificate({ name: 'c' });
    await client.deleteCertificate(41);
    await client.attachSecurityGroups(9001, [12, 13]);
    await client.detachSecurityGroup(9001, 12);
    await client.attachAlert(9001, 301);
    await client.detachAlert(9001, 3301);

    expect(
      calls.map((call) => {
        const options = call.options as {
          body?: unknown;
          method: string;
          path: string;
        };
        return [options.method, options.path, options.body];
      })
    ).toEqual([
      ['POST', '/gateway/', { name: 'web' }],
      ['PUT', LB, { name: 'shop' }],
      ['PUT', `${LB}resize/`, { ha: false }],
      ['DELETE', LB, undefined],
      ['POST', `${LB}target-groups/`, { name: 'p' }],
      ['PUT', `${LB}target-groups/7001/`, { port: 81 }],
      ['DELETE', `${LB}target-groups/7001/`, undefined],
      ['POST', `${LB}rules/`, { route_name: 'r' }],
      ['PUT', `${LB}rules/8001/`, { route_name: 's' }],
      ['DELETE', `${LB}rules/8001/`, undefined],
      ['POST', `${LB}custom-domain/`, { domain: 'api.example.com' }],
      ['DELETE', `${LB}custom-domain/`, undefined],
      ['POST', '/gateway/certificates/', { name: 'c' }],
      ['DELETE', '/gateway/certificates/41/', undefined],
      ['POST', `${LB}security-groups/`, { security_groups_ids: [12, 13] }],
      ['DELETE', `${LB}security-groups/12/`, undefined],
      ['POST', `${LB}alerts/`, { alert_id: 301 }],
      ['DELETE', `${LB}alerts/3301/`, undefined]
    ]);
  });

  it('answers null for no custom domain', async () => {
    const { transport } = createStubTransport(null);
    await expect(
      new TirLoadBalancerApiClient(transport).getDomain(9001)
    ).resolves.toBeNull();
  });

  it('unwraps a log envelope or takes the reply as it is', async () => {
    let seen: {
      parseResponse?: (payload: unknown) => unknown;
      query?: unknown;
    } = {};
    const transport = {
      request: vi.fn((options: typeof seen) => {
        seen = options;
        return Promise.resolve(
          options.parseResponse?.({ code: 200, data: 'x' })
        );
      })
    } as unknown as ApiTransport;

    await expect(
      new TirLoadBalancerApiClient(transport).getLogs(9001, {
        last_n_lines: '5'
      })
    ).resolves.toBe('x');
    expect(seen.query).toEqual({ last_n_lines: '5' });
    expect(seen.parseResponse?.({ logs: ['a'] })).toEqual({ logs: ['a'] });
    expect(seen.parseResponse?.(['a'])).toEqual(['a']);
    // A bare "Success" ack carries no logs: take its (absent) data, not the
    // envelope, so the status word is never printed as a log line.
    expect(
      seen.parseResponse?.({ code: 200, status: 'Success' })
    ).toBeUndefined();
    expect(
      seen.parseResponse?.({ status: 'Success', data: ['GET /api 200'] })
    ).toEqual(['GET /api 200']);
  });

  it('makes upstream failures retryable on reads and uncertain on writes', async () => {
    const failing = {
      get: vi.fn(() =>
        Promise.reject(
          apiError(412, 'Monitoring data not available at this moment!')
        )
      ),
      request: vi.fn(() =>
        Promise.reject(
          apiError(412, 'Monitoring data not available at this moment!')
        )
      )
    } as unknown as ApiTransport;
    const client = new TirLoadBalancerApiClient(failing);

    const read = await client
      .getMetric(9001, 'error_rate', '1h')
      .catch((error: unknown) => error as AppError);
    expect(read).toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });

    const write = await client
      .updateLoadBalancer(9001, {})
      .catch((error: unknown) => error as AppError);
    expect(write).toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });

    const forbidden = {
      get: vi.fn(() =>
        Promise.reject(
          apiError(403, 'Monitoring data not available at this moment!', {
            code: 'TIR_FORBIDDEN'
          })
        )
      )
    } as unknown as ApiTransport;
    const kept = await new TirLoadBalancerApiClient(forbidden)
      .getMetric(9001, 'error_rate', '1h')
      .catch((error: unknown) => error as AppError);
    expect(kept).toMatchObject({ code: 'TIR_FORBIDDEN', exitCode: 1 });

    const logs = {
      request: vi.fn(() => Promise.reject(apiError(400, 'cluster said no')))
    } as unknown as ApiTransport;
    const logError = await new TirLoadBalancerApiClient(logs)
      .getLogs(9001, {})
      .catch((error: unknown) => error as AppError);
    expect(logError).toMatchObject({ code: 'API_REQUEST_FAILED', exitCode: 5 });
  });
});

describe('load balancer error mapping', () => {
  const context = { id: 9001, location: 'Delhi', projectId: '91011' };

  it('passes through what it does not own', () => {
    const plain = new Error('boom');
    expect(explainError(plain, context)).toBe(plain);
    const forbidden = apiError(403, 'nope', { code: 'TIR_FORBIDDEN' });
    expect(explainError(forbidden, context)).toBe(forbidden);
    const retryable = apiError(502, 'Bad Gateway', { exitCode: 5 });
    expect(explainError(retryable, context)).toBe(retryable);
    const unknown = apiError(400, 'Something else went wrong.');
    expect(explainError(unknown, context)).toBe(unknown);
  });

  it('replaces a sentence that names an internal part', () => {
    const error = explainError(
      apiError(400, 'push failed for gateway-9001'),
      context
    ) as AppError;
    expect(error.message).toBe('The load balancer API refused the request.');
    expect(error.details).toEqual(['HTTP status: 400']);
  });

  it('replaces machinery words and a raw upstream status', () => {
    for (const text of [
      'Upstream returned non-200 creating LB routes',
      'Failed to start the provision workflow.',
      'Failed to resolve router pods'
    ]) {
      const error = explainError(apiError(400, text), context) as AppError;
      expect(error.message, text).toBe(
        'The load balancer API refused the request.'
      );
    }
  });

  it('names every known refusal', () => {
    const cases: [number, string, string][] = [
      [404, 'Gateway not found', 'TIR_NOT_FOUND'],
      [404, 'Certificate not found in this project.', 'TIR_NOT_FOUND'],
      [400, "Certificate '7' was not found in this project.", 'TIR_NOT_FOUND'],
      [
        400,
        'GATEWAY_RULE with the same name already exists in the Project.',
        'TIR_LOAD_BALANCER_NAME_TAKEN'
      ],
      [
        400,
        'The selected plan is not available for load balancers in this region.',
        'TIR_LOAD_BALANCER_PLAN_NOT_OFFERED'
      ],
      [
        400,
        'Choose what happens when the committed term ends (committed_instance_policy).',
        'TIR_LOAD_BALANCER_INVALID'
      ],
      [
        400,
        "Target group '7009' was not found (or is not active) on this load balancer.",
        'TIR_NOT_FOUND'
      ],
      [
        400,
        'All target groups in one rule must use the same protocol (HTTP, HTTPS or gRPC).',
        'TIR_LOAD_BALANCER_PROTOCOL_MIX'
      ],
      [
        400,
        'Alert is already attached to this load balancer.',
        'TIR_LOAD_BALANCER_ALERT_MISMATCH'
      ],
      [
        400,
        "The chosen certificate does not cover 'api.example.com'.",
        'TIR_LOAD_BALANCER_INVALID'
      ],
      [
        400,
        'No custom domain is configured on this load balancer.',
        'TIR_NOT_FOUND'
      ],
      [400, "'bad' is not a valid domain name.", 'TIR_LOAD_BALANCER_INVALID']
    ];
    for (const [status, text, code] of cases) {
      const error = explainError(apiError(status, text), context) as AppError;
      expect(error.code, text).toBe(code);
      expect(`${error.message} ${error.details.join(' ')}`, text).not.toMatch(
        /\bgateway\b|target group|TARGET_GROUP|GATEWAY/i
      );
    }
    const backendGroup = explainError(
      apiError(
        400,
        "Target group '7009' was not found (or is not active) on this load balancer."
      ),
      context
    ) as AppError;
    expect(backendGroup.message).toBe(
      'Backend group 7009 is not on load balancer 9001.'
    );
    const planless = explainError(
      apiError(400, 'The selected plan does not fit a L7 load balancer.'),
      {}
    ) as AppError;
    expect(planless.message).toBe(
      'The plan is not a web load balancer plan in this location.'
    );
    const nowhere = explainError(
      apiError(404, 'Gateway not found'),
      {}
    ) as AppError;
    expect(nowhere.message).toBe(
      'Load balancer <loadBalancerId> was not found.'
    );
  });
});

describe('VM references for load balancer targets', () => {
  it('reads one VM and lists every VM with its slug', async () => {
    const listNotebooks = vi.fn(() =>
      Promise.resolve([
        { id: 502, kind: 'vm', name: 'web-2', status: 'Stopped' }
      ])
    );
    const client = {
      getNotebook: vi.fn(() =>
        Promise.resolve({
          id: 501,
          kind: 'vm',
          name: 'web-1',
          slug_name: 'n-web-1-a1b2',
          status: 'Ready'
        })
      ),
      listNotebooks
    } as unknown as TirNotebookClient;

    await expect(
      getVmRef(client, { id: 501, location: 'Delhi', projectId: '91011' })
    ).resolves.toEqual({
      id: 501,
      name: 'web-1',
      slug_name: 'n-web-1-a1b2',
      status: 'ready'
    });
    await expect(listVmRefs(client)).resolves.toEqual([
      { id: 502, name: 'web-2', slug_name: null, status: 'stopped' }
    ]);
    expect(listNotebooks).toHaveBeenCalledWith('vm');
  });

  it('says a container id is not a VM', async () => {
    const client = {
      getNotebook: vi.fn(() =>
        Promise.resolve({
          id: 501,
          kind: 'notebook',
          name: 'nb',
          status: 'Running'
        })
      )
    } as unknown as TirNotebookClient;
    await expect(
      getVmRef(client, { id: 501, location: 'Delhi', projectId: '91011' })
    ).rejects.toMatchObject({ code: 'TIR_IS_CONTAINER' });
  });
});
