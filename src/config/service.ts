import { CliError, EXIT_CODES } from '../core/errors.js';
import { formatCliCommand } from '../app/metadata.js';
import type { ApiAuthCredentials } from '../http/index.js';
import { readImportedProfiles } from './import-file.js';
import { findProfile } from './store.js';
import type { ConfigFile, MyAccountContext, ProfileConfig } from './types.js';
import { VALID_LOCATIONS } from './types.js';
import { normalizeRequiredString } from '../core/normalize.js';

export interface ImportProfilesInput {
  default?: string;
  myaccountLocation?: string;
  myaccountProjectId?: string;
  file: string;
  force?: boolean;
}

export interface RemoveProfileInput {
  profile: string;
}

export interface SetDefaultInput {
  profile: string;
}

export interface ConfigListCommandResult {
  action: 'list';
  config: ConfigFile;
}

export interface ConfigSetDefaultCommandResult {
  action: 'set-default';
  alias: string;
  config: ConfigFile;
}

export interface ConfigRemovedCommandResult {
  action: 'removed';
  alias: string;
  config: ConfigFile;
}

export interface ConfigImportedCommandResult {
  action: 'imported';
  config: ConfigFile;
  filePath: string;
  importedAliases: string[];
  importedDefaults: MyAccountContext;
  previousDefault: string | undefined;
}

export type ConfigCommandResult =
  | ConfigImportedCommandResult
  | ConfigListCommandResult
  | ConfigRemovedCommandResult
  | ConfigSetDefaultCommandResult;

interface ProfileValidator {
  validate(credentials: ApiAuthCredentials): Promise<{
    message?: string;
    valid: boolean;
  }>;
}

interface ConfigStoreLike {
  readonly configPath: string;
  hasProfile(alias: string): Promise<boolean>;
  read(): Promise<ConfigFile>;
  removeProfile(alias: string): Promise<ConfigFile>;
  setDefault(alias: string): Promise<ConfigFile>;
  write(config: ConfigFile): Promise<void>;
}

export interface ConfigServiceDependencies {
  confirm(message: string): Promise<boolean>;
  credentialValidator: ProfileValidator;
  isInteractive: boolean;
  prompt(message: string): Promise<string>;
  store: ConfigStoreLike;
}

export class ConfigService {
  constructor(private readonly dependencies: ConfigServiceDependencies) {}

  async importProfiles(
    options: ImportProfilesInput
  ): Promise<ConfigImportedCommandResult> {
    const filePath = normalizeRequiredString(
      options.file,
      'Import file path',
      '--file'
    );
    const importedSecrets = await readImportedProfiles(filePath);
    const importedAliases = Object.keys(importedSecrets).sort((left, right) =>
      left.localeCompare(right)
    );
    const canPrompt = this.dependencies.isInteractive;
    const currentConfig = await this.dependencies.store.read();

    await this.confirmOverwriteIfNeeded(
      options,
      canPrompt,
      currentConfig,
      importedAliases
    );

    const importedProfiles: Record<string, ProfileConfig> = {};
    for (const alias of importedAliases) {
      const importedProfile = importedSecrets[alias];
      if (importedProfile === undefined) {
        throw new CliError(
          `Profile "${alias}" could not be resolved from the import file.`,
          {
            code: 'INVALID_IMPORT_PROFILE',
            exitCode: EXIT_CODES.config,
            suggestion:
              'Inspect the import file and retry with a valid map of profiles.'
          }
        );
      }

      importedProfiles[alias] = {
        ...preserveExistingProfileContext(findProfile(currentConfig, alias)),
        api_key: importedProfile.api_key,
        auth_token: importedProfile.auth_token
      };
    }

    for (const alias of importedAliases) {
      const profile = getProfile(importedProfiles, alias);
      const validation = await this.dependencies.credentialValidator.validate({
        api_key: profile.api_key,
        auth_token: profile.auth_token
      });

      if (!validation.valid) {
        const details: string[] = [];
        if (validation.message !== undefined) {
          details.push(validation.message);
        }

        throw new CliError(
          `Imported credentials for profile "${alias}" are invalid.`,
          {
            code: 'INVALID_IMPORTED_CREDENTIALS',
            details,
            exitCode: EXIT_CODES.auth,
            suggestion:
              'Verify the API key and auth token for that profile, then re-import the credentials.'
          }
        );
      }
    }

    const importedDefaults = await this.resolveImportedDefaults(
      options,
      canPrompt
    );
    const defaultAlias = await this.resolveImportedDefaultAlias(
      options,
      canPrompt,
      currentConfig,
      importedAliases
    );
    const nextProfiles = {
      ...currentConfig.profiles,
      ...applyImportedDefaults(importedProfiles, importedDefaults)
    };
    const nextDefault = defaultAlias ?? currentConfig.default;
    const nextConfig: ConfigFile =
      nextDefault === undefined
        ? {
            profiles: nextProfiles
          }
        : {
            profiles: nextProfiles,
            default: nextDefault
          };

    await this.dependencies.store.write(nextConfig);

    return {
      action: 'imported',
      config: await this.dependencies.store.read(),
      filePath,
      importedAliases,
      importedDefaults,
      previousDefault: currentConfig.default
    };
  }

