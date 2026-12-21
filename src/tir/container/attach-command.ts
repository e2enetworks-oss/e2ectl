// The attach and detach commands of a container: ssh-key, security-group,
// reserved-ip, vpc-ip, public-ip, dataset, sfs, pfs, startup-script and
// alert.
import { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';
import type { TirContainerAttachService } from './attach-service.js';
import { CONTAINER_DEFAULT_WAIT_TIMEOUT } from './service.js';
import type { TirContainerCommandResult } from './types.js';

type Write = (
  result: TirContainerCommandResult,
  commandInstance: Command
) => void;

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function addWaitOptions(command: Command, help: string): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      CONTAINER_DEFAULT_WAIT_TIMEOUT
    );
}

export function buildAttachCommands(
  service: TirContainerAttachService,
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
      options: Parameters<TirContainerAttachService['sshKeyAttach']>[1],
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
      options: Parameters<TirContainerAttachService['sshKeyDetach']>[1],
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
      options: Parameters<TirContainerAttachService['securityGroupList']>[1],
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
      options: Parameters<TirContainerAttachService['securityGroupAttach']>[1],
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
      options: Parameters<TirContainerAttachService['securityGroupDetach']>[1],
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
      options: Parameters<TirContainerAttachService['reservedIpAttach']>[1],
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
      options: Parameters<TirContainerAttachService['reservedIpDetach']>[1],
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
      options: Parameters<TirContainerAttachService['vpcIpAttach']>[1],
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
      options: Parameters<TirContainerAttachService['vpcIpDetach']>[1],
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
      options: Parameters<TirContainerAttachService['publicIpDetach']>[1],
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
      options: Parameters<TirContainerAttachService['datasetList']>[1],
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
      options: Parameters<TirContainerAttachService['datasetAttach']>[1],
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
      options: Parameters<TirContainerAttachService['datasetDetach']>[1],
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
      options: Parameters<TirContainerAttachService['sfsList']>[1],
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
      options: Parameters<TirContainerAttachService['sfsAttach']>[1],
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
      options: Parameters<TirContainerAttachService['sfsDetach']>[1],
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
      options: Parameters<TirContainerAttachService['pfsList']>[1],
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
      options: Parameters<TirContainerAttachService['pfsAttach']>[1],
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
      options: Parameters<TirContainerAttachService['pfsDetach']>[1],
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
      options: Parameters<TirContainerAttachService['startupScriptAttach']>[1],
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
      options: Parameters<TirContainerAttachService['startupScriptDetach']>[1],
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
      options: Parameters<TirContainerAttachService['alertList']>[1],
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
      options: Parameters<TirContainerAttachService['alertAttach']>[1],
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
      options: Parameters<TirContainerAttachService['alertDetach']>[1],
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
