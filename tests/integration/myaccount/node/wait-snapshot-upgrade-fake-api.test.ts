import { MYACCOUNT_BASE_URL_ENV_VAR } from '../../../../src/app/runtime.js';
import { seedDefaultProfile } from '../../../helpers/config-fixtures.js';
import {
  startTestHttpServer,
  type HttpRouteHandler
} from '../../../helpers/http-server.js';
import { runBuiltCli } from '../../../helpers/process.js';
import { createTempHome } from '../../../helpers/temp-home.js';

const API = '/myaccount/api/v1';

function ok(data: unknown, message = 'OK'): ReturnType<HttpRouteHandler> {
  return { body: { code: 200, data, errors: {}, message } };
}

const NODE = {
  id: 101,
  name: 'e2ectl-test-node',
  os_info: { category: 'Linux Virtual Node', name: 'Ubuntu', version: '24.04' },
  plan: 'C3.8GB',
  public_ip_address: '203.0.113.10',
  status: 'Running',
  vm_id: 9
};

const CREATE_ARGS = [
  'myaccount',
  'node',
  'create',
  '--name',
  'e2ectl-test-node',
  '--plan',
  'C3-4vCPU-8RAM',
  '--image',
  'Ubuntu-24.04-Distro',
  '--wait'
];

const UBUNTU_CATALOG = {
  category_list: {
    'Linux Virtual Node': {
      Ubuntu: [{ os: 'Ubuntu', sub_category: 'Ubuntu', version: '24.04' }]
    }
  }
};

const SNAPSHOT = {
  date: '25-10-2026 10:00',
  is_locked: false,
  name: 'before-upgrade',
  snapshot_id: '7',
  snapshot_size: '1.5 GB',
  snapshot_uuid: '901',
  status: 'Ready'
};

async function runAgainst(
  handlers: Record<string, HttpRouteHandler>,
  args: string[]
) {
  const server = await startTestHttpServer(handlers);
  const tempHome = await createTempHome();

  try {
    await seedDefaultProfile(tempHome);
    const result = await runBuiltCli(args, {
      env: {
        HOME: tempHome.path,
        [MYACCOUNT_BASE_URL_ENV_VAR]: `${server.baseUrl}${API}`
      }
    });
    return { ...result, requests: server.requests };
  } finally {
    await server.close();
    await tempHome.cleanup();
  }
}

function createdNode(nodes: unknown[]): ReturnType<HttpRouteHandler> {
  return ok({
    node_create_response: nodes,
    total_number_of_node_created: nodes.length,
    total_number_of_node_requested: 1
  });
}

function jsonError(stderr: string) {
  return (
    JSON.parse(stderr) as {
      error: {
        code: string;
        details: string[];
        exit_code: number;
        message: string;
        next_step: string | null;
      };
    }
  ).error;
}

