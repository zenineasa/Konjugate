/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Which copy of Konjugate opens konjugate:// links ("Open this example", docs/proposals/openExampleLinks.md). An installed copy is
// registered by its package: Info.plist on macOS, the installer on Windows, the desktop entry of the .deb, the Snap and the Flatpak. Two
// kinds of copy have no installer and ask instead, from Settings › General: the Windows zip (and an installed copy whose links another
// copy took), and an AppImage that no integrator installed. What is written for an AppImage is worked out here; src/main.mjs does it.

export const LINK_SCHEME = 'konjugate';
export const APPIMAGE_LINK_DESKTOP_FILE = 'com.konjugate.Konjugate.AppImage.desktop';

// 'windows', 'appimage', or null when this copy needs no button (macOS, the Store, a .deb or Snap, a development run).
export function linkHandlerKind({ platform = process.platform, windowsStore = process.windowsStore, appImagePath = process.env.APPIMAGE, packaged = true } = {}) {
    if (!packaged) return null;
    if (platform === 'win32' && !windowsStore) return 'windows';
    if (platform === 'linux' && typeof appImagePath === 'string' && appImagePath !== '') return 'appimage';
    return null;
}

// The AppImage's path as an Exec= argument: quoted, with ", `, $ and \ escaped inside the quotes, then every \ doubled and every %
// doubled, as a desktop entry's string values want (Desktop Entry Specification, "The Exec key").
export function desktopExecArgument(path) {
    if (typeof path !== 'string' || path === '' || /[\r\n]/.test(path)) throw new Error('The AppImage path cannot go into a desktop entry.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    const quoted = `"${path.replace(/["`$\\]/g, (character) => `\\${character}`)}"`;
    return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%');
}

// The desktop entry an AppImage writes into ~/.local/share/applications to open links: not shown among the applications (the
// AppImage stays what the person starts it from), only the handler for konjugate://.
export function appImageLinkDesktopEntry(appImagePath) {
    return [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Konjugate',
        'Comment=Opens "Open this example" links in this Konjugate AppImage',
        `Exec=${desktopExecArgument(appImagePath)} %u`,
        'Icon=com.konjugate.Konjugate',
        'Terminal=false',
        'NoDisplay=true',
        `MimeType=x-scheme-handler/${LINK_SCHEME};`,
        ''
    ].join('\n');
}
