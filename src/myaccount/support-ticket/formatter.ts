import { buildTable } from '../../core/table.js';

import { formatMyAccountCommand } from '../api.js';
import { stableStringify, type JsonValue } from '../../core/json.js';
import type {
  SupportTicketCloseCommandResult,
  SupportTicketCommandResult,
  SupportTicketCreateCommandResult,
  SupportTicketDepartmentItem,
  SupportTicketDepartmentsCommandResult,
  SupportTicketDetailItem,
  SupportTicketGetCommandResult,
  SupportTicketItem,
  SupportTicketListCommandResult,
  SupportTicketRepliesCommandResult,
  SupportTicketReopenCommandResult,
  SupportTicketReplyCommandResult,
  SupportTicketThreadItem,
  SupportTicketTimelineCommandResult,
  SupportTicketTimelineEventItem
} from './types/index.js';

export function renderSupportTicketResult(
  result: SupportTicketCommandResult,
  json: boolean
): string {
  return json
    ? renderSupportTicketJson(result)
    : renderSupportTicketHuman(result);
}

function renderSupportTicketHuman(result: SupportTicketCommandResult): string {
  switch (result.action) {
    case 'create':
      return renderCreateHuman(result);
    case 'get':
      return renderGetHuman(result);
    case 'department-list':
      return renderDepartmentsHuman(result);
    case 'list':
      return renderListHuman(result);
    case 'reply-create':
      return renderReplyHuman(result);
    case 'close':
      return renderCloseHuman(result);
    case 'reopen':
      return renderReopenHuman(result);
    case 'timeline':
      return renderTimelineHuman(result);
    case 'reply-list':
      return renderRepliesHuman(result);
  }
}

function renderCreateHuman(result: SupportTicketCreateCommandResult): string {
  // A create whose row id could not be found carries none (see the create
  // service); then point at the list instead of a get with no id.
  const id = result.ticket.id as number | undefined;
  const reference = result.ticket.ticket_number ?? String(id ?? '');
  const heading = `Created support ticket ${reference}.\n`;
  const next =
    id === undefined
      ? `\nNext: run ${formatMyAccountCommand('support-ticket list')} to find the ticket.\n`
      : `\nNext: run ${formatMyAccountCommand('support-ticket get ' + String(id))} to inspect the ticket.\n`;

  // When the full detail loaded, show it (real values, no nulls). When it
  // didn't, show only what the create response actually returned so we never
  // present fabricated "--" fields as if they were the ticket's real state.
  if (result.detail_loaded) {
    return `${heading}\n${formatSupportTicketDetailTable(result.ticket, result.account_manager)}\n${next}`;
  }

  return (
    heading +
    (id === undefined ? '' : `ID: ${id}\n`) +
    `Ticket Number: ${result.ticket.ticket_number ?? '--'}\n` +
    next
  );
}

function renderGetHuman(result: SupportTicketGetCommandResult): string {
  const id = String(result.ticket.id);
  return (
    `${formatSupportTicketDetailTable(result.ticket, result.account_manager)}\n` +
    formatHint(
      `read the conversation with ${formatMyAccountCommand('support-ticket reply list ' + id)}, ` +
        `or respond with ${formatMyAccountCommand('support-ticket reply create ' + id)}.`
    )
  );
}

function renderDepartmentsHuman(
  result: SupportTicketDepartmentsCommandResult
): string {
  if (result.departments.length === 0) {
    return 'No support ticket departments found.\n';
  }

  return (
    `${formatSupportTicketDepartmentsTable(result.departments)}\n` +
    formatHint(
      `pass an id from the ID column as ${formatMyAccountCommand('support-ticket create --department-id <department-id>')} to route a new ticket.`
    )
  );
}

function renderListHuman(result: SupportTicketListCommandResult): string {
  if (result.items.length === 0) {
    return 'No support tickets found.\n';
  }

  return (
    `${formatSupportTicketListTable(result.items)}\n${formatListFooter(result)}` +
    formatHint(
      `use a ticket id from the ID column with ${formatMyAccountCommand('support-ticket get <ticket-id>')} to view full details.`
    )
  );
}

