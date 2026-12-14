import { Command } from 'commander';

import { CLI_COMMAND_NAME } from '../../../../src/app/metadata.js';
import { createProgram } from '../../../../src/app/program.js';
import type { CliRuntime } from '../../../../src/app/runtime.js';
import type { ResolvedCredentials } from '../../../../src/config/index.js';
import { ConfigStore } from '../../../../src/config/store.js';
import { stableStringify } from '../../../../src/core/json.js';
import type { SupportTicketClient } from '../../../../src/myaccount/support-ticket/index.js';
import type { SupportTicketDetail } from '../../../../src/myaccount/support-ticket/types/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

function sampleTicket(): SupportTicketDetail {
  return {
    created_at: '2026-05-18 14:32:15',
    department: 'Cloud Support',
    department_id: '101',
    description: 'VM is unreachable.',
    id: 42,
    is_priority_ticket: false,
    priority: 'High',
    status: 'Open',
    subject: 'Cannot reach my VM',
    ticket_category: 'Cloud',
    ticket_id: 'ZD-123',
    ticket_number: 'T-100042',
    updated_at: '2026-05-18 14:32:15'
  };
}

function createSupportTicketStub(): {
  closeTicket: ReturnType<typeof vi.fn>;
  createTicket: ReturnType<typeof vi.fn>;
  getThread: ReturnType<typeof vi.fn>;
  getTicket: ReturnType<typeof vi.fn>;
  getTimeline: ReturnType<typeof vi.fn>;
  listDepartments: ReturnType<typeof vi.fn>;
  listReplies: ReturnType<typeof vi.fn>;
  listTickets: ReturnType<typeof vi.fn>;
  reopenTicket: ReturnType<typeof vi.fn>;
  replyTicket: ReturnType<typeof vi.fn>;
  stub: SupportTicketClient;
} {
  const createTicket = vi.fn(() =>
    Promise.resolve({ id: 42, ticket_id: 'ZD-123', ticket_number: 'T-100042' })
  );
  const getTicket = vi.fn(() =>
    Promise.resolve({
      account_manager: 'Asha Iyer',
      ticket: sampleTicket()
    })
  );
  const listDepartments = vi.fn(() =>
    Promise.resolve([
      {
        description: 'Infra and platform issues',
        id: 101,
        is_default: true,
        is_enabled: true,
        name: 'Cloud Support'
      }
    ])
  );
  const listTickets = vi.fn(() =>
    Promise.resolve({
      account_manager: null,
      items: [sampleTicket()],
      open_count: 1,
      page_no: 1,
      per_page: 25,
      resolved_count: 0,
      total_pages: 1,
      total_records: 1,
      urgent_count: 0
    })
  );
  const replyTicket = vi.fn(() =>
    Promise.resolve({ message: 'Reply posted.' })
  );
  const closeTicket = vi.fn(() =>
    Promise.resolve({ message: 'Ticket closed.' })
  );
  const reopenTicket = vi.fn(() =>
    Promise.resolve({ message: 'Ticket reopened.' })
  );
  const getTimeline = vi.fn(() => Promise.resolve([]));
  const listReplies = vi.fn(() => Promise.resolve([]));
  const getThread = vi.fn();

  return {
    closeTicket,
    createTicket,
    getThread,
    getTicket,
    getTimeline,
    listDepartments,
    listReplies,
    listTickets,
    reopenTicket,
    replyTicket,
    stub: {
      closeTicket,
      createTicket,
      getThread,
      getTicket,
      getTimeline,
      listDepartments,
      listReplies,
      listTickets,
      reopenTicket,
      replyTicket
    }
  };
}

