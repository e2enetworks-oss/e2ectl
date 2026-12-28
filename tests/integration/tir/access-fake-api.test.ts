import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { TIR_BASE_URL_ENV_VAR } from '../../../src/app/runtime.js';
import {
  startTestHttpServer,
  type HttpRouteHandler,
  type TestHttpServer
} from '../../helpers/http-server.js';
import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexampletest me@laptop';
const PRIVATE_KEY =
  '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRETBODYexample\n-----END OPENSSH PRIVATE KEY-----\n';

function utf16Bytes(text: string, order: 'le' | 'be'): Buffer {
  const littleEndian = Buffer.from(text, 'utf16le');
  if (order === 'le') {
    return Buffer.concat([Buffer.from([0xff, 0xfe]), littleEndian]);
  }

  const bigEndian = Buffer.alloc(littleEndian.length);
  for (let index = 0; index < littleEndian.length; index += 2) {
    bigEndian.writeUInt16BE(littleEndian.readUInt16LE(index), index);
  }
  return Buffer.concat([Buffer.from([0xfe, 0xff]), bigEndian]);
}

function ok(data: unknown, code = 200) {
  return {
    body: { code, data, errors: {}, message: 'Success' },
    status: code
  };
}

function refused(status: number, errors: unknown, message: string) {
  return { body: { code: status, data: {}, errors, message }, status };
}

interface Fixture {
  env: Record<string, string>;
  server: TestHttpServer;
  tempHome: TempHome;
}

async function startFixture(
  handlers: Record<string, HttpRouteHandler>,
  tir: Record<string, string> | undefined = {
    account_id: '1234',
    location: 'Delhi',
    project_id: '91011'
  }
): Promise<Fixture> {
  const server = await startTestHttpServer(handlers);
  const tempHome = await createTempHome();
  await tempHome.writeConfig({
    default: 'work',
    profiles: {
      work: {
        api_key: 'work-key',
        auth_token: 'work-token',
        ...(tir === undefined ? {} : { tir })
      }
    }
  });

  return {
    env: {
      HOME: tempHome.path,
      [TIR_BASE_URL_ENV_VAR]: `${server.baseUrl}/gpu`
    },
    server,
    tempHome
  };
}

async function stopFixture(fixture: Fixture): Promise<void> {
  await fixture.server.close();
  await fixture.tempHome.cleanup();
}

