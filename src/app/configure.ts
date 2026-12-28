import { Command, Option } from 'commander';

import {
  checkSetupValuesGiven,
  chosenProfileName,
  describePlatformSetup,
  findProfile,
  pickKeyAndToken,
  type PickedValue,
  type PlatformConfigureOutcome,
  type PlatformConfigureRequest,
  type PlatformSetupResult,
  type ProfileConfig,
  type SetupBasics,
  type SetupPlatform,
  type SetupValues
} from '../config/index.js';
import { CliError, EXIT_CODES } from '../core/errors.js';
import { stableStringify, type JsonValue } from '../core/json.js';
import {
  MYACCOUNT_SETUP_BASICS,
  configureMyAccount
} from '../myaccount/project/index.js';
import { TIR_SETUP_BASICS, configureTir } from '../tir/project/index.js';
import { formatCliCommand } from './metadata.js';
import type { CliRuntime } from './runtime.js';

interface GlobalOptions {
  json?: boolean;
}

interface ConfigureOptions {
  profile?: string;
  myaccountLocation?: string;
  myaccountProjectId?: string;
  platform?: SetupPlatform[];
  tirAccountId?: string;
  tirLocation?: string;
  tirProjectId?: string;
}

export interface ConfigureCommandResult {
  action: 'configure';
  profile: string;
  platforms: PlatformSetupResult[];
}

// TIR is set up unless MyAccount is asked for.
const PLATFORMS: readonly SetupPlatform[] = ['tir', 'myaccount'];

const BASICS_BY_PLATFORM: Record<SetupPlatform, SetupBasics> = {
  myaccount: MYACCOUNT_SETUP_BASICS,
  tir: TIR_SETUP_BASICS
};

// Each platform's own configure; e2ectl configure only chains them.
const CONFIGURE_BY_PLATFORM: Record<
  SetupPlatform,
  (
    runtime: CliRuntime,
    request: PlatformConfigureRequest
  ) => Promise<PlatformConfigureOutcome>
> = {
  myaccount: configureMyAccount,
  tir: configureTir
};

export function buildConfigureCommand(runtime: CliRuntime): Command {
  return new Command('configure')
    .description(
      'Set up e2ectl: save your API key and token in a profile, then choose the TIR account, project and location (add --platform myaccount for MyAccount). Asks in a terminal. In scripts, give the key and token in E2E_API_KEY and E2E_AUTH_TOKEN and the values as flags; giving the flags of a platform chooses it.'
    )
    .option(
      '--profile <profile>',
      'Profile to save into (default: E2E_PROFILE, then the default profile, or "default").'
    )
    .addOption(
      new Option(
        '--platform <platform...>',
        'Platforms to set up (default: tir). Existing MyAccount customers add myaccount.'
      ).choices(PLATFORMS)
    )
    .option('--tir-account-id <id>', 'TIR account id.')
    .option('--tir-project-id <id>', 'TIR project id.')
    .option(
      '--tir-location <location>',
      'TIR location: Delhi, Chennai or Chennai3.'
    )
    .option('--myaccount-project-id <id>', 'MyAccount project id.')
    .option(
      '--myaccount-location <location>',
      'MyAccount location: Delhi or Chennai.'
    )
    .addHelpText(
      'after',
      `\nExamples:\n  ${formatCliCommand('configure')}\n  E2E_API_KEY=... E2E_AUTH_TOKEN=... ${formatCliCommand('configure --tir-account-id 12 --tir-project-id 34 --tir-location Delhi --myaccount-project-id 46 --myaccount-location Chennai')}\n`
    )
    .action(async (options: ConfigureOptions, commandInstance: Command) => {
      const json =
        commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
      const { result, keysChanged } = await runConfigure(
        runtime,
        options,
        runtime.isInteractive && !json
      );
      runtime.stdout.write(renderConfigureResult(result, keysChanged, json));
    });
}

export async function runConfigure(
  runtime: CliRuntime,
  options: ConfigureOptions,
  canPrompt: boolean
): Promise<{ result: ConfigureCommandResult; keysChanged: boolean }> {
  const valuesByPlatform: Record<SetupPlatform, SetupValues> = {
    myaccount: {
      location: options.myaccountLocation,
      project: options.myaccountProjectId
    },
    tir: {
      account: options.tirAccountId,
      location: options.tirLocation,
      project: options.tirProjectId
    }
  };
  const requested = PLATFORMS.filter(
    (platform) =>
      (options.platform ?? []).includes(platform) ||
      Object.values(valuesByPlatform[platform]).some(
        (value) => value !== undefined
      )
  );
  const platforms: readonly SetupPlatform[] =
    requested.length > 0 ? requested : ['tir'];
  if (!canPrompt) {
    // A missing value is a usage error: report it before the key is checked
    // or saved.
    const config = await runtime.store.read();
    const alias =
      normalizeAlias(chosenProfileName(options.profile, process.env)) ??
      config.default ??
      'default';
    for (const platform of platforms) {
      checkSetupValuesGiven(
        BASICS_BY_PLATFORM[platform],
        `${platform}-`,
        valuesByPlatform[platform],
        findProfile(config, alias)
      );
    }
  }

  const { alias, keysChanged } = await saveKeyAndToken(
    runtime,
    options.profile,
    canPrompt
  );

  const results: PlatformSetupResult[] = [];
  for (const platform of platforms) {
    const outcome = await CONFIGURE_BY_PLATFORM[platform](runtime, {
      profile: alias,
      canPrompt,
      flagPrefix: `${platform}-`,
      platform,
      values: valuesByPlatform[platform]
    });
    results.push(outcome.setup);
  }

  return {
    result: { action: 'configure', profile: alias, platforms: results },
    keysChanged
  };
}

