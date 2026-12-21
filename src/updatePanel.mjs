/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the Updates section of the Welcome window shows, as plain data. It has no imports on purpose:
// the Welcome window is a web page with no Node, and src/updateCheck.mjs (which imports node:fs and
// friends) cannot be loaded there. The status it takes is what the update coordinator's status()
// returns (src/updateCoordinator.mjs); the window only has to draw the result. Its words come from `say`, the window's own t()
// (src/i18n.mjs), handed in for the same reason.

export const allReleasesUrl = 'https://github.com/zenineasa/Konjugate/releases';

// winget is paused (see .github/workflows/release.yml), so only Chocolatey is mentioned. When winget is restored, the line to bring
// back (as welcome.updates.packageManager) is: 'Installed with winget or Chocolatey? Update there instead: winget upgrade Konjugate.Konjugate  ·  choco upgrade konjugate  (new versions can take a few days to appear there).'

// Turns the status the main process holds into what the window shows: a headline, optional detail
// and hint text, buttons, and links. Plain data, so the wording and the choice of actions per install
// source are unit tested, and the window only has to draw them. `status` is what the update
// coordinator's status() returns (src/updateCoordinator.mjs).
export function describeUpdateStatus(status, say) {
    // A Store install makes no request, so there is nothing for "Check for updates" to do there.
    const model = describeState(status, say);
    // Nothing to do: the window shows one quiet line instead of a card.
    const compact = (status.state === 'upToDate' && !model.notice) || (status.state === 'unknown' && !status.error);
    return { canCheck: status.state !== 'managedByStore', compact, modeOffer: describeModeOffer(status, say), ...model };
}

// While updates download by themselves, the section says so and offers to ask first instead (Settings › General › Updates, "Tell me, and
// let me choose"), where that is a choice for this install: then an update waits for Update now.
function describeModeOffer(status, say) {
    if (status.mode !== 'automatic' || !status.modes?.includes('notify')) return null;
    return { text: say('welcome.updates.automaticNote'), label: say('welcome.updates.askFirst'), mode: 'notify' };
}

// Why an update could not be put in place (src/appImageUpdater.mjs, UpdateInstallError's codes).
const failureWords = {
    notWritable: 'welcome.updates.installFailed.notWritable',
    notVouched: 'welcome.updates.installFailed.notVouched',
    noFile: 'welcome.updates.installFailed.noFile',
    notInApplications: 'welcome.updates.installFailed.notInApplications',
    failed: 'welcome.updates.installFailed.failed'
};

// What an update being put in place is doing, in words: checking the signature, comparing with this copy, downloading what changed,
// putting the file together.
function describeProgress(install, say) {
    const percent = install.total > 0 ? String(Math.floor((100 * install.done) / install.total)) : '0';
    const megabytes = (bytes) => (bytes / 1e6).toFixed(1);
    switch (install.phase) {
        case 'checking': return say('welcome.updates.progress.checking');
        case 'matching': return say('welcome.updates.progress.matching', { percent });
        case 'downloading': return say('welcome.updates.progress.downloading', { done: megabytes(install.done), total: megabytes(install.total) });
        case 'writing': return say('welcome.updates.progress.writing', { percent });
        default: return say('welcome.updates.progress.starting');
    }
}

const storeWords = {
    store: ['welcome.updates.store.headline', 'welcome.updates.store.detail'],
    macAppStore: ['welcome.updates.macAppStore.headline', 'welcome.updates.macAppStore.detail'],
    snap: ['welcome.updates.snap.headline', 'welcome.updates.snap.detail'],
    flatpak: ['welcome.updates.flatpak.headline', 'welcome.updates.flatpak.detail']
};

