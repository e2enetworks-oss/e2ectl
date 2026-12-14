import {
  normalizeSlurmConfig,
  parseNodeList
} from '../../../../src/tir/training-cluster/slurm.js';
import {
  actionsSent,
  CLUSTER,
  clientMocks,
  runCli,
  SLURM_CONFIG,
  type ClientMocks
} from './fixtures.js';

const TC = ['tir', 'training-cluster'];

function mocksFor(extra: Record<string, unknown> = {}): ClientMocks {
  const mocks = clientMocks();
  mocks.getCluster.mockResolvedValue({
    ...CLUSTER,
    slurm_config: SLURM_CONFIG,
    slurm_config_nodes: ['slinky-0', 'slinky-1'],
    ...extra
  });
  return mocks;
}

describe('tir training-cluster partition edges', () => {
  it('updates one partition and leaves the others as they are', async () => {
    const other = { ...SLURM_CONFIG.partitions[0]!, name: 'batch' };
    const mocks = mocksFor({
      slurm_config: {
        ...SLURM_CONFIG,
        partitions: [...SLURM_CONFIG.partitions, other]
      }
    });
    await runCli(
      [
        ...TC,
        'partition',
        'update',
        '501',
        '--name',
        'batch',
        '--max-time',
        '02:00:00'
      ],
      mocks
    );
    const [body] = actionsSent(mocks) as {
      slurm_config: { partitions: { max_time: string; name: string }[] };
    }[];
    expect(body!.slurm_config.partitions).toEqual([
      expect.objectContaining({ max_time: '24:00:00', name: 'debug' }),
      expect.objectContaining({ max_time: '02:00:00', name: 'batch' })
    ]);
  });

  it('says when no partition is reported', async () => {
    const mocks = mocksFor({
      slurm_config: { ...SLURM_CONFIG, partitions: [] },
      slurm_config_nodes: undefined
    });
    mocks.listSlurmPartitions.mockResolvedValue([]);
    const { stdout } = await runCli([...TC, 'partition', 'list', '501'], mocks);
    expect(stdout).toBe('No partitions reported.\n');
  });

  it('reads a live partition that names no nodes', async () => {
    const mocks = mocksFor({
      slurm_config: { ...SLURM_CONFIG, partitions: [] }
    });
    mocks.listSlurmPartitions.mockResolvedValue([
      {
        default_time: 'UNLIMITED',
        max_time: 'UNLIMITED',
        no_nodes: 0,
        partition_name: 'empty',
        state: 'UP'
      }
    ]);
    const { stdout } = await runCli(
      ['--json', ...TC, 'partition', 'list', '501'],
      mocks
    );
    expect(JSON.parse(stdout)).toMatchObject({
      items: [expect.objectContaining({ name: 'empty', nodes: [] })]
    });
  });

  it('lists the saved partitions by name in the human configuration', async () => {
    const { stdout } = await runCli(
      [...TC, 'slurm-config', 'get', '501'],
      mocksFor()
    );
    expect(stdout).toContain('Partitions: debug (see partition list)\n');
  });
});

describe('tir training-cluster reserved-ip edges', () => {
  it('refuses a detach on a cluster that lists no reserved IPs', async () => {
    const mocks = mocksFor({ reserve_ip: undefined });
    await expect(
      runCli(
        [...TC, 'reserved-ip', 'detach', '501', '--reserved-ip-id', '62'],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'Reserved IP 62 is not attached to training cluster 501.'
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });
});

describe('Slurm helpers on odd input', () => {
  it('fills every field for a missing configuration', () => {
    expect(normalizeSlurmConfig(null)).toEqual({
      controller_epilog_script: '',
      controller_prolog_script: '',
      default_partition: '',
      extra_slurm_conf: '',
      partitions: [],
      worker_epilog_script: '',
      worker_prolog_script: ''
    });
  });

  it('keeps a malformed range as typed', () => {
    expect(parseNodeList(['slinky-[1,]'])).toEqual(['slinky-[1,]']);
  });
});
