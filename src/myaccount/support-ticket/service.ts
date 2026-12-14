import { resolveStoredCredentials } from '../../config/index.js';
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatMyAccountCommand } from '../api.js';
import type { SupportTicketClient } from './client.js';
import {
  CATEGORIES_REQUIRING_COMPONENT,
  CATEGORIES_REQUIRING_PRIORITY,
  COMMENT_MAX_LENGTH,
  DEFAULT_CHANNEL,
  DESCRIPTION_MAX_LENGTH,
  SUBJECT_MAX_LENGTH,
  THREAD_EXPANSION_CONCURRENCY,
  VALID_PRIORITIES,
  VALID_TICKET_CATEGORIES
} from './constants.js';
import {
  buildDetailFromCreateResult,
  buildListResult,
  extractThreadText,
  isSummaryTruncated,
  normalizeSupportTicketDepartment,
  normalizeSupportTicketDetail,
  normalizeSupportTicketThread,
  normalizeSupportTicketTimelineEvent
} from './mappers.js';
import {
  assertEnum,
  assertMonth,
  assertNonEmptyTrimmed,
  assertPositiveInteger,
  normalizeCcEmails,
  normalizeOptionalString,
  parseCategoryFilter,
  parseContactContext,
  parsePriorityFilter,
  parseResources,
  parseStatusFilter,
  parseTicketTypeFlags,
  readAndEncodeAttachments,
  type AttachmentPayload,
  type SupportTicketContactContext
} from './normalizers.js';
import type {
  SupportTicketCategory,
  SupportTicketCloseCommandResult,
  SupportTicketCloseOptions,
  SupportTicketContextOptions,
  SupportTicketCreateCommandResult,
  SupportTicketCreateOptions,
  SupportTicketCreateRequest,
  SupportTicketCreateResult,
  SupportTicketDepartmentsCommandResult,
  SupportTicketGetCommandResult,
  SupportTicketGetOptions,
  SupportTicketGetQuery,
  SupportTicketListCommandResult,
  SupportTicketListOptions,
  SupportTicketPriority,
  SupportTicketRepliesCommandResult,
  SupportTicketReopenCommandResult,
  SupportTicketReopenOptions,
  SupportTicketReplyCommandResult,
  SupportTicketReplyOptions,
  SupportTicketResource,
  SupportTicketServiceDependencies,
  SupportTicketThreadItem,
  SupportTicketTimelineCommandResult,
  SupportTicketTimelineOptions
} from './types/index.js';

export class SupportTicketService {
  constructor(
    private readonly dependencies: SupportTicketServiceDependencies
  ) {}

  async createTicket(
    options: SupportTicketCreateOptions
  ): Promise<SupportTicketCreateCommandResult> {
    const input = parseCreateTicketInput(options);
    const attachments = await readAndEncodeAttachments(
      options.attachment,
      (path) => this.dependencies.readAttachmentFile(path)
    );

    const client = await this.createClient(options);
    const created = await client.createTicket(
      buildCreateTicketRequest(input, attachments)
    );

    return loadCreatedTicket(client, created, input);
  }

  async listDepartments(
    options: SupportTicketContextOptions
  ): Promise<SupportTicketDepartmentsCommandResult> {
    const client = await this.createClient(options);
    const departments = await client.listDepartments();

    return {
      action: 'department-list',
      departments: departments.map((department) =>
        normalizeSupportTicketDepartment(department)
      )
    };
  }

  async getTicket(
    ticketId: string,
    options: SupportTicketGetOptions
  ): Promise<SupportTicketGetCommandResult> {
    const normalizedTicketId = assertPositiveInteger(ticketId, '<ticketId>');
    const { contactEmail, contactType } = parseContactContext(options);
    const typeFlags = parseTicketTypeFlags(options);
    const client = await this.createClient(options);
    const { account_manager, ticket } = await client.getTicket(
      normalizedTicketId,
      buildGetQuery(contactEmail, contactType, typeFlags)
    );

    return {
      account_manager,
      action: 'get',
      ticket: normalizeSupportTicketDetail(ticket)
    };
  }

  async listTickets(
    options: SupportTicketListOptions
  ): Promise<SupportTicketListCommandResult> {
    const pageNo =
      options.pageNo === undefined
        ? undefined
        : assertPositiveInteger(options.pageNo, '--page-no');
    const perPage =
      options.perPage === undefined
        ? undefined
        : assertPositiveInteger(options.perPage, '--per-page');
    const year =
      options.year === undefined
        ? undefined
        : assertPositiveInteger(options.year, '--year');
    const { category, abuseTicket, socTicket } = parseCategoryFilter(
      options.category
    );
    const status = parseStatusFilter(options.status);
    const priority = parsePriorityFilter(options.priority);
    const { contactEmail, contactType } = parseContactContext(options);

    const client = await this.createClient(options);
    const page = await client.listTickets({
      ...(abuseTicket ? { abuseTicket: true } : {}),
      ...(category === undefined ? {} : { category }),
      ...(contactEmail === undefined ? {} : { contactEmail }),
      ...(contactType === undefined ? {} : { contactType }),
      ...(pageNo === undefined ? {} : { pageNo }),
      ...(perPage === undefined ? {} : { perPage }),
      ...(priority === undefined ? {} : { priority }),
      ...(socTicket ? { socTicket: true } : {}),
      ...(status === undefined ? {} : { status }),
      ...(year === undefined ? {} : { year })
    });

    return buildListResult(page);
  }

