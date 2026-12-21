/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    checkIntervalMs,
    fetchLatestRelease,
    hasInstallerFor,
    homebrewCaskroomCandidates,
    installSource,
    isAptInstall,
    isCheckDue,
    isHomebrewCask,
    isNewerVersion,
    retryThrottleMs,
    shellQuote,
    shouldCheckForUpdates,
    shouldShowBadge,
    updateCommand
} from '../src/updateCheck.mjs';
import { t } from '../src/i18n.mjs';
import { allReleasesUrl, describeCheckedAt as describeCheckedAtSaying, describeUpdateStatus as describeUpdateStatusSaying } from '../src/updatePanel.mjs';

// The Welcome window hands in its own t(); in English here.
const describeUpdateStatus = (status) => describeUpdateStatusSaying(status, t);
const describeCheckedAt = (checkedAt, now) => describeCheckedAtSaying(checkedAt, now, t);

function release(tag, assetNames, url = `https://github.com/zenineasa/Konjugate/releases/tag/${tag}`) {
    return { tag_name: tag, html_url: url, assets: assetNames.map((name) => ({ name })) };
}
function fakeFetch(body, { ok = true, status = 200 } = {}) {
    const calls = [];
    const fetchImpl = async (url, options) => {
        calls.push({ url, options });
        return { ok, status, json: async () => body };
    };
    return Object.assign(fetchImpl, { calls });
}
const allPlatforms = ['Konjugate-1.2.0-arm64.dmg', 'Konjugate-1.2.0-x64-setup.exe', 'Konjugate-1.2.0-x86_64.AppImage', 'Konjugate-1.2.0-x86_64.AppImage.zsync'];

// ---- The request

test('the check asks GitHub\'s latest-release endpoint and never anything else', async () => {
    const fetchImpl = fakeFetch(release('v1.2.0', allPlatforms));
    await fetchLatestRelease({ fetchImpl });
    assert.equal(fetchImpl.calls.length, 1);
    assert.equal(fetchImpl.calls[0].url, 'https://api.github.com/repos/zenineasa/Konjugate/releases/latest');
    assert.match(fetchImpl.calls[0].options.headers.Accept, /github/);
    assert.ok(fetchImpl.calls[0].options.signal, 'the request has a timeout, so a hung connection cannot hold the check forever');
});

// ---- Where this copy was installed from
//
// Every installSource call below passes `homebrew` explicitly: its default looks at the real
// machine's Homebrew, and a test must not depend on whether the developer running it has the cask.

const nothingElse = { windowsStore: undefined, macAppStore: undefined, snap: undefined, flatpak: false, appImagePath: undefined, homebrew: false, apt: false };

test('installSource: Microsoft Store builds are recognised, and only on Windows', () => {
    assert.equal(installSource({ ...nothingElse, platform: 'win32', windowsStore: true }), 'store');
    assert.equal(installSource({ ...nothingElse, platform: 'win32', windowsStore: false }), 'other');
    assert.equal(installSource({ ...nothingElse, platform: 'win32' }), 'other');
    // The flag means nothing off Windows.
    assert.equal(installSource({ ...nothingElse, platform: 'darwin', windowsStore: true }), 'other');
    assert.equal(installSource({ ...nothingElse, platform: 'linux', windowsStore: true }), 'other');
});

test('installSource: an AppImage is recognised by the path the runtime sets, and only on Linux', () => {
    assert.equal(installSource({ ...nothingElse, platform: 'linux', appImagePath: '/home/me/Konjugate-1.2.0-x86_64.AppImage' }), 'appimage');
    assert.equal(installSource({ ...nothingElse, platform: 'linux', appImagePath: '' }), 'other');
    assert.equal(installSource({ ...nothingElse, platform: 'linux' }), 'other');
    assert.equal(installSource({ ...nothingElse, platform: 'darwin', appImagePath: '/x.AppImage' }), 'other');
    assert.equal(installSource({ ...nothingElse, platform: 'win32', appImagePath: '/x.AppImage' }), 'other');
});

test('installSource: a Homebrew cask is recognised on macOS and Linux, and wins over the AppImage it also is', () => {
    assert.equal(installSource({ ...nothingElse, platform: 'darwin', homebrew: true }), 'homebrew');
    assert.equal(installSource({ ...nothingElse, platform: 'linux', homebrew: true }), 'homebrew');
    // A Linux cask install runs as an AppImage too, but `brew upgrade` is the right way to update it.
    assert.equal(installSource({ ...nothingElse, platform: 'linux', homebrew: true, appImagePath: '/home/linuxbrew/.linuxbrew/Caskroom/konjugate/1.2.0/K.AppImage' }), 'homebrew');
    assert.equal(installSource({ ...nothingElse, platform: 'win32', homebrew: true }), 'other');
});

