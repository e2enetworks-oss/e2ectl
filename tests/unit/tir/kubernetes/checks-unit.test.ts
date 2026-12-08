import { AppError, CliError } from '../../../../src/core/errors.js';
import {
  assertControlPlanePlan,
  assertClusterSettled,
  assertKubeconfigReady,
  committedPolicy,
  explainKubernetesError,
  findCommittedPrice,
  findHourlyPlan,
  flattenKubernetesPlans,
  kubernetesError,
  listKubernetesPlans,
  nextPlanIdForConvert,
  noExecuteWarning,
  normalizeClusterName,
  normalizeNodeCount,
  normalizeOptionalInteger,
  normalizePoolBilling,
  normalizePoolName,
  parseLabels,
  parseTaints,
  readResizePlan,
  usage
} from '../../../../src/tir/kubernetes/checks.js';
import type {
  TirPlanApiGroups,
  TirPlanItem
} from '../../../../src/tir/plan/index.js';

function plan(overrides: Partial<TirPlanItem> = {}): TirPlanItem {
  return {
    available: true,
    available_nodes: 2,
    committed: [{ days: 30, plan_id: 2699, price: 3000 }],
    currency: 'INR',
    gpu: null,
    hourly: { plan_id: 1565, price: 4.7 },
    memory: '8GB',
    name: 'C3.8GB',
    series: 'CPU',
    sku_id: 88,
    variant: null,
    vcpu: 4,
    ...overrides
  };
}

function apiError(
  httpStatus: number,
  text: string,
  message = 'Bad Request'
): AppError {
  return new AppError(message, {
    apiErrors: text,
    code: 'API_REQUEST_FAILED',
    exitCode: 1,
    httpStatus
  });
}

describe('listKubernetesPlans and flattenKubernetesPlans', () => {
  it('flattens without free plans or monthly prices and reads the storage price', async () => {
    const calls: unknown[] = [];
    const groups: TirPlanApiGroups = {
      CPU: [
        {
          is_free: false,
          name: 'C3.8GB',
          plans: [
            { sku_item_price_id: 1565, sku_type: 'hourly', unit_price: 4.7 },
            {
              sku_item_price_id: 2699,
              sku_type: 'committed',
              unit_price: 3000
            },
            { sku_item_price_id: 3001, sku_type: 'monthly', unit_price: 2000 }
          ],
          series: 'CPU'
        },
        { is_free: true, name: 'Free', plans: [], series: 'CPU' },
        {
          name: 'No prices',
          plans: [{ sku_item_price_id: 1, sku_type: 'monthly' }],
          series: 'CPU'
        }
      ],
      Flag: true
    };
    const client = {
      listPlans: (query: { kind?: string }) => {
        calls.push(query);
        return Promise.resolve(
          query.kind === 'storage' ? { STORAGE: [] } : groups
        );
      }
    };

    const result = await listKubernetesPlans(
      client as unknown as Parameters<typeof listKubernetesPlans>[0]
    );

    expect(calls).toEqual([
      { service: 'kubernetes' },
      { kind: 'storage', service: 'kubernetes' }
    ]);
    expect(result.items.map((item) => item.name)).toEqual(['C3.8GB']);
    expect(result.storage).toBeNull();
  });

  it('reads the first storage plan price', async () => {
    const client = {
      listPlans: (query: { kind?: string }) =>
        Promise.resolve(
          query.kind === 'storage'
            ? {
                STORAGE: [
                  {
                    name: 'Ceph',
                    plans: [
                      {
                        currency: 'INR',
                        sku_item_price_id: 5001,
                        sku_type: 'hourly',
                        unit_price: 7
                      }
                    ],
                    series: 'STORAGE'
                  }
                ]
              }
            : {}
        )
    };

    const result = await listKubernetesPlans(
      client as unknown as Parameters<typeof listKubernetesPlans>[0]
    );

    expect(result.items).toEqual([]);
    expect(result.storage).toEqual({
      currency: 'INR',
      plan_id: 5001,
      price: 7,
      unit: 'GB-month'
    });
  });

  it('flattens a group that is not an array to nothing', () => {
    expect(flattenKubernetesPlans({ CPU: true })).toEqual([]);
  });
});