function describeState(status, say) {
    const links = [{ label: say('welcome.updates.allReleases'), url: allReleasesUrl }];
    // A failed check after a good answer leaves that answer standing; this is how the window says so.
    const notice = status.lastAttemptFailed && status.state !== 'unknown' && status.state !== 'managedByStore'
        ? say('welcome.updates.lastFailed', { error: status.error }) : null;
    switch (status.state) {
        // The store that delivers this copy's updates (src/updateCheck.mjs, storeSources): the Microsoft Store's words are under 'store'.
        case 'managedByStore': {
            const [headline, detail] = storeWords[status.source] ?? storeWords.store;
            return {
                headline: say(headline),
                detail: say(detail),
                hint: null, notice: null, actions: [], links
            };
        }
        case 'upToDate':
            return { headline: say('welcome.updates.upToDate', { version: status.running }), detail: null, hint: null, notice, actions: [], links };
        case 'available': {
            // The update this copy is putting in place, when it is the newest (docs/proposals/autoUpdates.md).
            const install = status.install?.version === status.latest.version ? status.install : null;
            if (install?.state === 'ready') {
                return {
                    headline: say('welcome.updates.ready', { version: install.version }), detail: say('welcome.updates.readyDetail'),
                    hint: null, notice: null, actions: [{ kind: 'restart', label: say('welcome.updates.restartNow') }], links
                };
            }
            if (install?.state === 'downloading') {
                // Pause keeps what came and Resume continues it; an installer that cannot continue is stopped, and started again.
                const actions = status.canPause ? [{ kind: 'pause', label: say(install.resumable ? 'welcome.updates.pause' : 'welcome.updates.stop') }] : [];
                return {
                    headline: say('welcome.updates.installing', { version: install.version }), detail: describeProgress(install, say),
                    progress: install.total > 0 ? Math.min(1, install.done / install.total) : null,
                    hint: null, notice: null, actions, links
                };
            }
            if (install?.state === 'paused') {
                const megabytes = (bytes) => (bytes / 1e6).toFixed(1);
                const actions = status.canInstall ? [{ kind: 'install', label: say(install.resumable ? 'welcome.updates.resume' : 'welcome.updates.startAgain') }] : [];
                actions.push({ kind: 'link', label: say(status.source === 'appimage' ? 'welcome.updates.downloadAppImage' : 'welcome.updates.download', { version: status.latest.version }), url: status.latest.url, secondary: true });
                if (!status.skipped) actions.push({ kind: 'skip', label: say('welcome.updates.skip'), version: status.latest.version });
                return {
                    headline: say(install.resumable ? 'welcome.updates.paused' : 'welcome.updates.stopped', { version: install.version }),
                    detail: install.resumable ? say('welcome.updates.pausedDetail', { done: megabytes(install.done), total: megabytes(install.total) }) : say('welcome.updates.stoppedDetail'),
                    progress: install.resumable && install.total > 0 ? Math.min(1, install.done / install.total) : null,
                    hint: null, notice: null, actions, links
                };
            }
            const actions = [];
            let hint = null;
            const failed = install?.state === 'failed' ? say(failureWords[install.code] ?? failureWords.failed, { reason: install.error ?? '', folder: install.error ?? '' }) : null;
            if (status.canInstall && install?.code === 'notInApplications') {
                // A macOS app run from Downloads or the DMG: moved to Applications first, which starts it again from there.
                actions.push({ kind: 'moveToApplications', label: say('welcome.updates.moveToApplications') });
                actions.push({ kind: 'link', label: say('welcome.updates.download', { version: status.latest.version }), url: status.latest.url, secondary: true });
            } else if (status.canInstall) {
                // Put in place by Konjugate: the download stays as the way out, and nothing else is needed.
                actions.push({ kind: 'install', label: say(failed ? 'welcome.updates.tryAgain' : 'welcome.updates.install', { version: status.latest.version }) });
                actions.push({ kind: 'link', label: say(status.source === 'appimage' ? 'welcome.updates.downloadAppImage' : 'welcome.updates.download', { version: status.latest.version }), url: status.latest.url, secondary: true });
            } else if (status.source === 'homebrew' || status.source === 'apt') {
                actions.push({ kind: 'copy', label: say('welcome.updates.copyCommand'), command: status.command }, { kind: 'link', label: say('welcome.updates.whatsNew'), url: status.latest.url, secondary: true });
                hint = say(status.source === 'apt' ? 'welcome.updates.aptLag' : 'welcome.updates.homebrewLag');
            } else if (status.source === 'appimage') {
                if (status.command) actions.push({ kind: 'copy', label: say('welcome.updates.copyCommand'), command: status.command });
                actions.push({ kind: 'link', label: say('welcome.updates.downloadAppImage'), url: status.latest.url, secondary: Boolean(status.command) });
                hint = say('welcome.updates.appImageTool');
            } else {
                actions.push({ kind: 'link', label: say('welcome.updates.download', { version: status.latest.version }), url: status.latest.url });
                hint = say('welcome.updates.packageManager');
            }
            if (!status.skipped) actions.push({ kind: 'skip', label: say('welcome.updates.skip'), version: status.latest.version });
            return {
                headline: say('welcome.updates.available', { version: status.latest.version }),
                detail: say(status.skipped ? 'welcome.updates.runningSkipped' : 'welcome.updates.running', { version: status.running }),
                command: status.canInstall ? null : status.command ?? null,
                hint, notice: failed ?? notice, actions, links
            };
        }
        default:
            // Settings › General › Updates turned the checks off: nothing was asked, and the button still asks.
            if (status.mode === 'off' && !status.error) return { headline: say('welcome.updates.checksOff'), detail: null, hint: null, notice: null, actions: [], links };
            return {
                headline: say(status.error ? 'welcome.updates.couldNotCheck' : 'welcome.updates.notChecked'),
                detail: status.error ?? say('welcome.updates.checkNow'),
                hint: null, notice: null, actions: [], links
            };
    }
}

// "Checked just now", "Checked 5 minutes ago", ... for the line under the section. null when there
// has been no successful check.
export function describeCheckedAt(checkedAt, now, say) {
    if (checkedAt === null || checkedAt === undefined) return null;
    const seconds = Math.max(0, Math.floor((now - checkedAt) / 1000));
    if (seconds < 60) return say('welcome.updates.checkedNow');
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return say('welcome.updates.checkedMinutes', { count: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return say('welcome.updates.checkedHours', { count: hours });
    return say('welcome.updates.checkedDays', { count: Math.floor(hours / 24) });
}
