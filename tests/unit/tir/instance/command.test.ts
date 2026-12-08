import { createHarness, NOTEBOOK } from './harness.js';

const ID = String(NOTEBOOK.id);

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
  ['alert']
];

describe('tir instance command groups', () => {
  it('prints help for every group without a subcommand', async () => {
    for (const args of GROUPS) {
      const harness = await createHarness();
      await expect(harness.run(args, { json: false })).resolves.toBeDefined();
    }
  });
});

describe('tir instance list subcommands', () => {
  it('lists the security groups attached to an instance', async () => {
    const harness = await createHarness();

    expect(await harness.run(['security-group', 'list', ID])).toMatchObject({
      action: 'security-group-list',
      instance_id: 4821,
      items: [{ id: 11442, name: 'default-ssh' }]
    });
  });

  it('lists the datasets mounted on an instance', async () => {
    const harness = await createHarness();
    harness.notebooks.listMountedDatasets.mockResolvedValue([
      { id: 88, name: 'imagenet' }
    ]);

    expect(await harness.run(['dataset', 'list', ID])).toMatchObject({
      action: 'dataset-list',
      instance_id: 4821,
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
    expect(harness.stderr.buffer).toContain('This restarts the instance.');
  });
});
