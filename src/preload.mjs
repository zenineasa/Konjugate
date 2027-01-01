/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';

const minimumUiZoom = 0.75;
const maximumUiZoom = 1.5;
const uiZoomStep = 0.1;

function setUiZoom(factor) {
    const nextFactor = Math.min(maximumUiZoom, Math.max(minimumUiZoom, Math.round(factor * 10) / 10));
    webFrame.setZoomFactor(nextFactor);
    return nextFactor;
}

// Whether the model assistant opens by itself when Konjugate starts with no project: { opens, greets }; and turning that on or off.
// The app's language (docs/proposals/i18n.md): chosen by the main process before this window opened, with its catalog, so the page is
// in it before it draws (src/renderer/startLanguage.mjs). Picking another applies on restart, which asks
// each project window first, as closing it does (onRestartAsk).
const languageAtStart = ipcRenderer.sendSync('languageAtStart');
contextBridge.exposeInMainWorld('i18n', {
    atStart: () => languageAtStart,
    choose: (code) => ipcRenderer.invoke('languageChoose', code),
    restart: () => ipcRenderer.invoke('languageRestart'),
    onRestartAsk: (mayRestart) => {
        ipcRenderer.on('languageRestartAsk', async (_event, requestId) => {
            let ok = false;
            try {
                ok = await mayRestart();
            } finally {
                ipcRenderer.send('languageRestartAnswer', { requestId, ok: ok === true });
            }
        });
    }
});

contextBridge.exposeInMainWorld('assistantLaunch', {
    get: () => ipcRenderer.invoke('assistantLaunchGet'),
    set: (on) => ipcRenderer.invoke('assistantLaunchSet', Boolean(on))
});
contextBridge.exposeInMainWorld('uiZoom', {
    get: () => webFrame.getZoomFactor(),
    increase: () => setUiZoom(webFrame.getZoomFactor() + uiZoomStep),
    decrease: () => setUiZoom(webFrame.getZoomFactor() - uiZoomStep),
    reset: () => setUiZoom(1),
    limits: { minimum: minimumUiZoom, maximum: maximumUiZoom }
});

contextBridge.exposeInMainWorld('windowControls', {
    minimize: () => ipcRenderer.send('windowMinimize'),
    toggleMaximize: () => ipcRenderer.send('windowMaximizeToggle'),
    close: () => ipcRenderer.send('windowClose'),
    newWindow: () => ipcRenderer.send('newProjectWindow'),
    onMaximizedChange: (callback) => {
        ipcRenderer.on('windowMaximizedChange', (_event, isMaximized) => {
            callback(isMaximized);
        });
    }
});

// What the app knows about updates (see src/updateCoordinator.mjs). The window only reads it, asks for
// a fresh check, skips a version, or copies the command the main process already holds.
contextBridge.exposeInMainWorld('appUpdate', {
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
});

contextBridge.exposeInMainWorld('applicationInfo', {
    get: () => ipcRenderer.invoke('applicationInfo'),
    // In the strict snap, whether the plugs gamepads and MIDI controllers need are connected: { inSnap, joystick, alsa }.
    snapInputPlugs: () => ipcRenderer.invoke('applicationSnapInputPlugs'),
    openWelcome: () => ipcRenderer.invoke('applicationOpenWelcome'),
    // The third-party notices Konjugate ships (ThirdPartyNotices.md, with thirdPartyLicenses/ beside it), opened in the system's viewer.
    openThirdPartyNotices: () => ipcRenderer.invoke('applicationOpenThirdPartyNotices'),
    // Each carried toolchain's notices ([{ toolchain, entries: [{ component, licence, file }] }]) and one of their texts opened.
    thirdPartyLicences: () => ipcRenderer.invoke('applicationThirdPartyLicences'),
    openThirdPartyLicence: (file) => ipcRenderer.invoke('applicationOpenThirdPartyLicence', file),
    // Konjugate's own pages only (main's allowedExternalLinkPrefixes), such as a benchmark the method guide cites.
    openExternal: (url) => ipcRenderer.invoke('applicationOpenExternal', url),
    restart: () => ipcRenderer.invoke('applicationRestart')
});

// The first-model tour (docs/proposals/guidedTour.md): main offers it on a first launch and the window says whether it took it; the window
// reports back that it was completed.
contextBridge.exposeInMainWorld('tour', {
    // The first launch's offer: the window answers whether it took it (it does not over a project already open).
    onOffer: (callback) => ipcRenderer.on('tourOffer', () => callback()),
    answerOffer: (started) => ipcRenderer.invoke('tourOfferAnswer', started === true),
    recordCompleted: () => ipcRenderer.invoke('tourRecordCompleted')
});

// "Open this example" links (docs/proposals/openExampleLinks.md): main offers a link's example to the window in front, which says whether it
// took it (only when its project is empty, untitled and unchanged, and nothing is running).
contextBridge.exposeInMainWorld('exampleLinks', {
    onOffer: (callback) => ipcRenderer.on('exampleLinkOffer', (_event, token, pending) => callback(token, pending)),
    answerOffer: (token, taken) => ipcRenderer.invoke('exampleLinkOfferAnswer', token, taken === true),
    // Settings › General, for a copy no installer registered (the Windows zip, an AppImage): whether this copy opens links, and making
    // it the one (or no longer).
    handlerStatus: () => ipcRenderer.invoke('linkHandlerStatus'),
    useThisCopy: () => ipcRenderer.invoke('linkHandlerRegister'),
    stopUsingThisCopy: () => ipcRenderer.invoke('linkHandlerUnregister')
});

// Settings › General › Files Konjugate opens (src/fileTypes.mjs): whether a double-click on a .kjt, .ssp or .fmu opens it in this copy,
// and making it the default (on Windows, Default apps opened at Konjugate's page).
contextBridge.exposeInMainWorld('fileDefaults', {
    status: () => ipcRenderer.invoke('fileDefaultsStatus'),
    make: () => ipcRenderer.invoke('fileDefaultsMake')
});

// The tutorials (docs/proposals/tutorials.md): which are finished (for the Tutorials list's ticks), reporting one finished, downloading a
// tutorial's data file (its measurements) for the person to choose, reading it (for "Skip this step"), and main telling this window to start one (an example guide's "Take the tutorial").
contextBridge.exposeInMainWorld('tutorials', {
    completed: () => ipcRenderer.invoke('tutorialsCompleted'),
    recordCompleted: (id) => ipcRenderer.invoke('tutorialRecordCompleted', id),
    downloadData: (fileName) => ipcRenderer.invoke('projectDownloadTutorialData', fileName),
    loadData: (fileName) => ipcRenderer.invoke('projectLoadTutorialData', fileName),
    // Where an FMU a tutorial puts in the library is, to add it as Add › FMU… does.
    fmuPath: (fileName) => ipcRenderer.invoke('tutorialFmuPath', fileName),
    // The SSP a tutorial opens (examples/ssp/), offered as File › Open offers one: for "Skip this step".
    openSsp: (fileName) => ipcRenderer.invoke('tutorialOpenSsp', fileName),
    // A folder a plugin's package ships, for a tutorial that has the person put it beside their project: shown in Finder (the step's
    // link), whether it is there yet, and copied there ("Skip this step"). And whether the providers' Python imports what the tutorial needs.
    revealSample: (sample) => ipcRenderer.invoke('tutorialRevealSample', sample),
    sampleBeside: (sample) => ipcRenderer.invoke('tutorialSampleBeside', sample),
    copySample: (sample) => ipcRenderer.invoke('tutorialCopySample', sample),
    checkPython: (modules) => ipcRenderer.invoke('tutorialCheckPython', modules),
    onStart: (callback) => ipcRenderer.on('tutorialStart', (_event, id) => callback(id)),
    // The Welcome window's "See all tutorials": main asks this window to show its Tutorials list.
    onOpenList: (callback) => ipcRenderer.on('tutorialsOpenList', () => callback())
});

