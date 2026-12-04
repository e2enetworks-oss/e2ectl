// TODO: Refactor into per-resource subdirectories per tests/manual/STRUCTURE.md
// This file currently mixes: node, dbaas (moving out), volume, vpc, security-group, ssh-key, reserved-ip, project
// Target structure: tests/manual/read-only/{resource}/read.test.ts
// See: docs/maintainers/maintaining.md#test-file-organization

import { access } from 'node:fs/promises';
import path from 'node:path';

import { runBuiltCli } from '../../helpers/process.js';
import { createConfigBackedReadOnlyHome } from '../helpers/read-only-profile.js';
import {
  readReadOnlyEnv,
  toConfigBackedReadOnlyCliEnv,
  type ReadOnlyEnv
} from '../helpers/read-only-env.js';

const runManualSuite = process.env.E2ECTL_RUN_MANUAL_E2E === '1';
const describeManual = runManualSuite ? describe : describe.skip;

const MANUAL_READ_ONLY_COMMAND_TIMEOUT_MS = 60 * 1000;
const MANUAL_READ_ONLY_TEST_TIMEOUT_MS = 10 * 60 * 1000;

const itWithNodeId = process.env.E2ECTL_MANUAL_NODE_ID ? it : it.skip;
const itWithReservedIp = process.env.E2ECTL_MANUAL_RESERVED_IP ? it : it.skip;
const itWithVolumeId = process.env.E2ECTL_MANUAL_VOLUME_ID ? it : it.skip;
const itWithVpcId = process.env.E2ECTL_MANUAL_VPC_ID ? it : it.skip;
const itWithSecurityGroupId = process.env.E2ECTL_MANUAL_SECURITY_GROUP_ID
  ? it
  : it.skip;
const itWithSshKeyId = process.env.E2ECTL_MANUAL_SSH_KEY_ID ? it : it.skip;

interface JsonCommandResult {
  action?: string;
}

interface NodeCatalogOsJson extends JsonCommandResult {
  entries: Array<{
    category: string;
    display_category: string;
    os: string;
    os_version: string;
  }>;
}

interface NodeCatalogPlansJson extends JsonCommandResult {
  items: unknown[];
}

interface NodeListJson extends JsonCommandResult {
  items: unknown[];
}

interface ProjectListJson extends JsonCommandResult {
  items: unknown[];
}

interface ReservedIpListJson extends JsonCommandResult {
  items: unknown[];
}

interface VolumePlansJson extends JsonCommandResult {
  items: unknown[];
}

interface VolumeListJson extends JsonCommandResult {
  items: unknown[];
}

interface VpcPlansJson extends JsonCommandResult {
  committed: {
    items: unknown[];
  };
  hourly: {
    items: unknown[];
  };
}

interface VpcListJson extends JsonCommandResult {
  items: unknown[];
}

interface SecurityGroupListJson extends JsonCommandResult {
  items: unknown[];
}

interface SshKeyListJson extends JsonCommandResult {
  items: unknown[];
}

interface NodeGetJson extends JsonCommandResult {
  node: {
    id: number | string;
  };
}

interface ReservedIpGetJson extends JsonCommandResult {
  reserved_ip: {
    ip_address: string;
  };
}

interface VolumeGetJson extends JsonCommandResult {
  volume: {
    id: number | string;
  };
}

interface VpcGetJson extends JsonCommandResult {
  vpc: {
    id: number | string;
  };
}

interface SecurityGroupGetJson extends JsonCommandResult {
  security_group: {
    id: number | string;
    rules: unknown[];
  };
}

interface SshKeyGetJson extends JsonCommandResult {
  item: {
    id: number | string;
  };
}

let readOnlyEnv: ReadOnlyEnv;

