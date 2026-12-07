import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { tirNotebookStatusLabel } from '../notebook/index.js';
import { renderTirInstanceResult } from './formatter.js';
import {
  INSTANCE_DEFAULT_WAIT_TIMEOUT,
  TirInstanceService
} from './service.js';
import type {
  TirInstanceCommandResult,
  TirInstanceContextOptions,
  TirInstanceCreateOptions,
  TirInstanceDeleteOptions,
  TirInstanceLogOptions,
  TirInstanceMetricOptions,
  TirInstancePlanListOptions,
  TirInstanceResizeOptions,
  TirInstanceStateOptions,
  TirInstanceUpdateOptions,
  TirInstanceUpgradeOptions,
  TirSavedImageCreateOptions,
  TirSavedImageDeleteOptions,
  TirSavedImageRestoreOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

const WAIT_HELP =
  'Wait until the container is running (status ready). SSH may take another minute.';
const POST_COMMIT_CHOICES = ['auto-renew', 'hourly', 'delete'];
const POST_COMMIT_HELP =
  'What happens at the end of the committed term (default: auto-renew). delete: the instance is deleted at the end of the term.';
const PLAN_ID_HELP = `Hourly plan id from \`${formatTirCommand('instance plan list')}\`.`;

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function addWaitOptions(command: Command, help = WAIT_HELP): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      INSTANCE_DEFAULT_WAIT_TIMEOUT
    );
}

function addImageOptions(command: Command): Command {
  return command
    .option(
      '--image-version-id <imageVersionId>',
      `Pre-built image version from \`${formatTirCommand('instance image list')}\`.`
    )
    .option(
      '--registry-id <registryId>',
      `Container registry from \`${formatTirCommand('registry list')}\`, with --registry-image.`
    )
    .option(
      '--registry-image <repo:tag|repo@sha256:digest>',
      'Image in that registry; a tag or digest is resolved there and sent as its full image reference.'
    )
    .option('--jupyterlab', 'The registry image runs JupyterLab.')
    .option(
      '--public-image <name:tag>',
      'Public container image, such as ubuntu:24.04.'
    );
}

function addBillingOptions(command: Command, billingDefault?: string): Command {
  const billingType = new Option(
    '--billing-type <billingType>',
    'Billing type.'
  ).choices(['hourly', 'committed']);
  return command
    .addOption(
      billingDefault === undefined
        ? billingType
        : billingType.default(billingDefault)
    )
    .option(
      '--committed-plan-id <committedPlanId>',
      `Committed plan id (committed[].plan_id) from \`${formatTirCommand('instance plan list --json')}\`.`
    )
    .addOption(
      new Option('--post-commit-behavior <behavior>', POST_COMMIT_HELP).choices(
        POST_COMMIT_CHOICES
      )
    );
}

