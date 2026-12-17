import {
  noChangeNote,
  renderTirTrainingClusterResult
} from '../../../../src/tir/training-cluster/formatter.js';
import type {
  TirTrainingClusterCommandResult,
  TirTrainingClusterItem,
  TirTrainingClusterSshKey
} from '../../../../src/tir/training-cluster/types.js';

function item(
  overrides: Partial<TirTrainingClusterItem> = {}
): TirTrainingClusterItem {
  return {
    billing: {
      billing_type: 'hourly',
      committed_days: null,
      committed_until: null,
      currency: 'INR',
      plan_id: 1565,
      post_commit_behavior: null,
      unit_price: 100
    },
    created_at: '2026-12-01T10:00:00Z',
    id: 77,
    image: { name: 'Ubuntu', version: '22.04', version_id: 7 },
    name: 'train',
    nodes: 2,
    plan: {
      gpu: { count: 8, memory: '80GB', type: 'H100' },
      memory: '120GB',
      name: 'GDC.H100',
      vcpu: 32
    },
    private_cluster_name: null,
    ssh: {
      commands: ['ssh root@203.0.113.10'],
      public_ip: '203.0.113.10',
      reserved_ips: [],
      vpc_ip: null
    },
    ssh_keys: [{ id: 1, label: 'laptop' }],
    status: 'ready',
    workers: { ready: 2, total: 2 },
    ...overrides
  };
}

function render(result: TirTrainingClusterCommandResult): string {
  return renderTirTrainingClusterResult(result, false);
}

describe('tir training cluster formatter json', () => {
  it('rewrites ids keys for storage changes and drops key detail', () => {
    const storage = renderTirTrainingClusterResult(
      {
        action: 'sfs-attach',
        done_ids: [1],
        ids: [1],
        training_cluster_id: 77,
        type: 'sfs'
      },
      true
    );
    expect(JSON.parse(storage)).toMatchObject({ sfs_ids: [1] });

    const ssh = renderTirTrainingClusterResult(
      {
        action: 'ssh-key-attach',
        done_ids: [1],
        keys: [{ id: 1, label: 'laptop' }],
        ssh_key_ids: [1],
        training_cluster_id: 77
      },
      true
    );
    expect(JSON.parse(ssh)).not.toHaveProperty('keys');

    const plan = renderTirTrainingClusterResult(
      { action: 'plan-list', items: [], location: 'Delhi' },
      true
    );
    expect(JSON.parse(plan)).toEqual({ action: 'plan-list', items: [] });
  });
});

describe('tir training cluster no-change notes', () => {
  const base = {
    cancelled: false,
    changed: false,
    item: item(),
    training_cluster_id: 77,
    waited: false
  };

  it('returns nothing for an unchanged status that is not a change', () => {
    expect(noChangeNote({ action: 'get', item: item() })).toBeUndefined();
  });

  it('returns nothing when changed or cancelled', () => {
    expect(
      noChangeNote({ ...base, action: 'terminate', changed: true })
    ).toBeUndefined();
    expect(
      noChangeNote({ ...base, action: 'terminate', cancelled: true })
    ).toBeUndefined();
  });

  it('names the action for each unchanged change', () => {
    expect(noChangeNote({ ...base, action: 'terminate' })).toContain(
      'nothing changed'
    );
    expect(
      noChangeNote({
        ...base,
        action: 'scale',
        nodes: { before: 2, after: 2 },
        removed_node_names: []
      })
    ).toContain('already has 2 nodes');
    expect(
      noChangeNote({ ...base, action: 'update', change: 'image' })
    ).toContain('already runs image version 7');
    expect(
      noChangeNote({ ...base, action: 'restart', scope: 'login' })
    ).toBeUndefined();
  });
});

