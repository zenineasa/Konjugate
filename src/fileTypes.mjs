/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The files Konjugate opens from outside: its own projects (.kjt), and besides them an SSP opens as File › Open opens one, an FMU as a new
// project with the FMU placed on an otherwise empty canvas. Each package registers these two as types Konjugate can open, never claiming
// them from another app: on macOS with the rank Alternate, on Windows among a file's Open with programs (taking the file only when no
// program has it), on Linux by a MIME type of their own. Which app opens them by default stays the person's choice, made in the
// operating system or from Settings › General (defaultAppKind, below; src/main.mjs does it). Shared by the packaging (scripts/
// packageElectron.mjs, packaging/), the icons (scripts/renderFileIcons.mjs) and the app.

import { desktopExecArgument } from './linkHandler.mjs';

export const OPENED_FILE_TYPES = Object.freeze([
    Object.freeze({
        kind: 'ssp', extension: 'ssp', name: 'SSP system', mimeType: 'application/x-ssp', uti: 'org.ssp-standard.ssp', progId: 'com.konjugate.Ssp',
        icon: 'ssp', msixLogo: 'SspFile.png', iconBox: Object.freeze({ label: 'SSP', fill: '#64e6d3' })
    }),
    Object.freeze({
        kind: 'fmu', extension: 'fmu', name: 'Functional Mock-up Unit', mimeType: 'application/x-fmu', uti: 'org.fmi-standard.fmu', progId: 'com.konjugate.Fmu',
        icon: 'fmu', msixLogo: 'FmuFile.png', iconBox: Object.freeze({ label: 'FMU', fill: '#5ca9f8' })
    })
]);

// Konjugate's own projects: registered as Konjugate's (macOS rank Owner, the extension taken by the installer), with an icon of their own
// and the same row in Settings for a copy whose projects another copy or app took.
export const PROJECT_FILE_TYPE = Object.freeze({
    kind: 'project', extension: 'kjt', name: 'Konjugate Project', mimeType: 'application/x-konjugate', uti: 'com.konjugate.kjt', progId: 'com.konjugate.Project',
    icon: 'kjt', msixLogo: 'KjtFile.png', iconBox: Object.freeze({ label: 'KJT', fill: '#e8f1ff' })
});
// The files a person opens, its own first: the ones Settings › General can make Konjugate the default for.
export const FILE_TYPES = Object.freeze([PROJECT_FILE_TYPE, ...OPENED_FILE_TYPES]);
// Konjugate's packages, add-ons (.kja) and engine plugins (.kjp): registered as Konjugate's, with icons of their own. Opened from outside,
// one is offered for installing in the window in front, with the review Extensions › Install package… shows, and installed only when the
// person says so (src/main.mjs). Not in the Settings row: a package is installed, not opened, so there is no default to choose.
export const PACKAGE_FILE_TYPES = Object.freeze([
    Object.freeze({
        kind: 'addon', extension: 'kja', name: 'Konjugate Add-on', mimeType: 'application/x-konjugate-addon', uti: 'com.konjugate.kja', progId: 'com.konjugate.Addon',
        icon: 'kja', msixLogo: 'KjaFile.png', iconBox: Object.freeze({ label: 'KJA', fill: '#ffcf70' })
    }),
    Object.freeze({
        kind: 'plugin', extension: 'kjp', name: 'Konjugate Plugin', mimeType: 'application/x-konjugate-plugin', uti: 'com.konjugate.kjp', progId: 'com.konjugate.Plugin',
        icon: 'kjp', msixLogo: 'KjpFile.png', iconBox: Object.freeze({ label: 'KJP', fill: '#ff9f80' })
    })
]);
// Every type the packages register and give an icon.
export const ALL_FILE_TYPES = Object.freeze([...FILE_TYPES, ...PACKAGE_FILE_TYPES]);

export const DESKTOP_FILE = 'com.konjugate.Konjugate.desktop';
// The desktop entry an AppImage writes for its files when the person asks (as src/linkHandler.mjs writes one for links).
export const APPIMAGE_FILES_DESKTOP_FILE = 'com.konjugate.Konjugate.AppImageFiles.desktop';
export const MIME_PACKAGE_FILE = 'com.konjugate.Konjugate.xml';

// 'project', 'ssp', 'fmu', 'addon', 'plugin', or null for a path Konjugate does not open this way.
export function openedFileKind(path) {
    if (typeof path !== 'string') return null;
    const lower = path.toLowerCase();
    return ALL_FILE_TYPES.find((type) => lower.endsWith(`.${type.extension}`))?.kind ?? null;
}

