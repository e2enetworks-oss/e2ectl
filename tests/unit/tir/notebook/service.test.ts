import { AppError } from '../../../../src/core/errors.js';
import {
  parseNotebookMountFlag,
  readCompute,
  tirNotebookStatusLabel,
  toTirNotebookItem,
  type TirComputeRef,
  type TirNotebookClient
} from '../../../../src/tir/notebook/index.js';
import { NOTEBOOK } from './fixtures.js';

const REF: TirComputeRef = {
  id: 4821,
  kind: 'container',
  location: 'Delhi',
  projectId: '91011'
};

function clientReturning(
  getNotebook: TirNotebookClient['getNotebook']
): TirNotebookClient {
  return { getNotebook } as unknown as TirNotebookClient;
}

describe('toTirNotebookItem', () => {
  it('builds the container object from the API detail', () => {
    expect(toTirNotebookItem(NOTEBOOK)).toEqual({
      actions_locked: false,
      add_ons: [
        { name: 'tensorboard', url: 'https://notebooks.example.com/tb/4821' }
      ],
      app_url: 'https://notebooks.example.com/4821/lab',
      committed: null,
      created_at: '2026-12-04T09:35:18Z',
      disk_free_gb: 200,
      disk_size_gb: 200,
      egress_ip: '198.51.100.7',
      id: 4821,
      image: {
        app: 'jupyter_labs',
        name: 'PyTorch',
        registry_id: null,
        type: 'pre-built',
        url: null,
        version: '2.8',
        version_id: 12
      },
      internet_blocked: false,
      launch_flow: null,
      local_storage_gb: 0,
      location: 'Delhi',
      name: 'train-1',
      plan: {
        billing_type: 'hourly',
        gpu: { count: 1, memory_gb: 32, type: 'V100' },
        memory_gb: 120,
        name: 'GDC.V100-8.120GB',
        plan_id: 1565,
        series: 'GPU',
        spot: false,
        vcpu: 8
      },
      private_ip: null,
      progress: null,
      public_ip: '203.0.113.10',
      recovery_mode: false,
      reserved_ips: [],
      ssh: {
        command: 'ssh root@203.0.113.10',
        enabled: true,
        host: '203.0.113.10',
        user: 'root'
      },
      ssh_keys: [{ id: 77, label: 'laptop' }],
      startup_scripts: [{ id: 9, name: 'setup-env' }],
      status: 'ready',
      updated_at: '2026-12-04T09:37:01Z',
      vpc: null,
      vpc_ips: []
    });
  });

  it('maps the egress gateway address, and an empty one to null', () => {
    expect(toTirNotebookItem(NOTEBOOK).egress_ip).toBe('198.51.100.7');
    expect(
      toTirNotebookItem({ ...NOTEBOOK, egress_gateway_ip: '' }).egress_ip
    ).toBeNull();
    expect(
      toTirNotebookItem({ id: 1, name: 'bare', status: 'ready' }).egress_ip
    ).toBeNull();
  });

  it('reads the same notebook object for a VM without diverging', () => {
    const container = toTirNotebookItem(NOTEBOOK);
    const vm = toTirNotebookItem({
      ...NOTEBOOK,
      kind: 'vm',
      launch_flow: 'temporal',
      progress: {
        can_relaunch: true,
        message: 'Starting your VM',
        percent: 50,
        reason: null,
        stage: 'Saving Image'
      },
      rescue_mode: true,
      tir_vpc: {
        ip_address: '172.16.0.9',
        status: 'Attached',
        vpc_id: 12,
        vpc_name: 'backend'
      },
      vpc_private_ip: '172.16.0.9'
    });

    expect(vm).toMatchObject({
      id: 4821,
      name: 'train-1',
      private_ip: '172.16.0.9',
      progress: {
        can_relaunch: true,
        message: 'Starting your VM',
        percent: 50,
        reason: null,
        stage: 'saving_image'
      },
      recovery_mode: true,
      status: 'ready',
      vpc: { id: 12, name: 'backend', status: 'attached' }
    });

    // One normalizer: outside the VM-only keys the two objects are equal,
    // so a divergence in any shared field fails this test.
    const vmOnlyKeys = [
      'launch_flow',
      'private_ip',
      'progress',
      'recovery_mode',
      'vpc'
    ];
    const withoutVmKeys = (item: typeof container): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(item).filter(([key]) => !vmOnlyKeys.includes(key))
      );
    expect(withoutVmKeys(vm)).toEqual(withoutVmKeys(container));
  });

  it('never carries owner fields, including the nested ones', () => {
    const withOwners = {
      ...NOTEBOOK,
      reserve_ip: [
        {
          id: 5,
          ip_address: '198.51.100.7',
          reserved_by: { email: 'owner@example.com' }
        }
      ]
    } as unknown as typeof NOTEBOOK;
    const text = JSON.stringify(toTirNotebookItem(withOwners));
    expect(text).not.toContain('created_by');
    expect(text).not.toContain('someone@example.com');
    expect(text).not.toContain('reserved_by');
    expect(text).not.toContain('owner@example.com');
    expect(text).not.toContain('ssh-ed25519 AAAA laptop');
  });

  it.each([
    ['ready', 'ready'],
    ['waiting', 'waiting'],
    ['terminating', 'terminating'],
    ['Pending', 'pending'],
    ['Done', 'done'],
    ['Saving Image', 'saving_image'],
    ['Backing Up', 'backing_up'],
    ['Restoring', 'restoring'],
    ['Some New-State', 'some_new_state']
  ])('keeps status %s as %s', (status, expected) => {
    expect(toTirNotebookItem({ ...NOTEBOOK, status }).status).toBe(expected);
  });

  it('picks the SSH host from the public, then reserved, then VPC IP', () => {
    const reserved = [{ id: 5, ip_address: '198.51.100.7' }];
    const vpc = [{ id: 6, ip_address: '198.51.100.8' }];

    expect(
      toTirNotebookItem({ ...NOTEBOOK, public_ip: '', reserve_ip: reserved })
        .ssh.command
    ).toBe('ssh root@198.51.100.7');
    expect(
      toTirNotebookItem({ ...NOTEBOOK, public_ip: '', vpc_ips: vpc }).ssh
        .command
    ).toBe('ssh root@198.51.100.8');
    expect(toTirNotebookItem({ ...NOTEBOOK, public_ip: '' }).ssh).toMatchObject(
      { command: null, host: null }
    );
  });

  it('shows no SSH command or app URL while stopped or without keys', () => {
    const stopped = toTirNotebookItem({ ...NOTEBOOK, status: 'stopped' });
    expect(stopped.ssh.command).toBeNull();
    expect(stopped.app_url).toBeNull();
    expect(
      toTirNotebookItem({ ...NOTEBOOK, is_ssh_enabled: false }).ssh.command
    ).toBeNull();
  });

  it('maps committed_info, the registry id and the flags', () => {
    const item = toTirNotebookItem({
      ...NOTEBOOK,
      committed_info: {
        end_date: '2027-01-03T09:35:18Z',
        next_sku_item_price: { plan: { sku_item_price_id: 2699 } },
        updation_policy: 'auto_terminate'
      },
      e2e_registry_id: '301',
      is_actions_disabled: true,
      is_internet_blocked: true,
      node_local_storage: 900,
      sku_details: {
        ...NOTEBOOK.sku_details,
        plan: { sku_item_price_id: 2699, sku_type: 'committed' }
      }
    });

    expect(item.committed).toEqual({
      ends_at: '2027-01-03T09:35:18Z',
      next_plan_id: 2699,
      post_commit_behavior: 'delete'
    });
    expect(item.image.registry_id).toBe(301);
    expect(item).toMatchObject({
      actions_locked: true,
      internet_blocked: true,
      local_storage_gb: 900
    });
  });
});