describe('tir training cluster list and detail', () => {
  it('names empty lists', () => {
    expect(
      render({ action: 'plan-list', items: [], location: 'Delhi' })
    ).toContain('No training cluster plans');
    expect(render({ action: 'image-list', items: [] })).toContain(
      'No training cluster images'
    );
    expect(render({ action: 'list', items: [] })).toContain(
      'No training clusters found'
    );
  });

  it('prints plans with and without prices and free nodes', () => {
    expect(
      render({
        action: 'plan-list',
        location: 'Delhi',
        items: [
          {
            available: true,
            available_nodes: 4,
            committed: [{ days: 30, plan_id: 9, price: 100 }],
            currency: 'INR',
            gpu: null,
            hourly: { plan_id: 1, price: 210 },
            memory: '120GB',
            name: 'GDC.H100',
            series: 'GPU',
            sku_id: 1,
            variant: 'indiaai',
            vcpu: 32
          },
          {
            available: false,
            available_nodes: null,
            committed: [{ days: null, plan_id: 10, price: null }],
            currency: null,
            gpu: { count: null, memory: null, type: 'H100' },
            hourly: null,
            memory: null,
            name: 'No price',
            series: 'GPU',
            sku_id: null,
            variant: null,
            vcpu: null
          }
        ] as never
      })
    ).toContain('GDC.H100');
  });

  it('prints images and clusters', () => {
    expect(
      render({
        action: 'image-list',
        items: [
          {
            description: 'Ubuntu',
            image_id: 1,
            image_name: 'Ubuntu',
            version: '22.04',
            version_id: 7
          }
        ]
      })
    ).toContain('22.04');
    expect(render({ action: 'list', items: [item()] })).toContain('8x H100');
  });

  it('prints detail with commands and without ssh detail', () => {
    expect(render({ action: 'get', item: item() })).toContain('Connect:');
    expect(
      render({
        action: 'get',
        item: item({
          billing: {
            billing_type: 'committed',
            committed_days: 30,
            committed_until: '2027-01-01',
            currency: 'INR',
            plan_id: 1565,
            post_commit_behavior: 'hourly',
            unit_price: null
          },
          image: null,
          plan: {
            gpu: { count: null, memory: null, type: 'H100' },
            memory: null,
            name: null,
            vcpu: null
          },
          ssh: { commands: [], public_ip: null, reserved_ips: [], vpc_ip: null }
        })
      })
    ).toContain('login address is not ready');
  });

  it('prints create states', () => {
    expect(
      render({
        action: 'create',
        billing: { billing_type: 'hourly' },
        cancelled: true,
        items: [],
        security_group_id: 1,
        waited: false
      })
    ).toContain('Create cancelled');
    expect(
      render({
        action: 'create',
        billing: { billing_type: 'hourly' },
        cancelled: false,
        items: [item()],
        security_group_id: 1,
        waited: false
      })
    ).toContain('is Ready');
    expect(
      render({
        action: 'create',
        billing: { billing_type: 'hourly' },
        cancelled: false,
        items: [item()],
        security_group_id: 1,
        waited: true
      })
    ).toContain('Connect:');
  });

  it('prints delete states', () => {
    expect(
      render({
        action: 'delete',
        cancelled: true,
        training_cluster_id: 77,
        waited: false
      })
    ).toContain('Deletion cancelled');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        training_cluster_id: 77,
        waited: false
      })
    ).toContain('Deleted training cluster 77');
  });
});

