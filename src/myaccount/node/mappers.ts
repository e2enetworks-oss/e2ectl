// Turns API responses into command results.
import type {
  NodeActionResult,
  NodeActionStatusSummary,
  NodeUpgradeDetailsSummary,
  NodeUpgradeResult
} from './types.js';

export function summarizeNodeUpgradeDetails(
  result: NodeUpgradeResult
): NodeUpgradeDetailsSummary {
  return {
    location: result.location ?? null,
    new_node_image_id: result.new_node_image_id ?? null,
    old_node_image_id: result.old_node_image_id ?? null,
    vm_id: result.vm_id ?? null
  };
}

export function summarizeNodeAction(
  result: NodeActionResult
): NodeActionStatusSummary {
  return {
    action_id: result.id,
    created_at: result.created_at,
    image_id: result.image_id ?? null,
    status: result.status
  };
}