describe('readCompute', () => {
  it('turns a 404 into TIR_NOT_FOUND naming the project and location', async () => {
    const client = clientReturning(() =>
      Promise.reject(
        new AppError('Bad Request', {
          code: 'API_REQUEST_FAILED',
          httpStatus: 404
        })
      )
    );

    await expect(readCompute(client, REF)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message: 'Container 4821 was not found in project 91011 (Delhi).'
    });
  });

  it('refuses a VM id on a container command, and the reverse', async () => {
    const vm = clientReturning(() =>
      Promise.resolve({ ...NOTEBOOK, kind: 'vm' })
    );
    await expect(readCompute(vm, REF)).rejects.toMatchObject({
      code: 'TIR_IS_VM',
      suggestion: 'Run `e2ectl tir vm get 4821`.'
    });

    const container = clientReturning(() => Promise.resolve(NOTEBOOK));
    await expect(
      readCompute(container, { ...REF, kind: 'vm' })
    ).rejects.toMatchObject({ code: 'TIR_IS_CONTAINER' });
  });

  it('refuses a write on a locked notebook before the abuse flag', async () => {
    const client = clientReturning(() =>
      Promise.resolve({
        ...NOTEBOOK,
        is_actions_disabled: true,
        is_internet_blocked: true
      })
    );

    await expect(readCompute(client, REF)).resolves.toMatchObject({ id: 4821 });
    await expect(
      readCompute(client, REF, { allowBlocked: true, write: true })
    ).rejects.toMatchObject({
      code: 'TIR_LOCKED',
      message: 'Actions on container 4821 are locked by E2E Networks.'
    });
  });

  it('refuses a write with an abuse flag unless the command is exempt', async () => {
    const client = clientReturning(() =>
      Promise.resolve({ ...NOTEBOOK, is_internet_blocked: true })
    );

    await expect(
      readCompute(client, REF, { write: true })
    ).rejects.toMatchObject({ code: 'TIR_BLOCKED' });
    await expect(
      readCompute(client, REF, { allowBlocked: true, write: true })
    ).resolves.toMatchObject({ id: 4821 });
  });

  it('refuses VM writes in recovery mode', async () => {
    const client = clientReturning(() =>
      Promise.resolve({ ...NOTEBOOK, kind: 'vm', rescue_mode: true })
    );

    await expect(
      readCompute(client, { ...REF, kind: 'vm' }, { write: true })
    ).rejects.toMatchObject({ code: 'TIR_VM_RECOVERY_MODE' });
  });
});

