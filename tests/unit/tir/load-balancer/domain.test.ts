import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  apiError,
  CERTIFICATE,
  createHarness,
  domain,
  failureOf,
  lb,
  PLATFORM_HOST
} from './harness.js';

const KEY =
  '-----BEGIN PRIVATE KEY-----\nMIIEexamplekeymaterial\n-----END PRIVATE KEY-----';

function pemFiles(): { chain: string; key: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'lb-cert-'));
  const chain = path.join(dir, 'chain.pem');
  const key = path.join(dir, 'key.pem');
  writeFileSync(chain, `${CERTIFICATE.cert_chain}\n`);
  writeFileSync(key, `${KEY}\n`);
  return { chain, key };
}

describe('tir load-balancer domain get', () => {
  it('shows no domain, or the domain with its certificate', async () => {
    const none = await createHarness();
    expect(await none.run(['domain', 'get', '9001'])).toEqual({
      action: 'domain-get',
      item: null,
      load_balancer_id: 9001,
      waited: false
    });
    expect(await none.run(['domain', 'get', '9001'], { json: false })).toBe(
      'No custom domain.\n'
    );

    const harness = await createHarness({
      client: { getDomain: vi.fn(() => Promise.resolve(domain())) }
    });
    const result = (await harness.run(['domain', 'get', '9001'])) as {
      item: Record<string, unknown>;
    };
    expect(result.item).toMatchObject({
      certificate: { id: 41, managed: false, source: 'uploaded' },
      cname_target: PLATFORM_HOST,
      domain: 'api.example.com',
      status: 'active'
    });
    expect(JSON.stringify(result)).not.toContain('BEGIN CERTIFICATE');
    expect(
      await harness.run(['domain', 'get', '9001'], { json: false })
    ).toContain(`Platform Address:`);
  });

  it('waits through pending DNS and issuing to active', async () => {
    const reads = [
      domain({ status: 'pending_dns' }),
      domain({ status: 'pending_dns' }),
      domain({ status: 'issuing' }),
      domain({ status: 'active' })
    ];
    const harness = await createHarness({
      client: {
        getDomain: vi.fn(() => Promise.resolve(reads.shift() ?? domain()))
      }
    });

    const result = await harness.run(['domain', 'get', '9001', '--wait']);

    expect(result).toMatchObject({ item: { status: 'active' }, waited: true });
    expect(harness.client.getDomain).toHaveBeenCalledTimes(4);
    expect(harness.stderr.buffer).toContain('Domain api.example.com: issuing');
  });

  it('fails a wait that ends failed, and one that never leaves pending', async () => {
    const failed = await createHarness({
      client: {
        getDomain: vi
          .fn()
          .mockResolvedValueOnce(domain({ status: 'issuing' }))
          .mockResolvedValue(
            domain({ reason: 'DNS problem: NXDOMAIN', status: 'failed' })
          )
      }
    });
    const error = await failureOf(
      failed.run(['domain', 'get', '9001', '--wait'])
    );
    expect(error.code).toBe('TIR_LOAD_BALANCER_DOMAIN_FAILED');
    expect(error.message).toContain('DNS problem: NXDOMAIN');

    const stuck = await createHarness({
      client: {
        getDomain: vi.fn(() =>
          Promise.resolve(domain({ status: 'pending_dns' }))
        )
      }
    });
    const timeout = await failureOf(
      stuck.run(['domain', 'get', '9001', '--wait', '--wait-timeout', '1s'])
    );
    expect(timeout.code).toBe('TIR_WAIT_TIMEOUT');
    expect(timeout.suggestion).toContain(`CNAME for ${PLATFORM_HOST}`);
  });

  it('hides an internal failure reason', async () => {
    const harness = await createHarness({
      client: {
        getDomain: vi.fn(() =>
          Promise.resolve(
            domain({ reason: 'cert-manager order failed', status: 'failed' })
          )
        )
      }
    });
    const result = (await harness.run(['domain', 'get', '9001'])) as {
      item: { reason: string };
    };
    expect(result.item.reason).not.toContain('cert-manager');
  });
});

