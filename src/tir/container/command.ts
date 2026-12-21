import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { tirNotebookStatusLabel } from '../notebook/index.js';
import { addTirPrivateClusterLaunchOptions } from '../private-cluster/index.js';
import { buildAttachCommands } from './attach-command.js';
import { TirContainerAttachService } from './attach-service.js';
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
  for (const child of buildAttachCommands(
    new TirContainerAttachService(runtime),
    write
  )) {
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
