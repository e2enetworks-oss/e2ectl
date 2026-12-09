import { AppError } from '../../../../src/core/errors.js';
import {
  apiError,
  createHarness,
  failureOf,
  group,
  SSH_KEYS
} from './harness.js';

describe('tir autoscale-group access', () => {
  it('adds SSH keys as key text and skips keys already on the group', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      'ssh-key',
      'attach',
      '501',
      '--ssh-key-id',
      '701,702'
    ]);

    expect(harness.client.updateSshKeys).toHaveBeenCalledWith(501, {
      ssh_keys_to_add: [SSH_KEYS[1]!.ssh_key]
    });
    expect(result).toEqual({
      action: 'ssh-key-attach',
      autoscale_group_id: 501,
      done_ids: [702],
      ssh_key_ids: [701, 702]
    });
    expect(JSON.stringify(result)).not.toContain('AAAA');
  });

  it('writes nothing when every key is already on the group', async () => {
    const harness = await createHarness();

    expect(
      await harness.run(['ssh-key', 'attach', '501', '--ssh-key-id', '701'])
    ).toMatchObject({ done_ids: [] });
    expect(harness.client.updateSshKeys).not.toHaveBeenCalled();
  });

  it('needs a security group before adding keys', async () => {
    const harness = await createHarness({
      client: { listSecurityGroups: vi.fn(() => Promise.resolve([])) }
    });

    await expect(
      harness.run(['ssh-key', 'attach', '501', '--ssh-key-id', '702'])
    ).rejects.toMatchObject({ code: 'TIR_AUTOSCALE_GROUP_SSH' });
  });

  it.each(['Creating', 'Failed'])(
    'refuses SSH key changes on a %s group',
    async (status) => {
      const harness = await createHarness({
        client: { getGroup: vi.fn(() => Promise.resolve(group({ status }))) }
      });

      await expect(
        harness.run(['ssh-key', 'attach', '501', '--ssh-key-id', '702'])
      ).rejects.toMatchObject({ code: 'TIR_AUTOSCALE_GROUP_STATE' });
    }
  );

  it('removes SSH keys after asking, and only keys on the group', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() =>
          Promise.resolve(group({ ssh_key_ids: [701, 702] }))
        )
      }
    });

    expect(
      await harness.run([
        'ssh-key',
        'detach',
        '501',
        '--ssh-key-id',
        '702',
        '--force'
      ])
    ).toEqual({
      action: 'ssh-key-detach',
      autoscale_group_id: 501,
      cancelled: false,
      done_ids: [702],
      ssh_key_ids: [702]
    });
    expect(harness.client.updateSshKeys).toHaveBeenCalledWith(501, {
      ssh_keys_to_remove: [SSH_KEYS[1]!.ssh_key]
    });

    expect(
      await harness.run(['ssh-key', 'detach', '501', '--ssh-key-id', '703'])
    ).toMatchObject({ done_ids: [] });
  });

  it('keeps the keys when a detach is declined', async () => {
    const harness = await createHarness({ confirm: false, interactive: true });

    expect(
      await harness.run(['ssh-key', 'detach', '501', '--ssh-key-id', '701'], {
        json: false
      })
    ).toBe('Cancelled; nothing changed.\n');
    expect(harness.confirm).toHaveBeenCalledWith(
      'Remove SSH key(s) 701 from "web-pool"? You may lose access.'
    );
    expect(harness.client.updateSshKeys).not.toHaveBeenCalled();
  });

  it('calls a failed key push uncertain and says to re-read the keys', async () => {
    const harness = await createHarness({
      client: {
        updateSshKeys: vi.fn(() =>
          Promise.reject(
            new AppError(
              'TIR API request failed: Failed to update SSH keys on the cluster.',
              {
                code: 'TIR_WRITE_UNCERTAIN',
                exitCode: 1,
                httpStatus: 412
              }
            )
          )
        )
      }
    });

    const error = await failureOf(
      harness.run(['ssh-key', 'attach', '501', '--ssh-key-id', '702'])
    );

    expect(error).toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      doneIds: [],
      exitCode: 1
    });
    expect(error.suggestion).toContain('ssh-key list 501');
    expect(error.message).not.toMatch(/cluster/);
  });

  it('attaches security groups one at a time, skipping attached ones', async () => {
    const harness = await createHarness();

    expect(
      await harness.run([
        'security-group',
        'attach',
        '501',
        '--security-group-id',
        '3301',
        '--security-group-id',
        '3302,3303'
      ])
    ).toEqual({
      action: 'security-group-attach',
      autoscale_group_id: 501,
      done_ids: [3302, 3303],
      security_group_ids: [3301, 3302, 3303]
    });
    expect(harness.client.attachSecurityGroup.mock.calls).toEqual([
      [501, 3302],
      [501, 3303]
    ]);
  });

  it('reports the groups already attached when one attach fails', async () => {
    const harness = await createHarness({
      client: {
        attachSecurityGroup: vi
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockRejectedValue(apiError(400, 'Security group addition failed'))
      }
    });

    const error = await failureOf(
      harness.run([
        'security-group',
        'attach',
        '501',
        '--security-group-id',
        '3302,3303'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_SG',
      doneIds: [3302]
    });
  });

  it('refuses more than 5 security groups or a repeated one', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([
        'security-group',
        'attach',
        '501',
        '--security-group-id',
        '1,2,3,4,5,6'
      ])
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    await expect(
      harness.run([
        'security-group',
        'attach',
        '501',
        '--security-group-id',
        '1,1'
      ])
    ).rejects.toMatchObject({ code: 'DUPLICATE_ID', exitCode: 2 });
  });

  it('detaches security groups after asking, naming the last-group refusal', async () => {
    const harness = await createHarness({
      client: {
        detachSecurityGroup: vi
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockRejectedValue(
            apiError(
              400,
              'At least one security group must be attached to the node when SSH is enabled.'
            )
          )
      }
    });

    const error = await failureOf(
      harness.run([
        'security-group',
        'detach',
        '501',
        '--security-group-id',
        '3302,3301',
        '--force'
      ])
    );

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_SG',
      doneIds: [3302]
    });
    expect(error.suggestion).toContain('security-group attach 501');

    const declined = await createHarness({ confirm: false, interactive: true });
    expect(
      await declined.run(
        ['security-group', 'detach', '501', '--security-group-id', '3301'],
        { json: false }
      )
    ).toBe('Cancelled; nothing changed.\n');
    expect(declined.confirm).toHaveBeenCalledWith(
      'Detach security group(s) 3301 from "web-pool"?'
    );
  });

  it('moves a running group to a VPC after asking, and waits for it', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi
          .fn()
          .mockResolvedValueOnce(group())
          .mockResolvedValueOnce(group({ status: 'Starting', vpc_id: 12 }))
          .mockResolvedValue(group({ vpc_id: 12 })),
        getVpc: vi.fn(() =>
          Promise.resolve({
            replicas: [],
            status: 'Attached',
            vpc_id: 12,
            vpc_name: 'backend'
          })
        )
      },
      interactive: true
    });

    const output = await harness.run(
      ['vpc', 'attach', '501', '--vpc-id', '12', '--wait'],
      { json: false }
    );

    expect(harness.confirm).toHaveBeenCalledWith(
      'This moves "web-pool" to VPC 12 and restarts every VM in it. Continue?'
    );
    expect(harness.vpc.attachResource).toHaveBeenCalledWith(12, {
      resource_id: 501,
      resource_type: 'autoscale_group',
      subnet_id: 121
    });
    expect(output).toBe('Attached: 12.\n');
    expect(harness.stderr.buffer).toContain('Every VM in the group restarts.');
    expect(harness.stderr.buffer).toContain('Auto Scaling Group 501: starting');
  });

  it('returns the VPC in --json after an attach without --wait', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ status: 'Stopped' }))),
        getVpc: vi.fn(() => Promise.resolve({ status: 'Attached', vpc_id: 12 }))
      }
    });

    expect(
      await harness.run(['vpc', 'attach', '501', '--vpc-id', '12'])
    ).toMatchObject({
      action: 'vpc-attach',
      cancelled: false,
      done_ids: [12],
      vpc: { status: 'attached', vpc_id: 12 },
      vpc_ids: [12],
      waited: false
    });
    expect(harness.confirm).not.toHaveBeenCalled();
  });

  it('is a no-op to attach the VPC the group is on', async () => {
    const harness = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(group({ vpc_id: 12 }))) }
    });

    expect(
      await harness.run(['vpc', 'attach', '501', '--vpc-id', '12'])
    ).toMatchObject({
      done_ids: [],
      warnings: ['Auto Scaling Group 501 is already on VPC 12.']
    });
    expect(harness.vpc.attachResource).not.toHaveBeenCalled();
  });

  it('refuses a VPC change on a creating group or a VPC without room', async () => {
    const creating = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ status: 'Creating' })))
      }
    });
    await expect(
      creating.run(['vpc', 'attach', '501', '--vpc-id', '12', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_AUTOSCALE_GROUP_STATE' });

    const full = await createHarness({
      vpc: {
        getVpc: vi.fn(() =>
          Promise.resolve({
            available_ips: 2,
            cidr: 'c',
            id: 12,
            name: 'v',
            status: 'Active',
            subnets: []
          })
        )
      }
    });
    await expect(
      full.run(['vpc', 'attach', '501', '--vpc-id', '12', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_AUTOSCALE_GROUP_VPC' });
    expect(full.vpc.attachResource).not.toHaveBeenCalled();
  });

  it('names the VPC permission on a 403 and an upstream failure as uncertain', async () => {
    const forbidden = await createHarness({
      vpc: {
        attachResource: vi.fn(() =>
          Promise.reject(
            new AppError('Your TIR role or policy does not allow this.', {
              code: 'TIR_FORBIDDEN',
              httpStatus: 403
            })
          )
        )
      }
    });
    await expect(
      forbidden.run(['vpc', 'attach', '501', '--vpc-id', '12', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_FORBIDDEN',
      message: 'Your role cannot change VPCs in this project.'
    });

    const upstream = await createHarness({
      vpc: {
        attachResource: vi.fn(() =>
          Promise.reject(
            apiError(412, 'Could not attach the VPC. Please try again.')
          )
        )
      }
    });
    await expect(
      upstream.run(['vpc', 'attach', '501', '--vpc-id', '12', '--force'])
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      doneIds: [12],
      exitCode: 1
    });
  });

  it('keeps done_ids empty when the API refuses a VPC change', async () => {
    const harness = await createHarness({
      vpc: {
        attachResource: vi.fn(() =>
          Promise.reject(
            apiError(400, 'This resource is already attached to a VPC.')
          )
        )
      }
    });
    await expect(
      harness.run(['vpc', 'attach', '501', '--vpc-id', '12', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_AUTOSCALE_GROUP_VPC', doneIds: [] });
  });

  it('detaches a VPC after asking and waits for the default network', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi
          .fn()
          .mockResolvedValueOnce(group({ vpc_id: 12 }))
          .mockResolvedValue(group())
      }
    });

    expect(
      await harness.run([
        'vpc',
        'detach',
        '501',
        '--vpc-id',
        '12',
        '--force',
        '--wait'
      ])
    ).toMatchObject({
      action: 'vpc-detach',
      cancelled: false,
      done_ids: [12],
      vpc: null,
      waited: true
    });
    expect(harness.vpc.detachResource).toHaveBeenCalledWith(12, {
      resource_id: 501,
      resource_type: 'autoscale_group'
    });
  });

  it('refuses to detach a VPC the group is not on, and keeps it when declined', async () => {
    const harness = await createHarness();
    await expect(
      harness.run(['vpc', 'detach', '501', '--vpc-id', '12', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_AUTOSCALE_GROUP_VPC' });

    const declined = await createHarness({
      client: { getGroup: vi.fn(() => Promise.resolve(group({ vpc_id: 12 }))) },
      confirm: false,
      interactive: true
    });
    expect(
      await declined.run(['vpc', 'detach', '501', '--vpc-id', '12'], {
        json: false
      })
    ).toBe('Cancelled; nothing changed.\n');
    expect(declined.vpc.detachResource).not.toHaveBeenCalled();
  });

  it('fails a VPC wait when the group fails', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi
          .fn()
          .mockResolvedValueOnce(group())
          .mockResolvedValue(
            group({ failure_kind: 'transient', status: 'Failed', vpc_id: 12 })
          )
      }
    });

    await expect(
      harness.run([
        'vpc',
        'attach',
        '501',
        '--vpc-id',
        '12',
        '--force',
        '--wait'
      ])
    ).rejects.toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_FAILED',
      doneIds: [501]
    });
  });

  it('times out a VPC wait with the group id', async () => {
    const harness = await createHarness({
      client: {
        getGroup: vi
          .fn()
          .mockResolvedValueOnce(group())
          .mockResolvedValue(group({ status: 'Starting' }))
      }
    });

    await expect(
      harness.run([
        'vpc',
        'attach',
        '501',
        '--vpc-id',
        '12',
        '--force',
        '--wait',
        '--wait-timeout',
        '1s'
      ])
    ).rejects.toMatchObject({ code: 'TIR_WAIT_TIMEOUT', doneIds: [501] });
  });

  it('attaches alerts to a running group, skipping attached ones', async () => {
    const harness = await createHarness({
      client: {
        listAlerts: vi.fn(() =>
          Promise.resolve([{ alert: { id: 61 }, id: 77 }])
        )
      }
    });

    expect(
      await harness.run(['alert', 'attach', '501', '--alert-id', '61,62'])
    ).toEqual({
      action: 'alert-attach',
      alert_ids: [61, 62],
      autoscale_group_id: 501,
      done_ids: [62]
    });
    expect(harness.client.attachAlert).toHaveBeenCalledWith(501, 62);

    const stopped = await createHarness({
      client: {
        getGroup: vi.fn(() => Promise.resolve(group({ status: 'Stopped' })))
      }
    });
    await expect(
      stopped.run(['alert', 'attach', '501', '--alert-id', '61'])
    ).rejects.toMatchObject({ code: 'TIR_AUTOSCALE_GROUP_STATE' });
  });

  it('maps an alert of the wrong type', async () => {
    const harness = await createHarness({
      client: {
        attachAlert: vi.fn(() =>
          Promise.reject(
            apiError(400, 'Alert is invalid for this autoscale group.')
          )
        )
      }
    });

    const error = await failureOf(
      harness.run(['alert', 'attach', '501', '--alert-id', '61'])
    );

    expect(error).toMatchObject({
      code: 'TIR_AUTOSCALE_GROUP_ALERT',
      doneIds: []
    });
    expect(error.suggestion).toContain(
      'alert list --resource-type autoscale-group'
    );
  });

  it('detaches alerts by their attachment, after asking', async () => {
    const harness = await createHarness({
      client: {
        listAlerts: vi.fn(() =>
          Promise.resolve([
            { alert: { id: 61 }, id: 77 },
            { alert: { id: 62 }, id: 78 }
          ])
        )
      }
    });

    expect(
      await harness.run([
        'alert',
        'detach',
        '501',
        '--alert-id',
        '62,61',
        '--force'
      ])
    ).toEqual({
      action: 'alert-detach',
      alert_ids: [62, 61],
      autoscale_group_id: 501,
      cancelled: false,
      done_ids: [62, 61]
    });
    expect(harness.client.detachAlert.mock.calls).toEqual([
      [501, 78],
      [501, 77]
    ]);
    await expect(
      harness.run(['alert', 'detach', '501', '--alert-id', '63', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('reports the alerts already detached when one detach fails', async () => {
    const harness = await createHarness({
      client: {
        detachAlert: vi
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockRejectedValue(
            apiError(500, 'Internal Server Error', {
              code: 'TIR_WRITE_UNCERTAIN'
            })
          ),
        listAlerts: vi.fn(() =>
          Promise.resolve([
            { alert: { id: 61 }, id: 77 },
            { alert: { id: 62 }, id: 78 }
          ])
        )
      }
    });

    await expect(
      harness.run(['alert', 'detach', '501', '--alert-id', '61,62', '--force'])
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN', doneIds: [61] });

    const declined = await createHarness({
      client: {
        listAlerts: vi.fn(() =>
          Promise.resolve([{ alert: { id: 61 }, id: 77 }])
        )
      },
      confirm: false,
      interactive: true
    });
    expect(
      await declined.run(['alert', 'detach', '501', '--alert-id', '61'], {
        json: false
      })
    ).toBe('Cancelled; nothing changed.\n');
    expect(declined.confirm).toHaveBeenCalledWith(
      'Detach alert(s) 61 from "web-pool"?'
    );
  });
});
