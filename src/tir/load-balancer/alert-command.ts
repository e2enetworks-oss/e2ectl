import type { Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';
import type { TirLoadBalancerAlertService } from './alert-service.js';
import { addForce, collect, group, ID, type Write } from './command-flags.js';
import type {
  TirLoadBalancerAlertOptions,
  TirLoadBalancerContextOptions
} from './types.js';

export function buildAlertCommand(
  service: TirLoadBalancerAlertService,
  write: Write
): Command {
  const alert = group(
    'alert',
    `Alerts on a load balancer. Create the alert with ${formatTirCommand('alert create --resource-type load-balancer')}.`
  );
  addTirContextOptions(
    alert
      .command('list')
      .description(
        'List the alerts attached to a load balancer. A new one already carries a few default alerts.'
      )
      .argument(ID)
  ).action(
    async (
      id: string,
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.alertList(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    alert
      .command('attach')
      .description('Attach alerts to a running load balancer.')
      .argument(ID)
      .requiredOption(
        '--alert-id <id>',
        `An alert from ${formatTirCommand('alert list --resource-type load-balancer')}. Comma-separated or repeated.`,
        collect
      )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerAlertOptions,
      commandInstance: Command
    ) => {
      write(await service.alertAttach(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      alert
        .command('detach')
        .description(
          'Detach alerts; the alerts themselves are kept. Always asks.'
        )
        .argument(ID)
        .requiredOption(
          '--alert-id <id>',
          'An attached alert. Comma-separated or repeated.',
          collect
        )
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerAlertOptions,
      commandInstance: Command
    ) => {
      write(await service.alertDetach(id, options), commandInstance);
    }
  );
  return alert;
}
