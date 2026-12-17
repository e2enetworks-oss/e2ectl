import { AppError } from '../../../../src/core/errors.js';
import { vpcIpAttach } from '../../../../src/tir/training-cluster/attach.js';
import {
  actionsSent,
  ATTACHED_ALERT,
  CLUSTER,
  clientMocks,
  OTHER_CLIENTS,
  runCli,
  VPC_IP,
  type ClientMocks
} from './fixtures.js';

const VPC = ['tir', 'training-cluster', 'vpc-ip'];
const ALERT = ['tir', 'training-cluster', 'alert'];
const ATTACH = [...VPC, 'attach', '501', '--vpc-ip-id'];
const DETACH = [...VPC, 'detach', '501', '--vpc-ip-id', '812'];

// No VPC IP yet; after the attach the cluster lists 813.
function freeCluster(status = 'Connecting'): ClientMocks {
  const mocks = clientMocks();
  mocks.listVpcIps
    .mockResolvedValue([{ ...VPC_IP, connection_status: status, id: 813 }])
    .mockResolvedValueOnce([]);
  return mocks;
}

function apiError(status: number, errors: unknown): AppError {
  return new AppError('Bad Request', {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

describe('tir training-cluster vpc-ip', () => {
  it('list shows what the console shows', async () => {
    const mocks = clientMocks();
    const { stdout } = await runCli(['--json', ...VPC, 'list', '501'], mocks);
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
    const table = (await runCli([...VPC, 'list', '501'], mocks)).stdout;
    expect(table).toContain('Connected');
    expect(table).toContain('Outbound IP');

    mocks.listVpcIps.mockResolvedValue([]);
    expect((await runCli([...VPC, 'list', '501'], mocks)).stdout).toBe(
      'No VPC IP on training cluster 501.\n'
    );
  });

  it('attach sends a free VPC IP and reports the connection', async () => {
    const mocks = freeCluster();
    const { stdout } = await runCli(['--json', ...ATTACH, '813'], mocks);
    expect(actionsSent(mocks)).toEqual([
      { action: 'attach_vpc_ip', private_vpc_ip_id: 813 }
    ]);
    expect(JSON.parse(stdout)).toEqual({
      action: 'vpc-ip-attach',
      connection_status: 'connecting',
      done_ids: [813],
      training_cluster_id: 501,
      vpc_ip_ids: [813],
      waited: false
    });
    expect((await runCli([...ATTACH, '813'], freeCluster())).stdout).toContain(
      'VPC IP 813 on training cluster 501: Connecting. Check it with'
    );
  });

  it('attach again changes nothing, and --wait waits until it is connected', async () => {
    const again = clientMocks();
    const { stdout } = await runCli(['--json', ...ATTACH, '812'], again);
    expect(actionsSent(again)).toEqual([]);
    expect(JSON.parse(stdout)).toMatchObject({
      connection_status: 'connected',
      done_ids: []
    });

    const waited = await runCli(
      [...ATTACH, '813', '--wait'],
      freeCluster('Connected')
    );
    expect(waited.stdout).toBe(
      'VPC IP 813 on training cluster 501: Connected.\n'
    );
  });

  it('attach refuses a second VPC IP, an unknown one and one in use', async () => {
    const full = clientMocks();
    await expect(runCli([...ATTACH, '813'], full)).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_VPC_IP_LIMIT',
      suggestion: expect.stringContaining(
        'vpc-ip detach 501 --vpc-ip-id 812'
      ) as unknown
    });
    const unknown = freeCluster();
    await expect(runCli([...ATTACH, '999'], unknown)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND'
    });
    const inUse = freeCluster();
    await expect(runCli([...ATTACH, '814'], inUse)).rejects.toMatchObject({
      code: 'TIR_VPC_IP_IN_USE',
      suggestion: expect.stringContaining(
        'training-cluster vpc-ip detach 777 --vpc-ip-id 814'
      ) as unknown
    });
    expect([full, unknown, inUse].flatMap(actionsSent)).toEqual([]);
  });

  it('attach --wait says when the VPC IP failed, or is still connecting', async () => {
    const failed = freeCluster('Connection Failed');
    await expect(
      runCli([...ATTACH, '813', '--wait'], failed)
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_VPC_IP_FAILED',
      doneIds: [813]
    });

    const mocks = freeCluster();
    await expect(
      vpcIpAttach(
        () =>
          Promise.resolve({
            call: (run) => run(mocks),
            cluster: CLUSTER,
            confirm: () => Promise.resolve(true),
            id: 501,
            pollIntervalMs: 1,
            progress: () => undefined,
            reservedIps: OTHER_CLIENTS.createTirReservedIpClient!({} as never)
          }),
        { vpcIpId: '813', wait: true, waitTimeout: '1s' }
      )
    ).rejects.toMatchObject({ code: 'TIR_WAIT_TIMEOUT', doneIds: [813] });
  });

  it('a rerun that fails to connect reports nothing as done', async () => {
    const mocks = clientMocks();
    mocks.listVpcIps.mockResolvedValue([
      { ...VPC_IP, connection_status: 'Connection Failed' }
    ]);
    const error = await runCli([...ATTACH, '812', '--wait'], mocks).catch(
      (caught: unknown) => caught
    );
    expect(error).toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_VPC_IP_FAILED'
    });
    expect((error as AppError).doneIds ?? []).toEqual([]);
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
      [...VPC, 'list', '501'],
      [...ATTACH, '813']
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
