/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createUpdateCoordinator } from '../src/updateCoordinator.mjs';

const hour = 60 * 60 * 1000;
const minute = 60 * 1000;

// A clock the test moves by hand, a GitHub that answers whatever the test last told it to (and counts
// how often it was asked), and a skip store that keeps its value in memory.
function harness({ source = 'other', running = '1.1.8', platform = 'darwin', skipped = null, appImagePath, mode, installer } = {}) {
    const state = {
        time: 1_000_000_000, requests: 0, announcements: [],
        release: { version: running, url: 'https://example.test/release', assetNames: ['Konjugate-x.dmg', 'Konjugate-x-setup.exe', 'Konjugate-x.AppImage'] },
        failure: null, skipped, persisted: []
    };
    const fetchLatest = async () => {
        state.requests += 1;
        if (state.failure) throw new Error(state.failure);
        return state.release;
    };
    const skipStore = { get: async () => state.skipped, set: async (version) => { state.skipped = version; state.persisted.push(version); } };
    const coordinator = createUpdateCoordinator({
        source, running, platform, appImagePath, fetchLatest, skipStore, ...(mode ? { mode } : {}), ...(installer ? { installer } : {}),
        now: () => state.time, onChange: (snapshot) => state.announcements.push(snapshot)
    });
    return { state, coordinator, advance: (ms) => { state.time += ms; }, publish: (version) => { state.release = { ...state.release, version }; } };
}

test('before any check there is no answer and no badge', async () => {
    const { coordinator } = harness();
    const status = await coordinator.init();
    assert.equal(status.state, 'unknown');
    assert.equal(status.badge, false);
    assert.equal(status.latest, null);
    assert.equal(status.checkedAt, null);
});

test('a launch check that finds the same version says up to date, with no badge', async () => {
    const { coordinator, state } = harness();
    await coordinator.init();
    const status = await coordinator.maybeCheck();
    assert.equal(status.state, 'upToDate');
    assert.equal(status.badge, false);
    assert.equal(state.requests, 1);
});

test('a launch check that finds a newer version raises the badge and tells the windows once', async () => {
    const { coordinator, state, publish } = harness();
    await coordinator.init();
    publish('1.2.0');
    const status = await coordinator.maybeCheck();
    assert.equal(status.state, 'available');
    assert.equal(status.badge, true);
    assert.deepEqual(status.latest, { version: '1.2.0', url: 'https://example.test/release' });
    assert.equal(state.announcements.length, 1);
    assert.equal(state.announcements[0].badge, true);
});

test('focus events inside the first day make no request, and the first one after a day does', async () => {
    const { coordinator, state, advance } = harness();
    await coordinator.init();
    await coordinator.maybeCheck();
    for (let focuses = 0; focuses < 5; focuses += 1) {
        advance(hour);
        await coordinator.maybeCheck();
    }
    assert.equal(state.requests, 1, 'five hours in, still the launch answer');
    advance(18 * hour); // 23 hours since the launch check: one hour short
    await coordinator.maybeCheck();
    assert.equal(state.requests, 1, 'not yet a day');
    advance(hour); // exactly 24 hours since the launch check
    await coordinator.maybeCheck();
    assert.equal(state.requests, 2);
    advance(hour);
    await coordinator.maybeCheck();
    assert.equal(state.requests, 2, 'the new success restarts the day');
});

test('an app left open for days picks up a release published meanwhile at the next focus', async () => {
    const { coordinator, advance, publish } = harness();
    await coordinator.init();
    await coordinator.maybeCheck();
    publish('1.2.0');
    advance(3 * 24 * hour);
    const status = await coordinator.maybeCheck();
    assert.equal(status.badge, true);
});

test('a failed launch check leaves "unknown" with the reason, and retries at most every fifteen minutes', async () => {
    const { coordinator, state, advance } = harness();
    await coordinator.init();
    state.failure = 'fetch failed';
    const failed = await coordinator.maybeCheck();
    assert.equal(failed.state, 'unknown');
    assert.equal(failed.lastAttemptFailed, true);
    assert.equal(failed.error, 'fetch failed');
    advance(5 * minute);
    await coordinator.maybeCheck();
    assert.equal(state.requests, 1, 'throttled');
    advance(10 * minute);
    state.failure = null;
    const recovered = await coordinator.maybeCheck();
    assert.equal(state.requests, 2);
    assert.equal(recovered.state, 'upToDate');
    assert.equal(recovered.lastAttemptFailed, false);
});