  async replyTicket(
    ticketId: string,
    options: SupportTicketReplyOptions
  ): Promise<SupportTicketReplyCommandResult> {
    const normalizedTicketId = assertPositiveInteger(ticketId, '<ticketId>');
    const comment = assertNonEmptyTrimmed(
      options.comment,
      '--comment',
      COMMENT_MAX_LENGTH
    );
    const { contactEmail, contactType } = parseContactContext(options);
    const { abuseTicket, socTicket } = parseTicketTypeFlags(options);
    const attachments = await readAndEncodeAttachments(
      options.attachment,
      (path) => this.dependencies.readAttachmentFile(path)
    );

    const client = await this.createClient(options);
    const result = await client.replyTicket(normalizedTicketId, {
      abuse_ticket: abuseTicket,
      soc_ticket: socTicket,
      comment,
      contact_person_email: contactEmail ?? '',
      contact_person_type: contactType ?? '',
      ...(attachments === undefined
        ? {}
        : {
            file_name: attachments.fileNames,
            imagedata: attachments.imagedata
          })
    });

    return {
      action: 'reply-create',
      message: result.message,
      ticket_id: normalizedTicketId
    };
  }

  async closeTicket(
    ticketId: string,
    options: SupportTicketCloseOptions
  ): Promise<SupportTicketCloseCommandResult> {
    const normalizedTicketId = assertPositiveInteger(ticketId, '<ticketId>');
    const comment = assertNonEmptyTrimmed(
      options.comment,
      '--comment',
      COMMENT_MAX_LENGTH
    );
    const { contactEmail, contactType } = parseContactContext(options);
    const client = await this.createClient(options);
    const result = await client.closeTicket(normalizedTicketId, {
      comment,
      ...(contactEmail === undefined
        ? {}
        : { contact_person_email: contactEmail }),
      ...(contactType === undefined ? {} : { contact_person_type: contactType })
    });

    return {
      action: 'close',
      message: result.message,
      ticket_id: normalizedTicketId
    };
  }

  async reopenTicket(
    ticketId: string,
    options: SupportTicketReopenOptions
  ): Promise<SupportTicketReopenCommandResult> {
    const normalizedTicketId = assertPositiveInteger(ticketId, '<ticketId>');
    const comment = assertNonEmptyTrimmed(
      options.comment,
      '--comment',
      COMMENT_MAX_LENGTH
    );
    const { contactEmail, contactType } = parseContactContext(options);
    const client = await this.createClient(options);
    const result = await client.reopenTicket(normalizedTicketId, {
      comment,
      ...(contactEmail === undefined
        ? {}
        : { contact_person_email: contactEmail }),
      ...(contactType === undefined ? {} : { contact_person_type: contactType })
    });

    return {
      action: 'reopen',
      message: result.message,
      ticket_id: normalizedTicketId
    };
  }

  async getTimeline(
    ticketId: string,
    options: SupportTicketTimelineOptions
  ): Promise<SupportTicketTimelineCommandResult> {
    const normalizedTicketId = assertPositiveInteger(ticketId, '<ticketId>');
    const month =
      options.month === undefined
        ? undefined
        : assertMonth(options.month, '--month');
    const year =
      options.year === undefined
        ? undefined
        : assertPositiveInteger(options.year, '--year');

    const client = await this.createClient(options);
    const events = await client.getTimeline(normalizedTicketId, {
      ...(month === undefined ? {} : { month }),
      ...(year === undefined ? {} : { year })
    });

    return {
      action: 'timeline',
      events: events.map((event) => normalizeSupportTicketTimelineEvent(event)),
      filters: {
        month: month ?? null,
        year: year ?? null
      },
      ticket_id: normalizedTicketId
    };
  }

