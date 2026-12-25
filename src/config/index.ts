export {
  ApiCredentialValidator,
  type CreateValidationTransport,
  type CredentialValidationResult,
  type CredentialValidator
} from './credential-validator.js';
export { buildConfigCommand } from './command.js';
export {
  chosenProfileName,
  resolveAccountCredentials,
  resolveCredentials,
  resolveStoredAccountCredentials,
  resolveStoredCredentials,
  resolveStoredTirCredentials,
  pickKeyAndToken,
  resolveTirCredentials
} from './resolver.js';
export {
  pickValue,
  type PickedValue,
  type ValueSources
} from './value-order.js';
export {
  ConfigStore,
  createEmptyConfig,
  findProfile,
  normalizeConfig
} from './store.js';
export type {
  AuthField,
  ConfigFile,
  ContextField,
  MyAccountContext,
  ProfileConfig,
  ResolvedAccountCredentials,
  ProfileSummary,
  ResolvedCredentials,
  ResolvedTirCredentials,
  TirContext,
  TirContextField
} from './types.js';
export type { CredentialResolutionStore } from './resolver.js';
export {
  CONTEXT_ENV_VAR_BY_FIELD,
  LOCATIONS,
  PROFILE_ENV_VAR,
  TIR_CONTEXT_ENV_VAR_BY_FIELD
} from './types.js';
export {
  checkSetupValuesGiven,
  configurePlatform,
  describePlatformSetup,
  platformName,
  renderPlatformSetupResult,
  type CreateSetupSteps,
  type PlatformConfigureOutcome,
  type PlatformConfigureRequest,
  type PlatformSetupResult,
  type PlatformSetupSteps,
  type PlatformSetupTerminal,
  type SetupBasics,
  type SetupPlatform,
  type SetupValues
} from './platform-setup.js';
export { joinWords } from './checks.js';
