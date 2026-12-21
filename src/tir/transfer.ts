// Moves one file to or from E2E Object Storage through a presigned URL, as
// the console does. The URL is a credential: it is never printed, and
// neither is a storage error body (it can echo the signing key). Files are
// streamed, never read into memory.
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { access, rename, rm, stat } from 'node:fs/promises';
import { basename, join, posix, resolve, win32 } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

import { CliError, EXIT_CODES, unexpectedMessage } from '../core/errors.js';
import { pollUntilFound, type PollOptions } from '../core/waiter.js';

// One PUT holds at most 5 GiB; the console sends bigger files to S3 tools.
export const MAX_UPLOAD_BYTES = 5 * 1024 ** 3;

// Writes progress text; given only when stderr is a terminal.
export type TransferProgress = (text: string) => void;

export interface UploadFile {
  path: string;
  size: number;
}

// The file to upload: it must exist, be a file and fit in one PUT.
// largeFileHint names the S3-tool route for a file that does not.
export async function readUploadFile(
  path: string,
  largeFileHint: string
): Promise<UploadFile> {
  let size: number;
  try {
    const info = await stat(path);
    if (!info.isFile()) {
      throw new Error('not a file');
    }
    await access(path, constants.R_OK);
    size = info.size;
  } catch (error: unknown) {
    throw new CliError(`Cannot read --file ${path}.`, {
      cause: error,
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass the path of a file you can read (not a folder).'
    });
  }

  if (size > MAX_UPLOAD_BYTES) {
    throw new CliError(`${path} is larger than 5 GB.`, {
      code: 'TIR_FILE_TOO_LARGE',
      exitCode: EXIT_CODES.usage,
      suggestion: largeFileHint
    });
  }

  return { path, size };
}

// The object key for an upload: the folder, as the console's destination
// folder path, then the file's own name.
export function uploadObjectName(
  filePath: string,
  folder: string | undefined
): string {
  const prefix = (folder ?? '').replace(/^\/+|\/+$/g, '');
  const name = basename(filePath);
  return prefix === '' ? name : `${prefix}/${name}`;
}

// A listing can trail a delete for a moment, so look again before calling a
// delete failed.
const DELETE_RECHECK: PollOptions = { attempts: 3, intervalMs: 1000 };

// Delete never fails for a name that is not there, so the delete commands
// look the name up before and after.
export function objectNotFound(objectName: string, listHint: string): CliError {
  return new CliError(`Object ${objectName} was not found.`, {
    code: 'TIR_NOT_FOUND',
    exitCode: EXIT_CODES.general,
    suggestion: `Names are full keys, such as logs/run.txt; run \`${listHint}\` to see them.`
  });
}

export async function expectObjectGone(
  isListed: () => Promise<boolean>,
  objectName: string,
  listHint: string
): Promise<void> {
  const gone = await pollUntilFound(
    async () => ((await isListed()) ? undefined : true),
    DELETE_RECHECK
  ).catch((error: unknown) => {
    throw new CliError(
      `E2E accepted the delete of ${objectName}, but checking that it is gone failed.`,
      {
        cause: error,
        code: 'WAIT_CHECK_FAILED',
        details: [`Reason: ${unexpectedMessage(error)}`],
        exitCode: EXIT_CODES.general,
        suggestion: `Check with \`${listHint}\`.`
      }
    );
  });
  if (gone === undefined) {
    throw objectNotDeleted(objectName, listHint);
  }
}

function objectNotDeleted(objectName: string, listHint: string): CliError {
  return new CliError(
    `E2E accepted the delete, but ${objectName} is still in the bucket.`,
    {
      code: 'TIR_OBJECT_NOT_DELETED',
      exitCode: EXIT_CODES.general,
      suggestion: `Check with \`${listHint}\`. If it stays, delete it with an S3 tool (credential get prints the keys) or contact support.`
    }
  );
}

