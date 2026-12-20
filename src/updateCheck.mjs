/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isNewerVersion } from './versionCompare.mjs';

export { isNewerVersion };

const releasesEndpoint = 'https://api.github.com/repos/zenineasa/Konjugate/releases/latest';

// Matches the installer filenames the Makefile actually produces (see packageMacos/
// packageWindows/packageLinux in the Makefile): *.dmg, *-setup.exe, *.AppImage.
const platformAssetPatterns = {
    darwin: /\.dmg$/i,
    win32: /\.exe$/i,
    linux: /\.AppImage$/i
};

// GitHub's latest release, as { version, url, assetNames }, or a thrown error (no network, a rate
// limit, a bad status). Says nothing about whether it is newer: that is isNewerVersion's job.
// KONJUGATE_UPDATE_SERVER (for testing updates end to end, docs/proposals/autoUpdates.md): a stand-in for GitHub, asked for
// <server>/releases/latest and for a release's files at <server>/v<version>/. It weakens nothing: an update is still put in place only
// when its manifest is signed with the keys the app carries, and whoever can set this already runs code as the person.
export const updateServer = () => (process.env.KONJUGATE_UPDATE_SERVER ? process.env.KONJUGATE_UPDATE_SERVER.replace(/\/$/, '') : null);

export async function fetchLatestRelease({ fetchImpl = fetch, endpoint = updateServer() ? `${updateServer()}/releases/latest` : releasesEndpoint } = {}) {
    const response = await fetchImpl(endpoint, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`); // i18n-ignore: logged when the check for a new version fails, never shown
    const release = await response.json();
    return {
        version: typeof release.tag_name === 'string' ? release.tag_name.replace(/^v/, '') : null,
        url: release.html_url,
        assetNames: (release.assets ?? []).map((asset) => asset.name)
    };
}

// Whether the release has an installer for this platform. A release can exist a while before every
// platform's build is attached to it, and announcing one with nothing to download helps no one.
export function hasInstallerFor(release, platform = process.platform) {
    const pattern = platformAssetPatterns[platform];
    return pattern ? release.assetNames.some((name) => pattern.test(name)) : false;
}

// ---- Where this copy of Konjugate was installed from, and what to tell the person about updating.
// See docs/updates.md for the reasoning behind each of these.

// Homebrew leaves a folder per installed cask in its Caskroom. These are its standard locations
// (Apple silicon, Intel, Linux), plus HOMEBREW_PREFIX when it is set -- it usually isn't for an app
// launched from Finder, which is why fixed paths are needed at all.
export function homebrewCaskroomCandidates({ platform = process.platform, home = homedir(), env = process.env } = {}) {
    const paths = [];
    if (env.HOMEBREW_PREFIX) paths.push(join(env.HOMEBREW_PREFIX, 'Caskroom', 'konjugate'));
    if (platform === 'darwin') paths.push('/opt/homebrew/Caskroom/konjugate', '/usr/local/Caskroom/konjugate');
    if (platform === 'linux') paths.push('/home/linuxbrew/.linuxbrew/Caskroom/konjugate', join(home, '.linuxbrew', 'Caskroom', 'konjugate'));
    return paths;
}

// The copy that is running, as a cask would list it: the .app bundle on macOS (from the executable inside it), the AppImage file on Linux.
export function runningAppPath({ platform = process.platform, execPath = process.execPath, appImagePath = process.env.APPIMAGE } = {}) {
    if (platform === 'darwin') {
        const bundle = /^(.*?\.app)\/Contents\/MacOS\//.exec(String(execPath));
        return bundle ? bundle[1] : null;
    }
    if (platform === 'linux') return typeof appImagePath === 'string' && appImagePath !== '' ? appImagePath : null;
    return null;
}

// Whether `brew install --cask konjugate` installed the copy that is running, not only some copy on this machine: Homebrew keeps, for each
// version it installed, an entry in Caskroom/konjugate/<version>/, which on macOS links to where it put the app (/Applications/Konjugate.app,
// or the --appdir given) and on Linux is the AppImage itself. A Caskroom left by an install since replaced by a DMG, or a copy run from
// elsewhere beside one Homebrew installed, is not Homebrew's (it would be shown `brew upgrade` for another copy, and kept from updating
// itself). On macOS a DMG's app goes where the cask's went, so the cask's old entry still points at it: the entry counts only when its
// version folder is the running `version` (`brew upgrade` moves the entry to each version it installs; a DMG over a cask leaves the
// cask's own version behind). Homebrew casks only exist for macOS and Linux here, so nothing is checked on other platforms.
export function isHomebrewCask({ platform = process.platform, home, env, appPath = runningAppPath({ platform }), version = null, exists = existsSync, list = readdirSync, resolve = realpathSync } = {}) {
    if ((platform !== 'darwin' && platform !== 'linux') || !appPath) return false;
    let running;
    try {
        running = resolve(appPath);
    } catch {
        return false;
    }
    return homebrewCaskroomCandidates({ platform, home, env }).some((caskroom) => {
        try {
            if (!exists(caskroom)) return false;
            const root = resolve(caskroom);
            const versions = list(caskroom).filter((folder) => !folder.startsWith('.') && (!version || folder === version));
            if (running.startsWith(`${root}/`)) return versions.some((folder) => running.startsWith(`${resolve(join(caskroom, folder))}/`));
            return versions.some((folder) => list(join(caskroom, folder)).some((entry) => {
                try {
                    return resolve(join(caskroom, folder, entry)) === running;
                } catch {
                    return false;
                }
            }));
        } catch {
            return false;
        }
    });
}

// Whether this machine's copy came from Konjugate's apt repository: the .deb installs the app in /usr/lib/konjugate, and the
// ReadMe's steps add the repository as /etc/apt/sources.list.d/konjugate.sources. A .deb downloaded by hand has no source for apt
// to update it from, so it is not counted (it is 'other', and gets the download).
export const aptAppDirectory = '/usr/lib/konjugate';
export const aptSourceFile = '/etc/apt/sources.list.d/konjugate.sources';
export function isAptInstall({ platform = process.platform, execPath = process.execPath, exists = existsSync } = {}) {
    if (platform !== 'linux' || !String(execPath).startsWith(`${aptAppDirectory}/`)) return false;
    try {
        return exists(aptSourceFile);
    } catch {
        return false;
    }
}

// How this copy of Konjugate was installed, as far as the app can tell: 'store' (Microsoft Store /
// MSIX), 'macAppStore', 'snap', 'flatpak', 'homebrew' (a Homebrew cask), 'appimage' (running from an
// AppImage), 'apt' (Konjugate's apt repository), or 'other' (an installer, a DMG, Chocolatey, a .deb
// downloaded by hand -- none of which leave anything the app can tell apart). Electron sets
// process.windowsStore for a Store app and process.mas for a Mac App Store one, snapd sets SNAP, a
// Flatpak has FLATPAK_ID and /.flatpak-info, and the AppImage runtime sets APPIMAGE to the file it is
// running. Homebrew is checked before the AppImage: a Linux cask install is an AppImage too, but
// `brew upgrade` is the right way to update it. A store or snapd updates its copy itself, so those come first.
// 'development' is a run from a checkout (`packaged` false: Electron's app.isPackaged), never installed at all, whatever else this machine
// has installed (a Homebrew cask beside it made a report say "Installed from: Homebrew").
export function installSource({
    platform = process.platform, windowsStore = process.windowsStore, macAppStore = process.mas, snap = process.env.SNAP,
    flatpak = Boolean(process.env.FLATPAK_ID) || (platform === 'linux' && existsSync('/.flatpak-info')), appImagePath = process.env.APPIMAGE,
    version = null, homebrew = isHomebrewCask({ platform, version }), apt = isAptInstall({ platform }), packaged = true
} = {}) {
    if (!packaged) return 'development';
    if (platform === 'win32' && Boolean(windowsStore)) return 'store';
    if (platform === 'darwin' && Boolean(macAppStore)) return 'macAppStore';
    if (platform === 'linux' && typeof snap === 'string' && snap !== '') return 'snap';
    if (platform === 'linux' && Boolean(flatpak)) return 'flatpak';
    if (Boolean(homebrew) && (platform === 'darwin' || platform === 'linux')) return 'homebrew';
    if (platform === 'linux' && typeof appImagePath === 'string' && appImagePath !== '') return 'appimage';
    if (platform === 'linux' && Boolean(apt)) return 'apt';
    return 'other';
}

// The install sources a store updates by itself (the Microsoft Store, the Mac App Store, snapd, Flatpak's remote): no request is made,
// no badge is shown, and the Updates section says who delivers updates instead.
export const storeSources = Object.freeze(['store', 'macAppStore', 'snap', 'flatpak']);
export const deliveredByStore = (source) => storeSources.includes(source);

// Whether the "Update available" notice should be shown at all. A Store install is updated by the
// Store, and the GitHub release it would point at is both too early (the Store certifies for up to
// three business days after the release exists) and the wrong thing to install (a second copy
// alongside the Store one), so it gets no notice and the check does not even make its request.
export function shouldCheckForUpdates(source) {
    return !deliveredByStore(source);
}

// POSIX single-quoting, so a path with spaces, quotes, $ or backticks is pasted into a terminal as
// one literal word.
export function shellQuote(text) {
    return `'${String(text).replaceAll("'", "'\\''")}'`;
}

// The command worth putting in front of the person, or null when "View Release" is the right action.
// Homebrew: the only correct way to update a cask. apt: the repository's own upgrade, of this package only. AppImage: AppImageUpdate's command-line tool,
// which reads the update information built into the AppImage (the tool is a separate download, so
// the notice says so).
export function updateCommand(source, { appImagePath } = {}) {
    if (source === 'homebrew') return 'brew upgrade --cask konjugate';
    if (source === 'apt') return 'sudo apt update && sudo apt install --only-upgrade konjugate'; // i18n-ignore: a shell command, typed as it is
    if (source === 'appimage' && typeof appImagePath === 'string' && appImagePath !== '') return `appimageupdatetool ${shellQuote(appImagePath)}`;
    return null;
}

// ---- When to check, and when to show the badge (docs/updates.md, "When it checks")

export const checkIntervalMs = 24 * 60 * 60 * 1000;
export const retryThrottleMs = 15 * 60 * 1000;

// Whether a check should run now: on the very first call, or when the last SUCCESSFUL check is at
// least a day old -- but never within retryThrottleMs of the last attempt, successful or not, so an
// offline laptop is not retried on every click. Times are milliseconds (Date.now()); null means
// "never".
export function isCheckDue({ now, lastSuccess = null, lastAttempt = null, intervalMs = checkIntervalMs, throttleMs = retryThrottleMs }) {
    if (lastAttempt !== null && now - lastAttempt < throttleMs) return false;
    return lastSuccess === null || now - lastSuccess >= intervalMs;
}

// Whether the title bar badge should show: there is a release newer than the one running that has
// an installer for this platform (the caller only passes such a release as `latest`), and the person
// has not skipped exactly that version. A newer version than the skipped one shows it again.
export function shouldShowBadge({ latest, running, skipped = null }) {
    if (!latest || !isNewerVersion(latest.version, running)) return false;
    return latest.version !== skipped;
}
