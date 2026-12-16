import type { Command } from 'commander';

import { buildTirContainerCommand } from '../../../../src/tir/container/index.js';
import { createTestRuntime } from '../../../helpers/runtime.js';
import { createHarness, NOTEBOOK } from './harness.js';
import { captureHelp } from '../../../helpers/capture-help.js';

const ID = String(NOTEBOOK.id);

function commandPaths(root: Command, prefix: string[] = []): string[][] {
  const paths: string[][] = [];

  for (const child of root.commands) {
    const path = [...prefix, child.name()];
    paths.push(path, ...commandPaths(child, path));
  }

  return paths;
}

function follow(root: Command, path: string[]): Command {
  return path.reduce(
    (command, word) =>
      command.commands.find((child) => child.name() === word) ?? command,
    root
  );
}

const GROUPS = [
  [],
  ['saved-image'],
  ['ssh-key'],
  ['security-group'],
  ['reserved-ip'],
  ['public-ip'],
  ['dataset'],
  ['sfs'],
  ['pfs'],
  ['startup-script'],
  ['alert'],
  ['vpc-ip']
];

describe('tir container command groups', () => {
  it('prints help for every group without a subcommand', async () => {
    for (const args of GROUPS) {
      const harness = await createHarness();
      expect(
        await captureHelp(() => harness.run(args, { json: false }))
      ).toContain(`Usage: e2ectl tir container ${args.join(' ')}`);
    }
  });

  it('renders help for every command below container', () => {
    const root = buildTirContainerCommand(createTestRuntime());
    const paths = commandPaths(root);

    expect(paths.length).toBeGreaterThan(40);
    for (const path of paths) {
      expect(follow(root, path).helpInformation()).toContain('Usage:');
    }
  });

  it('does not repeat the noun in the log and event group text', () => {
    const root = buildTirContainerCommand(createTestRuntime());

    expect(follow(root, ['log']).description()).toBe("A container's output.");
    expect(follow(root, ['event']).description()).toBe("A container's events.");
  });
});

describe('tir container list subcommands', () => {
  it('lists the security groups attached to a container', async () => {
    const harness = await createHarness();

    expect(await harness.run(['security-group', 'list', ID])).toMatchObject({
      action: 'security-group-list',
      container_id: 4821,
      items: [{ id: 11442, name: 'default-ssh' }]
    });
  });

  it('lists the datasets mounted on a container', async () => {
    const harness = await createHarness();
    harness.notebooks.listMountedDatasets.mockResolvedValue([
      { id: 88, name: 'imagenet' }
    ]);

    expect(await harness.run(['dataset', 'list', ID])).toMatchObject({
      action: 'dataset-list',
      container_id: 4821,
      items: [{ id: 88, mount_path: '/datasets/imagenet', name: 'imagenet' }]
    });
  });

  it('prints non-JSON warnings on stderr', async () => {
    const harness = await createHarness();
    harness.datasets.listDatasets.mockResolvedValue([
      { id: 88, name: 'imagenet', status: 'Ready', storage_type: 'eos_s3' }
    ]);

    await harness.run(
      ['dataset', 'attach', ID, '--dataset-id', '88', '--force'],
      { json: false }
    );
    expect(harness.stderr.buffer).toContain('This restarts the container.');
  });
});
