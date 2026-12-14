import { AppError } from '../../../../src/core/errors.js';
import { VPC, createHarness, failureOf } from './harness.js';

describe('tir vpc', () => {
  it('lists and gets the list-row fields only, never the owner', async () => {
    const harness = await createHarness();

    expect(await harness.run(['list'])).toMatchObject({
      action: 'list',
      items: [
        {
          attached_resources: 0,
          cidr: '172.16.0.0/24',
          id: 12,
          name: 'backend',
          status: 'active'
        }
      ]
    });
    const got = await harness.run(['get', '12']);
    expect(got).toMatchObject({ action: 'get', item: { id: 12 } });
    expect(JSON.stringify(got)).not.toContain('subnets');
    expect(JSON.stringify(got)).not.toContain('someone@example.com');
  });

  it('refuses a bad CIDR locally, before any call', async () => {
    const harness = await createHarness();

    await expect(
      harness.run(['create', '--name', 'backend', '--cidr', '10.0.0.0/8'])
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(harness.vpc.validateCidr).not.toHaveBeenCalled();
    expect(harness.vpc.createVpc).not.toHaveBeenCalled();
  });

  it('stops on a refused CIDR and shows the free ranges', async () => {
    const harness = await createHarness({
      vpc: {
        validateCidr: vi.fn(() =>
          Promise.resolve({
            error: 'CIDR 172.16.0.0/24 is not available.',
            is_valid: false
          })
        )
      }
    });

    const error = await failureOf(
      harness.run(['create', '--name', 'backend', '--cidr', '172.16.0.0/24'])
    );

    expect(error).toMatchObject({
      code: 'TIR_VPC_CIDR_UNAVAILABLE',
      exitCode: 1
    });
    expect(JSON.stringify(error)).toContain('172.16.0.0-172.16.255.255');
    expect(harness.vpc.createVpc).not.toHaveBeenCalled();
  });

  it('creates and waits until the VPC is active', async () => {
    let reads = 0;
    const harness = await createHarness({
      vpc: {
        getVpc: vi.fn(() => {
          reads += 1;
          return Promise.resolve({
            ...VPC,
            status: reads === 1 ? 'Creating' : 'Active'
          });
        })
      }
    });

    const result = await harness.run([
      'create',
      '--name',
      'backend',
      '--cidr',
      '172.16.0.0/24',
      '--wait'
    ]);

    expect(harness.vpc.createVpc).toHaveBeenCalledWith({
      cidr: '172.16.0.0/24',
      name: 'backend'
    });
    expect(result).toMatchObject({
      action: 'create',
      items: [{ status: 'active' }],
      waited: true
    });
    expect(harness.stderr.buffer).toContain('VPC 12: creating');
  });

  it('refuses to delete a VPC that still has resources', async () => {
    const harness = await createHarness({
      vpc: {
        getVpc: vi.fn(() => Promise.resolve({ ...VPC, attached_resources: 2 }))
      }
    });

    await expect(
      harness.run(['delete', '12', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_VPC_IN_USE', exitCode: 1 });
    expect(harness.vpc.deleteVpc).not.toHaveBeenCalled();
  });

  it('asks before deleting, and forced delete maps a raced 412', async () => {
    const harness = await createHarness({
      vpc: {
        deleteVpc: vi.fn(() =>
          Promise.reject(
            new AppError('Precondition Failed', {
              apiErrors: 'Detach all resources before deleting this VPC.',
              code: 'API_REQUEST_FAILED',
              exitCode: 1,
              httpStatus: 412
            })
          )
        )
      }
    });

    await expect(harness.run(['delete', '12'])).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      exitCode: 2
    });
    expect(harness.vpc.deleteVpc).not.toHaveBeenCalled();

    await expect(
      harness.run(['delete', '12', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_VPC_IN_USE', exitCode: 1 });
  });

  it('does not write when the name is unchanged', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['update', '12', '--name', 'backend'])
    ).toMatchObject({
      action: 'update',
      changed: false
    });
    expect(harness.vpc.updateVpc).not.toHaveBeenCalled();
  });
});

describe('tir vpc delete in a terminal', () => {
  it('asks for the VPC name and cancels when it is not typed', async () => {
    const harness = await createHarness({ interactive: true });

    const output = await harness.run(['delete', '12'], { json: false });

    expect(output).toContain('cancelled');
    expect(harness.vpc.deleteVpc).not.toHaveBeenCalled();
  });
});
