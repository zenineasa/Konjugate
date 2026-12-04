// Copyright © 2026 Zenin Easa Panthakkalakath

// web.konjugate.com/release.json (scripts/webReleaseJson.mjs): which installers it names, and when a release may replace it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVersion, releaseJson, shouldDeploy } from '../scripts/webReleaseJson.mjs';

test('parseVersion takes plain vX.Y.Z tags only', () => {
    assert.deepEqual(parseVersion('v2.10.3'), [2, 10, 3]);
    assert.deepEqual(parseVersion('2.0.0'), [2, 0, 0]);
    assert.equal(parseVersion('v2.1.0-rc1'), null);
    assert.equal(parseVersion(undefined), null);
});

test('shouldDeploy moves the site forward or to the same release, never back', () => {
    assert.equal(shouldDeploy('v2.0.0', null), true);
    assert.equal(shouldDeploy('v2.0.1', '2.0.0'), true);
    assert.equal(shouldDeploy('v2.10.0', '2.9.9'), true);
    assert.equal(shouldDeploy('v2.0.0', '2.0.0'), true);
    assert.equal(shouldDeploy('v2.0.1', '2.1.0'), false);
    assert.equal(shouldDeploy('v1.9.9', '2.0.0'), false);
    assert.equal(shouldDeploy('v2.1.0-rc1', '2.0.0'), false);
});

test('releaseJson names only the installers, with their download addresses', () => {
    const url = (name) => `https://github.com/zenineasa/Konjugate/releases/download/v2.0.0/${name}`;
    const assets = ['Konjugate-2.0.0-x64-setup.exe', 'Konjugate-2.0.0-arm64.dmg', 'Konjugate-2.0.0-x86_64.AppImage', 'konjugate_2.0.0_amd64.deb', 'konjugate_2.0.0_amd64.snap', 'latest.yml']
        .map((name) => ({ name, browser_download_url: url(name) }));
    const data = releaseJson({ tag: 'v2.0.0', repository: 'zenineasa/Konjugate', assets });
    assert.equal(data.version, '2.0.0');
    assert.equal(data.releaseUrl, 'https://github.com/zenineasa/Konjugate/releases/tag/v2.0.0');
    assert.deepEqual(data.assets.map((asset) => asset.name), ['Konjugate-2.0.0-x64-setup.exe', 'Konjugate-2.0.0-arm64.dmg', 'Konjugate-2.0.0-x86_64.AppImage', 'konjugate_2.0.0_amd64.deb']);
    assert.equal(data.assets[0].url, url('Konjugate-2.0.0-x64-setup.exe'));
});

test('releaseJson refuses a release without installers', () => {
    assert.throws(() => releaseJson({ tag: 'v2.0.0', repository: 'zenineasa/Konjugate', assets: [{ name: 'latest.yml', browser_download_url: 'x' }] }), /no installers/);
});
