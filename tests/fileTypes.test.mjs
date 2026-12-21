/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The files Konjugate opens from outside (src/fileTypes.mjs): projects (.kjt), SSP and FMU files. Which copy offers what, how a default
// is read, and that every package declares the three with their icons, .kjt as Konjugate's own and the other two without claiming them.
// The packages themselves are built and tried on each system by hand, as the link registration is (tests/linkRegistration.test.mjs).

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    ALL_FILE_TYPES, FILE_TYPES, OPENED_FILE_TYPES, PACKAGE_FILE_TYPES, PROJECT_FILE_TYPE, appImageFilesDesktopEntry, defaultAppKind, defaultsStatus, macDefaultsScript, mimePackageXml,
    openedFileKind, regQueryValue
} from '../src/fileTypes.mjs';
import { createPackageOptions } from '../scripts/packageElectron.mjs';
import { fileIconSvg } from '../scripts/renderFileIcons.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const exists = (path) => existsSync(new URL(`../${path}`, import.meta.url));

test('a path is a project, an SSP, an FMU, an add-on or a plugin by its extension, in any case; anything else is none', () => {
    assert.equal(openedFileKind('/a/Pump.kjt'), 'project');
    assert.equal(openedFileKind('C:\\a\\Pump.KJT'), 'project');
    assert.equal(openedFileKind('/a/TwoFmus.ssp'), 'ssp');
    assert.equal(openedFileKind('/a/Dahlquist.FMU'), 'fmu');
    assert.equal(openedFileKind('/a/Toolbox.kja'), 'addon');
    assert.equal(openedFileKind('/a/Engine.KJP'), 'plugin');
    for (const other of ['/a/system.ssd', '/a/data.csv', '/a/kjt', '', null]) assert.equal(openedFileKind(other), null);
    // The Settings row is about files a person opens; a package is installed, so it has no default to choose.
    assert.deepEqual(FILE_TYPES.map((type) => type.kind), ['project', 'ssp', 'fmu']);
    assert.deepEqual(ALL_FILE_TYPES.map((type) => type.kind), ['project', 'ssp', 'fmu', 'addon', 'plugin']);
});

test('which copy offers to become the default, and how', () => {
    assert.equal(defaultAppKind({ platform: 'darwin', packaged: true }), 'macos');
    assert.equal(defaultAppKind({ platform: 'win32', packaged: true }), 'windows');
    assert.equal(defaultAppKind({ platform: 'linux', packaged: true, snap: undefined, flatpak: false, appImagePath: undefined }), 'linux');
    assert.equal(defaultAppKind({ platform: 'linux', packaged: true, appImagePath: '/home/me/Konjugate.AppImage', flatpak: false }), 'appimage');
    assert.equal(defaultAppKind({ platform: 'linux', packaged: true, snap: '/snap/konjugate/12', flatpak: false }), 'sandboxed');
    assert.equal(defaultAppKind({ platform: 'linux', packaged: true, flatpak: true }), 'sandboxed');
    assert.equal(defaultAppKind({ platform: 'darwin', packaged: false }), null);
});

test('a value is read from reg query\'s output, named or the key\'s default', () => {
    const userChoice = '\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.ssp\\UserChoice\r\n    ProgId    REG_SZ    com.konjugate.Ssp\r\n\r\n';
    assert.equal(regQueryValue(userChoice, 'ProgId'), 'com.konjugate.Ssp');
    assert.equal(regQueryValue(userChoice, 'Hash'), null);
    assert.equal(regQueryValue('\r\nHKEY_CLASSES_ROOT\\.fmu\r\n    (Default)    REG_SZ    FMPy.fmu\r\n'), 'FMPy.fmu');
    assert.equal(regQueryValue('\r\nHKEY_CLASSES_ROOT\\.fmu\r\n    (Default)    REG_SZ\r\n'), '');
    assert.equal(regQueryValue(null, 'ProgId'), null);
});

test('each type opens here when the system names this app for it; no app is not this one, no answer is unknown', async () => {
    const handlers = { project: 'com.konjugate', ssp: '', fmu: null };
    assert.deepEqual(await defaultsStatus((type) => handlers[type.kind], () => 'COM.konjugate'), { project: true, ssp: false, fmu: null });
    assert.deepEqual(await defaultsStatus(() => { throw new Error('no reg'); }, () => 'x'), { project: null, ssp: null, fmu: null });
});