function renderReplyHuman(result: SupportTicketReplyCommandResult): string {
  return (
    `Replied to support ticket ${result.ticket_id}.\n` +
    `Message: ${result.message || '--'}\n` +
    formatHint(
      `view the full conversation with ${formatMyAccountCommand('support-ticket reply list ' + String(result.ticket_id))}.`
    )
  );
}

function renderCloseHuman(result: SupportTicketCloseCommandResult): string {
  return (
    `Closed support ticket ${result.ticket_id}.\n` +
    `Message: ${result.message || '--'}\n` +
    formatHint(
      `reopen this ticket if needed with ${formatMyAccountCommand('support-ticket reopen ' + String(result.ticket_id))}.`
    )
  );
}

function renderReopenHuman(result: SupportTicketReopenCommandResult): string {
  return (
    `Reopened support ticket ${result.ticket_id}.\n` +
    `Message: ${result.message || '--'}\n` +
    formatHint(
      `add a reply with ${formatMyAccountCommand('support-ticket reply create ' + String(result.ticket_id))}, ` +
        `or close it again with ${formatMyAccountCommand('support-ticket close ' + String(result.ticket_id))}.`
    )
  );
}

function renderTimelineHuman(
  result: SupportTicketTimelineCommandResult
): string {
  if (result.events.length === 0) {
    return `No timeline events on support ticket ${result.ticket_id}.\n`;
  }

  return (
    `Timeline for support ticket ${result.ticket_id}:\n${formatSupportTicketTimelineTable(result.events)}\n` +
    formatHint(
      `view the ticket's current details with ${formatMyAccountCommand('support-ticket get ' + String(result.ticket_id))}.`
    )
  );
}

function renderRepliesHuman(result: SupportTicketRepliesCommandResult): string {
  if (result.threads.length === 0) {
    return `No replies on support ticket ${result.ticket_id}.\n`;
  }

  return (
    `Replies on support ticket ${result.ticket_id}:\n${formatSupportTicketRepliesTable(result.threads)}\n` +
    formatHint(
      `respond to this ticket with ${formatMyAccountCommand('support-ticket reply create ' + String(result.ticket_id))}.`
    )
  );
}

/**
 * Render a one-line usage hint shown beneath human-readable output. Hints only
 * appear in the human renderer — never in JSON — so scripted output stays a
 * clean, parseable payload.
 */
function formatHint(text: string): string {
  return `\nTip: ${text}\n`;
}

function renderSupportTicketJson(result: SupportTicketCommandResult): string {
  return `${stableStringify(normalizeSupportTicketJson(result))}\n`;
}

function normalizeSupportTicketJson(
  result: SupportTicketCommandResult
): JsonValue {
  switch (result.action) {
    case 'create':
      return {
        account_manager: result.account_manager,
        action: 'create',
        detail_loaded: result.detail_loaded,
        ticket: normalizeSupportTicketDetailJson(result.ticket)
      };
    case 'department-list':
      return {
        action: 'department-list',
        items: result.departments.map((department) => ({
          description: department.description,
          id: department.id,
          is_default: department.is_default,
          is_enabled: department.is_enabled,
          name: department.name
        }))
      };
    case 'get':
      return {
        account_manager: result.account_manager,
        action: 'get',
        ticket: normalizeSupportTicketDetailJson(result.ticket)
      };
    case 'list':
      return {
        account_manager: result.account_manager,
        action: 'list',
        items: sortSupportTicketItems(result.items).map((item) =>
          normalizeSupportTicketItemJson(item)
        ),
        page: {
          open_count: result.page.open_count,
          page_no: result.page.page_no,
          per_page: result.page.per_page,
          resolved_count: result.page.resolved_count,
          total_pages: result.page.total_pages,
          total_records: result.page.total_records,
          urgent_count: result.page.urgent_count
        }
      };
    case 'reply-create':
      return {
        action: 'reply-create',
        message: result.message,
        ticket_id: result.ticket_id
      };
    case 'close':
      return {
        action: 'close',
        message: result.message,
        ticket_id: result.ticket_id
      };
    case 'reopen':
      return {
        action: 'reopen',
        message: result.message,
        ticket_id: result.ticket_id
      };
    case 'timeline':
      return {
        action: 'timeline',
        events: result.events.map((event) => ({
          actor: event.actor,
          description: event.description,
          event_type: event.event_type,
          status: event.status,
          time: event.time
        })),
        filters: {
          month: result.filters.month,
          year: result.filters.year
        },
        ticket_id: result.ticket_id
      };
    case 'reply-list':
      return {
        action: 'reply-list',
        items: result.threads.map((thread) =>
          normalizeSupportTicketThreadJson(thread)
        ),
        ticket_id: result.ticket_id
      };
  }
}

