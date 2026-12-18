import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AppError } from '../../../src/core/errors.js';
import {
  downloadFromUrl,
  expectObjectGone,
  readUploadFile,
  formatBytes,
  localFileName,
  resolveDownloadPath,
  uploadObjectName,
  uploadToUrl
} from '../../../src/tir/transfer.js';
import { startTestHttpServer } from '../../helpers/http-server.js';

// A port nothing listens on (fetch refuses some low ports outright).
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return typeof address === 'object' && address !== null ? address.port : 0;
}

async function tempDir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'e2ectl-transfer-'));
}

describe('object names', () => {
  it('puts an upload under the folder the console way', () => {
    expect(uploadObjectName('/tmp/a.csv', undefined)).toBe('a.csv');
    expect(uploadObjectName('/tmp/a.csv', '/')).toBe('a.csv');
    expect(uploadObjectName('/tmp/a.csv', '/logs/2026//')).toBe(
      'logs/2026/a.csv'
    );
  });

  it('formats sizes', () => {
    expect(formatBytes(5)).toBe('5 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3.0 GB');
    expect(formatBytes(5 * 1024 ** 4)).toBe('5120.0 GB');
  });
});

describe('expectObjectGone', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits out a listing that trails the delete', async () => {
    vi.useFakeTimers();
    const isListed = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const check = expectObjectGone(isListed, 'a.bin', 'list');
    await vi.advanceTimersByTimeAsync(1000);
    await expect(check).resolves.toBeUndefined();
    expect(isListed).toHaveBeenCalledTimes(2);
  });

  it('exits 1, not the retry 5, when the check itself fails', async () => {
    await expect(
      expectObjectGone(
        () => Promise.reject(new AppError('down', { code: 'X', exitCode: 5 })),
        'a.bin',
        'list'
      )
    ).rejects.toMatchObject({
      code: 'WAIT_CHECK_FAILED',
      details: ['Reason: down'],
      exitCode: 1
    });
  });

  it('fails when the name stays listed', async () => {
    vi.useFakeTimers();
    const isListed = vi.fn(() => Promise.resolve(true));
    const check = expectObjectGone(isListed, 'a.bin', 'list');
    const caught = check.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await caught).toMatchObject({
      code: 'TIR_OBJECT_NOT_DELETED',
      exitCode: 1
    });
    expect(isListed).toHaveBeenCalledTimes(3);
  });
});

describe('readUploadFile', () => {
  // root can read every file, so there is nothing to refuse.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'refuses a file it may not read before anything is sent',
    async () => {
      const path = join(await tempDir(), 'a.bin');
      await writeFile(path, 'x', { mode: 0o000 });
      await expect(readUploadFile(path, 'hint')).rejects.toMatchObject({
        code: 'USAGE',
        message: `Cannot read --file ${path}.`
      });
    }
  );
});

describe('localFileName', () => {
  it.each([
    ['logs/run.txt', 'run.txt'],
    ['x\\..\\..\\evil.bat', 'evil.bat'],
    ['x/..\\..\\evil.bat', 'evil.bat'],
    ['C:\\Users\\a\\Startup\\a.bat', 'a.bat'],
    ['C:evil.bat', 'evil.bat'],
    ['a/..', undefined],
    ['a\\.. ', undefined],
    ['a/.', undefined],
    ['run.txt:hidden', undefined],
    ['a.bat ', undefined],
    ['a.bat.', undefined],
    ['NUL', undefined],
    ['logs/con.txt', undefined],
    ['CONIN$', undefined],
    ['conout$.txt', undefined],
    ['COM1', undefined],
    ['LPT9.log', undefined],
    ['lpt0', 'lpt0'],
    ['com0', 'com0'],
    ['console.txt', 'console.txt']
  ])('keeps %j inside the folder on Windows', (key, name) => {
    expect(localFileName(key, true)).toBe(name);
  });

  it.each([
    ['logs/10:30.txt', '10:30.txt'],
    ['a\\b.txt', 'a\\b.txt'],
    ['../../evil.sh', 'evil.sh'],
    ['a/..', undefined],
    ['a/.', undefined]
  ])('reads %j as macOS and Linux do', (key, name) => {
    expect(localFileName(key, false)).toBe(name);
  });
});

