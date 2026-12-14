// The --sfs-id, --pfs-id and --dataset-id values of TIR compute commands:
// "<id>[:<path>]". Containers and VMs have a default path; training clusters
// need one. Paths a notebook cannot use (/datasets, /mnt/local,
// /home/jovyan) are refused by the notebook commands, not here.
import { CliError, EXIT_CODES } from '../core/errors.js';
import { normalizePositiveId } from '../core/normalize.js';

export interface TirMount {
  id: number;
  path: string;
}

export interface ParseMountOptions {
  // Used when the value has no path. Without it a path is required.
  defaultPath?: string;
  // Names the flag: "SFS" gives --sfs-id and "SFS ID".
  noun: string;
}

// Absolute, no empty segment, no trailing slash, letters, digits, _ and -.
const MOUNT_PATH_PATTERN = /^(?!.*\/\/)\/[\w/-]+(?<!\/)$/;

export function parseMountFlag(
  value: string,
  options: ParseMountOptions
): TirMount {
  const flag = `--${options.noun.toLowerCase()}-id`;
  const separator = value.indexOf(':');
  const idText = separator === -1 ? value : value.slice(0, separator);
  const id = normalizePositiveId(idText, `${options.noun} ID`, flag);

  if (separator === -1) {
    if (options.defaultPath === undefined) {
      throw new CliError(`Give a mount path: ${flag} ${id}:/mnt/data`, {
        code: 'MOUNT_PATH_REQUIRED',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass ${flag} as <id>:<path>.`
      });
    }

    return { id, path: options.defaultPath };
  }

  const path = value.slice(separator + 1).trim();
  if (!MOUNT_PATH_PATTERN.test(path)) {
    throw new CliError(
      `Mount path "${path}" is not allowed. Use an absolute path like /mnt/data.`,
      {
        code: 'INVALID_MOUNT_PATH',
        exitCode: EXIT_CODES.usage,
        suggestion: `Pass ${flag} as <id>:<path>, for example ${id}:/mnt/data.`
      }
    );
  }

  return { id, path };
}

// Every mount of one command needs its own path.
export function assertUniqueMountPaths(mounts: TirMount[]): void {
  const paths = mounts.map((mount) => mount.path);
  const repeated = paths.find((path, index) => paths.indexOf(path) !== index);
  if (repeated !== undefined) {
    throw new CliError(`Mount path "${repeated}" is used more than once.`, {
      code: 'DUPLICATE_MOUNT_PATH',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Give each mount its own path.'
    });
  }
}
