import type { TirNotebookItem } from '../../../../src/tir/notebook/index.js';
import type {
  TirNotebookPlan,
  TirNotebookProgress
} from '../../../../src/tir/notebook/types.js';
import type { TirVmCommandResult } from '../../../../src/tir/vm/types.js';
import {
  renderTirVmResult,
  renderVm
} from '../../../../src/tir/vm/formatter.js';

const PLAN: TirNotebookPlan = {
  billing_type: 'hourly',
  gpu: null,
  memory_gb: 8,
  name: 'C3.8GB',
  plan_id: 1565,
  series: 'CPU',
  spot: false,
  vcpu: 4
};

const PROGRESS: TirNotebookProgress = {
  can_relaunch: false,
  message: null,
  percent: 100,
  reason: null,
  stage: 'ready'
};

const ITEM: TirNotebookItem = {
  actions_locked: false,
  add_ons: [],
  app_url: null,
  committed: null,
  created_at: '2026-12-04T09:12:44Z',
  disk_free_gb: 30,
  disk_size_gb: 30,
  egress_ip: null,
  id: 4102,
  image: {
    app: null,
    name: 'Ubuntu',
    registry_id: null,
    type: 'pre-built',
    url: null,
    version: '22.04',
    version_id: 98
  },
  internet_blocked: false,
  launch_flow: 'temporal',
  local_storage_gb: 0,
  location: 'Delhi',
  name: 'web-1',
  plan: PLAN,
  private_ip: '192.168.0.9',
  progress: PROGRESS,
  public_ip: '203.0.113.24',
  recovery_mode: false,
  reserved_ips: [],
  ssh: {
    command: 'ssh root@203.0.113.24',
    enabled: true,
    host: '203.0.113.24',
    user: 'root'
  },
  ssh_keys: [{ id: 701, label: 'laptop' }],
  startup_scripts: [],
  status: 'ready',
  updated_at: '2026-12-04T09:15:00Z',
  vpc: null,
  vpc_ips: []
};

function item(overrides: Partial<TirNotebookItem> = {}): TirNotebookItem {
  return {
    ...ITEM,
    ...overrides,
    image: { ...ITEM.image, ...(overrides.image ?? {}) },
    plan: { ...ITEM.plan, ...(overrides.plan ?? {}) },
    ssh: { ...ITEM.ssh, ...(overrides.ssh ?? {}) }
  };
}

function render(result: TirVmCommandResult): string {
  return renderTirVmResult(result, false);
}

