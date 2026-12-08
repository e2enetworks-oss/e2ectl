export { buildTirVpcCommand } from './command.js';
export { TirVpcApiClient, type TirVpcClient } from './client.js';
export {
  getVpc,
  toTirVpcItem,
  type TirVpcServiceDependencies
} from './service.js';
export type {
  TirVpcApiItem,
  TirVpcApiSubnet,
  TirVpcCidrAvailability,
  TirVpcCidrRange,
  TirVpcCidrValidation,
  TirVpcCommandResult,
  TirVpcContextOptions,
  TirVpcItem,
  TirVpcLookup
} from './types.js';
