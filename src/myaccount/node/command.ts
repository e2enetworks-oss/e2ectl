import { Command, Option } from 'commander';

import { addContextOptions } from '../../app/context-options.js';
import { formatMyAccountCommand } from '../api.js';
import type { CliRuntime } from '../../app/index.js';
import { renderNodeResult, renderNodeSnapshotResult } from './formatter.js';
import {
  NodeService,
  type NodeCatalogPlansOptions,
  type NodeContextOptions,
  type NodeDeleteOptions,
  type NodePublicIpDetachOptions,
  type NodeSaveImageOptions,
  type NodeSnapshotDeleteOptions,
  type NodeUpgradeOptions,
  type NodeVolumeActionOptions,
  type NodeVpcActionOptions
} from './service.js';

interface GlobalOptions {
  json?: boolean;
}

interface NodeSshKeyAttachCommandOptions extends NodeContextOptions {
  sshKeyId: string[];
}

interface NodeSecurityGroupActionCommandOptions extends NodeContextOptions {
  securityGroupId: string[];
}

interface NodeCreateCommandOptions extends NodeContextOptions {
  billingType?: string;
  committedPlanId?: string;
  disk?: string;
  image?: string;
  name: string;
  plan: string;
  postCommitBehavior?: string;
  savedImageTemplateId?: string;
  sshKeyId?: string[] | string;
  wait?: boolean;
}

type NodeUpgradeCommandOptions = NodeUpgradeOptions;
type NodePublicIpDetachCommandOptions = NodePublicIpDetachOptions;

const NODE_CATALOG_BILLING_TYPE_CHOICES = [
  'hourly',
  'committed',
  'all'
] as const;
const NODE_CREATE_BILLING_TYPE_CHOICES = ['hourly', 'committed'] as const;

