import { TirAlertApiClient } from '../../../../src/tir/alert/client.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

describe('TirAlertApiClient', () => {
  it('uses the alert and group routes', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirAlertApiClient(transport);

    await client.listAlerts();
    await client.listAlerts('vm');
    await client.getAlert(14);
    await client.deleteAlert(14);
    await client.updateAlert(14, { name: 'rule' });
    await client.listGroups();
    await client.getGroup(3);
    await client.updateGroup(3, { name: 'oncall' });
    await client.listProjectMembers('91011');

    expect(calls).toEqual([
      { method: 'GET', options: {}, path: '/alerts/' },
      {
        method: 'GET',
        options: { query: { service: 'vm' } },
        path: '/alerts/'
      },
      { method: 'GET', options: undefined, path: '/alerts/14/' },
      { method: 'DELETE', options: undefined, path: '/alerts/14/' },
      {
        method: 'REQUEST',
        options: { body: { name: 'rule' }, method: 'PUT', path: '/alerts/14/' }
      },
      { method: 'GET', options: undefined, path: '/alerts/monitoring-groups/' },
      {
        method: 'GET',
        options: undefined,
        path: '/alerts/monitoring-groups/3/'
      },
      {
        method: 'REQUEST',
        options: {
          body: { name: 'oncall' },
          method: 'PUT',
          path: '/alerts/monitoring-groups/3/'
        }
      },
      { method: 'GET', options: undefined, path: '/projects/91011/members/' }
    ]);
  });
});
