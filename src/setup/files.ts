import { randomUUID } from 'node:crypto';
import {
  chmod,
  copyFile,
  cp,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises';
import path from 'node:path';

import type { SetupSystem } from './types.js';

// Backups can hold a user's own settings, so only they can read them.
const PRIVATE_FOLDER_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;

export function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}

export async function readTextIfExists(
  filePath: string
): Promise<string | undefined> {
  try {
    return await readFile(filePath, 'utf8');
  } catch (error: unknown) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
}

// True for a link too, even when what it points to is gone.
export async function exists(targetPath: string): Promise<boolean> {
  try {
    await lstat(targetPath);
    return true;
  } catch (error: unknown) {
    if (isMissing(error)) {
      return false;
    }
    throw error;
  }
}

// Follows links. A path that does not exist yet is returned as it is.
export async function realPathOf(targetPath: string): Promise<string> {
  try {
    return await realpath(targetPath);
  } catch (error: unknown) {
    if (isMissing(error)) {
      return targetPath;
    }
    throw error;
  }
}

// Moves a file or folder into ~/.e2e/backups and returns where it went. A
// link is moved as a link; what it points to is not touched.
export async function moveToBackup(
  system: SetupSystem,
  targetPath: string
): Promise<string> {
  const backupPath = await newBackupPath(system, targetPath);
  try {
    await rename(targetPath, backupPath);
  } catch (error: unknown) {
    if (!isOtherDisk(error)) {
      throw error;
    }
    await cp(targetPath, backupPath, {
      recursive: true,
      verbatimSymlinks: true
    });
    await rm(targetPath, { recursive: true });
  }
  return backupPath;
}

// Replaces a settings file in one step, after saving a copy of the old one.
export async function replaceSettingsFile(
  system: SetupSystem,
  filePath: string,
  text: string
): Promise<void> {
  // Writes through a link, so a settings file kept elsewhere stays linked.
  const realFilePath = (await exists(filePath))
    ? await realpath(filePath)
    : filePath;
  let mode = PRIVATE_FILE_MODE;

  if (await exists(realFilePath)) {
    mode = (await stat(realFilePath)).mode & 0o777;
    const backupPath = await newBackupPath(system, filePath);
    await copyFile(realFilePath, backupPath);
    await chmod(backupPath, PRIVATE_FILE_MODE);
  } else {
    await mkdir(path.dirname(realFilePath), { recursive: true });
  }

  const temporaryPath = `${realFilePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, text, { encoding: 'utf8', mode });
    await rename(temporaryPath, realFilePath);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

// For example ~/.e2e/backups/2026-12-28T10-30-00/.codex/skills/use-e2e-cloud
async function newBackupPath(
  system: SetupSystem,
  targetPath: string
): Promise<string> {
  const time = system.now().toISOString().slice(0, 19).replaceAll(':', '-');
  const insideHome = path.relative(system.home, targetPath);
  const name =
    insideHome.startsWith('..') || path.isAbsolute(insideHome)
      ? path.join('other', path.basename(targetPath))
      : insideHome;

  const root = path.join(system.home, '.e2e', 'backups');
  let backupPath = path.join(root, time, name);
  for (let count = 2; await exists(backupPath); count += 1) {
    backupPath = path.join(root, `${time}-${count}`, name);
  }
  await mkdir(path.dirname(backupPath), {
    mode: PRIVATE_FOLDER_MODE,
    recursive: true
  });
  return backupPath;
}

function isOtherDisk(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EXDEV';
}
