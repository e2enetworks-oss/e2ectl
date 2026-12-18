import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { tirNotebookStatusLabel } from '../notebook/index.js';
import { addTirPrivateClusterLaunchOptions } from '../private-cluster/index.js';
import { renderTirContainerResult } from './formatter.js';
import {
  CONTAINER_DEFAULT_WAIT_TIMEOUT,
  TirContainerService
} from './service.js';
import type {
  TirContainerCommandResult,
  TirContainerContextOptions,
  TirContainerCreateOptions,
  TirContainerDeleteOptions,
  TirContainerLogOptions,
  TirContainerMetricOptions,
  TirContainerPlanListOptions,
  TirContainerResizeOptions,
  TirContainerStateOptions,
  TirContainerUpdateOptions,
  TirContainerUpgradeOptions,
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
  'What happens at the end of the committed term (default: auto-renew). delete: the container is deleted at the end of the term.';
const PLAN_ID_HELP = `Hourly plan id from \`${formatTirCommand('container plan list')}\`.`;
const CREATE_PLAN_ID_HELP = `${PLAN_ID_HELP} Required unless --private-cluster-id.`;

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function addWaitOptions(command: Command, help = WAIT_HELP): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      CONTAINER_DEFAULT_WAIT_TIMEOUT
    );
}

function addImageOptions(command: Command): Command {
  return command
    .option(
      '--image-version-id <imageVersionId>',
      `Pre-built image version from \`${formatTirCommand('container image list')}\`.`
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
    'How the plan is billed.'
  ).choices(['hourly', 'committed']);
  return command
    .addOption(
      billingDefault === undefined
        ? billingType
        : billingType.default(billingDefault)
    )
    .option(
      '--committed-plan-id <committedPlanId>',
      `Committed plan id (committed[].plan_id) from \`${formatTirCommand('container plan list --json')}\`.`
    )
    .addOption(
      new Option('--post-commit-behavior <behavior>', POST_COMMIT_HELP).choices(
        POST_COMMIT_CHOICES
      )
    );
}