describe('plan choices', () => {
  it('finds an hourly plan by id', () => {
    const choice = findHourlyPlan([plan()], 1565, 'Delhi', 'node-pool-');
    expect(choice.planId).toBe(1565);
    expect(choice.item.name).toBe('C3.8GB');
  });

  it('refuses a committed id and names the matching hourly id', () => {
    expect(() => findHourlyPlan([plan()], 2699, 'Delhi', 'node-pool-')).toThrow(
      /is a committed plan/
    );
  });

  it('refuses a committed id when the plan has no hourly price', () => {
    expect(() =>
      findHourlyPlan(
        [
          plan({
            hourly: null,
            committed: [{ days: null, plan_id: 2699, price: null }]
          })
        ],
        2699,
        'Delhi',
        'control-plane-'
      )
    ).toThrow(/is a committed plan/);
  });

  it('refuses an unknown plan with and without a location', () => {
    expect(() => findHourlyPlan([plan()], 1, 'Delhi', 'node-pool-')).toThrow(
      /not a Kubernetes plan in Delhi/
    );
    expect(() => findHourlyPlan([plan()], 1, null, 'node-pool-')).toThrow(
      /not a Kubernetes plan\./
    );
  });

  it('accepts a CPU control plane and refuses other series', () => {
    expect(() => {
      assertControlPlanePlan({ item: plan(), planId: 1565 });
    }).not.toThrow();
    expect(() => {
      assertControlPlanePlan({ item: plan({ series: 'GPU' }), planId: 2301 });
    }).toThrow(/needs a CPU plan/);
  });

  it('finds a committed price and refuses an unknown one', () => {
    expect(findCommittedPrice(plan(), 2699, 'auto-renew')).toEqual({
      committedPlanId: 2699,
      currency: 'INR',
      days: 30,
      hourlyPlanId: 1565,
      postCommitBehavior: 'auto-renew',
      price: 3000
    });
    expect(() => findCommittedPrice(plan(), 1, 'auto-renew')).toThrow(
      /is not a committed plan/
    );
  });
});

describe('pool billing', () => {
  it('defaults to hourly and marks no flags as not given', () => {
    expect(normalizePoolBilling({}, 'node-pool-')).toEqual({
      billingType: 'hourly',
      committedPlanId: undefined,
      given: false,
      postCommitBehavior: 'auto-renew'
    });
  });

  it('marks flags as given for hourly', () => {
    expect(
      normalizePoolBilling({ postCommitBehavior: 'hourly' }, 'node-pool-').given
    ).toBe(true);
  });

  it('refuses a committed id with hourly billing', () => {
    expect(() =>
      normalizePoolBilling({ committedPlanId: '2699' }, 'node-pool-')
    ).toThrow(/Committed plan ID can only be used/);
  });

  it('refuses committed billing without an id', () => {
    expect(() =>
      normalizePoolBilling({ billingType: 'committed' }, 'node-pool-')
    ).toThrow(/Committed plan ID is required/);
  });

  it('refuses delete at end of term', () => {
    expect(() =>
      normalizePoolBilling(
        {
          billingType: 'committed',
          committedPlanId: '2699',
          postCommitBehavior: 'delete'
        },
        'node-pool-'
      )
    ).toThrow(/no delete-at-end-of-term/);
  });

  it('returns a committed choice with a normalized id', () => {
    expect(
      normalizePoolBilling(
        {
          billingType: 'committed',
          committedPlanId: '2699',
          postCommitBehavior: 'hourly'
        },
        'node-pool-'
      )
    ).toEqual({
      billingType: 'committed',
      committedPlanId: 2699,
      given: true,
      postCommitBehavior: 'hourly'
    });
  });

  it('picks the next plan id for a convert', () => {
    const choice = findCommittedPrice(plan(), 2699, 'auto-renew');
    expect(nextPlanIdForConvert(choice, 1565)).toBe(2699);
    expect(
      nextPlanIdForConvert({ ...choice, postCommitBehavior: 'hourly' }, 1565)
    ).toBe(1565);
    expect(() =>
      nextPlanIdForConvert({ ...choice, postCommitBehavior: 'hourly' }, null)
    ).toThrow(/no hourly plan to continue on/);
  });

  it('maps a policy to the API value', () => {
    expect(committedPolicy('auto-renew')).toBe('auto_renew');
  });
});

