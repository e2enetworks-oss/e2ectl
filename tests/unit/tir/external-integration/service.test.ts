/* eslint-disable @typescript-eslint/unbound-method */
import { ConfigStore } from '../../../../src/config/store.js';
import { AppError, CliError } from '../../../../src/core/errors.js';
import type { TirExternalIntegrationClient } from '../../../../src/tir/external-integration/index.js';
import {
  TirExternalIntegrationService,
  type TirExternalIntegrationServiceDependencies
} from '../../../../src/tir/external-integration/service.js';
import { createTestConfigPath } from '../../../helpers/runtime.js';

const TOKEN = 'hf_FAKEtoken0123456789';

const HF_ROW = {
  created_by: { email: 'owner@example.test' },
  id: 812,
  integration_details: {},
  integration_type: 'hugging_face',
  name: 'hf-gated'
};

const WANDB_ROW = {
  id: 813,
  integration_details: { wandB_project_name: 'llm-finetune' },
  integration_type: 'weights_biases',
  name: 'wandb-runs'
};

function fakeClient(
  overrides: Partial<TirExternalIntegrationClient> = {}
): TirExternalIntegrationClient {
  return {
    createIntegration: vi.fn((body: Record<string, unknown>) =>
      Promise.resolve({
        id: 812,
        integration_details: {},
        integration_type: body.integration_type as string,
        name: body.name as string
      })
    ),
    deleteIntegration: vi.fn(() => Promise.resolve()),
    getIntegration: vi.fn(() => Promise.resolve(HF_ROW)),
    listIntegrations: vi.fn(() => Promise.resolve([])),
    updateIntegration: vi.fn((id: number, body: Record<string, unknown>) =>
      Promise.resolve({
        id,
        integration_type: body.integration_type as string,
        name: body.name as string
      })
    ),
    ...overrides
  };
}

async function service(
  client: TirExternalIntegrationClient,
  overrides: Partial<TirExternalIntegrationServiceDependencies> = {}
): Promise<TirExternalIntegrationService> {
  const store = new ConfigStore({
    configPath: createTestConfigPath('tir-integration-service')
  });
  await store.upsertProfile('default', {
    api_key: 'key',
    auth_token: 'token',
    tir: { account_id: '1', location: 'Delhi', project_id: '2' }
  });
  return new TirExternalIntegrationService({
    confirm: vi.fn(() => Promise.resolve(true)),
    createTirExternalIntegrationClient: () => client,
    isInteractive: false,
    prompt: vi.fn(() => Promise.resolve('')),
    promptSecret: vi.fn(() => Promise.resolve('')),
    readText: vi.fn(() => Promise.resolve(`${TOKEN}\n`)),
    store,
    ...overrides
  });
}

function apiError(status: number, errors: unknown, message = 'Bad Request') {
  return new AppError(message, {
    apiErrors: errors,
    code: 'API_REQUEST_FAILED',
    httpStatus: status
  });
}