describe('support-ticket commands', () => {
  function createRuntimeFixture(): {
    receivedCredentials: () => ResolvedCredentials | undefined;
    runtime: CliRuntime;
    stdout: MemoryWriter;
    supportTicketStub: ReturnType<typeof createSupportTicketStub>;
  } {
    const configPath = createTestConfigPath('support-ticket-test');
    const store = new ConfigStore({ configPath });
    const stderr = new MemoryWriter();
    const stdout = new MemoryWriter();
    const supportTicketStub = createSupportTicketStub();
    let credentials: ResolvedCredentials | undefined;

    const runtime: CliRuntime = createTestRuntime({
      confirm: vi.fn(() => Promise.resolve(true)),
      createSupportTicketClient: (resolvedCredentials) => {
        credentials = resolvedCredentials;
        return supportTicketStub.stub;
      },
      isInteractive: true,
      stderr,
      stdout,
      store
    });

    return {
      receivedCredentials: () => credentials,
      runtime,
      stdout,
      supportTicketStub
    };
  }

  async function seedProfile(runtime: CliRuntime): Promise<void> {
    await runtime.store.upsertProfile('prod', {
      api_key: 'api-key',
      auth_token: 'auth-token',
      myaccount: { location: 'Delhi', project_id: '12345' }
    });
  }

  function exitOverrideAll(command: Command): void {
    command.exitOverride();

    for (const child of command.commands) {
      exitOverrideAll(child);
    }
  }

  it('lists tickets in deterministic JSON mode using profile defaults', async () => {
    const { receivedCredentials, runtime, stdout } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'support-ticket',
      'list',
      '--profile',
      'prod'
    ]);

    expect(receivedCredentials()).toMatchObject({
      profile: 'prod',
      location: 'Delhi',
      project_id: '12345'
    });
    const parsed = JSON.parse(stdout.buffer) as {
      action: string;
      items: Array<{ id: number }>;
    };
    expect(parsed.action).toBe('list');
    expect(parsed.items.map((item) => item.id)).toEqual([42]);
  });

  it('translates list filter flags using repeated --category/--status/--priority', async () => {
    const { runtime, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'support-ticket',
      'list',
      '--profile',
      'prod',
      '--category',
      'Cloud',
      '--category',
      'Billing',
      '--status',
      'New',
      '--status',
      'Closed',
      '--priority',
      'High',
      '--priority',
      'Low',
      '--year',
      '2026'
    ]);

    expect(supportTicketStub.listTickets).toHaveBeenCalledWith({
      category: 'Cloud,Billing',
      priority: 'High,Low',
      status: 'New,Closed',
      year: 2026
    });
  });

  it('still accepts the legacy comma-separated form for filter flags', async () => {
    const { runtime, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'support-ticket',
      'list',
      '--profile',
      'prod',
      '--category',
      'Cloud,Billing',
      '--status',
      'open',
      '--priority',
      'urgent',
      '--year',
      '2026'
    ]);

    expect(supportTicketStub.listTickets).toHaveBeenCalledWith({
      category: 'Cloud,Billing',
      priority: 'High,Medium',
      status: 'Open,On Hold,Waiting on Customer,Escalated',
      year: 2026
    });
  });

  it('supports mixed repeat + comma-separated filter input', async () => {
    const { runtime, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'support-ticket',
      'list',
      '--profile',
      'prod',
      '--category',
      'Cloud,Billing',
      '--category',
      'Sales',
      '--status',
      'open',
      '--status',
      'Closed'
    ]);

    expect(supportTicketStub.listTickets).toHaveBeenCalledWith({
      category: 'Cloud,Billing,Sales',
      status: 'Open,On Hold,Waiting on Customer,Escalated,Closed'
    });
  });

  it('rejects an unsupported --status value with a helpful error', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    program.exitOverride();

    await expect(
      program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'support-ticket',
        'list',
        '--profile',
        'prod',
        '--status',
        'bogus'
      ])
    ).rejects.toMatchObject({ code: 'INVALID_ENUM_INPUT' });
  });

  it('forwards pagination flags to the client', async () => {
    const { runtime, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'support-ticket',
      'list',
      '--profile',
      'prod',
      '--page-no',
      '2',
      '--per-page',
      '10'
    ]);

    expect(supportTicketStub.listTickets).toHaveBeenCalledWith({
      pageNo: 2,
      perPage: 10
    });
  });

  it('gets a ticket by id and emits human-readable output', async () => {
    const { runtime, stdout, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      'myaccount',
      'support-ticket',
      'get',
      '42',
      '--profile',
      'prod'
    ]);

    expect(supportTicketStub.getTicket).toHaveBeenCalledWith(42, {});
    expect(stdout.buffer).toContain('T-100042');
    expect(stdout.buffer).toContain('Asha Iyer');
  });

  it('no longer offers the removed ticket routing flags', async () => {
    const flagCases: string[][] = [
      ['get', '42', '--soc-ticket'],
      ['get', '42', '--abuse-ticket'],
      ['reply', 'list', '42', '--soc-ticket'],
      ['reply', 'create', '42', '--comment', 'hi', '--abuse-ticket']
    ];

    for (const extra of flagCases) {
      const { runtime } = createRuntimeFixture();
      await seedProfile(runtime);
      const program = createProgram(runtime);
      exitOverrideAll(program);

      await expect(
        program.parseAsync([
          'node',
          CLI_COMMAND_NAME,
          'myaccount',
          'support-ticket',
          ...extra,
          '--profile',
          'prod'
        ])
      ).rejects.toMatchObject({ code: 'commander.unknownOption' });
    }
  });

  it('no longer offers --channel or --priority-ticket on create and reply', async () => {
    const createCase = [
      'create',
      '--department-id',
      '1',
      '--subject',
      'subj',
      '--description',
      'desc',
      '--category',
      'Network',
      '--channel',
      'Email'
    ];
    const priorityCase = [...createCase.slice(0, -2), '--priority-ticket'];
    const replyCase = [
      'reply',
      'create',
      '42',
      '--comment',
      'hi',
      '--channel',
      'Web'
    ];

    for (const extra of [createCase, priorityCase, replyCase]) {
      const { runtime } = createRuntimeFixture();
      await seedProfile(runtime);
      const program = createProgram(runtime);
      exitOverrideAll(program);

      await expect(
        program.parseAsync([
          'node',
          CLI_COMMAND_NAME,
          'myaccount',
          'support-ticket',
          ...extra,
          '--profile',
          'prod'
        ])
      ).rejects.toMatchObject({ code: 'commander.unknownOption' });
    }
  });

  it('rejects SOC and Abuse category filters', async () => {
    const { runtime } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);
    program.exitOverride();

    await expect(
      program.parseAsync([
        'node',
        CLI_COMMAND_NAME,
        'myaccount',
        'support-ticket',
        'list',
        '--profile',
        'prod',
        '--category',
        'SOC'
      ])
    ).rejects.toMatchObject({ code: 'INVALID_ENUM_INPUT' });
  });

  it('lists ticket departments with their ids', async () => {
    const { runtime, stdout, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'support-ticket',
      'department',
      'list',
      '--profile',
      'prod'
    ]);

    expect(supportTicketStub.listDepartments).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(stdout.buffer) as {
      action: string;
      items: Array<{ id: number; name: string }>;
    };
    expect(parsed.action).toBe('department-list');
    expect(parsed).not.toHaveProperty('departments');
    expect(parsed.items).toEqual([
      {
        description: 'Infra and platform issues',
        id: 101,
        is_default: true,
        is_enabled: true,
        name: 'Cloud Support'
      }
    ]);
  });

  it('creates a ticket from required + optional flags and posts a normalized payload', async () => {
    const { runtime, stdout, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'support-ticket',
      'create',
      '--profile',
      'prod',
      '--department-id',
      '101',
      '--subject',
      'Cannot reach my VM',
      '--description',
      'VM is unreachable.',
      '--category',
      'Cloud',
      '--component',
      'Auto Scaling',
      '--resource',
      '2464:node-a:10.0.0.1',
      '--priority',
      'High',
      '--cc',
      'a@example.com',
      '--cc',
      'b@example.com'
    ]);

    expect(supportTicketStub.createTicket).toHaveBeenCalledWith({
      cc_email_list: ['a@example.com', 'b@example.com'],
      channel: 'Web',
      component: 'Auto Scaling',
      contact_person_email: '',
      contact_person_type: '',
      department: 101,
      description: 'VM is unreachable.',
      file_name: [],
      imagedata: [],
      priority: 'High',
      resource: [{ id: '2464', ip_address: '10.0.0.1', name: 'node-a' }],
      subject: 'Cannot reach my VM',
      ticket_category: 'Cloud'
    });
    expect(JSON.parse(stdout.buffer)).toMatchObject({
      action: 'create',
      ticket: { id: 42, ticket_number: 'T-100042' }
    });
  });

  it('replies on a ticket with a normalized comment', async () => {
    const { runtime, stdout, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'support-ticket',
      'reply',
      'create',
      '42',
      '--profile',
      'prod',
      '--comment',
      'Any update?'
    ]);

    expect(supportTicketStub.replyTicket).toHaveBeenCalledWith(42, {
      comment: 'Any update?',
      contact_person_email: '',
      contact_person_type: ''
    });
    expect(stdout.buffer).toBe(
      `${stableStringify({
        action: 'reply-create',
        message: 'Reply posted.',
        ticket_id: 42
      })}\n`
    );
  });

  it('closes a ticket via the close subcommand', async () => {
    const { runtime, stdout, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'support-ticket',
      'close',
      '466',
      '--profile',
      'prod',
      '--comment',
      'thanks'
    ]);

    expect(supportTicketStub.closeTicket).toHaveBeenCalledWith(466, {
      comment: 'thanks'
    });
    expect(JSON.parse(stdout.buffer)).toMatchObject({
      action: 'close',
      ticket_id: 466
    });
  });

  it('reopens a ticket via the reopen subcommand', async () => {
    const { runtime, stdout, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'support-ticket',
      'reopen',
      '466',
      '--profile',
      'prod',
      '--comment',
      'issue recurred'
    ]);

    expect(supportTicketStub.reopenTicket).toHaveBeenCalledWith(466, {
      comment: 'issue recurred'
    });
    expect(JSON.parse(stdout.buffer)).toMatchObject({
      action: 'reopen',
      ticket_id: 466
    });
  });

  it('fetches a ticket timeline via the timeline subcommand with filters', async () => {
    const { runtime, stdout, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    supportTicketStub.getTimeline.mockResolvedValueOnce([
      {
        actor: 'Asha Iyer',
        description: 'Ticket created',
        status: 'Open',
        time: '2026-05-18 14:32:15',
        type: 'created'
      }
    ]);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'support-ticket',
      'timeline',
      '466',
      '--profile',
      'prod',
      '--month',
      '05',
      '--year',
      '2026'
    ]);

    expect(supportTicketStub.getTimeline).toHaveBeenCalledWith(466, {
      month: 5,
      year: 2026
    });
    const parsed = JSON.parse(stdout.buffer) as {
      action: string;
      events: Array<{ event_type: string }>;
      filters: { month: number; year: number };
    };
    expect(parsed.action).toBe('timeline');
    expect(parsed.filters).toEqual({ month: 5, year: 2026 });
    expect(parsed.events.map((event) => event.event_type)).toEqual(['created']);
  });

  it('lists replies via reply list', async () => {
    const { runtime, stdout, supportTicketStub } = createRuntimeFixture();
    await seedProfile(runtime);
    supportTicketStub.listReplies.mockResolvedValueOnce([
      {
        author: { email: 'engineer@example.com', name: 'Engineer' },
        canReply: true,
        channel: 'EMAIL',
        createdTime: '2026-05-13T16:09:19.307Z',
        direction: 'out',
        id: 'thread-1',
        summary: 'Hello',
        visibility: 'public'
      }
    ]);
    const program = createProgram(runtime);

    await program.parseAsync([
      'node',
      CLI_COMMAND_NAME,
      '--json',
      'myaccount',
      'support-ticket',
      'reply',
      'list',
      '466',
      '--profile',
      'prod'
    ]);

    expect(supportTicketStub.listReplies).toHaveBeenCalledWith(466, {});
    const parsed = JSON.parse(stdout.buffer) as {
      action: string;
      items: Array<{ id: string }>;
    };
    expect(parsed.action).toBe('reply-list');
    expect(parsed.items.map((thread) => thread.id)).toEqual(['thread-1']);
  });
});