describe('names and counts', () => {
  it('accepts a cluster name and refuses an empty or long one', () => {
    expect(normalizeClusterName('prod')).toBe('prod');
    expect(() => normalizeClusterName('')).toThrow();
    expect(() => normalizeClusterName('x'.repeat(129))).toThrow(/at most 128/);
  });

  it('falls back for an optional empty pool name', () => {
    expect(normalizePoolName('', '--name', false, 'workers')).toBe('workers');
  });

  it('validates pool names', () => {
    expect(normalizePoolName('workers', '--name', true, '')).toBe('workers');
    expect(() => normalizePoolName('', '--name', true, '')).toThrow();
    expect(() => normalizePoolName('Workers', '--name', true, '')).toThrow(
      /lowercase letters/
    );
  });

  it('normalizes a node count', () => {
    expect(normalizeNodeCount(undefined, 3, 'Nodes', '--nodes')).toBe(3);
    expect(normalizeNodeCount('2', 3, 'Nodes', '--nodes')).toBe(2);
    expect(() => normalizeNodeCount('x', 3, 'Nodes', '--nodes')).toThrow(
      /whole number from 1 to 25/
    );
    expect(() => normalizeNodeCount('0', 3, 'Nodes', '--nodes')).toThrow();
    expect(() => normalizeNodeCount('26', 3, 'Nodes', '--nodes')).toThrow();
  });

  it('normalizes an optional integer', () => {
    expect(
      normalizeOptionalInteger(undefined, 1, 10, 'N', '--n')
    ).toBeUndefined();
    expect(normalizeOptionalInteger('5', 1, 10, 'N', '--n')).toBe(5);
    expect(() => normalizeOptionalInteger('11', 1, 10, 'N', '--n')).toThrow(
      /whole number from 1 to 10/
    );
  });
});

describe('labels and taints', () => {
  it('parses labels, strips the prefix and trims', () => {
    expect(parseLabels(undefined)).toEqual([]);
    expect(parseLabels(['team=ml', 'node.e2enetworks.com/tier=web'])).toEqual([
      { key: 'team', value: 'ml' },
      { key: 'tier', value: 'web' }
    ]);
  });

  it('refuses too many labels', () => {
    expect(() =>
      parseLabels(Array.from({ length: 21 }, (_, i) => `k${i}=v`))
    ).toThrow(/at most 20 labels/);
  });

  it.each([
    ['no equals', 'team'],
    ['no key', '=ml'],
    ['empty value', 'team='],
    ['bad value', 'team=m l'],
    ['bad key', 'te am=ml']
  ])('refuses a label with %s', (_name, value) => {
    expect(() => parseLabels([value])).toThrow();
  });

  it('refuses a duplicate label key', () => {
    expect(() => parseLabels(['team=ml', 'team=web'])).toThrow(
      /more than once/
    );
  });

  it('parses taints with and without a value and strips the prefix', () => {
    expect(parseTaints(undefined)).toEqual([]);
    expect(
      parseTaints([
        'gpu=true:NoSchedule',
        'node.e2enetworks.com/spot:NoExecute'
      ])
    ).toEqual([
      { effect: 'NoSchedule', key: 'gpu', value: 'true' },
      { effect: 'NoExecute', key: 'spot', value: '' }
    ]);
  });

  it('refuses too many taints', () => {
    expect(() =>
      parseTaints(Array.from({ length: 11 }, (_, i) => `k${i}:NoSchedule`))
    ).toThrow(/at most 10 taints/);
  });

  it.each([
    ['no colon', 'gpu=true'],
    ['bad effect', 'gpu=true:Sometimes'],
    ['bad value', 'gpu=t rue:NoSchedule'],
    ['bad key', 'g pu=true:NoSchedule']
  ])('refuses a taint with %s', (_name, value) => {
    expect(() => parseTaints([value])).toThrow();
  });

  it('refuses a duplicate taint key and effect', () => {
    expect(() =>
      parseTaints(['gpu=true:NoSchedule', 'gpu=false:NoSchedule'])
    ).toThrow(/more than once/);
  });

  it('warns only for NoExecute', () => {
    expect(
      noExecuteWarning([{ effect: 'NoExecute', key: 'k', value: '' }])
    ).toMatch(/NoExecute taint evicts/);
    expect(
      noExecuteWarning([{ effect: 'NoSchedule', key: 'k', value: '' }])
    ).toBeUndefined();
    expect(noExecuteWarning([])).toBeUndefined();
  });
});

