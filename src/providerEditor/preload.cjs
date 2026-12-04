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

contextBridge.exposeInMainWorld('providerEditorWindow', Object.freeze({
    onContent: (callback) => ipcRenderer.on('providerEditorContent', (_event, payload) => callback(payload)),
    onDraft: (callback) => ipcRenderer.on('providerEditorDraft', (_event, payload) => callback(payload)),
    validate: (source, kind) => ipcRenderer.invoke('providerEditorValidate', { source, kind }),
    // A module a Python program imports that Konjugate's Python lacks, installed into it for this program's project.
    installPython: (packages) => ipcRenderer.invoke('providerEditorInstallPython', packages),
    // Or this computer's Python, which has it: chosen in Settings › Providers › Python for every program.
    useComputerPython: () => ipcRenderer.invoke('providerEditorUseComputerPython'),
    apply: (source, target) => ipcRenderer.invoke('providerEditorApply', { source, target }),
    test: (source, kind, request) => ipcRenderer.invoke('providerEditorTest', { source, kind, request }),
    describe: (source, kind, inputs) => ipcRenderer.invoke('providerEditorDescribe', { source, kind, inputs }),
    request: (action, target, payload) => ipcRenderer.invoke('providerEditorRequest', { action, target, payload }),
    // A link out (hover's "Writing a program ›"): the app opens only links on its own allowed list.
    openExternal: (url) => ipcRenderer.invoke('applicationOpenExternal', url),
    setDirty: (dirty) => ipcRenderer.send('providerEditorDirty', Boolean(dirty)),
    reportStatus: (status) => ipcRenderer.send('providerEditorStatus', status),
    onCloseRequest: (callback) => ipcRenderer.on('providerEditorCloseRequest', (_event, requestId) => callback(requestId)),
    answerCloseRequest: (requestId, closed) => ipcRenderer.send('providerEditorCloseAnswer', { requestId, closed: Boolean(closed) })
}));
