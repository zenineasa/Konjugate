/* Copyright © 2026 Zenin Easa Panthakkalakath */

const { contextBridge, ipcRenderer, webUtils } = require('electron');

// The app's language, chosen by the main process before this window opened (src/renderer/startLanguage.mjs).
const languageAtStart = ipcRenderer.sendSync('languageAtStart');
contextBridge.exposeInMainWorld('i18n', Object.freeze({
    atStart: () => languageAtStart,
    choose: (code) => ipcRenderer.invoke('languageChoose', code),
    restart: () => ipcRenderer.invoke('languageRestart')
}));

contextBridge.exposeInMainWorld('windowControls', Object.freeze({
    minimize: () => ipcRenderer.send('windowMinimize'),
    toggleMaximize: () => ipcRenderer.send('windowMaximizeToggle'),
    close: () => ipcRenderer.send('windowClose'),
    onMaximizedChange: (callback) => ipcRenderer.on('windowMaximizedChange', (_event, value) => callback(value))
}));

// The Welcome window's Updates section (see src/updateCoordinator.mjs and docs/updates.md).
contextBridge.exposeInMainWorld('appUpdate', Object.freeze({
    status: () => ipcRenderer.invoke('appUpdateStatus'),
    checkNow: () => ipcRenderer.invoke('appUpdateCheckNow'),
    skip: (version) => ipcRenderer.invoke('appUpdateSkip', version),
    copyCommand: () => ipcRenderer.invoke('appUpdateCopyCommand'),
    // Download and install, Restart now once it is in place, and Settings › General › Updates (docs/proposals/autoUpdates.md).
    install: () => ipcRenderer.invoke('appUpdateInstall'),
    pause: () => ipcRenderer.invoke('appUpdatePause'),
    restart: () => ipcRenderer.invoke('appUpdateRestart'),
    setMode: (mode) => ipcRenderer.invoke('appUpdateSetMode', mode),
    moveToApplications: () => ipcRenderer.invoke('appUpdateMoveToApplications'),
    onChange: (callback) => ipcRenderer.on('appUpdateStatus', (_event, status) => callback(status))
}));

contextBridge.exposeInMainWorld('exampleGuide', Object.freeze({
    onContent: (callback) => ipcRenderer.on('exampleGuideContent', (_event, payload) => callback(payload)),
    openExternal: (url) => ipcRenderer.invoke('applicationOpenExternal', url),
    // The Welcome window (docs/proposals/welcomeWindow.md). Content that arrives after the window opens
    // comes as patches; everything the page asks for is an id or nothing -- never a URL or text -- so the
    // main process decides what is opened or copied.
    onWelcomePatch: (callback) => ipcRenderer.on('welcomePatch', (_event, patch) => callback(patch)),
    markEpisodeOpened: (videoId) => ipcRenderer.invoke('welcomeEpisodeOpened', videoId),
    openHighlight: (id) => ipcRenderer.invoke('welcomeOpenHighlight', id),
    // Learn by doing's "See all tutorials": the project window's Tutorials list.
    openTutorials: () => ipcRenderer.invoke('welcomeOpenTutorials'),
    // Try an example: the project window's Examples explorer, on a category ({ facet, id }) or { facet: 'all' }.
    openExamples: (category) => ipcRenderer.invoke('welcomeOpenExamples', category),
    // An example's tutorial (docs/proposals/tutorials.md), by the id the guide's content came with.
    startTutorial: (id) => ipcRenderer.invoke('exampleGuideStartTutorial', id),
    openHelpFeedback: () => ipcRenderer.invoke('appOpenHelpFeedback'),
    // Open…: File › Open… in the project window (a project, or an SSP: docs/proposals/ssp.md, stage 1); a file dropped here is
    // opened there the same way, by its place on disk (never its contents).
    openProject: () => ipcRenderer.invoke('welcomeOpenProject'),
    openDropped: (file) => ipcRenderer.invoke('welcomeOpenDropped', webUtils.getPathForFile(file)),
    // Community & help's "Use with an AI agent": Settings › AI agents in the project window.
    openAgentSettings: () => ipcRenderer.invoke('welcomeOpenAgentSettings'),
    // The Welcome window's one-time recommended-add-ons offer (see docs/extensionsExplorer.md) --
    // entries is exactly the recommendedAddons array this same window was sent in onContent.
    installRecommendedAddons: (entries) => ipcRenderer.invoke('welcomeInstallRecommendedAddons', entries),
    // Same channel the main window's restart-pending banner uses (see src/main.mjs); exposed here
    // too so this window can offer it right where the install that caused it just happened.
    restart: () => ipcRenderer.invoke('applicationRestart')
}));
