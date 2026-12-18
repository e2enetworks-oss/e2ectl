import { TirTrainingClusterService } from '../../../../src/tir/training-cluster/service.js';
import {
  CLUSTER,
  clientMocks,
  createStore,
  OTHER_CLIENTS,
  type ClientMocks
} from './fixtures.js';

const CREATE_OPTIONS = {
  datasetId: [],
  imageVersionId: '12',
  name: 'llm-train-b',
  nodes: '2',
  pfsId: [],
  planId: '9001',
  sfsId: ['77:/shared'],
  sshKeyId: ['301'],
  wait: true,
  waitTimeout: '30m'
};

async function createService(mocks: ClientMocks) {
  const progress: string[] = [];
  const service = new TirTrainingClusterService({
    confirm: () => Promise.resolve(true),
    createTirDatasetClient: OTHER_CLIENTS.createTirDatasetClient!,
    createTirPfsClient: OTHER_CLIENTS.createTirPfsClient!,
    createTirPrivateClusterClient: OTHER_CLIENTS.createTirPrivateClusterClient!,
    createTirReservedIpClient: OTHER_CLIENTS.createTirReservedIpClient!,
    createTirSecurityGroupClient: OTHER_CLIENTS.createTirSecurityGroupClient!,
    createTirSfsClient: OTHER_CLIENTS.createTirSfsClient!,
    createTirSshKeyClient: OTHER_CLIENTS.createTirSshKeyClient!,
    createTirTrainingClusterClient: () => mocks,
    createTirVpcClient: OTHER_CLIENTS.createTirVpcClient!,
    isInteractive: false,
    pollIntervalMs: 1,
    progress: (line) => progress.push(line),
    prompt: () => Promise.resolve(''),
    store: await createStore()
  });
  return { progress, service };
}

function cluster(status: string, ready: number, extra: object = {}) {
  return { ...CLUSTER, status, workers: { ready, total: 2 }, ...extra };
}

