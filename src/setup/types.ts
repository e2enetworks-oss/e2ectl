export type AgentId =
  'claude-code' | 'codex' | 'cursor' | 'opencode' | 'copilot' | 'antigravity';

export interface McpServer {
  name: string;
  url: string;
}

// "different" means the agent already has a server with this name at another
// address. It belongs to the user, so it is never changed.
export type McpState = 'missing' | 'same' | 'different';

// The parts of the computer this feature touches, so tests can replace them.
export interface SetupSystem {
  env: NodeJS.ProcessEnv;
  home: string;
  hasProgram(name: string): boolean;
  now(): Date;
  // Resolves to the output, or rejects when the program fails.
  run(program: string, args: string[]): Promise<string>;
}

// How one agent stores its MCP servers.
export interface McpSettings {
  // The program that must be installed to change the settings, if any.
  program?: string;
  find(system: SetupSystem, server: McpServer): Promise<McpState>;
  add(system: SetupSystem, server: McpServer): Promise<void>;
  remove(system: SetupSystem, server: McpServer): Promise<void>;
}

export interface Agent {
  id: AgentId;
  name: string;
  // Any of these programs, or the folder, means the agent is installed.
  programs: string[];
  configFolder(system: SetupSystem): string;
  // Where the agent looks for skills.
  skillsFolder(system: SetupSystem): string;
  mcp: McpSettings;
}

export type StepAction =
  'add' | 'update' | 'move-to-backup' | 'keep' | 'by-hand';

export type StepStatus = 'planned' | 'done' | 'unchanged' | 'failed';

export interface SetupStep {
  action: StepAction | 'remove';
  agents: AgentId[];
  item: string;
  kind: 'skill' | 'mcp';
  note?: string;
  status: StepStatus;
  target: string;
}

export interface PlannedStep {
  step: SetupStep;
  apply?: () => Promise<string | undefined>;
}

export interface SetupOptions {
  agents: AgentId[];
  mcp: boolean;
}

export interface AgentStatus {
  agent: AgentId;
  mcp: Record<string, McpState>;
  name: string;
  skill_folder: string;
  skill_version: string | null;
}

export interface SetupStatusResult {
  action: 'status';
  agents: AgentStatus[];
  latest_skill_version: string;
}

export interface SetupChangeResult {
  action: 'setup' | 'remove';
  dry_run: boolean;
  steps: SetupStep[];
}

export type SetupResult = SetupChangeResult | SetupStatusResult;
