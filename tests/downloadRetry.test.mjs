// Copyright © 2026 Zenin Easa Panthakkalakath

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { downloadRetryPauses, fetchWithRetries } from '../scripts/downloadRetry.mjs';
import { createPackageOptions, electronDownloader } from '../scripts/packageElectron.mjs';

// A server answering, in turn, with each of `answers`: a number is that status, 'cut' a body that ends early, anything else the body.
async function startServer(t, answers) {
    const requests = [];
    const server = createServer((request, response) => {
        requests.push(request);
        const answer = answers.shift();
        if (typeof answer === 'number') response.writeHead(answer).end();
        else if (answer === 'cut') {
            response.writeHead(200, { 'content-length': 1000 });
            response.write('half of it', () => response.destroy());
        } else response.end(answer);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
    }));
    t.mock.method(console, 'warn', () => {});
    return { url: `http://127.0.0.1:${server.address().port}/file`, requests };
}

test('a 503, a 429 and a body cut short are fetched again until the whole file arrives', async (t) => {
    const { url, requests } = await startServer(t, [503, 429, 'cut', 'all of it']);
    const pauses = [];
    const bytes = await fetchWithRetries(url, { headers: { 'x-test': 'kept' }, pause: async (milliseconds) => pauses.push(milliseconds) });
    assert.equal(bytes.toString(), 'all of it');
    assert.deepEqual(pauses, downloadRetryPauses);
    assert.ok(requests.every((request) => request.headers['x-test'] === 'kept'));
});

test('a connection that fails is tried again, and its own error is the one given in the end', async (t) => {
    t.mock.method(console, 'warn', () => {});
    let calls = 0;
    const failing = async () => {
        calls += 1;
        throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) });
    };
    await assert.rejects(fetchWithRetries('https://example.org', { fetch: failing, pause: async () => {} }), /fetch failed/);
    assert.equal(calls, downloadRetryPauses.length + 1);
});

test('a status that will not change is not tried again', async (t) => {
    const { url, requests } = await startServer(t, [404]);
    await assert.rejects(fetchWithRetries(url, { what: 'the installer', pause: async () => assert.fail('It was tried again.') }), /Could not download the installer: 404/);
    assert.equal(requests.length, 1);
});

test('Electron is downloaded through the retrying downloader, which starts a file cut short again', async (t) => {
    const { url } = await startServer(t, ['cut', 'electron']);
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-electron-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const target = join(directory, 'new', 'electron.zip');
    await electronDownloader.download(url, target, { pause: async () => {} });
    assert.equal(await readFile(target, 'utf8'), 'electron');
    const options = createPackageOptions({ platform: 'linux', arch: 'x64', appVersion: '1.0.0', icon: 'icon.png', name: 'Konjugate' });
    assert.equal(options.download.downloader, electronDownloader);
});

test('the command for workflow steps passes the arguments on, and wants a command', async () => {
    const run = promisify(execFile);
    const script = join(import.meta.dirname, '..', 'scripts', 'runWithRetries.mjs');
    const { stdout } = await run(process.execPath, [script, process.execPath, '-e', 'console.log(process.argv[1])', 'two words']);
    assert.equal(stdout.trim(), 'two words');
    await assert.rejects(run(process.execPath, [script]), { code: 2 });
    await assert.rejects(run(process.execPath, [script, 'konjugate-no-such-command']), { code: 1 });
});