describe('readResizePlan', () => {
  it('reads a fixed size', () => {
    expect(readResizePlan({ nodes: '3' })).toMatchObject({
      mode: 'fixed',
      nodes: 3
    });
  });

  it('refuses mixing --nodes with autoscaling flags', () => {
    expect(() => readResizePlan({ nodes: '3', minNodes: '2' })).toThrow(
      /either --nodes or the autoscaling flags/
    );
  });

  it('requires both bounds', () => {
    expect(() => readResizePlan({ minNodes: '2' })).toThrow(
      /--min-nodes and --max-nodes/
    );
  });

  it('refuses bounds that are not increasing', () => {
    expect(() =>
      readResizePlan({ cpuTarget: '70', maxNodes: '3', minNodes: '3' })
    ).toThrow(/below --max-nodes/);
  });

  it('requires a target', () => {
    expect(() => readResizePlan({ maxNodes: '8', minNodes: '2' })).toThrow(
      /needs a --cpu-target or a --memory-target/
    );
  });

  it('reads autoscaling with timing', () => {
    expect(
      readResizePlan({
        cpuTarget: '70',
        maxNodes: '8',
        memoryTarget: '60',
        minNodes: '2',
        pollingInterval: '30',
        scaleDownWindow: '300',
        scaleUpWindow: '0'
      })
    ).toEqual({
      cpuTarget: 70,
      maxNodes: 8,
      memoryTarget: 60,
      minNodes: 2,
      mode: 'autoscale',
      nodes: undefined,
      pollingInterval: 30,
      scaleDownWindow: 300,
      scaleUpWindow: 0
    });
  });

  it('reads autoscaling with only a CPU target', () => {
    expect(
      readResizePlan({ cpuTarget: '70', maxNodes: '8', minNodes: '2' })
    ).toMatchObject({
      cpuTarget: 70,
      memoryTarget: undefined
    });
  });
});

describe('errors and settled checks', () => {
  it('builds a usage error and a kubernetes error', () => {
    expect(usage('bad', 'fix')).toBeInstanceOf(CliError);
    expect(kubernetesError('TIR_X', 'bad', undefined)).toBeInstanceOf(CliError);
    expect(kubernetesError('TIR_X', 'bad', 'fix')).toBeInstanceOf(CliError);
  });

  it('accepts and refuses a settled cluster', () => {
    expect(() => {
      assertClusterSettled('Ready', 103);
    }).not.toThrow();
    expect(() => {
      assertClusterSettled('Worker Joined', 103);
    }).not.toThrow();
    expect(() => {
      assertClusterSettled('provisioning', 103);
    }).toThrow(/is provisioning; pools can change/);
  });

  it('accepts and refuses a kubeconfig-ready cluster', () => {
    expect(() => {
      assertKubeconfigReady('ready', 103);
    }).not.toThrow();
    expect(() => {
      assertKubeconfigReady('worker_joined', 103);
    }).not.toThrow();
    expect(() => {
      assertKubeconfigReady('provisioning', 103);
    }).toThrow(/kubeconfig is available/);
  });
});

