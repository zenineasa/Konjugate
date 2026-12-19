/* Copyright © 2026 Zenin Easa Panthakkalakath */

const { contextBridge, ipcRenderer } = require('electron');

// The app's language, chosen by the main process before this window opened (src/renderer/startLanguage.mjs).
const languageAtStart = ipcRenderer.sendSync('languageAtStart');
contextBridge.exposeInMainWorld('i18n', Object.freeze({
    atStart: () => languageAtStart
}));

contextBridge.exposeInMainWorld('windowControls', Object.freeze({
    minimize: () => ipcRenderer.send('windowMinimize'),
    toggleMaximize: () => ipcRenderer.send('windowMaximizeToggle'),
    close: () => ipcRenderer.send('windowClose'),
    onMaximizedChange: (callback) => ipcRenderer.on('windowMaximizedChange', (_event, value) => callback(value))
}));

// The document this window shows, which the main process chose when it opened the window: the page knows no path and asks for nothing
// by name, so it reads only that document.
contextBridge.exposeInMainWorld('documentViewer', Object.freeze({
    // { name, kind ('pdf' | 'picture'), bytes, sha256, page, quote, onPicture } or { name, error }.
    content: () => ipcRenderer.invoke('documentViewerContent'),
    // The document's fingerprint as it is now, to see whether it changed since the window read it.
    fingerprint: () => ipcRenderer.invoke('documentViewerFingerprint'),
    // The same document asked for again, at another page or quote: { page, quote, onPicture }.
    onShow: (callback) => ipcRenderer.on('documentViewerShow', (_event, place) => callback(place)),
    openOutside: () => ipcRenderer.invoke('documentViewerOpenOutside')
}));
