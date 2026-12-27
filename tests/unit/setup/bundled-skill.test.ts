import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { Command } from 'commander';

import { createProgram } from '../../../src/app/program.js';
import { BUNDLED_SKILL_FOLDER } from '../../../src/setup/skill.js';
import { createTestRuntime } from '../../helpers/runtime.js';

const PAGES = readdirSync(BUNDLED_SKILL_FOLDER, {
  encoding: 'utf8',
  recursive: true
}).filter((name) => name.endsWith('.md'));

function commandsIn(page: string): string[] {
  const text = readFileSync(path.join(BUNDLED_SKILL_FOLDER, page), 'utf8');
  return [...text.replace(/\\\n\s*/g, ' ').matchAll(/\be2ectl ([^`\n]+)/g)].map(
    ([, command]) => command!
  );
}

// Follows the words to a command and returns the option names it lacks.
function findProblem(program: Command, text: string): string | undefined {
  const words = text.split(/\s+/).filter((word) => word !== '--json');
  let command = program;
  while (command.commands.length > 0) {
    const word = words.shift();
    const next = command.commands.find((child) => child.name() === word);
    if (next === undefined) {
      const isSentence = word === undefined || !/^[a-z][a-z-]+$/.test(word);
      return isSentence ? undefined : `no command "${word}"`;
    }
    command = next;
  }
  const known = new Set([
    '--help',
    ...command.options.map((option) => option.long)
  ]);
  return words
    .map((word) => /^--[a-z-]+/.exec(word)?.[0])
    .find((option) => option !== undefined && !known.has(option));
}

describe('the skill that ships with the CLI', () => {
  it('only uses commands and options this version has', () => {
    const program = createProgram(createTestRuntime());
    const problems: string[] = [];
    let checked = 0;

    for (const page of PAGES) {
      for (const text of commandsIn(page).filter((line) =>
        /^(--json |tir |myaccount |setup |configure)/.test(line)
      )) {
        checked += 1;
        const problem = findProblem(program, text);
        if (problem !== undefined) {
          problems.push(`${page}: ${problem} in "e2ectl ${text}"`);
        }
      }
    }

    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(150);
  });

  it('would notice a renamed command or option', () => {
    const program = createProgram(createTestRuntime());

    expect(findProblem(program, 'tir endpoints list')).toBeDefined();
    expect(findProblem(program, 'tir endpoint list --alias x')).toBe('--alias');
  });
});