// "Help & feedback": the text of the email a person can send us (see bugReport.mjs), GitHub's pre-filled report, and main telling this
// window to show the dialog (the Welcome window's button).
contextBridge.exposeInMainWorld('helpFeedback', {
    details: () => ipcRenderer.invoke('helpFeedbackDetails'),
    openGitHub: () => ipcRenderer.invoke('appOpenBugReport'),
    onOpen: (callback) => ipcRenderer.on('helpFeedbackOpen', () => callback())
});

contextBridge.exposeInMainWorld('diagnostics', {
    list: () => ipcRenderer.invoke('diagnosticsList'),
    onIssue: (callback) => {
        ipcRenderer.on('diagnosticsIssue', (_event, entry) => callback(entry));
    }
});

contextBridge.exposeInMainWorld('projectFiles', {
    listExamples: () => ipcRenderer.invoke('projectListExamples'),
    loadExample: (id) => ipcRenderer.invoke('projectLoadExample', id),
    openExampleGuide: (id) => ipcRenderer.invoke('projectOpenExampleGuide', id),
    // The Welcome window's Try an example: main asks this window to open its Examples explorer, on a category or where it was.
    onOpenExamples: (callback) => ipcRenderer.on('examplesOpen', (_event, category) => callback(category)),
    openCausalInferenceInteractionHelp: () => ipcRenderer.invoke('projectOpenCausalInferenceInteractionHelp'),
    open: () => ipcRenderer.invoke('projectOpen'),
    // An SSP opened (docs/proposals/ssp.md, stage 1): the system chosen from those `open` offered, by the token it came with.
    importSsp: (token, ssdName) => ipcRenderer.invoke('projectImportSsp', { token, ssdName }),
    // The Konjugate project an SSP includes, opened instead of its FMUs (docs/proposals/ssp.md, stage 5), and its password when it has one.
    openIncludedProject: (token) => ipcRenderer.invoke('projectOpenIncludedProject', { token }),
    unlockIncludedProject: (token, password) => ipcRenderer.invoke('projectUnlockIncludedProject', { token, password }),
    // The Welcome window asked this window to open a file: { token } for one dropped on it, null for its Open….
    onOpenAsked: (callback) => ipcRenderer.on('projectOpenAsked', (_event, request) => callback(request)),
    openDropped: (token) => ipcRenderer.invoke('projectOpenDropped', { token }),
    pendingOpen: () => ipcRenderer.invoke('projectPendingOpen'),
    pathChanged: (path) => ipcRenderer.send('projectPathChanged', path),
    // The window's file changed on disk, by another program ({ path, fileName, version }); whether to open it as it is now, and doing so.
    onChangedOnDisk: (callback) => ipcRenderer.on('projectChangedOnDisk', (_event, detail) => callback(detail)),
    askReload: (path, version, unsaved) => ipcRenderer.invoke('projectReloadAsk', { path, version, unsaved }),
    reload: (path) => ipcRenderer.invoke('projectReload', { path }),
    unlock: (path, password) => ipcRenderer.invoke('projectUnlock', { path, password }),
    save: (path, content, suggestedFilename, password, resultBranches) => ipcRenderer.invoke('projectSave', { path, content, suggestedFilename, password, resultBranches }),
    // A model too large for one text, in parts (src/projectTransfer.mjs): an opened one's parts read one at a time; one being saved begun
    // with its core and sent a part at a time, then saved with { transfer: token } as its content.
    readTransferPart: (token, index) => ipcRenderer.invoke('projectTransferPart', { token, index }),
    beginTransfer: (core, count) => ipcRenderer.invoke('projectTransferBegin', { core, count }),
    putTransferPart: (token, index, part) => ipcRenderer.invoke('projectTransferPut', { token, index, part }),
    // A run's result as CSV, written by the engine where the person chooses: { jobId, content (the project, as a run is given it), endTime }.
    exportResultsCsv: (suggestedFilename, { jobId, content, endTime }) => ipcRenderer.invoke('projectExportResultsCsv', { suggestedFilename, jobId, content, endTime }),
    exportGeneratedProgram: (suggestedFilename, source, kind) => ipcRenderer.invoke('projectExportGeneratedProgram', { suggestedFilename, source, kind }),
    exportFmu: (suggestedFilename, document, modelName, fmiVersion, stopTime = null, fmuInterface = null, includeSources = false, everyPlatform = false, modelExchange = false) => ipcRenderer.invoke('projectExportFmu', { suggestedFilename, document, modelName, fmiVersion, stopTime, fmuInterface, includeSources, everyPlatform, modelExchange }),
    // Every platform (docs/proposals/oneCompilerEveryPlatform.md, Part C2): what this installation would build and leave out, the
    // export's progress per platform ({ step, count, platform, arch }), and Cancel.
    fmuEveryPlatformInfo: () => ipcRenderer.invoke('fmuEveryPlatformInfo'),
    onFmuExportProgress: (callback) => ipcRenderer.on('fmuExportProgress', (_event, detail) => callback(detail)),
    cancelFmuExport: () => ipcRenderer.invoke('projectExportFmuCancel'),
    // File › Export › SSP… (docs/proposals/ssp.md, stage 4): what the export would hold and leave out, the export itself (cancelled as FMU
    // export is), and Open it and compare, which opens the .ssp this window just exported in a new window beside `original`'s run.
    checkSspExport: (document, name, fmiVersion, stopTime = null, componentFmus = false) => ipcRenderer.invoke('projectSspExportCheck', { document, name, fmiVersion, stopTime, componentFmus }),
    exportSsp: (options) => ipcRenderer.invoke('projectExportSsp', options),
    openSspAndCompare: (original) => ipcRenderer.invoke('sspOpenAndCompare', { original }),
    // Opening or saving under way in the main process, once any dialog is answered: { kind: 'opening' | 'saving', fileName }.
    onProjectWork: (callback) => ipcRenderer.on('projectWork', (_event, work) => callback(work)),
    // A new window with the FMU just exported placed as a node, and the run to compare it with (stage 7 of docs/proposals/fmuImportWorkflow.md).
    tryFmuAsNode: (path, original = null) => ipcRenderer.invoke('fmuTryAsNode', { path, original }),
    mergeFmus: () => ipcRenderer.invoke('projectMergeFmus'),
    confirmDiscard: () => ipcRenderer.invoke('projectConfirmDiscard')
});