test('installSource: a Store build wins over everything else that might be set', () => {
    assert.equal(installSource({ platform: 'win32', windowsStore: true, appImagePath: '/x.AppImage', homebrew: true }), 'store');
});

// A store, snapd or Flatpak updates its copy itself (docs/updates.md): each is recognised where it can be, before anything else.
test('installSource: the Mac App Store, a snap and a Flatpak are recognised, each only on its own platform, before Homebrew, an AppImage or apt', () => {
    assert.equal(installSource({ ...nothingElse, platform: 'darwin', macAppStore: true }), 'macAppStore');
    assert.equal(installSource({ ...nothingElse, platform: 'darwin', macAppStore: true, homebrew: true }), 'macAppStore');
    assert.equal(installSource({ ...nothingElse, platform: 'win32', macAppStore: true }), 'other');
    assert.equal(installSource({ ...nothingElse, platform: 'linux', snap: '/snap/konjugate/42' }), 'snap');
    assert.equal(installSource({ ...nothingElse, platform: 'linux', snap: '/snap/konjugate/42', homebrew: true, apt: true }), 'snap');
    assert.equal(installSource({ ...nothingElse, platform: 'linux', snap: '' }), 'other');
    assert.equal(installSource({ ...nothingElse, platform: 'darwin', snap: '/snap/konjugate/42' }), 'other');
    assert.equal(installSource({ ...nothingElse, platform: 'linux', flatpak: true }), 'flatpak');
    assert.equal(installSource({ ...nothingElse, platform: 'linux', flatpak: true, appImagePath: '/x.AppImage' }), 'flatpak');
    assert.equal(installSource({ ...nothingElse, platform: 'win32', flatpak: true }), 'other');
});

test('installSource: an install from Konjugate\'s apt repository is recognised on Linux, after an AppImage', () => {
    assert.equal(installSource({ ...nothingElse, platform: 'linux', apt: true }), 'apt');
    assert.equal(installSource({ ...nothingElse, platform: 'linux', apt: true, appImagePath: '/x.AppImage' }), 'appimage');
    assert.equal(installSource({ ...nothingElse, platform: 'darwin', apt: true }), 'other');
});

test('an apt install is the .deb\'s app with the repository added: a .deb downloaded by hand has nothing for apt to update from', () => {
    const exists = (files) => (path) => files.includes(path);
    const execPath = '/usr/lib/konjugate/konjugate';
    assert.equal(isAptInstall({ platform: 'linux', execPath, exists: exists(['/etc/apt/sources.list.d/konjugate.sources']) }), true);
    assert.equal(isAptInstall({ platform: 'linux', execPath, exists: exists([]) }), false, 'a .deb downloaded by hand');
    assert.equal(isAptInstall({ platform: 'linux', execPath: '/snap/konjugate/42/usr/lib/konjugate/konjugate', exists: exists(['/etc/apt/sources.list.d/konjugate.sources']) }), false, 'a snap carries the same folder under /snap');
    assert.equal(isAptInstall({ platform: 'linux', execPath: '/usr/lib/konjugate-other/konjugate', exists: exists(['/etc/apt/sources.list.d/konjugate.sources']) }), false);
    assert.equal(isAptInstall({ platform: 'darwin', execPath, exists: exists(['/etc/apt/sources.list.d/konjugate.sources']) }), false);
    assert.equal(isAptInstall({ platform: 'linux', execPath, exists: () => { throw new Error('EACCES'); } }), false, 'never throws');
});

test('installSource reads the real process by default and never throws', () => {
    assert.ok(['store', 'macAppStore', 'snap', 'flatpak', 'homebrew', 'appimage', 'apt', 'other'].includes(installSource()));
});

test('only installs a store updates skip the update check', () => {
    for (const source of ['store', 'macAppStore', 'snap', 'flatpak']) assert.equal(shouldCheckForUpdates(source), false, source);
    for (const source of ['homebrew', 'appimage', 'apt', 'other']) assert.equal(shouldCheckForUpdates(source), true, source);
});

test('an apt install is given the repository\'s upgrade of this one package', () => {
    assert.equal(updateCommand('apt'), 'sudo apt update && sudo apt install --only-upgrade konjugate');
});

// ---- Finding Homebrew's cask folder