test('a later failure never takes away what was known: the update stays, flagged as a failed attempt', async () => {
    const { coordinator, state, advance, publish } = harness();
    await coordinator.init();
    publish('1.2.0');
    await coordinator.maybeCheck();
    advance(25 * hour);
    state.failure = 'GitHub returned 403';
    const status = await coordinator.maybeCheck();
    assert.equal(status.state, 'available');
    assert.equal(status.badge, true);
    assert.equal(status.lastAttemptFailed, true);
    assert.equal(status.error, 'GitHub returned 403');
});

test('a release without an installer for this platform is not an update', async () => {
    const { coordinator, state } = harness({ platform: 'linux' });
    await coordinator.init();
    state.release = { version: '1.2.0', url: 'u', assetNames: ['Konjugate-1.2.0-arm64.dmg'] };
    const status = await coordinator.maybeCheck();
    assert.equal(status.state, 'upToDate');
    assert.equal(status.badge, false);
});

test('a Store install never asks GitHub, on launch, on focus or on the button, and never shows a badge', async () => {
    const { coordinator, state, advance, publish } = harness({ source: 'store', platform: 'win32' });
    await coordinator.init();
    publish('9.9.9');
    for (const action of [() => coordinator.maybeCheck(), () => coordinator.checkNow()]) {
        advance(48 * hour);
        const status = await action();
        assert.equal(status.state, 'managedByStore');
        assert.equal(status.badge, false);
    }
    assert.equal(state.requests, 0);
    assert.equal(state.announcements.length, 0);
});

test('a snap, a Flatpak and a Mac App Store install never ask GitHub either, and are told who delivers their updates', async () => {
    for (const [source, platform] of [['snap', 'linux'], ['flatpak', 'linux'], ['macAppStore', 'darwin']]) {
        const { coordinator, state, advance, publish } = harness({ source, platform });
        await coordinator.init();
        publish('9.9.9');
        advance(48 * hour);
        assert.equal((await coordinator.checkNow()).state, 'managedByStore', source);
        assert.equal(state.requests, 0, source);
    }
});

test('skipping hides the badge for that version, remembers it, and a newer version brings it back', async () => {
    const { coordinator, state, advance, publish } = harness();
    await coordinator.init();
    publish('1.2.0');
    await coordinator.maybeCheck();
    const skipped = await coordinator.skip('1.2.0');
    assert.equal(skipped.badge, false);
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.state, 'available', 'the update itself is still shown in the Welcome window');
    assert.deepEqual(state.persisted, ['1.2.0']);
    advance(25 * hour);
    publish('1.2.1');
    const newer = await coordinator.maybeCheck();
    assert.equal(newer.badge, true);
    assert.equal(newer.skipped, false);
});

test('a version skipped in an earlier run is honoured from the start', async () => {
    const { coordinator, publish } = harness({ skipped: '1.2.0' });
    await coordinator.init();
    publish('1.2.0');
    const status = await coordinator.maybeCheck();
    assert.equal(status.state, 'available');
    assert.equal(status.badge, false);
    assert.equal(status.skipped, true);
});

test('Check for updates ignores both the schedule and a skipped version', async () => {
    const { coordinator, state, advance, publish } = harness({ skipped: '1.2.0' });
    await coordinator.init();
    publish('1.2.0');
    await coordinator.maybeCheck();
    advance(minute);
    const status = await coordinator.checkNow();
    assert.equal(state.requests, 2, 'asked again a minute later');
    assert.equal(status.latest.version, '1.2.0');
    assert.equal(status.skipped, true, 'the skip is shown, not erased');
});

test('Check for updates reports a failure even when an earlier answer exists', async () => {
    const { coordinator, state } = harness();
    await coordinator.init();
    await coordinator.maybeCheck();
    state.failure = 'offline';
    const status = await coordinator.checkNow();
    assert.equal(status.lastAttemptFailed, true);
    assert.equal(status.error, 'offline');
    assert.equal(status.state, 'upToDate');
});

test('two checks at once make one request', async () => {
    const { coordinator, state } = harness();
    await coordinator.init();
    const [first, second] = await Promise.all([coordinator.maybeCheck(), coordinator.checkNow()]);
    assert.equal(state.requests, 1);
    assert.deepEqual(first, second);
});