// Settings › AI agents (docs/proposals/mcpServer.md): how an agent's client starts Konjugate's MCP server with this app, and its folder.
contextBridge.exposeInMainWorld('agentConnection', {
    describe: () => ipcRenderer.invoke('agentConnectionDescribe'),
    openFolder: () => ipcRenderer.invoke('agentConnectionOpenFolder'),
    // The konjugate command on macOS (src/konjugateCommand.mjs): its status, and adding or removing it as an administrator.
    commandStatus: () => ipcRenderer.invoke('agentCommandStatus'),
    addCommand: () => ipcRenderer.invoke('agentCommandAdd'),
    removeCommand: () => ipcRenderer.invoke('agentCommandRemove'),
    // The Welcome window's "Use with an AI agent" asks this window to show the page.
    onOpenSettings: (callback) => ipcRenderer.on('agentConnectionOpenSettings', () => callback()),
    // Agents on the project open in this window (src/agentLinkMain.mjs, stage 2): a request is answered with respond, and may be
    // cancelled by the agent; whether the app listens, and who is connected, for Settings.
    onRequest: (callback) => ipcRenderer.on('agentLinkRequest', (_event, request) => callback(request)),
    onCancel: (callback) => ipcRenderer.on('agentLinkCancel', (_event, requestId) => callback(requestId)),
    respond: (requestId, answer) => ipcRenderer.invoke('agentLinkRespond', { requestId, ...answer }),
    progress: (requestId, message) => ipcRenderer.send('agentLinkProgress', { requestId, message }),
    linkStatus: () => ipcRenderer.invoke('agentLinkStatus'),
    setLinkEnabled: (enabled) => ipcRenderer.invoke('agentLinkSetEnabled', enabled),
    onLinkStatus: (callback) => ipcRenderer.on('agentLinkStatus', (_event, status) => callback(status))
});

// Component files (docs/subsystems.md#component-files): a subsystem saved as a .kjt of its own, placed from one, and, for a
// linked component, read again by path and refreshed when it changes.
// Documents the assistant is pointed at (docs/proposals/assistantDocuments.md): linked where they are, read in the main process.
contextBridge.exposeInMainWorld('assistantDocuments', {
    choose: () => ipcRenderer.invoke('documentsChoose'),
    // Folders as sources (stage 3): one chosen; its documents as it is now; the same folder where it is now.
    chooseFolder: () => ipcRenderer.invoke('documentsChooseFolder'),
    scanFolder: (folder, projectPath, keep = true, confirmed = []) => ipcRenderer.invoke('documentsFolderScan', { folder, projectPath, keep, confirmed }),
    onFolderProgress: (callback) => ipcRenderer.on('documentsFolderProgress', (_event, progress) => callback(progress)),
    locateFolder: (folder, projectPath) => ipcRenderer.invoke('documentsLocateFolder', { folder, projectPath }),
    link: (paths, projectPath, keep = true) => ipcRenderer.invoke('documentsLink', { paths, projectPath, keep }),
    status: (documents, projectPath) => ipcRenderer.invoke('documentsStatus', { documents, projectPath }),
    text: (document, projectPath, keep = true) => ipcRenderer.invoke('documentsText', { document, projectPath, keep }),
    // The bytes of a linked document, for its pages without text to be drawn as pictures.
    bytes: (document, projectPath) => ipcRenderer.invoke('documentsBytes', { document, projectPath }),
    // Opened in Konjugate's own viewer at `page`, `quote` marked there (or, read from a picture of the page, said to be checked there).
    open: (document, projectPath, page, quote = '', onPicture = false) => ipcRenderer.invoke('documentsOpen', { document, projectPath, page, quote, onPicture }),
    locate: (document, projectPath, keep = true) => ipcRenderer.invoke('documentsLocate', { document, projectPath, keep }),
    cacheUsage: () => ipcRenderer.invoke('documentsCacheUsage'),
    clearCache: () => ipcRenderer.invoke('documentsCacheClear'),
    shareFolder: (suggestedName) => ipcRenderer.invoke('documentsShareFolder', { suggestedName }),
    copyInto: (folder, documents, projectPath, folders = []) => ipcRenderer.invoke('documentsCopyInto', { folder, documents, projectPath, folders }),
    // A file dropped on the panel: its path on this computer (Electron gives a dropped File's path only through webUtils).
    pathOf: (file) => webUtils.getPathForFile(file)
});

contextBridge.exposeInMainWorld('componentFiles', {
    open: () => ipcRenderer.invoke('componentOpen'),
    unlock: (path, password) => ipcRenderer.invoke('componentUnlock', { path, password }),
    read: (path) => ipcRenderer.invoke('componentRead', { path }),
    resolve: (link, projectPath) => ipcRenderer.invoke('componentResolve', { relativePath: link?.relativePath ?? null, path: link?.path ?? null, projectPath }),
    save: (suggestedFilename, content, path = null) => ipcRenderer.invoke('componentSave', { suggestedFilename, content, path }),
    editInWindow: (path) => ipcRenderer.invoke('componentEditInWindow', { path }),
    onChanged: (callback) => ipcRenderer.on('componentFileChanged', (_event, detail) => callback(detail)),
    // Which component files this window's project links, so a window saving one can say who will be asked (docs/proposals/rootPorts.md).
    reportLinks: (paths) => ipcRenderer.send('componentLinksReport', paths),
    linkingWindows: (path) => ipcRenderer.invoke('componentLinkingWindows', { path }),
    // Place in another model…: the other project windows, and this file placed in one of them (null: a new window).
    otherWindows: () => ipcRenderer.invoke('projectOtherWindows'),
    placeInWindow: (windowId, path) => ipcRenderer.invoke('componentPlaceInWindow', { windowId, path }),
    onPlaceRequest: (callback) => ipcRenderer.on('componentPlaceRequest', (_event, detail) => callback(detail)),
    followsPaths: true
});