test('the Caskroom locations checked are the standard ones for each platform, plus HOMEBREW_PREFIX when set', () => {
    assert.deepEqual(homebrewCaskroomCandidates({ platform: 'darwin', home: '/Users/me', env: {} }),
        ['/opt/homebrew/Caskroom/konjugate', '/usr/local/Caskroom/konjugate']);
    assert.deepEqual(homebrewCaskroomCandidates({ platform: 'linux', home: '/home/me', env: {} }),
        ['/home/linuxbrew/.linuxbrew/Caskroom/konjugate', '/home/me/.linuxbrew/Caskroom/konjugate']);
    assert.deepEqual(homebrewCaskroomCandidates({ platform: 'win32', home: 'C:\\Users\\me', env: {} }), []);
    assert.deepEqual(homebrewCaskroomCandidates({ platform: 'darwin', home: '/Users/me', env: { HOMEBREW_PREFIX: '/custom/brew' } })[0], '/custom/brew/Caskroom/konjugate');
});

// A file system with a Caskroom in it, for isHomebrewCask: `links` are entries that point elsewhere (Homebrew's link to the app it moved).
function caskroomFileSystem({ caskroom = '/opt/homebrew/Caskroom/konjugate', versions = { '1.1.9': ['Konjugate.app'] }, links = {} } = {}) {
    const folders = { [caskroom]: ['.metadata', ...Object.keys(versions)] };
    for (const [version, entries] of Object.entries(versions)) folders[`${caskroom}/${version}`] = entries;
    return {
        exists: (path) => path === caskroom,
        list: (path) => { if (!folders[path]) throw new Error('ENOENT'); return folders[path]; },
        resolve: (path) => links[path] ?? path
    };
}

test('isHomebrewCask is true only when Homebrew\'s entry for the cask is the copy that is running', () => {
    const macCask = caskroomFileSystem({ links: { '/opt/homebrew/Caskroom/konjugate/1.1.9/Konjugate.app': '/Applications/Konjugate.app' } });
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: '/Applications/Konjugate.app', ...macCask }), true);
    // A DMG copy run from elsewhere, beside a cask's (or after the cask's app was replaced): not Homebrew's.
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: '/Users/me/Applications/Konjugate.app', ...macCask }), false);
    // A Caskroom left behind when the app it linked to was replaced by a DMG's: the link points nowhere now.
    const stale = caskroomFileSystem({ links: { '/opt/homebrew/Caskroom/konjugate/1.1.9/Konjugate.app': '/Applications/Konjugate-gone.app' } });
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: '/Applications/Konjugate.app', ...stale }), false);
    // A DMG's app put where a cask's was, the cask's old entry still pointing at it (a 1.1.9 cask, 3.0.5 running): not Homebrew's,
    // and it updates itself. The cask's entry for the running version is.
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: '/Applications/Konjugate.app', version: '3.0.5', ...macCask }), false);
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: '/Applications/Konjugate.app', version: '1.1.9', ...macCask }), true);
    const upgraded = caskroomFileSystem({ versions: { '3.0.5': ['Konjugate.app'] }, links: { '/opt/homebrew/Caskroom/konjugate/3.0.5/Konjugate.app': '/Applications/Konjugate.app' } });
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: '/Applications/Konjugate.app', version: '3.0.5', ...upgraded }), true);
    // On Linux the cask's AppImage is inside the Caskroom.
    const linuxCask = caskroomFileSystem({ caskroom: '/home/linuxbrew/.linuxbrew/Caskroom/konjugate', versions: { '3.0.3': ['Konjugate-3.0.3-x86_64.AppImage'] } });
    assert.equal(isHomebrewCask({ platform: 'linux', home: '/home/me', env: {}, appPath: '/home/linuxbrew/.linuxbrew/Caskroom/konjugate/3.0.3/Konjugate-3.0.3-x86_64.AppImage', ...linuxCask }), true);
    assert.equal(isHomebrewCask({ platform: 'linux', home: '/home/me', env: {}, appPath: '/home/me/Apps/Konjugate-3.0.3-x86_64.AppImage', ...linuxCask }), false);
    assert.equal(isHomebrewCask({ platform: 'linux', home: '/home/me', env: {}, appPath: '/home/linuxbrew/.linuxbrew/Caskroom/konjugate/3.0.3/Konjugate-3.0.3-x86_64.AppImage', version: '3.0.3', ...linuxCask }), true);
    assert.equal(isHomebrewCask({ platform: 'linux', home: '/home/me', env: {}, appPath: '/home/linuxbrew/.linuxbrew/Caskroom/konjugate/3.0.3/Konjugate-3.0.3-x86_64.AppImage', version: '3.0.4', ...linuxCask }), false);
    // No Caskroom, no running copy to compare, or a platform without casks: never.
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: '/Applications/Konjugate.app', exists: () => false }), false);
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: null, ...macCask }), false);
    assert.equal(isHomebrewCask({ platform: 'win32', appPath: 'C:\\Konjugate', exists: () => true }), false);
});

