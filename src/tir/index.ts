import { Command } from 'commander';

import type { CliRuntime } from '../app/runtime.js';
import { buildTirAccountCommand } from './account/index.js';
import {
  buildTirConfigureCommand,
  buildTirProjectCommand
} from './project/index.js';
import { buildTirContainerCommand } from './container/index.js';
import { buildTirVmCommand } from './vm/index.js';
import { buildTirSfsCommand } from './sfs/index.js';
import { buildTirPfsCommand } from './pfs/index.js';
import { buildTirDatasetCommand } from './dataset/index.js';
import { buildTirRegistryCommand } from './registry/index.js';
import { buildTirSshKeyCommand } from './ssh-key/index.js';
import { buildTirSecurityGroupCommand } from './security-group/index.js';
import {
  buildTirReservedIpCommand,
  buildTirVpcIpCommand
} from './reserved-ip/index.js';
import { buildTirVpcCommand } from './vpc/index.js';
import { buildTirStartupScriptCommand } from './startup-script/index.js';
import { buildTirTrainingClusterCommand } from './training-cluster/index.js';
import { buildTirAlertCommand } from './alert/index.js';
import { buildTirTokenCommand } from './token/index.js';
import { describeIdSources } from './id-sources.js';
import { limitLocations } from './locations.js';
import { buildTirKubernetesCommand } from './kubernetes/index.js';
import { buildTirTokenFactoryCommand } from './token-factory/index.js';
import { buildTirVectorDbCommand } from './vector-db/index.js';
import { buildTirParameterGroupCommand } from './parameter-group/index.js';
import { buildTirDatabaseCommand } from './database/index.js';
import { buildTirModelLibraryCommand } from './model-library/index.js';
import { buildTirModelCommand } from './model/index.js';
import { buildTirExternalIntegrationCommand } from './external-integration/index.js';
import { buildTirEndpointCommand } from './endpoint/index.js';
import { buildTirAutoscaleGroupCommand } from './autoscale-group/index.js';
import { buildTirLoadBalancerCommand } from './load-balancer/index.js';
import { buildTirFirewallCommand } from './firewall/index.js';
import { buildTirPrivateClusterCommand } from './private-cluster/index.js';

export function buildTirCommand(runtime: CliRuntime): Command {
  const command = new Command('tir').description(
    'Manage E2E TIR (AI platform) resources. Start with tir account list, tir project list and tir configure.'
  );

  command.helpCommand('help [command]', 'Show help for a tir command');

  command.addCommand(buildTirAccountCommand(runtime));
  command.addCommand(buildTirProjectCommand(runtime));
  command.addCommand(buildTirConfigureCommand(runtime));
  command.addCommand(buildTirContainerCommand(runtime));
  command.addCommand(buildTirVmCommand(runtime));
  command.addCommand(buildTirSfsCommand(runtime));
  command.addCommand(buildTirPfsCommand(runtime));
  command.addCommand(buildTirDatasetCommand(runtime));
  command.addCommand(buildTirRegistryCommand(runtime));
  command.addCommand(buildTirSshKeyCommand(runtime));
  command.addCommand(buildTirSecurityGroupCommand(runtime));
  command.addCommand(buildTirReservedIpCommand(runtime));
  command.addCommand(buildTirVpcIpCommand(runtime));
  command.addCommand(buildTirVpcCommand(runtime));
  command.addCommand(buildTirStartupScriptCommand(runtime));
  command.addCommand(buildTirTrainingClusterCommand(runtime));
  command.addCommand(buildTirAlertCommand(runtime));
  command.addCommand(buildTirTokenCommand(runtime));
  command.addCommand(buildTirKubernetesCommand(runtime));
  command.addCommand(buildTirTokenFactoryCommand(runtime));
  command.addCommand(buildTirVectorDbCommand(runtime));
  command.addCommand(buildTirParameterGroupCommand(runtime));
  command.addCommand(buildTirDatabaseCommand(runtime));
  command.addCommand(buildTirModelLibraryCommand(runtime));
  command.addCommand(buildTirModelCommand(runtime));
  command.addCommand(buildTirExternalIntegrationCommand(runtime));
  command.addCommand(buildTirEndpointCommand(runtime));
  command.addCommand(buildTirAutoscaleGroupCommand(runtime));
  command.addCommand(buildTirLoadBalancerCommand(runtime));
  command.addCommand(buildTirFirewallCommand(runtime));
  command.addCommand(buildTirPrivateClusterCommand(runtime));

  describeIdSources(command);
  limitLocations(command, runtime.store);

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