describe('TirExternalIntegrationService.create', () => {
  it('sends the Hugging Face token from the file in the console body', async () => {
    const client = fakeClient();
    const result = await (
      await service(client)
    ).create({ name: 'hf-gated', tokenFile: './hf', type: 'hugging-face' });

    expect(client.createIntegration).toHaveBeenCalledWith({
      integration_details: { hugging_face_token: TOKEN },
      integration_type: 'hugging_face',
      name: 'hf-gated'
    });
    expect(result).toEqual({
      action: 'create',
      items: [{ id: 812, name: 'hf-gated', type: 'hugging-face' }]
    });
  });

  it('sends a GitHub token as github_token', async () => {
    const client = fakeClient();
    await (
      await service(client)
    ).create({ name: 'ci-repos', tokenFile: '-', type: 'github' });
    expect(client.createIntegration).toHaveBeenCalledWith({
      integration_details: { github_token: TOKEN },
      integration_type: 'github',
      name: 'ci-repos'
    });
  });

  it('sends the W&B username, key and project', async () => {
    const client = fakeClient();
    await (
      await service(client)
    ).create({
      name: 'wandb-runs',
      tokenFile: './key',
      type: 'weights-biases',
      wandbProject: 'llm-finetune',
      wandbUsername: 'acme'
    });
    expect(client.createIntegration).toHaveBeenCalledWith({
      integration_details: {
        wandB_key: TOKEN,
        wandB_project_name: 'llm-finetune',
        wandB_username: 'acme'
      },
      integration_type: 'weights_biases',
      name: 'wandb-runs'
    });
  });

  it('asks for the token with hidden input on a terminal', async () => {
    const client = fakeClient();
    const promptSecret = vi.fn(() => Promise.resolve(` ${TOKEN} `));
    await (
      await service(client, { isInteractive: true, promptSecret })
    ).create({ name: 'hf-gated', type: 'hugging-face' });
    expect(promptSecret).toHaveBeenCalledWith('Hugging Face token: ');
    expect(client.createIntegration).toHaveBeenCalledWith(
      expect.objectContaining({
        integration_details: { hugging_face_token: TOKEN }
      })
    );
  });

  it('needs the TIR project before it asks for the token', async () => {
    const store = new ConfigStore({
      configPath: createTestConfigPath('tir-integration-no-project')
    });
    await store.upsertProfile('default', {
      api_key: 'key',
      auth_token: 'token'
    });
    const promptSecret = vi.fn(() => Promise.resolve(TOKEN));
    await expect(
      (
        await service(fakeClient(), {
          isInteractive: true,
          promptSecret,
          store
        })
      ).create({ name: 'hf-gated', type: 'hugging-face' })
    ).rejects.toMatchObject({ code: 'MISSING_TIR_ACCOUNT' });
    expect(promptSecret).not.toHaveBeenCalled();
  });

  it('refuses without a token file when nothing can be asked', async () => {
    const client = fakeClient();
    await expect(
      (await service(client)).create({ name: 'hf-gated', type: 'hugging-face' })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message: 'The Hugging Face token is required.'
    });
    expect(client.createIntegration).not.toHaveBeenCalled();
  });

  it('refuses an empty file, an empty answer and a token with spaces', async () => {
    const client = fakeClient();
    await expect(
      (
        await service(client, { readText: () => Promise.resolve(' \n') })
      ).create({ name: 'a', tokenFile: './f', type: 'github' })
    ).rejects.toThrow('The token file is empty.');
    await expect(
      (
        await service(client, {
          isInteractive: true,
          promptSecret: () => Promise.resolve('')
        })
      ).create({ name: 'a', type: 'github' })
    ).rejects.toThrow('The GitHub access token cannot be empty.');
    await expect(
      (
        await service(client, { readText: () => Promise.resolve('ab cd') })
      ).create({ name: 'a', tokenFile: './f', type: 'hugging-face' })
    ).rejects.toThrow('The Hugging Face token contains spaces.');
    expect(client.createIntegration).not.toHaveBeenCalled();
  });

  it('checks the W&B flags before asking for the key', async () => {
    const promptSecret = vi.fn(() => Promise.resolve('key'));
    const svc = await service(fakeClient(), {
      isInteractive: true,
      promptSecret
    });
    await expect(
      svc.create({ name: 'w', type: 'weights-biases', wandbProject: 'p' })
    ).rejects.toThrow('W&B username cannot be empty.');
    await expect(
      svc.create({ name: 'w', type: 'weights-biases', wandbUsername: 'u' })
    ).rejects.toThrow('W&B project name cannot be empty.');
    expect(promptSecret).not.toHaveBeenCalled();
    await expect(
      svc.create({ name: 'h', type: 'hugging-face', wandbUsername: 'u' })
    ).rejects.toThrow('--wandb-username and --wandb-project');
  });

  it.each(['Bad_Name', '9lives', 'ends-', 'x'.repeat(31), '  '])(
    'refuses the name %j before calling the API',
    async (name) => {
      const client = fakeClient();
      await expect(
        (await service(client)).create({
          name,
          tokenFile: './f',
          type: 'hugging-face'
        })
      ).rejects.toBeInstanceOf(CliError);
      expect(client.createIntegration).not.toHaveBeenCalled();
    }
  );

  it('takes a 30-character name, the console limit', async () => {
    const client = fakeClient();
    await (
      await service(client)
    ).create({ name: 'x'.repeat(30), tokenFile: './f', type: 'hugging-face' });
    expect(client.createIntegration).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'x'.repeat(30) })
    );
  });

  it('keeps a create with an unknown result uncertain, whatever its text', async () => {
    const client = fakeClient({
      createIntegration: () =>
        Promise.reject(
          new AppError('failed', {
            apiErrors:
              'Integration with the same name already exists in the Project.',
            code: 'TIR_WRITE_UNCERTAIN',
            httpStatus: 500
          })
        )
    });
    await expect(
      (await service(client)).create({
        name: 'hf-gated',
        tokenFile: './f',
        type: 'hugging-face'
      })
    ).rejects.toMatchObject({ code: 'TIR_WRITE_UNCERTAIN' });
  });

  it('explains a duplicate name', async () => {
    const client = fakeClient({
      createIntegration: () =>
        Promise.reject(
          apiError(400, {
            name: [
              'Integration with the same name already exists in the Project.'
            ]
          })
        )
    });
    await expect(
      (await service(client)).create({
        name: 'hf-gated',
        tokenFile: './f',
        type: 'hugging-face'
      })
    ).rejects.toMatchObject({
      code: 'TIR_EXTERNAL_INTEGRATION_NAME_TAKEN',
      message:
        'An external integration named "hf-gated" already exists in this project.'
    });
  });

  it.each([
    [
      'hugging-face',
      { integration_details: ['Failed to validate huggingface token'] },
      'Hugging Face did not accept the token.'
    ],
    [
      'github',
      {
        integration_details: ['GitHub token is either invalid or not provided']
      },
      'GitHub did not accept the access token.'
    ],
    [
      'weights-biases',
      { integration_details: ['Invalid wandB credentials'] },
      'W&B did not accept the credentials'
    ]
  ] as const)('explains a rejected %s token', async (type, errors, message) => {
    const client = fakeClient({
      createIntegration: () => Promise.reject(apiError(400, errors))
    });
    const error = await (
      await service(client)
    )
      .create({
        name: 'n',
        tokenFile: './f',
        type,
        ...(type === 'weights-biases'
          ? { wandbProject: 'p', wandbUsername: 'u' }
          : {})
      })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: 'TIR_EXTERNAL_INTEGRATION_TOKEN_REJECTED'
    });
    expect((error as Error).message).toContain(message);
  });

  it('masks the token if a failure ever repeats it', async () => {
    const client = fakeClient({
      createIntegration: () =>
        Promise.reject(
          new AppError(`TIR API request failed: bad ${TOKEN}`, {
            code: 'API_REQUEST_FAILED',
            details: [`Reason: ${TOKEN}`],
            httpStatus: 400
          })
        )
    });
    const error = (await (
      await service(client)
    )
      .create({ name: 'n', tokenFile: './f', type: 'hugging-face' })
      .catch((caught: unknown) => caught)) as AppError;
    expect(error.message).not.toContain(TOKEN);
    expect(error.details.join(' ')).not.toContain(TOKEN);
    expect(error.code).toBe('API_REQUEST_FAILED');
  });

  it('masks the token in the raw API errors too', async () => {
    const client = fakeClient({
      createIntegration: () =>
        Promise.reject(
          apiError(400, { integration_details: [`${TOKEN} is not valid`] })
        )
    });
    const error = (await (
      await service(client)
    )
      .create({ name: 'n', tokenFile: './f', type: 'hugging-face' })
      .catch((caught: unknown) => caught)) as AppError;
    expect(JSON.stringify(error.apiErrors)).not.toContain(TOKEN);
    expect(error.apiErrors).toEqual({
      integration_details: ['****6789 is not valid']
    });
  });

  it('passes other failures through', async () => {
    const plain = new Error('boom');
    const other = apiError(400, 'something else');
    await expect(
      (
        await service(
          fakeClient({ createIntegration: () => Promise.reject(plain) })
        )
      ).create({ name: 'n', tokenFile: './f', type: 'github' })
    ).rejects.toBe(plain);
    await expect(
      (
        await service(
          fakeClient({ createIntegration: () => Promise.reject(other) })
        )
      ).create({ name: 'n', tokenFile: './f', type: 'github' })
    ).rejects.toBe(other);
  });
});

