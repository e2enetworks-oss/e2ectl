import { AppError } from '../../../../src/core/errors.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { TirVpcService } from '../../../../src/tir/vpc/service.js';
import type { TirVpcClient } from '../../../../src/tir/vpc/index.js';
import { createTestConfigPath } from '../../../helpers/runtime.js';
import { VPC, createHarness, failureOf } from './harness.js';

describe('tir vpc create extras', () => {
  it('creates without waiting', async () => {
    const harness = await createHarness();
    expect(
      await harness.run([
        'create',
        '--name',
        'backend',
        '--cidr',
        '172.16.0.0/24'
      ])
    ).toMatchObject({ action: 'create', waited: false });
    expect(harness.stderr.buffer).not.toContain('VPC 12:');
  });

  it('refuses bad names and CIDRs before any call', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['create', '--name', '1bad', '--cidr', '172.16.0.0/24'])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      harness.run(['create', '--name', 'default', '--cidr', '172.16.0.0/24'])
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      harness.run([
        'create',
        '--name',
        'a'.repeat(51),
        '--cidr',
        '172.16.0.0/24'
      ])
    ).rejects.toMatchObject({ code: 'USAGE' });

    for (const cidr of ['nope', '999.0.0.0/24', '172.16.0.1/24']) {
      await expect(
        harness.run(['create', '--name', 'backend', '--cidr', cidr])
      ).rejects.toMatchObject({ code: 'USAGE' });
    }
    expect(harness.vpc.validateCidr).not.toHaveBeenCalled();
  });

  it('falls back to the default CIDR message with no free ranges', async () => {
    const harness = await createHarness({
      vpc: {
        getCidrAvailability: vi.fn(() => Promise.reject(new Error('down'))),
        validateCidr: vi.fn(() => Promise.resolve({ is_valid: false }))
      }
    });
    const error = await failureOf(
      harness.run(['create', '--name', 'backend', '--cidr', '172.16.0.0/24'])
    );
    expect(error).toMatchObject({ code: 'TIR_VPC_CIDR_UNAVAILABLE' });
    expect((error as Error).message).toContain('is not available. Choose');
    expect(JSON.stringify(error)).not.toContain('Free ranges');
  });

  it('drops the Free ranges line when there are none', async () => {
    const harness = await createHarness({
      vpc: {
        getCidrAvailability: vi.fn(() => Promise.resolve({ ranges: [] })),
        validateCidr: vi.fn(() =>
          Promise.resolve({ error: 'CIDR is taken', is_valid: false })
        )
      }
    });
    const error = await failureOf(
      harness.run(['create', '--name', 'backend', '--cidr', '172.16.0.0/24'])
    );
    expect((error as Error).message).toContain('CIDR is taken');
    expect(JSON.stringify(error)).not.toContain('Free ranges');
  });

  it('waits for a VPC and times out', async () => {
    const harness = await createHarness({
      vpc: {
        getVpc: vi.fn(() => Promise.resolve({ ...VPC, status: 'Creating' }))
      }
    });
    await expect(
      harness.run([
        'create',
        '--name',
        'backend',
        '--cidr',
        '172.16.0.0/24',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    ).rejects.toMatchObject({ code: 'TIR_WAIT_TIMEOUT' });
  });

  it('passes a non-API create error through', async () => {
    const harness = await createHarness({
      vpc: { createVpc: vi.fn(() => Promise.reject(new Error('boom'))) }
    });
    await expect(
      harness.run(['create', '--name', 'backend', '--cidr', '172.16.0.0/24'])
    ).rejects.toThrow('boom');
  });

  it('keeps a create with an unknown result uncertain, whatever its text', async () => {
    const harness = await createHarness({
      vpc: {
        createVpc: vi.fn(() =>
          Promise.reject(
            new AppError('failed', {
              apiErrors: 'VPC with this name already exists',
              code: 'TIR_WRITE_UNCERTAIN',
              httpStatus: 500
            })
          )
        )
      }
    });
    await expect(
      harness.run(['create', '--name', 'backend', '--cidr', '172.16.0.0/24'])
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
  });

  it('says a project is not ready for a VPC', async () => {
    const harness = await createHarness({
      vpc: {
        createVpc: vi.fn(() =>
          Promise.reject(
            new AppError('TIR refused the request.', {
              apiErrors:
                'This project has no namespace yet, so a VPC cannot be created in it.',
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      }
    });
    await expect(
      harness.run(['create', '--name', 'backend', '--cidr', '172.16.0.0/24'])
    ).rejects.toMatchObject({
      code: 'TIR_VPC_PROJECT_NOT_READY',
      message: 'This project is not ready for a VPC yet.'
    });
  });

  it('maps the create region, limit, name and CIDR errors', async () => {
    const cases: [string, number, string][] = [
      ['TIR_VPC_REGION', 400, 'VPC is not available in this region'],
      [
        'TIR_VPC_REGION',
        400,
        'VPC networking is not available in this location'
      ],
      ['TIR_VPC_LIMIT', 400, 'maximum number of VPCs reached'],
      ['TIR_VPC_NAME_TAKEN', 400, 'VPC with this name already exists'],
      ['TIR_VPC_CIDR_UNAVAILABLE', 400, 'CIDR overlaps VPC in this project']
    ];
    for (const [code, status, text] of cases) {
      const harness = await createHarness({
        vpc: {
          createVpc: vi.fn(() =>
            Promise.reject(
              new AppError('Bad Request', {
                apiErrors: text,
                code: 'API_REQUEST_FAILED',
                httpStatus: status
              })
            )
          )
        }
      });
      await expect(
        harness.run(['create', '--name', 'backend', '--cidr', '172.16.0.0/24'])
      ).rejects.toMatchObject({ code });
    }
  });
});

describe('tir vpc read and delete extras', () => {
  it('prints the human list without --json', async () => {
    const harness = await createHarness();
    const output = await harness.run(['list'], { json: false });
    expect(output).toContain('backend');
    expect(output).toContain('172.16.0.0/24');
  });

  it('gets a VPC with no subnets and lists null free IPs', async () => {
    const noSubnets = await createHarness({
      vpc: { getVpc: vi.fn(() => Promise.resolve({ ...VPC, subnets: null })) }
    });
    expect(await noSubnets.run(['get', '12'])).toMatchObject({
      action: 'get',
      item: { id: 12 }
    });

    const noIps = await createHarness({
      vpc: {
        listVpcs: vi.fn(() =>
          Promise.resolve([
            { ...VPC, available_ips: null, assignable_ips: null }
          ])
        )
      }
    });
    expect(await noIps.run(['list'])).toMatchObject({
      items: [{ available_ips: null, assignable_ips: null, id: 12 }]
    });
  });

  it('renames a VPC and re-reads it', async () => {
    const harness = await createHarness();
    expect(
      await harness.run(['update', '12', '--name', 'renamed'])
    ).toMatchObject({ action: 'update', changed: true, vpc_id: 12 });
    expect(harness.vpc.updateVpc).toHaveBeenCalledWith(12, { name: 'renamed' });
  });

  it('rethrows a non-404 get failure', async () => {
    const harness = await createHarness({
      vpc: {
        getVpc: vi.fn(() =>
          Promise.reject(
            new AppError('Server Error', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 500
            })
          )
        )
      }
    });
    await expect(harness.run(['get', '12'])).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED'
    });
  });

  it('reports a missing VPC', async () => {
    const harness = await createHarness({
      vpc: {
        getVpc: vi.fn(() =>
          Promise.reject(
            new AppError('Not Found', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 404
            })
          )
        )
      }
    });
    await expect(harness.run(['get', '12'])).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
  });

  it('passes a non-API delete error through and maps a 404', async () => {
    const generic = await createHarness({
      vpc: { deleteVpc: vi.fn(() => Promise.reject(new Error('boom'))) }
    });
    await expect(generic.run(['delete', '12', '--force'])).rejects.toThrow(
      'boom'
    );

    const missing = await createHarness({
      vpc: {
        deleteVpc: vi.fn(() =>
          Promise.reject(
            new AppError('Not Found', {
              code: 'API_REQUEST_FAILED',
              httpStatus: 404
            })
          )
        )
      }
    });
    await expect(
      missing.run(['delete', '12', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('leaves an unrelated 412 alone', async () => {
    const harness = await createHarness({
      vpc: {
        deleteVpc: vi.fn(() =>
          Promise.reject(
            new AppError('Precondition Failed', {
              apiErrors: 'Something else went wrong',
              code: 'API_REQUEST_FAILED',
              httpStatus: 412
            })
          )
        )
      }
    });
    await expect(
      harness.run(['delete', '12', '--force'])
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });
});

describe('tir vpc direct service', () => {
  async function serviceWith(
    client: TirVpcClient,
    typed = ''
  ): Promise<TirVpcService> {
    const store = new ConfigStore({
      configPath: createTestConfigPath('tir-vpc-direct')
    });
    await store.upsertProfile('default', {
      api_key: 'key',
      auth_token: 'token',
      tir: { account_id: '1234', location: 'Delhi', project_id: '91011' }
    });
    return new TirVpcService({
      confirm: () => Promise.resolve(true),
      createTirVpcClient: () => client,
      isInteractive: true,
      progress: () => undefined,
      prompt: () => Promise.resolve(typed),
      store
    });
  }

  it('deletes once the VPC name is typed', async () => {
    const deleteVpc = vi.fn(() => Promise.resolve());
    const client = {
      deleteVpc,
      getVpc: vi.fn(() => Promise.resolve(VPC))
    } as unknown as TirVpcClient;
    const service = await serviceWith(client, 'backend');

    expect(await service.delete('12', { force: false })).toMatchObject({
      cancelled: false,
      vpc_id: 12
    });
    expect(deleteVpc).toHaveBeenCalledWith(12);
  });

  it('cancels a delete when a wrong name is typed', async () => {
    const client = {
      deleteVpc: vi.fn(() => Promise.resolve()),
      getVpc: vi.fn(() => Promise.resolve(VPC))
    } as unknown as TirVpcClient;
    const service = await serviceWith(client, 'backen');
    const options = {
      account: undefined,
      force: false,
      location: undefined,
      project: undefined
    } as never;

    expect(await service.delete('12', options)).toMatchObject({
      action: 'delete',
      cancelled: true,
      vpc_id: 12
    });
    expect(
      (client.deleteVpc as unknown as { mock: { calls: unknown[] } }).mock.calls
    ).toHaveLength(0);
  });

  it('uses a valid environment poll interval and the default otherwise', async () => {
    const client = {
      createVpc: vi.fn(() => Promise.resolve({ ...VPC, status: 'Creating' })),
      getCidrAvailability: vi.fn(() => Promise.resolve({})),
      getVpc: vi.fn(() => Promise.resolve({ ...VPC, status: 'Creating' })),
      validateCidr: vi.fn(() => Promise.resolve({ is_valid: true }))
    } as unknown as TirVpcClient;
    const service = await serviceWith(client);
    const options = {
      cidr: '172.16.0.0/24',
      location: undefined,
      name: 'backend',
      account: undefined,
      project: undefined,
      wait: true,
      waitTimeout: '1s'
    } as never;

    process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = '1500';
    await expect(service.create(options)).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT'
    });

    process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS = '0';
    await expect(service.create(options)).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT'
    });
    delete process.env.E2ECTL_TEST_TIR_POLL_INTERVAL_MS;
  });
});