test('the windows are told only when the status actually changes', async () => {
    const { coordinator, state, advance, publish } = harness();
    await coordinator.init();
    await coordinator.maybeCheck(); // unknown -> upToDate
    const afterFirst = state.announcements.length;
    advance(minute);
    await coordinator.checkNow(); // same answer, but checkedAt moves, so this one does announce
    advance(minute);
    publish('1.2.0');
    await coordinator.checkNow(); // newer: announces
    assert.ok(state.announcements.length > afterFirst);
    const count = state.announcements.length;
    await coordinator.skip('1.2.0');
    assert.equal(state.announcements.length, count + 1, 'skipping changes the badge');
    await coordinator.skip('1.2.0');
    assert.equal(state.announcements.length, count + 1, 'skipping the same version again changes nothing');
});

test('the status carries the command for the install source, only while an update is available', async () => {
    const homebrew = harness({ source: 'homebrew' });
    await homebrew.coordinator.init();
    assert.equal((await homebrew.coordinator.maybeCheck()).command, null, 'up to date: nothing to run');
    homebrew.advance(25 * hour);
    homebrew.publish('1.2.0');
    assert.equal((await homebrew.coordinator.maybeCheck()).command, 'brew upgrade --cask konjugate');

    const appImage = harness({ source: 'appimage', platform: 'linux', appImagePath: '/home/me/K.AppImage' });
    await appImage.coordinator.init();
    appImage.publish('1.2.0');
    assert.equal((await appImage.coordinator.maybeCheck()).command, "appimageupdatetool '/home/me/K.AppImage'");
});

test('skip needs a version, and a coordinator needs a skip store', async () => {
    const { coordinator } = harness();
    await coordinator.init();
    for (const bad of [undefined, null, '', 42]) await assert.rejects(() => coordinator.skip(bad), /version to skip/, String(bad));
    assert.throws(() => createUpdateCoordinator({ source: 'other', running: '1.1.8' }), /skip store/);
});

// ---- Putting an update in place (docs/proposals/autoUpdates.md, "The setting")

// An installer the test finishes by hand: each install waits until the test says how it ends, and its progress is reported as the test asks.
function stubInstaller({ resumable = false } = {}) {
    const installs = [];
    return {
        installs, resumable,
        install(version, { onProgress, signal }) {
            return new Promise((resolve, reject) => {
                signal?.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })));
                installs.push({ version, onProgress, signal, succeed: () => resolve({ version }), fail: (code) => reject(Object.assign(new Error(`${code} happened`), { code })) });
            });
        }
    };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('automatic: a newer version found is downloaded and put in place by itself, its progress said, then ready to restart', async () => {
    const installer = stubInstaller();
    const { coordinator, publish, state } = harness({ source: 'appimage', platform: 'linux', installer });
    await coordinator.init();
    publish('1.2.0');
    await coordinator.maybeCheck();
    assert.equal(installer.installs.length, 1);
    assert.equal(installer.installs[0].version, '1.2.0');
    assert.equal(coordinator.status().install.state, 'downloading');
    assert.equal(coordinator.status().canInstall, false, 'not twice at once');
    installer.installs[0].onProgress({ phase: 'downloading', done: 10, total: 40 });
    assert.deepEqual((({ phase, done, total }) => ({ phase, done, total }))(coordinator.status().install), { phase: 'downloading', done: 10, total: 40 });
    installer.installs[0].succeed();
    await coordinator.installing();
    await settle();
    assert.deepEqual(coordinator.status().install, { state: 'ready', version: '1.2.0' });
    assert.equal(coordinator.status().canInstall, false);
    assert.equal(state.announcements.at(-1).install.state, 'ready', 'the windows are told');
    // Found again, it is not downloaded again.
    await coordinator.checkNow();
    assert.equal(installer.installs.length, 1);
});

test('automatic: a skipped version is not downloaded, and a newer one after it is', async () => {
    const installer = stubInstaller();
    const { coordinator, publish } = harness({ source: 'appimage', platform: 'linux', installer, skipped: '1.2.0' });
    await coordinator.init();
    publish('1.2.0');
    await coordinator.maybeCheck();
    assert.equal(installer.installs.length, 0);
    publish('1.3.0');
    await coordinator.checkNow();
    assert.deepEqual(installer.installs.map((entry) => entry.version), ['1.3.0']);
});

