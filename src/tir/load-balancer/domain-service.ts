// The custom domain on a load balancer and the project's uploaded
// certificates it can use.
import { AppError } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { readTextInput } from '../../core/text-input.js';
import { waitForStatus, type WaitForStatusResult } from '../../core/waiter.js';
import { afterWrite, formatTirCommand, withDoneIds } from '../api.js';
import {
  assertBeenReady,
  assertWritable,
  confirm,
  errorContext,
  pollInterval,
  read,
  readBalancer,
  readContext
} from './balancer.js';
import type { TirLoadBalancerClient } from './client.js';
import {
  certificateError,
  cmd,
  explainError,
  lbError,
  usageError
} from './errors.js';
import { toCertificateItem, toDomainItem } from './mappers.js';
import {
  normalizeDomain,
  normalizeLoadBalancerId,
  readTimeout,
  requiredText
} from './settings.js';
import type {
  TirLoadBalancerCertificateCreateCommandResult,
  TirLoadBalancerCertificateCreateOptions,
  TirLoadBalancerCertificateDeleteCommandResult,
  TirLoadBalancerCertificateListCommandResult,
  TirLoadBalancerContextOptions,
  TirLoadBalancerDomainAddCommandResult,
  TirLoadBalancerDomainAddOptions,
  TirLoadBalancerDomainRemoveCommandResult,
  TirLoadBalancerDomainGetCommandResult,
  TirLoadBalancerDomainGetOptions,
  TirLoadBalancerDomainItem,
  TirLoadBalancerForceOptions,
  TirLoadBalancerRuntime
} from './types.js';

export const LOAD_BALANCER_DOMAIN_WAIT_TIMEOUT = '10m';

const DNS_INTERVAL_MS = 30_000;
const ISSUING_INTERVAL_MS = 10_000;
const MAX_KEY_LINES = 500;
const ACME_LOCATION = 'Chennai';
const PEM_KEY_END = /-----END [A-Z0-9 ]*KEY-----/;

export class TirLoadBalancerDomainService {
  constructor(private readonly runtime: TirLoadBalancerRuntime) {}

  async domainGet(
    loadBalancerId: string,
    options: TirLoadBalancerDomainGetOptions
  ): Promise<TirLoadBalancerDomainGetCommandResult> {
    const timeoutMs = readTimeout(options, LOAD_BALANCER_DOMAIN_WAIT_TIMEOUT);
    const context = await readContext(this.runtime, options);
    const id = normalizeLoadBalancerId(loadBalancerId);
    const readDomain = async (): Promise<TirLoadBalancerDomainItem | null> =>
      toDomainItem(
        await read(
          () => context.client.getDomain(id),
          errorContext(context, id)
        )
      );
    const item = await readDomain();
    const result = { action: 'domain-get' as const, load_balancer_id: id };
    if (
      timeoutMs === undefined ||
      item === null ||
      item.status === 'active' ||
      item.status === 'failed'
    ) {
      return {
        ...result,
        item,
        waited:
          timeoutMs !== undefined && item !== null && isDomainDone(item, id)
      };
    }
    // Each read is what moves the domain on: it checks the DNS and asks for
    // the certificate once the CNAME points here.
    const deadline = Date.now() + timeoutMs;
    let latest: TirLoadBalancerDomainItem | null = item;
    for (const phase of ['pending_dns', 'issuing'] as const) {
      if (latest?.status !== phase) {
        continue;
      }
      const waited:
        WaitForStatusResult<TirLoadBalancerDomainItem | null> | undefined =
        await waitForStatus<TirLoadBalancerDomainItem | null>({
          describe: (value) => value?.status ?? 'removed',
          isDone: (value) => value?.status !== phase,
          isFailed: () => false,
          label: `Domain ${item.domain}`,
          poll: {
            intervalMs: pollInterval(
              this.runtime,
              phase === 'pending_dns' ? DNS_INTERVAL_MS : ISSUING_INTERVAL_MS
            ),
            timeoutMs: Math.max(deadline - Date.now(), 1)
          },
          progress: (line) => {
            this.runtime.stderr.write(line);
          },
          read: readDomain
        });
      if (waited === undefined) {
        throw lbError(
          'TIR_WAIT_TIMEOUT',
          `Domain ${item.domain} on load balancer ${id} is still ${phase}.`,
          phase === 'pending_dns'
            ? `Check that ${item.domain} is a CNAME for ${item.cname_target ?? 'the load balancer address'}, then run ${cmd(`domain get ${id} --wait`)} again.`
            : `Run ${cmd(`domain get ${id} --wait`)} again in a few minutes.`
        );
      }
      latest = waited.value;
    }
    return {
      ...result,
      item: latest,
      waited: latest !== null && isDomainDone(latest, id)
    };
  }