  async listProfiles(): Promise<ConfigListCommandResult> {
    return {
      action: 'list',
      config: await this.dependencies.store.read()
    };
  }

  async removeProfile(
    options: RemoveProfileInput
  ): Promise<ConfigRemovedCommandResult> {
    const alias = normalizeRequiredAlias(
      options.profile,
      'Profile name',
      '<profile>'
    );

    await this.assertProfileExists(alias);

    return {
      action: 'removed',
      alias,
      config: await this.dependencies.store.removeProfile(alias)
    };
  }

  async setDefault(
    options: SetDefaultInput
  ): Promise<ConfigSetDefaultCommandResult> {
    const alias = normalizeRequiredAlias(
      options.profile,
      'Profile name',
      '<profile>'
    );

    await this.assertProfileExists(alias);

    return {
      action: 'set-default',
      alias,
      config: await this.dependencies.store.setDefault(alias)
    };
  }

  private async assertProfileExists(alias: string): Promise<void> {
    const exists = await this.dependencies.store.hasProfile(alias);
    if (!exists) {
      throw new CliError(`Profile "${alias}" was not found.`, {
        code: 'PROFILE_NOT_FOUND',
        exitCode: EXIT_CODES.config,
        suggestion: `Run \`${formatCliCommand('config list')}\` to see the saved profiles.`
      });
    }
  }

  private async confirmOverwriteIfNeeded(
    options: ImportProfilesInput,
    canPrompt: boolean,
    currentConfig: ConfigFile,
    importedAliases: string[]
  ): Promise<void> {
    const existingAliases = importedAliases.filter(
      (alias) => findProfile(currentConfig, alias) !== undefined
    );

    if (existingAliases.length === 0 || (options.force ?? false)) {
      return;
    }

    if (!canPrompt) {
      throw new CliError(
        `Import would overwrite existing profiles: ${existingAliases.join(', ')}.`,
        {
          code: 'IMPORT_OVERWRITE_REQUIRED',
          exitCode: EXIT_CODES.config,
          suggestion:
            'Re-run with --force or use an interactive terminal to confirm overwriting.'
        }
      );
    }

    const confirmed = await this.dependencies.confirm(
      `Overwrite existing profiles: ${existingAliases.join(', ')}?`
    );

    if (!confirmed) {
      throw new CliError(
        'Import cancelled before overwriting existing profiles.',
        {
          code: 'IMPORT_CANCELLED',
          exitCode: EXIT_CODES.config,
          suggestion:
            'Re-run with --force if you want to replace the saved profiles.'
        }
      );
    }
  }

  private async resolveImportedDefaultAlias(
    options: ImportProfilesInput,
    canPrompt: boolean,
    currentConfig: ConfigFile,
    importedAliases: string[]
  ): Promise<string | undefined> {
    if (options.default !== undefined) {
      const defaultAlias = normalizeRequiredAlias(
        options.default,
        'Default profile',
        '--default'
      );
      if (!importedAliases.includes(defaultAlias)) {
        throw new CliError(
          `Default profile "${defaultAlias}" was not part of this import.`,
          {
            code: 'INVALID_IMPORT_DEFAULT_PROFILE',
            exitCode: EXIT_CODES.usage,
            suggestion: `Choose one of the imported profiles: ${importedAliases.join(', ')}.`
          }
        );
      }

      return defaultAlias;
    }

    if (currentConfig.default !== undefined || !canPrompt) {
      return undefined;
    }

    if (importedAliases.length === 1) {
      const alias = importedAliases[0];
      if (alias === undefined) {
        return undefined;
      }

      const confirmed = await this.dependencies.confirm(
        `Set "${alias}" as the default profile now?`
      );
      return confirmed ? alias : undefined;
    }

    const setDefault = await this.dependencies.confirm(
      'Set one of the imported profiles as the default profile now?'
    );
    if (!setDefault) {
      return undefined;
    }

    const enteredAlias = (
      await this.dependencies.prompt(
        `Default profile (${importedAliases.join(', ')}), or press Enter to skip: `
      )
    ).trim();
    if (enteredAlias.length === 0) {
      return undefined;
    }

    if (!importedAliases.includes(enteredAlias)) {
      throw new CliError(
        `Default profile "${enteredAlias}" was not part of this import.`,
        {
          code: 'INVALID_IMPORT_DEFAULT_PROFILE',
          exitCode: EXIT_CODES.usage,
          suggestion: `Choose one of the imported profiles: ${importedAliases.join(', ')}.`
        }
      );
    }

    return enteredAlias;
  }

