import { createProgram } from '../../../../src/app/program.js';
import { ConfigStore } from '../../../../src/config/store.js';
import type { TirModelLibraryClient } from '../../../../src/tir/model-library/index.js';
import {
  createTestConfigPath,
  createTestRuntime,
  MemoryWriter
} from '../../../helpers/runtime.js';

const ROW = {
  description: 'An 8B instruction model.',
  facts: [
    { label: 'Parameters', value: '8B' },
    { label: 'Context', value: '128k' }
  ],
  hf_model_id: 'meta-llama/Llama-3.1-8B-Instruct',
  is_internal: false,
  modality: 'Text',
  name: 'Llama 3.1 8B Instruct',
  optimised_framework_version_id: 999,
  optimized_profiles: [{ slug: 'hidden-profile' }],
  provider: 'Meta',
  requires_hf_integration: false,
  runs_on: ['H100x1'],
  slug: 'llama-3-1-8b-instruct',
  tags: ['Tool Calling']
};

function memoryClient(
  overrides: Partial<TirModelLibraryClient>
): TirModelLibraryClient {
  return {
    getModel: () => Promise.resolve(ROW),
    listModels: () => Promise.resolve([ROW]),
    ...overrides
  };
}

async function run(
  args: string[],
  client: TirModelLibraryClient = memoryClient({})
): Promise<string> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-model-library-test')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  const stdout = new MemoryWriter();
  const program = createProgram(
    createTestRuntime({
      createTirModelLibraryClient: () => client,
      stdout,
      store
    })
  );
  await program.parseAsync(['node', 'e2ectl', ...args]);
  return stdout.buffer;
}

describe('tir model-library commands', () => {
  it('lists catalogue cards with only the fields the console shows', async () => {
    const parsed = JSON.parse(
      await run(['--json', 'tir', 'model-library', 'list'])
    ) as { action: string; items: Array<Record<string, unknown>> };
    expect(parsed.action).toBe('list');
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({
      hf_model_id: 'meta-llama/Llama-3.1-8B-Instruct',
      requires_hf_integration: false,
      slug: 'llama-3-1-8b-instruct'
    });
    expect(JSON.stringify(parsed)).not.toContain('optimized_profiles');
    expect(JSON.stringify(parsed)).not.toContain(
      'optimised_framework_version_id'
    );
    expect(JSON.stringify(parsed)).not.toContain('hidden-profile');
  });

  it('filters --search over name, provider and slug', async () => {
    const rows = [
      ROW,
      { ...ROW, name: 'Other', provider: 'Acme', slug: 'other-model' }
    ];
    const output = await run(
      ['--json', 'tir', 'model-library', 'list', '--search', 'acme'],
      memoryClient({ listModels: () => Promise.resolve(rows) })
    );
    const parsed = JSON.parse(output) as { items: Array<{ slug: string }> };
    expect(parsed.items.map((item) => item.slug)).toEqual(['other-model']);
  });

  it('prints discovery steps but never a create command', async () => {
    const output = await run([
      'tir',
      'model-library',
      'get',
      'llama-3-1-8b-instruct'
    ]);
    expect(output).toContain('endpoint framework list');
    expect(output).toContain('endpoint plan list --framework vllm');
    expect(output).toContain('meta-llama/Llama-3.1-8B-Instruct');
    expect(output).not.toMatch(/endpoint create/);
  });

  it('maps a catalogue 404 to TIR_NOT_FOUND', async () => {
    const { AppError } = await import('../../../../src/core/errors.js');
    const client = memoryClient({
      getModel: () =>
        Promise.reject(
          new AppError('not found', { code: 'NOT_FOUND', httpStatus: 404 })
        )
    });
    await expect(
      run(['tir', 'model-library', 'get', 'missing'], client)
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });
});

describe('model-library edges', () => {
  it('prints the empty list and a gated model hint', async () => {
    const empty = await run(
      ['tir', 'model-library', 'list'],
      memoryClient({ listModels: () => Promise.resolve([]) })
    );
    expect(empty).toContain('No catalogue models found');

    // endpoint create needs an integration for every Hugging Face model.
    const open = await run(
      ['tir', 'model-library', 'get', 'llama-3-1-8b-instruct'],
      memoryClient({
        getModel: () =>
          Promise.resolve({ ...ROW, requires_hf_integration: false })
      })
    );
    expect(open).toContain('Gated on Hugging Face: no');
    expect(open).toContain(
      'e2ectl tir external-integration list --type hugging-face'
    );

    const gated = await run(
      ['tir', 'model-library', 'get', 'llama-3-1-8b-instruct'],
      memoryClient({
        getModel: () =>
          Promise.resolve({
            ...ROW,
            description: null,
            facts: [],
            requires_hf_integration: true
          })
      })
    );
    expect(gated).toContain('Gated on Hugging Face: yes');
    expect(gated).toContain(
      'e2ectl tir external-integration list --type hugging-face'
    );
  });

  it('validates the slug and maps an unavailable catalogue', async () => {
    await expect(
      run(['tir', 'model-library', 'get', ' '])
    ).rejects.toMatchObject({
      code: 'USAGE'
    });

    const { AppError } = await import('../../../../src/core/errors.js');
    const unavailable = memoryClient({
      listModels: () =>
        Promise.reject(
          new AppError('forbidden', { code: 'FORBIDDEN', httpStatus: 401 })
        )
    });
    // A 401 is a credential problem; it must keep its own code and advice
    // instead of being rewritten as a catalogue outage.
    await expect(
      run(['tir', 'model-library', 'list'], unavailable)
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      httpStatus: 401
    });
  });

  it('still maps a catalogue 412 to a retryable failure', async () => {
    const { AppError } = await import('../../../../src/core/errors.js');
    const unavailable = memoryClient({
      listModels: () =>
        Promise.reject(
          new AppError('upstream', {
            code: 'API_REQUEST_FAILED',
            httpStatus: 412
          })
        )
    });
    await expect(
      run(['tir', 'model-library', 'list'], unavailable)
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      message: 'The model catalogue is not available right now.'
    });
  });

  it('shows the slug and the console facts for a model without its own', async () => {
    const output = await run(
      ['tir', 'model-library', 'list'],
      memoryClient({
        listModels: () =>
          Promise.resolve([
            {
              ...ROW,
              facts: [],
              metadata: { context_length: 131072, parameter_count: '8B' },
              variants: [{ vram_minimum_gb: 40 }, { vram_minimum_gb: 18 }]
            }
          ])
      })
    );
    expect(output).toContain('llama-3-1-8b-instruct');
    expect(output).toMatch(/8B.*128K.*18 GB/u);
  });

  it('lists only GPU plans as the hardware of a model', async () => {
    const plan = (id: number) => ({
      currency: 'INR',
      sku_item_price_id: id,
      sku_type: 'hourly',
      unit_price: 1
    });
    const output = await run(
      ['--json', 'tir', 'model-library', 'get', 'llama-3-1-8b-instruct'],
      memoryClient({
        getModel: () =>
          Promise.resolve({
            ...ROW,
            hardware: {
              CPU: [{ cpu: '4', name: 'C3.8GB', plans: [plan(97)], sku_id: 1 }],
              GPU: [
                {
                  gpu: '1',
                  gpu_card_type: 'H100',
                  name: '1xH100',
                  plans: [plan(6916)],
                  sku_id: 2
                }
              ]
            }
          })
      })
    );
    const hardware = (
      JSON.parse(output) as { item: { hardware: Array<{ series: string }> } }
    ).item.hardware;
    expect(hardware.map((row) => row.series)).toEqual(['GPU']);
  });

  it('treats a whitespace search as no search', async () => {
    const output = await run([
      '--json',
      'tir',
      'model-library',
      'list',
      '--search',
      '  '
    ]);
    expect((JSON.parse(output) as { items: unknown[] }).items).toHaveLength(1);
  });
});

