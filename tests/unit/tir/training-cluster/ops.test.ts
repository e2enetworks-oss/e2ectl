import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { AppError } from '../../../../src/core/errors.js';
import {
  adoptLivePartitions,
  parseNodeList,
  parseSlurmConfigFile,
  toLogLines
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

// The cluster as get returns it with a saved Slurm configuration.
const DETAIL = {
  ...CLUSTER,
  reserve_ip: [{ id: 62, ip_address: '198.51.100.8' }],
  slurm_config: SLURM_CONFIG,
  slurm_config_nodes: ['slinky-0', 'slinky-1']
};

function mocksFor(extra: Record<string, unknown> = {}): ClientMocks {
  const mocks = clientMocks();
  mocks.getCluster.mockResolvedValue({ ...DETAIL, ...extra });
  return mocks;
}

function json(output: { stdout: string }): Record<string, unknown> {
  return JSON.parse(output.stdout) as Record<string, unknown>;
}

function apiError(status: number, errors: unknown, message = 'Bad Request') {
  return new AppError(`TIR API request failed: ${message}`, {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    exitCode: 1,
    httpStatus: status
  });
}

async function configFile(contents: unknown): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'e2ectl-slurm-'));
  const file = path.join(directory, 'slurm.json');
  await writeFile(
    file,
    typeof contents === 'string' ? contents : JSON.stringify(contents)
  );
  return file;
}

// The slurm_config of the one update_slurm_config call.
function sentConfig(mocks: ClientMocks): Record<string, unknown> {
  const [body] = actionsSent(mocks) as { slurm_config: object }[];
  return body!.slurm_config as Record<string, unknown>;
}

describe('tir training-cluster create with a Slurm file', () => {
  it.each(['gpu', ' debug '])(
    'refuses default_partition %j before the charge or the call',
    async (defaultPartition) => {
      const mocks = mocksFor();
      const file = await configFile({ default_partition: defaultPartition });
      await expect(
        runCli(
          [
            '--json',
            ...TC,
            'create',
            '--name',
            'llm-train-b',
            '--plan-id',
            '9001',
            '--nodes',
            '2',
            '--image-version-id',
            '12',
            '--ssh-key-id',
            '301',
            '--sfs-id',
            '77:/shared',
            '--slurm-config-file',
            file,
            '--force'
          ],
          mocks
        )
      ).rejects.toMatchObject({
        code: 'USAGE',
        message: expect.stringContaining('default_partition')
      });
      expect(mocks.createCluster).not.toHaveBeenCalled();
    }
  );

  it.each(['all', ' ALL '])(
    'accepts the built-in default partition %j, as the API does',
    async (defaultPartition) => {
      const mocks = mocksFor();
      const file = await configFile({ default_partition: defaultPartition });
      await runCli(
        [
          '--json',
          ...TC,
          'create',
          '--name',
          'llm-train-b',
          '--plan-id',
          '9001',
          '--nodes',
          '2',
          '--image-version-id',
          '12',
          '--ssh-key-id',
          '301',
          '--sfs-id',
          '77:/shared',
          '--slurm-config-file',
          file,
          '--force'
        ],
        mocks
      );
      expect(mocks.createCluster).toHaveBeenCalledTimes(1);
    }
  );
});