describe('tir training cluster changes', () => {
  const base = {
    cancelled: false,
    changed: true,
    item: item(),
    training_cluster_id: 77,
    waited: false
  };

  it('prints a cancelled change', () => {
    expect(render({ ...base, action: 'terminate', cancelled: true })).toContain(
      'Cancelled'
    );
  });

  it('prints state changes for every kind', () => {
    expect(render({ ...base, action: 'terminate' })).toContain(
      'Billing has stopped'
    );
    expect(render({ ...base, action: 'terminate', waited: true })).toContain(
      'is terminated'
    );
    expect(
      render({
        ...base,
        action: 'scale',
        nodes: { after: 4, before: 2 },
        removed_node_names: []
      })
    ).toContain('from 2 to 4 nodes');
    expect(
      render({
        ...base,
        action: 'scale',
        nodes: { after: 4, before: 2 },
        removed_node_names: [],
        waited: true
      })
    ).toContain('now has 4 nodes');
    expect(render({ ...base, action: 'restart', scope: 'login' })).toContain(
      'login service'
    );
    expect(render({ ...base, action: 'restart', scope: 'compute' })).toContain(
      ' compute '
    );
    expect(render({ ...base, action: 'update', change: 'image' })).toContain(
      'Updating the image'
    );
    expect(render({ ...base, action: 'update', change: 'billing' })).toContain(
      'committed billing'
    );
    expect(
      render({ ...base, action: 'update', change: 'billing', changed: false })
    ).toContain('is Ready');
  });

  it('prints ssh key changes', () => {
    expect(
      render({
        ...base,
        action: 'ssh-key-attach',
        done_ids: [1],
        keys: [{ id: 1, label: 'laptop' }],
        ssh_key_ids: [1]
      })
    ).toContain('Attached SSH keys 1.');
    expect(
      render({
        ...base,
        action: 'ssh-key-detach',
        done_ids: [],
        keys: [],
        ssh_key_ids: [1]
      })
    ).toContain('Nothing changed.');
  });

  it('prints node lists, reboots and jobs', () => {
    expect(
      render({ action: 'node-list', items: [], training_cluster_id: 77 })
    ).toContain('No nodes reported yet');
    expect(
      render({
        action: 'node-list',
        training_cluster_id: 77,
        items: [
          {
            gpu: { available: 2, total: 8 },
            name: 'node-1',
            slurm_name: 'c1',
            state: 'idle',
            status: 'ready',
            xid_errors: [{ code: 79, gpu: '0', message: 'xid' }]
          },
          {
            gpu: { available: null, total: null },
            name: 'node-2',
            slurm_name: null,
            state: null,
            status: null,
            xid_errors: []
          }
        ]
      })
    ).toContain('2/8');
    expect(
      render({
        action: 'node-reboot',
        cancelled: false,
        node_name: 'node-1',
        training_cluster_id: 77
      })
    ).toContain('is rebooting');
    expect(
      render({
        action: 'job-list',
        counts: {},
        items: [],
        training_cluster_id: 77
      })
    ).toBe('No jobs.\n');
    expect(
      render({
        action: 'job-list',
        counts: { running: 1 },
        items: [],
        training_cluster_id: 77
      })
    ).toContain('(running 1)');
    expect(
      render({
        action: 'job-list',
        counts: { running: 1 },
        training_cluster_id: 77,
        items: [
          {
            gpus: 8,
            job_id: 1,
            name: 'train',
            nodes: '2',
            partition: 'gpu',
            platform_health_check: true,
            priority: null,
            run_time: '00:10',
            state: 'RUNNING',
            time_limit: '1:00',
            user: 'alice'
          },
          {
            gpus: null,
            job_id: 2,
            name: 'job',
            nodes: null,
            partition: null,
            platform_health_check: false,
            priority: null,
            run_time: null,
            state: null,
            time_limit: null,
            user: null
          }
        ]
      })
    ).toContain('Platform check (train)');
  });

  it('prints storage lists and changes', () => {
    expect(
      render({ action: 'sfs-list', items: [], training_cluster_id: 77 })
    ).toContain('No SFS mounted');
    expect(
      render({
        action: 'dataset-list',
        training_cluster_id: 77,
        items: [
          {
            holds_login_homes: false,
            id: 1,
            mount_path: '/data',
            name: 'data',
            read_only: true
          }
        ]
      })
    ).toContain('/data');
    expect(
      render({
        action: 'sfs-attach',
        done_ids: [1],
        ids: [1],
        training_cluster_id: 77,
        type: 'sfs'
      })
    ).toContain('Attached SFS 1');
    expect(
      render({
        action: 'pfs-detach',
        done_ids: [2],
        ids: [2],
        training_cluster_id: 77,
        type: 'pfs'
      })
    ).toContain('Detached PFS 2');
  });

  it('renders nothing for an unknown action', () => {
    expect(render({ action: 'unknown' } as never)).toBe('');
  });
});