contextBridge.exposeInMainWorld('extensions', {
    list: () => ipcRenderer.invoke('packageList'),
    // An installed FMU's input and output ports, for wiring it into a node.
    fmuPorts: (guid, version) => ipcRenderer.invoke('packageFmuPorts', { guid, version }),
    pluginNodeDescribe: (implementation, nodeName) => ipcRenderer.invoke('pluginNodeDescribe', { implementation, nodeName }),
    pluginNodeChoosePath: (kind, label) => ipcRenderer.invoke('pluginNodeChoosePath', { kind, label }),
    install: () => ipcRenderer.invoke('packageInstall'),
    // A .kja or .kjp opened from outside (src/fileTypes.mjs): offered to this window by a token, installed through the same review.
    onInstallAsked: (callback) => ipcRenderer.on('packageInstallAsked', (_event, request) => callback(request)),
    installOffered: (token) => ipcRenderer.invoke('packageInstallOffered', { token }),
    // Add › FMU… and a dropped .fmu: the FMU at `path` (or one the person picks) made ready to be a node, { guid, version, name, reused }.
    addFmu: (path = null) => ipcRenderer.invoke('packageAddFmu', { path }),
    // Add › SSP… (main-process file dialog) and a dropped .ssp/.ssd File (path derived here via webUtils.getPathForFile, never a
    // string from page JS): offers the systems the file holds, { ssp: { token, fileName, variants } }.
    offerSsp: () => ipcRenderer.invoke('packageOfferSsp'),
    offerDroppedSsp: (file) => {
        const filePath = file && typeof file === 'object' ? webUtils.getPathForFile(file) : null;
        return filePath ? ipcRenderer.invoke('packageOfferDroppedSsp', { path: filePath }) : null;
    },
    offerSspToken: (token) => ipcRenderer.invoke('packageOfferSspToken', { token }),
    onSspDropAsked: (callback) => ipcRenderer.on('sspDropAsked', (_event, detail) => callback(detail)),
    // An installed FMU built from its sources on this computer (docs/proposals/sourceFmuImport.md): { status, message?, log?, record? }.
    buildFmu: (guid, version, { force = false, prefer = false, fmuInterface = null } = {}) => ipcRenderer.invoke('packageBuildFmu', { guid, version, force, prefer, fmuInterface }),
    useOwnFmuBinary: (archiveSha256) => ipcRenderer.invoke('packageUseOwnFmuBinary', { archiveSha256 }),
    saveFmuWithBinary: (guid, version) => ipcRenderer.invoke('packageSaveFmuWithBinary', { guid, version }),
    fmuBuildsKept: () => ipcRenderer.invoke('packageFmuBuildsKept'),
    clearFmuBuilds: () => ipcRenderer.invoke('packageClearFmuBuilds'),
    // Settings › Providers › FMUs in your library: each FMU, which open model uses it, and Remove for one none uses.
    fmuLibrary: () => ipcRenderer.invoke('packageFmuLibrary'),
    removeFmu: (guid, version) => ipcRenderer.invoke('packageRemoveFmu', { guid, version }),
    // Asked by the main process for that list: this window's model's FMUs.
    onFmuUsageRequest: (callback) => ipcRenderer.on('fmuUsageRequest', (_event, id) => callback(id)),
    fmuUsageReply: (id, usage) => ipcRenderer.send('fmuUsageReply', id, usage),
    cancelFmuBuild: () => ipcRenderer.invoke('packageCancelFmuBuild'),
    fmuBuildLog: (archiveSha256) => ipcRenderer.invoke('packageFmuBuildLog', { archiveSha256 }),
    onFmuBuildProgress: (callback) => ipcRenderer.on('fmuBuildProgress', (_event, detail) => callback(detail)),
    // Where a dropped file is on disk.
    pathForFile: (file) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } },
    uninstall: (packageType, packageId, version) => ipcRenderer.invoke('packageUninstall', { packageType, packageId, version }),
    setEnabled: (packageType, packageId, version, enabled) => ipcRenderer.invoke('packageSetEnabled', { packageType, packageId, version, enabled }),
    // The Explorer's "Discover" side (see docs/extensionsExplorer.md).
    discoverRegistry: () => ipcRenderer.invoke('packageDiscoverRegistry'),
    installFromRegistry: (entry, namespaces, release = null) => ipcRenderer.invoke('packageInstallFromRegistry', { entry, namespaces, release }),
    // An entry's image as a data: URL, or null (see the packageRegistryImage handler in src/main.mjs).
    registryImage: (prefix) => ipcRenderer.invoke('packageRegistryImage', prefix),
    // An entry's screenshots (downloaded on demand, not bundled) and its video links (opened in the
    // person's own browser) -- the renderer names an entry and a position, never a URL.
    registryScreenshot: (prefix, index) => ipcRenderer.invoke('packageRegistryScreenshot', { prefix, index }),
    openRegistryVideo: (prefix, index) => ipcRenderer.invoke('packageOpenRegistryVideo', { prefix, index }),
    // Separate from applicationInfo.openExternal's fixed allowlist -- a registry entry's own links
    // point at whatever a third-party publisher declared, so this confirms with the person first
    // instead (see the matching handler in src/main.mjs).
    openRegistryLink: (url) => ipcRenderer.invoke('packageOpenRegistryLink', url),
    // Set once an install/uninstall needs a restart to take effect (not enable/disable, not FMUs --
    // both already apply immediately) and never cleared except by an actual restart. restartPending
    // is the pull-based initial state for a window that opened after the flag was already set
    // elsewhere; onRestartPendingChange is the live push for as long as this window stays open.
    restartPending: () => ipcRenderer.invoke('packageRestartPending'),
    onRestartPendingChange: (callback) => {
        ipcRenderer.on('packageRestartPendingChanged', (_event, pending) => callback(pending));
    },
    // One GitHub Releases API call per installed, registry-known package (see docs/extensionsExplorer.md's
    // Update checking note) -- returns [{prefix, latestVersion, releaseUrl, outdated}] for whichever
    // entries have a newer release than what's installed. Cached main-process side for an hour
    // (shared across windows, cleared by any install/uninstall); force bypasses that cache.
    checkUpdates: ({ force = false } = {}) => ipcRenderer.invoke('packageCheckUpdates', { force })
});

contextBridge.exposeInMainWorld('shapeLibrary', {
    list: () => ipcRenderer.invoke('shapeLibraryList'),
    load: (id) => ipcRenderer.invoke('shapeLibraryLoad', id),
    saveUpload: (fileName, data) => ipcRenderer.invoke('shapeLibrarySaveUpload', { fileName, data })
});

// A launcher add-on's "open in canvas": the host sends a decoded project (model plus any result
// branches) for this window to load, exactly like an example.
contextBridge.exposeInMainWorld('launcherHost', {
    onOpenProject: (callback) => ipcRenderer.on('launcherOpenProject', (_event, payload) => callback(payload)),
    // A project is being built for this window (onOpenProject follows), or its build failed.
    onOpenProjectPending: (callback) => ipcRenderer.on('launcherOpenProjectPending', () => callback()),
    onOpenProjectAbandoned: (callback) => ipcRenderer.on('launcherOpenProjectAbandoned', () => callback()),
    // A launcher keeps its session with the open project without opening a model.
    onKeepAddonData: (callback) => ipcRenderer.on('launcherKeepAddonData', (_event, { addonId, entry }) => callback(addonId, entry)),
    // The host asks for the data a launcher keeps with the open project; the window answers from its own copy.
    onAddonDataRequest: (callback) => ipcRenderer.on('launcherAddonDataRequest', (_event, { requestId, addonId }) => {
        let data = null;
        try { data = callback(addonId) ?? null; } catch { data = null; }
        ipcRenderer.send('launcherAddonDataReply', { requestId, data });
    })
});