test('macOS is asked by extension, and told to make this app the default only when given its bundle ID', () => {
    const asking = macDefaultsScript();
    assert.match(asking, /UTTypeCreatePreferredIdentifierForTag/);
    assert.match(asking, /\["project","kjt"\],\["ssp","ssp"\],\["fmu","fmu"\]/);
    assert.doesNotMatch(asking, /LSSetDefaultRoleHandlerForContentType/);
    assert.match(macDefaultsScript('com.konjugate'), /LSSetDefaultRoleHandlerForContentType\(\$\(uti\), \$\.kLSRolesAll, \$\("com\.konjugate"\)\)/);
});

test('an AppImage\'s own entry for the files opens them in that AppImage and is not listed among the applications', () => {
    const entry = appImageFilesDesktopEntry('/home/me/Apps/Konjugate-3.0.0-x86_64.AppImage');
    assert.match(entry, /^Exec="\/home\/me\/Apps\/Konjugate-3\.0\.0-x86_64\.AppImage" %f$/m);
    assert.match(entry, /^MimeType=application\/x-konjugate;application\/x-ssp;application\/x-fmu;$/m);
    assert.match(entry, /^NoDisplay=true$/m);
});

test('the Linux MIME types are the ones the packages ship, and the desktop entry offers Konjugate for all of them', async () => {
    assert.equal(await read('packaging/linux/com.konjugate.Konjugate.xml'), mimePackageXml());
    for (const type of ALL_FILE_TYPES) assert.match(mimePackageXml(), new RegExp(`<mime-type type="${type.mimeType}">[\\s\\S]*?<glob pattern="\\*\\.${type.extension}"/>`));
    assert.match(await read('packaging/linux/com.konjugate.Konjugate.desktop'), /^MimeType=application\/x-konjugate;application\/x-ssp;application\/x-fmu;application\/x-konjugate-addon;application\/x-konjugate-plugin;x-scheme-handler\/konjugate;$/m);
    const deb = await read('scripts/createDebPackage.mjs');
    assert.match(deb, /'mime', 'packages'/);
    assert.match(deb, /for \(const type of ALL_FILE_TYPES\)/);
});

test('every type has its icon, written from the app icon with a box saying which it is, at every size and in every format', async () => {
    const appIcon = await read('assets/icon.svg');
    for (const type of ALL_FILE_TYPES) {
        assert.equal(await read(`assets/fileIcons/${type.icon}.svg`), fileIconSvg(appIcon, type.iconBox), `${type.icon}.svg is out of date: run node scripts/renderFileIcons.mjs`);
        assert.match(fileIconSvg(appIcon, type.iconBox), new RegExp(`>${type.iconBox.label}</text>`));
        for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) assert.ok(exists(`assets/icons/files/${type.icon}/${size}.png`), `${type.icon} ${size}.png`);
        for (const file of [`assets/icons/files/${type.icon}.icns`, `assets/icons/files/${type.icon}.ico`, `assets/icons/msix/${type.msixLogo}`]) assert.ok(exists(file), file);
    }
});

test('the macOS app declares .kjt, .kja and .kjp as its own and .ssp and .fmu as types it can open, each with its icon', () => {
    const options = (platform) => createPackageOptions({ platform, arch: 'arm64', appVersion: '3.0.0', icon: 'icon', name: 'Konjugate', appBundleId: 'com.konjugate' });
    const info = options('darwin').extendInfo;
    const documentTypes = Object.fromEntries(info.CFBundleDocumentTypes.map((entry) => [entry.CFBundleTypeExtensions[0], entry]));
    assert.equal(documentTypes.kjt.LSHandlerRank, 'Owner');
    assert.equal(documentTypes.kjt.CFBundleTypeIconFile, 'kjt.icns');
    for (const type of OPENED_FILE_TYPES) {
        assert.equal(documentTypes[type.extension].LSHandlerRank, 'Alternate');
        assert.deepEqual(documentTypes[type.extension].LSItemContentTypes, [type.uti]);
        assert.equal(documentTypes[type.extension].CFBundleTypeIconFile, `${type.icon}.icns`);
    }
    assert.deepEqual(info.UTImportedTypeDeclarations.map((entry) => entry.UTTypeIdentifier), OPENED_FILE_TYPES.map((type) => type.uti));
    for (const type of PACKAGE_FILE_TYPES) {
        assert.equal(documentTypes[type.extension].LSHandlerRank, 'Owner');
        assert.equal(documentTypes[type.extension].CFBundleTypeIconFile, `${type.icon}.icns`);
    }
    assert.deepEqual(info.UTExportedTypeDeclarations.map((entry) => entry.UTTypeIdentifier), [PROJECT_FILE_TYPE, ...PACKAGE_FILE_TYPES].map((type) => type.uti));
    for (const type of ALL_FILE_TYPES) assert.ok(options('darwin').extraResource.includes(`assets/icons/files/${type.icon}.icns`));
    for (const type of ALL_FILE_TYPES) assert.ok(options('win32').extraResource.includes(`assets/icons/files/${type.icon}.ico`));
    assert.equal(options('linux').extraResource.some((path) => path.startsWith('assets/icons/files/')), false);
});