function formatSupportTicketDetailTable(
  ticket: SupportTicketDetailItem,
  accountManager: string | null
): string {
  const ccList =
    ticket.emails_cc_on_ticket.length === 0
      ? '--'
      : ticket.emails_cc_on_ticket.join(', ');

  const rows: [string, string][] = [
    ['ID', String(ticket.id)],
    ['Number', ticket.ticket_number ?? '--'],
    ['Subject', ticket.subject ?? '--'],
    ['Status', ticket.status ?? '--'],
    ['Priority', ticket.priority ?? '--'],
    ['Category', ticket.ticket_category ?? '--'],
    ['Department', ticket.department ?? '--'],
    ['Created', ticket.created_at ?? '--'],
    ['Updated', ticket.updated_at ?? '--'],
    ['Due Date', ticket.due_date ?? '--'],
    ['Reply Allowed', formatReplyOption(ticket.reply_option)],
    ['Customer Type', ticket.customer_type ?? '--'],
    ['CC', ccList]
  ];

  if (accountManager !== null) {
    rows.push(['Account Manager', accountManager]);
  }

  rows.push(['Description', ticket.description ?? '--']);

  const table = buildTable({ head: ['Field', 'Value'] });
  rows.forEach((row) => table.push(row));

  return table.toString();
}

function formatSupportTicketRepliesTable(
  threads: SupportTicketThreadItem[]
): string {
  const table = buildTable({
    head: ['Time', 'Author', 'Summary', 'Attachments']
  });

  threads.forEach((thread) => {
    const author =
      thread.author_name === null
        ? '--'
        : thread.author_email === null
          ? thread.author_name
          : `${thread.author_name} <${thread.author_email}>`;
    const attachments =
      thread.attachments.length === 0
        ? '--'
        : thread.attachments.map((att) => att.file_name || '--').join(', ');
    // Make truncation visible in the table itself, not just on stderr.
    const summary =
      thread.summary === null
        ? '--'
        : thread.is_summary_complete
          ? thread.summary
          : `${thread.summary} [truncated — full content unavailable]`;

    table.push([thread.created_time ?? '--', author, summary, attachments]);
  });

  return table.toString();
}

function formatSupportTicketTimelineTable(
  events: SupportTicketTimelineEventItem[]
): string {
  const table = buildTable({
    head: ['Time', 'Event', 'Actor', 'Status', 'Description']
  });

  events.forEach((event) => {
    table.push([
      event.time ?? '--',
      event.event_type ?? '--',
      event.actor ?? '--',
      event.status ?? '--',
      event.description ?? '--'
    ]);
  });

  return table.toString();
}

function formatSupportTicketDepartmentsTable(
  departments: SupportTicketDepartmentItem[]
): string {
  const table = buildTable({ head: ['ID', 'Name', 'Description', 'Default'] });

  [...departments]
    .sort((left, right) => left.id - right.id)
    .forEach((department) => {
      table.push([
        String(department.id),
        department.name ?? '--',
        department.description ?? '--',
        department.is_default ? 'yes' : 'no'
      ]);
    });

  return table.toString();
}