contextBridge.exposeInMainWorld('componentLibrary', {
    list: () => ipcRenderer.invoke('componentLibraryList'),
    saveUser: (template) => ipcRenderer.invoke('componentLibrarySaveUser', template),
    updateUser: (id, changes) => ipcRenderer.invoke('componentLibraryUpdateUser', { id, changes }),
    moveUserSection: (from, to) => ipcRenderer.invoke('componentLibraryMoveUserSection', { from, to }),
    removeUser: (id) => ipcRenderer.invoke('componentLibraryRemoveUser', id)
});

contextBridge.exposeInMainWorld('providerEditor', {
    openWindow: (payload) => ipcRenderer.invoke('providerEditorOpenWindow', payload),
    // Write it in C++: the assistant's C++ program, into the code editor's draft for `target` (not into the model); false when no editor
    // is open on it.
    sendDraft: (target, source) => ipcRenderer.invoke('providerEditorSendDraft', { target, source }),
    onApplied: (callback) => ipcRenderer.on('providerEditorApplied', (_event, payload) => callback(payload)),
    reportApplied: (result) => ipcRenderer.send('providerEditorApplyResult', result),
    confirmClose: () => ipcRenderer.invoke('providerEditorConfirmClose'),
    onStatus: (callback) => ipcRenderer.on('providerEditorStatus', (_event, status) => callback(status)),
    onRequest: (callback) => ipcRenderer.on('providerEditorRequest', async (_event, { id, ...request }) => {
        let result;
        try { result = await callback(request); } catch (error) { result = { applied: false, error: error?.message ?? String(error) }; }
        ipcRenderer.send('providerEditorReply', id, result);
    })
});

// The defaults for the ownership block of new projects (docs/proposals/modelOwnership.md), kept in the user's own data folder.
contextBridge.exposeInMainWorld('ownershipDefaults', {
    get: () => ipcRenderer.invoke('ownershipDefaultsGet'),
    set: (defaults) => ipcRenderer.invoke('ownershipDefaultsSet', defaults)
});

// The controller bindings a person keeps (docs/proposals/humanInputBinding.md), shared with their other windows.
contextBridge.exposeInMainWorld('inputBindings', {
    get: () => ipcRenderer.invoke('inputBindingsGet'),
    set: (document) => ipcRenderer.invoke('inputBindingsSet', document),
    onChanged: (callback) => ipcRenderer.on('inputBindingsChanged', (_event, document) => callback(document)),
    // The gamepads and joysticks the computer has connected, used here or not ([{ name, vendorId, productId }], or null), and the
    // system's Bluetooth settings, for pairing one.
    connectedControllers: () => ipcRenderer.invoke('inputBindingsConnectedControllers'),
    canOpenBluetoothSettings: () => ipcRenderer.invoke('inputBindingsCanOpenBluetoothSettings'),
    openBluetoothSettings: () => ipcRenderer.invoke('inputBindingsOpenBluetoothSettings'),
    // Whether this window keeps reading its controllers while another of Konjugate's windows has focus.
    onFollowFocus: (callback) => ipcRenderer.on('inputBindingsFollowFocus', (_event, follows) => callback(Boolean(follows)))
});

contextBridge.exposeInMainWorld('providerToolchains', {
    get: (kind) => ipcRenderer.invoke('providerToolchainGet', kind),
    set: (kind, path) => ipcRenderer.invoke('providerToolchainSet', { kind, path }),
    // The C++ compiler choice: '' automatic, 'computer', 'konjugate', 'other' (docs/proposals/oneCompilerEveryPlatform.md).
    setCppChoice: (choice) => ipcRenderer.invoke('providerToolchainSetChoice', choice),
    // Konjugate's own toolchains being made ready: { name, phase, done, total } and { name, phase: 'failed', code }.
    onToolchainProgress: (callback) => ipcRenderer.on('toolchainProgress', (_event, detail) => callback(detail)),
    test: (kind, path) => ipcRenderer.invoke('providerToolchainTest', { kind, path }),
    browse: (kind) => ipcRenderer.invoke('providerToolchainBrowse', kind),
    executionMode: {
        get: () => ipcRenderer.invoke('providerExecutionModeGet'),
        set: (executionMode) => ipcRenderer.invoke('providerExecutionModeSet', executionMode)
    }
});

// Which Python runs programs, and Konjugate's own Python's packages (src/pythonToolchain.mjs). Not in the web edition, which runs Python
// with Pyodide.
contextBridge.exposeInMainWorld('pythonPackages', {
    choice: () => ipcRenderer.invoke('pythonChoiceGet'),
    choose: (use) => ipcRenderer.invoke('pythonChoiceSet', use),
    list: () => ipcRenderer.invoke('pythonPackagesList'),
    install: (packages, { forProject = false } = {}) => ipcRenderer.invoke('pythonPackagesInstall', { packages, forProject }),
    installFromFiles: ({ forProject = false } = {}) => ipcRenderer.invoke('pythonPackagesInstall', { files: true, forProject }),
    cancel: () => ipcRenderer.invoke('pythonPackagesCancel'),
    remove: (name) => ipcRenderer.invoke('pythonPackagesRemove', name),
    size: (name) => ipcRenderer.invoke('pythonPackagesSize', name),
    missing: (sources) => ipcRenderer.invoke('pythonMissingModules', sources),
    onProgress: (callback) => ipcRenderer.on('pythonPackagesProgress', (_event, progress) => callback(progress)),
    // Packages installed for this project's programs (from here or its code editor), to list in the project.
    onInstalled: (callback) => ipcRenderer.on('pythonPackagesInstalled', (_event, packages) => callback(packages))
});

const graphClipboardFormat = 'application/x-konjugate-graph-fragment';
contextBridge.exposeInMainWorld('modelClipboard', {
    write: (fragment) => ipcRenderer.sendSync('clipboardWriteBuffer', {
        format: graphClipboardFormat,
        buffer: Buffer.from(JSON.stringify(fragment))
    }),
    read: () => {
        const bytes = ipcRenderer.sendSync('clipboardReadBuffer', graphClipboardFormat);
        if (!bytes || !bytes.length) return null;
        try {
            // `bytes` crosses the IPC boundary as a plain Uint8Array, not a Node Buffer.
            // Uint8Array.prototype.toString is Array.prototype.toString, which ignores the
            // 'utf8' argument and comma-joins the raw byte values instead of decoding them --
            // wrap it in Buffer.from() first so the encoding argument actually takes effect.
            return JSON.parse(Buffer.from(bytes).toString('utf8'));
        } catch {
            return null;
        }
    }
});