describe('TirExternalIntegrationService.update', () => {
  it('keeps the name and sends the new Hugging Face token', async () => {
    const client = fakeClient();
    const result = await (
      await service(client)
    ).update('812', { tokenFile: './f' });
    expect(client.updateIntegration).toHaveBeenCalledWith(812, {
      integration_details: { hugging_face_token: TOKEN },
      integration_type: 'hugging_face',
      name: 'hf-gated'
    });
    expect(result).toEqual({
      action: 'update',
      changed: true,
      items: [{ id: 812, name: 'hf-gated', type: 'hugging-face' }]
    });
  });

  it('renames and keeps the current W&B project', async () => {
    const client = fakeClient({
      getIntegration: () => Promise.resolve(WANDB_ROW)
    });
    await (
      await service(client)
    ).update('813', {
      name: 'wandb-runs-2',
      tokenFile: './f',
      wandbUsername: 'acme'
    });
    expect(client.updateIntegration).toHaveBeenCalledWith(813, {
      integration_details: {
        wandB_key: TOKEN,
        wandB_project_name: 'llm-finetune',
        wandB_username: 'acme'
      },
      integration_type: 'weights_biases',
      name: 'wandb-runs-2'
    });
  });

  it('refuses a GitHub integration without calling the API', async () => {
    const client = fakeClient({
      getIntegration: () =>
        Promise.resolve({ id: 9, integration_type: 'github', name: 'ci' })
    });
    await expect(
      (await service(client)).update('9', { tokenFile: './f' })
    ).rejects.toMatchObject({
      code: 'USAGE',
      message:
        'External integration 9 is a GitHub one, which cannot be updated.'
    });
    expect(client.updateIntegration).not.toHaveBeenCalled();
  });

  it('needs a W&B project when E2E has none stored', async () => {
    const client = fakeClient({
      getIntegration: () =>
        Promise.resolve({
          id: 813,
          integration_details: null,
          integration_type: 'weights_biases',
          name: 'w'
        })
    });
    await expect(
      (await service(client)).update('813', {
        tokenFile: './f',
        wandbUsername: 'acme'
      })
    ).rejects.toThrow('W&B project name cannot be empty.');
  });

  it('explains a missing integration and a duplicate name', async () => {
    const missing = fakeClient({
      getIntegration: () =>
        Promise.reject(apiError(404, 'Invalid Request! Integration not found'))
    });
    await expect(
      (await service(missing)).update('5', { tokenFile: './f' })
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    const gone = fakeClient({
      updateIntegration: () =>
        Promise.reject(apiError(404, 'Invalid Request! Integration not found'))
    });
    await expect(
      (await service(gone)).update('812', { tokenFile: './f' })
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });

    const taken = fakeClient({
      updateIntegration: () =>
        Promise.reject(
          apiError(400, {
            name: [
              'Integration with the same name already exists in the Project.'
            ]
          })
        )
    });
    await expect(
      (await service(taken)).update('812', {
        name: 'other',
        tokenFile: './f'
      })
    ).rejects.toMatchObject({ code: 'TIR_EXTERNAL_INTEGRATION_NAME_TAKEN' });
  });
});