// The object's own name as a file name here, or undefined when it has none
// that is safe. Keys come from whoever filled the bucket, and Windows also
// splits on \, so a key such as x\..\..\a.bat must not leave the folder.
export function localFileName(
  objectName: string,
  windows = process.platform === 'win32'
): string | undefined {
  const name = (windows ? win32 : posix).basename(objectName);
  // Windows drops trailing dots and spaces, reads a colon as a drive or a
  // hidden stream, and keeps device names such as NUL.
  const unsafe = windows
    ? /^$|[. ]$|:|^(con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)(\..*)?$/i
    : /^\.{0,2}$/;
  return unsafe.test(name) ? undefined : name;
}

// Where a download lands: --destination (a file, or a folder to put it in), or
// the object's own name here. An existing file is kept unless force.
export async function resolveDownloadPath(
  objectName: string,
  destination: string | undefined,
  force: boolean
): Promise<string> {
  if (objectName === '' || objectName.endsWith('/')) {
    throw new CliError(`${objectName} is a folder.`, {
      code: 'USAGE',
      exitCode: EXIT_CODES.usage,
      suggestion: 'Pass the full name of one file, as object list shows it.'
    });
  }

  // A trailing separator means "put it in this folder", even when the folder
  // is missing; resolving would drop the slash and turn it into a file name.
  const folderIntent = destination !== undefined && /[/\\]$/.test(destination);
  let target = resolve(destination ?? '.');
  const destinationKind = await kindOf(target);
  if (folderIntent && destinationKind !== 'directory') {
    throw new CliError(
      destinationKind === 'file'
        ? `${target} is a file, not a folder.`
        : `The folder ${target} does not exist.`,
      {
        code: 'TIR_FOLDER_NOT_FOUND',
        exitCode: EXIT_CODES.usage,
        suggestion:
          destinationKind === 'file'
            ? 'Drop the trailing slash, or pass another folder.'
            : 'Create the folder first, or pass --destination with a file path.'
      }
    );
  }
  if (destinationKind === 'directory') {
    const name = localFileName(objectName);
    if (name === undefined) {
      throw new CliError(
        `${objectName} cannot be saved here under its own name.`,
        {
          code: 'USAGE',
          exitCode: EXIT_CODES.usage,
          suggestion: 'Pass --destination with a file path.'
        }
      );
    }
    target = join(target, name);
  }

  const kind = await kindOf(target);
  if (kind === 'directory' || (kind === 'file' && !force)) {
    throw new CliError(`${target} already exists.`, {
      code: 'TIR_FILE_EXISTS',
      exitCode: EXIT_CODES.usage,
      suggestion:
        kind === 'directory'
          ? 'Pass --destination with a file path.'
          : 'Pass --force to replace it, or --destination with another path.'
    });
  }

  return target;
}

export async function uploadToUrl(
  url: string,
  file: UploadFile,
  objectName: string,
  progress: TransferProgress | undefined
): Promise<void> {
  const meter = progressMeter('Uploading', objectName, file.size, progress);
  const body = Readable.toWeb(
    Readable.from(meter.count(createReadStream(file.path)))
  );

  let response: Response;
  try {
    response = await fetch(url, {
      body,
      duplex: 'half',
      headers: {
        'Content-Length': String(file.size),
        'Content-Type': 'application/octet-stream'
      },
      method: 'PUT'
    });
  } catch (error: unknown) {
    meter.stop();
    // The whole file may have arrived before the connection dropped.
    throw new CliError(`The upload of ${objectName} did not finish.`, {
      cause: error,
      code: 'TIR_WRITE_UNCERTAIN',
      details: [`Reason: ${reasonOf(error)}`],
      exitCode: EXIT_CODES.general,
      suggestion:
        'The file may or may not be stored. Check with object list, then upload it again.'
    });
  }

  meter.stop();
  await response.body?.cancel();
  if (!response.ok) {
    throw storageError('upload', objectName, response.status);
  }
}