// How this copy offers to open projects, SSP and FMU files by default, for Settings › General:
//   'macos'     Launch Services, asked to make this app the default (the package registered the types);
//   'windows'   Windows settings, opened at Default apps (Windows lets no app make itself the default);
//   'linux'     xdg-mime, for a copy whose package installed the desktop entry (.deb, apt);
//   'appimage'  as 'linux', after writing the types, icons and a desktop entry into the home folder, as the link handler does;
//   'sandboxed' a Snap or Flatpak, which cannot change it from inside: the row says how to choose it in the file manager;
//   null        no row (a development run).
export function defaultAppKind({ platform = process.platform, snap = process.env.SNAP, flatpak = Boolean(process.env.FLATPAK_ID), appImagePath = process.env.APPIMAGE, packaged = true } = {}) {
    if (!packaged) return null;
    if (platform === 'darwin') return 'macos';
    if (platform === 'win32') return 'windows';
    if (platform !== 'linux') return null;
    if ((typeof snap === 'string' && snap !== '') || flatpak) return 'sandboxed';
    if (typeof appImagePath === 'string' && appImagePath !== '') return 'appimage';
    return 'linux';
}

// What `reg query <key> /v <name>` (or /ve, name null) printed: the value's data, or null.
export function regQueryValue(stdout, name = null) {
    if (typeof stdout !== 'string') return null;
    for (const line of stdout.split(/\r?\n/)) {
        const match = /^\s+(.+?)\s{4}(REG_[A-Z_]+)\s{4}(.*)$/.exec(line) ?? /^\s+(.+?)\s{4}(REG_[A-Z_]+)\s*$/.exec(line);
        if (!match) continue;
        const valueName = match[1];
        if (name === null ? (valueName === '(Default)' || valueName === '(Standard)' || valueName.startsWith('(')) : valueName.toLowerCase() === name.toLowerCase()) return (match[3] ?? '').trim();
    }
    return null;
}

// Whether each type opens in this copy by default, from the handler the system names for it: { project: true|false|null, ssp: …, fmu: … } (null:
// the system did not say). `handlerOf(type)` gives the system's answer: a bundle ID on macOS, a ProgID on Windows, a desktop file on
// Linux; `ours(type)` the answer that means this app.
export async function defaultsStatus(handlerOf, ours) {
    const status = {};
    for (const type of FILE_TYPES) {
        const handler = await Promise.resolve().then(() => handlerOf(type)).catch(() => null);
        // No answer: unknown. An empty one: no app, so not this one.
        if (typeof handler !== 'string') status[type.kind] = null;
        else status[type.kind] = handler !== '' && handler.toLowerCase() === String(ours(type)).toLowerCase();
    }
    return status;
}

// The shared-mime-info package of the types (packaging/linux/com.konjugate.Konjugate.xml is this text, checked by its test).
export function mimePackageXml() {
    const types = ALL_FILE_TYPES.flatMap((type) => [
        `  <mime-type type="${type.mimeType}">`,
        `    <comment>${type.name}</comment>`,
        ...(type.kind === 'project' ? [] : ['    <sub-class-of type="application/zip"/>']),
        `    <icon name="${type.mimeType.replace('/', '-')}"/>`,
        `    <glob pattern="*.${type.extension}"/>`,
        '  </mime-type>'
    ]);
    return ['<?xml version="1.0" encoding="UTF-8"?>', '<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->', '<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">', ...types, '</mime-info>', ''].join('\n');
}

// The desktop entry an AppImage writes into ~/.local/share/applications to open projects, SSP and FMU files, when the person asks: not
// shown among the applications (the AppImage stays what the person starts it from), only the handler of the three types.
export function appImageFilesDesktopEntry(appImagePath) {
    return [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Konjugate',
        'Comment=Opens projects, SSP and FMU files in this Konjugate AppImage',
        `Exec=${desktopExecArgument(appImagePath)} %f`,
        'Icon=com.konjugate.Konjugate',
        'Terminal=false',
        'NoDisplay=true',
        `MimeType=${FILE_TYPES.map((type) => `${type.mimeType};`).join('')}`,
        ''
    ].join('\n');
}

// What macOS's Launch Services is asked, as a JavaScript for Automation script run by osascript: for each type, the type its extension
// has on this Mac (Konjugate's declaration, or another app's that comes first) and the app that opens it by default; with `bundleId`, that
// app made the default first. Prints JSON: { project: { uti, handler }, ssp: …, fmu: … }.
export function macDefaultsScript(bundleId = null) {
    const extensions = JSON.stringify(FILE_TYPES.map((type) => [type.kind, type.extension]));
    return [
        "ObjC.import('CoreServices');",
        'function js(ref) { if (!ref) return null; const object = ObjC.castRefToObject(ref); return object.isNil() ? null : object.js; }',
        'const out = {};',
        `for (const [kind, extension] of ${extensions}) {`,
        "    const uti = js($.UTTypeCreatePreferredIdentifierForTag($('public.filename-extension'), $(extension), null));",
        bundleId ? `    if (uti) $.LSSetDefaultRoleHandlerForContentType($(uti), $.kLSRolesAll, $(${JSON.stringify(bundleId)}));` : '',
        '    out[kind] = { uti, handler: uti ? js($.LSCopyDefaultRoleHandlerForContentType($(uti), $.kLSRolesAll)) : null };',
        '}',
        'JSON.stringify(out);'
    ].filter(Boolean).join('\n');
}
