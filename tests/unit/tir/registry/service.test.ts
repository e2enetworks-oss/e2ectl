import type { TirRegistryClient } from '../../../../src/tir/registry/client.js';
import {
  buildImageRef,
  parseDigestReference
} from '../../../../src/tir/registry/service.js';

const DIGEST = 'a'.repeat(64);

describe('parseDigestReference', () => {
  it('returns null for a tag reference', () => {
    expect(parseDigestReference('trainer:1.4')).toBeNull();
  });

  it('reads a bare digest reference and a host/namespace one', () => {
    expect(parseDigestReference(`trainer@sha256:${DIGEST}`)).toEqual({
      digest: `sha256:${DIGEST}`,
      host: undefined,
      namespace: undefined,
      repository: 'trainer'
    });
    expect(
      parseDigestReference(`registry.example.com/team/trainer@sha256:${DIGEST}`)
    ).toEqual({
      digest: `sha256:${DIGEST}`,
      host: 'registry.example.com',
      namespace: 'team',
      repository: 'trainer'
    });
  });

  it('refuses something that looks like a digest but is not one', () => {
    expect(() => parseDigestReference('trainer@sha256:nothex')).toThrow(
      /is not a digest reference/
    );
  });
});

function registryClient(
  overrides: Partial<TirRegistryClient> = {}
): TirRegistryClient {
  return {
    getRegistry: vi.fn(() =>
      Promise.resolve({
        id: 9,
        location: 'Delhi',
        namespace: 'team',
        registry_endpoint: 'https://registry.example.com',
        username: 'owner'
      })
    ),
    listArtifacts: vi.fn(() =>
      Promise.resolve([
        {
          digest: `sha256:${DIGEST}`,
          push_time: '2026-12-01T10:00:00Z',
          size: 12,
          tags: [{ name: 'latest', push_time: '2026-12-02T10:00:00Z' }]
        }
      ])
    ),
    listImageApps: vi.fn(() =>
      Promise.resolve([
        { id: 5, is_ssh_required: true, name: 'base_os' },
        { id: 6, is_ssh_required: false, name: 'jupyter_labs' }
      ])
    ),
    ...overrides
  } as unknown as TirRegistryClient;
}

describe('buildImageRef', () => {
  it('pins a tag to its digest for the base OS app', async () => {
    const result = await buildImageRef(
      registryClient(),
      9,
      'team/app:latest',
      false
    );
    expect(result).toEqual({
      ref: {
        app_id: 5,
        e2e_registry_image_url: `registry.example.com/team/app@sha256:${DIGEST}`,
        registry_namespace_id: 9
      },
      sshRequired: true
    });
  });

  it('uses the JupyterLab app when asked', async () => {
    const result = await buildImageRef(registryClient(), 9, 'app:latest', true);
    expect(result.ref.app_id).toBe(6);
    expect(result.sshRequired).toBe(false);
  });

  it('resolves a digest in the repository and accepts this registry host', async () => {
    const result = await buildImageRef(
      registryClient(),
      9,
      `registry.example.com/team/app@sha256:${DIGEST}`,
      false
    );
    expect(result.ref.e2e_registry_image_url).toContain(
      'registry.example.com/team/app@'
    );
  });

  it('refuses a digest from a different registry', async () => {
    await expect(
      buildImageRef(
        registryClient(),
        9,
        `other.example.com/team/app@sha256:${DIGEST}`,
        false
      )
    ).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('refuses an image with no tag and a tag that is missing', async () => {
    await expect(
      buildImageRef(registryClient(), 9, 'app', false)
    ).rejects.toMatchObject({ code: 'USAGE' });
    await expect(
      buildImageRef(registryClient(), 9, 'app:nope', false)
    ).rejects.toMatchObject({ code: 'TIR_NOT_FOUND' });
  });

  it('refuses when the image app is not listed', async () => {
    await expect(
      buildImageRef(
        registryClient({ listImageApps: vi.fn(() => Promise.resolve([])) }),
        9,
        'app:latest',
        false
      )
    ).rejects.toMatchObject({ code: 'TIR_REGISTRY_IMAGE_APP_MISSING' });
  });
});
