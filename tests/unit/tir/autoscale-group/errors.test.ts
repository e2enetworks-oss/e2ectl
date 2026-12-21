import { AppError } from '../../../../src/core/errors.js';
import { explainError } from '../../../../src/tir/autoscale-group/errors.js';
import {
  getAutoscaleGroupPoolRef,
  listAutoscaleGroupSnapshotRefs
} from '../../../../src/tir/autoscale-group/index.js';
import {
  publicText,
  toActivityRow,
  toAutoscaleGroupItem,
  toPoints
} from '../../../../src/tir/autoscale-group/mappers.js';
import { apiError, fakeClient, group } from './harness.js';

describe('tir autoscale-group errors and mapping', () => {
  it.each([
    [
      'Only Running groups can be stopped. Current status: Stopped.',
      'TIR_AUTOSCALE_GROUP_STATE'
    ],
    [
      'SSH keys can only be updated when the Node is in a Running or Stopped state.',
      'TIR_AUTOSCALE_GROUP_STATE'
    ],
    [
      'At least one security group must remain attached while SSH is enabled.',
      'TIR_AUTOSCALE_GROUP_SSH'
    ],
    ['This resource is already attached to a VPC.', 'TIR_AUTOSCALE_GROUP_VPC'],
    [
      'This VPC cannot be detached. Attach another VPC instead.',
      'TIR_AUTOSCALE_GROUP_VPC'
    ],
    [
      'The autoscale group must be Running or Stopped to change its VPC. Current status: Creating.',
      'TIR_AUTOSCALE_GROUP_STATE'
    ],
    [
      'Alerts can be attached once the autoscale group is running.',
      'TIR_AUTOSCALE_GROUP_STATE'
    ],
    [
      'Alert is already attached to this autoscale group.',
      'TIR_AUTOSCALE_GROUP_ALERT'
    ],
    [
      'Only a Creating (stuck) or Failed group can be relaunched. Current status: Running.',
      'TIR_AUTOSCALE_GROUP_NOT_RELAUNCHABLE'
    ],
    [
      'target_max_replicas must be greater than target_min_replicas.',
      'TIR_AUTOSCALE_GROUP_SCHEDULE'
    ],
    ['Scheduled Policy not found', 'TIR_NOT_FOUND'],
    ['Attached alert not found for this autoscale group.', 'TIR_NOT_FOUND'],
    ['Security group not found', 'TIR_NOT_FOUND'],
    ['VPC not found.', 'TIR_NOT_FOUND'],
    ['VM 4102 not found.', 'TIR_NOT_FOUND'],
    [
      "Backup snapshot 'x' exists but is not ready yet.",
      'TIR_AUTOSCALE_GROUP_SOURCE'
    ],
    [
      'Snapshots are not supported for this plan.',
      'TIR_AUTOSCALE_GROUP_SOURCE'
    ],
    ['The source VM is in rescue mode.', 'TIR_AUTOSCALE_GROUP_STATE'],
    [
      "Could not set up the project's VPC for this autoscale group. Please try again.",
      'TIR_AUTOSCALE_GROUP_VPC'
    ],
    ['VPC is not available in this region.', 'TIR_AUTOSCALE_GROUP_VPC'],
    ['Security group already exists', 'TIR_AUTOSCALE_GROUP_SG'],
    ['cardinality must be between 1 and 5.', 'TIR_AUTOSCALE_GROUP_INVALID'],
    [
      'No SSH keys provided. Please add at least one key.',
      'TIR_AUTOSCALE_GROUP_INVALID'
    ]
  ])('maps "%s" to %s', (text, code) => {
    const mapped = explainError(apiError(400, text), { id: 501 }) as AppError;
    expect(mapped.code).toBe(code);
    expect(mapped.exitCode).toBe(1);
    expect(mapped.suggestion).toBeTruthy();
  });

  it('replaces a sentence naming an internal part, and its details', () => {
    const mapped = explainError(
      apiError(400, 'PoolManager rejected the VMPool patch'),
      { id: 501 }
    ) as AppError;

    expect(mapped.message).toBe('TIR refused the request.');
    expect(mapped.details.join(' ')).not.toMatch(/VMPool|PoolManager/);

    const missing = explainError(
      apiError(404, 'Notebook namespace gone')
    ) as AppError;
    expect(missing.message).toBe('TIR could not find that resource.');
    const server = explainError(apiError(500, 'workflow crashed')) as AppError;
    expect(server.message).toBe('TIR could not finish the request.');
  });

  it('leaves alone a 403, a retryable read, a plain error and a clean text', () => {
    const forbidden = new AppError('no', {
      code: 'TIR_FORBIDDEN',
      httpStatus: 403
    });
    expect(explainError(forbidden)).toBe(forbidden);
    const read = apiError(412, 'workflow down', { exitCode: 5 });
    expect(explainError(read)).toBe(read);
    const plain = new Error('boom');
    expect(explainError(plain)).toBe(plain);
    const clean = new AppError('TIR API request failed: something odd', {
      code: 'API_REQUEST_FAILED',
      httpStatus: 400
    });
    expect(explainError(clean)).toBe(clean);
    const noStatus = new AppError('x', { code: 'API_TIMEOUT' });
    expect(explainError(noStatus)).toBe(noStatus);
  });

  it('keeps public sentences and drops internal ones in the item', () => {
    expect(publicText('  ', 'x')).toBeNull();
    expect(publicText('Launching initial VMs', 'x')).toBe(
      'Launching initial VMs'
    );
    expect(publicText('The launch workflow failed', 'x')).toBe('x');
    expect(publicText('The VMs are up', 'x')).toBe('The VMs are up');
    expect(publicText('VMPool entered error phase', 'x')).toBe('x');

    const item = toAutoscaleGroupItem(
      group({
        failure_kind: null,
        failure_reason: 'NodeAgent said no',
        progress_steps: [
          {
            key: 'creating_vmpool',
            label: 'Creating scale group',
            message: 'VMPool create failed',
            status: 'error'
          },
          {
            key: 'waiting_for_vmpool_ready',
            label: 'Launching initial VMs',
            status: 'pending'
          }
        ],
        stage: 'failed',
        stage_message: 'PoolManager 500',
        status: 'Failed'
      })
    );
    expect(item.failure).toEqual({ kind: null, reason: 'The launch failed.' });
    expect(item.progress).toMatchObject({
      message: 'The launch failed.',
      stage: 'failed',
      steps: [
        {
          key: 'creating_pool',
          message: 'The launch failed.',
          status: 'error'
        },
        { message: null, status: 'pending' }
      ]
    });
    expect(JSON.stringify(item)).not.toMatch(
      /NodeAgent|PoolManager|VMPool create/
    );
  });

  it('turns samples into UTC points and skips a bad sample', () => {
    expect(
      toPoints([
        [0, '12.5'],
        [Number.NaN, null]
      ])
    ).toEqual([
      {
        label: '1970-01-01 00:00',
        time: '1970-01-01T00:00:00.000Z',
        value: 12.5
      },
      { label: null, time: null, value: null }
    ]);
    expect(toPoints(undefined)).toEqual([]);
  });

  it('keeps only a plain reason code from the activity detail', () => {
    expect(
      toActivityRow({ detail: 'x', id: 1, kind: 'audit_log' })
    ).not.toHaveProperty('reason');
    expect(
      toActivityRow({
        detail: { reason: 'Has Spaces' },
        id: 1,
        kind: 'audit_log'
      })
    ).not.toHaveProperty('reason');
    expect(
      toActivityRow({
        id: 2,
        kind: 'scale_event',
        scheduled_policy: { id: 91, name: 'Schedule 1' }
      })
    ).toMatchObject({ scheduled_policy: { id: 91, name: 'Schedule 1' } });
  });

  it('gives other products the pool ref and each group snapshot', async () => {
    const client = fakeClient({
      listGroups: vi.fn(() =>
        Promise.resolve([
          group(),
          group({ backup_snapshot_id: null, id: 502, status: 'Creating' })
        ])
      )
    });

    await expect(getAutoscaleGroupPoolRef(client, 501)).resolves.toEqual({
      id: 501,
      name: 'web-pool',
      pool_name: 'web-pool-7f3a9c',
      status: 'running'
    });
    await expect(listAutoscaleGroupSnapshotRefs(client)).resolves.toEqual([
      { id: 501, name: 'web-pool', snapshot_id: 8801, status: 'running' },
      { id: 502, name: 'web-pool', snapshot_id: null, status: 'creating' }
    ]);

    const missing = fakeClient({
      getGroup: vi.fn(() =>
        Promise.reject(apiError(404, 'Autoscale Group not found'))
      )
    });
    await expect(getAutoscaleGroupPoolRef(missing, 9)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Auto Scaling Group 9 was not found.'
    });
  });
});