contextBridge.exposeInMainWorld('engine', {
    capabilities: () => ipcRenderer.invoke('engineCapabilities'),
    validate: (content, options = {}) => ipcRenderer.invoke('engineValidate', content, options),
    infer: (csv, config) => ipcRenderer.invoke('engineInfer', csv, config),
    fit: (content, csv, config) => ipcRenderer.invoke('engineFit', content, csv, config),
    // A running fit's progress, in batches of one event per simulation, and the request to end it now keeping the best found.
    onFitProgress: (callback) => ipcRenderer.on('engineFitProgress', (_event, batch) => callback(batch)),
    stopFit: () => ipcRenderer.invoke('engineFitStop'),
    // Whether a tuning objective is usable and, if not, why, in the engine's words.
    checkObjective: (objective) => ipcRenderer.invoke('engineCheckObjective', objective),
    // The code editor's Test for an objective written as a program: run once on the trial given ({ times, series, values }).
    testObjective: (payload) => ipcRenderer.invoke('engineTestObjective', payload),
    discardFit: () => ipcRenderer.invoke('engineFitDiscard'),
    // A part's fitted version (desktop only): its runs on test benches, each as it finishes, a stop keeping them, and the fit of them.
    fittedParts: {
        sample: (content, part, fitted, settings) => ipcRenderer.invoke('fittedPartSample', content, part, fitted, settings),
        onSampled: (callback) => ipcRenderer.on('fittedPartSampled', (_event, sample) => callback(sample)),
        stopSampling: () => ipcRenderer.invoke('fittedPartSampleStop'),
        fit: (fitted, settings) => ipcRenderer.invoke('fittedPartFit', fitted, settings),
        // { available, cores }: the memory the computer could give runs now, in bytes, and its cores, for how many runs fit at once.
        capacity: () => ipcRenderer.invoke('fittedPartCapacity')
    },
    // An objective written as a program can be built and run (desktop only).
    programObjectives: true,
    // A live twin (desktop only): started from settings and a source, its events as they come, a sandbox detached from it.
    liveTwin: {
        available: true,
        start: (settings, source, projectPath) => ipcRenderer.invoke('liveTwinStart', settings, source, projectPath),
        // The topics an MQTT broker sends in a few seconds of listening: [{ topic, count, value, numeric, last }].
        listen: (url, seconds) => ipcRenderer.invoke('liveTwinListen', url, seconds),
        // An OPC UA server's tags, or { untrusted, message } for a server whose certificate is not trusted yet.
        browseOpcUa: (url, security, trustServer) => ipcRenderer.invoke('liveTwinBrowseOpcUa', url, security, trustServer),
        // A Modbus device's register map read once: { rows: [{ name, unit, value, quality, raw, problem }], problems, notes }.
        readModbus: (device, map) => ipcRenderer.invoke('liveTwinReadModbus', device, map),
        serialPorts: () => ipcRenderer.invoke('liveTwinSerialPorts'),
        startDemoDevice: (variant, pace) => ipcRenderer.invoke('liveTwinStartDemoDevice', variant, pace),
        stopDemoDevice: () => ipcRenderer.invoke('liveTwinStopDemoDevice'),
        // A BACnet device's description and its objects: { device: { instance, name, vendor, … }, objects: [{ id, name, unit, value, … }] }.
        browseBacnet: (device) => ipcRenderer.invoke('liveTwinBrowseBacnet', device),
        // "Find devices": [{ instance, name, vendor, address, network, mac }] of each BACnet device that answered a Who-Is.
        findBacnet: (options) => ipcRenderer.invoke('liveTwinFindBacnet', options),
        saveRegisterMap: (map, fileName) => ipcRenderer.invoke('liveTwinSaveRegisterMap', map, fileName),
        stop: () => ipcRenderer.invoke('liveTwinStop'),
        // The demonstration: the simulated rig's model and a recording of it ('steady' or 'drifting'), shipped with the app.
        demo: (variant) => ipcRenderer.invoke('liveTwinDemo', variant),
        // A tutorial's "Skip this step" done in this window's twin window, as its own buttons do it: 'demo' ({ variant, pace }),
        // 'useSuggestions', 'refitAndKeep', 'tryAndKeep', 'planInput'.
        tutorialAction: (action, argument) => ipcRenderer.invoke('twinTutorialAction', action, argument),
        // A tutorial's step shown in the twin window too (null: none), since that window covers this one's card; with `raiseProject`,
        // this window brought to the front as the twin's steps end.
        showTutorialStep: (step, options) => ipcRenderer.invoke('twinTutorialStep', step, options),
        // The twin's own window (docs/proposals/controlRoom.md): opened with the project's model and the twin's setup; what it
        // changes in the setup comes back to be kept with the project; it may ask for Settings › Push service, or a demonstration's model.
        openWindow: (context) => ipcRenderer.invoke('twinOpenWindow', context),
        onSetupChanged: (callback) => ipcRenderer.on('twinSetupChanged', (_event, setup) => callback(setup)),
        // The twin window's own twin: its status for the toolbar chip, and the window brought to the front.
        onStatusChanged: (callback) => ipcRenderer.on('twinStatusChanged', (_event, status) => callback(status)),
        onBoundsChanged: (callback) => ipcRenderer.on('twinBoundsChanged', (_event, bounds) => callback(bounds)),
        focusWindow: () => ipcRenderer.invoke('twinFocusWindow'),
        // The twin's window closed (its twin ends with it): a tutorial starting puts away one left from before.
        closeWindow: () => ipcRenderer.invoke('twinCloseWindow'),
        // What the twin window asks of this window (values kept in the model, scenarios), and the main process (the model as text, as the
        // twin starts), answered by id; and the outline of this window's model, handed to the twin window when it changes.
        onRequest: (callback) => ipcRenderer.on('twinRequest', (_event, request) => callback(request)),
        reply: (id, result, error = null) => ipcRenderer.send('twinReply', id, result, error),
        modelChanged: (text) => ipcRenderer.send('twinModelChanged', text),
        onOpenConnections: (callback) => ipcRenderer.on('twinOpenConnections', () => callback()),
        onLoadDemoModel: (callback) => ipcRenderer.on('twinLoadDemoModel', (_event, variant) => callback(variant)),
        // A recording this twin made, read again to replay it, or shown in its folder.
        readRecording: (path) => ipcRenderer.invoke('liveTwinReadRecording', path),
        showRecording: (path) => ipcRenderer.invoke('liveTwinShowRecording', path),
        onEvent: (callback) => ipcRenderer.on('liveTwinEvent', (_event, update) => callback(update)),
        detach: () => ipcRenderer.invoke('liveTwinDetach'),
        refit: () => ipcRenderer.invoke('liveTwinRefit'),
        applyRefit: (values, cycle) => ipcRenderer.invoke('liveTwinApplyRefit', values, cycle),
        sandboxSetInput: (signal, value) => ipcRenderer.invoke('liveTwinSandboxSetInput', signal, value),
        sandboxRunFor: (seconds) => ipcRenderer.invoke('liveTwinSandboxRunFor', seconds),
        sandboxClose: () => ipcRenderer.invoke('liveTwinSandboxClose'),
        // Where a chosen file is on disk, so a log a logger is still writing can be followed.
        pathForFile: (file) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } }
    },
    // The push service (desktop only: a web page cannot listen): its state (listening, ports, clients, rate, the readings no twin
    // followed), started and stopped from Settings › Push service, and its keys, each shown once when it is made.
    pushService: {
        available: true,
        state: () => ipcRenderer.invoke('pushServiceState'),
        start: (port, network) => ipcRenderer.invoke('pushServiceStart', port, network),
        // On the network: the certificate (its fingerprint, the addresses it is for, whether it is a person's own), saved for the
        // scripts that will trust it, or replaced by a person's own.
        certificate: () => ipcRenderer.invoke('pushServiceCertificate'),
        saveCertificate: () => ipcRenderer.invoke('pushServiceSaveCertificate'),
        chooseCertificate: () => ipcRenderer.invoke('pushServiceChooseCertificate'),
        useKonjugateCertificate: () => ipcRenderer.invoke('pushServiceUseKonjugateCertificate'),
        // The simulated rig's scripts, saved to a folder a person chooses, for the panel's "Try it" command.
        saveDemoScripts: () => ipcRenderer.invoke('pushServiceSaveDemoScripts'),
        stop: () => ipcRenderer.invoke('pushServiceStop'),
        onState: (callback) => ipcRenderer.on('pushServiceState', (_event, state) => callback(state)),
        // protocol/pushReadings.proto, for a script to generate its code from.
        proto: () => ipcRenderer.invoke('pushServiceProto'),
        keys: {
            list: () => ipcRenderer.invoke('pushKeysList'),
            add: (name, signals) => ipcRenderer.invoke('pushKeysAdd', name, signals),
            revoke: (name) => ipcRenderer.invoke('pushKeysRevoke', name)
        }
    },
    checkSubstepConvergence: (content, runConfiguration, nodeIds) => ipcRenderer.invoke('engineCheckSubstepConvergence', content, runConfiguration, nodeIds),
    run: (content, configuration) => ipcRenderer.invoke('engineRun', content, configuration),
    start: (content, configuration) => ipcRenderer.invoke('engineStart', content, configuration),
    setPacing: (jobId, pacing) => ipcRenderer.invoke('engineSetPacing', jobId, pacing),
    setExecutionState: (jobId, executionState, options) => ipcRenderer.invoke('engineSetExecutionState', jobId, executionState, options),
    setParameterValue: (jobId, parameterId, value, options) => ipcRenderer.invoke('engineSetParameterValue', jobId, parameterId, value, options),
    scheduleParameterValue: (jobId, parameterId, schedule, options) => ipcRenderer.invoke('engineScheduleParameterValue', jobId, parameterId, schedule, options),
    readResultSeries: (jobId, signalIds, options) => ipcRenderer.invoke('engineReadResultSeries', jobId, signalIds, options),
    readResultPartSeries: (jobId, parts, options) => ipcRenderer.invoke('engineReadResultPartSeries', jobId, parts, options),
    readResultSample: (jobId, time) => ipcRenderer.invoke('engineReadResultSample', jobId, time),
    readCheckpoint: (jobId, time, options) => ipcRenderer.invoke('engineReadCheckpoint', jobId, time, options),
    releaseResult: (jobId) => ipcRenderer.invoke('engineReleaseResult', jobId),
    retainComparison: (jobId) => ipcRenderer.invoke('engineRetainComparison', jobId),
    prepareComparison: (options) => ipcRenderer.invoke('enginePrepareComparison', options),
    readComparisonSeries: (comparisonId, signalIds, options) => ipcRenderer.invoke('engineReadComparisonSeries', comparisonId, signalIds, options),
    compareWithOriginal: (options) => ipcRenderer.invoke('engineCompareWithOriginal', options),
    releaseComparison: (comparisonId) => ipcRenderer.invoke('engineReleaseComparison', comparisonId),
    cancel: (jobId) => ipcRenderer.invoke('engineCancel', jobId),
    onUpdate: (callback) => ipcRenderer.on('engineRunUpdate', (_event, update) => callback(update)),
    onComplete: (callback) => ipcRenderer.on('engineRunComplete', (_event, update) => callback(update)),
    onError: (callback) => ipcRenderer.on('engineRunError', (_event, update) => callback(update))
});