describeManual('manual read-only built CLI checks', () => {
  beforeAll(async () => {
    readOnlyEnv = readReadOnlyEnv();

    await access(path.resolve(process.cwd(), 'dist', 'app', 'index.js'));
  });

  it(
    'resolves a saved default profile and context from a temp HOME without env auth/context',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const tempHome = await createConfigBackedReadOnlyHome(readOnlyEnv);

      try {
        const configBackedCliEnv = toConfigBackedReadOnlyCliEnv(
          readOnlyEnv,
          tempHome.path
        );

        const nodeList = await runJsonCommand<NodeListJson>(
          ['myaccount', 'node', 'list'],
          configBackedCliEnv
        );

        expect(nodeList.action).toBe('list');
        expect(Array.isArray(nodeList.items)).toBe(true);

        const projectList = await runJsonCommand<ProjectListJson>(
          ['myaccount', 'project', 'list'],
          configBackedCliEnv
        );

        expect(projectList.action).toBe('list');
        expect(Array.isArray(projectList.items)).toBe(true);

        const volumePlans = await runJsonCommand<VolumePlansJson>(
          ['myaccount', 'volume', 'plan', 'list'],
          configBackedCliEnv
        );

        expect(volumePlans.action).toBe('plan-list');
        expect(Array.isArray(volumePlans.items)).toBe(true);
      } finally {
        await tempHome.cleanup();
      }
    }
  );

  it(
    'covers node os list, node plan list and node list via the built CLI',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const osCatalog = await runJsonCommand<NodeCatalogOsJson>([
        'myaccount',
        'node',
        'os',
        'list'
      ]);

      expect(osCatalog.action).toBe('catalog-os');
      expect(osCatalog.entries.length).toBeGreaterThan(0);

      const entry = osCatalog.entries[0];

      expect(entry).toBeDefined();

      const plans = await runJsonCommand<NodeCatalogPlansJson>([
        'myaccount',
        'node',
        'plan',
        'list',
        '--display-category',
        entry!.display_category,
        '--category',
        entry!.category,
        '--os',
        entry!.os,
        '--os-version',
        entry!.os_version
      ]);

      expect(plans.action).toBe('catalog-plans');
      expect(Array.isArray(plans.items)).toBe(true);

      const nodeList = await runJsonCommand<NodeListJson>([
        'myaccount',
        'node',
        'list'
      ]);

      expect(nodeList.action).toBe('list');
      expect(Array.isArray(nodeList.items)).toBe(true);
    }
  );

  it(
    'covers reserved-ip list-safe flows via the built CLI',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const reservedIpList = await runJsonCommand<ReservedIpListJson>([
        'myaccount',
        'reserved-ip',
        'list'
      ]);

      expect(reservedIpList.action).toBe('list');
      expect(Array.isArray(reservedIpList.items)).toBe(true);
    }
  );

  it(
    'covers volume and vpc catalog-safe flows via the built CLI',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const volumePlans = await runJsonCommand<VolumePlansJson>([
        'myaccount',
        'volume',
        'plan',
        'list'
      ]);

      expect(volumePlans.action).toBe('plan-list');
      expect(Array.isArray(volumePlans.items)).toBe(true);

      const volumeList = await runJsonCommand<VolumeListJson>([
        'myaccount',
        'volume',
        'list'
      ]);

      expect(volumeList.action).toBe('list');
      expect(Array.isArray(volumeList.items)).toBe(true);

      const vpcPlans = await runJsonCommand<VpcPlansJson>([
        'myaccount',
        'vpc',
        'plan',
        'list'
      ]);

      expect(vpcPlans.action).toBe('plan-list');
      expect(Array.isArray(vpcPlans.hourly.items)).toBe(true);
      expect(Array.isArray(vpcPlans.committed.items)).toBe(true);

      const vpcList = await runJsonCommand<VpcListJson>([
        'myaccount',
        'vpc',
        'list'
      ]);

      expect(vpcList.action).toBe('list');
      expect(Array.isArray(vpcList.items)).toBe(true);
    }
  );

  it(
    'covers security-group and ssh-key list-safe flows via the built CLI',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const securityGroupList = await runJsonCommand<SecurityGroupListJson>([
        'myaccount',
        'security-group',
        'list'
      ]);

      expect(securityGroupList.action).toBe('list');
      expect(Array.isArray(securityGroupList.items)).toBe(true);

      const sshKeyList = await runJsonCommand<SshKeyListJson>([
        'myaccount',
        'ssh-key',
        'list'
      ]);

      expect(sshKeyList.action).toBe('list');
      expect(Array.isArray(sshKeyList.items)).toBe(true);
    }
  );

  itWithNodeId(
    'reads a specific node when E2ECTL_MANUAL_NODE_ID is provided',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const nodeId = readOnlyEnv.fixtures.nodeId!;
      const response = await runJsonCommand<NodeGetJson>([
        'myaccount',
        'node',
        'get',
        nodeId
      ]);

      expect(response.action).toBe('get');
      expect(String(response.node.id)).toBe(nodeId);
    }
  );

  itWithReservedIp(
    'reads one reserved IP when E2ECTL_MANUAL_RESERVED_IP is provided',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const reservedIp = readOnlyEnv.fixtures.reservedIp!;
      const response = await runJsonCommand<ReservedIpGetJson>([
        'myaccount',
        'reserved-ip',
        'get',
        reservedIp
      ]);

      expect(response.action).toBe('get');
      expect(response.reserved_ip.ip_address).toBe(reservedIp);
    }
  );

  itWithVolumeId(
    'reads one volume when E2ECTL_MANUAL_VOLUME_ID is provided',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const volumeId = readOnlyEnv.fixtures.volumeId!;
      const response = await runJsonCommand<VolumeGetJson>([
        'myaccount',
        'volume',
        'get',
        volumeId
      ]);

      expect(response.action).toBe('get');
      expect(String(response.volume.id)).toBe(volumeId);
    }
  );

  itWithVpcId(
    'reads one VPC when E2ECTL_MANUAL_VPC_ID is provided',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const vpcId = readOnlyEnv.fixtures.vpcId!;
      const response = await runJsonCommand<VpcGetJson>([
        'myaccount',
        'vpc',
        'get',
        vpcId
      ]);

      expect(response.action).toBe('get');
      expect(String(response.vpc.id)).toBe(vpcId);
    }
  );

  itWithSecurityGroupId(
    'reads one security group when E2ECTL_MANUAL_SECURITY_GROUP_ID is provided',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const securityGroupId = readOnlyEnv.fixtures.securityGroupId!;
      const response = await runJsonCommand<SecurityGroupGetJson>([
        'myaccount',
        'security-group',
        'get',
        securityGroupId
      ]);

      expect(response.action).toBe('get');
      expect(String(response.security_group.id)).toBe(securityGroupId);
      expect(Array.isArray(response.security_group.rules)).toBe(true);
    }
  );

  itWithSshKeyId(
    'reads one SSH key when E2ECTL_MANUAL_SSH_KEY_ID is provided',
    { timeout: MANUAL_READ_ONLY_TEST_TIMEOUT_MS },
    async () => {
      const sshKeyId = readOnlyEnv.fixtures.sshKeyId!;
      const response = await runJsonCommand<SshKeyGetJson>([
        'myaccount',
        'ssh-key',
        'get',
        sshKeyId
      ]);

      expect(response.action).toBe('get');
      expect(String(response.item.id)).toBe(sshKeyId);
    }
  );
});

async function runJsonCommand<T>(
  args: string[],
  cliEnv: NodeJS.ProcessEnv = readOnlyEnv.cliEnv
): Promise<T> {
  const result = await runBuiltCli(['--json', ...args], {
    env: cliEnv,
    timeoutMs: MANUAL_READ_ONLY_COMMAND_TIMEOUT_MS
  });

  if (result.exitCode !== 0) {
    throw new Error(
      [
        `Command failed: e2ectl ${args.join(' ')}`,
        result.stderr.trim().length === 0
          ? 'STDERR: <empty>'
          : `STDERR: ${result.stderr.trim()}`,
        result.stdout.trim().length === 0
          ? 'STDOUT: <empty>'
          : `STDOUT: ${result.stdout.trim()}`
      ].join('\n')
    );
  }

  return parseJsonCommandResult<T>(args, result.stdout);
}

function parseJsonCommandResult<T>(args: string[], stdout: string): T {
  try {
    return JSON.parse(stdout) as T;
  } catch (error: unknown) {
    throw new Error(
      `Command returned invalid JSON for e2ectl ${args.join(' ')}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}
