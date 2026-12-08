import { TirVpcApiClient } from '../../../../src/tir/vpc/client.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

describe('TirVpcApiClient', () => {
  it('uses the vpc, cidr and attach routes', async () => {
    const { calls, transport } = createStubTransport({
      available_cidrs: [],
      cidr: '10.0.0.0/24',
      id: 7,
      name: 'prod',
      status: 'Active',
      subnets: []
    });
    const client = new TirVpcApiClient(transport);

    await client.listVpcs();
    await client.getVpc(7);
    await client.createVpc({ cidr: '10.0.0.0/24', name: 'prod' });
    await client.updateVpc(7, { name: 'renamed' });
    await client.validateCidr('10.0.0.0/24');
    await client.getCidrAvailability();
    await client.attachResource(7, { resource_id: 11, subnet_id: 3 });
    await client.detachResource(7, { resource_id: 11, subnet_id: 3 });
    await client.deleteVpc(7);

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/vpc/' },
      { method: 'GET', options: undefined, path: '/vpc/7/' },
      {
        method: 'POST',
        options: { body: { cidr: '10.0.0.0/24', name: 'prod' } },
        path: '/vpc/'
      },
      {
        method: 'REQUEST',
        options: { body: { name: 'renamed' }, method: 'PUT', path: '/vpc/7/' }
      },
      {
        method: 'GET',
        options: { query: { cidr: '10.0.0.0/24' } },
        path: '/vpc/cidr/validate/'
      },
      { method: 'GET', options: undefined, path: '/vpc/cidr/available/' },
      {
        method: 'POST',
        options: { body: { resource_id: 11, subnet_id: 3 } },
        path: '/vpc/7/attach/'
      },
      {
        method: 'POST',
        options: { body: { resource_id: 11, subnet_id: 3 } },
        path: '/vpc/7/detach/'
      },
      { method: 'DELETE', options: undefined, path: '/vpc/7/' }
    ]);
  });

  it('unwraps the response envelope for reads and writes', async () => {
    const payload = {
      available_cidrs: ['10.0.0.0/24'],
      cidr: '10.0.0.0/24',
      id: 7,
      name: 'prod',
      status: 'Active',
      subnets: []
    };
    const { transport } = createStubTransport(payload);
    const client = new TirVpcApiClient(transport);

    await expect(client.listVpcs()).resolves.toEqual(payload);
    await expect(client.getVpc(7)).resolves.toEqual(payload);
    await expect(
      client.createVpc({ cidr: '10.0.0.0/24', name: 'prod' })
    ).resolves.toEqual(payload);
    await expect(client.updateVpc(7, { name: 'prod' })).resolves.toEqual(
      payload
    );
    await expect(client.validateCidr('10.0.0.0/24')).resolves.toEqual(payload);
    await expect(client.getCidrAvailability()).resolves.toEqual(payload);
  });
});
