import {
  renderContainer,
  renderTirContainerResult
} from '../../../../src/tir/container/formatter.js';
import { toTirNotebookItem } from '../../../../src/tir/notebook/index.js';
import type {
  TirContainerCommandResult,
  TirContainerMetric,
  TirSavedImageItem
} from '../../../../src/tir/container/types.js';
import { NOTEBOOK } from '../notebook/fixtures.js';

const ITEM = toTirNotebookItem(NOTEBOOK);

function render(result: TirContainerCommandResult): string {
  return renderTirContainerResult(result, false);
}

describe('renderTirContainerResult', () => {
  it('prints the JSON envelope for --json', () => {
    const result = {
      action: 'list',
      items: [ITEM]
    } as TirContainerCommandResult;

    const json = renderTirContainerResult(result, true);
    expect(JSON.parse(json)).toEqual(result);
    expect(json.endsWith('\n')).toBe(true);
  });

  it('lists containers, saying no when there is nothing to show', () => {
    expect(render({ action: 'list', items: [] })).toContain(
      'No containers in this project and location.'
    );

    const bare = {
      ...ITEM,
      app_url: null,
      image: { ...ITEM.image, name: null, type: null, url: null },
      plan: { ...ITEM.plan, billing_type: null, name: null },
      ssh: { ...ITEM.ssh, command: null }
    };
    const output = render({ action: 'list', items: [bare, ITEM] });
    expect(output).toContain('train-1');
    expect(output).toContain('Next: e2ectl tir container get <containerId>');
  });

  it('says how a create ended', () => {
    expect(
      render({ action: 'create', cancelled: true, items: [], waited: false })
    ).toBe('Creation cancelled; nothing was created.\n');
    expect(
      render({ action: 'create', cancelled: false, items: [], waited: false })
    ).toBe('Creation cancelled; nothing was created.\n');
    expect(
      render({
        action: 'create',
        cancelled: false,
        items: [ITEM],
        waited: false
      })
    ).toContain('is starting.');
    expect(
      render({
        action: 'create',
        cancelled: false,
        items: [ITEM],
        waited: true
      })
    ).toContain('Next: e2ectl tir container get 4821');
  });

  it('says how a delete ended, with and without a kept IP', () => {
    expect(
      render({
        action: 'delete',
        cancelled: true,
        container_id: 4821,
        reserved_public_ip: null,
        waited: false
      })
    ).toBe('Deletion cancelled.\n');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        container_id: 4821,
        reserved_public_ip: null,
        waited: false
      })
    ).toBe('Deleted container 4821.\n');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        container_id: 4821,
        reserved_public_ip: '203.0.113.10',
        waited: false
      })
    ).toContain('203.0.113.10 is kept as a reserved IP.');
  });

  it('renders the attach-side lists, empty and filled', () => {
    expect(
      render({ action: 'dataset-list', container_id: 4821, items: [] })
    ).toBe('No datasets attached.\n');
    expect(
      render({
        action: 'dataset-list',
        container_id: 4821,
        items: [{ id: 88, mount_path: '/datasets/d', name: 'd' }]
      })
    ).toContain('/datasets/d');

    expect(
      render({ action: 'security-group-list', container_id: 4821, items: [] })
    ).toBe('No security groups attached.\n');
    expect(
      render({
        action: 'security-group-list',
        container_id: 4821,
        items: [{ id: 11442, name: 'default-ssh' }]
      })
    ).toContain('default-ssh');

    expect(
      render({ action: 'alert-list', container_id: 4821, items: [] })
    ).toBe('No alerts attached.\n');
    expect(
      render({
        action: 'alert-list',
        container_id: 4821,
        items: [{ alert_id: 14, attachment_id: 900, name: 'gpu-hot' }]
      })
    ).toContain('gpu-hot');
  });

  it('renders SFS and PFS mounts with the read-only column when asked', () => {
    expect(render({ action: 'sfs-list', container_id: 4821, items: [] })).toBe(
      'No SFS attached.\n'
    );
    expect(
      render({
        action: 'sfs-list',
        container_id: 4821,
        items: [{ id: 62, mount_path: null, name: 'shared' }]
      })
    ).toContain('shared');

    expect(render({ action: 'pfs-list', container_id: 4821, items: [] })).toBe(
      'No PFS attached.\n'
    );
    const pfs = render({
      action: 'pfs-list',
      container_id: 4821,
      items: [
        { id: 5, mount_path: '/mnt/pfs', name: 'scratch', read_only: true },
        { id: 6, mount_path: null, name: 'bare', read_only: false }
      ]
    });
    expect(pfs).toContain('Read Only');
    expect(pfs).toContain('yes');
    expect(pfs).toContain('no');
  });

  it('renders logs and events, empty and filled', () => {
    expect(
      render({
        action: 'log-list',
        container_id: 4821,
        items: [{ line: 'one' }, { line: 'two' }]
      })
    ).toBe('one\ntwo\n');

    expect(
      render({ action: 'event-list', container_id: 4821, items: [] })
    ).toBe('No recent events.\n');
    expect(
      render({
        action: 'event-list',
        container_id: 4821,
        items: [
          {
            age: '1m',
            message: 'started',
            reason: 'Started',
            type: 'Normal'
          },
          { age: null, message: null, reason: null, type: null }
        ]
      })
    ).toContain('started');
  });

  it('formats every metric unit and duration shape', () => {
    const metrics: TirContainerMetric[] = [
      { name: 'cpu', unit: 'percent', value: 50 },
      { name: 'mem', unit: 'bytes', value: 2 * 1024 ** 3 },
      { name: 'net', unit: 'bytes_per_second', value: 2 * 1024 ** 2 },
      { name: 'days', unit: 'seconds', value: 90_000 },
      { name: 'hours', unit: 'seconds', value: 3_660 },
      { name: 'minutes', unit: 'seconds', value: 90 },
      { name: 'temp', unit: 'celsius', value: 21.5 },
      { name: 'power', unit: 'watts', value: 100 },
      { name: 'count', unit: 'count', value: 3 },
      { name: 'missing', unit: 'percent', value: null }
    ];
    const output = render({
      action: 'metric-list',
      container_id: 4821,
      interval: '30d',
      items: metrics
    });

    expect(output).toContain('50%');
    expect(output).toContain('2 GB');
    expect(output).toContain('2 MB/s');
    expect(output).toContain('1d 1h');
    expect(output).toContain('1h 1m');
    expect(output).toContain('1m 30s');
    expect(output).toContain('21.5 °C');
    expect(output).toContain('100 W');
    // A metric with no value is left out of the table.
    expect(output).not.toContain('missing');
  });

  it('renders saved images, their create reply, restore and delete', () => {
    expect(
      render({ action: 'saved-image-list', container_id: 4821, items: [] })
    ).toBe('No images saved from this container.\n');

    const images: TirSavedImageItem[] = [
      {
        created_at: null,
        id: 55,
        name: 'torch-env',
        registry_id: null,
        registry_namespace: null,
        size_mb: null,
        status: 'building',
        tag: null
      },
      {
        created_at: '2026-12-04T09:35:18Z',
        id: 56,
        name: 'vllm',
        registry_id: 301,
        registry_namespace: 'team-ns',
        size_mb: 120,
        status: 'succeeded',
        tag: 'v1'
      }
    ];
    const list = render({
      action: 'saved-image-list',
      container_id: 4821,
      items: images
    });
    expect(list).toContain('torch-env');
    expect(list).toContain('120 MB');

    expect(
      render({
        action: 'saved-image-create',
        container_id: 4821,
        items: [],
        waited: false
      })
    ).toBe('');
    expect(
      render({
        action: 'saved-image-create',
        container_id: 4821,
        items: [images[1]!],
        waited: true
      })
    ).toContain('Saved image 56');
    expect(
      render({
        action: 'saved-image-create',
        container_id: 4821,
        items: [images[0]!],
        waited: true
      })
    ).toContain('Follow it with');

    expect(
      render({
        action: 'saved-image-restore',
        cancelled: true,
        changed: false,
        container_id: 4821,
        item: null,
        saved_image_id: 55,
        waited: false
      })
    ).toBe('Restore cancelled.\n');
    expect(
      render({
        action: 'saved-image-restore',
        cancelled: false,
        changed: true,
        container_id: 4821,
        item: ITEM,
        saved_image_id: 55,
        waited: false
      })
    ).toBe('Restored saved image 55 on container 4821.\n');

    expect(
      render({
        action: 'saved-image-delete',
        cancelled: true,
        container_id: 4821,
        saved_image_id: 55,
        waited: false
      })
    ).toBe('Deletion cancelled.\n');
    expect(
      render({
        action: 'saved-image-delete',
        cancelled: false,
        container_id: 4821,
        saved_image_id: 55,
        waited: false
      })
    ).toBe('Deleted saved image 55.\n');
  });

  it('renders a state change, a no-op and a cancel', () => {
    expect(
      render({
        action: 'start',
        cancelled: true,
        changed: false,
        container_id: 4821,
        item: ITEM,
        waited: false
      })
    ).toBe('Cancelled; nothing changed.\n');
    expect(
      render({
        action: 'start',
        changed: false,
        container_id: 4821,
        item: ITEM,
        waited: false
      })
    ).toBe('Nothing changed: container 4821 (train-1) is Running.\n');
    expect(
      render({
        action: 'resize',
        changed: true,
        disk_size_gb: 300,
        container_id: 4821,
        item: ITEM,
        waited: false
      })
    ).toBe('Done: container 4821 (train-1) is Running, workspace 300 GB.\n');
  });

  it('renders each attach/detach side and its cancel or floating-IP shape', () => {
    expect(
      render({
        action: 'ssh-key-attach',
        cancelled: true,
        done_ids: [],
        container_id: 4821,
        ssh_key_ids: []
      })
    ).toBe('Cancelled; nothing changed.\n');
    expect(
      render({
        action: 'public-ip-detach',
        cancelled: false,
        container_id: 4821
      })
    ).toBe('Gave back the floating public IP of container 4821.\n');
    expect(
      render({
        action: 'ssh-key-attach',
        done_ids: [77],
        container_id: 4821,
        ssh_key_ids: [77]
      })
    ).toBe('Attached SSH key 77 to container 4821.\n');
    expect(
      render({
        action: 'reserved-ip-attach',
        done_ids: [77],
        container_id: 4821,
        reserved_ip_ids: [77]
      })
    ).toBe('Attached reserved IP 77 to container 4821.\n');
    expect(
      render({
        action: 'sfs-detach',
        done_ids: [62],
        container_id: 4821,
        sfs_ids: [62]
      })
    ).toBe('Detached SFS 62 from container 4821.\n');
    expect(
      render({
        action: 'mystery-attach',
        done_ids: [],
        container_id: 4821
      } as unknown as TirContainerCommandResult)
    ).toContain('Attached mystery');
  });
});