  private async resolveImportedDefaults(
    options: ImportProfilesInput,
    canPrompt: boolean
  ): Promise<MyAccountContext> {
    const myaccountProjectId =
      normalizeOptionalString(options.myaccountProjectId) ??
      (canPrompt
        ? normalizeOptionalString(
            await this.dependencies.prompt(
              'Default project ID for imported profiles (press Enter to skip): '
            )
          )
        : undefined);
    const myaccountLocation =
      normalizeOptionalString(options.myaccountLocation) ??
      (canPrompt
        ? normalizeOptionalString(
            await this.dependencies.prompt(
              `Default location for imported profiles (${VALID_LOCATIONS.join('/')}, press Enter to skip): `
            )
          )
        : undefined);

    validateOptionalContextDefaults(myaccountProjectId, myaccountLocation);

    return {
      ...(myaccountProjectId === undefined
        ? {}
        : { project_id: myaccountProjectId }),
      ...(myaccountLocation === undefined
        ? {}
        : { location: myaccountLocation })
    };
  }
}

function applyImportedDefaults(
  profiles: Record<string, ProfileConfig>,
  defaults: MyAccountContext
): Record<string, ProfileConfig> {
  if (defaults.project_id === undefined && defaults.location === undefined) {
    return profiles;
  }

  return Object.fromEntries(
    Object.entries(profiles).map(([alias, profile]) => [
      alias,
      { ...profile, myaccount: { ...profile.myaccount, ...defaults } }
    ])
  );
}

function preserveExistingProfileContext(
  profile: ProfileConfig | undefined
): Pick<ProfileConfig, 'myaccount' | 'tir'> {
  return {
    ...(profile?.myaccount === undefined
      ? {}
      : { myaccount: profile.myaccount }),
    ...(profile?.tir === undefined ? {} : { tir: profile.tir })
  };
}

function getProfile(
  profiles: Record<string, ProfileConfig>,
  alias: string
): ProfileConfig {
  const profile = Object.hasOwn(profiles, alias) ? profiles[alias] : undefined;
  if (profile === undefined) {
    throw new CliError(`Profile "${alias}" could not be resolved.`, {
      code: 'PROFILE_NOT_FOUND',
      exitCode: EXIT_CODES.config,
      suggestion: `Retry the command or inspect the saved profiles with \`${formatCliCommand('config list')}\`.`
    });
  }

  return profile;
}

function normalizeOptionalString(value?: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const normalized = value.trim();
  return normalized.length === 0 ? undefined : normalized;
}

function normalizeRequiredAlias(
  value: string,
  label: string,
  flag: string
): string {
  return normalizeRequiredString(value, label, flag);
}

function validateOptionalContextDefaults(
  myaccountProjectId?: string,
  myaccountLocation?: string
): void {
  const normalizedProjectId = normalizeOptionalString(myaccountProjectId);
  if (normalizedProjectId !== undefined && !/^\d+$/.test(normalizedProjectId)) {
    throw new CliError('Default project ID must be numeric.', {
      code: 'INVALID_PROJECT_ID',
      exitCode: EXIT_CODES.usage,
      suggestion:
        'Pass a numeric value with --myaccount-project-id or leave it unset.'
    });
  }

  const normalizedLocation = normalizeOptionalString(myaccountLocation);
  if (
    normalizedLocation !== undefined &&
    !VALID_LOCATIONS.includes(
      normalizedLocation as (typeof VALID_LOCATIONS)[number]
    )
  ) {
    throw new CliError(
      `Unsupported default location "${normalizedLocation}".`,
      {
        code: 'INVALID_LOCATION',
        details: [`Expected one of: ${VALID_LOCATIONS.join(', ')}`],
        exitCode: EXIT_CODES.usage,
        suggestion:
          'Pass a supported location with --myaccount-location or leave it unset.'
      }
    );
  }
}
