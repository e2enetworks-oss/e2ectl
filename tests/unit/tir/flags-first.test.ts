import { createProgram } from '../../../src/app/program.js';
import { ConfigStore } from '../../../src/config/store.js';
import {
  createTestConfigPath,
  createTestRuntime
} from '../../helpers/runtime.js';

// There is no saved profile here, so a command that looked for credentials
// before it checked its flags would fail on those instead.
async function run(args: string[]): Promise<unknown> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-flags-first-test')
  });
  return await createProgram(createTestRuntime({ store }))
    .parseAsync(['node', 'e2ectl', 'tir', ...args])
    .catch((error: unknown) => error);
}

describe('tir commands check their flags before the credentials', () => {
  it.each([
    ['container create --name c1 --image-version-id x --plan-id 5'],
    ['vm create --name v1 --image-version-id x --plan-id 5'],
    [
      'endpoint create --name e1 --framework vllm --framework-version-id x --plan-id 5'
    ],
    ['database snapshot schedule update 9101'],
    ['database snapshot schedule update 9101 --retention 0'],
    ['container dataset attach 4821 --dataset-id x'],
    ['vm dataset attach 4102 --dataset-id x']
  ])('%s', async (line) => {
    expect(await run(line.split(' '))).toMatchObject({ exitCode: 2 });
  });

  it('asks for credentials once the flags are right', async () => {
    expect(
      await run('container dataset attach 4821 --dataset-id 5'.split(' '))
    ).toMatchObject({ code: 'MISSING_AUTH_CREDENTIALS', exitCode: 3 });
  });
});
