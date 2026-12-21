/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { deliveredByStore, fetchLatestRelease, hasInstallerFor, isCheckDue, isNewerVersion, shouldCheckForUpdates, shouldShowBadge, updateCommand } from './updateCheck.mjs';

// Holds what the app knows about updates -- the latest release GitHub reported, when it last asked,
// and whether the person skipped that version -- and decides when to ask again. One of these exists
// per app run, in the main process; the windows only ever read its status() and are told when it
// changes (docs/updates.md, "The experience we are building"). Nothing here touches Electron, the
// network or the disk directly: the release fetch, the clock, the skip store and the change callback
// are all passed in, so the schedule is tested with a fake clock.
//
// mode and installer (docs/proposals/autoUpdates.md, "The setting"): 'automatic' downloads and puts a newer, not-skipped version in place
// by itself when a check finds it, 'notify' offers it (status().canInstall, installNow()), 'off' asks GitHub only when the person presses
// Check for updates. installer is what puts an update in place for this install (src/appImageUpdater.mjs), or null where something else
// does (a store, a package manager) or nothing yet does (the Windows installer): there 'automatic' is 'notify'.
//
// A download under way can be paused (pause()): the installer is stopped through its signal, and installNow() starts it again. An installer
// that keeps what it had downloaded and continues from there (the macOS one: installer.resumable) is paused and resumed; one that does not
// (the AppImage's zsync, which compares with the running copy again) is stopped and started again, and status().install.resumable says
// which, for the window's words. A paused update is not started again by 'automatic' in this run; the next launch's check does.
export function createUpdateCoordinator({
    source, running, platform = process.platform, appImagePath,
    fetchLatest = fetchLatestRelease, skipStore, now = Date.now, onChange = () => {},
    mode: initialMode = 'automatic', installer = null
}) {
    if (!skipStore) throw new Error('The update coordinator requires a skip store.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    const command = updateCommand(source, { appImagePath });
    let latest = null; // { version, url } for a release that is newer-or-equal and has an installer here
    let lastSuccess = null;
    let lastAttempt = null;
    let lastError = null;
    let skipped = null;
    let inflight = null;
    let lastAnnounced = null;
    let mode = initialMode;
    // The update being put in place, or the last one: { state: 'downloading' | 'paused' | 'ready' | 'failed', version, phase, done, total,
    // resumable, code, error }.
    let install = null;
    let installing = null;
    let controller = null;
    const resumable = Boolean(installer?.resumable);

    // The choices that mean something for this install, and the one in force.
    const modes = () => (deliveredByStore(source) ? [] : installer ? ['automatic', 'notify', 'off'] : ['notify', 'off']);
    const effectiveMode = () => (mode === 'automatic' && !installer ? 'notify' : mode);

    function status() {
        const available = !deliveredByStore(source) && latest !== null && isNewerVersion(latest.version, running);
        let state = 'unknown';
        if (deliveredByStore(source)) state = 'managedByStore';
        else if (available) state = 'available';
        else if (lastSuccess !== null) state = 'upToDate';
        return {
            source,
            running,
            state,
            latest: available ? { version: latest.version, url: latest.url } : null,
            skipped: available && latest.version === skipped,
            badge: available && shouldShowBadge({ latest, running, skipped }),
            command: available ? command : null,
            mode: effectiveMode(), modes: modes(),
            canInstall: available && Boolean(installer) && install?.state !== 'downloading' && !(install?.state === 'ready' && install.version === latest.version),
            // Only while bytes are coming: the signature check before and the hand-over after are short, and are let finish.
            canPause: install?.state === 'downloading' && install.phase === 'downloading',
            install: install ? { ...install } : null,
            checkedAt: lastSuccess,
            // The most recent attempt failed. The state above is still what was last known, so a
            // background failure never makes a known update or "up to date" vanish; the window says so.
            lastAttemptFailed: lastError !== null,
            error: lastError
        };
    }

    function announceIfChanged() {
        const snapshot = status();
        const serialized = JSON.stringify(snapshot);
        if (serialized === lastAnnounced) return;
        lastAnnounced = serialized;
        onChange(snapshot);
    }

    function runCheck() {
        if (inflight) return inflight;
        inflight = (async () => {
            lastAttempt = now();
            try {
                const release = await fetchLatest();
                lastSuccess = now();
                lastError = null;
                latest = release?.version && hasInstallerFor(release, platform) ? { version: release.version, url: release.url } : null;
            } catch (error) {
                lastError = error?.message ?? String(error);
            } finally {
                inflight = null;
            }
            announceIfChanged();
            installIfAutomatic();
            return status();
        })();
        return inflight;
    }

    function startInstall(version) {
        if (!installer || installing) return;
        // A resumed download starts its bar where the pause left it, until the installer says otherwise.
        const from = install?.state === 'paused' && install.version === version && resumable ? install : { done: 0, total: 0 };
        install = { state: 'downloading', version, phase: null, done: from.done, total: from.total, resumable };
        announceIfChanged();
        controller = new AbortController();
        const { signal } = controller;
        installing = installer.install(version, {
            signal,
            onProgress: ({ phase, done = 0, total = 0 }) => {
                if (signal.aborted) return;
                install = { ...install, phase, done, total };
                announceIfChanged();
            }
        }).then(() => {
            install = { state: 'ready', version };
        }, (error) => {
            install = signal.aborted
                ? { state: 'paused', version, done: install.done, total: install.total, resumable }
                : { state: 'failed', version, code: error?.code ?? 'failed', error: error?.message ?? String(error) };
        }).finally(() => {
            installing = null;
            controller = null;
            announceIfChanged();
        });
    }

    // A newer version that is not skipped, found while the choice is automatic, and not already being (or been) put in place.
    function installIfAutomatic() {
        const current = status();
        if (effectiveMode() !== 'automatic' || !current.latest || current.skipped || install?.version === current.latest.version) return;
        startInstall(current.latest.version);
    }

    return {
        status,

        // Update now, from the Updates section: also after a failure, to try again, and after a pause, to resume.
        installNow() {
            const current = status();
            if (current.latest && installer && (install?.state !== 'ready' || install.version !== current.latest.version)) startInstall(current.latest.version);
            return status();
        },

        // Pause (or Stop, for an installer that cannot resume): while the update is downloading. The installer stops at its signal, and the
        // status turns 'paused' once it has.
        pause() {
            if (status().canPause) controller?.abort();
            return status();
        },

        // Settings › General › Updates. The caller keeps the choice; this applies it (turning it to automatic installs what is waiting).
        setMode(next) {
            if (!['automatic', 'notify', 'off'].includes(next)) return status();
            mode = next;
            announceIfChanged();
            installIfAutomatic();
            return status();
        },

        // The update in progress, for a test or for quitting to wait on.
        installing: () => installing,

        // The skipped version is the only thing read from disk, once, at start.
        async init() {
            skipped = await skipStore.get();
            lastAnnounced = JSON.stringify(status());
            return status();
        },

        // For launch and for a window regaining focus: asks GitHub only if the schedule says it is
        // time (isCheckDue), and never for a Store install, which the Store updates.
        async maybeCheck() {
            if (!shouldCheckForUpdates(source) || effectiveMode() === 'off') return status();
            if (!isCheckDue({ now: now(), lastSuccess, lastAttempt })) return status();
            return runCheck();
        },

        // The "Check for updates" button: ignores the schedule and the skipped version, and the
        // result carries the failure if there was one.
        async checkNow() {
            if (!shouldCheckForUpdates(source)) return status();
            return runCheck();
        },

        async skip(version) {
            if (typeof version !== 'string' || version === '') throw new Error('A version to skip is required.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
            skipped = version;
            await skipStore.set(version);
            announceIfChanged();
            return status();
        }
    };
}