describe('resolveDownloadPath', () => {
  it('needs a file path for a name that cannot be used here', async () => {
    const dir = await tempDir();
    await expect(resolveDownloadPath('a/..', dir, true)).rejects.toMatchObject({
      code: 'USAGE',
      suggestion: 'Pass --destination with a file path.'
    });
    const target = join(dir, 'out.txt');
    expect(await resolveDownloadPath('a/..', target, false)).toBe(target);
  });

  it('uses the object name here by default', async () => {
    const path = await resolveDownloadPath(
      'logs/zz-e2ectl-none.txt',
      undefined,
      false
    );
    expect(path).toBe(join(process.cwd(), 'zz-e2ectl-none.txt'));
  });

  it('refuses a folder in the way, even with force', async () => {
    const dir = await tempDir();
    await (await import('node:fs/promises')).mkdir(join(dir, 'a.txt'));
    await expect(resolveDownloadPath('a.txt', dir, true)).rejects.toMatchObject(
      {
        code: 'TIR_FILE_EXISTS',
        suggestion: 'Pass --destination with a file path.'
      }
    );
  });
});

describe('downloadFromUrl', () => {
  it('shows megabytes when the size is unknown', async () => {
    // A chunked reply has no Content-Length.
    const server = createServer((_request, response) => {
      response.write(Buffer.alloc(1024 ** 2 + 10));
      response.end();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const port =
      typeof address === 'object' && address !== null ? address.port : 0;
    const dir = await tempDir();
    const shown: string[] = [];
    try {
      const size = await downloadFromUrl(
        `http://127.0.0.1:${port}/x`,
        join(dir, 'x.bin'),
        'x.bin',
        (text) => shown.push(text)
      );
      expect(size).toBe(1024 ** 2 + 10);
    } finally {
      server.close();
    }
    expect(shown.at(-2)).toBe('\rDownloading x.bin: 1.0 MB');
    expect(shown.at(-1)).toBe('\n');
  });

  it('says a dropped download may be retried, with no partial file', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Length': '100' });
      response.write('only part');
      response.destroy();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const port =
      typeof address === 'object' && address !== null ? address.port : 0;
    const dir = await tempDir();
    try {
      await expect(
        downloadFromUrl(
          `http://127.0.0.1:${port}/x?sig=SIGNED`,
          join(dir, 'x.bin'),
          'x.bin',
          undefined
        )
      ).rejects.toMatchObject({ code: 'API_NETWORK_ERROR', exitCode: 5 });
    } finally {
      server.close();
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('names the dropped connection when the body stops after the headers', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Length': '100' });
      response.write('only part', () => {
        setTimeout(() => response.destroy(), 20);
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const port =
      typeof address === 'object' && address !== null ? address.port : 0;
    const dir = await tempDir();
    try {
      const error = (await downloadFromUrl(
        `http://127.0.0.1:${port}/x?sig=SIGNED`,
        join(dir, 'x.bin'),
        'x.bin',
        undefined
      ).catch((caught: unknown) => caught)) as {
        code: string;
        details: string[];
      };
      expect(error.code).toBe('API_NETWORK_ERROR');
      expect(error.details.join(' ')).not.toContain('SIGNED');
    } finally {
      server.close();
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('gives a generic reason when the failure carries no code', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('socket gone')));
    try {
      const error = (await downloadFromUrl(
        'http://127.0.0.1:9/x?sig=SIGNED',
        join(await tempDir(), 'x.bin'),
        'x.bin',
        undefined
      ).catch((caught: unknown) => caught)) as { details: string[] };
      expect(error).toMatchObject({ code: 'API_NETWORK_ERROR' });
      expect(error.details).toEqual(['Reason: connection failed']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the file it would replace when the download drops', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Length': '100' });
      response.write('only part');
      response.destroy();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const port =
      typeof address === 'object' && address !== null ? address.port : 0;
    const dir = await tempDir();
    const target = join(dir, 'x.bin');
    await writeFile(target, 'old');
    try {
      await expect(
        downloadFromUrl(
          `http://127.0.0.1:${port}/x`,
          await resolveDownloadPath('x.bin', target, true),
          'x.bin',
          undefined
        )
      ).rejects.toMatchObject({ code: 'API_NETWORK_ERROR' });
    } finally {
      server.close();
    }
    expect(await readFile(target, 'utf8')).toBe('old');
    expect(await readdir(dir)).toEqual(['x.bin']);
  });

  it('says so when nothing answers', async () => {
    const error = (await downloadFromUrl(
      `http://127.0.0.1:${await closedPort()}/x?sig=SIGNED`,
      join(await tempDir(), 'x.bin'),
      'x.bin',
      undefined
    ).catch((caught: unknown) => caught)) as { details: string[] };
    expect(error).toMatchObject({ code: 'API_NETWORK_ERROR' });
    expect(error.details).toEqual(['Reason: ECONNREFUSED']);
  });

  it('says it cannot write into a missing folder', async () => {
    const server = await startTestHttpServer({
      'GET /x': () => ({ body: 'data', status: 200 })
    });
    try {
      await expect(
        downloadFromUrl(
          `${server.baseUrl}/x`,
          join(await tempDir(), 'missing', 'x.bin'),
          'x',
          undefined
        )
      ).rejects.toMatchObject({ code: 'USAGE', exitCode: 2 });
    } finally {
      await server.close();
    }
  });

  it('exits 1 on a storage 5xx for an upload, which is a change', async () => {
    const server = await startTestHttpServer({
      'PUT /x': () => ({ body: 'busy', status: 503 })
    });
    const path = join(await tempDir(), 'x');
    await writeFile(path, 'data');
    try {
      await expect(
        uploadToUrl(`${server.baseUrl}/x`, { path, size: 4 }, 'x', undefined)
      ).rejects.toMatchObject({ code: 'TIR_TRANSFER_FAILED', exitCode: 1 });
    } finally {
      await server.close();
    }
  });

  it('treats a storage 5xx on a download as retryable', async () => {
    const server = await startTestHttpServer({
      'GET /x': () => ({ body: 'busy', status: 503 })
    });
    try {
      await expect(
        downloadFromUrl(
          `${server.baseUrl}/x`,
          join(await tempDir(), 'x'),
          'x',
          undefined
        )
      ).rejects.toMatchObject({ code: 'TIR_TRANSFER_FAILED', exitCode: 5 });
    } finally {
      await server.close();
    }
  });
});

describe('uploadToUrl', () => {
  it('draws progress only when asked', async () => {
    const server = await startTestHttpServer({
      'PUT /x': () => ({ body: '', status: 200 })
    });
    const dir = await tempDir();
    const path = join(dir, 'x.txt');
    await writeFile(path, 'abc');
    try {
      await uploadToUrl(
        `${server.baseUrl}/x`,
        { path, size: 3 },
        'x.txt',
        undefined
      );
    } finally {
      await server.close();
    }
    expect(server.requests[0]?.body).toBe('abc');
  });

  it('shows bytes, not a percent, for an empty file', async () => {
    const server = await startTestHttpServer({
      'PUT /x': () => ({ body: '', status: 200 })
    });
    const path = join(await tempDir(), 'empty.txt');
    await writeFile(path, '');
    const shown: string[] = [];
    try {
      await uploadToUrl(
        `${server.baseUrl}/x`,
        { path, size: 0 },
        'empty.txt',
        (text) => shown.push(text)
      );
    } finally {
      await server.close();
    }
    expect(shown).toEqual(['\rUploading empty.txt: 0 B', '\n']);
  });
});