test('the Windows installer offers Konjugate for .ssp and .fmu, takes either only when no program has it, and gives back only what it took', async () => {
    const script = await read('packaging/windows/installer.nsi');
    const install = script.slice(0, script.indexOf('Section "Uninstall"'));
    const uninstall = script.slice(script.indexOf('Section "Uninstall"'));
    assert.match(install, /WriteRegStr HKCR "\$\{APP_ID\}\.Project\\DefaultIcon" "" "\$INSTDIR\\resources\\kjt\.ico"/);
    for (const [progId, extension] of [['Ssp', 'ssp'], ['Fmu', 'fmu']]) {
        assert.match(install, new RegExp(`WriteRegStr HKCR "\\$\\{APP_ID\\}\\.${progId}\\\\DefaultIcon" "" "\\$INSTDIR\\\\resources\\\\${extension}\\.ico"`));
        assert.match(install, new RegExp(`WriteRegStr HKCR "\\.${extension}\\\\OpenWithProgids" "\\$\\{APP_ID\\}\\.${progId}" ""`));
        assert.match(install, new RegExp(`ReadRegStr \\$0 HKCR "\\.${extension}" ""\\n\\s+StrCmp \\$0 "" 0 \\+2\\n\\s+WriteRegStr HKCR "\\.${extension}" "" "\\$\\{APP_ID\\}\\.${progId}"`));
        assert.match(install, new RegExp(`Capabilities\\\\FileAssociations" "\\.${extension}" "\\$\\{APP_ID\\}\\.${progId}"`));
        assert.match(uninstall, new RegExp(`DeleteRegValue HKCR "\\.${extension}\\\\OpenWithProgids" "\\$\\{APP_ID\\}\\.${progId}"`));
        assert.match(uninstall, new RegExp(`StrCmp \\$0 "\\$\\{APP_ID\\}\\.${progId}" 0 \\+2\\n\\s+WriteRegStr HKCR "\\.${extension}" "" ""`));
    }
    for (const [progId, extension] of [['Addon', 'kja'], ['Plugin', 'kjp']]) {
        assert.match(install, new RegExp(`WriteRegStr HKCR "\\.${extension}" "" "\\$\\{APP_ID\\}\\.${progId}"`));
        assert.match(install, new RegExp(`WriteRegStr HKCR "\\$\\{APP_ID\\}\\.${progId}\\\\DefaultIcon" "" "\\$INSTDIR\\\\resources\\\\${extension}\\.ico"`));
        assert.match(uninstall, new RegExp(`StrCmp \\$0 "\\$\\{APP_ID\\}\\.${progId}" 0 \\+2\\n\\s+DeleteRegKey HKCR "\\.${extension}"`));
    }
    assert.match(install, /WriteRegStr HKLM "Software\\RegisteredApplications" "\$\{APP_NAME\}" "Software\\\$\{APP_ID\}\\Capabilities"/);
    assert.match(uninstall, /DeleteRegValue HKLM "Software\\RegisteredApplications" "\$\{APP_NAME\}"/);
});

test('the MSIX package declares every type, each with its logo', async () => {
    const script = await read('scripts/createMsixPackage.mjs');
    assert.match(script, /<uap:FileTypeAssociation Name="kjt">[\s\S]*?<uap:Logo>Assets\\\\\$\{PROJECT_FILE_TYPE\.msixLogo\}<\/uap:Logo>/);
    assert.match(script, /\$\{\[\.\.\.OPENED_FILE_TYPES, \.\.\.PACKAGE_FILE_TYPES\]\.map\(\(type\) => `\s*<uap:Extension Category="windows\.fileTypeAssociation">\s*<uap:FileTypeAssociation Name="\$\{type\.extension\}">/);
});