test('the running copy is the .app bundle on macOS and the AppImage on Linux', async () => {
    const { runningAppPath } = await import('../src/updateCheck.mjs');
    assert.equal(runningAppPath({ platform: 'darwin', execPath: '/Applications/Konjugate.app/Contents/MacOS/Konjugate' }), '/Applications/Konjugate.app');
    assert.equal(runningAppPath({ platform: 'darwin', execPath: '/usr/local/bin/node' }), null);
    assert.equal(runningAppPath({ platform: 'linux', appImagePath: '/home/me/K.AppImage' }), '/home/me/K.AppImage');
    assert.equal(runningAppPath({ platform: 'linux', appImagePath: undefined }), null);
});

test('isHomebrewCask treats a filesystem error as "not Homebrew" instead of failing the update check', () => {
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: '/Applications/Konjugate.app', exists: () => { throw new Error('EACCES'); } }), false);
    assert.equal(isHomebrewCask({ platform: 'darwin', home: '/Users/me', env: {}, appPath: '/Applications/Konjugate.app', resolve: () => { throw new Error('EACCES'); } }), false);
    assert.doesNotThrow(() => isHomebrewCask());
});

// ---- The command shown for each source

test('updateCommand: Homebrew gets brew upgrade, an AppImage gets its updater on its own path, everything else none', () => {
    assert.equal(updateCommand('homebrew'), 'brew upgrade --cask konjugate');
    assert.equal(updateCommand('appimage', { appImagePath: '/home/me/Konjugate-1.2.0-x86_64.AppImage' }), "appimageupdatetool '/home/me/Konjugate-1.2.0-x86_64.AppImage'");
    assert.equal(updateCommand('appimage', {}), null);
    assert.equal(updateCommand('appimage', { appImagePath: '' }), null);
    assert.equal(updateCommand('store'), null);
    assert.equal(updateCommand('other'), null);
});

test('shellQuote: a path always reaches a real shell as exactly one literal word', { skip: process.platform === 'win32' }, () => {
    const paths = ['/home/me/Konjugate.AppImage', '/home/me/My Apps/Konjugate.AppImage', "/home/me/it's here/K.AppImage", '/home/me/$HOME/K.AppImage',
        '/home/me/`id`/K.AppImage', '/home/me/a"b/K.AppImage', '/home/me/a\\b/K.AppImage', '/home/me/semi;colon && rm -rf x/K.AppImage', '/home/me/ünï/K.AppImage'];
    for (const path of paths) {
        const echoed = execFileSync('/bin/sh', ['-c', `printf '%s' ${shellQuote(path)}`], { encoding: 'utf8' });
        assert.equal(echoed, path, path);
    }
});

// ---- Reading the release

test('isNewerVersion compares number by number and refuses what it cannot read', () => {
    assert.equal(isNewerVersion('1.2.0', '1.1.8'), true);
    assert.equal(isNewerVersion('v1.2.0', '1.1.8'), true);
    assert.equal(isNewerVersion('1.10.0', '1.9.9'), true);
    assert.equal(isNewerVersion('1.9.9', '1.10.0'), false);
    assert.equal(isNewerVersion('1.1.8', '1.1.8'), false);
    assert.equal(isNewerVersion('1.1.7', '1.1.8'), false);
    for (const unreadable of [null, undefined, '', 'nightly', '1.2']) {
        assert.equal(isNewerVersion(unreadable, '1.1.8'), false, String(unreadable));
        assert.equal(isNewerVersion('1.2.0', unreadable), false, String(unreadable));
    }
});

test('fetchLatestRelease reports the version, page and asset names, and throws on a bad status', async () => {
    const fetchImpl = fakeFetch(release('v1.2.0', allPlatforms));
    assert.deepEqual(await fetchLatestRelease({ fetchImpl }), {
        version: '1.2.0', url: 'https://github.com/zenineasa/Konjugate/releases/tag/v1.2.0', assetNames: allPlatforms
    });
    assert.deepEqual(await fetchLatestRelease({ fetchImpl: fakeFetch({ html_url: 'x' }) }), { version: null, url: 'x', assetNames: [] });
    await assert.rejects(() => fetchLatestRelease({ fetchImpl: fakeFetch({}, { ok: false, status: 500 }) }), /500/);
});

test('hasInstallerFor wants this platform\'s installer, and the .zsync is not one', () => {
    const everything = { assetNames: allPlatforms };
    assert.equal(hasInstallerFor(everything, 'darwin'), true);
    assert.equal(hasInstallerFor(everything, 'win32'), true);
    assert.equal(hasInstallerFor(everything, 'linux'), true);
    assert.equal(hasInstallerFor({ assetNames: ['Konjugate-1.2.0-x86_64.AppImage.zsync'] }, 'linux'), false);
    assert.equal(hasInstallerFor({ assetNames: [] }, 'darwin'), false);
    assert.equal(hasInstallerFor(everything, 'freebsd'), false);
});

