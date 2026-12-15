import { renderTirAutoscaleGroupResult } from '../../../../src/tir/autoscale-group/formatter.js';
import {
  toAutoscaleGroupItem,
  toNodeMetrics
} from '../../../../src/tir/autoscale-group/mappers.js';
import type { TirAutoscaleGroupCommandResult } from '../../../../src/tir/autoscale-group/index.js';
import { REPLICA, SCHEDULE, group } from './harness.js';

function human(result: TirAutoscaleGroupCommandResult): string {
  return renderTirAutoscaleGroupResult(result, false);
}

const ITEM = toAutoscaleGroupItem(
  group({ replicas: [REPLICA], scheduled_policies: [SCHEDULE] })
);

describe('tir autoscale-group human output', () => {
  it('prints one deterministic JSON document', () => {
    const text = renderTirAutoscaleGroupResult(
      { action: 'get', item: ITEM },
      true
    );
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toMatchObject({
      action: 'get',
      item: { id: 501 }
    });
  });

  it('prints the list and the empty list', () => {
    const text = human({ action: 'list', items: [ITEM] });
    expect(text).toContain('Group');
    expect(text).not.toContain('Pool');
    expect(text).toContain('web-pool-7f3a9c');
    expect(text).toContain('2-5');
    expect(human({ action: 'list', items: [] })).toBe(
      'No Auto Scaling Groups match.\n'
    );
    const ready = toAutoscaleGroupItem(
      group({ active_node_count: 3, ready_count: 2 })
    );
    expect(human({ action: 'list', items: [ready] })).toContain('3/2');
  });

  it('prints a group block with its VMs', () => {
    const text = human({ action: 'get', item: ITEM });
    for (const line of [
      'Auto Scaling Group 501',
      '  Group name: web-pool-7f3a9c',
      '  Status: running',
      '  Plan: 4 vCPU · 8 GB RAM (plan 1565)',
      '  Image: web-image-2026-12-01, Ubuntu 22.04 (snapshot 8801)',
      '  Source VM: 4102 (web-1)',
      '  Disk: 50 GB',
      '  Capacity: 2-5 VMs (standing 2-5); 1 running, 2 ready, target 2',
      '  Scaling: Usage-based · CPU; target CPU 60%; stabilization out 150s, in 600s',
      '  Health: vm_status; every 30s, 3 failures to replace',
      '  Cost: 25.4 to 63.5 INR an hour; up to 46355 a month (estimate)',
      '  Schedules: 1',
      'VMs'
    ]) {
      expect(text).toContain(line);
    }
  });

  it('shows the VM private and public IP columns, not a VPC IP column', () => {
    // Default network, as the sweep saw it: only the VPC IP came back, so it
    // must appear as the Private IP, with the public IP in its own column.
    const defaultNet = toAutoscaleGroupItem(
      group({
        replicas: [
          {
            ...REPLICA,
            private_ip: null,
            public_ip: '205.147.102.76',
            vpc_ip: '10.0.213.132'
          }
        ],
        vpc_id: null
      })
    );
    const text = human({ action: 'get', item: defaultNet });
    expect(text).not.toContain('VPC IP');
    expect(text).toContain('10.0.213.132');
    expect(text).toContain('205.147.102.76');

    // On a VPC the private column is the VPC IP.
    const onVpc = toAutoscaleGroupItem(
      group({
        replicas: [
          { ...REPLICA, private_ip: '172.16.0.9', vpc_ip: '172.20.0.8' }
        ],
        vpc_id: 12
      })
    );
    const vpcText = human({ action: 'get', item: onVpc });
    expect(vpcText).toContain('172.20.0.8');
    expect(vpcText).not.toContain('172.16.0.9');

    // A VM whose VPC IP is not stored yet shows blank, never its pod IP, even
    // on the project default VPC (vpc_id null), as the console does.
    const pending = toAutoscaleGroupItem(
      group({
        replicas: [{ ...REPLICA, private_ip: '172.16.0.9', vpc_ip: null }],
        vpc_id: null
      })
    );
    expect(human({ action: 'get', item: pending })).not.toContain('172.16.0.9');
  });

  it('prints the creating, failed, held and scheduled states', () => {
    const creating = toAutoscaleGroupItem(
      group({
        stage: 'creating_vmpool',
        stage_message: 'Creating scale group',
        stage_percent: 40,
        status: 'Creating'
      })
    );
    expect(human({ action: 'get', item: creating })).toContain(
      'Status: creating (Creating scale group, 40%)'
    );
    const failed = toAutoscaleGroupItem(
      group({ failure_kind: 'quota', status: 'Failed' })
    );
    expect(human({ action: 'get', item: failed })).toContain(
      'Status: failed: An account limit stopped the launch.'
    );
    const held = toAutoscaleGroupItem(
      group({
        active_window_ends_at: '2026-12-08T17:00:00Z',
        health_check_port: 8080,
        health_check_type: 'tcp',
        in_cooldown: true,
        cooldown_seconds_remaining: 42,
        manual_override_ends_at: '2026-12-08T12:03:00Z',
        manual_override_min_replicas: 4,
        memory_threshold_percent: 70,
        network_threshold_bytes_per_sec: 5_000_000,
        policy_type: 'elastic_combined',
        pricing: null,
        scale_mode: 'both',
        vpc_id: 12
      })
    );
    const text = human({ action: 'get', item: held });
    expect(text).toContain('Schedule window ends: 2026-12-08T17:00:00Z');
    expect(text).toContain('Manual hold: 4 VMs until 2026-12-08T12:03:00Z');
    expect(text).toContain(
      'Usage-based and scheduled · CPU + memory; target CPU 60%, memory 70%, network 5 MB/s'
    );
    expect(text).toContain('Health: tcp port 8080');
    expect(text).toContain('Cooldown: active, 42s left');
    expect(text).toContain('VPC ID: 12');
    const http = toAutoscaleGroupItem(
      group({
        health_check_path: '/ok',
        health_check_port: 80,
        health_check_type: 'http',
        scale_mode: 'scheduled',
        policy_type: 'scheduled'
      })
    );
    const httpText = human({ action: 'get', item: http });
    expect(httpText).toContain('Health: http HTTP port 80 /ok');
    expect(httpText).toContain('Scaling: Scheduled');
  });

  it('prints the writes in one line each', () => {
    expect(human({ action: 'create', items: [ITEM], waited: false })).toContain(
      'Creating Auto Scaling Group 501 (web-pool). Follow it with e2ectl tir autoscale-group get 501'
    );
    expect(human({ action: 'create', items: [ITEM], waited: true })).toContain(
      'Created Auto Scaling Group 501 (web-pool).'
    );
    const base = { autoscale_group_id: 501, item: ITEM };
    expect(
      human({ ...base, action: 'update', changed: true, waited: false })
    ).toBe('Updated Auto Scaling Group 501 (web-pool).\n');
    expect(
      human({ ...base, action: 'update', changed: false, waited: false })
    ).toBe('Auto Scaling Group 501 (web-pool) was not changed.\n');
    expect(
      human({ ...base, action: 'resize', changed: true, waited: false })
    ).toBe('Resizing Auto Scaling Group 501 (web-pool).\n');
    expect(
      human({ ...base, action: 'resize', changed: false, waited: false })
    ).toContain('was not resized');
    expect(
      human({ ...base, action: 'start', changed: true, waited: true })
    ).toContain('Started');
    expect(
      human({ ...base, action: 'start', changed: true, waited: false })
    ).toContain('Starting');
    expect(
      human({ ...base, action: 'stop', changed: true, waited: true })
    ).toContain('Stopped');
    expect(
      human({ ...base, action: 'stop', changed: true, waited: false })
    ).toContain('Stopping');
    expect(
      human({ ...base, action: 'relaunch', changed: true, waited: true })
    ).toContain('Relaunched');
    expect(
      human({ ...base, action: 'relaunch', changed: true, waited: false })
    ).toContain('Relaunching');
    expect(
      human({ ...base, action: 'stop', changed: false, waited: false })
    ).toContain('was not changed');
    expect(
      human({
        action: 'delete',
        autoscale_group_id: 501,
        cancelled: false,
        waited: true
      })
    ).toBe('Deleted Auto Scaling Group 501.\n');
    expect(
      human({
        action: 'delete',
        autoscale_group_id: 501,
        cancelled: false,
        waited: false
      })
    ).toBe('Deleting Auto Scaling Group 501.\n');
    expect(
      human({
        action: 'security-group-attach',
        autoscale_group_id: 501,
        done_ids: [],
        security_group_ids: [1]
      })
    ).toBe('Nothing changed.\n');
    expect(
      human({
        action: 'alert-detach',
        alert_ids: [61],
        autoscale_group_id: 501,
        done_ids: [61]
      })
    ).toBe('Detached: 61.\n');
  });

  it('prints nodes, terminated nodes and metrics with the series note', () => {
    const nodes = human({
      action: 'node-list',
      autoscale_group_id: 501,
      items: ITEM.nodes ?? [],
      terminated: false
    });
    expect(nodes).toContain('203.0.113.10');
    expect(nodes).toContain('41.23');
    expect(
      human({
        action: 'node-list',
        autoscale_group_id: 501,
        items: [],
        terminated: false
      })
    ).toBe('No VMs are running in this group.\n');
    expect(
      human({
        action: 'node-list',
        autoscale_group_id: 501,
        items: [
          {
            created_at: 'a',
            name: 'web-3',
            terminated_at: 'b',
            termination_reason: 'scale_in'
          }
        ],
        terminated: true
      })
    ).toContain('scale_in');

    const metrics = toNodeMetrics(
      {
        cpu_utilization: [[1765184400, 41.5]],
        nodes: [{ name: 'web-0', status: 'Running' }],
        selected_node: 'web-0'
      },
      '1h'
    );
    const text = human({
      action: 'node-metric-list',
      autoscale_group_id: 501,
      interval: '1h',
      item: metrics
    });
    expect(text).toContain('Last values for web-0 over 1h:');
    expect(text).toContain('CPU: 41.5%');
    expect(text).toContain('CPU load: -');
    expect(text).toContain('Use --json for the series.');
    expect(
      human({
        action: 'node-metric-list',
        autoscale_group_id: 501,
        interval: '1h',
        item: { ...metrics, metrics_pending: true }
      })
    ).toContain('Charts are not ready yet');
    expect(
      human({
        action: 'node-metric-list',
        autoscale_group_id: 501,
        interval: '1h',
        item: { ...metrics, nodes: [], selected_node: null }
      })
    ).toBe('No VMs are running in this group.\n');

    const pool = human({
      action: 'metric-list',
      autoscale_group_id: 501,
      interval: '7d',
      item: {
        cpu_utilization: [],
        current_cpu_percent: 40,
        current_memory_percent: null,
        current_network_bytes_per_sec: 1500,
        generated_at: null,
        instance_count: [{ label: null, time: null, value: 3 }],
        interval: '7d',
        memory: [],
        memory_unit: null,
        network: [],
        window_avg_peak: null
      }
    });
    expect(pool).toContain('Group averages over 7d:');
    expect(pool).toContain('Memory: -');
    expect(pool).toContain('Network: 1500 bytes/s per VM');
    expect(pool).toContain('VMs: 3');
  });

  it('prints activity with the truncation note', () => {
    const text = human({
      action: 'activity-list',
      autoscale_group_id: 501,
      items: [
        {
          band_after: null,
          band_before: null,
          completed_at: null,
          duration_seconds: null,
          event_type: 'scale_up',
          from_replicas: 2,
          id: 1,
          kind: 'scale_event',
          occurred_at: 't1',
          scheduled_policy: null,
          to_replicas: 3,
          trigger_metric: 'cpu',
          trigger_target: 60,
          trigger_value: 80,
          triggered_by: 'metric'
        },
        {
          action: 'edited',
          description: 'CPU threshold 60% → 70%',
          id: 2,
          kind: 'audit_log',
          message: 'Scale Group settings updated',
          occurred_at: 't2'
        }
      ],
      limit: 2,
      truncated: true
    });
    expect(text).toContain('2→3');
    expect(text).toContain('Scale Group settings updated: CPU threshold');
    expect(text).toContain(
      'Showing the most recent 2; use `--limit 0` for all.'
    );
    expect(
      human({
        action: 'activity-list',
        autoscale_group_id: 501,
        items: [],
        limit: 50,
        truncated: false
      })
    ).toBe('No activity yet.\n');
  });

  it('prints schedules, keys, security groups, VPC, alerts and load balancers', () => {
    const schedule = ITEM.schedules[0]!;
    const schedules = human({
      action: 'schedule-list',
      autoscale_group_id: 501,
      items: [schedule]
    });
    expect(schedules).toContain('0 9 * * 1-5');
    expect(schedules).toContain('8h');
    for (const [hold, text] of [
      [null, 'permanent'],
      [86400, '1d'],
      [600, '10m'],
      [90, '90s']
    ] as const) {
      expect(
        human({
          action: 'schedule-list',
          autoscale_group_id: 501,
          items: [{ ...schedule, enabled: false, hold_seconds: hold }]
        })
      ).toContain(text);
    }
    expect(
      human({
        action: 'schedule-create',
        autoscale_group_id: 501,
        items: [schedule],
        waited: false
      })
    ).toContain('Added schedule 91 to Auto Scaling Group 501.');
    expect(
      human({
        action: 'schedule-update',
        autoscale_group_id: 501,
        changed: true,
        item: schedule,
        schedule_id: 91,
        waited: false
      })
    ).toContain('Updated schedule 91.');
    expect(
      human({
        action: 'schedule-update',
        autoscale_group_id: 501,
        changed: false,
        item: schedule,
        schedule_id: 91,
        waited: false
      })
    ).toBe('Schedule 91 was not changed.\n');
    expect(
      human({
        action: 'schedule-delete',
        autoscale_group_id: 501,
        cancelled: false,
        schedule_id: 91,
        waited: false
      })
    ).toBe('Deleted schedule 91 from Auto Scaling Group 501.\n');
    expect(
      human({
        action: 'ssh-key-list',
        autoscale_group_id: 501,
        items: [{ label: 'laptop', public_key: 'ssh-ed25519 AAAA' }]
      })
    ).toContain('laptop');
    expect(
      human({
        action: 'security-group-list',
        autoscale_group_id: 501,
        items: [
          {
            active: true,
            id: 3301,
            name: 'ssh',
            ssh_group: true,
            ssh_port_open: false
          }
        ]
      })
    ).toContain('3301');
    expect(
      human({ action: 'vpc-get', autoscale_group_id: 501, item: null })
    ).toBe("This group is on the project's default network.\n");
    const vpc = {
      replicas: [{ ip_address: '192.168.0.10', name: 'web-0' }],
      replicas_loaded: true,
      status: 'attached',
      subnet_cidr: '192.168.0.0/23',
      subnet_name: 'backend-subnet',
      vpc_id: 12,
      vpc_name: 'backend'
    };
    expect(
      human({ action: 'vpc-get', autoscale_group_id: 501, item: vpc })
    ).toContain('192.168.0.10');
    expect(
      human({
        action: 'vpc-get',
        autoscale_group_id: 501,
        item: { ...vpc, replicas_loaded: false }
      })
    ).toContain('could not be read');
    expect(
      human({
        action: 'alert-list',
        autoscale_group_id: 501,
        items: [
          {
            alert: {
              id: 61,
              metric_type: 'CPU',
              name: 'cpu-high',
              operator: '>',
              severity: 'Critical',
              threshold_value: 90
            },
            created_at: null,
            firing_since: null,
            id: 77,
            is_firing: true
          }
        ]
      })
    ).toContain('> 90');
    expect(
      human({
        action: 'load-balancer-list',
        autoscale_group_id: 501,
        items: [],
        pool_name: 'p'
      })
    ).toBe('No load balancer sends traffic to this group.\n');
    expect(
      human({
        action: 'load-balancer-list',
        autoscale_group_id: 501,
        items: [
          {
            load_balancer: { id: 9001, name: 'web-lb', status: 'running' },
            serving: true,
            backend_group: { id: 4, name: 'web' }
          }
        ],
        pool_name: 'p'
      })
    ).toContain('web-lb');
  });

  it('prints the plan table', () => {
    const text = human({
      action: 'plan-list',
      items: [
        {
          available: true,
          available_nodes: null,
          committed: [],
          currency: 'INR',
          gpu: null,
          hourly: { plan_id: 1565, price: 12.5 },
          memory: '8 GB',
          name: 'C3.4',
          series: 'CPU',
          sku_id: 30,
          variant: null,
          vcpu: 4
        }
      ]
    });
    expect(text).toContain('1565');
    expect(text).toContain('12.5 INR');
    expect(human({ action: 'plan-list', items: [] })).toBe(
      'No hourly CPU VM plans are offered here.\n'
    );
  });
});