describe('parseNotebookMountFlag', () => {
  it.each([
    '/mnt/local',
    '/home/jovyan',
    '/datasets',
    '/datasets/x',
    '/a//b',
    '/a/'
  ])('refuses %s', (path) => {
    expect(() =>
      parseNotebookMountFlag(`62:${path}`, {
        defaultPath: '/mnt/sfs',
        noun: 'SFS'
      })
    ).toThrow(`Mount path "${path}" is not allowed.`);
  });

  it('uses the default path and keeps a given one', () => {
    expect(
      parseNotebookMountFlag('62', { defaultPath: '/mnt/sfs', noun: 'SFS' })
    ).toEqual({ id: 62, path: '/mnt/sfs' });
    expect(
      parseNotebookMountFlag('5:/data', {
        defaultPath: '/mnt/pfs',
        noun: 'PFS'
      })
    ).toEqual({ id: 5, path: '/data' });
  });
});

describe('tirNotebookStatusLabel', () => {
  it.each([
    ['ready', 'Running'],
    ['terminating', 'Stopping'],
    ['saving_image', 'Saving Image'],
    ['stopped', 'Stopped']
  ])('shows %s as %s', (status, label) => {
    expect(tirNotebookStatusLabel(status)).toBe(label);
  });
});

describe('toTirNotebookItem optional fields', () => {
  it('fills every missing field with a safe default', () => {
    expect(toTirNotebookItem({ id: 1, name: 'bare', status: 'ready' })).toEqual(
      {
        actions_locked: false,
        add_ons: [],
        app_url: null,
        committed: null,
        created_at: null,
        disk_free_gb: null,
        disk_size_gb: null,
        egress_ip: null,
        id: 1,
        image: {
          app: null,
          name: null,
          registry_id: null,
          type: null,
          url: null,
          version: null,
          version_id: null
        },
        internet_blocked: false,
        launch_flow: null,
        local_storage_gb: 0,
        location: null,
        name: 'bare',
        plan: {
          billing_type: null,
          gpu: null,
          memory_gb: null,
          name: null,
          plan_id: null,
          series: null,
          spot: false,
          vcpu: null
        },
        private_ip: null,
        progress: null,
        public_ip: null,
        recovery_mode: false,
        reserved_ips: [],
        ssh: { command: null, enabled: false, host: null, user: 'root' },
        ssh_keys: [],
        startup_scripts: [],
        status: 'ready',
        updated_at: null,
        vpc: null,
        vpc_ips: []
      }
    );
  });

  it('drops a committed block on an hourly plan', () => {
    const item = toTirNotebookItem({
      ...NOTEBOOK,
      committed_info: {},
      sku_details: {
        ...NOTEBOOK.sku_details,
        plan: { sku_item_price_id: 1565, sku_type: 'hourly' }
      }
    });

    expect(item.committed).toBeNull();
  });
});

describe('readCompute unexpected failures', () => {
  it('rethrows a non-404 read failure unchanged', async () => {
    const boom = new Error('network down');
    const client = clientReturning(() => Promise.reject(boom));

    await expect(readCompute(client, REF)).rejects.toBe(boom);
  });
});