  // eslint-disable-next-line eslint/complexity
  async domainAdd(
    loadBalancerId: string,
    options: TirLoadBalancerDomainAddOptions
  ): Promise<TirLoadBalancerDomainAddCommandResult> {
    const domain = normalizeDomain(options.domain);
    const certificateId =
      options.certificateId === undefined
        ? undefined
        : normalizePositiveId(
            options.certificateId,
            'Certificate ID',
            '--certificate-id'
          );
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'given a custom domain');
    const location = balancer.credentials.location ?? '';
    const mode =
      options.certMode ?? (location === ACME_LOCATION ? 'acme' : 'upload');
    if (mode === 'acme' && location !== ACME_LOCATION) {
      throw usageError(
        `A free certificate is offered in ${ACME_LOCATION} only.`,
        `Upload your own with ${cmd('certificate create')}, then pass --cert-mode upload --certificate-id <id>.`
      );
    }
    if (mode === 'upload' && certificateId === undefined) {
      throw usageError(
        '--cert-mode upload needs --certificate-id.',
        `Pass a certificate id from ${cmd('certificate list')}.`
      );
    }
    if (mode === 'acme' && certificateId !== undefined) {
      throw usageError(
        '--certificate-id is for --cert-mode upload.',
        'Leave --certificate-id out for a free certificate.'
      );
    }
    const context = errorContext(balancer, balancer.id);
    if (certificateId !== undefined) {
      const certificates = await read(
        () => balancer.client.listCertificates(),
        context
      );
      const certificate = certificates.find((row) => row.id === certificateId);
      if (certificate === undefined) {
        throw lbError(
          'TIR_NOT_FOUND',
          `Certificate ${certificateId} was not found in this project.`,
          `Run ${cmd('certificate list')}.`
        );
      }
      if (certificate.is_expired === true) {
        throw usageError(
          `Certificate ${certificateId} has expired.`,
          `Upload a current one with ${cmd('certificate create')}.`
        );
      }
      if (!covers(certificate.domains ?? [], domain)) {
        throw usageError(
          `Certificate ${certificateId} does not cover ${domain}.`,
          `Pick a certificate for ${domain} from ${cmd('certificate list')}.`
        );
      }
    }
    const existing = toDomainItem(
      await read(() => balancer.client.getDomain(balancer.id), context)
    );
    const questions: string[] = [];
    if (existing !== null && existing.domain !== domain) {
      questions.push(
        `Replace ${existing.domain} with ${domain}? Traffic to ${existing.domain} stops and any certificate issued for it is removed.`
      );
    }
    const protocols = (balancer.raw.frontend_protocols ?? []).map((value) =>
      value.toUpperCase()
    );
    if (
      mode === 'acme' &&
      protocols.length > 0 &&
      !protocols.includes('HTTP')
    ) {
      questions.push(
        'Adding a free certificate turns on HTTP (port 80) and redirects it to HTTPS, and keeps it on while this domain is attached.'
      );
    }
    const result = {
      action: 'domain-add' as const,
      load_balancer_id: balancer.id,
      waited: false as const
    };
    if (
      questions.length > 0 &&
      !(await confirm(
        this.runtime,
        options.force,
        `${questions.join(' ')} Continue?`
      ))
    ) {
      return { ...result, cancelled: true, changed: false, item: existing };
    }
    let raw: Awaited<ReturnType<TirLoadBalancerClient['setDomain']>>;
    try {
      raw = await balancer.client.setDomain(balancer.id, {
        cert_mode: mode,
        domain,
        ...(certificateId === undefined
          ? {}
          : { certificate_id: certificateId })
      });
    } catch (error: unknown) {
      const explained = explainError(error, { ...context, name: domain });
      throw explained instanceof AppError &&
        explained.code === 'TIR_WRITE_UNCERTAIN'
        ? withDoneIds(explained, [balancer.id])
        : explained;
    }
    const item = toDomainItem(raw);
    const warnings =
      item?.status === 'pending_dns'
        ? [
            `Create a CNAME from ${domain} to ${item.cname_target ?? balancer.raw.domain ?? 'the load balancer address'}, then run \`${formatTirCommand(`load-balancer domain get ${balancer.id}`)}\`; the certificate is requested when that check sees your DNS.`
          ]
        : [];
    return {
      ...result,
      cancelled: false,
      changed: true,
      item,
      ...(warnings.length === 0 ? {} : { warnings })
    };
  }

  async domainRemove(
    loadBalancerId: string,
    options: TirLoadBalancerForceOptions
  ): Promise<TirLoadBalancerDomainRemoveCommandResult> {
    const balancer = await readBalancer(this.runtime, loadBalancerId, options);
    assertWritable(balancer);
    assertBeenReady(balancer, 'changed');
    const context = errorContext(balancer, balancer.id);
    const existing = toDomainItem(
      await read(() => balancer.client.getDomain(balancer.id), context)
    );
    if (existing === null) {
      throw lbError(
        'TIR_NOT_FOUND',
        `Load balancer ${balancer.id} has no custom domain.`,
        `Check ${cmd(`domain get ${balancer.id}`)}.`
      );
    }
    const result = {
      action: 'domain-remove' as const,
      load_balancer_id: balancer.id,
      waited: false as const
    };
    if (
      !(await confirm(
        this.runtime,
        options.force,
        `Remove custom domain ${existing.domain} from load balancer ${balancer.id}? Traffic to it stops; the balancer keeps answering on ${balancer.raw.domain ?? existing.cname_target ?? 'its own address'}. Continue?`
      ))
    ) {
      return { ...result, cancelled: true };
    }
    try {
      await balancer.client.deleteDomain(balancer.id);
    } catch (error: unknown) {
      throw explainError(error, context);
    }
    return { ...result, cancelled: false };
  }

  async certificateList(
    options: TirLoadBalancerContextOptions
  ): Promise<TirLoadBalancerCertificateListCommandResult> {
    const context = await readContext(this.runtime, options);
    const rows = await read(
      () => context.client.listCertificates(),
      errorContext(context)
    );
    return { action: 'certificate-list', items: rows.map(toCertificateItem) };
  }

  async certificateCreate(
    options: TirLoadBalancerCertificateCreateOptions
  ): Promise<TirLoadBalancerCertificateCreateCommandResult> {
    const name = requiredText(options.name, '--name');
    const chain = (await readTextInput(options.certFile, '--cert-file')).trim();
    if (chain === '') {
      throw usageError(
        'The --cert-file is empty.',
        'Pass the PEM certificate chain with --cert-file.'
      );
    }
    const key = await this.privateKey(options.privateKeyFile);
    const context = await readContext(this.runtime, options);
    let created: Awaited<
      ReturnType<TirLoadBalancerClient['createCertificate']>
    >;
    try {
      // The body omits source, so the upload default applies.
      created = await context.client.createCertificate({
        cert_chain: chain,
        name,
        private_key: key
      });
    } catch (error: unknown) {
      throw certificateError(
        explainError(error, {
          ...errorContext(context),
          kind: 'certificate',
          name
        })
      );
    }
    const item = await afterWrite(created.id, () =>
      Promise.resolve(toCertificateItem(created))
    );
    return { action: 'certificate-create', items: [item], waited: false };
  }

  async certificateDelete(
    certificateId: string,
    options: TirLoadBalancerForceOptions
  ): Promise<TirLoadBalancerCertificateDeleteCommandResult> {
    const id = normalizePositiveId(
      certificateId,
      'Certificate ID',
      '<certificateId>'
    );
    const context = await readContext(this.runtime, options);
    const certificate = (
      await read(() => context.client.listCertificates(), errorContext(context))
    ).find((row) => row.id === id);
    if (certificate === undefined) {
      throw lbError(
        'TIR_NOT_FOUND',
        `Certificate ${id} was not found in this project.`,
        `Run ${cmd('certificate list')}.`
      );
    }
    const users = certificate.in_use_by ?? [];
    if (users.length > 0) {
      throw lbError(
        'TIR_LOAD_BALANCER_CERT_IN_USE',
        `Certificate ${id} is used by load balancer ${users.join(', ')}.`,
        `Remove the custom domain that uses it first: ${cmd(`domain remove ${users[0] ?? ''}`)}.`
      );
    }
    const result = {
      action: 'certificate-delete' as const,
      certificate_id: id,
      waited: false as const
    };
    if (
      !(await confirm(
        this.runtime,
        options.force,
        `Delete certificate ${certificate.name}? The private key cannot be recovered. Continue?`
      ))
    ) {
      return { ...result, cancelled: true };
    }
    try {
      await context.client.deleteCertificate(id);
    } catch (error: unknown) {
      throw explainError(error, errorContext(context));
    }
    return { ...result, cancelled: false };
  }

  private async privateKey(path: string | undefined): Promise<string> {
    if (path !== undefined) {
      const key = (await readTextInput(path, '--private-key-file')).trim();
      if (key === '') {
        throw usageError(
          'The --private-key-file is empty.',
          'Pass the PEM private key with --private-key-file <path|->.'
        );
      }
      return key;
    }
    if (!this.runtime.isInteractive) {
      throw usageError(
        'A certificate needs its private key.',
        'Pass --private-key-file <path|-> (never the key on the command line).'
      );
    }
    // A PEM key spans many lines: read hidden lines until its END line.
    const lines: string[] = [];
    for (let count = 0; count < MAX_KEY_LINES; count += 1) {
      const line = await this.runtime.promptSecret(
        count === 0 ? 'Private key (PEM, ends at its END line): ' : ''
      );
      if (count === 0 && line.trim() === '') {
        throw usageError(
          'The private key cannot be empty.',
          'Paste the PEM private key, or pass --private-key-file <path|->.'
        );
      }
      lines.push(line);
      if (PEM_KEY_END.test(line)) {
        return lines.join('\n').trim();
      }
    }
    throw usageError(
      'The private key has no END line.',
      'Pass the key with --private-key-file <path|-> instead.'
    );
  }
}

// A certificate covers a name exactly, or through a one-level wildcard.
function covers(domains: string[], domain: string): boolean {
  return domains.some((entry) => {
    const san = entry.toLowerCase();
    if (san === domain) {
      return true;
    }
    return (
      san.startsWith('*.') &&
      domain.endsWith(san.slice(1)) &&
      domain.split('.').length === san.split('.').length
    );
  });
}

// A finished domain is active; a failed one is an error.
function isDomainDone(item: TirLoadBalancerDomainItem, id: number): boolean {
  if (item.status === 'failed') {
    throw lbError(
      'TIR_LOAD_BALANCER_DOMAIN_FAILED',
      `The certificate for ${item.domain} could not be issued${item.reason === '' ? '' : `: ${item.reason}`}`,
      `Check the CNAME, then add the domain again with ${cmd(`domain add ${id} --domain ${item.domain}`)}.`
    );
  }
  return item.status === 'active';
}
