import type { ResolvedTirCredentials } from '../../../../src/config/index.js';
import { AppError } from '../../../../src/core/errors.js';
import {
  alertAttach,
  alertDetach,
  alertList
} from '../../../../src/tir/container/alert.js';
import {
  securityGroupAttach,
  securityGroupDetach,
  securityGroupList,
  sshKeyAttach,
  sshKeyDetach,
  type AttachContext
} from '../../../../src/tir/container/attach.js';
import {
  publicIpDetach,
  reservedIpAttach,
  reservedIpDetach
} from '../../../../src/tir/container/ip.js';
import {
  startupScriptAttach,
  startupScriptDetach
} from '../../../../src/tir/container/startup-script.js';
import {
  datasetAttach,
  datasetDetach,
  datasetList,
  pfsAttach,
  pfsDetach,
  pfsList,
  sfsAttach,
  sfsDetach,
  sfsList
} from '../../../../src/tir/container/storage.js';
import type { TirContainerRuntime } from '../../../../src/tir/container/types.js';
import { NOTEBOOK, fakeNotebookClient, type Harness } from './harness.js';

const CREDENTIALS = {
  api_key: 'key',
  auth_token: 'token',
  location: 'Delhi',
  project_id: '91011'
} as unknown as ResolvedTirCredentials;