// ---- When to check

const hour = 60 * 60 * 1000;

test('a first check is always due', () => {
    assert.equal(isCheckDue({ now: 1_000_000 }), true);
    assert.equal(isCheckDue({ now: 1_000_000, lastSuccess: null, lastAttempt: null }), true);
});

test('a check is due once the last success is a day old, and not before', () => {
    const lastSuccess = 10 * hour;
    assert.equal(isCheckDue({ now: lastSuccess + 24 * hour - 1, lastSuccess, lastAttempt: lastSuccess }), false);
    assert.equal(isCheckDue({ now: lastSuccess + 24 * hour, lastSuccess, lastAttempt: lastSuccess }), true);
    assert.equal(isCheckDue({ now: lastSuccess + 100 * hour, lastSuccess, lastAttempt: lastSuccess }), true);
    assert.equal(checkIntervalMs, 24 * hour);
});

test('a failed check does not count as a success, but is not retried more than every fifteen minutes', () => {
    const lastSuccess = 0;
    const lastAttempt = 30 * hour; // a day and a half after the last success, an attempt that failed
    assert.equal(isCheckDue({ now: lastAttempt + retryThrottleMs - 1, lastSuccess, lastAttempt }), false);
    assert.equal(isCheckDue({ now: lastAttempt + retryThrottleMs, lastSuccess, lastAttempt }), true);
    // Never succeeded at all: still throttled after an attempt, due again once the throttle passes.
    assert.equal(isCheckDue({ now: 5 * 60 * 1000, lastSuccess: null, lastAttempt: 0 }), false);
    assert.equal(isCheckDue({ now: retryThrottleMs, lastSuccess: null, lastAttempt: 0 }), true);
    assert.equal(retryThrottleMs, 15 * 60 * 1000);
});

test('the throttle applies even to a recent success that is somehow overdue', () => {
    // Defensive: an attempt moments ago blocks a new one regardless of the success time.
    assert.equal(isCheckDue({ now: 100 * hour, lastSuccess: 0, lastAttempt: 100 * hour - 1000 }), false);
});

// ---- When the badge shows

test('the badge shows for a newer version that was not skipped, and a newer one than the skipped returns it', () => {
    const latest = { version: '1.2.0', url: 'u' };
    assert.equal(shouldShowBadge({ latest, running: '1.1.8', skipped: null }), true);
    assert.equal(shouldShowBadge({ latest, running: '1.1.8' }), true);
    assert.equal(shouldShowBadge({ latest, running: '1.1.8', skipped: '1.2.0' }), false);
    assert.equal(shouldShowBadge({ latest: { version: '1.2.1', url: 'u' }, running: '1.1.8', skipped: '1.2.0' }), true);
    assert.equal(shouldShowBadge({ latest, running: '1.1.8', skipped: '1.1.9' }), true, 'skipping an older version says nothing about this one');
});

test('no badge when there is nothing newer, whatever was skipped', () => {
    assert.equal(shouldShowBadge({ latest: null, running: '1.1.8' }), false);
    assert.equal(shouldShowBadge({ latest: { version: '1.1.8', url: 'u' }, running: '1.1.8' }), false);
    assert.equal(shouldShowBadge({ latest: { version: '1.1.7', url: 'u' }, running: '1.1.8' }), false);
    assert.equal(shouldShowBadge({ latest: { version: 'nightly', url: 'u' }, running: '1.1.8' }), false);
});

// ---- What the Updates section shows

const availableStatus = (overrides = {}) => ({
    source: 'other', running: '1.1.8', state: 'available', latest: { version: '1.2.0', url: 'https://example.test/release' },
    skipped: false, badge: true, command: null, checkedAt: 1, lastAttemptFailed: false, error: null, ...overrides
});
const actionLabels = (model) => model.actions.map((action) => action.label);

test('a Store install is told the Store handles updates, with no actions', () => {
    const model = describeUpdateStatus({ source: 'store', running: '1.1.8', state: 'managedByStore', latest: null, lastAttemptFailed: false, error: null });
    assert.match(model.headline, /Microsoft Store/);
    assert.deepEqual(model.actions, []);
    assert.equal(model.canCheck, false, 'a Store install makes no request, so the button would do nothing');
    assert.deepEqual(model.links, [{ label: 'All releases', url: allReleasesUrl }]);
});