// A failed call to the main process arrives as "Error invoking remote method 'channel': SomeError: what happened". Only what
// happened is for the person, so the rest is taken off, keeping a code the main process put in the message's place.
const plainError = (error) => {
    const message = String(error?.message ?? error).replace(/^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/, '');
    const plain = new Error(message);
    if (error?.code) plain.code = error.code;
    return plain;
};
const invokePlainly = (channel, ...args) => ipcRenderer.invoke(channel, ...args).catch((error) => { throw plainError(error); });

contextBridge.exposeInMainWorld('aiProviders', {
    listConfigurations: () => invokePlainly('aiListConfigurations'),
    listDraftModels: (configuration, credential) => invokePlainly('aiListDraftModels', configuration, credential),
    saveConfiguration: (configuration, credential) => invokePlainly('aiSaveConfiguration', configuration, credential),
    removeConfiguration: (configurationUuid) => invokePlainly('aiRemoveConfiguration', configurationUuid),
    setActiveConfiguration: (configurationUuid) => invokePlainly('aiSetActiveConfiguration', configurationUuid),
    testDraftConnection: (configuration, credential) => invokePlainly('aiTestDraftConnection', configuration, credential),
    // Signing in to a provider in the browser: { ok, configuration } with the configuration it made and put in use, or { ok: false, error }.
    signIn: (provider) => invokePlainly('aiSignIn', provider),
    cancelSignIn: () => invokePlainly('aiCancelSignIn'),
    // Opens the page where the provider's keys are made, in the browser.
    openKeyPage: (provider) => invokePlainly('aiOpenKeyPage', provider),
    // The vendors' own tools on this computer (Claude Code, the Copilot CLI) and who each is signed in as. `onUpdate(tools)`,
    // where given, hears the list at once and again as each tool answers, a tool not answered yet marked `checking`.
    detectTools: (onUpdate) => {
        if (typeof onUpdate !== 'function') return invokePlainly('aiDetectTools');
        const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        const listener = (_event, update) => { if (update?.requestId === requestId) onUpdate(update.tools); };
        ipcRenderer.on('aiToolsDetected', listener);
        return invokePlainly('aiDetectTools', requestId).finally(() => ipcRenderer.removeListener('aiToolsDetected', listener));
    },
    // Installing a vendor's tool (after the person agrees in a dialog), or signing in with it: { ok, tools } or { ok: false, error }.
    installTool: (provider) => invokePlainly('aiInstallTool', provider),
    signInWithTool: (provider, options = {}) => invokePlainly('aiSignInWithTool', provider, options?.account ? { account: options.account } : {}),
    cancelToolTask: () => invokePlainly('aiCancelToolTask'),
    // Signing Konjugate's own sign-in of a tool out; `{ thenSignIn: true }` signs in again at once, to switch account.
    signOutOfTool: (provider, options = {}) => invokePlainly('aiSignOutOfTool', provider, { thenSignIn: Boolean(options?.thenSignIn), ...(options?.account ? { account: options.account } : {}) }),
    // A tool's accounts (Claude's, each signed in to separately): signInWithTool without `account` adds one; this forgets one.
    removeToolAccount: (provider, account) => invokePlainly('aiRemoveToolAccount', provider, account),
    // The account the person asks with ('last') or confidential projects use ('confidential'), or null to forget it.
    setToolAccountChoice: (provider, kind, account) => invokePlainly('aiSetToolAccountChoice', provider, kind, account),
    // How much of a subscription's limits is used: { windows: [{ label, percent, resets }], summary } or null.
    planUsage: (provider, account) => invokePlainly('aiPlanUsage', provider, account),
    // What each of a vendor tool's model names stands for now ({ fable: 'claude-fable-5-2', … }), or null.
    resolveModels: (provider, account) => invokePlainly('aiResolveModels', provider, account),
    // What an install or a sign-in is printing: { provider, line }.
    onToolProgress: (callback) => ipcRenderer.on('aiToolProgress', (_event, progress) => callback(progress)),
    // `repair` ({ error, proposal }), when given, asks the model to fix a proposal the engine rejected.
    // `reference` ({ summary, assumptions, operations }), when given, is an earlier proposal for the model to adapt (Ask about this).
    // `options.onUsage(usage)` is told what the request used (src/assistantUsage.mjs), whether it is answered or fails.
    generateProposal: async (requestUuid, configurationUuid, request, context, history, repair, reference, options = {}) => {
        const result = await invokePlainly('aiGenerateProposal', { requestUuid, configurationUuid, request, context, history, repair, reference, alternatives: options?.alternatives ?? null, ...(options?.account ? { account: options.account } : {}), ...(options?.model ? { model: options.model } : {}), ...(options?.pictures?.length ? { pictures: options.pictures } : {}) });
        options?.onUsage?.(result.usage ?? null);
        // The exact model that answered (an alias such as Claude's "fable" made exact), when the provider said.
        if (result.answeredBy) options?.onModel?.(result.answeredBy);
        if (result.ok) return result.proposal;
        // What went wrong, as data: an error's own fields do not cross into the page, only its message.
        options?.onFailure?.({ code: result.error?.code ?? '', message: result.error?.message ?? '' });
        if (result.error?.code === 'requestCancelled') throw new DOMException(result.error.message, 'AbortError');
        const error = new Error(result.error?.message ?? 'The model provider could not generate a proposal.'); // i18n-ignore: the English the conversation keeps; the page shows it by its key
        error.code = result.error?.code;
        const key = result.error?.key ?? (result.error?.message ? '' : 'main.assistant.noProposal');
        if (key) {
            error.key = key;
            error.values = result.error?.values ?? {};
        }
        throw error;
    },
    cancelRequest: (requestUuid) => invokePlainly('aiCancelRequest', requestUuid),
    // Whether a configuration's model reads pictures (pages without text are sent to it as pictures); `options.model` the model chosen in
    // the panel for a vendor tool, in place of the configuration's.
    readsImages: (configurationUuid, options = {}) => invokePlainly('aiReadsImages', configurationUuid, { ...(options?.model ? { model: options.model } : {}) }),
    // What a request in flight is doing: stage, attempt and the latest of the model's own output.
    onProgress: (callback) => ipcRenderer.on('aiProgress', (_event, progress) => callback(progress))
});

