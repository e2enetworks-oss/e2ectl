import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { TirAutoscaleGroupAccessService } from './access-service.js';
import {
  AUTOSCALE_GROUP_CREATE_WAIT_TIMEOUT,
  AUTOSCALE_GROUP_DELETE_WAIT_TIMEOUT,
  AUTOSCALE_GROUP_START_WAIT_TIMEOUT,
  AUTOSCALE_GROUP_STOP_WAIT_TIMEOUT,
  AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT
} from './constants.js';
import { renderTirAutoscaleGroupResult } from './formatter.js';
import { TirAutoscaleGroupScheduleService } from './schedule-service.js';
import { TirAutoscaleGroupService } from './service.js';
import {
  HEALTH_PROTOCOLS,
  INTERVALS,
  METRICS,
  SCALING_MODES
} from './settings.js';
import type {
  TirAutoscaleGroupCommandResult,
  TirAutoscaleGroupActivityOptions,
  TirAutoscaleGroupAlertOptions,
  TirAutoscaleGroupContextOptions,
  TirAutoscaleGroupCreateOptions,
  TirAutoscaleGroupDeleteOptions,
  TirAutoscaleGroupForceOptions,
  TirAutoscaleGroupListOptions,
  TirAutoscaleGroupMetricOptions,
  TirAutoscaleGroupVmListOptions,
  TirAutoscaleGroupVmMetricOptions,
  TirAutoscaleGroupScaleOptions,
  TirAutoscaleGroupScheduleOptions,
  TirAutoscaleGroupSecurityGroupOptions,
  TirAutoscaleGroupSshKeyOptions,
  TirAutoscaleGroupUpdateOptions,
  TirAutoscaleGroupVpcOptions,
  TirAutoscaleGroupWaitOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

type Write = (result: TirAutoscaleGroupCommandResult, command: Command) => void;

const PRODUCT = 'autoscale-group';
const BILLING_NOTE =
  'Every running VM is billed by the hour at the plan price; the first 30 GB of each disk is free and every GB above it is billed. Scaling out adds billed VMs.';
const CACHE_NOTE = 'Readings can be up to a minute old.';

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function example(text: string): string {
  return `\nExample:\n  ${formatTirCommand(`${PRODUCT} ${text}`)}\n`;
}

function addWait(command: Command, timeout: string, help: string): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      timeout
    );
}

function addPolicyOptions(command: Command, create: boolean): Command {
  const current = create ? '' : ' Left out: the current value.';
  return command
    .option(
      '--min-vms <n>',
      `Fewest VMs the group keeps, at least 1 (default 2).${current}`
    )
    .option(
      '--max-vms <n>',
      `Most VMs the group runs, up to 60 and greater than the minimum, so the smallest band is 1 to 2 (default 5).${current}`
    )
    .addOption(
      new Option(
        '--scaling <mode>',
        `How the group scales (default usage-based).${current}`
      ).choices(SCALING_MODES)
    )
    .option(
      '--schedule <rule>',
      `A UTC schedule "<cron>|<count>[|<hold>]", such as "0 9 * * 1-5|3|8h". Repeat for more. The hold is a duration such as 1h or 1d, or permanent (default 8h).${create ? '' : ' Replaces every schedule.'}`,
      collect
    )
    .addOption(
      new Option(
        '--metric <metric>',
        `The usage the group scales on (default cpu).${current}`
      ).choices(METRICS)
    )
    .option(
      '--threshold <n>',
      `Scale out above this: a percent from 10 to 99 for cpu, memory and cpu-memory, MB/s for network (default 60).${current}`
    )
    .option(
      '--memory-threshold <percent>',
      `The memory percent for --metric cpu-memory, 10 to 99 (default 70).${current}`
    )
    .option(
      '--scale-out-stabilization <seconds>',
      `How long load must stay high before VMs are added (default 150).${current}`
    )
    .option(
      '--scale-in-stabilization <seconds>',
      `How long load must stay low before VMs are removed, 120 or more (default 600).${current}`
    )
    .addOption(
      new Option(
        '--health-check-protocol <protocol>',
        `How VM health is checked: vm (the VM is up), http, https or tcp (default vm).${current}`
      ).choices(HEALTH_PROTOCOLS)
    )
    .option(
      '--health-check-port <port>',
      'Port for an http, https or tcp check (default 80).'
    )
    .option(
      '--health-check-path <path>',
      'Path for an http or https check, starting with / (default /).'
    )
    .option(
      '--health-check-interval <seconds>',
      `Seconds between checks, 15 or more (default 30).${current}`
    )
    .option(
      '--health-check-timeout <seconds>',
      `Seconds a check may take (default 5).${current}`
    )
    .option(
      '--unhealthy-threshold <n>',
      `Failed checks before a VM is replaced (default 3).${current}`
    )
    .option(
      '--healthy-threshold <n>',
      `Passed checks before a VM counts as healthy (default 2).${current}`
    )
    .option(
      '--startup-grace <seconds>',
      `Seconds a new VM is not checked (default 300).${current}`
    );
}