describe('renderContainer', () => {
  it('fills the get view when fields are missing', () => {
    const bare = {
      ...ITEM,
      add_ons: [],
      app_url: null,
      committed: null,
      created_at: null,
      disk_free_gb: null,
      disk_size_gb: null,
      image: {
        ...ITEM.image,
        app: null,
        name: null,
        type: null,
        url: null
      },
      location: null,
      plan: {
        ...ITEM.plan,
        billing_type: null,
        gpu: null,
        memory_gb: null,
        name: null,
        plan_id: null,
        vcpu: null
      },
      reserved_ips: [],
      ssh: { ...ITEM.ssh, command: null, enabled: true },
      ssh_keys: [],
      startup_scripts: [],
      vpc_ips: []
    };

    const output = renderContainer(bare);
    expect(output).toContain('Plan:  (plan id ?)');
    expect(output).toContain('GPU: none');
    expect(output).toContain('Size: ');
    expect(output).toContain('Reserved IPs: none');
    expect(output).toContain('SSH keys: none');
    expect(output).toContain('App: none');
    expect(output).toContain('SSH: no address');
  });

  it('shows the full get view with locks, a URL, a term and local storage', () => {
    const full = {
      ...ITEM,
      actions_locked: true,
      add_ons: [{ name: 'tensorboard', url: 'https://example.com/tb' }],
      committed: {
        ends_at: '2027-01-03T09:35:18Z',
        next_plan_id: 2699,
        post_commit_behavior: 'delete' as const
      },
      disk_free_gb: 30,
      disk_size_gb: 200,
      egress_ip: '198.51.100.9',
      image: {
        ...ITEM.image,
        name: null,
        url: 'registry.example.com/img:1',
        type: 'custom'
      },
      internet_blocked: true,
      local_storage_gb: 900,
      plan: { ...ITEM.plan, gpu: { count: 1, memory_gb: 32, type: null } },
      reserved_ips: [{ id: 5, ip_address: '198.51.100.7' }],
      ssh: { ...ITEM.ssh, command: 'ssh root@203.0.113.10' },
      ssh_keys: [{ id: 77, label: 'laptop' }],
      startup_scripts: [{ id: 9, name: 'setup-env' }],
      vpc_ips: [{ id: 6, ip_address: '198.51.100.8' }]
    };

    const output = renderContainer(full);
    expect(output).toContain('Locked: Actions are locked by E2E Networks.');
    expect(output).toContain('An abuse flag blocks it; only stop works.');
    expect(output).toContain('URL: registry.example.com/img:1');
    expect(output).toContain('Term ends: 2027-01-03T09:35:18Z');
    expect(output).toContain('At term end: delete');
    expect(output).toContain('Local NVMe: 900 GB at /mnt/local');
    expect(output).toContain(
      'Free up to: 30 GB (no charge for the disk up to this size)'
    );
    expect(output).not.toContain('Included');
    expect(output).toContain('1x');
    expect(output).toContain('Egress IP: 198.51.100.9');
    expect(output).toContain('198.51.100.7');
    expect(output).toContain('laptop (77)');
    expect(output).toContain('setup-env (9)');
    expect(output).toContain('tensorboard');
  });

  it('shows the start-up hints while stopped and off without a key', () => {
    const stopped = {
      ...ITEM,
      app_url: null,
      status: 'stopped',
      ssh: { ...ITEM.ssh, command: null, enabled: true }
    };
    expect(renderContainer(stopped)).toContain('App: when running');
    expect(renderContainer(stopped)).toContain('SSH: when running');

    const noKey = {
      ...ITEM,
      ssh: { ...ITEM.ssh, command: null, enabled: false }
    };
    expect(renderContainer(noKey)).toContain('SSH: off (no SSH key)');
  });

  it('falls back from an image name to its URL and type', () => {
    const withUrl = {
      ...ITEM,
      image: { ...ITEM.image, name: null, url: 'img:1', type: 'custom' }
    };
    expect(renderContainer(withUrl)).toContain('Image: img:1');

    const withType = {
      ...ITEM,
      image: { ...ITEM.image, name: null, url: null, type: 'custom' }
    };
    expect(renderContainer(withType)).toContain('Image: custom');
  });
});

describe('renderContainer optional plan and image text', () => {
  it('shows a spot plan and empty committed fields', () => {
    const item = {
      ...ITEM,
      committed: {
        ends_at: null,
        next_plan_id: null,
        post_commit_behavior: null
      },
      image: { ...ITEM.image, version: null },
      plan: { ...ITEM.plan, spot: true }
    };

    const output = renderContainer(item);
    expect(output).toContain('Billing: hourly (spot)');
    expect(output).toContain('Term ends: \n');
    expect(output).toContain('At term end: \n');
    expect(output).toContain('Image: PyTorch\n');
  });
});
