import { AppError } from '../../../../src/core/errors.js';
import { METRIC_INTERVALS } from '../../../../src/tir/training-cluster/observe.js';
import { CLUSTER, clientMocks, OVERVIEW, runCli } from './fixtures.js';

const METRIC = ['tir', 'training-cluster', 'metric'];
const LIST = [...METRIC, 'list', '501'];
const GET = [...METRIC, 'get', '501', '--metric'];

interface MetricList {
  items: {
    gpu: string | null;
    metric: string;
    node: string | null;
    value: number | null;
  }[];
  warnings?: string[];
}

function parse<T>(output: { stdout: string }): T {
  return JSON.parse(output.stdout) as T;
}

// The values of a node, a GPU, or (both null) the cluster, by metric.
function values(
  list: MetricList,
  node: string | null = null,
  gpu: string | null = null
): Record<string, number | null> {
  return Object.fromEntries(
    list.items
      .filter((item) => item.node === node && item.gpu === gpu)
      .map((item) => [item.metric, item.value])
  );
}

function refusal(status: number, errors: string): AppError {
  return new AppError('TIR API request failed: Bad Request', {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    exitCode: 1,
    httpStatus: status
  });
}

describe('tir training-cluster metric list', () => {
  it('shows the cluster figures and the average of each node', async () => {
    const mocks = clientMocks();
    const list = parse<MetricList>(await runCli(['--json', ...LIST], mocks));

    expect(mocks.getOverview).toHaveBeenCalledWith(501, '5m');
    expect(list).toMatchObject({
      action: 'metric-list',
      interval: '5m',
      training_cluster_id: 501
    });
    expect(list).not.toHaveProperty('warnings');
    expect(list.items[0]).toEqual({
      gpu: null,
      label: 'Total GPUs',
      metric: 'total_gpus',
      node: null,
      unit: 'GPUs',
      value: 2
    });
    expect(values(list)).toEqual({
      allocated_cpus: 104,
      allocated_nodes: 1,
      completed_jobs: 5,
      gpu_memory_total: 80,
      gpu_memory_used: 50.25,
      gpu_utilization: 85,
      idle_nodes: 1,
      pending_jobs: 2,
      running_jobs: 1,
      total_gpus: 2
    });
    expect(values(list, 'e2e_node_1001')).toEqual({
      gpu_memory_used: 50.25,
      gpu_power: 410.5,
      gpu_temperature: 61,
      gpu_utilization: 85
    });
    // No GPU reported: unknown, never 0.
    expect(values(list, 'e2e_node_1002')).toEqual({
      gpu_memory_used: null,
      gpu_power: null,
      gpu_temperature: null,
      gpu_utilization: null
    });
    expect(list.items.every((item) => item.gpu === null)).toBe(true);
  });

  it('shows only the named node, with each of its GPUs', async () => {
    const mocks = clientMocks();
    const args = [...LIST, '--node-name', 'e2e_node_1001'];
    const list = parse<MetricList>(await runCli(['--json', ...args], mocks));

    expect(values(list, 'e2e_node_1001', 'gpu-1')).toEqual({
      gpu_memory_used: 40,
      gpu_power: 401,
      gpu_temperature: 60,
      gpu_utilization: 80
    });
    expect(values(list, 'e2e_node_1002')).toEqual({});

    const { stdout } = await runCli(args, mocks);
    expect(stdout).toMatch(/e2e_node_1001 gpu-0 +│ +90 +│ +60\.5 +│ +62/u);
    expect(stdout).toContain('GPU Temperature (°C)');
    expect(stdout).toContain(
      'averages over the last 5 minutes; counts are current'
    );
  });

  it('warns when Slurm did not answer, and prints a dash for what is missing', async () => {
    const mocks = clientMocks();
    mocks.getOverview.mockResolvedValue({
      gpu_current_metrics: {},
      node_status: { nodes_status_count: {} },
      slurm_jobs: {}
    });
    const list = parse<MetricList>(await runCli(['--json', ...LIST], mocks));
    expect(Object.values(values(list)).every((value) => value === null)).toBe(
      true
    );
    expect(list.warnings).toEqual([
      "The cluster's scheduler did not answer, so job and node counts are missing."
    ]);

    const human = await runCli(LIST, mocks);
    expect(human.stderr).toContain('scheduler did not answer');
    expect(human.stdout).toMatch(/Running Jobs +│ +- /u);
    expect(human.stdout).not.toContain('│ Node');

    await expect(
      runCli([...LIST, '--node-name', 'e2e_node_1001'], mocks)
    ).rejects.toMatchObject({
      code: 'USAGE',
      suggestion: 'It reports no nodes; leave --node-name out.'
    });
  });

  it('counts a partly used node as allocated', async () => {
    const mocks = clientMocks();
    for (const counts of [
      { ALLOCATED: 0, IDLE: 1, MIXED: 2 },
      { ALLOCATED: 1, IDLE: 1, MIXED: 1 }
    ]) {
      mocks.getOverview.mockResolvedValue({
        ...OVERVIEW,
        node_status: { nodes_status_count: counts }
      });
      const list = parse<MetricList>(await runCli(['--json', ...LIST], mocks));
      expect(values(list)).toMatchObject({
        allocated_nodes: 2,
        idle_nodes: 1
      });
    }
  });

  it('refuses a node the cluster does not have', async () => {
    await expect(
      runCli([...LIST, '--node-name', 'e2e_node_9'], clientMocks())
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: 'Training cluster 501 has no node e2e_node_9.',
      suggestion: 'Run `e2ectl tir training-cluster node list 501`.'
    });
  });

  it('takes only the console ranges', () => {
    expect(METRIC_INTERVALS).toEqual(['5m', '15m', '1h', '6h', '1d']);
  });

  it('is offered while health checks run, not before', async () => {
    const mocks = clientMocks();
    mocks.getCluster.mockResolvedValue({
      ...CLUSTER,
      status: 'Health Check Running'
    });
    await runCli(LIST, mocks);
    mocks.getCluster.mockResolvedValue({
      ...CLUSTER,
      status: 'Initializing Worker Nodes'
    });
    for (const args of [LIST, [...GET, 'gpu_power']]) {
      await expect(runCli(args, mocks)).rejects.toMatchObject({
        code: 'TIR_NOT_RUNNING',
        exitCode: 1
      });
    }
    expect(mocks.getOverview).toHaveBeenCalledTimes(1);
    expect(mocks.getGpuSeries).not.toHaveBeenCalled();
  });
});

