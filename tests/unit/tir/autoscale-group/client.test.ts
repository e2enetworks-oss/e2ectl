import { createRuntime } from '../../../../src/app/runtime.js';
import { AppError } from '../../../../src/core/errors.js';
import type { ApiTransport } from '../../../../src/http/index.js';
import {
  AUTOSCALE_GROUP_UPSTREAM_PATTERNS,
  TirAutoscaleGroupApiClient
} from '../../../../src/tir/autoscale-group/index.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

const GROUPS = '/notebooks/autoscale-groups/';

describe('TirAutoscaleGroupApiClient', () => {
  it('reads with GET and the right query', async () => {
    const { calls, transport } = createStubTransport({ results: [] });
    const client = new TirAutoscaleGroupApiClient(transport);

    await client.listGroups({ search: 'web', status: 'Running' });
    await client.getGroup(501);
    await client.listNodes(501, false);
    await client.listNodes(501, true);
    await client.getMonitoring(501, '24h', 'web-0');
    await client.getGroupMetrics(501, '1h');
    await client.listActivity(501, 50);
    await client.listSchedules(501);
    await client.listSecurityGroups(501);
    await client.listAlerts(501);
    await client.listLoadBalancers('web-pool-7f3a9c');

    expect(calls.map((call) => [call.path, call.options])).toEqual([
      [GROUPS, { query: { search: 'web', status: 'Running' } }],
      [`${GROUPS}501/`, { query: {} }],
      [`${GROUPS}501/nodes/`, { query: {} }],
      [`${GROUPS}501/nodes/`, { query: { terminated: '1' } }],
      [`${GROUPS}501/monitoring/`, { query: { node: 'web-0', range: '24h' } }],
      [`${GROUPS}501/group-metrics/`, { query: { range: '1h' } }],
      [`${GROUPS}501/activity/`, { query: { page: '1', page_size: '50' } }],
      [`${GROUPS}501/scheduled-policies/`, { query: {} }],
      [`${GROUPS}501/security-groups/`, { query: {} }],
      [`${GROUPS}501/alerts/`, { query: {} }],
      ['/gateway/autoscale-groups/web-pool-7f3a9c/attachments/', { query: {} }]
    ]);
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });

  it('reads the whole activity feed without paging', async () => {
    const { calls, transport } = createStubTransport([
      { id: 1, kind: 'audit_log' }
    ]);
    const client = new TirAutoscaleGroupApiClient(transport);

    await expect(client.listActivity(501, undefined)).resolves.toEqual({
      next: null,
      rows: [{ id: 1, kind: 'audit_log' }]
    });
    expect(calls[0]?.options).toEqual({ query: {} });
  });

  it('unwraps a paged activity reply and keeps next', async () => {
    const { transport } = createStubTransport({
      count: 120,
      next: 2,
      results: [{ id: 1, kind: 'audit_log' }]
    });
    const client = new TirAutoscaleGroupApiClient(transport);

    await expect(client.listActivity(501, 1)).resolves.toEqual({
      next: 2,
      rows: [{ id: 1, kind: 'audit_log' }]
    });
  });

  it('reads the SSH keys and the VPC, null on the default network', async () => {
    const keys = createStubTransport({
      ssh_keys: [{ label: 'a', ssh_key: 'k' }]
    });
    await expect(
      new TirAutoscaleGroupApiClient(keys.transport).getSshKeys(501)
    ).resolves.toEqual([{ label: 'a', ssh_key: 'k' }]);
    const empty = createStubTransport(null);
    await expect(
      new TirAutoscaleGroupApiClient(empty.transport).getSshKeys(501)
    ).resolves.toEqual([]);
    await expect(
      new TirAutoscaleGroupApiClient(empty.transport).getVpc(501)
    ).resolves.toBeNull();
    expect(empty.calls[1]?.path).toBe(`${GROUPS}501/vpc/`);
  });

  it('writes with the right method, path and body', async () => {
    const { calls, transport } = createStubTransport({ id: 501 });
    const client = new TirAutoscaleGroupApiClient(transport);

    await client.createGroup({ name: 'a' });
    await client.createGroupFromVm({ vm_id: 4102 });
    await client.updateGroup(501, { name: 'b' });
    await client.resizeGroup(501, 4);
    await client.startGroup(501);
    await client.stopGroup(501);
    await client.relaunchGroup(501);
    await client.deleteGroup(501);
    await client.updateSshKeys(501, { ssh_keys_to_add: ['k'] });
    await client.attachSecurityGroup(501, 3301);
    await client.detachSecurityGroup(501, 3301);
    await client.attachAlert(501, 61);
    await client.detachAlert(501, 77);

    expect(calls.map((call) => call.options)).toEqual([
      { body: { name: 'a' }, method: 'POST', path: GROUPS },
      { body: { vm_id: 4102 }, method: 'POST', path: `${GROUPS}from-vm/` },
      { body: { name: 'b' }, method: 'PUT', path: `${GROUPS}501/` },
      { body: { cardinality: 4 }, method: 'PUT', path: `${GROUPS}501/resize/` },
      { body: {}, method: 'POST', path: `${GROUPS}501/start/` },
      { body: {}, method: 'POST', path: `${GROUPS}501/stop/` },
      { body: {}, method: 'POST', path: `${GROUPS}501/relaunch/` },
      { method: 'DELETE', path: `${GROUPS}501/` },
      {
        body: { ssh_keys_to_add: ['k'] },
        method: 'PUT',
        path: `${GROUPS}501/ssh-keys/`
      },
      { method: 'POST', path: `${GROUPS}501/security-groups/3301/` },
      { method: 'DELETE', path: `${GROUPS}501/security-groups/3301/` },
      { body: { alert_id: 61 }, method: 'POST', path: `${GROUPS}501/alerts/` },
      { method: 'DELETE', path: `${GROUPS}501/alerts/77/` }
    ]);
  });

  it('turns an upstream 412 into exit 5 on a read and an uncertain write', async () => {
    const failure = new AppError(
      'TIR API request failed: Failed to update SSH keys on the cluster.',
      {
        apiErrors: 'Failed to update SSH keys on the cluster.',
        code: 'API_REQUEST_FAILED',
        httpStatus: 412
      }
    );
    const transport: ApiTransport = {
      delete: () => Promise.reject(failure),
      get: () => Promise.reject(failure),
      post: () => Promise.reject(failure),
      request: () => Promise.reject(failure)
    };
    const client = new TirAutoscaleGroupApiClient(transport);

    await expect(client.getGroup(501)).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: 5
    });
    await expect(
      client.updateSshKeys(501, { ssh_keys_to_add: ['k'] })
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', exitCode: 1 });
  });

  it('keeps a 403 and a 404 as they are, even with a matching text', async () => {
    for (const status of [403, 404]) {
      const failure = new AppError('Could not attach the VPC.', {
        code: status === 403 ? 'TIR_FORBIDDEN' : 'API_REQUEST_FAILED',
        httpStatus: status
      });
      const transport: ApiTransport = {
        delete: () => Promise.reject(failure),
        get: () => Promise.reject(failure),
        post: () => Promise.reject(failure),
        request: () => Promise.reject(failure)
      };
      await expect(
        new TirAutoscaleGroupApiClient(transport).getGroup(501)
      ).rejects.toBe(failure);
    }
  });

  it('names the three upstream texts', () => {
    expect(AUTOSCALE_GROUP_UPSTREAM_PATTERNS).toHaveLength(3);
  });

  it('is built by the real runtime', () => {
    const runtime = createRuntime();
    expect(
      runtime.createTirAutoscaleGroupClient({
        account_id: '1234',
        api_key: 'key',
        auth_token: 'token',
        location: 'Delhi',
        profile: 'default',
        project_id: '91011'
      })
    ).toBeInstanceOf(TirAutoscaleGroupApiClient);
  });
});