describe('TirExternalIntegrationService.delete', () => {
  it('asks with the name and type, then deletes once the name is typed', async () => {
    const client = fakeClient();
    const prompt = vi.fn(() => Promise.resolve('hf-gated'));
    const result = await (
      await service(client, { isInteractive: true, prompt })
    ).delete('812', {});
    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining(
        'Delete Hugging Face external integration hf-gated?'
      )
    );
    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining('Type the integration name to confirm (hf-gated)')
    );
    expect(client.deleteIntegration).toHaveBeenCalledWith(812);
    expect(result).toEqual({
      action: 'delete',
      cancelled: false,
      integration_id: 812,
      waited: false
    });
  });

  it('stops when a wrong name is typed', async () => {
    const client = fakeClient();
    const result = await (
      await service(client, {
        isInteractive: true,
        prompt: () => Promise.resolve('hf')
      })
    ).delete('812', {});
    expect(result.cancelled).toBe(true);
    expect(client.deleteIntegration).not.toHaveBeenCalled();
  });

  it('needs --force when nothing can be asked', async () => {
    const client = fakeClient();
    await expect(
      (await service(client)).delete('812', {})
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    await (await service(client)).delete('812', { force: true });
    expect(client.deleteIntegration).toHaveBeenCalledTimes(1);
  });

  it('explains a missing integration and refuses a bad id', async () => {
    const client = fakeClient({
      deleteIntegration: () =>
        Promise.reject(apiError(404, 'Invalid Request! Integration not found'))
    });
    await expect(
      (await service(client)).delete('812', { force: true })
    ).rejects.toMatchObject({
      code: 'TIR_NOT_FOUND',
      message: 'External integration 812 was not found.'
    });
    await expect(
      (await service(client)).delete('0', { force: true })
    ).rejects.toBeInstanceOf(CliError);
  });
});

