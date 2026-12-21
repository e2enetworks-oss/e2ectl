import { AppError } from '../../../../src/core/errors.js';
import { TirHealthCheckApiClient } from '../../../../src/tir/training-cluster/health-check-client.js';
import { rewriteHealthCheckError } from '../../../../src/tir/training-cluster/health-check-errors.js';
import { describeSchedule } from '../../../../src/tir/training-cluster/health-check-items.js';
import {
  formatDuration,
  formatEstimate
} from '../../../../src/tir/training-cluster/health-check-selection.js';
import { TirHealthCheckService } from '../../../../src/tir/training-cluster/health-check-service.js';
import type {
  TirHealthCheckApiResult,
  TirHealthCheckApiRun
} from '../../../../src/tir/training-cluster/health-check-types.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';
import {
  CLUSTER,
  clientMocks,
  createStore,
  HEALTH_CHECKS,
  HEALTH_NODES,
  HEALTH_RUN,
  HEALTH_SCHEDULE,
  MONITORING,
  runCli,
  type ClientMocks
} from './fixtures.js';

const HC = ['tir', 'training-cluster', 'health-check'];
const START = [...HC, 'run', 'start', '501', '--node-name'];
const STOP = [...HC, 'run', 'stop', '501', '--run-id', '7'];
const SCHEDULE = [...HC, 'schedule'];
const CREATE_SCHEDULE = [...SCHEDULE, 'create', '501', '--node-name'];
const UPDATE_SCHEDULE = [...SCHEDULE, 'update', '501'];
const CHECKING = { ...CLUSTER, status: 'Health Check Running' };
const GOING = { ...HEALTH_NODES[1]!, status: 'running' };

const matching = (text: string): unknown => expect.stringContaining(text);

async function runJson(
  args: string[],
  mocks: ClientMocks
): Promise<Record<string, unknown>> {
  const { stdout } = await runCli(['--json', ...args], mocks);
  return JSON.parse(stdout) as Record<string, unknown>;
}