test('a snap, a Flatpak and a Mac App Store install are each told who delivers their updates, with no actions', () => {
    for (const [source, name] of [['snap', /Snap Store/], ['flatpak', /Flatpak/], ['macAppStore', /Mac App Store/]]) {
        const model = describeUpdateStatus({ source, running: '1.1.8', state: 'managedByStore', latest: null, lastAttemptFailed: false, error: null });
        assert.match(model.headline, name, source);
        assert.deepEqual(model.actions, [], source);
        assert.equal(model.canCheck, false, source);
    }
});

test('an apt install with an update is given the command to copy and a link to what is new, as Homebrew is', () => {
    const command = 'sudo apt update && sudo apt install --only-upgrade konjugate';
    const model = describeUpdateStatus(availableStatus({ source: 'apt', command }));
    assert.equal(model.command, command);
    assert.deepEqual(model.actions.map((action) => action.kind), ['copy', 'link', 'skip']);
    assert.match(model.hint, /apt repository/);
});

test('up to date names the running version', () => {
    const model = describeUpdateStatus({ source: 'other', running: '1.1.8', state: 'upToDate', latest: null, lastAttemptFailed: false, error: null });
    assert.equal(model.headline, 'Konjugate 1.1.8 is up to date.');
    assert.equal(model.notice, null);
    assert.equal(model.canCheck, true);
    assert.equal(model.compact, true, 'nothing to do: one quiet line');
});

test('a background failure after a good answer keeps the answer and says the last check failed', () => {
    const model = describeUpdateStatus({ source: 'other', running: '1.1.8', state: 'upToDate', latest: null, lastAttemptFailed: true, error: 'GitHub returned 403' });
    assert.equal(model.headline, 'Konjugate 1.1.8 is up to date.');
    assert.match(model.notice, /last check failed \(GitHub returned 403\)/);
    assert.equal(model.compact, false, 'a failure is worth the full card');
});

