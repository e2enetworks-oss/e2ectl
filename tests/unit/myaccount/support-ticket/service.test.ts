import type {
  ConfigFile,
  ResolvedCredentials
} from '../../../../src/config/index.js';
import type {
  SupportTicketClient,
  SupportTicketDetail
} from '../../../../src/myaccount/support-ticket/index.js';
import { SupportTicketService } from '../../../../src/myaccount/support-ticket/service.js';

function createConfig(): ConfigFile {
  return {
    default: 'prod',
    profiles: {
      prod: {
        api_key: 'api-key',
        auth_token: 'auth-token',
        myaccount: { location: 'Delhi', project_id: '98765' }
      }
    }
  };
}

function sampleTicketDetail(): SupportTicketDetail {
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

function createServiceFixture(): {
  closeTicket: ReturnType<typeof vi.fn>;
  createTicket: ReturnType<typeof vi.fn>;
  createSupportTicketClient: ReturnType<typeof vi.fn>;
  getThread: ReturnType<typeof vi.fn>;
  getTicket: ReturnType<typeof vi.fn>;
  getTimeline: ReturnType<typeof vi.fn>;
  listDepartments: ReturnType<typeof vi.fn>;
  listReplies: ReturnType<typeof vi.fn>;
  listTickets: ReturnType<typeof vi.fn>;
  readAttachmentFile: ReturnType<typeof vi.fn>;
  receivedCredentials: () => ResolvedCredentials | undefined;
  reopenTicket: ReturnType<typeof vi.fn>;
  replyTicket: ReturnType<typeof vi.fn>;
  service: SupportTicketService;
} {
  const closeTicket = vi.fn();
  // Default create flow: the create endpoint returns identifiers only and the
  // service fetches the full detail in a follow-up getTicket call.
  const createTicket = vi.fn(() =>
    Promise.resolve({ id: 42, ticket_id: 'ZD-123', ticket_number: 'T-100042' })
  );
  const getThread = vi.fn();
  const getTicket = vi.fn(() =>
    Promise.resolve({
      account_manager: 'Asha Iyer',
      ticket: sampleTicketDetail()
    })
  );
  const getTimeline = vi.fn(() => Promise.resolve([]));
  const listDepartments = vi.fn(() => Promise.resolve([]));
  const listReplies = vi.fn();
  const listTickets = vi.fn();
  const reopenTicket = vi.fn();
  const replyTicket = vi.fn();
  const readAttachmentFile = vi.fn(() =>
    Promise.resolve(Buffer.from('stub', 'utf8'))
  );
  let credentials: ResolvedCredentials | undefined;

  const supportTicketClient: SupportTicketClient = {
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
  };
  const createSupportTicketClient = vi.fn(
    (resolvedCredentials: ResolvedCredentials) => {
      credentials = resolvedCredentials;
      return supportTicketClient;
    }
  );
  const service = new SupportTicketService({
    createSupportTicketClient,
    readAttachmentFile,
    store: {
      configPath: '/tmp/e2ectl-config.json',
      read: () => Promise.resolve(createConfig())
    }
  });

  return {
    closeTicket,
    createTicket,
    createSupportTicketClient,
    getThread,
    getTicket,
    getTimeline,
    listDepartments,
    listReplies,
    listTickets,
    readAttachmentFile,
    receivedCredentials: () => credentials,
    reopenTicket,
    replyTicket,
    service
  };
}

describe('SupportTicketService', () => {
  it('lists tickets using resolved saved defaults and normalizes fields', async () => {
    const { listTickets, receivedCredentials, service } =
      createServiceFixture();

    listTickets.mockResolvedValue({
      account_manager: 'Asha Iyer',
      items: [sampleTicketDetail()],
      open_count: 7,
      page_no: 1,
      per_page: 25,
      resolved_count: 50,
      total_pages: 3,
      total_records: 57,
      urgent_count: 2
    });

    const result = await service.listTickets({ profile: 'prod' });

    expect(receivedCredentials()).toMatchObject({
      profile: 'prod',
      location: 'Delhi',
      project_id: '98765'
    });
    expect(result.action).toBe('list');
    expect(result.account_manager).toBe('Asha Iyer');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: 42,
      priority: 'High',
      status: 'Open',
      subject: 'Cannot reach my VM',
      ticket_number: 'T-100042'
    });
    expect(result.page).toEqual({
      open_count: 7,
      page_no: 1,
      per_page: 25,
      resolved_count: 50,
      total_pages: 3,
      total_records: 57,
      urgent_count: 2
    });
  });

  it('splits SOC/Abuse out of --category and forwards remaining categories as ticket_category', async () => {
    const { listTickets, service } = createServiceFixture();

    listTickets.mockResolvedValue({
      account_manager: null,
      items: [],
      open_count: null,
      page_no: null,
      per_page: null,
      resolved_count: null,
      total_pages: null,
      total_records: null,
      urgent_count: null
    });

    await service.listTickets({
      profile: 'prod',
      category: ['cloud,SOC,Abuse,billing']
    });

    expect(listTickets).toHaveBeenCalledWith({
      abuseTicket: true,
      category: 'Cloud,Billing',
      socTicket: true
    });
  });

  it('expands --status open/resolved and --priority urgent presets', async () => {
    const { listTickets, service } = createServiceFixture();

    listTickets.mockResolvedValue({
      account_manager: null,
      items: [],
      open_count: null,
      page_no: null,
      per_page: null,
      resolved_count: null,
      total_pages: null,
      total_records: null,
      urgent_count: null
    });

    await service.listTickets({
      profile: 'prod',
      priority: ['urgent'],
      status: ['open'],
      year: '2026'
    });

    expect(listTickets).toHaveBeenCalledWith({
      priority: 'High,Medium',
      status: 'Open,On Hold,Waiting on Customer,Escalated',
      year: 2026
    });

    await service.listTickets({ profile: 'prod', status: ['resolved'] });
    expect(listTickets).toHaveBeenLastCalledWith({
      status: 'Resolved,Closed'
    });
  });

  it('passes raw CSV status/priority through with enum validation', async () => {
    const { listTickets, service } = createServiceFixture();

    listTickets.mockResolvedValue({
      account_manager: null,
      items: [],
      open_count: null,
      page_no: null,
      per_page: null,
      resolved_count: null,
      total_pages: null,
      total_records: null,
      urgent_count: null
    });

    await service.listTickets({
      profile: 'prod',
      priority: ['High', 'Low'],
      status: ['New', 'Closed']
    });

    expect(listTickets).toHaveBeenLastCalledWith({
      priority: 'High,Low',
      status: 'New,Closed'
    });

    await expect(
      service.listTickets({ profile: 'prod', status: ['bogus'] })
    ).rejects.toMatchObject({ code: 'INVALID_ENUM_INPUT' });

    await expect(
      service.listTickets({ profile: 'prod', category: ['NotACategory'] })
    ).rejects.toMatchObject({ code: 'INVALID_ENUM_INPUT' });
  });

  it('forwards pageNo/perPage to the client as numbers and rejects non-positive values', async () => {
    const { listTickets, service } = createServiceFixture();

    listTickets.mockResolvedValue({
      account_manager: null,
      items: [],
      open_count: null,
      page_no: null,
      per_page: null,
      resolved_count: null,
      total_pages: null,
      total_records: null,
      urgent_count: null
    });

    await service.listTickets({ profile: 'prod', pageNo: '2', perPage: '10' });
    expect(listTickets).toHaveBeenCalledWith({ pageNo: 2, perPage: 10 });

    await expect(
      service.listTickets({ profile: 'prod', pageNo: '0' })
    ).rejects.toMatchObject({
      code: 'INVALID_INTEGER_INPUT'
    });
  });

  it('gets a ticket by numeric id and surfaces account_manager', async () => {
    const { getTicket, service } = createServiceFixture();

    getTicket.mockResolvedValue({
      account_manager: 'Asha Iyer',
      ticket: sampleTicketDetail()
    });

    const result = await service.getTicket('42', { profile: 'prod' });

    expect(getTicket).toHaveBeenCalledWith(42, {});
    expect(result.action).toBe('get');
    expect(result.account_manager).toBe('Asha Iyer');
    expect(result.ticket).toMatchObject({
      crn: null,
      customer_type: null,
      id: 42,
      subject: 'Cannot reach my VM'
    });
  });

  it('fails locally when get receives a non-numeric ticket id', async () => {
    const { getTicket, service } = createServiceFixture();

    await expect(
      service.getTicket('not-an-id', { profile: 'prod' })
    ).rejects.toMatchObject({
      code: 'INVALID_INTEGER_INPUT'
    });
    expect(getTicket).not.toHaveBeenCalled();
  });

  it('creates a Cloud ticket with required flags, trims values, and defaults channel to Web', async () => {
    const { createTicket, service } = createServiceFixture();

    createTicket.mockResolvedValue(sampleTicketDetail());

    const result = await service.createTicket({
      profile: 'prod',
      component: 'Auto Scaling',
      departmentId: '101',
      description: '   VM is unreachable.   ',
      priority: 'High',
      resource: ['2464:node-a:10.0.0.1'],
      subject: '  Cannot reach my VM ',
      category: 'cloud'
    });

    expect(createTicket).toHaveBeenCalledWith({
      cc_email_list: [],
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
    expect(result.action).toBe('create');
    expect(result.ticket.id).toBe(42);
  });

  it('fetches the full detail after create and reports it as loaded', async () => {
    const { createTicket, getTicket, service } = createServiceFixture();

    createTicket.mockResolvedValue({
      id: 42,
      ticket_id: 'ZD-123',
      ticket_number: 'T-100042'
    });
    getTicket.mockResolvedValue({
      account_manager: 'Asha Iyer',
      ticket: sampleTicketDetail()
    });

    const result = await service.createTicket({
      profile: 'prod',
      component: 'Auto Scaling',
      departmentId: '101',
      description: 'VM is unreachable.',
      priority: 'High',
      subject: 'Cannot reach my VM',
      category: 'Cloud'
    });

    // The follow-up detail fetch keys off the local id returned by create.
    expect(getTicket).toHaveBeenCalledWith(42, {});
    expect(result.detail_loaded).toBe(true);
    expect(result.account_manager).toBe('Asha Iyer');
    expect(result.warnings).toHaveLength(0);
    expect(result.ticket).toMatchObject({
      id: 42,
      status: 'Open',
      subject: 'Cannot reach my VM',
      ticket_number: 'T-100042'
    });
  });

  it('reports id null when the new ticket is not in the first list page', async () => {
    const { createTicket, getTicket, listTickets, service } =
      createServiceFixture();
    // The real create reply has no row id.
    createTicket.mockResolvedValue({
      ticket_id: 'ZD-123',
      ticket_number: 'T-100042'
    });
    listTickets.mockResolvedValue({ items: [], total_count: 0 });

    const result = await service.createTicket({
      profile: 'prod',
      component: 'Auto Scaling',
      departmentId: '101',
      description: 'VM is unreachable.',
      priority: 'High',
      subject: 'Cannot reach my VM',
      category: 'Cloud'
    });

    expect(getTicket).not.toHaveBeenCalled();
    expect(result.ticket.id).toBeNull();
    expect(JSON.parse(JSON.stringify(result.ticket))).toHaveProperty(
      'id',
      null
    );
  });

  it('still succeeds (with a warning) when the post-create detail fetch fails', async () => {
    const { createTicket, getTicket, service } = createServiceFixture();

    createTicket.mockResolvedValue({
      id: 42,
      ticket_id: 'ZD-123',
      ticket_number: 'T-100042'
    });
    getTicket.mockRejectedValue(new Error('temporary outage'));

    const result = await service.createTicket({
      profile: 'prod',
      component: 'Auto Scaling',
      departmentId: '101',
      description: 'VM is unreachable.',
      priority: 'High',
      subject: 'Cannot reach my VM',
      category: 'Cloud'
    });

    expect(result.detail_loaded).toBe(false);
    // We still surface the identifiers we do have rather than failing the create.
    expect(result.ticket).toMatchObject({
      id: 42,
      ticket_id: 'ZD-123',
      ticket_number: 'T-100042'
    });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('support-ticket get 42');
  });

  it('finds the row id in the ticket list, since create returns none', async () => {
    const { createTicket, getTicket, listTickets, service } =
      createServiceFixture();

    // The real create reply: the ticket reference and number only.
    createTicket.mockResolvedValue({
      ticket_id: 'ZD-123',
      ticket_number: 'T-100042'
    });
    listTickets.mockResolvedValue({
      account_manager: null,
      items: [
        { id: 41, ticket_id: 'ZD-122' },
        { id: 42, ticket_id: 'ZD-123' }
      ],
      open_count: null,
      page_no: 1,
      per_page: 50,
      resolved_count: null,
      total_pages: 1,
      total_records: 2
    });
    getTicket.mockResolvedValue({
      account_manager: null,
      ticket: sampleTicketDetail()
    });

    const result = await service.createTicket({
      profile: 'prod',
      component: 'Auto Scaling',
      departmentId: '101',
      description: 'VM is unreachable.',
      priority: 'High',
      subject: 'Cannot reach my VM',
      category: 'Cloud'
    });

    expect(getTicket).toHaveBeenCalledWith(42, {});
    expect(result.detail_loaded).toBe(true);
  });

  it('points at the ticket list, never "get undefined", when the row id is not found', async () => {
    const { createTicket, getTicket, listTickets, service } =
      createServiceFixture();

    createTicket.mockResolvedValue({
      ticket_id: 'ZD-123',
      ticket_number: 'T-100042'
    });
    listTickets.mockRejectedValue(new Error('temporary outage'));

    const result = await service.createTicket({
      profile: 'prod',
      component: 'Auto Scaling',
      departmentId: '101',
      description: 'VM is unreachable.',
      priority: 'High',
      subject: 'Cannot reach my VM',
      category: 'Cloud'
    });

    expect(getTicket).not.toHaveBeenCalled();
    expect(result.detail_loaded).toBe(false);
    expect(result.warnings[0]).toContain('T-100042');
    expect(result.warnings[0]).toContain('support-ticket list');
    expect(result.warnings[0]).not.toContain('undefined');
  });

  it('lists ticket departments', async () => {
    const { listDepartments, service } = createServiceFixture();

    listDepartments.mockResolvedValue([
      {
        description: null,
        id: 101,
        is_default: true,
        is_enabled: true,
        name: 'Cloud Support'
      }
    ]);

    const result = await service.listDepartments({ profile: 'prod' });

    expect(result.action).toBe('department-list');
    expect(result.departments).toEqual([
      {
        description: null,
        id: 101,
        is_default: true,
        is_enabled: true,
        name: 'Cloud Support'
      }
    ]);
  });

  it('allows Cloud tickets without --resource (defaults to resource: null)', async () => {
    const { createTicket, service } = createServiceFixture();

    createTicket.mockResolvedValue(sampleTicketDetail());

    await service.createTicket({
      profile: 'prod',
      component: 'Auto Scaling',
      departmentId: '1',
      description: 'desc',
      priority: 'High',
      subject: 'subj',
      category: 'Cloud'
    });

    expect(createTicket).toHaveBeenCalledWith({
      cc_email_list: [],
      channel: 'Web',
      component: 'Auto Scaling',
      contact_person_email: '',
      contact_person_type: '',
      department: 1,
      description: 'desc',
      file_name: [],
      imagedata: [],
      priority: 'High',
      resource: null,
      subject: 'subj',
      ticket_category: 'Cloud'
    });
  });

  it('requires --priority for Cloud and Billing', async () => {
    const { createTicket, service } = createServiceFixture();

    await expect(
      service.createTicket({
        profile: 'prod',
        component: 'Auto Scaling',
        departmentId: '1',
        description: 'd',
        subject: 's',
        category: 'Cloud'
      })
    ).rejects.toMatchObject({ code: 'MISSING_REQUIRED_INPUT' });

    await expect(
      service.createTicket({
        profile: 'prod',
        component: 'Account Statement',
        departmentId: '2',
        description: 'd',
        subject: 's',
        category: 'Billing'
      })
    ).rejects.toMatchObject({ code: 'MISSING_REQUIRED_INPUT' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('reads --attachment files, base64-encodes them, and sends imagedata + file_name', async () => {
    const { createTicket, readAttachmentFile, service } =
      createServiceFixture();

    createTicket.mockResolvedValue(sampleTicketDetail());
    readAttachmentFile.mockResolvedValueOnce(Buffer.from('hello', 'utf8'));

    await service.createTicket({
      profile: 'prod',
      attachment: ['/tmp/logs/report.pdf'],
      component: 'Account Statement',
      departmentId: '2',
      description: 'd',
      priority: 'Medium',
      subject: 's',
      category: 'Billing'
    });

    expect(readAttachmentFile).toHaveBeenCalledWith('/tmp/logs/report.pdf');
    expect(createTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        file_name: ['report.pdf'],
        imagedata: ['data:application/pdf;base64,aGVsbG8=']
      })
    );
  });

  it('rejects attachments whose extension is not jpg/jpeg/pdf', async () => {
    const { createTicket, service } = createServiceFixture();

    await expect(
      service.createTicket({
        profile: 'prod',
        attachment: ['/tmp/logs/error.txt'],
        component: 'Account Statement',
        departmentId: '2',
        description: 'd',
        priority: 'Medium',
        subject: 's',
        category: 'Billing'
      })
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_ATTACHMENT_TYPE' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('rejects attachments above 5 MB', async () => {
    const { createTicket, readAttachmentFile, service } =
      createServiceFixture();

    readAttachmentFile.mockResolvedValueOnce(Buffer.alloc(5 * 1024 * 1024 + 1));

    await expect(
      service.createTicket({
        profile: 'prod',
        attachment: ['/tmp/big.pdf'],
        component: 'Account Statement',
        departmentId: '2',
        description: 'd',
        priority: 'Medium',
        subject: 's',
        category: 'Billing'
      })
    ).rejects.toMatchObject({ code: 'ATTACHMENT_TOO_LARGE' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('rejects more than 5 attachments', async () => {
    const { createTicket, service } = createServiceFixture();

    await expect(
      service.createTicket({
        profile: 'prod',
        attachment: [
          '/tmp/a.pdf',
          '/tmp/b.pdf',
          '/tmp/c.pdf',
          '/tmp/d.pdf',
          '/tmp/e.pdf',
          '/tmp/f.pdf'
        ],
        component: 'Account Statement',
        departmentId: '2',
        description: 'd',
        priority: 'Medium',
        subject: 's',
        category: 'Billing'
      })
    ).rejects.toMatchObject({ code: 'TOO_MANY_ATTACHMENTS' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('forwards all optional create flags after validation', async () => {
    const { createTicket, service } = createServiceFixture();

    createTicket.mockResolvedValue(sampleTicketDetail());

    await service.createTicket({
      profile: 'prod',
      cc: ['cc1@example.com', '  cc2@example.com  '],
      component: 'Compute',
      contactEmail: 'me@example.com',
      contactType: 'technical lead',
      departmentId: '101',
      description: 'VM is unreachable.',
      priority: 'high',
      resource: ['2464:node-a', '2465:node-b'],
      subject: 'Cannot reach my VM',
      category: 'Cloud'
    });

    expect(createTicket).toHaveBeenCalledWith({
      cc_email_list: ['cc1@example.com', 'cc2@example.com'],
      channel: 'Web',
      component: 'Compute',
      contact_person_email: 'me@example.com',
      contact_person_type: 'Technical Lead',
      department: 101,
      description: 'VM is unreachable.',
      file_name: [],
      imagedata: [],
      priority: 'High',
      resource: [
        { id: '2464', name: 'node-a' },
        { id: '2465', name: 'node-b' }
      ],
      subject: 'Cannot reach my VM',
      ticket_category: 'Cloud'
    });
  });

  it('sends resource: null for Billing tickets and requires a component', async () => {
    const { createTicket, service } = createServiceFixture();

    createTicket.mockResolvedValue(sampleTicketDetail());

    await service.createTicket({
      profile: 'prod',
      component: 'Account Statement',
      departmentId: '2',
      description: 'Need invoice for March.',
      priority: 'Medium',
      subject: 'Invoice request',
      category: 'Billing'
    });

    expect(createTicket).toHaveBeenCalledWith({
      cc_email_list: [],
      channel: 'Web',
      component: 'Account Statement',
      contact_person_email: '',
      contact_person_type: '',
      department: 2,
      description: 'Need invoice for March.',
      file_name: [],
      imagedata: [],
      priority: 'Medium',
      resource: null,
      subject: 'Invoice request',
      ticket_category: 'Billing'
    });

    await expect(
      service.createTicket({
        profile: 'prod',
        departmentId: '2',
        description: 'd',
        subject: 's',
        category: 'Billing'
      })
    ).rejects.toMatchObject({ code: 'MISSING_REQUIRED_INPUT' });
  });

  it('forces component "" / resource null / priority null for Sales tickets', async () => {
    const { createTicket, service } = createServiceFixture();

    createTicket.mockResolvedValue(sampleTicketDetail());

    await service.createTicket({
      profile: 'prod',
      cc: ['lead@example.com'],
      departmentId: '6',
      description: 'Pricing question.',
      priority: 'High',
      subject: 'Volume pricing',
      category: 'Sales'
    });

    expect(createTicket).toHaveBeenCalledWith({
      cc_email_list: ['lead@example.com'],
      channel: 'Web',
      component: '',
      contact_person_email: '',
      contact_person_type: '',
      department: 6,
      description: 'Pricing question.',
      file_name: [],
      imagedata: [],
      priority: null,
      resource: null,
      subject: 'Volume pricing',
      ticket_category: 'Sales'
    });
  });

  it('rejects Cloud tickets that omit --component', async () => {
    const { createTicket, service } = createServiceFixture();

    await expect(
      service.createTicket({
        profile: 'prod',
        departmentId: '1',
        description: 'd',
        priority: 'High',
        resource: ['2464:node-a'],
        subject: 's',
        category: 'Cloud'
      })
    ).rejects.toMatchObject({ code: 'MISSING_REQUIRED_INPUT' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('rejects malformed --resource specs', async () => {
    const { createTicket, service } = createServiceFixture();

    await expect(
      service.createTicket({
        profile: 'prod',
        component: 'Auto Scaling',
        departmentId: '1',
        description: 'd',
        resource: ['just-a-name'],
        subject: 's',
        category: 'Cloud'
      })
    ).rejects.toMatchObject({ code: 'INVALID_RESOURCE_INPUT' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('rejects --resource when category is Sales', async () => {
    const { createTicket, service } = createServiceFixture();

    await expect(
      service.createTicket({
        profile: 'prod',
        departmentId: '6',
        description: 'd',
        resource: ['1:foo'],
        subject: 's',
        category: 'Sales'
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT_COMBINATION' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('rejects invalid category, priority, and contact-type values locally', async () => {
    const { createTicket, service } = createServiceFixture();

    await expect(
      service.createTicket({
        profile: 'prod',
        departmentId: '101',
        description: 'desc',
        subject: 'subj',
        category: 'cloudy'
      })
    ).rejects.toMatchObject({ code: 'INVALID_ENUM_INPUT' });

    await expect(
      service.createTicket({
        profile: 'prod',
        departmentId: '101',
        description: 'desc',
        priority: 'critical',
        subject: 'subj',
        category: 'Cloud'
      })
    ).rejects.toMatchObject({ code: 'INVALID_ENUM_INPUT' });

    await expect(
      service.createTicket({
        profile: 'prod',
        contactType: 'owner',
        departmentId: '101',
        description: 'desc',
        subject: 'subj',
        category: 'Cloud'
      })
    ).rejects.toMatchObject({ code: 'INVALID_ENUM_INPUT' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('rejects empty subject/description and malformed emails locally', async () => {
    const { createTicket, service } = createServiceFixture();

    await expect(
      service.createTicket({
        profile: 'prod',
        departmentId: '101',
        description: 'desc',
        subject: '   ',
        category: 'Cloud'
      })
    ).rejects.toMatchObject({ code: 'EMPTY_STRING_INPUT' });

    await expect(
      service.createTicket({
        profile: 'prod',
        contactEmail: 'not-an-email',
        departmentId: '101',
        description: 'desc',
        subject: 'subj',
        category: 'Cloud'
      })
    ).rejects.toMatchObject({ code: 'INVALID_EMAIL_INPUT' });

    await expect(
      service.createTicket({
        profile: 'prod',
        cc: ['ok@example.com', 'nope'],
        departmentId: '101',
        description: 'desc',
        subject: 'subj',
        category: 'Cloud'
      })
    ).rejects.toMatchObject({ code: 'INVALID_EMAIL_INPUT' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('posts a reply with the trimmed comment and returns the action result', async () => {
    const { replyTicket, service } = createServiceFixture();

    replyTicket.mockResolvedValue({ message: 'Reply posted.' });

    const result = await service.replyTicket('42', {
      profile: 'prod',
      comment: '  Any update?  '
    });

    expect(replyTicket).toHaveBeenCalledWith(42, {
      abuse_ticket: false,
      comment: 'Any update?',
      contact_person_email: '',
      contact_person_type: '',
      soc_ticket: false
    });
    expect(result).toEqual({
      action: 'reply-create',
      message: 'Reply posted.',
      ticket_id: 42
    });
  });

  it('rejects empty replies locally and never calls the client', async () => {
    const { replyTicket, service } = createServiceFixture();

    await expect(
      service.replyTicket('42', { profile: 'prod', comment: '   ' })
    ).rejects.toMatchObject({ code: 'EMPTY_STRING_INPUT' });

    expect(replyTicket).not.toHaveBeenCalled();
  });

  it('reply forwards contact filters, abuse_ticket, and base64-encoded attachments', async () => {
    const { readAttachmentFile, replyTicket, service } = createServiceFixture();

    replyTicket.mockResolvedValue({ message: 'Reply posted.' });
    readAttachmentFile.mockResolvedValueOnce(Buffer.from([0xff, 0xd8, 0xff]));

    await service.replyTicket('466', {
      abuseTicket: true,
      profile: 'prod',
      attachment: ['/tmp/photo.jpg'],
      comment: 'hi',
      contactEmail: 'me@example.com',
      contactType: 'Admin'
    });

    expect(replyTicket).toHaveBeenCalledWith(466, {
      abuse_ticket: true,
      comment: 'hi',
      contact_person_email: 'me@example.com',
      contact_person_type: 'Admin',
      file_name: ['photo.jpg'],
      imagedata: ['data:image/jpeg;base64,/9j/'],
      soc_ticket: false
    });
  });

  it('routes a reply to the SOC ticket table when --soc-ticket is set', async () => {
    const { replyTicket, service } = createServiceFixture();

    replyTicket.mockResolvedValue({ message: 'Reply posted.' });

    await service.replyTicket('466', {
      profile: 'prod',
      comment: 'hi',
      socTicket: true
    });

    expect(replyTicket).toHaveBeenCalledWith(466, {
      abuse_ticket: false,
      comment: 'hi',
      contact_person_email: '',
      contact_person_type: '',
      soc_ticket: true
    });
  });

  it('rejects a reply that sets both --soc-ticket and --abuse-ticket', async () => {
    const { replyTicket, service } = createServiceFixture();

    await expect(
      service.replyTicket('466', {
        abuseTicket: true,
        profile: 'prod',
        comment: 'hi',
        socTicket: true
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT_COMBINATION' });

    expect(replyTicket).not.toHaveBeenCalled();
  });

  it('closes a ticket with a trimmed comment and optional contact filters', async () => {
    const { closeTicket, service } = createServiceFixture();

    closeTicket.mockResolvedValue({ message: 'Ticket closed.' });

    const result = await service.closeTicket('466', {
      profile: 'prod',
      comment: '  thanks  ',
      contactEmail: 'me@example.com',
      contactType: 'Admin'
    });

    expect(closeTicket).toHaveBeenCalledWith(466, {
      comment: 'thanks',
      contact_person_email: 'me@example.com',
      contact_person_type: 'Admin'
    });
    expect(result).toEqual({
      action: 'close',
      message: 'Ticket closed.',
      ticket_id: 466
    });
  });

  it('reopens a ticket with a trimmed comment and optional contact filters', async () => {
    const { reopenTicket, service } = createServiceFixture();

    reopenTicket.mockResolvedValue({ message: 'Ticket reopened.' });

    const result = await service.reopenTicket('466', {
      profile: 'prod',
      comment: '  issue recurred  ',
      contactEmail: 'me@example.com',
      contactType: 'Admin'
    });

    expect(reopenTicket).toHaveBeenCalledWith(466, {
      comment: 'issue recurred',
      contact_person_email: 'me@example.com',
      contact_person_type: 'Admin'
    });
    expect(result).toEqual({
      action: 'reopen',
      message: 'Ticket reopened.',
      ticket_id: 466
    });
  });

  it('reopen omits contact fields when not provided', async () => {
    const { reopenTicket, service } = createServiceFixture();

    reopenTicket.mockResolvedValue({ message: 'Ticket reopened.' });

    await service.reopenTicket('466', { profile: 'prod', comment: 'again' });

    expect(reopenTicket).toHaveBeenCalledWith(466, { comment: 'again' });
  });

  it('rejects an empty reopen comment locally and never calls the client', async () => {
    const { reopenTicket, service } = createServiceFixture();

    await expect(
      service.reopenTicket('466', { profile: 'prod', comment: '   ' })
    ).rejects.toMatchObject({ code: 'EMPTY_STRING_INPUT' });

    expect(reopenTicket).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric ticket id on reopen', async () => {
    const { reopenTicket, service } = createServiceFixture();

    await expect(
      service.reopenTicket('abc', { profile: 'prod', comment: 'again' })
    ).rejects.toMatchObject({ code: 'INVALID_INTEGER_INPUT' });

    expect(reopenTicket).not.toHaveBeenCalled();
  });

  it('fetches a ticket timeline and normalizes the events', async () => {
    const { getTimeline, service } = createServiceFixture();

    getTimeline.mockResolvedValue([
      {
        actor: 'Asha Iyer',
        description: 'Ticket created',
        status: 'Open',
        time: '2026-05-18 14:32:15',
        type: 'created'
      }
    ]);

    const result = await service.getTimeline('466', { profile: 'prod' });

    expect(getTimeline).toHaveBeenCalledWith(466, {});
    expect(result).toMatchObject({
      action: 'timeline',
      filters: { month: null, year: null },
      ticket_id: 466
    });
    expect(result.events).toEqual([
      {
        actor: 'Asha Iyer',
        description: 'Ticket created',
        event_type: 'created',
        status: 'Open',
        time: '2026-05-18 14:32:15'
      }
    ]);
  });

  it('forwards validated month/year filters to the timeline client', async () => {
    const { getTimeline, service } = createServiceFixture();

    getTimeline.mockResolvedValue([]);

    const result = await service.getTimeline('466', {
      profile: 'prod',
      month: '05',
      year: '2026'
    });

    expect(getTimeline).toHaveBeenCalledWith(466, { month: 5, year: 2026 });
    expect(result.filters).toEqual({ month: 5, year: 2026 });
  });

  it('rejects an out-of-range timeline month before calling the client', async () => {
    const { getTimeline, service } = createServiceFixture();

    await expect(
      service.getTimeline('466', { profile: 'prod', month: '13' })
    ).rejects.toMatchObject({ code: 'INVALID_INTEGER_INPUT' });

    expect(getTimeline).not.toHaveBeenCalled();
  });

  it('rejects a non-positive timeline year and a non-numeric ticket id locally', async () => {
    const { getTimeline, service } = createServiceFixture();

    await expect(
      service.getTimeline('466', { profile: 'prod', year: '0' })
    ).rejects.toMatchObject({ code: 'INVALID_INTEGER_INPUT' });

    await expect(
      service.getTimeline('abc', { profile: 'prod' })
    ).rejects.toMatchObject({ code: 'INVALID_INTEGER_INPUT' });

    expect(getTimeline).not.toHaveBeenCalled();
  });

  it('rejects a subject containing non-ASCII characters on create', async () => {
    const { createTicket, service } = createServiceFixture();

    await expect(
      service.createTicket({
        profile: 'prod',
        component: 'Auto Scaling',
        departmentId: '101',
        description: 'desc',
        priority: 'High',
        subject: 'Café outage 🚨',
        category: 'Cloud'
      })
    ).rejects.toMatchObject({ code: 'NON_ASCII_INPUT' });

    expect(createTicket).not.toHaveBeenCalled();
  });

  it('lists replies and normalizes the Zoho-style thread envelope', async () => {
    const { listReplies, service } = createServiceFixture();

    listReplies.mockResolvedValue([
      {
        attachment_list: {
          data: [
            {
              attachment_index: 0,
              download_url: 'https://example.com/foo.png',
              file_name: 'foo.png'
            }
          ]
        },
        author: {
          email: 'engineer@example.com',
          name: 'Engineer'
        },
        canReply: true,
        channel: 'EMAIL',
        contentType: 'text/html',
        createdTime: '2026-05-13T16:09:19.307Z',
        direction: 'out',
        id: 'thread-1',
        isDescriptionThread: false,
        summary: 'Hello',
        to: 'customer@example.com',
        visibility: 'public'
      }
    ]);

    const result = await service.getReplies('466', { profile: 'prod' });

    expect(listReplies).toHaveBeenCalledWith(466, {});
    expect(result).toMatchObject({
      action: 'reply-list',
      ticket_id: 466
    });
    expect(result.threads).toHaveLength(1);
    expect(result.threads[0]).toMatchObject({
      attachments: [
        { download_url: 'https://example.com/foo.png', file_name: 'foo.png' }
      ],
      author_email: 'engineer@example.com',
      author_name: 'Engineer',
      can_reply: true,
      channel: 'EMAIL',
      direction: 'out',
      id: 'thread-1',
      is_description_thread: false,
      summary: 'Hello',
      visibility: 'public'
    });
  });

  it('expands truncated thread summaries by fetching the full thread content', async () => {
    const { getThread, listReplies, service } = createServiceFixture();

    listReplies.mockResolvedValue([
      {
        author: { email: 'a@example.com', name: 'A' },
        createdTime: '2026-05-20T06:19:00.236Z',
        id: 'thread-trunc',
        isDescriptionThread: false,
        summary: 'curl https://example.com/api/v1/...'
      },
      {
        author: { email: 'b@example.com', name: 'B' },
        createdTime: '2026-05-20T06:20:00.000Z',
        id: 'thread-ok',
        isDescriptionThread: false,
        summary: 'Short and complete reply.'
      }
    ]);
    getThread.mockResolvedValue({
      content:
        '<div>curl https://example.com/api/v1/long-url<br>line2&amp;more</div>',
      id: 'thread-trunc'
    });

    const result = await service.getReplies('466', { profile: 'prod' });

    expect(getThread).toHaveBeenCalledTimes(1);
    expect(getThread).toHaveBeenCalledWith(466, 'thread-trunc');
    expect(result.threads[0]?.summary).toBe(
      'curl https://example.com/api/v1/long-url\nline2&more'
    );
    expect(result.threads[1]?.summary).toBe('Short and complete reply.');
  });

  it('falls back to the original summary if the thread detail fetch fails', async () => {
    const { getThread, listReplies, service } = createServiceFixture();

    listReplies.mockResolvedValue([
      {
        author: { email: 'a@example.com', name: 'A' },
        createdTime: '2026-05-20T06:19:00.236Z',
        id: 'thread-trunc',
        isDescriptionThread: false,
        summary: 'truncated...'
      }
    ]);
    getThread.mockRejectedValue(new Error('boom'));

    const result = await service.getReplies('466', { profile: 'prod' });

    expect(result.threads[0]?.summary).toBe('truncated...');
    // The gap must not be silent: the thread is flagged incomplete and a
    // warning is surfaced to the caller.
    expect(result.threads[0]?.is_summary_complete).toBe(false);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('truncated');
  });

  it('forwards the SOC/abuse flags to listReplies as query params', async () => {
    const { listReplies, service } = createServiceFixture();

    listReplies.mockResolvedValue([]);

    await service.getReplies('466', { abuseTicket: true, profile: 'prod' });

    expect(listReplies).toHaveBeenCalledWith(466, { abuse_ticket: true });
  });

  it('caps concurrent getThread calls at THREAD_EXPANSION_CONCURRENCY when many summaries are truncated', async () => {
    const { getThread, listReplies, service } = createServiceFixture();

    const truncatedThreads = Array.from({ length: 12 }, (_, index) => ({
      author: { email: `${index}@example.com`, name: `User ${index}` },
      createdTime: `2026-05-20T06:19:${String(index).padStart(2, '0')}.000Z`,
      id: `thread-${index}`,
      isDescriptionThread: false,
      summary: `truncated content ${index}...`
    }));
    listReplies.mockResolvedValue(truncatedThreads);

    let inFlight = 0;
    let maxInFlight = 0;
    getThread.mockImplementation(
      async (_ticketId: number, threadId: string) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return { content: `<p>full ${threadId}</p>`, id: threadId };
      }
    );

    const result = await service.getReplies('466', { profile: 'prod' });

    expect(getThread).toHaveBeenCalledTimes(12);
    expect(maxInFlight).toBeLessThanOrEqual(5);
    expect(result.threads).toHaveLength(12);
    expect(result.threads[0]?.summary).toBe('full thread-0');
  });
});
