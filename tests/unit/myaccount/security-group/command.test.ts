import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Command, CommanderError } from 'commander';

import { CLI_COMMAND_NAME } from '../../../../src/app/metadata.js';
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import { stableStringify } from '../../../../src/core/json.js';
import type { ResolvedCredentials } from '../../../../src/config/index.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { SecurityGroupClient } from '../../../../src/myaccount/security-group/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

function createSecurityGroupClientStub() {
  const createSecurityGroup = vi.fn(() =>
    Promise.resolve({
      message: 'Security Group created successfully.',
      result: {
        label_id: null,
        resource_type: null
      }
    })
  );
  const deleteSecurityGroup = vi.fn(() =>
    Promise.resolve({
      message: 'Security Group deleted successfully.',
      result: {
        name: 'web-sg'
      }
    })
  );
  const getSecurityGroup = vi.fn(() =>
    Promise.resolve({
      description: 'web ingress',
      id: 57358,
      is_all_traffic_rule: false,
      is_default: false,
      name: 'web-sg',
      rules: sampleRulesWithIds()
    })
  );
  const listSecurityGroups = vi.fn(() =>
    Promise.resolve([
      {
        description: 'web ingress',
        id: 57358,
        is_all_traffic_rule: false,
        is_default: false,
        name: 'web-sg',
        rules: sampleRulesWithIds()
      }
    ])
  );
  const updateSecurityGroup = vi.fn(() =>
    Promise.resolve({
      message: 'Security Group updated successfully.'
    })
  );

  const stub: SecurityGroupClient = {
    attachNodeSecurityGroups: vi.fn(),
    createSecurityGroup,
    deleteSecurityGroup,
    detachNodeSecurityGroups: vi.fn(),
    getSecurityGroup,
    listSecurityGroups,
    updateSecurityGroup
  };

  return {
    createSecurityGroup,
    deleteSecurityGroup,
    getSecurityGroup,
    listSecurityGroups,
    stub,
    updateSecurityGroup
  };
}

