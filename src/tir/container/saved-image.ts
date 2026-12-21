// container saved-image: the checks on a saved image's name and tag, and
// finding, waiting for and showing the images saved from a container.
import { CliError, EXIT_CODES } from '../../core/errors.js';
import { normalizePositiveId } from '../../core/normalize.js';
import { waitForStatus } from '../../core/waiter.js';
import { formatTirCommand, toTirStatus } from '../api.js';
import type { TirSavedImageApiItem } from '../notebook/index.js';
import { containerError, usageError } from './checks.js';
import type {
  ContainerContext,
  TirContainerRuntime,
  TirSavedImageItem
} from './types.js';

export const SAVED_IMAGE_NAME_PATTERN = /^[a-z0-9]+([._-]{1,2}[a-z0-9]+)*$/;
export const SAVED_IMAGE_TAG_PATTERN = /^(?![.-])[A-Za-z0-9._-]*$/;
const SAVED_IMAGE_MAX_LENGTH = 128;

export function normalizeSavedImageId(value: string): number {
  return normalizePositiveId(value, 'Saved image ID', '<savedImageId>');
}

export function checkSavedImageText(
  value: string,
  pattern: RegExp,
  flag: '--name' | '--tag'
): string {
  const text = value.trim();
  if (text.length === 0 && flag === '--tag') {
    return 'latest';
  }
  if (
    text.length === 0 ||
    text.length > SAVED_IMAGE_MAX_LENGTH ||
    !pattern.test(text)
  ) {
    throw usageError(
      flag === '--name'
        ? 'Saved image names use lowercase letters and digits, with . _ or - between them (up to 128).'
        : 'Tags use letters, digits, . _ and -, and do not start with . or - (up to 128).',
      flag === '--name'
        ? 'Pass a --name such as torch-env.'
        : 'Pass a --tag such as v1.'
    );
  }
  return text;
}

export async function findSavedImage(
  context: ContainerContext,
  sid: number
): Promise<TirSavedImageApiItem> {
  const image = (await context.client.listSavedImages(context.ref.id)).find(
    (candidate) => candidate.id === sid
  );
  if (image === undefined) {
    throw savedImageNotFound(context.ref.id, sid);
  }
  return image;
}

function savedImageNotFound(id: number, sid: number): CliError {
  return containerError(
    'TIR_NOT_FOUND',
    `Saved image ${sid} was not saved from container ${id}.`,
    'To use it on another container, run create or update with --registry-id and --registry-image.'
  );
}

export async function waitForSavedImage(
  runtime: TirContainerRuntime,
  intervalMs: number,
  context: ContainerContext,
  sid: number,
  timeoutMs: number
): Promise<TirSavedImageItem> {
  const { id } = context.ref;
  // There is no get for one saved image, so read the container's list.
  const result = await waitForStatus({
    describe: (item: TirSavedImageItem) => item.status,
    isDone: (item) => item.status === 'succeeded',
    isFailed: (item) => ['failed', 'not_found'].includes(item.status),
    label: `Saved image ${sid}`,
    poll: { intervalMs, timeoutMs },
    progress: (line) => {
      runtime.stderr.write(line);
    },
    read: async () => {
      const row = (await context.client.listSavedImages(id)).find(
        (candidate) => candidate.id === sid
      );
      return row === undefined ? missingSavedImage(sid) : toSavedImageItem(row);
    }
  });

  const listHint = `Check \`${formatTirCommand(`container saved-image list ${id}`)}\`.`;
  if (result === undefined) {
    throw new CliError(`Saved image ${sid} is still being saved.`, {
      code: 'TIR_WAIT_TIMEOUT',
      exitCode: EXIT_CODES.general,
      suggestion: listHint
    });
  }
  if (result.failed) {
    throw containerError(
      'TIR_CONTAINER_SAVED_IMAGE_FAILED',
      `Saving image ${sid} from container ${id} ${result.value.status === 'failed' ? 'failed' : 'stopped: the image is gone'}.`,
      `${listHint} Try again with a running container.`
    );
  }
  return result.value;
}

export function toSavedImageItem(row: TirSavedImageApiItem): TirSavedImageItem {
  return {
    created_at: row.created_at ?? null,
    id: row.id,
    name: row.image_name,
    registry_id: row.e2e_registry_id ?? null,
    registry_namespace: row.e2e_registry_name ?? null,
    size_mb: row.size ?? null,
    status: toTirStatus(row.status),
    tag: row.image_tag ?? null
  };
}

function missingSavedImage(sid: number): TirSavedImageItem {
  return {
    created_at: null,
    id: sid,
    name: '',
    registry_id: null,
    registry_namespace: null,
    size_mb: null,
    status: 'not_found',
    tag: null
  };
}
