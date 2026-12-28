import { Option, type Command } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import { formatTirCommand } from '../api.js';
import {
  addForce,
  addWait,
  example,
  group,
  ID,
  PRODUCT,
  type Write
} from './command-flags.js';
import {
  LOAD_BALANCER_DOMAIN_WAIT_TIMEOUT,
  type TirLoadBalancerDomainService
} from './domain-service.js';
import type {
  TirLoadBalancerCertificateCreateOptions,
  TirLoadBalancerContextOptions,
  TirLoadBalancerDomainAddOptions,
  TirLoadBalancerDomainGetOptions,
  TirLoadBalancerForceOptions
} from './types.js';

export function buildDomainCommand(
  service: TirLoadBalancerDomainService,
  write: Write
): Command {
  const domain = group(
    'domain',
    'Your own domain on a load balancer, beside its E2E address. Free of charge.'
  );
  addTirContextOptions(
    addWait(
      domain
        .command('get')
        .description(
          'Show the custom domain and its status. Each check is what requests a free certificate once your CNAME points here.'
        )
        .argument(ID),
      LOAD_BALANCER_DOMAIN_WAIT_TIMEOUT,
      'Keep checking until the domain is active or failed.'
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerDomainGetOptions,
      commandInstance: Command
    ) => {
      write(await service.domainGet(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      domain
        .command('add')
        .description(
          'Add or replace the custom domain. A free certificate (Chennai only) turns HTTP on and asks first; elsewhere upload one with certificate create.'
        )
        .argument(ID)
        .requiredOption(
          '--domain <name>',
          'Your domain, such as api.example.com.'
        )
        .addOption(
          new Option(
            '--cert-mode <mode>',
            'acme: a free certificate (default in Chennai); upload: one you uploaded (default elsewhere).'
          ).choices(['acme', 'upload'])
        )
        .option(
          '--certificate-id <id>',
          `With --cert-mode upload: a certificate from ${formatTirCommand(`${PRODUCT} certificate list`)}.`
        )
        .addHelpText(
          'after',
          example(
            'domain add 9001 --domain api.example.com --cert-mode upload --certificate-id 41'
          )
        )
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerDomainAddOptions,
      commandInstance: Command
    ) => {
      write(await service.domainAdd(id, options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      domain
        .command('remove')
        .description(
          'Remove the custom domain; the E2E address keeps working. Always asks.'
        )
        .argument(ID)
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerForceOptions,
      commandInstance: Command
    ) => {
      write(await service.domainRemove(id, options), commandInstance);
    }
  );
  return domain;
}

export function buildCertificateCommand(
  service: TirLoadBalancerDomainService,
  write: Write
): Command {
  const certificate = group(
    'certificate',
    'TLS certificates you upload for custom domains, shared by the whole project. Free of charge.'
  );
  addTirContextOptions(
    certificate
      .command('list')
      .description(
        'List the project certificates with their domains, expiry and the load balancers using them.'
      )
  ).action(
    async (
      options: TirLoadBalancerContextOptions,
      commandInstance: Command
    ) => {
      write(await service.certificateList(options), commandInstance);
    }
  );
  addTirContextOptions(
    certificate
      .command('create')
      .description(
        'Upload a PEM certificate chain and its unencrypted private key. The key is never shown again.'
      )
      .requiredOption('--name <name>', 'Name, unique in the project.')
      .requiredOption(
        '--cert-file <path>',
        'The PEM chain, leaf first, or - for stdin.'
      )
      .option(
        '--private-key-file <path>',
        'The PEM private key, or - for stdin. Left out in a terminal, it is asked for without echo.'
      )
      .addHelpText(
        'after',
        example(
          'certificate create --name star-example --cert-file ./chain.pem --private-key-file ./key.pem'
        )
      )
  ).action(
    async (
      options: TirLoadBalancerCertificateCreateOptions,
      commandInstance: Command
    ) => {
      write(await service.certificateCreate(options), commandInstance);
    }
  );
  addTirContextOptions(
    addForce(
      certificate
        .command('delete')
        .description('Delete a certificate no load balancer uses. Always asks.')
        .argument('<certificateId>')
    )
  ).action(
    async (
      id: string,
      options: TirLoadBalancerForceOptions,
      commandInstance: Command
    ) => {
      write(await service.certificateDelete(id, options), commandInstance);
    }
  );
  return certificate;
}