describe('tir training-cluster slurm-config', () => {
  it('get prints the saved configuration with every field', async () => {
    const mocks = mocksFor({
      slurm_config: { extra_slurm_conf: 'PrologFlags=Alloc' }
    });
    expect(
      json(await runCli(['--json', ...TC, 'slurm-config', 'get', '501'], mocks))
    ).toEqual({
      action: 'slurm-config-get',
      item: {
        controller_epilog_script: '',
        controller_prolog_script: '',
        default_partition: '',
        extra_slurm_conf: 'PrologFlags=Alloc',
        partitions: [],
        worker_epilog_script: '',
        worker_prolog_script: ''
      },
      training_cluster_id: 501
    });

    const human = await runCli([...TC, 'slurm-config', 'get', '501'], mocks);
    expect(human.stdout).toContain('Default partition: all\n');
    expect(human.stdout).toContain('Extra slurm.conf:\n  PrologFlags=Alloc\n');
    expect(human.stdout).toContain('Worker prolog: not set\n');
  });

  it('update keeps the fields the file leaves out and asks first', async () => {
    const mocks = mocksFor();
    const file = await configFile({ extra_slurm_conf: 'MaxJobCount=5000' });
    const args = [...TC, 'slurm-config', 'update', '501'];

    await expect(
      runCli(['--json', ...args, '--slurm-config-file', file], mocks)
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(mocks.runAction).not.toHaveBeenCalled();

    const output = json(
      await runCli(
        ['--json', ...args, '--slurm-config-file', file, '--force'],
        mocks
      )
    );
    expect(actionsSent(mocks)).toEqual([
      {
        action: 'update_slurm_config',
        slurm_config: { ...SLURM_CONFIG, extra_slurm_conf: 'MaxJobCount=5000' }
      }
    ]);
    expect(output).toMatchObject({
      action: 'slurm-config-update',
      cancelled: false,
      changed: true,
      item: { extra_slurm_conf: 'MaxJobCount=5000' },
      training_cluster_id: 501
    });

    // A reply that is the cluster is what was saved.
    mocks.runAction.mockResolvedValueOnce({
      ...DETAIL,
      slurm_config: { extra_slurm_conf: 'Saved=1' }
    });
    const saved = await runCli(
      [...args, '--slurm-config-file', file, '--force'],
      mocks
    );
    expect(saved.stdout).toBe(
      'Applied the Slurm configuration to training cluster 501; Slurm is reloading slurm.conf.\n'
    );
  });

  it('update says when the cluster would restart its controller, and can be cancelled', async () => {
    const mocks = mocksFor({ chart_version: '1.0.2' });
    const file = await configFile({ worker_epilog_script: '#!/bin/sh\n' });
    const args = [
      ...TC,
      'slurm-config',
      'update',
      '501',
      '--slurm-config-file',
      file
    ];
    await expect(runCli(args, mocks)).rejects.toMatchObject({
      details: [expect.stringContaining('The controller restarts.')]
    });
    const output = await runCli(args, mocks, { confirm: false });
    expect(output.stdout).toBe('Cancelled; nothing changed.\n');
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('update changes nothing when the file matches, and is Running only', async () => {
    const mocks = mocksFor();
    const same = await configFile({ extra_slurm_conf: 'PrologFlags=Alloc' });
    const output = await runCli(
      [...TC, 'slurm-config', 'update', '501', '--slurm-config-file', same],
      mocks
    );
    expect(output.stdout).toContain('already matches; nothing changed.');
    expect(output.stderr).not.toContain('already matches; nothing changed.');
    expect(mocks.runAction).not.toHaveBeenCalled();

    mocks.getCluster.mockResolvedValue({
      ...DETAIL,
      status: 'Initializing Worker Nodes'
    });
    await expect(
      runCli(
        [...TC, 'slurm-config', 'update', '501', '--slurm-config-file', same],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING', exitCode: 1 });
  });

  it('update says a rolled-back configuration changed nothing', async () => {
    const mocks = mocksFor();
    mocks.runAction.mockRejectedValueOnce(
      apiError(
        412,
        'Failed to update cluster on infrastructure',
        'Failed to update cluster on infrastructure'
      )
    );
    const file = await configFile({ extra_slurm_conf: 'MaxJobCount=1' });
    await expect(
      runCli(
        [
          ...TC,
          'slurm-config',
          'update',
          '501',
          '--slurm-config-file',
          file,
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_SLURM_CONFIG_FAILED',
      message: expect.stringContaining(
        'the previous configuration was restored'
      )
    });

    mocks.runAction.mockRejectedValueOnce(
      apiError(
        412,
        'Applying this configuration failed and restoring the previous one also failed. Support has been alerted.'
      )
    );
    await expect(
      runCli(
        [
          ...TC,
          'slurm-config',
          'update',
          '501',
          '--slurm-config-file',
          file,
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'TIR_WRITE_UNCERTAIN',
      suggestion: expect.stringContaining('slurm-config get 501')
    });
  });

  it('update keeps a timed-out or 5xx write uncertain, not restored', async () => {
    const mocks = mocksFor();
    mocks.runAction.mockRejectedValueOnce(
      new AppError('TIR API request failed: Internal Server Error', {
        code: 'TIR_WRITE_UNCERTAIN',
        exitCode: 1,
        httpStatus: 500
      })
    );
    const file = await configFile({ extra_slurm_conf: 'MaxJobCount=1' });
    await expect(
      runCli(
        [
          ...TC,
          'slurm-config',
          'update',
          '501',
          '--slurm-config-file',
          file,
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
  });

  it('create sends the file as slurm_config, and refuses partitions before any call', async () => {
    const mocks = clientMocks();
    const create = [
      ...TC,
      'create',
      '--name',
      'llm-train-b',
      '--plan-id',
      '9001',
      '--image-version-id',
      '12',
      '--ssh-key-id',
      '301',
      '--sfs-id',
      '77:/shared',
      '--slurm-config-file'
    ];
    const good = await configFile({
      extra_slurm_conf: 'PrologFlags=Alloc',
      worker_prolog_script: '#!/bin/bash\necho hi'
    });
    await runCli([...create, good], mocks);
    expect(mocks.createCluster.mock.calls[0]![0]).toMatchObject({
      slurm_config: {
        extra_slurm_conf: 'PrologFlags=Alloc',
        worker_prolog_script: '#!/bin/bash\necho hi'
      }
    });

    const fresh = clientMocks();
    const withPartitions = await configFile(SLURM_CONFIG);
    await expect(
      runCli([...create, withPartitions], fresh)
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: expect.stringContaining('cannot have partitions')
    });
    expect(fresh.listPlans).not.toHaveBeenCalled();
  });
});

describe('the Slurm configuration file', () => {
  it.each([
    ['not json', 'not valid JSON'],
    ['[]', 'one JSON object'],
    ['{"extra": "x"}', '"extra" is not a Slurm configuration field'],
    ['{"extra_slurm_conf": 3}', '"extra_slurm_conf" must be a string'],
    ['{"worker_prolog_script": "echo hi"}', 'must start with a shebang'],
    ['{"partitions": {}}', '"partitions" must be a list'],
    ['{"partitions": [1]}', 'partition 1 must be an object'],
    ['{"partitions": [{"name": "a", "gpus": 1}]}', '"gpus" is not a partition'],
    [
      '{"partitions": [{"name": "a", "nodes": "slinky-0"}]}',
      '"nodes" is a list'
    ]
  ])('refuses %s', (text, message) => {
    expect(() => parseSlurmConfigFile(text, '--slurm-config-file')).toThrow(
      message
    );
  });

  it('fills a partition with the defaults', () => {
    expect(
      parseSlurmConfigFile(
        '{"partitions": [{"name": "a", "nodes": ["ALL"]}], "default_partition": "a"}',
        '--slurm-config-file'
      )
    ).toEqual({
      default_partition: 'a',
      partitions: [
        {
          default_time: '',
          enabled: true,
          extra_config: '',
          max_time: 'UNLIMITED',
          name: 'a',
          nodes: ['ALL'],
          state: 'UP'
        }
      ]
    });
  });
});

describe('node lists', () => {
  it('reads names, commas and ranges as Slurm prints them', () => {
    expect(parseNodeList(['slinky-[0-2,5]', 'cpu-workers-1 slinky-0'])).toEqual(
      ['slinky-0', 'slinky-1', 'slinky-2', 'slinky-5', 'cpu-workers-1']
    );
    expect(parseNodeList(['n-[08-10]'])).toEqual(['n-08', 'n-09', 'n-10']);
    expect(parseNodeList(['slinky-0', 'all'])).toEqual(['ALL']);
    expect(parseNodeList(['bad-[3-1]', 'odd-[x]'])).toEqual([
      'bad-[3-1]',
      'odd-[x]'
    ]);
  });

  it('reads log lines and log objects', () => {
    expect(toLogLines(['a', { logs: ['b', 3] }, { other: 1 }, 4])).toEqual([
      'a',
      'b'
    ]);
    expect(toLogLines('text')).toEqual([]);
  });
});

describe('tir training-cluster partition', () => {
  it('lists what Slurm shows, then saved partitions it does not', async () => {
    const mocks = mocksFor({
      slurm_config: {
        ...SLURM_CONFIG,
        partitions: [
          ...SLURM_CONFIG.partitions,
          {
            ...SLURM_CONFIG.partitions[0],
            enabled: false,
            name: 'parked',
            nodes: ['ALL']
          }
        ]
      }
    });
    const output = json(
      await runCli(['--json', ...TC, 'partition', 'list', '501'], mocks)
    );
    expect(output).toEqual({
      action: 'partition-list',
      items: [
        expect.objectContaining({
          default: false,
          live: true,
          name: 'all',
          nodes: ['slinky-0', 'slinky-1'],
          platform: true
        }),
        expect.objectContaining({ name: 'slinky', platform: true }),
        {
          default: true,
          default_time: '01:00:00',
          enabled: true,
          live: true,
          max_time: '1-00:00:00',
          name: 'debug',
          node_count: 1,
          nodes: ['slinky-1'],
          platform: false,
          state: 'UP'
        },
        {
          default: false,
          default_time: '01:00:00',
          enabled: false,
          live: false,
          max_time: '24:00:00',
          name: 'parked',
          node_count: 2,
          nodes: ['ALL'],
          platform: false,
          state: 'UP'
        }
      ],
      training_cluster_id: 501
    });

    const human = await runCli([...TC, 'partition', 'list', '501'], mocks);
    expect(human.stdout).toContain('debug (default)');
    expect(human.stdout).toContain('parked (disabled, not live)');
    expect(human.stdout).toContain('all (platform)');
  });

  it('says when Slurm does not answer', async () => {
    const mocks = mocksFor();
    mocks.listSlurmPartitions.mockRejectedValueOnce(
      apiError(412, 'Failed to fetch partitions from Slurm')
    );
    await expect(
      runCli([...TC, 'partition', 'list', '501'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE'
    });
  });

  it('add appends the partition, keeps live ones Slurm shows and can make it the default', async () => {
    const mocks = mocksFor();
    mocks.listSlurmPartitions.mockResolvedValue([
      {
        default_time: 'UNLIMITED',
        max_time: 'UNLIMITED',
        no_nodes: 2,
        nodes: 'slinky-[0-1]',
        partition_name: 'legacy',
        state: 'DOWN'
      }
    ]);
    // The API answers with something other than the cluster.
    mocks.runAction.mockResolvedValue('Slurm configuration update triggered');
    const output = json(
      await runCli(
        [
          '--json',
          ...TC,
          'partition',
          'add',
          '501',
          '--name',
          'long',
          '--node-name',
          'slinky-[0-1]',
          '--state',
          'drain',
          '--max-time',
          '7-00:00:00',
          '--default'
        ],
        mocks
      )
    );

    const sent = sentConfig(mocks);
    expect(sent.default_partition).toBe('long');
    expect(sent.partitions).toEqual([
      SLURM_CONFIG.partitions[0],
      {
        default_time: 'UNLIMITED',
        enabled: true,
        extra_config: '',
        max_time: 'UNLIMITED',
        name: 'legacy',
        nodes: ['ALL'],
        state: 'DOWN'
      },
      {
        default_time: '',
        enabled: true,
        extra_config: '',
        max_time: '7-00:00:00',
        name: 'long',
        nodes: ['slinky-0', 'slinky-1'],
        state: 'DRAIN'
      }
    ]);
    expect(output).toMatchObject({
      action: 'partition-add',
      changed: true,
      item: { default: true, name: 'long', state: 'DRAIN' }
    });
  });

  it('add leaves out a live partition that names a node outside the cluster', async () => {
    const mocks = mocksFor();
    mocks.listSlurmPartitions.mockResolvedValue([
      {
        max_time: 'UNLIMITED',
        nodes: 'slinky-0,outside-9',
        partition_name: 'manual',
        state: 'UP'
      }
    ]);
    await runCli(
      [
        ...TC,
        'partition',
        'add',
        '501',
        '--name',
        'long',
        '--node-name',
        'ALL'
      ],
      mocks
    );
    const sent = sentConfig(mocks).partitions as { name: string }[];
    expect(sent.map((partition) => partition.name)).toEqual([
      SLURM_CONFIG.partitions[0]!.name,
      'long'
    ]);
  });

  it('keeps a live partition when the cluster lists no nodes to check against', () => {
    const adopted = adoptLivePartitions(
      SLURM_CONFIG,
      [{ nodes: 'slinky-0', partition_name: 'manual', state: 'UP' }],
      []
    );
    expect(adopted.partitions.map((partition) => partition.name)).toContain(
      'manual'
    );
  });

  it('add and update can set the per-partition extra_config', async () => {
    const adding = mocksFor();
    await runCli(
      [
        ...TC,
        'partition',
        'add',
        '501',
        '--name',
        'gpu',
        '--node-name',
        'ALL',
        '--extra-config',
        'DefCpuPerGPU=1\nAllowGroups=admin'
      ],
      adding
    );
    const added = (sentConfig(adding).partitions as { name: string }[]).find(
      (partition) => partition.name === 'gpu'
    );
    expect(added).toMatchObject({
      extra_config: 'DefCpuPerGPU=1\nAllowGroups=admin'
    });

    const updating = mocksFor();
    await runCli(
      [
        ...TC,
        'partition',
        'update',
        '501',
        '--name',
        'debug',
        '--extra-config',
        'AllowGroups=ops'
      ],
      updating
    );
    expect(sentConfig(updating)).toMatchObject({
      partitions: [
        { extra_config: 'AllowGroups=ops', name: 'debug' },
        ...SLURM_CONFIG.partitions.slice(1)
      ]
    });
  });

  it.each([
    [['--name', 'all', '--node-name', 'ALL'], 'reserved by the platform'],
    [['--name', 'Debug', '--node-name', 'ALL'], 'already exists'],
    [['--name', '-x', '--node-name', 'ALL'], 'is not allowed'],
    [['--name', 'x', '--node-name', 'slinky-9'], 'not a Slurm node'],
    [['--name', 'x', '--node-name', ','], 'at least one node'],
    [
      ['--name', 'x', '--node-name', 'ALL', '--state', 'OFF'],
      'is not one of UP'
    ]
  ])('add refuses %j', async (flags, message) => {
    const mocks = mocksFor();
    await expect(
      runCli([...TC, 'partition', 'add', '501', ...flags], mocks)
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: expect.stringContaining(message)
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('deletes a partition once its name is typed, and a wrong name cancels', async () => {
    const wrong = mocksFor();
    const cancelled = await runCli(
      [...TC, 'partition', 'remove', '501', '--name', 'debug'],
      wrong,
      { confirm: true, runtime: { prompt: () => Promise.resolve('gpu') } }
    );
    expect(cancelled.stdout).toContain('ancel');
    expect(wrong.runAction).not.toHaveBeenCalled();

    const typed = mocksFor();
    await runCli(
      [...TC, 'partition', 'remove', '501', '--name', 'debug'],
      typed,
      { confirm: false, runtime: { prompt: () => Promise.resolve('debug') } }
    );
    expect(
      (sentConfig(typed).partitions as { name: string }[]).map(
        (partition) => partition.name
      )
    ).not.toContain('debug');
  });

  it('add reports the partition as sent when the reply is the old cluster', async () => {
    const mocks = mocksFor();
    mocks.runAction.mockResolvedValue(DETAIL);
    const output = json(
      await runCli(
        [
          '--json',
          ...TC,
          'partition',
          'add',
          '501',
          '--name',
          'x',
          '--node-name',
          'ALL'
        ],
        mocks
      )
    );
    expect(output).toMatchObject({ item: { name: 'x', nodes: ['ALL'] } });
  });

  it('add refuses a twenty-first partition', async () => {
    const mocks = mocksFor({
      slurm_config: {
        partitions: Array.from({ length: 20 }, (_, index) => ({
          name: `p${index}`,
          nodes: ['ALL']
        }))
      }
    });
    await expect(
      runCli(
        [...TC, 'partition', 'add', '501', '--name', 'x', '--node-name', 'ALL'],
        mocks
      )
    ).rejects.toMatchObject({ message: expect.stringContaining('at most 20') });
  });

  it('update changes only what is passed, and clears a disabled default', async () => {
    const mocks = mocksFor();
    const output = json(
      await runCli(
        [
          '--json',
          ...TC,
          'partition',
          'update',
          '501',
          '--name',
          'DEBUG',
          '--node-name',
          'ALL',
          '--default-time',
          '00:30:00',
          '--disable'
        ],
        mocks
      )
    );
    expect(sentConfig(mocks)).toMatchObject({
      default_partition: '',
      partitions: [
        {
          default_time: '00:30:00',
          enabled: false,
          max_time: '24:00:00',
          name: 'debug',
          nodes: ['ALL'],
          state: 'UP'
        }
      ]
    });
    expect(output).toMatchObject({
      action: 'partition-update',
      changed: true,
      item: { name: 'debug' }
    });
  });

  it('update --no-default hands the default back; --enable re-enables', async () => {
    const mocks = mocksFor({
      slurm_config: {
        ...SLURM_CONFIG,
        partitions: [{ ...SLURM_CONFIG.partitions[0], enabled: false }]
      }
    });
    await runCli(
      [...TC, 'partition', 'update', '501', '--name', 'debug', '--enable'],
      mocks
    );
    expect(sentConfig(mocks)).toMatchObject({
      default_partition: 'debug',
      partitions: [{ enabled: true }]
    });

    const other = mocksFor();
    await runCli(
      [...TC, 'partition', 'update', '501', '--name', 'debug', '--no-default'],
      other
    );
    expect(sentConfig(other)).toMatchObject({ default_partition: '' });
  });

  it('update with the same settings changes nothing', async () => {
    const mocks = mocksFor();
    const output = await runCli(
      [...TC, 'partition', 'update', '501', '--name', 'debug', '--state', 'up'],
      mocks
    );
    expect(output.stdout).toContain(
      'Partition debug of training cluster 501 already has those settings'
    );
    expect(output.stderr).not.toContain(
      'Partition debug of training cluster 501 already has those settings'
    );
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it.each([
    [['--name', 'debug'], 'USAGE', 'at least one change'],
    [['--name', 'debug', '--enable', '--disable'], 'USAGE', 'not both'],
    [
      ['--name', 'slinky', '--state', 'DOWN'],
      'USAGE',
      'managed by the platform'
    ],
    [
      ['--name', 'nope', '--state', 'DOWN'],
      'TIR_NOT_FOUND',
      'no partition nope'
    ]
  ])('update refuses %j', async (flags, code, message) => {
    const mocks = mocksFor();
    await expect(
      runCli([...TC, 'partition', 'update', '501', ...flags], mocks)
    ).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message)
    });
    expect(mocks.runAction).not.toHaveBeenCalled();
  });

  it('delete asks, then drops the partition and its default', async () => {
    const mocks = mocksFor();
    const cancelled = await runCli(
      [...TC, 'partition', 'remove', '501', '--name', 'debug'],
      mocks,
      { confirm: false }
    );
    expect(cancelled.stdout).toBe('Cancelled; nothing changed.\n');
    expect(mocks.runAction).not.toHaveBeenCalled();

    const output = await runCli(
      [...TC, 'partition', 'remove', '501', '--name', 'debug', '--force'],
      mocks
    );
    expect(sentConfig(mocks)).toMatchObject({
      default_partition: '',
      partitions: []
    });
    expect(output.stdout).toBe(
      'Removed partition debug from training cluster 501; Slurm is reloading slurm.conf.\n'
    );
  });

  it('says when a partition change restarts the controller', async () => {
    const mocks = mocksFor({ chart_version: '1.0.2' });
    const warning =
      'The controller of training cluster 501 restarts to apply this change.';
    const added = json(
      await runCli(
        [
          '--json',
          ...TC,
          'partition',
          'add',
          '501',
          '--name',
          'long',
          '--node-name',
          'ALL'
        ],
        mocks
      )
    );
    expect(added.warnings).toEqual([warning]);

    const updated = await runCli(
      [...TC, 'partition', 'update', '501', '--name', 'debug', '--disable'],
      mocks
    );
    expect(updated.stderr).toContain(warning);

    await expect(
      runCli([...TC, 'partition', 'remove', '501', '--name', 'debug'], mocks)
    ).rejects.toMatchObject({
      details: [expect.stringContaining('The controller restarts.')]
    });
  });
});

describe('tir training-cluster log list', () => {
  it('shows the first replica unless --replica-name names one, never the pod name', async () => {
    const mocks = mocksFor();
    const output = json(
      await runCli(['--json', ...TC, 'log', 'list', '501'], mocks)
    );
    expect(output).toEqual({
      action: 'log-list',
      lines: ['slurmd started', 'node registered'],
      replica: 'slurm-login',
      replicas: ['slurm-login', 'worker-0'],
      training_cluster_id: 501
    });
    expect(mocks.getPodLogs).toHaveBeenCalledWith(501, 'tc-501-login-0', {
      last_n_lines: '1000'
    });

    const human = await runCli(
      [...TC, 'log', 'list', '501', '--replica-name', 'worker-0'],
      mocks
    );
    expect(mocks.getPodLogs).toHaveBeenLastCalledWith(501, 'tc-501-worker-0', {
      last_n_lines: '1000'
    });
    expect(human.stdout).toBe(
      'Replicas: slurm-login, worker-0. Pick one with --replica-name.\n==> worker-0 <==\nslurmd started\nnode registered\n'
    );
  });

  it.each([
    [['--lines', '50'], { last_n_lines: '50' }],
    [['--seconds', '300'], { last_n_seconds: '300' }],
    [['--lines', 'all'], undefined]
  ])('filters the log with %j', async (flags, filter) => {
    const mocks = mocksFor();
    await runCli([...TC, 'log', 'list', '501', ...flags], mocks);
    expect(mocks.getPodLogs).toHaveBeenCalledWith(
      501,
      'tc-501-login-0',
      filter
    );
  });

  it.each([
    [['--lines', '0'], 'Lines must be a whole number of at least 1.'],
    [['--seconds', '1.5'], 'Seconds must be a whole number of at least 1.'],
    [
      ['--lines', 'all', '--seconds', '5'],
      'Pass --lines or --seconds, not both.'
    ]
  ])('refuses the filter %j before any call', async (flags, message) => {
    const mocks = mocksFor();
    await expect(
      runCli([...TC, 'log', 'list', '501', ...flags], mocks)
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2, message });
    expect(mocks.getCluster).not.toHaveBeenCalled();
  });

  it('names the replicas when --replica-name is wrong, and says when there are none', async () => {
    const mocks = mocksFor();
    await expect(
      runCli([...TC, 'log', 'list', '501', '--replica-name', 'worker-9'], mocks)
    ).rejects.toMatchObject({
      code: 'USAGE',
      suggestion: 'Pass --replica-name slurm-login, worker-0.'
    });

    mocks.listPods.mockResolvedValue([]);
    expect((await runCli([...TC, 'log', 'list', '501'], mocks)).stdout).toBe(
      'Training cluster 501 reports no replicas yet.\n'
    );
    await expect(
      runCli([...TC, 'log', 'list', '501', '--replica-name', 'worker-0'], mocks)
    ).rejects.toMatchObject({
      suggestion: 'It reports no replicas yet; try again shortly.'
    });
  });

  it('prints an empty log, and is offered once health checks run', async () => {
    const mocks = mocksFor({ status: 'Health Check Running' });
    mocks.listPods.mockResolvedValue([{ alias: 'worker-0', name: 'w' }]);
    mocks.getPodLogs.mockResolvedValue([]);
    expect((await runCli([...TC, 'log', 'list', '501'], mocks)).stdout).toBe(
      '==> worker-0 <==\n(no log lines)\n'
    );

    mocks.getCluster.mockResolvedValue({ ...DETAIL, status: 'Creating' });
    await expect(
      runCli([...TC, 'log', 'list', '501'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('says when TIR cannot read the logs', async () => {
    const mocks = mocksFor();
    mocks.getPodLogs.mockRejectedValue(
      apiError(412, 'Failed to fetch pod logs')
    );
    await expect(
      runCli([...TC, 'log', 'list', '501'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_TRAINING_CLUSTER_LOGS_UNAVAILABLE' });
  });
});

describe('tir training-cluster security-group', () => {
  it('lists the attached groups', async () => {
    const mocks = mocksFor();
    expect(
      json(
        await runCli(['--json', ...TC, 'security-group', 'list', '501'], mocks)
      )
    ).toEqual({
      action: 'security-group-list',
      items: [
        { id: 41, name: 'Default-SSH-Security-Group' },
        { id: 42, name: 'jupyter' }
      ],
      training_cluster_id: 501
    });
    expect(
      (await runCli([...TC, 'security-group', 'list', '501'], mocks)).stdout
    ).toContain('jupyter');
    mocks.listSecurityGroups.mockResolvedValue([]);
    expect(
      (await runCli([...TC, 'security-group', 'list', '501'], mocks)).stdout
    ).toBe('No security groups on training cluster 501.\n');
  });

  it('attach skips groups already on and sends the rest in one call', async () => {
    const mocks = mocksFor();
    const output = await runCli(
      [
        '--json',
        ...TC,
        'security-group',
        'attach',
        '501',
        '--security-group-id',
        '41',
        '--security-group-id',
        '40'
      ],
      mocks
    );
    expect(actionsSent(mocks)).toEqual([
      { action: 'add_security_group', security_groups_ids: [40] }
    ]);
    expect(json(output)).toEqual({
      action: 'security-group-attach',
      done_ids: [40],
      security_group_ids: [41, 40],
      training_cluster_id: 501,
      warnings: [
        'Security group 41 is already attached to training cluster 501; nothing to do for it.'
      ]
    });

    const human = await runCli(
      [...TC, 'security-group', 'attach', '501', '--security-group-id', '42'],
      mocks
    );
    expect(human.stdout).toBe('Nothing changed.\n');
    expect(human.stderr).toContain('already attached');
  });

  it('attach checks the project, the limit, and reports what landed after a failure', async () => {
    const mocks = mocksFor();
    const attach = [...TC, 'security-group', 'attach', '501'];
    await expect(
      runCli([...attach, '--security-group-id', '99'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
    await expect(
      runCli(
        [
          ...attach,
          ...['1', '2', '3', '4', '5', '6'].flatMap((id) => [
            '--security-group-id',
            id
          ])
        ],
        mocks
      )
    ).rejects.toMatchObject({ message: expect.stringContaining('at most 5') });

    mocks.runAction.mockRejectedValueOnce(
      apiError(400, 'Security group addition failed')
    );
    mocks.listSecurityGroups
      .mockResolvedValueOnce([{ id: 42, name: 'jupyter' }])
      .mockResolvedValueOnce([
        { id: 42, name: 'jupyter' },
        { id: 40, name: 'web' }
      ]);
    await expect(
      runCli([...attach, '--security-group-id', '40'], mocks)
    ).rejects.toMatchObject({ doneIds: [40] });
  });

  it('attach counts only new groups against the limit of five', async () => {
    const mocks = mocksFor();
    const projectGroups = [41, 42, 1, 2, 3, 4].map((id) => ({
      id,
      name: `sg-${id}`
    }));
    await runCli(
      [
        ...TC,
        'security-group',
        'attach',
        '501',
        ...['41', '42', '1', '2', '3', '4'].flatMap((id) => [
          '--security-group-id',
          id
        ])
      ],
      mocks,
      {
        runtime: {
          createTirSecurityGroupClient: () =>
            ({
              listSecurityGroups: () => Promise.resolve(projectGroups)
            }) as never
        }
      }
    );
    expect(actionsSent(mocks)).toEqual([
      { action: 'add_security_group', security_groups_ids: [1, 2, 3, 4] }
    ]);
  });

  it('detach asks, keeps one group, and stops at the first failure', async () => {
    const mocks = mocksFor();
    const detach = [...TC, 'security-group', 'detach', '501'];
    await expect(
      runCli(
        [...detach, '--security-group-id', '41', '--security-group-id', '42'],
        mocks
      )
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: expect.stringContaining('needs at least one security group')
    });
    await expect(
      runCli([...detach, '--security-group-id', '40'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    const output = await runCli(
      [...detach, '--security-group-id', '42', '--force'],
      mocks
    );
    expect(actionsSent(mocks)).toEqual([
      { action: 'remove_security_group', security_group_id: 42 }
    ]);
    expect(output.stdout).toBe(
      'Detached security group 42 from training cluster 501.\n'
    );

    mocks.listSecurityGroups.mockResolvedValue([
      { id: 41, name: 'a' },
      { id: 42, name: 'b' },
      { id: 43, name: 'c' }
    ]);
    mocks.runAction
      .mockResolvedValueOnce('ok')
      .mockRejectedValueOnce(apiError(400, 'Security group removal failed'));
    await expect(
      runCli(
        [
          ...detach,
          '--security-group-id',
          '42',
          '--security-group-id',
          '43',
          '--force'
        ],
        mocks
      )
    ).rejects.toMatchObject({ doneIds: [42] });

    const cancelled = await runCli(
      [...detach, '--security-group-id', '42'],
      mocks,
      { confirm: false }
    );
    expect(cancelled.stdout).toBe('Cancelled; nothing changed.\n');
  });
});

describe('tir training-cluster reserved-ip', () => {
  it('attach checks the IP is available, then attaches it', async () => {
    const mocks = mocksFor();
    const output = await runCli(
      [...TC, 'reserved-ip', 'attach', '501', '--reserved-ip-id', '61'],
      mocks
    );
    expect(actionsSent(mocks)).toEqual([
      { action: 'attach_ip', reserved_ip_id: 61 }
    ]);
    expect(output.stdout).toContain(
      'Attached reserved IP 61 to training cluster 501.'
    );

    await expect(
      runCli(
        [...TC, 'reserved-ip', 'attach', '501', '--reserved-ip-id', '62'],
        mocks
      )
    ).rejects.toMatchObject({ exitCode: 1 });
    expect(actionsSent(mocks)).toHaveLength(1);
  });

  it('detach names the address, keeps it reserved and refuses an IP not on the cluster', async () => {
    const mocks = mocksFor();
    const detach = [...TC, 'reserved-ip', 'detach', '501'];
    await expect(
      runCli([...detach, '--reserved-ip-id', '62'], mocks)
    ).rejects.toMatchObject({
      details: [
        expect.stringMatching(
          /198\.51\.100\.8 \(62\).*stays reserved and billed/
        )
      ]
    });
    const output = await runCli([...detach, '--reserved-ip-id', '62'], mocks, {
      confirm: true
    });
    expect(output.stdout).toContain('Detached reserved IP 62');
    expect(actionsSent(mocks)).toEqual([
      { action: 'detach_ip', ip_type: 'reserved', reserved_ip_id: 62 }
    ]);

    await expect(
      runCli(
        [...TC, 'reserved-ip', 'detach', '501', '--reserved-ip-id', '61'],
        mocks
      )
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('detach of the last public IP is refused clearly', async () => {
    const mocks = mocksFor();
    mocks.runAction.mockRejectedValue(
      apiError(400, 'At least one IP (reserved or floating) must be attached.')
    );
    const output = await runCli(
      [
        '--json',
        ...TC,
        'reserved-ip',
        'detach',
        '501',
        '--reserved-ip-id',
        '62',
        '--force'
      ],
      mocks
    ).catch((error: unknown) => error);
    expect(output).toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_LAST_IP',
      message: 'Training cluster 501 needs at least one public IP.'
    });

    const cancelled = await runCli(
      [...TC, 'reserved-ip', 'detach', '501', '--reserved-ip-id', '62'],
      mocksFor(),
      { confirm: false }
    );
    expect(cancelled.stdout).toBe('Cancelled; nothing changed.\n');
  });
});

describe('tir training-cluster reconfigure', () => {
  it('asks, then reconfigures, also while the cluster is starting', async () => {
    const mocks = mocksFor({ status: 'Creating' });
    const output = json(
      await runCli(['--json', ...TC, 'reconfigure', '501', '--force'], mocks)
    );
    expect(actionsSent(mocks)).toEqual([{ action: 'reconfigure_cluster' }]);
    expect(output).toEqual({
      action: 'reconfigure',
      cancelled: false,
      changed: true,
      item: null,
      training_cluster_id: 501,
      waited: false
    });
    expect(
      (await runCli([...TC, 'reconfigure', '501', '--force'], mocks)).stdout
    ).toBe('Reconfiguring training cluster 501.\n');
  });

  it('is refused on a failed cluster and can be cancelled', async () => {
    const mocks = mocksFor({ status: 'Failed' });
    await expect(
      runCli([...TC, 'reconfigure', '501', '--force'], mocks)
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });

    const running = mocksFor();
    expect(
      (await runCli([...TC, 'reconfigure', '501'], running, { confirm: false }))
        .stdout
    ).toBe('Cancelled; nothing changed.\n');
    expect(running.runAction).not.toHaveBeenCalled();
  });
});
