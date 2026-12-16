import {
  NOTEBOOK,
  VPC_IP,
  createHarness,
  failureOf,
  readsOf
} from './harness.js';

const ID = String(NOTEBOOK.id);
const ATTACHED = { vpc_ips: [{ id: 812, ip_address: '10.20.0.5' }] };

function vpcIpReads(...statuses: (string | null)[]): ReturnType<typeof vi.fn> {
  const queue = [...statuses];
  return vi.fn(() => {
    const status = queue.length > 1 ? queue.shift() : queue[0];
    return Promise.resolve(
      status === null ? [] : [{ ...VPC_IP, connection_status: status }]
    );
  });
}

describe('tir container vpc-ip attach', () => {
  it('checks the id, attaches it and reports the connection status', async () => {
    const harness = await createHarness();
    harness.reservedIps.listVpcIps = vpcIpReads('Idle', 'Connecting');
    const result = await harness.run([
      'vpc-ip',
      'attach',
      ID,
      '--vpc-ip-id',
      '812'
    ]);

    expect(harness.notebooks.attachVpcIp).toHaveBeenCalledWith(
      NOTEBOOK.id,
      812
    );
    expect(result).toEqual({
      action: 'vpc-ip-attach',
      connection_status: 'connecting',
      container_id: NOTEBOOK.id,
      done_ids: [812],
      vpc_ip_ids: [812],
      waited: false
    });
  });

  it('waits until the VPC IP is connected', async () => {
    const harness = await createHarness({ interactive: true });
    harness.reservedIps.listVpcIps = vpcIpReads(
      'Idle',
      'Connecting',
      'Connected'
    );
    const output = await harness.run(
      ['vpc-ip', 'attach', ID, '--vpc-ip-id', '812', '--wait'],
      { json: false }
    );
    expect(output).toBe(
      `Attached VPC IP 812 to container ${ID}. Connection: connected.\n`
    );
  });

  it('only waits when the VPC IP is already on the container', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(ATTACHED) }
    });
    harness.reservedIps.listVpcIps = vpcIpReads('Connected');
    const result = await harness.run([
      'vpc-ip',
      'attach',
      ID,
      '--vpc-ip-id',
      '812',
      '--wait'
    ]);
    expect(harness.notebooks.attachVpcIp).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      connection_status: 'connected',
      waited: true
    });
  });

  it('refuses an id that is not a VPC IP of the project and lists those there are', async () => {
    const harness = await createHarness();
    await expect(
      harness.run(['vpc-ip', 'attach', ID, '--vpc-ip-id', '31'])
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      suggestion: 'VPC IPs here: 812 (10.20.0.5, Available).'
    });
    expect(harness.notebooks.attachVpcIp).not.toHaveBeenCalled();
  });

  it('says where to reserve one when the project has none', async () => {
    const harness = await createHarness();
    harness.reservedIps.listVpcIps = vi.fn(() => Promise.resolve([]));
    const error = await failureOf(
      harness.run(['vpc-ip', 'attach', ID, '--vpc-ip-id', '812'])
    );
    expect((error as { suggestion: string }).suggestion).toContain(
      'e2ectl tir vpc-ip create'
    );
  });

  it('fails when the connection fails', async () => {
    const harness = await createHarness();
    harness.reservedIps.listVpcIps = vpcIpReads(
      'Idle',
      'Connecting',
      'Connection Failed'
    );
    const error = await failureOf(
      harness.run(['vpc-ip', 'attach', ID, '--vpc-ip-id', '812', '--wait'])
    );
    expect(error).toMatchObject({
      code: 'TIR_CONTAINER_VPC_IP_FAILED',
      doneIds: [812]
    });
  });

  it('fails when the VPC IP disappears while connecting', async () => {
    const harness = await createHarness();
    harness.reservedIps.listVpcIps = vpcIpReads('Idle', null);
    await expect(
      harness.run(['vpc-ip', 'attach', ID, '--vpc-ip-id', '812', '--wait'])
    ).rejects.toMatchObject({ code: 'TIR_CONTAINER_VPC_IP_FAILED' });
  });

  it('times out with a way to keep waiting', async () => {
    const harness = await createHarness({ pollIntervalMs: 400 });
    harness.reservedIps.listVpcIps = vpcIpReads('Idle', 'Connecting');
    const error = await failureOf(
      harness.run([
        'vpc-ip',
        'attach',
        ID,
        '--vpc-ip-id',
        '812',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    );
    expect(error).toMatchObject({ code: 'TIR_WAIT_TIMEOUT', doneIds: [812] });
  });

  it('reports no status when the list has none', async () => {
    const harness = await createHarness();
    harness.reservedIps.listVpcIps = vpcIpReads('Idle', null);
    const output = await harness.run(
      ['vpc-ip', 'attach', ID, '--vpc-ip-id', '812'],
      { json: false }
    );
    expect(output).toBe(`Attached VPC IP 812 to container ${ID}.\n`);
  });
});

describe('tir container vpc-ip detach', () => {
  it('asks, then detaches an attached VPC IP', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf(ATTACHED) }
    });
    const output = await harness.run(
      ['vpc-ip', 'detach', ID, '--vpc-ip-id', '812'],
      { json: false }
    );
    expect(harness.confirm).toHaveBeenCalledWith(
      `Detach VPC IP 812 (10.20.0.5) from container ${ID}? The container loses its connection to the VPC; the IP stays reserved.`
    );
    expect(harness.notebooks.detachVpcIp).toHaveBeenCalledWith(
      NOTEBOOK.id,
      812
    );
    expect(output).toBe(`Detached VPC IP 812 from container ${ID}.\n`);
  });

  it('detaches with --force under --json', async () => {
    const harness = await createHarness({
      notebooks: { getNotebook: readsOf(ATTACHED) }
    });
    const result = await harness.run([
      'vpc-ip',
      'detach',
      ID,
      '--vpc-ip-id',
      '812',
      '--force'
    ]);
    expect(result).toEqual({
      action: 'vpc-ip-detach',
      cancelled: false,
      container_id: NOTEBOOK.id,
      done_ids: [812],
      vpc_ip_ids: [812]
    });
  });

  it('cancels a detach', async () => {
    const harness = await createHarness({
      interactive: true,
      notebooks: { getNotebook: readsOf(ATTACHED) }
    });
    harness.confirm.mockResolvedValue(false);
    const output = await harness.run(
      ['vpc-ip', 'detach', ID, '--vpc-ip-id', '812'],
      { json: false }
    );
    expect(output).toBe('Cancelled; nothing changed.\n');
    expect(harness.notebooks.detachVpcIp).not.toHaveBeenCalled();
  });

  it('refuses a VPC IP the container does not have', async () => {
    const harness = await createHarness();
    await expect(
      harness.run(['vpc-ip', 'detach', ID, '--vpc-ip-id', '812', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_VPC_IP_NOT_ATTACHED' });
    expect(harness.notebooks.detachVpcIp).not.toHaveBeenCalled();
  });
});