function normalizeSupportTicketThreadJson(
  thread: SupportTicketThreadItem
): JsonValue {
  return {
    attachments: thread.attachments.map((att) => ({
      download_url: att.download_url,
      file_name: att.file_name
    })),
    author_email: thread.author_email,
    author_name: thread.author_name,
    author_type: thread.author_type,
    can_reply: thread.can_reply,
    cc: thread.cc,
    channel: thread.channel,
    content_type: thread.content_type,
    created_time: thread.created_time,
    direction: thread.direction,
    id: thread.id,
    is_description_thread: thread.is_description_thread,
    is_summary_complete: thread.is_summary_complete,
    summary: thread.summary,
    to: thread.to,
    visibility: thread.visibility
  };
}

function formatSupportTicketListTable(items: SupportTicketItem[]): string {
  const table = buildTable({
    head: ['ID', 'Number', 'Subject', 'Status', 'Priority', 'Category']
  });

  sortSupportTicketItems(items).forEach((item) => {
    table.push([
      String(item.id),
      item.ticket_number ?? '--',
      truncate(item.subject ?? '--', 48),
      item.status ?? '--',
      item.priority ?? '--',
      item.ticket_category ?? '--'
    ]);
  });

  return table.toString();
}

function formatListFooter(result: {
  account_manager: string | null;
  page: {
    open_count: number | null;
    page_no: number | null;
    per_page: number | null;
    resolved_count: number | null;
    total_pages: number | null;
    total_records: number | null;
    urgent_count: number | null;
  };
}): string {
  const lines: string[] = [];
  const pageParts: string[] = [];

  if (result.page.page_no !== null && result.page.total_pages !== null) {
    pageParts.push(`Page ${result.page.page_no} of ${result.page.total_pages}`);
  }

  if (result.page.total_records !== null) {
    pageParts.push(`${result.page.total_records} total`);
  }

  if (pageParts.length > 0) {
    lines.push(pageParts.join(' • '));
  }

  const countParts: string[] = [];

  if (result.page.open_count !== null) {
    countParts.push(`Open: ${result.page.open_count}`);
  }

  if (result.page.urgent_count !== null) {
    countParts.push(`Urgent: ${result.page.urgent_count}`);
  }

  if (result.page.resolved_count !== null) {
    countParts.push(`Resolved: ${result.page.resolved_count}`);
  }

  if (countParts.length > 0) {
    lines.push(countParts.join(' • '));
  }

  if (result.account_manager !== null) {
    lines.push(`Account Manager: ${result.account_manager}`);
  }

  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

function normalizeSupportTicketItemJson(item: SupportTicketItem): JsonValue {
  return {
    assignee_id: item.assignee_id,
    attachment_count: item.attachment_count,
    category: item.category,
    channel: item.channel,
    comment_count: item.comment_count,
    contact_id: item.contact_id,
    created_at: item.created_at,
    creator_email: item.creator_email,
    customer_id: item.customer_id,
    department: item.department,
    department_id: item.department_id,
    description: item.description,
    due_date: item.due_date,
    email: item.email,
    emails_cc_on_ticket: [...item.emails_cc_on_ticket].sort(),
    id: item.id,
    is_priority_ticket: item.is_priority_ticket,
    priority: item.priority,
    reply_option: item.reply_option,
    status: item.status,
    sub_category: item.sub_category,
    subject: item.subject,
    task_count: item.task_count,
    ticket_category: item.ticket_category,
    ticket_id: item.ticket_id,
    ticket_number: item.ticket_number,
    updated_at: item.updated_at
  };
}

function normalizeSupportTicketDetailJson(
  item: SupportTicketDetailItem
): JsonValue {
  return {
    ...(normalizeSupportTicketItemJson(item) as Record<string, JsonValue>),
    crn: item.crn,
    customer_type: item.customer_type
  };
}

function sortSupportTicketItems(
  items: SupportTicketItem[]
): SupportTicketItem[] {
  return [...items].sort((left, right) => right.id - left.id);
}

function formatReplyOption(value: boolean | null): string {
  if (value === null) {
    return '--';
  }

  return value ? 'yes' : 'no';
}

function truncate(value: string, max: number): string {
  if (value.length <= max) {
    return value;
  }

  return `${value.slice(0, Math.max(0, max - 1))}…`;
}
