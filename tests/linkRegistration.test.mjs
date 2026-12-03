/* Copyright © 2026 Zenin Easa Panthakkalakath */

// konjugate:// links ("Open this example", docs/proposals/openExampleLinks.md): which copy registers the scheme, and that every
// package Konjugate builds declares it. The packages themselves are built and tried on each system by hand (the proposal's checklist).

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { appImageLinkDesktopEntry, desktopExecArgument, linkHandlerKind } from '../src/linkHandler.mjs';
import { createPackageOptions } from '../scripts/packageElectron.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('only a copy no installer registered asks for links: the Windows zip (or a Windows copy whose links another took) and an AppImage', () => {
    assert.equal(linkHandlerKind({ platform: 'win32', windowsStore: false, packaged: true }), 'windows');
    assert.equal(linkHandlerKind({ platform: 'win32', windowsStore: true, packaged: true }), null);
    assert.equal(linkHandlerKind({ platform: 'linux', appImagePath: '/home/me/Konjugate.AppImage', packaged: true }), 'appimage');
    assert.equal(linkHandlerKind({ platform: 'linux', appImagePath: undefined, packaged: true }), null);
    assert.equal(linkHandlerKind({ platform: 'darwin', packaged: true }), null);
    assert.equal(linkHandlerKind({ platform: 'win32', packaged: false }), null);
});

test('an AppImage\'s own desktop entry opens links in that AppImage, its path quoted as the specification says', () => {
    const entry = appImageLinkDesktopEntry('/home/me/Apps/Konjugate-2.0.0-x86_64.AppImage');
    assert.match(entry, /^\[Desktop Entry\]$/m);
    assert.match(entry, /^Exec="\/home\/me\/Apps\/Konjugate-2\.0\.0-x86_64\.AppImage" %u$/m);
    assert.match(entry, /^MimeType=x-scheme-handler\/konjugate;$/m);
    assert.match(entry, /^NoDisplay=true$/m);
    // Inside the quotes ", `, $ and \ are escaped, and then (a string value) every \ is doubled and every % too.
    assert.equal(desktopExecArgument('/a b/x"y$z`w\\v%u'), '"/a b/x\\\\"y\\\\$z\\\\`w\\\\\\\\v%%u"');
    assert.throws(() => desktopExecArgument('/a\nb'));
    assert.throws(() => desktopExecArgument(''));
});

test('the macOS app declares the scheme in its Info.plist, and only there', () => {
    const options = (platform) => createPackageOptions({ platform, arch: 'arm64', appVersion: '2.0.0', icon: 'icon', name: 'Konjugate', appBundleId: 'com.konjugate.Konjugate' });
    assert.deepEqual(options('darwin').protocols, [{ name: 'Konjugate link', schemes: ['konjugate'] }]);
    assert.equal(options('win32').protocols, undefined);
    assert.equal(options('linux').protocols, undefined);
});

test('the Windows installer registers the scheme and removes it only while it still opens this copy', async () => {
    const script = await read('packaging/windows/installer.nsi');
    const install = script.slice(0, script.indexOf('Section "Uninstall"'));
    const uninstall = script.slice(script.indexOf('Section "Uninstall"'));
    assert.match(install, /WriteRegStr HKCR "konjugate" "" "URL:Konjugate"/);
    assert.match(install, /WriteRegStr HKCR "konjugate" "URL Protocol" ""/);
    assert.match(install, /WriteRegStr HKCR "konjugate\\shell\\open\\command" "" '"\$INSTDIR\\\$\{APP_NAME\}\.exe" "%1"'/);
    assert.match(uninstall, /ReadRegStr \$0 HKCR "konjugate\\shell\\open\\command" ""\n\s+StrCmp \$0 '"\$INSTDIR\\\$\{APP_NAME\}\.exe" "%1"' 0 \+2\n\s+DeleteRegKey HKCR "konjugate"/);
});

test('the MSIX package declares the scheme', async () => {
    const script = await read('scripts/createMsixPackage.mjs');
    assert.match(script, /<uap:Extension Category="windows\.protocol">\s*<uap:Protocol Name="konjugate">/);
});

test('the Snap stages the shared desktop entry, which declares the scheme', async () => {
    const snapcraft = await read('distribution/snap/snapcraft.yaml');
    assert.match(snapcraft, /source: packaging\/linux/);
    assert.match(snapcraft, /desktop: usr\/share\/applications\/com\.konjugate\.Konjugate\.desktop/);
    assert.match(await read('packaging/linux/com.konjugate.Konjugate.desktop'), /^MimeType=.*x-scheme-handler\/konjugate;/m);
});