describe('model-library catalogue reads', () => {
  it('matches --search on a model with no provider', async () => {
    const output = await run(
      ['--json', 'tir', 'model-library', 'list', '--search', 'qwen'],
      memoryClient({
        listModels: () =>
          Promise.resolve([
            ROW,
            { ...ROW, name: 'Qwen 3', provider: null, slug: 'qwen-3' }
          ])
      })
    );
    expect(
      (JSON.parse(output) as { items: Array<{ slug: string }> }).items.map(
        (item) => item.slug
      )
    ).toEqual(['qwen-3']);
  });

  it('shows a context of a million tokens or more in M', async () => {
    const output = await run(
      ['tir', 'model-library', 'list'],
      memoryClient({
        listModels: () =>
          Promise.resolve([
            { ...ROW, facts: [], metadata: { context_length: 1048576 } }
          ])
      })
    );
    expect(output).toContain('1M');
    expect(output).not.toContain('1024K');
  });

  it('leaves a column blank when the model has no such fact', async () => {
    // ROW has parameters and context but no VRAM fact.
    const output = await run(['tir', 'model-library', 'list']);
    const row = output.split('\n').find((line) => line.includes('8B'))!;
    expect(row).toContain('128k');
    expect(row).not.toContain('GB');
  });

  it('maps any API failure to a retryable catalogue error', async () => {
    const { AppError } = await import('../../../../src/core/errors.js');
    const failed = memoryClient({
      listModels: () =>
        Promise.reject(
          new AppError('upstream', {
            code: 'API_REQUEST_FAILED',
            exitCode: 5,
            httpStatus: 500
          })
        )
    });
    await expect(
      run(['tir', 'model-library', 'list'], failed)
    ).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      exitCode: 5,
      message: 'The model catalogue is not available right now.'
    });
  });

  it('passes other failures through unchanged', async () => {
    const { AppError } = await import('../../../../src/core/errors.js');
    const network = new AppError('timed out', { code: 'NETWORK_ERROR' });
    const socket = new Error('socket closed');
    for (const failure of [network, socket]) {
      await expect(
        run(
          ['tir', 'model-library', 'get', 'llama-3-1-8b-instruct'],
          memoryClient({ getModel: () => Promise.reject(failure) })
        )
      ).rejects.toBe(failure);
    }
  });

  it('prints help for the model-library group', async () => {
    const program = createProgram(createTestRuntime());
    const group = program.commands
      .find((child) => child.name() === 'tir')!
      .commands.find((child) => child.name() === 'model-library')!;
    let text = '';
    group.configureOutput({
      writeOut: (chunk) => {
        text += chunk;
      }
    });
    await program.parseAsync(['node', 'e2ectl', 'tir', 'model-library']);
    expect(text).toContain('Usage: e2ectl tir model-library');
  });
});
