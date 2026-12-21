import { AppError } from '../../../../src/core/errors.js';
import type {
  ConfigFile,
  ResolvedCredentials
} from '../../../../src/config/index.js';
import type { LoadBalancerClient } from '../../../../src/myaccount/load-balancer/index.js';
import { ReservedIpService } from '../../../../src/myaccount/reserved-ip/service.js';
import type { NodeClient } from '../../../../src/myaccount/node/index.js';
import type { ReservedIpClient } from '../../../../src/myaccount/reserved-ip/index.js';

function createConfig(): ConfigFile {
  return {
    default: 'prod',
    profiles: {
      prod: {
        api_key: 'api-key',
        auth_token: 'auth-token',
        myaccount: { location: 'Delhi', project_id: '98765' }
      }
    }
  };
}

function sampleReservedIpSummary() {
  return {
    appliance_type: 'NODE',
    bought_at: '04-11-2024 10:37',
    floating_ip_attached_nodes: [
      {
        id: 101,
        ip_address_private: '10.0.0.5',
        ip_address_public: '164.52.198.55',
        name: 'node-a',
        security_group_status: 'Updated',
        status_name: 'Running',
        vm_id: 100157
      }
    ],
    ip_address: '164.52.198.54',
    project_name: 'default-project',
    reserve_id: 12662,
    reserved_type: 'AddonIP',
    status: 'Assigned',
    vm_id: 100157,
    vm_name: 'node-a'
  };
}

function createServiceFixture(options?: {
  confirmResult?: boolean;
  isInteractive?: boolean;
}): {
  attachReservedIpToNode: ReturnType<typeof vi.fn>;
  confirm: ReturnType<typeof vi.fn>;
  createReservedIp: ReturnType<typeof vi.fn>;
  createReservedIpClient: ReturnType<typeof vi.fn>;
  deleteReservedIp: ReturnType<typeof vi.fn>;
  detachReservedIpFromNode: ReturnType<typeof vi.fn>;
  getNode: ReturnType<typeof vi.fn>;
  listReservedIps: ReturnType<typeof vi.fn>;
  receivedCredentials: () => ResolvedCredentials | undefined;
  getLoadBalancer: ReturnType<typeof vi.fn>;
  reserveNodePublicIp: ReturnType<typeof vi.fn>;
  service: ReservedIpService;
} {
  const getLoadBalancer = vi.fn();
  const attachReservedIpToNode = vi.fn();
  const createReservedIp = vi.fn();
  const deleteReservedIp = vi.fn();
  const detachReservedIpFromNode = vi.fn();
  const listReservedIps = vi.fn();
  const getNode = vi.fn();
  const reserveNodePublicIp = vi.fn();
  const confirm = vi.fn(() => Promise.resolve(options?.confirmResult ?? true));
  let credentials: ResolvedCredentials | undefined;

  const reservedIpClient: ReservedIpClient = {
    attachReservedIpToNode,
    createReservedIp,
    deleteReservedIp,
    detachNodePublicIp: vi.fn(),
    detachReservedIpFromNode,
    listReservedIps,
    reserveNodePublicIp
  };
  const nodeClient: NodeClient = {
    createSnapshot: vi.fn(),
    deleteSnapshot: vi.fn(),
    listSnapshots: vi.fn(),
    saveSnapshotAsImage: vi.fn(),
    attachSshKeys: vi.fn(),
    createNode: vi.fn(),
    deleteNode: vi.fn(),
    getNode,
    listNodeCatalogOs: vi.fn(),
    listNodeCatalogPlans: vi.fn(),
    listNodes: vi.fn(),
    powerOffNode: vi.fn(),
    powerOnNode: vi.fn(),
    rebootNode: vi.fn(),
    setDeletionProtection: vi.fn(),
    saveNodeImage: vi.fn(),
    upgradeNode: vi.fn()
  };
  const createReservedIpClient = vi.fn(
    (resolvedCredentials: ResolvedCredentials) => {
      credentials = resolvedCredentials;
      return reservedIpClient;
    }
  );
  const service = new ReservedIpService({
    confirm,
    createLoadBalancerClient: vi.fn(
      () => ({ getLoadBalancer }) as unknown as LoadBalancerClient
    ),
    createNodeClient: vi.fn(() => nodeClient),
    createReservedIpClient,
    isInteractive: options?.isInteractive ?? true,
    store: {
      configPath: '/tmp/e2ectl-config.json',
      read: () => Promise.resolve(createConfig())
    }
  });

  return {
    attachReservedIpToNode,
    confirm,
    createReservedIp,
    createReservedIpClient,
    deleteReservedIp,
    detachReservedIpFromNode,
    getLoadBalancer,
    getNode,
    listReservedIps,
    receivedCredentials: () => credentials,
    reserveNodePublicIp,
    service
  };
}