export function buildTirContainerCommand(runtime: CliRuntime): Command {
  const service = new TirContainerService(runtime);
  const command = new Command('container').description(
    'Manage TIR containers: containers on CPU or GPU plans, started from an image, with a persistent workspace.'
  );
  const write = (
    result: TirContainerCommandResult,
    commandInstance: Command
  ) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    writeNotes(runtime, result, json);
    runtime.stdout.write(renderTirContainerResult(result, json));
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir container command'
  );

  const image = new Command('image').description(
    'The images TIR containers start from.'
  );
  addTirContextOptions(
    image
      .command('list')
      .description(
        'List pre-built and base OS images, one row per version, with whether each runs on CPU and GPU plans.'
      )
  ).action(
    async (options: TirContainerContextOptions, commandInstance: Command) => {
      write(await service.listImages(options), commandInstance);
    }
  );
  command.addCommand(image);

  const plan = new Command('plan').description(
    'The plans TIR containers run on.'
  );
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List CPU, GPU and spot plans with their hourly and committed plan ids. Pass --image-version-id to see only the plans that fit an image.'
      )
      .option(
        '--image-version-id <imageVersionId>',
        `Image version id from \`${formatTirCommand('container image list')}\`.`
      )
      .addHelpText(
        'after',
        `\nExamples:\n  ${formatTirCommand('container plan list')}\n  ${formatTirCommand('container plan list --image-version-id <image-version-id> --json')}\nFind <image-version-id> with ${formatTirCommand('container image list')}.\n`
      )
  ).action(
    async (options: TirContainerPlanListOptions, commandInstance: Command) => {
      write(await service.listPlans(options), commandInstance);
    }
  );
  command.addCommand(plan);

  addTirContextOptions(
    command
      .command('list')
      .description('List the containers in the project and location.')
  ).action(
    async (options: TirContainerContextOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <containerId>')
      .description(
        'Show one container, with its app URL, SSH command, and whether it is locked or blocked.'
      )
  ).action(
    async (
      containerId: string,
      options: TirContainerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(containerId, options), commandInstance);
    }
  );

  addTirContextOptions(buildCreateCommand(command)).action(
    async (options: TirContainerCreateOptions, commandInstance: Command) => {
      const json =
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
      write(await service.create(options, json), commandInstance);
    }
  );

  addTirContextOptions(buildUpdateCommand(command)).action(
    async (
      containerId: string,
      options: TirContainerUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(containerId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      addBillingOptions(
        command
          .command('upgrade <containerId>')
          .description(
            'Change the plan of a stopped hourly container; it then starts on the new plan. Always asks first. Use update to convert to committed on the same plan.'
          )
          .requiredOption('--plan-id <planId>', PLAN_ID_HELP),
        'hourly'
      ).option('--force', 'Skip the confirmation prompt.')
    )
  ).action(
    async (
      containerId: string,
      options: TirContainerUpgradeOptions,
      commandInstance: Command
    ) => {
      const json =
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
      write(await service.upgrade(containerId, options, json), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('resize <containerId>')
      .description(
        "Grow the workspace disk while the container runs. It never shrinks, and storage above the plan's included size is billed per GB."
      )
      .requiredOption(
        '--disk <GB>',
        'New size in GB, above the current one and up to the account limit.'
      )
  ).action(
    async (
      containerId: string,
      options: TirContainerResizeOptions,
      commandInstance: Command
    ) => {
      write(await service.resize(containerId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('start <containerId>')
        .description('Start a stopped container.')
    )
  ).action(
    async (
      containerId: string,
      options: TirContainerStateOptions,
      commandInstance: Command
    ) => {
      write(await service.start(containerId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('stop <containerId>')
        .description(
          'Stop an hourly container; the workspace is kept. Asks first only when local NVMe storage would be erased.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      'Wait until the container is stopped.'
    )
  ).action(
    async (
      containerId: string,
      options: TirContainerStateOptions,
      commandInstance: Command
    ) => {
      write(await service.stop(containerId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('restart <containerId>')
        .description('Restart the container; startup scripts run again.')
    )
  ).action(
    async (
      containerId: string,
      options: TirContainerStateOptions,
      commandInstance: Command
    ) => {
      write(await service.restart(containerId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <containerId>')
      .description(
        'Delete a container and its workspace. Returns when the record is gone. Always asks first.'
      )
      .option(
        '--reserve-public-ip',
        'Keep the public IP as a reserved IP (needs permission to reserve IPs).'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      containerId: string,
      options: TirContainerDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(containerId, options), commandInstance);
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
  result: TirContainerCommandResult,
  commandInstance: Command
) => void;

function buildCreateCommand(command: Command): Command {
  const create = command
    .command('create')
    .description(
      'Launch a container from an image on a plan, or on a private cluster with --private-cluster-id. With --billing-type committed it asks first, naming the upfront charge.'
    )
    .requiredOption(
      '--name <name>',
      'Name: starts with a letter, ends with a letter or digit; letters, digits, - and _; up to 50.'
    )
    .option('--plan-id <planId>', CREATE_PLAN_ID_HELP);
  addImageOptions(create);
  addBillingOptions(create, 'hourly');
  addTirPrivateClusterLaunchOptions(create);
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
      `\nExamples:\n  ${formatTirCommand('container create --name train-1 --image-version-id <image-version-id> --plan-id <plan-id> --ssh-key-id <ssh-key-id> --wait')}\n  ${formatTirCommand('container create --name train-2 --image-version-id <image-version-id> --private-cluster-id <private-cluster-id> --cpu 16 --memory 64 --gpu 1')}\nFind <image-version-id> with ${formatTirCommand('container image list')}, <plan-id> with ${formatTirCommand('container plan list')}, <private-cluster-id> with ${formatTirCommand('private-cluster list')} and <ssh-key-id> with ${formatTirCommand('ssh-key list')}.\n`
    );
  return addWaitOptions(create);
}

function buildUpdateCommand(command: Command): Command {
  const update = command
    .command('update <containerId>')
    .description(
      'Change one thing: --name, --add-on, --post-commit-behavior (committed container), convert to committed (--billing-type committed --committed-plan-id), or the image (restarts a running container).'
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
  service: TirContainerService,
  write: Write
): Command {
  const log = new Command('log').description("A container's output.");
  addTirContextOptions(
    log
      .command('list <containerId>')
      .description('Show container output of a running container.')
      .option('--lines <n>', 'Last n lines (default: 1000).')
      .option(
        '--seconds <n>',
        'Output of the last n seconds, instead of --lines.'
      )
  ).action(
    async (
      containerId: string,
      options: TirContainerLogOptions,
      commandInstance: Command
    ) => {
      write(await service.logs(containerId, options), commandInstance);
    }
  );
  return log;
}

function buildEventAndMetricCommands(
  service: TirContainerService,
  write: Write
): Command[] {
  const event = new Command('event').description("A container's events.");
  addTirContextOptions(
    event
      .command('list <containerId>')
      .description(
        'Show recent container events: scheduling, image pulls, restarts. Start here when a container stays waiting.'
      )
  ).action(
    async (
      containerId: string,
      options: TirContainerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.events(containerId, options), commandInstance);
    }
  );

  const metric = new Command('metric').description(
    "A container's resource use."
  );
  addTirContextOptions(
    metric
      .command('list <containerId>')
      .description(
        'Show CPU, memory, workspace and GPU figures of a running container, now or averaged over --interval.'
      )
      .addOption(
        new Option(
          '--interval <interval>',
          'Average over this period.'
        ).choices(['5m', '1h', '1d', '7d', '30d'])
      )
  ).action(
    async (
      containerId: string,
      options: TirContainerMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.metrics(containerId, options), commandInstance);
    }
  );
  return [event, metric];
}

function buildSavedImageCommand(
  service: TirContainerService,
  write: Write
): Command {
  const saved = new Command('saved-image').description(
    'Save a container as an image in a registry of the project, and restore it.'
  );
  saved.helpCommand('help [command]', 'Show help for a saved-image command');

  addTirContextOptions(
    saved
      .command('list <containerId>')
      .description('List the images saved from a container.')
  ).action(
    async (
      containerId: string,
      options: TirContainerContextOptions,
      commandInstance: Command
    ) => {
      write(
        await service.listSavedImages(containerId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    addWaitOptions(
      saved
        .command('create <containerId>')
        .description(
          'Save a running container as an image in a project registry. The container stays up.'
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
      containerId: string,
      options: TirSavedImageCreateOptions,
      commandInstance: Command
    ) => {
      write(
        await service.createSavedImage(containerId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    addWaitOptions(
      saved
        .command('restore <containerId> <savedImageId>')
        .description(
          'Put an image saved from this container back on it; a running container restarts. To use it on another container, run create or update with --registry-id and --registry-image.'
        )
        .option('--force', 'Skip the confirmation prompt.')
    )
  ).action(
    async (
      containerId: string,
      savedImageId: string,
      options: TirSavedImageRestoreOptions,
      commandInstance: Command
    ) => {
      write(
        await service.restoreSavedImage(containerId, savedImageId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    saved
      .command('delete <containerId> <savedImageId>')
      .description(
        'Delete a saved image, from the registry too. Needs the registry delete role. Always asks first.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      containerId: string,
      savedImageId: string,
      options: TirSavedImageDeleteOptions,
      commandInstance: Command
    ) => {
      write(
        await service.deleteSavedImage(containerId, savedImageId, options),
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
  result: TirContainerCommandResult,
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
      `Container ${result.container_id} ${state}; nothing changed.\n`
    );
  }
}

function buildAttachCommands(
  service: TirContainerService,
  write: Write
): Command[] {
  const forceHelp = 'Skip the confirmation prompt.';
  const sshKey = new Command('ssh-key').description(
    "A container's TIR SSH keys."
  );
  addTirContextOptions(
    sshKey
      .command('attach <containerId>')
      .description(
        'Add your TIR SSH keys. Works while the container is running or stopped.'
      )
      .requiredOption(
        '--ssh-key-id <id>',
        'SSH key id. Repeat for more.',
        collect
      )
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['sshKeyAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.sshKeyAttach(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    sshKey
      .command('detach <containerId>')
      .description(
        'Remove SSH keys, or every key with --all. Always asks first.'
      )
      .option('--ssh-key-id <id>', 'SSH key id. Repeat for more.', collect)
      .option('--all', 'Remove every SSH key on the container.')
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['sshKeyDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.sshKeyDetach(containerId, options), commandInstance);
    }
  );
  sshKey.action(() => {
    sshKey.outputHelp();
  });

  const securityGroup = new Command('security-group').description(
    "A container's security groups; their inbound rules are its open ports."
  );
  addTirContextOptions(
    securityGroup
      .command('list <containerId>')
      .description('List the security groups attached to a container.')
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['securityGroupList']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupList(containerId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    securityGroup
      .command('attach <containerId>')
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
      containerId: string,
      options: Parameters<TirContainerService['securityGroupAttach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupAttach(containerId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    securityGroup
      .command('detach <containerId>')
      .description('Detach security groups, one call each. Always asks first.')
      .requiredOption(
        '--security-group-id <id>',
        'Security group id. Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['securityGroupDetach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupDetach(containerId, options),
        commandInstance
      );
    }
  );
  securityGroup.action(() => {
    securityGroup.outputHelp();
  });

  const reservedIp = new Command('reserved-ip').description(
    "A container's reserved public IPs."
  );
  addTirContextOptions(
    reservedIp
      .command('attach <containerId>')
      .description(
        'Attach an available reserved public IP from this project and location.'
      )
      .requiredOption(
        '--reserved-ip-id <id>',
        'Reserved IP from `e2ectl tir reserved-ip list`.'
      )
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['reservedIpAttach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.reservedIpAttach(containerId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    reservedIp
      .command('detach <containerId>')
      .description(
        'Detach a reserved public IP; it stays reserved and billed. Always asks first.'
      )
      .requiredOption('--reserved-ip-id <id>', 'Attached reserved IP id.')
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['reservedIpDetach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.reservedIpDetach(containerId, options),
        commandInstance
      );
    }
  );
  reservedIp.action(() => {
    reservedIp.outputHelp();
  });

  const vpcIp = new Command('vpc-ip').description(
    "A container's VPC IP, which connects it to one of your MyAccount VPCs."
  );
  addTirContextOptions(
    addWaitOptions(
      vpcIp
        .command('attach <containerId>')
        .description(
          'Attach a VPC IP; one per container. The connection is made in the background.'
        )
        .requiredOption(
          '--vpc-ip-id <id>',
          `VPC IP id from \`${formatTirCommand('vpc-ip list')}\`.`
        ),
      'Wait until the VPC IP is connected.'
    )
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['vpcIpAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.vpcIpAttach(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    vpcIp
      .command('detach <containerId>')
      .description(
        'Detach the VPC IP; the container loses its VPC connection and the IP stays reserved. Always asks first.'
      )
      .requiredOption('--vpc-ip-id <id>', 'Attached VPC IP id.')
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['vpcIpDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.vpcIpDetach(containerId, options), commandInstance);
    }
  );
  vpcIp.action(() => {
    vpcIp.outputHelp();
  });

  const publicIp = new Command('public-ip').description(
    "A container's floating public IP."
  );
  addTirContextOptions(
    publicIp
      .command('detach <containerId>')
      .description(
        'Give back the floating public IP. The address is lost and cannot be attached again; only a reserved IP can be attached afterwards. Always asks first.'
      )
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['publicIpDetach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.publicIpDetach(containerId, options),
        commandInstance
      );
    }
  );
  publicIp.action(() => {
    publicIp.outputHelp();
  });

  const dataset = new Command('dataset').description(
    "A container's mounted datasets, at /datasets/<name>."
  );
  addTirContextOptions(
    dataset
      .command('list <containerId>')
      .description('List the datasets mounted on a container.')
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['datasetList']>[1],
      commandInstance: Command
    ) => {
      write(await service.datasetList(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    dataset
      .command('attach <containerId>')
      .description(
        'Mount datasets at /datasets/<name>. On a running container this restarts it; the command asks first.'
      )
      .requiredOption(
        '--dataset-id <id>',
        'Dataset id. Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['datasetAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.datasetAttach(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    dataset
      .command('detach <containerId>')
      .description(
        'Unmount datasets. On a running container this restarts it. Always asks first.'
      )
      .requiredOption(
        '--dataset-id <id>',
        'Dataset id. Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['datasetDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.datasetDetach(containerId, options), commandInstance);
    }
  );
  dataset.action(() => {
    dataset.outputHelp();
  });

  const sfs = new Command('sfs').description(
    "A container's shared file systems."
  );
  addTirContextOptions(
    sfs
      .command('list <containerId>')
      .description('List the SFS mounted on a container.')
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['sfsList']>[1],
      commandInstance: Command
    ) => {
      write(await service.sfsList(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    sfs
      .command('attach <containerId>')
      .description(
        'Mount SFS, one call each. On a running container this restarts it; the command asks first.'
      )
      .requiredOption(
        '--sfs-id <id[:path]>',
        'SFS id and optional path (default /mnt/sfs). Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['sfsAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.sfsAttach(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    sfs
      .command('detach <containerId>')
      .description(
        'Unmount SFS. On a running container this restarts it. Always asks first.'
      )
      .requiredOption('--sfs-id <id>', 'SFS id. Repeat for more.', collect)
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['sfsDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.sfsDetach(containerId, options), commandInstance);
    }
  );
  sfs.action(() => {
    sfs.outputHelp();
  });

  const pfs = new Command('pfs').description(
    "A container's parallel file systems (Delhi only)."
  );
  addTirContextOptions(
    pfs
      .command('list <containerId>')
      .description('List the PFS mounted on a container.')
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['pfsList']>[1],
      commandInstance: Command
    ) => {
      write(await service.pfsList(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    pfs
      .command('attach <containerId>')
      .description(
        'Mount PFS, one call each. On a running container this restarts it; the command asks first.'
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
      containerId: string,
      options: Parameters<TirContainerService['pfsAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.pfsAttach(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    pfs
      .command('detach <containerId>')
      .description(
        'Unmount PFS. On a running container this restarts it. Always asks first.'
      )
      .requiredOption('--pfs-id <id>', 'PFS id. Repeat for more.', collect)
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['pfsDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.pfsDetach(containerId, options), commandInstance);
    }
  );
  pfs.action(() => {
    pfs.outputHelp();
  });

  const startupScript = new Command('startup-script').description(
    "A container's startup scripts, which run at every start."
  );
  addTirContextOptions(
    startupScript
      .command('attach <containerId>')
      .description(
        'Attach startup scripts. One attached to a running container runs after its next restart.'
      )
      .requiredOption(
        '--startup-script-id <id>',
        'Startup script id. Repeat for more.',
        collect
      )
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['startupScriptAttach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.startupScriptAttach(containerId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    startupScript
      .command('detach <containerId>')
      .description('Detach startup scripts. Always asks first.')
      .requiredOption(
        '--startup-script-id <id>',
        'Startup script id. Repeat for more.',
        collect
      )
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['startupScriptDetach']>[1],
      commandInstance: Command
    ) => {
      write(
        await service.startupScriptDetach(containerId, options),
        commandInstance
      );
    }
  );
  startupScript.action(() => {
    startupScript.outputHelp();
  });

  const alert = new Command('alert').description(
    "A container's attached alert rules."
  );
  addTirContextOptions(
    alert
      .command('list <containerId>')
      .description('List the alerts attached to a container.')
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['alertList']>[1],
      commandInstance: Command
    ) => {
      write(await service.alertList(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('attach <containerId>')
      .description('Attach an alert rule; the container must be running.')
      .requiredOption(
        '--alert-id <id>',
        `Alert id from \`${formatTirCommand('alert list --resource-type container')}\`. Repeat for more.`,
        collect
      )
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['alertAttach']>[1],
      commandInstance: Command
    ) => {
      write(await service.alertAttach(containerId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('detach <containerId>')
      .description(
        'Detach alert rules. The CLI finds each attachment id. Always asks first.'
      )
      .requiredOption('--alert-id <id>', 'Alert id. Repeat for more.', collect)
      .option('--force', forceHelp)
  ).action(
    async (
      containerId: string,
      options: Parameters<TirContainerService['alertDetach']>[1],
      commandInstance: Command
    ) => {
      write(await service.alertDetach(containerId, options), commandInstance);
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
    startupScript,
    vpcIp
  ];
}
