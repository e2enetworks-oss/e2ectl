// Security-group reads shared by the container and VM attach commands.
import type { TirNotebookClient } from './client.js';

// The ids, of those asked for, that are attached after the call, read back
// so a failed call reports what it did.
export async function landedSecurityGroups(
  client: TirNotebookClient,
  computeId: number,
  ids: number[]
): Promise<number[]> {
  try {
    const groups = await client.listSecurityGroups(computeId);
    const landed = new Set(groups.map((group) => group.id));
    return ids.filter((id) => landed.has(id));
  } catch {
    return [];
  }
}
