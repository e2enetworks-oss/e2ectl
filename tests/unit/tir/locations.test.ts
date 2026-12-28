import type { Command } from 'commander';

import { createProgram } from '../../../src/app/program.js';
import { ConfigStore } from '../../../src/config/store.js';
import {
  createTestConfigPath,
  createTestRuntime
} from '../../helpers/runtime.js';

const CONTEXT = ['--account-id', '1234', '--project-id', '91011', '--location'];

beforeEach(() => {
  vi.stubEnv('E2E_API_KEY', 'key');
  vi.stubEnv('E2E_AUTH_TOKEN', 'token');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// Every client factory of the test runtime throws, so a command that gets
// past the location rule fails with another error, and nothing is ever sent.
async function run(args: string[]) {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-locations-test')
  });
  const error: unknown = await createProgram(createTestRuntime({ store }))
    .parseAsync(['node', 'e2ectl', 'tir', ...args])
    .then(
      () => undefined,
      (caught: unknown) => caught
    );
  return { error };
}

function refusal(subject: string) {
  return {
    code: 'USAGE',
    exitCode: 2,
    message: `${subject} offered in Delhi and Chennai only. Use --location Delhi or Chennai.`
  };
}

function tirLeaves(): { command: Command; path: string }[] {
  const walk = (
    command: Command,
    path: string[]
  ): { command: Command; path: string }[] =>
    command.commands.length === 0
      ? [{ command, path: path.join(' ') }]
      : command.commands.flatMap((child) =>
          walk(child, [...path, child.name()])
        );
  const tir = createProgram().commands.find(
    (command) => command.name() === 'tir'
  );
  return walk(tir as Command, []);
}

describe('products the console does not offer in Chennai3', () => {
  it.each([
    ['database list', 'Databases are'],
    ['parameter-group list', 'Database parameter groups are'],
    ['load-balancer list', 'Load balancers are'],
    ['autoscale-group list', 'Auto Scaling Groups are'],
    ['vector-db list', 'Vector Database is'],
    ['vpc-ip list', 'VPC IPs are'],
    ['training-cluster vpc attach 7 --vpc-id 3', 'Training cluster VPCs are'],
    [
      'alert create --name a --resource-type load-balancer --metric m --operator > --threshold 1 --severity critical --group-id 3',
      'Load balancers are'
    ]
  ])('refuses %s', async (line, subject) => {
    const { error } = await run([...line.split(' '), ...CONTEXT, 'chennai3']);
    expect(error).toMatchObject(refusal(subject));
  });

  it('reads the location from the environment too', async () => {
    vi.stubEnv('E2E_TIR_LOCATION', 'Chennai-3');
    expect((await run(['database', 'list'])).error).toMatchObject(
      refusal('Databases are')
    );
    expect(
      (await run(['database', 'list', ...CONTEXT, 'Delhi'])).error
    ).not.toMatchObject({ code: 'USAGE' });
  });

  it('leaves a location TIR does not have to the usual error', async () => {
    expect(
      (await run(['vm', 'list', ...CONTEXT, 'Mumbai'])).error
    ).toMatchObject({ code: 'INVALID_LOCATION' });
  });

  it('leaves missing credentials to the usual error', async () => {
    vi.stubEnv('E2E_API_KEY', '');
    expect(
      (await run(['vm', 'list', ...CONTEXT, 'Chennai3'])).error
    ).toMatchObject({ code: 'MISSING_AUTH_CREDENTIALS', exitCode: 3 });
  });

  it('still prints the help of a product group', async () => {
    vi.stubEnv('E2E_TIR_LOCATION', 'Chennai3');
    expect((await run(['vm'])).error).toBeUndefined();
  });

  it.each([
    'container list',
    'training-cluster list',
    'sfs list',
    'dataset list',
    'endpoint list',
    'model list',
    'security-group list',
    'reserved-ip list',
    'private-cluster list',
    'token-factory model list',
    'alert list --resource-type vm',
    'vm list',
    'vm snapshot list',
    'kubernetes list',
    'vpc list',
    'firewall list',
    'reserved-ip reserve --vm-id 7',
    'alert create --name a --resource-type vm --metric cpu --operator > --threshold 1 --severity critical --group-id 3'
  ])('sends %s', async (line) => {
    const { error } = await run([...line.split(' '), ...CONTEXT, 'Chennai3']);
    // The test runtime has no client, so this is the first thing sent.
    expect(String(error)).toContain('client should not be created');
  });

  it('names Chennai3 in --location help only where it is offered', () => {
    const limited = tirLeaves()
      .filter(({ command }) =>
        command.options.some(
          ({ description, long }) =>
            long === '--location' && !description.includes('Chennai3')
        )
      )
      .map(({ path }) => path);
    const groups = new Set(
      limited.map((path) =>
        /^(container|endpoint|training-cluster|vm (?=pfs))/.test(path)
          ? path.split(' ').slice(0, 2).join(' ')
          : path.split(' ')[0]
      )
    );
    // Every line of the rule reaches a real command, and nothing else is cut.
    expect([...groups].sort()).toEqual([
      'autoscale-group',
      'container pfs',
      'container vpc-ip',
      'database',
      'endpoint vpc-ip',
      'load-balancer',
      'parameter-group',
      'pfs',
      'training-cluster pfs',
      'training-cluster vpc',
      'training-cluster vpc-ip',
      'vector-db',
      'vm pfs',
      'vpc-ip'
    ]);
  });

  it('says where it is offered in the help of each product it refuses', () => {
    const tir = createProgram().commands.find(
      (command) => command.name() === 'tir'
    ) as Command;
    const find = (path: string) =>
      path
        .split(' ')
        .reduce<Command | undefined>(
          (parent, name) =>
            parent?.commands.find((child) => child.name() === name),
          tir
        );
    for (const path of ['database', 'load-balancer', 'container vpc-ip']) {
      expect(find(path)?.description()).toMatch(
        / Offered in Delhi and Chennai only\.$/
      );
    }
    for (const path of ['vm', 'kubernetes', 'vpc', 'firewall', 'container']) {
      expect(find(path)?.description()).not.toContain('Offered in');
    }
  });

  it('names only Delhi in the --location help of PFS', () => {
    const texts = tirLeaves()
      .filter(({ path }) => path.split(' ').includes('pfs'))
      .map(
        ({ command }) =>
          command.options.find(({ long }) => long === '--location')?.description
      );
    expect(texts.length).toBeGreaterThan(10);
    expect(new Set(texts)).toEqual(
      new Set(['TIR location for this command: Delhi.'])
    );
  });
});