describe('tir load-balancer domain attach', () => {
  it('attaches a free certificate in Chennai after asking about HTTP', async () => {
    const harness = await createHarness({
      client: {
        setDomain: vi.fn(() =>
          Promise.resolve(domain({ certificate: null, status: 'pending_dns' }))
        )
      },
      interactive: true,
      location: 'Chennai'
    });

    const output = await harness.run(
      ['domain', 'attach', '9001', '--domain', 'API.Example.com.'],
      { json: false }
    );

    expect(harness.confirm).toHaveBeenCalledWith(
      'Adding a free certificate turns on HTTP (port 80) and redirects it to HTTPS, and keeps it on while this domain is attached. Continue?'
    );
    expect(harness.client.setDomain).toHaveBeenCalledWith(9001, {
      cert_mode: 'acme',
      domain: 'api.example.com'
    });
    expect(harness.stderr.buffer).toContain(
      `Create a CNAME from api.example.com to ${PLATFORM_HOST}`
    );
    expect(output).toContain(
      'Next: e2ectl tir load-balancer domain get 9001 --wait'
    );

    const json = await createHarness({
      client: {
        setDomain: vi.fn(() =>
          Promise.resolve(domain({ certificate: null, status: 'pending_dns' }))
        )
      },
      location: 'Chennai'
    });
    expect(
      await json.run([
        'domain',
        'attach',
        '9001',
        '--domain',
        'api.example.com',
        '--force'
      ])
    ).toMatchObject({
      changed: true,
      warnings: [
        expect.stringContaining('the certificate is requested') as unknown
      ]
    });
  });

  it('attaches an uploaded certificate elsewhere, checking it first', async () => {
    const harness = await createHarness();

    expect(
      await harness.run([
        'domain',
        'attach',
        '9001',
        '--domain',
        'api.example.com',
        '--certificate-id',
        '41'
      ])
    ).toMatchObject({ action: 'domain-attach', item: { status: 'active' } });
    expect(harness.client.setDomain).toHaveBeenCalledWith(9001, {
      cert_mode: 'upload',
      certificate_id: 41,
      domain: 'api.example.com'
    });
    expect(harness.confirm).not.toHaveBeenCalled();
  });

  it('refuses bad domains and modes before the write', async () => {
    const harness = await createHarness({
      client: {
        listCertificates: vi.fn(() =>
          Promise.resolve([
            CERTIFICATE,
            { ...CERTIFICATE, id: 43, is_expired: true }
          ])
        )
      }
    });
    const cases: [string[], string][] = [
      [['--domain', 'localhost'], 'USAGE'],
      [['--domain', 'shop.e2enetworks.net', '--certificate-id', '41'], 'USAGE'],
      [['--domain', 'api.example.com', '--cert-mode', 'acme'], 'USAGE'],
      [['--domain', 'api.example.com'], 'USAGE'],
      [['--domain', 'api.example.com', '--certificate-id', '43'], 'USAGE'],
      [['--domain', 'a.b.other.org', '--certificate-id', '41'], 'USAGE'],
      [['--domain', 'deep.api.example.com', '--certificate-id', '41'], 'USAGE'],
      [
        ['--domain', 'api.example.com', '--certificate-id', '99'],
        'TIR_NOT_FOUND'
      ]
    ];
    for (const [args, code] of cases) {
      const error = await failureOf(
        harness.run(['domain', 'attach', '9001', ...args])
      );
      expect(error.code, args.join(' ')).toBe(code);
    }
    const chennai = await createHarness({ location: 'Chennai' });
    expect(
      (
        await failureOf(
          chennai.run([
            'domain',
            'attach',
            '9001',
            '--domain',
            'api.example.com',
            '--cert-mode',
            'acme',
            '--certificate-id',
            '41'
          ])
        )
      ).exitCode
    ).toBe(2);
    expect(harness.client.setDomain).not.toHaveBeenCalled();
  });

  it('asks before replacing another domain', async () => {
    const harness = await createHarness({
      client: {
        getDomain: vi.fn(() =>
          Promise.resolve(domain({ domain: 'old.example.com' }))
        )
      },
      confirm: false,
      interactive: true
    });

    expect(
      await harness.run(
        [
          'domain',
          'attach',
          '9001',
          '--domain',
          'api.example.com',
          '--certificate-id',
          '41'
        ],
        { json: false }
      )
    ).toBe('Cancelled.\n');
    expect(harness.confirm).toHaveBeenCalledWith(
      'Replace old.example.com with api.example.com? Traffic to old.example.com stops and any certificate issued for it is removed. Continue?'
    );
    expect(harness.client.setDomain).not.toHaveBeenCalled();
  });

  it('reports a domain saved but not pushed as uncertain, with the balancer done', async () => {
    const harness = await createHarness({
      client: {
        setDomain: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'Failed to apply the custom domain to the load balancer. Please try again.'
            )
          )
        )
      }
    });

    const error = await failureOf(
      harness.run([
        'domain',
        'attach',
        '9001',
        '--domain',
        'api.example.com',
        '--certificate-id',
        '41'
      ])
    );

    expect(error.code).toBe('TIR_WRITE_UNCERTAIN');
    expect(error.doneIds).toEqual([9001]);
    expect(error.suggestion).toContain('domain get 9001');
  });

  it('maps a domain another balancer serves', async () => {
    const harness = await createHarness({
      client: {
        setDomain: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              "'api.example.com' is already attached to another load balancer."
            )
          )
        )
      }
    });
    const error = await failureOf(
      harness.run([
        'domain',
        'attach',
        '9001',
        '--domain',
        'api.example.com',
        '--certificate-id',
        '41'
      ])
    );
    expect(error.code).toBe('TIR_LOAD_BALANCER_DOMAIN_TAKEN');
    expect(error.doneIds).toBeUndefined();
  });

  it('needs a balancer that has been ready', async () => {
    const harness = await createHarness({
      client: {
        getLoadBalancer: vi.fn(() =>
          Promise.resolve(lb({ became_ready_at: null, status: 'Initializing' }))
        )
      }
    });
    expect(
      (
        await failureOf(
          harness.run([
            'domain',
            'attach',
            '9001',
            '--domain',
            'api.example.com'
          ])
        )
      ).code
    ).toBe('TIR_NOT_RUNNING');
  });
});