describe('node create --wait against a fake MyAccount API', () => {
  it('reports each status on stderr and prints the running node', async () => {
    const result = await runAgainst(
      {
        [`POST ${API}/nodes/`]: () =>
          createdNode([{ ...NODE, status: 'Creating' }]),
        [`GET ${API}/nodes/101/`]: () => ok(NODE)
      },
      CREATE_ARGS
    );

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('Node 101: Running\n');
    expect(result.stdout).toContain('Node 101 is running.');
    expect(result.stdout).toContain('203.0.113.10');
  });

  it('stops with the node id when the node fails to start', async () => {
    const result = await runAgainst(
      {
        [`POST ${API}/nodes/`]: () =>
          createdNode([{ ...NODE, status: 'Creating' }]),
        [`GET ${API}/nodes/101/`]: () => ok({ ...NODE, status: 'Failed' })
      },
      ['--json', ...CREATE_ARGS]
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(jsonError(result.stderr)).toEqual({
      code: 'NODE_CREATE_FAILED',
      details: ['Node ID: 101'],
      exit_code: 1,
      message: 'Node 101 failed to start (status: Failed).',
      next_step:
        'Delete it with e2ectl myaccount node delete 101 and create it again, or contact support if it keeps failing.'
    });
  });

  it('cannot wait when E2E does not say which node it created', async () => {
    const result = await runAgainst(
      { [`POST ${API}/nodes/`]: () => createdNode([]) },
      ['--json', ...CREATE_ARGS]
    );

    // Exit 1, not the "safe to retry" 5: the create went through.
    expect(result.exitCode).toBe(1);
    expect(jsonError(result.stderr)).toMatchObject({
      code: 'NODE_WAIT_FAILED',
      message:
        'E2E did not return the new node, so the CLI cannot wait for it.',
      next_step:
        'Run e2ectl myaccount node list to find the node and check its status.'
    });
    expect(result.requests).toHaveLength(1);
  });

  it('keeps exit 3 when the token is refused while waiting, and names the node', async () => {
    const result = await runAgainst(
      {
        [`POST ${API}/nodes/`]: () =>
          createdNode([{ ...NODE, status: 'Creating' }]),
        [`GET ${API}/nodes/101/`]: () => ({
          body: { message: 'Token expired' },
          status: 401
        })
      },
      ['--json', ...CREATE_ARGS]
    );

    expect(result.exitCode).toBe(3);
    expect(jsonError(result.stderr)).toEqual({
      code: 'NODE_WAIT_FAILED',
      details: [
        'Node ID: 101',
        'Reason: MyAccount API request failed: Token expired'
      ],
      exit_code: 3,
      message:
        'Node 101 was created, but checking whether it is running failed.',
      next_step:
        'The node exists and is billed. Check it with e2ectl myaccount node get 101.'
    });
  });

  it('exits 1, never 5, when a check fails for a reason not worth retrying', async () => {
    const result = await runAgainst(
      {
        [`POST ${API}/nodes/`]: () =>
          createdNode([{ ...NODE, status: 'Creating' }]),
        [`GET ${API}/nodes/101/`]: () => ({
          body: { message: 'Node not found' },
          status: 404
        })
      },
      ['--json', ...CREATE_ARGS]
    );

    expect(result.exitCode).toBe(1);
    expect(jsonError(result.stderr)).toMatchObject({
      code: 'NODE_WAIT_FAILED',
      exit_code: 1
    });
  });
});

describe('node delete against a protected node', () => {
  it.each([
    ['message', { message: 'Node has Accidental Protection enabled' }],
    [
      'errors field',
      { errors: 'Disable accidental protection first', message: 'Bad Request' }
    ]
  ])(
    'explains how to turn protection off when E2E says so in its %s',
    async (_where, body) => {
      const result = await runAgainst(
        { [`DELETE ${API}/nodes/101/`]: () => ({ body, status: 400 }) },
        ['myaccount', 'node', 'delete', '101', '--force']
      );

      expect(result.exitCode).toBe(2);
      expect(result.stderr).toBe(
        'Error: Node 101 has deletion protection on.\n\nNext step: Run e2ectl myaccount node unprotect 101, then delete it again.\n'
      );
    }
  );

  it('passes any other delete failure through unchanged', async () => {
    const result = await runAgainst(
      {
        [`DELETE ${API}/nodes/101/`]: () => ({
          body: { message: 'Node is locked by a running backup' },
          status: 400
        })
      },
      ['myaccount', 'node', 'delete', '101', '--force']
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      'Error: MyAccount API request failed: Node is locked by a running backup'
    );
  });
});

describe('node snapshots saved as images', () => {
  it('saves a listed snapshot and says how to use the image', async () => {
    const result = await runAgainst(
      {
        [`GET ${API}/nodes/101/snapshots/`]: () => ok([SNAPSHOT]),
        [`POST ${API}/nodes/101/snapshot/901`]: () => ok({}, 'Saving image')
      },
      [
        'myaccount',
        'node',
        'image',
        'create',
        '101',
        '--snapshot-id',
        '901',
        '--name',
        'img-2026'
      ]
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(
      'Saving snapshot 901 of node 101 as image "img-2026". The node is not changed.\nWhen it shows in e2ectl myaccount image list, create a node from it with e2ectl myaccount node create --image <catalog-image> --saved-image-id <template-id>.\n'
    );
    const save = result.requests.find((request) => request.method === 'POST');
    expect(JSON.parse(save?.body ?? '{}')).toEqual({
      disk_id: 0,
      name: 'img-2026'
    });
  });

  it.each([
    [
      'image create',
      ['node', 'image', 'create', '101', '--snapshot-id', '555', '--name', 'x1']
    ],
    ['snapshot delete', ['node', 'snapshot', 'delete', '101', '555', '--force']]
  ])(
    'refuses %s for a snapshot the node does not have, before changing anything',
    async (_command, args) => {
      const result = await runAgainst(
        { [`GET ${API}/nodes/101/snapshots/`]: () => ok([SNAPSHOT]) },
        ['myaccount', ...args]
      );

      expect(result.exitCode).toBe(2);
      expect(result.stderr).toBe(
        'Error: Snapshot 555 was not found on node 101.\n\nNext step: Run e2ectl myaccount node snapshot list 101 and pass an ID from it.\n'
      );
      expect(result.requests.map((request) => request.method)).toEqual(['GET']);
    }
  );
});

describe('node upgrade that keeps the current image', () => {
  const upgradeArgs = [
    'myaccount',
    'node',
    'upgrade',
    '101',
    '--plan',
    'C3-8vCPU-16RAM',
    '--force'
  ];

  it('prints the kept image in human output', async () => {
    const result = await runAgainst(
      {
        [`GET ${API}/nodes/101/`]: () => ok(NODE),
        [`GET ${API}/images/category-list/`]: () => ok(UBUNTU_CATALOG),
        [`GET ${API}/images/`]: () =>
          ok([
            {
              image: 'Ubuntu-24.04-Distro',
              name: 'C3.16GB',
              plan: 'C3-8vCPU-16RAM'
            }
          ]),
        [`PUT ${API}/nodes/upgrade/101`]: () =>
          ok({ location: 'Delhi', vm_id: 9 }, 'Upgrade started')
      },
      upgradeArgs
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(
      [
        'Requested node upgrade for node 101.',
        'Target Plan: C3-8vCPU-16RAM',
        'Target Image: Ubuntu-24.04-Distro (kept from the node)',
        'Message: Upgrade started',
        'VM ID: 9',
        'Location: Delhi',
        ''
      ].join('\n')
    );
  });

  it('refuses to guess when the node OS matches no catalog row', async () => {
    const result = await runAgainst(
      {
        [`GET ${API}/nodes/101/`]: () =>
          ok({
            ...NODE,
            os_info: {
              category: 'Linux Virtual Node',
              name: 'Rocky',
              version: '9'
            }
          }),
        [`GET ${API}/images/category-list/`]: () => ok(UBUNTU_CATALOG)
      },
      ['--json', ...upgradeArgs]
    );

    expect(result.exitCode).toBe(2);
    expect(jsonError(result.stderr)).toEqual({
      code: 'NODE_IMAGE_UNKNOWN',
      details: ['Node ID: 101'],
      exit_code: 2,
      message:
        'Could not tell which image node 101 runs, so it cannot be kept.',
      next_step:
        'Pass --image with a plan and image pair from e2ectl myaccount node os list.'
    });
    expect(result.requests.some((request) => request.method === 'PUT')).toBe(
      false
    );
  });

  it('names the catalog row to pick from when the plan is not offered for the image', async () => {
    const result = await runAgainst(
      {
        [`GET ${API}/nodes/101/`]: () => ok(NODE),
        [`GET ${API}/images/category-list/`]: () => ok(UBUNTU_CATALOG),
        [`GET ${API}/images/`]: () =>
          ok([
            { image: 'Ubuntu-24.04-Distro', name: 'C3.8GB', plan: 'C3-other' }
          ])
      },
      upgradeArgs
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe(
      [
        'Error: Plan C3-8vCPU-16RAM is not offered for the image node 101 runs (Ubuntu 24.04).',
        '',
        'Details:',
        '- Node ID: 101',
        '',
        'Next step: Pass --image with a plan and image pair from e2ectl myaccount node plan list --display-category "Linux Virtual Node" --category "Ubuntu" --os "Ubuntu" --os-version "24.04".',
        ''
      ].join('\n')
    );
    const catalogQuery = result.requests.find(
      (request) => request.pathname === `${API}/images/`
    )?.query;
    expect(catalogQuery).toMatchObject({
      category: 'Ubuntu',
      display_category: 'Linux Virtual Node',
      os: 'Ubuntu',
      osversion: '24.04'
    });
  });
});

describe('node catalog human output', () => {
  it('says so when the OS catalog is empty', async () => {
    const result = await runAgainst(
      { [`GET ${API}/images/category-list/`]: () => ok({ category_list: {} }) },
      ['myaccount', 'node', 'os', 'list']
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('No OS catalog rows found.\n');
  });

  it('shows the OS rows and the plan list command to use next', async () => {
    const result = await runAgainst(
      { [`GET ${API}/images/category-list/`]: () => ok(UBUNTU_CATALOG) },
      ['myaccount', 'node', 'os', 'list']
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/Linux Virtual Node\s.*Ubuntu\s.*24\.04/);
    expect(result.stdout).toContain(
      'Use one row with:\ne2ectl myaccount node plan list --display-category <value> --category <value> --os <value> --os-version <value>\n'
    );
  });

  it('shows the active filters and says when no plan passes them', async () => {
    const result = await runAgainst(
      {
        [`GET ${API}/images/`]: () =>
          ok([
            {
              gpu_card_details: { CARD_TYPE: 'Nvidia-T4', MEMORY: '16' },
              image: 'Ubuntu-24.04-GPU',
              name: 'GDC.T4-12.50GB',
              plan: 't4',
              specs: { cpu: 12, family: 'GPU', ram: '50.00' }
            }
          ])
      },
      [
        'myaccount',
        'node',
        'plan',
        'list',
        '--display-category',
        'GPU',
        '--category',
        'Gpu',
        '--os',
        'Ubuntu',
        '--os-version',
        '24.04',
        '--gpu-type',
        'A100',
        '--min-vcpu',
        '8',
        '--min-ram',
        '32'
      ]
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('GPU=A100, vCPU>=8, RAM>=32 GB');
    expect(result.stdout).toContain(
      'No configs match the --gpu-type, --min-vcpu and --min-ram filters. Loosen or drop a filter.'
    );
  });
});