describe('renderTirVmResult', () => {
  it('prints the JSON document unchanged when --json is on', () => {
    const output = renderTirVmResult({ action: 'get', item: ITEM }, true);
    expect(output.endsWith('\n')).toBe(true);
    expect(JSON.parse(output)).toEqual({ action: 'get', item: ITEM });
  });

  it('renders the image and plan tables and their empty states', () => {
    const image = render({ action: 'image-list', items: [] });
    expect(image).toContain('No TIR images found.');

    const imageRows = render({
      action: 'image-list',
      items: [
        {
          app: 'base_os',
          cpu: true,
          description: 'Ubuntu 22.04',
          gpu: false,
          image_id: 9,
          image_name: 'Ubuntu',
          version: '22.04',
          version_id: 98
        }
      ]
    });
    expect(imageRows).toContain('98');
    expect(imageRows).toContain('Ubuntu');

    const plan = render({
      action: 'plan-list',
      image_version_id: null,
      items: []
    });
    expect(plan).toContain('No TIR plans found.');
  });

  it('lists VMs, with and without a GPU, recovery mode and fields', () => {
    const empty = render({ action: 'list', items: [] });
    expect(empty).toContain('No VMs in this project and location');

    const table = render({
      action: 'list',
      items: [
        item({
          created_at: null,
          plan: {
            ...PLAN,
            gpu: { count: 2, memory_gb: 80, type: 'H100' },
            name: null
          },
          private_ip: null,
          public_ip: null,
          recovery_mode: true
        }),
        item({
          plan: { ...PLAN, gpu: { count: 0, memory_gb: null, type: null } }
        })
      ]
    });
    expect(table).toContain('2x H100');
    expect(table).toContain('(recovery mode)');
    expect(table).toContain('Next: e2ectl tir vm get <vmId>');
  });

  it('renders create before, during and after a wait', () => {
    expect(
      render({
        action: 'create',
        cancelled: true,
        items: [],
        waited: false
      })
    ).toContain('Creation cancelled');

    expect(
      render({
        action: 'create',
        cancelled: false,
        items: [item()],
        waited: false
      })
    ).toContain('is starting');

    const waited = render({
      action: 'create',
      cancelled: false,
      items: [item()],
      waited: true
    });
    expect(waited).toContain('VM\n  ID: 4102');
    expect(waited).toContain('Next: e2ectl tir vm get 4102');
  });

  it('renders a delete, cancelled or with a kept address', () => {
    expect(
      render({
        action: 'delete',
        cancelled: true,
        reserved_public_ip: null,
        vm_id: 4102,
        waited: false
      })
    ).toBe('Deletion cancelled.\n');

    expect(
      render({
        action: 'delete',
        cancelled: false,
        reserved_public_ip: null,
        vm_id: 4102,
        waited: false
      })
    ).toBe('Deleted VM 4102.\n');

    expect(
      render({
        action: 'delete',
        cancelled: false,
        reserved_public_ip: '203.0.113.24',
        vm_id: 4102,
        waited: false
      })
    ).toBe('Deleted VM 4102. 203.0.113.24 is kept as a reserved IP.\n');
  });

  it('renders the security group list, empty and with rows', () => {
    expect(
      render({ action: 'security-group-list', items: [], vm_id: 4102 })
    ).toBe('VM 4102 has no security groups.\n');

    const table = render({
      action: 'security-group-list',
      items: [
        { id: 1, name: 'ssh', ssh_port_open: true },
        { id: 2, name: 'web', ssh_port_open: false }
      ],
      vm_id: 4102
    });
    expect(table).toContain('yes');
    expect(table).toContain('no');
  });

  it('renders state results with each wording', () => {
    expect(
      render({
        action: 'start',
        cancelled: true,
        changed: true,
        item: ITEM,
        vm_id: 4102,
        waited: false
      })
    ).toBe('Cancelled; nothing changed.\n');

    expect(
      render({
        action: 'start',
        changed: true,
        disk_size_gb: 100,
        item: ITEM,
        vm_id: 4102,
        waited: false
      })
    ).toBe('Done: VM 4102 (web-1) is Running, disk 100 GB.\n');

    expect(
      render({
        action: 'stop',
        changed: false,
        item: item({ status: 'stopped' }),
        vm_id: 4102,
        waited: false
      })
    ).toBe('Nothing changed: VM 4102 (web-1) is Stopped.\n');
  });

  it('renders each change action, including the cancels', () => {
    expect(
      render({
        action: 'ssh-key-attach',
        cancelled: true,
        done_ids: [],
        ssh_key_ids: [],
        vm_id: 4102
      })
    ).toBe('Cancelled; nothing changed.\n');

    expect(
      render({
        action: 'ssh-key-attach',
        done_ids: [701],
        ssh_key_ids: [701],
        vm_id: 4102
      })
    ).toContain('Attached SSH keys 701');

    expect(
      render({
        action: 'ssh-key-detach',
        done_ids: [],
        ssh_key_ids: [701],
        vm_id: 4102
      })
    ).toContain('were not on VM 4102');

    expect(
      render({
        action: 'ssh-key-detach',
        done_ids: [701],
        ssh_key_ids: [701],
        vm_id: 4102
      })
    ).toContain('Detached SSH keys 701');

    expect(
      render({
        action: 'security-group-attach',
        done_ids: [1],
        security_group_ids: [1],
        vm_id: 4102
      })
    ).toContain('Attached security groups 1');

    expect(
      render({
        action: 'security-group-detach',
        done_ids: [1],
        security_group_ids: [1],
        vm_id: 4102
      })
    ).toContain('Detached security groups 1');

    expect(
      render({
        action: 'reserved-ip-attach',
        done_ids: [77],
        reserved_ip_ids: [77],
        vm_id: 4102
      })
    ).toContain('Attached reserved IP 77');

    expect(
      render({
        action: 'reserved-ip-detach',
        done_ids: [77],
        reserved_ip_ids: [77],
        vm_id: 4102
      })
    ).toContain('Detached reserved IP 77');

    expect(
      render({
        action: 'vpc-attach',
        cancelled: false,
        done_ids: [12],
        private_ip: '192.168.0.9',
        status: 'attached',
        vm_id: 4102,
        vpc_ids: [12]
      })
    ).toContain('; private IP 192.168.0.9');

    expect(
      render({
        action: 'vpc-attach',
        cancelled: false,
        done_ids: [12],
        private_ip: null,
        status: null,
        vm_id: 4102,
        vpc_ids: [12]
      })
    ).toBe('Attached VPC 12 to VM 4102.\n');

    expect(
      render({
        action: 'vpc-detach',
        cancelled: false,
        done_ids: [12],
        private_ip: null,
        status: null,
        vm_id: 4102,
        vpc_ids: [12]
      })
    ).toContain('Detached VPC 12');

    expect(
      render({ action: 'public-ip-detach', cancelled: false, vm_id: 4102 })
    ).toBe('Released the public IP of VM 4102.\n');
  });

  it('renders the remaining list, stage and network fallbacks', () => {
    const list = render({
      action: 'list',
      items: [item({ plan: { ...PLAN, gpu: null } })]
    });
    expect(list).toContain('web-1');

    const bare = renderVm(
      item({
        committed: {
          ends_at: null,
          next_plan_id: null,
          post_commit_behavior: null
        },
        image: { ...ITEM.image, name: null, version: null },
        plan: {
          ...PLAN,
          gpu: { count: 0, memory_gb: null, type: null }
        },
        progress: { ...PROGRESS, stage: 'booting', percent: null },
        vpc: { id: 12, name: null, status: 'attached' }
      })
    );
    expect(bare).toContain('Stage: booting\n');
    expect(bare).toContain('GPU: 0x');
    expect(bare).toContain('Image: \n');

    const named = renderVm(
      item({ image: { ...ITEM.image, name: 'Ubuntu', version: null } })
    );
    expect(named).toContain('Image: Ubuntu');
    expect(bare).toContain('Term ends: \n');
    expect(bare).toContain('At term end: \n');
    expect(bare).toContain('VPC:  (12)');
  });

  it('renders a side change that only carries done ids', () => {
    const output = render({
      action: 'dataset-detach',
      cancelled: false,
      done_ids: [65],
      vm_id: 4102
    });
    expect(output).toBe('Detached datasets 65 from VM 4102.\n');
  });

  it('renders storage and alert side changes for each noun', () => {
    const datasets = render({
      action: 'dataset-attach',
      cancelled: false,
      dataset_ids: [65],
      done_ids: [65],
      mounts: [{ id: 65, path: '/mnt/data' }],
      vm_id: 4102
    });
    expect(datasets).toContain('Attached datasets 65 to VM 4102 at /mnt/data');

    const sfs = render({
      action: 'sfs-detach',
      cancelled: false,
      done_ids: [9],
      sfs_ids: [9],
      vm_id: 4102
    });
    expect(sfs).toBe('Detached SFS 9 from VM 4102.\n');

    const pfs = render({
      action: 'pfs-attach',
      cancelled: true,
      done_ids: [],
      pfs_ids: [5],
      vm_id: 4102
    });
    expect(pfs).toBe('Cancelled; nothing changed.\n');

    const alerts = render({
      action: 'alert-detach',
      alert_ids: [14],
      cancelled: false,
      done_ids: [14],
      mounts: [],
      vm_id: 4102
    });
    expect(alerts).toBe('Detached alerts 14 from VM 4102.\n');
  });
});