function renderConfigureResult(
  result: ConfigureCommandResult,
  keysChanged: boolean,
  json: boolean
): string {
  if (json) {
    return `${stableStringify(result as unknown as JsonValue)}\n`;
  }

  return `${[
    keysChanged
      ? `Saved the key and token in profile "${result.profile}".`
      : `Kept the saved key and token in profile "${result.profile}".`,
    ...result.platforms.map((platform) =>
      describePlatformSetup(result.profile, platform)
    )
  ].join('\n')}\n`;
}

// Key and token: in a terminal they are asked for (hidden); otherwise they
// come from E2E_API_KEY and E2E_AUTH_TOKEN or the saved profile, in the
// same order as every command (a profile named with --profile beats the
// environment; an E2E_PROFILE or default profile does not). They are never
// taken as flags, so they stay out of shell history. The token is checked against the API before anything is saved.
// keysChanged is false when both came from the saved profile.
async function saveKeyAndToken(
  runtime: CliRuntime,
  requestedAlias: string | undefined,
  canPrompt: boolean
): Promise<{ alias: string; keysChanged: boolean }> {
  const config = await runtime.store.read();
  const chosenAlias = normalizeAlias(
    chosenProfileName(requestedAlias, process.env)
  );
  const alias = chosenAlias ?? config.default ?? 'default';
  const saved = findProfile(config, alias);
  const fallback = pickKeyAndToken(
    saved,
    requestedAlias !== undefined,
    process.env
  );
  const key = await readSecret(runtime, canPrompt, 'API key', {
    envVar: 'E2E_API_KEY',
    picked: fallback.api_key
  });
  const token = await readSecret(runtime, canPrompt, 'Auth token', {
    envVar: 'E2E_AUTH_TOKEN',
    picked: fallback.auth_token
  });
  const apiKey = key.value;
  const authToken = token.value;

  const check = await runtime.credentialValidator.validate({
    api_key: apiKey,
    auth_token: authToken
  });
  if (!check.valid) {
    throw new CliError('The API key and token were not accepted.', {
      code: 'INVALID_CREDENTIALS',
      details: check.message === undefined ? [] : [check.message],
      exitCode: EXIT_CODES.auth,
      suggestion:
        'Create a new key and token in TIR (Account settings > Project Management > Personal Access Tokens) or MyAccount (API & IAM), then run `e2ectl configure` again.'
    });
  }

  const keys: ProfileConfig = { api_key: apiKey, auth_token: authToken };
  if (saved === undefined) {
    await runtime.store.upsertProfile(alias, keys);
  } else {
    await runtime.store.updateProfile(alias, keys);
  }

  return { alias, keysChanged: !(key.fromProfile && token.fromProfile) };
}

// Names every object already has (like "constructor") cannot be saved as
// profiles safely.
function normalizeAlias(value: string | undefined): string | undefined {
  const alias = value?.trim();
  if (alias === undefined || (alias !== '' && !(alias in Object.prototype))) {
    return alias;
  }

  throw new CliError(`"${value ?? ''}" cannot be a profile name.`, {
    code: 'INVALID_PROFILE_NAME',
    exitCode: EXIT_CODES.usage,
    suggestion:
      'Pass a profile name such as work with --profile, or leave it out.'
  });
}

// In a terminal, pressing Enter keeps the value the prompt names: the one
// from the environment variable or the saved one.
async function readSecret(
  runtime: CliRuntime,
  canPrompt: boolean,
  label: 'API key' | 'Auth token',
  fallback: { envVar: string; picked: PickedValue | undefined }
): Promise<{ value: string; fromProfile: boolean }> {
  const { envVar, picked } = fallback;

  if (canPrompt) {
    const keep =
      picked === undefined
        ? ''
        : picked.origin === 'env'
          ? ` (press Enter to use ${envVar})`
          : ' (press Enter to keep the saved one)';
    const answer = (await runtime.promptSecret(`${label}${keep}: `)).trim();
    if (answer.length > 0) {
      return { value: answer, fromProfile: false };
    }
  }

  if (picked !== undefined) {
    // A profile named with --profile counts as a flag, but it is still the
    // saved value.
    return { value: picked.value, fromProfile: picked.origin !== 'env' };
  }

  throw new CliError(`No ${label.toLowerCase()} given.`, {
    code: 'MISSING_CREDENTIALS',
    exitCode: EXIT_CODES.auth,
    suggestion:
      'Set E2E_API_KEY and E2E_AUTH_TOKEN, or run `e2ectl configure` in a terminal. Keys are never passed as flags.'
  });
}