describe('security-group commands', () => {
  function createRuntimeFixture(): {
    receivedCredentials: () => ResolvedCredentials | undefined;
    runtime: CliRuntime;
    stdout: MemoryWriter;
    stub: ReturnType<typeof createSecurityGroupClientStub>;
  } {
    const configPath = createTestConfigPath('security-group-test');
    const store = new ConfigStore({ configPath });
    const stdout = new MemoryWriter();
    const stub = createSecurityGroupClientStub();
    let credentials: ResolvedCredentials | undefined;

    const runtime: CliRuntime = createTestRuntime({
      confirm: vi.fn(() => Promise.resolve(true)),
      createSecurityGroupClient: (resolvedCredentials) => {
        credentials = resolvedCredentials;
        return stub.stub;
      },
      isInteractive: true,
      stdout,
      store
    });

    return {
      receivedCredentials: () => credentials,
      runtime,
      stdout,
      stub
    };
  }

  async function seedProfile(runtime: CliRuntime): Promise<void> {
    await runtime.store.upsertProfile('prod', {
      api_key: 'api-key',
      auth_token: 'auth-token',
      myaccount: { location: 'Delhi', project_id: '12345' }
    });
  }

  async function writeRulesFile(rules: unknown): Promise<string> {
    const filePath = createTestConfigPath('security-group-rules');
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, JSON.stringify(rules, null, 2), 'utf8');
    return filePath;
  }

  async function renderHelp(args: string[]): Promise<string> {
    const { runtime } = createRuntimeFixture();
    const program = createProgram(runtime);
    prepareProgramForHelp(program);
    const chunks: string[] = [];
    const stdoutSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: string | Uint8Array) => {
        chunks.push(String(chunk));
        return true;
      });
    const restoreSpy = () => {
      stdoutSpy.mockRestore();
    };

    try {
      await program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        ...args
      ]);
    } catch (error: unknown) {
      restoreSpy();

      if (
        !(error instanceof CommanderError) ||
        error.code !== 'commander.helpDisplayed'
      ) {
        throw error;
      }

      return chunks.join('');
    }

    restoreSpy();
    return chunks.join('');
  }

  function prepareProgramForHelp(program: Command): void {
    program.exitOverride();

    for (const childCommand of program.commands) {
      prepareProgramForHelp(childCommand);
    }
  }

  it('describes rules files without internal wording', () => {
    const { runtime } = createRuntimeFixture();
    const program = createProgram(runtime);
    const securityGroupCommand = program.commands
      .find((c) => c.name() === 'myaccount')
      ?.commands.find((command) => command.name() === 'security-group');
    const createHelp =
      securityGroupCommand?.commands
        .find((command) => command.name() === 'create')
        ?.helpInformation() ?? '';
    const updateHelp =
      securityGroupCommand?.commands
        .find((command) => command.name() === 'update')
        ?.helpInformation() ?? '';

    expect(createHelp).toContain(
      'Create a security group from a JSON rules file'
    );
    expect(updateHelp).toContain(
      'Replace the full desired security-group rule set from a JSON rules file'
    );
    expect(createHelp).not.toContain('backend');
    expect(updateHelp).not.toContain('backend');
  });

  it('lists security groups in deterministic json mode using profile defaults', async () => {
    const { receivedCredentials, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'security-group',
      'list',
      '--profile',
      'prod'
    ]);

    expect(receivedCredentials()).toMatchObject({
      profile: 'prod',
      location: 'Delhi',
      project_id: '12345'
    });
    expect(stdout.buffer).toBe(
      `${stableStringify({
        action: 'list',
        items: [
          {
            description: 'web ingress',
            id: 57358,
            is_all_traffic_rule: false,
            is_default: false,
            name: 'web-sg',
            rules: normalizeRulesForJson(sampleRulesWithIds())
          }
        ]
      })}\n`
    );
  });

  it('renders human list output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'security-group',
      'list',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain('ID');
    expect(stdout.buffer).toContain('web-sg');
    expect(stdout.buffer).toContain('web ingress');
  });

  it('creates security groups from rules files in deterministic json mode', async () => {
    const { runtime, stdout, stub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const rulesFilePath = await writeRulesFile(sampleRules());

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'security-group',
      'create',
      '--profile',
      'prod',
      '--name',
      'web-sg',
      '--rules-file',
      rulesFilePath,
      '--default'
    ]);

    expect(stub.createSecurityGroup).toHaveBeenCalledWith({
      default: true,
      description: '',
      name: 'web-sg',
      rules: sampleRules()
    });
    expect(stdout.buffer).toBe(
      `${stableStringify({
        action: 'create',
        message: 'Security Group created successfully.',
        security_group: {
          description: '',
          id: 57358,
          is_default: true,
          label_id: null,
          name: 'web-sg',
          resource_type: null,
          rule_count: 2
        }
      })}\n`
    );
  });

  it('renders human create output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const rulesFilePath = await writeRulesFile(sampleRules());

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'security-group',
      'create',
      '--profile',
      'prod',
      '--name',
      'web-sg',
      '--rules-file',
      rulesFilePath,
      '--default'
    ]);

    expect(stdout.buffer).toContain('Created security group: web-sg');
    expect(stdout.buffer).toContain('ID: 57358');
    expect(stdout.buffer).toContain('Default: yes');
    expect(stdout.buffer).toContain('Rules: 2');
    expect(stdout.buffer).toContain(
      'Next: run e2ectl myaccount security-group list'
    );
  });

  it('gets one security group in deterministic json mode', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'security-group',
      'get',
      '57358',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toBe(
      `${stableStringify({
        action: 'get',
        security_group: {
          description: 'web ingress',
          id: 57358,
          is_all_traffic_rule: false,
          is_default: false,
          name: 'web-sg',
          rules: normalizeRulesForJson(sampleRulesWithIds())
        }
      })}\n`
    );
  });

  it('renders human detail output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'security-group',
      'get',
      '57358',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toContain('ID: 57358');
    expect(stdout.buffer).toContain('All Traffic Rule: no');
    expect(stdout.buffer).toContain('Rules');
    expect(stdout.buffer).toContain('Custom_TCP');
  });

  it('updates security groups in deterministic json mode', async () => {
    const { runtime, stdout, stub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const rulesFilePath = await writeRulesFile(sampleRules());

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'security-group',
      'update',
      '57358',
      '--profile',
      'prod',
      '--name',
      'web-sg',
      '--rules-file',
      rulesFilePath,
      '--description',
      'edge ingress'
    ]);

    expect(stub.updateSecurityGroup).toHaveBeenCalledWith(57358, {
      description: 'edge ingress',
      name: 'web-sg',
      rules: sampleRules()
    });
    expect(stdout.buffer).toBe(
      `${stableStringify({
        action: 'update',
        message: 'Security Group updated successfully.',
        security_group: {
          description: 'edge ingress',
          id: 57358,
          name: 'web-sg',
          rule_count: 2
        }
      })}\n`
    );
  });

  it('renders human update output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    const rulesFilePath = await writeRulesFile(sampleRules());

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'security-group',
      'update',
      '57358',
      '--profile',
      'prod',
      '--name',
      'web-sg',
      '--rules-file',
      rulesFilePath,
      '--description',
      'edge ingress'
    ]);

    expect(stdout.buffer).toContain('Updated security group 57358.');
    expect(stdout.buffer).toContain('Name: web-sg');
    expect(stdout.buffer).toContain('Rules: 2');
  });

  it('deletes one security group with --force in deterministic json mode', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'security-group',
      'delete',
      '57358',
      '--profile',
      'prod',
      '--force'
    ]);

    expect(stdout.buffer).toBe(
      `${stableStringify({
        action: 'delete',
        cancelled: false,
        message: 'Security Group deleted successfully.',
        security_group: {
          id: 57358,
          name: 'web-sg'
        }
      })}\n`
    );
  });

  it('renders human delete output when json mode is off', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'security-group',
      'delete',
      '57358',
      '--profile',
      'prod',
      '--force'
    ]);

    expect(stdout.buffer).toContain('Deleted security group 57358.');
    expect(stdout.buffer).toContain(
      'Message: Security Group deleted successfully.'
    );
  });

  it('renders cancelled delete output when confirmation is declined', async () => {
    const { runtime, stdout } = createRuntimeFixture();
    runtime.confirm = vi.fn(() => Promise.resolve(false));
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'security-group',
      'delete',
      '57358',
      '--profile',
      'prod'
    ]);

    expect(stdout.buffer).toBe('Deletion cancelled.\n');
  });

  it('shows root help for security-group commands', async () => {
    const help = await renderHelp(['security-group']);

    expect(help).toContain('Manage MyAccount security groups.');
    expect(help).toContain('Show help for a security-group command');
  });

  it('shows help for security-group create', async () => {
    const help = await renderHelp(['security-group', 'create', '--help']);

    expect(help).toContain('Create a security group');
    expect(help).toContain('--rules-file <path>');
    expect(help).toContain('--default');
  });

  it('shows help for security-group update', async () => {
    const help = await renderHelp(['security-group', 'update', '--help']);

    expect(help).toContain('Replace the full desired security-group rule set');
    expect(help).toContain('Optional description override');
  });

  it('shows help for security-group delete', async () => {
    const help = await renderHelp(['security-group', 'delete', '--help']);

    expect(help).toContain('Delete a security group.');
    expect(help).toContain('--force');
  });
});