function apiError(status: number, errors: unknown): AppError {
  return new AppError('Bad Request', {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

function withStatus(cluster: object): ClientMocks {
  const mocks = clientMocks();
  mocks.getCluster.mockResolvedValue({ ...CLUSTER, ...cluster });
  return mocks;
}

function withSchedule(changes: object = {}): ClientMocks {
  const mocks = clientMocks();
  mocks.healthChecks.getSchedule.mockResolvedValue({
    ...HEALTH_SCHEDULE,
    ...changes
  });
  return mocks;
}

function checkResult(
  changes: Partial<TirHealthCheckApiResult>
): TirHealthCheckApiResult {
  return { ...HEALTH_RUN.nodes[0]!.results[0]!, ...changes };
}

function runOf(
  status: string,
  results: TirHealthCheckApiResult[] = [checkResult({ status })]
): TirHealthCheckApiRun {
  const node = { ...HEALTH_RUN.nodes[0]!, results, status };
  return { ...HEALTH_RUN, nodes: [node], status };
}

describe('TirHealthCheckApiClient', () => {
  it('calls the health check routes', async () => {
    const { calls, transport } = createStubTransport({ id: 7 });
    const client = new TirHealthCheckApiClient(transport);
    const body = { node_names: ['e2e_node_1001'], test_keys: ['nvlink_p2p'] };
    const schedule = {
      all_nodes: true,
      day_of_month: null,
      day_of_week: null,
      frequency: 'daily',
      hour: 2,
      node_names: [],
      parameters: {},
      test_keys: ['nvlink_p2p']
    };

    await client.listChecks();
    expect(await client.createRun(501, body)).toBe(7);
    await client.cancelRun(501, 7);
    await client.getNode(501, 'e2e_node_1001');
    await client.getSchedule(501);
    await client.createSchedule(501, schedule);
    await client.updateSchedule(501, 15, { is_enabled: false });
    await client.deleteSchedule(501, 15);

    const base = '/distributed_jobs_v2/cluster/501/health-checks/';
    expect(calls).toEqual([
      {
        method: 'GET',
        options: { query: { include_multi_node: 'true' } },
        path: '/node-history/checks/'
      },
      { method: 'POST', options: { body }, path: base },
      { method: 'POST', options: { body: {} }, path: `${base}7/cancel/` },
      {
        method: 'GET',
        options: undefined,
        path: `${base}nodes/e2e_node_1001/`
      },
      { method: 'GET', options: undefined, path: `${base}schedule/` },
      {
        method: 'POST',
        options: { body: schedule },
        path: `${base}schedule/`
      },
      {
        method: 'REQUEST',
        options: {
          body: { is_enabled: false },
          method: 'PUT',
          path: `${base}schedule/15/`
        }
      },
      { method: 'DELETE', options: undefined, path: `${base}schedule/15/` }
    ]);
  });

  it('reads every page of a run and of the nodes', async () => {
    const { transport } = createStubTransport({});
    const pages: unknown[] = [];
    const get = vi.fn((_path: string, options: { query: unknown }) => {
      pages.push(options.query);
      const page = pages.length;
      return Promise.resolve({
        active_runs: [{ id: 7 }],
        data: page > 2 ? [{ alias: `n${page}` }] : { nodes: [{ alias: page }] },
        total_page_number: 2
      });
    });
    const client = new TirHealthCheckApiClient({
      ...transport,
      get
    } as unknown as typeof transport);

    expect((await client.getRun(501, 7)).nodes).toEqual([
      { alias: 1 },
      { alias: 2 }
    ]);
    expect(await client.listNodes(501)).toEqual({
      activeRuns: [{ id: 7 }],
      nodes: [{ alias: 'n3' }, { alias: 'n4' }]
    });
    expect(pages[1]).toEqual({ page_no: '2', per_page: '100' });
  });

  it('reads no schedule as null, and no cluster as an error', async () => {
    const { transport } = createStubTransport({});
    const failing = (error: AppError) =>
      new TirHealthCheckApiClient({
        ...transport,
        get: () => Promise.reject(error)
      });
    expect(
      await failing(
        apiError(404, 'This cluster has no health check schedule')
      ).getSchedule(501)
    ).toBeNull();
    await expect(
      failing(apiError(404, 'Cluster does not exist')).getSchedule(501)
    ).rejects.toMatchObject({ httpStatus: 404 });
  });
});

describe('training-cluster health-check list', () => {
  it('lists the checks and presets a customer can choose', async () => {
    const result = await runJson([...HC, 'list'], clientMocks());
    const items = result.items as Record<string, unknown>[];
    expect(items.map((item) => item.check)).not.toContain('hidden_probe');
    expect(items.find((item) => item.check === 'gpu_burn')).toEqual({
      check: 'gpu_burn',
      default_duration_seconds: 300,
      description: 'What GPU burn does.',
      duration_choices_seconds: [60, 300, 900],
      group: 'Load and stability',
      min_nodes: 1,
      name: 'GPU burn',
      presets: ['standard', 'thorough'],
      typical_seconds: 300
    });
    expect(
      items.find((item) => item.check === 'nccl_allreduce_multi')
    ).toMatchObject({ min_nodes: 2, presets: [], typical_seconds: 600 });
    expect(
      items.find((item) => item.check === 'clock_stability')
    ).toMatchObject({ typical_seconds: null });
    // A preset's duration is kept inside the check's limits.
    expect(result.presets).toContainEqual(
      expect.objectContaining({
        checks: [
          { check: 'dcgm_diag_r3', duration_seconds: null },
          { check: 'gpu_burn', duration_seconds: 900 },
          { check: 'gpu_fryer', duration_seconds: 400 },
          { check: 'nccl_allreduce_single', duration_seconds: null }
        ],
        name: 'thorough'
      })
    );
  });

  it('prints durations the way --check takes them', async () => {
    const { stdout } = await runCli([...HC, 'list'], clientMocks());
    expect(stdout).toContain('5m (default)');
    expect(stdout).toContain('standard (default)');
    expect(stdout).toContain('gpu_burn:15m');
    expect(stdout).toContain('2+');
    expect(stdout).not.toContain('taff');
  });

  it('copes with a new check and with none', async () => {
    const mocks = clientMocks();
    mocks.healthChecks.listChecks.mockResolvedValue([
      {
        ...HEALTH_CHECKS[0]!,
        parameter_schema: {
          properties: {
            duration_seconds: { default: 30, type: 'integer' },
            mode: { default: 'fast', type: 'string' }
          }
        },
        test_key: 'new_check'
      },
      { ...HEALTH_CHECKS[0]!, parameter_schema: null, test_key: 'newer_check' }
    ]);
    const { items } = await runJson([...HC, 'list'], mocks);
    expect(items).toMatchObject([
      { duration_choices_seconds: [30], group: 'Other checks' },
      { duration_choices_seconds: [], typical_seconds: null }
    ]);
    mocks.healthChecks.listChecks.mockResolvedValue([]);
    expect((await runCli([...HC, 'list'], mocks)).stdout).toBe(
      'No health checks are offered right now.\n'
    );
  });
});

describe('training-cluster health-check run start', () => {
  it('asks, then runs the standard preset on the nodes named', async () => {
    const mocks = clientMocks();
    const asked: string[] = [];
    const declined = await runCli([...START, 'slinky-[0-1]'], mocks, {
      asked,
      confirm: false
    });
    expect(declined.stdout).toBe('Cancelled; nothing changed.\n');
    expect(asked[0]).toContain('slinky-0, slinky-1');
    expect(asked[0]).toContain('about 25 min per node');
    expect(asked[0]).toContain('as soon as you submit a job to it');
    expect(mocks.healthChecks.createRun).not.toHaveBeenCalled();

    const { stdout } = await runCli([...START, 'slinky-[0-1]'], mocks, {
      confirm: true
    });
    expect(mocks.healthChecks.createRun).toHaveBeenCalledExactlyOnceWith(501, {
      node_names: ['e2e_node_1001', 'e2e_node_1002'],
      parameters: { gpu_burn: { duration_seconds: 600 } },
      test_keys: ['dcgm_diag_r1', 'gpu_burn', 'nccl_allreduce_single']
    });
    expect(stdout).toContain('Started health checks on 1 node (run 7).');
    expect(stdout).toContain('health-check run get 501 --run-id 7');
  });

  it('takes checks one by one, with or without a duration', async () => {
    const mocks = clientMocks();
    const result = await runJson(
      [
        ...START,
        'e2e_node_1002',
        '--check',
        'gpu_burn:15m',
        '--check',
        'gpu_fryer',
        '--check',
        'nvlink_p2p',
        '--force'
      ],
      mocks
    );
    expect(mocks.healthChecks.createRun).toHaveBeenCalledWith(501, {
      node_names: ['e2e_node_1002'],
      parameters: { gpu_burn: { duration_seconds: 900 } },
      test_keys: ['nvlink_p2p', 'gpu_burn', 'gpu_fryer']
    });
    expect(result).toMatchObject({
      action: 'health-check-run-start',
      cancelled: false,
      changed: true,
      item: { id: 7, kind: 'manual', status: 'passed' },
      waited: false
    });
  });

  it('ALL leaves out the nodes being checked; naming one is refused', async () => {
    const mocks = clientMocks();
    mocks.healthChecks.listNodes.mockResolvedValue({
      activeRuns: [],
      nodes: [
        HEALTH_NODES[0]!,
        GOING,
        { ...HEALTH_NODES[1]!, alias: 'e2e_node_1003' },
        // Not in the node status: Slurm does not know it yet.
        { ...HEALTH_NODES[1]!, alias: 'e2e_node_1009' }
      ]
    });
    await runCli([...START, 'ALL', '--force'], mocks);
    expect(mocks.healthChecks.createRun.mock.calls[0]![1].node_names).toEqual([
      'e2e_node_1001',
      'e2e_node_1003'
    ]);

    await expect(
      runCli([...START, 'slinky-1', '--force'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_HEALTH_NODE_BUSY',
      message: 'slinky-1 has health checks in progress.'
    });
    mocks.healthChecks.listNodes.mockResolvedValue({
      activeRuns: [],
      nodes: [GOING, { ...GOING, alias: 'e2e_node_1003' }]
    });
    await expect(
      runCli([...START, 'ALL', '--force'], mocks)
    ).rejects.toMatchObject({
      message: 'slinky-1, slinky-2 have health checks in progress.'
    });
    mocks.healthChecks.listNodes.mockResolvedValue({
      activeRuns: [],
      nodes: []
    });
    await expect(
      runCli([...START, 'ALL', '--force'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE',
      exitCode: 1
    });
    expect(mocks.healthChecks.createRun).toHaveBeenCalledTimes(1);
  });

  it('uses the Slurm names the nodes have now, not those of their last run', async () => {
    const mocks = clientMocks();
    // Both nodes moved up one after a scale-down.
    mocks.healthChecks.listNodes.mockResolvedValue({
      activeRuns: [],
      nodes: [
        { ...HEALTH_NODES[0]!, slurm_node_name: 'slinky-1' },
        {
          ...HEALTH_NODES[0]!,
          alias: 'e2e_node_1002',
          slurm_node_name: 'slinky-2'
        }
      ]
    });
    await runCli([...START, 'slinky-1', '--force'], mocks);
    expect(mocks.healthChecks.createRun.mock.calls[0]![1].node_names).toEqual([
      'e2e_node_1002'
    ]);
    const { items } = await runJson([...HC, 'node', 'list', '501'], mocks);
    expect(items).toMatchObject([
      { node_name: 'e2e_node_1001', slurm_node_name: 'slinky-0' },
      { node_name: 'e2e_node_1002', slurm_node_name: 'slinky-1' }
    ]);
  });

  it.each([
    [['--preset', 'quick', '--check', 'gpu_burn'], 'not both'],
    [['--check', 'gpu_burn', '--check', 'gpu_burn:5m'], 'more than once'],
    [['--check', 'dcgm_diag_r1', '--check', 'dcgm_diag_r3'], 'two levels'],
    [['--check', ':5m'], 'is not a check'],
    [['--check', 'gpu_burn:5m:1'], 'is not a check'],
    [['--check', 'gpu_burn:long'], 'is not a duration'],
    [['--check', 'gpu_burn:7m'], 'cannot run for 7m'],
    [['--check', 'nvlink_p2p:5m'], 'has a fixed length'],
    [['--check', 'hidden_probe'], 'not a check you can choose'],
    [['--check', 'nccl_allreduce_multi'], 'needs at least 2 nodes']
  ])('refuses %j', async (flags, message) => {
    const mocks = clientMocks();
    await expect(
      runCli([...START, 'slinky-0', '--force', ...flags], mocks)
    ).rejects.toMatchObject({
      code: 'USAGE',
      exitCode: 2,
      message: matching(message)
    });
    expect(mocks.healthChecks.createRun).not.toHaveBeenCalled();
  });

  it('refuses nodes that are not there', async () => {
    const mocks = clientMocks();
    await expect(
      runCli([...START, 'slinky-8', '--force'], mocks)
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'slinky-8 is not a node of training cluster 501.'
    });
    await expect(
      runCli([...START, 'slinky-[8-9]', '--force'], mocks)
    ).rejects.toMatchObject({
      message: 'slinky-8, slinky-9 are not nodes of training cluster 501.'
    });
    await expect(
      runCli([...START, ' ', '--force'], mocks)
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses a preset with nothing E2E offers', async () => {
    const mocks = clientMocks();
    mocks.healthChecks.listChecks.mockResolvedValue([HEALTH_CHECKS[2]!]);
    await expect(
      runCli([...START, 'slinky-0', '--force'], mocks)
    ).rejects.toMatchObject({ message: matching('None of these checks') });
  });

  it('needs a Running GPU cluster', async () => {
    await expect(
      runCli([...START, 'ALL', '--force'], withStatus(CHECKING))
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING', exitCode: 1 });
    const cpu = { sku_details: { specs: { series: 'CPU' } } };
    await expect(
      runCli([...START, 'ALL', '--force'], withStatus(cpu))
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_HEALTH_UNAVAILABLE'
    });
    // A cluster on private nodes has no plan to judge by.
    const own = withStatus({ ...cpu, private_cloud_id: 3 });
    await runCli([...START, 'ALL', '--force'], own);
    expect(own.healthChecks.createRun).toHaveBeenCalledTimes(1);
  });

  async function waitWith(
    mocks: ClientMocks,
    lines: string[],
    waitTimeout: string
  ): Promise<unknown> {
    const service = new TirHealthCheckService({
      confirm: () => Promise.resolve(true),
      createTirTrainingClusterClient: () => mocks,
      isInteractive: true,
      pollIntervalMs: 1,
      progress: (line: string) => lines.push(line),
      store: await createStore()
    } as unknown as ConstructorParameters<typeof TirHealthCheckService>[0]);
    return await service.runStart('501', {
      nodeName: ['ALL'],
      wait: true,
      waitTimeout
    });
  }

  it('--wait follows the run and returns a failed check as a result', async () => {
    const mocks = clientMocks();
    mocks.healthChecks.getRun
      .mockResolvedValueOnce(runOf('pending'))
      .mockResolvedValueOnce(runOf('failed'));
    const lines: string[] = [];
    expect(await waitWith(mocks, lines, '1m')).toMatchObject({
      item: { status: 'failed' },
      waited: true
    });
    expect(lines).toEqual([
      'Health check run 7: 0 of 1 checks reported\n',
      'Health check run 7: 1 of 1 checks reported\n'
    ]);
  });

  it('--wait that runs out names the run', async () => {
    const mocks = clientMocks();
    mocks.healthChecks.getRun.mockResolvedValue(runOf('running'));
    await expect(waitWith(mocks, [], '1s')).rejects.toMatchObject({
      code: 'TIR_WAIT_TIMEOUT',
      doneIds: [7],
      exitCode: 1,
      suggestion: matching('health-check run get 501 --run-id 7')
    });
  });

  it('prints the results after --wait', async () => {
    const { stdout } = await runCli(
      [...START, 'ALL', '--wait', '--force'],
      clientMocks()
    );
    expect(stdout).toContain('Health check run 7: Passed. 1 of 1 checks');
    expect(stdout).toContain('e2e_node_1001 (slinky-0): Passed');
    expect(stdout).toContain('All links at full speed');
  });
});

describe('training-cluster health-check run list, get and stop', () => {
  it('lists the runs in progress, with their nodes', async () => {
    const mocks = withStatus({});
    const empty = await runCli([...HC, 'run', 'list', '501'], mocks);
    expect(empty.stdout).toContain('No health checks are in progress.');
    const active = {
      ...HEALTH_RUN,
      checks_finished: 2,
      checks_total: 6,
      status: 'running'
    };
    mocks.healthChecks.listNodes.mockResolvedValue({
      activeRuns: [active],
      nodes: [HEALTH_NODES[0]!, { ...GOING, last_run: active }]
    });
    const result = await runJson([...HC, 'run', 'list', '501'], mocks);
    expect(result).toEqual({
      action: 'health-check-run-list',
      items: [
        {
          checks: ['nvlink_p2p'],
          checks_finished: 2,
          checks_total: 6,
          created_at: '2026-12-11T10:00:00+05:30',
          id: 7,
          kind: 'manual',
          node_count: 1,
          node_names: ['e2e_node_1002'],
          status: 'running'
        }
      ],
      queued: false,
      training_cluster_id: 501
    });
    const { stdout } = await runCli([...HC, 'run', 'list', '501'], mocks);
    expect(stdout).toContain('2 of 6');
  });

  it('says the checks of a new cluster are queued', async () => {
    const { stdout } = await runCli(
      [...HC, 'run', 'list', '501'],
      withStatus(CHECKING)
    );
    expect(stdout).toContain('Health checks are queued.');
    await expect(
      runCli([...HC, 'run', 'list', '501'], withStatus({ status: 'Creating' }))
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('tells a failure from a check that gave no answer', async () => {
    const get = [...HC, 'run', 'get', '501', '--run-id', '7'];
    const mocks = clientMocks();
    const noAnswer = checkResult({
      output: { error_code: 'tool_timeout', message: ' ' },
      status: 'failed'
    });
    const failed = checkResult({ output: null, status: 'failed' });
    const statusOf = async (run: TirHealthCheckApiRun): Promise<unknown[]> => {
      mocks.healthChecks.getRun.mockResolvedValue(run);
      const item = (await runJson(get, mocks)).item as {
        nodes: { results: { details: unknown }[]; status: unknown }[];
        status: unknown;
      };
      return [
        item.status,
        item.nodes[0]!.status,
        item.nodes[0]!.results[0]?.details
      ];
    };
    expect(await statusOf(runOf('failed', [noAnswer]))).toEqual([
      'could_not_test',
      'could_not_test',
      null
    ]);
    expect(await statusOf(runOf('failed', [failed, noAnswer]))).toEqual([
      'failed',
      'failed',
      null
    ]);
    expect(await statusOf(runOf('failed', []))).toEqual([
      'failed',
      'failed',
      undefined
    ]);
    expect(await statusOf(runOf('running'))).toEqual([
      'running',
      'running',
      'Still running.'
    ]);
    expect(await statusOf(runOf('pending'))).toEqual([
      'pending',
      'running',
      'Waiting for the checks before it.'
    ]);
    mocks.healthChecks.getRun.mockResolvedValue(runOf('failed', [noAnswer]));
    const { stdout } = await runCli(get, mocks);
    expect(stdout).toContain("Couldn't test");
    expect(stdout).toContain('No verdict');
    mocks.healthChecks.getRun.mockResolvedValue({ ...HEALTH_RUN, nodes: [] });
    expect((await runCli(get, mocks)).stdout).toBe(
      'Health check run 7: Passed. 0 of 0 checks reported.\n'
    );
  });

  it('stop asks, says what it does, and keeps a finished run as it is', async () => {
    const mocks = clientMocks();
    const done = await runCli(STOP, mocks);
    expect(done.stderr).toContain('had already finished; nothing changed.');
    expect(done.stdout).toContain('Passed');

    mocks.healthChecks.getRun.mockResolvedValue({
      ...runOf('running'),
      node_count: 2
    });
    const asked: string[] = [];
    await runCli(STOP, mocks, { asked, confirm: false });
    expect(asked[0]).toContain('Checks still running on 2 nodes are cancelled');
    expect(mocks.healthChecks.cancelRun).not.toHaveBeenCalled();

    mocks.healthChecks.getRun
      .mockResolvedValueOnce(runOf('running'))
      .mockResolvedValueOnce(runOf('cancelled'));
    const { stdout } = await runCli([...STOP, '--force'], mocks);
    expect(stdout).toBe('Cancelled health check run 7.\n');
    expect(mocks.healthChecks.cancelRun).toHaveBeenCalledExactlyOnceWith(
      501,
      7
    );
  });

  it('stopping the checks of a new cluster makes it ready', async () => {
    const mocks = withStatus(CHECKING);
    mocks.healthChecks.getRun.mockResolvedValue({
      ...runOf('running'),
      trigger: 'creation'
    });
    const asked: string[] = [];
    const { stdout } = await runCli(STOP, mocks, { asked, confirm: true });
    expect(asked[0]).toContain('becomes Running right away');
    expect(stdout).toContain('Training cluster 501 is ready.');
  });

  it('stop treats a run that finished meanwhile as done, not as an error', async () => {
    const mocks = clientMocks();
    mocks.healthChecks.getRun.mockResolvedValueOnce(runOf('running'));
    mocks.healthChecks.cancelRun.mockRejectedValueOnce(
      apiError(409, 'This run has already finished.')
    );
    expect(await runJson([...STOP, '--force'], mocks)).toMatchObject({
      changed: false,
      item: { status: 'passed' }
    });
    mocks.healthChecks.getRun.mockResolvedValue(runOf('running'));
    mocks.healthChecks.cancelRun.mockRejectedValue(apiError(500, 'x'));
    await expect(runCli([...STOP, '--force'], mocks)).rejects.toMatchObject({
      httpStatus: 500
    });
  });
});

describe('training-cluster health-check node', () => {
  it('lists every node with its last result', async () => {
    const mocks = clientMocks();
    const result = await runJson([...HC, 'node', 'list', '501'], mocks);
    expect(result.items).toEqual([
      {
        last_run: {
          created_at: '2026-12-10T02:00:00+05:30',
          id: 6,
          kind: 'scheduled'
        },
        node_name: 'e2e_node_1001',
        slurm_node_name: 'slinky-0',
        status: 'passed'
      },
      {
        last_run: null,
        node_name: 'e2e_node_1002',
        slurm_node_name: 'slinky-1',
        status: null
      }
    ]);
    mocks.healthChecks.listNodes.mockResolvedValueOnce({
      activeRuns: [],
      nodes: [...HEALTH_NODES, { ...HEALTH_NODES[1]!, slurm_node_name: null }]
    });
    const { stdout } = await runCli([...HC, 'node', 'list', '501'], mocks);
    expect(stdout).toContain('Passed (Scheduled run)');
    expect(stdout).toContain('Not checked before');
    mocks.healthChecks.listNodes.mockResolvedValue({
      activeRuns: [],
      nodes: []
    });
    expect(
      (await runCli([...HC, 'node', 'list', '501'], mocks)).stdout
    ).toContain('has no nodes to check yet');
  });

  it('shows one node, by its Slurm name', async () => {
    const mocks = clientMocks();
    const get = [...HC, 'node', 'get', '501', '--node-name'];
    const { stdout } = await runCli([...get, 'slinky-0'], mocks);
    expect(mocks.healthChecks.getNode).toHaveBeenCalledWith(
      501,
      'e2e_node_1001'
    );
    expect(stdout).toContain(
      'e2e_node_1001 (slinky-0): Passed. Scheduled run 6, 2026-12-10'
    );
    expect((await runCli([...get, 'slinky-1'], mocks)).stdout).toBe(
      'No health checks have run on e2e_node_1002 (slinky-1) yet.\n'
    );
    for (const value of ['ALL', 'slinky-[0-1]']) {
      await expect(runCli([...get, value], mocks)).rejects.toMatchObject({
        code: 'USAGE'
      });
    }
  });

  it("shows a check's own summary first", async () => {
    const mocks = clientMocks();
    mocks.healthChecks.getNode.mockResolvedValue({
      ...HEALTH_NODES[0]!,
      results: [checkResult({ summary: 'Lowest link 48 GB/s' })]
    });
    const { item } = await runJson(
      [...HC, 'node', 'get', '501', '--node-name', 'slinky-0'],
      mocks
    );
    expect(item).toMatchObject({
      results: [{ details: 'Lowest link 48 GB/s', status: 'passed' }]
    });
  });
});

describe('training-cluster health-check schedule', () => {
  it('get shows the schedule, or that there is none', async () => {
    const get = [...SCHEDULE, 'get', '501'];
    expect((await runCli(get, clientMocks())).stdout).toContain(
      'Not scheduled'
    );
    expect(await runJson(get, withSchedule())).toEqual({
      action: 'health-check-schedule-get',
      item: {
        all_nodes: true,
        checks: [
          { check: 'nvlink_p2p', duration_seconds: null },
          { check: 'gpu_burn', duration_seconds: 900 }
        ],
        day_of_month: null,
        day_of_week: 'monday',
        enabled: true,
        frequency: 'weekly',
        hour: 2,
        id: 15,
        next_run_at: '2026-12-21T02:00:00+05:30',
        node_names: [],
        summary: 'Every Monday at 02:00 IST'
      },
      training_cluster_id: 501
    });
    const { stdout } = await runCli(get, withSchedule());
    expect(stdout).toContain('All nodes');
    expect(stdout).toContain('gpu_burn:15m');
    const gone = await runCli(
      get,
      withSchedule({
        all_nodes: false,
        is_enabled: false,
        next_run_at: null,
        node_names: ['e2e_node_9']
      })
    );
    expect(gone.stdout).toContain('No runs while paused');
    expect(gone.stderr).toContain('No nodes left to check');
  });

  it('create asks, then saves every field with the console defaults', async () => {
    const mocks = clientMocks();
    const asked: string[] = [];
    const declined = await runCli([...CREATE_SCHEDULE, 'ALL'], mocks, {
      asked,
      confirm: false
    });
    expect(declined.stdout).toBe('Cancelled; nothing changed.\n');
    expect(asked[0]).toContain('Every day at 02:00 IST');
    expect(asked[0]).toContain('Busy nodes are skipped.');
    expect(mocks.healthChecks.createSchedule).not.toHaveBeenCalled();

    const { stdout } = await runCli(
      [...CREATE_SCHEDULE, 'ALL', '--force'],
      mocks
    );
    expect(stdout).toContain('Created the health check schedule.');
    expect(mocks.healthChecks.createSchedule).toHaveBeenCalledWith(501, {
      all_nodes: true,
      day_of_month: null,
      day_of_week: null,
      frequency: 'daily',
      hour: 2,
      node_names: [],
      parameters: { gpu_burn: { duration_seconds: 600 } },
      test_keys: ['dcgm_diag_r1', 'gpu_burn', 'nccl_allreduce_single']
    });
  });

  it.each([
    [['--frequency', 'weekly'], { day_of_month: null, day_of_week: 0 }],
    [
      ['--frequency', 'weekly', '--day-of-week', 'sunday', '--hour', '0'],
      { day_of_week: 6, hour: 0 }
    ],
    [['--frequency', 'monthly'], { day_of_month: 1, day_of_week: null }],
    [
      ['--frequency', 'monthly', '--day-of-month', '28', '--hour', '23'],
      { day_of_month: 28, hour: 23 }
    ]
  ])('create takes %j', async (flags, body) => {
    const mocks = clientMocks();
    await runCli(
      [
        ...CREATE_SCHEDULE,
        'slinky-1',
        '--check',
        'nvlink_p2p',
        ...flags,
        '--force'
      ],
      mocks
    );
    expect(mocks.healthChecks.createSchedule.mock.calls[0]![1]).toMatchObject({
      ...body,
      all_nodes: false,
      node_names: ['e2e_node_1002'],
      parameters: {}
    });
  });

  it.each([
    [['--day-of-week', 'monday'], '--day-of-week is for a weekly schedule.'],
    [['--day-of-month', '3'], '--day-of-month is for a monthly schedule.'],
    [['--hour', '24'], '--hour must be a whole number from 0 to 23.'],
    [['--hour', '2.5'], '--hour must be a whole number from 0 to 23.'],
    [
      ['--frequency', 'monthly', '--day-of-month', '29'],
      '--day-of-month must be a whole number from 1 to 28.'
    ]
  ])('create refuses %j before anything is read', async (flags, message) => {
    const mocks = clientMocks();
    await expect(
      runCli([...CREATE_SCHEDULE, 'ALL', ...flags], mocks)
    ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2, message });
    expect(mocks.getCluster).not.toHaveBeenCalled();
  });

  it('create refuses a second schedule, and a cluster that is not Running', async () => {
    await expect(
      runCli([...CREATE_SCHEDULE, 'ALL', '--force'], withSchedule())
    ).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_HEALTH_SCHEDULED'
    });
    await expect(
      runCli([...CREATE_SCHEDULE, 'ALL', '--force'], withStatus(CHECKING))
    ).rejects.toMatchObject({ code: 'TIR_NOT_RUNNING' });
  });

  it('update keeps what is not given and sends every field', async () => {
    const mocks = withSchedule();
    const asked: string[] = [];
    const args = [...UPDATE_SCHEDULE, '--hour', '5'];
    await runCli(args, mocks, { asked, confirm: false });
    expect(asked[0]).toContain('Every Monday at 05:00 IST');
    expect(mocks.healthChecks.updateSchedule).not.toHaveBeenCalled();
    const result = await runJson([...args, '--force'], mocks);
    expect(mocks.healthChecks.updateSchedule).toHaveBeenCalledWith(501, 15, {
      all_nodes: true,
      day_of_month: null,
      day_of_week: 0,
      frequency: 'weekly',
      hour: 5,
      node_names: [],
      parameters: { gpu_burn: { duration_seconds: 900 } },
      test_keys: ['nvlink_p2p', 'gpu_burn']
    });
    expect(result).toMatchObject({ changed: true, item: { hour: 5 } });
  });

  it('update changes the nodes and checks, and asks nothing while paused', async () => {
    const mocks = withSchedule({ is_enabled: false });
    const { stdout } = await runCli(
      [...UPDATE_SCHEDULE, '--node-name', 'slinky-0', '--preset', 'quick'],
      mocks
    );
    expect(mocks.healthChecks.updateSchedule.mock.calls[0]![2]).toMatchObject({
      all_nodes: false,
      node_names: ['e2e_node_1001'],
      parameters: {},
      test_keys: ['dcgm_diag_r1', 'nccl_allreduce_single']
    });
    expect(stdout).toContain('e2e_node_1001');
  });

  it('says the saved nodes have left when a switch is refused for them', async () => {
    const mocks = withSchedule({ is_enabled: true });
    mocks.healthChecks.updateSchedule
      .mockRejectedValueOnce(
        apiError(400, {
          node_names: [
            'These nodes are not part of this cluster: e2e_node_9, e2e_node_10'
          ]
        })
      )
      .mockRejectedValueOnce(apiError(400, 'Something else'));
    const disable = [...SCHEDULE, 'disable', '501'];
    await expect(runCli(disable, mocks)).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      exitCode: 1,
      message:
        'The schedule names nodes that are no longer in training cluster 501: e2e_node_9, e2e_node_10.',
      suggestion: matching('schedule update 501 --node-name')
    });
    await expect(runCli(disable, mocks)).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED'
    });
  });

  it.each([
    [[...START, 'slinky-0', '--force']],
    [[...HC, 'node', 'get', '501', '--node-name', 'slinky-0']],
    [[...UPDATE_SCHEDULE, '--node-name', 'slinky-0', '--force']]
  ])('blames Slurm, not the name, when Slurm gives none: %j', async (args) => {
    const mocks = withSchedule();
    mocks.getMonitoring.mockResolvedValue({
      ...MONITORING,
      node_status: {
        nodes: MONITORING.node_status.nodes.map((node) => ({
          ...node,
          slurm_node_name: ''
        }))
      }
    });
    await expect(runCli(args, mocks)).rejects.toMatchObject({
      code: 'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE',
      exitCode: 1
    });
  });

  it('checks a node of a cluster that has run no checks yet', async () => {
    const mocks = clientMocks();
    mocks.healthChecks.listNodes.mockResolvedValue({
      activeRuns: [],
      nodes: ['e2e_node_1001', 'e2e_node_1002'].map((alias) => ({
        ...HEALTH_NODES[1]!,
        alias
      }))
    });
    for (const name of ['ALL', 'slinky-1', 'e2e_node_1002']) {
      await runCli([...START, name, '--force'], mocks);
    }
    expect(
      mocks.healthChecks.createRun.mock.calls.map(([, body]) => body.node_names)
    ).toEqual([
      ['e2e_node_1001', 'e2e_node_1002'],
      ['e2e_node_1002'],
      ['e2e_node_1002']
    ]);
  });

  it('update keeps saved nodes that Slurm does not list right now', async () => {
    const mocks = withSchedule({
      all_nodes: false,
      node_names: ['e2e_node_1001', 'e2e_node_1002']
    });
    mocks.getMonitoring.mockResolvedValue({
      ...MONITORING,
      node_status: { nodes: [] }
    });
    const { stderr } = await runCli(
      [...UPDATE_SCHEDULE, '--hour', '3', '--force'],
      mocks
    );
    expect(mocks.healthChecks.updateSchedule.mock.calls[0]![2]).toMatchObject({
      node_names: ['e2e_node_1001', 'e2e_node_1002']
    });
    expect(stderr).not.toContain('left out');
  });

  it('update leaves out nodes that are gone and checks that no longer fit', async () => {
    const mocks = withSchedule({
      all_nodes: false,
      node_names: ['e2e_node_1001', 'e2e_node_9'],
      parameters: {},
      test_keys: ['nccl_allreduce_multi', 'nvlink_p2p']
    });
    const { stderr } = await runCli(
      [...UPDATE_SCHEDULE, '--hour', '3', '--force'],
      mocks
    );
    expect(mocks.healthChecks.updateSchedule.mock.calls[0]![2]).toMatchObject({
      node_names: ['e2e_node_1001'],
      test_keys: ['nvlink_p2p']
    });
    expect(stderr).toContain('Check nccl_allreduce_multi is left out');
    expect(stderr).toContain(
      'No longer in the cluster, so left out of the schedule: e2e_node_9.'
    );

    const gone = withSchedule({ all_nodes: false, node_names: ['e2e_node_9'] });
    await expect(
      runCli([...UPDATE_SCHEDULE, '--hour', '3', '--force'], gone)
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('update with nothing new sends nothing, and with no flag is refused', async () => {
    const mocks = withSchedule();
    const { stderr } = await runCli([...UPDATE_SCHEDULE, '--hour', '2'], mocks);
    expect(stderr).toBe('The schedule is already so; nothing changed.\n');
    await expect(runCli(UPDATE_SCHEDULE, mocks)).rejects.toMatchObject({
      code: 'USAGE',
      message: 'Nothing to change.'
    });
    expect(mocks.healthChecks.updateSchedule).not.toHaveBeenCalled();
  });

  it('disable pauses it and enable asks before it turns it on', async () => {
    const on = withSchedule();
    const paused = await runCli([...SCHEDULE, 'disable', '501'], on);
    expect(paused.stdout).toContain('The schedule is paused.');
    expect(on.healthChecks.updateSchedule).toHaveBeenCalledWith(501, 15, {
      is_enabled: false
    });
    expect((await runCli([...SCHEDULE, 'enable', '501'], on)).stderr).toContain(
      'already on'
    );

    const off = withSchedule({ is_enabled: false, next_run_at: null });
    expect(
      (await runCli([...SCHEDULE, 'disable', '501'], off)).stderr
    ).toContain('already paused');
    const asked: string[] = [];
    await runCli([...SCHEDULE, 'enable', '501'], off, {
      asked,
      confirm: false
    });
    expect(asked[0]).toContain('back on? Every Monday at 02:00 IST');
    expect(off.healthChecks.updateSchedule).not.toHaveBeenCalled();
    const { stdout } = await runCli(
      [...SCHEDULE, 'enable', '501', '--force'],
      off
    );
    expect(stdout).toContain('next on 2026-12-21');
    expect(off.healthChecks.updateSchedule).toHaveBeenCalledWith(501, 15, {
      is_enabled: true
    });
  });

  it('delete asks first, and needs a schedule', async () => {
    const mocks = withSchedule();
    const asked: string[] = [];
    await runCli([...SCHEDULE, 'delete', '501'], mocks, {
      asked,
      confirm: false
    });
    expect(asked[0]).toContain('A run already in progress carries on');
    expect(mocks.healthChecks.deleteSchedule).not.toHaveBeenCalled();
    const { stdout } = await runCli(
      [...SCHEDULE, 'delete', '501', '--force'],
      mocks
    );
    expect(stdout).toContain('Deleted the health check schedule');
    expect(mocks.healthChecks.deleteSchedule).toHaveBeenCalledWith(501, 15);
    await expect(
      runCli([...SCHEDULE, 'delete', '501', '--force'], clientMocks())
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });
});

describe('training-cluster create with health checks', () => {
  const CREATE = [
    'tir',
    'training-cluster',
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
    '77:/shared'
  ];

  it('sends the checks and says how much longer it takes', async () => {
    const mocks = clientMocks();
    mocks.listClusters.mockResolvedValue([]);
    const { stderr } = await runCli(
      [...CREATE, '--nodes', '2', '--health-check-preset', 'standard'],
      mocks
    );
    expect(mocks.createCluster.mock.calls[0]![0].health_checks).toEqual({
      parameters: { gpu_burn: { duration_seconds: 600 } },
      test_keys: ['dcgm_diag_r1', 'gpu_burn', 'nccl_allreduce_single']
    });
    expect(stderr).toContain('which adds about 25 min');

    await runCli([...CREATE, '--health-check', 'nvlink_p2p'], mocks);
    expect(mocks.createCluster.mock.calls[1]![0].health_checks).toEqual({
      test_keys: ['nvlink_p2p']
    });
    await runCli(CREATE, mocks);
    expect(mocks.createCluster.mock.calls[2]![0]).not.toHaveProperty(
      'health_checks'
    );
  });

  it('refuses both flags, and a check that needs more nodes', async () => {
    const mocks = clientMocks();
    mocks.listClusters.mockResolvedValue([]);
    await expect(
      runCli(
        [
          ...CREATE,
          '--health-check',
          'gpu_burn',
          '--health-check-preset',
          'quick'
        ],
        mocks
      )
    ).rejects.toMatchObject({
      message: 'Pass --health-check-preset or --health-check, not both.'
    });
    await expect(
      runCli([...CREATE, '--health-check', 'nccl_allreduce_multi'], mocks)
    ).rejects.toMatchObject({ code: 'USAGE' });
    expect(mocks.createCluster).not.toHaveBeenCalled();
  });
});

describe('health check errors', () => {
  const context = { id: 501, location: 'Delhi', projectId: '4242' };

  it.each([
    [
      ['e2e_node_1001 already has health checks in progress.'],
      'TIR_TRAINING_CLUSTER_HEALTH_NODE_BUSY'
    ],
    [
      'These nodes are not idle in Slurm, so they cannot be checked now: e2e_node_1001 (ALLOCATED)',
      'TIR_TRAINING_CLUSTER_HEALTH_NODE_BUSY'
    ],
    [
      "Health check 'gpu_burn' is not available.",
      'TIR_TRAINING_CLUSTER_HEALTH_UNAVAILABLE'
    ],
    [
      'These health checks are not supported on this kind of cluster yet: x',
      'TIR_TRAINING_CLUSTER_HEALTH_UNAVAILABLE'
    ],
    ['Health checks can be run once the cluster is Running', 'TIR_NOT_RUNNING'],
    [
      'Failed to fetch nodes from Slurm',
      'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE'
    ],
    ['No such health check run on this cluster', 'TIR_NOT_FOUND'],
    ['No such node on this cluster', 'TIR_NOT_FOUND'],
    [
      'This cluster already has a health check schedule',
      'TIR_TRAINING_CLUSTER_HEALTH_SCHEDULED'
    ],
    ['Cluster does not exist', 'TIR_NOT_FOUND']
  ])('%j becomes %s', (text, code) => {
    const error = rewriteHealthCheckError(apiError(412, text), context);
    expect(error).toMatchObject({ code });
  });

  it('leaves other errors as they are', () => {
    const error = new TypeError('x');
    expect(rewriteHealthCheckError(error, context)).toBe(error);
  });
});

describe('health check wording', () => {
  it('names the cluster list as the source of a cluster id', async () => {
    const { createProgram } = await import('../../../../src/app/program.js');
    let command = createProgram();
    for (const name of [...HC, 'run', 'list']) {
      command = command.commands.find((child) => child.name() === name)!;
    }
    expect(command.helpInformation().replace(/\s+/g, ' ')).toContain(
      'From `e2ectl tir training-cluster list`.'
    );
  });

  it('writes durations and estimates', () => {
    expect([45, 90, 3600, 5430].map(formatDuration)).toEqual([
      '45s',
      '1m30s',
      '1h',
      '1h30m30s'
    ]);
    expect([10, 700, 3600, 7500].map(formatEstimate)).toEqual([
      'under a minute',
      'about 12 min',
      'about 1 hour',
      'about 2 hours 5 min'
    ]);
  });

  it('writes a monthly schedule with its date', () => {
    const text = (day: number) =>
      describeSchedule({
        day_of_month: day,
        day_of_week: null,
        frequency: 'monthly',
        hour: 14
      });
    expect(text(1)).toBe('On the 1st of every month at 14:00 IST');
    expect([2, 3, 11, 22].map((day) => text(day).split(' ')[2])).toEqual([
      '2nd',
      '3rd',
      '11th',
      '22nd'
    ]);
  });
});
