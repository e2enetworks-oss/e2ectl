import { isRecord } from '../core/guards.js';
import { readTextIfExists, replaceSettingsFile } from './files.js';
import type { McpServer, McpSettings, McpState, SetupSystem } from './types.js';

export const MCP_SERVERS: readonly McpServer[] = [
  { name: 'e2e-docs', url: 'https://docs.e2enetworks.com/mcp/docs' },
  { name: 'e2e-pricing', url: 'https://docs.e2enetworks.com/mcp/pricing' }
];

type FilePath = (system: SetupSystem) => string;

// Agents that keep servers in a JSON file under "mcpServers" and have no
// command to change it.
export function mcpInJsonFile(
  file: FilePath,
  addressKey: 'serverUrl' | 'url'
): McpSettings {
  return {
    find: (system, server) => findInJsonFile(file(system), server),
    async add(system, server) {
      const settings = await readJson(file(system));
      const servers = isRecord(settings.mcpServers) ? settings.mcpServers : {};
      servers[server.name] = { [addressKey]: server.url };
      settings.mcpServers = servers;
      await writeJson(system, file(system), settings);
    },
    async remove(system, server) {
      const settings = await readJson(file(system));
      if (isRecord(settings.mcpServers)) {
        delete settings.mcpServers[server.name];
        await writeJson(system, file(system), settings);
      }
    }
  };
}

// Agents with their own "mcp add" and "mcp remove" commands. The JSON file
// is only read, to see what is there.
export function mcpByCommand(
  program: string,
  file: FilePath,
  addArgs: (server: McpServer) => string[],
  removeArgs: (server: McpServer) => string[]
): McpSettings {
  return {
    program,
    find: (system, server) => findInJsonFile(file(system), server),
    async add(system, server) {
      await system.run(program, addArgs(server));
    },
    async remove(system, server) {
      await system.run(program, removeArgs(server));
    }
  };
}

// Codex keeps servers in a TOML file, so its own command reads it too.
export const codexMcp: McpSettings = {
  program: 'codex',
  async find(system, server) {
    let output: string;
    try {
      output = await system.run('codex', ['mcp', 'get', server.name, '--json']);
    } catch (error: unknown) {
      if (error instanceof Error && error.message.includes('No MCP server')) {
        return 'missing';
      }
      throw error;
    }
    const entry: unknown = JSON.parse(output);
    const transport = isRecord(entry) ? entry.transport : undefined;
    return compareAddress(transport, server);
  },
  async add(system, server) {
    await system.run('codex', ['mcp', 'add', server.name, '--url', server.url]);
  },
  async remove(system, server) {
    await system.run('codex', ['mcp', 'remove', server.name]);
  }
};

// OpenCode can add a server but not remove one. Its file may hold comments,
// which JSON.parse refuses, so finding a server only looks at the text.
export function opencodeMcp(
  files: (system: SetupSystem) => string[]
): McpSettings {
  return {
    program: 'opencode',
    async find(system, server) {
      const texts = await Promise.all(files(system).map(readTextIfExists));
      const text = texts.join('\n');
      if (!text.includes(`"${server.name}"`)) {
        return 'missing';
      }
      return text.includes(`"${server.url}"`) ? 'same' : 'different';
    },
    async add(system, server) {
      await system.run('opencode', [
        'mcp',
        'add',
        server.name,
        '--global',
        '--url',
        server.url
      ]);
    },
    async remove(system, server) {
      for (const file of files(system)) {
        const settings = await readJson(file);
        const mcp = isRecord(settings.mcp) ? settings.mcp : {};
        // Older versions keep servers directly under "mcp".
        const groups = [mcp.servers, mcp].filter(isRecord);
        const holders = groups.filter((group) => server.name in group);
        for (const holder of holders) {
          delete holder[server.name];
        }
        if (holders.length > 0) {
          await writeJson(system, file, settings);
        }
      }
    }
  };
}

async function findInJsonFile(
  filePath: string,
  server: McpServer
): Promise<McpState> {
  const { mcpServers } = await readJson(filePath);
  const entry = isRecord(mcpServers) ? mcpServers[server.name] : undefined;
  return compareAddress(entry, server);
}

function compareAddress(entry: unknown, server: McpServer): McpState {
  if (!isRecord(entry)) {
    return 'missing';
  }
  return (entry.url ?? entry.serverUrl) === server.url ? 'same' : 'different';
}

async function readJson(filePath: string): Promise<Record<string, unknown>> {
  const text = await readTextIfExists(filePath);
  if (text === undefined || text.trim() === '') {
    return {};
  }

  let settings: unknown;
  try {
    settings = JSON.parse(text);
  } catch {
    // The parser's own message can quote the file, which may hold secrets.
    settings = undefined;
  }
  if (!isRecord(settings)) {
    throw new Error(`${filePath} is not plain JSON, so it was not changed.`);
  }
  return settings;
}

async function writeJson(
  system: SetupSystem,
  filePath: string,
  settings: Record<string, unknown>
): Promise<void> {
  await replaceSettingsFile(
    system,
    filePath,
    `${JSON.stringify(settings, null, 2)}\n`
  );
}
