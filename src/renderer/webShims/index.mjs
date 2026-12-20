/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Bootstrap for the web shell (docs/proposals/webEdition.md, phase 3): assigns every window.*
// global renderer.mjs expects, synchronously, at this module's own top level. Must run to
// completion before renderer.mjs's <script type=module> does -- module scripts execute in
// document order (see indexWeb.html), and renderer.mjs itself calls window.engine.onUpdate/
// .onComplete/.onError at ITS OWN top level, so window.engine has to already be a complete
// object by then, not lazily attached.

import engine from './engine.mjs';
import projectFiles, { setPendingDroppedFile } from './projectFiles.mjs';
import { componentFiles } from './componentFiles.mjs';
import providerEditor from './providerEditor.mjs';
import { installOffline } from './offline.mjs';
import { assistantDocuments } from './documents.mjs';
import { version } from './buildInfo.mjs';
import {
    addons, aiProviders, launcherHost, applicationInfo, componentLibrary, diagnostics, extensions,
    firstSteps, helpFeedback, i18n, inputBindings, modelClipboard, ownershipDefaults, providerToolchains, shapeLibrary, tour, tutorials, uiZoom, windowControls
} from './misc.mjs';

window.engine = engine;
window.projectFiles = projectFiles;
window.componentFiles = componentFiles;
window.uiZoom = uiZoom;
window.windowControls = windowControls;
window.applicationInfo = applicationInfo;
window.diagnostics = diagnostics;
window.helpFeedback = helpFeedback;
window.extensions = extensions;
window.shapeLibrary = shapeLibrary;
window.componentLibrary = componentLibrary;
window.providerEditor = providerEditor;
window.providerToolchains = providerToolchains;
window.ownershipDefaults = ownershipDefaults;
window.inputBindings = inputBindings;
window.modelClipboard = modelClipboard;
window.aiProviders = aiProviders;
window.assistantDocuments = assistantDocuments;
window.addons = addons;
window.launcherHost = launcherHost;
window.i18n = i18n;
window.tour = tour;
window.tutorials = tutorials;
window.firstSteps = firstSteps;

// Drag-drop project load: reuses openProject()'s real flow (its confirmDiscard() check included)
// by stashing the dropped file's bytes for projectFiles.open() to pick up, then synthesizing a
// click on the toolbar's real #loadButton (wired directly to openProject in renderer.mjs) --
// avoids needing to import or fork renderer.mjs's module-local loadOpenedProjectFile()/
// openProject() functions.
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', async (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    setPendingDroppedFile(new Uint8Array(await file.arrayBuffer()), file.name);
    document.getElementById('loadButton')?.click();
});

// A dismissible banner framing this as a lightweight trial and pointing to the desktop app for
// the full experience, plus an honest summary of what's not here yet (styles.css gates
// .webEditionBanner's visibility to [data-web-edition], so this is inert in the desktop app even
// if it were ever reached there, which it isn't -- this module is only loaded by the web shell's
// own index.html). "Encrypted projects" is deliberately not in the unavailable list -- real since
// phase 3 (src/browserProjectCodec.mjs) -- this list should only ever name things still genuinely
// missing, not carry forward a claim once it's stopped being true.
const banner = document.createElement('div');
banner.className = 'webEditionBanner';
// A phone is shown the short form (the phone block of styles.css), so the first screen is mostly the model. Its words are
// put in by src/renderer/startLanguage.mjs, which translates every data-i18n element once the language is loaded, after this.
banner.innerHTML = '<span><span class="webEditionBannerFull" data-i18n="web.banner.trial"></span>' +
    '<span class="webEditionBannerShort" data-i18n="web.banner.trialShort"></span>' +
    '<span class="webEditionBannerDetail" data-i18n="web.banner.missing"></span>' +
    '<span class="webEditionBannerFull" data-i18n="web.banner.forFull"></span><a href="https://github.com/zenineasa/Konjugate/releases/latest" target="_blank" ' +
    'rel="noopener" data-i18n="web.banner.download"></a><span class="webEditionBannerFull" data-i18n="web.banner.end"></span></span>' +
    '<button type="button" data-dismiss data-i18n-attr="aria-label:web.banner.dismiss">×</button>';
// The offline button lives in the banner while there is one, and in a hidden holder after it is dismissed, so the phone menu (which
// presses the real button) can still reach it.
const dismissButton = banner.querySelector('button[data-dismiss]');
const offlineHolder = document.createElement('div');
offlineHolder.hidden = true;
document.body.append(offlineHolder);
const offline = installOffline({ host: offlineHolder, version });
if (offline) banner.insertBefore(offline.button, dismissButton);
dismissButton.addEventListener('click', () => {
    if (offline) offlineHolder.append(offline.button);
    banner.remove();
});
document.body.prepend(banner);
