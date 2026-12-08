export { buildTirRegistryCommand } from './command.js';
export { TirRegistryApiClient, type TirRegistryClient } from './client.js';
export {
  buildImageRef,
  parseDigestReference,
  type DigestReference
} from './service.js';
export type {
  BuiltRegistryImageRef,
  TirRegistryCommandResult,
  TirRegistryContextOptions,
  TirRegistryImageRef,
  TirRegistryItem
} from './types.js';
