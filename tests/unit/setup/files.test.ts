import { mkdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  exists,
  moveToBackup,
  readTextIfExists,
  realPathOf
} from '../../../src/setup/files.js';
import type { SetupSystem } from '../../../src/setup/types.js';
import { createTempHome, type TempHome } from '../../helpers/temp-home.js';

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return { ...real, rename: vi.fn(real.rename) };
});

let tempHome: TempHome;
let system: SetupSystem;

beforeEach(async () => {
  tempHome = await createTempHome();
  system = {
    env: {},
    hasProgram: () => false,
    home: path.join(tempHome.path, 'home'),
    now: () => new Date('2026-12-28T10:30:00Z'),
    run: () => Promise.reject(new Error('no program should run'))
  };
});

afterEach(async () => {
  await tempHome.cleanup();
});

function failRenameWith(code: string): void {
  vi.mocked(rename).mockRejectedValueOnce(
    Object.assign(new Error(`rename failed: ${code}`), { code })
  );
}

async function createSkill(folder: string): Promise<string> {
  const skill = path.join(folder, 'skills/use-e2e-cloud');
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), 'old');
  await symlink('SKILL.md', path.join(skill, 'link.md'));
  return skill;
}

describe('moving to the backups', () => {
  it('copies and then removes when the backup is on another disk', async () => {
    const skill = await createSkill(system.home);
    failRenameWith('EXDEV');

    const backup = await moveToBackup(system, skill);

    expect(await readFile(path.join(backup, 'link.md'), 'utf8')).toBe('old');
    expect(await exists(skill)).toBe(false);
  });

  it('leaves everything in place when the move fails', async () => {
    const skill = await createSkill(system.home);
    failRenameWith('EACCES');

    await expect(moveToBackup(system, skill)).rejects.toThrow('EACCES');

    expect(await readFile(path.join(skill, 'SKILL.md'), 'utf8')).toBe('old');
  });

  it('keeps two backups made in the same second, from outside home too', async () => {
    const outside = path.join(tempHome.path, 'elsewhere');

    const first = await moveToBackup(system, await createSkill(outside));
    const second = await moveToBackup(system, await createSkill(outside));

    expect(first).toContain('2026-12-28T10-30-00/other/use-e2e-cloud');
    expect(second).toContain('2026-12-28T10-30-00-2/other/use-e2e-cloud');
  });
});

it('reports a path it cannot read instead of calling it missing', async () => {
  const unusablePath = `${tempHome.path}\0`;

  await expect(readTextIfExists(tempHome.path)).rejects.toThrow('EISDIR');
  await expect(exists(unusablePath)).rejects.toThrow();
  await expect(realPathOf(unusablePath)).rejects.toThrow();
});