// The assistant's history, kept for the person (docs/proposals/assistantHistory.md).
contextBridge.exposeInMainWorld('assistantHistory', {
    list: (query) => invokePlainly('assistantHistoryList', query),
    get: (id) => invokePlainly('assistantHistoryGet', id),
    findAnswer: (key) => invokePlainly('assistantHistoryFindAnswer', key),
    create: (options) => invokePlainly('assistantHistoryCreate', options),
    appendTurn: (id, turn) => invokePlainly('assistantHistoryAppendTurn', id, turn),
    updateTurn: (id, turnId, changes) => invokePlainly('assistantHistoryUpdateTurn', id, turnId, changes),
    rename: (id, title) => invokePlainly('assistantHistoryRename', id, title),
    remove: (id) => invokePlainly('assistantHistoryRemove', id),
    clear: () => invokePlainly('assistantHistoryClear'),
    usage: () => invokePlainly('assistantHistoryUsage'),
    // A checkpoint of the model (its document as JSON), kept in the conversation; resolves to its hash.
    putSnapshot: (id, documentJson) => invokePlainly('assistantHistoryPutSnapshot', id, documentJson),
    getSnapshot: (id, hash) => invokePlainly('assistantHistoryGetSnapshot', id, hash),
    // A fork of the conversation up to a turn (`including: false` for up to the turn before it), as a conversation of its own.
    fork: (id, turnId, options) => invokePlainly('assistantHistoryFork', id, turnId, options),
    // Continues a fork in a new window holding the model at the fork point.
    forkInNewWindow: (options) => invokePlainly('assistantForkInNewWindow', options),
    // Saves the conversation as Markdown where the person chooses; { path, fileName }, or null if they cancelled.
    exportMarkdown: (id) => invokePlainly('assistantHistoryExport', id),
    // Saved prompts, the person's own, apart from any conversation.
    listPrompts: () => invokePlainly('assistantPromptsList'),
    savePrompt: (text) => invokePlainly('assistantPromptsSave', text),
    removePrompt: (id) => invokePlainly('assistantPromptsRemove', id),
    clearPrompts: () => invokePlainly('assistantPromptsClear')
});

// Running a model on this computer through Ollama (docs/proposals/suggestedLocalModels.md).
contextBridge.exposeInMainWorld('localModels', {
    status: (endpoint) => invokePlainly('localModelsStatus', endpoint),
    pull: (endpoint, model) => invokePlainly('localModelsPull', endpoint, model),
    cancelPull: (model) => invokePlainly('localModelsCancelPull', model),
    searchHuggingFace: (query) => invokePlainly('localModelsSearchHuggingFace', query),
    huggingFaceFiles: (repository) => invokePlainly('localModelsHuggingFaceFiles', repository),
    // 'ollama' for Ollama's download page, or a Hugging Face repository for its page.
    openPage: (page) => invokePlainly('localModelsOpenPage', page),
    onPullProgress: (callback) => ipcRenderer.on('localModelsPullProgress', (_event, progress) => callback(progress))
});

contextBridge.exposeInMainWorld('addons', {
    listToolstripContributions: () => ipcRenderer.invoke('addonListToolstripContributions'),
    invokeCommand: (addonId, commandId, contexts) => ipcRenderer.invoke('addonInvokeCommand', { addonId, commandId, contexts }),
    publishEvent: (eventName, value) => {
        if (eventName === 'timeline.change') ipcRenderer.send('visualizerHostTimelineChange', value);
        else if (eventName === 'selection.change') ipcRenderer.send('visualizerHostSelectionChange', value);
    },
    closeContext: (contextName) => {
        if (contextName === 'resultSession') ipcRenderer.send('visualizerCloseSession');
    },
    onRequest: (requestName, callback) => {
        if (requestName === 'timeline.seek') {
            ipcRenderer.on('visualizerSeekRequest', (_event, time) => callback(time));
        }
    }
});