describe('TirExternalIntegrationService.list', () => {
  it('asks for the API spelling of the type', async () => {
    const client = fakeClient({
      listIntegrations: vi.fn(() => Promise.resolve([WANDB_ROW]))
    });
    const result = await (
      await service(client)
    ).list({ type: 'weights-biases' });
    expect(client.listIntegrations).toHaveBeenCalledWith('weights_biases');
    expect(result.items).toEqual([
      { id: 813, name: 'wandb-runs', type: 'weights-biases' }
    ]);
  });
});

describe('TirExternalIntegrationService failure pass-through', () => {
  it('keeps a read failure that is not a 404', async () => {
    const socket = new Error('socket closed');
    const outage = apiError(500, 'server error', 'Internal Server Error');
    for (const failure of [socket, outage]) {
      const client = fakeClient({
        getIntegration: () => Promise.reject(failure)
      });
      await expect(
        (await service(client)).delete('812', { force: true })
      ).rejects.toBe(failure);
      expect(client.deleteIntegration).not.toHaveBeenCalled();
    }
  });

  it('returns an API error untouched when nothing in it repeats the token', async () => {
    const failure = new AppError('Bad Request', {
      apiErrors: { name: ['This field is required.'] },
      code: 'API_REQUEST_FAILED',
      details: ['name: This field is required.'],
      httpStatus: 400
    });
    await expect(
      (
        await service(
          fakeClient({ createIntegration: () => Promise.reject(failure) })
        )
      ).create({ name: 'n', tokenFile: './f', type: 'github' })
    ).rejects.toBe(failure);
  });

  it('masks the token when only a detail line repeats it', async () => {
    const failure = new AppError('Bad Request', {
      code: 'API_REQUEST_FAILED',
      details: [`token ${TOKEN} rejected`],
      httpStatus: 400
    });
    const error = (await (
      await service(
        fakeClient({ createIntegration: () => Promise.reject(failure) })
      )
    )
      .create({ name: 'n', tokenFile: './f', type: 'github' })
      .catch((caught: unknown) => caught)) as AppError;
    expect(error).not.toBe(failure);
    expect(error.details.join('\n')).not.toContain(TOKEN);
    expect(error.details).toEqual(['token ****6789 rejected']);
  });
});