  async getReplies(
    ticketId: string,
    options: SupportTicketGetOptions
  ): Promise<SupportTicketRepliesCommandResult> {
    const normalizedTicketId = assertPositiveInteger(ticketId, '<ticketId>');
    const { contactEmail, contactType } = parseContactContext(options);
    const typeFlags = parseTicketTypeFlags(options);
    const client = await this.createClient(options);
    const threads = await client.listReplies(
      normalizedTicketId,
      buildGetQuery(contactEmail, contactType, typeFlags)
    );

    const expandedThreads = await mapWithConcurrency(
      threads,
      THREAD_EXPANSION_CONCURRENCY,
      async (thread): Promise<SupportTicketThreadItem> => {
        if (!isSummaryTruncated(thread.summary)) {
          return normalizeSupportTicketThread(thread, true);
        }

        // The list endpoint returned a truncated preview; try to load the full
        // thread body. If that fails (or yields no text) we keep the truncated
        // summary but flag it as incomplete so the gap is never silent.
        try {
          const detail = await client.getThread(normalizedTicketId, thread.id);
          const fullText = extractThreadText(detail);
          return fullText === undefined
            ? normalizeSupportTicketThread(thread, false)
            : normalizeSupportTicketThread(
                { ...thread, summary: fullText },
                true
              );
        } catch {
          return normalizeSupportTicketThread(thread, false);
        }
      }
    );

    const incompleteCount = expandedThreads.filter(
      (thread) => !thread.is_summary_complete
    ).length;

    return {
      action: 'reply-list',
      ticket_id: normalizedTicketId,
      threads: expandedThreads,
      warnings:
        incompleteCount === 0
          ? []
          : [
              `Showing truncated text for ${incompleteCount} of ${expandedThreads.length} replies: the full content could not be loaded.`
            ]
    };
  }

  private async createClient(
    options: SupportTicketContextOptions
  ): Promise<SupportTicketClient> {
    return this.dependencies.createSupportTicketClient(
      await resolveStoredCredentials(this.dependencies.store, options)
    );
  }
}

interface CreateTicketInput extends SupportTicketContactContext {
  ccEmails: string[] | undefined;
  component: string | undefined;
  department: number;
  description: string;
  priority: SupportTicketPriority | undefined;
  resources: SupportTicketResource[];
  subject: string;
  ticketCategory: SupportTicketCategory;
}

function parseCreateTicketInput(
  options: SupportTicketCreateOptions
): CreateTicketInput {
  const subject = assertNonEmptyTrimmed(
    options.subject,
    '--subject',
    SUBJECT_MAX_LENGTH,
    { asciiPrintableOnly: true }
  );
  const description = assertNonEmptyTrimmed(
    options.description,
    '--description',
    DESCRIPTION_MAX_LENGTH
  );
  const department = assertPositiveInteger(
    options.departmentId,
    '--department-id'
  );
  const ticketCategory = assertEnum(
    options.category,
    VALID_TICKET_CATEGORIES,
    '--category'
  );
  const priority =
    options.priority === undefined
      ? undefined
      : assertEnum(options.priority, VALID_PRIORITIES, '--priority');
  const { contactEmail, contactType } = parseContactContext(options);
  const ccEmails = normalizeCcEmails(options.cc);
  const component = normalizeOptionalString(options.component);
  const resources = parseResources(options.resource);

  assertCreateTicketCategoryRules(
    ticketCategory,
    component,
    priority,
    options.resource
  );

  return {
    ccEmails,
    component,
    contactEmail,
    contactType,
    department,
    description,
    priority,
    resources,
    subject,
    ticketCategory
  };
}

// Some flags are required, or not allowed, depending on the ticket category.
function assertCreateTicketCategoryRules(
  ticketCategory: SupportTicketCategory,
  component: string | undefined,
  priority: SupportTicketPriority | undefined,
  rawResources: string[] | undefined
): void {
  if (CATEGORIES_REQUIRING_COMPONENT.has(ticketCategory) && !component) {
    throw new CliError(
      `--component is required when --category is ${ticketCategory}.`,
      {
        code: 'MISSING_REQUIRED_INPUT',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass --component for ${ticketCategory} tickets.`
      }
    );
  }
  if (
    CATEGORIES_REQUIRING_PRIORITY.has(ticketCategory) &&
    priority === undefined
  ) {
    throw new CliError(
      `--priority is required when --category is ${ticketCategory}.`,
      {
        code: 'MISSING_REQUIRED_INPUT',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass --priority (High, Medium, or Low) for ${ticketCategory} tickets.`
      }
    );
  }
  if (
    ticketCategory !== 'Cloud' &&
    rawResources !== undefined &&
    rawResources.length > 0
  ) {
    throw new CliError(
      `--resource is only supported for Cloud tickets, not ${ticketCategory}.`,
      {
        code: 'INVALID_INPUT_COMBINATION',
        exitCode: EXIT_CODES.usage,
        suggestion: `Drop --resource when --category is ${ticketCategory}.`
      }
    );
  }
}

