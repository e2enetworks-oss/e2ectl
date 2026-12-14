import { CLI_COMMAND_NAME } from '../../../../src/app/metadata.js';
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import type { ResolvedCredentials } from '../../../../src/config/index.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type {
  NodeClient,
  NodeCreateRequest
} from '../../../../src/myaccount/node/index.js';
import { NodeService } from '../../../../src/myaccount/node/service.js';
import type { ReservedIpClient } from '../../../../src/myaccount/reserved-ip/index.js';
import type { SecurityGroupClient } from '../../../../src/myaccount/security-group/index.js';
import type { SshKeyClient } from '../../../../src/myaccount/ssh-key/index.js';
import type { VolumeClient } from '../../../../src/myaccount/volume/index.js';
import type { VpcClient } from '../../../../src/myaccount/vpc/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

function toJsonOutput(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function createNodeClientStub() {
  const attachSshKeys = vi.fn(() =>
    Promise.resolve({
      action_type: 'Add SSH Keys',
      created_at: '2026-03-14T08:00:00Z',
      id: 801,
      resource_id: '101',
      status: 'Done'
    })
  );
  const createNode = vi.fn((body: NodeCreateRequest) =>
    Promise.resolve({
      node_create_response: [
        {
          created_at: '2026-03-11T10:00:00Z',
          id: 205,
          location: 'Delhi',
          name: body.name,
          plan: 'C3.8GB',
          private_ip_address: '10.0.0.2',
          public_ip_address: '1.1.1.2',
          status: 'Creating'
        }
      ],
      total_number_of_node_created: 1,
      total_number_of_node_requested: 1
    })
  );
  const deleteNode = vi.fn(() =>
    Promise.resolve({
      message: 'Success'
    })
  );
  const getNode = vi.fn(() =>
    Promise.resolve({
      created_at: '2026-03-11T10:00:00Z',
      disk: '100 GB',
      id: 101,
      location: 'Delhi',
      memory: '8 GB',
      name: 'node-a',
      plan: 'C3.8GB',
      private_ip_address: '10.0.0.1',
      public_ip_address: '1.1.1.1',
      status: 'Running',
      vcpus: '4',
      vm_id: 100157
    })
  );
  const listNodeCatalogOs = vi.fn(() =>
    Promise.resolve({
      category_list: {
        'Linux Virtual Node': {
          Ubuntu: [
            {
              number_of_domains: null,
              os: 'Ubuntu',
              software_version: '',
              sub_category: 'Ubuntu',
              version: '24.04'
            }
          ]
        }
      }
    })
  );
  const listNodeCatalogPlans = vi.fn(() =>
    Promise.resolve([
      {
        available_inventory_status: true,
        currency: 'INR',
        image: 'Ubuntu-24.04-Distro',
        location: 'Delhi',
        name: 'C3.8GB',
        os: {
          category: 'Ubuntu',
          image: 'Ubuntu-24.04-Distro',
          name: 'Ubuntu',
          version: '24.04'
        },
        plan: 'C3-4vCPU-8RAM-100DISK-C3.8GB-Ubuntu-24.04-Delhi',
        specs: {
          committed_sku: [
            {
              committed_days: 90,
              committed_sku_id: 2711,
              committed_sku_name: '90 Days Committed , Rs. 6026.0',
              committed_sku_price: 6026
            }
          ],
          cpu: 4,
          disk_space: 100,
          minimum_billing_amount: 0,
          price_per_hour: 3.1,
          price_per_month: 2263,
          ram: '8.00',
          series: 'C3',
          sku_name: 'C3.8GB'
        }
      }
    ])
  );
  const listNodes = vi.fn(() =>
    Promise.resolve({
      nodes: [
        {
          id: 101,
          is_locked: false,
          name: 'node-a',
          plan: 'C3.8GB',
          private_ip_address: '10.0.0.1',
          public_ip_address: '1.1.1.1',
          status: 'Running'
        }
      ],
      total_count: 1,
      total_page_number: 1
    })
  );
  const powerOffNode = vi.fn(() =>
    Promise.resolve({
      action_type: 'Power Off',
      created_at: '2026-03-14T08:15:00Z',
      id: 702,
      resource_id: '101',
      status: 'In Progress'
    })
  );
  const powerOnNode = vi.fn(() =>
    Promise.resolve({
      action_type: 'Power On',
      created_at: '2026-03-14T08:10:00Z',
      id: 701,
      resource_id: '101',
      status: 'In Progress'
    })
  );
  const rebootNode = vi.fn(() =>
    Promise.resolve({
      action_type: 'Reboot',
      created_at: '2026-03-14T08:15:00Z',
      id: 704,
      resource_id: '101',
      status: 'In Progress'
    })
  );
  const setDeletionProtection = vi.fn(() =>
    Promise.resolve({
      action_type: 'enable_accidental_protection',
      created_at: '2026-03-14T08:16:00Z',
      id: 705,
      resource_id: '101',
      status: 'Done'
    })
  );
  const saveNodeImage = vi.fn(() =>
    Promise.resolve({
      action_type: 'Save Image',
      created_at: '2026-03-14T08:20:00Z',
      id: 703,
      image_id: 'img-455',
      resource_id: '101',
      status: 'In Progress'
    })
  );
  const upgradeNode = vi.fn(() =>
    Promise.resolve({
      location: 'Delhi',
      message: 'Node upgrade initiated',
      new_node_image_id: 8802,
      old_node_image_id: 8801,
      vm_id: 100157
    })
  );

  const stub: NodeClient = {
    createSnapshot: vi.fn(),
    deleteSnapshot: vi.fn(),
    listSnapshots: vi.fn(),
    saveSnapshotAsImage: vi.fn(),
    attachSshKeys,
    createNode,
    deleteNode,
    getNode,
    listNodeCatalogOs,
    listNodeCatalogPlans,
    listNodes,
    powerOffNode,
    powerOnNode,
    rebootNode,
    saveNodeImage,
    setDeletionProtection,
    upgradeNode
  };

  return {
    createSnapshot: vi.fn(),
    deleteSnapshot: vi.fn(),
    listSnapshots: vi.fn(),
    saveSnapshotAsImage: vi.fn(),
    attachSshKeys,
    createNode,
    deleteNode,
    getNode,
    listNodeCatalogOs,
    listNodeCatalogPlans,
    listNodes,
    powerOffNode,
    powerOnNode,
    rebootNode,
    saveNodeImage,
    setDeletionProtection,
    upgradeNode,
    stub
  };
}

function createSshKeyClientStub() {
  const createSshKey = vi.fn();
  const listSshKeys = vi.fn(() =>
    Promise.resolve([
      {
        label: 'admin',
        pk: 12,
        ssh_key: 'ssh-ed25519 AAAA admin@example.com',
        timestamp: '14-Mar-2026'
      },
      {
        label: 'deploy',
        pk: 13,
        ssh_key: 'ssh-ed25519 BBBB deploy@example.com',
        timestamp: '14-Mar-2026'
      }
    ])
  );

  const stub: SshKeyClient = {
    createSshKey,
    deleteSshKey: vi.fn(),
    listSshKeys
  };

  return {
    createSshKey,
    listSshKeys,
    stub
  };
}

function createSecurityGroupClientStub() {
  const attachNodeSecurityGroups = vi.fn(() =>
    Promise.resolve({
      message: 'Security Group Attached Successfully'
    })
  );
  const detachNodeSecurityGroups = vi.fn(() =>
    Promise.resolve({
      message: 'Security Groups Detached Successfully'
    })
  );

  const stub: SecurityGroupClient = {
    attachNodeSecurityGroups,
    createSecurityGroup: vi.fn(),
    deleteSecurityGroup: vi.fn(),
    detachNodeSecurityGroups,
    getSecurityGroup: vi.fn(),
    listSecurityGroups: vi.fn(),
    updateSecurityGroup: vi.fn()
  };

  return {
    attachNodeSecurityGroups,
    detachNodeSecurityGroups,
    stub
  };
}

function createReservedIpClientStub() {
  const detachNodePublicIp = vi.fn(() =>
    Promise.resolve({
      ip_address: '1.1.1.1',
      message: 'Public IP detached successfully.',
      status: 'Reserved',
      vm_id: 100157,
      vm_name: 'node-a'
    })
  );

  const stub: ReservedIpClient = {
    attachReservedIpToNode: vi.fn(),
    createReservedIp: vi.fn(),
    deleteReservedIp: vi.fn(),
    detachNodePublicIp,
    detachReservedIpFromNode: vi.fn(),
    listReservedIps: vi.fn(),
    reserveNodePublicIp: vi.fn()
  };

  return {
    detachNodePublicIp,
    stub
  };
}

function createVolumeClientStub() {
  const attachVolumeToNode = vi.fn(() =>
    Promise.resolve({
      image_id: 8801,
      message: 'Block Storage is Attached to VM.',
      vm_id: 100157
    })
  );
  const createVolume = vi.fn();
  const detachVolumeFromNode = vi.fn(() =>
    Promise.resolve({
      image_id: 8801,
      message: 'Block Storage Detach Process is Started.',
      vm_id: 100157
    })
  );
  const listVolumePlans = vi.fn();
  const listVolumes = vi.fn();

  const stub: VolumeClient = {
    createSnapshot: vi.fn(),
    deleteSnapshot: vi.fn(),
    listSnapshots: vi.fn(),
    saveSnapshotAsVolume: vi.fn(),
    resizeVolume: vi.fn(),
    attachVolumeToNode,
    createVolume,
    deleteVolume: vi.fn(),
    detachVolumeFromNode,
    getVolume: vi.fn(),
    listVolumePlans,
    listVolumes
  };

  return {
    createSnapshot: vi.fn(),
    deleteSnapshot: vi.fn(),
    listSnapshots: vi.fn(),
    saveSnapshotAsVolume: vi.fn(),
    resizeVolume: vi.fn(),
    attachVolumeToNode,
    createVolume,
    detachVolumeFromNode,
    listVolumePlans,
    listVolumes,
    stub
  };
}

function createVpcClientStub() {
  const attachNodeVpc = vi.fn(() =>
    Promise.resolve({
      message: 'VPC attached successfully.',
      project_id: '12345',
      vpc_id: 23082,
      vpc_name: 'prod-vpc'
    })
  );
  const createVpc = vi.fn();
  const detachNodeVpc = vi.fn(() =>
    Promise.resolve({
      message: 'VPC detached successfully.',
      project_id: '12345',
      vpc_id: 23082,
      vpc_name: 'prod-vpc'
    })
  );
  const listVpcPlans = vi.fn();
  const listVpcs = vi.fn();

  const stub: VpcClient = {
    attachNodeVpc,
    createVpc,
    deleteVpc: vi.fn(),
    detachNodeVpc,
    getVpc: vi.fn(),
    listVpcPlans,
    listVpcs
  };

  return {
    attachNodeVpc,
    createVpc,
    detachNodeVpc,
    listVpcPlans,
    listVpcs,
    stub
  };
}

describe('node commands', () => {
  function createRuntimeFixture(options?: {
    confirmResult?: boolean;
    isInteractive?: boolean;
  }): {
    confirm: ReturnType<typeof vi.fn>;
    nodeStub: ReturnType<typeof createNodeClientStub>;
    prompt: ReturnType<typeof vi.fn>;
    receivedCredentials: () => ResolvedCredentials | undefined;
    reservedIpStub: ReturnType<typeof createReservedIpClientStub>;
    runtime: CliRuntime;
    securityGroupStub: ReturnType<typeof createSecurityGroupClientStub>;
    sshKeyStub: ReturnType<typeof createSshKeyClientStub>;
    stdout: MemoryWriter;
    volumeStub: ReturnType<typeof createVolumeClientStub>;
    vpcStub: ReturnType<typeof createVpcClientStub>;
  } {
    const configPath = createTestConfigPath('node-test');
    const store = new ConfigStore({ configPath });
    const stdout = new MemoryWriter();
    const nodeStub = createNodeClientStub();
    const reservedIpStub = createReservedIpClientStub();
    const securityGroupStub = createSecurityGroupClientStub();
    const sshKeyStub = createSshKeyClientStub();
    const volumeStub = createVolumeClientStub();
    const vpcStub = createVpcClientStub();
    const confirm = vi.fn(() =>
      Promise.resolve(options?.confirmResult ?? true)
    );
    const prompt = vi.fn(() => Promise.resolve(''));
    let credentials: ResolvedCredentials | undefined;

    const runtime: CliRuntime = createTestRuntime({
      confirm,
      createNodeClient: (resolvedCredentials) => {
        credentials = resolvedCredentials;
        return nodeStub.stub;
      },
      createReservedIpClient: vi.fn(() => reservedIpStub.stub),
      createSecurityGroupClient: vi.fn(() => securityGroupStub.stub),
      createSshKeyClient: vi.fn(() => sshKeyStub.stub),
      createVolumeClient: vi.fn(() => volumeStub.stub),
      createVpcClient: vi.fn(() => vpcStub.stub),
      isInteractive: options?.isInteractive ?? true,
      prompt,
      stdout,
      store
    });

    return {
      confirm,
      nodeStub,
      prompt,
      receivedCredentials: () => credentials,
      reservedIpStub,
      runtime,
      securityGroupStub,
      sshKeyStub,
      stdout,
      volumeStub,
      vpcStub
    };
  }

  async function seedProfile(runtime: CliRuntime): Promise<void> {
    await runtime.store.upsertProfile('prod', {
      api_key: 'api-key',
      auth_token: 'auth-token',
      myaccount: { location: 'Delhi', project_id: '12345' }
    });
  }

  it('lists nodes in deterministic json mode using profile defaults', async () => {
    const { receivedCredentials, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'list',
      '--profile',
      'prod'
    ]);

    expect(receivedCredentials()).toMatchObject({
      profile: 'prod',
      project_id: '12345',
      location: 'Delhi'
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'list',
        items: [
          {
            id: 101,
            is_locked: false,
            name: 'node-a',
            plan: 'C3.8GB',
            private_ip_address: '10.0.0.1',
            public_ip_address: '1.1.1.1',
            status: 'Running'
          }
        ],
        total_count: 1,
        total_page_number: 1
      })
    );
  });

  it('renders human node list output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'list',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain('ID');
    expect(stdout.buffer).toContain('node-a');
    expect(stdout.buffer).toContain('1.1.1.1');
  });

  it('applies per-command project and location overrides', async () => {
    const { receivedCredentials, runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'list',
      '--profile',
      'prod',
      '--project-id',
      '98765',
      '--location',
      'Chennai'
    ]);

    expect(receivedCredentials()).toMatchObject({
      profile: 'prod',
      project_id: '98765',
      location: 'Chennai'
    });
  });

  it('gets a node in human-readable mode', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'get',
      '101',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain('ID: 101');
    expect(stdout.buffer).toContain('Name: node-a');
    expect(stdout.buffer).toContain('Status: Running');
  });

  it('gets a node in deterministic json mode', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'get',
      '101',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'get',
        node: {
          created_at: '2026-03-11T10:00:00Z',
          disk: '100 GB',
          id: 101,
          location: 'Delhi',
          memory: '8 GB',
          name: 'node-a',
          plan: 'C3.8GB',
          private_ip_address: '10.0.0.1',
          public_ip_address: '1.1.1.1',
          status: 'Running',
          vcpus: '4',
          vm_id: 100157
        }
      })
    );
  });

  it('creates a public-node request that stays compatible with backend serializer defaults', async () => {
    const { nodeStub, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'create',
      '--name',
      'new-node',
      '--plan',
      'plan-123',
      '--image',
      'Ubuntu-24.04-Distro',
      '--profile',
      'prod'
    ]);

    const request = nodeStub.createNode.mock.calls[0]?.[0];

    expect(request).toMatchObject({
      backups: false,
      default_public_ip: false,
      disable_password: true,
      enable_bitninja: false,
      image: 'Ubuntu-24.04-Distro',
      is_ipv6_availed: false,
      is_saved_image: false,
      label: 'default',
      name: 'new-node',
      number_of_instances: 1,
      plan: 'plan-123',
      ssh_keys: [],
      start_scripts: []
    });
    expect(request).not.toHaveProperty('security_group_id');
    expect(request).not.toHaveProperty('vpc_id');
    expect(request).not.toHaveProperty('subnet_id');
    expect(request).not.toHaveProperty('reserve_ip');
    expect(request).not.toHaveProperty('reserve_ip_pool');
    expect(request).not.toHaveProperty('image_id');
    expect(request).not.toHaveProperty('disk');
    expect(request).not.toHaveProperty('is_encryption_required');
    expect(request).not.toHaveProperty('isEncryptionEnabled');
    expect(request).not.toHaveProperty('saved_image_template_id');
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'create',
        billing: {
          billing_type: 'hourly'
        },
        created: 1,
        items: [
          {
            created_at: '2026-03-11T10:00:00Z',
            id: 205,
            location: 'Delhi',
            name: 'new-node',
            plan: 'C3.8GB',
            private_ip_address: '10.0.0.2',
            public_ip_address: '1.1.1.2',
            status: 'Creating'
          }
        ],
        requested: 1
      })
    );
  });

  it('renders human node create output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'create',
      '--name',
      'new-node',
      '--plan',
      'plan-123',
      '--image',
      'Ubuntu-24.04-Distro',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain('Billing Type: hourly');
    expect(stdout.buffer).toContain('Requested: 1');
    expect(stdout.buffer).toContain('Created: 1');
    expect(stdout.buffer).toContain('new-node');
  });

  it('maps repeated --ssh-key-id flags into node create service options', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const createNodeSpy = vi.spyOn(NodeService.prototype, 'createNode');

    try {
      await program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'create',
        '--name',
        'new-node',
        '--plan',
        'plan-123',
        '--image',
        'Ubuntu-24.04-Distro',
        '--ssh-key-id',
        '12',
        '--ssh-key-id',
        '13',
        '--ssh-key-id',
        '12',
        '--profile',
        'prod'
      ]);
    } finally {
      // Keep the real implementation active while still asserting the mapped options.
      expect(createNodeSpy).toHaveBeenCalledWith({
        profile: 'prod',
        billingType: 'hourly',
        postCommitBehavior: 'auto-renew',
        image: 'Ubuntu-24.04-Distro',
        name: 'new-node',
        plan: 'plan-123',
        sshKeyIds: ['12', '13', '12']
      });
      createNodeSpy.mockRestore();
    }
  });

  it('maps --disk into node create service options', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const createNodeSpy = vi.spyOn(NodeService.prototype, 'createNode');

    try {
      await program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'create',
        '--name',
        'new-node',
        '--plan',
        'E1-2vCPU-6RAM-0DISK-E1.6GB-Ubuntu-24.04-Delhi',
        '--image',
        'Ubuntu-24.04-Distro',
        '--disk',
        '150',
        '--profile',
        'prod'
      ]);
    } finally {
      expect(createNodeSpy).toHaveBeenCalledWith({
        profile: 'prod',
        billingType: 'hourly',
        postCommitBehavior: 'auto-renew',
        disk: '150',
        image: 'Ubuntu-24.04-Distro',
        name: 'new-node',
        plan: 'E1-2vCPU-6RAM-0DISK-E1.6GB-Ubuntu-24.04-Delhi',
        sshKeyIds: []
      });
      createNodeSpy.mockRestore();
    }
  });

  it('maps --saved-image-id into node create service options', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const createNodeSpy = vi.spyOn(NodeService.prototype, 'createNode');

    try {
      await program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'create',
        '--name',
        'image-node',
        '--plan',
        'plan-123',
        '--image',
        'Ubuntu-24.04-Distro',
        '--saved-image-id',
        '1448',
        '--profile',
        'prod'
      ]);
    } finally {
      expect(createNodeSpy).toHaveBeenCalledWith({
        profile: 'prod',
        billingType: 'hourly',
        postCommitBehavior: 'auto-renew',
        image: 'Ubuntu-24.04-Distro',
        name: 'image-node',
        plan: 'plan-123',
        savedImageId: '1448',
        sshKeyIds: []
      });
      createNodeSpy.mockRestore();
    }
  });

  it('passes create context overrides through to the node service', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const createNodeSpy = vi.spyOn(NodeService.prototype, 'createNode');

    try {
      await program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'create',
        '--name',
        'ctx-node',
        '--plan',
        'plan-ctx',
        '--image',
        'Ubuntu-24.04-Distro',
        '--profile',
        'prod',
        '--location',
        'Chennai',
        '--project-id',
        '98765'
      ]);
    } finally {
      expect(createNodeSpy).toHaveBeenCalledWith({
        profile: 'prod',
        billingType: 'hourly',
        postCommitBehavior: 'auto-renew',
        image: 'Ubuntu-24.04-Distro',
        location: 'Chennai',
        name: 'ctx-node',
        plan: 'plan-ctx',
        projectId: '98765',
        sshKeyIds: []
      });
      createNodeSpy.mockRestore();
    }
  });

  it('attaches security groups after resolving the node vm id', async () => {
    const { runtime, stdout, securityGroupStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'security-group',
      'attach',
      '101',
      '--security-group-id',
      '44',
      '--security-group-id',
      '45',
      '--security-group-id',
      '44',
      '--profile',
      'prod'
    ]);

    expect(securityGroupStub.attachNodeSecurityGroups).toHaveBeenCalledWith(
      100157,
      {
        security_group_ids: [44, 45]
      }
    );
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'security-group-attach',
        node_id: 101,
        result: {
          message: 'Security Group Attached Successfully'
        },
        security_group_ids: [44, 45]
      })
    );
  });

  it('detaches security groups in deterministic json mode', async () => {
    const { runtime, stdout, securityGroupStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'security-group',
      'detach',
      '101',
      '--security-group-id',
      '45',
      '--profile',
      'prod'
    ]);

    expect(securityGroupStub.detachNodeSecurityGroups).toHaveBeenCalledWith(
      100157,
      {
        security_group_ids: [45]
      }
    );
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'security-group-detach',
        node_id: 101,
        result: {
          message: 'Security Groups Detached Successfully'
        },
        security_group_ids: [45]
      })
    );
  });

  it('detaches the current public IP in deterministic json mode with context overrides', async () => {
    const {
      confirm,
      nodeStub,
      receivedCredentials,
      reservedIpStub,
      runtime,
      stdout
    } = createRuntimeFixture({
      isInteractive: true
    });
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'public-ip',
      'detach',
      '101',
      '--profile',
      'prod',
      '--project-id',
      '98765',
      '--location',
      'Chennai',
      '--force'
    ]);

    expect(receivedCredentials()).toMatchObject({
      profile: 'prod',
      location: 'Chennai',
      project_id: '98765'
    });
    expect(nodeStub.getNode).toHaveBeenCalledWith('101');
    // --json never asks; --force is what lets it go ahead.
    expect(confirm).not.toHaveBeenCalled();
    expect(reservedIpStub.detachNodePublicIp).toHaveBeenCalledWith({
      public_ip: '1.1.1.1',
      type: 'detach',
      vm_id: 100157
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'public-ip-detach',
        message: 'Public IP detached successfully.',
        node_id: 101,
        public_ip: '1.1.1.1'
      })
    );
  });

  it('maps committed create flags to cn_id and cn_status', async () => {
    const { nodeStub, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'create',
      '--name',
      'new-node',
      '--plan',
      'plan-123',
      '--image',
      'Ubuntu-24.04-Distro',
      '--billing-type',
      'committed',
      '--committed-plan-id',
      '2711',
      '--profile',
      'prod'
    ]);

    expect(nodeStub.createNode).toHaveBeenCalledWith({
      backups: false,
      cn_id: 2711,
      cn_status: 'auto_renew',
      default_public_ip: false,
      disable_password: true,
      enable_bitninja: false,
      image: 'Ubuntu-24.04-Distro',
      is_ipv6_availed: false,
      is_saved_image: false,
      label: 'default',
      name: 'new-node',
      number_of_instances: 1,
      plan: 'plan-123',
      ssh_keys: [],
      start_scripts: []
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'create',
        billing: {
          billing_type: 'committed',
          committed_plan_id: 2711,
          post_commit_behavior: 'auto-renew'
        },
        created: 1,
        items: [
          {
            created_at: '2026-03-11T10:00:00Z',
            id: 205,
            location: 'Delhi',
            name: 'new-node',
            plan: 'C3.8GB',
            private_ip_address: '10.0.0.2',
            public_ip_address: '1.1.1.2',
            status: 'Creating'
          }
        ],
        requested: 1
      })
    );
  });

  it('rejects committed-only flags on hourly node creation', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await expect(
      program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'create',
        '--name',
        'new-node',
        '--plan',
        'plan-123',
        '--image',
        'Ubuntu-24.04-Distro',
        '--billing-type',
        'hourly',
        '--committed-plan-id',
        '2711',
        '--profile',
        'prod'
      ])
    ).rejects.toMatchObject({
      message:
        'Committed plan ID can only be used with --billing-type committed.'
    });
  });

  it('lists OS catalog rows in deterministic json mode', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'os',
      'list',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'os-list',
        items: [
          {
            category: 'Ubuntu',
            display_category: 'Linux Virtual Node',
            number_of_domains: null,
            os: 'Ubuntu',
            os_version: '24.04',
            software_version: ''
          }
        ]
      })
    );
  });

  it('lists grouped plan and billing options for a selected catalog row', async () => {
    const { nodeStub, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'plan',
      'list',
      '--display-category',
      'Linux Virtual Node',
      '--category',
      'Ubuntu',
      '--os',
      'Ubuntu',
      '--os-version',
      '24.04',
      '--profile',
      'prod'
    ]);

    expect(nodeStub.listNodeCatalogPlans).toHaveBeenCalledWith({
      category: 'Ubuntu',
      display_category: 'Linux Virtual Node',
      os: 'Ubuntu',
      osversion: '24.04'
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'plan-list',
        items: [
          {
            available_inventory: true,
            committed_options: [
              {
                days: 90,
                id: 2711,
                name: '90 Days Committed , Rs. 6026.0',
                total_price: 6026
              }
            ],
            config: {
              disk_gb: 100,
              family: null,
              gpu: null,
              ram: '8.00',
              series: 'C3',
              vcpu: 4
            },
            currency: 'INR',
            hourly: {
              minimum_billing_amount: 0,
              price_per_hour: 3.1,
              price_per_month: 2263
            },
            image: 'Ubuntu-24.04-Distro',
            plan: 'C3-4vCPU-8RAM-100DISK-C3.8GB-Ubuntu-24.04-Delhi',
            row: 1,
            sku: 'C3.8GB'
          }
        ],
        query: {
          billing_type: 'all',
          category: 'Ubuntu',
          display_category: 'Linux Virtual Node',
          os: 'Ubuntu',
          osversion: '24.04'
        }
      })
    );
  });

  it('passes through the requested billing filter for node plan list', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'plan',
      'list',
      '--display-category',
      'Linux Virtual Node',
      '--category',
      'Ubuntu',
      '--os',
      'Ubuntu',
      '--os-version',
      '24.04',
      '--billing-type',
      'hourly',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain('Filters: OS=Ubuntu 24.04, Billing=hourly');
    expect(stdout.buffer).toContain('Candidate Configs');
    expect(stdout.buffer).toContain('Create hourly from config #1:');
    expect(stdout.buffer).not.toContain('Create committed from config #1:');
  });

  it('applies the optional family filter client-side for node plan list', async () => {
    const { nodeStub, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'plan',
      'list',
      '--display-category',
      'Linux Virtual Node',
      '--category',
      'Ubuntu',
      '--os',
      'Ubuntu',
      '--os-version',
      '24.04',
      '--family',
      'General Purpose',
      '--profile',
      'prod'
    ]);

    expect(nodeStub.listNodeCatalogPlans).toHaveBeenCalledWith({
      category: 'Ubuntu',
      display_category: 'Linux Virtual Node',
      os: 'Ubuntu',
      osversion: '24.04'
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'plan-list',
        items: [],
        query: {
          billing_type: 'all',
          category: 'Ubuntu',
          display_category: 'Linux Virtual Node',
          family: 'General Purpose',
          os: 'Ubuntu',
          osversion: '24.04'
        }
      })
    );
  });

  it('renders help when the os and plan namespaces are called without a subcommand', async () => {
    const { runtime } = createRuntimeFixture();
    const program = createProgram(runtime);
    const nodeCommand = program.commands
      .find((c) => c.name() === 'myaccount')
      ?.commands.find((c) => c.name() === 'node');
    const osCommand = nodeCommand?.commands.find((c) => c.name() === 'os');
    const planCommand = nodeCommand?.commands.find((c) => c.name() === 'plan');

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'os'
    ]);
    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'plan'
    ]);

    expect(osCommand?.helpInformation()).toContain('list');
    expect(planCommand?.helpInformation()).toContain(
      'Discover valid plan and image pairs for node creation.'
    );
    expect(planCommand?.helpInformation()).toContain('list');
  });

  it('requests power-on through the node subtree', async () => {
    const { nodeStub, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'power-on',
      '101',
      '--profile',
      'prod'
    ]);

    expect(nodeStub.powerOnNode).toHaveBeenCalledWith('101');
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'power-on',
        node_id: 101,
        result: {
          action_id: 701,
          created_at: '2026-03-14T08:10:00Z',
          image_id: null,
          status: 'In Progress'
        }
      })
    );
  });

  it('renders human power-on output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'power-on',
      '101',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain('Requested power on for node 101.');
    expect(stdout.buffer).toContain('Action ID: 701');
  });

  it('requests node upgrade through the top-level lifecycle command', async () => {
    const { confirm, nodeStub, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'upgrade',
      '101',
      '--plan',
      'C3-4vCPU-8RAM-100DISK-C3.8GB-Ubuntu-24.04-Delhi',
      '--image',
      'Ubuntu-24.04-Distro',
      '--profile',
      'prod',
      '--force'
    ]);

    expect(confirm).not.toHaveBeenCalled();
    expect(nodeStub.upgradeNode).toHaveBeenCalledWith('101', {
      image: 'Ubuntu-24.04-Distro',
      plan: 'C3-4vCPU-8RAM-100DISK-C3.8GB-Ubuntu-24.04-Delhi'
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'upgrade',
        details: {
          location: 'Delhi',
          new_node_image_id: 8802,
          old_node_image_id: 8801,
          vm_id: 100157
        },
        image_kept: false,
        message: 'Node upgrade initiated',
        node_id: 101,
        requested: {
          image: 'Ubuntu-24.04-Distro',
          plan: 'C3-4vCPU-8RAM-100DISK-C3.8GB-Ubuntu-24.04-Delhi'
        }
      })
    );
  });

  it('passes upgrade context overrides and force through to the node service', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const upgradeNodeSpy = vi.spyOn(NodeService.prototype, 'upgradeNode');

    try {
      await program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'upgrade',
        '101',
        '--plan',
        'plan-ctx',
        '--image',
        'Ubuntu-24.04-Distro',
        '--profile',
        'prod',
        '--location',
        'Chennai',
        '--project-id',
        '98765',
        '--force'
      ]);
    } finally {
      expect(upgradeNodeSpy).toHaveBeenCalledWith('101', {
        profile: 'prod',
        force: true,
        image: 'Ubuntu-24.04-Distro',
        location: 'Chennai',
        plan: 'plan-ctx',
        projectId: '98765'
      });
      upgradeNodeSpy.mockRestore();
    }
  });

  it('requests node image create with the provided name', async () => {
    const { nodeStub, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'image',
      'create',
      '101',
      '--name',
      'node-a-image',
      '--profile',
      'prod'
    ]);

    expect(nodeStub.saveNodeImage).toHaveBeenCalledWith('101', 'node-a-image');
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'image-create',
        image_name: 'node-a-image',
        message: null,
        node_id: 101,
        result: {
          action_id: 703,
          created_at: '2026-03-14T08:20:00Z',
          image_id: 'img-455',
          status: 'In Progress'
        },
        snapshot_id: null
      })
    );
  });

  it('renders human node image create output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'image',
      'create',
      '101',
      '--name',
      'node-a-image',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain(
      'Requested save image for node 101 as node-a-image.'
    );
    expect(stdout.buffer).toContain('Image ID: img-455');
  });

  it('routes VPC attach through the dedicated VPC client', async () => {
    const { runtime, stdout, vpcStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'vpc',
      'attach',
      '101',
      '--vpc-id',
      '23082',
      '--subnet-id',
      '991',
      '--private-ip',
      '10.0.0.25',
      '--profile',
      'prod'
    ]);

    expect(vpcStub.attachNodeVpc).toHaveBeenCalledWith({
      action: 'attach',
      input_ip: '10.0.0.25',
      network_id: 23082,
      node_id: 101,
      subnet_id: 991
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'vpc-attach',
        node_id: 101,
        result: {
          message: 'VPC attached successfully.',
          project_id: '12345'
        },
        vpc: {
          id: 23082,
          name: 'prod-vpc',
          private_ip: '10.0.0.25',
          subnet_id: 991
        }
      })
    );
  });

  it('renders human VPC attach output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'vpc',
      'attach',
      '101',
      '--vpc-id',
      '23082',
      '--subnet-id',
      '991',
      '--private-ip',
      '10.0.0.25',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain('Requested VPC attach for node 101.');
    expect(stdout.buffer).toContain('VPC ID: 23082');
    expect(stdout.buffer).toContain('Private IP: 10.0.0.25');
  });

  it('resolves node vm ids before detaching volumes', async () => {
    const { nodeStub, runtime, stdout, volumeStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'volume',
      'detach',
      '101',
      '--volume-id',
      '8801',
      '--profile',
      'prod'
    ]);

    expect(nodeStub.getNode).toHaveBeenCalledWith('101');
    expect(volumeStub.detachVolumeFromNode).toHaveBeenCalledWith(8801, {
      vm_id: 100157
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'volume-detach',
        node_id: 101,
        node_vm_id: 100157,
        result: {
          message: 'Block Storage Detach Process is Started.'
        },
        volume: {
          id: 8801
        }
      })
    );
  });

  it('renders human volume detach output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'volume',
      'detach',
      '101',
      '--volume-id',
      '8801',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain('Requested volume detach for node 101.');
    expect(stdout.buffer).toContain('Volume ID: 8801');
    expect(stdout.buffer).toContain(
      'Message: Block Storage Detach Process is Started.'
    );
  });

  it('resolves saved ssh key ids before sending the node request', async () => {
    const { nodeStub, runtime, sshKeyStub, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'ssh-key',
      'attach',
      '101',
      '--ssh-key-id',
      '12',
      '--ssh-key-id',
      '13',
      '--ssh-key-id',
      '12',
      '--profile',
      'prod'
    ]);

    expect(sshKeyStub.listSshKeys).toHaveBeenCalledTimes(1);
    expect(nodeStub.attachSshKeys).toHaveBeenCalledWith('101', [
      {
        label: 'admin',
        ssh_key: 'ssh-ed25519 AAAA admin@example.com'
      },
      {
        label: 'deploy',
        ssh_key: 'ssh-ed25519 BBBB deploy@example.com'
      }
    ]);
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'ssh-key-attach',
        node_id: 101,
        result: {
          action_id: 801,
          created_at: '2026-03-14T08:00:00Z',
          image_id: null,
          status: 'Done'
        },
        ssh_keys: [
          {
            id: 12,
            label: 'admin'
          },
          {
            id: 13,
            label: 'deploy'
          }
        ]
      })
    );
  });

  it('passes ssh-key action context overrides through to the node service', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const attachSshKeysSpy = vi.spyOn(NodeService.prototype, 'attachSshKeys');

    try {
      await program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'ssh-key',
        'attach',
        '101',
        '--ssh-key-id',
        '12',
        '--profile',
        'prod',
        '--location',
        'Chennai',
        '--project-id',
        '98765'
      ]);
    } finally {
      expect(attachSshKeysSpy).toHaveBeenCalledWith('101', {
        profile: 'prod',
        location: 'Chennai',
        projectId: '98765',
        sshKeyIds: ['12']
      });
      attachSshKeysSpy.mockRestore();
    }
  });

  it('passes security-group action context overrides through to the node service', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const attachSecurityGroupsSpy = vi.spyOn(
      NodeService.prototype,
      'attachSecurityGroups'
    );
    const detachSecurityGroupsSpy = vi.spyOn(
      NodeService.prototype,
      'detachSecurityGroups'
    );

    try {
      await program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'security-group',
        'attach',
        '101',
        '--security-group-id',
        '44',
        '--profile',
        'prod',
        '--location',
        'Chennai',
        '--project-id',
        '98765'
      ]);
      await program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'security-group',
        'detach',
        '101',
        '--security-group-id',
        '45',
        '--profile',
        'prod',
        '--location',
        'Chennai',
        '--project-id',
        '98765'
      ]);
    } finally {
      expect(attachSecurityGroupsSpy).toHaveBeenCalledWith('101', {
        profile: 'prod',
        location: 'Chennai',
        projectId: '98765',
        securityGroupIds: ['44']
      });
      expect(detachSecurityGroupsSpy).toHaveBeenCalledWith('101', {
        profile: 'prod',
        location: 'Chennai',
        projectId: '98765',
        securityGroupIds: ['45']
      });
      attachSecurityGroupsSpy.mockRestore();
      detachSecurityGroupsSpy.mockRestore();
    }
  });

  it('requires force outside an interactive terminal for public-ip detach after resolving node details', async () => {
    const { confirm, nodeStub, reservedIpStub, runtime } = createRuntimeFixture(
      {
        isInteractive: false
      }
    );
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await expect(
      program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'public-ip',
        'detach',
        '101',
        '--profile',
        'prod'
      ])
    ).rejects.toThrow(/requires confirmation/i);
    expect(nodeStub.getNode).toHaveBeenCalledWith('101');
    expect(confirm).not.toHaveBeenCalled();
    expect(reservedIpStub.detachNodePublicIp).not.toHaveBeenCalled();
  });

  it('skips confirmation for public-ip detach when --force is supplied', async () => {
    const { confirm, reservedIpStub, runtime, stdout } = createRuntimeFixture({
      isInteractive: false
    });
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'public-ip',
      'detach',
      '101',
      '--profile',
      'prod',
      '--force'
    ]);

    expect(confirm).not.toHaveBeenCalled();
    expect(reservedIpStub.detachNodePublicIp).toHaveBeenCalledWith({
      public_ip: '1.1.1.1',
      type: 'detach',
      vm_id: 100157
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'public-ip-detach',
        message: 'Public IP detached successfully.',
        node_id: 101,
        public_ip: '1.1.1.1'
      })
    );
  });

  it('renders human public-ip detach output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'public-ip',
      'detach',
      '101',
      '--profile',
      'prod',
      '--force'
    ]);

    expect(stdout.buffer).toContain('Requested public IP detach for node 101.');
    expect(stdout.buffer).toContain('Public IP: 1.1.1.1');
    expect(stdout.buffer).toContain(
      'Message: Public IP detached successfully.'
    );
    expect(stdout.buffer).toContain(
      'Warning: This node may no longer be publicly reachable.'
    );
  });

  it('cancels deletion when the confirmation is declined', async () => {
    const { confirm, nodeStub, runtime, stdout } = createRuntimeFixture({
      confirmResult: false,
      isInteractive: true
    });
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'delete',
      '101',
      '--profile',
      'prod'
    ]);

    expect(confirm).toHaveBeenCalledWith(
      'Delete node 101? This cannot be undone.'
    );
    expect(nodeStub.deleteNode).not.toHaveBeenCalled();
    expect(stdout.buffer.toLowerCase()).toContain('cancelled');
  });

  it('requires force outside an interactive terminal', async () => {
    const { nodeStub, runtime } = createRuntimeFixture({
      isInteractive: false
    });
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await expect(
      program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'delete',
        '101',
        '--profile',
        'prod'
      ])
    ).rejects.toThrow(/requires confirmation/i);
    expect(nodeStub.deleteNode).not.toHaveBeenCalled();
  });

  it('deletes a node when force is supplied', async () => {
    const { confirm, nodeStub, runtime, stdout } = createRuntimeFixture({
      isInteractive: false
    });
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'delete',
      '101',
      '--profile',
      'prod',
      '--force'
    ]);

    expect(confirm).not.toHaveBeenCalled();
    expect(nodeStub.deleteNode).toHaveBeenCalledWith('101', undefined);
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'delete',
        cancelled: false,
        message: 'Success',
        node_id: 101,
        reserve_public_ip_requested: false
      })
    );
  });

  it('deletes a node while requesting public IP reservation when --reserve-public-ip is supplied', async () => {
    const { confirm, nodeStub, runtime, stdout } = createRuntimeFixture({
      isInteractive: false
    });
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'node',
      'delete',
      '101',
      '--profile',
      'prod',
      '--reserve-public-ip',
      '--force'
    ]);

    expect(confirm).not.toHaveBeenCalled();
    expect(nodeStub.deleteNode).toHaveBeenCalledWith('101', {
      reserve_ip_required: 'true'
    });
    expect(stdout.buffer).toBe(
      toJsonOutput({
        action: 'delete',
        cancelled: false,
        message: 'Success',
        node_id: 101,
        reserve_public_ip_requested: true
      })
    );
  });

  it('rejects non-numeric node identifiers', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await expect(
      program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'node',
        'get',
        'node-abc',
        '--profile',
        'prod'
      ])
    ).rejects.toThrow(/Node ID must be numeric/i);
  });

  it('describes the saved-image flag without the raw API field name', () => {
    const { runtime } = createRuntimeFixture();
    const program = createProgram(runtime);
    const nodeCommand = program.commands
      .find((c) => c.name() === 'myaccount')
      ?.commands.find((command) => command.name() === 'node');
    const createHelp =
      nodeCommand?.commands
        .find((command) => command.name() === 'create')
        ?.helpInformation() ?? '';

    expect(createHelp).toContain('its Template ID from');
    expect(createHelp).not.toContain('template_id');
  });

  it('shows node help with the state verbs and the os, plan and image namespaces', () => {
    const { runtime } = createRuntimeFixture();
    const program = createProgram(runtime);
    const nodeCommand = program.commands
      .find((c) => c.name() === 'myaccount')
      ?.commands.find((command) => command.name() === 'node');

    expect(nodeCommand).toBeDefined();
    const help = nodeCommand?.helpInformation() ?? '';
    for (const name of [
      'os',
      'plan',
      'image',
      'power-on',
      'protect',
      'create'
    ]) {
      expect(help).toContain(name);
    }
    expect(help).not.toMatch(/^ {2}(action|catalog) /m);
  });

  it('renders help when node namespaces are called without a concrete subcommand', async () => {
    const { runtime } = createRuntimeFixture();
    const program = createProgram(runtime);
    const nodeCommand = program.commands
      .find((c) => c.name() === 'myaccount')
      ?.commands.find((command) => command.name() === 'node');
    const imageCommand = nodeCommand?.commands.find(
      (command) => command.name() === 'image'
    );
    const publicIpCommand = nodeCommand?.commands.find(
      (command) => command.name() === 'public-ip'
    );
    const sshKeyCommand = nodeCommand?.commands.find(
      (command) => command.name() === 'ssh-key'
    );
    const volumeCommand = nodeCommand?.commands.find(
      (command) => command.name() === 'volume'
    );
    const securityGroupCommand = nodeCommand?.commands.find(
      (command) => command.name() === 'security-group'
    );
    const vpcCommand = nodeCommand?.commands.find(
      (command) => command.name() === 'vpc'
    );

    await program.parseAsync(['node', CLI_COMMAND_NAME, 'myaccount', 'node']);
    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'image'
    ]);
    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'public-ip'
    ]);
    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'ssh-key'
    ]);
    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'volume'
    ]);
    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'security-group'
    ]);
    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'node',
      'vpc'
    ]);

    expect(imageCommand?.helpInformation()).toContain('create');
    expect(publicIpCommand?.helpInformation()).toContain('detach');
    expect(sshKeyCommand?.helpInformation()).toContain('attach');
    expect(volumeCommand?.helpInformation()).toContain('detach');
    expect(securityGroupCommand?.helpInformation()).toContain('attach');
    expect(vpcCommand?.helpInformation()).toContain('detach');
  });
});
