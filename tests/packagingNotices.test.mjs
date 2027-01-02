// Copyright © 2026-2027 Zenin Easa Panthakkalakath

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { zipSync } from 'fflate';
import { createPackageOptions } from '../scripts/packageElectron.mjs';

const rootDirectory = join(import.meta.dirname, '..');

test('tracked METIS notices contain the required attribution and Apache license', async () => {
    const notice = await readFile(join(rootDirectory, 'ThirdPartyNotices.md'), 'utf8');
    const metisNotice = await readFile(join(rootDirectory, 'thirdPartyLicenses', 'metis.txt'), 'utf8');
    const apacheLicense = await readFile(join(rootDirectory, 'thirdPartyLicenses', 'apache2.txt'), 'utf8');

    assert.match(notice, /METIS 5\.1\.0/);
    assert.match(metisNotice, /Regents of the University of Minnesota/);
    assert.match(apacheLicense, /Apache License/);
    assert.match(apacheLicense, /Version 2\.0, January 2004/);
    assert.match(apacheLicense, /4\. Redistribution\./);
    assert.match(apacheLicense, /END OF TERMS AND CONDITIONS/);
    assert.match(apacheLicense, /APPENDIX: How to apply the Apache License/);
});

test('every Electron package target packages and verifies third-party notices', async () => {
    const makefile = await readFile(join(rootDirectory, 'Makefile'), 'utf8');

    for (const target of ['packageMacos', 'packageWindows', 'packageLinux']) {
        const start = makefile.indexOf(`${target}:`);
        assert.notEqual(start, -1, `${target} must exist`);
        const nextTarget = makefile.indexOf('\n\n', start);
        const recipe = makefile.slice(start, nextTarget === -1 ? undefined : nextTarget);
        assert.match(recipe, /packageElectron\.mjs/);
        assert.match(recipe, /verifyPackagingNotices\.mjs/);
    }
});

test('the engine on its own and the pip package verify their notices', async () => {
    const makefile = await readFile(join(rootDirectory, 'Makefile'), 'utf8');
    for (const [target, verified] of [['engineArchive', /verifyPackagingNotices\.mjs --engine-archive/], ['engineWheel', /verifyPackagingNotices\.mjs --wheel/]]) {
        const start = makefile.indexOf(`\n${target}:`);
        assert.notEqual(start, -1, `${target} must exist`);
        const nextTarget = makefile.indexOf('\n\n', start + 1);
        assert.match(makefile.slice(start, nextTarget === -1 ? undefined : nextTarget), verified);
    }
});

test('a wheel whose file names leave its folder is refused before anything is written', () => {
    const folder = mkdtempSync(join(tmpdir(), 'konjugateWheelSlip-'));
    try {
        const escaped = `konjugateWheelEscaped-${process.pid}.txt`;
        for (const name of [`../../../../../../../../${join(tmpdir(), escaped).replace(/^\/+/, '')}`, 'konjugate\\..\\..\\x', 'C:x']) {
            const wheel = join(folder, 'konjugate-1.0.0-py3-none-any.whl');
            writeFileSync(wheel, zipSync({ [name]: new TextEncoder().encode('outside') }));
            const verified = spawnSync(process.execPath, [join(rootDirectory, 'scripts', 'verifyPackagingNotices.mjs'), '--wheel', wheel], { encoding: 'utf8' });
            assert.notEqual(verified.status, 0);
            assert.match(verified.stderr, /not a path inside it/);
        }
        assert.equal(existsSync(join(tmpdir(), escaped)), false);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});

test('packageElectron.mjs bundles third-party notices and the packaged engine as extra resources', () => {
    const { extraResource } = createPackageOptions({
        platform: 'darwin', arch: 'arm64', appVersion: '1.0.0', icon: 'icon.icns', name: 'Konjugate', appBundleId: 'com.konjugate.app'
    });
    assert.ok(extraResource.includes('out/packageResources/engine'));
    assert.ok(extraResource.includes('ThirdPartyNotices.md'));
    assert.ok(extraResource.includes('thirdPartyLicenses'));
});

test('packaging verifies the installed engine and its effective METIS runtime', async () => {
    const verifier = await readFile(join(rootDirectory, 'scripts', 'verifyPackagingNotices.mjs'), 'utf8');
    assert.match(verifier, /\['capabilities'\]/);
    assert.match(verifier, /capabilities\.metis\?\.available !== true/);
    assert.match(verifier, /packaged METIS notice is incomplete/);
});