describe('tir load-balancer domain delete', () => {
  it('asks naming the address that keeps working', async () => {
    const harness = await createHarness({
      client: { getDomain: vi.fn(() => Promise.resolve(domain())) },
      interactive: true
    });

    expect(
      await harness.run(['domain', 'delete', '9001'], { json: false })
    ).toBe('Removed the custom domain from load balancer 9001.\n');
    expect(harness.confirm).toHaveBeenCalledWith(
      `Remove custom domain api.example.com from load balancer 9001? Traffic to it stops; the balancer keeps answering on ${PLATFORM_HOST}. Continue?`
    );
    expect(harness.client.deleteDomain).toHaveBeenCalledWith(9001);
  });

  it('says there is no domain to remove', async () => {
    const harness = await createHarness();
    const error = await failureOf(
      harness.run(['domain', 'delete', '9001', '--force'])
    );
    expect(error.code).toBe('TIR_NOT_FOUND');
    expect(error.message).toBe('Load balancer 9001 has no custom domain.');
  });
});

describe('tir load-balancer certificate', () => {
  it('lists certificates without their chain', async () => {
    const harness = await createHarness();
    const result = await harness.run(['certificate', 'list']);
    expect(result).toEqual({
      action: 'certificate-list',
      items: [
        {
          days_remaining: 170,
          domains: ['*.example.com', 'example.com'],
          fingerprint: 'AB:CD:EF',
          id: 41,
          in_use_by: [],
          is_expired: false,
          issuer: 'Example CA',
          key_type: 'RSA-2048',
          name: 'star-example',
          not_after: '2027-06-01T00:00:00Z',
          not_before: '2026-06-01T00:00:00Z',
          source: 'uploaded',
          status: 'active'
        }
      ]
    });
    expect(
      await harness.run(['certificate', 'list'], { json: false })
    ).toContain('*.example.com');
  });

  it('uploads the files without a source and never prints the key', async () => {
    const { chain, key } = pemFiles();
    const harness = await createHarness();

    const result = await harness.run([
      'certificate',
      'create',
      '--name',
      'star-example',
      '--cert-file',
      chain,
      '--private-key-file',
      key
    ]);

    expect(harness.client.createCertificate).toHaveBeenCalledWith({
      cert_chain: CERTIFICATE.cert_chain,
      name: 'star-example',
      private_key: KEY
    });
    expect(JSON.stringify(result)).not.toContain('PRIVATE KEY');
    expect(JSON.stringify(result)).not.toContain('BEGIN CERTIFICATE');
    expect(result).toMatchObject({
      action: 'certificate-create',
      items: [{ id: 42 }],
      waited: false
    });
  });

  it('reads a hidden key up to its END line in a terminal only', async () => {
    const { chain } = pemFiles();
    const lines = KEY.split('\n');
    const promptSecret = vi.fn(() => Promise.resolve(lines.shift() ?? ''));
    const harness = await createHarness({ interactive: true, promptSecret });

    await harness.run(
      ['certificate', 'create', '--name', 'c', '--cert-file', chain],
      { json: false }
    );

    expect(promptSecret).toHaveBeenCalledTimes(3);
    expect(harness.client.createCertificate).toHaveBeenCalledWith(
      expect.objectContaining({ private_key: KEY })
    );
    expect(harness.stdout.buffer).not.toContain('PRIVATE KEY');

    const scripted = await createHarness();
    const error = await failureOf(
      scripted.run([
        'certificate',
        'create',
        '--name',
        'c',
        '--cert-file',
        chain
      ])
    );
    expect(error.exitCode).toBe(2);
    expect(error.suggestion).toContain('--private-key-file');
  });

  it('refuses an empty key, a key with no END line and an empty chain', async () => {
    const { chain } = pemFiles();
    const empty = await createHarness({
      interactive: true,
      promptSecret: () => Promise.resolve('')
    });
    expect(
      (
        await failureOf(
          empty.run(
            ['certificate', 'create', '--name', 'c', '--cert-file', chain],
            {
              json: false
            }
          )
        )
      ).exitCode
    ).toBe(2);

    const endless = await createHarness({
      interactive: true,
      promptSecret: () => Promise.resolve('MIIEline')
    });
    expect(
      (
        await failureOf(
          endless.run(
            ['certificate', 'create', '--name', 'c', '--cert-file', chain],
            { json: false }
          )
        )
      ).message
    ).toBe('The private key has no END line.');

    const dir = mkdtempSync(path.join(tmpdir(), 'lb-cert-'));
    const blank = path.join(dir, 'blank.pem');
    writeFileSync(blank, '\n');
    const harness = await createHarness();
    for (const args of [
      ['--cert-file', blank, '--private-key-file', blank],
      ['--cert-file', chain, '--private-key-file', blank]
    ]) {
      expect(
        (
          await failureOf(
            harness.run(['certificate', 'create', '--name', 'c', ...args])
          )
        ).exitCode
      ).toBe(2);
    }
    expect(harness.client.createCertificate).not.toHaveBeenCalled();
  });

  it('maps a refused upload to a usage error and a taken name', async () => {
    const { chain, key } = pemFiles();
    const bad = await createHarness({
      client: {
        createCertificate: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              '{"private_key": ["The private key does not match the certificate."]}'
            )
          )
        )
      }
    });
    const error = await failureOf(
      bad.run([
        'certificate',
        'create',
        '--name',
        'c',
        '--cert-file',
        chain,
        '--private-key-file',
        key
      ])
    );
    expect(error.code).toBe('USAGE');
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain(
      'The private key does not match the certificate.'
    );
    expect(`${error.message} ${error.details.join(' ')}`).not.toContain(
      'examplekeymaterial'
    );

    const taken = await createHarness({
      client: {
        createCertificate: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'CERTIFICATE with the same name already exists in the Project.'
            )
          )
        )
      }
    });
    const takenError = await failureOf(
      taken.run([
        'certificate',
        'create',
        '--name',
        'c',
        '--cert-file',
        chain,
        '--private-key-file',
        key
      ])
    );
    expect(takenError.code).toBe('TIR_LOAD_BALANCER_NAME_TAKEN');
    expect(takenError.message).toBe(
      'A certificate named c already exists in this project.'
    );
  });

  it('deletes an unused certificate after asking, and refuses one in use', async () => {
    const harness = await createHarness({ interactive: true });
    expect(
      await harness.run(['certificate', 'delete', '41'], { json: false })
    ).toBe('Deleted certificate 41.\n');
    expect(harness.confirm).toHaveBeenCalledWith(
      'Delete certificate star-example? The private key cannot be recovered. Continue?'
    );

    const used = await createHarness({
      client: {
        listCertificates: vi.fn(() =>
          Promise.resolve([{ ...CERTIFICATE, in_use_by: [9001] }])
        )
      }
    });
    const error = await failureOf(
      used.run(['certificate', 'delete', '41', '--force'])
    );
    expect(error.code).toBe('TIR_LOAD_BALANCER_CERT_IN_USE');
    expect(used.client.deleteCertificate).not.toHaveBeenCalled();

    expect(
      (await failureOf(used.run(['certificate', 'delete', '99', '--force'])))
        .code
    ).toBe('TIR_NOT_FOUND');

    const raced = await createHarness({
      client: {
        deleteCertificate: vi.fn(() =>
          Promise.reject(
            apiError(
              400,
              'This certificate is still attached to a load balancer. Detach it first.'
            )
          )
        )
      }
    });
    expect(
      (await failureOf(raced.run(['certificate', 'delete', '41', '--force'])))
        .code
    ).toBe('TIR_LOAD_BALANCER_CERT_IN_USE');
  });
});
