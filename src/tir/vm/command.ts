import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { tirNotebookStatusLabel } from '../notebook/index.js';
import { addTirPrivateClusterLaunchOptions } from '../private-cluster/index.js';
import { buildTirVmSnapshotCommand } from '../vm-snapshot/index.js';
import { renderTirVmResult } from './formatter.js';
import { TirVmService } from './service.js';
import type {
  TirVmAlertOptions,
  TirVmCommandResult,
  TirVmContextOptions,
  TirVmCreateOptions,
  TirVmDatasetOptions,
  TirVmDeleteOptions,
  TirVmListOptions,
  TirVmMountOptions,
  TirVmPlanListOptions,
  TirVmReservedIpOptions,
  TirVmResizeOptions,
  TirVmSecurityGroupOptions,
  TirVmSshKeyOptions,
  TirVmStartupScriptOptions,
  TirVmStateOptions,
  TirVmUpdateOptions,
  TirVmUpgradeOptions,
  TirVmVpcChangeOptions
} from './types.js';
import {
  VM_DEFAULT_WAIT_TIMEOUT,
  VM_DELETE_WAIT_TIMEOUT,
  VM_STOP_WAIT_TIMEOUT,
  VM_VPC_WAIT_TIMEOUT
} from './wait.js';

interface GlobalOptions {
  json?: boolean;
}

const WAIT_HELP = 'Wait until the VM is running (status ready).';
const POST_COMMIT_CHOICES = ['auto-renew', 'hourly', 'delete'];
const POST_COMMIT_HELP =
  'What happens at the end of the committed term (default: auto-renew). delete: the VM is deleted at the end of the term.';
const PLAN_ID_HELP = `Hourly plan id from \`${formatTirCommand('vm plan list')}\`.`;

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function addWaitOptions(
  command: Command,
  defaultTimeout = VM_DEFAULT_WAIT_TIMEOUT,
  help = WAIT_HELP
): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      defaultTimeout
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
      `Committed plan id (committed[].plan_id) from \`${formatTirCommand('vm plan list --json')}\`.`
    )
    .addOption(
      new Option('--post-commit-behavior <behavior>', POST_COMMIT_HELP).choices(
        POST_COMMIT_CHOICES
      )
    );
}