export function buildTirAutoscaleGroupCommand(runtime: CliRuntime): Command {
  const service = new TirAutoscaleGroupService(runtime);
  const schedules = new TirAutoscaleGroupScheduleService(runtime);
  const access = new TirAutoscaleGroupAccessService(runtime);
  const command = new Command(PRODUCT).description(
    'Manage TIR Auto Scaling Groups: groups of identical CPU VMs that add and remove VMs on usage or on a UTC schedule. Every running VM is billed by the hour.'
  );
  const write: Write = (result, commandInstance) => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirAutoscaleGroupResult(result, json));
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir autoscale-group command'
  );

  const plan = new Command('plan').description(
    'Hourly CPU VM plans for an Auto Scaling Group.'
  );
  plan.helpCommand('help [command]', 'Show help for a plan command');
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List the hourly CPU VM plans, with the plan id --plan-id takes and the hourly price per VM.'
      )
  ).action(
    async (
      options: TirAutoscaleGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.planList(options), commandInstance);
    }
  );
  command.addCommand(plan);

  addTirContextOptions(
    command
      .command('list')
      .description('List the Auto Scaling Groups in the project and location.')
      .option(
        '--status <status>',
        'Only these statuses: running, creating, stopped, failed, deleting. Comma-separated or repeated.',
        collect
      )
      .option('--name <text>', 'Only groups whose name contains this text.')
  ).action(
    async (options: TirAutoscaleGroupListOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <groupId>')
      .description(
        `Show one group: status, capacity, scaling, health, cost, schedules and VMs. ${CACHE_NOTE}`
      )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      addPolicyOptions(
        command
          .command('create')
          .description(
            `Create a group from a snapshot or a running VM. ${BILLING_NOTE}`
          )
          .option('--snapshot-id <id>', 'A ready whole-VM snapshot to clone.')
          .option(
            '--vm-id <id>',
            'A running CPU VM to clone. This takes a snapshot of it that stays in the project and is billed until you delete it.'
          )
          .requiredOption(
            '--name <name>',
            'Group name: letters, digits, - and _, up to 128, unique in the project.'
          )
          .requiredOption(
            '--plan-id <id>',
            `Hourly plan id from \`${formatTirCommand(`${PRODUCT} plan list`)}\`.`
          )
          .option(
            '--disk <GB>',
            'Disk per VM in GB, from the source disk size up to 500 (default: the source disk).'
          )
          .requiredOption(
            '--ssh-key-id <id>',
            'A saved SSH key put on every VM, from `ssh-key list`. Comma-separated or repeated.',
            collect
          )
          .option(
            '--security-group-id <id>',
            "The security group of every VM (default: the project's SSH group)."
          )
          .option(
            '--vpc-id <id>',
            "An Active VPC with a free IP for every VM the group can grow to (default: the project's default network)."
          ),
        true
      ),
      AUTOSCALE_GROUP_CREATE_WAIT_TIMEOUT,
      'Wait until the group is running. A launch from a VM includes its snapshot and can take 30 minutes.'
    ).addHelpText(
      'after',
      `\nSchedule times are UTC. ${BILLING_NOTE}\n${example('create --snapshot-id <snapshot-id> --name web-pool --plan-id <plan-id> --ssh-key-id <ssh-key-id> --wait')}Find <snapshot-id> with ${formatTirCommand('vm snapshot list')}, <plan-id> with ${formatTirCommand(`${PRODUCT} plan list`)} and <ssh-key-id> with ${formatTirCommand('ssh-key list')}.\n`
    )
  ).action(
    async (
      options: TirAutoscaleGroupCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    addPolicyOptions(
      command
        .command('update <groupId>')
        .description(
          'Change the standing band, scaling, speed and health check. The plan, disk and source are fixed. A group must be running, stopped or failed. Raising the band can add billed VMs; a higher minimum asks first.'
        )
        .option('--name <name>', 'New group name.')
        .option(
          '--force',
          'Skip the prompts for a higher minimum, a lower maximum or removed schedules.'
        ),
      false
    ).addHelpText('after', example('update 501 --min-vms 3'))
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupUpdateOptions,
      commandInstance: Command
    ) => {
      write(await service.update(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('delete <groupId>')
        .description(
          'Delete a group with every VM and disk in it. Asks first. A source snapshot is kept, and billed until you delete it.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      AUTOSCALE_GROUP_DELETE_WAIT_TIMEOUT,
      'Wait until the group is gone.'
    )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('start <groupId>')
        .description(
          'Start a stopped group; it returns to its minimum. Its VMs are billed again.'
        ),
      AUTOSCALE_GROUP_START_WAIT_TIMEOUT,
      'Wait until the group is running.'
    )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupWaitOptions,
      commandInstance: Command
    ) => {
      write(await service.start(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('stop <groupId>')
        .description(
          'Stop a running group. Compute billing stops; disks above the free 30 GB keep billing.'
        ),
      AUTOSCALE_GROUP_STOP_WAIT_TIMEOUT,
      'Wait until the group is stopped.'
    )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupWaitOptions,
      commandInstance: Command
    ) => {
      write(await service.stop(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWait(
      command
        .command('relaunch <groupId>')
        .description(
          'Retry a stuck Creating launch or a failed launch of a group that never ran. Its VMs are billed once they start.'
        ),
      AUTOSCALE_GROUP_CREATE_WAIT_TIMEOUT,
      'Wait until the group is running.'
    )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupWaitOptions,
      commandInstance: Command
    ) => {
      write(await service.relaunch(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('scale <groupId>')
      .description(
        'Hold a running group at a VM count for a few minutes, inside its band. To keep it, raise --min-vms with update. Scaling out adds billed VMs and asks first.'
      )
      .requiredOption('--vms <n>', 'How many VMs to hold.')
      .option('--force', 'Skip the confirmation prompt.')
      .addHelpText('after', example('scale 501 --vms 4'))
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupScaleOptions,
      commandInstance: Command
    ) => {
      write(await service.scale(groupId, options), commandInstance);
    }
  );

  command.addCommand(buildVmCommand(service, write));
  command.addCommand(buildMetricCommand(service, write));
  command.addCommand(buildActivityCommand(service, write));
  command.addCommand(buildScheduleCommand(schedules, write));
  command.addCommand(buildSshKeyCommand(access, write));
  command.addCommand(buildSecurityGroupCommand(access, write));
  command.addCommand(buildVpcCommand(access, write));
  command.addCommand(buildAlertCommand(access, write));
  command.addCommand(buildLoadBalancerCommand(service, write));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function intervalOption(): Option {
  return new Option('--interval <interval>', 'The window to show.')
    .choices(INTERVALS)
    .default('1h');
}

function group(name: string, description: string): Command {
  const command = new Command(name).description(description);
  command.helpCommand(
    'help [command]',
    `Show help for a tir autoscale-group ${name} command`
  );
  return command;
}

function buildVmCommand(
  service: TirAutoscaleGroupService,
  write: Write
): Command {
  const vm = group('vm', "The group's VMs.");
  addTirContextOptions(
    vm
      .command('list <groupId>')
      .description(
        `List the VMs with status, addresses and their latest CPU and memory. ${CACHE_NOTE}`
      )
      .option('--terminated', 'List the VMs the group has removed instead.')
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupVmListOptions,
      commandInstance: Command
    ) => {
      write(await service.vmList(groupId, options), commandInstance);
    }
  );

  const metric = group('metric', 'Metrics of one VM in the group.');
  addTirContextOptions(
    metric
      .command('list <groupId>')
      .description(
        "One VM's CPU, load, memory, storage, disk and network over a window, and the VM roster. The series is in --json."
      )
      .option(
        '--vm-name <name>',
        'The VM to show, from vm list (default: the first).'
      )
      .addOption(intervalOption())
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupVmMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.vmMetricList(groupId, options), commandInstance);
    }
  );
  vm.addCommand(metric);
  return vm;
}

function buildMetricCommand(
  service: TirAutoscaleGroupService,
  write: Write
): Command {
  const metric = group('metric', 'Group-wide metrics.');
  addTirContextOptions(
    metric
      .command('list <groupId>')
      .description(
        "The group's average CPU, memory and network and its VM count over a window. The series is in --json."
      )
      .addOption(intervalOption())
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupMetricOptions,
      commandInstance: Command
    ) => {
      write(await service.metricList(groupId, options), commandInstance);
    }
  );
  return metric;
}

function buildActivityCommand(
  service: TirAutoscaleGroupService,
  write: Write
): Command {
  const activity = group('activity', 'Scaling and change history.');
  addTirContextOptions(
    activity
      .command('list <groupId>')
      .description('Scale events and setting changes, newest first.')
      .option('--limit <n>', 'How many rows, up to 200; 0 for all.', '50')
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupActivityOptions,
      commandInstance: Command
    ) => {
      write(await service.activityList(groupId, options), commandInstance);
    }
  );
  return activity;
}

function buildScheduleCommand(
  service: TirAutoscaleGroupScheduleService,
  write: Write
): Command {
  const schedule = group(
    'schedule',
    'UTC rules that set how many VMs a scheduled group runs.'
  );
  const hold =
    'How long the count holds: a duration such as 1h, 8h or 1d (1m to 30d), or permanent.';
  addTirContextOptions(
    schedule.command('list <groupId>').description("The group's schedules.")
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.scheduleList(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    schedule
      .command('create <groupId>')
      .description(
        'Add a rule to a scheduled group. Times are UTC. VMs a schedule adds are billed.'
      )
      .requiredOption(
        '--cron <expr>',
        'Five-field cron in UTC, such as "0 9 * * 1-5".'
      )
      .requiredOption(
        '--vms <n>',
        'VMs the rule sets, below the group maximum.'
      )
      .option('--hold <duration>', `${hold} Default 8h.`)
      .option(
        '--name <name>',
        'Rule name, unique in the group (default: the next "Schedule <n>").'
      )
      .addHelpText(
        'after',
        `\nA usage-based group takes no schedule; switch it with ${formatTirCommand(`${PRODUCT} update <groupId> --scaling scheduled --schedule "<cron>|<count>[|<hold>]"`)}.\n${example('schedule create 501 --cron "0 9 * * 1-5" --vms 3 --hold 8h')}`
      )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupScheduleOptions,
      commandInstance: Command
    ) => {
      write(await service.scheduleCreate(groupId, options), commandInstance);
    }
  );

  addTirContextOptions(
    schedule
      .command('update <groupId> <scheduleId>')
      .description(
        "Change a rule's cron, VM count, hold or name. Times are UTC. VMs a schedule adds are billed."
      )
      .option('--cron <expr>', 'Five-field cron in UTC.')
      .option('--vms <n>', 'VMs the rule sets, below the group maximum.')
      .option('--hold <duration>', hold)
      .option('--name <name>', 'Rule name, unique in the group.')
  ).action(
    async (
      groupId: string,
      scheduleId: string,
      options: TirAutoscaleGroupScheduleOptions,
      commandInstance: Command
    ) => {
      write(
        await service.scheduleUpdate(groupId, scheduleId, options),
        commandInstance
      );
    }
  );

  addTirContextOptions(
    schedule
      .command('delete <groupId> <scheduleId>')
      .description(
        'Remove a rule. Asks first. A scheduled group keeps at least one.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      groupId: string,
      scheduleId: string,
      options: TirAutoscaleGroupForceOptions,
      commandInstance: Command
    ) => {
      write(
        await service.scheduleDelete(groupId, scheduleId, options),
        commandInstance
      );
    }
  );
  return schedule;
}

function buildSshKeyCommand(
  service: TirAutoscaleGroupAccessService,
  write: Write
): Command {
  const sshKey = group('ssh-key', 'SSH keys on every VM in the group.');
  addTirContextOptions(
    sshKey.command('list <groupId>').description('The keys on the group.')
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.sshKeyList(groupId, options), commandInstance);
    }
  );
  addTirContextOptions(
    sshKey
      .command('attach <groupId>')
      .description(
        'Add saved SSH keys to every VM. The group must be running or stopped and have a security group.'
      )
      .requiredOption(
        '--ssh-key-id <id>',
        'A saved key id. Comma-separated or repeated.',
        collect
      )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupSshKeyOptions,
      commandInstance: Command
    ) => {
      write(await service.sshKeyAttach(groupId, options), commandInstance);
    }
  );
  addTirContextOptions(
    sshKey
      .command('detach <groupId>')
      .description('Remove SSH keys from every VM. Asks first.')
      .requiredOption(
        '--ssh-key-id <id>',
        'A saved key id. Comma-separated or repeated.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupSshKeyOptions,
      commandInstance: Command
    ) => {
      write(await service.sshKeyDetach(groupId, options), commandInstance);
    }
  );
  return sshKey;
}