export function buildTirInstanceCommand(runtime: CliRuntime): Command {
  const service = new TirInstanceService(runtime);
  const command = new Command('instance').description(
    'Manage TIR instances: containers on CPU or GPU plans, started from an image, with a persistent workspace.'
  );
  const write = (
    result: TirInstanceCommandResult,
    commandInstance: Command
  ) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    writeNotes(runtime, result, json);
    runtime.stdout.write(renderTirInstanceResult(result, json));
  };

  command.helpCommand('help [command]', 'Show help for a tir instance command');

  const image = new Command('image').description(
    'The images TIR instances start from.'
  );
  addTirContextOptions(
    image
      .command('list')
      .description(
        'List pre-built and base OS images, one row per version, with whether each runs on CPU and GPU plans.'
      )
  ).action(
    async (options: TirInstanceContextOptions, commandInstance: Command) => {
      write(await service.listImages(options), commandInstance);
    }
  );
  command.addCommand(image);

  const plan = new Command('plan').description(
    'The plans TIR instances run on.'
  );
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List CPU, GPU and spot plans with their hourly and committed plan ids. Pass --image-version-id to see only the plans that fit an image.'
      )
      .option(
        '--image-version-id <imageVersionId>',
        `Image version id from \`${formatTirCommand('instance image list')}\`.`
      )
      .addHelpText(
        'after',
        `\nExamples:\n  ${formatTirCommand('instance plan list')}\n  ${formatTirCommand('instance plan list --image-version-id 12 --json')}\n`
      )
  ).action(
    async (options: TirInstancePlanListOptions, commandInstance: Command) => {
      write(await service.listPlans(options), commandInstance);
    }
  );
  command.addCommand(plan);

  addTirContextOptions(
    command
      .command('list')
      .description('List the instances in the project and location.')
  ).action(
    async (options: TirInstanceContextOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <instanceId>')
      .description(
        'Show one instance, with its app URL, SSH command, and whether it is locked or blocked.'
      )
  ).action(
    async (
      instanceId: string,
      options: TirInstanceContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(instanceId, options), commandInstance);
    }
  );

  addTirContextOptions(buildCreateCommand(command)).action(
    async (options: TirInstanceCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(buildUpdateCommand(command)).action(
    async (
      instanceId: string,
      options: TirInstanceUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(instanceId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      addBillingOptions(
        command
          .command('upgrade <instanceId>')
          .description(
            'Change the plan of a stopped hourly instance; it then starts on the new plan. Always asks first. Use update to convert to committed on the same plan.'
          )
          .requiredOption('--plan-id <planId>', PLAN_ID_HELP),
        'hourly'
      ).option('--force', 'Skip the confirmation prompt.')
    )
  ).action(
    async (
      instanceId: string,
      options: TirInstanceUpgradeOptions,
      commandInstance: Command
    ) => {
      write(await service.upgrade(instanceId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('resize <instanceId>')
      .description(
        'Grow the workspace disk while the instance runs. It never shrinks.'
      )
      .requiredOption(
        '--disk <GB>',
        'New size in GB, above the current one and up to the account limit.'
      )
  ).action(
    async (
      instanceId: string,
      options: TirInstanceResizeOptions,
      commandInstance: Command
    ) => {
      write(await service.resize(instanceId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('start <instanceId>')
        .description('Start a stopped instance.')
    )
  ).action(
    async (
      instanceId: string,
      options: TirInstanceStateOptions,
      commandInstance: Command
    ) => {
      write(await service.start(instanceId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('stop <instanceId>')
        .description(
          'Stop an hourly instance; the workspace is kept. Asks first only when local NVMe storage would be erased.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      'Wait until the instance is stopped.'
    )
  ).action(
    async (
      instanceId: string,
      options: TirInstanceStateOptions,
      commandInstance: Command
    ) => {
      write(await service.stop(instanceId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('restart <instanceId>')
        .description('Restart the container; startup scripts run again.')
    )
  ).action(
    async (
      instanceId: string,
      options: TirInstanceStateOptions,
      commandInstance: Command
    ) => {
      write(await service.restart(instanceId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <instanceId>')
      .description(
        'Delete an instance and its workspace. Returns when the record is gone. Always asks first.'
      )
      .option(
        '--reserve-public-ip',
        'Keep the public IP as a reserved IP (needs permission to reserve IPs).'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      instanceId: string,
      options: TirInstanceDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(instanceId, options), commandInstance);
    }
  );

  command.addCommand(buildObserveCommands(service, write));
  for (const child of buildEventAndMetricCommands(service, write)) {
    command.addCommand(child);
  }
  command.addCommand(buildSavedImageCommand(service, write));
  for (const child of buildAttachCommands(service, write)) {
    command.addCommand(child);
  }

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

type Write = (
  result: TirInstanceCommandResult,
  commandInstance: Command
) => void;

function buildCreateCommand(command: Command): Command {
  const create = command
    .command('create')
    .description(
      'Launch an instance from an image on a plan. With --billing-type committed it asks first, naming the upfront charge.'
    )
    .requiredOption(
      '--name <name>',
      'Name: starts with a letter; letters, digits, - and _; up to 50.'
    )
    .requiredOption('--plan-id <planId>', PLAN_ID_HELP);
  addImageOptions(create);
  addBillingOptions(create, 'hourly');
  create
    .option(
      '--disk <GB>',
      'Workspace size in GB, 30 to 15000 (default: the size the plan includes, 200 with whole GPUs, else 30).'
    )
    .option('--encrypt-disk', 'Encrypt the workspace (pre-built images only).')
    .option(
      '--ssh-key-id <sshKeyId>',
      `Your SSH key from \`${formatTirCommand('ssh-key list')}\`. Repeat for more.`,
      collect
    )
    .option(
      '--security-group-id <securityGroupId>',
      "Security group; with --ssh-key-id the default is the project's SSH group."
    )
    .option(
      '--reserved-ip-id <reservedIpId>',
      'Available reserved IP to use as the public IP.'
    )
    .option(
      '--startup-script-id <startupScriptId>',
      'Startup script to run at every start. Repeat for more.',
      collect
    )
    .option(
      '--dataset-id <datasetId>',
      'Dataset to mount at /datasets/<name>. Repeat for more.',
      collect
    )
    .option('--sfs-id <id[:path]>', 'SFS to mount (path default /mnt/sfs).')
    .option(
      '--pfs-id <id[:path]>',
      'PFS to mount, Delhi only (path default /mnt/pfs).'
    )
    .option('--pfs-read-only', 'Mount the PFS read-only.')
    .option(
      '--add-on <addOn>',
      'Add-on to install, gradio or tensorboard (pre-built images only). Repeat for both.',
      collect
    )
    .option('--force', 'Skip the confirmation prompt.')
    .addHelpText(
      'after',
      `\nExample:\n  ${formatTirCommand('instance create --name train-1 --image-version-id 12 --plan-id 1565 --ssh-key-id 77 --wait')}\n`
    );
  return addWaitOptions(create);
}

function buildUpdateCommand(command: Command): Command {
  const update = command
    .command('update <instanceId>')
    .description(
      'Change one thing: --name, --add-on, --post-commit-behavior (committed instance), convert to committed (--billing-type committed --committed-plan-id), or the image (restarts a running instance).'
    )
    .option('--name <name>', 'New name.')
    .option(
      '--add-on <addOn>',
      'The add-ons to have, gradio or tensorboard; replaces the set. none removes them all. Repeat for both.',
      collect
    );
  addBillingOptions(update);
  addImageOptions(update);
  update.option('--force', 'Skip the confirmation prompt.');
  return addWaitOptions(update);
}

function buildObserveCommands(
  service: TirInstanceService,
  write: Write
): Command {
  const log = new Command('log').description("An instance's container output.");
  addTirContextOptions(
    log
      .command('list <instanceId>')
      .description('Show container output of a running instance.')
      .option('--lines <n>', 'Last n lines (default: 1000).')
      .option(
        '--seconds <n>',
        'Output of the last n seconds, instead of --lines.'
      )
  ).action(
    async (
      instanceId: string,
      options: TirInstanceLogOptions,
      commandInstance: Command
    ) => {
      write(await service.logs(instanceId, options), commandInstance);
    }
  );
  return log;
}

function buildEventAndMetricCommands(
  service: TirInstanceService,
  write: Write
): Command[] {
  const event = new Command('event').description(
    "An instance's container events."
  );
  addTirContextOptions(
    event
      .command('list <instanceId>')
      .description(
        'Show recent container events: scheduling, image pulls, restarts. Start here when an instance stays waiting.'
      )
  ).action(
    async (
      instanceId: string,
      options: TirInstanceContextOptions,
      commandInstance: Command
    ) => {
      write(await service.events(instanceId, options), commandInstance);
    }
  );

  const metric = new Command('metric').description(
    "An instance's resource use."
  );
  addTirContextOptions(
    metric
      .command('list <instanceId>')
      .description(
        'Show CPU, memory, workspace and GPU figures of a running instance, now or averaged over --interval.'
      )
      .addOption(
        new Option(
          '--interval <interval>',
          'Average over this period.'
        ).choices(['5m', '1h', '1d', '7d', '30d'])
      )
  ).action(
    async (
      instanceId: string,
      options: TirInstanceMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.metrics(instanceId, options), commandInstance);
    }
  );
  return [event, metric];
}

function buildSavedImageCommand(
  service: TirInstanceService,
  write: Write
): Command {
  const saved = new Command('saved-image').description(
    "Save an instance's container as an image in a registry of the project, and restore it."
  );
  saved.helpCommand('help [command]', 'Show help for a saved-image command');

  addTirContextOptions(
    saved
      .command('list <instanceId>')
      .description('List the images saved from an instance.')
  ).action(
    async (
      instanceId: string,
      options: TirInstanceContextOptions,
      commandInstance: Command
    ) => {
      write(
        await service.listSavedImages(instanceId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    addWaitOptions(
      saved
        .command('create <instanceId>')
        .description(
          'Save a running instance as an image in a project registry. The instance stays up.'
        )
        .requiredOption(
          '--name <name>',
          'Image name: lowercase letters and digits, with . _ or - between (up to 128).'
        )
        .option('--tag <tag>', 'Image tag (default: latest).')
        .requiredOption(
          '--registry-id <registryId>',
          `Registry from \`${formatTirCommand('registry list')}\`.`
        ),
      'Wait until the image is saved.'
    )
  ).action(
    async (
      instanceId: string,
      options: TirSavedImageCreateOptions,
      commandInstance: Command
    ) => {
      write(
        await service.createSavedImage(instanceId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    addWaitOptions(
      saved
        .command('restore <instanceId> <savedImageId>')
        .description(
          'Put an image saved from this instance back on it; a running instance restarts. To use it on another instance, run create or update with --registry-id and --registry-image.'
        )
        .option('--force', 'Skip the confirmation prompt.')
    )
  ).action(
    async (
      instanceId: string,
      savedImageId: string,
      options: TirSavedImageRestoreOptions,
      commandInstance: Command
    ) => {
      write(
        await service.restoreSavedImage(instanceId, savedImageId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    saved
      .command('delete <instanceId> <savedImageId>')
      .description(
        'Delete a saved image, from the registry too. Needs the registry delete role. Always asks first.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      instanceId: string,
      savedImageId: string,
      options: TirSavedImageDeleteOptions,
      commandInstance: Command
    ) => {
      write(
        await service.deleteSavedImage(instanceId, savedImageId, options),
        commandInstance
      );
    }
  );

  saved.action(() => {
    saved.outputHelp();
  });
  return saved;
}

// Notes for people on stderr: warnings (--json carries them in the
// document), and what an idempotent command left alone.
function writeNotes(
  runtime: CliRuntime,
  result: TirInstanceCommandResult,
  json: boolean
): void {
  if (!json && 'warnings' in result) {
    for (const warning of result.warnings ?? []) {
      runtime.stderr.write(`${warning}\n`);
    }
  }
  if ('changed' in result && !result.changed && result.cancelled !== true) {
    const state =
      result.action === 'start' || result.action === 'stop'
        ? `is already ${tirNotebookStatusLabel(result.item.status)}`
        : 'already has that';
    runtime.stderr.write(
      `Instance ${result.instance_id} ${state}; nothing changed.\n`
    );
  }
}

function buildAttachCommands(
  service: TirInstanceService,
  write: Write
): Command[] {
  const forceHelp = 'Skip the confirmation prompt.';
  const sshKey = new Command('ssh-key').description(
    "An instance's TIR SSH keys."
  );
  addTirContextOptions(
    sshKey
      .command('attach <instanceId>')
      .description(
        'Add your TIR SSH keys. Works while the instance is running or stopped.'
      )
      .requiredOption(
        '--ssh-key-id <id>',
        'SSH key id. Repeat for more.',
        collect
      )
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['sshKeyAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.sshKeyAttach(instanceId, options), commandInstance);
    }
  );
  addTirContextOptions(
    sshKey
      .command('detach <instanceId>')
      .description(
        'Remove SSH keys, or every key with --all. Always asks first.'
      )
      .option('--ssh-key-id <id>', 'SSH key id. Repeat for more.', collect)
      .option('--all', 'Remove every SSH key on the instance.')
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['sshKeyDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.sshKeyDetach(instanceId, options), commandInstance);
    }
  );
  sshKey.action(() => {
    sshKey.outputHelp();
  });

  const securityGroup = new Command('security-group').description(
    "An instance's security groups; their inbound rules are its open ports."
  );
  addTirContextOptions(
    securityGroup
      .command('list <instanceId>')
      .description('List the security groups attached to an instance.')
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['securityGroupList']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupList(instanceId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    securityGroup
      .command('attach <instanceId>')
      .description(
        'Attach up to five security groups in one call. After a failure, reports which landed.'
      )
      .requiredOption(
        '--security-group-id <id>',
        'Security group id. Repeat for up to five.',
        collect
      )
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['securityGroupAttach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupAttach(instanceId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    securityGroup
      .command('detach <instanceId>')
      .description('Detach security groups, one call each. Always asks first.')
      .requiredOption(
        '--security-group-id <id>',
        'Security group id. Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['securityGroupDetach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupDetach(instanceId, options),
        commandInstance
      );
    }
  );
  securityGroup.action(() => {
    securityGroup.outputHelp();
  });

  const reservedIp = new Command('reserved-ip').description(
    "An instance's reserved public IPs."
  );
  addTirContextOptions(
    reservedIp
      .command('attach <instanceId>')
      .description(
        'Attach an available reserved public IP from this project and location.'
      )
      .requiredOption(
        '--reserved-ip-id <id>',
        'Reserved IP from `e2ectl tir reserved-ip list`.',
        collect
      )
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['reservedIpAttach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.reservedIpAttach(instanceId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    reservedIp
      .command('detach <instanceId>')
      .description(
        'Detach a reserved public IP; it stays reserved and billed. Always asks first.'
      )
      .requiredOption(
        '--reserved-ip-id <id>',
        'Attached reserved IP id.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['reservedIpDetach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.reservedIpDetach(instanceId, options),
        commandInstance
      );
    }
  );
  reservedIp.action(() => {
    reservedIp.outputHelp();
  });

  const publicIp = new Command('public-ip').description(
    "An instance's floating public IP."
  );
  addTirContextOptions(
    publicIp
      .command('detach <instanceId>')
      .description(
        'Give back the floating public IP. The address is lost and cannot be attached again; only a reserved IP can be attached afterwards. Always asks first.'
      )
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['publicIpDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.publicIpDetach(instanceId, options), commandInstance);
    }
  );
  publicIp.action(() => {
    publicIp.outputHelp();
  });

  const dataset = new Command('dataset').description(
    "An instance's mounted datasets, at /datasets/<name>."
  );
  addTirContextOptions(
    dataset
      .command('list <instanceId>')
      .description('List the datasets mounted on an instance.')
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['datasetList']>[1],
      commandInstance: Command
    ) => {
      write(await service.datasetList(instanceId, options), commandInstance);
    }
  );
  addTirContextOptions(
    dataset
      .command('attach <instanceId>')
      .description(
        'Mount datasets at /datasets/<name>. On a running instance this restarts it; the command asks first.'
      )
      .requiredOption(
        '--dataset-id <id>',
        'Dataset id. Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['datasetAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.datasetAttach(instanceId, options), commandInstance);
    }
  );
  addTirContextOptions(
    dataset
      .command('detach <instanceId>')
      .description(
        'Unmount datasets. On a running instance this restarts it. Always asks first.'
      )
      .requiredOption(
        '--dataset-id <id>',
        'Dataset id. Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['datasetDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.datasetDetach(instanceId, options), commandInstance);
    }
  );
  dataset.action(() => {
    dataset.outputHelp();
  });

  const sfs = new Command('sfs').description(
    "An instance's shared file systems."
  );
  addTirContextOptions(
    sfs
      .command('list <instanceId>')
      .description('List the SFS mounted on an instance.')
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['sfsList']>[1],
      commandInstance: Command
    ) => {
      write(await service.sfsList(instanceId, options), commandInstance);
    }
  );
  addTirContextOptions(
    sfs
      .command('attach <instanceId>')
      .description(
        'Mount SFS, one call each. On a running instance this restarts it; the command asks first.'
      )
      .requiredOption(
        '--sfs-id <id[:path]>',
        'SFS id and optional path (default /mnt/sfs). Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['sfsAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.sfsAttach(instanceId, options), commandInstance);
    }
  );
  addTirContextOptions(
    sfs
      .command('detach <instanceId>')
      .description(
        'Unmount SFS. On a running instance this restarts it. Always asks first.'
      )
      .requiredOption('--sfs-id <id>', 'SFS id. Repeat for more.', collect)
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['sfsDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.sfsDetach(instanceId, options), commandInstance);
    }
  );
  sfs.action(() => {
    sfs.outputHelp();
  });

  const pfs = new Command('pfs').description(
    "An instance's parallel file systems (Delhi only)."
  );
  addTirContextOptions(
    pfs
      .command('list <instanceId>')
      .description('List the PFS mounted on an instance.')
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['pfsList']>[1],
      commandInstance: Command
    ) => {
      write(await service.pfsList(instanceId, options), commandInstance);
    }
  );
  addTirContextOptions(
    pfs
      .command('attach <instanceId>')
      .description(
        'Mount PFS, one call each. On a running instance this restarts it; the command asks first.'
      )
      .requiredOption(
        '--pfs-id <id[:path]>',
        'PFS id and optional path (default /mnt/pfs). Repeat for more.',
        collect
      )
      .option('--pfs-read-only', 'Mount the PFS read-only.')
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['pfsAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.pfsAttach(instanceId, options), commandInstance);
    }
  );
  addTirContextOptions(
    pfs
      .command('detach <instanceId>')
      .description(
        'Unmount PFS. On a running instance this restarts it. Always asks first.'
      )
      .requiredOption('--pfs-id <id>', 'PFS id. Repeat for more.', collect)
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['pfsDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.pfsDetach(instanceId, options), commandInstance);
    }
  );
  pfs.action(() => {
    pfs.outputHelp();
  });

  const startupScript = new Command('startup-script').description(
    "An instance's startup scripts, which run at every start."
  );
  addTirContextOptions(
    startupScript
      .command('attach <instanceId>')
      .description(
        'Attach startup scripts. One attached to a running instance runs after its next restart.'
      )
      .requiredOption(
        '--startup-script-id <id>',
        'Startup script id. Repeat for more.',
        collect
      )
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['startupScriptAttach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.startupScriptAttach(instanceId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    startupScript
      .command('detach <instanceId>')
      .description('Detach startup scripts. Always asks first.')
      .requiredOption(
        '--startup-script-id <id>',
        'Startup script id. Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['startupScriptDetach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.startupScriptDetach(instanceId, options),
        commandInstance
      );
    }
  );
  startupScript.action(() => {
    startupScript.outputHelp();
  });

  const alert = new Command('alert').description(
    "An instance's attached alert rules."
  );
  addTirContextOptions(
    alert
      .command('list <instanceId>')
      .description('List the alerts attached to an instance.')
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['alertList']>[1],
      commandInstance: Command
    ) => {
      write(await service.alertList(instanceId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('attach <instanceId>')
      .description('Attach an alert rule; the instance must be running.')
      .requiredOption('--alert-id <id>', 'Alert id. Repeat for more.', collect)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['alertAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.alertAttach(instanceId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('detach <instanceId>')
      .description(
        'Detach alert rules. The CLI finds each attachment id. Always asks first.'
      )
      .requiredOption('--alert-id <id>', 'Alert id. Repeat for more.', collect)
      .option('--force', forceHelp)
  ).action(
    async (
      instanceId: string,
      options: Parameters<TirInstanceService['alertDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.alertDetach(instanceId, options), commandInstance);
    }
  );
  alert.action(() => {
    alert.outputHelp();
  });

  return [
    alert,
    dataset,
    pfs,
    publicIp,
    reservedIp,
    securityGroup,
    sfs,
    sshKey,
    startupScript
  ];
}