export function buildTirVmCommand(runtime: CliRuntime): Command {
  const service = new TirVmService(runtime);
  const command = new Command('vm').description(
    'Manage TIR virtual machines: a full OS with root SSH on a CPU or GPU plan, on a private network.'
  );
  const write = (
    result: TirVmCommandResult,
    commandInstance: Command
  ): void => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    writeNotes(runtime, result, json);
    runtime.stdout.write(renderTirVmResult(result, json));
  };

  command.helpCommand('help [command]', 'Show help for a tir vm command');

  const image = new Command('image').description('The images VMs start from.');
  addTirContextOptions(
    image
      .command('list')
      .description(
        'List VM OS images, one row per version, with whether each runs on CPU and GPU plans.'
      )
  ).action(async (options: TirVmContextOptions, commandInstance: Command) => {
    write(await service.listImages(options), commandInstance);
  });
  command.addCommand(image);

  const plan = new Command('plan').description('The plans VMs run on.');
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List VM plans with their hourly and committed plan ids. Pass --image-version-id to see only the plans that fit an image.'
      )
      .option(
        '--image-version-id <imageVersionId>',
        `Image version id from \`${formatTirCommand('vm image list')}\`.`
      )
  ).action(async (options: TirVmPlanListOptions, commandInstance: Command) => {
    write(await service.listPlans(options), commandInstance);
  });
  command.addCommand(plan);

  addTirContextOptions(
    command
      .command('list')
      .description('List the VMs in the project and location.')
      .option(
        '--status <status>',
        'Only these statuses, comma-separated. Use the JSON status words, such as ready,stopped.'
      )
  ).action(async (options: TirVmListOptions, commandInstance: Command) => {
    write(await service.list(options), commandInstance);
  });

  addTirContextOptions(
    command
      .command('get <vmId>')
      .description(
        'Show one VM: plan, image, IPs, SSH command and launch progress.'
      )
  ).action(
    async (
      vmId: string,
      options: TirVmContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(buildCreateCommand(command)).action(
    async (options: TirVmCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(buildUpdateCommand(command)).action(
    async (
      vmId: string,
      options: TirVmUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      addBillingOptions(
        command
          .command('upgrade <vmId>')
          .description(
            'Change the plan of a stopped hourly VM; it then starts on the new plan. Always asks first. Use update to convert to committed on the same plan.'
          )
          .requiredOption('--plan-id <planId>', PLAN_ID_HELP),
        'hourly'
      ).option('--force', 'Skip the confirmation prompt.')
    )
  ).action(
    async (
      vmId: string,
      options: TirVmUpgradeOptions,
      commandInstance: Command
    ) => {
      write(await service.upgrade(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('resize <vmId>')
      .description(
        "Grow the VM disk; it never shrinks, and storage above the plan's included size is billed per GB. Then grow the partition inside the guest."
      )
      .requiredOption(
        '--disk <GB>',
        'New size in GB, above the current one and at most 2000.'
      )
  ).action(
    async (
      vmId: string,
      options: TirVmResizeOptions,
      commandInstance: Command
    ) => {
      write(await service.resize(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command.command('start <vmId>').description('Start a stopped VM.')
    )
  ).action(
    async (
      vmId: string,
      options: TirVmStateOptions,
      commandInstance: Command
    ) => {
      write(await service.start(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('stop <vmId>')
        .description(
          'Stop an hourly VM. Compute billing stops; the disk is kept. Asks first only when local NVMe storage would be erased.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      VM_STOP_WAIT_TIMEOUT,
      'Wait until the VM is stopped.'
    )
  ).action(
    async (
      vmId: string,
      options: TirVmStateOptions,
      commandInstance: Command
    ) => {
      write(await service.stop(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command.command('restart <vmId>').description('Restart a running VM.')
    )
  ).action(
    async (
      vmId: string,
      options: TirVmStateOptions,
      commandInstance: Command
    ) => {
      write(await service.restart(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('relaunch <vmId>')
        .description('Retry a launch that failed or is stuck.')
    )
  ).action(
    async (
      vmId: string,
      options: TirVmStateOptions,
      commandInstance: Command
    ) => {
      write(await service.relaunch(vmId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('delete <vmId>')
        .description(
          `Delete a VM and its disk. Always asks first. Its snapshots are kept and still billed; delete them with \`${formatTirCommand('vm snapshot delete')}\`.`
        )
        .option(
          '--reserve-public-ip',
          'Keep the public IP as a reserved IP (needs permission to reserve IPs).'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      VM_DELETE_WAIT_TIMEOUT,
      'Wait until the VM is gone.'
    )
  ).action(
    async (
      vmId: string,
      options: TirVmDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(vmId, options), commandInstance);
    }
  );

  command.addCommand(buildSshKeyCommands(service, write));
  command.addCommand(buildSecurityGroupCommands(service, write));
  command.addCommand(buildVpcCommands(service, write));
  command.addCommand(buildReservedIpCommands(service, write));
  command.addCommand(buildPublicIpCommand(service, write));
  command.addCommand(
    buildStorageCommand(service, write, 'dataset', 'datasets')
  );
  command.addCommand(buildStorageCommand(service, write, 'sfs', 'SFS'));
  command.addCommand(
    buildStorageCommand(service, write, 'pfs', 'PFS (Delhi only)')
  );
  command.addCommand(buildAlertCommand(service, write));
  command.addCommand(buildStartupScriptCommand(service, write));
  command.addCommand(buildTirVmSnapshotCommand(runtime));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

type Write = (result: TirVmCommandResult, commandInstance: Command) => void;

function buildCreateCommand(command: Command): Command {
  const create = command
    .command('create')
    .description(
      'Launch one VM, or up to 10 with --count, from a VM image or a snapshot on a plan, or on a private cluster with --private-cluster-id. Asks first on a committed plan.'
    )
    .requiredOption(
      '--name <name>',
      'Name: starts with a letter, ends with a letter or digit; letters, digits, - and _; up to 50.'
    )
    .option(
      '--image-version-id <imageVersionId>',
      `Image version from \`${formatTirCommand('vm image list')}\`. Optional with --snapshot-id, which sets it.`
    )
    .option(
      '--snapshot-id <snapshotId>',
      `Ready snapshot from \`${formatTirCommand('vm snapshot list')}\` to clone the disk from; its VM may be deleted. The disk defaults to at least the snapshot's size.`
    )
    .option(
      '--plan-id <planId>',
      `${PLAN_ID_HELP} Required unless --private-cluster-id.`
    )
    .option(
      '--ssh-key-id <sshKeyId>',
      `Your SSH key from \`${formatTirCommand('ssh-key list')}\`. Repeat for more.`,
      collect
    )
    .option(
      '--security-group-id <securityGroupId>',
      "Security group; the default is the project's SSH group."
    )
    .option(
      '--reserved-ip-id <reservedIpId>',
      'Available reserved IP to use as the public IP.'
    )
    .option(
      '--vpc-id <vpcId>',
      `VPC to join at boot, from \`${formatTirCommand('vpc list')}\`. The default is the project's private network.`
    )
    .option(
      '--dataset-id <datasetId>',
      'Block disk dataset to attach at boot. Repeat for more.',
      collect
    )
    .option(
      '--startup-script-id <startupScriptId>',
      'Startup script to run at every start. Repeat for more.',
      collect
    )
    .option('--count <n>', 'Number of VMs to launch, 1 to 10 (default: 1).')
    .option('--force', 'Skip the confirmation prompt.')
    .addHelpText(
      'after',
      `\nExamples:\n  ${formatTirCommand('vm create --name web-1 --image-version-id <image-version-id> --plan-id <plan-id> --ssh-key-id <ssh-key-id> --wait')}\n  ${formatTirCommand('vm create --name web-2 --snapshot-id <snapshot-id> --plan-id <plan-id> --ssh-key-id <ssh-key-id> --wait')}\n  ${formatTirCommand('vm create --name gpu-1 --image-version-id <image-version-id> --private-cluster-id <private-cluster-id> --cpu 26 --memory 250 --gpu 1 --ssh-key-id <ssh-key-id>')}\nFind <image-version-id> with ${formatTirCommand('vm image list')}, <plan-id> with ${formatTirCommand('vm plan list')}, <private-cluster-id> with ${formatTirCommand('private-cluster list')}, <ssh-key-id> with ${formatTirCommand('ssh-key list')} and <snapshot-id> with ${formatTirCommand('vm snapshot list')}.\n`
    );
  addBillingOptions(create, 'hourly');
  addTirPrivateClusterLaunchOptions(create);
  create.option(
    '--disk <GB>',
    'Disk size in GB, 30 to 2000 (default: the size the plan includes, 200 with whole GPUs, else 30).'
  );
  return addWaitOptions(create);
}

function buildUpdateCommand(command: Command): Command {
  const update = command
    .command('update <vmId>')
    .description(
      'Change one thing: --name, convert to committed (--billing-type committed --committed-plan-id), or --post-commit-behavior (committed VM).'
    )
    .option('--name <name>', 'New name.')
    .option('--force', 'Skip the confirmation prompt.');
  addBillingOptions(update);
  return addWaitOptions(update);
}

function buildSshKeyCommands(service: TirVmService, write: Write): Command {
  const sshKey = new Command('ssh-key').description(
    'Add or remove SSH keys on a VM.'
  );
  addTirContextOptions(
    sshKey
      .command('attach <vmId>')
      .description('Authorise your saved SSH keys on the VM.')
      .requiredOption(
        '--ssh-key-id <sshKeyId>',
        `SSH key from \`${formatTirCommand('ssh-key list')}\`. Repeat for more.`,
        collect
      )
  ).action(
    async (vmId: string, options: TirVmSshKeyOptions, context: Command) => {
      write(await service.sshKeyAttach(vmId, options), context);
    }
  );
  addTirContextOptions(
    sshKey
      .command('detach <vmId>')
      .description('Remove SSH keys from the VM. Asks first.')
      .requiredOption(
        '--ssh-key-id <sshKeyId>',
        'SSH key id. Repeat for more.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (vmId: string, options: TirVmSshKeyOptions, context: Command) => {
      write(await service.sshKeyDetach(vmId, options), context);
    }
  );
  return sshKey;
}

function buildSecurityGroupCommands(
  service: TirVmService,
  write: Write
): Command {
  const group = new Command('security-group').description(
    'The security groups attached to a VM.'
  );
  addTirContextOptions(
    group
      .command('list <vmId>')
      .description('List the security groups attached to the VM.')
  ).action(
    async (vmId: string, options: TirVmContextOptions, context: Command) => {
      write(await service.securityGroupList(vmId, options), context);
    }
  );
  addTirContextOptions(
    group
      .command('attach <vmId>')
      .description('Attach security groups (1 to 5 ids per call).')
      .requiredOption(
        '--security-group-id <securityGroupId>',
        `Security group from \`${formatTirCommand('security-group list')}\`. Repeat for more.`,
        collect
      )
  ).action(
    async (
      vmId: string,
      options: TirVmSecurityGroupOptions,
      context: Command
    ) => {
      write(await service.securityGroupAttach(vmId, options), context);
    }
  );
  addTirContextOptions(
    group
      .command('detach <vmId>')
      .description('Detach security groups, one call each. Asks first.')
      .requiredOption(
        '--security-group-id <securityGroupId>',
        'Security group id. Repeat for more.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      vmId: string,
      options: TirVmSecurityGroupOptions,
      context: Command
    ) => {
      write(await service.securityGroupDetach(vmId, options), context);
    }
  );
  return group;
}

function buildVpcCommands(service: TirVmService, write: Write): Command {
  const vpc = new Command('vpc').description(
    'Put a VM on a TIR VPC, or take it off.'
  );
  addTirContextOptions(
    addWaitOptions(
      vpc
        .command('attach <vmId>')
        .description(
          'Join a VPC or move the VM from another. A running VM restarts.'
        )
        .requiredOption(
          '--vpc-id <vpcId>',
          `VPC from \`${formatTirCommand('vpc list')}\`.`
        )
        .option('--force', 'Skip the confirmation prompt.'),
      VM_VPC_WAIT_TIMEOUT,
      'Wait until the VM is back on the VPC.'
    )
  ).action(
    async (vmId: string, options: TirVmVpcChangeOptions, context: Command) => {
      write(await service.vpcAttach(vmId, options), context);
    }
  );
  addTirContextOptions(
    addWaitOptions(
      vpc
        .command('detach <vmId>')
        .description(
          "Leave a VPC; the VM returns to the project's private network. Asks first."
        )
        .requiredOption('--vpc-id <vpcId>', 'VPC the VM is on.')
        .option('--force', 'Skip the confirmation prompt.'),
      VM_VPC_WAIT_TIMEOUT,
      'Wait until the VM is back on the project private network.'
    )
  ).action(
    async (vmId: string, options: TirVmVpcChangeOptions, context: Command) => {
      write(await service.vpcDetach(vmId, options), context);
    }
  );
  return vpc;
}

function buildReservedIpCommands(service: TirVmService, write: Write): Command {
  const reserved = new Command('reserved-ip').description(
    'Attach or detach a reserved IP on a VM.'
  );
  addTirContextOptions(
    reserved
      .command('attach <vmId>')
      .description('Attach a free reserved IP from this location.')
      .requiredOption(
        '--reserved-ip-id <reservedIpId>',
        `Available IP from \`${formatTirCommand('reserved-ip list')}\`.`
      )
  ).action(
    async (vmId: string, options: TirVmReservedIpOptions, context: Command) => {
      write(await service.reservedIpAttach(vmId, options), context);
    }
  );
  addTirContextOptions(
    reserved
      .command('detach <vmId>')
      .description('Detach a reserved IP. Asks first.')
      .requiredOption('--reserved-ip-id <reservedIpId>', 'Reserved IP id.')
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (vmId: string, options: TirVmReservedIpOptions, context: Command) => {
      write(await service.reservedIpDetach(vmId, options), context);
    }
  );
  return reserved;
}

function buildPublicIpCommand(service: TirVmService, write: Write): Command {
  const publicIp = new Command('public-ip').description("A VM's public IP.");
  addTirContextOptions(
    publicIp
      .command('detach <vmId>')
      .description("Release the VM's own (non-reserved) public IP. Asks first.")
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      vmId: string,
      options: TirVmContextOptions & { force?: boolean },
      context: Command
    ) => {
      write(await service.publicIpDetach(vmId, options), context);
    }
  );
  return publicIp;
}

function buildStorageCommand(
  service: TirVmService,
  write: Write,
  side: 'dataset' | 'pfs' | 'sfs',
  label: string
): Command {
  const group = new Command(side).description(`${label} attached to a VM.`);
  const flag = `--${side}-id`;
  addTirContextOptions(
    group.command('list <vmId>').description(`List the ${label} of a VM.`)
  ).action(
    async (vmId: string, options: TirVmContextOptions, context: Command) => {
      write(await service[`${side}List`](vmId, options), context);
    }
  );
  const attach = group
    .command('attach <vmId>')
    .description(`Attach ${label}. A running VM asks before a restart.`)
    .option('--force', 'Skip the confirmation prompt.');
  const detach = group
    .command('detach <vmId>')
    .description(`Detach ${label}. Asks first.`)
    .option('--force', 'Skip the confirmation prompt.');
  if (side === 'dataset') {
    attach.requiredOption(
      `${flag} <id>`,
      'Dataset id. Repeat for more.',
      collect
    );
    detach.requiredOption(
      `${flag} <id>`,
      'Dataset id. Repeat for more.',
      collect
    );
  } else {
    attach.requiredOption(`${flag} <id>`, 'Id or id:path, like 77:/mnt/data.');
    detach.requiredOption(`${flag} <id>`, 'Id or id:path, like 77:/mnt/data.');
  }

  addTirContextOptions(attach).action(
    async (
      vmId: string,
      options: TirVmDatasetOptions & TirVmMountOptions,
      context: Command
    ) => {
      write(await attachStorage(service, side, vmId, options), context);
    }
  );
  addTirContextOptions(detach).action(
    async (
      vmId: string,
      options: TirVmDatasetOptions & TirVmMountOptions,
      context: Command
    ) => {
      write(await detachStorage(service, side, vmId, options), context);
    }
  );
  return group;
}

async function attachStorage(
  service: TirVmService,
  side: 'dataset' | 'pfs' | 'sfs',
  vmId: string,
  options: TirVmDatasetOptions & TirVmMountOptions
): Promise<TirVmCommandResult> {
  switch (side) {
    case 'dataset':
      return await service.datasetAttach(vmId, {
        ...options,
        datasetId: options.datasetId ?? []
      });
    case 'sfs':
      return await service.sfsAttach(vmId, options);
    case 'pfs':
      return await service.pfsAttach(vmId, options);
  }
}

async function detachStorage(
  service: TirVmService,
  side: 'dataset' | 'pfs' | 'sfs',
  vmId: string,
  options: TirVmDatasetOptions & TirVmMountOptions
): Promise<TirVmCommandResult> {
  switch (side) {
    case 'dataset':
      return await service.datasetDetach(vmId, {
        ...options,
        datasetId: options.datasetId ?? []
      });
    case 'sfs':
      return await service.sfsDetach(vmId, options);
    case 'pfs':
      return await service.pfsDetach(vmId, options);
  }
}

function buildAlertCommand(service: TirVmService, write: Write): Command {
  const alert = new Command('alert').description('Alerts attached to a VM.');
  addTirContextOptions(
    alert.command('list <vmId>').description('List the alerts of a VM.')
  ).action(
    async (vmId: string, options: TirVmContextOptions, context: Command) => {
      write(await service.alertList(vmId, options), context);
    }
  );
  addTirContextOptions(
    alert
      .command('attach <vmId>')
      .description('Attach alert rules to a running VM.')
      .requiredOption(
        '--alert-id <alertId>',
        `Alert id from \`${formatTirCommand('alert list --resource-type vm')}\`. Repeat for more.`,
        collect
      )
  ).action(
    async (vmId: string, options: TirVmAlertOptions, context: Command) => {
      write(await service.alertAttach(vmId, options), context);
    }
  );
  addTirContextOptions(
    alert
      .command('detach <vmId>')
      .description('Detach alert rules from the VM. Asks first.')
      .requiredOption(
        '--alert-id <alertId>',
        'Alert id. Repeat for more.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (vmId: string, options: TirVmAlertOptions, context: Command) => {
      write(await service.alertDetach(vmId, options), context);
    }
  );
  return alert;
}

function buildStartupScriptCommand(
  service: TirVmService,
  write: Write
): Command {
  const script = new Command('startup-script').description(
    "A VM's startup scripts, which run when it starts."
  );
  addTirContextOptions(
    script
      .command('attach <vmId>')
      .description(
        'Attach startup scripts. One attached to a running VM runs at its next start or restart.'
      )
      .requiredOption(
        '--startup-script-id <startupScriptId>',
        `Startup script from \`${formatTirCommand('startup-script list')}\`. Repeat for more.`,
        collect
      )
  ).action(
    async (
      vmId: string,
      options: TirVmStartupScriptOptions,
      context: Command
    ) => {
      write(await service.startupScriptAttach(vmId, options), context);
    }
  );
  addTirContextOptions(
    script
      .command('detach <vmId>')
      .description('Detach startup scripts from the VM. Asks first.')
      .requiredOption(
        '--startup-script-id <startupScriptId>',
        'Startup script id. Repeat for more.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      vmId: string,
      options: TirVmStartupScriptOptions,
      context: Command
    ) => {
      write(await service.startupScriptDetach(vmId, options), context);
    }
  );
  return script;
}

// Notes for people on stderr: warnings (--json carries them in the
// document), and what an idempotent command left alone.
function writeNotes(
  runtime: CliRuntime,
  result: TirVmCommandResult,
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
    runtime.stderr.write(`VM ${result.vm_id} ${state}; nothing changed.\n`);
  }
}