describe('explainKubernetesError rewrites', () => {
  it.each([
    [
      'tenant cluster is not available in the requested region',
      412,
      'TIR_KUBERNETES_UNAVAILABLE'
    ],
    ['tenant cluster not found', 404, 'TIR_NOT_FOUND'],
    [
      'tenant cluster with this name already exists',
      400,
      'TIR_KUBERNETES_NAME_TAKEN'
    ],
    [
      'invalid tenant k8s version id',
      400,
      'TIR_KUBERNETES_VERSION_UNAVAILABLE'
    ],
    [
      'kubernetes version is not available',
      400,
      'TIR_KUBERNETES_VERSION_UNAVAILABLE'
    ],
    ['vpc_id and subnet_id are required', 400, 'TIR_KUBERNETES_VPC_NOT_READY'],
    ['vpc not found', 400, 'TIR_KUBERNETES_VPC_NOT_READY'],
    ['vpc is not active', 400, 'TIR_KUBERNETES_VPC_NOT_READY'],
    ['vpc subnet not found', 400, 'TIR_KUBERNETES_VPC_NOT_READY'],
    [
      'addon foo has no supported version',
      412,
      'TIR_KUBERNETES_ADDON_UNSUPPORTED'
    ],
    ['inventory temporarily unavailable', 412, 'TIR_NO_CAPACITY'],
    ['insufficient credits', 412, 'TIR_INSUFFICIENT_CREDIT'],
    [
      'error occurred during launch pre-checks',
      400,
      'TIR_KUBERNETES_PRECHECK_FAILED'
    ],
    [
      'unable to fetch customer credit balance',
      412,
      'TIR_KUBERNETES_PRECHECK_FAILED'
    ],
    [
      'node pool with this name already exists',
      400,
      'TIR_KUBERNETES_POOL_NAME_TAKEN'
    ],
    ['tenant cluster node pool not found', 404, 'TIR_NOT_FOUND'],
    [
      'last worker node pool of a cluster cannot be removed',
      412,
      'TIR_KUBERNETES_LAST_POOL'
    ],
    ["node pool's size can only be changed", 400, 'TIR_KUBERNETES_POOL_BUSY'],
    ['node pool is scaling', 412, 'TIR_KUBERNETES_POOL_BUSY'],
    ['node pool is being resized', 412, 'TIR_KUBERNETES_POOL_BUSY'],
    ['labels and taints can only be changed', 412, 'TIR_KUBERNETES_POOL_BUSY'],
    [
      'node pool can only be moved to a committed plan',
      412,
      'TIR_KUBERNETES_POOL_BUSY'
    ],
    ['node pool is autoscaled', 412, 'TIR_KUBERNETES_POOL_BUSY'],
    [
      'autoscaling are not available in this region',
      412,
      'TIR_KUBERNETES_AUTOSCALE_UNAVAILABLE'
    ],
    ['does not state its vCPUs', 412, 'TIR_KUBERNETES_AUTOSCALE_UNAVAILABLE'],
    ['that ip is not attached to this cluster', 404, 'TIR_NOT_FOUND'],
    ['reserved ip(s) 1 were not found', 404, 'TIR_NOT_FOUND'],
    ['is a vpc ip and cannot be used', 412, 'TIR_KUBERNETES_IP_UNUSABLE'],
    ['reserved ip 1 is already in use', 412, 'TIR_KUBERNETES_IP_UNUSABLE'],
    [
      'reserved ip 1 is already attached to cluster',
      412,
      'TIR_KUBERNETES_IP_UNUSABLE'
    ],
    [
      'could not update the loadbalancer ip pool',
      412,
      'TIR_KUBERNETES_LB_POOL_FAILED'
    ],
    ['no reserve ip pool is configured', 412, 'TIR_KUBERNETES_LB_POOL_FAILED'],
    ['is still in use by the service', 412, 'TIR_KUBERNETES_IP_IN_USE'],
    [
      'could not confirm whether 1 is still in use',
      412,
      'TIR_KUBERNETES_IP_IN_USE'
    ],
    ['cluster is not in a settled state', 412, 'TIR_KUBERNETES_NOT_SETTLED'],
    [
      'node pools can only be changed once the cluster has settled',
      412,
      'TIR_KUBERNETES_NOT_SETTLED'
    ],
    ['no nodes found for this tenant cluster', 404, 'TIR_NOT_FOUND'],
    ['node does not belong to this tenant cluster', 404, 'TIR_NOT_FOUND']
  ])('maps %s to %s', (text, status, code) => {
    const explained = explainKubernetesError(apiError(status, text), {
      clusterId: 103,
      command: 'get',
      hostname: 'node-1',
      location: 'Delhi',
      nodePoolId: 411,
      projectId: '4242',
      reservedIpId: 901
    }) as AppError;

    expect(explained.code).toBe(code);
  });

  it('falls back to no context for the not-found rewrites', () => {
    const cluster = explainKubernetesError(
      apiError(404, 'tenant cluster not found'),
      {
        command: 'get'
      }
    ) as AppError;
    const node = explainKubernetesError(
      apiError(404, 'no nodes found for this tenant cluster'),
      {
        command: 'metric-list'
      }
    ) as AppError;
    const pool = explainKubernetesError(
      apiError(404, 'tenant cluster node pool not found'),
      {
        command: 'node-pool-get'
      }
    ) as AppError;

    expect(cluster.message).toContain('<id>');
    expect(node.message).toContain('has no nodes reporting yet');
    expect(pool.message).toContain('Node pool <id>');
  });

  it('passes a non-AppError through unchanged', () => {
    const error = new Error('boom');
    expect(explainKubernetesError(error, { command: 'get' })).toBe(error);
  });

  it('renames tenant cluster in a pass-through message', () => {
    const explained = explainKubernetesError(
      apiError(500, 'tenant cluster exploded', 'tenant cluster exploded'),
      { command: 'get' }
    ) as AppError;

    expect(explained.message).toBe('Kubernetes cluster exploded');
  });

  it('leaves an unrelated message unchanged', () => {
    const error = apiError(500, 'something else', 'something else');
    expect(explainKubernetesError(error, { command: 'get' })).toBe(error);
  });
});
