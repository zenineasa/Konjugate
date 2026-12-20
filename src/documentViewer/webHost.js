/* Copyright © 2026 Zenin Easa Panthakkalakath */

// In the web edition the viewer is a frame over the page (src/renderer/webShims/documents.mjs, docs/proposals/assistantDocuments.md
// stage 5), with no preload: what the desktop's preload gives the page, the page that opened the frame gives instead. A classic script,
// so it runs before viewer.mjs and the window's language module. On the desktop the preload has given them and this does nothing.
(() => {
    if (window.documentViewer || window.parent === window) return;
    let host = null;
    try { host = window.parent.konjugateDocumentViewerHost ?? null; } catch { /* another site's page: nothing to take */ }
    if (!host) return;
    window.documentViewer = host.viewer;
    window.windowControls = host.windowControls;
    if (host.i18n) window.i18n = { atStart: () => host.i18n.atStart() };
    document.documentElement.setAttribute('data-embedded', '');
})();
