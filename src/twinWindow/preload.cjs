/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The twin's own window (docs/proposals/controlRoom.md): what it may ask of the main process, and nothing more.

const { contextBridge, ipcRenderer, webUtils } = require('electron');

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

contextBridge.exposeInMainWorld('twin', Object.freeze({
    // The outline of the project's model and its revision (src/twinOutline.mjs), its name, and the twin's saved setup, when the window
    // opens and whenever the project window opens it again. The model itself goes from the project window to the engine's side.
    onContext: (callback) => ipcRenderer.on('twinContext', (_event, context) => callback(context)),
    // The setup, handed to the project window to be kept with the project.
    saveSetup: (setup) => ipcRenderer.invoke('twinSaveSetup', setup),
    openConnections: () => ipcRenderer.invoke('twinOpenConnections'),
    // The twin's status, for the project window's toolbar chip.
    reportStatus: (status) => ipcRenderer.invoke('twinStatus', status),
    // Asked of the project window: 'keepValues' (fitted or set values kept in the model, undoable there), 'scenarios',
    // 'keepScenario', 'renameScenario', 'deleteScenario'.
    askProject: (action, payload) => ipcRenderer.invoke('twinAskProject', action, payload),
    // The project's model, changed in the project window: as text, its outline, its revision and what changed from the version the twin
    // runs, in words ({ revision, outline, change }).
    onModelChanged: (callback) => ipcRenderer.on('twinModelChanged', (_event, text) => callback(text)),
    // The simulated rig's model opened in the project window, for a demonstration; the window's context follows.
    openDemoModel: (variant) => ipcRenderer.invoke('twinOpenDemoModel', variant),
    // A step the project window's tutorial asks of this window ("Skip this step"), done as its buttons here do it.
    onTutorialAction: (callback) => ipcRenderer.on('twinTutorialAction', (_event, action, argument) => callback(action, argument)),
    // The project window's tutorial step, when its work is here ({ label, title, text }, or null when it is over).
    onTutorialStep: (callback) => ipcRenderer.on('twinTutorialStep', (_event, step) => callback(step)),
    memory: Object.freeze({
        get: () => ipcRenderer.invoke('twinMemoryGet'),
        save: (memory) => ipcRenderer.invoke('twinMemorySave', memory)
    }),
    liveTwin: Object.freeze({
        // `settings.revision`: the model's, as this window was last told it; the model comes from the project window.
        start: (settings, source, projectPath) => ipcRenderer.invoke('liveTwinStart', settings, source, projectPath),
        stop: () => ipcRenderer.invoke('liveTwinStop'),
        // As text (src/twinEventText.mjs), read in the page: an update crosses the bridge as one string, not value by value.
        onEvent: (callback) => ipcRenderer.on('liveTwinEvent', (_event, text) => callback(text)),
        listen: (url, seconds) => ipcRenderer.invoke('liveTwinListen', url, seconds),
        browseOpcUa: (url, security, trustServer) => ipcRenderer.invoke('liveTwinBrowseOpcUa', url, security, trustServer),
        readModbus: (device, map) => ipcRenderer.invoke('liveTwinReadModbus', device, map),
        serialPorts: () => ipcRenderer.invoke('liveTwinSerialPorts'),
        startDemoDevice: (variant, pace) => ipcRenderer.invoke('liveTwinStartDemoDevice', variant, pace),
        stopDemoDevice: () => ipcRenderer.invoke('liveTwinStopDemoDevice'),
        browseBacnet: (device) => ipcRenderer.invoke('liveTwinBrowseBacnet', device),
        findBacnet: (options) => ipcRenderer.invoke('liveTwinFindBacnet', options),
        saveRegisterMap: (map, fileName) => ipcRenderer.invoke('liveTwinSaveRegisterMap', map, fileName),
        demo: (variant) => ipcRenderer.invoke('liveTwinDemo', variant),
        // The project window's model, as it is now, applied to the twin from its latest move.
        applyModel: () => ipcRenderer.invoke('liveTwinApplyModel'),
        applyLate: () => ipcRenderer.invoke('liveTwinApplyLate'),
        setAlert: (alertAt) => ipcRenderer.invoke('liveTwinSetAlert', alertAt),
        setFollow: (follow) => ipcRenderer.invoke('liveTwinSetFollow', follow),
        // The measured signals drawn as strips, whose moves are sent whole; the others' readings only (null for all).
        setDetailed: (signals) => ipcRenderer.invoke('liveTwinSetDetailed', signals),
        // A refit over the latest window, planned and run by the main process: the values found, and what they were.
        refit: () => ipcRenderer.invoke('liveTwinRefit'),
        applyRefit: (values, cycle) => ipcRenderer.invoke('liveTwinApplyRefit', values, cycle),
        detach: () => ipcRenderer.invoke('liveTwinDetach'),
        sandboxSetInput: (signal, value) => ipcRenderer.invoke('liveTwinSandboxSetInput', signal, value),
        sandboxRunFor: (seconds) => ipcRenderer.invoke('liveTwinSandboxRunFor', seconds),
        sandboxClose: () => ipcRenderer.invoke('liveTwinSandboxClose'),
        // What the twin recorded of long ago, thinned to be drawn: [{ name, samples: [{ time, value }] }].
        readRecord: (names, options) => ipcRenderer.invoke('liveTwinReadRecord', names, options),
        readRecording: (path) => ipcRenderer.invoke('liveTwinReadRecording', path),
        showRecording: (path) => ipcRenderer.invoke('liveTwinShowRecording', path),
        pathForFile: (file) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } }
    }),
    // The controller bindings a person keeps (docs/proposals/humanInputBinding.md), the same as the project window's.
    inputBindings: Object.freeze({
        get: () => ipcRenderer.invoke('inputBindingsGet'),
        set: (document) => ipcRenderer.invoke('inputBindingsSet', document),
        onChanged: (callback) => ipcRenderer.on('inputBindingsChanged', (_event, document) => callback(document))
    }),
    pushService: Object.freeze({
        state: () => ipcRenderer.invoke('pushServiceState'),
        keys: () => ipcRenderer.invoke('pushKeysList')
    })
}));