// Writes to a temporary file next to the target, so a failed download
// never leaves half a file or replaces a good one. Returns the bytes read.
export async function downloadFromUrl(
  url: string,
  target: string,
  objectName: string,
  progress: TransferProgress | undefined
): Promise<number> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error: unknown) {
    throw networkError(objectName, error);
  }

  if (!response.ok || response.body === null) {
    await response.body?.cancel();
    throw storageError('download', objectName, response.status);
  }

  const meter = progressMeter(
    'Downloading',
    objectName,
    Number(response.headers.get('content-length')),
    progress
  );
  const partial = join(
    resolve(target, '..'),
    `.${basename(target)}.${process.pid}.part`
  );

  try {
    await pipeline(
      Readable.fromWeb(response.body as WebReadableStream<Uint8Array>),
      (source: AsyncIterable<Buffer>) => meter.count(source),
      createWriteStream(partial, { flags: 'wx' })
    );
    await rename(partial, target);
  } catch (error: unknown) {
    meter.stop();
    await rm(partial, { force: true });
    // A local file error has a syscall; a dropped connection does not.
    if ((error as NodeJS.ErrnoException).syscall !== undefined) {
      throw new CliError(`Cannot write ${target}.`, {
        cause: error,
        code: 'USAGE',
        exitCode: EXIT_CODES.usage,
        suggestion: 'Check that the folder exists and you can write to it.'
      });
    }
    throw networkError(objectName, error);
  }

  meter.stop();
  return meter.bytes();
}

interface ProgressMeter {
  bytes(): number;
  count(source: AsyncIterable<Buffer>): AsyncGenerator<Buffer>;
  stop(): void;
}

// Counts bytes as they pass and, on a terminal, redraws one line at each
// whole percent (or each MB when the size is unknown: missing, NaN or 0).
function progressMeter(
  verb: string,
  objectName: string,
  size: number,
  progress: TransferProgress | undefined
): ProgressMeter {
  const total = size > 0 ? size : undefined;
  let done = 0;
  let shown = -1;
  let drawn = false;

  const draw = (): void => {
    if (progress === undefined) {
      return;
    }
    const step =
      total === undefined
        ? Math.floor(done / 1024 ** 2)
        : Math.floor((done * 100) / total);
    if (step === shown) {
      return;
    }
    shown = step;
    drawn = true;
    const amount =
      total === undefined
        ? formatBytes(done)
        : `${step}% (${formatBytes(done)} of ${formatBytes(total)})`;
    progress(`\r${verb} ${objectName}: ${amount}`);
  };

  return {
    bytes: () => done,
    async *count(source) {
      draw();
      for await (const chunk of source) {
        done += chunk.length;
        draw();
        yield chunk;
      }
    },
    stop: () => {
      if (drawn && progress !== undefined) {
        progress('\n');
        drawn = false;
      }
    }
  };
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${units[unit]}`;
}

async function kindOf(path: string): Promise<'directory' | 'file' | 'none'> {
  try {
    return (await stat(path)).isDirectory() ? 'directory' : 'file';
  } catch {
    return 'none';
  }
}

function storageError(
  direction: 'download' | 'upload',
  objectName: string,
  status: number
): CliError {
  if (direction === 'download' && status === 404) {
    return new CliError(`Object ${objectName} was not found.`, {
      code: 'TIR_NOT_FOUND',
      exitCode: EXIT_CODES.general,
      suggestion:
        'Names are full keys, such as logs/run.txt; object list shows them.'
    });
  }
  return new CliError(
    `E2E Object Storage refused the ${direction} of ${objectName} (HTTP ${status}).`,
    {
      code: 'TIR_TRANSFER_FAILED',
      exitCode:
        direction === 'download' && status >= 500
          ? EXIT_CODES.network
          : EXIT_CODES.general,
      suggestion:
        status >= 500
          ? 'Try again in a minute.'
          : 'Run the command again; each run gets a fresh link.'
    }
  );
}

function networkError(objectName: string, error: unknown): CliError {
  return new CliError(`The download of ${objectName} did not finish.`, {
    cause: error,
    code: 'API_NETWORK_ERROR',
    details: [`Reason: ${reasonOf(error)}`],
    exitCode: EXIT_CODES.network,
    suggestion: 'Check network access, then run the command again.'
  });
}

// A network error's code (ECONNRESET, ...) says what happened without
// repeating the request, which would carry the signed link.
function reasonOf(error: unknown): string {
  const cause =
    error instanceof Error && error.cause instanceof Error
      ? error.cause
      : error;
  if (cause instanceof Error && 'code' in cause) {
    return String(cause.code);
  }
  return 'connection failed';
}
