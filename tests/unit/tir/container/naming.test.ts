import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../..'
);

function collect(directory: string, suffix: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collect(full, suffix));
    } else if (entry.name.endsWith(suffix)) {
      files.push(full);
    }
  }
  return files;
}

const sourceFiles = collect(join(repoRoot, 'src'), '.ts').filter(
  (file) => !relative(repoRoot, file).startsWith('src/myaccount/')
);
const docFiles = [
  ...collect(join(repoRoot, 'docs'), '.md'),
  join(repoRoot, 'README.md')
];

interface Hit {
  file: string;
  line: number;
  section: string;
  text: string;
}

function findHits(files: string[]): Hit[] {
  const hits: Hit[] = [];

  for (const file of files) {
    let section = '';
    for (const [index, text] of readFileSync(file, 'utf8')
      .split('\n')
      .entries()) {
      if (/^#+\s/.test(text)) {
        section = text;
      }
      if (/\binstances?\b/i.test(text)) {
        hits.push({
          file: relative(repoRoot, file),
          line: index + 1,
          section,
          text
        });
      }
    }
  }

  return hits;
}

// The only allowed uses of the old noun: the moved-command entry and its
// hint, API wire values and backend-text matchers, and the upgrade notes that
// exist to name the old spellings.
function isAllowed(hit: Hit): boolean {
  if (/upgrading from 0\.8\.0|older name/i.test(hit.section)) {
    return true;
  }

  const text = hit.text;

  return (
    /MOVED_TIR_SUBCOMMANDS/.test(text) ||
    /instance: \['container'\]/.test(text) ||
    /^\s*instance: 'container',$/.test(text) ||
    /terminated spot instance/i.test(text) ||
    /Load Balancer vm instance/i.test(text) ||
    /tir instance.*is now/i.test(text) ||
    /--instance-id/.test(text) ||
    /--resource-type instance is now/.test(text) ||
    /--resource-type.*'instance'/.test(text) ||
    /includes\("'instance'"\)/.test(text)
  );
}

describe('the tir container rename has no leftover wording', () => {
  it('finds "instance" only where the old spelling is part of the contract', () => {
    const unexpected = findHits([...sourceFiles, ...docFiles]).filter(
      (hit) => !isAllowed(hit)
    );

    expect(unexpected).toEqual([]);
  });

  it('keeps the old code prefix and result key out of the shipped source', () => {
    for (const file of sourceFiles) {
      const contents = readFileSync(file, 'utf8');
      expect(contents).not.toContain('TIR_INSTANCE_');
      expect(contents).not.toContain('instance_id');
      expect(contents).not.toContain('instanceId');
    }
  });
});