test('with no answer yet, the failure is the headline and the success path is invited', () => {
    assert.match(describeUpdateStatus({ source: 'other', running: '1.1.8', state: 'unknown', latest: null, lastAttemptFailed: true, error: 'fetch failed' }).headline, /Couldn't check/);
    assert.equal(describeUpdateStatus({ source: 'other', running: '1.1.8', state: 'unknown', latest: null, lastAttemptFailed: true, error: 'fetch failed' }).detail, 'fetch failed');
    const neverChecked = describeUpdateStatus({ source: 'other', running: '1.1.8', state: 'unknown', latest: null, lastAttemptFailed: false, error: null });
    assert.match(neverChecked.headline, /hasn't checked/);
    assert.match(neverChecked.detail, /Check for updates/);
    assert.equal(neverChecked.compact, true);
    assert.equal(describeUpdateStatus(availableStatus()).compact, false, 'an update gets the full card');
    assert.equal(describeUpdateStatus({ source: 'store', running: '1.1.8', state: 'managedByStore', latest: null, lastAttemptFailed: false, error: null }).compact, false);
});

test('available, Homebrew: the brew command, what is new, the lag note, and skip', () => {
    const model = describeUpdateStatus(availableStatus({ source: 'homebrew', command: 'brew upgrade --cask konjugate' }));
    assert.equal(model.headline, 'Konjugate 1.2.0 is available.');
    assert.deepEqual(actionLabels(model), ['Copy Command', "What's new", 'Skip this version']);
    assert.equal(model.actions[0].command, 'brew upgrade --cask konjugate');
    assert.equal(model.actions[1].url, 'https://example.test/release');
    assert.equal(model.actions[1].secondary, true, 'the command is the action; the release page is the extra');
    assert.match(model.hint, /few minutes/);
});

test('available, AppImage: the updater command, a download, and the note that the tool is separate', () => {
    const model = describeUpdateStatus(availableStatus({ source: 'appimage', command: "appimageupdatetool '/home/me/K.AppImage'" }));
    assert.deepEqual(actionLabels(model), ['Copy Command', 'Download the new AppImage', 'Skip this version']);
    assert.match(model.hint, /separate download/);
    assert.match(model.hint, /Gear Lever/);
    assert.equal(model.actions[1].secondary, true, 'the download is the alternative to the command');
    // No known path, no command: the download is still there.
    const noCommand = describeUpdateStatus(availableStatus({ source: 'appimage', command: null }));
    assert.deepEqual(actionLabels(noCommand), ['Download the new AppImage', 'Skip this version']);
    assert.equal(noCommand.actions[0].secondary, false, 'with no command, the download is the main action');
});

test('available, anything else: a plain download, and the Chocolatey hint instead of a primary action', () => {
    const model = describeUpdateStatus(availableStatus());
    assert.deepEqual(actionLabels(model), ['Download 1.2.0', 'Skip this version']);
    assert.equal(model.actions[0].url, 'https://example.test/release');
    assert.ok(!model.actions[0].secondary, 'the download is the main action here');
    assert.doesNotMatch(model.hint, /winget/, 'winget is paused: there is no package to upgrade');
    assert.match(model.hint, /choco upgrade konjugate/);
    assert.match(model.hint, /few days/);
});

test('a skipped version offers no skip button and says it will not be flagged', () => {
    const model = describeUpdateStatus(availableStatus({ skipped: true, badge: false }));
    assert.deepEqual(actionLabels(model), ['Download 1.2.0']);
    assert.match(model.detail, /skipped this version/);
});

test('every state offers the all-releases link', () => {
    for (const status of [availableStatus(), { source: 'store', running: '1', state: 'managedByStore' }, { source: 'other', running: '1', state: 'upToDate' }, { source: 'other', running: '1', state: 'unknown' }]) {
        assert.deepEqual(describeUpdateStatus(status).links, [{ label: 'All releases', url: 'https://github.com/zenineasa/Konjugate/releases' }], status.state);
    }
});

test('describeCheckedAt says how long ago, in the units a person would use', () => {
    const now = 1_000_000_000_000;
    assert.equal(describeCheckedAt(null, now), null);
    assert.equal(describeCheckedAt(undefined, now), null);
    assert.equal(describeCheckedAt(now, now), 'Checked just now.');
    assert.equal(describeCheckedAt(now - 59_000, now), 'Checked just now.');
    assert.equal(describeCheckedAt(now - 60_000, now), 'Checked 1 minute ago.');
    assert.equal(describeCheckedAt(now - 5 * 60_000, now), 'Checked 5 minutes ago.');
    assert.equal(describeCheckedAt(now - 60 * 60_000, now), 'Checked 1 hour ago.');
    assert.equal(describeCheckedAt(now - 23 * 3_600_000, now), 'Checked 23 hours ago.');
    assert.equal(describeCheckedAt(now - 72 * 3_600_000, now), 'Checked 3 days ago.');
    assert.equal(describeCheckedAt(now + 5000, now), 'Checked just now.', 'a clock that moved backwards never reads as the future');
});

test('the display model imports nothing, so the Welcome window (a page without Node) can load it', async () => {
    const source = await readFile(new URL('../src/updatePanel.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /^\s*import\s/m);
});

// The bug hunt: a development run on a Mac with the Homebrew cask installed said "Installed from: Homebrew".
test('installSource: a run that is not packaged is a development run, whatever else the machine has installed', () => {
    assert.equal(installSource({ platform: 'darwin', homebrew: true, packaged: false }), 'development');
    assert.equal(installSource({ platform: 'darwin', homebrew: true, packaged: true }), 'homebrew');
    assert.equal(installSource({ platform: 'darwin', homebrew: false }), 'other', 'Packaged unless said otherwise.');
});

// ---- An update Konjugate puts in place itself (docs/proposals/autoUpdates.md)

test('an update that can be put in place is offered as Update now, with the download as the way out, and no command', () => {
    const model = describeUpdateStatus(availableStatus({ source: 'appimage', command: "appimageupdatetool '/x.AppImage'", canInstall: true }));
    assert.deepEqual(model.actions.map((action) => action.kind), ['install', 'link', 'skip']);
    assert.equal(model.actions[0].label, 'Update now');
    assert.equal(model.command, null);
});

test('while it is installed, what it is doing is said, with how far along it is; once ready, Restart now', () => {
    const downloading = describeUpdateStatus(availableStatus({ source: 'appimage', canInstall: false, install: { state: 'downloading', version: '1.2.0', phase: 'downloading', done: 33_000_000, total: 66_000_000 } }));
    assert.equal(downloading.headline, 'Installing Konjugate 1.2.0…');
    assert.equal(downloading.detail, 'Downloading what changed: 33.0 of 66.0 MB');
    assert.equal(downloading.progress, 0.5);
    assert.deepEqual(downloading.actions, []);
    const checking = describeUpdateStatus(availableStatus({ install: { state: 'downloading', version: '1.2.0', phase: 'checking', done: 0, total: 0 } }));
    assert.equal(checking.detail, "Checking that it is Konjugate's…");
    assert.equal(checking.progress, null);
    const ready = describeUpdateStatus(availableStatus({ source: 'appimage', install: { state: 'ready', version: '1.2.0' } }));
    assert.equal(ready.headline, 'Konjugate 1.2.0 is ready.');
    assert.deepEqual(ready.actions.map((action) => [action.kind, action.label]), [['restart', 'Restart now']]);
});

test('a download under way can be paused, and a paused one resumed from where it stopped; one that cannot continue is stopped and started again', () => {
    const downloading = { state: 'downloading', version: '1.2.0', phase: 'downloading', done: 100_000_000, total: 250_000_000, resumable: true };
    assert.deepEqual(actionLabels(describeUpdateStatus(availableStatus({ canInstall: false, canPause: true, install: downloading }))), ['Pause']);
    assert.deepEqual(actionLabels(describeUpdateStatus(availableStatus({ source: 'appimage', canInstall: false, canPause: true, install: { ...downloading, resumable: false } }))), ['Stop']);
    assert.deepEqual(describeUpdateStatus(availableStatus({ canInstall: false, canPause: false, install: { ...downloading, phase: 'checking' } })).actions, [], 'nothing to pause while the signature is checked');
    const paused = describeUpdateStatus(availableStatus({ canInstall: true, install: { state: 'paused', version: '1.2.0', done: 100_000_000, total: 250_000_000, resumable: true } }));
    assert.equal(paused.headline, 'The download of Konjugate 1.2.0 is paused.');
    assert.equal(paused.detail, '100.0 of 250.0 MB downloaded. Resume continues from there.');
    assert.equal(paused.progress, 0.4);
    assert.deepEqual(paused.actions.map((action) => [action.kind, action.label]), [['install', 'Resume'], ['link', 'Download 1.2.0'], ['skip', 'Skip this version']]);
    const stopped = describeUpdateStatus(availableStatus({ source: 'appimage', canInstall: true, install: { state: 'paused', version: '1.2.0', done: 5, total: 10, resumable: false } }));
    assert.equal(stopped.headline, 'The download of Konjugate 1.2.0 was stopped.');
    assert.equal(stopped.progress, null);
    assert.deepEqual(actionLabels(stopped), ['Start again', 'Download the new AppImage', 'Skip this version']);
});

test('while updates download by themselves, the section says so and offers to ask first, where asking first is a choice', () => {
    const offer = { text: 'Konjugate downloads and installs updates by itself.', label: 'Ask me first', mode: 'notify' };
    assert.deepEqual(describeUpdateStatus(availableStatus({ mode: 'automatic', modes: ['automatic', 'notify', 'off'] })).modeOffer, offer);
    const upToDate = describeUpdateStatus({ source: 'other', running: '1.1.8', state: 'upToDate', mode: 'automatic', modes: ['automatic', 'notify', 'off'], latest: null, lastAttemptFailed: false, error: null });
    assert.equal(upToDate.compact, true);
    assert.deepEqual(upToDate.modeOffer, offer, 'also on the quiet line');
    assert.equal(describeUpdateStatus(availableStatus({ mode: 'notify', modes: ['automatic', 'notify', 'off'] })).modeOffer, null, 'already asked first');
    assert.equal(describeUpdateStatus(availableStatus({ mode: 'notify', modes: ['notify', 'off'] })).modeOffer, null, 'nothing installs by itself here');
    assert.equal(describeUpdateStatus({ source: 'snap', running: '1.1.8', state: 'managedByStore', mode: 'automatic', modes: [], latest: null, lastAttemptFailed: false, error: null }).modeOffer, null);
});

test('an update that was not installed says why, and offers to try again beside the download', () => {
    const model = describeUpdateStatus(availableStatus({ source: 'appimage', canInstall: true, install: { state: 'failed', version: '1.2.0', code: 'notWritable', error: '/opt/apps' } }));
    assert.match(model.notice, /cannot write to \/opt\/apps/);
    assert.deepEqual(model.actions.map((action) => action.label), ['Try again', 'Download the new AppImage', 'Skip this version']);
    const vouched = describeUpdateStatus(availableStatus({ canInstall: true, install: { state: 'failed', version: '1.2.0', code: 'notVouched', error: "The update's ml-dsa-87 signature is not Konjugate's." } }));
    assert.match(vouched.notice, /could not be shown to be Konjugate's, so it was not installed/);
});

test('with the checks turned off, nothing asked, the section says so and still offers Check for updates', () => {
    const model = describeUpdateStatus({ source: 'appimage', running: '1.1.8', state: 'unknown', mode: 'off', latest: null, lastAttemptFailed: false, error: null });
    assert.match(model.headline, /does not check for updates by itself/);
    assert.equal(model.canCheck, true);
});

test('a Mac app run from where it cannot be replaced is told so, and offered the move to Applications', () => {
    const model = describeUpdateStatus(availableStatus({ canInstall: true, install: { state: 'failed', version: '1.2.0', code: 'notInApplications', error: '' } }));
    assert.match(model.notice, /cannot be replaced/);
    assert.deepEqual(model.actions.map((action) => action.kind), ['moveToApplications', 'link', 'skip']);
    assert.equal(model.actions[0].label, 'Move to Applications');
});

