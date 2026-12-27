import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { runBuiltCli } from '../../helpers/process.js';
import { createTempHome } from '../../helpers/temp-home.js';

// A made-up "claude" that writes down how it was called.
const FAKE_CLAUDE = '#!/bin/sh\necho "$*" >> "$HOME/claude-calls.txt"\n';

describe.skipIf(process.platform === 'win32')('setup agent', () => {
  it('sets up an agent from the built CLI', async () => {
    const home = await createTempHome();
    try {
      const bin = path.join(home.path, 'bin');
      await mkdir(bin);
      await writeFile(path.join(bin, 'claude'), FAKE_CLAUDE);
      await chmod(path.join(bin, 'claude'), 0o755);
      const options = {
        env: {
          CLAUDE_CONFIG_DIR: undefined,
          HOME: home.path,
          PATH: `${bin}:/usr/bin:/bin`
        }
      };

      const asked = await runBuiltCli(['setup', 'agent'], options);
      expect(asked.exitCode).toBe(2);
      expect(asked.stderr).toContain('--yes');

      const result = await runBuiltCli(['setup', 'agent', '--yes'], options);
      expect(result.stderr).toBe('');
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain(
        'Added skill ~/.claude/skills/use-e2e-cloud'
      );

      const skill = path.join(home.path, '.claude/skills/use-e2e-cloud');
      expect(await readFile(path.join(skill, 'SKILL.md'), 'utf8')).toContain(
        'name: use-e2e-cloud'
      );
      expect(
        await readFile(path.join(home.path, 'claude-calls.txt'), 'utf8')
      ).toContain('mcp add --transport http --scope user e2e-docs https://');
    } finally {
      await home.cleanup();
    }
  });
});