describe('tir training-cluster metric get', () => {
  it.each([
    ['gpu_utilization', '%', 85],
    ['gpu_memory_used', 'GB', 50.25],
    ['gpu_temperature', '°C', 61],
    ['gpu_power', 'W', 410.5]
  ])('reads %s as one series per node', async (metric, unit, last) => {
    const mocks = clientMocks();
    const output = parse<{
      items: { node: string; points: { time: string; value: number }[] }[];
    }>(await runCli(['--json', ...GET, metric, '--interval', '15m'], mocks));

    expect(mocks.getGpuSeries).toHaveBeenCalledWith(501, '15m');
    expect(mocks.getJobSeries).not.toHaveBeenCalled();
    expect(output).toMatchObject({
      action: 'metric-get',
      interval: '15m',
      metric,
      training_cluster_id: 501,
      unit
    });
    expect(output.items.map((item) => item.node)).toEqual([
      'e2e_node_1001',
      'e2e_node_1002'
    ]);
    expect(output.items[0]!.points[1]).toMatchObject({
      label: '05:30:00PM',
      value: last
    });
    // 05:30 PM in India is noon UTC.
    expect(output.items[0]!.points[1]!.time).toMatch(/T12:00:00Z$/u);
    expect(output.items[1]!.points).toEqual([]);
  });

  it('prints the latest value of each node', async () => {
    const mocks = clientMocks();
    expect((await runCli([...GET, 'gpu_utilization'], mocks)).stdout).toBe(
      'gpu_utilization (e2e_node_1001): 85 % at 05:30:00PM\ngpu_utilization (e2e_node_1002): no data\nUse --json for the series.\n'
    );
    expect(
      (
        await runCli(
          [...GET, 'gpu_utilization', '--node-name', 'e2e_node_1002'],
          mocks
        )
      ).stdout
    ).toBe(
      'gpu_utilization (e2e_node_1002): no data\nUse --json for the series.\n'
    );

    mocks.getGpuSeries.mockResolvedValue({});
    expect((await runCli([...GET, 'gpu_power'], mocks)).stdout).toBe(
      'No nodes report this metric.\n'
    );
  });

  it.each([
    ['running_jobs', 'slurm_jobs_running', 'jobs'],
    ['pending_jobs', 'slurm_jobs_pending', 'jobs'],
    ['allocated_cpus', 'slurm_jobs_cpus_alloc', 'CPUs']
  ])('reads %s as one series of the cluster', async (metric, api, unit) => {
    const mocks = clientMocks();
    const empty = { time_series: [], value_series: [] };
    const none = {
      slurm_jobs_cpus_alloc: empty,
      slurm_jobs_pending: empty,
      slurm_jobs_running: empty
    };
    mocks.getJobSeries.mockResolvedValue({
      ...none,
      [api]: { time_series: ['05:30:PM'], value_series: ['3.00'] }
    });
    const args = [...GET, metric, '--interval', '1d'];
    expect(parse(await runCli(['--json', ...args], mocks))).toMatchObject({
      items: [
        {
          node: null,
          points: [
            {
              label: '05:30:PM',
              time: expect.stringMatching(/T12:00:00Z$/u) as string,
              value: 3
            }
          ]
        }
      ],
      metric,
      unit
    });
    expect(mocks.getJobSeries).toHaveBeenCalledWith(501, '1d');
    expect(mocks.getGpuSeries).not.toHaveBeenCalled();
    expect((await runCli(args, mocks)).stdout).toBe(
      `${metric}: 3 ${unit} at 05:30:PM\nUse --json for the series.\n`
    );

    mocks.getJobSeries.mockResolvedValue(none);
    expect((await runCli(args, mocks)).stdout).toBe(
      `${metric}: no data\nUse --json for the series.\n`
    );
  });

  it('refuses --node-name on a job metric, and a blank node name, before any call', async () => {
    const mocks = clientMocks();
    for (const args of [
      [...GET, 'running_jobs', '--node-name', 'e2e_node_1001'],
      [...GET, 'gpu_power', '--node-name', ' ']
    ]) {
      await expect(runCli(args, mocks)).rejects.toMatchObject({ exitCode: 2 });
    }
    expect(mocks.getCluster).not.toHaveBeenCalled();
  });

  it.each([
    [
      412,
      'Failed to retrieve GPU monitoring data',
      'TIR_TRAINING_CLUSTER_METRICS_UNAVAILABLE'
    ],
    [404, 'No nodes found for this cluster', 'TIR_NOT_FOUND']
  ])('explains a %i reply', async (status, text, code) => {
    const mocks = clientMocks();
    mocks.getGpuSeries.mockRejectedValue(refusal(status, text));
    await expect(runCli([...GET, 'gpu_power'], mocks)).rejects.toMatchObject({
      code,
      exitCode: 1
    });
  });

  it('names the cluster that reports no nodes', async () => {
    const mocks = clientMocks();
    mocks.getGpuSeries.mockRejectedValue(
      refusal(404, 'No nodes found for this cluster')
    );
    await expect(runCli([...GET, 'gpu_power'], mocks)).rejects.toMatchObject({
      message: 'Training cluster 501 reports no nodes yet.',
      suggestion: 'Check `e2ectl tir training-cluster node list 501`.'
    });
  });

  it('says when Slurm cannot list the jobs', async () => {
    const mocks = clientMocks();
    mocks.getJobSeries.mockRejectedValue(
      refusal(412, 'Failed to fetch jobs from Slurm')
    );
    await expect(runCli([...GET, 'running_jobs'], mocks)).rejects.toMatchObject(
      { code: 'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE' }
    );
  });
});