function buildSecurityGroupCommand(
  service: TirAutoscaleGroupAccessService,
  write: Write
): Command {
  const securityGroup = group(
    'security-group',
    'Security groups on every VM in the group.'
  );
  addTirContextOptions(
    securityGroup
      .command('list <groupId>')
      .description('The security groups on the group.')
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.securityGroupList(groupId, options), commandInstance);
    }
  );
  addTirContextOptions(
    securityGroup
      .command('attach <groupId>')
      .description('Attach up to 5 security groups.')
      .requiredOption(
        '--security-group-id <id>',
        'A security group id. Comma-separated or repeated.',
        collect
      )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupSecurityGroupOptions,
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupAttach(groupId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    securityGroup
      .command('detach <groupId>')
      .description(
        'Detach up to 5 security groups. Asks first. A group with SSH keys keeps at least one.'
      )
      .requiredOption(
        '--security-group-id <id>',
        'A security group id. Comma-separated or repeated.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupSecurityGroupOptions,
      commandInstance: Command
    ) => {
      write(
        await service.securityGroupDetach(groupId, options),
        commandInstance
      );
    }
  );
  return securityGroup;
}

function buildVpcCommand(
  service: TirAutoscaleGroupAccessService,
  write: Write
): Command {
  const vpc = group('vpc', 'The TIR VPC the group runs in.');
  addTirContextOptions(
    vpc
      .command('get <groupId>')
      .description(
        "The group's VPC and each VM's address on it; the project's default network shows as none."
      )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.vpcGet(groupId, options), commandInstance);
    }
  );
  addTirContextOptions(
    addWait(
      vpc
        .command('attach <groupId>')
        .description(
          'Move a running or stopped group to a VPC. Every VM restarts; asks first when the group is running.'
        )
        .requiredOption(
          '--vpc-id <id>',
          'An Active VPC with a free IP for every VM the group can grow to.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT,
      'Wait until the group is on the VPC and, if it was running, running again.'
    )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupVpcOptions,
      commandInstance: Command
    ) => {
      write(await service.vpcAttach(groupId, options), commandInstance);
    }
  );
  addTirContextOptions(
    addWait(
      vpc
        .command('detach <groupId>')
        .description(
          "Move the group back to the project's default network. Every VM restarts. Asks first."
        )
        .requiredOption('--vpc-id <id>', 'The VPC the group is on now.')
        .option('--force', 'Skip the confirmation prompt.'),
      AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT,
      'Wait until the group is off the VPC and, if it was running, running again.'
    )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupVpcOptions,
      commandInstance: Command
    ) => {
      write(await service.vpcDetach(groupId, options), commandInstance);
    }
  );
  return vpc;
}

