import { randomUUID } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { exists, isMissing, moveToBackup, readTextIfExists } from './files.js';
import type { SetupSystem } from './types.js';

export const SKILL_NAME = 'use-e2e-cloud';

// Names this skill was published under before.
export const OLD_SKILL_NAMES: readonly string[] = ['use-e2e'];
export const SKILL_NAMES: readonly string[] = [SKILL_NAME, ...OLD_SKILL_NAMES];

// The copy that ships with this CLI, so the two always match. The path is
// the same from src/setup and from dist/setup.
export const BUNDLED_SKILL_FOLDER = fileURLToPath(
  new URL(`../../skills/${SKILL_NAME}`, import.meta.url)
);

export async function readSkillVersion(
  skillFolder: string
): Promise<string | undefined> {
  const text = await readTextIfExists(path.join(skillFolder, 'SKILL.md'));
  if (text === undefined) {
    return undefined;
  }
  return /^\s*version: "?([^"\s]+)"?$/m.exec(text)?.[1] ?? 'unknown';
}

// A folder someone else named "use-e2e" is not ours to move.
export async function isE2eSkill(skillFolder: string): Promise<boolean> {
  const text = await readTextIfExists(path.join(skillFolder, 'SKILL.md'));
  return text?.includes('e2ectl') ?? false;
}

export async function isLatestSkill(skillFolder: string): Promise<boolean> {
  const [bundled, installed] = await Promise.all([
    readFolder(BUNDLED_SKILL_FOLDER),
    readFolder(skillFolder)
  ]);
  return (
    bundled.size === installed.size &&
    [...bundled].every(([name, content]) =>
      installed.get(name)?.equals(content)
    )
  );
}

// Copies beside the final place first, so an agent never sees half a skill.
// Returns where the copy it replaced went, if there was one.
export async function installSkill(
  system: SetupSystem,
  skillFolder: string
): Promise<string | undefined> {
  const newFolder = `${skillFolder}.${randomUUID()}.tmp`;
  await mkdir(path.dirname(skillFolder), { recursive: true });
  try {
    await cp(BUNDLED_SKILL_FOLDER, newFolder, { recursive: true });
    const backupPath = (await exists(skillFolder))
      ? await moveToBackup(system, skillFolder)
      : undefined;
    await rename(newFolder, skillFolder);
    return backupPath;
  } finally {
    await rm(newFolder, { force: true, recursive: true });
  }
}

async function readFolder(folder: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  try {
    const entries = await readdir(folder, {
      recursive: true,
      withFileTypes: true
    });
    for (const entry of entries.filter((candidate) => candidate.isFile())) {
      const filePath = path.join(entry.parentPath, entry.name);
      files.set(path.relative(folder, filePath), await readFile(filePath));
    }
  } catch (error: unknown) {
    if (!isMissing(error)) {
      throw error;
    }
  }
  return files;
}
