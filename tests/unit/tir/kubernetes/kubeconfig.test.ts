import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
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
});