const SSH_KEYS = [
  { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
  { label: 'desk', pk: 78, ssh_key: 'ssh-ed25519 AAAA desk' }
];

const DATASETS = [
  { id: 88, name: 'imagenet', status: 'Ready', storage_type: 'eos_s3' }
];

const PFS_ROWS = [{ id: 5, name: 'scratch' }];

const RESERVED_IPS = {
  available_reserved_ip: 1,
  reserved_ip_limit: 5,
  reserved_ips: [
    {
      created_at: '2026-12-01T10:00:00Z',
      id: 77,
      ip_address: '203.0.113.77',
      location: 'Delhi',
      service_id: null,
      service_name: '',
      service_type: '',
      status: 'Available'
    }
  ]
};

const ALERT = {
  id: 14,
  metric_type_key: 'cpu',
  name: 'cpu-hot',
  operator_key: 'gt',
  resource_type_key: 'notebook',
  severity_key: 'critical',
  threshold_value: 90
};

interface ContextOptions {
  alert?: unknown;
  confirm?: boolean;
  datasets?: unknown[];
  pfs?: unknown[];
  reservedIps?: unknown;
  raw?: Partial<typeof NOTEBOOK>;
  sshKeys?: unknown[];
  notebooks?: Parameters<typeof fakeNotebookClient>[0];
}

interface Built {
  confirm: Harness['confirm'];
  context: AttachContext;
  notebooks: ReturnType<typeof fakeNotebookClient>;
}

function build(options: ContextOptions = {}): Built {
  const notebooks = fakeNotebookClient(options.notebooks);
  const confirm = vi.fn(() => Promise.resolve(options.confirm ?? true));
  const runtime = {
    createTirAlertClient: () => ({
      getAlert: vi.fn(() => Promise.resolve(options.alert ?? ALERT))
    }),
    createTirDatasetClient: () => ({
      listDatasets: vi.fn(() => Promise.resolve(options.datasets ?? DATASETS))
    }),
    createTirPfsClient: () => ({
      listPfs: vi.fn(() => Promise.resolve(options.pfs ?? PFS_ROWS))
    }),
    createTirReservedIpClient: () => ({
      listReservedIps: vi.fn(() =>
        Promise.resolve(options.reservedIps ?? RESERVED_IPS)
      )
    }),
    createTirSshKeyClient: () => ({
      listSshKeys: vi.fn(() => Promise.resolve(options.sshKeys ?? SSH_KEYS))
    })
  } as unknown as TirContainerRuntime;

  const context: AttachContext = {
    client: notebooks,
    confirm,
    credentials: CREDENTIALS,
    raw: { ...NOTEBOOK, ...options.raw },
    ref: {
      id: 4821,
      kind: 'container',
      location: 'Delhi',
      projectId: '91011'
    },
    runtime
  };
  return { confirm, context, notebooks };
}

function apiError(httpStatus: number, message: string): AppError {
  return new AppError(message, {
    apiErrors: message,
    code: 'API_REQUEST_FAILED',
    httpStatus
  });
}

describe('ssh key attach', () => {
  it('refuses before any write when no security group is attached', async () => {
    const { context, notebooks } = build({
      notebooks: { listSecurityGroups: vi.fn(() => Promise.resolve([])) }
    });

    await expect(
      sshKeyAttach(() => Promise.resolve(context), { sshKeyId: ['77'] })
    ).rejects.toMatchObject({ code: 'TIR_CONTAINER_NO_SECURITY_GROUP' });
    expect(notebooks.updateSshKeys).not.toHaveBeenCalled();
  });

  it('reports the sent ids when the write failed but the key landed', async () => {
    const { context } = build({
      notebooks: {
        updateSshKeys: vi.fn(() => Promise.reject(apiError(400, 'nope')))
      }
    });

    await expect(
      sshKeyAttach(() => Promise.resolve(context), { sshKeyId: ['77'] })
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      doneIds: [77]
    });
  });

  it('reports no landed ids when the write and the check read both fail', async () => {
    const { context } = build({
      notebooks: {
        getNotebook: vi.fn(() => Promise.reject(apiError(503, 'down'))),
        updateSshKeys: vi.fn(() => Promise.reject(apiError(400, 'nope')))
      }
    });

    await expect(
      sshKeyAttach(() => Promise.resolve(context), { sshKeyId: ['77'] })
    ).rejects.toMatchObject({ doneIds: [] });
  });

  it('works on a stopped container and refuses one still settling', async () => {
    const stopped = build({ raw: { status: 'stopped' } });
    await expect(
      sshKeyAttach(() => Promise.resolve(stopped.context), { sshKeyId: ['77'] })
    ).resolves.toMatchObject({ done_ids: [77] });

    const waiting = build({ raw: { status: 'waiting' } });
    await expect(
      sshKeyAttach(() => Promise.resolve(waiting.context), { sshKeyId: ['77'] })
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('needs at least one --ssh-key-id', async () => {
    const { context } = build();

    await expect(
      sshKeyAttach(() => Promise.resolve(context), {})
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Pass --ssh-key-id <id>.'
    });
  });
});

describe('ssh key detach', () => {
  it('refuses --all together with --ssh-key-id', async () => {
    const { context } = build();

    await expect(
      sshKeyDetach(() => Promise.resolve(context), {
        all: true,
        sshKeyId: ['77']
      })
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('returns cancelled when the question is declined', async () => {
    const { confirm, context, notebooks } = build({ confirm: false });

    await expect(
      sshKeyDetach(() => Promise.resolve(context), { sshKeyId: ['77'] })
    ).resolves.toMatchObject({
      action: 'ssh-key-detach',
      cancelled: true,
      done_ids: []
    });
    expect(confirm).toHaveBeenCalled();
    expect(notebooks.updateSshKeys).not.toHaveBeenCalled();
  });

  it('does nothing with --all on a container that has no keys', async () => {
    const { context } = build({ raw: { ssh_keys: null } });

    await expect(
      sshKeyDetach(() => Promise.resolve(context), { all: true })
    ).resolves.toMatchObject({
      action: 'ssh-key-detach',
      cancelled: false,
      done_ids: []
    });
  });
});

describe('security groups', () => {
  it('returns cancelled when the detach question is declined', async () => {
    const { confirm, context } = build({ confirm: false });

    await expect(
      securityGroupDetach(() => Promise.resolve(context), {
        securityGroupId: ['11442']
      })
    ).resolves.toMatchObject({ cancelled: true });
    expect(confirm).toHaveBeenCalled();
  });

  it('passes a plain failure through without rewriting it', async () => {
    const boom = new Error('socket closed');
    const { context } = build({
      notebooks: {
        detachSecurityGroup: vi.fn(() => Promise.reject(boom))
      }
    });

    await expect(
      securityGroupDetach(() => Promise.resolve(context), {
        force: true,
        securityGroupId: ['11442']
      })
    ).rejects.toBe(boom);
  });

  it('leaves a 400 error that is not the last-group refusal alone', async () => {
    const { context } = build({
      notebooks: {
        detachSecurityGroup: vi.fn(() =>
          Promise.reject(apiError(400, 'group 11442 does not exist'))
        )
      }
    });

    await expect(
      securityGroupDetach(() => Promise.resolve(context), {
        force: true,
        securityGroupId: ['11442']
      })
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('passes a plain failure through the attach cleaning path', async () => {
    const boom = new Error('socket closed');
    const { context } = build({
      notebooks: {
        attachSecurityGroups: vi.fn(() => Promise.reject(boom)),
        // Nothing attached yet, so the group is actually sent and fails.
        listSecurityGroups: vi.fn(() => Promise.resolve([]))
      }
    });

    await expect(
      securityGroupAttach(() => Promise.resolve(context), {
        securityGroupId: ['11442']
      })
    ).rejects.toBe(boom);
  });
});

describe('reserved and floating IPs', () => {
  it('needs a reserved IP id to attach or detach', async () => {
    const { context } = build();

    await expect(
      reservedIpAttach(() => Promise.resolve(context), {})
    ).rejects.toMatchObject({
      code: 'EMPTY_REQUIRED_VALUE'
    });
    await expect(
      reservedIpDetach(() => Promise.resolve(context), {})
    ).rejects.toMatchObject({
      code: 'EMPTY_REQUIRED_VALUE'
    });
  });

  it('returns cancelled when the reserved detach question is declined', async () => {
    const { confirm, context } = build({
      confirm: false,
      raw: { reserve_ip: [{ id: 77, ip_address: '203.0.113.77' }] }
    });

    await expect(
      reservedIpDetach(() => Promise.resolve(context), { reservedIpId: '77' })
    ).resolves.toMatchObject({ cancelled: true });
    expect(confirm).toHaveBeenCalled();
  });

  it('refuses to give back a container with no floating IP', async () => {
    const { context } = build({ raw: { public_ip: null } });

    await expect(publicIpDetach(context, {})).rejects.toMatchObject({
      code: 'TIR_CONTAINER_NO_PUBLIC_IP'
    });
  });

  it('returns cancelled when the floating IP question is declined', async () => {
    const { confirm, context } = build({ confirm: false });

    await expect(publicIpDetach(context, {})).resolves.toMatchObject({
      cancelled: true
    });
    expect(confirm).toHaveBeenCalled();
  });

  it('explains a lost floating IP and a last-IP refusal', async () => {
    const missing = build({
      notebooks: {
        runAction: vi.fn(() => Promise.reject(apiError(404, 'not found')))
      }
    });
    await expect(publicIpDetach(missing.context, {})).rejects.toMatchObject({
      code: 'TIR_CONTAINER_NO_PUBLIC_IP'
    });

    const last = build({
      notebooks: {
        runAction: vi.fn(() =>
          Promise.reject(apiError(400, 'At least one IP must stay attached'))
        )
      }
    });
    await expect(publicIpDetach(last.context, {})).rejects.toMatchObject({
      suggestion: 'Attach another reserved IP first.'
    });
  });

  it('passes an unexpected floating IP failure through', async () => {
    const boom = new Error('socket closed');
    const { context } = build({
      notebooks: { runAction: vi.fn(() => Promise.reject(boom)) }
    });

    await expect(publicIpDetach(context, {})).rejects.toBe(boom);
  });
});

describe('datasets', () => {
  it('returns cancelled when a running attach question is declined', async () => {
    const { confirm, context } = build({ confirm: false });

    await expect(
      datasetAttach(() => Promise.resolve(context), { datasetId: ['88'] })
    ).resolves.toMatchObject({ cancelled: true });
    expect(confirm).toHaveBeenCalled();
  });

  it('refuses a dataset that is not in the project', async () => {
    const { context } = build({ datasets: [] });

    await expect(
      datasetAttach(() => Promise.resolve(context), { datasetId: ['88'] })
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('returns cancelled when a detach question is declined', async () => {
    const { confirm, context } = build({ confirm: false });

    await expect(
      datasetDetach(() => Promise.resolve(context), { datasetId: ['88'] })
    ).resolves.toMatchObject({ cancelled: true });
    expect(confirm).toHaveBeenCalled();
  });

  it('does not warn about a restart on a stopped detach', async () => {
    const { context } = build({ raw: { status: 'stopped' } });

    const result = await datasetDetach(() => Promise.resolve(context), {
      datasetId: ['88']
    });
    expect(result).not.toHaveProperty('warnings');
    expect(result).toMatchObject({ cancelled: false, done_ids: [88] });
  });
});

describe('SFS', () => {
  it('lists mounts with or without a path', async () => {
    const { context } = build({
      notebooks: {
        listMountedSfs: vi.fn(() =>
          Promise.resolve([
            { id: 62, name: 'shared', sfs_path: '/mnt/data' },
            { id: 63, name: 'bare', sfs_path: null }
          ])
        )
      }
    });

    await expect(sfsList(context)).resolves.toMatchObject({
      action: 'sfs-list',
      items: [
        { id: 62, mount_path: '/mnt/data', name: 'shared' },
        { id: 63, mount_path: null, name: 'bare' }
      ]
    });
  });

  it('needs at least one --sfs-id', async () => {
    const { context } = build();

    await expect(
      sfsAttach(() => Promise.resolve(context), {})
    ).rejects.toMatchObject({
      code: 'USAGE'
    });
  });

  it('returns cancelled when a running attach question is declined', async () => {
    const { confirm, context } = build({ confirm: false });

    await expect(
      sfsAttach(() => Promise.resolve(context), { sfsId: ['62:/mnt/data'] })
    ).resolves.toMatchObject({ cancelled: true });
    expect(confirm).toHaveBeenCalled();
  });

  it('attaches on a stopped container without a restart warning', async () => {
    const { context } = build({ raw: { status: 'stopped' } });

    const result = await sfsAttach(() => Promise.resolve(context), {
      sfsId: ['62:/mnt/data']
    });
    expect(result).not.toHaveProperty('warnings');
    expect(result).toMatchObject({
      cancelled: false,
      mounts: [{ id: 62, path: '/mnt/data' }]
    });
  });

  it('returns cancelled when a detach question is declined', async () => {
    const { confirm, context } = build({ confirm: false });

    await expect(
      sfsDetach(() => Promise.resolve(context), { sfsId: ['62'] })
    ).resolves.toMatchObject({
      cancelled: true
    });
    expect(confirm).toHaveBeenCalled();
  });

  it('detaches on a stopped container without a restart warning', async () => {
    const { context } = build({ raw: { status: 'stopped' } });

    const result = await sfsDetach(() => Promise.resolve(context), {
      sfsId: ['62']
    });
    expect(result).not.toHaveProperty('warnings');
    expect(result).toMatchObject({ cancelled: false, done_ids: [62] });
  });
});

describe('PFS', () => {
  it('lists mounts with a path and defaults read_only to false', async () => {
    const { context } = build({
      notebooks: {
        listMountedPfs: vi.fn(() =>
          Promise.resolve([
            { id: 5, name: 'scratch', pfs_path: '/mnt/pfs', read_only: true },
            { id: 6, name: 'bare', pfs_path: null }
          ])
        )
      }
    });

    await expect(pfsList(context)).resolves.toMatchObject({
      action: 'pfs-list',
      items: [
        {
          id: 5,
          mount_path: '/mnt/pfs',
          name: 'scratch',
          read_only: true
        },
        { id: 6, mount_path: null, name: 'bare', read_only: false }
      ]
    });
  });

  it('returns cancelled when a running attach question is declined', async () => {
    const { confirm, context } = build({ confirm: false });

    await expect(
      pfsAttach(() => Promise.resolve(context), { pfsId: ['5:/mnt/pfs'] })
    ).resolves.toMatchObject({ cancelled: true });
    expect(confirm).toHaveBeenCalled();
  });

  it('refuses a PFS that is not in the project', async () => {
    const { context } = build({ pfs: [] });

    await expect(
      pfsAttach(() => Promise.resolve(context), { pfsId: ['5:/mnt/pfs'] })
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('attaches on a stopped container without a restart warning', async () => {
    const { context } = build({ raw: { status: 'stopped' } });

    const result = await pfsAttach(() => Promise.resolve(context), {
      pfsId: ['5:/mnt/pfs']
    });
    expect(result).not.toHaveProperty('warnings');
    expect(result).toMatchObject({ cancelled: false, read_only: false });
  });

  it('returns cancelled when a detach question is declined', async () => {
    const { confirm, context } = build({ confirm: false });

    await expect(
      pfsDetach(() => Promise.resolve(context), { pfsId: ['5'] })
    ).resolves.toMatchObject({
      cancelled: true
    });
    expect(confirm).toHaveBeenCalled();
  });

  it('detaches on a stopped container without a restart warning', async () => {
    const { context } = build({ raw: { status: 'stopped' } });

    const result = await pfsDetach(() => Promise.resolve(context), {
      pfsId: ['5']
    });
    expect(result).not.toHaveProperty('warnings');
    expect(result).toMatchObject({ cancelled: false, done_ids: [5] });
  });
});

describe('startup scripts', () => {
  it('returns cancelled when the detach question is declined', async () => {
    const { confirm, context } = build({ confirm: false });

    await expect(
      startupScriptDetach(() => Promise.resolve(context), {
        startupScriptId: ['9']
      })
    ).resolves.toMatchObject({ cancelled: true });
    expect(confirm).toHaveBeenCalled();
  });

  it('refuses a script that is not attached, before any write', async () => {
    const { context, notebooks } = build({});
    await expect(
      startupScriptDetach(() => Promise.resolve(context), {
        startupScriptId: ['9', '999']
      })
    ).rejects.toThrow('Startup scripts 999 are not attached');
    expect(notebooks.detachStartupScripts).not.toHaveBeenCalled();
  });

  it('fails when the scripts are still attached after the detach', async () => {
    const { context, notebooks } = build({
      notebooks: { detachStartupScripts: vi.fn(() => Promise.resolve()) }
    });
    await expect(
      startupScriptDetach(() => Promise.resolve(context), {
        startupScriptId: ['9']
      })
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      doneIds: [],
      exitCode: 1,
      message: 'Startup scripts 9 are still attached to container 4821.'
    });
    expect(notebooks.detachStartupScripts).toHaveBeenCalledWith(4821, [9]);
  });

  it('counts every script done when the re-read lists none', async () => {
    const { context } = build({
      notebooks: {
        getNotebook: vi
          .fn()
          .mockResolvedValueOnce({ ...NOTEBOOK, init_scripts: [{ id: 9 }] })
          .mockResolvedValueOnce({ ...NOTEBOOK, init_scripts: undefined })
      }
    });
    await expect(
      startupScriptDetach(() => Promise.resolve(context), {
        startupScriptId: ['9']
      })
    ).resolves.toMatchObject({ cancelled: false, done_ids: [9] });
  });
});

describe('alerts', () => {
  it('lists attachment rows with and without the wrapped alert', async () => {
    const { context } = build({
      notebooks: {
        listAttachedAlerts: vi.fn(() =>
          Promise.resolve([
            { id: 900, alert: { id: 14, name: 'gpu-hot' } },
            { alert_name: 'legacy', id: 901, alert: null },
            { id: 902, alert: { id: 15, name: null } }
          ])
        )
      }
    });

    await expect(alertList(context)).resolves.toMatchObject({
      action: 'alert-list',
      items: [
        { alert_id: 14, attachment_id: 900, name: 'gpu-hot' },
        { alert_id: 0, attachment_id: 901, name: 'legacy' },
        { alert_id: 15, attachment_id: 902, name: '' }
      ]
    });
  });

  it.each([
    ['distributed_job_v2', 'training clusters'],
    ['inference_service', 'model endpoints'],
    ['pipeline', 'another resource type']
  ])('names a %s alert as %s', async (key, label) => {
    const { context } = build({ alert: { ...ALERT, resource_type_key: key } });

    await expect(
      alertAttach(() => Promise.resolve(context), { alertId: ['14'] })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: `Alert 14 watches ${label}; pick a container alert from \`e2ectl tir alert list --resource-type container\`.`
    });
  });

  it('turns a 412 running-state refusal into TIR_NOT_RUNNING', async () => {
    const { context } = build({
      notebooks: {
        attachAlert: vi.fn(() =>
          Promise.reject(
            apiError(412, 'the container must be in running state')
          )
        )
      }
    });

    await expect(
      alertAttach(() => Promise.resolve(context), { alertId: ['14'] })
    ).rejects.toMatchObject({
      code: 'TIR_NOT_RUNNING',
      message: 'Container 4821 must be running.'
    });
  });

  it('passes other alert attach failures through', async () => {
    const boom = new Error('socket closed');
    const { context } = build({
      notebooks: { attachAlert: vi.fn(() => Promise.reject(boom)) }
    });
    await expect(
      alertAttach(() => Promise.resolve(context), { alertId: ['14'] })
    ).rejects.toBe(boom);
  });

  it('refuses an alert that is not attached', async () => {
    const { context } = build({
      notebooks: {
        listAttachedAlerts: vi.fn(() => Promise.resolve([]))
      }
    });

    await expect(
      alertDetach(() => Promise.resolve(context), { alertId: ['14'] })
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('maps ids across rows that have no wrapped alert', async () => {
    const { context, notebooks } = build({
      notebooks: {
        listAttachedAlerts: vi.fn(() =>
          Promise.resolve([
            { alert_name: 'legacy', id: 900, alert: null },
            { id: 901, alert: { id: 14, name: 'gpu-hot' } }
          ])
        )
      }
    });

    await expect(
      alertDetach(() => Promise.resolve(context), {
        alertId: ['14'],
        force: true
      })
    ).resolves.toMatchObject({ cancelled: false, done_ids: [14] });
    expect(notebooks.detachAlert).toHaveBeenCalledWith(4821, 901);
  });

  it('returns cancelled when the alert detach question is declined', async () => {
    const { confirm, context } = build({
      confirm: false,
      notebooks: {
        listAttachedAlerts: vi.fn(() =>
          Promise.resolve([{ id: 900, alert: { id: 14, name: 'gpu-hot' } }])
        )
      }
    });

    await expect(
      alertDetach(() => Promise.resolve(context), { alertId: ['14'] })
    ).resolves.toMatchObject({ cancelled: true });
    expect(confirm).toHaveBeenCalled();
  });
});

describe('reserved IP detach failures', () => {
  const attached = { reserve_ip: [{ id: 77, ip_address: '203.0.113.77' }] };

  it('explains a 400 that says the last IP cannot go', async () => {
    const { context } = build({
      raw: attached,
      notebooks: {
        runAction: vi.fn(() =>
          Promise.reject(apiError(400, 'At least one IP must stay attached'))
        )
      }
    });

    await expect(
      reservedIpDetach(() => Promise.resolve(context), {
        force: true,
        reservedIpId: '77'
      })
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      suggestion: 'Attach another reserved IP first.'
    });
  });

  it('leaves a 400 that says something else alone', async () => {
    const { context } = build({
      raw: attached,
      notebooks: {
        runAction: vi.fn(() => Promise.reject(apiError(400, 'not the reason')))
      }
    });

    await expect(
      reservedIpDetach(() => Promise.resolve(context), {
        force: true,
        reservedIpId: '77'
      })
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });
  });

  it('passes a server error and a plain failure through', async () => {
    const server = build({
      raw: attached,
      notebooks: {
        runAction: vi.fn(() => Promise.reject(apiError(500, 'boom')))
      }
    });
    await expect(
      reservedIpDetach(() => Promise.resolve(server.context), {
        force: true,
        reservedIpId: '77'
      })
    ).rejects.toMatchObject({ code: 'API_REQUEST_FAILED' });

    const boom = new Error('socket closed');
    const plain = build({
      raw: attached,
      notebooks: { runAction: vi.fn(() => Promise.reject(boom)) }
    });
    await expect(
      reservedIpDetach(() => Promise.resolve(plain.context), {
        force: true,
        reservedIpId: '77'
      })
    ).rejects.toBe(boom);
  });
});

describe('listing and write failures', () => {
  it('lists security groups and datasets', async () => {
    const { context } = build({
      notebooks: {
        listMountedDatasets: vi.fn(() =>
          Promise.resolve([
            { id: 88, name: 'imagenet' },
            { id: 89, name: 'reports' }
          ])
        ),
        listSecurityGroups: vi.fn(() =>
          Promise.resolve([
            { id: 11442, name: 'default-ssh' },
            { id: 900, name: 'web-only' }
          ])
        )
      }
    });

    await expect(securityGroupList(context)).resolves.toEqual({
      action: 'security-group-list',
      container_id: 4821,
      items: [
        { id: 11442, name: 'default-ssh' },
        { id: 900, name: 'web-only' }
      ]
    });
    await expect(datasetList(context)).resolves.toEqual({
      action: 'dataset-list',
      container_id: 4821,
      items: [
        { id: 88, mount_path: '/datasets/imagenet', name: 'imagenet' },
        { id: 89, mount_path: '/datasets/reports', name: 'reports' }
      ]
    });
  });

  it('reports a dataset attach and detach write failure', async () => {
    const failure = apiError(400, 'bad dataset');
    const attach = build({
      notebooks: { attachDatasets: vi.fn(() => Promise.reject(failure)) }
    });
    await expect(
      datasetAttach(() => Promise.resolve(attach.context), {
        datasetId: ['88']
      })
    ).rejects.toMatchObject({ doneIds: [] });

    const detach = build({
      notebooks: { detachDatasets: vi.fn(() => Promise.reject(failure)) }
    });
    await expect(
      datasetDetach(() => Promise.resolve(detach.context), {
        datasetId: ['88']
      })
    ).rejects.toMatchObject({ doneIds: [] });
  });

  it('reports which SFS and PFS unmounts landed before a failure', async () => {
    const failure = apiError(400, 'unmount failed');
    const sfs = build({
      notebooks: { unmountSfs: vi.fn(() => Promise.reject(failure)) }
    });
    await expect(
      sfsDetach(() => Promise.resolve(sfs.context), { sfsId: ['62'] })
    ).rejects.toMatchObject({ doneIds: [] });

    const pfs = build({
      notebooks: { unmountPfs: vi.fn(() => Promise.reject(failure)) }
    });
    await expect(
      pfsDetach(() => Promise.resolve(pfs.context), { pfsId: ['5'] })
    ).rejects.toMatchObject({ doneIds: [] });
  });

  it('reports a PFS mount failure', async () => {
    const { context } = build({
      notebooks: {
        mountPfs: vi.fn(() => Promise.reject(apiError(400, 'mount failed')))
      }
    });

    await expect(
      pfsAttach(() => Promise.resolve(context), { pfsId: ['5:/mnt/pfs'] })
    ).rejects.toMatchObject({ doneIds: [] });
  });

  it('fails when only some startup scripts landed', async () => {
    const { context } = build({
      notebooks: {
        attachStartupScripts: vi.fn(() => Promise.resolve()),
        getNotebook: vi.fn(() =>
          Promise.resolve({ ...NOTEBOOK, init_scripts: [{ id: 9 }] })
        )
      }
    });
    await expect(
      startupScriptAttach(() => Promise.resolve(context), {
        startupScriptId: ['9', '999']
      })
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      doneIds: [9],
      exitCode: 1
    });
  });

  it('reports startup script attach and detach write failures', async () => {
    const failure = apiError(400, 'script failed');
    const attach = build({
      notebooks: {
        attachStartupScripts: vi.fn(() => Promise.reject(failure))
      }
    });
    await expect(
      startupScriptAttach(() => Promise.resolve(attach.context), {
        startupScriptId: ['9']
      })
    ).rejects.toMatchObject({ doneIds: [] });

    const detach = build({
      notebooks: {
        detachStartupScripts: vi.fn(() => Promise.reject(failure))
      }
    });
    await expect(
      startupScriptDetach(() => Promise.resolve(detach.context), {
        startupScriptId: ['9']
      })
    ).rejects.toMatchObject({ doneIds: [] });
  });

  it('reports an alert detach failure', async () => {
    const { context } = build({
      notebooks: {
        detachAlert: vi.fn(() =>
          Promise.reject(apiError(400, 'detach failed'))
        ),
        listAttachedAlerts: vi.fn(() =>
          Promise.resolve([{ alert: { id: 14, name: 'cpu-hot' }, id: 900 }])
        )
      }
    });

    await expect(
      alertDetach(() => Promise.resolve(context), {
        alertId: ['14'],
        force: true
      })
    ).rejects.toMatchObject({ doneIds: [] });
  });

  it('reads mounted SFS and PFS paths when checking a mount clash', async () => {
    const { context } = build({
      notebooks: {
        listMountedPfs: vi.fn(() =>
          Promise.resolve([{ id: 7, name: 'pfs', pfs_path: '/mnt/pfs' }])
        ),
        listMountedSfs: vi.fn(() =>
          Promise.resolve([{ id: 62, name: 'sfs', sfs_path: '/mnt/sfs' }])
        )
      }
    });

    await expect(
      sfsAttach(() => Promise.resolve(context), { sfsId: ['62:/mnt/data'] })
    ).resolves.toMatchObject({ cancelled: false });
  });
});
