import { existsSync } from 'node:fs';
import {
  chmod,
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

import { AppError } from '../../../../src/core/errors.js';
import { createHarness, failureOf, PROD } from './harness.js';

async function tempDirectory(): Promise<string> {
  return await mkdtemp(path.join(os.tmpdir(), 'e2ectl-kubeconfig-cmd-'));
}

describe('tir kubernetes kubeconfig get', () => {
  it('prints the renamed YAML only', async () => {
    const harness = await createHarness();

    const result = (await harness.run(['kubeconfig', 'get', '103'])) as {
      action: string;
      context: string;
      kubeconfig: string;
    };

    expect(result.action).toBe('kubeconfig-get');
    expect(result.context).toBe('tir-prod-103');
    expect(result.kubeconfig).toContain('tir-prod-103');
    expect(result.kubeconfig).toContain('https://203.0.113.10:6443');
    expect(result.kubeconfig).not.toContain('name: cluster-103\n');
  });

  it('names the status when the cluster is not ready', async () => {
    const harness = await createHarness({
      kubernetes: {
        getCluster: vi
          .fn()
          .mockResolvedValue({ ...PROD, status: 'cluster_provisioning' })
      }
    });

    const error = (await failureOf(
      harness.run(['kubeconfig', 'get', '103'])
    )) as AppError;
    expect(error.code).toBe('TIR_NOT_RUNNING');
    expect(error.message).toContain('cluster_provisioning');
  });
});

describe('tir kubernetes kubeconfig update', () => {
  it('writes a new file 0600 and reports added entries', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'kube', 'config');
      const harness = await createHarness();

      const result = (await harness.run([
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ])) as Record<string, unknown>;

      expect(result).toMatchObject({
        action: 'kubeconfig-update',
        cancelled: false,
        context: 'tir-prod-103',
        current_context: 'tir-prod-103',
        entries: {
          cluster: 'added',
          context: 'added',
          user: 'added'
        },
        previous_context: null
      });
      expect((await stat(target)).mode & 0o777).toBe(0o600);
      expect(await readFile(target, 'utf8')).toContain('tir-prod-103');
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('warns when an existing file is group or world readable', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      const harness = await createHarness();
      await harness.run([
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ]);
      await chmod(target, 0o644);

      const second = (await harness.run([
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ])) as { warnings?: string[] };

      expect(second.warnings?.[0]).toContain('readable by group');
      expect((await stat(target)).mode & 0o777).toBe(0o644);
      expect((await stat(`${target}.bak`)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('reports unchanged on a second run', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      const harness = await createHarness();
      await harness.run([
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ]);

      const second = (await harness.run([
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ])) as Record<string, unknown>;

      expect(second.entries).toEqual({
        cluster: 'unchanged',
        context: 'unchanged',
        user: 'unchanged'
      });
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('refuses a foreign entry without a terminal and leaves the file untouched', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      const harness = await createHarness();
      await harness.run([
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ]);
      const before = await readFile(target, 'utf8');
      await writeFile(
        target,
        before.replace('https://203.0.113.10:6443', 'https://198.51.100.9:6443')
      );
      const foreign = await readFile(target, 'utf8');

      const error = (await failureOf(
        harness.run(['kubeconfig', 'update', '103', '--kubeconfig', target])
      )) as AppError;
      expect(error.code).toBe('CONFIRMATION_REQUIRED');
      expect(await readFile(target, 'utf8')).toBe(foreign);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('reports the previous context and nothing added when the update is cancelled', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      const first = await createHarness();
      await first.run(['kubeconfig', 'update', '103', '--kubeconfig', target]);
      const before = await readFile(target, 'utf8');
      await writeFile(
        target,
        before.replace('https://203.0.113.10:6443', 'https://198.51.100.9:6443')
      );
      const foreign = await readFile(target, 'utf8');

      const harness = await createHarness({ interactive: true });
      harness.confirm.mockResolvedValue(false);

      const result = await harness.service.kubeconfigUpdate('103', {
        kubeconfig: target
      });

      expect(result).toMatchObject({
        action: 'kubeconfig-update',
        cancelled: true,
        current_context: 'tir-prod-103',
        entries: {
          cluster: 'unchanged',
          context: 'unchanged',
          user: 'unchanged'
        },
        previous_context: 'tir-prod-103'
      });
      expect(await readFile(target, 'utf8')).toBe(foreign);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('replaces a foreign entry with --force', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      const harness = await createHarness();
      await harness.run([
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target
      ]);
      const before = await readFile(target, 'utf8');
      await writeFile(
        target,
        before.replace('https://203.0.113.10:6443', 'https://198.51.100.9:6443')
      );

      const result = (await harness.run([
        'kubeconfig',
        'update',
        '103',
        '--kubeconfig',
        target,
        '--force'
      ])) as { entries: { cluster: string } };

      expect(result.entries.cluster).toBe('updated');
      expect(await readFile(target, 'utf8')).toContain(
        'https://203.0.113.10:6443'
      );
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('fails on a held lock without touching the file', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      await writeFile(target, 'apiVersion: v1\n');
      await writeFile(`${target}.lock`, '');
      const harness = await createHarness();

      const error = (await failureOf(
        harness.run(['kubeconfig', 'update', '103', '--kubeconfig', target])
      )) as AppError;
      expect(error.code).toBe('TIR_KUBERNETES_KUBECONFIG_LOCKED');
      expect(error.message).toContain(`${target}.lock`);
      expect(await readFile(target, 'utf8')).toBe('apiVersion: v1\n');
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('locks the configured path before reading and holds it through the prompt', async () => {
    const dir = await tempDirectory();
    try {
      const real = path.join(dir, 'real-config');
      const link = path.join(dir, 'config');
      const first = await createHarness();
      await first.run(['kubeconfig', 'update', '103', '--kubeconfig', real]);
      const content = await readFile(real, 'utf8');
      await writeFile(
        real,
        content.replace(
          'https://203.0.113.10:6443',
          'https://198.51.100.9:6443'
        )
      );
      await symlink(real, link);

      const harness = await createHarness({ interactive: true });
      let lockSeen = false;
      harness.confirm.mockImplementation(() => {
        lockSeen = existsSync(`${link}.lock`);
        return Promise.resolve(true);
      });

      const output = (await harness.run(
        ['kubeconfig', 'update', '103', '--kubeconfig', link],
        { json: false }
      )) as string;

      expect(output).toContain('Saved context');
      expect(lockSeen).toBe(true);
      expect((await lstat(link)).isSymbolicLink()).toBe(true);
      expect(await readFile(real, 'utf8')).toContain('203.0.113.10');
      expect(existsSync(`${link}.lock`)).toBe(false);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('keeps every context when several updates race', async () => {
    const dir = await tempDirectory();
    try {
      const target = path.join(dir, 'config');
      const contexts = ['alpha', 'beta', 'gamma', 'delta'];

      await Promise.all(
        contexts.map(async (context) => {
          const harness = await createHarness();
          for (let attempt = 0; attempt < 100; attempt += 1) {
            try {
              await harness.run([
                'kubeconfig',
                'update',
                '103',
                '--kubeconfig',
                target,
                '--context',
                context
              ]);
              return;
            } catch (error: unknown) {
              if (
                (error as AppError).code !== 'TIR_KUBERNETES_KUBECONFIG_LOCKED'
              ) {
                throw error;
              }
              await new Promise((resolve) => setTimeout(resolve, 5));
            }
          }
          throw new Error(`could not update ${context}`);
        })
      );

      const text = await readFile(target, 'utf8');
      for (const context of contexts) {
        expect(text).toContain(`name: ${context}\n`);
        expect(text).toContain(`name: ${context}-admin`);
      }
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('reports a directory path with a clear invalid error', async () => {
    const dir = await tempDirectory();
    try {
      const harness = await createHarness();
      const error = (await failureOf(
        harness.run(['kubeconfig', 'update', '103', '--kubeconfig', dir])
      )) as AppError;

      expect(error.code).toBe('TIR_KUBERNETES_KUBECONFIG_INVALID');
      expect(error.message).toContain(dir);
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
      const harness = await createHarness();

      await harness.run(['kubeconfig', 'update', '103', '--kubeconfig', link]);

      expect((await lstat(link)).isSymbolicLink()).toBe(true);
      expect(await readFile(real, 'utf8')).toContain('tir-prod-103');
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it('refuses an empty --context', async () => {
    const harness = await createHarness();
    const error = (await failureOf(
      harness.run(['kubeconfig', 'get', '103', '--context', ''])
    )) as AppError;

    expect(error.code).toBe('USAGE');
    expect(error.exitCode).toBe(2);
  });
});
