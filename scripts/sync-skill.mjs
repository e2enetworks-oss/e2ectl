// Copies the use-e2e-cloud skill from a checkout of the skills repository, so
// the next release of the CLI ships it. Usage:
//   npm run skill:sync -- ../e2enetworks-skills
import { cpSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const checkout = process.argv[2];
const source = resolve(checkout ?? '', 'plugins/e2e/skills/use-e2e-cloud');
const target = join(import.meta.dirname, '../skills/use-e2e-cloud');

if (checkout === undefined || !existsSync(join(source, 'SKILL.md'))) {
  console.error(
    'Give the folder of an e2enetworks-skills checkout, for example:\n  npm run skill:sync -- ../e2enetworks-skills'
  );
  process.exit(1);
}

rmSync(target, { force: true, recursive: true });
cpSync(source, target, { recursive: true });
console.log(`Copied the skill from ${source}. Commit the change in skills/.`);