test('a download can be paused while bytes come, and Update now resumes it, its bar starting where it stopped', async () => {
    const installer = stubInstaller({ resumable: true });
    const { coordinator, publish, state } = harness({ installer });
    await coordinator.init();
    publish('1.2.0');
    await coordinator.maybeCheck();
    installer.installs[0].onProgress({ phase: 'checking' });
    assert.equal(coordinator.status().canPause, false, 'not while the signature is checked');
    coordinator.pause();
    assert.equal(installer.installs[0].signal.aborted, false);
    installer.installs[0].onProgress({ phase: 'downloading', done: 100, total: 250 });
    assert.equal(coordinator.status().canPause, true);
    coordinator.pause();
    assert.equal(installer.installs[0].signal.aborted, true);
    await coordinator.installing();
    await settle();
    assert.deepEqual(coordinator.status().install, { state: 'paused', version: '1.2.0', done: 100, total: 250, resumable: true });
    assert.equal(coordinator.status().canInstall, true);
    assert.equal(coordinator.status().canPause, false);
    assert.equal(state.announcements.at(-1).install.state, 'paused', 'the windows are told');
    // Automatic does not start it again by itself in this run.
    await coordinator.checkNow();
    assert.equal(installer.installs.length, 1);
    coordinator.installNow();
    assert.equal(installer.installs.length, 2);
    assert.deepEqual((({ state: s, done, total }) => ({ state: s, done, total }))(coordinator.status().install), { state: 'downloading', done: 100, total: 250 });
    installer.installs[1].succeed();
    await coordinator.installing();
    await settle();
    assert.equal(coordinator.status().install.state, 'ready');
});

test('an installer that cannot continue a download is stopped, and started again from nothing', async () => {
    const installer = stubInstaller();
    const { coordinator, publish } = harness({ source: 'appimage', platform: 'linux', installer, mode: 'notify' });
    await coordinator.init();
    publish('1.2.0');
    await coordinator.maybeCheck();
    coordinator.installNow();
    installer.installs[0].onProgress({ phase: 'downloading', done: 5, total: 10 });
    coordinator.pause();
    await coordinator.installing();
    await settle();
    assert.equal(coordinator.status().install.resumable, false);
    coordinator.installNow();
    assert.deepEqual((({ done, total }) => ({ done, total }))(coordinator.status().install), { done: 0, total: 0 });
});

test('notify: nothing is downloaded until Update now; a failure says why, and can be tried again', async () => {
    const installer = stubInstaller();
    const { coordinator, publish } = harness({ source: 'appimage', platform: 'linux', installer, mode: 'notify' });
    await coordinator.init();
    publish('1.2.0');
    await coordinator.maybeCheck();
    assert.equal(installer.installs.length, 0);
    assert.equal(coordinator.status().canInstall, true);
    coordinator.installNow();
    installer.installs[0].fail('notWritable');
    await coordinator.installing();
    await settle();
    assert.deepEqual((({ state, code }) => ({ state, code }))(coordinator.status().install), { state: 'failed', code: 'notWritable' });
    assert.equal(coordinator.status().canInstall, true, 'it can be tried again');
    coordinator.installNow();
    assert.equal(installer.installs.length, 2);
});

test('off: no request on launch or on focus, but Check for updates still asks; turning it to automatic installs what is waiting', async () => {
    const installer = stubInstaller();
    const { coordinator, publish, state, advance } = harness({ source: 'appimage', platform: 'linux', installer, mode: 'off' });
    await coordinator.init();
    publish('1.2.0');
    await coordinator.maybeCheck();
    advance(48 * hour);
    await coordinator.maybeCheck();
    assert.equal(state.requests, 0);
    await coordinator.checkNow();
    assert.equal(state.requests, 1);
    assert.equal(installer.installs.length, 0, 'off downloads nothing');
    coordinator.setMode('automatic');
    assert.deepEqual(installer.installs.map((entry) => entry.version), ['1.2.0']);
});

test('the choices offered are the ones that mean something for this install', async () => {
    const withInstaller = harness({ source: 'appimage', platform: 'linux', installer: stubInstaller() });
    assert.deepEqual((await withInstaller.coordinator.init()).modes, ['automatic', 'notify', 'off']);
    const without = harness({ source: 'other', platform: 'win32' });
    const status = await without.coordinator.init();
    assert.deepEqual(status.modes, ['notify', 'off']);
    assert.equal(status.mode, 'notify', 'automatic, the default, is notify where nothing can be put in place');
    assert.deepEqual((await harness({ source: 'snap', platform: 'linux' }).coordinator.init()).modes, []);
});

