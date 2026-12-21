import { AppError } from '../../../../src/core/errors.js';
import { PLANS, VPC, createHarness, failureOf } from './harness.js';

const BASE = [
  'create',
  '--name',
  'prod',
  '--version-id',
  '7',
  '--vpc-id',
  '55',
  '--control-plane-plan-id',
  '1565',
  '--node-pool-name',
  'workers',
  '--node-pool-plan-id',
  '1565',
  '--node-pool-nodes',
  '3'
];

describe('tir kubernetes create', () => {
  it('builds the console payload with the VPC first subnet and no hidden fields', async () => {
    const harness = await createHarness();

    const result = await harness.run(BASE);

    expect(harness.kubernetes.createCluster).toHaveBeenCalledWith({
      control_plane_replicas: 3,
      control_plane_sku_id: 88,
      control_plane_sku_item_price_id: 1565,
      name: 'prod',
      subnet_id: 81,
      tenant_k8s_version_id: 7,
      vpc_id: 55,
      worker_pools: [
        {
          labels: [],
          name: 'workers',
          replicas: 3,
          sku_id: 88,
          sku_item_price_id: 1565,
          taints: []
        }
      ]
    });
    expect(result).toMatchObject({
      action: 'create',
      items: [{ id: 103, name: 'prod', status: 'queued' }],
      waited: false
    });
    expect(harness.plans.listPlans).toHaveBeenCalledWith({
      service: 'kubernetes'
    });
    expect(harness.plans.listPlans).toHaveBeenCalledWith({
      kind: 'storage',
      service: 'kubernetes'
    });
    expect(harness.vpc.getVpc).toHaveBeenCalledWith(55);
    const body = harness.kubernetes.createCluster.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(body).not.toHaveProperty('description');
    expect(body).not.toHaveProperty('pod_cidr');
    expect(body).not.toHaveProperty('addon_service_ids');
    expect(body).not.toHaveProperty('cluster_type');
  });

  it('sends the frozen trio for a committed worker pool', async () => {
    const harness = await createHarness();

    await harness.run([
      ...BASE,
      '--node-pool-billing-type',
      'committed',
      '--node-pool-committed-plan-id',
      '2699',
      '--node-pool-post-commit-behavior',
      'hourly',
      '--force'
    ]);

    const body = harness.kubernetes.createCluster.mock.calls[0]?.[0] as {
      worker_pools: Record<string, unknown>[];
    };
    expect(body.worker_pools[0]).toMatchObject({
      committed_instance_policy: 'convert_to_hourly_billing',
      next_sku_item_price_id: 1565,
      sku_item_price_id: 2699
    });
  });

  it('asks one Continue? across mixed committed terms without a missing term', async () => {
    const plans = structuredClone(PLANS);
    const cpu = plans.CPU;
    if (!Array.isArray(cpu)) {
      throw new Error('the CPU plans fixture must be a list');
    }
    cpu[0]!.plans!.push({
      committed_days: 60,
      currency: 'INR',
      sku_item_price_id: 2700,
      sku_type: 'committed',
      unit_price: 6000
    });
    const harness = await createHarness({ interactive: true, plans });
    harness.confirm.mockResolvedValue(true);

    await harness.run(
      [
        ...BASE,
        '--control-plane-billing-type',
        'committed',
        '--control-plane-committed-plan-id',
        '2699',
        '--node-pool-billing-type',
        'committed',
        '--node-pool-committed-plan-id',
        '2700'
      ],
      { json: false }
    );

    const question = harness.confirm.mock.calls[0]?.[0] as string;
    expect(question).toContain(
      'This charges 9000 INR for 30 days now for 3 nodes and is not refunded.'
    );
    expect(question).toContain(
      'This charges 18000 INR for 60 days now for 3 nodes and is not refunded.'
    );
    expect(question).not.toContain('for - days');
    expect(question).toContain(
      'At the end of the term the control plane and the node pool renew and charge again.'
    );
    expect(question.match(/Continue\?/g)).toHaveLength(1);

    harness.confirm.mockClear();
    await harness.run(
      [
        ...BASE,
        '--control-plane-billing-type',
        'committed',
        '--control-plane-committed-plan-id',
        '2699',
        '--node-pool-billing-type',
        'committed',
        '--node-pool-committed-plan-id',
        '2700',
        '--node-pool-post-commit-behavior',
        'hourly'
      ],
      { json: false }
    );
    expect(harness.confirm.mock.calls[0]?.[0]).toContain(
      'At the end of the term the control plane renews and charges again, and the node pool moves to hourly billing.'
    );

    harness.confirm.mockClear();
    await harness.run(
      [
        ...BASE,
        '--control-plane-billing-type',
        'committed',
        '--control-plane-committed-plan-id',
        '2699'
      ],
      { json: false }
    );
    expect(harness.confirm.mock.calls[0]?.[0]).toContain(
      'At the end of the term the control plane renews and charges again.'
    );
  });

  it('sends auto-renew as the committed plan itself', async () => {
    const harness = await createHarness();

    const result = await harness.run([
      ...BASE,
      '--control-plane-billing-type',
      'committed',
      '--control-plane-committed-plan-id',
      '2699',
      '--force'
    ]);

    const body = harness.kubernetes.createCluster.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      control_plane_committed_instance_policy: 'auto_renew',
      control_plane_next_sku_item_price_id: 2699,
      control_plane_sku_item_price_id: 2699
    });
    expect(result).toMatchObject({
      billing: {
        control_plane: {
          billing_type: 'committed',
          committed_plan_id: 2699,
          plan_id: 1565,
          post_commit_behavior: 'auto-renew'
        },
        node_pool: {
          billing_type: 'hourly',
          committed_plan_id: null,
          plan_id: 1565,
          post_commit_behavior: null
        }
      }
    });
  });

  it('asks for a committed charge unless forced', async () => {
    const harness = await createHarness();

    const error = await failureOf(
      harness.run([
        ...BASE,
        '--node-pool-billing-type',
        'committed',
        '--node-pool-committed-plan-id',
        '2699'
      ])
    );

    expect(error).toMatchObject({ code: 'CONFIRMATION_REQUIRED', exitCode: 2 });
    expect(harness.kubernetes.createCluster).not.toHaveBeenCalled();
  });

  it('refuses a committed id in an hourly plan flag, naming the trio', async () => {
    const harness = await createHarness();

    const error = (await failureOf(
      harness.run([...BASE, '--control-plane-plan-id', '2699'])
    )) as AppError;
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain('committed plan');
    expect(error.message).toContain('--control-plane-billing-type committed');
  });

  it('refuses committed billing without a committed id, and an id with hourly billing', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([...BASE, '--control-plane-billing-type', 'committed'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      harness.run([
        ...BASE,
        '--control-plane-billing-type',
        'hourly',
        '--control-plane-committed-plan-id',
        '2699'
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('refuses a committed id of another SKU', async () => {
    const harness = await createHarness();

    const error = (await failureOf(
      harness.run([
        ...BASE,
        '--control-plane-billing-type',
        'committed',
        '--control-plane-committed-plan-id',
        '2299',
        '--force'
      ])
    )) as AppError;
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain('not a committed plan');
  });

  it('refuses a GPU control plane, a monthly plan and a free plan', async () => {
    const harness = await createHarness();

    await expect(
      harness.run([...BASE, '--control-plane-plan-id', '2301'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      harness.run([...BASE, '--control-plane-plan-id', '3001'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      harness.run([...BASE, '--node-pool-plan-id', '4001'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('sends labels and taints without the cluster prefix', async () => {
    const harness = await createHarness();

    await harness.run([
      ...BASE,
      '--node-pool-label',
      'node.e2enetworks.com/team=ml',
      '--node-pool-taint',
      'gpu=true:NoSchedule'
    ]);

    const body = harness.kubernetes.createCluster.mock.calls[0]?.[0] as {
      worker_pools: Record<string, unknown>[];
    };
    expect(body.worker_pools[0]).toMatchObject({
      labels: [{ key: 'team', value: 'ml' }],
      taints: [{ effect: 'NoSchedule', key: 'gpu', value: 'true' }]
    });
  });

  it('warns when the worker taint is NoExecute', async () => {
    const harness = await createHarness();

    const result = (await harness.run([
      ...BASE,
      '--node-pool-taint',
      'dedicated=system:NoExecute'
    ])) as { warnings?: string[] };

    expect(result.warnings?.[0]).toContain('NoExecute');
  });

  it('refuses an inactive VPC and a VPC with no subnet before any POST', async () => {
    const inactive = await createHarness({
      kubernetes: {}
    });
    inactive.vpc.getVpc.mockResolvedValue({ ...VPC, status: 'Creating' });

    const error = (await failureOf(inactive.run(BASE))) as AppError;
    expect(error.code).toBe('TIR_KUBERNETES_VPC_NOT_READY');
    expect(error.suggestion).toContain('tir vpc create');
    expect(inactive.kubernetes.createCluster).not.toHaveBeenCalled();

    const noSubnet = await createHarness();
    noSubnet.vpc.getVpc.mockResolvedValue({ ...VPC, subnets: [] });
    await expect(noSubnet.run(BASE)).rejects.toMatchObject({ exitCode: 2 });
  });
});