describe('tir training cluster formatter edge cases', () => {
  it('describes an unchanged change whose item is missing', () => {
    const base = {
      cancelled: false,
      changed: false,
      item: null,
      training_cluster_id: 77,
      waited: false
    };
    expect(noChangeNote({ ...base, action: 'terminate' })).toBe(
      'Training cluster 77 is already ; nothing changed.'
    );
    expect(noChangeNote({ ...base, action: 'update', change: 'image' })).toBe(
      'Training cluster 77 already runs image version ; nothing changed.'
    );
    expect(render({ ...base, action: 'terminate' })).toContain(
      'Training cluster 77 is'
    );
  });

  it('prints detail with no ssh keys, no created date and no login address', () => {
    const bare = item();
    const output = render({
      action: 'get',
      item: {
        ...bare,
        billing: {
          ...bare.billing,
          billing_type: null,
          plan_id: null,
          unit_price: null
        },
        created_at: null,
        image: { name: null, version: null, version_id: 9 },
        ssh: { commands: [], public_ip: null, reserved_ips: [], vpc_ip: null },
        ssh_keys: undefined as unknown as TirTrainingClusterSshKey[]
      }
    });
    expect(output).toContain('login address is not ready');
    expect(output).toContain('plan ?');
    expect(output).toContain('(9)');
  });

  it('prints clusters whose billing type and created date are missing', () => {
    const bare = item();
    const output = render({
      action: 'list',
      items: [
        {
          ...bare,
          billing: { ...bare.billing, billing_type: null },
          created_at: null
        },
        {
          ...bare,
          id: 78,
          plan: {
            ...bare.plan,
            gpu: { count: null, memory: null, type: 'H100' }
          }
        },
        {
          ...bare,
          id: 79,
          plan: { ...bare.plan, gpu: null }
        }
      ]
    });
    expect(output).toContain('78');
    expect(output).toContain('H100');
  });

  it('prints plans with no hourly price and committed prices missing their terms', () => {
    const output = render({
      action: 'plan-list',
      location: 'Delhi',
      items: [
        {
          available: true,
          available_nodes: null,
          committed: [{ days: null, plan_id: 2, price: null }],
          currency: null,
          gpu: null,
          hourly: null,
          memory: null,
          name: 'CPU',
          series: 'CPU',
          sku_id: null,
          variant: null,
          vcpu: null
        },
        {
          available: true,
          available_nodes: 2,
          committed: [],
          currency: null,
          gpu: { count: null, memory: null, type: 'H100' },
          hourly: { plan_id: 3, price: null },
          memory: null,
          name: 'GPU',
          series: 'GPU',
          sku_id: null,
          variant: 'e2e',
          vcpu: null
        }
      ]
    });
    expect(output).toContain('2: ? days, ?');
    expect(output).toContain('GPU');
  });

  it('prints storage rows with no mount path and read-write, and a detach with no keys', () => {
    expect(
      render({
        action: 'sfs-list',
        training_cluster_id: 77,
        items: [
          {
            holds_login_homes: false,
            id: 1,
            mount_path: null,
            name: 'home',
            read_only: false
          }
        ]
      })
    ).toContain('home');
    expect(
      render({
        action: 'ssh-key-detach',
        done_ids: [],
        keys: [],
        ssh_key_ids: [],
        training_cluster_id: 77
      })
    ).toContain('Nothing changed.');
    expect(
      render({
        action: 'ssh-key-detach',
        done_ids: [1],
        keys: [{ id: 1, label: 'laptop' }],
        ssh_key_ids: [1],
        training_cluster_id: 77
      })
    ).toContain('Detached SSH keys 1');
  });

  it('prints a committed cluster whose term fields are missing', () => {
    const bare = item();
    const output = render({
      action: 'get',
      item: {
        ...bare,
        billing: {
          ...bare.billing,
          billing_type: 'committed',
          committed_until: null,
          post_commit_behavior: null
        }
      }
    });
    expect(output).toContain('until ?, then ?');
    expect(output).toContain('at 100 INR');
  });
});