function buildAlertCommand(
  service: TirAutoscaleGroupAccessService,
  write: Write
): Command {
  const alert = group('alert', 'Alert rules on the group.');
  addTirContextOptions(
    alert
      .command('list <groupId>')
      .description('The alerts attached to the group, and whether they fire.')
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.alertList(groupId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('attach <groupId>')
      .description(
        `Attach alert rules to a running group. The rule id comes from ${formatTirCommand('alert list --resource-type autoscale-group')}.`
      )
      .requiredOption(
        '--alert-id <id>',
        'An alert rule id. Comma-separated or repeated.',
        collect
      )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupAlertOptions,
      commandInstance: Command
    ) => {
      write(await service.alertAttach(groupId, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('detach <groupId>')
      .description('Detach alert rules. Asks first.')
      .requiredOption(
        '--alert-id <id>',
        'An alert rule id. Comma-separated or repeated.',
        collect
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupAlertOptions,
      commandInstance: Command
    ) => {
      write(await service.alertDetach(groupId, options), commandInstance);
    }
  );
  return alert;
}

function buildLoadBalancerCommand(
  service: TirAutoscaleGroupService,
  write: Write
): Command {
  const loadBalancer = group(
    'load-balancer',
    'The load balancers that send traffic to the group.'
  );
  addTirContextOptions(
    loadBalancer
      .command('list <groupId>')
      .description(
        `The load balancers and backend groups that send traffic to this group. Add the group to a load balancer with ${formatTirCommand('load-balancer backend-group create <loadBalancerId> --name <name> --autoscale-group-id <groupId>')}.`
      )
  ).action(
    async (
      groupId: string,
      options: TirAutoscaleGroupContextOptions,
      commandInstance: Command
    ) => {
      write(await service.loadBalancerList(groupId, options), commandInstance);
    }
  );
  return loadBalancer;
}
