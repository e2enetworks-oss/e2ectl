// Finds the image a node runs, so upgrade can keep it.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { formatMyAccountCommand } from '../api.js';
import { summarizeNodeCatalogOs } from './catalog.js';
import type { NodeClient } from './client.js';
import type { NodeCatalogOsEntry } from './types.js';

// Upgrading needs an image. To keep the node's own image, find the one
// catalog row that matches its OS exactly and that row's image for the new
// plan. Anything less than an exact match fails rather than guessing.
export async function findCurrentImage(
  client: NodeClient,
  nodeId: number,
  plan: string
): Promise<string> {
  const [node, catalog] = await Promise.all([
    client.getNode(String(nodeId)),
    client.listNodeCatalogOs()
  ]);
  const os = node.os_info;
  const rows = summarizeNodeCatalogOs(catalog).filter(
    (row) =>
      row.display_category === os?.category &&
      row.os === os.name &&
      row.os_version === os.version
  );
  const row = rows.length === 1 ? rows[0] : undefined;
  if (row === undefined) {
    throw currentImageError(
      `Could not tell which image node ${nodeId} runs, so it cannot be kept.`,
      nodeId
    );
  }

  const images = new Set(
    (
      await client.listNodeCatalogPlans({
        category: row.category,
        display_category: row.display_category,
        os: row.os,
        osversion: row.os_version
      })
    )
      .filter((candidate) => candidate.plan === plan)
      .map((candidate) => candidate.image)
  );
  const [image] = images;
  if (images.size !== 1 || image === undefined) {
    throw currentImageError(
      `Plan ${plan} is not offered for the image node ${nodeId} runs (${row.os} ${row.os_version}).`,
      nodeId,
      row
    );
  }

  return image;
}

function currentImageError(
  message: string,
  nodeId: number,
  row?: NodeCatalogOsEntry
): CliError {
  const catalogCommand =
    row === undefined
      ? 'node os list'
      : `node plan list --display-category "${row.display_category}" --category "${row.category}" --os "${row.os}" --os-version "${row.os_version}"`;

  return new CliError(message, {
    code: 'NODE_IMAGE_UNKNOWN',
    details: [`Node ID: ${nodeId}`],
    exitCode: EXIT_CODES.usage,
    suggestion: `Pass --image with a plan and image pair from ${formatMyAccountCommand(catalogCommand)}.`
  });
}