describe('renderVm', () => {
  it('prints every block for a fully populated VM', () => {
    const output = renderVm(
      item({
        actions_locked: true,
        committed: {
          ends_at: '2027-01-03T09:35:18Z',
          next_plan_id: 2699,
          post_commit_behavior: 'auto-renew'
        },
        internet_blocked: true,
        local_storage_gb: 500,
        plan: {
          ...PLAN,
          gpu: { count: 1, memory_gb: 80, type: 'H100' },
          memory_gb: 120,
          vcpu: 8
        },
        reserved_ips: [{ id: 77, ip_address: '203.0.113.77' }],
        startup_scripts: [{ id: 5, name: 'boot' }],
        status: 'stopped',
        progress: { ...PROGRESS, stage: null, percent: null, reason: null },
        vpc: { id: 12, name: 'backend', status: 'attached' }
      })
    );

    expect(output).toContain('Locked');
    expect(output).toContain('Blocked');
    expect(output).toContain('Term ends');
    expect(output).toContain('At term end: auto-renew');
    expect(output).toContain('203.0.113.77');
    expect(output).toContain('boot (5)');
    expect(output).toContain('backend (12), Attached');
    expect(output).toContain(
      'Local NVMe: 500 GB at /mnt/local (erased on stop)'
    );
  });

  it('prints the empty and fallback values', () => {
    const output = renderVm(
      item({
        committed: null,
        created_at: null,
        disk_free_gb: null,
        disk_size_gb: null,
        image: { ...ITEM.image, name: null },
        location: null,
        plan: {
          ...PLAN,
          gpu: null,
          memory_gb: null,
          name: null,
          plan_id: null,
          vcpu: null,
          billing_type: null
        },
        private_ip: null,
        progress: {
          can_relaunch: false,
          message: null,
          percent: null,
          reason: 'No capacity',
          stage: null
        },
        public_ip: null,
        reserved_ips: [],
        ssh: { command: null, enabled: true, host: null, user: 'root' },
        ssh_keys: [],
        startup_scripts: [],
        status: 'waiting',
        vpc: null
      })
    );

    expect(output).toContain('Reason: No capacity');
    expect(output).toContain('Image: 22.04');
    expect(output).toContain('Plan:  (plan id ?)');
    expect(output).toContain('GPU: none');
    expect(output).toContain('SSH: when running');
    expect(output).toContain('Public IP: none');
    expect(output).toContain('Private IP: none');
    expect(output).toContain('the project private network');
    expect(output).toContain('SSH keys: none');
    expect(output).toContain('Startup scripts: none');
    expect(output).toContain('Local NVMe: none');
  });

  it('shows the no-address and SSH-off connect states', () => {
    const noAddress = renderVm(
      item({ ssh: { command: null, enabled: true, host: null, user: 'root' } })
    );
    expect(noAddress).toContain('SSH: no address');

    const off = renderVm(
      item({ ssh: { command: null, enabled: false, host: null, user: 'root' } })
    );
    expect(off).toContain('SSH: off (no SSH key)');
  });

  it('labels a terminating VM as deleting and a stopped VM as stopped', () => {
    const deleting = renderVm(
      item({
        status: 'terminating',
        progress: { ...PROGRESS, stage: 'deleting' }
      })
    );
    expect(deleting).toContain('Status: Deleting');

    const stopped = renderVm(item({ status: 'stopped' }));
    expect(stopped).toContain('Status: Stopped');
  });
});
