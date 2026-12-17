import type { Command } from 'commander';

import {
  joinWords,
  LOCATIONS,
  resolveStoredTirCredentials,
  type CredentialResolutionStore
} from '../config/index.js';
import { CliError, EXIT_CODES } from '../core/errors.js';

const DELHI_AND_CHENNAI = ['Delhi', 'Chennai'];

// The commands of products the console offers in Delhi and Chennai but not
// in Chennai3. A key covers every command below it, and the longest key wins.
// Opening one of them in Chennai3 is deleting its line here. PFS has its own,
// narrower rule (assertPfsLocation).
const NOT_IN_CHENNAI3: Record<string, string> = {
  'autoscale-group': 'Auto Scaling Groups are',
  'container vpc-ip': 'VPC IPs are',
  database: 'Databases are',
  'endpoint vpc-ip': 'VPC IPs are',
  firewall: 'Firewalls are',
  kubernetes: 'Kubernetes is',
  'load-balancer': 'Load balancers are',
  'parameter-group': 'Database parameter groups are',
  'training-cluster vpc': 'VPC is',
  'training-cluster vpc-ip': 'VPC IPs are',
  'vector-db': 'Vector Database is',
  vm: 'VMs are',
  'vm snapshot': 'VM snapshots are',
  vpc: 'VPC is',
  'vpc-ip': 'VPC IPs are'
};

// Refuses those commands in Chennai3 before anything is asked or sent, and
// names only their own locations in their --location help.
export function limitLocations(
  tir: Command,
  store: CredentialResolutionStore
): void {
  describeLocations(tir, tir);
  tir.hook('preAction', async (_tir, command) => {
    const subject = limitedSubject(tir, command);
    if (subject === undefined) {
      return;
    }
    // A profile or key that cannot be read is reported by the command itself,
    // and so is a location TIR does not have.
    const location = await resolveStoredTirCredentials(
      store,
      command.opts(),
      'auth'
    ).then(
      (credentials) => credentials.location,
      () => undefined
    );
    if (LOCATIONS.tir.some((known) => known === location)) {
      assertOfferedIn(subject, DELHI_AND_CHENNAI, location);
    }
  });
}

// The one refusal for a product that is not offered in the chosen location.
// `subject` carries its verb: "VMs are", "PFS is".
export function assertOfferedIn(
  subject: string,
  locations: readonly string[],
  location: string | undefined,
  nextStep = 'Add --location to this command. The same project works there.'
): void {
  const current = location?.trim().toLowerCase();
  if (locations.some((offered) => offered.toLowerCase() === current)) {
    return;
  }
  throw new CliError(
    `${subject} offered in ${joinWords(locations)} only. Use --location ${joinWords(locations, 'or')}.`,
    { code: 'USAGE', exitCode: EXIT_CODES.usage, suggestion: nextStep }
  );
}

function limitedSubject(tir: Command, command: Command): string | undefined {
  // A bare group only prints its help.
  if (command.commands.length > 0) {
    return undefined;
  }
  const path: string[] = [];
  for (
    let step: Command | null = command;
    step !== null && step !== tir;
    step = step.parent
  ) {
    path.unshift(step.name());
  }

  const options = command.opts<{ resourceType?: string; vmId?: string }>();
  // An alert type is named like the command of its product.
  if (path.join(' ') === 'alert create') {
    return NOT_IN_CHENNAI3[options.resourceType ?? ''];
  }
  if (path.join(' ') === 'reserved-ip reserve' && options.vmId !== undefined) {
    return NOT_IN_CHENNAI3.vm;
  }
  return (
    NOT_IN_CHENNAI3[path.slice(0, 2).join(' ')] ??
    NOT_IN_CHENNAI3[path.slice(0, 1).join(' ')]
  );
}

function describeLocations(tir: Command, command: Command): void {
  const offered =
    command.parent?.name() === 'pfs'
      ? ['Delhi']
      : limitedSubject(tir, command) !== undefined
        ? DELHI_AND_CHENNAI
        : undefined;
  const option = command.options.find(({ long }) => long === '--location');
  if (offered !== undefined && option !== undefined) {
    option.description = `TIR location for this command: ${joinWords(offered, 'or')}.`;
  }
  for (const child of command.commands) {
    describeLocations(tir, child);
  }
}