export function buildNodeCommand(runtime: CliRuntime): Command {
  const service = new NodeService({
    confirm: (message) => runtime.confirm(message),
    createNodeClient: (credentials) => runtime.createNodeClient(credentials),
    createReservedIpClient: (credentials) =>
      runtime.createReservedIpClient(credentials),
    createSecurityGroupClient: (credentials) =>
      runtime.createSecurityGroupClient(credentials),
    createSshKeyClient: (credentials) =>
      runtime.createSshKeyClient(credentials),
    createVolumeClient: (credentials) =>
      runtime.createVolumeClient(credentials),
    createVpcClient: (credentials) => runtime.createVpcClient(credentials),
    // Read when a command runs: --json and --no-input turn prompts off.
    get isInteractive() {
      return runtime.isInteractive;
    },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    store: runtime.store
  });
  const command = new Command('node').description('Manage MyAccount nodes.');

  command.helpCommand('help [command]', 'Show help for a node command');
  command.addCommand(buildNodeOsCommand(service, runtime));
  command.addCommand(buildNodePlanCommand(service, runtime));

  addContextOptions(
    command
      .command('list')
      .description(
        'List nodes for the selected profile or environment credentials.'
      )
  ).action(async (options: NodeContextOptions, commandInstance: Command) => {
    const result = await service.listNodes(options);
    runtime.stdout.write(
      renderNodeResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  });

  addContextOptions(
    command
      .command('create')
      .description(
        `Create a new node from an exact catalog plan and catalog image. To launch from a saved image, still pass the catalog \`--image\` and add \`--saved-image-template-id\`. Use committed billing only after selecting a committed plan id from \`${formatMyAccountCommand('node plan list')}\`. E1 and E1WC plans also require --disk.`
      )
      .requiredOption('--name <name>', 'Node name.')
      .requiredOption('--plan <plan>', 'MyAccount node plan identifier.')
      .addHelpText(
        'after',
        `\nExample:\n  ${formatMyAccountCommand('node create --name web-1 --plan <plan> --image <image> --wait')}\nFind <plan> and <image> with ${formatMyAccountCommand('node plan list')}.\n`
      )
      .option(
        '--image <image>',
        'Catalog image identifier returned by node plan list.'
      )
      .option(
        '--saved-image-template-id <savedImageTemplateId>',
        'Saved image template ID (template_id) returned by image list.'
      )
      .addOption(
        new Option(
          '--billing-type <billingType>',
          'Billing type for the create request.'
        )
          .choices(NODE_CREATE_BILLING_TYPE_CHOICES)
          .default('hourly')
      )
      .option(
        '--committed-plan-id <committedPlanId>',
        `Committed plan id returned by \`${formatMyAccountCommand('node plan list')}\`.`
      )
      .addOption(
        new Option(
          '--post-commit-behavior <behavior>',
          'What happens when the committed term ends (committed billing only).'
        )
          .choices(['auto-renew', 'hourly'])
          .default('auto-renew')
      )
      .option(
        '--disk <disk>',
        'Root disk size in GB. Required for E1/E1WC plans and rejected for other plans.'
      )
      .option(
        '--ssh-key-id <sshKeyId>',
        'Saved SSH key id to attach during node creation. Repeat to attach multiple keys.',
        collectOptionValue
      )
      .option(
        '--wait',
        'Return only when the node is running (checks every 10 seconds, up to 20 minutes).'
      )
  ).action(
    async (options: NodeCreateCommandOptions, commandInstance: Command) => {
      const result = await service.createNode({
        ...(options.profile === undefined ? {} : { profile: options.profile }),
        ...(options.billingType === undefined
          ? {}
          : { billingType: options.billingType }),
        ...(options.committedPlanId === undefined
          ? {}
          : { committedPlanId: options.committedPlanId }),
        ...(options.disk === undefined ? {} : { disk: options.disk }),
        ...(options.location === undefined
          ? {}
          : {
              location: options.location
            }),
        ...(options.projectId === undefined
          ? {}
          : {
              projectId: options.projectId
            }),
        ...(options.image === undefined ? {} : { image: options.image }),
        name: options.name,
        plan: options.plan,
        ...(options.postCommitBehavior === undefined
          ? {}
          : { postCommitBehavior: options.postCommitBehavior }),
        ...(options.savedImageTemplateId === undefined
          ? {}
          : { savedImageTemplateId: options.savedImageTemplateId }),
        sshKeyIds: toOptionArray(options.sshKeyId),
        ...(options.wait === undefined ? {} : { wait: options.wait })
      });
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command.command('get <nodeId>').description('Get details for a node.')
  ).action(
    async (
      nodeId: string,
      options: NodeContextOptions,
      commandInstance: Command
    ) => {
      const result = await service.getNode(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command
      .command('upgrade <nodeId>')
      .description(
        'Move a node to another plan. Keeps the image the node runs unless --image is given.'
      )
      .requiredOption('--plan <plan>', 'MyAccount node plan identifier.')
      .option(
        '--image <image>',
        'Image to switch to. Leave out to keep the current image.'
      )
      .option('--force', 'Skip the interactive confirmation prompt.')
  ).action(
    async (
      nodeId: string,
      options: NodeUpgradeCommandOptions,
      commandInstance: Command
    ) => {
      const result = await service.upgradeNode(nodeId, {
        ...(options.profile === undefined ? {} : { profile: options.profile }),
        ...(options.force === undefined ? {} : { force: options.force }),
        ...(options.image === undefined ? {} : { image: options.image }),
        ...(options.location === undefined
          ? {}
          : {
              location: options.location
            }),
        plan: options.plan,
        ...(options.projectId === undefined
          ? {}
          : {
              projectId: options.projectId
            })
      });
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command
      .command('delete <nodeId>')
      .description('Delete a node.')
      .option(
        '--reserve-public-ip',
        "Preserve the node's current public IP as a reserved IP during deletion."
      )
      .option('--force', 'Skip the interactive confirmation prompt.')
  ).action(
    async (
      nodeId: string,
      options: NodeDeleteOptions,
      commandInstance: Command
    ) => {
      const result = await service.deleteNode(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addNodeStateCommands(command, service, runtime);
  command.addCommand(buildNodeImageCommand(service, runtime));
  command.addCommand(buildNodeSnapshotCommand(service, runtime));
  command.addCommand(buildNodePublicIpCommand(service, runtime));
  command.addCommand(buildNodeVpcCommand(service, runtime));
  command.addCommand(buildNodeVolumeCommand(service, runtime));
  command.addCommand(buildNodeSecurityGroupCommand(service, runtime));
  command.addCommand(buildNodeSshKeyCommand(service, runtime));

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildNodeSnapshotCommand(
  service: NodeService,
  runtime: CliRuntime
): Command {
  const command = new Command('snapshot').description(
    'Take, list and delete node snapshots. To restore one, save it as an image with node image create --snapshot-id (the node is not changed).'
  );
  const write = (
    result: Awaited<ReturnType<NodeService['listSnapshots']>>,
    commandInstance: Command
  ): void => {
    runtime.stdout.write(
      renderNodeSnapshotResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  };

  command.helpCommand(
    'help [command]',
    'Show help for a node snapshot command'
  );

  addContextOptions(
    command
      .command('list <nodeId>')
      .description('List the snapshots of a node.')
  ).action(
    async (nodeId: string, options: NodeContextOptions, instance: Command) => {
      write(await service.listSnapshots(nodeId, options), instance);
    }
  );

  addContextOptions(
    command
      .command('create <nodeId>')
      .description(
        'Take a snapshot of a running or powered-off node. It is ready when snapshot list shows it.'
      )
      .requiredOption('--name <name>', 'Snapshot name.')
  ).action(
    async (
      nodeId: string,
      options: NodeContextOptions & { name: string },
      instance: Command
    ) => {
      write(await service.createSnapshot(nodeId, options), instance);
    }
  );

  addContextOptions(
    command
      .command('delete <nodeId> <snapshotId>')
      .description('Delete a node snapshot.')
      .option('--force', 'Skip the interactive confirmation prompt.')
  ).action(
    async (
      nodeId: string,
      snapshotId: string,
      options: NodeSnapshotDeleteOptions,
      instance: Command
    ) => {
      write(
        await service.deleteSnapshot(nodeId, snapshotId, options),
        instance
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function addNodeStateCommands(
  command: Command,
  service: NodeService,
  runtime: CliRuntime
): void {
  addContextOptions(
    command.command('power-on <nodeId>').description('Power on a node.')
  ).action(
    async (
      nodeId: string,
      options: NodeContextOptions,
      commandInstance: Command
    ) => {
      const result = await service.powerOnNode(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command.command('power-off <nodeId>').description('Power off a node.')
  ).action(
    async (
      nodeId: string,
      options: NodeContextOptions,
      commandInstance: Command
    ) => {
      const result = await service.powerOffNode(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command.command('reboot <nodeId>').description('Reboot a node.')
  ).action(
    async (
      nodeId: string,
      options: NodeContextOptions,
      commandInstance: Command
    ) => {
      const result = await service.rebootNode(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  for (const [name, enabled, description] of [
    [
      'protect',
      true,
      'Turn on deletion protection: the node cannot be deleted until it is turned off.'
    ],
    [
      'unprotect',
      false,
      'Turn off deletion protection so the node can be deleted.'
    ]
  ] as const) {
    addContextOptions(
      command.command(`${name} <nodeId>`).description(description)
    ).action(
      async (
        nodeId: string,
        options: NodeContextOptions,
        commandInstance: Command
      ) => {
        const result = await service.setDeletionProtection(
          nodeId,
          enabled,
          options
        );
        runtime.stdout.write(
          renderNodeResult(
            result,
            commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
          )
        );
      }
    );
  }
}

function buildNodeImageCommand(
  service: NodeService,
  runtime: CliRuntime
): Command {
  const command = new Command('image').description(
    'Save a node, or one of its snapshots, as a new image.'
  );

  command.helpCommand('help [command]', 'Show help for a node image command');

  addContextOptions(
    command
      .command('create <nodeId>')
      .description(
        'Save a node as a new image. With --snapshot-id, save that snapshot instead. The node is not changed; create a new node from the image to restore.'
      )
      .requiredOption('--name <name>', 'Image name.')
      .option(
        '--snapshot-id <snapshotId>',
        'Snapshot to save instead of the node (the ID column from node snapshot list).'
      )
  ).action(
    async (
      nodeId: string,
      options: NodeSaveImageOptions & { snapshotId?: string },
      commandInstance: Command
    ) => {
      const json =
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
      runtime.stdout.write(
        options.snapshotId === undefined
          ? renderNodeResult(await service.saveNodeImage(nodeId, options), json)
          : renderNodeSnapshotResult(
              await service.saveSnapshotAsImage(
                nodeId,
                options.snapshotId,
                options
              ),
              json
            )
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildNodePublicIpCommand(
  service: NodeService,
  runtime: CliRuntime
): Command {
  const command = new Command('public-ip').description(
    'Detach the current primary public IP from a node.'
  );

  command.helpCommand(
    'help [command]',
    'Show help for a node public-ip command'
  );

  addContextOptions(
    command
      .command('detach <nodeId>')
      .description(
        "Detach the node's current primary public IPv4. The node may no longer be publicly reachable."
      )
      .option('--force', 'Skip the interactive confirmation prompt.')
  ).action(
    async (
      nodeId: string,
      options: NodePublicIpDetachCommandOptions,
      commandInstance: Command
    ) => {
      const result = await service.detachPublicIp(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildNodeSshKeyCommand(
  service: NodeService,
  runtime: CliRuntime
): Command {
  const command = new Command('ssh-key').description(
    'Attach saved SSH keys to a node.'
  );

  command.helpCommand('help [command]', 'Show help for a node ssh-key command');

  addContextOptions(
    command
      .command('attach <nodeId>')
      .description('Attach one or more saved SSH keys to a node.')
      .requiredOption(
        '--ssh-key-id <sshKeyId>',
        'Saved SSH key id to attach. Repeat to attach multiple keys.',
        collectOptionValue
      )
  ).action(
    async (
      nodeId: string,
      options: NodeSshKeyAttachCommandOptions,
      commandInstance: Command
    ) => {
      const result = await service.attachSshKeys(nodeId, {
        ...(options.profile === undefined ? {} : { profile: options.profile }),
        ...(options.location === undefined
          ? {}
          : {
              location: options.location
            }),
        ...(options.projectId === undefined
          ? {}
          : {
              projectId: options.projectId
            }),
        sshKeyIds: toOptionArray(options.sshKeyId)
      });
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildNodeVolumeCommand(
  service: NodeService,
  runtime: CliRuntime
): Command {
  const command = new Command('volume').description(
    'Attach or detach volumes on a node.'
  );

  command.helpCommand('help [command]', 'Show help for a node volume command');

  addContextOptions(
    command
      .command('attach <nodeId>')
      .description('Attach a volume to a node.')
      .requiredOption('--volume-id <volumeId>', 'Volume id to attach.')
  ).action(
    async (
      nodeId: string,
      options: NodeVolumeActionOptions,
      commandInstance: Command
    ) => {
      const result = await service.attachVolume(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command
      .command('detach <nodeId>')
      .description('Detach a volume from a node.')
      .requiredOption('--volume-id <volumeId>', 'Volume id to detach.')
  ).action(
    async (
      nodeId: string,
      options: NodeVolumeActionOptions,
      commandInstance: Command
    ) => {
      const result = await service.detachVolume(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildNodeSecurityGroupCommand(
  service: NodeService,
  runtime: CliRuntime
): Command {
  const command = new Command('security-group').description(
    'Attach or detach security groups on a node.'
  );

  command.helpCommand(
    'help [command]',
    'Show help for a node security-group command'
  );

  addContextOptions(
    command
      .command('attach <nodeId>')
      .description('Attach one or more security groups to a node.')
      .requiredOption(
        '--security-group-id <securityGroupId>',
        'Security group id to attach. Repeat to attach multiple security groups.',
        collectOptionValue
      )
  ).action(
    async (
      nodeId: string,
      options: NodeSecurityGroupActionCommandOptions,
      commandInstance: Command
    ) => {
      const result = await service.attachSecurityGroups(nodeId, {
        ...(options.profile === undefined ? {} : { profile: options.profile }),
        ...(options.location === undefined
          ? {}
          : {
              location: options.location
            }),
        ...(options.projectId === undefined
          ? {}
          : {
              projectId: options.projectId
            }),
        securityGroupIds: toOptionArray(options.securityGroupId)
      });
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command
      .command('detach <nodeId>')
      .description('Detach one or more security groups from a node.')
      .requiredOption(
        '--security-group-id <securityGroupId>',
        'Security group id to detach. Repeat to detach multiple security groups.',
        collectOptionValue
      )
  ).action(
    async (
      nodeId: string,
      options: NodeSecurityGroupActionCommandOptions,
      commandInstance: Command
    ) => {
      const result = await service.detachSecurityGroups(nodeId, {
        ...(options.profile === undefined ? {} : { profile: options.profile }),
        ...(options.location === undefined
          ? {}
          : {
              location: options.location
            }),
        ...(options.projectId === undefined
          ? {}
          : {
              projectId: options.projectId
            }),
        securityGroupIds: toOptionArray(options.securityGroupId)
      });
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildNodeVpcCommand(
  service: NodeService,
  runtime: CliRuntime
): Command {
  const command = new Command('vpc').description(
    'Attach or detach a VPC on a node.'
  );

  command.helpCommand('help [command]', 'Show help for a node vpc command');

  addContextOptions(
    command
      .command('attach <nodeId>')
      .description('Attach a VPC to a node.')
      .requiredOption(
        '--vpc-id <vpcId>',
        'Canonical VPC ID (the network_id shown by vpc create/get/list) to attach.'
      )
      .option('--subnet-id <subnetId>', 'Optional VPC subnet id to use.')
      .option('--private-ip <privateIp>', 'Optional private IP to request.')
  ).action(
    async (
      nodeId: string,
      options: NodeVpcActionOptions,
      commandInstance: Command
    ) => {
      const result = await service.attachVpc(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  addContextOptions(
    command
      .command('detach <nodeId>')
      .description('Detach a VPC from a node.')
      .requiredOption(
        '--vpc-id <vpcId>',
        'Canonical VPC ID (the network_id shown by vpc create/get/list) to detach.'
      )
      .option('--subnet-id <subnetId>', 'Optional VPC subnet id to detach.')
      .option('--private-ip <privateIp>', 'Optional private IP to detach.')
  ).action(
    async (
      nodeId: string,
      options: NodeVpcActionOptions,
      commandInstance: Command
    ) => {
      const result = await service.detachVpc(nodeId, options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildNodeOsCommand(
  service: NodeService,
  runtime: CliRuntime
): Command {
  const command = new Command('os').description(
    'Discover the OS rows that node plan list takes.'
  );

  command.helpCommand('help [command]', 'Show help for a node os command');

  addContextOptions(
    command
      .command('list')
      .description(
        'List OS rows that can be used to query valid plan/image pairs.'
      )
  ).action(async (options: NodeContextOptions, commandInstance: Command) => {
    const result = await service.listCatalogOs(options);
    runtime.stdout.write(
      renderNodeResult(
        result,
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
      )
    );
  });

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function buildNodePlanCommand(
  service: NodeService,
  runtime: CliRuntime
): Command {
  const command = new Command('plan').description(
    'Discover valid plan and image pairs for node creation.'
  );

  command.helpCommand('help [command]', 'Show help for a node plan command');

  addContextOptions(
    command
      .command('list')
      .description(
        'List config-first plan and billing options for a selected OS row.'
      )
      .requiredOption(
        '--display-category <displayCategory>',
        'Node display category, for example "Linux Virtual Node".'
      )
      .requiredOption(
        '--category <category>',
        'OS category, for example "Ubuntu".'
      )
      .requiredOption(
        '--os <os>',
        'Operating system family, for example "Ubuntu".'
      )
      .requiredOption('--os-version <osVersion>', 'Operating system version.')
      .addOption(
        new Option(
          '--billing-type <billingType>',
          'Filter discovery output to hourly, committed, or both.'
        )
          .choices(NODE_CATALOG_BILLING_TYPE_CHOICES)
          .default('all')
      )
      .option(
        '--family <family>',
        'Optional family label returned by the catalog, for example "CPU Intensive 3rd Generation".'
      )
      .option(
        '--gpu-type <gpuType>',
        'Only plans with this GPU card, for example A100 or Nvidia-T4. GPU rows use --display-category GPU --category Gpu.'
      )
      .option('--min-vcpu <count>', 'Only plans with at least this many vCPUs.')
      .option('--min-ram <gb>', 'Only plans with at least this much RAM in GB.')
  ).action(
    async (options: NodeCatalogPlansOptions, commandInstance: Command) => {
      const result = await service.listCatalogPlans(options);
      runtime.stdout.write(
        renderNodeResult(
          result,
          commandInstance.optsWithGlobals<GlobalOptions>().json ?? false
        )
      );
    }
  );

  command.action(() => {
    command.outputHelp();
  });

  return command;
}

function collectOptionValue(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function toOptionArray(value: string[] | string | undefined): string[] {
  if (value === undefined) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}
