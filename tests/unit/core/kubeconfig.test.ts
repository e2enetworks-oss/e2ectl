import {
  lstat,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { CliError } from '../../../src/core/errors.js';
import {
  entryBase,
  kubeconfigModeWarning,
  mergeKubeconfig,
  pickKubeconfigPath,
  readKubeconfigSource,
  renderKubeconfig,
  resolveRealPath,
  writeKubeconfigAtomically
} from '../../../src/core/kubeconfig.js';

const SERVER = {
  apiVersion: 'v1',
  clusters: [
    {
      cluster: { server: 'https://203.0.113.10:6443' },
      name: 'cluster-103'
    }
  ],
  contexts: [
    {
      context: { cluster: 'cluster-103', user: 'cluster-103-admin' },
      name: 'cluster-103'
    }
  ],
  'current-context': 'cluster-103',
  kind: 'Config',
  users: [{ name: 'cluster-103-admin', user: { token: 'secret' } }]
};

function serverText(): string {
  return JSON.stringify(SERVER);
}

const EXISTING = `apiVersion: v1
kind: Config
current-context: minikube
clusters:
- name: minikube
  cluster:
    server: https://192.0.2.1
# keep this comment
contexts:
- name: minikube
  context:
    cluster: minikube
    user: minikube
users:
- name: minikube
  user:
    token: old
`;

async function tempDirectory(): Promise<string> {
  return await mkdtemp(path.join(os.tmpdir(), 'e2ectl-kubeconfig-test-'));
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  throw new Error('expected the call to fail');
}

describe('kubeconfig source and rename', () => {
  it('renames the server entries onto the tir base name', () => {
    const source = readKubeconfigSource(serverText(), 'tir-prod-103');

    expect(source.currentContext).toBe('tir-prod-103');
    expect(source.cluster.name).toBe('tir-prod-103');
    expect(source.user.name).toBe('tir-prod-103-admin');
    expect(source.context.value).toMatchObject({
      context: { cluster: 'tir-prod-103', user: 'tir-prod-103-admin' }
    });
    expect(source.server).toBe('https://203.0.113.10:6443');
  });

  it('builds a safe base name', () => {
    expect(entryBase('Prod Cluster!', 103)).toBe('tir-prod-cluster-103');
  });

  it('prints only the renamed entries', () => {
    const text = renderKubeconfig(
      readKubeconfigSource(serverText(), 'tir-prod-103')
    );
    expect(text).toContain('tir-prod-103');
    expect(text).not.toContain('cluster-103\n');
    expect(text).toContain('https://203.0.113.10:6443');
  });

  it('refuses a server kubeconfig with no usable context', () => {
    expect(() =>
      readKubeconfigSource(
        '{"apiVersion":"v1","contexts":[],"kind":"Config"}',
        'x'
      )
    ).toThrow(CliError);
  });
});

describe('merging a kubeconfig', () => {
  it('adds to a missing file and reports no previous context', () => {
    const source = readKubeconfigSource(serverText(), 'tir-prod-103');
    const plan = mergeKubeconfig(null, source, {
      replace: new Set<string>(),
      setCurrent: true
    });

    expect(plan).toMatchObject({
      clusters: 'added',
      conflicts: [],
      contexts: 'added',
      currentContext: 'tir-prod-103',
      previousContext: null,
      users: 'added'
    });
    expect(plan.text).toContain('current-context: tir-prod-103');
  });

  it('keeps other contexts and their comments', () => {
    const source = readKubeconfigSource(serverText(), 'tir-prod-103');
    const plan = mergeKubeconfig(EXISTING, source, {
      replace: new Set<string>(),
      setCurrent: true
    });

    expect(plan.previousContext).toBe('minikube');
    expect(plan.text).toContain('# keep this comment');
    expect(plan.text).toContain('name: minikube');
    expect(plan.text).toContain('name: tir-prod-103');
    expect(plan.text).toContain('current-context: tir-prod-103');
  });

  it('leaves an identical entry unchanged', () => {
    const source = readKubeconfigSource(serverText(), 'tir-prod-103');
    const first = mergeKubeconfig(null, source, {
      replace: new Set<string>(),
      setCurrent: true
    });
    const second = mergeKubeconfig(first.text, source, {
      replace: new Set<string>(),
      setCurrent: true
    });

    expect(second).toMatchObject({
      clusters: 'unchanged',
      conflicts: [],
      contexts: 'unchanged',
      users: 'unchanged'
    });
  });

  it('refreshes entries from the same server without asking', () => {
    const source = readKubeconfigSource(serverText(), 'tir-prod-103');
    const first = mergeKubeconfig(null, source, {
      replace: new Set<string>(),
      setCurrent: true
    });
    const changed = first.text.replace('token: secret', 'token: older');
    const plan = mergeKubeconfig(changed, source, {
      replace: new Set<string>(),
      setCurrent: true
    });

    expect(plan).toMatchObject({
      clusters: 'unchanged',
      conflicts: [],
      contexts: 'unchanged',
      users: 'updated'
    });
  });

  it('asks about a foreign entry by reporting a conflict, then replaces on request', () => {
    const source = readKubeconfigSource(serverText(), 'tir-prod-103');
    const foreign = firstMergeText().replace(
      'https://203.0.113.10:6443',
      'https://198.51.100.9:6443'
    );

    const ask = mergeKubeconfig(foreign, source, {
      replace: new Set<string>(),
      setCurrent: true
    });
    expect(ask.conflicts.map((conflict) => conflict.kind)).toEqual(['cluster']);

    const replaced = mergeKubeconfig(foreign, source, {
      replace: new Set(['clusters:tir-prod-103']),
      setCurrent: true
    });
    expect(replaced.conflicts).toEqual([]);
    expect(replaced.clusters).toBe('updated');
    expect(replaced.text).toContain('https://203.0.113.10:6443');
  });

  it('keeps the current context when asked not to switch', () => {
    const source = readKubeconfigSource(serverText(), 'tir-prod-103');
    const plan = mergeKubeconfig(EXISTING, source, {
      replace: new Set<string>(),
      setCurrent: false
    });

    expect(plan.currentContext).toBe('minikube');
    expect(plan.text).toContain('current-context: minikube');
  });

  it('refuses an unparseable existing file', () => {
    const source = readKubeconfigSource(serverText(), 'tir-prod-103');
    expect(() =>
      mergeKubeconfig('clusters: [\n', source, {
        replace: new Set<string>(),
        setCurrent: true
      })
    ).toThrow(CliError);
  });
});

describe('picking and writing the kubeconfig file', () => {
  it('prefers the flag, then the first KUBECONFIG entry, then ~/.kube/config', () => {
    expect(
      pickKubeconfigPath('/tmp/explicit', {
        HOME: '/home/u',
        KUBECONFIG: '/a:/b'
      })
    ).toBe('/tmp/explicit');
    expect(
      pickKubeconfigPath(undefined, {
        HOME: '/home/u',
        KUBECONFIG: ['/a', '/b'].join(path.delimiter)
      })
    ).toBe('/a');
    expect(pickKubeconfigPath(undefined, { HOME: '/home/u' })).toBe(
      path.join('/home/u', '.kube', 'config')
    );
  });

  it('writes a new file 0600 inside a 0700 directory', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'kube', 'config');
      writeKubeconfigAtomically(target, 'apiVersion: v1\n');

      expect((await stat(target)).mode & 0o777).toBe(0o600);
      expect((await stat(path.dirname(target))).mode & 0o777).toBe(0o700);
      expect(await readFile(target, 'utf8')).toBe('apiVersion: v1\n');
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('keeps the existing mode', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      await writeFile(target, 'old\n', { mode: 0o640 });
      writeKubeconfigAtomically(target, 'new\n');

      expect((await stat(target)).mode & 0o777).toBe(0o640);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('keeps the previous file as <file>.bak', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      await writeFile(target, 'old\n', { mode: 0o600 });
      writeKubeconfigAtomically(target, 'new\n');

      expect(await readFile(`${target}.bak`, 'utf8')).toBe('old\n');
      expect(await readFile(target, 'utf8')).toBe('new\n');
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('refuses a held lock and names the lock file', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      await writeFile(`${target}.lock`, '');
      let error: unknown;
      try {
        writeKubeconfigAtomically(target, 'x\n');
      } catch (caught: unknown) {
        error = caught;
      }

      expect(error).toMatchObject({ code: 'TIR_KUBERNETES_KUBECONFIG_LOCKED' });
      expect((error as CliError).message).toContain(`${target}.lock`);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('creates a missing directory', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'a', 'b', 'config');
      writeKubeconfigAtomically(target, 'x\n');
      expect(await readFile(target, 'utf8')).toBe('x\n');
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
});

describe('merging into an unusual existing file', () => {
  function source() {
    return readKubeconfigSource(serverText(), 'tir-prod-103');
  }

  it('treats a comment-only file as empty and keeps the comment', () => {
    const plan = mergeKubeconfig('# only a comment\n', source(), {
      filePath: '/tmp/config',
      replace: new Set<string>(),
      setCurrent: true
    });

    expect(plan.clusters).toBe('added');
    expect(plan.contexts).toBe('added');
    expect(plan.users).toBe('added');
    expect(plan.text).toContain('# only a comment');
    expect(plan.text).toContain('tir-prod-103');
    expect(plan.text).toContain('current-context: tir-prod-103');
  });

  it('treats a lone document marker as empty', () => {
    const plan = mergeKubeconfig('---\n', source(), {
      filePath: '/tmp/config',
      replace: new Set<string>(),
      setCurrent: true
    });

    expect(plan.clusters).toBe('added');
    expect(plan.text).toContain('tir-prod-103');
  });

  it('refuses a scalar top level, naming the file', () => {
    const error = caught(() =>
      mergeKubeconfig('hello\n', source(), {
        filePath: '/tmp/config',
        replace: new Set<string>(),
        setCurrent: true
      })
    ) as CliError;
    expect(error.code).toBe('TIR_KUBERNETES_KUBECONFIG_INVALID');
    expect(error.message).toContain('/tmp/config');
    expect(error.message).toContain('scalar');
  });

  it('refuses a list top level and says nothing was written', () => {
    const error = caught(() =>
      mergeKubeconfig('- a\n- b\n', source(), {
        filePath: '/tmp/config',
        replace: new Set<string>(),
        setCurrent: true
      })
    ) as CliError;
    expect(error.code).toBe('TIR_KUBERNETES_KUBECONFIG_INVALID');
    expect(error.message).toContain('nothing was written');
  });

  it('treats current-context: "" as no previous context', () => {
    const plan = mergeKubeconfig(
      'apiVersion: v1\nkind: Config\ncurrent-context: ""\n',
      source(),
      {
        filePath: '/tmp/config',
        replace: new Set<string>(),
        setCurrent: true
      }
    );

    expect(plan.previousContext).toBeNull();
  });

  it('reports no current context when asked not to switch and none exists', () => {
    const plan = mergeKubeconfig(null, source(), {
      filePath: '/tmp/config',
      replace: new Set<string>(),
      setCurrent: false
    });

    expect(plan.currentContext).toBeNull();
  });

  it('keeps untouched lines and comments in kubectl style', () => {
    const plan = mergeKubeconfig(EXISTING, source(), {
      filePath: '/tmp/config',
      replace: new Set<string>(),
      setCurrent: true
    });
    const lines = plan.text.split('\n');

    expect(lines).toContain('- name: minikube');
    expect(lines).toContain('  cluster:');
    expect(lines).toContain('    server: https://192.0.2.1');
    expect(lines).toContain('# keep this comment');
    expect(lines).not.toContain('  - name: minikube');
  });
});

describe('file safety', () => {
  it('warns about group or other permission bits but keeps them', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      await writeFile(target, 'old\n', { mode: 0o644 });

      expect(kubeconfigModeWarning(target)).toContain('readable by group');
      writeKubeconfigAtomically(target, 'new\n');
      expect((await stat(target)).mode & 0o777).toBe(0o644);
      expect((await stat(`${target}.bak`)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('does not follow a planted .bak symlink', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      const victim = path.join(dir, 'victim');
      await writeFile(target, 'old\n', { mode: 0o600 });
      await writeFile(victim, 'victim\n', { mode: 0o600 });
      await symlink(victim, `${target}.bak`);

      const error = caught(() => {
        writeKubeconfigAtomically(target, 'new\n');
      }) as CliError;
      expect(error.code).toBe('TIR_KUBERNETES_KUBECONFIG_WRITE_FAILED');
      expect(error.message).toContain(
        `Refusing to replace the symlink ${target}.bak; remove it and retry.`
      );
      expect(await readFile(victim, 'utf8')).toBe('victim\n');
      expect(await readFile(target, 'utf8')).toBe('old\n');
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('follows a dangling symlink instead of replacing it', async () => {
    const dir = await tempDirectory();
    try {
      const link = path.join(dir, 'config');
      const real = path.join(dir, 'real-config');
      await symlink(real, link);

      const target = resolveRealPath(link);
      expect(target).toBe(real);
      writeKubeconfigAtomically(target, 'fresh\n');

      expect((await lstat(link)).isSymbolicLink()).toBe(true);
      expect(await readFile(link, 'utf8')).toBe('fresh\n');
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('splits KUBECONFIG on the given delimiter', () => {
    expect(
      pickKubeconfigPath(undefined, { HOME: '/home/u', KUBECONFIG: 'a;b' }, ';')
    ).toBe('a');
  });
});

function firstMergeText(): string {
  const source = readKubeconfigSource(serverText(), 'tir-prod-103');
  return mergeKubeconfig(null, source, {
    replace: new Set<string>(),
    setCurrent: true
  }).text;
}
