export { TirPlanApiClient, type TirPlanClient } from './client.js';
export {
  cannotRenew,
  planFamily,
  resolveEndOfTerm,
  type TirEndOfTerm
} from './end-of-term.js';
export { renderTirPlanTable } from './formatter.js';
export { flattenPlanGroups, listTirPlans, toTirPlanItem } from './service.js';
export type {
  TirPlanApiGroups,
  TirPlanApiItem,
  TirPlanItem,
  TirPlanQuery
} from './types.js';