function normalizeRulesForJson(rules: ReturnType<typeof sampleRulesWithIds>) {
  return rules.map((rule) => ({
    description: rule.description,
    id: rule.id,
    network: rule.network,
    network_cidr: rule.network_cidr,
    network_size: rule.network_size,
    port_range: rule.port_range,
    protocol_name: rule.protocol_name,
    rule_type: rule.rule_type,
    vpc_id: rule.vpc_id
  }));
}

function sampleRules() {
  return [
    {
      description: 'ssh',
      network: 'any',
      port_range: '22',
      protocol_name: 'Custom_TCP',
      rule_type: 'Inbound'
    },
    {
      description: '',
      network: 'any',
      port_range: 'All',
      protocol_name: 'All',
      rule_type: 'Outbound'
    }
  ];
}

function sampleRulesWithIds() {
  return [
    {
      description: 'ssh',
      id: 285096,
      network: 'any',
      network_cidr: '--',
      network_size: 1,
      port_range: '22',
      protocol_name: 'Custom_TCP',
      rule_type: 'Inbound',
      vpc_id: null
    },
    {
      description: '',
      id: 285097,
      network: 'any',
      network_cidr: '--',
      network_size: 1,
      port_range: 'All',
      protocol_name: 'All',
      rule_type: 'Outbound',
      vpc_id: null
    }
  ];
}