// Sales tickets send an empty component and a null priority. Only Cloud
// tickets send resources; every other category sends null.
function resolveCategoryFields(input: CreateTicketInput): {
  component: string | undefined;
  priority: SupportTicketPriority | null | undefined;
  resource: SupportTicketResource[] | null;
} {
  const isSales = input.ticketCategory === 'Sales';
  return {
    component: isSales ? '' : input.component,
    priority: isSales ? null : input.priority,
    resource:
      input.ticketCategory === 'Cloud' && input.resources.length > 0
        ? input.resources
        : null
  };
}

function buildCreateTicketRequest(
  input: CreateTicketInput,
  attachments: AttachmentPayload | undefined
): SupportTicketCreateRequest {
  const categoryFields = resolveCategoryFields(input);
  return {
    cc_email_list: input.ccEmails ?? [],
    channel: DEFAULT_CHANNEL,
    ...(categoryFields.component === undefined
      ? {}
      : { component: categoryFields.component }),
    contact_person_email: input.contactEmail ?? '',
    contact_person_type: input.contactType ?? '',
    department: input.department,
    description: input.description,
    file_name: attachments?.fileNames ?? [],
    imagedata: attachments?.imagedata ?? [],
    ...(categoryFields.priority === undefined
      ? {}
      : { priority: categoryFields.priority }),
    resource: categoryFields.resource,
    subject: input.subject,
    ticket_category: input.ticketCategory
  };
}

// The create endpoint returns only the identifiers, so fetch the full detail
// in a follow-up request. If that fetch fails the ticket was still created,
// so fall back to the identifiers we have and surface a warning rather than
// failing the whole command.
async function loadCreatedTicket(
  client: SupportTicketClient,
  created: SupportTicketCreateResult,
  contact: SupportTicketContactContext
): Promise<SupportTicketCreateCommandResult> {
  const { contactEmail, contactType } = contact;
  const rowId =
    created.id ?? (await findCreatedRowId(client, created, contact));
  try {
    if (rowId === undefined) {
      throw new Error('the new ticket is not in the ticket list yet');
    }
    const { account_manager, ticket } = await client.getTicket(
      rowId,
      buildGetQuery(contactEmail, contactType, {
        abuseTicket: false,
        socTicket: false
      })
    );

    return {
      account_manager,
      action: 'create',
      detail_loaded: true,
      ticket: normalizeSupportTicketDetail(ticket),
      warnings: []
    };
  } catch (cause) {
    const next =
      rowId === undefined
        ? formatMyAccountCommand('support-ticket list')
        : formatMyAccountCommand(`support-ticket get ${rowId}`);
    return {
      account_manager: null,
      action: 'create',
      detail_loaded: false,
      ticket: buildDetailFromCreateResult(created, rowId),
      warnings: [
        `Ticket ${created.ticket_number ?? created.ticket_id ?? ''} was created, but its full detail could not be loaded${formatCause(cause)}. Run ${next} to view it.`
      ]
    };
  }
}

// The create reply has no row id, so find the new ticket in the newest page of
// the list by its reference. Best effort: undefined when it is not there.
async function findCreatedRowId(
  client: SupportTicketClient,
  created: SupportTicketCreateResult,
  contact: SupportTicketContactContext
): Promise<number | undefined> {
  try {
    const page = await client.listTickets({
      ...(contact.contactEmail === undefined
        ? {}
        : { contactEmail: contact.contactEmail }),
      ...(contact.contactType === undefined
        ? {}
        : { contactType: contact.contactType }),
      pageNo: 1,
      perPage: 50
    });
    return page.items.find(
      (item) =>
        (created.ticket_id != null && item.ticket_id === created.ticket_id) ||
        (created.ticket_number != null &&
          item.ticket_number === created.ticket_number)
    )?.id;
  } catch {
    return undefined;
  }
}

function buildGetQuery(
  contactEmail: string | undefined,
  contactType: string | undefined,
  typeFlags: { abuseTicket: boolean; socTicket: boolean }
): SupportTicketGetQuery {
  return {
    ...(typeFlags.abuseTicket ? { abuse_ticket: true } : {}),
    ...(contactEmail === undefined
      ? {}
      : { contact_person_email: contactEmail }),
    ...(contactType === undefined ? {} : { contact_person_type: contactType }),
    ...(typeFlags.socTicket ? { soc_ticket: true } : {})
  };
}

function formatCause(cause: unknown): string {
  if (cause instanceof Error && cause.message.length > 0) {
    return ` (${cause.message})`;
  }

  return '';
}

async function mapWithConcurrency<TIn, TOut>(
  items: readonly TIn[],
  limit: number,
  worker: (item: TIn, index: number) => Promise<TOut>
): Promise<TOut[]> {
  const results: TOut[] = new Array<TOut>(items.length);
  let nextIndex = 0;

  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (true) {
        const current = nextIndex++;
        if (current >= items.length) {
          return;
        }
        results[current] = await worker(items[current] as TIn, current);
      }
    }
  );

  await Promise.all(runners);
  return results;
}
