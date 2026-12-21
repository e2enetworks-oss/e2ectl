// The ssh-key, storage, vpc, vpc-ip and alert commands.
import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';
import { TirTrainingClusterAttachService } from './attach-service.js';
import type { Run } from './command.js';
import type {
  TirTrainingClusterStorageType,
  TirTrainingClusterVpcOptions
} from './types.js';

const FORCE_HELP = 'Skip the confirmation prompt.';

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

export function addSshKeyCommands(
  command: Command,
  service: TirTrainingClusterAttachService,
  run: Run
): void {
  const sshKey = new Command('ssh-key').description(
    'Add or remove SSH keys on a running training cluster.'
  );
  for (const side of ['attach', 'detach'] as const) {
    const sideCommand = sshKey
      .command(`${side} <clusterId>`)
      .description(
        side === 'attach'
          ? 'Add your SSH keys. Keys other members added stay.'
          : 'Remove SSH keys. At least one must stay.'
      )
      .requiredOption(
        '--ssh-key-id <id>',
        'SSH key id. Repeat for more.',
        collect
      );
    // Attach does not ask, so it takes no --force.
    if (side === 'detach') {
      sideCommand.option('--force', FORCE_HELP);
    }
    addTirContextOptions(sideCommand).action(
      run(
        (
          clusterId: string,
          options: Parameters<
            TirTrainingClusterAttachService['sshKeyAttach']
          >[1]
        ) =>
          side === 'attach'
            ? service.sshKeyAttach(clusterId, options)
            : service.sshKeyDetach(clusterId, options)
      )
    );
  }
  command.addCommand(sshKey);
}

export function addStorageCommands(
  command: Command,
  service: TirTrainingClusterAttachService,
  run: Run,
  type: TirTrainingClusterStorageType
): void {
  const label = { dataset: 'datasets', pfs: 'PFS (Delhi only)', sfs: 'SFS' }[
    type
  ];
  const flag = `--${type}-id`;
  const group = new Command(type).description(
    `${label[0]!.toUpperCase()}${label.slice(1)} mounted on a running training cluster.`
  );

  addTirContextOptions(
    group.command('list <clusterId>').description(`List the mounted ${label}.`)
  ).action(
    run((clusterId: string, options: object) =>
      service.storageList(type, clusterId, options)
    )
  );
  addTirContextOptions(
    group
      .command('attach <clusterId>')
      .description(`Mount ${label}${type === 'dataset' ? ' (read-only)' : ''}.`)
      .requiredOption(
        `${flag} <id:path>`,
        'Id and mount path, like 77:/mnt/data. Repeat for more.',
        collect
      )
  ).action(
    run((clusterId: string, options: object) =>
      service.storageAttach(type, clusterId, options)
    )
  );
  addTirContextOptions(
    group
      .command('detach <clusterId>')
      .description(`Unmount ${label}. At least one storage must stay mounted.`)
      .requiredOption(`${flag} <id>`, 'Id. Repeat for more.', collect)
      .option('--force', FORCE_HELP)
  ).action(
    run((clusterId: string, options: object) =>
      service.storageDetach(type, clusterId, options)
    )
  );
  command.addCommand(group);
}

export function addVpcCommands(
  command: Command,
  service: TirTrainingClusterAttachService,
  run: Run
): void {
  const vpc = new Command('vpc').description(
    "Put the cluster's login node on a TIR VPC, or take it off."
  );
  addTirContextOptions(
    vpc
      .command('get <clusterId>')
      .description("Show the cluster's VPC and the login node's address on it.")
  ).action(
    run((clusterId: string, options: object) =>
      service.vpcGet(clusterId, options)
    )
  );
  addTirContextOptions(
    vpc
      .command('attach <clusterId>')
      .description(
        'Put the login node on a VPC, replacing the one it is on. Asks first: the login node restarts.'
      )
      .requiredOption(
        '--vpc-id <id>',
        `VPC from \`${formatTirCommand('vpc list')}\`.`
      )
      .option('--force', FORCE_HELP)
  ).action(
    run((clusterId: string, options: TirTrainingClusterVpcOptions) =>
      service.vpcAttach(clusterId, options)
    )
  );
  addTirContextOptions(
    vpc
      .command('detach <clusterId>')
      .description(
        'Take the login node off its VPC. Asks first: the login node restarts.'
      )
      .requiredOption('--vpc-id <id>', 'VPC the cluster is on.')
      .option('--force', FORCE_HELP)
  ).action(
    run((clusterId: string, options: TirTrainingClusterVpcOptions) =>
      service.vpcDetach(clusterId, options)
    )
  );
  command.addCommand(vpc);
}

export function addVpcIpCommands(
  command: Command,
  service: TirTrainingClusterAttachService,
  run: Run
): void {
  const vpcIp = new Command('vpc-ip').description(
    'A VPC IP attached to the cluster earlier. New connections use training-cluster vpc.'
  );
  addTirContextOptions(
    vpcIp
      .command('list <clusterId>')
      .description('Show the VPC IP attached to a cluster and its connection.')
  ).action(
    run((clusterId: string, options: object) =>
      service.vpcIpList(clusterId, options)
    )
  );
  addTirContextOptions(
    vpcIp
      .command('detach <clusterId>')
      .description(
        'Detach the VPC IP; the cluster loses its VPC connection and the IP stays reserved.'
      )
      .requiredOption('--vpc-ip-id <id>', 'Attached VPC IP id.')
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterAttachService['vpcIpDetach']>[1]
      ) => service.vpcIpDetach(clusterId, options)
    )
  );
  command.addCommand(vpcIp);
}

export function addAlertCommands(
  command: Command,
  service: TirTrainingClusterAttachService,
  run: Run
): void {
  const alert = new Command('alert').description(
    'Alert rules on a running cluster. Create one with tir alert create.'
  );
  addTirContextOptions(
    alert
      .command('list <clusterId>')
      .description('List the alert rules attached to a cluster.')
  ).action(
    run((clusterId: string, options: object) =>
      service.alertList(clusterId, options)
    )
  );
  addTirContextOptions(
    alert
      .command('attach <clusterId>')
      .description(
        'Attach alert rules. After a failure, reports which were attached.'
      )
      .requiredOption(
        '--alert-id <id>',
        `Alert rule from \`${formatTirCommand('alert list --resource-type training-cluster')}\`. Repeat for several.`,
        collect
      )
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterAttachService['alertAttach']>[1]
      ) => service.alertAttach(clusterId, options)
    )
  );
  addTirContextOptions(
    alert
      .command('detach <clusterId>')
      .description('Detach alert rules from a cluster; the rules are kept.')
      .requiredOption(
        '--alert-id <id>',
        'Attached alert rule id. Repeat for several.',
        collect
      )
      .option('--force', FORCE_HELP)
  ).action(
    run(
      (
        clusterId: string,
        options: Parameters<TirTrainingClusterAttachService['alertDetach']>[1]
      ) => service.alertDetach(clusterId, options)
    )
  );
  command.addCommand(alert);
}