describe('training cluster waits', () => {
  it('create --wait reports each status once and returns the connect details', async () => {
    const mocks = clientMocks();
    mocks.getCluster
      .mockResolvedValueOnce(cluster('Creating', 0, { ssh_public_ip: '' }))
      .mockResolvedValueOnce(cluster('Initializing Worker Nodes', 1))
      .mockResolvedValueOnce(cluster('Initializing Worker Nodes', 1))
      .mockResolvedValueOnce(cluster('Running', 2));
    const { progress, service } = await createService(mocks);

    const result = await service.create(CREATE_OPTIONS);

    expect(progress).toEqual([
      'Training cluster 501: Creating (0/2 workers ready)\n',
      'Training cluster 501: Initializing Worker Nodes (1/2 workers ready)\n',
      'Training cluster 501: Running (2/2 workers ready)\n'
    ]);
    expect(result).toMatchObject({
      items: [
        {
          ssh: { commands: ['ssh root@203.0.113.10'] },
          status: 'running'
        }
      ],
      waited: true
    });
  });

  it('create --wait timeout says the cluster still exists and is billed, with the worker note', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue(cluster('Initializing Worker Nodes', 1));
    const { service } = await createService(mocks);

    await expect(
      service.create({ ...CREATE_OPTIONS, waitTimeout: '1s' })
    ).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      exitCode: 1,
      message: 'Training cluster 501 still exists and is billed.',
      suggestion: expect.stringContaining('only 1 of 2 workers have joined')
    });
  }, 10_000);

  it('create --wait on Failed names delete', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue(cluster('Failed', 0));
    const { service } = await createService(mocks);

    await expect(service.create(CREATE_OPTIONS)).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_FAILED',
      exitCode: 1,
      suggestion: expect.stringContaining('training-cluster delete 501')
    });
  });

  it('terminate --wait waits for terminated and has its own timeout text', async () => {
    const mocks = clientMocks();
    mocks.getCluster
      .mockResolvedValueOnce(CLUSTER)
      .mockResolvedValueOnce(cluster('Terminating', 0))
      .mockResolvedValueOnce(cluster('Terminated', 0));
    const { service } = await createService(mocks);

    expect(
      await service.terminate('501', {
        force: true,
        wait: true,
        waitTimeout: '30m'
      })
    ).toMatchObject({
      changed: true,
      item: { status: 'terminated' },
      waited: true
    });

    mocks.getCluster
      .mockResolvedValueOnce(CLUSTER)
      .mockResolvedValue(cluster('Terminating', 0));
    const error = await service
      .terminate('501', { force: true, wait: true, waitTimeout: '1s' })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      exitCode: 1,
      message: 'Training cluster 501 is still terminating.',
      suggestion:
        'Billing stopped when termination began. Check `e2ectl tir training-cluster get 501`.'
    });
    expect((error as Error).message).not.toContain('billed');
  }, 10_000);

  it('terminate --wait fails when the cluster ends Failed', async () => {
    const mocks = clientMocks();
    mocks.getCluster
      .mockResolvedValueOnce(CLUSTER)
      .mockResolvedValue(cluster('Failed', 0));
    const { service } = await createService(mocks);

    await expect(
      service.terminate('501', { force: true, wait: true, waitTimeout: '30m' })
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_FAILED',
      exitCode: 1,
      suggestion: expect.stringContaining('training-cluster get 501')
    });
  });

  it('scale --wait waits until every worker of the new size is ready', async () => {
    const mocks = clientMocks();
    const four = (ready: number) => ({
      ...CLUSTER,
      no_of_nodes: 4,
      workers: { ready, total: 4 }
    });
    mocks.runAction.mockResolvedValueOnce(four(2));
    mocks.getCluster
      .mockResolvedValueOnce(CLUSTER)
      .mockResolvedValueOnce(four(3))
      .mockResolvedValueOnce(four(4));
    const { progress, service } = await createService(mocks);

    const result = await service.scale('501', {
      force: true,
      nodes: '4',
      removeNodeName: [],
      wait: true,
      waitTimeout: '30m'
    });
    expect(result).toMatchObject({
      item: { workers: { ready: 4, total: 4 } },
      waited: true
    });
    expect(progress.at(-1)).toBe(
      'Training cluster 501: Running (4/4 workers ready)\n'
    );
  });

  it('tolerates two failed status reads and still finishes the wait', async () => {
    const { AppError } = await import('../../../../src/core/errors.js');
    const mocks = clientMocks();
    mocks.getCluster
      .mockRejectedValueOnce(
        new AppError('TIR API request timed out.', {
          code: 'API_TIMEOUT',
          exitCode: 5
        })
      )
      .mockRejectedValueOnce(
        new AppError('TIR API request timed out.', {
          code: 'API_TIMEOUT',
          exitCode: 5
        })
      )
      .mockResolvedValueOnce(cluster('Running', 2));
    const { progress, service } = await createService(mocks);

    const result = await service.create(CREATE_OPTIONS);

    expect(result).toMatchObject({
      items: [{ status: 'running' }],
      waited: true
    });
    expect(
      progress.filter((line) => line.includes('check failed'))
    ).toHaveLength(2);
  });

  it('a retryable read failure after a change exits 1 with done_ids', async () => {
    const { AppError } = await import('../../../../src/core/errors.js');
    const mocks = clientMocks();
    mocks.runAction.mockResolvedValueOnce('Cluster terminated successfully');
    mocks.getCluster.mockResolvedValueOnce(CLUSTER).mockRejectedValueOnce(
      new AppError('TIR API request timed out.', {
        code: 'API_TIMEOUT',
        exitCode: 5
      })
    );
    const { service } = await createService(mocks);

    await expect(
      service.terminate('501', { force: true, waitTimeout: '30m' })
    ).rejects.toMatchObject({
      code: 'API_TIMEOUT',
      doneIds: [501],
      exitCode: 1
    });
  });
});

describe('TirTrainingClusterService security group ids', () => {
  it('refuses an empty list the parser would not let through', async () => {
    const mocks = clientMocks();
    const { service } = await createService(mocks);
    await expect(
      service.securityGroupAttach('501', { securityGroupId: [] })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Pass at least one --security-group-id.'
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });
});