describe('ReservedIpService', () => {
  it('lists reserved IPs using resolved saved defaults and normalizes fields', async () => {
    const { listReservedIps, receivedCredentials, service } =
      createServiceFixture();

    listReservedIps.mockResolvedValue([sampleReservedIpSummary()]);

    const result = await service.listReservedIps({ profile: 'prod' });

    expect(receivedCredentials()).toMatchObject({
      profile: 'prod',
      location: 'Delhi',
      project_id: '98765'
    });
    expect(result).toEqual({
      action: 'list',
      items: [
        {
          appliance_type: 'NODE',
          bought_at: '04-11-2024 10:37',
          floating_ip_attached_nodes: [
            {
              id: 101,
              ip_address_private: '10.0.0.5',
              ip_address_public: '164.52.198.55',
              name: 'node-a',
              security_group_status: 'Updated',
              status_name: 'Running',
              vm_id: 100157
            }
          ],
          ip_address: '164.52.198.54',
          project_name: 'default-project',
          reserve_id: 12662,
          reserved_type: 'AddonIP',
          status: 'Assigned',
          vm_id: 100157,
          vm_name: 'node-a'
        }
      ]
    });
  });

  it('gets one reserved IP by filtering the list and reuses the normalized item shape', async () => {
    const { listReservedIps, service } = createServiceFixture();

    listReservedIps.mockResolvedValue([sampleReservedIpSummary()]);

    const listResult = await service.listReservedIps({ profile: 'prod' });
    const getResult = await service.getReservedIp('164.52.198.54', {
      profile: 'prod'
    });

    expect(getResult).toEqual({
      action: 'get',
      reserved_ip: listResult.items[0]
    });
  });

  it('fails locally when get receives an invalid IPv4 address', async () => {
    const { createReservedIpClient, listReservedIps, service } =
      createServiceFixture();

    await expect(
      service.getReservedIp('not-an-ip', { profile: 'prod' })
    ).rejects.toMatchObject({
      code: 'INVALID_RESERVED_IP_ADDRESS',
      message: 'Reserved IP address must be a valid IPv4 address.'
    });
    expect(createReservedIpClient).not.toHaveBeenCalled();
    expect(listReservedIps).not.toHaveBeenCalled();
  });

  it('fails locally when attach receives an invalid IPv4 address', async () => {
    const { createReservedIpClient, getNode, service } = createServiceFixture();

    await expect(
      service.attachReservedIpToNode('not-an-ip', {
        profile: 'prod',
        nodeId: '101'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_RESERVED_IP_ADDRESS',
      message: 'Reserved IP address must be a valid IPv4 address.'
    });
    expect(createReservedIpClient).not.toHaveBeenCalled();
    expect(getNode).not.toHaveBeenCalled();
  });

  it('fails locally when detach receives an invalid IPv4 address', async () => {
    const { createReservedIpClient, getNode, service } = createServiceFixture();

    await expect(
      service.detachReservedIpFromNode('not-an-ip', {
        profile: 'prod',
        nodeId: '101'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_RESERVED_IP_ADDRESS',
      message: 'Reserved IP address must be a valid IPv4 address.'
    });
    expect(createReservedIpClient).not.toHaveBeenCalled();
    expect(getNode).not.toHaveBeenCalled();
  });

  it('fails locally when delete receives an invalid IPv4 address', async () => {
    const { createReservedIpClient, deleteReservedIp, service } =
      createServiceFixture();

    await expect(
      service.deleteReservedIp('not-an-ip', {
        profile: 'prod',
        force: true
      })
    ).rejects.toMatchObject({
      code: 'INVALID_RESERVED_IP_ADDRESS',
      message: 'Reserved IP address must be a valid IPv4 address.'
    });
    expect(createReservedIpClient).not.toHaveBeenCalled();
    expect(deleteReservedIp).not.toHaveBeenCalled();
  });

  it('returns a clear not-found error when no reserved IP matches exactly', async () => {
    const { listReservedIps, service } = createServiceFixture();

    listReservedIps.mockResolvedValue([
      {
        ...sampleReservedIpSummary(),
        ip_address: '164.52.198.55'
      }
    ]);

    await expect(
      service.getReservedIp('164.52.198.54', {
        profile: 'prod'
      })
    ).rejects.toMatchObject({
      code: 'RESERVED_IP_NOT_FOUND',
      message: 'Reserved IP 164.52.198.54 was not found.'
    });
    expect(listReservedIps).toHaveBeenCalledTimes(1);
  });

  it('creates reserved IPs from the default network without resolving node details', async () => {
    const { createReservedIp, getNode, listReservedIps, service } =
      createServiceFixture();

    createReservedIp.mockResolvedValue({
      ...sampleReservedIpSummary(),
      status: 'Reserved',
      vm_id: null,
      vm_name: '--'
    });
    listReservedIps.mockResolvedValue([
      {
        ...sampleReservedIpSummary(),
        status: 'Reserved',
        vm_id: null,
        vm_name: '--'
      }
    ]);

    const result = await service.createReservedIp({ profile: 'prod' });

    expect(result).toEqual({
      action: 'create',
      reserved_ip: {
        appliance_type: 'NODE',
        bought_at: '04-11-2024 10:37',
        floating_ip_attached_nodes: [
          {
            id: 101,
            ip_address_private: '10.0.0.5',
            ip_address_public: '164.52.198.55',
            name: 'node-a',
            security_group_status: 'Updated',
            status_name: 'Running',
            vm_id: 100157
          }
        ],
        ip_address: '164.52.198.54',
        project_name: 'default-project',
        reserve_id: 12662,
        reserved_type: 'AddonIP',
        status: 'Reserved',
        vm_id: null,
        vm_name: '--'
      },
      source: 'default-network'
    });
    expect(createReservedIp).toHaveBeenCalledTimes(1);
    expect(createReservedIp).toHaveBeenCalledWith();
    expect(getNode).not.toHaveBeenCalled();
  });

  it('waits for created reserved IPs to show up in inventory before returning', async () => {
    vi.useFakeTimers();

    try {
      const { createReservedIp, listReservedIps, service } =
        createServiceFixture();

      createReservedIp.mockResolvedValue({
        ...sampleReservedIpSummary(),
        status: 'Reserved',
        vm_id: null,
        vm_name: '--'
      });
      listReservedIps.mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          ...sampleReservedIpSummary(),
          status: 'Reserved',
          vm_id: null,
          vm_name: '--'
        }
      ]);

      const resultPromise = service.createReservedIp({ profile: 'prod' });

      await vi.runAllTimersAsync();

      await expect(resultPromise).resolves.toMatchObject({
        action: 'create',
        reserved_ip: {
          ip_address: '164.52.198.54',
          status: 'Reserved'
        }
      });
      expect(listReservedIps).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails clearly when a created reserved IP never appears in inventory', async () => {
    vi.useFakeTimers();

    try {
      const { createReservedIp, listReservedIps, service } =
        createServiceFixture();

      createReservedIp.mockResolvedValue({
        ...sampleReservedIpSummary(),
        status: 'Reserved',
        vm_id: null,
        vm_name: '--'
      });
      listReservedIps.mockResolvedValue([]);

      const resultPromise = service
        .createReservedIp({ profile: 'prod' })
        .catch((error: unknown) => error);

      await vi.runAllTimersAsync();

      await expect(resultPromise).resolves.toMatchObject({
        code: 'RESERVED_IP_INVENTORY_TIMEOUT',
        // Exit 1, not 5: the IP was created, so a retry would reserve another.
        exitCode: 1,
        message:
          'Reserved IP 164.52.198.54 did not appear in inventory after the create request succeeded.'
      });
      expect(listReservedIps).toHaveBeenCalledTimes(8);
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the created address when reading it back fails', async () => {
    const { createReservedIp, listReservedIps, service } =
      createServiceFixture();
    createReservedIp.mockResolvedValue(sampleReservedIpSummary());
    listReservedIps.mockRejectedValue(
      new AppError('down', { code: 'API_REQUEST_FAILED', exitCode: 5 })
    );

    await expect(
      service.createReservedIp({ profile: 'prod' })
    ).rejects.toMatchObject({
      code: 'RESERVED_IP_READ_FAILED',
      exitCode: 1,
      message:
        'Reserved IP 164.52.198.54 was created, but reading it back failed.'
    });
  });

  it('reserves the current node public IP through the live-reserve action path', async () => {
    const { getNode, reserveNodePublicIp, service } = createServiceFixture();

    getNode.mockResolvedValue({
      id: 101,
      name: 'node-a',
      plan: 'C3.8GB',
      public_ip_address: '164.52.198.55',
      status: 'Running',
      vm_id: 100157
    });
    reserveNodePublicIp.mockResolvedValue({
      ip_address: '164.52.198.55',
      message: 'IP reserved successfully.',
      status: 'Live Reserved',
      vm_id: 100157,
      vm_name: 'node-a'
    });

    const result = await service.reserveNodePublicIp({
      profile: 'prod',
      nodeId: '101'
    });

    expect(getNode).toHaveBeenCalledWith('101');
    expect(reserveNodePublicIp).toHaveBeenCalledWith('164.52.198.55', {
      type: 'live-reserve',
      vm_id: 100157
    });
    expect(result).toEqual({
      action: 'reserve',
      ip_address: '164.52.198.55',
      message: 'IP reserved successfully.',
      node_id: 101,
      status: 'Live Reserved'
    });
  });

  it('fails clearly for reserve --node-id when the node has no public IP', async () => {
    const { getNode, reserveNodePublicIp, service } = createServiceFixture();

    getNode.mockResolvedValue({
      id: 101,
      name: 'node-a',
      plan: 'C3.8GB',
      public_ip_address: null,
      status: 'Running',
      vm_id: 100157
    });

    await expect(
      service.reserveNodePublicIp({
        profile: 'prod',
        nodeId: '101'
      })
    ).rejects.toMatchObject({
      code: 'NODE_PUBLIC_IP_UNAVAILABLE',
      message: 'This node does not have a current public IP to reserve.'
    });

    expect(reserveNodePublicIp).not.toHaveBeenCalled();
  });

  it('fails clearly for reserve --node-id when node details do not include a vm_id', async () => {
    const { getNode, reserveNodePublicIp, service } = createServiceFixture();

    getNode.mockResolvedValue({
      id: 101,
      name: 'node-a',
      plan: 'C3.8GB',
      public_ip_address: '164.52.198.55',
      status: 'Running'
    });

    await expect(
      service.reserveNodePublicIp({
        profile: 'prod',
        nodeId: '101'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_NODE_DETAILS',
      message: 'The MyAccount API did not return a VM ID for this node.'
    });

    expect(reserveNodePublicIp).not.toHaveBeenCalled();
  });

  it('fails locally for reserve --node-id when the node id is not numeric', async () => {
    const { createReservedIpClient, getNode, service } = createServiceFixture();

    await expect(
      service.reserveNodePublicIp({
        profile: 'prod',
        nodeId: 'node-a'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_NODE_ID',
      message: 'Node ID must be numeric.'
    });

    expect(createReservedIpClient).not.toHaveBeenCalled();
    expect(getNode).not.toHaveBeenCalled();
  });

  it('reserves through --node-id when only --node-id is passed', async () => {
    const { getNode, reserveNodePublicIp, service } = createServiceFixture();

    getNode.mockResolvedValue({
      id: 101,
      name: 'node-a',
      plan: 'C3.8GB',
      public_ip_address: '164.52.198.55',
      status: 'Running',
      vm_id: 100157
    });
    reserveNodePublicIp.mockResolvedValue({
      ip_address: '164.52.198.55',
      message: 'IP reserved successfully.',
      status: 'Live Reserved'
    });

    await expect(
      service.reservePublicIp({ profile: 'prod', nodeId: '101' })
    ).resolves.toMatchObject({ action: 'reserve', node_id: 101 });
  });

  it('reserves an external load balancer public IP through --lb-id', async () => {
    const { getLoadBalancer, getNode, reserveNodePublicIp, service } =
      createServiceFixture();

    getLoadBalancer.mockResolvedValue({
      appliance_name: 'web-lb',
      context: [
        {
          backends: [],
          lb_port: '80',
          node_list_type: 'S',
          plan_name: 'LB-2',
          tcp_backend: []
        }
      ],
      id: 10,
      node_detail: { public_ip: '203.0.113.20', vm_id: 1001 },
      public_ip: '203.0.113.20',
      status: 'Running'
    });
    reserveNodePublicIp.mockResolvedValue({
      ip_address: '203.0.113.20',
      message: 'IP reserved successfully.',
      status: 'Live Reserved'
    });

    const result = await service.reservePublicIp({
      profile: 'prod',
      lbId: '10'
    });

    expect(getLoadBalancer).toHaveBeenCalledWith('10');
    expect(getNode).not.toHaveBeenCalled();
    expect(reserveNodePublicIp).toHaveBeenCalledWith('203.0.113.20', {
      type: 'live-reserve',
      vm_id: 1001
    });
    expect(result).toEqual({
      action: 'reserve',
      ip_address: '203.0.113.20',
      lb_id: 10,
      lb_name: 'web-lb',
      message: 'IP reserved successfully.',
      status: 'Live Reserved'
    });
  });

  it.each([
    ['neither', {}],
    ['both', { lbId: '10', nodeId: '101' }]
  ])(
    'rejects reserve when %s of --node-id and --lb-id is passed',
    async (_label, targets) => {
      const { createReservedIpClient, service } = createServiceFixture();

      await expect(
        service.reservePublicIp({ profile: 'prod', ...targets })
      ).rejects.toMatchObject({
        code: 'INVALID_INPUT_COMBINATION',
        message: 'Pass exactly one of --node-id or --lb-id.'
      });
      expect(createReservedIpClient).not.toHaveBeenCalled();
    }
  );

  it('fails locally for reserve when the load balancer id is not numeric', async () => {
    const { getLoadBalancer, service } = createServiceFixture();

    await expect(
      service.reservePublicIp({ profile: 'prod', lbId: 'web-lb' })
    ).rejects.toMatchObject({ code: 'INVALID_NUMERIC_ID' });
    expect(getLoadBalancer).not.toHaveBeenCalled();
  });

  it('attaches reserved IPs to nodes after resolving the backend vm_id from the CLI node id', async () => {
    const { attachReservedIpToNode, getNode, service } = createServiceFixture();

    getNode.mockResolvedValue({
      id: 101,
      name: 'node-a',
      plan: 'C3.8GB',
      public_ip_address: '164.52.198.55',
      status: 'Running',
      vm_id: 100157
    });
    attachReservedIpToNode.mockResolvedValue({
      ip_address: '164.52.198.54',
      message: 'IP assigned successfully.',
      status: 'Assigned',
      vm_id: 100157,
      vm_name: 'node-a'
    });

    const result = await service.attachReservedIpToNode('164.52.198.54', {
      profile: 'prod',
      nodeId: '101'
    });

    expect(getNode).toHaveBeenCalledWith('101');
    expect(attachReservedIpToNode).toHaveBeenCalledWith('164.52.198.54', {
      type: 'attach',
      vm_id: 100157
    });
    expect(result).toEqual({
      action: 'attach',
      message: 'IP assigned successfully.',
      node_id: 101,
      reserved_ip: {
        ip_address: '164.52.198.54',
        status: 'Assigned',
        vm_id: 100157,
        vm_name: 'node-a'
      }
    });
  });

  it('fails locally for attach when the node id is not numeric', async () => {
    const { attachReservedIpToNode, getNode, service } = createServiceFixture();

    await expect(
      service.attachReservedIpToNode('164.52.198.54', {
        profile: 'prod',
        nodeId: 'node-a'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_NODE_ID',
      message: 'Node ID must be numeric.'
    });

    expect(attachReservedIpToNode).not.toHaveBeenCalled();
    expect(getNode).not.toHaveBeenCalled();
  });

  it('detaches reserved IPs from nodes after resolving the backend vm_id from the CLI node id', async () => {
    const { detachReservedIpFromNode, getNode, service } =
      createServiceFixture();

    getNode.mockResolvedValue({
      id: 101,
      name: 'node-a',
      plan: 'C3.8GB',
      public_ip_address: '164.52.198.55',
      status: 'Running',
      vm_id: 100157
    });
    detachReservedIpFromNode.mockResolvedValue({
      ip_address: '164.52.198.54',
      message: 'IP detached successfully.',
      status: 'Reserved',
      vm_id: 100157,
      vm_name: 'node-a'
    });

    const result = await service.detachReservedIpFromNode('164.52.198.54', {
      profile: 'prod',
      nodeId: '101'
    });

    expect(getNode).toHaveBeenCalledWith('101');
    expect(detachReservedIpFromNode).toHaveBeenCalledWith('164.52.198.54', {
      type: 'detach',
      vm_id: 100157
    });
    expect(result).toEqual({
      action: 'detach',
      message: 'IP detached successfully.',
      node_id: 101,
      reserved_ip: {
        ip_address: '164.52.198.54',
        status: 'Reserved',
        vm_id: 100157,
        vm_name: 'node-a'
      }
    });
  });

  it('fails clearly for attach when node details do not include a vm_id', async () => {
    const { attachReservedIpToNode, getNode, service } = createServiceFixture();

    getNode.mockResolvedValue({
      id: 101,
      name: 'node-a',
      plan: 'C3.8GB',
      public_ip_address: '164.52.198.55',
      status: 'Running'
    });

    await expect(
      service.attachReservedIpToNode('164.52.198.54', {
        profile: 'prod',
        nodeId: '101'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_NODE_DETAILS',
      message: 'The MyAccount API did not return a VM ID for this node.'
    });
    expect(attachReservedIpToNode).not.toHaveBeenCalled();
  });

  it('fails clearly for detach when node details do not include a vm_id', async () => {
    const { detachReservedIpFromNode, getNode, service } =
      createServiceFixture();

    getNode.mockResolvedValue({
      id: 101,
      name: 'node-a',
      plan: 'C3.8GB',
      public_ip_address: '164.52.198.55',
      status: 'Running'
    });

    await expect(
      service.detachReservedIpFromNode('164.52.198.54', {
        profile: 'prod',
        nodeId: '101'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_NODE_DETAILS',
      message: 'The MyAccount API did not return a VM ID for this node.'
    });
    expect(detachReservedIpFromNode).not.toHaveBeenCalled();
  });

  it('fails locally for detach when the node id is not numeric', async () => {
    const { detachReservedIpFromNode, getNode, service } =
      createServiceFixture();

    await expect(
      service.detachReservedIpFromNode('164.52.198.54', {
        profile: 'prod',
        nodeId: 'node-a'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_NODE_ID',
      message: 'Node ID must be numeric.'
    });

    expect(detachReservedIpFromNode).not.toHaveBeenCalled();
    expect(getNode).not.toHaveBeenCalled();
  });

  it('returns a cancelled delete result when the confirmation prompt is declined', async () => {
    const { confirm, deleteReservedIp, service } = createServiceFixture({
      confirmResult: false
    });

    const result = await service.deleteReservedIp('164.52.198.54', {
      profile: 'prod'
    });

    expect(confirm).toHaveBeenCalledWith(
      'Delete reserved IP 164.52.198.54? This cannot be undone.'
    );
    expect(deleteReservedIp).not.toHaveBeenCalled();
    expect(result).toEqual({
      action: 'delete',
      cancelled: true,
      ip_address: '164.52.198.54'
    });
  });

  it('fails in non-interactive mode when delete omits --force', async () => {
    const { deleteReservedIp, service } = createServiceFixture({
      isInteractive: false
    });

    await expect(
      service.deleteReservedIp('164.52.198.54', { profile: 'prod' })
    ).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      message:
        'Deleting a reserved IP requires confirmation in an interactive terminal.'
    });
    expect(deleteReservedIp).not.toHaveBeenCalled();
  });
});