describe('TIR access products against a fake TIR API', () => {
  it('adds an SSH key from stdin, lists it and deletes it, with no project context', async () => {
    let keys: unknown[] = [];
    const fixture = await startFixture(
      {
        'DELETE /gpu/ssh_keys/7/': () =>
          ok('SSH Key has been deleted successfully.'),
        'GET /gpu/ssh_keys/': () => ok(keys),
        'POST /gpu/ssh_keys/': () => {
          keys = [
            {
              label: 'laptop',
              pk: 7,
              ssh_key: KEY,
              timestamp: '04-Dec-2026',
              total_resources: 0
            }
          ];
          return ok({ label: 'laptop', ssh_key: KEY }, 200);
        }
      },
      // No TIR account or project saved: keys need only the key and token.
      undefined
    );

    try {
      const created = await runBuiltCli(
        [
          '--json',
          'tir',
          'ssh-key',
          'create',
          '--name',
          'laptop',
          '--public-key-file',
          '-'
        ],
        { env: fixture.env, stdin: `${KEY}\n` }
      );
      expect(created.exitCode).toBe(0);
      expect(JSON.parse(created.stdout)).toEqual({
        action: 'create',
        created: true,
        items: [
          {
            created_on: '2026-12-04',
            id: 7,
            name: 'laptop',
            public_key: KEY,
            type: 'ED25519',
            used_by_count: 0
          }
        ],
        waited: false
      });

      const post = fixture.server.requests.find(
        (request) => request.method === 'POST'
      );
      expect(JSON.parse(post!.body)).toEqual({ label: 'laptop', ssh_key: KEY });

      const noForce = await runBuiltCli(
        ['--json', 'tir', 'ssh-key', 'delete', '7'],
        { env: fixture.env }
      );
      expect(noForce.exitCode).toBe(2);
      expect(JSON.parse(noForce.stderr)).toMatchObject({
        error: { code: 'CONFIRMATION_REQUIRED' }
      });

      const deleted = await runBuiltCli(
        ['--json', 'tir', 'ssh-key', 'delete', '7', '--force'],
        { env: fixture.env }
      );
      expect(deleted.exitCode).toBe(0);
      expect(JSON.parse(deleted.stdout)).toEqual({
        action: 'delete',
        cancelled: false,
        ssh_key_id: 7,
        waited: false
      });

      for (const request of fixture.server.requests) {
        expect(request.query).not.toHaveProperty('project_id');
        expect(request.query).not.toHaveProperty('location');
      }
      expect(
        fixture.server.requests.filter((request) => request.method === 'DELETE')
      ).toHaveLength(1);
    } finally {
      await stopFixture(fixture);
    }
  });

  it('refuses a private key piped to ssh-key create, with no request', async () => {
    const fixture = await startFixture({}, undefined);

    try {
      const result = await runBuiltCli(
        [
          '--json',
          'tir',
          'ssh-key',
          'create',
          '--name',
          'laptop',
          '--public-key-file',
          '-'
        ],
        {
          env: fixture.env,
          stdin:
            '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ\n-----END OPENSSH PRIVATE KEY-----\n'
        }
      );

      expect(result.exitCode).toBe(2);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'USAGE' }
      });
      expect(result.stdout + result.stderr).not.toContain(
        'b3BlbnNzaC1rZXktdjEA'
      );
      expect(fixture.server.requests).toHaveLength(0);
    } finally {
      await stopFixture(fixture);
    }
  });

  it.each(['le', 'be'] as const)(
    'refuses a UTF-16%s private key from a file and from stdin, with no request',
    async (order) => {
      const fixture = await startFixture({}, undefined);
      const file = path.join(fixture.tempHome.path, 'private.key');
      await writeFile(file, utf16Bytes(PRIVATE_KEY, order));

      try {
        const results = [];
        for (const source of ['file', 'stdin']) {
          results.push(
            await runBuiltCli(
              [
                '--json',
                'tir',
                'ssh-key',
                'create',
                '--name',
                'laptop',
                '--public-key-file',
                source === 'file' ? file : '-'
              ],
              {
                env: fixture.env,
                ...(source === 'stdin'
                  ? { stdin: utf16Bytes(PRIVATE_KEY, order) }
                  : {})
              }
            )
          );
        }

        for (const result of results) {
          expect(result.exitCode).toBe(2);
          expect(JSON.parse(result.stderr)).toMatchObject({
            error: { code: 'USAGE' }
          });
          expect(result.stdout + result.stderr).not.toContain('SECRETBODY');
        }
        expect(fixture.server.requests).toHaveLength(0);
      } finally {
        await stopFixture(fixture);
      }
    }
  );

  it('creates a security group from a rules file on stdin', async () => {
    const fixture = await startFixture({
      'POST /gpu/security_groups/': () =>
        ok(
          {
            attached_services: {},
            created_at: '2026-12-04T10:00:00Z',
            description: '',
            id: 41,
            is_ssh_security_group: false,
            name: 'web',
            rules: []
          },
          201
        )
    });
    const rules = [
      { ports: [8080], protocol_type: 'CustomTCP', rule_type: 'inbound' },
      { protocol_type: 'AllTraffic', rule_type: 'outbound' }
    ];

    try {
      const result = await runBuiltCli(
        [
          '--json',
          'tir',
          'security-group',
          'create',
          '--name',
          'web',
          '--rules-file',
          '-'
        ],
        { env: fixture.env, stdin: JSON.stringify(rules) }
      );

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'create',
        items: [{ id: 41, name: 'web' }],
        waited: false
      });
      const [request] = fixture.server.requests;
      expect(request?.query).toMatchObject({
        active_iam: '1234',
        location: 'Delhi',
        project_id: '91011'
      });
      expect(JSON.parse(request!.body)).toEqual({
        description: '',
        name: 'web',
        rules: [
          {
            network_type: 'any',
            ports: [8080],
            protocol_type: 'CustomTCP',
            rule_type: 'inbound'
          },
          {
            network_type: 'any',
            protocol_type: 'AllTraffic',
            rule_type: 'outbound'
          }
        ]
      });
    } finally {
      await stopFixture(fixture);
    }
  });

  it('explains a reserved-IP create over the limit', async () => {
    const fixture = await startFixture({
      'POST /gpu/reserved_ips/': () =>
        refused(
          400,
          'You have reached the maximum limit for reserving IPs.',
          'Bad Request'
        )
    });

    try {
      const unforced = await runBuiltCli(
        ['--json', 'tir', 'reserved-ip', 'create'],
        { env: fixture.env }
      );
      expect(unforced.exitCode).toBe(2);
      expect(JSON.parse(unforced.stderr)).toMatchObject({
        error: { code: 'CONFIRMATION_REQUIRED' }
      });
      expect(fixture.server.requests).toHaveLength(0);

      const result = await runBuiltCli(
        ['--json', 'tir', 'reserved-ip', 'create', '--force'],
        { env: fixture.env }
      );

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: {
          code: 'TIR_RESERVED_IP_LIMIT',
          message: 'You have reached the reserved IP limit in Delhi.',
          next_step: expect.stringContaining('reserved-ip delete') as string
        }
      });
      expect(JSON.parse(fixture.server.requests[0]!.body)).toEqual({});
    } finally {
      await stopFixture(fixture);
    }
  });

  it('reports a role refusal on reserved IPs as TIR_FORBIDDEN', async () => {
    const fixture = await startFixture({
      'GET /gpu/reserved_ips/': () =>
        refused(
          403,
          "You don't have permission to access this service. Please verify your policy or project.",
          'Forbidden'
        )
    });

    try {
      const result = await runBuiltCli(
        ['--json', 'tir', 'reserved-ip', 'list'],
        { env: fixture.env }
      );

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: 'TIR_FORBIDDEN' }
      });
    } finally {
      await stopFixture(fixture);
    }
  });

  it('names the security group whose rules were saved when the re-read fails', async () => {
    const group = {
      attached_services: {},
      created_at: '2026-12-04T10:00:00Z',
      description: '',
      id: 41,
      is_ssh_security_group: false,
      name: 'web',
      rules: []
    };
    let reads = 0;
    const fixture = await startFixture({
      'GET /gpu/security_groups/41/': () => {
        reads += 1;
        return reads === 1
          ? ok(group)
          : refused(503, {}, 'Service Unavailable');
      },
      'PUT /gpu/security_groups/41/rules/': () => ok({})
    });
    const rules = [
      { ports: [8080], protocol_type: 'CustomTCP', rule_type: 'inbound' },
      { protocol_type: 'AllTraffic', rule_type: 'outbound' }
    ];

    try {
      const result = await runBuiltCli(
        [
          '--json',
          'tir',
          'security-group',
          'update',
          '41',
          '--rules-file',
          '-'
        ],
        { env: fixture.env, stdin: JSON.stringify(rules) }
      );

      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { done_ids: [41], exit_code: 1 }
      });
    } finally {
      await stopFixture(fixture);
    }
  });

  it('creates a startup script from a file and explains a delete while it is in use', async () => {
    const script = {
      id: 9,
      init_script: '#!/bin/bash\necho ready\n',
      name: 'setup-env'
    };
    const fixture = await startFixture({
      'DELETE /gpu/notebooks/init-script/9/': () =>
        refused(
          412,
          'The init script is currently in use by one or more containers or VMs. Please unlink it from all of them before attempting to delete it.',
          'Precondition Failed'
        ),
      'GET /gpu/notebooks/init-script/': () => ok([script]),
      'POST /gpu/notebooks/init-script/': () => ok(script, 201)
    });
    const file = path.join(fixture.tempHome.path, 'setup.sh');
    await writeFile(file, script.init_script);

    try {
      const created = await runBuiltCli(
        [
          '--json',
          'tir',
          'startup-script',
          'create',
          '--name',
          'setup-env',
          '--file',
          file
        ],
        { env: fixture.env }
      );
      expect(created.exitCode).toBe(0);
      expect(JSON.parse(fixture.server.requests[0]!.body)).toEqual({
        init_script: script.init_script,
        name: 'setup-env'
      });

      const deleted = await runBuiltCli(
        ['tir', 'startup-script', 'delete', '9', '--force'],
        { env: fixture.env }
      );
      expect(deleted.exitCode).toBe(1);
      expect(deleted.stderr).toContain('currently in use');
      expect(deleted.stderr).toContain(
        'e2ectl container startup-script detach <containerId> --startup-script-id 9'
      );
    } finally {
      await stopFixture(fixture);
    }
  });
});
