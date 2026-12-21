import { AppError } from '../../../../src/core/errors.js';
import {
  actionsSent,
  ATTACHED_ALERT,
  CLUSTER,
  CLUSTER_VPC,
  clientMocks,
  runCli,
  VPC_IP,
  type ClientMocks
} from './fixtures.js';

const VPC = ['tir', 'training-cluster', 'vpc'];
const VPC_IPS = ['tir', 'training-cluster', 'vpc-ip'];
const ALERT = ['tir', 'training-cluster', 'alert'];
const VPC_ATTACH = [...VPC, 'attach', '501', '--vpc-id'];
const VPC_DETACH = [...VPC, 'detach', '501', '--vpc-id', '21'];
const DETACH = [...VPC_IPS, 'detach', '501', '--vpc-ip-id', '812'];

function apiError(status: number, errors: unknown): AppError {
  return new AppError('Bad Request', {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

// On no VPC and with no VPC IP, so a VPC can be attached.
function freeCluster(): ClientMocks {
  const mocks = clientMocks();
  mocks.getVpc.mockResolvedValue(null);
  mocks.listVpcIps.mockResolvedValue([]);
  return mocks;
}

describe('tir training-cluster vpc', () => {
  it('get shows the VPC in any cluster status, or that there is none', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({ ...CLUSTER, status: 'Failed' });
    const { stdout } = await runCli(['--json', ...VPC, 'get', '501'], mocks);
    expect(JSON.parse(stdout)).toEqual({
      action: 'vpc-get',
      item: {
        id: 21,
        name: 'data-vpc',
        private_ip: '10.0.1.250',
        status: 'attached',
        subnet_cidr: '10.0.1.0/24'
      },
      training_cluster_id: 501
    });
    const table = (await runCli([...VPC, 'get', '501'], mocks)).stdout;
    expect(table).toContain('10.0.1.250');
    expect(table).toContain('Attached');

    mocks.getVpc.mockResolvedValue({
      login_ip_address: null,
      status: 'Attaching',
      vpc_id: 21,
      vpc_name: 'data-vpc'
    });
    expect((await runCli([...VPC, 'get', '501'], mocks)).stdout).toContain(
      'Attaching'
    );
    expect((await runCli([...VPC, 'get', '501'], freeCluster())).stdout).toBe(
      'No VPC on training cluster 501. Attach one with `e2ectl tir training-cluster vpc attach 501 --vpc-id <id>`.\n'
    );
  });

  it('attach asks first, sends the subnet and reports the login address', async () => {
    const mocks = freeCluster();
    const asked: string[] = [];
    const cancelled = await runCli([...VPC_ATTACH, '22'], mocks, {
      asked,
      confirm: false
    });
    expect(cancelled.stdout).toBe('Cancelled; nothing changed.\n');
    expect(asked[0]).toContain('Attach VPC vpc-22 (22)');
    expect(asked[0]).toContain('disconnects open SSH sessions');
    expect(asked[0]).not.toContain('replaces');
    expect(mocks.attachVpc).not.toHaveBeenCalled();

    const { stdout } = await runCli(
      ['--json', ...VPC_ATTACH, '22', '--force'],
      mocks
    );
    expect(mocks.attachVpc).toHaveBeenCalledWith(501, {
      subnet_id: 32,
      vpc_id: 22
    });
    expect(JSON.parse(stdout)).toEqual({
      action: 'vpc-attach',
      cancelled: false,
      done_ids: [22],
      private_ip: '10.0.2.250',
      training_cluster_id: 501,
      vpc_ids: [22]
    });

    mocks.attachVpc.mockResolvedValue(null);
    const text = await runCli([...VPC_ATTACH, '23', '--force'], mocks);
    expect(mocks.attachVpc).toHaveBeenLastCalledWith(501, { vpc_id: 23 });
    expect(text.stdout).toContain('Login node address: not assigned yet.');
  });

  it('attach names the VPC it replaces, and does nothing when already on it', async () => {
    const mocks = clientMocks();
    mocks.listVpcIps.mockResolvedValue([]);
    const asked: string[] = [];
    await runCli([...VPC_ATTACH, '22'], mocks, { asked, confirm: true });
    expect(asked[0]).toContain('It replaces VPC data-vpc (21).');
    expect(mocks.attachVpc).toHaveBeenCalledTimes(1);

    const again = clientMocks();
    const { stdout } = await runCli([...VPC_ATTACH, '21'], again);
    expect(stdout).toBe(
      'Training cluster 501 is already on VPC 21; nothing changed.\n'
    );
    expect(again.attachVpc).not.toHaveBeenCalled();
  });

  it('attach refuses while a VPC IP is attached or the cluster is not Running', async () => {
    const held = clientMocks();
    held.getVpc.mockResolvedValue(null);
    await expect(
      runCli([...VPC_ATTACH, '22', '--force'], held)
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_VPC_IP_ATTACHED',
      suggestion: expect.stringContaining(
        'vpc-ip detach 501 --vpc-ip-id 812'
      ) as unknown
    });
    const failed = freeCluster();
    failed.getCluster.mockResolvedValue({ ...CLUSTER, status: 'Failed' });
    await expect(
      runCli([...VPC_ATTACH, '22', '--force'], failed)
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
    expect(held.attachVpc).not.toHaveBeenCalled();
    expect(failed.attachVpc).not.toHaveBeenCalled();
  });

  it('detach asks first, then takes the login node off the VPC', async () => {
    const mocks = clientMocks();
    const asked: string[] = [];
    await runCli(VPC_DETACH, mocks, { asked, confirm: false });
    expect(asked[0]).toContain('Detach VPC data-vpc (21)');
    expect(asked[0]).toContain('The login node restarts');
    expect(mocks.detachVpc).not.toHaveBeenCalled();

    const { stdout } = await runCli([...VPC_DETACH, '--force'], mocks);
    expect(mocks.detachVpc).toHaveBeenCalledWith(501);
    expect(stdout).toBe(
      'Detached VPC 21 from training cluster 501. The login node is restarting.\n'
    );
  });

  it('detach refuses another VPC, or one that is the only way in', async () => {
    const other = clientMocks();
    other.getVpc.mockResolvedValue({ ...CLUSTER_VPC, vpc_id: 22 });
    const only = clientMocks();
    only.getCluster.mockResolvedValue({ ...CLUSTER, ssh_public_ip: null });
    for (const [mocks, code] of [
      [other, 'TIR_TRAINING_CLUSTER_VPC_NOT_ATTACHED'],
      [freeCluster(), 'TIR_TRAINING_CLUSTER_VPC_NOT_ATTACHED'],
      [only, 'TIR_TRAINING_CLUSTER_LAST_IP']
    ] as const) {
      await expect(
        runCli([...VPC_DETACH, '--force'], mocks)
      ).rejects.toMatchObject({ code });
      expect(mocks.detachVpc).not.toHaveBeenCalled();
    }
  });
});

describe('tir training-cluster vpc-ip', () => {
  it('list shows what the console shows', async () => {
    const mocks = clientMocks();
    const { stdout } = await runCli(
      ['--json', ...VPC_IPS, 'list', '501'],
      mocks
    );
    expect(JSON.parse(stdout)).toEqual({
      action: 'vpc-ip-list',
      items: [
        {
          connection_status: 'connected',
          egress_ip: '10.20.0.9',
          id: 812,
          ip_address: '10.20.0.8',
          vpc_name: 'office-vpc'
        }
      ],
      training_cluster_id: 501
    });
    const table = (await runCli([...VPC_IPS, 'list', '501'], mocks)).stdout;
    expect(table).toContain('Connected');
    expect(table).toContain('Outbound IP');

    mocks.listVpcIps.mockResolvedValue([]);
    expect((await runCli([...VPC_IPS, 'list', '501'], mocks)).stdout).toBe(
      'No VPC IP on training cluster 501.\n'
    );
  });

  it('detach asks first, naming the address and the VPC', async () => {
    const mocks = clientMocks();
    const asked: string[] = [];
    const cancelled = await runCli(DETACH, mocks, { asked, confirm: false });
    expect(cancelled.stdout).toBe('Cancelled; nothing changed.\n');
    expect(asked[0]).toContain('10.20.0.8 (812)');
    expect(asked[0]).toContain('office-vpc');
    expect(actionsSent(mocks)).toEqual([]);

    const { stdout } = await runCli([...DETACH, '--force'], mocks);
    expect(stdout).toContain('It stays reserved');
    expect(actionsSent(mocks)).toEqual([
      { action: 'detach_vpc_ip', private_vpc_ip_id: 812 }
    ]);
  });

  it('detach refuses one not attached, still connecting, or the only address', async () => {
    const none = clientMocks();
    none.listVpcIps.mockResolvedValue([]);
    const connecting = clientMocks();
    connecting.listVpcIps.mockResolvedValue([
      { ...VPC_IP, connection_status: 'Connecting' }
    ]);
    const only = clientMocks();
    only.getCluster.mockResolvedValue({ ...CLUSTER, ssh_public_ip: null });
    for (const [mocks, code] of [
      [none, 'TIR_VPC_IP_NOT_ATTACHED'],
      [connecting, 'TIR_TRAINING_CLUSTER_BUSY'],
      [only, 'TIR_TRAINING_CLUSTER_LAST_IP']
    ] as const) {
      await expect(runCli([...DETACH, '--force'], mocks)).rejects.toMatchObject(
        { code }
      );
      expect(actionsSent(mocks)).toEqual([]);
    }

    const reserved = clientMocks();
    reserved.getCluster.mockResolvedValue({
      ...CLUSTER,
      reserve_ip: [{ id: 62, ip_address: '198.51.100.8' }],
      ssh_public_ip: null
    });
    await runCli([...DETACH, '--force'], reserved);
    expect(actionsSent(reserved)).toHaveLength(1);

    const onVpc = clientMocks();
    onVpc.getCluster.mockResolvedValue({
      ...CLUSTER,
      ssh_public_ip: null,
      tir_vpc_ip: '10.0.1.250'
    });
    await runCli([...DETACH, '--force'], onVpc);
    expect(actionsSent(onVpc)).toHaveLength(1);
    const { stdout } = await runCli(
      ['--json', 'tir', 'training-cluster', 'get', '501'],
      onVpc
    );
    expect(JSON.parse(stdout)).toMatchObject({
      item: {
        ssh: { commands: ['ssh root@10.0.1.250'], vpc_ip: '10.0.1.250' }
      }
    });
  });
});

describe('tir training-cluster alert', () => {
  it('list shows the rule and never the monitoring id', async () => {
    const mocks = clientMocks();
    const { stdout } = await runCli(['--json', ...ALERT, 'list', '501'], mocks);
    expect(JSON.parse(stdout)).toEqual({
      action: 'alert-list',
      items: [
        {
          id: 71,
          metric: 'GPU Temperature',
          name: 'gpu-hot',
          operator: '>=',
          severity: 'critical',
          threshold: 85,
          unit: 'C'
        }
      ],
      training_cluster_id: 501
    });
    const table = (await runCli([...ALERT, 'list', '501'], mocks)).stdout;
    expect(table).toContain('GPU Temperature >= 85 C');

    mocks.listAlerts.mockResolvedValue([]);
    expect((await runCli([...ALERT, 'list', '501'], mocks)).stdout).toBe(
      'No alerts attached to training cluster 501.\n'
    );
  });

  it('attach skips attached rules and reports the ones done on a failure', async () => {
    const mocks = clientMocks();
    const attach = [...ALERT, 'attach', '501', '--alert-id', '71'];
    expect((await runCli(attach, mocks)).stdout).toBe(
      'Already attached; nothing changed.\n'
    );
    expect(mocks.attachAlert).not.toHaveBeenCalled();

    const two = [...attach, '--alert-id', '72', '--alert-id', '73'];
    expect((await runCli(two, mocks)).stdout).toBe(
      'Attached alerts 72, 73 to training cluster 501.\n'
    );
    expect(mocks.attachAlert.mock.calls).toEqual([
      [501, 72],
      [501, 73]
    ]);

    mocks.attachAlert.mockResolvedValueOnce().mockRejectedValueOnce(
      apiError(400, {
        non_field_errors: ['Alert is invalid for this training cluster.']
      })
    );
    await expect(runCli(two, mocks)).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_ALERT_UNUSABLE',
      doneIds: [72]
    });
    mocks.attachAlert.mockRejectedValueOnce(
      apiError(
        412,
        'GPU metrics can only be attached to GPU training clusters.'
      )
    );
    await expect(runCli(two, mocks)).rejects.toMatchObject({
      message: 'A GPU alert can be attached only to a GPU training cluster.'
    });
  });

  it('detach asks, then sends the attachment id', async () => {
    const mocks = clientMocks();
    const detach = [...ALERT, 'detach', '501', '--alert-id'];
    const asked: string[] = [];
    const cancelled = await runCli([...detach, '71'], mocks, {
      asked,
      confirm: false
    });
    expect(cancelled.stdout).toBe('Cancelled; nothing changed.\n');
    expect(asked[0]).toContain('Detach alert gpu-hot (71)');

    expect((await runCli([...detach, '71', '--force'], mocks)).stdout).toBe(
      'Detached alert 71 from training cluster 501.\n'
    );
    expect(mocks.detachAlert.mock.calls).toEqual([[501, 9]]);

    await expect(
      runCli([...detach, '72', '--force'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    mocks.listAlerts.mockResolvedValue([
      ATTACHED_ALERT,
      { ...ATTACHED_ALERT, alert: { ...ATTACHED_ALERT.alert, id: 72 }, id: 10 }
    ]);
    mocks.detachAlert
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(apiError(412, 'Failed'));
    await expect(
      runCli([...detach, '71', '--alert-id', '72', '--force'], mocks)
    ).rejects.toMatchObject({ doneIds: [71] });
  });

  it('works only while the cluster is Running', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({ ...CLUSTER, status: 'Creating' });
    for (const args of [
      [...ALERT, 'list', '501'],
      [...ALERT, 'attach', '501', '--alert-id', '72'],
      [...VPC_IPS, 'list', '501'],
      [...VPC_ATTACH, '22']
    ]) {
      await expect(runCli(args, mocks)).rejects.toMatchObject({
        code: 'TIR_NOT_RUNNING'
      });
    }
    expect(mocks.attachAlert).not.toHaveBeenCalled();
    await expect(runCli([...ALERT, 'list', '501'], mocks)).rejects.toThrow(
      'Listing alerts is available only when it is Running.'
    );
  });
});
