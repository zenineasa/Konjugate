/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

import { app, autoUpdater, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, net, safeStorage, screen, session, shell, utilityProcess, webContents } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { access, copyFile, cp, link, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { availableParallelism, homedir, release as osRelease, tmpdir, totalmem } from 'node:os';
import { basename, delimiter, dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeProjectBundle, encodeProjectFile, inspectProjectFile, ProjectFileError } from './projectFile.mjs';
import { requireAppBundleContent } from './projectFileForms.mjs';
import { readFileAtMost } from './readFileAtMost.mjs';
import { assembleTransfer, sameTransferredDocument, splitForTransfer, transferSummary } from './projectTransfer.mjs';
import { createLintScheduler, lintHash } from './lintScheduler.mjs';
import { pythonProgramLintScript } from './pythonProgramLint.mjs';
import { choosePython, createKonjugatePython, downloadSize, missingModules, packageForModule, pythonVersion, shippedPython, validPackageName } from './pythonToolchain.mjs';
import { decodeObjectiveRunResult, encodeObjectiveRunRequest, frame, objectiveErrorLine } from './objectiveTest.mjs';
import { fitPartSamples, samplePart } from './fittedPartsRunner.mjs';
import { availableMemory } from './processTreeMemory.mjs';
import { PluginResolutionError, resolveInstalledPlugins } from './pluginResolver.mjs';
import { checkObjectiveWithEngine, describeNodeProgramWithEngine, describeProgramWithEngine, testProgramWithEngine, checkSubstepConvergenceWithEngine, cppProviderSdkPath, fitWithEngine, pythonProviderSdkPath, getEngineCapabilities, inferWithEngine, resolveEnginePath, resultForProject, startEngineRun, validateWithEngine } from './engineAdapter.mjs';
import { everyPlatformPlan, generateFmuPackage, mergeFmuPackages } from './fmiExport.mjs';
import { unlessAborted } from './unlessAborted.mjs';
import { agentConnection } from './mcpServer/connection.mjs';
import { administratorScript, cancelledByPerson, commandStatus, linkCommand, unlinkCommand } from './konjugateCommand.mjs';
import { defaultWorkspace as defaultAgentWorkspace } from './mcpServer/workspace.mjs';
import { installAgentLink } from './agentLinkMain.mjs';
import { unknownProjectRequirement } from './projectRequirements.mjs';
import { projectDocumentSignals, resultSignalsToCsv } from './resultExport.mjs';
import { matchRunConfiguration, splitCliArgs } from './cliArgs.mjs';
import {
    buildVisualizerDataEntry,
    createVisualizerSession,
    publicToolstripContributions,
    publicVisualizerContext,
    readSignalSeries,
    validateAddonManifest,
    visualizerDataFromEntry
} from './addonHost.mjs';
import { createAIConfigurationStore, createElectronCredentialVault } from './aiConfigurationStore.mjs';
import { createAIProviderRegistry } from './aiProviderRegistry.mjs';
import { validatePictures } from './assistantImageInput.mjs';
import { createVendorToolProviders, createVendorToolRunner } from './aiVendorTools.mjs';
import { createAssistantHistory } from './assistantHistory.mjs';
import { conversationMarkdown } from './assistantConversationMarkdown.mjs';
import { createLocalModels } from './localModels.mjs';
import { ollamaDownloadPage } from './suggestedLocalModels.mjs';
import { alternativesPrompt, createRemoteAIProviders } from './aiRemoteProviders.mjs';
import { ColumnCache } from './columnCache.mjs';
import { compareReadersWithOriginal, prepareReaderComparison } from './fmuComparison.mjs';
import { openResult } from './resultFile.mjs';
import { readVisualizerSeries } from './visualizerSeries.mjs';
import { defaultPlaybackSampleLimit, rendererResultProjection } from './resultSession.mjs';
import { createProviderToolchainStore, providerExecutionModes } from './providerToolchainStore.mjs';
import { createGpuCrashWatch, softwareRenderingArgument, softwareRenderingRelaunch, softwareRenderingSwitches } from './softwareRendering.mjs';
import { installSource, updateServer } from './updateCheck.mjs';
import { createUpdateCoordinator } from './updateCoordinator.mjs';
import { createAppImageInstaller } from './appImageUpdater.mjs';
import { createMacInstaller } from './macUpdater.mjs';
import { createUpdateSkipStore } from './updateSkipStore.mjs';
import { bugReportUrl, formatBugReportEmail } from './bugReport.mjs';
import { createLatestThrottle, createRequestWatchdog, maximumRequestSeconds } from './aiRequestTiming.mjs';
import { channelVideosFrom, fetchChannelVideos, fetchWelcomeFeed, highlightById, mergeWatchVideos, parseWelcomeFeed, selectHighlight, welcomeFeedUrl, welcomeImageUrl } from './welcomeFeed.mjs';
import { suggestedTutorials, welcomeLinks } from './welcomeModel.mjs';
import { createWelcomeStateStore, updateModes, withAssistantOpensOnLaunch, withEpisodeOpened, withHighlightShown, withLanguage, withLastSeenVersion, withTourCompleted, withTourOffered, withTutorialCompleted, withUpdateMode } from './welcomeStateStore.mjs';
import { groupTutorials, tutorialById, tutorialDataFiles, tutorialFmuFiles, tutorialModelFiles, tutorialPluginSamples, tutorialPythonModules, tutorialsForExample } from './tutorials/index.mjs';
import { fetchRecentBlogPosts } from './welcomeContent.mjs';
import { launchGreeting } from './firstLaunchTour.mjs';
import { shouldSkipWelcomeTrigger } from './welcomeTrigger.mjs';
import { guideKindSuffix } from './exampleGuide/guideKind.mjs';
import { auxiliaryWindowPresentation, auxiliaryWindowBounds } from './windowLifecycle.mjs';
import { windowShowOption } from './drivenWindows.mjs';
import { parseOpenedPathFromArgv, parseOpenLinkFromArgv } from './fileAssociation.mjs';
import { APPIMAGE_FILES_DESKTOP_FILE, DESKTOP_FILE, FILE_TYPES, MIME_PACKAGE_FILE, appImageFilesDesktopEntry, defaultAppKind, defaultsStatus, macDefaultsScript, mimePackageXml, openedFileKind, regQueryValue } from './fileTypes.mjs';
import { parseAppLink, resolveLinkedExample } from './exampleLink.mjs';
import { APPIMAGE_LINK_DESKTOP_FILE, appImageLinkDesktopEntry, LINK_SCHEME, linkHandlerKind } from './linkHandler.mjs';
import { LiveTwin } from './liveTwinHost.mjs';
import { describeRefit } from './twinOutline.mjs';
import { twinDemonstrations, twinDemonstrationVariants } from './twinDemonstrations.mjs';
import { startDemoDevice } from './twinDemoDevices.mjs';
import { eventText } from './twinEventText.mjs';
import { browseBacnet, findBacnetDevices } from './bacnetSource.mjs';
import { listSerialPorts, readModbusRegisters } from './modbusSource.mjs';
import { listenToBroker } from './mqttSource.mjs';
import { PushServiceHost } from './pushServiceHost.mjs';
import { pushCliUsage, runPushCli } from './pushCli.mjs';
import { browseOpcUa } from './opcuaSource.mjs';
import { listDiagnostics, onDiagnostic, recordDiagnostic } from './diagnosticsLog.mjs';
import { inspectPackageArchive, installPackageArchive, listInstalledPackages, loadNamespaceRegistry, packageCompatibility, packageKey, registryVideoUrlPattern, suitePluginHalfProblem, uninstallPackage } from './packageArchive.mjs';
import { isNewerPackageVersion } from './versionCompare.mjs';
import { checkEntryUpdate, createReleaseFactsCache, fetchRegistryImage, fetchRegistryScreenshot, fetchRemoteRegistry, identifyRegistryImage, installFromRegistryEntry, registryImageUrl, registryScreenshotUrl } from './registryClient.mjs';
import { inspectFmuArchive, installOrReuseFmu, installProjectAttachments, listInstalledFmus, projectFmuAttachments, uninstallFmu } from './fmuPackage.mjs';
import { fmuLibraryRows, fmuRemovalRefusal } from './fmuLibrary.mjs';
import { describeInstalledFmuPorts } from './fmiResolver.mjs';
import { chooseFmuBinary } from './fmiBinary.mjs';
import { readPackageSsd } from './sspPackage.mjs';
import { createTokenStore, sspPackageAtPath } from './sspFiles.mjs';
import { importSspSystem } from './sspImport.mjs';
import { buildSspExport, checkSspExport } from './sspExportBuild.mjs';
import { packageFmuAttachments, readIncludedProject } from './sspIncludedProject.mjs';
import { buildInstalledFmu, buildLog, buildsKept, fmuWithThisComputersBinary, removeBuilds, setBuildPreferred } from './fmuBuilds.mjs';
import { findCCompiler } from './fmuSourceBuild.mjs';
import { createPackedToolchain, toolchainResourcesDirectory } from './appToolchains.mjs';
import { snapLayout } from './snapEnvironment.mjs';
import { appFolders } from './cliLauncher.mjs';
import { chooseCppCompiler, cppCheckCommand, isZig, konjugateZigUsable, objectiveBuildArguments, zigLintFlags, zigTarget } from './konjugateCompiler.mjs';
import { toolchainPins, zigPin } from './toolchainPins.mjs';
import { createExtensionStateStore } from './extensionStateStore.mjs';
import { exampleCatalogEntry, exampleIdFromFileName, exampleLabel, listExampleFiles, readExampleGuide } from './exampleCatalog.mjs';
import { categoriesOf, exampleFacets } from './exampleCategories.mjs';
import { validateComponentTemplate } from './componentTemplate.mjs';
import { createUserLibraryStore } from './userLibraryStore.mjs';
import { describeIntervention, parameterChangeEntries } from './parameterHistory.mjs';
import { checkPythonModules, registerLauncherHandlers } from './launcherHost.mjs';
import { addonCacheDirectory } from './addonCache.mjs';
import { createAddonSettingsStore } from './addonSettingsStore.mjs';
import { createOwnershipDefaultsStore } from './ownershipDefaultsStore.mjs';
import { createInputBindingsStore } from './inputBindingsStore.mjs';
import { bluetoothSettingsUrl, controllersFromHid, gamepadHidFilters } from './connectedControllers.mjs';
import { controllerFocus } from './inputFocus.mjs';
import { publicNoticeOf, stampProjectContent } from './ownership.mjs';
import { keepAddonData, requestAddonData } from './projectAddonData.mjs';
import { normalizeShapeLibraryEntry, uploadedShapeEntry, uploadedShapeFileName, uploadedShapeFormat } from './shapeLibraryCatalog.mjs';
import { copyDocumentsInto, describeDocument, documentBytesAt, documentBytesOf, documentLink, documentStatus, documentTextOf, folderDocumentLimit, resolveDocument, scanFolder } from './documentLinks.mjs';
import { createDocumentTextCache, documentExtensions, documentKind, firstLines, textKinds } from './documentText.mjs';
import { readDocumentWith } from './documentKinds.mjs';
import { currentLanguage, englishText, errorForWindow, formatDateTime, languageEntry, listSeparator, LocalizedError, localizedMessage, messagePart, t, useLanguage } from './i18n.mjs';
import { untitledFilename } from './untitledProject.mjs';
import { languageArgument, resolveLanguage, withoutLanguageArgument } from './languageChoice.mjs';

// A handler's LocalizedError reaches its window with its key and values, for the window to show it in the person's language
// (src/i18n.mjs, errorForWindow). Every handler, launcherHost's too, is registered through this one ipcMain.
{
    const handle = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, listener) => handle(channel, async (...args) => {
        try {
            return await listener(...args);
        } catch (error) {
            throw errorForWindow(error);
        }
    });
}

// A test's own profile folder, so a test run never reads or writes the person's own (tests/cliMode.e2e.mjs runs --cli with it too; an update's
// end-to-end run, pointed at a stand-in release server, uses it too).
if ((['--interaction-test', '--generate-example-thumbnails', '--cli'].some((flag) => process.argv.includes(flag)) || process.env.KONJUGATE_UPDATE_SERVER) && process.env.KONJUGATE_INTERACTION_USER_DATA) {
    app.setPath('userData', process.env.KONJUGATE_INTERACTION_USER_DATA);
    // Whatever the app saves straight to Downloads (a tutorial's data file) lands beside the test's own data, not in the person's folder.
    app.setPath('downloads', join(process.env.KONJUGATE_INTERACTION_USER_DATA, 'Downloads'));
}
// A driven run (the interaction suite) never finds the computer's own Claude Code, Copilot CLI or Antigravity CLI, nor who they are
// signed in as, so no scenario depends on them or shows them: the tools are looked for only in the folders a test names in
// KONJUGATE_INTERACTION_TOOL_PATH (none unless it does), not on the PATH or where their installers put them, and run with a home
// folder of the run's own.
function drivenVendorToolRunner() {
    const home = join(app.getPath('userData'), 'toolHome');
    return createVendorToolRunner({
        home,
        installFolders: false,
        env: () => {
            const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^path$/i.test(name)));
            return { ...env, HOME: home, USERPROFILE: home, PATH: process.env.KONJUGATE_INTERACTION_TOOL_PATH ?? '' };
        }
    });
}
// A test run that dies of a fatal error (running out of memory, say) leaves Node's report of it, with the JavaScript stack at that moment,
// in KONJUGATE_INTERACTION_REPORTS: what was allocating is then known, not guessed.
if (process.argv.includes('--interaction-test') && process.env.KONJUGATE_INTERACTION_REPORTS && process.report) {
    process.report.directory = process.env.KONJUGATE_INTERACTION_REPORTS;
    process.report.reportOnFatalError = true;
    // And on SIGUSR2, which the interaction suite's memory watchdog sends when this process grows past its warning level.
    process.report.reportOnSignal = true;
}

// A --cli invocation is a one-shot batch job (run/validate a project, write output, exit), not
// a GUI instance -- it must run and exit on its own even while a real GUI instance is already
// open, so it skips single-instance-lock/open-file entirely below rather than risk being
// silently absorbed into an already-running instance's second-instance handler and never
// actually doing anything.
const isCliMode = process.argv.includes('--cli');

// macOS can fire 'open-file' (double-click on a .kjt) before 'ready' resolves on a cold
// launch -- queued here and drained once app.whenReady() runs, rather than assuming a window
// already exists. openOrFocusProjectFile/parseOpenedPathFromArgv are function declarations
// defined further down; referencing them here is safe since neither handler below can run
// before the rest of this module (and their const dependencies) has finished evaluating.
const openFileQueue = [];
// "Open this example" links (konjugate://open?example=…, docs/proposals/openExampleLinks.md): macOS hands them over as 'open-url',
// on a cold launch before 'ready' as well, so they wait here like files. (A development or driven run is never the scheme's handler
// unless asked, see registerLinkHandlerForDevelopment, and a driven run has a lock of its own: it hears only the links its tests send.)
const openLinkQueue = [];
const takesLinks = !isCliMode;
if (!isCliMode) {
    app.on('open-file', (event, path) => {
        event.preventDefault();
        if (app.isReady()) openOrFocusProjectFile(path);
        else openFileQueue.push(path);
    });
    app.on('open-url', (event, url) => {
        event.preventDefault();
        const link = takesLinks ? parseAppLink(url) : null;
        if (!link) return;
        if (app.isReady()) openExampleFromLink(link);
        else openLinkQueue.push(link);
    });

    // Must run after the userData override above (requestSingleInstanceLock's lock file lives
    // under userData) so interaction-test/thumbnail runs never false-positive collide with a
    // real running instance, or each other in CI, by checking the default profile's lock file
    // instead.
    if (!app.requestSingleInstanceLock()) {
        app.quit();
        process.exit(0);
    }
    app.on('second-instance', (_event, argv) => {
        // Windows and Linux hand a link to a second instance, which quits under the lock above.
        const link = takesLinks ? parseOpenLinkFromArgv(argv) : null;
        if (link) {
            openExampleFromLink(link);
            return;
        }
        const path = parseOpenedPathFromArgv(argv);
        if (path) {
            openOrFocusProjectFile(path);
            return;
        }
        const [anyProjectWindow] = projectWindows;
        if (anyProjectWindow?.isMinimized()) anyProjectWindow.restore();
        anyProjectWindow?.show();
        anyProjectWindow?.focus();
    });
}

// Backstop for anything logged via console.error/console.warn -- including paths nobody has
// explicitly wired up to a UI element -- so it still reaches the renderer's diagnostics panel
// instead of vanishing into a console nobody watching a packaged app will ever open.
function formatConsoleArgs(args) {
    return args.map((arg) => (
        arg instanceof Error ? (arg.stack || arg.message) : (typeof arg === 'string' ? arg : JSON.stringify(arg))
    )).join(' ');
}
const originalConsoleError = console.error.bind(console);
const originalConsoleWarn = console.warn.bind(console);
console.error = (...args) => {
    originalConsoleError(...args);
    recordDiagnostic({ severity: 'error', message: formatConsoleArgs(args) });
};
console.warn = (...args) => {
    originalConsoleWarn(...args);
    recordDiagnostic({ severity: 'warning', message: formatConsoleArgs(args) });
};
// A one-shot command-line run (--cli cat, run, validate) that meets an error nothing caught says it and exits with 1: left running, it
// would never end, and whatever waits for it (git diff running `--cli cat` as a textconv, a script) would wait for ever. The push
// service and the agents' server (--cli serve, mcp) keep going, as the app does.
const exitsOnUncaughtError = isCliMode && !['serve', 'mcp'].includes(process.argv[process.argv.indexOf('--cli') + 1]);
const uncaught = (what) => (error) => {
    console.error(`${what}:`, error);
    if (exitsOnUncaughtError) app.exit(1);
};
process.on('uncaughtException', uncaught('Uncaught exception'));
process.on('unhandledRejection', uncaught('Unhandled rejection'));

// On a Linux machine whose GPU Chromium cannot use (a virtual machine's, typically), the GPU process keeps crashing and
// WebGL never starts, so the app restarts once in software rendering and remembers it here. Deleting this file goes back
// to the GPU.
const softwareRenderingMarker = join(app.getPath('userData'), 'softwareRendering');
const softwareRendering = process.platform === 'linux' && (process.argv.includes(softwareRenderingArgument) || existsSync(softwareRenderingMarker));
if (softwareRendering) {
    for (const [name, value] of softwareRenderingSwitches) app.commandLine.appendSwitch(name, value);
} else {
    app.commandLine.appendSwitch('ignore-gpu-blocklist');
    app.commandLine.appendSwitch('enable-gpu-rasterization');
}
// Chromium's own language stays English whatever the system's or the person's (docs/proposals/i18n.md): the browser's
// number fields read and show numbers by it, and fields keep the dot in every language (src/renderer/numberFields.mjs
// takes a comma too). The app's own words follow the chosen language through src/i18n.mjs, and the system's languages are
// read with app.getPreferredSystemLanguages(), which this does not change. Set last, so a --lang on the command line
// (Konjugate's own, for opening a language for a launch) does not reach Chromium.
app.commandLine.appendSwitch('lang', 'en-US');
if (process.platform === 'linux' && !softwareRendering && !isCliMode) {
    const gpuCrashes = createGpuCrashWatch();
    let relaunching = false;
    app.on('child-process-gone', (_event, details) => {
        if (details.type !== 'GPU' || details.reason === 'clean-exit' || relaunching) return;
        if (!gpuCrashes.record(Date.now())) return;
        relaunching = true;
        console.warn(`The GPU process keeps failing (${details.reason}); restarting with software rendering. Delete ${softwareRenderingMarker} to try the GPU again.`);
        try {
            mkdirSync(dirname(softwareRenderingMarker), { recursive: true });
            writeFileSync(softwareRenderingMarker, 'The GPU process kept crashing here, so the app renders in software.\n');
        } catch (error) {
            console.warn('Could not remember software rendering:', error);
        }
        app.relaunch(softwareRenderingRelaunch({ argv: process.argv, appImagePath: process.env.APPIMAGE }));
        app.exit(0);
    });
}

const currentDir = dirname(fileURLToPath(import.meta.url));
// Konjugate's own icon, used by every window (the project window and each auxiliary and add-on window) so none
// falls back to the default Electron icon in a taskbar or window switcher.
const appIconPath = join(currentDir, '..', 'assets', 'icons', 'app.png');
const pendingEncryptedPaths = new Set();
// Every open project window, plus one state record per window replacing what used to be a
// single set of module-level globals -- each project window gets its own aux windows (example
// guide/about, provider editor, results visualizer) and its own pending-provider-apply state,
// since two project windows can now legitimately have any of these open at once.
const projectWindows = new Set();
const projectWindowState = new WeakMap();
function createProjectWindowState() {
    return {
        exampleGuideWindow: null, exampleGuideBounds: null,
        providerEditorWindow: null, providerEditorBounds: null, providerEditorOwner: null, pendingProviderApply: null, providerEditorDirty: false,
        analysisWindow: null, analysisAddonId: null, visualizerManifest: null, visualizerSession: null,
        currentProjectPath: null,
        // The component files the window's project links (docs/proposals/rootPorts.md): a window about to save one is told
        // which open projects would be asked about a change to its interface.
        linkedComponentPaths: []
    };
}
// A window created specifically to open an OS-provided file (double-click, second-instance
// argv, macOS open-file) stores its decode outcome here -- keyed by promise rather than a
// plain value so it's set synchronously at window-creation time (avoiding a race against the
// renderer's own pending-open pull, which can fire before an async readFile/decode settles).
const pendingWindowOpens = new WeakMap();
const addonRegistry = new Map();
const activeEngineJobs = new Map();
const completedEngineResults = new Map();
const comparisonResults = new Map();
const senderComparisonRefs = new Map();
// The numbers read from all of their files, kept while there is room: for the whole app, however many results are open.
const resultColumns = new ColumnCache(Math.min(256 * 1024 * 1024, totalmem() / 8));
const activeAIRequests = new Map();
const activeAIOperations = new Set();
const activeValidationOperations = new Set();
const activeInferenceOperations = new Set();
const activeFittingOperations = new Set();
const activeSamplingOperations = new Set();
let aiProviderRegistry = null;
let aiConfigurationStore = null;
let assistantHistory = null;
let providerToolchainStore = null;
let extensionStateStore = null;
// Set once an add-on/plugin is installed or uninstalled (not FMUs, and not enable/disable --
// both already take effect immediately) and never cleared except by an actual restart, since
// that's what makes it true again. Broadcast to every open window, not just the one the install
// happened in, since a restart affects the whole app.
// ---- Package compatibility (docs/proposals/packageCompatibility.md)
//
// An installed package can need a newer Konjugate than the one running (after the app is downgraded, or when a package was put
// in place by hand). Such a package is not loaded: it is left out of discovery like a disabled one, listed as incompatible, and
// offered a compatible release. Returns a Map of packageKey -> { compatible: false, reason, required, running }.
async function incompatiblePackages() {
    const appVersion = app.getVersion();
    const installed = await listInstalledPackages(join(app.getPath('userData'), 'packages'));
    const incompatible = new Map();
    for (const pkg of installed) {
        const verdict = packageCompatibility({ minimumKonjugateVersion: pkg.minimumKonjugateVersion }, appVersion);
        if (!verdict.compatible) incompatible.set(packageKey(pkg.packageType, pkg.packageId, pkg.version), verdict);
    }
    return incompatible;
}
// Disabled and incompatible packages together: the keys discovery and plugin resolution must not load.
async function unavailablePackageKeys() {
    return [...await extensionStateStore.list(), ...(await incompatiblePackages()).keys()];
}

// What is known about each published release of each registry package (its minimum Konjugate version and API versions, never a
// verdict about this app), kept on disk so a release that is too new is not downloaded again at every start. See registryClient.mjs.
let releaseFactsCachePromise = null;
function releaseFactsCache() {
    releaseFactsCachePromise ??= (async () => {
        const file = join(app.getPath('userData'), 'packages', 'releaseFacts.json');
        const initial = await readFile(file, 'utf8').then((text) => JSON.parse(text)).catch(() => ({}));
        return createReleaseFactsCache({
            initial: initial && typeof initial === 'object' && !Array.isArray(initial) ? initial : {},
            onChange: (facts) => { mkdir(dirname(file), { recursive: true }).then(() => writeFile(file, JSON.stringify(facts))).catch(() => {}); }
        });
    })();
    return releaseFactsCachePromise;
}

let packageRestartPending = false;
function markPackageRestartPending() {
    packageRestartPending = true;
    // Whatever's on disk just changed, so a cached update check (see packageCheckUpdates below) may
    // now be reporting a package as outdated that was just updated, or missing one just installed.
    packageUpdatesCache = null;
    for (const window of projectWindows) {
        if (!window.isDestroyed()) window.webContents.send('packageRestartPendingChanged', true);
    }
}
// { checkedAt, promise } for the last packageCheckUpdates run, shared by every window -- each
// window's renderer checks once on startup to badge its Extensions button, and without this a
// handful of open windows would each spend their own round of GitHub API calls (unauthenticated:
// 60/hour/IP) on an identical answer. Cleared by markPackageRestartPending above.
let packageUpdatesCache = null;
const packageUpdatesCacheTtlMs = 60 * 60 * 1000;
let applicationShutdownPromise = null;
let applicationShutdownComplete = false;

function getWindowFromEvent(event) {
    return BrowserWindow.fromWebContents(event.sender);
}

function senderIs(window, event) {
    return Boolean(window && !window.isDestroyed() && event.sender === window.webContents);
}

function isProjectWindow(window) {
    return Boolean(window && !window.isDestroyed() && projectWindows.has(window));
}

function senderIsProjectWindow(event) {
    return isProjectWindow(getWindowFromEvent(event));
}

// i18n-ignore-start: a refusal to code in a window that is not a project's, never shown to a person
function requireProjectWindow(event, message = 'Only a project window can do this.') {
// i18n-ignore-end
    if (!senderIsProjectWindow(event)) throw new Error(message);
}

// Reverse lookup for an auxiliary window's own IPC handlers: given the event from e.g. the
// results-visualizer window itself, find which project window owns it (by comparing against
// that field in every project window's state record) -- the aux window has no identity of its
// own to gate on, only "whichever project window currently has one open under this field."
function projectWindowForAuxSender(event, field) {
    for (const projectWindow of projectWindows) {
        if (senderIs(projectWindowState.get(projectWindow)[field], event)) return projectWindow;
    }
    return null;
}

function installCustomWindowState(window) {
    const sendExpandedState = (expanded) => {
        if (!window.webContents.isDestroyed()) window.webContents.send('windowMaximizedChange', expanded);
    };
    window.on('maximize', () => sendExpandedState(true));
    window.on('unmaximize', () => sendExpandedState(false));
    window.on('enter-full-screen', () => sendExpandedState(true));
    window.on('leave-full-screen', () => sendExpandedState(false));
    window.webContents.on('did-finish-load', () => {
        sendExpandedState(process.platform === 'darwin' ? window.isFullScreen() : window.isMaximized());
    });
}

// pendingFileOpen, when given, is a Promise resolving to the payload the new window's
// renderer will pull via projectPendingOpen once it's ready to load a project.
// The interaction tests' project windows are this size whatever the screen, rather than maximized: on a CI runner's
// 1024x768 screen an open editor card leaves the canvas too narrow for the scenarios' nodes, so the same suite passed
// on a large display and failed there. Larger than the screen is allowed (macOS needs enableLargerThanScreen for it);
// the part off the screen is still drawn, and the tests send their input to the window, not to the screen.
// KONJUGATE_INTERACTION_WINDOW_SIZE=1024x674 runs them at another size, as when a failure on a runner is reproduced.
const interactionTestWindowSize = process.argv.includes('--interaction-test')
    ? (([width, height]) => ({ width, height }))((process.env.KONJUGATE_INTERACTION_WINDOW_SIZE ?? '1920x1050').split('x').map(Number))
    : null;

function createProjectWindow(pendingFileOpen) {
    const window = new BrowserWindow({
        width: 1200,
        height: 760,
        ...(interactionTestWindowSize ? { ...interactionTestWindowSize, x: 0, y: 0, enableLargerThanScreen: true } : {}),
        ...windowShowOption(),
        minWidth: 720,
        minHeight: 480,
        frame: false,
        backgroundColor: '#08111f',
        title: 'Konjugate', // i18n-ignore: the app's name
        icon: appIconPath,
        webPreferences: {
            preload: join(currentDir, 'preload.mjs'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            backgroundThrottling: false
        }
    });
    if (interactionTestWindowSize) window.setSize(interactionTestWindowSize.width, interactionTestWindowSize.height);
    else window.maximize();
    projectWindows.add(window);
    projectWindowState.set(window, createProjectWindowState());
    if (pendingFileOpen) pendingWindowOpens.set(window, pendingFileOpen);
    window.on('closed', () => projectWindows.delete(window));
    window.on('focus', () => { void offerChangedProjectFile(window); });

    const owner = window.webContents;
    const ownerUnavailable = () => {
        abortAIOperations(owner);
        shutdownValidationOperations(owner);
        shutdownInferenceOperations(owner);
        shutdownFittingOperations(owner);
        shutdownSamplingOperations(owner);
        shutdownEngineJobs(owner);
    };
    owner.once('destroyed', ownerUnavailable);
    owner.once('render-process-gone', ownerUnavailable);

    installCustomWindowState(window);

    window.loadFile(join(currentDir, 'renderer', 'index.html'));
    return window;
}

function findProjectWindowByPath(path) {
    for (const projectWindow of projectWindows) {
        if (projectWindowState.get(projectWindow).currentProjectPath === path) return projectWindow;
    }
    return null;
}

// The single entry point for every OS-initiated open (double-click, second-instance argv,
// macOS open-file): reuses an already-open window on this exact file rather than opening a
// confusing duplicate, otherwise opens a new window and lets its renderer pull the decoded
// (or failed) payload once it's ready via projectPendingOpen.
function openOrFocusProjectFile(path) {
    // A package is offered for installing, in a window already open when there is one, rather than opened in a window of its own.
    const kind = openedFileKind(path);
    if (kind === 'addon' || kind === 'plugin') {
        offerPackageFromOutside(path);
        return;
    }
    const existing = findProjectWindowByPath(path);
    if (existing) {
        if (existing.isMinimized()) existing.restore();
        existing.show();
        existing.focus();
        // Opened again from outside (an agent's open_in_app, a double-click after another program saved it): the window offers the file
        // as it is now, if it changed.
        void offerChangedProjectFile(existing);
        return;
    }
    createProjectWindow(openedFilePayload(path).catch((error) => ({ error: errorForWindow(error).message })));
}

// ---- "Open this example" links: konjugate://open?example=<id> (docs/proposals/openExampleLinks.md) --------------------------------
// The link names a bundled example and nothing else (src/exampleLink.mjs): the example opens as the Examples dialog opens it, guide and
// all, never run. It goes to a new project window, so a project already open is never asked about, unless the window in front is
// empty, untitled and unchanged, which takes it. A name this version does not have is said in a window, with the web edition's copy a
// click away. Any page can send such a link, so the same one within two seconds only brings back the window it opened.
const recentExampleLinks = new Map();
const exampleLinkRepeatMs = 2000;

async function bundledExampleEntries() {
    const manifest = await examplesManifest();
    return (await exampleFiles()).map((id) => ({ id, formerIds: manifest.get(exampleIdFromFileName(id))?.formerIds ?? [] }));
}

// What the window opening a link is to do: { example: id } or { exampleLinkUnknown: value }; null when the link names no example.
async function linkedExamplePending(link) {
    if (link?.action !== 'open' || !link.value) return null;
    const example = resolveLinkedExample(link.fileId, await bundledExampleEntries().catch(() => []));
    return example ? { example: example.id } : { exampleLinkUnknown: link.fileId ? link.value : null };
}

// `window` is the window, or a promise of it while the link is still being opened: remembered the moment the link arrives, so the
// same link again before its window exists does not open a second one.
function rememberExampleLink(link, window) {
    if (link?.value) recentExampleLinks.set(link.value, { window: Promise.resolve(window), at: Date.now() });
}

function bringToFront(window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
}

function frontProjectWindow() {
    const focused = BrowserWindow.getFocusedWindow();
    return focused && projectWindows.has(focused) ? focused : [...projectWindows].at(-1) ?? null;
}

// Offers the link to a window already open: its page takes it only when its project is empty, untitled and unchanged, and nothing is
// running (or, for a name this version lacks, to say so). Whether it did; no answer within a few seconds is a no.
const linkOffersWaiting = new Map();
let linkOfferCount = 0;
function offerLinkToWindow(window, pending) {
    if (window.isDestroyed() || window.webContents.isLoading()) return Promise.resolve(false);
    const token = ++linkOfferCount;
    return new Promise((resolve) => {
        const timer = setTimeout(() => { linkOffersWaiting.delete(token); resolve(false); }, 4000);
        linkOffersWaiting.set(token, { sender: window.webContents, settle: (taken) => { clearTimeout(timer); linkOffersWaiting.delete(token); resolve(taken === true); } });
        window.webContents.send('exampleLinkOffer', token, pending);
    });
}
ipcMain.handle('exampleLinkOfferAnswer', (event, token, taken) => {
    const waiting = linkOffersWaiting.get(token);
    if (!waiting || waiting.sender !== event.sender) return false;
    waiting.settle(taken);
    return true;
});

async function openExampleFromLink(link) {
    const recent = link?.value ? recentExampleLinks.get(link.value) : null;
    if (recent && Date.now() - recent.at < exampleLinkRepeatMs) {
        const window = await recent.window.catch(() => null);
        if (window && !window.isDestroyed()) {
            bringToFront(window);
            return window;
        }
    }
    const opening = openExampleFromLinkNow(link);
    rememberExampleLink(link, opening);
    return opening;
}

async function openExampleFromLinkNow(link) {
    const pending = await linkedExamplePending(link);
    const front = frontProjectWindow();
    if (!pending?.example && !pending?.exampleLinkUnknown) {
        // A link that names nothing this app opens: the app comes to the front, and that is all.
        const window = front ?? createProjectWindow();
        bringToFront(window);
        return window;
    }
    const window = front && await offerLinkToWindow(front, pending) ? front : createProjectWindow(Promise.resolve(pending));
    bringToFront(window);
    return window;
}

// Which copy opens konjugate:// links, for the copies no installer registered (src/linkHandler.mjs): Settings › General shows whether
// this one does, and makes it the one on request. Nothing is registered without the person asking, since a zip copy or an AppImage
// moved or deleted afterwards would leave a handler that opens nothing.
const linkHandlerCopy = linkHandlerKind({ packaged: app.isPackaged });
const runQuietly = (command, args) => new Promise((resolve) => {
    execFile(command, args, { timeout: 5000 }, (error, stdout) => resolve(error ? null : String(stdout).trim()));
});
const appImageLinkEntryPath = () => join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'applications', APPIMAGE_LINK_DESKTOP_FILE);

async function linkHandlerStatus() {
    if (!linkHandlerCopy) return { kind: null, registered: false };
    if (linkHandlerCopy === 'windows') return { kind: 'windows', registered: app.isDefaultProtocolClient(LINK_SCHEME) };
    const written = await readFile(appImageLinkEntryPath(), 'utf8').catch(() => null);
    const handler = await runQuietly('xdg-mime', ['query', 'default', `x-scheme-handler/${LINK_SCHEME}`]);
    return { kind: 'appimage', registered: written === appImageLinkDesktopEntry(process.env.APPIMAGE) && handler === APPIMAGE_LINK_DESKTOP_FILE, entryPath: appImageLinkEntryPath() };
}

ipcMain.handle('linkHandlerStatus', () => linkHandlerStatus());
ipcMain.handle('linkHandlerRegister', async () => {
    if (linkHandlerCopy === 'windows') app.setAsDefaultProtocolClient(LINK_SCHEME);
    if (linkHandlerCopy === 'appimage') {
        const path = appImageLinkEntryPath();
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, appImageLinkDesktopEntry(process.env.APPIMAGE));
        await runQuietly('xdg-mime', ['default', APPIMAGE_LINK_DESKTOP_FILE, `x-scheme-handler/${LINK_SCHEME}`]);
        await runQuietly('update-desktop-database', [dirname(path)]);
    }
    return linkHandlerStatus();
});
ipcMain.handle('linkHandlerUnregister', async () => {
    if (linkHandlerCopy === 'windows') app.removeAsDefaultProtocolClient(LINK_SCHEME);
    if (linkHandlerCopy === 'appimage') {
        await rm(appImageLinkEntryPath(), { force: true });
        await runQuietly('update-desktop-database', [dirname(appImageLinkEntryPath())]);
    }
    return linkHandlerStatus();
});

// Settings › General › Files Konjugate opens (src/fileTypes.mjs): whether a double-click on a project, an SSP or an FMU opens it in this
// app, and making it so on request. Every package registers SSP and FMU without claiming them; which app opens them by default is changed
// only here, when asked.
// A development run shows the row only when asked (KONJUGATE_FILE_DEFAULTS=1), as it takes links only when asked: it is not the app a
// person installed, and on macOS it would be made the default as Electron.
const fileDefaultsKind = defaultAppKind({ packaged: app.isPackaged || process.env.KONJUGATE_FILE_DEFAULTS === '1' });
const runJson = async (command, args) => {
    const output = await runQuietly(command, args);
    try { return output ? JSON.parse(output) : null; } catch { return null; }
};
const macBundleId = () => process.env.__CFBundleIdentifier || 'com.konjugate';
const appImageFilesEntryPath = () => join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'applications', APPIMAGE_FILES_DESKTOP_FILE);
const linuxDataHome = () => process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
const windowsUserChoice = async (type) => regQueryValue(await runQuietly('reg', ['query', `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.${type.extension}\\UserChoice`, '/v', 'ProgId']), 'ProgId')
    ?? regQueryValue(await runQuietly('reg', ['query', `HKCR\\.${type.extension}`, '/ve']));
// Whether Konjugate's ProgIDs open this very copy: an installed one, which its installer registered for every user, or a zip copy that
// registered itself for this user on an earlier request.
const windowsProgIdsOpenThisCopy = async () => {
    for (const type of FILE_TYPES) {
        const command = regQueryValue(await runQuietly('reg', ['query', `HKCR\\${type.progId}\\shell\\open\\command`, '/ve']));
        if (!command || !command.toLowerCase().includes(process.execPath.toLowerCase())) return false;
    }
    return true;
};

async function fileDefaultsState() {
    if (!fileDefaultsKind) return { kind: null };
    if (fileDefaultsKind === 'sandboxed') return { kind: 'sandboxed', status: { project: null, ssp: null, fmu: null } };
    if (fileDefaultsKind === 'macos') {
        const answer = await runJson('osascript', ['-l', 'JavaScript', '-e', macDefaultsScript()]);
        return { kind: 'macos', status: await defaultsStatus((type) => (answer?.[type.kind] ? answer[type.kind].handler ?? '' : null), () => macBundleId()) };
    }
    if (fileDefaultsKind === 'windows') {
        // A Store copy's ProgIDs are Windows' own (AppX…), so whether it is the default is not known here; the button opens Default apps.
        if (process.windowsStore) return { kind: 'windows', status: { project: null, ssp: null, fmu: null } };
        return { kind: 'windows', status: await defaultsStatus(async (type) => (await windowsUserChoice(type)) ?? '', (type) => type.progId) };
    }
    const entry = fileDefaultsKind === 'appimage' ? APPIMAGE_FILES_DESKTOP_FILE : DESKTOP_FILE;
    return { kind: fileDefaultsKind, status: await defaultsStatus((type) => runQuietly('xdg-mime', ['query', 'default', type.mimeType]), () => entry) };
}

async function makeFileDefaults() {
    if (fileDefaultsKind === 'macos') {
        await runJson('osascript', ['-l', 'JavaScript', '-e', macDefaultsScript(macBundleId())]);
    } else if (fileDefaultsKind === 'windows') {
        // Windows lets no app make itself the default: Default apps opens at Konjugate's page, where the person chooses. A zip copy, which
        // no installer registered, first registers its ProgIDs and that page for this user.
        let page = 'ms-settings:defaultapps';
        if (!process.windowsStore) {
            if (!await windowsProgIdsOpenThisCopy()) {
                const classes = 'HKCU\\Software\\Classes';
                for (const type of FILE_TYPES) {
                    await runQuietly('reg', ['add', `${classes}\\${type.progId}`, '/ve', '/d', type.name, '/f']);
                    await runQuietly('reg', ['add', `${classes}\\${type.progId}\\DefaultIcon`, '/ve', '/d', join(process.resourcesPath, `${type.icon}.ico`), '/f']);
                    await runQuietly('reg', ['add', `${classes}\\${type.progId}\\shell\\open\\command`, '/ve', '/d', `"${process.execPath}" "%1"`, '/f']);
                    await runQuietly('reg', ['add', `${classes}\\.${type.extension}\\OpenWithProgids`, '/v', type.progId, '/d', '', '/f']);
                    await runQuietly('reg', ['add', 'HKCU\\Software\\com.konjugate\\Capabilities\\FileAssociations', '/v', `.${type.extension}`, '/d', type.progId, '/f']);
                }
                await runQuietly('reg', ['add', 'HKCU\\Software\\com.konjugate\\Capabilities', '/v', 'ApplicationName', '/d', 'Konjugate', '/f']);
                await runQuietly('reg', ['add', 'HKCU\\Software\\com.konjugate\\Capabilities', '/v', 'ApplicationDescription', '/d', 'Graph-native engineering simulation', '/f']);
                await runQuietly('reg', ['add', 'HKCU\\Software\\RegisteredApplications', '/v', 'Konjugate', '/d', 'Software\\com.konjugate\\Capabilities', '/f']);
                page = 'ms-settings:defaultapps?registeredAppUser=Konjugate';
            } else {
                page = 'ms-settings:defaultapps?registeredAppMachine=Konjugate';
            }
        }
        await shell.openExternal(page);
    } else if (fileDefaultsKind === 'linux' || fileDefaultsKind === 'appimage') {
        let entry = DESKTOP_FILE;
        if (fileDefaultsKind === 'appimage') {
            // As the link handler does for links: the types, their icons and a desktop entry of this AppImage's, in the home folder.
            entry = APPIMAGE_FILES_DESKTOP_FILE;
            const data = linuxDataHome();
            await mkdir(join(data, 'mime', 'packages'), { recursive: true });
            await writeFile(join(data, 'mime', 'packages', MIME_PACKAGE_FILE), mimePackageXml());
            for (const type of FILE_TYPES) {
                for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
                    const icons = join(data, 'icons', 'hicolor', `${size}x${size}`, 'mimetypes');
                    await mkdir(icons, { recursive: true });
                    await writeFile(join(icons, `${type.mimeType.replace('/', '-')}.png`), await readFile(join(app.getAppPath(), 'assets', 'icons', 'files', type.icon, `${size}.png`)));
                }
            }
            await mkdir(dirname(appImageFilesEntryPath()), { recursive: true });
            await writeFile(appImageFilesEntryPath(), appImageFilesDesktopEntry(process.env.APPIMAGE));
            await runQuietly('update-mime-database', [join(data, 'mime')]);
            await runQuietly('update-desktop-database', [dirname(appImageFilesEntryPath())]);
        }
        await runQuietly('xdg-mime', ['default', entry, ...FILE_TYPES.map((type) => type.mimeType)]);
    }
    return fileDefaultsState();
}

ipcMain.handle('fileDefaultsStatus', () => fileDefaultsState());
ipcMain.handle('fileDefaultsMake', () => makeFileDefaults());

// A development run takes links only when asked (KONJUGATE_REGISTER_LINKS=1): otherwise it would take them from the installed app.
function registerLinkHandlerForDevelopment() {
    if (app.isPackaged || isCliMode || process.env.KONJUGATE_REGISTER_LINKS !== '1') return;
    app.setAsDefaultProtocolClient(LINK_SCHEME, process.execPath, [resolve(process.argv[1])]);
}

// What the app knows about updates, and when to ask GitHub again -- see src/updateCoordinator.mjs and
// docs/updates.md. There is no dialog: a quiet badge on the title bar's Konjugate button and the
// Updates section of the Welcome window show the result, and the windows are told whenever it changes.
let updateCoordinator = null;
let updateInstaller = null;

function broadcastUpdateStatus(status) {
    for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('appUpdateStatus', status);
    }
}

// forTests: an interaction-test run, which reaches no network: GitHub is stood in for by an answer of the running version, so the Updates
// section and Settings › General › Updates are there to test, and there is never anything to update to.
async function startUpdateChecks({ forTests = false } = {}) {
    const source = installSource({ packaged: app.isPackaged, version: app.getVersion() });
    // What puts an update in place for this install (docs/proposals/autoUpdates.md): an AppImage updates itself from its zsync delta, checked
    // against the release's signed manifest; everything else is updated by its store or package manager, or by hand.
    // A macOS app installed from the DMG updates itself through Squirrel.Mac, given only a ZIP checked against the same manifest.
    const server = updateServer() ? { releaseBase: updateServer() } : {};
    const installer = source === 'appimage' && process.env.APPIMAGE ? createAppImageInstaller({ appImagePath: process.env.APPIMAGE, ...server })
        : source === 'other' && process.platform === 'darwin' && app.isPackaged
            ? createMacInstaller({ autoUpdater, inApplications: () => app.isInApplicationsFolder(), downloadDirectory: join(app.getPath('userData'), 'updates'), ...server })
            : null;
    updateInstaller = forTests ? null : installer;
    updateCoordinator = createUpdateCoordinator({
        source,
        running: app.getVersion(),
        appImagePath: process.env.APPIMAGE,
        skipStore: createUpdateSkipStore({ directory: app.getPath('userData') }),
        onChange: broadcastUpdateStatus,
        mode: (await welcomeState().get()).updateMode,
        installer: forTests ? null : installer,
        ...(forTests ? { fetchLatest: async () => ({ version: app.getVersion(), url: 'https://github.com/zenineasa/Konjugate/releases', assetNames: [] }) } : {})
    });
    await updateCoordinator.init();
    // The launch check. Later ones happen when a window regains focus and the last good answer is a
    // day old (below), which is what covers an app left running for days.
    updateCoordinator.maybeCheck();
}

ipcMain.handle('appUpdateStatus', () => updateCoordinator?.status() ?? null);
ipcMain.handle('appUpdateCheckNow', async () => (updateCoordinator ? await updateCoordinator.checkNow() : null));
ipcMain.handle('appUpdateSkip', (_event, version) => {
    if (typeof version !== 'string' || version === '') return updateCoordinator?.status() ?? null;
    return updateCoordinator.skip(version);
});
// Download and install, and Settings › General › Updates (docs/proposals/autoUpdates.md). The choice is kept with the Welcome state, beside
// the language.
ipcMain.handle('appUpdateInstall', () => updateCoordinator?.installNow() ?? null);
// Pause (Stop, where the download cannot be continued): Update now resumes it.
ipcMain.handle('appUpdatePause', () => updateCoordinator?.pause() ?? null);
ipcMain.handle('appUpdateSetMode', async (_event, mode) => {
    if (!updateModes.includes(mode)) return updateCoordinator?.status() ?? null;
    await welcomeState().update((state) => withUpdateMode(state, mode));
    return updateCoordinator?.setMode(mode) ?? null;
});
// Restart now, once an update is in place: each project window is asked first, as for a new language. An AppImage starts again from its
// file (APPIMAGE), not from the copy of its contents this run was started from, which is the old version's.
ipcMain.handle('appUpdateRestart', async () => {
    if (updateCoordinator?.status().install?.state !== 'ready') return false;
    if (!await projectWindowsAgreeToRestart()) return false;
    // macOS: Squirrel.Mac puts the new app in place as Konjugate quits, and starts it.
    if (updateInstaller?.kind === 'mac') {
        updateInstaller.quitAndInstall();
        return true;
    }
    app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE, args: process.argv.slice(1) } : {});
    app.quit();
    return true;
});
// A macOS app run from where it cannot be replaced (Downloads, the DMG, translocated by Gatekeeper): moved to Applications, which starts it
// again from there, and the update can then be put in place.
ipcMain.handle('appUpdateMoveToApplications', () => {
    if (process.platform !== 'darwin' || app.isInApplicationsFolder()) return false;
    return app.moveToApplicationsFolder();
});
// The window never supplies the text: the command comes from the status the main process holds, so a
// page cannot put anything it likes on the clipboard through this.
ipcMain.handle('appUpdateCopyCommand', async () => {
    const command = updateCoordinator?.status().command;
    if (!command) return false;
    await clipboard.writeText(command);
    return true;
});
app.on('browser-window-focus', () => { updateCoordinator?.maybeCheck(); });

async function openGuideWindow(projectWindow, payload) {
    const state = projectWindowState.get(projectWindow);
    if (!state.exampleGuideWindow || state.exampleGuideWindow.isDestroyed()) {
        const createdWindow = new BrowserWindow({
        icon: appIconPath,
            ...auxiliaryWindowBounds(projectWindow, 720, 760, state.exampleGuideBounds, screen),
            ...auxiliaryWindowPresentation(projectWindow),
            ...windowShowOption(),
            minWidth: 480,
            minHeight: 420,
            frame: false,
            backgroundColor: '#09131b',
            title: `${payload.title} · ${guideKindSuffix(payload.kind)}`,
            webPreferences: {
                preload: join(currentDir, 'exampleGuide', 'preload.cjs'),
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true
            }
        });
        state.exampleGuideWindow = createdWindow;
        installCustomWindowState(createdWindow);
        createdWindow.on('close', () => { state.exampleGuideBounds = createdWindow.isDestroyed() ? state.exampleGuideBounds : createdWindow.getBounds(); });
        createdWindow.on('closed', () => { if (state.exampleGuideWindow === createdWindow) state.exampleGuideWindow = null; });
        createdWindow.webContents.once('did-finish-load', () => { if (!createdWindow.isDestroyed()) createdWindow.webContents.send('exampleGuideContent', payload); });
        await createdWindow.loadFile(join(currentDir, 'exampleGuide', 'index.html'));
    } else {
        state.exampleGuideWindow.setTitle(`${payload.title} · ${guideKindSuffix(payload.kind)}`);
        state.exampleGuideWindow.webContents.send('exampleGuideContent', payload);
        state.exampleGuideWindow.show();
        state.exampleGuideWindow.focus();
    }
    return true;
}

async function openExampleGuide(projectWindow, id) {
    const pluginExample = (await discoverPluginExamples()).get(id);
    if (pluginExample) {
        // A plugin example's guide is optional: without one there is simply nothing to open.
        if (!pluginExample.guide) return false;
        return openGuideWindow(projectWindow, { id, title: pluginExample.name, markdown: await readFile(pluginExample.guide, 'utf8'), kind: 'example' });
    }
    if (!(await exampleFiles()).includes(id)) throw new LocalizedError('main.error.exampleUnavailable');
    // In the person's language where the guide has a translation beside it (heatedWaterTank.de.md), else in English.
    const { markdown } = await readExampleGuide(examplesDir, exampleIdFromFileName(id), currentLanguage());
    // An example with tutorials says so at the top of its guide (docs/proposals/tutorials.md).
    const tutorials = tutorialsForExample(id).map((tutorial) => ({ id: tutorial.id, title: tutorial.title, minutes: tutorial.minutes, summary: tutorial.summary }));
    return openGuideWindow(projectWindow, {
        id,
        title: exampleLabel(id),
        markdown,
        kind: 'example',
        ...(tutorials.length ? { tutorials } : {})
    });
}

// docs/ is excluded wholesale from packaging (see ignoredTopLevelDirectories in
// packageElectron.mjs) -- welcome.md is shipped individually as its own extraResource instead,
// which @electron/packager copies flattened directly into Resources/, not Resources/docs/.
function welcomeMarkdownPath() {
    return app.isPackaged ? join(process.resourcesPath, 'welcome.md') : join(currentDir, '..', 'docs', 'welcome.md');
}

// assets/ is never excluded from packaging (unlike docs/ above), so these need no extraResource
// entry and no app.isPackaged branch -- same as the app icon reference a few lines up.
const welcomeAssetsDir = join(currentDir, '..', 'assets', 'welcome');

// The On-Ramp tutorial series, from the bundled assets/welcome/videos.json: the same episodes, in the
// same order, every time, whatever the network does. Never rotated or replaced (see
// docs/proposals/welcomeWindow.md); only adding an episode to that file changes it.
let welcomeOnRampCache = null;
async function welcomeOnRamp() {
    if (!welcomeOnRampCache) {
        const manifest = JSON.parse(await readFile(join(welcomeAssetsDir, 'videos.json'), 'utf8'));
        // Thumbnails are loaded live from YouTube's own public thumbnail CDN (img-src allows it in
        // exampleGuide/index.html's CSP) rather than a screenshot bundled and committed per video --
        // one less asset to keep in sync by hand every time a new episode is added.
        welcomeOnRampCache = {
            playlistUrl: typeof manifest.playlistUrl === 'string' ? manifest.playlistUrl : null,
            episodes: manifest.videos.map((video) => ({
                videoId: video.videoId,
                title: video.title,
                url: `https://www.youtube.com/watch?v=${video.videoId}`,
                thumbnailUrl: `https://img.youtube.com/vi/${video.videoId}/hqdefault.jpg`
            }))
        };
    }
    return welcomeOnRampCache;
}

let welcomeStateStoreInstance = null;
const welcomeState = () => (welcomeStateStoreInstance ??= createWelcomeStateStore({ directory: app.getPath('userData') }));

// The app's language (docs/proposals/i18n.md): chosen once at start from --lang, the language picked or the system's, its
// catalog loaded here and handed to each window as it opens (the preload's window.i18n.atStart()), so a window is in its
// language before it draws. A change applies on restart.
let languageAtStart = { code: 'en', unreviewed: false, how: 'system', chosen: null, systemCode: 'en', messages: null };
async function startLanguage() {
    const stored = await welcomeState().get();
    const state = resolveLanguage({
        forced: languageArgument(process.argv), chosen: stored.language, preferred: app.getPreferredSystemLanguages()
    });
    try {
        const messages = await useLanguage(state.code, { unreviewed: state.unreviewed });
        languageAtStart = { ...state, messages: state.code === 'en' ? null : messages };
    } catch (error) {
        console.error(`The ${state.code} catalog could not be loaded, so Konjugate is in English:`, error);
        await useLanguage('en');
        languageAtStart = { ...state, code: 'en', unreviewed: false, messages: null };
    }
}
ipcMain.on('languageAtStart', (event) => {
    event.returnValue = languageAtStart;
});
ipcMain.handle('languageChoose', async (_event, code) => {
    if (code !== null && !languageEntry(code)) throw new Error(`Konjugate has no language '${code}'.`);
    await welcomeState().update((state) => withLanguage(state, code));
    return true;
});
// Restart now: each project window is asked first, as its own close asks (unsaved changes, a code editor's changes); one that
// says no stops the restart. The restart drops a --lang, so the language picked is the one it starts in.
const languageRestartAnswers = new Map();
ipcMain.on('languageRestartAnswer', (_event, { requestId, ok }) => languageRestartAnswers.get(requestId)?.(ok === true));
// Each project window asked whether Konjugate may restart, in turn; the first that says no stops it. For a new language and for an update.
async function projectWindowsAgreeToRestart() {
    for (const projectWindow of [...projectWindows]) {
        if (projectWindow.isDestroyed()) continue;
        const requestId = randomUUID();
        const ok = await new Promise((resolve) => {
            languageRestartAnswers.set(requestId, resolve);
            projectWindow.webContents.send('languageRestartAsk', requestId);
        });
        languageRestartAnswers.delete(requestId);
        if (!ok) return false;
    }
    return true;
}
ipcMain.handle('languageRestart', async () => {
    if (!await projectWindowsAgreeToRestart()) return false;
    app.relaunch({ args: withoutLanguageArgument(process.argv.slice(1)) });
    app.quit();
    return true;
});

// A one-time starter-pack offer (see the Recommended add-ons section of docs/extensionsExplorer.md):
// shown once ever, regardless of what the person does with it -- declining is as final as
// accepting, per that section's "must be ... never repeated once declined or accepted". The flag
// is only written at the moment something is actually about to be shown (see openWelcomeWindow
// below), not just because this function ran, so a quiet launch (registry unreachable, or nothing
// left to recommend) doesn't burn the one-time offer on nothing.
const recommendedAddonsOfferedPath = () => join(app.getPath('userData'), 'recommendedAddonsOffered.json');
async function hasOfferedRecommendedAddons() {
    try {
        return JSON.parse(await readFile(recommendedAddonsOfferedPath(), 'utf8')).offered === true;
    } catch {
        return false;
    }
}
async function markRecommendedAddonsOffered() {
    const temporaryPath = `${recommendedAddonsOfferedPath()}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, JSON.stringify({ offered: true }));
    await rename(temporaryPath, recommendedAddonsOfferedPath());
}

// Entries the live (or cache/bundled-fallback) registry flags recommended:true, minus whatever's
// already installed or bundled -- recomputed fresh each launch rather than cached, since "already
// installed" can change between launches independently of the one-time offered flag.
async function recommendedAddonEntries() {
    let registry;
    try {
        registry = (await discoverableRegistry()).registry;
    } catch {
        return [];
    }
    await discoverAddons();
    const installedIds = new Set([
        ...(await listInstalledPackages(join(app.getPath('userData'), 'packages'))).map((entry) => entry.packageId),
        ...[...addonRegistry.values()].map(({ manifest }) => manifest.addonId)
    ]);
    return Object.entries(registry.prefixes ?? {})
        .filter(([, entry]) => entry.recommended && entry.packages.some((declared) => !installedIds.has(declared.packageId)))
        .map(([prefix, entry]) => ({ prefix, ...entry }));
}

// ---- The Welcome window's content that comes from the network (docs/proposals/welcomeWindow.md)
//
// The highlight and the Watch videos come from welcome/featured.json in this repository. The last
// good copy is kept on disk, so a launch with no network still shows it, and with neither there is
// simply nothing to highlight. Images are fetched by this process and handed over as data: URLs, so the
// page's content-security policy never needs to allow another host.
const welcomeFeedCachePath = () => join(app.getPath('userData'), 'welcomeFeedCache.json');
let currentWelcomeFeed = { pinned: [], videos: [], problems: [] };

async function readCachedWelcomeFeed() {
    try {
        return parseWelcomeFeed(JSON.parse(await readFile(welcomeFeedCachePath(), 'utf8')));
    } catch {
        return parseWelcomeFeed(null);
    }
}

async function refreshWelcomeFeed() {
    const raw = await fetchWelcomeFeed();
    const feed = parseWelcomeFeed(raw);
    // A file that is not the feed format is treated as "nothing new", and the cached copy is kept.
    if (feed.problems.length && !feed.pinned.length && !feed.videos.length && raw?.format !== 'konjugate-welcome-feed') return null;
    for (const problem of feed.problems) console.warn(`Welcome feed: ${problem}`);
    const temporaryPath = `${welcomeFeedCachePath()}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(raw));
    await rename(temporaryPath, welcomeFeedCachePath());
    return feed;
}

// The channel's newest videos (YouTube's feed of its uploads), the last good list kept on disk beside the feed's, so a
// launch without the network still shows them. A failed or empty fetch keeps the list there was.
const channelVideosCachePath = () => join(app.getPath('userData'), 'welcomeChannelCache.json');

async function readCachedChannelVideos() {
    try {
        return channelVideosFrom(JSON.parse(await readFile(channelVideosCachePath(), 'utf8')));
    } catch {
        return [];
    }
}

async function refreshChannelVideos() {
    const videos = await fetchChannelVideos();
    if (!videos.length) return [];
    const temporaryPath = `${channelVideosCachePath()}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(videos));
    await rename(temporaryPath, channelVideosCachePath());
    return videos;
}

async function fetchWelcomeImage(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { mimeType: identifyRegistryImage(bytes, url), bytes };
}

// The highlight as the page needs it: its text, and its image once that has been resolved to a
// data: URL (null until then). The link itself stays here -- the page asks to open an item by id
// (welcomeOpenHighlight).
// A video item that has no image of its own shows its video's thumbnail from YouTube's public thumbnail CDN, loaded by
// the page the way the On-Ramp cards' are (see the CSP in exampleGuide/index.html), so it needs nothing in the repository.
const highlightPayload = (item, imageUrl = null) => (item ? {
    id: item.id, kind: item.kind, title: item.title, text: item.text, imageUrl, playlist: item.playlist,
    // The video it shows, so the Watch section below does not show it twice.
    videoId: item.kind === 'video' && !item.playlist ? item.thumbnailVideoId : null,
    thumbnailUrl: item.thumbnailVideoId ? `https://img.youtube.com/vi/${item.thumbnailVideoId}/hqdefault.jpg` : null
} : null);

// The image, from the on-disk cache or the network, or null. Separate from the payload above so it
// never holds the window back: it arrives as a patch.
async function resolveHighlightImage(item) {
    const url = item?.image ? welcomeImageUrl(item.image, welcomeFeedUrl()) : null;
    if (!url) return null;
    return cachedRegistryImage(`welcome-${createHash('sha256').update(url).digest('hex').slice(0, 16)}`, () => fetchWelcomeImage(url), `Highlight image for ${item.id}`); // i18n-ignore: names the image in a console warning
}

// Learn by doing: the next tutorials this person has not completed, with what each needs to be shown and started.
// Try an example: every category an example is in, each with how many, for the Welcome window's tiles (src/exampleCategories.mjs).
async function welcomeExamples() {
    const examples = await listExamples();
    return { total: examples.length, categories: exampleFacets.flatMap((facet) => categoriesOf(examples, facet).map((category) => ({ facet, id: category.id, count: category.examples.length }))) };
}

function welcomeLearn(completed) {
    const { suggested, total, completed: done } = suggestedTutorials(groupTutorials(), completed);
    return { total, completed: done, suggested: suggested.map(({ id, title, summary, minutes, areaTitle }) => ({ id, title, summary, minutes, areaTitle })) };
}

let welcomeGeneration = 0;
let lastSeenVersionRecorded = false;

// Opens (or refreshes) the Welcome window at once with everything that is local -- the On-Ramp, the
// footer text, what the person has opened, the last good feed -- and then fills
// in the rest as it arrives (blog posts, the add-on offer, a fresh feed) by sending the open window
// patches. Nothing here waits on the network before the window appears, so a slow or absent
// connection can no longer delay it. `automatic` is true for the launch and dock-reactivation opens,
// which are what a pinned highlight's launch count (its cap) counts; clicking the Konjugate
// button is not a launch, so it shows the same highlight again.
async function openWelcomeWindow(projectWindow, { automatic = false } = {}) {
    const generation = ++welcomeGeneration;
    const version = app.getVersion();
    const [markdown, onRamp, state, cachedFeed, cachedChannel] = await Promise.all([
        readFile(welcomeMarkdownPath(), 'utf8'), welcomeOnRamp(), welcomeState().get(), readCachedWelcomeFeed(), readCachedChannelVideos()
    ]);
    // The version this person has seen, recorded once per run.
    if (!lastSeenVersionRecorded) {
        lastSeenVersionRecorded = true;
        if (state.lastSeenVersion !== version) await welcomeState().update((current) => withLastSeenVersion(current, version));
    }
    currentWelcomeFeed = cachedFeed;
    // Watch's videos: the channel's and the file's, each from its last good copy now and fresh when it arrives.
    let channelVideos = cachedChannel;
    let fileVideos = cachedFeed.videos;

    // Both choices (the cached feed's now, the fresh feed's when it arrives) go by the launch counts from before this
    // open, so counting the first does not count a launch twice.
    let countedHighlightId = null;
    const chooseHighlight = async (feed) => {
        const current = await welcomeState().get();
        const item = selectHighlight({ pinned: feed.pinned, now: Date.now(), shown: state.highlightShown, opened: current.openedEpisodes });
        if (item && automatic && countedHighlightId !== item.id) {
            countedHighlightId = item.id;
            await welcomeState().update((latest) => withHighlightShown(latest, item.id));
        }
        return item;
    };

    const initialHighlight = await chooseHighlight(cachedFeed);
    await openGuideWindow(projectWindow, {
        title: 'Konjugate', // i18n-ignore: the app's name
        version,
        markdown,
        kind: 'welcome',
        generation,
        onRamp,
        openedEpisodes: state.openedEpisodes,
        learn: welcomeLearn(state.tutorialsCompleted),
        examples: await welcomeExamples().catch((error) => { console.warn('Welcome examples:', error.message); return null; }),
        highlight: highlightPayload(initialHighlight),
        videos: mergeWatchVideos(channelVideos, fileVideos),
        posts: [],
        recommendedAddons: []
    });
    const guideWindow = projectWindowState.get(projectWindow)?.exampleGuideWindow;
    const patch = (partial) => {
        if (guideWindow && !guideWindow.isDestroyed()) guideWindow.webContents.send('welcomePatch', { generation, ...partial });
    };
    const alive = () => Boolean(guideWindow) && !guideWindow.isDestroyed() && generation === welcomeGeneration;

    // Each of these runs on its own and may fail on its own; none is waited for.
    const sendHighlightImage = (item) => resolveHighlightImage(item).then((imageUrl) => {
        if (imageUrl && alive()) patch({ highlight: highlightPayload(item, imageUrl) });
    }).catch((error) => console.warn('Welcome highlight image:', error.message));
    if (initialHighlight) sendHighlightImage(initialHighlight);
    fetchRecentBlogPosts().then((posts) => {
        patch({ posts: posts.map((post) => ({ title: post.title, url: post.link, thumbnailUrl: post.thumbnailUrl })) });
    }).catch((error) => console.warn('Welcome blog posts:', error.message));
    (async () => {
        if (await hasOfferedRecommendedAddons()) return;
        const recommendedAddons = await recommendedAddonEntries();
        // The one-time offer is only spent when it is actually put in front of someone.
        if (!recommendedAddons.length || !alive()) return;
        await markRecommendedAddonsOffered();
        patch({ recommendedAddons });
    })().catch((error) => console.warn('Welcome add-on offer:', error.message));
    refreshWelcomeFeed().then(async (feed) => {
        if (!feed || !alive()) return;
        currentWelcomeFeed = feed;
        const highlight = await chooseHighlight(feed);
        fileVideos = feed.videos;
        patch({ highlight: highlightPayload(highlight), videos: mergeWatchVideos(channelVideos, fileVideos) });
        if (highlight) sendHighlightImage(highlight);
    }).catch((error) => console.warn('Welcome feed:', error.message));
    refreshChannelVideos().then((videos) => {
        if (!videos.length || !alive()) return;
        channelVideos = videos;
        patch({ videos: mergeWatchVideos(channelVideos, fileVideos) });
    }).catch((error) => console.warn('Welcome channel videos:', error.message));
    return true;
}

// What the Welcome window can ask of the main process. Each takes only an id or nothing: the page never
// supplies a URL or text, so it cannot make this process open or copy anything of its own choosing.
// A video on the page was opened: an On-Ramp episode, one under Watch, or the highlight's. Remembered (in the state's
// openedEpisodes, which has always held video ids) for the "Opened" mark, and so a highlighted video retires once watched.
async function rememberVideoOpened(videoId) {
    const { episodes } = await welcomeOnRamp();
    const known = episodes.some((episode) => episode.videoId === videoId)
        || currentWelcomeFeed.videos.some((video) => video.videoId === videoId)
        || currentWelcomeFeed.pinned.some((item) => item.thumbnailVideoId === videoId);
    if (typeof videoId !== 'string' || !known) return false;
    await welcomeState().update((current) => withEpisodeOpened(current, videoId));
    return true;
}
ipcMain.handle('welcomeEpisodeOpened', (_event, videoId) => rememberVideoOpened(videoId));
// The first-model tour (docs/proposals/guidedTour.md). The first launch offers it in place of the Welcome window; the Welcome window's
// Learn by doing starts it again, as a tutorial, in the window it was opened from.
// A launch's greeting (firstLaunchTour.mjs's launchGreeting): the tour only on a launch that never offered it and opened no project. The
// window it is offered to takes it only while it still holds its new, empty project, and says whether it did: the offer is remembered
// only then, so a project that got there first (an add-on's, say) keeps the screen, the Welcome window opens as on any other launch, and
// the tour is offered again on the next launch that opens nothing.
const tourOffersWaiting = new WeakSet();
async function openWelcomeOrOfferTour(projectWindow, { projectOpened = false } = {}) {
    const { tourOffered } = await welcomeState().get();
    if (launchGreeting({ tourOffered, projectOpened }) === 'welcome') return openWelcomeWindow(projectWindow, { automatic: true });
    if (!projectWindow || projectWindow.isDestroyed()) return false;
    const contents = projectWindow.webContents;
    tourOffersWaiting.add(contents);
    const send = () => { if (!contents.isDestroyed()) contents.send('tourOffer'); };
    if (contents.isLoading()) contents.once('did-finish-load', send); else send();
    return true;
}
ipcMain.handle('tourOfferAnswer', async (event, started) => {
    if (!tourOffersWaiting.delete(event.sender)) return false;
    if (started === true) {
        await welcomeState().update(withTourOffered);
        return true;
    }
    const projectWindow = BrowserWindow.fromWebContents(event.sender);
    if (projectWindow && !projectWindow.isDestroyed()) await openWelcomeWindow(projectWindow, { automatic: true });
    return true;
});
ipcMain.handle('tourRecordCompleted', async () => { await welcomeState().update(withTourCompleted); return true; });
// The model assistant opening by itself when Konjugate starts with no project: `opens`, the person's setting; `greets`, whether this
// launch greets at all (not under the interaction tests or thumbnail runs, which start empty and would have it open each time).
ipcMain.handle('assistantLaunchGet', async () => {
    const { assistantOpensOnLaunch } = await welcomeState().get();
    return { opens: assistantOpensOnLaunch !== false, greets: !shouldSkipWelcomeTrigger() };
});
ipcMain.handle('assistantLaunchSet', async (_event, on) => {
    await welcomeState().update((current) => withAssistantOpensOnLaunch(current, on === true));
    return on === true;
});
// The tutorials (docs/proposals/tutorials.md). A window reports a finished tutorial by id, checked against the shipped list, and reads
// which ones are finished for the ticks in its Tutorials list; an example guide's "Take the tutorial" starts one in the window it belongs
// to, and closes itself so the tutorial has the screen.
ipcMain.handle('tutorialsCompleted', async () => (await welcomeState().get()).tutorialsCompleted);
ipcMain.handle('tutorialRecordCompleted', async (_event, id) => {
    if (typeof id !== 'string' || !tutorialById(id)) return false;
    await welcomeState().update((current) => withTutorialCompleted(current, id));
    return true;
});
ipcMain.handle('exampleGuideStartTutorial', (event, id) => {
    if (typeof id !== 'string' || !tutorialById(id)) return false;
    const guideWindow = BrowserWindow.fromWebContents(event.sender);
    const projectWindow = [...projectWindows].find((window) => projectWindowState.get(window)?.exampleGuideWindow === guideWindow);
    if (!projectWindow || projectWindow.isDestroyed()) return false;
    guideWindow.close();
    projectWindow.webContents.send('tutorialStart', id);
    projectWindow.focus();
    return true;
});
ipcMain.handle('welcomeOpenHighlight', async (_event, id) => {
    const item = highlightById(currentWelcomeFeed, id);
    if (!item) return false;
    shell.openExternal(item.url);
    if (item.kind === 'video' && !item.playlist && item.thumbnailVideoId) await rememberVideoOpened(item.thumbnailVideoId);
    return true;
});
// Try an example: the Examples explorer, in the project window the Welcome window belongs to, on the category chosen (or where it
// was, for "See all examples").
ipcMain.handle('welcomeOpenExamples', (event, category) => {
    const guideWindow = BrowserWindow.fromWebContents(event.sender);
    const projectWindow = [...projectWindows].find((window) => projectWindowState.get(window)?.exampleGuideWindow === guideWindow);
    if (!projectWindow || projectWindow.isDestroyed()) return false;
    const facet = category?.facet;
    const chosen = exampleFacets.includes(facet) && typeof category.id === 'string' ? { facet, id: category.id } : facet === 'all' ? { facet: 'all' } : null;
    guideWindow.close();
    projectWindow.webContents.send('examplesOpen', chosen);
    projectWindow.focus();
    return true;
});
// The Welcome window's Open…: File › Open… in the project window it belongs to (docs/proposals/ssp.md, stage 1). A file dropped on it
// (a project or an SSP) is opened there the same way, the window asking first whether to keep unsaved work, as Open… does.
function welcomeProjectWindow(event) {
    const guideWindow = BrowserWindow.fromWebContents(event.sender);
    const projectWindow = [...projectWindows].find((window) => projectWindowState.get(window)?.exampleGuideWindow === guideWindow);
    return projectWindow && !projectWindow.isDestroyed() ? { guideWindow, projectWindow } : null;
}
ipcMain.handle('welcomeOpenProject', (event) => {
    const windows = welcomeProjectWindow(event);
    if (!windows) return false;
    windows.guideWindow.close();
    windows.projectWindow.webContents.send('projectOpenAsked', null);
    windows.projectWindow.focus();
    return true;
});
// The path comes from the Welcome preload's webUtils.getPathForFile of the dropped File (the renderer hands over a File, never a
// string), as a drop on the canvas reaches packageAddFmu; only a project or an SSP is taken, and it is read as File › Open… reads it.
ipcMain.handle('welcomeOpenDropped', (event, path) => {
    const windows = welcomeProjectWindow(event);
    if (!windows || typeof path !== 'string' || !(isSspPath(path) || /\.kjt$/i.test(path))) return false;
    const token = pendingDroppedOpens.put(path);
    windows.guideWindow.close();
    windows.projectWindow.webContents.send('projectOpenAsked', { token });
    windows.projectWindow.focus();
    return true;
});
// Learn by doing's "See all tutorials": the Tutorials list, in the project window the Welcome window belongs to.
ipcMain.handle('welcomeOpenTutorials', (event) => {
    const guideWindow = BrowserWindow.fromWebContents(event.sender);
    const projectWindow = [...projectWindows].find((window) => projectWindowState.get(window)?.exampleGuideWindow === guideWindow);
    if (!projectWindow || projectWindow.isDestroyed()) return false;
    guideWindow.close();
    projectWindow.webContents.send('tutorialsOpenList');
    projectWindow.focus();
    return true;
});
// Community & help's "Use with an AI agent": Settings › AI agents in the project window the Welcome window was opened from
// (docs/proposals/mcpServer.md, recommendation 7).
ipcMain.handle('welcomeOpenAgentSettings', (event) => {
    const guideWindow = BrowserWindow.fromWebContents(event.sender);
    const projectWindow = [...projectWindows].find((window) => projectWindowState.get(window)?.exampleGuideWindow === guideWindow);
    if (!projectWindow || projectWindow.isDestroyed()) return false;
    guideWindow.close();
    projectWindow.webContents.send('agentConnectionOpenSettings');
    projectWindow.focus();
    return true;
});
const bugReportDetails = () => ({
    version: app.getVersion(), source: installSource({ packaged: app.isPackaged, version: app.getVersion() }), platform: process.platform, arch: process.arch,
    osRelease: osRelease(), electron: process.versions.electron, chromium: process.versions.chrome
});
// "Help & feedback": the rail button's dialog asks for the email's text and for GitHub's page to be opened; the Welcome window's button
// closes it and asks the project window it was opened from to show that same dialog (like the tour's card, above), so there is one
// place that explains the two ways to report a problem. Without a project window to show it, it opens the GitHub report as it always did.
ipcMain.handle('appOpenBugReport', () => {
    shell.openExternal(bugReportUrl(welcomeLinks.reportProblem, bugReportDetails()));
    return true;
});
ipcMain.handle('helpFeedbackDetails', () => formatBugReportEmail(bugReportDetails()));
ipcMain.handle('appOpenHelpFeedback', (event) => {
    const guideWindow = BrowserWindow.fromWebContents(event.sender);
    const projectWindow = [...projectWindows].find((window) => projectWindowState.get(window)?.exampleGuideWindow === guideWindow);
    if (!projectWindow || projectWindow.isDestroyed()) {
        shell.openExternal(bugReportUrl(welcomeLinks.reportProblem, bugReportDetails()));
        return true;
    }
    guideWindow.close();
    projectWindow.focus();
    projectWindow.webContents.send('helpFeedbackOpen');
    return true;
});

// Same docs/-exclusion-from-packaging reasoning as welcomeMarkdownPath() above -- this doc needs
// its own extraResource entry in packageElectron.mjs for the same reason welcome.md has one.
function causalInferenceInteractionHelpMarkdownPath() {
    return app.isPackaged
        ? join(process.resourcesPath, 'causalInferenceInteractionHelp.md')
        : join(currentDir, '..', 'docs', 'causalInferenceInteractionHelp.md');
}

async function openCausalInferenceInteractionHelp(projectWindow) {
    const markdown = await readFile(causalInferenceInteractionHelpMarkdownPath(), 'utf8');
    return openGuideWindow(projectWindow, {
        title: t('toolstrip.causalInferenceButton'),
        markdown,
        kind: 'help'
    });
}

function openProviderEditorWindow(projectWindow, ownerWebContents, payload) {
    const state = projectWindowState.get(projectWindow);
    state.providerEditorOwner = ownerWebContents;
    if (!state.providerEditorWindow || state.providerEditorWindow.isDestroyed()) {
        const createdWindow = new BrowserWindow({
        icon: appIconPath,
            ...auxiliaryWindowBounds(projectWindow, 820, 640, state.providerEditorBounds, screen),
            ...auxiliaryWindowPresentation(projectWindow),
            ...windowShowOption(),
            minWidth: 480,
            minHeight: 360,
            frame: false,
            backgroundColor: '#09131b',
            title: t('codeEditor.windowTitle'),
            webPreferences: {
                preload: join(currentDir, 'providerEditor', 'preload.cjs'),
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false
            }
        });
        state.providerEditorWindow = createdWindow;
        installCustomWindowState(createdWindow);
        createdWindow.on('close', (event) => {
            // Closed from outside its own × (the keyboard's Close Window) with unsaved changes: the window asks first, and closes itself
            // if it may. Quitting the app does not wait for it.
            if (state.providerEditorDirty && !applicationShutdownPromise && !createdWindow.isDestroyed()) {
                event.preventDefault();
                askProviderEditorToClose(state);
                return;
            }
            state.providerEditorBounds = createdWindow.isDestroyed() ? state.providerEditorBounds : createdWindow.getBounds();
        });
        createdWindow.on('closed', () => {
            if (state.providerEditorWindow === createdWindow) {
                state.providerEditorWindow = null; state.providerEditorOwner = null; state.providerEditorDirty = false;
                state.pendingProviderEditorClose?.(true);
                state.pendingProviderEditorClose = null;
            }
        });
        createdWindow.webContents.once('did-finish-load', () => { if (!createdWindow.isDestroyed()) createdWindow.webContents.send('providerEditorContent', payload); });
        createdWindow.loadFile(join(currentDir, 'providerEditor', 'index.html'));
    } else {
        state.providerEditorWindow.webContents.send('providerEditorContent', payload);
        state.providerEditorWindow.show();
        state.providerEditorWindow.focus();
    }
}

// Asks the code editor to close, which asks "Apply your changes to …?" when it has unsaved changes. Answers whether it closed.
function askProviderEditorToClose(state) {
    const editorWindow = state.providerEditorWindow;
    if (!editorWindow || editorWindow.isDestroyed()) return Promise.resolve(true);
    if (!state.providerEditorDirty) return Promise.resolve(true);
    if (state.pendingProviderEditorCloseAnswer) return state.pendingProviderEditorCloseAnswer;
    if (editorWindow.isMinimized()) editorWindow.restore();
    editorWindow.show();
    editorWindow.focus();
    const requestId = ++providerEditorCloseRequestCount;
    state.pendingProviderEditorCloseAnswer = new Promise((resolve) => {
        state.pendingProviderEditorClose = (closed) => { if (state.pendingProviderEditorCloseId === requestId) resolve(closed); };
        state.pendingProviderEditorCloseId = requestId;
        editorWindow.webContents.send('providerEditorCloseRequest', requestId);
    }).finally(() => { state.pendingProviderEditorCloseAnswer = null; state.pendingProviderEditorClose = null; });
    return state.pendingProviderEditorCloseAnswer;
}
let providerEditorCloseRequestCount = 0;

// The twin's own window (docs/proposals/controlRoom.md): one for each project window, opened by its Live twin button with the
// project's model and the twin's saved setup, maximized in the workspace, and free to move to another screen. It runs its twin
// itself (the live twin's messages are answered to whichever window sends them); what it changes in the setup is handed back to the
// project window, which keeps it with the project.
// Answers once the window is there to be seen: an open one brought to the front (from the Dock, if it was minimized), a new one loaded.
function openTwinWindow(projectWindow, payload) {
    const state = projectWindowState.get(projectWindow);
    state.twinContext = payload;
    if (state.twinWindow && !state.twinWindow.isDestroyed()) {
        state.twinWindow.webContents.send('twinContext', payload);
        if (state.twinWindow.isMinimized()) state.twinWindow.restore();
        state.twinWindow.show();
        state.twinWindow.focus();
        return true;
    }
    // Where the room was, kept with the project (on a second screen, say), when this session has not placed it yet; a screen no
    // longer there is clamped back onto one that is.
    const saved = payload?.setup?.layout?.bounds ?? null;
    const createdWindow = new BrowserWindow({
        icon: appIconPath,
        ...auxiliaryWindowBounds(projectWindow, 1280, 820, state.twinBounds ?? (saved ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : null), screen),
        ...auxiliaryWindowPresentation(projectWindow),
        ...windowShowOption(),
        minWidth: 900, minHeight: 600, frame: false, backgroundColor: '#08111f', title: t('twin.titleBar.liveTwin'),
        webPreferences: { preload: join(currentDir, 'twinWindow', 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false }
    });
    state.twinWindow = createdWindow;
    installCustomWindowState(createdWindow);
    createdWindow.on('close', () => {
        if (createdWindow.isDestroyed()) return;
        state.twinBounds = createdWindow.getNormalBounds();
        // The room's place and size, handed to the project window to keep with the project.
        if (!projectWindow.isDestroyed()) projectWindow.webContents.send('twinBoundsChanged', { ...state.twinBounds, maximized: createdWindow.isMaximized() });
    });
    createdWindow.on('closed', () => {
        if (state.twinWindow === createdWindow) state.twinWindow = null;
        // Its twin ends with it, and a demonstration's simulated device. The project window's chip is told, and that the window has gone.
        stopDemoDevice();
        if (!projectWindow.isDestroyed()) projectWindow.webContents.send('twinStatusChanged', { running: false, closed: true });
    });
    const loaded = new Promise((resolve) => {
        createdWindow.webContents.once('did-finish-load', () => {
            if (!createdWindow.isDestroyed()) createdWindow.webContents.send('twinContext', state.twinContext);
            resolve(!createdWindow.isDestroyed());
        });
        createdWindow.once('closed', () => resolve(false));
    });
    createdWindow.loadFile(join(currentDir, 'twinWindow', 'index.html'));
    if (state.twinBounds ? false : !saved || saved.maximized) createdWindow.maximize();
    return loaded;
}

ipcMain.handle('twinOpenWindow', (event, payload) => {
    requireProjectWindow(event, 'Only a project window can open its twin.');
    return openTwinWindow(getWindowFromEvent(event), payload);
});
// The twin window's setup, handed to the project window that owns it, to be kept with the project.
ipcMain.handle('twinSaveSetup', (event, setup) => {
    const projectWindow = projectWindowForAuxSender(event, 'twinWindow');
    if (!projectWindow) throw new LocalizedError('main.error.twinProjectClosed');
    projectWindow.webContents.send('twinSetupChanged', setup);
    return true;
});
// What the twin window asks of the project window that owns it, and its answer: values kept in the model (an undoable edit there),
// scenarios kept, renamed or deleted. Each request has its own id; one the project window does not answer in a minute fails (unless
// `waits`, as choosing on the canvas, which takes as long as the person does).
const twinRequests = new Map();
let twinRequestCount = 0;
function askProjectWindow(projectWindow, action, payload = null, { waits = false } = {}) {
    const id = ++twinRequestCount;
    return new Promise((resolve, reject) => {
        const timer = waits ? null : setTimeout(() => { twinRequests.delete(id); reject(new Error('The project window did not answer.')); }, 60000);
        twinRequests.set(id, { resolve, reject, timer, owner: projectWindow.webContents.id });
        projectWindow.webContents.send('twinRequest', { id, action, payload });
    });
}
// Asked of the project window by the main process only: the model as text, for the engine's side.
const projectOnlyRequests = new Set(['twinModel']);
ipcMain.handle('twinAskProject', (event, action, payload) => {
    const projectWindow = projectWindowForAuxSender(event, 'twinWindow');
    if (!projectWindow || projectWindow.isDestroyed()) throw new LocalizedError('main.error.twinProjectClosed');
    if (projectOnlyRequests.has(action)) throw new Error(`The twin window cannot ask for ${action}.`);
    if (action === 'showInModel' || action === 'pickStates') {
        if (projectWindow.isMinimized()) projectWindow.restore();
        projectWindow.show();
        projectWindow.focus();
    }
    // Choosing on the canvas takes as long as the person does; and the twin window comes back once it is done.
    const picking = action === 'pickStates';
    const twinWindow = BrowserWindow.fromWebContents(event.sender);
    const answer = askProjectWindow(projectWindow, action, payload, { waits: picking });
    if (picking) answer.finally(() => { if (twinWindow && !twinWindow.isDestroyed()) { twinWindow.show(); twinWindow.focus(); } }).catch(() => {});
    return answer;
});
ipcMain.on('twinReply', (event, id, result, error) => {
    const request = twinRequests.get(id);
    if (!request || request.owner !== event.sender.id) return;
    twinRequests.delete(id);
    clearTimeout(request.timer);
    if (error) request.reject(new Error(error));
    else request.resolve(result);
});
// The model a twin window's twin is to run, asked of its project window as text, which also keeps a record of it as the version the
// twin runs (docs/proposals/twinFollowedStates.md, "What the twin's window is given"). `revision`: the model's, as the twin window was
// last told it; when the model has changed since, the mapping is checked again, and a mapped state or input that has gone is said.
async function modelForTwin(event, { revision = null, mapping = [] } = {}) {
    const projectWindow = projectWindowForAuxSender(event, 'twinWindow');
    if (!projectWindow || projectWindow.isDestroyed()) throw new LocalizedError('main.error.twinProjectClosed');
    const answer = await askProjectWindow(projectWindow, 'twinModel');
    const document = JSON.parse(answer.text);
    if (revision !== null && answer.revision !== revision) {
        const states = new Set((document.nodes ?? []).flatMap((node) => (node.states ?? []).map((state) => state.id)));
        const shared = new Set((document.sharedParameters ?? []).map((parameter) => parameter.id));
        const gone = mapping.filter((entry) => (entry.role === 'output' ? !states.has(entry.stateId) : entry.role === 'input' && entry.parameterId !== null && !shared.has(entry.parameterId)));
        if (gone.length) throw new LocalizedError('main.error.mappingGone', { count: gone.length });
    }
    return document;
}

// The project's model, changed in the project window: its outline handed to its twin window, with what changed from the version the twin
// runs, in words, and its revision (src/twinOutline.mjs). The model itself goes to the engine's side when it is applied (modelForTwin).
ipcMain.on('twinModelChanged', (event, documentText) => {
    const twinWindow = projectWindowState.get(getWindowFromEvent(event))?.twinWindow;
    if (twinWindow && !twinWindow.isDestroyed()) twinWindow.webContents.send('twinModelChanged', documentText);
});
// The twin's status (running, its moves, drifting past the warning), for the project window's toolbar chip.
ipcMain.handle('twinStatus', (event, status) => {
    const projectWindow = projectWindowForAuxSender(event, 'twinWindow');
    if (projectWindow && !projectWindow.isDestroyed()) projectWindow.webContents.send('twinStatusChanged', status);
    return true;
});
// The project window's chip brings its twin's window to the front, as it is.
ipcMain.handle('twinFocusWindow', (event) => {
    requireProjectWindow(event, 'Only a project window can show its twin.');
    const twinWindow = projectWindowState.get(getWindowFromEvent(event))?.twinWindow;
    if (!twinWindow || twinWindow.isDestroyed()) return false;
    twinWindow.show();
    twinWindow.focus();
    return true;
});
// A project window's twin window closed, as its own close button closes it (its twin ends with it): a tutorial starting puts away one
// left from before.
ipcMain.handle('twinCloseWindow', (event) => {
    requireProjectWindow(event, 'Only a project window can close its twin.');
    const twinWindow = projectWindowState.get(getWindowFromEvent(event))?.twinWindow;
    if (!twinWindow || twinWindow.isDestroyed()) return false;
    twinWindow.close();
    return true;
});
// The push service's page of Settings is in the project window: the twin window asks it to open there.
ipcMain.handle('twinOpenConnections', (event) => {
    const projectWindow = projectWindowForAuxSender(event, 'twinWindow');
    if (!projectWindow) return false;
    projectWindow.webContents.send('twinOpenConnections');
    projectWindow.show();
    projectWindow.focus();
    return true;
});
// A demonstration's model (the simulated rig), opened in the project window for the twin window that asks for it.
// A tutorial's step whose work is in the twin window (docs/proposals/tutorials.md), shown there too, since the twin window opens in
// front of the project window and its card; null when the step is over. Only its text, what its card says of it now (its status), and
// what in the twin window it points at (a name the twin window knows, with the step's few values: its `twinTarget`): the tutorial is run
// from the project window. Once the twin's steps are over (`raiseProject`), the project window is brought to the front, where the
// tutorial's next card is.
const twinTutorialTargetFields = ['name', 'variant', 'pace', 'input', 'timeZone'];
ipcMain.handle('twinTutorialStep', (event, step, { raiseProject = false } = {}) => {
    requireProjectWindow(event, 'Only a project window can show its tutorial in its twin window.');
    const projectWindow = getWindowFromEvent(event);
    const twinWindow = projectWindowState.get(projectWindow)?.twinWindow;
    if (raiseProject && !step && projectWindow && !projectWindow.isDestroyed()) {
        if (projectWindow.isMinimized()) projectWindow.restore();
        projectWindow.show();
        projectWindow.focus();
    }
    if (!twinWindow || twinWindow.isDestroyed()) return false;
    const target = step?.target && typeof step.target === 'object'
        ? Object.fromEntries(twinTutorialTargetFields.filter((field) => step.target[field] !== undefined && step.target[field] !== null).map((field) => [field, String(step.target[field])]))
        : null;
    const shown = step && typeof step === 'object' ? { label: String(step.label ?? ''), title: String(step.title ?? ''), text: String(step.text ?? ''), status: String(step.status ?? ''), target } : null;
    const send = () => { if (!twinWindow.isDestroyed()) twinWindow.webContents.send('twinTutorialStep', shown); };
    if (twinWindow.webContents.isLoading()) twinWindow.webContents.once('did-finish-load', send); else send();
    return true;
});
// What a tutorial's "Skip this step" asks of a project window's twin window (docs/proposals/tutorials.md), done there as its own buttons
// do it: a demonstration started (at a pace), the suggested matches used and the room opened, a refit run and kept, something tried in
// the sandbox and kept as a draft. Sent once the twin window has loaded; only these actions, and only the demonstrations it offers.
const twinTutorialActions = new Set(['demo', 'useSuggestions', 'refitAndKeep', 'tryAndKeep', 'planInput']);
ipcMain.handle('twinTutorialAction', async (event, action, argument = null) => {
    requireProjectWindow(event, 'Only a project window can ask its twin window for a tutorial\'s step.');
    if (!twinTutorialActions.has(action)) return false;
    if (action === 'demo' && !twinDemonstrationVariants.includes(argument?.variant)) return false;
    const twinWindow = projectWindowState.get(getWindowFromEvent(event))?.twinWindow;
    if (!twinWindow || twinWindow.isDestroyed()) return false;
    if (twinWindow.webContents.isLoading()) await new Promise((resolve) => twinWindow.webContents.once('did-finish-load', resolve));
    twinWindow.webContents.send('twinTutorialAction', action, argument);
    return true;
});
ipcMain.handle('twinOpenDemoModel', (event, variant) => {
    const projectWindow = projectWindowForAuxSender(event, 'twinWindow');
    if (!projectWindow) return false;
    projectWindow.webContents.send('twinLoadDemoModel', variant);
    return true;
});
// Matches confirmed in a twin's setup, remembered across projects (docs/proposals/controlRoom.md, decision 3), in the app's folder.
const twinMemoryPath = () => join(app.getPath('userData'), 'twin', 'mappingMemory.json');
ipcMain.handle('twinMemoryGet', async () => {
    try {
        const memory = JSON.parse(await readFile(twinMemoryPath(), 'utf8'));
        return memory && typeof memory === 'object' && !Array.isArray(memory) ? memory : {};
    } catch {
        return {};
    }
});
ipcMain.handle('twinMemorySave', async (_event, memory) => {
    if (!memory || typeof memory !== 'object' || Array.isArray(memory)) throw new Error('A mapping memory is an object.');
    await mkdir(dirname(twinMemoryPath()), { recursive: true });
    await writeFile(twinMemoryPath(), `${JSON.stringify(memory, null, 2)}\n`);
    return true;
});

function aiRequestKey(sender, requestUuid) {
    return `${sender.id}:${requestUuid}`;
}

async function withAIOperation(owner, timeoutSeconds, operation) {
    const controller = new AbortController();
    const active = { owner, controller };
    const timeout = setTimeout(() => controller.abort(), timeoutSeconds * 1000);
    activeAIOperations.add(active);
    try {
        return await operation(controller.signal);
    } finally {
        clearTimeout(timeout);
        activeAIOperations.delete(active);
    }
}

function abortAIOperations(owner = null) {
    for (const [key, active] of activeAIRequests) {
        if (owner && active.owner !== owner) continue;
        active.controller.abort();
        activeAIRequests.delete(key);
    }
    for (const active of activeAIOperations) {
        if (owner && active.owner !== owner) continue;
        active.controller.abort();
        activeAIOperations.delete(active);
    }
}

async function shutdownValidationOperations(owner = null) {
    const operations = [...activeValidationOperations].filter((active) => !owner || active.owner === owner);
    for (const active of operations) active.controller.abort();
    await Promise.allSettled(operations.map((active) => active.completion));
}

async function shutdownInferenceOperations(owner = null) {
    const operations = [...activeInferenceOperations].filter((active) => !owner || active.owner === owner);
    for (const active of operations) active.controller.abort();
    await Promise.allSettled(operations.map((active) => active.completion));
}

async function shutdownFittingOperations(owner = null) {
    const operations = [...activeFittingOperations].filter((active) => !owner || active.owner === owner);
    for (const active of operations) active.controller.abort();
    await Promise.allSettled(operations.map((active) => active.completion));
}

async function shutdownSamplingOperations(owner = null) {
    const operations = [...activeSamplingOperations].filter((active) => !owner || active.owner === owner);
    for (const active of operations) active.controller.abort();
    await Promise.allSettled(operations.map((active) => active.completion));
}

async function shutdownEngineJobs(owner = null) {
    const jobs = [...activeEngineJobs.values()].filter((job) => !owner || job.owner === owner);
    await Promise.allSettled(jobs.map((job) => job.shutdown()));
}

async function closeCompletedEngineResults() {
    const results = [...completedEngineResults.values()];
    completedEngineResults.clear();
    const comparisons = [...comparisonResults.values()];
    comparisonResults.clear();
    senderComparisonRefs.clear();
    await Promise.allSettled([
        ...results.map(async ({ reader, cleanup }) => {
            await reader.close();
            await cleanup();
        }),
        ...comparisons.map(async ({ reader, cleanup }) => {
            await reader.close();
            await cleanup();
        })
    ]);
}

function retainComparisonForSender(sender, comparisonId) {
    const entry = comparisonResults.get(comparisonId);
    if (!entry || !sender) return false;
    entry.refCount += 1;
    let refs = senderComparisonRefs.get(sender);
    if (!refs) {
        refs = new Map();
        senderComparisonRefs.set(sender, refs);
        sender.once('destroyed', () => {
            const held = senderComparisonRefs.get(sender);
            senderComparisonRefs.delete(sender);
            if (!held) return;
            for (const [id, count] of held.entries()) {
                for (let step = 0; step < count; step += 1) void closeComparisonRef(id);
            }
        });
    }
    refs.set(comparisonId, (refs.get(comparisonId) ?? 0) + 1);
    return true;
}

async function closeComparisonRef(comparisonId) {
    const entry = comparisonResults.get(comparisonId);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount > 0) return;
    comparisonResults.delete(comparisonId);
    await entry.reader.close().catch(() => {});
    await entry.cleanup().catch(() => {});
}

async function releaseComparisonForSender(sender, comparisonId) {
    if (!comparisonId) return false;
    const refs = senderComparisonRefs.get(sender);
    const held = refs?.get(comparisonId) ?? 0;
    if (held <= 0) return false;
    if (held === 1) refs.delete(comparisonId);
    else refs.set(comparisonId, held - 1);
    await closeComparisonRef(comparisonId);
    return true;
}

async function createComparisonEntry(jobId) {
    const stored = completedEngineResults.get(jobId);
    if (!stored?.path) return null;
    const directory = await mkdtemp(join(tmpdir(), 'konjugateComparison-'));
    const path = join(directory, 'result.bin');
    try {
        await link(stored.path, path).catch(() => copyFile(stored.path, path));
        const reader = await openResult(path, { cache: resultColumns });
        const comparisonId = randomUUID();
        const sampleCount = reader.metadata.sampleCount ?? stored.result?.sampleCount ?? 0;
        const availableResultTime = stored.result?.availableResultTime ?? Infinity;
        comparisonResults.set(comparisonId, {
            reader,
            path,
            sampleCount,
            availableResultTime,
            refCount: 0,
            cleanup: () => rm(directory, { recursive: true, force: true })
        });
        return comparisonId;
    } catch (error) {
        await rm(directory, { recursive: true, force: true }).catch(() => {});
        throw error;
    }
}

// A result kept in a project, stored as a run's own is (completedEngineResults): what the windows are shown of it, and its file,
// open, for everything else of it, checkpoints included.
// branchMetadata ({branchUuid, parentBranchUuid, forkTime, label}) is spread onto the returned
// descriptor only when the caller has it (a multi-branch save); a legacy/single-result file has
// none of it, matching bundle.resultBranches' own shape from projectFile.mjs.
async function createEmbeddedResultSession(resultBytes, branchMetadata = {}) {
    if (!resultBytes) return null;
    const directory = await mkdtemp(join(tmpdir(), 'konjugateEmbeddedResult-'));
    const path = join(directory, 'result.bin');
    try {
        await writeFile(path, resultBytes);
        const reader = await openResult(path, { cache: resultColumns });
        const fullResult = {
            ...reader.metadata,
            samples: await reader.readSamples({ maximumSamples: defaultPlaybackSampleLimit })
        };
        const sessionId = randomUUID();
        completedEngineResults.set(sessionId, {
            result: fullResult,
            reader,
            path,
            cleanup: () => rm(directory, { recursive: true, force: true })
        });
        return {
            sessionId,
            result: rendererResultProjection(fullResult),
            ...branchMetadata
        };
    } catch (error) {
        await rm(directory, { recursive: true, force: true });
        throw error;
    }
}

const createProjectFileError = (key, values, code) => new ProjectFileError(key, values, code);

// Projects on their way between main and a window in parts (docs/proposals/largerProjects.md, recommendation 11; src/projectTransfer.mjs),
// by a token no other page can guess: one opened, read by its window a part at a time ({ core, parts }), and one being saved, sent by its
// window a part at a time ({ core, parts, count, sender }) and taken whole by projectSave. One a window leaves unfinished goes after ten minutes.
const projectTransfers = new Map();
const projectTransferLifetimeMs = 10 * 60 * 1000;
function keepProjectTransfer(entry) {
    const token = randomUUID();
    projectTransfers.set(token, { ...entry, timer: setTimeout(() => projectTransfers.delete(token), projectTransferLifetimeMs) });
    return token;
}
function dropProjectTransfer(token) {
    clearTimeout(projectTransfers.get(token)?.timer);
    projectTransfers.delete(token);
}
// An opened document, kept for its window to read: { token, core, count }.
function openProjectTransfer(document) {
    const { core, parts } = splitForTransfer(document);
    const token = keepProjectTransfer({ direction: 'open', core: null, parts });
    return { token, ...transferSummary({ core, parts }) };
}
// The document a window sent in parts for saving, whole, and forgotten here.
function takeSavedProjectTransfer(token, sender) {
    const entry = projectTransfers.get(token);
    if (entry?.direction !== 'save' || entry.sender !== sender || entry.parts.length !== entry.count || entry.parts.some((part) => !part)) throw new LocalizedError('main.error.projectNotVerified');
    dropProjectTransfer(token);
    return assembleTransfer(entry.core, entry.parts);
}

// embeddedResult stays the first (in a legacy/single-branch file, the only) branch, so every
// existing renderer code path that only knows about one embedded result keeps working unchanged.
// embeddedBranches carries the rest (or, for a genuinely multi-branch save, all of them again --
// see loadProjectDocument's own dedup-by-sessionId) for the renderer to rebuild its branch tree.
// A model in the chunked form (form 3) is never made one text: it goes to the window as `transfer`, its core and the number of its parts,
// which the window reads one at a time (projectTransferPart; src/projectTransfer.mjs), and `content` is absent.
// `extraAttachments`: FMUs kept beside the file rather than in it (a project an SSP includes: its package's resources/, src/sspIncludedProject.mjs).
async function decodeProjectForRenderer(bytes, { extraAttachments = [], ...options } = {}) {
    const bundle = await decodeProjectBundle(bytes, options);
    const chunked = bundle.form === 3;
    let content = chunked ? bundle.document : requireAppBundleContent(bundle, createProjectFileError);
    if (!chunked) JSON.parse(content);
    // The FMUs the project keeps, installed in this computer's library where it does not have them (stage 8).
    let installedFromProject = [];
    const attachments = [...(bundle.attachments ?? []), ...extraAttachments];
    if (attachments.length) {
        const placed = await installProjectAttachments(join(app.getPath('userData'), 'packages'), content, attachments);
        content = placed.content;
        installedFromProject = placed.installed;
    }
    const branchSessions = [];
    for (const { buffer, length: unusedLength, ...branchMetadata } of bundle.resultBranches ?? []) {
        branchSessions.push(await createEmbeddedResultSession(buffer, branchMetadata));
    }
    return {
        ...(chunked ? { transfer: openProjectTransfer(content) } : { content }),
        embeddedResult: branchSessions[0] ?? null,
        embeddedBranches: branchSessions.length > 1 ? branchSessions : null,
        ...(installedFromProject.length ? { installedFmus: installedFromProject } : {})
    };
}

// What the app last read or wrote of each project file: its size, time and SHA-256, so a Save never writes over a change another
// program made since (an agent through Konjugate's MCP server, a sync service, Git) without asking, and a window is offered its file
// again when it changed (docs/proposals/mcpServer.md, "Round trips with the app"). `declined`: the version the person chose to keep
// their window's over, not asked about again.
const projectFilesSeen = new Map();
function rememberProjectFile(path, bytes, details) {
    projectFilesSeen.set(path, { sha256: createHash('sha256').update(bytes).digest('hex'), size: details?.size ?? bytes.length, mtimeMs: details?.mtimeMs ?? null, declined: null });
}
// Whether the file at `path` is no longer what the app last read or wrote there: its time and size are compared first, and the bytes
// only when those changed. A file the app has not seen, or that is gone, has not changed in this sense. Returns the new SHA-256, or null.
async function projectFileChangedOnDisk(path) {
    const seen = path ? projectFilesSeen.get(path) : null;
    if (!seen) return null;
    // Looked at and read through one open file, so the size and time remembered are those of the bytes read.
    const handle = await open(path, 'r').catch(() => null);
    if (!handle) return null;
    let details;
    let sha256;
    try {
        details = await handle.stat();
        if (!details.isFile() || (details.size === seen.size && details.mtimeMs === seen.mtimeMs)) return null;
        sha256 = createHash('sha256').update(await handle.readFile()).digest('hex');
    } finally {
        await handle.close();
    }
    if (sha256 === seen.sha256) {
        Object.assign(seen, { size: details.size, mtimeMs: details.mtimeMs });
        return null;
    }
    return sha256;
}
// A project window whose file changed on disk is told so when it comes to the front, until it reloads it or keeps its own (which is
// remembered for that version).
async function offerChangedProjectFile(window) {
    if (!window || window.isDestroyed()) return;
    const path = projectWindowState.get(window)?.currentProjectPath;
    const changed = await projectFileChangedOnDisk(path).catch(() => null);
    const seen = projectFilesSeen.get(path);
    if (!changed || !seen || seen.declined === changed || window.isDestroyed()) return;
    window.webContents.send('projectChangedOnDisk', { path, fileName: basename(path), version: changed });
}

// Shared by the dialog-driven projectOpen handler and every OS-initiated open (double-click,
// second-instance argv, macOS open-file) -- everything projectOpen does after its own
// dialog.showOpenDialog call, factored out so neither path duplicates the encrypted/decode logic.
async function readProjectFilePayload(path) {
    const bytes = await readFile(path);
    rememberProjectFile(path, bytes, await stat(path).catch(() => null));
    const inspection = inspectProjectFile(bytes);
    if (inspection.encrypted) {
        pendingEncryptedPaths.add(path);
        return { path, fileName: basename(path), encrypted: true, requiresPassword: true, ...(inspection.publicNotice ? { publicNotice: inspection.publicNotice } : {}) };
    }
    return { path, fileName: basename(path), encrypted: false, ...await decodeProjectForRenderer(bytes) };
}

// What a window opened on a file from outside (a double-click, a second instance's argv, macOS open-file) is to open: a project's
// payload; for an .ssp the systems it holds, as File › Open offers them (sspOpenOffer); for an .fmu the FMU to place on the new window's
// otherwise empty canvas, as Add › FMU… places one (src/fileTypes.mjs).
async function openedFilePayload(path) {
    const kind = openedFileKind(path);
    if (kind === 'ssp') return sspOpenOffer(path);
    if (kind === 'fmu') return { openFmu: { path, fileName: basename(path) } };
    if (kind === 'addon' || kind === 'plugin') return { installPackage: { token: pendingPackageInstalls.put(path), packageType: kind } };
    return readProjectFilePayload(path);
}

// Shared by projectSave and CLI mode's --output-kjt: write via a temp file + rename so a
// crash or a concurrent read of `path` never observes a partially-written file; falls back to
// a direct overwrite on platforms/situations where the rename itself can't complete in place.
async function atomicWriteFile(path, bytes) {
    const temporaryPath = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
    try {
        await writeFile(temporaryPath, bytes);
        try {
            await rename(temporaryPath, path);
        } catch (error) {
            if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
            await writeFile(path, bytes);
            await unlink(temporaryPath);
        }
    } catch (error) {
        await unlink(temporaryPath).catch(() => { });
        throw error;
    }
}

function beginApplicationShutdown() {
    if (applicationShutdownPromise) return applicationShutdownPromise;
    abortAIOperations();
    applicationShutdownPromise = (async () => {
        await Promise.all([shutdownEngineJobs(), shutdownValidationOperations(), shutdownInferenceOperations(), shutdownFittingOperations(), shutdownSamplingOperations(), pushServiceHostInstance?.stop(), agentLinkInstance?.stop(), stopDemoDevice()]);
        await closeCompletedEngineResults();
    })();
    return applicationShutdownPromise;
}

function visualizerCan(manifest, permission) {
    return manifest?.permissions.includes(permission);
}

async function discoverAddons() {
    addonRegistry.clear();
    const flatAddonRoots = [
        join(currentDir, '..', 'addons'),
        join(app.getPath('userData'), 'addons')
    ];
    for (const addonsDirectory of flatAddonRoots) {
        const entries = await readdir(addonsDirectory, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const addonDirectory = join(addonsDirectory, entry.name);
            try {
                const manifest = validateAddonManifest(JSON.parse(await readFile(join(addonDirectory, 'addon.json'), 'utf8')));
                if (addonRegistry.has(manifest.addonId)) throw new Error(`Duplicate add-on ID: ${manifest.addonId}.`);
                addonRegistry.set(manifest.addonId, { addonDirectory, manifest });
            } catch (error) {
                console.warn(`Skipping add-on ${entry.name}: ${error.message}`);
            }
        }
    }
    // Installed (packaged) add-ons live one level deeper than the bundled/flat-user roots above
    // -- installPackageArchive() writes userData/packages/addons/<addonId>/<version>/addon.json,
    // matching discoverComponentLibrary()'s equivalent two-level walk for plugins below.
    const packagedAddonRoot = join(app.getPath('userData'), 'packages', 'addons');
    const addonIds = await readdir(packagedAddonRoot, { withFileTypes: true }).catch(() => []);
    const incompatible = await incompatiblePackages();
    for (const idEntry of addonIds) {
        if (!idEntry.isDirectory()) continue;
        const versions = await readdir(join(packagedAddonRoot, idEntry.name), { withFileTypes: true }).catch(() => []);
        for (const versionEntry of versions) {
            if (!versionEntry.isDirectory()) continue;
            const addonDirectory = join(packagedAddonRoot, idEntry.name, versionEntry.name);
            try {
                const manifest = validateAddonManifest(JSON.parse(await readFile(join(addonDirectory, 'addon.json'), 'utf8')));
                // Needs a newer Konjugate than this one: not loaded, but still listed (see packageList) so it can be replaced.
                if (incompatible.has(packageKey('addon', manifest.addonId, manifest.version))) continue;
                if (addonRegistry.has(manifest.addonId)) throw new Error(`Duplicate add-on ID: ${manifest.addonId}.`);
                addonRegistry.set(manifest.addonId, { addonDirectory, manifest });
            } catch (error) {
                console.warn(`Skipping packaged add-on ${idEntry.name}/${versionEntry.name}: ${error.message}`);
            }
        }
    }
}

async function openResultsVisualizer(projectWindow, { addonDirectory, manifest }, payload) {
    const state = projectWindowState.get(projectWindow);
    if (state.analysisWindow && !state.analysisWindow.isDestroyed() && state.analysisAddonId !== manifest.addonId) {
        state.analysisWindow.destroy();
        state.analysisWindow = null;
    }
    state.analysisAddonId = manifest.addonId;
    state.visualizerManifest = manifest;
    const liveResult = activeEngineJobs.get(payload.engineJobId)?.latestResult;
    const completedResult = completedEngineResults.get(payload.engineJobId)?.result;
    state.visualizerSession = createVisualizerSession({ ...payload, result: liveResult ?? completedResult ?? payload.result, sessionId: randomUUID() });
    if (state.analysisWindow && !state.analysisWindow.isDestroyed()) {
        state.analysisWindow.setTitle(`${state.visualizerSession.projectName} — Results`);
        state.analysisWindow.webContents.send('visualizerSessionChange');
        state.analysisWindow.show();
        state.analysisWindow.focus();
        return;
    }
    const createdWindow = new BrowserWindow({
        icon: appIconPath,
        ...auxiliaryWindowBounds(projectWindow, 1080, 720, null, screen),
        minWidth: 720,
        minHeight: 480,
        ...auxiliaryWindowPresentation(projectWindow),
        ...windowShowOption(),
        title: t('main.window.results', { project: state.visualizerSession.projectName }),
        frame: false,
        backgroundColor: '#081119',
        webPreferences: {
            preload: join(currentDir, 'addonPreload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: false
        }
    });
    installCustomWindowState(createdWindow);
    state.analysisWindow = createdWindow;
    createdWindow.on('closed', () => {
        if (state.analysisWindow === createdWindow) {
            state.analysisWindow = null;
            state.analysisAddonId = null;
        }
    });
    await state.analysisWindow.loadFile(join(addonDirectory, manifest.entry));
}

ipcMain.handle('addonListToolstripContributions', async (event) => {
    if (!senderIsProjectWindow(event)) return [];
    await discoverAddons();
    const disabledKeys = await extensionStateStore.list();
    return [...addonRegistry.values()]
        .filter(({ manifest }) => !disabledKeys.includes(packageKey('addon', manifest.addonId, manifest.version)))
        .flatMap(({ manifest }) => publicToolstripContributions(manifest));
});

ipcMain.handle('addonInvokeCommand', async (event, { addonId, commandId, contexts = {} }) => {
    if (!senderIsProjectWindow(event)) throw new Error('Only a project window can invoke add-on commands.');
    if (!addonRegistry.size) await discoverAddons();
    const addon = addonRegistry.get(addonId);
    const contribution = addon?.manifest.contributes?.toolstrip?.find((item) => item.commandId === commandId);
    if (!addon || !contribution) throw new LocalizedError('main.error.addonCommandUnavailable');
    if ((await extensionStateStore.list()).includes(packageKey('addon', addon.manifest.addonId, addon.manifest.version))) {
        throw new LocalizedError('main.error.addonDisabled');
    }
    if (!(contribution.contexts ?? []).every((context) => contexts[context])) throw new Error('The add-on command requires unavailable context.');
    if (addon.manifest.kind === 'resultVisualizer') {
        const projectWindow = getWindowFromEvent(event);
        await openResultsVisualizer(projectWindow, addon, contexts.resultSession);
        return { addonId, commandId, sessionId: projectWindowState.get(projectWindow).visualizerSession.sessionId };
    }
    if (addon.manifest.kind === 'launcher') {
        // A suite's launcher opens only beside its own plugin at its own version (docs/proposals/launcherAddons.md, part 3).
        const suiteProblem = await suitePluginHalfProblem(addon.addonDirectory, { unavailableKeys: await unavailablePackageKeys() });
        if (suiteProblem) throw suiteProblem;
        await launcherHost.openLauncher(getWindowFromEvent(event), addon);
        return { addonId, commandId };
    }
    throw new Error(`Unsupported add-on kind: ${addon.manifest.kind}.`);
});

ipcMain.on('visualizerHostTimelineChange', (event, time) => {
    if (!senderIsProjectWindow(event)) return;
    const state = projectWindowState.get(getWindowFromEvent(event));
    if (!state.visualizerSession) return;
    state.visualizerSession.time = Number(time);
    if (visualizerCan(state.visualizerManifest, 'timeline.read') && state.analysisWindow && !state.analysisWindow.isDestroyed()) {
        state.analysisWindow.webContents.send('visualizerTimelineChange', state.visualizerSession.time);
    }
});

ipcMain.on('visualizerHostSelectionChange', (event, nodeId) => {
    if (!senderIsProjectWindow(event)) return;
    const state = projectWindowState.get(getWindowFromEvent(event));
    if (!state.visualizerSession) return;
    state.visualizerSession.selectedNodeId = nodeId ?? null;
    if (visualizerCan(state.visualizerManifest, 'selection.read') && state.analysisWindow && !state.analysisWindow.isDestroyed()) {
        state.analysisWindow.webContents.send('visualizerSelectionChange', nodeId ?? null);
    }
});

// A run that continues the one a visualizer is open on (Extend, or a restart from a checkpoint) is that run going on, under a new job:
// the visualizer's session moves to it, running again, to its new end, and the add-on is told to read its session again, so it follows
// the run live as it did before. Its result holds the earlier part too.
function continueVisualizerSession(projectWindow, continuesJobId, jobId, targetTime) {
    const state = projectWindow && projectWindowState.get(projectWindow);
    const session = state?.visualizerSession;
    if (!session || !continuesJobId || session.engineJobId !== continuesJobId) return;
    session.engineJobId = jobId;
    session.run = { ...session.run, lifecycle: 'running', ...(Number.isFinite(Number(targetTime)) ? { targetTime: Number(targetTime) } : {}) };
    if (!state.analysisWindow || state.analysisWindow.isDestroyed()) return;
    state.analysisWindow.webContents.send('visualizerSessionChange');
    if (visualizerCan(state.visualizerManifest, 'simulation.status.read')) state.analysisWindow.webContents.send('visualizerRunStatusChange', structuredClone(session.run));
}

function updateVisualizerResult(projectWindow, jobId, result) {
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state || !state.visualizerSession || state.visualizerSession.engineJobId !== jobId) return;
    state.visualizerSession.samples = result.samples;
    state.visualizerSession.run = {
        ...state.visualizerSession.run,
        sampleCount: result.sampleCount ?? result.samples.length,
        lifecycle: result.lifecycle,
        simulationTime: Number(result.simulationTime),
        availableResultTime: Number(result.availableResultTime),
        pacing: structuredClone(result.pacing)
    };
    if (!state.analysisWindow || state.analysisWindow.isDestroyed()) return;
    if (visualizerCan(state.visualizerManifest, 'results.live.read')) {
        state.analysisWindow.webContents.send('visualizerSamplesAvailable', {
            sampleCount: state.visualizerSession.run.sampleCount,
            availableResultTime: state.visualizerSession.run.availableResultTime
        });
    }
    if (visualizerCan(state.visualizerManifest, 'simulation.status.read')) {
        state.analysisWindow.webContents.send('visualizerRunStatusChange', structuredClone(state.visualizerSession.run));
    }
    if (visualizerCan(state.visualizerManifest, 'simulation.pacing.read')) {
        state.analysisWindow.webContents.send('visualizerPacingChange', structuredClone(state.visualizerSession.run.pacing));
    }
}

ipcMain.on('visualizerCloseSession', (event) => {
    if (!senderIsProjectWindow(event)) return;
    const state = projectWindowState.get(getWindowFromEvent(event));
    state.visualizerSession = null;
    state.visualizerManifest = null;
    state.analysisAddonId = null;
    state.analysisWindow?.close();
});

ipcMain.handle('visualizerGetContext', (event) => {
    const projectWindow = projectWindowForAuxSender(event, 'analysisWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state?.visualizerSession || !visualizerCan(state.visualizerManifest, 'results.read')) return null;
    return publicVisualizerContext(state.visualizerSession);
});

ipcMain.handle('visualizerListSignals', (event) => {
    const projectWindow = projectWindowForAuxSender(event, 'analysisWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state?.visualizerSession || !visualizerCan(state.visualizerManifest, 'results.read')) return [];
    return structuredClone(state.visualizerSession.signals);
});

// How each parameter the run's controls changed moved: its value over time and the changes made, worked out from the latest result
// so that a run still going stays current. Empty when nothing was changed.
ipcMain.handle('visualizerGetParameterChanges', (event) => {
    const projectWindow = projectWindowForAuxSender(event, 'analysisWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state?.visualizerSession || !visualizerCan(state.visualizerManifest, 'results.read')) return [];
    const session = state.visualizerSession;
    const latest = activeEngineJobs.get(session.engineJobId)?.latestResult ?? completedEngineResults.get(session.engineJobId)?.result ?? null;
    const interventions = latest?.interventions ?? session.interventions ?? [];
    const endTime = latest?.samples?.at(-1)?.time ?? session.samples.at(-1)?.time ?? 0;
    return parameterChangeEntries(session.parameters, interventions, endTime).map((entry) => ({
        ...entry, changes: entry.changes.filter((change) => change.kind !== 'restart').map((change) => ({ ...change, description: describeIntervention(change, entry.unit) }))
    }));
});

ipcMain.handle('visualizerReadSeries', async (event, { signalIds, options }) => {
    const projectWindow = projectWindowForAuxSender(event, 'analysisWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state?.visualizerSession || !visualizerCan(state.visualizerManifest, 'results.read')) return [];
    const { engineJobId, signals } = state.visualizerSession;
    const job = activeEngineJobs.get(engineJobId);
    try {
        const completed = completedEngineResults.get(engineJobId)?.reader;
        if (completed) return await readVisualizerSeries({ signals, reader: completed }, signalIds, options);
        if (job) {
            job.reader ??= openResult(job.resultPath, { cache: resultColumns });
            const reader = await job.reader;
            await reader.refresh();
            return await readVisualizerSeries({ signals, reader, latest: job.latestResult?.samples }, signalIds, options);
        }
    } catch {
        // A run that has barely begun has no file to read yet, and one that just ended may have closed it: what was last given is there.
        if (job) job.reader = null;
    }
    return readSignalSeries(state.visualizerSession, signalIds, options);
});

// The logo shown in the host titlebar of every add-on window. Sent as a data URI because an add-on page's
// own Content Security Policy only allows images from its own package and data: URIs.
let addonTitlebarIconCache = null;
ipcMain.handle('addonTitlebarIcon', async () => {
    addonTitlebarIconCache ??= `data:image/svg+xml;base64,${(await readFile(join(currentDir, '..', 'assets', 'icon.svg'))).toString('base64')}`;
    return addonTitlebarIconCache;
});

ipcMain.handle('visualizerTitlebarStylesheet', (event) => {
    if (!projectWindowForAuxSender(event, 'analysisWindow')) throw new Error('The titlebar stylesheet is available only to the active add-on window.');
    return pathToFileURL(join(currentDir, 'addonTitlebar.css')).href;
});

ipcMain.on('visualizerSeek', (event, time) => {
    const projectWindow = projectWindowForAuxSender(event, 'analysisWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state?.visualizerSession || !visualizerCan(state.visualizerManifest, 'timeline.seek')) return;
    if (['running', 'paused'].includes(state.visualizerSession.run.lifecycle)) return;
    const boundedTime = Math.max(0, Math.min(Number(time), state.visualizerSession.run.availableResultTime));
    state.visualizerSession.time = boundedTime;
    projectWindow.webContents.send('visualizerSeekRequest', boundedTime);
});

ipcMain.handle('visualizerRequestPacing', async (event, pacing) => {
    const projectWindow = projectWindowForAuxSender(event, 'analysisWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state?.visualizerSession || !visualizerCan(state.visualizerManifest, 'simulation.pacing.control')) {
        throw new Error('The visualizer does not have permission to control pacing.');
    }
    const job = activeEngineJobs.get(state.visualizerSession.engineJobId);
    if (!job) throw new LocalizedError('main.error.simulationNotRunning');
    return job.setPacing(pacing);
});

ipcMain.handle('visualizerExportCsv', async (event, { suggestedFilename, csv }) => {
    const projectWindow = projectWindowForAuxSender(event, 'analysisWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state?.visualizerSession || !visualizerCan(state.visualizerManifest, 'results.export')) {
        throw new Error('The visualizer does not have permission to export results.');
    }
    const result = await dialog.showSaveDialog(state.analysisWindow, {
        title: t('dialog.exportDataCsv'),
        defaultPath: suggestedFilename || 'results.csv',
        filters: [{ name: 'CSV', extensions: ['csv'] }]
    });
    if (result.canceled) return null;
    let path = result.filePath;
    if (!path.toLowerCase().endsWith('.csv')) path += '.csv';
    await writeFile(path, csv, 'utf8');
    return { path, fileName: basename(path) };
});

// A visualizer with project.data keeps its own data with the project (docs/projectSchema.md, `addonData`), held by the
// project window it was opened from, so it is saved and opened with that project.
function visualizerWithPermission(event, permission) {
    const projectWindow = projectWindowForAuxSender(event, 'analysisWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state?.visualizerSession || !visualizerCan(state.visualizerManifest, permission)) {
        throw new Error(`The visualizer was not granted ${permission}.`);
    }
    return { projectWindow, manifest: state.visualizerManifest };
}

ipcMain.handle('visualizerGetProjectData', async (event) => {
    const { projectWindow, manifest } = visualizerWithPermission(event, 'project.data');
    const entry = await requestAddonData({ ipcMain, projectWindow, addonId: manifest.addonId });
    return visualizerDataFromEntry(entry) ?? { data: null, savedAt: null, addonVersion: null };
});

ipcMain.handle('visualizerSetProjectData', (event, { data }) => {
    const { projectWindow, manifest } = visualizerWithPermission(event, 'project.data');
    keepAddonData(projectWindow, manifest.addonId, data === null || data === undefined ? null : buildVisualizerDataEntry({ addon: manifest, data }));
    return {};
});

// And with settings.store, settings of its own kept for the user, the same in every project.
let addonSettingsInstance = null;
const addonSettings = () => (addonSettingsInstance ??= createAddonSettingsStore({ userData: app.getPath('userData') }));

ipcMain.handle('visualizerGetSettings', (event) => {
    const { manifest } = visualizerWithPermission(event, 'settings.store');
    return addonSettings().get(manifest.addonId);
});

ipcMain.handle('visualizerSetSettings', async (event, { settings }) => {
    const { manifest } = visualizerWithPermission(event, 'settings.store');
    await addonSettings().set(manifest.addonId, settings ?? null);
    return {};
});

ipcMain.on('windowMaximizeToggle', (event) => {
    const targetWindow = getWindowFromEvent(event);
    if (!targetWindow) return;

    if (process.platform === 'darwin') {
        targetWindow.setFullScreen(!targetWindow.isFullScreen());
    } else if (targetWindow.isMaximized()) {
        targetWindow.unmaximize();
    } else {
        targetWindow.maximize();
    }
});

ipcMain.on('windowMinimize', (event) => {
    getWindowFromEvent(event)?.minimize();
});

ipcMain.on('windowClose', (event) => {
    // Just close this window -- 'window-all-closed' below already handles quitting the whole
    // app on non-macOS once truly zero windows remain, which is exactly what's needed now that
    // more than one project window can exist (closing one used to force-quit the entire app).
    getWindowFromEvent(event)?.close();
});

ipcMain.handle('applicationInfo', () => ({ version: app.getVersion() }));
ipcMain.handle('applicationOpenWelcome', (event) => openWelcomeWindow(getWindowFromEvent(event)));
// In the strict snap (src/snapEnvironment.mjs): whether its joystick and alsa plugs, which gamepads and MIDI controllers need and which are
// connected by hand until the Snap Store connects them, are connected, as snapctl says (true, false, or null when it cannot say).
ipcMain.handle('applicationSnapInputPlugs', async () => {
    if (!snapLayout()) return { inSnap: false };
    const connected = (plug) => new Promise((resolve) => {
        execFile('snapctl', ['is-connected', plug], { timeout: 5000 }, (error) => resolve(!error ? true : typeof error.code === 'number' && error.code === 1 ? false : null));
    });
    const [joystick, alsa] = await Promise.all([connected('joystick'), connected('alsa')]);
    return { inSnap: true, joystick, alsa };
});
// Settings › General › About › Third-party licences: the notices of what Konjugate carries (its compiler's and the engine's libraries'), as
// shipped in the resources, or the checkout's own in development. Opens only this one file.
// The notices each toolchain Konjugate carries gives (its pin's `notices`, src/toolchainPins.mjs), for the licences list:
// [{ toolchain, entries: [{ component, licence, file }] }], and one of their texts opened by its file name, nothing else.
const thirdPartyLicencesDirectory = () => join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'thirdPartyLicenses');
ipcMain.handle('applicationThirdPartyLicences', () => Object.values(toolchainPins)
    .filter((pin) => pin.notices?.length)
    .map((pin) => ({ toolchain: pin.name, entries: pin.notices.map(({ component, licence, file }) => ({ component, licence, file })) })));
ipcMain.handle('applicationOpenThirdPartyLicence', async (_event, file) => {
    const known = Object.values(toolchainPins).some((pin) => pin.notices?.some((entry) => entry.file === file));
    return known ? (await shell.openPath(join(thirdPartyLicencesDirectory(), ...String(file).split('/')))) === '' : false;
});
ipcMain.handle('applicationOpenThirdPartyNotices', async () => {
    const notices = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'ThirdPartyNotices.md');
    return (await shell.openPath(notices)) === '';
});
ipcMain.on('newProjectWindow', () => createProjectWindow());
const allowedExternalLinkPrefixes = [
    'https://chat.whatsapp.com/',
    'https://github.com/zenineasa/Konjugate/',
    'https://www.youtube.com/',
    'https://youtu.be/',
    'https://www.konjugate.com/',
    // An example a link named that this version does not have, opened in the web edition instead (docs/proposals/openExampleLinks.md).
    'https://web.konjugate.com/open?'
];
ipcMain.handle('applicationOpenExternal', (event, url) => {
    if (typeof url !== 'string' || !allowedExternalLinkPrefixes.some((prefix) => url.startsWith(prefix))) return false;
    shell.openExternal(url);
    return true;
});

ipcMain.handle('diagnosticsList', () => listDiagnostics());
// Each project window is told; one that cannot be (its page gone, or going) is passed over, and never makes logging fail for the code that
// logged. What Electron logs of it is kept and not passed on again (src/diagnosticsLog.mjs).
onDiagnostic((entry) => {
    for (const window of projectWindows) {
        // A page whose renderer has crashed cannot be told: sending to it only makes Electron log that it could not.
        if (window.isDestroyed() || window.webContents.isDestroyed() || window.webContents.isCrashed()) continue;
        try {
            window.webContents.send('diagnosticsIssue', entry);
        } catch {
            // Passed over.
        }
    }
});

const examplesDir = join(currentDir, '..', 'examples');

async function exampleFiles() {
    return listExampleFiles(examplesDir);
}

let examplesManifestCache = null;
async function examplesManifest() {
    if (!examplesManifestCache) {
        const parsed = JSON.parse(await readFile(join(examplesDir, 'manifest.json'), 'utf8'));
        examplesManifestCache = new Map(parsed.examples.map((entry) => [entry.id, entry]));
    }
    return examplesManifestCache;
}

// Example models a plugin contributes ("kind": "example" in its plugin.json), keyed by the same
// "<id>.kjt" file-name id the bundled examples use so the Examples dialog needs no special case.
// Re-scanned on each request, like the component library, and a disabled plugin's are skipped. A
// contribution whose files escape its plugin directory, are missing, or collide with a bundled
// example's id is skipped with a warning rather than failing the whole list.
async function discoverPluginExamples() {
    const found = new Map();
    const bundled = new Set(await exampleFiles());
    const pluginRoot = join(app.getPath('userData'), 'packages', 'plugins');
    const disabledKeys = await unavailablePackageKeys();
    const insidePlugin = (directory, relativePath) => {
        const resolvedPath = resolve(directory, relativePath);
        return resolvedPath.startsWith(`${resolve(directory)}${sep}`) ? resolvedPath : null;
    };
    for (const pluginIdEntry of await readdir(pluginRoot, { withFileTypes: true }).catch(() => [])) {
        if (!pluginIdEntry.isDirectory()) continue;
        for (const versionEntry of await readdir(join(pluginRoot, pluginIdEntry.name), { withFileTypes: true }).catch(() => [])) {
            if (!versionEntry.isDirectory()) continue;
            const pluginDirectory = join(pluginRoot, pluginIdEntry.name, versionEntry.name);
            try {
                const manifest = JSON.parse(await readFile(join(pluginDirectory, 'plugin.json'), 'utf8'));
                if (disabledKeys.includes(packageKey('plugin', manifest.pluginId, manifest.version))) continue;
                for (const contribution of (manifest.contributes ?? []).filter((item) => item.kind === 'example')) {
                    try {
                        const id = `${contribution.exampleId}.kjt`;
                        if (bundled.has(id) || found.has(id)) throw new Error(`Duplicate example ID: ${contribution.exampleId}.`);
                        const entry = insidePlugin(pluginDirectory, contribution.entry);
                        const guide = contribution.guide ? insidePlugin(pluginDirectory, contribution.guide) : null;
                        const thumbnail = contribution.thumbnail ? insidePlugin(pluginDirectory, contribution.thumbnail) : null;
                        if (!entry || !entry.endsWith('.kjt') || (contribution.guide && !guide) || (contribution.thumbnail && !thumbnail)) {
                            throw new Error('An example file lies outside its plugin directory.');
                        }
                        await access(entry);
                        found.set(id, {
                            id, entry, guide, name: contribution.name, domains: contribution.domains ?? [], topics: contribution.topics ?? [],
                            description: contribution.description ?? '',
                            thumbnailUrl: thumbnail && existsSync(thumbnail) ? pathToFileURL(thumbnail).href : null,
                            source: { pluginId: manifest.pluginId, pluginVersion: manifest.version }
                        });
                    } catch (error) {
                        console.warn(`Skipping example ${contribution.exampleId} from ${pluginIdEntry.name}/${versionEntry.name}: ${error.message}`);
                    }
                }
            } catch (error) {
                console.warn(`Skipping plugin examples from ${pluginIdEntry.name}/${versionEntry.name}: ${error.message}`);
            }
        }
    }
    return found;
}

// The bundled examples, then those the installed plugins add: the Examples explorer's list, and what the Welcome window's
// categories count.
async function listExamples() {
    const manifest = await examplesManifest();
    const bundledEntries = await Promise.all((await exampleFiles()).map(async (fileName) => {
        const stem = exampleIdFromFileName(fileName);
        const thumbnailPath = join(examplesDir, `${stem}.png`);
        return {
            ...await exampleCatalogEntry(examplesDir, fileName, manifest, currentLanguage()),
            thumbnailUrl: existsSync(thumbnailPath) ? pathToFileURL(thumbnailPath).href : null
        };
    }));
    const pluginEntries = [...(await discoverPluginExamples()).values()].map((example) => ({
        id: example.id, label: example.name, suggestedFilename: example.id, domains: example.domains, topics: example.topics,
        description: example.description, thumbnailUrl: example.thumbnailUrl, source: example.source
    }));
    return [...bundledEntries, ...pluginEntries];
}
ipcMain.handle('projectListExamples', () => listExamples());

ipcMain.handle('projectLoadExample', async (_event, id) => {
    const pluginExample = (await discoverPluginExamples()).get(id);
    if (pluginExample) return { ...await decodeProjectForRenderer(await readFile(pluginExample.entry)), suggestedFilename: id };
    // A model a tutorial starts from beside the examples (examples/dataSources/, say) is opened as an example is: only those listed.
    if (!(await exampleFiles()).includes(id) && !tutorialModelFiles.includes(id)) throw new LocalizedError('main.error.exampleUnavailable');
    return { ...await decodeProjectForRenderer(await readFile(join(examplesDir, id))), suggestedFilename: basename(id) };
});

// A file a tutorial brings beside the examples (its measurements; only the names the shipped tutorials list). The card's link downloads
// it: saved straight to the Downloads folder, as a browser saves a download, under a new name if one is already taken there, so the person
// can then choose it in the app the way they would choose their own data. "Skip this step" reads it instead, to load it for them.
ipcMain.handle('projectDownloadTutorialData', async (event, fileName) => {
    requireProjectWindow(event, 'Only a project window can download a tutorial\'s data.');
    if (!tutorialDataFiles.includes(fileName)) throw new LocalizedError('main.error.notTutorialFile');
    const folder = app.getPath('downloads');
    await mkdir(folder, { recursive: true });
    const name = basename(fileName);
    const dot = name.lastIndexOf('.');
    const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    const bytes = await readFile(join(examplesDir, fileName));
    for (let copy = 0; copy < 1000; copy += 1) {
        const path = join(folder, copy ? `${stem} (${copy})${extension}` : name);
        try {
            await writeFile(path, bytes, { flag: 'wx' });
            return { path, fileName: basename(path) };
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
        }
    }
    throw new LocalizedError('main.error.tooManyCopies');
});
// Where an FMU a tutorial puts in the library is (examples/tutorialFmus/; only those the shipped tutorials list), for Add › FMU's own
// path to install it as any FMU is installed (packageAddFmu).
ipcMain.handle('tutorialFmuPath', async (event, fileName) => {
    requireProjectWindow(event, 'Only a project window can add a tutorial\'s FMU.');
    if (!tutorialFmuFiles.includes(fileName)) throw new LocalizedError('main.error.notTutorialFmu');
    return join(examplesDir, fileName);
});
// The SSP a tutorial opens (one of its data files under examples/ssp/), offered as File › Open offers a picked one, for its "Skip this step".
ipcMain.handle('tutorialOpenSsp', async (event, fileName) => {
    requireProjectWindow(event, 'Only a project window can open a tutorial\'s SSP.');
    if (!tutorialDataFiles.includes(fileName) || !/\.ssp$/i.test(fileName)) throw new LocalizedError('main.error.notTutorialFile');
    return sspOpenOffer(join(examplesDir, fileName));
});
// A folder a plugin's package ships that a tutorial has the person put beside their project (the OpenMC extension's krusty folder:
// src/tutorials/runOpenmcLive.mjs), only those the shipped tutorials list, where the package is installed.
function tutorialSampleFolder(addonId, path) {
    if (!tutorialPluginSamples.some((sample) => sample.addonId === addonId && sample.path === path)) throw new LocalizedError('main.error.notTutorialFile');
    const addon = addonRegistry.get(addonId);
    if (!addon) throw new LocalizedError('main.error.tutorialExtensionMissing');
    const folder = resolve(addon.addonDirectory, path);
    if (!folder.startsWith(`${resolve(addon.addonDirectory)}${sep}`)) throw new LocalizedError('main.error.notTutorialFile');
    return folder;
}
// Where that folder goes beside the window's project, by its own name: null while the project is not saved.
const tutorialSampleDestination = (event, path) => {
    const projectPath = projectWindowState.get(getWindowFromEvent(event))?.currentProjectPath ?? null;
    return projectPath ? join(dirname(projectPath), basename(path)) : null;
};
// Every file of the sample's own folder (its top level) is in the folder beside the project.
async function sampleIsBeside(folder, destination) {
    const names = (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name);
    for (const name of names) if (!(await stat(join(destination, name)).catch(() => null))?.isFile()) return false;
    return names.length > 0;
}
// The card's link: the folder shown in Finder (or Explorer, or the file manager), for the person to copy beside their project.
ipcMain.handle('tutorialRevealSample', async (event, { addonId, path }) => {
    requireProjectWindow(event, 'Only a project window can show a tutorial\'s folder.');
    const folder = tutorialSampleFolder(addonId, path);
    shell.showItemInFolder(folder);
    return { folder, destination: tutorialSampleDestination(event, path) };
});
// Whether the person has put it there yet: the step is done by what is on disk, however it got there.
ipcMain.handle('tutorialSampleBeside', async (event, { addonId, path }) => {
    requireProjectWindow(event, 'Only a project window can ask about a tutorial\'s folder.');
    const destination = tutorialSampleDestination(event, path);
    if (!destination) return { saved: false, beside: false };
    return { saved: true, beside: await sampleIsBeside(tutorialSampleFolder(addonId, path), destination), destination };
});
// "Skip this step": the folder copied beside the project, leaving alone one already there (the person's own, perhaps changed).
ipcMain.handle('tutorialCopySample', async (event, { addonId, path }) => {
    requireProjectWindow(event, 'Only a project window can copy a tutorial\'s folder.');
    const folder = tutorialSampleFolder(addonId, path);
    const destination = tutorialSampleDestination(event, path);
    if (!destination) throw new LocalizedError('main.error.tutorialSaveFirst');
    if (await stat(destination).catch(() => null)) return { copied: false, destination, beside: await sampleIsBeside(folder, destination) };
    await cp(folder, destination, { recursive: true, errorOnExist: true, force: false, filter: (source) => basename(source) !== '__pycache__' });
    return { copied: true, destination, beside: true };
});
// Whether the Python that runs Python node programs (the one under Settings › Providers, or else the one found) imports the modules a
// tutorial needs (only those the shipped tutorials list), as an extension's window asks (launcherCheckPython).
ipcMain.handle('tutorialCheckPython', async (event, modules) => {
    requireProjectWindow(event, 'Only a project window can check Python for a tutorial.');
    const asked = [modules].flat().filter((module) => tutorialPythonModules.includes(module));
    if (!asked.length) throw new LocalizedError('main.error.notTutorialFile');
    const python = (await engineOptions(event)).providerToolchains?.python ?? {};
    await python.prepare?.();
    return checkPythonModules({ interpreter: python.interpreterPath || null, chosen: Boolean(python.chosen), source: python.source ?? null, modules: asked });
});
ipcMain.handle('projectLoadTutorialData', async (event, fileName) => {
    requireProjectWindow(event, 'Only a project window can read a tutorial\'s data.');
    if (!tutorialDataFiles.includes(fileName)) throw new LocalizedError('main.error.notTutorialFile');
    return readFile(join(examplesDir, fileName), 'utf8');
});

ipcMain.handle('projectOpenExampleGuide', async (event, id) => {
    requireProjectWindow(event, 'Only a project window can open example guides.');
    return openExampleGuide(getWindowFromEvent(event), id);
});

ipcMain.handle('projectOpenCausalInferenceInteractionHelp', (event) => {
    requireProjectWindow(event, 'Only a project window can open this help window.');
    return openCausalInferenceInteractionHelp(getWindowFromEvent(event));
});

const shapesDir = join(currentDir, '..', 'assets', 'shapes');
const userShapesDir = join(app.getPath('userData'), 'shapes');

// Mirrors discoverComponentLibrary's bundled-plus-writable-userData split: the bundled manifest
// is hand-curated (name/domain/tags), while every user upload gets a self-describing entry
// synthesized directly from its filename -- there's no separate manifest to keep in sync for
// something that's supposed to "just show up" the moment a file is saved into userShapesDir.
async function shapeLibraryManifest() {
    const bundled = (JSON.parse(await readFile(join(shapesDir, 'manifest.json'), 'utf8')).shapes)
        .map(normalizeShapeLibraryEntry);
    const uploadedEntries = await readdir(userShapesDir, { withFileTypes: true }).catch(() => []);
    const uploaded = uploadedEntries
        .filter((entry) => entry.isFile() && uploadedShapeFormat(entry.name))
        .map((entry) => uploadedShapeEntry(entry.name));
    return [...bundled, ...uploaded];
}

ipcMain.handle('shapeLibraryList', async () => shapeLibraryManifest());

ipcMain.handle('shapeLibrarySaveUpload', async (_event, { fileName, data }) => {
    await mkdir(userShapesDir, { recursive: true });
    const candidateName = uploadedShapeFileName(fileName, (name) => existsSync(join(userShapesDir, name)));
    await writeFile(join(userShapesDir, candidateName), Buffer.from(data));
    return { id: `userUploaded/${candidateName}` };
});

const componentLibraryRegistry = new Map();

const userComponentLibraryDirectory = () => join(app.getPath('userData'), 'componentLibrary');

// The user's own templates, each with the file it came from, so changing one rewrites that file and not a second one.
async function readUserTemplateFiles() {
    const directory = userComponentLibraryDirectory();
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    const found = [];
    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        try {
            found.push({ file: entry.name, template: validateComponentTemplate(JSON.parse(await readFile(join(directory, entry.name), 'utf8'))) });
        } catch {
            // Skipped, and reported by discoverComponentLibrary, which reads the same files.
        }
    }
    return found;
}

// Saving, changing and deleting the user's templates; the rules are in src/userLibraryStore.mjs, shared with the web edition.
const userComponentLibrary = createUserLibraryStore({
    readAll: async () => (await readUserTemplateFiles()).map(({ template }) => template),
    write: async (template) => {
        const existing = (await readUserTemplateFiles()).find((saved) => saved.template.id === template.id);
        await mkdir(userComponentLibraryDirectory(), { recursive: true });
        await atomicWriteFile(join(userComponentLibraryDirectory(), existing?.file ?? `${template.id}.json`), `${JSON.stringify(template, null, 2)}\n`);
    },
    remove: async (id) => {
        const existing = (await readUserTemplateFiles()).find((saved) => saved.template.id === id);
        if (existing) await unlink(join(userComponentLibraryDirectory(), existing.file));
    },
    otherTemplateIds: async () => {
        await discoverComponentLibrary();
        return [...componentLibraryRegistry.values()].filter((template) => template.source !== 'user').map((template) => template.id);
    }
});

// One discovery at a time, building a fresh list and putting it in place whole: two listings that overlapped (the library
// panel and a linked component's check, say) used to clear and refill the one registry together, so each reported every
// template the other had just added as a duplicate, and one could be handed a list half filled.
let componentLibraryDiscovery = null;
function discoverComponentLibrary() {
    componentLibraryDiscovery ??= discoverComponentLibraryNow().finally(() => { componentLibraryDiscovery = null; });
    return componentLibraryDiscovery;
}

async function discoverComponentLibraryNow() {
    const found = new Map();
    const componentLibraryRoots = [
        [join(currentDir, '..', 'assets', 'componentLibrary'), 'bundled'],
        [userComponentLibraryDirectory(), 'user']
    ];
    for (const [componentLibraryDirectory, source] of componentLibraryRoots) {
        const entries = await readdir(componentLibraryDirectory, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
            try {
                const template = validateComponentTemplate(JSON.parse(await readFile(join(componentLibraryDirectory, entry.name), 'utf8')));
                if (found.has(template.id)) throw new Error(`Duplicate template ID: ${template.id}.`);
                found.set(template.id, { ...template, source });
            } catch (error) {
                console.warn(`Skipping component template ${entry.name}: ${error.message}`);
            }
        }
    }
    const pluginRoot = join(app.getPath('userData'), 'packages', 'plugins');
    const pluginIds = await readdir(pluginRoot, { withFileTypes: true }).catch(() => []);
    const disabledKeys = await unavailablePackageKeys();
    for (const pluginIdEntry of pluginIds) {
        if (!pluginIdEntry.isDirectory()) continue;
        const pluginVersions = await readdir(join(pluginRoot, pluginIdEntry.name), { withFileTypes: true }).catch(() => []);
        for (const versionEntry of pluginVersions) {
            if (!versionEntry.isDirectory()) continue;
            const pluginDirectory = join(pluginRoot, pluginIdEntry.name, versionEntry.name);
            try {
                const manifest = JSON.parse(await readFile(join(pluginDirectory, 'plugin.json'), 'utf8'));
                // A disabled plugin has no other place to be filtered out (unlike add-ons, which
                // stay in addonRegistry so packageList can still show them with a toggle) --
                // componentLibraryRegistry IS the active-templates list consumed directly by the
                // Component Library panel, so this is where it must be skipped.
                if (disabledKeys.includes(packageKey('plugin', manifest.pluginId, manifest.version))) continue;
                for (const contribution of manifest.contributes ?? []) {
                    if (contribution.kind !== 'component') continue;
                    const template = validateComponentTemplate(JSON.parse(await readFile(join(pluginDirectory, contribution.entry), 'utf8')));
                    if (template.id !== contribution.componentId) throw new Error(`Component ID mismatch: ${contribution.componentId}.`);
                    if (found.has(template.id)) throw new Error(`Duplicate template ID: ${template.id}.`);
                    found.set(template.id, {
                        ...template,
                        source: 'plugin',
                        pluginId: manifest.pluginId,
                        pluginVersion: manifest.version
                    });
                }
            } catch (error) {
                console.warn(`Skipping plugin components from ${pluginIdEntry.name}/${versionEntry.name}: ${error.message}`);
            }
        }
    }
    componentLibraryRegistry.clear();
    found.forEach((template, id) => componentLibraryRegistry.set(id, template));
}

ipcMain.handle('componentLibraryList', async () => {
    await discoverComponentLibrary();
    return [...componentLibraryRegistry.values()];
});
ipcMain.handle('componentLibrarySaveUser', async (_event, template) => ({ ...await userComponentLibrary.save(template), source: 'user' }));
ipcMain.handle('componentLibraryUpdateUser', async (_event, { id, changes }) => ({ ...await userComponentLibrary.update(id, changes), source: 'user' }));
ipcMain.handle('componentLibraryMoveUserSection', async (_event, { from, to }) => userComponentLibrary.moveSection(from, to));
ipcMain.handle('componentLibraryRemoveUser', async (_event, id) => userComponentLibrary.remove(id));

ipcMain.handle('shapeLibraryLoad', async (_event, id) => {
    const shape = (await shapeLibraryManifest()).find((candidate) => candidate.id === id);
    if (!shape) throw new LocalizedError('main.error.shapeUnavailable');
    const baseDir = shape.source === 'user' ? userShapesDir : shapesDir;
    return { ...shape, data: await readFile(join(baseDir, shape.file)) };
});

ipcMain.handle('projectOpen', async (event) => {
    const targetWindow = getWindowFromEvent(event);
    const result = await dialog.showOpenDialog(targetWindow, {
        title: t('dialog.openProject'),
        properties: ['openFile'],
        filters: [
            { name: t('dialog.filter.projectOrSsp'), extensions: ['kjt', 'ssp', 'ssd'] },
            { name: t('dialog.filter.project'), extensions: ['kjt'] },
            { name: t('dialog.filter.ssp'), extensions: ['ssp', 'ssd'] }
        ]
    });
    if (result.canceled) return null;
    const [path] = result.filePaths;
    return openPayloadForPath(event, path);
});

// What a window opens for a file chosen or dropped: a project's payload, or for an SSP the systems it holds (sspOpenOffer, below).
async function openPayloadForPath(event, path) {
    if (isSspPath(path)) return sspOpenOffer(path);
    if (!path.toLowerCase().endsWith('.kjt')) throw new LocalizedError('main.error.onlyKjt');
    // The file chosen: the window says it is opening it should reading it take a while.
    event.sender.send('projectWork', { kind: 'opening', fileName: basename(path) });
    return readProjectFilePayload(path);
}

// A file dropped on the Welcome window, opened in its project window (projectOpenDropped): named there by a token, read here.
const pendingDroppedOpens = createTokenStore();
ipcMain.handle('projectOpenDropped', (event, { token } = {}) => {
    const path = pendingDroppedOpens.take(token);
    if (!path) throw new LocalizedError('ssp.open.gone');
    return openPayloadForPath(event, path);
});

ipcMain.handle('packageInstall', async (event) => {
    const targetWindow = getWindowFromEvent(event);
    const result = await dialog.showOpenDialog(targetWindow, {
        title: t('dialog.installPackage'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.filter.packages'), extensions: ['kja', 'kjp'] }]
    });
    if (result.canceled) return null;
    const [path] = result.filePaths;
    // FMUs are added to a model with Add › FMU… or a drop on the canvas, not installed here (the single FMU workflow): the window says
    // so, with a button that opens Add › FMU….
    if (path.toLowerCase().endsWith('.fmu')) return { fmu: true };
    return installPackageAtPath(targetWindow, path);
});

// A .kja or .kjp opened from outside (a double-click; src/fileTypes.mjs): offered in a project window by a token, and installed through
// the same review as Install package… (installPackageAtPath), never without the person's Install.
const pendingPackageInstalls = createTokenStore();
ipcMain.handle('packageInstallOffered', (event, { token } = {}) => {
    const path = typeof token === 'string' ? pendingPackageInstalls.take(token) : null;
    if (!path) throw new LocalizedError('ssp.open.gone');
    return installPackageAtPath(getWindowFromEvent(event), path);
});
// The window in front takes it once it has loaded (its Extensions dialog opens on it); with none, a new window asks for it as it starts.
// `packageType` ('addon' or 'plugin', by its extension) opens Extensions on that tab, so the list behind the review is the one it joins.
function offerPackageFromOutside(path) {
    const token = pendingPackageInstalls.put(path);
    const packageType = openedFileKind(path);
    const focused = BrowserWindow.getFocusedWindow();
    const window = (focused && projectWindows.has(focused) ? focused : null) ?? [...projectWindows].find((candidate) => !candidate.isDestroyed());
    if (window && !window.webContents.isLoading()) {
        bringToFront(window);
        window.webContents.send('packageInstallAsked', { token, packageType });
        return;
    }
    createProjectWindow(Promise.resolve({ installPackage: { token, packageType } }));
}

// The review and install of a package at `path` (Install package…, or one opened from outside): refused before the review if this
// Konjugate cannot run it, then installed only when the person presses Install.
async function installPackageAtPath(targetWindow, path) {
    const lowerPath = path.toLowerCase();
    const extension = lowerPath.endsWith('.kja') ? '.kja' : lowerPath.endsWith('.kjp') ? '.kjp' : null;
    if (!extension) throw new LocalizedError('main.error.installableFiles');
    const archive = await readFile(path);
    // Refused before the review dialog if this Konjugate cannot run it (needs a newer Konjugate, or a newer add-on/plugin API).
    const inspected = inspectPackageArchive(archive, { extension, appVersion: app.getVersion() });
    const isSuite = inspected.packageManifest.packageType === 'suite';
    // A suite's review names both halves, so its window does not hide that it also brings native code (launcherAddons.md, part 3).
    const permissions = isSuite
        ? [...new Set([...(inspected.contributionManifests.plugin.permissions ?? []), ...(inspected.contributionManifests.addon.permissions ?? [])])]
        : inspected.contributionManifest.permissions ?? [];
    const detail = [
        `${inspected.packageManifest.name} ${inspected.packageManifest.version}`,
        t('dialog.package.publisher', { packageId: inspected.packageManifest.packageId }),
        t('dialog.package.type', { type: inspected.packageManifest.packageType }),
        ...(isSuite ? [t('dialog.package.suiteHalves')] : []),
        permissions.length ? t('dialog.package.permissions', { permissions: permissions.join(listSeparator()) }) : t('dialog.package.noPermissions')
    ].join('\n');
    const confirmation = await dialog.showMessageBox(targetWindow, {
        type: 'question',
        buttons: [t('common.cancel'), t('dialog.install')],
        defaultId: 1,
        cancelId: 0,
        title: t('dialog.package.reviewTitle'),
        message: t('dialog.installNamed', { name: inspected.packageManifest.name }),
        detail
    });
    if (confirmation.response !== 1) return null;
    const installed = await installPackageArchive(archive, {
        extension,
        directory: join(app.getPath('userData'), 'packages'),
        appVersion: app.getVersion()
    });
    await discoverAddons();
    markPackageRestartPending();
    return {
        packageType: installed.packageManifest.packageType,
        packageId: installed.packageManifest.packageId,
        version: installed.packageManifest.version
    };
}

// An installed FMU's ports, for the node editor to wire it: { name, fmiVersion, inputs, outputs } (see
// describeInstalledFmuPorts), or { error } when it cannot be read.
ipcMain.handle('packageFmuPorts', async (_event, { guid, version }) => {
    try {
        return await describeInstalledFmuPorts(join(app.getPath('userData'), 'packages'), guid, version);
    } catch (error) {
        return { error: error.message };
    }
});

// A plugin node's ports for its settings (docs/proposals/solverPlugins.md, recommendation 3): the node's plugin reference resolved as a run
// resolves it (its files and folders found from the project's folder first), then described by the engine. { ok, inputs, outputs, problems }:
// a setting missing, a folder not found or a plugin not installed is a problem, in the words a run would use.
ipcMain.handle('pluginNodeDescribe', async (event, { implementation, nodeName }) => {
    const options = await engineOptions(event);
    let resolved;
    try {
        const model = { nodes: [{ id: 1, name: String(nodeName ?? ''), sourceTerms: [], implementation: { ...implementation, kind: 'plugin', bindings: [], outputs: [] } }], edges: [] };
        resolved = JSON.parse(await resolveInstalledPlugins(model, options)).nodes[0].implementation;
    } catch (error) {
        return { available: true, ok: false, inputs: [], outputs: [], problems: [{ message: error.message, line: null }] };
    }
    return describeNodeProgramWithEngine({ kind: resolved.kind, sourcePath: resolved.source, settings: resolved.settings ?? {}, textSettings: resolved.textSettings ?? [] }, options);
});

// A file or folder for a plugin node's setting, linked as a project's documents are: its absolute path, and the path from the project's
// folder when the project is saved. null when the person cancels.
ipcMain.handle('pluginNodeChoosePath', async (event, { kind, label }) => {
    const folder = kind === 'folder';
    const result = await dialog.showOpenDialog(getWindowFromEvent(event), {
        title: t(folder ? 'dialog.pluginSetting.chooseFolder' : 'dialog.pluginSetting.chooseFile', { setting: String(label ?? '') }),
        properties: [folder ? 'openDirectory' : 'openFile']
    });
    if (result.canceled || !result.filePaths?.[0]) return null;
    const window = BrowserWindow.fromWebContents(event.sender);
    return documentLink(result.filePaths[0], window ? projectWindowState.get(window)?.currentProjectPath ?? null : null);
});

// ---- Building an FMU from its sources on this computer (docs/proposals/sourceFmuImport.md, stage 3) -----------------------------
// The confirmation says what will run and asks once per FMU archive (decision 3); Details lists the files, the definitions and what is
// and is not guaranteed. Progress goes to the window that asked, as fmuBuildProgress; packageCancelFmuBuild stops its build.
const fmuBuildControllers = new Map();

async function confirmFmuBuild(window, summary) {
    const files = summary.language === 'C and C++'
        ? t('dialog.fmuBuild.sourceFiles', { count: summary.sourceFileCount })
        : t('dialog.fmuBuild.languageFiles', { count: summary.sourceFileCount, language: summary.language });
    const detail = [
        summary.hasOwnBinary
            ? t('dialog.fmuBuild.hasOwnBinary', { files, compiler: summary.banner })
            : t('dialog.fmuBuild.noBinary', { tuple: summary.tuple, files, compiler: summary.banner }),
        t('dialog.fmuBuild.trust'),
        ...summary.notes
    ].join('\n\n');
    for (;;) {
        const answer = await dialog.showMessageBox(window, {
            type: 'warning', buttons: [t('dialog.fmuBuild.build'), t('common.cancel'), t('dialog.fmuBuild.details')], defaultId: 0, cancelId: 1, noLink: true,
            title: t('dialog.fmuBuild.title'), message: t('dialog.fmuBuild.message', { name: summary.name }), detail
        });
        if (answer.response !== 2) return answer.response === 0;
        const shown = summary.files.length > 40 ? [...summary.files.slice(0, 40), t('dialog.fmuBuild.moreFiles', { count: summary.files.length - 40 })] : summary.files;
        await dialog.showMessageBox(window, {
            type: 'info', buttons: [t('common.back')], defaultId: 0, cancelId: 0, title: t('dialog.fmuBuild.detailsTitle'),
            message: t('dialog.fmuBuild.building', { name: summary.name, identifier: summary.modelIdentifier, fmiVersion: summary.fmiVersion }),
            detail: [
                t('dialog.fmuBuild.compiler', { banner: summary.banner, compiler: summary.compiler }),
                [
                    t(summary.from === 'buildDescription' ? 'dialog.fmuBuild.fromBuildDescription' : 'dialog.fmuBuild.fromSourceFiles'),
                    summary.exporter ? t('dialog.fmuBuild.exportedBy', { name: summary.exporter.name, version: summary.exporter.version }) : '',
                    summary.recipe ? t('dialog.fmuBuild.withRecipe', { recipe: summary.recipe }) : ''
                ].join('') + '.',
                summary.definitions.length ? t('dialog.fmuBuild.definitions', { definitions: summary.definitions.join(listSeparator()) }) : t('dialog.fmuBuild.noDefinitions'),
                t('dialog.fmuBuild.files', { files: shown.join(listSeparator()) }),
                t('dialog.fmuBuild.guaranteed'),
                t('dialog.fmuBuild.notGuaranteed')
            ].join('\n\n')
        });
    }
}

async function buildFmuHere(event, { guid, version, force = false, prefer = false, fmuInterface = null }) {
    const window = getWindowFromEvent(event);
    const engineOptions = { applicationPath: app.getAppPath(), resourcesPath: process.resourcesPath, packaged: app.isPackaged };
    const engine = await resolveEnginePath(engineOptions);
    if (!engine) return { status: 'refused', message: t('main.fmu.noEngine') };
    const chosen = await resolveCppCompiler();
    const compiler = await findCCompiler({ cxxOverride: chosen.source === 'settings' || chosen.source === 'konjugate' ? chosen.compiler : null });
    const controller = new AbortController();
    fmuBuildControllers.get(event.sender.id)?.abort();
    fmuBuildControllers.set(event.sender.id, controller);
    try {
        return await buildInstalledFmu({
            fmuDirectory: join(app.getPath('userData'), 'packages'), guid, version, engine, sdkPath: cppProviderSdkPath(engineOptions), compiler, force, prefer,
            fmuInterface: fmuInterface === 'modelExchange' || fmuInterface === 'coSimulation' ? fmuInterface : null,
            confirm: (summary) => confirmFmuBuild(window, summary),
            onProgress: (progress) => { if (!event.sender.isDestroyed()) event.sender.send('fmuBuildProgress', { guid, version, ...progress }); },
            signal: controller.signal
        });
    } catch (error) {
        return { status: 'failed', message: error.message };
    } finally {
        if (fmuBuildControllers.get(event.sender.id) === controller) fmuBuildControllers.delete(event.sender.id);
    }
}

ipcMain.handle('packageBuildFmu', (event, { guid, version, force = false, prefer = false, fmuInterface = null }) => buildFmuHere(event, { guid, version, force: Boolean(force), prefer: Boolean(prefer), fmuInterface }));
// Stage 5: a build run in place of the FMU's own binary goes back to that binary; the FMU saved as a new .fmu with this computer's build
// among its binaries, where the person chooses; and the builds kept, said and cleared from Settings.
ipcMain.handle('packageUseOwnFmuBinary', async (_event, { archiveSha256 }) => setBuildPreferred(join(app.getPath('userData'), 'packages'), String(archiveSha256 ?? ''), false));
ipcMain.handle('packageSaveFmuWithBinary', async (event, { guid, version }) => {
    const saved = await fmuWithThisComputersBinary(join(app.getPath('userData'), 'packages'), guid, version);
    if (!saved) return { error: t('main.error.noLocalBuild') };
    const result = await dialog.showSaveDialog(getWindowFromEvent(event), {
        title: t('dialog.saveFmuWithBinary'), defaultPath: saved.fileName, filters: [{ name: 'FMU', extensions: ['fmu'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const path = result.filePath.toLowerCase().endsWith('.fmu') ? result.filePath : `${result.filePath}.fmu`;
    await writeFile(path, saved.buffer);
    return { path, fileName: basename(path), directory: saved.directory };
});
ipcMain.handle('packageFmuBuildsKept', () => buildsKept(join(app.getPath('userData'), 'packages')));
ipcMain.handle('packageClearFmuBuilds', async () => {
    await removeBuilds(join(app.getPath('userData'), 'packages'), null);
    return buildsKept(join(app.getPath('userData'), 'packages'));
});
ipcMain.handle('packageCancelFmuBuild', (event) => { fmuBuildControllers.get(event.sender.id)?.abort(); return true; });
ipcMain.handle('packageFmuBuildLog', (_event, { archiveSha256 }) => buildLog(join(app.getPath('userData'), 'packages'), String(archiveSha256 ?? '')));

// Add › FMU… and an FMU dropped on the canvas (docs/proposals/fmuImportWorkflow.md, stage 4): the .fmu at `path`, or one the person
// picks, made ready to be a node. One whose binaries cannot run on this computer is refused in words before anything is installed;
// one already in the library (the same guid, which for Konjugate's own exports is a hash of the model) is used as it is; any other is
// installed. Returns { guid, version, name, reused }, null when the person cancels, or { error } in words.
ipcMain.handle('packageAddFmu', async (event, { path = null } = {}) => {
    let chosenPath = path;
    if (!chosenPath) {
        const result = await dialog.showOpenDialog(getWindowFromEvent(event), {
            title: t('dialog.addFmu'), properties: ['openFile'], filters: [{ name: 'FMU', extensions: ['fmu'] }]
        });
        if (result.canceled || !result.filePaths.length) return null;
        [chosenPath] = result.filePaths;
    }
    if (!chosenPath.toLowerCase().endsWith('.fmu')) return { error: t('main.error.notAnFmu', { name: basename(chosenPath) }) };
    try {
        return await prepareFmuArchive(event, await readFile(chosenPath), basename(chosenPath));
    } catch (error) {
        return { error: t('fmuPackage.couldNotBeAdded', { file: basename(chosenPath), reason: localizedMessage(error) }) };
    }
});

// An FMU archive made ready to be a node, for Add › FMU…, a drop, and each FMU of an SSP opened (below): refused in words when its
// binaries cannot run here and it cannot be built; built here from its sources once the person says so; used from the library when
// it is this very archive, else installed. Returns { guid, version, name, reused, besideVersion, builtFromSources }, null when the
// person declines or cancels a build, or { error, refusal, buildLog?, name } (refusal: cannotRun, needsTool or buildFailed). Throws
// when the archive cannot be read.
async function prepareFmuArchive(event, archive, sourceFileName) {
    const inspected = inspectFmuArchive(archive);
    const name = inspected.description.modelName;
    const chosen = await chooseFmuBinary(inspected.description, async (entry) => inspected.files[entry] ?? null);
    // With no binary for this computer, one that carries its sources is built here, once the person says so
    // (docs/proposals/sourceFmuImport.md, stage 3); one that cannot be built says why.
    const fromSources = Boolean(chosen.error && inspected.build && !inspected.build.problems.length);
    if (chosen.error && !fromSources) {
        return {
            refusal: 'cannotRun', name,
            error: inspected.build ? t('fmiBinary.install.cannotRunOrBuild', { name, problem: chosen.problem, buildProblem: inspected.build.problems[0] })
                : t('fmiBinary.install.cannotRun', { name, problem: chosen.problem })
        };
    }
    // The interface its node runs by default: Co-Simulation when it offers it, else Model Exchange (docs/proposals/modelExchange.md).
    if ((inspected.description.coSimulation ?? inspected.description.modelExchange)?.needsExecutionTool) return { refusal: 'needsTool', name, error: t('fmiBinary.install.needsTool', { name }) };
    const directory = join(app.getPath('userData'), 'packages');
    // The library's copy only when it is this very archive: a different build that kept its ID goes beside it (FMI review #1).
    const installed = await installOrReuseFmu(directory, archive, { sourceFileName });
    if (fromSources) {
        const outcome = await buildFmuHere(event, { guid: installed.guid, version: installed.version });
        if (outcome.status === 'declined' || outcome.status === 'cancelled') return null;
        if (outcome.status !== 'built' && outcome.status !== 'cached') return { refusal: 'buildFailed', error: outcome.message, buildLog: outcome.log ?? null, name };
    }
    return { guid: installed.guid, version: installed.version, name: installed.displayName, reused: installed.reused, besideVersion: installed.besideVersion, builtFromSources: fromSources };
}

// ---- SSP: a system of FMUs opened as a project (docs/proposals/ssp.md, stage 1) -------------------------------------------------
// File › Open…, the Welcome window's Open and a drop on it take an .ssp, or a bare .ssd with its files beside it. Opening one first
// says which systems it holds (sspOpenOffer: SystemStructure.ssd and any variants), the window asks which when there is more than
// one, and projectImportSsp brings the chosen one in: each FMU made ready as Add › FMU… makes it (prepareFmuArchive), then the
// project document and the report of what was not brought in (src/sspImport.mjs). A window names the file by a token it was given,
// never by a path of its own choosing.
const pendingSspOpens = createTokenStore();
const isSspPath = (path) => /\.(ssp|ssd)$/i.test(path);

async function sspOpenOffer(path) {
    const pkg = await sspPackageAtPath(path);
    const variants = pkg.ssds.map((ssdName) => {
        try {
            return { ssdName, name: readPackageSsd(pkg, ssdName).name };
        } catch (error) {
            return { ssdName, name: ssdName, error: localizedMessage(error) };
        }
    });
    // Each SSD that cannot be read says why; with none to open, the file is refused with the first reason.
    if (!variants.some((variant) => !variant.error)) throw new LocalizedError('ssp.open.unreadable', { file: basename(path), reason: variants[0]?.error ?? '' });
    const token = pendingSspOpens.put(path);
    // The Konjugate project the package includes (Include the Konjugate project, docs/proposals/ssp.md stage 5), which the window offers to
    // open instead of the FMUs: what it needs that this version lacks, and what of the system another tool changed since the export.
    const included = readIncludedProject(pkg);
    return {
        ssp: {
            token, fileName: basename(path), variants,
            ...(included ? {
                included: {
                    fileName: included.fileName, konjugateVersion: included.konjugateVersion, encrypted: included.encrypted,
                    unknownRequirement: included.unknownRequirement, newerRecord: included.newerRecord, changed: included.changed
                }
            } : {})
        }
    };
}

// The project an SSP includes, opened instead of its FMUs (the window's "Open the project"): the token of the file's offer is taken as
// importing it would take it. The project comes as a file read from disk does, but unsaved (Save asks where), with the FMUs its nodes
// name installed from the package's resources/; an encrypted one is asked its password first (projectUnlockIncludedProject).
const pendingIncludedProjects = createTokenStore();
async function includedProjectPayload(pkg, included, { password = null } = {}) {
    const bytes = included.bytes();
    const peek = await decodeProjectBundle(bytes, { password });
    const content = peek.form === 3 ? peek.document : peek.content;
    const extraAttachments = packageFmuAttachments(pkg, content);
    return { path: null, fileName: included.fileName, unsaved: true, encrypted: included.encrypted, ...await decodeProjectForRenderer(bytes, { password, extraAttachments }) };
}
ipcMain.handle('projectOpenIncludedProject', async (event, { token } = {}) => {
    if (typeof token !== 'string') throw new LocalizedError('ssp.open.gone');
    const path = pendingSspOpens.take(token);
    if (!path) throw new LocalizedError('ssp.open.gone');
    const pkg = await sspPackageAtPath(path);
    const included = readIncludedProject(pkg);
    if (!included) throw new LocalizedError('ssp.included.gone', { file: basename(path) });
    if (included.unknownRequirement !== null) throw new LocalizedError('ssp.included.newer', { file: basename(path), feature: included.unknownRequirement });
    if (included.newerRecord) throw new LocalizedError('ssp.included.newerForm', { file: basename(path) });
    event.sender.send('projectWork', { kind: 'opening', fileName: included.fileName });
    if (inspectProjectFile(included.bytes()).encrypted) {
        const includedToken = pendingIncludedProjects.put({ pkg, included });
        return { includedToken, path: null, fileName: included.fileName, encrypted: true, requiresPassword: true, unsaved: true };
    }
    return includedProjectPayload(pkg, included);
});
// The password of an included project that has one: a wrong one throws, and the window asks again with the same token.
ipcMain.handle('projectUnlockIncludedProject', async (_event, { token, password } = {}) => {
    if (typeof token !== 'string' || typeof password !== 'string') throw new LocalizedError('ssp.open.gone');
    const pending = pendingIncludedProjects.peek(token);
    if (!pending) throw new LocalizedError('ssp.open.gone');
    const payload = await includedProjectPayload(pending.pkg, pending.included, { password });
    pendingIncludedProjects.take(token);
    return payload;
});

// Add › SSP… (docs/proposals/ssp.md, stage 2): always opens a main-process file dialog (never takes a path from the renderer),
// offers the systems the file holds with a token in pendingSspOpens, and the renderer then calls projectImportSsp with that token.
ipcMain.handle('packageOfferSsp', async (event) => {
    const result = await dialog.showOpenDialog(getWindowFromEvent(event), {
        title: t('dialog.addSsp'), properties: ['openFile'], filters: [{ name: 'SSP', extensions: ['ssp', 'ssd'] }]
    });
    if (result.canceled || !result.filePaths.length) return null;
    const [chosenPath] = result.filePaths;
    if (!isSspPath(chosenPath)) return { error: t('main.error.notAnSsp', { name: basename(chosenPath) }) };
    try {
        return await sspOpenOffer(chosenPath);
    } catch (error) {
        return { error: t('ssp.add.couldNotBeAdded', { file: basename(chosenPath), reason: localizedMessage(error) }) };
    }
});

// A drop of an .ssp/.ssd on the canvas: preload derives `path` solely via webUtils.getPathForFile(droppedFile) (never a string from
// page JS), matching welcomeOpenDropped; main validates it and mints a token in pendingSspOpens.
const pendingDroppedSspOffers = createTokenStore();
ipcMain.handle('packageOfferDroppedSsp', async (_event, { path } = {}) => {
    if (typeof path !== 'string' || !path || !isSspPath(path)) {
        return { error: t('main.error.notAnSsp', { name: typeof path === 'string' ? basename(path) : '' }) };
    }
    try {
        return await sspOpenOffer(path);
    } catch (error) {
        return { error: t('ssp.add.couldNotBeAdded', { file: basename(path), reason: localizedMessage(error) }) };
    }
});

ipcMain.handle('packageOfferSspToken', async (_event, { token } = {}) => {
    if (typeof token !== 'string') return { error: t('ssp.open.gone') };
    const path = pendingDroppedSspOffers.take(token);
    if (!path) return { error: t('ssp.open.gone') };
    try {
        return await sspOpenOffer(path);
    } catch (error) {
        return { error: t('ssp.add.couldNotBeAdded', { file: basename(path), reason: localizedMessage(error) }) };
    }
});

if (process.argv.includes('--interaction-test')) {
    app.on('interaction-ssp-drop', (win, path, clientX, clientY) => {
        if (!win || win.isDestroyed() || typeof path !== 'string' || !isSspPath(path)) return;
        const token = pendingDroppedSspOffers.put(path);
        win.webContents.send('sspDropAsked', { token, clientX, clientY });
    });
}

ipcMain.handle('projectImportSsp', async (event, { token, ssdName } = {}) => {
    if (typeof token !== 'string' || typeof ssdName !== 'string') throw new LocalizedError('ssp.open.gone');
    const path = pendingSspOpens.take(token);
    if (!path) throw new LocalizedError('ssp.open.gone');
    event.sender.send('projectWork', { kind: 'opening', fileName: basename(path) });
    const pkg = await sspPackageAtPath(path);
    if (!pkg.ssds.includes(ssdName)) throw new LocalizedError('ssp.open.noVariant', { name: String(ssdName ?? '') });
    let declined = false;
    const imported = await importSspSystem(pkg, {
        ssdName,
        prepareFmu: async (bytes, { path: fmuPath }) => {
            try {
                // Made ready as Add › FMU… makes it, one offering only Model Exchange included: its node is integrated by Konjugate
                // (docs/proposals/modelExchange.md, stage 3).
                const prepared = await prepareFmuArchive(event, bytes, basename(fmuPath));
                if (!prepared) { declined = true; return { refused: { reason: 'buildDeclined', detail: '' } }; } // i18n-ignore: a reason code the report says in words (ssp.report.reason.*)
                if (prepared.error) return { refused: { reason: prepared.refusal ?? 'cannotRun', detail: prepared.error } }; // i18n-ignore: a reason code the report says in words (ssp.report.reason.*)
                return { guid: prepared.guid, version: prepared.version, ports: await describeInstalledFmuPorts(join(app.getPath('userData'), 'packages'), prepared.guid, prepared.version) };
            } catch (error) {
                return { refused: { reason: 'unreadable', detail: localizedMessage(error) } }; // i18n-ignore: a reason code the report says in words (ssp.report.reason.*)
            }
        }
    });
    return { ...imported, fileName: basename(path), sourceSha256: pkg.sha256 ?? null, declined };
});

ipcMain.handle('packageList', async () => {
    await discoverAddons();
    const disabledKeys = await extensionStateStore.list();
    const packagedAddonRoot = join(app.getPath('userData'), 'packages', 'addons');
    const bundled = [...addonRegistry.values()]
        .filter(({ addonDirectory }) => !addonDirectory.startsWith(`${packagedAddonRoot}${sep}`))
        .map(({ manifest }) => ({
            packageType: 'addon', packageId: manifest.addonId, name: manifest.name, version: manifest.version,
            source: 'bundled', permissions: manifest.permissions ?? [], manifest, installPath: null,
            enabled: !disabledKeys.includes(packageKey('addon', manifest.addonId, manifest.version))
        }));
    const incompatible = await incompatiblePackages();
    const installed = (await listInstalledPackages(join(app.getPath('userData'), 'packages'))).map((entry) => {
        const key = packageKey(entry.packageType, entry.packageId, entry.version);
        const verdict = incompatible.get(key);
        // An incompatible package is never loaded, so it is never enabled whatever its toggle says.
        return {
            ...entry, enabled: !verdict && !disabledKeys.includes(key),
            ...(verdict ? { incompatible: { required: verdict.required, running: verdict.running } } : {})
        };
    });
    // Always enabled: an FMU is switched off by switching its node off, whatever an older settings file says.
    const fmus = (await listInstalledFmus(join(app.getPath('userData'), 'packages'))).map((entry) => ({ ...entry, enabled: true }));
    return [...bundled, ...installed, ...fmus];
});

ipcMain.handle('packageUninstall', async (_event, { packageType, packageId, version }) => {
    if (packageType === 'fmu') {
        await uninstallFmu({ directory: join(app.getPath('userData'), 'packages'), guid: packageId, version });
        return { packageType, packageId, version };
    }
    await uninstallPackage({ directory: join(app.getPath('userData'), 'packages'), packageType, packageId, version });
    // An add-on's cache goes with its last installed version (a reinstall or an update keeps it); a suite's add-on half's with the suite.
    if ((packageType === 'addon' || packageType === 'suite') && !(await listInstalledPackages(join(app.getPath('userData'), 'packages'))).some((entry) => entry.packageType === 'addon' && entry.packageId === packageId)) {
        await rm(addonCacheDirectory(app.getPath('userData'), packageId), { recursive: true, force: true }).catch(() => {});
        await addonSettings().remove(packageId).catch(() => {});
    }
    await discoverAddons();
    await discoverComponentLibrary();
    markPackageRestartPending();
    return { packageType, packageId, version };
});

// Settings › Providers › FMUs in your library (the single FMU workflow, stage 4). Each project window is asked which FMUs its model uses;
// one that does not answer in five seconds counts as possibly using any, so nothing can be removed while it is silent.
const fmuUsageRequests = new Map();
let fmuUsageRequestCount = 0;
function openModelsFmuUsage() {
    return Promise.all([...projectWindows].filter((window) => !window.isDestroyed()).map((window) => new Promise((resolve) => {
        const id = ++fmuUsageRequestCount;
        const timer = setTimeout(() => { fmuUsageRequests.delete(id); resolve(null); }, 5000);
        fmuUsageRequests.set(id, { resolve, timer, owner: window.webContents.id });
        window.webContents.send('fmuUsageRequest', id);
    })));
}
ipcMain.on('fmuUsageReply', (event, id, usage) => {
    const request = fmuUsageRequests.get(id);
    if (!request || request.owner !== event.sender.id) return;
    fmuUsageRequests.delete(id);
    clearTimeout(request.timer);
    // `history`: FMUs only its Undo or Redo can bring back (src/fmuLibrary.mjs fmuUsage).
    request.resolve(usage && typeof usage.project === 'string' && Array.isArray(usage.fmus)
        ? { ...usage, history: Array.isArray(usage.history) ? usage.history : [] }
        : null);
});
const fmuLibrary = async () => fmuLibraryRows(await listInstalledFmus(join(app.getPath('userData'), 'packages')), await openModelsFmuUsage());
ipcMain.handle('packageFmuLibrary', () => fmuLibrary());
// Removed only when, asked again now, no open model uses it; its builds from sources go with it (uninstallFmu).
ipcMain.handle('packageRemoveFmu', async (_event, { guid, version }) => {
    const row = (await fmuLibrary()).find((candidate) => candidate.guid === guid && candidate.version === version);
    if (!row) throw new LocalizedError('main.error.fmuNotInLibrary');
    if (!row.removable) {
        throw new Error(fmuRemovalRefusal(row));
    }
    await uninstallFmu({ directory: join(app.getPath('userData'), 'packages'), guid, version });
    return fmuLibrary();
});

ipcMain.handle('packageSetEnabled', async (_event, { packageType, packageId, version, enabled }) => {
    if (packageType === 'fmu') throw new LocalizedError('main.error.fmuNotSwitchedOff');
    // A suite's one switch is its halves' too: the plugin resolver and the add-on host each read their own half's key.
    for (const type of packageType === 'suite' ? ['suite', 'plugin', 'addon'] : [packageType]) {
        await extensionStateStore.setEnabled(packageKey(type, packageId, version), enabled);
    }
    await discoverAddons();
    await discoverComponentLibrary();
    return { packageType, packageId, version, enabled };
});

// Pull-based initial state (mirrors diagnosticsList/onIssue's split) for a window opened after the
// flag was already set elsewhere; packageRestartPendingChanged above is the live-update push.
ipcMain.handle('packageRestartPending', () => packageRestartPending);

ipcMain.handle('applicationRestart', () => {
    app.relaunch();
    app.exit(0);
});

// A registry entry's own project/commercial-license/contact links (see docs/extensionsExplorer.md) point
// at whatever a third-party publisher declared -- they will not match allowedExternalLinkPrefixes
// above (that allowlist is for Konjugate's own trusted domains only), and loosening it to cover an
// open, permissionless registry would defeat its purpose. Instead: any https:// URL is allowed, but
// only after the person confirms leaving Konjugate for a destination the registry entry chose, not
// this app -- the same pattern VS Code uses for an extension's own links (see The Extensions Explorer's
// design principles for why that precedent already grounds this feature).
ipcMain.handle('packageOpenRegistryLink', async (event, url) => {
    if (typeof url !== 'string' || !url.startsWith('https://')) return false;
    const confirmation = await dialog.showMessageBox(getWindowFromEvent(event), {
        type: 'question',
        buttons: [t('common.cancel'), t('dialog.open')],
        defaultId: 1,
        cancelId: 0,
        title: t('dialog.externalLink.title'),
        message: t('dialog.externalLink.message'),
        detail: `${url}\n\n${t('dialog.externalLink.detail')}`
    });
    if (confirmation.response !== 1) return false;
    shell.openExternal(url);
    return true;
});

// The Explorer's "Discover" side (see docs/extensionsExplorer.md). A local cache means the Explorer
// still shows a (stale-but-present) list offline or if GitHub's API is briefly unreachable, rather
// than an empty/broken screen -- the renderer is told stale:true so it can say so.
const registryCachePath = () => join(app.getPath('userData'), 'registryCache.json');
const bundledRegistryDir = join(currentDir, '..', 'registry');
async function loadBundledRegistry() {
    try {
        return await loadNamespaceRegistry(bundledRegistryDir);
    } catch {
        return { prefixes: {} };
    }
}

// Shared by the packageDiscoverRegistry IPC handler (below) and the Welcome window's recommended-
// add-ons check -- both need "live registry, falling back to the last successful fetch, falling
// back to what's bundled with this install" and shouldn't have two copies of that fallback chain.
async function discoverableRegistry() {
    const bundled = await loadBundledRegistry();
    try {
        const remote = await fetchRemoteRegistry();
        const registry = {
            prefixes: { ...bundled.prefixes, ...(remote.prefixes ?? {}) }
        };
        const temporaryPath = `${registryCachePath()}.${randomUUID()}.tmp`;
        await writeFile(temporaryPath, JSON.stringify(registry));
        await rename(temporaryPath, registryCachePath());
        return { registry, stale: false };
    } catch (error) {
        try {
            const cached = JSON.parse(await readFile(registryCachePath(), 'utf8'));
            const registry = {
                prefixes: { ...bundled.prefixes, ...(cached.prefixes ?? {}) }
            };
            return { registry, stale: true, staleReason: error.message };
        } catch {
            if (Object.keys(bundled.prefixes).length > 0) {
                return { registry: bundled, stale: true, staleReason: error.message };
            }
            throw error;
        }
    }
}

ipcMain.handle('packageDiscoverRegistry', () => discoverableRegistry());

// An entry's optional image (see docs/registry.md), handed to the renderer as a data: URL: its
// Content-Security-Policy only allows img-src 'self' data:, and keeping it that way means no remote
// host can ever be loaded into the project window directly. The renderer passes only a prefix; the
// image path is looked up in this process's own cached/bundled registry, so the renderer can't make
// this read an arbitrary file or URL.
//
// Images ship in registry/images/ alongside the bundled entries, so anything this release knows
// about is read straight from disk -- offline, and with no request at all. Only an entry published
// after this release (or one whose image was renamed since) is downloaded, then kept on disk for a
// day, and past that still used while offline.
const registryImageCacheDirectory = () => join(app.getPath('userData'), 'registryImages');
const registryImageMaxAgeMs = 24 * 60 * 60 * 1000;
const registryImageExtensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const toImageDataUrl = (mimeType, bytes) => `data:${mimeType};base64,${Buffer.from(bytes).toString('base64')}`;
async function knownRegistryEntry(prefix) {
    try {
        const cached = JSON.parse(await readFile(registryCachePath(), 'utf8'));
        if (Object.hasOwn(cached.prefixes ?? {}, prefix)) return cached.prefixes[prefix];
    } catch {
        // No cache yet -- fall through to the bundled copy.
    }
    const bundled = await loadBundledRegistry();
    return Object.hasOwn(bundled.prefixes, prefix) ? bundled.prefixes[prefix] : null;
}
async function bundledRegistryImage(entry) {
    try {
        const bytes = await readFile(join(bundledRegistryDir, entry.image));
        return toImageDataUrl(identifyRegistryImage(bytes, entry.image), bytes);
    } catch {
        return null;
    }
}
// Reads a registry picture through the on-disk cache: a file younger than a day is used as is, an
// older (or missing) one is downloaded again, and if that fails the stale copy is still better than
// nothing. baseName names the cache file (without its extension); fetchPicture returns
// { mimeType, bytes }, already checked. Shared by entry images and screenshots.
async function cachedRegistryImage(baseName, fetchPicture, description) {
    const directory = registryImageCacheDirectory();
    const cachedName = (await readdir(directory).catch(() => [])).find((name) => name.startsWith(`${baseName}.`));
    const readCached = async () => {
        const bytes = await readFile(join(directory, cachedName));
        return toImageDataUrl(identifyRegistryImage(bytes, cachedName), bytes);
    };
    if (cachedName && Date.now() - (await stat(join(directory, cachedName))).mtimeMs < registryImageMaxAgeMs) return readCached();
    try {
        const { mimeType, bytes } = await fetchPicture();
        await mkdir(directory, { recursive: true });
        const name = `${baseName}.${registryImageExtensions[mimeType]}`;
        const temporaryPath = join(directory, `${name}.${randomUUID()}.tmp`);
        await writeFile(temporaryPath, bytes);
        await rename(temporaryPath, join(directory, name));
        if (cachedName && cachedName !== name) await unlink(join(directory, cachedName)).catch(() => {});
        return toImageDataUrl(mimeType, bytes);
    } catch (error) {
        console.warn(`Could not fetch the registry ${description}:`, error.message);
        return cachedName ? readCached().catch(() => null) : null;
    }
}
const registryImageCacheName = (prefix, url) => `${prefix}-${createHash('sha256').update(url).digest('hex').slice(0, 16)}`;
ipcMain.handle('packageRegistryImage', async (_event, prefix) => {
    if (typeof prefix !== 'string') return null;
    const entry = await knownRegistryEntry(prefix);
    const url = entry && registryImageUrl(entry);
    if (!url) return null;
    const bundled = await bundledRegistryImage(entry);
    if (bundled) return bundled;
    // Named after the URL as well as the prefix, so pointing image at a different file is never
    // answered from the previous file's cache.
    return cachedRegistryImage(registryImageCacheName(prefix, url), () => fetchRegistryImage(entry), `image for ${prefix}`); // i18n-ignore: names the image in a console warning
});

// An entry's screenshots, unlike its image, are not bundled with the app: they only matter next to
// an Install button, which needs the network anyway, so they are downloaded when the detail pane is
// opened and cached the same way. The renderer only ever names an entry and a position -- the URL
// comes from the entry the main process itself already knows.
ipcMain.handle('packageRegistryScreenshot', async (_event, request) => {
    const prefix = request?.prefix;
    const index = request?.index;
    if (typeof prefix !== 'string' || !Number.isInteger(index)) return null;
    const entry = await knownRegistryEntry(prefix);
    const url = entry && registryScreenshotUrl(entry, index);
    if (!url) return null;
    return cachedRegistryImage(`${registryImageCacheName(prefix, url)}-s${index}`, () => fetchRegistryScreenshot(entry, index), `screenshot ${index} for ${prefix}`); // i18n-ignore: names the image in a console warning
});

// A registry entry's video is only a link, opened in the person's own browser -- nothing is
// fetched or embedded by the app. Re-checked here against the entry the main process knows (the
// renderer sends only a position), and against the same YouTube-only pattern the registry's own
// validation applies, in case the cached copy of the registry predates a rule or was edited.
ipcMain.handle('packageOpenRegistryVideo', async (_event, request) => {
    const prefix = request?.prefix;
    const index = request?.index;
    if (typeof prefix !== 'string' || !Number.isInteger(index)) return false;
    const url = (await knownRegistryEntry(prefix))?.videos?.[index]?.url;
    if (typeof url !== 'string' || !registryVideoUrlPattern.test(url)) return false;
    shell.openExternal(url);
    return true;
});

// entry comes from whatever packageDiscoverRegistry last returned to this renderer -- not
// re-fetched here, so what gets installed is exactly what the user saw when they clicked Install,
// and installing doesn't cost a second round trip to GitHub for data already in hand. One click
// installs every package a bundle entry lists (see the Multi-package bundles section of
// docs/extensionsExplorer.md); nothing here shows a confirmation dialog first the way manual
// packageInstall does -- the Explorer's own detail pane, showing what it does before the click, is
// that review, matching how a marketplace install normally works.
//
// namespaces for verifyPackageArchive, though, is NOT taken from the renderer -- verification only
// means something if the public keys it checks against come from a source the renderer can't
// control, so this always re-derives them from the main process's own bundled/cached registry
// copies, spread last so they win over anything the renderer passed. The renderer's namespaces is
// kept only as a last-resort fallback for a prefix neither trusted source knows about yet (e.g. a
// registry that was never successfully fetched even once) -- rare enough that just-fetched-and-not-
// yet-cached is not worth special-casing, since packageDiscoverRegistry writes its cache immediately
// after every successful fetch, before the renderer could have shown an Install button at all.
// Shared with welcomeInstallRecommendedAddons below, which needs the identical trust derivation.
async function trustedRegistryNamespaces(rendererNamespaces) {
    try {
        const cached = JSON.parse(await readFile(registryCachePath(), 'utf8'));
        const bundled = await loadBundledRegistry();
        return { prefixes: { ...(rendererNamespaces?.prefixes ?? {}), ...bundled.prefixes, ...(cached.prefixes ?? {}) } };
    } catch {
        return rendererNamespaces;
    }
}

// `release` (optional) names one release tag to install instead of the newest compatible one, for rolling back.
ipcMain.handle('packageInstallFromRegistry', async (_event, { entry, namespaces, release = null }) => {
    const results = await installFromRegistryEntry(entry, {
        namespaces: await trustedRegistryNamespaces(namespaces),
        directory: join(app.getPath('userData'), 'packages'),
        overwrite: true,
        appVersion: app.getVersion(),
        factsCache: await releaseFactsCache(),
        release
    });
    await discoverAddons();
    await discoverComponentLibrary();
    markPackageRestartPending();
    return results;
});

// The Welcome window's one-time starter-pack action (see recommendedAddonEntries/openWelcomeWindow
// above) -- entries are exactly what that window was shown, not re-fetched, matching
// packageInstallFromRegistry's "install what you saw" reasoning above. Installs every entry's
// packages in sequence rather than one at a time from the renderer, since this is a single "Install
// recommended" click covering however many entries are currently recommended, not a per-entry pick.
ipcMain.handle('welcomeInstallRecommendedAddons', async (_event, entries) => {
    const namespaces = await trustedRegistryNamespaces(null);
    const results = [];
    for (const entry of entries) {
        results.push(...await installFromRegistryEntry(entry, {
            namespaces, directory: join(app.getPath('userData'), 'packages'), overwrite: true,
            appVersion: app.getVersion(), factsCache: await releaseFactsCache()
        }));
    }
    await discoverAddons();
    await discoverComponentLibrary();
    markPackageRestartPending();
    return results;
});

// One GitHub Releases API call per installed entry that has a matching registry entry -- not a
// download, so this is cheap enough to run every time the Extensions dialog opens (see
// docs/extensionsExplorer.md's Update checking note). Only entries that are actually installed are
// checked, keeping the request count proportional to what's on disk, not the whole registry.
async function checkPackageUpdates() {
    let registry;
    try {
        registry = (await discoverableRegistry()).registry;
    } catch {
        return [];
    }
    const installed = await listInstalledPackages(join(app.getPath('userData'), 'packages'));
    const updates = [];
    for (const [prefix, entry] of Object.entries(registry.prefixes ?? {})) {
        if (!entry.downloadUrl || !Array.isArray(entry.packages)) continue;
        const installedMatches = entry.packages
            .map((declared) => installed.find((pkg) => pkg.packageId === declared.packageId))
            .filter(Boolean);
        if (!installedMatches.length) continue;
        const check = await checkEntryUpdate(entry, installedMatches.map((pkg) => pkg.version), {
            appVersion: app.getVersion(), factsCache: await releaseFactsCache()
        });
        if (check.status === 'unknown' || check.status === 'current') continue;
        // `outdated` lists the installed packages a compatible newer release would update, and is empty for an entry that is only
        // held back (a newer release exists but needs a newer Konjugate): that is a note, not an update, so it never reaches the
        // badge, Update all or the Updates tab, all of which count `outdated`.
        const outdated = check.status === 'update' ? installedMatches.filter((pkg) => isNewerPackageVersion(check.latest.version, pkg.version)) : [];
        updates.push({
            prefix, latestVersion: check.latest?.version ?? null, releaseUrl: check.latest?.url ?? null,
            outdated: outdated.map((pkg) => ({ packageId: pkg.packageId, installedVersion: pkg.version })),
            ...(check.heldBack ? { heldBack: check.heldBack } : {}),
            heldBackPackages: check.heldBack ? installedMatches.map((pkg) => pkg.packageId) : []
        });
    }
    return updates;
}

ipcMain.handle('packageCheckUpdates', async (_event, { force = false } = {}) => {
    const fresh = packageUpdatesCache && Date.now() - packageUpdatesCache.checkedAt < packageUpdatesCacheTtlMs;
    if (fresh && !force) return packageUpdatesCache.promise;
    const promise = checkPackageUpdates();
    packageUpdatesCache = { checkedAt: Date.now(), promise };
    // A failed check shouldn't be cached for an hour -- let the next caller retry.
    promise.catch(() => { if (packageUpdatesCache?.promise === promise) packageUpdatesCache = null; });
    return promise;
});

// A part of a project opened in parts (decodeProjectForRenderer); the last one read lets the project go.
ipcMain.handle('projectTransferPart', (_event, { token, index }) => {
    const entry = projectTransfers.get(token);
    if (entry?.direction !== 'open' || !Number.isInteger(index) || !entry.parts[index]) throw new LocalizedError('main.error.projectPartGone');
    const part = entry.parts[index];
    entry.parts[index] = null;
    if (entry.parts.every((item) => item === null)) dropProjectTransfer(token);
    return part;
});

// A project being saved in parts: begun with its core and the number of its parts, then each part, then projectSave with { transfer }.
ipcMain.handle('projectTransferBegin', (event, { core, count }) => {
    if (!core || typeof core !== 'object' || !Number.isInteger(count) || count < 0) throw new LocalizedError('main.error.projectNotVerified');
    return keepProjectTransfer({ direction: 'save', core, count, parts: new Array(count).fill(null), sender: event.sender.id });
});
ipcMain.handle('projectTransferPut', (event, { token, index, part }) => {
    const entry = projectTransfers.get(token);
    if (entry?.direction !== 'save' || entry.sender !== event.sender.id || !Number.isInteger(index) || index < 0 || index >= entry.count) throw new LocalizedError('main.error.projectPartGone');
    entry.parts[index] = part;
});

ipcMain.handle('projectUnlock', async (_event, { path, password }) => {
    if (!pendingEncryptedPaths.has(path)) throw new LocalizedError('main.error.selectEncryptedAgain');
    const bytes = await readFile(path);
    const project = await decodeProjectForRenderer(bytes, { password });
    rememberProjectFile(path, bytes, await stat(path).catch(() => null));
    pendingEncryptedPaths.delete(path);
    return { path, fileName: basename(path), encrypted: true, ...project };
});

// Pull-based rather than pushed against a fresh window's did-finish-load: lets the renderer
// ask "was I opened with a file?" once on its own startup and reuse its existing open/unlock
// UI verbatim, rather than timing a webContents.send() against a load that can itself fail.
ipcMain.handle('projectPendingOpen', (event) => {
    const window = getWindowFromEvent(event);
    const pending = pendingWindowOpens.get(window);
    if (pending) pendingWindowOpens.delete(window);
    return pending ?? null;
});

// The window's file changed on disk (projectChangedOnDisk): whether to open it as it is now. `unsaved`: the window has changes of its
// own, which reloading loses. Keeping the window's is remembered for that version, so it is not asked again until the file changes
// again; Save then asks before writing over it.
ipcMain.handle('projectReloadAsk', async (event, { path, version, unsaved }) => {
    if (!senderIsProjectWindow(event)) return false;
    const window = getWindowFromEvent(event);
    if (projectWindowState.get(window)?.currentProjectPath !== path) return false;
    const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        title: t('dialog.changedOnDisk.title'),
        message: t('dialog.changedOnDisk.reloadMessage', { file: basename(path) }),
        detail: t(unsaved ? 'dialog.changedOnDisk.reloadDetailUnsaved' : 'dialog.changedOnDisk.reloadDetail'),
        buttons: [t('dialog.changedOnDisk.keep'), t('dialog.changedOnDisk.reload')],
        defaultId: unsaved ? 0 : 1,
        cancelId: 0
    });
    if (response === 1) return true;
    const seen = projectFilesSeen.get(path);
    if (seen) seen.declined = version;
    return false;
});

// The window's own file read again, as an open reads it.
ipcMain.handle('projectReload', async (event, { path }) => {
    // Only the file the window has open: the window may have been saved elsewhere since it was told.
    if (!senderIsProjectWindow(event) || projectWindowState.get(getWindowFromEvent(event))?.currentProjectPath !== path) return null;
    return readProjectFilePayload(path);
});

// Lets openOrFocusProjectFile find an already-open window on the same file instead of opening
// a confusing duplicate -- main has no other visibility into which window has which file open.
ipcMain.on('projectPathChanged', (event, path) => {
    if (!senderIsProjectWindow(event)) return;
    const state = projectWindowState.get(getWindowFromEvent(event));
    if (state) state.currentProjectPath = path || null;
});

// resultBranches: [{jobId, branchUuid?, parentBranchUuid?, forkTime?, label?}, ...] -- a plain
// single-branch save (today's common case, no forking) sends one entry with no branch metadata at
// all, which encodeProjectFile writes in the exact legacy shape a build predating branching
// already understands (see projectFile.mjs's own doc comment on why that distinction matters).
// Whether a file just written reads back as the model given: its text, or for a document saved in parts, the same document.
function sameSavedModel(bundle, content) {
    if (typeof content === 'string') return bundle.content === content;
    return sameTransferredDocument(bundle.form === 3 ? bundle.document : JSON.parse(bundle.content), content);
}

ipcMain.handle('projectSave', async (event, { path: existingPath, content: given, suggestedFilename, password, resultBranches }) => {
    const targetWindow = getWindowFromEvent(event);
    // A model too large for one text comes in parts (projectTransferBegin), as its document, which is written in the compact form or the
    // chunked one, whichever first holds it (src/projectFileForms.mjs); any other as its text, written as it always was.
    const content = typeof given === 'string' ? given : takeSavedProjectTransfer(given?.transfer, event.sender.id);
    let path = existingPath;
    // Save over a file another program changed since this window read or wrote it: asked first, with Save As a click away.
    if (path && await projectFileChangedOnDisk(path).catch(() => null)) {
        const { response } = await dialog.showMessageBox(targetWindow, {
            type: 'warning',
            title: t('dialog.changedOnDisk.title'),
            message: t('dialog.changedOnDisk.saveMessage', { file: basename(path) }),
            detail: t('dialog.changedOnDisk.saveDetail'),
            buttons: [t('common.cancel'), t('dialog.changedOnDisk.saveAs'), t('dialog.changedOnDisk.replace')],
            defaultId: 1,
            cancelId: 0
        });
        if (response === 0) return null;
        if (response === 1) path = null;
    }
    if (!path) {
        const defaultName = suggestedFilename || untitledFilename();
        const result = await dialog.showSaveDialog(targetWindow, {
            title: t('dialog.saveProject'),
            defaultPath: defaultName,
            filters: [{ name: t(password ? 'dialog.filter.encryptedProject' : 'dialog.filter.project'), extensions: ['kjt'] }]
        });
        if (result.canceled) return null;
        path = result.filePath;
    }
    if (!path.toLowerCase().endsWith('.kjt')) path += '.kjt';
    // Where it goes is known (the save dialog, if any, answered): the window says it is saving should writing take a while.
    event.sender.send('projectWork', { kind: 'saving', fileName: basename(path) });
    const resolvedBranches = [];
    for (const { jobId, ...branchMetadata } of resultBranches ?? []) {
        const stored = jobId ? completedEngineResults.get(jobId) : null;
        if (jobId && !stored?.path) throw new LocalizedError('main.error.resultsGone');
        if (!stored) continue;
        resolvedBranches.push({ buffer: await resultForProject(stored.path, await engineOptions()), ...branchMetadata });
    }
    // The FMUs it keeps, from the library; one the library no longer has (removed while Undo could still bring its node back) from the
    // copy the file being saved over, or the window's own project file (Save As), already holds.
    const packages = join(app.getPath('userData'), 'packages');
    let { attachments, missing } = await projectFmuAttachments(packages, content);
    if (missing.length) {
        const earlierFiles = [...new Set([path, projectWindowState.get(targetWindow)?.currentProjectPath].filter(Boolean))];
        const kept = [];
        for (const file of earlierFiles) {
            const bytes = await readFile(file).catch(() => null);
            if (!bytes) continue;
            for (const attempt of password ? [password, undefined] : [undefined]) {
                const bundle = await decodeProjectBundle(bytes, { password: attempt }).catch(() => null);
                if (bundle) { kept.push(...(bundle.attachments ?? [])); break; }
            }
        }
        if (kept.length) ({ attachments, missing } = await projectFmuAttachments(packages, content, { kept }));
    }
    const bytes = await encodeProjectFile(content, {
        password, resultBranches: resolvedBranches.length ? resolvedBranches : null, publicNotice: publicNoticeOf(content), attachments: attachments.length ? attachments : null
    });
    const verification = await decodeProjectBundle(bytes, { password });
    if (!sameSavedModel(verification, content) || Boolean(verification.result) !== Boolean(resolvedBranches.length) || verification.attachments.length !== attachments.length) {
        throw new LocalizedError('main.error.projectNotVerified');
    }
    await atomicWriteFile(path, bytes);
    rememberProjectFile(path, bytes, await stat(path).catch(() => null));
    announceComponentFileChanged(path);
    return {
        path, fileName: basename(path), encrypted: Boolean(password), includesResults: Boolean(resolvedBranches.length),
        keptFmus: attachments.map((attachment) => attachment.name), ...(missing.length ? { missingFmus: missing } : {})
    };
});

// ---- Component files (docs/subsystems.md#component-files) -------------------------------------------------------------
// A subsystem saved on its own is an ordinary .kjt project whose payload carries a `component` block; placing one reads it
// back. Reading by path (for a linked component) is limited to .kjt files, and only their decoded JSON is returned, with
// the sha256 of that JSON, which is how a link tells whether the file has changed.
const pendingEncryptedComponents = new Set();

async function readComponentFile(path, { password = null } = {}) {
    if (!path || !path.toLowerCase().endsWith('.kjt')) throw new LocalizedError('main.error.componentIsKjt');
    // Read with its details through one open file, so the time kept is that of the bytes read.
    const readWithDetails = () => readFileAtMost(path, Number.POSITIVE_INFINITY, () => {
        throw new LocalizedError('main.error.componentIsKjt');
    });
    let bytes;
    let details;
    try {
        ({ bytes, info: details } = await readWithDetails());
    } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { path, fileName: basename(path), missing: true };
        throw error;
    }
    // A file being written by another program is read again a moment later, rather than taken for not being a project.
    let inspection;
    try {
        inspection = inspectProjectFile(bytes);
    } catch (error) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        ({ bytes, info: details } = await readWithDetails());
        inspection = inspectProjectFile(bytes);
    }
    if (!password && inspection.encrypted) {
        pendingEncryptedComponents.add(path);
        return { path, fileName: basename(path), encrypted: true, requiresPassword: true };
    }
    const content = requireAppBundleContent(await decodeProjectBundle(bytes, { password }), createProjectFileError);
    JSON.parse(content);
    return {
        path, fileName: basename(path), encrypted: Boolean(password), content,
        sha256: createHash('sha256').update(content).digest('hex'), savedAt: details.mtime.toISOString()
    };
}

ipcMain.handle('componentOpen', async (event) => {
    const result = await dialog.showOpenDialog(getWindowFromEvent(event), {
        title: t('dialog.placeComponent'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.filter.projectOrComponent'), extensions: ['kjt'] }]
    });
    if (result.canceled) return null;
    return readComponentFile(result.filePaths[0]);
});

ipcMain.handle('componentUnlock', async (_event, { path, password }) => {
    if (!pendingEncryptedComponents.has(path)) throw new LocalizedError('main.error.chooseEncryptedComponentAgain');
    const component = await readComponentFile(path, { password });
    pendingEncryptedComponents.delete(path);
    return component;
});

ipcMain.handle('componentRead', async (_event, { path }) => readComponentFile(path));

// A link's file, looked for where the project's folder says it is (so a project and its components moved or cloned together
// keep working), then where it was last found. Returns the path found, or null.
ipcMain.handle('componentResolve', async (_event, { relativePath, path, projectPath }) => {
    const candidates = [];
    if (relativePath && projectPath) candidates.push(resolve(dirname(projectPath), relativePath));
    if (path) candidates.push(path);
    for (const candidate of candidates) {
        try {
            if ((await stat(candidate)).isFile() && candidate.toLowerCase().endsWith('.kjt')) return candidate;
        } catch {
            // Not there: the next place.
        }
    }
    return null;
});

// ---- Documents the assistant is pointed at (docs/proposals/assistantDocuments.md) ----------------------------------------------
// Linked where they are, never copied into the project; their text read here, through PDF.js, and kept in the system's temporary folder
// unless the project is confidential or encrypted (`keep: false`), when it stays in memory. Only a project window asks.
const documentTextCache = createDocumentTextCache();
const documentsSeen = new Map();
const requireDocumentsWindow = (event) => requireProjectWindow(event, 'Only a project window can read its documents.'); // i18n-ignore: a fault in how the app calls it
// The text of a confidential or encrypted project's documents, kept in memory only, by window: forgotten when the window closes.
const documentsUnkept = new Map();
function noteUnkept(event, keep, sha256) {
    if (keep || !sha256) return;
    const contents = event.sender;
    if (!documentsUnkept.has(contents.id)) {
        documentsUnkept.set(contents.id, new Set());
        contents.once('destroyed', () => {
            for (const fingerprint of documentsUnkept.get(contents.id) ?? []) documentTextCache.forget(fingerprint);
            documentsUnkept.delete(contents.id);
        });
    }
    documentsUnkept.get(contents.id).add(sha256);
}
// The folder each window's Share with documents chose: the only one its documents are copied into.
const documentsShareFolders = new Map();

ipcMain.handle('documentsChoose', async (event) => {
    requireDocumentsWindow(event);
    const result = await dialog.showOpenDialog(getWindowFromEvent(event), {
        title: t('documents.chooseTitle'), properties: ['openFile', 'multiSelections'],
        filters: [{ name: t('documents.filterDocuments'), extensions: [...documentExtensions, 'fmu'] }, { name: t('dialog.filter.allFiles'), extensions: ['*'] }]
    });
    return result.canceled ? [] : result.filePaths;
});

// Point to a folder…: a folder chosen, its documents listed from it (stage 3).
ipcMain.handle('documentsChooseFolder', async (event) => {
    requireDocumentsWindow(event);
    const result = await dialog.showOpenDialog(getWindowFromEvent(event), { title: t('documents.chooseFolderTitle'), properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0] ?? null;
});

// Each path as the project would link it, or an FMU to go into the FMU library, or a folder to list documents from, or why it cannot be
// linked.
ipcMain.handle('documentsLink', async (event, { paths, projectPath = null, keep = true }) => {
    requireDocumentsWindow(event);
    const linked = [];
    for (const path of paths ?? []) {
        if (typeof path !== 'string' || !path) continue;
        if (extname(path).toLowerCase() === '.fmu') { linked.push({ fmu: path, name: basename(path) }); continue; }
        if (await stat(path).then((details) => details.isDirectory(), () => false)) { linked.push({ folder: true, name: basename(path), link: documentLink(path, projectPath) }); continue; }
        try {
            const described = await describeDocument(path, { projectPath, cache: documentTextCache, keep });
            noteUnkept(event, keep, described.sha256);
            linked.push(described);
        } catch (error) {
            linked.push({ name: basename(path), error: localizedMessage(error) });
        }
    }
    return linked;
});

// A linked folder's documents as it is now, each read as a pointed-to document is (a file unchanged since it was last listed is not read
// again): { found, documents, more, errors }, for the window to bring the project's list up to date.
const documentsFolderSeen = new Map();
// `confirmed`: the folders the person pointed to or agreed to read on this computer; another is found, not read.
ipcMain.handle('documentsFolderScan', async (event, { folder, projectPath = null, keep = true, confirmed = [] }) => {
    requireDocumentsWindow(event);
    // How far a long read has got, at most a few times a second, for the status line.
    let said = 0;
    const progress = ({ done, total }) => {
        if (done < total && Date.now() - said < 250) return;
        said = Date.now();
        if (!event.sender.isDestroyed()) event.sender.send('documentsFolderProgress', { folderId: folder?.id ?? null, done, total });
    };
    const scanned = await scanFolder(folder?.link, { projectPath, cache: documentTextCache, keep, seen: documentsFolderSeen, confirmed: Array.isArray(confirmed) ? confirmed : [], progress });
    for (const document of scanned.documents) noteUnkept(event, keep, document.sha256);
    // The seen files are kept for a while, not for ever: at most four folders' worth.
    while (documentsFolderSeen.size > folderDocumentLimit * 4) documentsFolderSeen.delete(documentsFolderSeen.keys().next().value);
    return { found: scanned.found, ...(scanned.unconfirmed ? { unconfirmed: true } : {}), path: scanned.path, documents: scanned.documents, more: scanned.more, errors: scanned.errors.map((item) => ({ name: item.name, error: localizedMessage(item.error) })) };
});

// Locate…, for a folder: the same folder chosen where it is now.
ipcMain.handle('documentsLocateFolder', async (event, { folder, projectPath = null }) => {
    requireDocumentsWindow(event);
    const result = await dialog.showOpenDialog(getWindowFromEvent(event), { title: t('documents.locateTitle', { name: folder?.name ?? '' }), properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    return { link: documentLink(result.filePaths[0], projectPath) };
});

ipcMain.handle('documentsStatus', async (event, { documents, projectPath = null }) => {
    requireDocumentsWindow(event);
    return documentStatus(documents, { projectPath, seen: documentsSeen });
});

// The pages of a linked document as it is now, with what its first page says; null when it cannot be found.
ipcMain.handle('documentsText', async (event, { document, projectPath = null, keep = true }) => {
    requireDocumentsWindow(event);
    try {
        const text = await documentTextOf(document, { projectPath, cache: documentTextCache, keep });
        noteUnkept(event, keep, text?.sha256);
        // A document read as text says what it is and, a spreadsheet, the sheet and rows of each page (stage 6).
        return text ? {
            sha256: text.sha256, pages: text.pages, title: text.title ?? '', firstLines: firstLines(text.pages), path: text.path, ...(text.picture ? { picture: true } : {}),
            ...(text.kind ? { kind: text.kind } : {}), ...(text.pageNames ? { pageNames: text.pageNames } : {})
        } : null;
    } catch (error) {
        return { error: localizedMessage(error) };
    }
});

// The bytes of a linked document, for the window to draw its pages without text as pictures for a model that reads them.
ipcMain.handle('documentsBytes', async (event, { document, projectPath = null }) => {
    requireDocumentsWindow(event);
    try {
        const found = await documentBytesOf(document, { projectPath });
        return found ? { bytes: found.bytes, kind: found.kind, sha256: found.sha256 } : null;
    } catch (error) {
        return { error: localizedMessage(error) };
    }
});

// A document opened in Konjugate's own viewer (stage 4, src/documentViewer/) at a page, with a value's quote marked on it. One window per
// document: asked for again, the same window shows the new place. The window holds the path it was opened with and asks for nothing by
// name, so a page in it can read only that document.
const documentViewers = new Map();
const viewerPlace = (page, quote, onPicture) => ({
    page: Math.max(1, Math.floor(Number(page) || 1)),
    quote: typeof quote === 'string' ? quote.slice(0, 2000) : '',
    onPicture: Boolean(onPicture)
});
ipcMain.handle('documentsOpen', async (event, { document, projectPath = null, page = 1, quote = '', onPicture = false }) => {
    requireDocumentsWindow(event);
    const linked = await resolveDocument(document?.link, projectPath);
    if (!linked) return false;
    // The file itself, a link followed: only a document of a kind read is opened, whatever a link in a shared folder names.
    const path = await realpath(linked).catch(() => null);
    if (!path || !documentKind(path)) return false;
    const place = viewerPlace(page, quote, onPicture);
    const open = [...documentViewers.entries()].find(([, held]) => held.path === path)?.[0];
    if (open && !open.isDestroyed()) {
        Object.assign(documentViewers.get(open), place);
        open.webContents.send('documentViewerShow', place);
        if (open.isMinimized()) open.restore();
        open.show();
        open.focus();
        return true;
    }
    const projectWindow = getWindowFromEvent(event);
    const name = typeof document?.name === 'string' && document.name ? document.name : basename(path);
    const viewer = new BrowserWindow({
        icon: appIconPath,
        ...auxiliaryWindowBounds(projectWindow, 900, Math.min(1000, screen.getDisplayMatching(projectWindow.getBounds()).workArea.height - 40), null, screen),
        ...auxiliaryWindowPresentation(projectWindow),
        ...windowShowOption(),
        minWidth: 480,
        minHeight: 420,
        frame: false,
        backgroundColor: '#09131b',
        title: name,
        webPreferences: {
            preload: join(currentDir, 'documentViewer', 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
        }
    });
    documentViewers.set(viewer, { path, name, ...place });
    installCustomWindowState(viewer);
    viewer.on('closed', () => documentViewers.delete(viewer));
    viewer.on('page-title-updated', (titled) => titled.preventDefault());
    viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const own = pathToFileURL(join(currentDir, 'documentViewer', 'index.html')).href;
    viewer.webContents.on('will-navigate', (navigation) => { if (navigation.url !== own) navigation.preventDefault(); });
    await viewer.loadFile(join(currentDir, 'documentViewer', 'index.html'));
    return true;
});

function documentViewerOf(event) {
    const held = documentViewers.get(getWindowFromEvent(event));
    if (!held) throw new Error('Only a document viewer can read its document.'); // i18n-ignore: a fault in how the app calls it
    return held;
}

// The document a viewer window shows: { name, kind, bytes, sha256, page, quote, onPicture }, and for a document read as text (a spreadsheet,
// plain text, Word: stage 6) its `text` ({ pages, pageNames }), which the viewer draws, or { name, error }. Asked again when the window is
// reused, so a document changed since it opened is shown as it is now. The text is read here, not kept: a confidential project's
// document leaves nothing in the cache by being looked at.
ipcMain.handle('documentViewerFingerprint', async (event) => {
    const held = documentViewerOf(event);
    return (await documentBytesAt(held.path).catch(() => null))?.sha256 ?? null;
});
ipcMain.handle('documentViewerContent', async (event) => {
    const held = documentViewerOf(event);
    try {
        const found = await documentBytesAt(held.path);
        if (!found) return { name: held.name, error: t('documents.viewer.missing') };
        const text = textKinds.includes(found.kind) ? await readDocumentWith({ bytes: found.bytes, sha256: found.sha256, name: held.path }) : null;
        return {
            name: held.name, kind: found.kind, bytes: found.bytes, sha256: found.sha256, page: held.page, quote: held.quote, onPicture: held.onPicture,
            ...(text ? { text: { pages: text.pages, pageNames: text.pageNames ?? null } } : {})
        };
    } catch (error) {
        return { name: held.name, error: error?.code === 'ENOENT' ? t('documents.viewer.missing') : localizedMessage(error) };
    }
});

// Open in another app: the document in the app this computer opens it with.
ipcMain.handle('documentViewerOpenOutside', async (event) => {
    const held = documentViewerOf(event);
    const failed = await shell.openPath(held.path);
    return !failed;
});

// Locate…: the same document chosen where it is now, read as it is.
ipcMain.handle('documentsLocate', async (event, { document, projectPath = null, keep = true }) => {
    requireDocumentsWindow(event);
    const result = await dialog.showOpenDialog(getWindowFromEvent(event), {
        title: t('documents.locateTitle', { name: document?.name ?? '' }), properties: ['openFile'],
        filters: [{ name: t('documents.filterDocuments'), extensions: documentExtensions }]
    });
    if (result.canceled || !result.filePaths[0]) return null;
    try {
        const described = await describeDocument(result.filePaths[0], { projectPath, cache: documentTextCache, keep });
        noteUnkept(event, keep, described.sha256);
        return described;
    } catch (error) {
        return { error: localizedMessage(error) };
    }
});

ipcMain.handle('documentsCacheUsage', (event) => {
    requireDocumentsWindow(event);
    return documentTextCache.usage();
});
ipcMain.handle('documentsCacheClear', async (event) => {
    requireDocumentsWindow(event);
    await documentTextCache.clear();
    return documentTextCache.usage();
});

// Share with documents…: a new folder, named by the person, with a copy of each document the project links; the project is then saved
// into it by the window, with the links this returns.
ipcMain.handle('documentsShareFolder', async (event, { suggestedName }) => {
    requireDocumentsWindow(event);
    const result = await dialog.showSaveDialog(getWindowFromEvent(event), {
        title: t('documents.shareTitle'), message: t('documents.shareMessage'), defaultPath: suggestedName || 'Project with documents', buttonLabel: t('documents.shareButton')
    });
    if (result.canceled) return null;
    documentsShareFolders.set(event.sender.id, result.filePath);
    return result.filePath;
});
ipcMain.handle('documentsCopyInto', async (event, { folder, documents, projectPath = null, folders = [] }) => {
    requireDocumentsWindow(event);
    // Only into the folder the person chose for it, once.
    if (typeof folder !== 'string' || !folder || documentsShareFolders.get(event.sender.id) !== folder) throw new Error('Documents are copied only into the folder Share with documents chose.'); // i18n-ignore: a fault in how the app calls it
    documentsShareFolders.delete(event.sender.id);
    return copyDocumentsInto(folder, documents, { projectPath, folders: Array.isArray(folders) ? folders : [] });
});

ipcMain.handle('componentSave', async (event, { suggestedFilename, content, path: existingPath = null }) => {
    let path = existingPath;
    if (!path) {
        const result = await dialog.showSaveDialog(getWindowFromEvent(event), {
            title: t('dialog.saveComponent'),
            // Shown by macOS in the dialog itself: saving links the subsystem to the file (docs/subsystems.md#component-files).
            message: t('dialog.saveComponentMessage'),
            defaultPath: suggestedFilename || 'Component.kjt',
            filters: [{ name: t('dialog.filter.component'), extensions: ['kjt'] }]
        });
        if (result.canceled) return null;
        path = result.filePath;
    }
    if (!path.toLowerCase().endsWith('.kjt')) path += '.kjt';
    const bytes = await encodeProjectFile(content, { publicNotice: publicNoticeOf(content) });
    const verification = await decodeProjectBundle(bytes);
    if (verification.content !== content) throw new LocalizedError('main.error.componentNotVerified');
    await atomicWriteFile(path, bytes);
    announceComponentFileChanged(path);
    return { path, fileName: basename(path), sha256: createHash('sha256').update(content).digest('hex'), savedAt: (await stat(path)).mtime.toISOString() };
});

// Every project window is told when a .kjt it may link is written, by any window, so linked instances refresh.
function announceComponentFileChanged(path) {
    for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('componentFileChanged', { path });
    }
}

// The name a project window goes by in another window's lists: its file's, or Untitled.
function projectWindowName(window) {
    const path = projectWindowState.get(window)?.currentProjectPath;
    return path ? basename(path).replace(/\.kjt$/i, '') : 'Untitled';
}

ipcMain.on('componentLinksReport', (event, paths) => {
    if (!senderIsProjectWindow(event)) return;
    const state = projectWindowState.get(getWindowFromEvent(event));
    if (state) state.linkedComponentPaths = Array.isArray(paths) ? paths.filter((path) => typeof path === 'string') : [];
});

// The other open projects that link the file at `path`, by name.
ipcMain.handle('componentLinkingWindows', async (event, { path }) => {
    requireProjectWindow(event);
    const sender = getWindowFromEvent(event);
    return [...projectWindows].filter((window) => window !== sender && !window.isDestroyed() && projectWindowState.get(window)?.linkedComponentPaths.includes(path))
        .map((window) => ({ name: projectWindowName(window) }));
});

// Place in another model… (docs/proposals/rootPorts.md): the other project windows, and the component file placed in one of them,
// or in a new window, through that window's own review card.
ipcMain.handle('projectOtherWindows', async (event) => {
    requireProjectWindow(event);
    const sender = getWindowFromEvent(event);
    return [...projectWindows].filter((window) => window !== sender && !window.isDestroyed()).map((window) => ({ id: window.id, name: projectWindowName(window) }));
});

ipcMain.handle('componentPlaceInWindow', async (event, { windowId, path }) => {
    requireProjectWindow(event);
    if (typeof path !== 'string' || !path.toLowerCase().endsWith('.kjt')) throw new LocalizedError('main.error.componentIsKjt');
    await access(path);
    if (windowId === null) {
        createProjectWindow(Promise.resolve({ placeComponent: { path } }));
        return true;
    }
    const target = [...projectWindows].find((window) => window.id === windowId && !window.isDestroyed());
    if (!target) throw new LocalizedError('main.error.windowClosed');
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
    target.webContents.send('componentPlaceRequest', { path });
    return true;
});

// A linked component edited in a window of its own, as a project.
ipcMain.handle('componentEditInWindow', async (_event, { path }) => {
    if (!path || !path.toLowerCase().endsWith('.kjt')) throw new LocalizedError('main.error.componentIsKjt');
    await access(path);
    openOrFocusProjectFile(path);
    return true;
});

ipcMain.handle('projectExportResultsCsv', async (event, { suggestedFilename, csv }) => {
    const targetWindow = getWindowFromEvent(event);
    const result = await dialog.showSaveDialog(targetWindow, {
        title: t('dialog.exportResultsCsv'),
        defaultPath: suggestedFilename || 'results.csv',
        filters: [{ name: 'CSV', extensions: ['csv'] }]
    });
    if (result.canceled) return null;
    let path = result.filePath;
    if (!path.toLowerCase().endsWith('.csv')) path += '.csv';
    await writeFile(path, csv, 'utf8');
    return { path, fileName: basename(path) };
});

ipcMain.handle('projectExportGeneratedProgram', async (event, { suggestedFilename, source, kind }) => {
    const targetWindow = getWindowFromEvent(event);
    const extension = kind === 'cpp' ? 'cpp' : 'py';
    const result = await dialog.showSaveDialog(targetWindow, {
        title: t(kind === 'cpp' ? 'dialog.exportCpp' : 'dialog.exportPython'),
        defaultPath: suggestedFilename || `results.${extension}`,
        filters: [{ name: kind === 'cpp' ? 'C++' : 'Python', extensions: [extension] }]
    });
    if (result.canceled) return null;
    let path = result.filePath;
    if (!path.toLowerCase().endsWith(`.${extension}`)) path += `.${extension}`;
    await writeFile(path, source, 'utf8');
    return { path, fileName: basename(path) };
});

// Every platform (docs/proposals/oneCompilerEveryPlatform.md, Part C2): whether this installation can build it (it carries Konjugate's own
// compiler), and the platforms it would build and leave out, without unpacking anything.
async function everyPlatformExportPlan() {
    const descriptor = await konjugateZig().descriptor();
    const chosen = await resolveCppCompiler({ prepare: false });
    const nativeCompiler = (chosen.source === 'computer' || chosen.source === 'settings') && !isZig(chosen.compiler);
    return { available: Boolean(descriptor), ...everyPlatformPlan({ darwinHeaders: descriptor?.parts?.darwinHeaders !== false, nativeCompiler }), chosen, nativeCompiler };
}

ipcMain.handle('fmuEveryPlatformInfo', async () => {
    const { available, targets, leftOut } = await everyPlatformExportPlan();
    const strip = ({ platform, arch, reason }) => ({ platform, arch, ...(reason ? { reason } : {}) });
    return { available, targets: targets.map(strip), leftOut: leftOut.map(strip) };
});

// One export at a time per window; Cancel stops it between (and during) platform builds.
const fmuExportControllers = new Map();
ipcMain.handle('projectExportFmuCancel', (event) => { fmuExportControllers.get(event.sender.id)?.abort(); return true; });

ipcMain.handle('projectExportFmu', async (event, { suggestedFilename, document, modelName, fmiVersion = '2.0', stopTime = null, fmuInterface = null, includeSources = false, everyPlatform = false, modelExchange = false }) => {
    const targetWindow = getWindowFromEvent(event);
    const engineOptions = { applicationPath: app.getAppPath(), resourcesPath: process.resourcesPath, packaged: app.isPackaged };
    let buffer;
    let leftOut = [];
    // Cancellable from the window's notice from the start, the compiler's preparation included.
    const controller = new AbortController();
    fmuExportControllers.get(event.sender.id)?.abort();
    fmuExportControllers.set(event.sender.id, controller);
    try {
        if (everyPlatform === true) {
            // Every platform: Konjugate's compiler builds each, unpacked and warmed for this computer first (its notice); this computer's own
            // compiler builds this computer's binary when it is the one chosen. Each platform's progress goes to the window exporting.
            const plan = await unlessAborted(everyPlatformExportPlan(), controller.signal);
            if (!plan.available) throw new LocalizedError('fmiExport.everyPlatformNeedsZig');
            const zigToolchain = konjugateZig();
            const zig = await unlessAborted((async () => {
                const ready = await zigToolchain.prepare();
                const executable = zigToolchain.executable(ready.directory);
                await warmKonjugateZig(executable, ready);
                return executable;
            })(), controller.signal);
            buffer = await generateFmuPackage(document, {
                modelName, fmiVersion, stopTime, fmuInterface, includeSources: includeSources === true, modelExchange: modelExchange === true, engineOptions,
                targets: plan.targets, zig, compiler: plan.nativeCompiler ? plan.chosen.compiler : zig, signal: controller.signal,
                onProgress: ({ step, count, target }) => { if (!event.sender.isDestroyed()) event.sender.send('fmuExportProgress', { step, count, platform: target.platform, arch: target.arch }); }
            });
            leftOut = plan.leftOut.map(({ platform, arch, reason }) => ({ platform, arch, reason }));
        } else {
            // The compiler chosen in Settings or Konjugate's own when this computer has none; this computer's is the engine's own choice.
            const chosen = await unlessAborted(resolveCppCompiler(), controller.signal);
            buffer = await generateFmuPackage(document, {
                modelName, fmiVersion, stopTime, fmuInterface, includeSources: includeSources === true, modelExchange: modelExchange === true, engineOptions,
                compiler: chosen.source === 'settings' || chosen.source === 'konjugate' ? chosen.compiler : null, signal: controller.signal
            });
        }
    } finally {
        if (fmuExportControllers.get(event.sender.id) === controller) fmuExportControllers.delete(event.sender.id);
    }
    const result = await dialog.showSaveDialog(targetWindow, {
        title: t('dialog.exportFmu', { fmiVersion }),
        defaultPath: suggestedFilename || 'model.fmu',
        filters: [{ name: 'FMU', extensions: ['fmu'] }]
    });
    if (result.canceled) return null;
    let path = result.filePath;
    if (!path.toLowerCase().endsWith('.fmu')) path += '.fmu';
    await writeFile(path, buffer);
    return { path, fileName: basename(path), everyPlatform: everyPlatform === true, leftOut };
});

// File › Export › SSP… (docs/proposals/ssp.md, stage 4): the project as an SSP system, src/sspExport.mjs's plan read against the
// FMU library first for the dialog (projectSspExportCheck: what keeps it from being exported, whether SSP 1.0 fits and what needs 2.0,
// units written by name, what does not come back), then built (projectExportSsp): each part Konjugate runs built by FMU export with the
// dialog's FMI version and platforms, each FMU node's FMU copied from the library, saved where the person says. Cancelled from the
// building notice as FMU export is. A problem is returned as { problems } of { key, values }, which the window says.
const sspExportSummary = (plan) => ({
    problems: plan.problems, ssp1: plan.ssp1, unitsByName: plan.unitsByName, losses: plan.losses, dotted: plan.dotted ?? [], sspVersion: plan.sspVersion, fmiVersion: plan.fmiVersion,
    konjugateParts: plan.konjugateParts.map((part) => part.path.replace(/^resources\//, '')), fmuFiles: plan.fmuFiles.map((file) => file.path.replace(/^resources\//, '')),
    systems: (plan.ssd?.system?.elements ?? []).filter((element) => element.kind === 'system').map((element) => element.name),
    placeholders: (plan.ssd?.system?.elements ?? []).filter((element) => element.kind === 'component' && element.source === undefined).map((element) => element.name),
    step: plan.runConfiguration?.globalTimeStep ?? null,
    componentFmus: plan.componentFmus === true,
    componentParts: (plan.componentParts ?? []).map((part) => ({ file: part.path.replace(/^resources\//, ''), name: part.definitionName, instances: part.instances })),
    componentCuts: plan.componentCuts ?? 0,
    // Components another tool integrates itself (docs/proposals/modelExchange.md, open question 3): the dialog says the promise of Konjugate's
    // numbers does not cover them.
    modelExchange: plan.modelExchange ?? [],
    // Rings of those components whose outputs depend instantly on each other (docs/proposals/algebraicConstraints.md, stage 1): a tool
    // running the system must solve each as a loop.
    modelExchangeLoops: plan.modelExchangeLoops ?? []
});
ipcMain.handle('projectSspExportCheck', async (_event, { document, name = 'Model', fmiVersion = '2.0', stopTime = null, componentFmus = false }) => { // i18n-ignore: the SSP's file and model name when none is given, a name inside the package
    const plan = await checkSspExport(document, { fmuDirectory: join(app.getPath('userData'), 'packages'), name, sspVersion: '2.0', fmiVersion: fmiVersion === '3.0' ? '3.0' : '2.0', stopTime, componentFmus: componentFmus === true });
    return sspExportSummary(plan);
});
// Include the Konjugate project: the project's text as Save sends it (one text, or a document sent in parts), made a .kjt as Save makes one
// with the model only, encrypted with the project's password when it has one. Its FMUs are not attached: the package holds them
// (src/sspIncludedProject.mjs). The record says what it requires, so a Konjugate that cannot open it says so before trying.
async function includedProjectFor(event, { content: given, fileName, password }) {
    const content = typeof given === 'string' ? given : takeSavedProjectTransfer(given?.transfer, event.sender.id);
    const document = typeof content === 'string' ? JSON.parse(content) : content;
    const kjt = new Uint8Array(await encodeProjectFile(content, { password: typeof password === 'string' && password ? password : null, publicNotice: publicNoticeOf(content) }));
    return {
        kjt, fileName: typeof fileName === 'string' && fileName ? basename(fileName) : 'Project.kjt', requires: Array.isArray(document?.requires) ? document.requires.filter((entry) => typeof entry === 'string') : [],
        konjugateVersion: app.getVersion(), encrypted: typeof password === 'string' && password.length > 0
    };
}
// The .ssp files this window exported, which Open it and compare may open (never a path of the window's own choosing).
const exportedSspPaths = new Map();
ipcMain.handle('projectExportSsp', async (event, { suggestedFilename, document, name = 'Model', sspVersion = '2.0', fmiVersion = '2.0', stopTime = null, everyPlatform = false, componentFmus = false, project = null }) => { // i18n-ignore: the SSP's file and model name when none is given, a name inside the package
    const targetWindow = getWindowFromEvent(event);
    const engineOptions = { applicationPath: app.getAppPath(), resourcesPath: process.resourcesPath, packaged: app.isPackaged };
    const fmuDirectory = join(app.getPath('userData'), 'packages');
    const options = {
        fmuDirectory, engineOptions, name, sspVersion: sspVersion === '1.0' ? '1.0' : '2.0', fmiVersion: fmiVersion === '3.0' ? '3.0' : '2.0', stopTime, ownership: document?.ownership ?? null,
        componentFmus: componentFmus === true
    };
    const checked = await checkSspExport(document, options);
    if (checked.problems.length) return sspExportSummary(checked);
    const included = project ? await includedProjectFor(event, project) : null;
    const controller = new AbortController();
    fmuExportControllers.get(event.sender.id)?.abort();
    fmuExportControllers.set(event.sender.id, controller);
    let built;
    let leftOut = [];
    try {
        let build;
        if (everyPlatform === true && (checked.konjugateParts.length || checked.componentParts.length)) {
            const plan = await unlessAborted(everyPlatformExportPlan(), controller.signal);
            if (!plan.available) throw new LocalizedError('fmiExport.everyPlatformNeedsZig');
            const zigToolchain = konjugateZig();
            const zig = await unlessAborted((async () => {
                const ready = await zigToolchain.prepare();
                const executable = zigToolchain.executable(ready.directory);
                await warmKonjugateZig(executable, ready);
                return executable;
            })(), controller.signal);
            build = {
                targets: plan.targets, zig, compiler: plan.nativeCompiler ? plan.chosen.compiler : zig, signal: controller.signal,
                onProgress: ({ step, count, target }) => { if (!event.sender.isDestroyed()) event.sender.send('fmuExportProgress', { step, count, platform: target.platform, arch: target.arch }); }
            };
            leftOut = plan.leftOut.map(({ platform, arch, reason }) => ({ platform, arch, reason }));
        } else {
            const chosen = await unlessAborted(resolveCppCompiler(), controller.signal);
            build = { compiler: chosen.source === 'settings' || chosen.source === 'konjugate' ? chosen.compiler : null, signal: controller.signal };
        }
        built = await buildSspExport(document, { ...options, build, project: included });
    } finally {
        if (fmuExportControllers.get(event.sender.id) === controller) fmuExportControllers.delete(event.sender.id);
    }
    const result = await dialog.showSaveDialog(targetWindow, {
        title: t('dialog.exportSsp'),
        defaultPath: suggestedFilename || `${built.plan.fileName}.ssp`,
        filters: [{ name: 'SSP', extensions: ['ssp'] }]
    });
    if (result.canceled) return null;
    let path = result.filePath;
    if (!path.toLowerCase().endsWith('.ssp')) path += '.ssp';
    await writeFile(path, built.bytes);
    exportedSspPaths.set(event.sender.id, path);
    return { ...sspExportSummary(built.plan), path, fileName: basename(path), everyPlatform: everyPlatform === true && (checked.konjugateParts.length + checked.componentParts.length) > 0, leftOut, includedProject: Boolean(included) };
});

// Open it and compare (docs/proposals/ssp.md, The round trip): the .ssp this window just exported opened in a new project window, which
// runs it and `original` (the exporting project's document and run settings) with the same settings and compares them by name.
ipcMain.handle('sspOpenAndCompare', async (event, { original = null } = {}) => {
    if (!senderIsProjectWindow(event)) return false;
    const path = exportedSspPaths.get(event.sender.id);
    if (!path) return false;
    const offer = await sspOpenOffer(path);
    createProjectWindow(Promise.resolve({ sspCompare: { offer: offer.ssp, original } }));
    return true;
});

// Try it as a node (docs/proposals/fmuImportWorkflow.md, stage 7): a new project window that places the FMU just exported at `path`
// as a node, and keeps `original` (the exporting model's run, by output name) to compare its run with. The window asks for it as
// it starts (projectPendingOpen), as a window opened on a file does.
ipcMain.handle('fmuTryAsNode', async (event, { path, original = null }) => {
    if (!senderIsProjectWindow(event)) return false;
    if (typeof path !== 'string' || !path.toLowerCase().endsWith('.fmu')) return false;
    const targetWindow = createProjectWindow(Promise.resolve({ tryFmu: { path, original } }));
    if (original?.comparisonId) retainComparisonForSender(targetWindow.webContents, original.comparisonId);
    return true;
});

ipcMain.handle('projectMergeFmus', async (event) => {
    const targetWindow = getWindowFromEvent(event);
    const picked = await dialog.showOpenDialog(targetWindow, {
        title: t('dialog.mergeFmusSelect'),
        filters: [{ name: 'FMU', extensions: ['fmu'] }],
        properties: ['openFile', 'multiSelections']
    });
    if (picked.canceled || picked.filePaths.length < 2) return null;

    const files = await Promise.all(picked.filePaths.map(async (path) => ({ name: basename(path), data: await readFile(path) })));
    const buffer = mergeFmuPackages(files);

    const saved = await dialog.showSaveDialog(targetWindow, {
        title: t('dialog.saveMergedFmu'),
        defaultPath: 'model.fmu',
        filters: [{ name: 'FMU', extensions: ['fmu'] }]
    });
    if (saved.canceled) return null;
    let path = saved.filePath;
    if (!path.toLowerCase().endsWith('.fmu')) path += '.fmu';
    await writeFile(path, buffer);
    return { path, fileName: basename(path), mergedCount: files.length };
});

// Settings › AI agents (docs/proposals/mcpServer.md): the commands that start Konjugate's MCP server with this copy of the app, and the
// folder the server keeps to, made the first time it is shown so Open folder has something to open.
ipcMain.handle('agentConnectionDescribe', async () => {
    const folder = defaultAgentWorkspace();
    return { ...agentConnection({ executable: process.execPath, applicationPath: app.getAppPath(), packaged: app.isPackaged, windowsStore: Boolean(process.windowsStore) }), folder };
});
// Agents on the projects open in this app's windows (src/agentLinkMain.mjs, docs/proposals/mcpServer.md, stage 2): listening from the
// first window on, until the app quits or Settings › AI agents turns it off. Never in --cli mode, which is the server's side.
let agentLinkInstance = null;
// Settings › AI agents › The konjugate command (src/konjugateCommand.mjs): on macOS, `konjugate` on PATH for the app dragged from its
// disk image, as Homebrew's cask gives it, so Claude's plugin for Konjugate, which starts `konjugate --cli mcp`, finds it. Adding and
// removing link /usr/local/bin/konjugate as an administrator, after macOS asks for the password; a cancelled prompt changes nothing.
const konjugateCommandStatus = () => commandStatus({ platform: process.platform, packaged: app.isPackaged, executable: process.execPath, resourcesPath: process.resourcesPath });
async function runAsAdministrator(command, prompt) {
    try {
        await new Promise((resolve, reject) => execFile('/usr/bin/osascript', administratorScript(command, prompt), (error) => (error ? reject(error) : resolve())));
        return true;
    } catch (error) {
        if (cancelledByPerson(error)) return false;
        throw new LocalizedError('settings.agents.command.failed', { reason: String(error?.message ?? error).split('\n').pop() });
    }
}
ipcMain.handle('agentCommandStatus', () => konjugateCommandStatus());
ipcMain.handle('agentCommandAdd', async () => {
    const status = await konjugateCommandStatus();
    if (status.state !== 'missing' && status.state !== 'elsewhere') return status;
    await runAsAdministrator(linkCommand(status.script), t('settings.agents.command.addPrompt'));
    return konjugateCommandStatus();
});
ipcMain.handle('agentCommandRemove', async () => {
    const status = await konjugateCommandStatus();
    if (!(status.state === 'ready' && status.removable)) return status;
    await runAsAdministrator(unlinkCommand(), t('settings.agents.command.removePrompt'));
    return konjugateCommandStatus();
});
ipcMain.handle('agentConnectionOpenFolder', async () => {
    const folder = defaultAgentWorkspace();
    await mkdir(folder, { recursive: true });
    const failure = await shell.openPath(folder);
    if (failure) throw new Error(failure);
    return folder;
});

ipcMain.handle('projectConfirmDiscard', async (event) => {
    // Asked on the window's behalf by another (the twin's opening a demonstration), the prompt is a sheet on a window that may be behind
    // it: brought to the front, so the question is seen.
    const asking = getWindowFromEvent(event);
    if (asking && !asking.isDestroyed()) {
        if (asking.isMinimized()) asking.restore();
        asking.show();
        asking.focus();
    }
    const result = await dialog.showMessageBox(asking, {
        type: 'warning',
        title: t('dialog.discard.title'),
        message: t('dialog.discard.message'),
        detail: t('dialog.discard.detail'),
        buttons: [t('common.cancel'), t('dialog.discard.button')],
        defaultId: 0,
        cancelId: 0
    });
    return result.response === 1;
});

// `signal`, when given, stops the process when it aborts (the code editor's check, superseded or past its time limit), and everything
// it started: Apple's clang runs its compiler (clang -cc1) as a child of its own, which outlives the driver it was started by. So such a
// process starts a process group of its own, and the whole group is stopped (the whole tree on Windows).
function stopProcessTree(child) {
    try {
        if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
        else process.kill(-child.pid, 'SIGKILL');
    } catch {
        child.kill('SIGKILL');
    }
}

function runProcess(command, args, { input, signal, cwd, env } = {}) {
    return new Promise((resolve) => {
        let child;
        try {
            child = spawn(command, args, { ...(signal && process.platform !== 'win32' ? { detached: true } : {}), ...(cwd ? { cwd } : {}), ...(env ? { env } : {}) });
            if (signal) {
                const stop = () => stopProcessTree(child);
                if (signal.aborted) stop();
                else signal.addEventListener('abort', stop, { once: true });
                child.once('close', () => signal.removeEventListener('abort', stop));
            }
        } catch (error) {
            resolve({ code: -1, stdout: '', stderr: error.message });
            return;
        }
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', (error) => resolve({ code: -1, stdout: '', stderr: error.message }));
        child.on('close', (code) => resolve({ code, stdout, stderr }));
        if (input !== undefined) child.stdin.write(input);
        child.stdin.end();
    });
}

// Returns what auto-detection alone would choose, ignoring any stored override — used both
// as resolveCppCompiler()'s fallback and to show the user what "auto-detect" currently means.
async function autoDetectCppCompiler() {
    if (process.platform === 'darwin') {
        const result = await runProcess('xcrun', ['-find', 'clang++']);
        if (result.code === 0 && result.stdout.trim()) return { compiler: result.stdout.trim(), flavor: 'clang' };
    }
    if (process.platform === 'win32') {
        const msvcBin = 'C:\\Program Files\\Microsoft Visual Studio\\18\\Community\\VC\\Tools\\MSVC\\14.51.36231\\bin\\Hostx64\\x64';
        if (existsSync(msvcBin) && !process.env.PATH.includes(msvcBin)) {
            process.env.PATH = msvcBin + ';' + process.env.PATH;
        }
        const candidateCls = [
            'cl.exe',
            'C:\\Program Files\\Microsoft Visual Studio\\18\\Community\\VC\\Tools\\MSVC\\14.51.36231\\bin\\Hostx64\\x64\\cl.exe',
            'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC\\14.40.33807\\bin\\Hostx64\\x64\\cl.exe'
        ];
        for (const candidate of candidateCls) {
            const clResult = await runProcess(candidate, ['/?']);
            if (clResult.code === 0 || clResult.stderr.includes('Microsoft') || clResult.stdout.includes('Microsoft')) {
                return { compiler: candidate, flavor: 'msvc' };
            }
        }
        for (const candidate of ['clang++', 'g++', 'c++']) {
            const result = await runProcess(candidate, ['--version']);
            if (result.code === 0) return { compiler: candidate, flavor: 'clang' };
        }
    }
    return { compiler: 'c++', flavor: 'clang' };
}

// Konjugate's own compiler, Zig (docs/proposals/oneCompilerEveryPlatform.md, Part A), as this installation carries it: unpacked into the
// data folder the first time a build needs it, its progress said in every project window, its cache in the data folder too.
let konjugateZigToolchain = null;
function konjugateZig() {
    if (konjugateZigToolchain) return konjugateZigToolchain;
    const toolchains = join(app.getPath('userData'), 'toolchains');
    // In the strict snap, Zig unpacked in the snap and used in place, its cache in $SNAP_USER_COMMON (src/snapEnvironment.mjs).
    const snap = snapLayout();
    // Zig's cache (each target's libc++ and C runtime, built once) beside the unpacked compiler, for every engine and compiler started.
    process.env.ZIG_GLOBAL_CACHE_DIR ||= snap ? snap.zigCache : join(toolchains, 'zig-cache');
    process.env.ZIG_LOCAL_CACHE_DIR ||= process.env.ZIG_GLOBAL_CACHE_DIR;
    konjugateZigToolchain = createPackedToolchain({
        unpackedDirectory: snap?.zig ?? null,
        pin: zigPin,
        resourcesDirectory: toolchainResourcesDirectory({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, applicationPath: app.getAppPath() }),
        dataDirectory: app.getPath('userData'),
        appVersion: app.isPackaged ? app.getVersion() : null,
        fetchImpl: (...args) => net.fetch(...args),
        // 'ready' is said once its runtime for this computer is built too (warmKonjugateZig).
        onProgress: (progress) => { if (progress.phase !== 'ready') broadcastToolchainProgress(progress); }
    });
    return konjugateZigToolchain;
}

// Zig builds its libc++, libc++abi, libunwind and compiler_rt for a target the first time it builds anything for it, a minute or two.
// That is done here, once per Zig version and this computer's target, right after unpacking and inside the same notice, so the first
// program does not wait without a word; another target warms when something is first built for it. A failure leaves it to that build.
let zigWarming = null;
async function warmKonjugateZig(zig, { prepared }) {
    const target = zigTarget();
    const marker = join(process.env.ZIG_GLOBAL_CACHE_DIR, `.konjugate-warm-${zigPin.version}-${target}`);
    if (existsSync(marker)) {
        if (prepared) broadcastToolchainProgress({ name: zigPin.name, phase: 'ready' });
        return;
    }
    zigWarming ??= (async () => {
        broadcastToolchainProgress({ name: zigPin.name, phase: 'warming' });
        const directory = await mkdtemp(join(tmpdir(), 'konjugateZigWarm-'));
        try {
            await writeFile(join(directory, 'warm.cpp'), '#include <string>\n#include <vector>\nextern "C" int warm() { std::vector<std::string> v{"a"}; try { throw 1; } catch (int) {} return int(v.size()); }\n');
            const built = await runProcess(zig, ['c++', '-target', target, '-std=c++20', '-O1', '-ffp-contract=on', '-shared',
                ...(process.platform === 'win32' ? [] : ['-fPIC']), join(directory, 'warm.cpp'), '-o', join(directory, 'warm.lib')]);
            if (built.code === 0) {
                await mkdir(process.env.ZIG_GLOBAL_CACHE_DIR, { recursive: true });
                await writeFile(marker, `${new Date().toISOString()}\n`);
            } else {
                console.warn(`Warming Konjugate's compiler failed: ${built.stderr.slice(0, 2000)}`); // i18n-ignore: the log; the build that follows says it
            }
        } finally {
            await rm(directory, { recursive: true, force: true });
            broadcastToolchainProgress({ name: zigPin.name, phase: 'ready' });
        }
    })().finally(() => { zigWarming = null; });
    return zigWarming;
}

function broadcastToolchainProgress(progress) {
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('toolchainProgress', progress);
}

// This computer's own C++ compiler when one runs, else null. Asked again after five minutes or a Settings change, so installing one is
// noticed. On a Mac with no developer tools, xcrun finds nothing and /usr/bin/c++ is never run (it would offer to install them).
let computerCompilerCache = null;
async function detectComputerCompiler() {
    if (computerCompilerCache && Date.now() - computerCompilerCache.at < 5 * 60 * 1000) return computerCompilerCache.found;
    const guess = await autoDetectCppCompiler();
    const found = process.platform === 'darwin' && guess.compiler === 'c++' ? null : ((await testToolchainPath('cpp', guess.compiler)).valid ? guess : null);
    computerCompilerCache = { at: Date.now(), found };
    return found;
}

// The C++ compiler to use, where it comes from and why (src/konjugateCompiler.mjs): the Settings choice, else this computer's, else
// Konjugate's. With `prepare` false, Konjugate's compiler is not unpacked here (its compiler is then null and `prepare()` gives it
// when a build needs it, src/engineAdapter.mjs withCompilerReady). A failure to prepare it is said in the windows and falls back to
// today's bare name, so the build says what is missing in its own words.
async function resolveCppCompiler({ prepare = true } = {}) {
    const { cpp } = await providerToolchainStore.get();
    const zig = konjugateZig();
    const prepareZig = async () => {
        const ready = await zig.prepare();
        const executable = zig.executable(ready.directory);
        await warmKonjugateZig(executable, ready);
        return executable;
    };
    try {
        return await chooseCppCompiler({
            choice: cpp.choice, compilerPath: cpp.compilerPath, detectComputer: detectComputerCompiler,
            konjugate: { usable: async () => konjugateZigUsable(await zig.descriptor()), prepare: prepare ? prepareZig : async () => null },
            fallbackComputer: await autoDetectCppCompiler()
        });
    } catch (error) {
        console.warn(`Konjugate's compiler could not be prepared: ${error.message}`); // i18n-ignore: the log; the windows get the code
        broadcastToolchainProgress({ name: zigPin.name, phase: 'failed', code: error.code ?? 'unknown' });
        return { ...(await autoDetectCppCompiler()), source: 'missing', reason: 'konjugateFailed' }; // i18n-ignore: codes, worded by the Settings page
    }
}

async function autoDetectPythonInterpreter() {
    for (const candidate of ['python3', 'python']) {
        if ((await runProcess(candidate, ['--version'])).code === 0) return candidate;
    }
    return null;
}

// Konjugate's Python (src/pythonToolchain.mjs): the one this installation carries, and its environment in the data folder, made the
// first time a Python program runs.
let konjugatePythonInstance = null;
function konjugatePython() {
    // In the strict snap, Python unpacked in the snap and used in place (src/snapEnvironment.mjs).
    const snap = snapLayout();
    konjugatePythonInstance ??= createKonjugatePython({
        directory: join(app.getPath('userData'), 'python'),
        environmentDirectory: konjugatePythonEnvironment(snap),
        shipped: shippedPython({
            unpackedDirectory: snap?.python ?? null,
            resourcesDirectory: toolchainResourcesDirectory({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, applicationPath: app.getAppPath() }),
            dataDirectory: app.getPath('userData'),
            appVersion: app.isPackaged ? app.getVersion() : null,
            fetchImpl: (...args) => net.fetch(...args)
        }),
        // Said in every project window, by the notice Konjugate's compiler uses too (src/renderer/renderer.mjs, #toolchainNotice).
        onProgress: (progress) => broadcastToolchainProgress(progress)
    });
    return konjugatePythonInstance;
}

// Konjugate's Python environment: in the toolchains folder, where the engine makes and finds it too (engine/src/toolchains.cpp,
// readyPython; docs/proposals/engineCommandLine.md, stage 3). One an earlier Konjugate made (in the data folder's python/, or, in the strict
// snap, $SNAP_USER_DATA/python-env) is moved there once, with the packages a person installed in it: an environment finds its Python by
// the absolute path it keeps, and its own files from where it is.
function konjugatePythonEnvironment(snap) {
    const environment = join(engineFolders().toolchains, 'pythonEnvironment');
    const earlier = snap?.pythonEnvironment ?? join(app.getPath('userData'), 'python', 'environment');
    if (!existsSync(environment) && existsSync(earlier)) {
        try {
            mkdirSync(engineFolders().toolchains, { recursive: true });
            renameSync(earlier, environment);
        } catch (error) {
            console.warn(`Konjugate's Python environment could not be moved to ${environment}; it will be made there again: ${error.message}`); // i18n-ignore: the log
        }
    }
    return environment;
}

// Which Python runs programs: the path set in Settings › Providers, else the choice there (Konjugate's, or this computer's), else
// Konjugate's when this installation carries it, else this computer's found on the PATH. { interpreter, source, chosen, fallback }.
async function resolvePython() {
    return choosePython({ python: (await providerToolchainStore.get()).python, konjugate: konjugatePython(), computer: autoDetectPythonInterpreter });
}

// `prepare`: Konjugate's Python is unpacked and its environment made now, if it is the one used, for something about to run it.
async function resolvePythonInterpreter({ prepare = false } = {}) {
    const choice = await resolvePython();
    if (prepare && choice.source === 'konjugate') await konjugatePython().prepare();
    return choice.interpreter;
}

// Changes whenever Konjugate's environment gains or loses a package, or another Python is chosen, so a check kept for a source is
// not reused across it.
let pythonPackagesGeneration = 0;

// This computer's Python, when it has every module named (missing from Konjugate's environment): a person whose programs used it
// before is offered it back rather than installing again. Null when it lacks one, or there is none.
async function computerPythonWith(modules) {
    if (!modules.length) return null;
    const computer = await autoDetectPythonInterpreter();
    if (!computer) return null;
    const answer = await missingModules(computer, modules.map((module) => `import ${module}`).join('\n'));
    return answer && !answer.missing.length ? computer : null;
}

// Runs a candidate compiler/interpreter path with a harmless version-reporting flag to confirm
// it is actually runnable, before it is saved as an override or used to explain a failure.
async function testToolchainPath(kind, path) {
    const trimmed = (path ?? '').trim();
    if (!trimmed) return { valid: false, message: t('main.toolchain.enterPath') };
    if (kind === 'python') {
        const result = await runProcess(trimmed, ['--version']);
        if (result.code === 0) return { valid: true, message: (result.stdout || result.stderr).trim() || t('main.toolchain.pythonFound') };
        return { valid: false, message: result.stderr.trim() || result.stdout.trim() || t('main.toolchain.cannotRun') };
    }
    // Zig (Konjugate's own compiler, or another copy of it) has no --version: `zig version` is its own.
    if (/(^|[\\/])zig(\.exe)?$/i.test(trimmed)) {
        const zigVersion = await runProcess(trimmed, ['version']);
        if (zigVersion.code === 0) return { valid: true, message: `Zig ${zigVersion.stdout.trim()}` }; // i18n-ignore: a program's name and version
    }
    const versionResult = await runProcess(trimmed, ['--version']);
    if (versionResult.code === 0) return { valid: true, message: versionResult.stdout.trim().split('\n')[0] || t('main.toolchain.compilerFound') };
    const helpResult = await runProcess(trimmed, ['/?']);
    if (helpResult.code === 0 || helpResult.stdout.includes('Microsoft') || helpResult.stderr.includes('Microsoft')) {
        return { valid: true, message: t('main.toolchain.msvcFound') };
    }
    return { valid: false, message: versionResult.stderr.trim() || versionResult.stdout.trim() || t('main.toolchain.cannotRun') };
}

async function resolveAppleSdkSysroot() {
    const result = await runProcess('xcrun', ['--show-sdk-path']);
    return result.code === 0 ? result.stdout.trim() : '';
}

function parseCompilerDiagnostics(output, filePath) {
    const clangPattern = /^(.*):(\d+):(\d+):\s+(error|warning|note):\s+(.*)$/;
    const msvcPattern = /^(.*)\((\d+)(?:,(\d+))?\):\s+(error|warning)\s+([A-Z0-9]+):\s+(.*)$/;
    const severityByLevel = { error: 'error', warning: 'warning', note: 'info' }; // i18n-ignore: severity names
    const diagnostics = [];
    for (const rawLine of output.split('\n')) {
        const trimmed = rawLine.trim();
        const clangMatch = trimmed.match(clangPattern);
        if (clangMatch && (clangMatch[1] === filePath || clangMatch[1].endsWith('relationship.cpp'))) {
            diagnostics.push({
                line: Number(clangMatch[2]),
                column: Number(clangMatch[3]),
                severity: severityByLevel[clangMatch[4]] ?? 'error',
                message: clangMatch[5]
            });
            continue;
        }
        const msvcMatch = trimmed.match(msvcPattern);
        if (msvcMatch && (msvcMatch[1] === filePath || msvcMatch[1].endsWith('relationship.cpp'))) {
            diagnostics.push({
                line: Number(msvcMatch[2]),
                column: Number(msvcMatch[3] ?? 1),
                severity: severityByLevel[msvcMatch[4]] ?? 'error',
                message: `${msvcMatch[5]}: ${msvcMatch[6]}`
            });
        }
    }
    return diagnostics;
}

function findMsvcIncludeDirs() {
    const includeDirs = [];
    const vsBases = [
        'C:\\Program Files\\Microsoft Visual Studio',
        'C:\\Program Files (x86)\\Microsoft Visual Studio'
    ];
    for (const vsBase of vsBases) {
        if (!existsSync(vsBase)) continue;
        try {
            for (const year of readdirSync(vsBase)) {
                const yearPath = join(vsBase, year);
                for (const edition of readdirSync(yearPath)) {
                    const msvcPath = join(yearPath, edition, 'VC', 'Tools', 'MSVC');
                    if (existsSync(msvcPath)) {
                        for (const version of readdirSync(msvcPath)) {
                            const inc = join(msvcPath, version, 'include');
                            if (existsSync(inc)) {
                                includeDirs.push(inc);
                                break;
                            }
                        }
                    }
                    if (includeDirs.length) break;
                }
                if (includeDirs.length) break;
            }
        } catch {}
        if (includeDirs.length) break;
    }
    const winKitsBases = [
        'C:\\Program Files (x86)\\Windows Kits\\10\\Include',
        'C:\\Program Files\\Windows Kits\\10\\Include'
    ];
    for (const winKitBase of winKitsBases) {
        if (!existsSync(winKitBase)) continue;
        try {
            const sdks = readdirSync(winKitBase);
            if (sdks.length) {
                const latestSdk = join(winKitBase, sdks[sdks.length - 1]);
                for (const sub of ['ucrt', 'um', 'shared']) {
                    const inc = join(latestSdk, sub);
                    if (existsSync(inc)) includeDirs.push(inc);
                }
                break;
            }
        } catch {}
    }
    return includeDirs;
}

// The compiler and flags the code editor's C++ check uses: what its answers are kept under (src/lintScheduler.mjs) besides the source.
async function cppLintSetup() {
    const { compiler, flavor } = await resolveCppCompiler();
    const includePath = join(cppProviderSdkPath({
        applicationPath: app.getAppPath(), resourcesPath: process.resourcesPath, packaged: app.isPackaged
    }), 'include');
    if (flavor === 'zig') return { compiler, flavor, flags: zigLintFlags(includePath) };
    if (flavor === 'msvc') {
        const msvcIncs = findMsvcIncludeDirs();
        if (!process.env.INCLUDE && msvcIncs.length) {
            process.env.INCLUDE = msvcIncs.join(';');
        }
        return { compiler, flavor, flags: ['/std:c++20', '/EHsc', '/Zs', '/nologo', '/I' + includePath, ...msvcIncs.map((dir) => '/I' + dir)] };
    }
    const flags = ['-std=c++20', '-fsyntax-only', '-I' + includePath];
    if (process.platform === 'darwin') {
        const sysroot = await resolveAppleSdkSysroot();
        if (sysroot) flags.push('-isysroot', sysroot);
    }
    return { compiler, flavor, flags };
}

// Runs syntax checking (-fsyntax-only on Clang/GCC, /Zs on MSVC; with Zig, a compile to an object it throws away), a parse/type-check
// pass that never links or runs a binary, in its own temporary folder (cppCheckCommand), removed afterwards.
async function validateCppSource(source, { signal, setup } = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateProviderCheck-'));
    try {
        const filePath = join(directory, 'relationship.cpp');
        await writeFile(filePath, source ?? '', 'utf8');
        const { compiler, flavor, flags } = setup ?? await cppLintSetup();
        const check = cppCheckCommand({ compiler, flavor, flags, filePath, directory });
        const result = await runProcess(check.command, check.args, { signal, cwd: check.cwd, env: { ...process.env, ...check.env } });
        const output = (result.stderr + '\n' + result.stdout).trim();
        const diagnostics = parseCompilerDiagnostics(output, filePath);
        if (result.code !== 0 && diagnostics.length === 0) {
            diagnostics.push({
                line: 1,
                column: 1,
                severity: 'error',
                message: output || t('main.compiler.exited', { compiler, code: String(result.code) })
            });
        }
        return { valid: result.code === 0, diagnostics };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// The code editor's check of a Python program (src/pythonProgramLint.mjs): ast.parse, then its checks that know the SDK, and compile()'s
// warnings. It never imports or executes the source, which matters because this runs automatically as the user types.
// Then the modules it imports that this Python lacks, each a warning at its import with the package that gives it
// (`missingModules`, desktop only), installable into Konjugate's Python from the editor.
async function validatePythonSource(source, { signal, interpreter } = {}) {
    interpreter ??= await resolvePythonInterpreter({ prepare: true });
    const result = await runProcess(interpreter, ['-c', pythonProgramLintScript], { input: source ?? '', signal });
    if (result.code === 0) {
        try {
            const answer = JSON.parse(result.stdout.trim().split('\n').at(-1));
            if (Array.isArray(answer?.diagnostics)) {
                const imports = answer.valid ? await missingModules(interpreter, source ?? '', { signal }) : null;
                const missing = (imports?.missing ?? []).map((module) => ({ module, package: packageForModule(module), line: imports.lines?.[module] ?? 1 }));
                const konjugate = (await resolvePython()).source === 'konjugate';
                const computerHas = konjugate && missing.length ? Boolean(await computerPythonWith(missing.map((entry) => entry.module))) : false;
                const diagnostics = [...answer.diagnostics, ...missing.map((entry) => ({
                    line: entry.line, column: 1, severity: 'warning',
                    message: t(konjugate ? 'codeEditor.python.notInstalledKonjugate' : 'codeEditor.python.notInstalled', { module: entry.module, package: entry.package })
                }))].sort((a, b) => a.line - b.line || a.column - b.column);
                return { valid: Boolean(answer.valid), diagnostics, ...(missing.length ? { missingModules: missing, canInstall: konjugate, computerHas } : {}) };
            }
        } catch { /* reported below */ }
    }
    const message = (result.stderr.trim() || result.stdout.trim()).split('\n').at(-1) || t('codeEditor.pythonCouldNotCheck');
    return { valid: false, diagnostics: [{ line: 1, column: 1, severity: 'error', message }] };
}

ipcMain.handle('providerEditorOpenWindow', (event, payload) => {
    openProviderEditorWindow(getWindowFromEvent(event), event.sender, payload);
});

// The code editor's check as you type: one process per editor window at a time, killed when a newer keystroke supersedes it, stopped
// after 10 s, and its answers kept by source, compiler and flags (src/lintScheduler.mjs). The toolchain is looked up again at most every
// 30 s, so a changed compiler setting is picked up.
function createProviderEditorLint() {
    let toolchain = null;
    const toolchainFor = (kind) => {
        if (!toolchain || toolchain.at < Date.now() - 30000 || toolchain.generation !== pythonPackagesGeneration) {
            toolchain = { at: Date.now(), generation: pythonPackagesGeneration, cpp: cppLintSetup(), python: resolvePythonInterpreter({ prepare: true }) };
            toolchain.python.catch(() => { toolchain = null; });
            toolchain.cpp.catch(() => { toolchain = null; });
        }
        return kind === 'python' ? toolchain.python : toolchain.cpp;
    };
    return createLintScheduler({
        key: async (request) => {
            if (request.kind === 'python') {
                request.interpreter = await toolchainFor('python');
                return `python|${request.interpreter}|${pythonPackagesGeneration}|${lintHash(request.source)}`;
            }
            request.setup = await toolchainFor('cpp');
            return `cpp|${request.setup.compiler}|${request.setup.flags.join(' ')}|${lintHash(request.source)}`;
        },
        run: (request, signal) => (request.kind === 'python'
            ? validatePythonSource(request.source, { signal, interpreter: request.interpreter })
            : validateCppSource(request.source, { signal, setup: request.setup }))
    });
}
const sharedProviderEditorLint = createProviderEditorLint();

ipcMain.handle('providerEditorValidate', async (event, { source, kind }) => {
    const projectWindow = projectWindowForAuxSender(event, 'providerEditorWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (state && !state.providerEditorLint) state.providerEditorLint = createProviderEditorLint();
    const lint = state?.providerEditorLint ?? sharedProviderEditorLint;
    const answer = await lint.schedule({ kind: kind === 'python' ? 'python' : 'cpp', source: source ?? '' });
    return { ...answer, stats: { ...lint.stats } };
});

// Check program, from the code editor: the program's standard checks, run by the engine (docs/programs.md, "Testing a program").
ipcMain.handle('providerEditorTest', async (_event, { source, kind, request }) => (
    testProgramWithEngine({
        kind, source, inputs: request?.inputs ?? {}, time: Number(request?.time) || 0,
        steps: Math.max(0, Math.min(10000, Math.round(Number(request?.steps) || 0))), stepSize: Math.max(0, Number(request?.stepSize) || 0)
    }, await engineOptions())
));

// The code editor's Ports: the engine's description of a version 2 program (describeProgram). One at a time for each editor window, the
// one a newer request supersedes stopped, kept by source and starting values (src/lintScheduler.mjs).
function createProviderEditorDescribe() {
    return createLintScheduler({
        timeoutMs: 60000,
        key: (request) => `${request.kind}|${lintHash(request.source)}|${lintHash(JSON.stringify(request.inputs))}`,
        run: async (request, signal) => describeProgramWithEngine({ kind: request.kind, source: request.source, inputs: request.inputs },
            { ...await engineOptions(), signal })
    });
}
const sharedProviderEditorDescribe = createProviderEditorDescribe();
ipcMain.handle('providerEditorDescribe', async (event, { source, kind, inputs }) => {
    const projectWindow = projectWindowForAuxSender(event, 'providerEditorWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (state && !state.providerEditorDescribe) state.providerEditorDescribe = createProviderEditorDescribe();
    const describe = state?.providerEditorDescribe ?? sharedProviderEditorDescribe;
    const answer = await describe.schedule({ kind: kind === 'python' ? 'python' : 'cpp', source: source ?? '', inputs: inputs ?? {} });
    if (answer?.superseded) return { available: true, superseded: true };
    if (answer?.timedOut) return { available: false, reason: t('codeEditor.portsSlow') };
    return answer;
});

ipcMain.handle('providerEditorApply', (event, { source, target }) => {
    // This call comes from the provider-editor window itself, not a project window -- find
    // which project window owns it (each can have its own provider editor open now).
    const projectWindow = projectWindowForAuxSender(event, 'providerEditorWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (!state?.providerEditorOwner || state.providerEditorOwner.isDestroyed()) {
        return { applied: false, error: t('main.error.originatingWindowGone') };
    }
    // The project window computes success/failure (e.g. its edge or source term may have been
    // deleted while this editor was open) and reports back over providerEditorApplyResult,
    // since webContents.send() has no built-in reply channel of its own.
    state.pendingProviderApply?.({ applied: false, error: 'Superseded by a newer apply.' });
    return new Promise((resolve) => {
        state.pendingProviderApply = resolve;
        state.providerEditorOwner.send('providerEditorApplied', { source, target: target ?? null });
    });
});

// What the code editor asks of its project window besides Apply (binding a port from Ports), and the project window's answer. Each request
// has its own id; one the project window does not answer in half a minute fails.
const providerEditorRequests = new Map();
let providerEditorRequestCount = 0;
// The assistant's answer to Write it in C++ (setProgram), from the project window into its code editor's draft, when the editor is open
// on that program; the editor is brought forward. Answers whether it went.
ipcMain.handle('providerEditorSendDraft', (event, { target, source }) => {
    const projectWindow = getWindowFromEvent(event);
    const editor = projectWindow && projectWindowState.get(projectWindow)?.providerEditorWindow;
    if (!editor || editor.isDestroyed() || typeof source !== 'string') return false;
    editor.webContents.send('providerEditorDraft', { target: target ?? null, source });
    editor.show();
    editor.focus();
    return true;
});

ipcMain.handle('providerEditorRequest', (event, { action, target, payload }) => {
    const projectWindow = projectWindowForAuxSender(event, 'providerEditorWindow');
    const owner = projectWindow && projectWindowState.get(projectWindow)?.providerEditorOwner;
    if (!owner || owner.isDestroyed()) return { applied: false, error: t('main.error.originatingWindowGone') };
    // Ask the assistant (Write it in C++): its panel is in the project window, which comes forward.
    if (action === 'askAssistant' && !projectWindow.isDestroyed()) projectWindow.focus();
    const id = ++providerEditorRequestCount;
    return new Promise((resolve) => {
        const timer = setTimeout(() => { providerEditorRequests.delete(id); resolve({ applied: false, error: 'The project window did not answer.' }); }, 30000);
        providerEditorRequests.set(id, { resolve, timer, owner: owner.id });
        owner.send('providerEditorRequest', { id, action: String(action ?? ''), target: target ?? null, payload: payload ?? null });
    });
});
ipcMain.on('providerEditorReply', (event, id, result) => {
    const request = providerEditorRequests.get(id);
    if (!request || request.owner !== event.sender.id) return;
    providerEditorRequests.delete(id);
    clearTimeout(request.timer);
    request.resolve(result ?? { applied: false });
});

// Whether the code editor has unsaved changes, told by the editor whenever that changes.
ipcMain.on('providerEditorDirty', (event, dirty) => {
    const projectWindow = projectWindowForAuxSender(event, 'providerEditorWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (state) state.providerEditorDirty = Boolean(dirty);
});
// What the code editor's lint and Check found on a source, handed to its project window for the card's status line.
ipcMain.on('providerEditorStatus', (event, status) => {
    const projectWindow = projectWindowForAuxSender(event, 'providerEditorWindow');
    const owner = projectWindow && projectWindowState.get(projectWindow)?.providerEditorOwner;
    if (!owner || owner.isDestroyed() || typeof status?.source !== 'string') return;
    owner.send('providerEditorStatus', {
        kind: status.kind === 'python' ? 'python' : 'cpp',
        source: status.source,
        problems: Array.isArray(status.problems) ? status.problems.slice(0, 50).map((problem) => ({ line: Number.isInteger(problem?.line) ? problem.line : null, message: String(problem?.message ?? '') })) : [],
        checkPassed: Boolean(status.checkPassed)
    });
});
ipcMain.on('providerEditorCloseAnswer', (event, { requestId, closed }) => {
    const projectWindow = projectWindowForAuxSender(event, 'providerEditorWindow');
    const state = projectWindow && projectWindowState.get(projectWindow);
    if (state?.pendingProviderEditorCloseId === requestId) state.pendingProviderEditorClose?.(Boolean(closed));
});
// The project window closing: its code editor asks first about unsaved changes. True when the project window may close.
ipcMain.handle('providerEditorConfirmClose', (event) => {
    requireProjectWindow(event);
    return askProviderEditorToClose(projectWindowState.get(getWindowFromEvent(event)));
});

ipcMain.on('providerEditorApplyResult', (event, result) => {
    if (!senderIsProjectWindow(event)) return;
    const state = projectWindowState.get(getWindowFromEvent(event));
    state.pendingProviderApply?.(result);
    state.pendingProviderApply = null;
});

// A copied part of a model goes on the clipboard under the raw format the app has always used, so a copy pastes between
// Konjugate versions and windows. Since Electron 45 the clipboard is only read and written asynchronously, but the window
// asks synchronously, so it is answered once the clipboard has replied: always, failure included, because a synchronous
// message left unanswered freezes the window that sent it.
const rawClipboardType = (format) => `electron application/osclipboard;format="${format}"`;
ipcMain.on('clipboardReadBuffer', async (event, format) => {
    try {
        const type = rawClipboardType(format);
        const item = (await clipboard.has(type)) ? (await clipboard.read()).find((entry) => entry.types.includes(type)) : null;
        event.returnValue = item ? Buffer.from(await (await item.getType(type)).arrayBuffer()) : null;
    } catch (error) {
        console.warn('Could not read the clipboard:', error);
        event.returnValue = null;
    }
});

ipcMain.on('clipboardWriteBuffer', async (event, { format, buffer }) => {
    try {
        await clipboard.write([new ClipboardItem({ [rawClipboardType(format)]: new Blob([Buffer.from(buffer)]) })]);
        event.returnValue = true;
    } catch (error) {
        console.warn('Could not write to the clipboard:', error);
        event.returnValue = false;
    }
});

// The defaults for the ownership block of new projects (docs/proposals/modelOwnership.md): kept for the user in their own data folder.
let ownershipDefaultsInstance = null;
const ownershipDefaults = () => (ownershipDefaultsInstance ??= createOwnershipDefaultsStore({ userData: app.getPath('userData') }));
ipcMain.handle('ownershipDefaultsGet', async (event) => {
    requireProjectWindow(event, 'Only a project window can read the ownership defaults.');
    return ownershipDefaults().get();
});
ipcMain.handle('ownershipDefaultsSet', async (event, defaults) => {
    requireProjectWindow(event, 'Only a project window can change the ownership defaults.');
    return ownershipDefaults().set(defaults);
});

// The controller bindings a person keeps (docs/proposals/humanInputBinding.md): in their own data folder, read and changed by a project
// window or a twin's window (each reads its own devices), and every such window told when they change, so a binding made in one drives
// in the others.
let inputBindingsInstance = null;
const inputBindings = () => (inputBindingsInstance ??= createInputBindingsStore({ userData: app.getPath('userData') }));
// The project windows and their twins' windows: the app's own pages that steer a model.
function steeringWindows() {
    return [...projectWindows].flatMap((projectWindow) => [projectWindow, projectWindowState.get(projectWindow)?.twinWindow])
        .filter((window) => window && !window.isDestroyed());
}
function requireSteeringWindow(event) {
    if (!steeringWindows().some((window) => window.webContents === event.sender)) throw new Error('Only a project window or a twin\'s window can use the controller bindings.');
}
ipcMain.handle('inputBindingsGet', async (event) => {
    requireSteeringWindow(event);
    return inputBindings().get();
});
ipcMain.handle('inputBindingsSet', async (event, document) => {
    requireSteeringWindow(event);
    const kept = await inputBindings().set(document);
    for (const window of steeringWindows()) if (window.webContents !== event.sender) window.webContents.send('inputBindingsChanged', kept);
    return kept;
});

// While another of Konjugate's windows has focus (an add-on's 3D view, a guide), the project or twin window last used keeps reading its
// controllers (src/inputFocus.mjs), so a person can drive while watching that window; each steering window is told whether it has them.
// When another application has focus, none does. Looked at again after every focus change, once the change has settled.
let controllerOwner = null;
const controllerHandedTo = new WeakMap();
function updateControllerFocus() {
    const steering = steeringWindows();
    const focused = BrowserWindow.getFocusedWindow();
    const { owner, handedTo } = controllerFocus({ focused: focused && !focused.isDestroyed() ? focused : null, steering, owner: controllerOwner });
    controllerOwner = owner;
    for (const window of steering) {
        const has = window === handedTo;
        if ((controllerHandedTo.get(window) ?? false) === has) continue;
        controllerHandedTo.set(window, has);
        window.webContents.send('inputBindingsFollowFocus', has);
    }
}
function installControllerFocus() {
    app.on('browser-window-focus', () => setTimeout(updateControllerFocus, 0));
    app.on('browser-window-blur', () => setTimeout(updateControllerFocus, 0));
}

// The gamepads and joysticks the computer has connected (src/connectedControllers.mjs), for Settings › Controllers to tell "nothing is
// connected" from "connected, but not used in this window yet". Chromium lists HID devices only to a page asking to choose one, so the
// window asks, in a world of its own apart from its page, and the list it would offer is read here and the choice cancelled: no chooser
// is shown and nothing is granted. One listing at a time; null when it could not be read. The interaction tests see no real device.
let hidListing = null;
let hidListingQueue = Promise.resolve();
function installControllerListing() {
    session.defaultSession.on('select-hid-device', (event, details, callback) => {
        event.preventDefault();
        if (hidListing) { hidListing(details.deviceList ?? []); hidListing = null; }
        callback();
    });
}
function listConnectedControllers(contents) {
    const listing = hidListingQueue.then(() => new Promise((resolve) => {
        const timer = setTimeout(() => { hidListing = null; resolve(null); }, 2000);
        hidListing = (deviceList) => { clearTimeout(timer); resolve(controllersFromHid(deviceList)); };
        contents.executeJavaScriptInIsolatedWorld(1013, [{ code: `navigator.hid ? navigator.hid.requestDevice({ filters: ${JSON.stringify(gamepadHidFilters)} }).then(() => true, () => false) : false` }], true)
            .then((asked) => { if (!asked && hidListing) { clearTimeout(timer); hidListing = null; resolve(null); } }, () => { clearTimeout(timer); hidListing = null; resolve(null); });
    }));
    hidListingQueue = listing.catch(() => null);
    return listing;
}
ipcMain.handle('inputBindingsConnectedControllers', async (event) => {
    requireSteeringWindow(event);
    if (process.argv.includes('--interaction-test')) return [];
    return listConnectedControllers(event.sender);
});
ipcMain.handle('inputBindingsCanOpenBluetoothSettings', (event) => {
    requireSteeringWindow(event);
    return Boolean(bluetoothSettingsUrl(process.platform));
});
ipcMain.handle('inputBindingsOpenBluetoothSettings', async (event) => {
    requireSteeringWindow(event);
    const url = bluetoothSettingsUrl(process.platform);
    if (!url) return false;
    if (process.argv.includes('--interaction-test')) return true;
    await shell.openExternal(url);
    return true;
});

// MIDI controllers are read through Web MIDI, which asks for permission: granted to the app's own project and twin windows (their own
// page, not a frame inside them such as an add-on's), refused to everything else, and never with system-exclusive messages. Every
// other permission is left as Electron decides it without a handler, which is to grant it.
function midiAllowed(webContents, permission, details) {
    if (permission !== 'midi') return false;
    if (details?.isMainFrame === false) return false;
    const url = details?.requestingUrl ?? details?.requestingOrigin ?? webContents?.getURL?.() ?? '';
    return url.startsWith('file:') && steeringWindows().some((window) => window.webContents === webContents);
}
function installMidiPermission() {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
        callback(permission === 'midi' || permission === 'midiSysex' ? midiAllowed(webContents, permission, details) : true);
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => (
        permission === 'midi' || permission === 'midiSysex' ? midiAllowed(webContents, permission, { ...details, requestingOrigin }) : true));
}

const requireToolchainWindow = (event) => requireProjectWindow(event, 'Only a project window can access toolchain settings.');

ipcMain.handle('providerToolchainGet', async (event, kind) => {
    requireToolchainWindow(event);
    const settings = await providerToolchainStore.get();
    const overridePath = kind === 'python' ? settings.python.interpreterPath : settings.cpp.compilerPath;
    if (kind === 'python') {
        const guess = await autoDetectPythonInterpreter();
        return { overridePath, detectedPath: guess && (await testToolchainPath(kind, guess)).valid ? guess : null };
    }
    // The C++ compiler: the choice, this computer's (with what it says it is), Konjugate's, and which one builds now and why. Konjugate's
    // is not unpacked to answer this.
    computerCompilerCache = null;
    const computer = await detectComputerCompiler();
    const banner = computer ? ((await testToolchainPath('cpp', computer.compiler)).message || computer.compiler) : null;
    const zig = await konjugateZig().descriptor();
    const inUse = await resolveCppCompiler({ prepare: false });
    return {
        overridePath, choice: settings.cpp.choice, detectedPath: computer?.compiler ?? null, computerBanner: banner,
        konjugate: zig ? { version: zig.version, usable: konjugateZigUsable(zig) } : null,
        inUse: { source: inUse.source, reason: inUse.reason, compiler: inUse.compiler }
    };
});

ipcMain.handle('providerToolchainSetChoice', async (event, choice) => {
    requireToolchainWindow(event);
    computerCompilerCache = null;
    return (await providerToolchainStore.set('cppChoice', choice)).cpp;
});

ipcMain.handle('providerToolchainSet', async (event, { kind, path }) => {
    requireToolchainWindow(event);
    const trimmed = (path ?? '').trim();
    if (trimmed) {
        const test = await testToolchainPath(kind, trimmed);
        if (!test.valid) throw new Error(test.message || 'That path could not be verified.');
    }
    computerCompilerCache = null;
    const settings = await providerToolchainStore.set(kind, trimmed);
    return kind === 'python' ? settings.python : settings.cpp;
});

ipcMain.handle('providerToolchainTest', async (event, { kind, path }) => {
    requireToolchainWindow(event);
    return testToolchainPath(kind, path);
});

ipcMain.handle('providerToolchainBrowse', async (event, kind) => {
    requireToolchainWindow(event);
    const result = await dialog.showOpenDialog(getWindowFromEvent(event), {
        title: t(kind === 'python' ? 'dialog.selectPython' : 'dialog.selectCompiler'),
        properties: ['openFile'],
        ...(process.platform === 'win32' ? { filters: [{ name: t('dialog.filter.executable'), extensions: ['exe'] }] } : {})
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
});

// Settings › Providers › Python (docs/proposals/oneCompilerEveryPlatform.md, stage 6): which Python is used and why, the choice
// (automatic, Konjugate's, this computer's; a path is "Another…" through providerToolchainSet), and Konjugate's environment's packages.
ipcMain.handle('pythonChoiceGet', async (event) => {
    requireToolchainWindow(event);
    const { python } = await providerToolchainStore.get();
    const konjugate = konjugatePython();
    const used = await resolvePython();
    const computer = await autoDetectPythonInterpreter();
    const computerVersion = computer ? ((await testToolchainPath('python', computer)).message || null) : null;
    return {
        use: python.use ?? '', path: python.interpreterPath ?? '',
        konjugate: { available: konjugate.available(), version: pythonVersion, ready: await konjugate.ready() },
        computer: computer ? { path: computer, version: computerVersion } : null,
        used: { source: used.source, interpreter: used.interpreter, chosen: used.chosen, fallback: used.fallback ?? null }
    };
});

async function choosePythonUse(use) {
    await providerToolchainStore.set('python', '');
    await providerToolchainStore.set('pythonUse', use ?? '');
    pythonPackagesGeneration += 1;
    return true;
}
ipcMain.handle('pythonChoiceSet', async (event, use) => {
    requireToolchainWindow(event);
    return choosePythonUse(use);
});
// The code editor's "Use this computer's Python" (its program's import is there, not in Konjugate's environment).
ipcMain.handle('providerEditorUseComputerPython', async (event) => {
    if (!projectWindowForAuxSender(event, 'providerEditorWindow')) throw new Error('Only a code editor window can choose its Python.'); // i18n-ignore: a bug (any other sender)
    return choosePythonUse('computer');
});

const pythonPackageFiles = /\.(whl|tar\.gz|zip)$/i;

// Installs into Konjugate's environment: packages from PyPI by name, or files chosen on this computer (`files: true` asks which).
// Answers { ok, installed: [{ name, version, requested }], message, canceled }. One install at a time.
let pythonInstall = null;
async function installPythonPackages(event, { packages = [], files = null } = {}) {
    if (pythonInstall) return { ok: false, installed: [], message: t('main.python.busy') };
    const names = [].concat(packages).filter((name) => validPackageName(String(name).split('==')[0]));
    let chosen = [];
    if (files) {
        const answer = await dialog.showOpenDialog(getWindowFromEvent(event), {
            title: t('dialog.selectPythonPackages'), properties: ['openFile', 'multiSelections'],
            filters: [{ name: t('dialog.filter.pythonPackages'), extensions: ['whl', 'gz', 'zip'] }]
        });
        if (answer.canceled || !answer.filePaths.length) return { ok: false, installed: [], message: '', canceled: true };
        chosen = answer.filePaths.filter((path) => pythonPackageFiles.test(path));
        if (!chosen.length) return { ok: false, installed: [], message: t('main.python.notAPackageFile') };
    }
    if (!names.length && !chosen.length) return { ok: false, installed: [], message: t('main.python.nothingToInstall') };
    const konjugate = konjugatePython();
    if (!konjugate.available()) return { ok: false, installed: [], message: t('main.python.notInThisInstallation') };
    const controller = new AbortController();
    pythonInstall = controller;
    try {
        const sender = event.sender;
        const result = await konjugate.install({
            packages: names, files: chosen, signal: controller.signal,
            onProgress: (progress) => { if (!sender.isDestroyed()) sender.send('pythonPackagesProgress', progress); }
        });
        if (result.installed.length) pythonPackagesGeneration += 1;
        if (!result.ok && result.message === 'konjugateMissing') return { ...result, message: t('main.python.notInThisInstallation') };
        return result;
    } catch (error) {
        return { ok: false, installed: [], message: error?.message ?? String(error) };
    } finally {
        pythonInstall = null;
    }
}
// The project the packages were installed for lists them (docs/projectSchema.md `python.packages`), so it offers them where it is opened next.
function reportInstalledForProject(projectWindow, result) {
    const requested = result.installed.filter((entry) => entry.requested).map(({ name, version }) => ({ name, version }));
    if (requested.length && projectWindow && !projectWindow.isDestroyed()) projectWindow.webContents.send('pythonPackagesInstalled', requested);
}
ipcMain.handle('pythonPackagesInstall', async (event, request) => {
    requireToolchainWindow(event);
    const result = await installPythonPackages(event, request);
    if (request?.forProject) reportInstalledForProject(getWindowFromEvent(event), result);
    return result;
});
// The code editor's Install (a program's import Konjugate's Python lacks), for the project whose program it is.
ipcMain.handle('providerEditorInstallPython', async (event, packages) => {
    const projectWindow = projectWindowForAuxSender(event, 'providerEditorWindow');
    if (!projectWindow) throw new Error('Only a code editor window can install a package for its program.'); // i18n-ignore: a bug (any other sender)
    const result = await installPythonPackages(event, { packages });
    reportInstalledForProject(projectWindow, result);
    return result;
});
ipcMain.handle('pythonPackagesCancel', async (event) => {
    requireToolchainWindow(event);
    pythonInstall?.abort();
    return true;
});
ipcMain.handle('pythonPackagesList', async (event) => {
    requireToolchainWindow(event);
    const konjugate = konjugatePython();
    return { available: konjugate.available(), ready: await konjugate.ready(), packages: await konjugate.installed({ all: true }) };
});
ipcMain.handle('pythonPackagesRemove', async (event, name) => {
    requireToolchainWindow(event);
    if (!validPackageName(name)) throw new Error(t('main.python.notAPackageName', { name: String(name) }));
    const answer = await konjugatePython().remove(name);
    pythonPackagesGeneration += 1;
    return answer;
});
// What a package's download is on this computer, from PyPI (its own file, not what it needs besides): { found, version, size } or null.
ipcMain.handle('pythonPackagesSize', async (event, name) => {
    requireToolchainWindow(event);
    return downloadSize(String(name ?? ''));
});
// Which modules the Python programs given import and the Python used lacks: { source, canInstall, missing: [{ module, package }] }.
// Konjugate's Python is made ready only when it is already in use and a source imports something.
ipcMain.handle('pythonMissingModules', async (event, sources) => {
    requireToolchainWindow(event);
    const texts = [].concat(sources ?? []).filter((text) => typeof text === 'string' && /\bimport\b/.test(text));
    const used = await resolvePython();
    const canInstall = used.source === 'konjugate';
    if (!texts.length) return { source: used.source, canInstall, missing: [] };
    let interpreter = used.interpreter;
    if (canInstall) interpreter = await konjugatePython().prepare();
    const answer = await missingModules(interpreter, texts);
    const missing = (answer?.missing ?? []).map((module) => ({ module, package: packageForModule(module) }));
    const computer = canInstall ? await computerPythonWith(missing.map((entry) => entry.module)) : null;
    return { source: used.source, interpreter: used.interpreter, canInstall, missing, ...(computer ? { computerHas: computer } : {}) };
});

// Advanced/expert setting: how C++ relationship providers run relative to the engine process.
// See ProviderExecutionMode in the engine for what each option actually does; '' ("Automatic")
// leaves it to the engine's own default rather than persisting a specific choice, so a future
// change to that default reaches users who never touched this setting.
ipcMain.handle('providerExecutionModeGet', async (event) => {
    requireToolchainWindow(event);
    const settings = await providerToolchainStore.get();
    return { executionMode: settings.executionMode, options: providerExecutionModes };
});

ipcMain.handle('providerExecutionModeSet', async (event, executionMode) => {
    requireToolchainWindow(event);
    const settings = await providerToolchainStore.set('executionMode', executionMode);
    return { executionMode: settings.executionMode };
});

// Whether a configuration's provider needs its key: a provider that needs none (Ollama) never decrypts one, which on macOS
// would ask the Keychain for nothing.
const aiCredentialOptions = (provider) => ({
    useCredential: aiProviderRegistry.descriptors().find((descriptor) => descriptor.id === provider)?.credentialRequired !== false
});
// Every assistant failure is also logged (console.warn prints it in the terminal and records it in the diagnostics panel),
// with whatever the provider said, so a failure the page only summarises can still be read in full. Only messages and
// codes are logged, which never carry a key or token: the registry redacts the credential from what it passes on, and no
// adapter puts a token in a message. A cancel is not a failure and is not logged.
const logAIIssue = (context, error, credential = null) => {
    if (!error || error.name === 'AbortError') return;
    const codes = [error.code, error.status && `HTTP ${error.status}`, error.providerCode].filter(Boolean).join(listSeparator());
    let message = String(error.message ?? error);
    // A provider may repeat a key it refused; the configuration's own is taken out wherever it appears.
    if (typeof credential === 'string' && credential.length >= 8) message = message.replaceAll(credential, '[redacted]');
    // What the provider answered, where an adapter kept it (an error response, which carries no token), redacted the same way.
    let body = typeof error.responseBody === 'string' && error.responseBody.trim() ? error.responseBody.trim() : '';
    if (body && typeof credential === 'string' && credential.length >= 8) body = body.replaceAll(credential, '[redacted]');
    console.warn(`[assistant] ${context}: ${message}${codes ? ` (${codes})` : ''}${body ? `\n  The provider answered: ${body}` : ''}`);
};

// A provider may renew the saved credential on the way (a sign-in's access token refreshed); `onCredential` saves the new one
// over the configuration's. A key typed into a draft is not the saved one, so nothing is saved for it.
const resolveAIConfiguration = async (uuid) => {
    const { configuration } = await aiConfigurationStore.resolve(uuid, { useCredential: false });
    const resolved = await aiConfigurationStore.resolve(uuid, aiCredentialOptions(configuration.provider));
    return { ...resolved, onCredential: (value) => aiConfigurationStore.replaceCredential(resolved.configuration.uuid, value)
        .catch((error) => logAIIssue('saving a renewed sign-in', error)) };
};
const resolveAIDraft = async (configuration, credential) => {
    const resolved = await aiConfigurationStore.resolveDraft(configuration, credential, aiCredentialOptions(configuration?.provider));
    const typed = typeof credential === 'string' && Boolean(credential.trim());
    return { ...resolved, onCredential: typed ? undefined : (value) => aiConfigurationStore.replaceCredential(resolved.configuration.uuid, value)
        .catch((error) => logAIIssue('saving a renewed sign-in', error)) };
};

ipcMain.handle('aiListConfigurations', async (event) => {
    requireProjectWindow(event);
    const result = await aiConfigurationStore.list();
    return { ...result, providers: aiProviderRegistry.descriptors() };
});

ipcMain.handle('aiListDraftModels', async (event, configuration, credential) => {
    requireProjectWindow(event);
    const resolved = await resolveAIDraft(configuration, credential);
    return withAIOperation(event.sender, resolved.configuration.timeoutSeconds,
        (signal) => aiProviderRegistry.listModels({ ...resolved, signal }))
        .catch((error) => { logAIIssue(`listing ${resolved.configuration.provider}'s models`, error, resolved.credential); throw error; });
});

ipcMain.handle('aiSaveConfiguration', async (event, configuration, credential) => {
    requireProjectWindow(event);
    return aiConfigurationStore.save(configuration, credential);
});

ipcMain.handle('aiRemoveConfiguration', async (event, configurationUuid) => {
    requireProjectWindow(event);
    // A signed-in configuration is also signed out at the provider where it can be (ChatGPT revokes its refresh token), within
    // ten seconds and as best it can: it is removed from this computer either way.
    const { configurations } = await aiConfigurationStore.list();
    const removing = configurations.find((item) => item.uuid === configurationUuid);
    if (removing?.credentialSource === 'signIn') {
        await aiConfigurationStore.resolve(configurationUuid)
            .then(({ credential }) => aiProviderRegistry.signOut({ provider: removing.provider, credential, signal: AbortSignal.timeout(10_000) }))
            .catch((error) => { logAIIssue(`signing out of ${removing.provider}`, error); return false; });
    }
    return aiConfigurationStore.remove(configurationUuid);
});

ipcMain.handle('aiSetActiveConfiguration', async (event, configurationUuid) => {
    requireProjectWindow(event);
    return aiConfigurationStore.setActive(configurationUuid);
});

ipcMain.handle('aiTestDraftConnection', async (event, configuration, credential) => {
    requireProjectWindow(event);
    const resolved = await resolveAIDraft(configuration, credential);
    return withAIOperation(event.sender, resolved.configuration.timeoutSeconds,
        (signal) => aiProviderRegistry.testConnection({ ...resolved, signal }))
        .catch((error) => { logAIIssue(`testing the connection to ${resolved.configuration.provider}`, error, resolved.credential); throw error; });
});

// Signing in to a provider in the person's own browser (docs/proposals/assistantSignIn.md), one sign-in at a time, ended
// by Cancel or by its window closing. The key it brings back is kept like a typed one, in the configuration an earlier
// sign-in to that provider made (keeping its name and model) or a new one starting with the model the provider suggests,
// and that configuration is put in use: one click gives a working assistant.
let activeAISignIn = null;
ipcMain.handle('aiSignIn', async (event, provider) => {
    requireProjectWindow(event);
    const descriptor = aiProviderRegistry.descriptors().find((item) => item.id === provider);
    if (!descriptor?.signIn) return { ok: false, error: { message: t('main.signIn.unavailable'), code: 'signInUnavailable' } };
    activeAISignIn?.controller.abort();
    const controller = new AbortController();
    const signIn = { owner: event.sender, controller };
    activeAISignIn = signIn;
    const abort = () => controller.abort();
    event.sender.once('destroyed', abort);
    try {
        const { configurations } = await aiConfigurationStore.list();
        const earlier = configurations.find((item) => item.provider === provider && item.credentialSource === 'signIn');
        // Signing in again renews the earlier sign-in (ChatGPT reuses the client it issued for that account).
        const previous = earlier ? await aiConfigurationStore.resolve(earlier.uuid).then(({ credential }) => credential)
            .catch((error) => { logAIIssue(`reading the earlier ${provider} sign-in`, error); return null; }) : null;
        const { credential, account = '' } = await aiProviderRegistry.signIn({
            provider, signal: controller.signal, openExternal: (url) => shell.openExternal(url),
            hostId: await aiConfigurationStore.hostIdentifier(), previous,
            registeredClientId: await aiConfigurationStore.registeredClient(provider),
            onClientIssued: (clientId) => aiConfigurationStore.rememberRegisteredClient(provider, clientId)
        });
        const configuration = {
            uuid: earlier?.uuid, name: earlier?.name ?? descriptor.name, provider, endpoint: earlier?.endpoint ?? '',
            model: earlier?.model ?? '', timeoutSeconds: earlier?.timeoutSeconds ?? descriptor.defaultTimeoutSeconds,
            think: earlier?.think ?? null, credentialSource: 'signIn', account
        };
        if (!configuration.model) {
            // A model list that does not come is no reason to lose the sign-in: the configuration is kept, and a model chosen on its page.
            const models = await aiProviderRegistry.listModels({
                configuration, credential, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
            }).catch((error) => { logAIIssue(`listing ${provider}'s models after signing in`, error); return []; });
            configuration.model = aiProviderRegistry.suggestModel(provider, models);
        }
        const saved = await aiConfigurationStore.save(configuration, credential);
        await aiConfigurationStore.setActive(saved.uuid);
        return { ok: true, configuration: saved };
    } catch (error) {
        const cancelled = error.name === 'AbortError';
        logAIIssue(`signing in to ${provider}`, error);
        // A client the provider no longer accepts is forgotten, so the next sign-in registers Konjugate again.
        if (error.providerCode === 'invalid_client') await aiConfigurationStore.rememberRegisteredClient(provider, null).catch((cause) => logAIIssue('forgetting a refused client', cause));
        return { ok: false, error: { message: cancelled ? t('main.signIn.cancelled') : localizedMessage(error), code: cancelled ? 'signInCancelled' : error.code ?? 'signInFailed' } };
    } finally {
        event.sender.removeListener('destroyed', abort);
        if (activeAISignIn === signIn) activeAISignIn = null;
    }
});

// The page where a provider's keys are made, from its own descriptor: no other address is opened.
ipcMain.handle('aiOpenKeyPage', async (event, provider) => {
    requireProjectWindow(event);
    const page = aiProviderRegistry.descriptors().find((item) => item.id === provider)?.keyPage;
    if (!page || !page.startsWith('https://')) return false;
    await shell.openExternal(page);
    return true;
});

// The assistant's history (src/assistantHistory.mjs): every conversation, for the person, whichever project it was about.
// The store bounds and checks what it is given; these only make sure a project window asks.
ipcMain.handle('assistantHistoryList', async (event, query) => { requireProjectWindow(event); return assistantHistory.list({ query: typeof query === 'string' ? query.slice(0, 500) : '' }); });
ipcMain.handle('assistantHistoryGet', async (event, id) => { requireProjectWindow(event); return assistantHistory.get(id); });
ipcMain.handle('assistantHistoryFindAnswer', async (event, key) => { requireProjectWindow(event); return assistantHistory.findAnswer(key); });
ipcMain.handle('assistantHistoryCreate', async (event, options) => { requireProjectWindow(event); return assistantHistory.create(options ?? {}); });
ipcMain.handle('assistantHistoryAppendTurn', async (event, id, turn) => { requireProjectWindow(event); return assistantHistory.appendTurn(id, turn); });
ipcMain.handle('assistantHistoryUpdateTurn', async (event, id, turnId, changes) => { requireProjectWindow(event); return assistantHistory.updateTurn(id, turnId, changes); });
ipcMain.handle('assistantHistoryRename', async (event, id, title) => { requireProjectWindow(event); return assistantHistory.rename(id, title); });
ipcMain.handle('assistantHistoryRemove', async (event, id) => { requireProjectWindow(event); return assistantHistory.remove(id); });
ipcMain.handle('assistantHistoryClear', async (event) => { requireProjectWindow(event); return assistantHistory.clear(); });
ipcMain.handle('assistantHistoryUsage', async (event) => { requireProjectWindow(event); return assistantHistory.usage(); });
ipcMain.handle('assistantPromptsList', async (event) => { requireProjectWindow(event); return assistantHistory.listPrompts(); });
ipcMain.handle('assistantPromptsSave', async (event, text) => { requireProjectWindow(event); return assistantHistory.savePrompt(text); });
ipcMain.handle('assistantPromptsRemove', async (event, id) => { requireProjectWindow(event); return assistantHistory.removePrompt(typeof id === 'string' ? id : ''); });
ipcMain.handle('assistantPromptsClear', async (event) => { requireProjectWindow(event); return assistantHistory.clearPrompts(); });
// A checkpoint of the model, kept in its conversation; the history is then kept within its size limit (the least recently used
// conversations' checkpoints first, never this conversation's).
const assistantHistoryLimitBytes = 500 * 1024 * 1024;
ipcMain.handle('assistantHistoryPutSnapshot', async (event, id, documentJson) => {
    requireProjectWindow(event);
    if (typeof documentJson !== 'string') throw new Error('A checkpoint is a model document as JSON.');
    const hash = await assistantHistory.putSnapshot(id, documentJson);
    await assistantHistory.enforceLimit(assistantHistoryLimitBytes, { keep: id }).catch((error) => console.warn(`[assistant] keeping the history within its size: ${error.message}`));
    return hash;
});
ipcMain.handle('assistantHistoryGetSnapshot', async (event, id, hash) => { requireProjectWindow(event); return assistantHistory.getSnapshot(id, hash); });
// A conversation exported as Markdown, from what the history kept, to a file the person chooses.
ipcMain.handle('assistantHistoryExport', async (event, id) => {
    requireProjectWindow(event);
    const conversation = await assistantHistory.get(id);
    const safeName = conversation.title.replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80) || 'Conversation';
    const result = await dialog.showSaveDialog(getWindowFromEvent(event), {
        title: t('dialog.exportConversation'), defaultPath: `${safeName}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }]
    });
    if (result.canceled) return null;
    let path = result.filePath;
    if (!path.toLowerCase().endsWith('.md')) path += '.md';
    await writeFile(path, conversationMarkdown(conversation, { formatTime: (time) => formatDateTime(time) }), 'utf8');
    return { path, fileName: basename(path) };
});
ipcMain.handle('assistantHistoryFork', async (event, id, turnId, options) => {
    requireProjectWindow(event);
    return assistantHistory.fork(id, turnId, { including: options?.including !== false, title: typeof options?.title === 'string' ? options.title : '', startingFrom: options?.startingFrom ?? null });
});
// A fork continued in a new window: a new, unsaved project holding the model at the fork point (`snapshot`, when the conversation
// kept one), with the fork open in its assistant panel and, for a turn to edit and send again, its request in the prompt.
ipcMain.handle('assistantForkInNewWindow', async (event, { conversationId, snapshot = null, prompt = '', regenerate = null } = {}) => {
    requireProjectWindow(event);
    await assistantHistory.get(conversationId);
    if (snapshot !== null && !/^[0-9a-f]{64}$/.test(snapshot)) throw new LocalizedError('main.error.checkpointMissing');
    // A fork made to ask a turn again names that turn; the new window reads it from the history.
    let again = null;
    if (regenerate) {
        const source = await assistantHistory.get(String(regenerate.conversationId ?? ''));
        if (!source.turns.some((turn) => turn.id === regenerate.turnId)) throw new LocalizedError('main.error.turnGone');
        again = { conversationId: source.id, turnId: regenerate.turnId, note: typeof regenerate.note === 'string' ? regenerate.note.slice(0, 1000) : '' };
    }
    createProjectWindow(Promise.resolve({ assistantFork: { conversationId, snapshot, prompt: typeof prompt === 'string' ? prompt.slice(0, 8000) : '', regenerate: again } }));
    return true;
});

// The vendors' own tools found on this computer, and who each is signed in as (docs/proposals/assistantSignIn.md). Given a
// `requestId`, the list so far is sent to the window as 'aiToolsDetected' straight away and as each tool answers, tools not
// answered yet marked `checking`, so a slow tool (Claude Code's status, `agy models`) does not hold the others' rows.
ipcMain.handle('aiDetectTools', async (event, requestId) => {
    requireProjectWindow(event);
    const id = typeof requestId === 'string' ? requestId.slice(0, 100) : '';
    const onUpdate = id ? (tools) => { if (!event.sender.isDestroyed()) event.sender.send('aiToolsDetected', { requestId: id, tools }); } : undefined;
    return aiProviderRegistry.detectTools({ onUpdate });
});

// Installing a vendor's tool, or signing in with it, one task at a time: the person agrees to an install in a native dialog
// that names the installer, what it is printing is sent to the window as it comes (a sign-in may print a link or a code), and
// the tools are looked for again afterwards.
let activeAIToolTask = null;
const runAIToolTask = async (event, provider, task) => {
    activeAIToolTask?.controller.abort();
    const controller = new AbortController();
    const current = { owner: event.sender, controller };
    activeAIToolTask = current;
    const abort = () => controller.abort();
    event.sender.once('destroyed', abort);
    // Every line, not only the latest: a sign-in's link or code must not be skipped for the line after it.
    const onOutput = (line) => {
        if (!event.sender.isDestroyed()) event.sender.send('aiToolProgress', { provider, line: String(line).slice(0, 500) });
    };
    try {
        await task({ signal: controller.signal, onOutput });
        return { ok: true, tools: await aiProviderRegistry.detectTools() };
    } catch (error) {
        logAIIssue(`running ${provider}'s installer or sign-in`, error);
        const cancelled = error.name === 'AbortError';
        return { ok: false, error: { message: cancelled ? t('main.tool.stopped') : localizedMessage(error), code: cancelled ? 'taskCancelled' : error.code ?? 'toolTaskFailed' } };
    } finally {
        event.sender.removeListener('destroyed', abort);
        if (activeAIToolTask === current) activeAIToolTask = null;
    }
};
ipcMain.handle('aiInstallTool', async (event, provider) => {
    requireProjectWindow(event);
    const installer = aiProviderRegistry.toolInstaller(provider);
    if (!installer) return { ok: false, error: { message: t('main.tool.installUnavailable'), code: 'installUnavailable' } };
    const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
        type: 'question', buttons: [t('common.cancel'), t('dialog.install')], defaultId: 1, cancelId: 0,
        message: t('dialog.installNamed', { name: installer.name }), detail: `${installer.notice}\n\n${t('dialog.installer', { source: installer.source })}`
    });
    if (response !== 1) return { ok: false, error: { message: '', code: 'installCancelled' } };
    return runAIToolTask(event, provider, ({ signal, onOutput }) => aiProviderRegistry.installTool({ provider, signal, onOutput }));
});
// `account`: which of the tool's accounts kept in Konjugate (Claude's). Signing in without one adds an account, where the tool
// keeps several: { ok, tools, account } names the account signed in.
const toolAccountOf = (options) => (typeof options?.account === 'string' && options.account ? options.account.slice(0, 64) : undefined);
ipcMain.handle('aiSignInWithTool', async (event, provider, options = {}) => {
    requireProjectWindow(event);
    const account = toolAccountOf(options);
    let signedIn = null;
    const result = await runAIToolTask(event, provider, async ({ signal, onOutput }) => {
        signedIn = await aiProviderRegistry.signInWithTool({ provider, signal, onOutput, account });
    });
    // `inTerminal`: the tool's sign-in was opened in a terminal window (the Antigravity CLI), where the person finishes it.
    return { ...result, account: signedIn?.account ?? account ?? null, inTerminal: signedIn?.inTerminal === true };
});
// Signing out: Konjugate's own sign-in of the tool, never the terminal's.
ipcMain.handle('aiSignOutOfTool', async (event, provider, { thenSignIn = false, account } = {}) => {
    requireProjectWindow(event);
    const which = toolAccountOf({ account });
    return runAIToolTask(event, provider, async ({ signal, onOutput }) => {
        await aiProviderRegistry.signOutOfTool({ provider, signal, account: which });
        if (thenSignIn) await aiProviderRegistry.signInWithTool({ provider, signal, onOutput, account: which });
    });
});
// Forgets one of a tool's accounts, signed out first; it stops being anyone's choice.
ipcMain.handle('aiRemoveToolAccount', async (event, provider, account) => {
    requireProjectWindow(event);
    const which = toolAccountOf({ account });
    return runAIToolTask(event, provider, async ({ signal }) => {
        await aiProviderRegistry.removeToolAccount({ provider, account: which, signal });
        await aiConfigurationStore.forgetToolAccount(provider, which);
    });
});
// Which account the person asks with (`kind` 'last'), or confidential projects use ('confidential'); kept by the app.
ipcMain.handle('aiSetToolAccountChoice', async (event, provider, kind, account) => {
    requireProjectWindow(event);
    return aiConfigurationStore.setToolAccountChoice(String(provider ?? ''), String(kind ?? ''), account === null ? null : kind === 'model' ? String(account ?? '').slice(0, 80) : toolAccountOf({ account }) ?? null);
});
// What each of a vendor tool's model names stands for now, for an account (Claude Code's /usage with each name, which asks nothing).
ipcMain.handle('aiResolveModels', async (event, provider, account) => {
    requireProjectWindow(event);
    try {
        return await aiProviderRegistry.resolveToolModels({ provider: String(provider ?? ''), account: toolAccountOf({ account }), signal: AbortSignal.timeout(60_000) });
    } catch (error) {
        logAIIssue(`reading what ${provider}'s model names stand for`, error);
        return null;
    }
});
// How much of the plan's limits is used, as the tool says (Claude Code's /usage, which asks the model nothing).
ipcMain.handle('aiPlanUsage', async (event, provider, account) => {
    requireProjectWindow(event);
    try {
        return await aiProviderRegistry.planUsage({ provider: String(provider ?? ''), account: toolAccountOf({ account }), signal: AbortSignal.timeout(30_000) });
    } catch (error) {
        logAIIssue(`reading ${provider}'s plan usage`, error);
        return null;
    }
});
ipcMain.handle('aiCancelToolTask', async (event) => {
    requireProjectWindow(event);
    if (!activeAIToolTask || activeAIToolTask.owner !== event.sender) return false;
    activeAIToolTask.controller.abort();
    return true;
});

ipcMain.handle('aiCancelSignIn', async (event) => {
    requireProjectWindow(event);
    if (!activeAISignIn || activeAISignIn.owner !== event.sender) return false;
    activeAISignIn.controller.abort();
    return true;
});

// An earlier proposal the person asked the model to draw on (Ask about this), told to the model after the request: possibly made
// for another model, so to be adapted to this one, never copied.
const maximumReferenceCharacters = 60_000;
function requestWithReference(request, reference) {
    if (reference === undefined || reference === null) return request;
    const body = JSON.stringify({ summary: String(reference.summary ?? '').slice(0, 500), assumptions: Array.isArray(reference.assumptions) ? reference.assumptions.filter((item) => typeof item === 'string').slice(0, 20) : [], operations: Array.isArray(reference.operations) ? reference.operations : [] });
    if (body.length > maximumReferenceCharacters) throw new LocalizedError('main.error.proposalTooLarge');
    return `${request}\n\nREFERENCE PROPOSAL: an earlier proposal the person wants this request to draw on, possibly made for another model. Adapt it to the current model context: refer to the entities the model context has, by their own ids, and use temporary refs for anything new. Do not copy an id from it that the model context does not have.\n${body}`; // i18n-ignore: told to the model, which reads English
}

// Regenerate: the proposals not taken and what should be different (src/aiRemoteProviders.mjs alternativesPrompt), bounded.
function requestWithAlternatives(request, alternatives) {
    if (alternatives === undefined || alternatives === null) return request;
    const earlier = Array.isArray(alternatives.earlier) ? alternatives.earlier.filter((item) => item && typeof item === 'object').slice(-5) : [];
    const note = typeof alternatives.note === 'string' ? alternatives.note.slice(0, 1000) : '';
    if (!earlier.length) throw new LocalizedError('main.error.needsEarlierProposal');
    const text = alternativesPrompt({ earlier, note });
    if (text.length > maximumReferenceCharacters) throw new LocalizedError('main.error.earlierTooLarge');
    return `${request}${text}`;
}

ipcMain.handle('aiGenerateProposal', async (event, { requestUuid, configurationUuid, request, context, history, repair, reference, alternatives, account, model, pictures }) => {
    requireProjectWindow(event);
    if (typeof requestUuid !== 'string' || requestUuid.length > 100) throw new Error('A valid AI request identifier is required.');
    if (typeof request !== 'string' || !request.trim() || request.length > 8000) throw new LocalizedError('main.error.requestLength');
    if (!context || typeof context !== 'object' || JSON.stringify(context).length > 1_000_000) throw new Error('The model context is invalid or too large.');
    if (history !== undefined) {
        const validHistory = Array.isArray(history) && history.length <= 5 &&
            history.every((turn) => turn && typeof turn.request === 'string' && typeof turn.outcome === 'string');
        if (!validHistory || JSON.stringify(history).length > 20_000) throw new Error('The conversation history is invalid or too large.');
    }
    // A proposal the engine rejected, and why, for the model to fix (src/renderer: one round per request).
    if (repair !== undefined && repair !== null) {
        const validRepair = typeof repair === 'object' && typeof repair.error === 'string' && repair.error.length <= 4000;
        if (!validRepair || JSON.stringify(repair.proposal ?? null).length > 1_000_000) throw new Error('The proposal to repair is invalid or too large.');
    }
    // Pages without text, drawn in the window, for a model that reads pictures (docs/proposals/assistantDocuments.md, stage 2).
    const sentPictures = validatePictures(pictures);
    const key = aiRequestKey(event.sender, requestUuid);
    activeAIRequests.get(key)?.controller.abort();
    const resolved = await resolveAIConfiguration(configurationUuid);
    // The account of the tool this request runs as (Claude's), as the panel chose it; the provider refuses one it does not keep.
    const toolAccount = toolAccountOf({ account });
    if (toolAccount) resolved.configuration = { ...resolved.configuration, toolAccount };
    // The model chosen in the panel for a vendor tool (Claude's), in place of the configuration's, for this request.
    if (typeof model === 'string' && /^[a-z0-9][a-z0-9.\-]{0,79}$/.test(model)) resolved.configuration = { ...resolved.configuration, model };
    const controller = new AbortController();
    let expiredBecause = null;
    // The configuration's timeout is how long the model may stay silent, not how long the whole request
    // may take: every sign of life (see the registry's progress) restarts it, and each repair attempt
    // starts a fresh one. A hard maximum still ends a request that never finishes.
    const watchdog = createRequestWatchdog({
        idleSeconds: resolved.configuration.timeoutSeconds,
        onExpire: (reason) => {
            expiredBecause = reason;
            controller.abort();
        }
    });
    const progressToPanel = createLatestThrottle((progress) => {
        if (!event.sender.isDestroyed()) event.sender.send('aiProgress', { requestUuid, ...progress });
    }, 120);
    activeAIRequests.set(key, { owner: event.sender, controller });
    // What the request used, all its attempts together, returned with the answer or the failure (src/assistantUsage.mjs).
    let used = null;
    let answeredBy = '';
    try {
        const proposal = await aiProviderRegistry.generate({
            onUsage: (value, said = {}) => { used = value; answeredBy = said.answeredBy ?? ''; },
            ...resolved, context, request: requestWithAlternatives(requestWithReference(request.trim(), reference), alternatives), history, initialRepair: repair ?? null, signal: controller.signal,
            vary: Boolean(alternatives), pictures: sentPictures,
            onProgress: (progress) => {
                watchdog.touch();
                progressToPanel.push(progress);
            }
        });
        return { ok: true, proposal, usage: used, answeredBy };
    } catch (error) {
        // English for the conversation and the log; the key, where there is one, for the page to show it translated.
        const part = expiredBecause === 'idle'
            ? messagePart('main.assistant.idleTimeout', { seconds: resolved.configuration.timeoutSeconds })
            : expiredBecause === 'maximum'
                ? messagePart('main.assistant.maximumTime', { minutes: maximumRequestSeconds / 60 })
                : error.name === 'AbortError' ? messagePart('main.assistant.cancelled') : typeof error.key === 'string' ? messagePart(error.key, error.values ?? {}) : null;
        const message = part ? englishText(part.messageKey, part.values) : error.message;
        const code = expiredBecause ? 'requestTimedOut' : error.name === 'AbortError' ? 'requestCancelled' : error.code ?? 'providerError';
        if (code !== 'requestCancelled') logAIIssue(`generating a proposal with ${resolved.configuration.provider} (${resolved.configuration.model || 'no model'})`, { message, code, status: error.status, providerCode: error.providerCode }, resolved.credential);
        return { ok: false, error: { message, code, ...(part ? { key: part.messageKey, values: part.values } : {}) }, usage: used, answeredBy };
    } finally {
        watchdog.stop();
        progressToPanel.stop();
        if (activeAIRequests.get(key)?.controller === controller) activeAIRequests.delete(key);
    }
});

// Running a model on this computer through Ollama (docs/proposals/suggestedLocalModels.md). A pull goes on when Settings
// closes, and every project window is told how it goes, so any of them shows it.
const localModels = createLocalModels({ totalMemory: totalmem });
const huggingFaceRepository = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const tellProjectWindows = (channel, value) => {
    for (const window of projectWindows) if (!window.isDestroyed()) window.webContents.send(channel, value);
};
ipcMain.handle('localModelsStatus', async (event, endpoint) => {
    requireProjectWindow(event);
    return { ...(await localModels.status(endpoint)), pulling: localModels.pulling() };
});
ipcMain.handle('localModelsPull', async (event, endpoint, model) => {
    requireProjectWindow(event);
    try {
        const result = await localModels.pull(endpoint, model, (progress) => tellProjectWindows('localModelsPullProgress', progress));
        tellProjectWindows('localModelsPullProgress', { model, status: result.cancelled ? 'cancelled' : 'success', finished: true });
        return { ok: true, ...result };
    } catch (error) {
        tellProjectWindows('localModelsPullProgress', { model, status: 'failed', error: localizedMessage(error), finished: true });
        return { ok: false, error: { message: localizedMessage(error), code: error.code ?? 'pullFailed' } };
    }
});
ipcMain.handle('localModelsCancelPull', async (event, model) => {
    requireProjectWindow(event);
    return localModels.cancelPull(model);
});
ipcMain.handle('localModelsSearchHuggingFace', async (event, query) => {
    requireProjectWindow(event);
    return localModels.searchHuggingFace(query);
});
ipcMain.handle('localModelsHuggingFaceFiles', async (event, repository) => {
    requireProjectWindow(event);
    return localModels.huggingFaceFiles(repository);
});
// The only pages this opens: Ollama's download page, never an installer, and a model's own page on Hugging Face.
ipcMain.handle('localModelsOpenPage', async (event, page) => {
    requireProjectWindow(event);
    if (page === 'ollama') { await shell.openExternal(ollamaDownloadPage); return true; }
    if (typeof page === 'string' && huggingFaceRepository.test(page)) { await shell.openExternal(`https://huggingface.co/${page}`); return true; }
    return false;
});

// Whether a configuration's model reads pictures, for the window to send it pages without text or tell the person they were skipped.
// False when the configuration cannot be resolved or the provider cannot say.
ipcMain.handle('aiReadsImages', async (event, configurationUuid, { model } = {}) => {
    requireProjectWindow(event);
    try {
        const resolved = await resolveAIConfiguration(configurationUuid);
        if (typeof model === 'string' && /^[a-z0-9][a-z0-9.\-]{0,79}$/.test(model)) resolved.configuration = { ...resolved.configuration, model };
        return await withAIOperation(event.sender, 20, (signal) => aiProviderRegistry.readsImages({ ...resolved, signal }));
    } catch {
        return false;
    }
});

ipcMain.handle('aiCancelRequest', async (event, requestUuid) => {
    requireProjectWindow(event);
    const key = aiRequestKey(event.sender, requestUuid);
    const active = activeAIRequests.get(key);
    if (!active || active.owner !== event.sender) return false;
    active.controller.abort();
    activeAIRequests.delete(key);
    return true;
});

// The folder of the project a window has open, for its node programs' file and folder settings (docs/proposals/solverPlugins.md,
// recommendation 2); null for another window, or a project not saved yet.
const projectDirectoryOf = (event) => {
    const window = event?.sender ? BrowserWindow.fromWebContents(event.sender) : null;
    const path = window ? projectWindowState.get(window)?.currentProjectPath : null;
    return path ? dirname(path) : null;
};

// The folders the engine finds installed plugins and Konjugate's toolchains in, and keeps its program builds in (docs/proposals/
// engineCommandLine.md, Folders): the app's own, which the engine on its own uses too (engine/src/runFolders.cpp). Given to every engine
// command that reads a model, and by the command line's launcher (src/cliLauncher.mjs).
function engineFolders() {
    const { library, toolchains, cache } = appFolders(app.getPath('userData'));
    return { library, toolchains, cache };
}

const engineOptions = async (event = null) => {
    const python = await resolvePython();
    const settings = await providerToolchainStore.get();
    // Zig's cache folder for the engines started (ZIG_GLOBAL_CACHE_DIR, set once: konjugateZig).
    konjugateZig();
    const packagesDirectory = engineFolders().library;
    const disabledExtensionKeys = await extensionStateStore.list();
    // A plugin that needs a newer Konjugate is never run: a model that references it gets the reason, not a missing-file error.
    const incompatiblePluginKeys = Object.fromEntries([...(await incompatiblePackages())]
        .filter(([key]) => key.startsWith('plugin:'))
        .map(([key, verdict]) => [key, { required: verdict.required, running: verdict.running }]));
    return {
        applicationPath: app.getAppPath(),
        resourcesPath: process.resourcesPath,
        packaged: app.isPackaged,
        pluginDirectory: packagesDirectory,
        projectDirectory: projectDirectoryOf(event),
        disabledPluginKeys: disabledExtensionKeys,
        incompatiblePluginKeys,
        // Same root as plugins above. An FMU is not switched off on its own (its node is), so an "fmu:" key an older Konjugate left in
        // the shared disabled-extension list is not read.
        fmuDirectory: packagesDirectory,
        folders: engineFolders(),
        // Unpacking Konjugate's compiler or Python for a run, said in every project window as when the app did it.
        onToolchainProgress: (progress) => broadcastToolchainProgress(progress),
        providerToolchains: {
            // Settings › Providers, from which the engine chooses the compiler and Python and makes them ready when the work needs them
            // (engine/src/toolchains.cpp; buildProvidersConfiguration in src/engineAdapter.mjs).
            settings,
            // The Python a tutorial's or an extension's module check asks about (tutorialCheckPython, launcherCheckPython), not a run's:
            // `prepare` makes Konjugate's ready first, as the engine does for a run.
            python: {
                interpreterPath: python.interpreter ?? '', chosen: python.source === 'another' || python.chosen, source: python.source,
                ...(python.source === 'konjugate' ? { prepare: () => konjugatePython().prepare() } : {})
            }
        }
    };
};

const launcherHost = registerLauncherHandlers({
    ipcMain, dialog, BrowserWindow, app, screen, currentDir, iconPath: appIconPath, projectWindows, projectWindowState, installCustomWindowState,
    auxiliaryWindowBounds, auxiliaryWindowPresentation, engineOptions, decodeProjectForRenderer, addonRegistry, inferWithEngine, shell,
    atomicWriteFile, announceComponentFileChanged
});

const cliUsage = 'Usage: konjugate --cli run <project.kjt> [--target-time <seconds>] [--configuration <name|id|file.json>] '
    + '[--record-array-parts] [--output-csv <file>] [--output-kjt <file>] [--report <file.json>]\n'
    + '       konjugate --cli validate <project.kjt> [--report <file.json>]\n'
    + '       konjugate --cli cat <project.kjt>\n'
    + '       konjugate --cli mcp [--workspace <folder>]\n'
    + pushCliUsage.replace(/^Usage: /, '       ');

// Konjugate's MCP server (docs/proposals/mcpServer.md), started by an agent's client: the protocol on standard input and output until the
// client closes it, with the app's engine. Settings › AI agents shows the command (src/mcpServer/connection.mjs).
async function runMcpServerCli(args) {
    // A client keeps it running for the whole of a session, so it is not an app in the Dock.
    app.dock?.hide();
    // Shared with plain Node's bin/konjugate-mcp.mjs, which starts the same server without the app.
    const { keepStandardOutputForProtocol, runMcpServer } = await import('./mcpServer/launch.mjs');
    keepStandardOutputForProtocol();
    providerToolchainStore = createProviderToolchainStore({ directory: join(app.getPath('userData'), 'providers') });
    extensionStateStore = createExtensionStateStore({ directory: join(app.getPath('userData'), 'packages') });
    // On Windows, Electron gives its main process an empty stand-in for process.stdin, which ends at once, though the client's pipe
    // is there: it is read through its descriptor instead (measured with Electron 45.6.0 on Windows 11).
    const input = process.platform === 'win32' ? createReadStream(null, { fd: 0 }) : process.stdin;
    return runMcpServer({
        argv: args, input, applicationPath: app.getAppPath(), engineOptions: () => engineOptions(), userData: app.getPath('userData'),
        openFile: async (path) => {
            const failure = await shell.openPath(path);
            if (failure) throw new Error(`The file could not be opened: ${failure}`);
        }
    });
}

// Runs entirely inside app.whenReady() (see the branch there) -- never creates a BrowserWindow,
// and always ends in app.exit(code) rather than leaving the process running or calling the
// graceful app.quit(), since a CLI invocation is a one-shot batch job, not a long-lived instance.
async function runCliMode() {
    const cliArgs = process.argv.slice(process.argv.indexOf('--cli') + 1);
    const subcommand = cliArgs[0];
    // The push service in the foreground, for a lab computer with no screen (src/pushCli.mjs), with the app's own keys.
    if (subcommand === 'serve') {
        app.exit(await runPushCli(cliArgs.slice(1), { directory: pushKeysDirectory() }));
        return;
    }
    if (subcommand === 'mcp') {
        app.exit(await runMcpServerCli(cliArgs.slice(1)));
        return;
    }
    // `cat` is the engine's (src/cliLauncher.mjs; docs/proposals/engineCommandLine.md, stage 4): here only when there is no engine.
    if (subcommand === 'cat') {
        const [, inputPath, ...rest] = cliArgs;
        app.dock?.hide();
        if (!inputPath || rest.length > 0) {
            console.error(cliUsage);
            app.exit(2);
            return;
        }
        console.error('ENGINE_UNAVAILABLE: The simulation engine is unavailable.');
        app.exit(1);
        return;
    }
    const { positionals, flags } = splitCliArgs(cliArgs.slice(1));
    const inputPath = positionals[0];
    if (!subcommand || !inputPath || !['run', 'validate'].includes(subcommand)) {
        console.error(cliUsage);
        app.exit(2);
        return;
    }
    // A project the engine hands back (src/cliLauncher.mjs: one the app still prepares itself) runs here, as the engine's own `run` and
    // `validate` would run it (docs/engineCli.md): the same refusals, `CODE: message` on standard error and in a --report, and the same
    // outputs, with --cli's exit codes.
    const report = typeof flags.report === 'string' ? flags.report : null;
    const writeReport = (answer) => (report ? atomicWriteFile(report, `${JSON.stringify(answer, null, 2)}\n`) : Promise.resolve());
    const refuse = async (code, message, values, exitCode) => {
        console.error(`${code}: ${message}`);
        await writeReport({ ok: false, code, message, values }).catch((error) => console.error(`OUTPUT_UNWRITABLE: Could not write "${report}": ${error.message}.`));
        app.exit(exitCode);
    };

    providerToolchainStore = createProviderToolchainStore({ directory: join(app.getPath('userData'), 'providers') });
    extensionStateStore = createExtensionStateStore({ directory: join(app.getPath('userData'), 'packages') });

    let bundle;
    try {
        // KONJUGATE_PASSWORD, not a --password flag, matching the engine's own CLI convention
        // for the same input -- a password never belongs in shell history or a process list.
        bundle = await decodeProjectBundle(await readFile(inputPath), { password: process.env.KONJUGATE_PASSWORD });
        requireAppBundleContent(bundle, createProjectFileError);
        // FMUs the project keeps, installed where this computer does not have them, so the run can resolve them (stage 8).
        if (bundle.attachments?.length) bundle.content = (await installProjectAttachments(join(app.getPath('userData'), 'packages'), bundle.content, bundle.attachments)).content;
    } catch (error) {
        // The engine's codes (engine/src/projectContainer.cpp) are the app's own (src/projectFile.mjs); a file that is not there, or
        // cannot be read at all, is the engine's INPUT_NOT_FOUND.
        const unreadable = typeof error.syscall === 'string';
        await refuse(error instanceof ProjectFileError ? error.code : unreadable ? 'INPUT_NOT_FOUND' : 'CORRUPT_PAYLOAD',
            `Could not read or decode "${inputPath}": ${error.message}`, { path: inputPath }, 1);
        return;
    }
    // A feature this version does not know is refused by name, as the app refuses it at open (src/projectRequirements.mjs).
    const unknownRequirement = unknownProjectRequirement(bundle.document ?? JSON.parse(bundle.content));
    if (unknownRequirement !== null) {
        await refuse('UNKNOWN_REQUIREMENT', englishText('projectFile.document.unknownRequirement', { feature: unknownRequirement }), { feature: unknownRequirement }, 1);
        return;
    }
    // A node program's file and folder settings are found from the project's folder, as in the app.
    const options = { ...await engineOptions(), projectDirectory: dirname(resolve(inputPath)) };

    if (subcommand === 'validate') {
        const outcome = await validateWithEngine(bundle.content, options);
        if (!outcome.available) {
            await refuse('ENGINE_UNAVAILABLE', 'The simulation engine is unavailable.', {}, 1);
            return;
        }
        if (report) {
            try {
                await writeReport(outcome.report);
            } catch (error) {
                await refuse('OUTPUT_UNWRITABLE', `Could not write "${report}": ${error.message}.`, { path: report, reason: error.message }, 1);
                return;
            }
        } else {
            console.log(JSON.stringify(outcome.report, null, 2));
        }
        app.exit(outcome.report.valid ? 0 : 2);
        return;
    }

    const document = JSON.parse(bundle.content);
    const runConfigurations = Array.isArray(document.runConfigurations) ? document.runConfigurations : [];
    const requested = typeof flags.configuration === 'string' ? flags.configuration : undefined;
    let runConfiguration = matchRunConfiguration(runConfigurations, document.activeRunConfigurationId, requested);
    // A run configuration of its own, in a file, as the engine's low-level `run` takes one.
    if (!runConfiguration && /\.json$/i.test(requested) && existsSync(requested)) {
        try {
            runConfiguration = JSON.parse(await readFile(requested, 'utf8'));
            if (!runConfiguration || typeof runConfiguration !== 'object' || Array.isArray(runConfiguration)) throw new Error('it does not hold a JSON object');
        } catch (error) {
            await refuse('CONFIGURATION_UNREADABLE', `The run configuration "${requested}" could not be read: ${error.message}.`, { configuration: requested, reason: error.message }, 1);
            return;
        }
    }
    if (!runConfiguration) {
        await refuse('CONFIGURATION_NOT_FOUND', `No run configuration named or numbered "${requested}".`, { configuration: requested }, 2);
        return;
    }
    // --target-time, or the chosen configuration's own target time.
    const givenTime = flags['target-time'];
    const ownTime = typeof runConfiguration.targetTime === 'number' && Number.isFinite(runConfiguration.targetTime) && runConfiguration.targetTime > 0 ? runConfiguration.targetTime : null;
    const targetTime = givenTime === undefined ? ownTime : typeof givenTime === 'string' && givenTime.trim() ? Number(givenTime) : NaN;
    if (givenTime === undefined && targetTime === null) {
        await refuse('TARGET_TIME_REQUIRED', `--target-time <seconds> (a positive number) is required for run: the run configuration "${runConfiguration.name}" gives none.`,
            { configuration: String(runConfiguration.name) }, 2);
        return;
    }
    if (!Number.isFinite(targetTime) || targetTime <= 0) {
        await refuse('TARGET_TIME_INVALID', `--target-time <seconds> (a positive number) is required for run, not "${givenTime === true ? '' : givenTime}".`,
            { given: givenTime === true ? '' : String(givenTime) }, 2);
        return;
    }

    const configuration = {
        ...runConfiguration,
        targetTime,
        pacing: { mode: 'fastest' },
        ...(flags['record-array-parts'] !== undefined ? { recordArrayParts: flags['record-array-parts'] !== 'false' } : {})
    };
    console.log(`Running "${inputPath}" with configuration "${runConfiguration.name}" for ${targetTime}s of simulated time...`);
    // The engine's failure as it said it (`CODE: message`), or said as one.
    const failed = async (error) => {
        // A plugin the engine refused, by the code the engine's own run gives it (PLUGIN_NOT_INSTALLED, ...).
        if (error instanceof PluginResolutionError) {
            await refuse(error.code, error.message, error.values ?? {}, 1);
            return;
        }
        const [, code = 'ENGINE_FAILURE', message = error.message] = /^([A-Z][A-Z_]*): ([\s\S]*)$/.exec(error.message.trim()) ?? [];
        await refuse(code, message, { reason: error.message }, 1);
    };
    let execution;
    try {
        execution = await startEngineRun(
            // The project as it is: the engine prepares it, its in ports' test signals applied too (docs/proposals/engineCommandLine.md, stage 2).
            JSON.stringify(document), configuration, options,
            // Written out whole as a CSV: read as typed columns, no checkpoint (docs/proposals/largerProjects.md, recommendation 15).
            { retainResult: true, shape: 'columns', checkpoints: 'none' }
        );
    } catch (error) {
        await failed(error);
        return;
    }
    if (!execution.available) {
        await refuse('ENGINE_UNAVAILABLE', 'The simulation engine is unavailable.', {}, 1);
        return;
    }

    let result;
    try {
        result = await execution.completion;
    } catch (error) {
        await execution.cleanup();
        await failed(error);
        return;
    }

    const written = [];
    const output = async (path, bytes) => {
        await atomicWriteFile(path, await bytes());
        written.push(path);
        console.log(`Wrote ${path}`);
    };
    let writing = null;
    try {
        if (flags['output-kjt']) {
            writing = flags['output-kjt'];
            await output(writing, async () => encodeProjectFile(stampProjectContent(bundle.content, { version: app.getVersion() }), { result: await readFile(execution.resultPath), attachments: bundle.attachments?.length ? bundle.attachments : null }));
        }
        if (flags['output-csv']) {
            writing = flags['output-csv'];
            await output(writing, async () => resultSignalsToCsv(result, projectDocumentSignals(document)));
        }
        if (!flags['output-kjt'] && !flags['output-csv']) {
            console.log('Simulation completed. Pass --output-kjt and/or --output-csv to save the result.');
        }
        writing = report;
        await writeReport({ ok: true, configuration: String(runConfiguration.name), targetTime, samples: result.sampleCount ?? result.times?.length ?? 0, written });
    } catch (error) {
        await execution.cleanup();
        await refuse('OUTPUT_UNWRITABLE', `Could not write "${writing}": ${error.message}.`, { path: String(writing), reason: error.message }, 1);
        return;
    }
    await execution.cleanup();
    app.exit(0);
}

ipcMain.handle('engineCapabilities', async () => getEngineCapabilities(await engineOptions()));

// `supersede` names a stream of validations of the same thing (the canvas passes 'model'): a new
// request cancels that window's previous one still in flight, whose result would only be thrown
// away. A validation cancelled that way, or because its window closed, resolves to
// { cancelled: true } -- a cancellation is an outcome, not an engine failure. Real failures still
// reject.
// A model for the engine: its text, or a model too large for one text sent in parts as Save sends one (projectTransferBegin), taken here as
// its document, which the engine is given in the form it fits (validateWithEngine, startEngineRun).
const engineContentOf = (given, event) => (typeof given === 'string' ? given : takeSavedProjectTransfer(given?.transfer, event.sender.id));

ipcMain.handle('engineValidate', async (event, given, { supersede = null } = {}) => {
    const content = engineContentOf(given, event);
    if (supersede) {
        for (const previous of activeValidationOperations) {
            if (previous.owner === event.sender && previous.supersede === supersede) previous.controller.abort();
        }
    }
    const active = { owner: event.sender, supersede, controller: new AbortController(), completion: null };
    activeValidationOperations.add(active);
    try {
        active.completion = validateWithEngine(content, { ...await engineOptions(event), signal: active.controller.signal });
        return await active.completion;
    } catch (error) {
        if (active.controller.signal.aborted) return { cancelled: true };
        throw error;
    } finally {
        activeValidationOperations.delete(active);
    }
});

// Post-run phase's "Check convergence" action (docs/proposals/numericalStabilityDiagnostics.md)
// -- unlike validate/infer/fit above, this isn't tracked in an active-operations set with its own
// AbortController: checkSubstepConvergence() has no cancellation support internally (each of its
// sequential engine re-runs completes before the next starts), so there is nothing a signal could
// actually interrupt yet. Accepted for now as a real, not faked, limitation of this first version.
ipcMain.handle('engineCheckSubstepConvergence', async (event, content, runConfiguration, nodeIds) =>
    checkSubstepConvergenceWithEngine(content, runConfiguration, nodeIds, await engineOptions(event)));

ipcMain.handle('engineInfer', async (event, csvContent, config) => {
    const active = { owner: event.sender, controller: new AbortController(), completion: null };
    activeInferenceOperations.add(active);
    try {
        active.completion = inferWithEngine(csvContent, config, { ...await engineOptions(), signal: active.controller.signal });
        return await active.completion;
    } finally {
        activeInferenceOperations.delete(active);
    }
});

// A fit reports after every simulation, which for a quick model is many a second: they are handed to the window in batches, so
// the plot gets every point without a message for each. `engineFitStop` asks the running fit to end now and report the best it found.
ipcMain.handle('engineFit', async (event, content, csvContent, config) => runFit(event.sender, content, csvContent, config));
// A fit for a window (its progress sent to it), stopped if the window goes.
async function runFit(owner, content, csvContent, config) {
    const active = { owner, controller: new AbortController(), completion: null, requestStop: null };
    activeFittingOperations.add(active);
    let batch = [];
    let flushTimer = null;
    const flush = () => {
        flushTimer = null;
        if (batch.length && !owner.isDestroyed()) owner.send('engineFitProgress', batch);
        batch = [];
    };
    try {
        active.completion = fitWithEngine(content, csvContent, config, {
            ...await engineOptions({ sender: owner }),
            signal: active.controller.signal,
            onStart: ({ requestStop }) => { active.requestStop = requestStop; },
            onProgress: (progress) => {
                batch.push(progress);
                flushTimer ??= setTimeout(flush, 250);
            }
        });
        return await active.completion;
    } finally {
        if (flushTimer) clearTimeout(flushTimer);
        flush();
        activeFittingOperations.delete(active);
    }
}
ipcMain.handle('engineCheckObjective', async (event, objective) => checkObjectiveWithEngine(objective, await engineOptions()));

// Sampling a part for its fitted version (docs/proposals/fittedParts.md, recommendations 4 and 5): each run a test bench of the part alone
// run by the engine, as many at once as there are cores, each finished one sent to the window at once ('fittedPartSampled'), so a stop
// keeps what finished and a later sampling runs only the rest. `part` names it ({ kind: 'node', nodeId } and so on, src/fittedBench.mjs);
// `fitted` is its fitted object, with the plan and the samples it has.
ipcMain.handle('fittedPartSample', async (event, content, part, fitted, settings = {}) => {
    const owner = event.sender;
    const active = { owner, controller: new AbortController(), completion: null };
    activeSamplingOperations.add(active);
    try {
        const document = typeof content === 'string' ? JSON.parse(content) : content;
        // `settings.concurrency`: runs at once, one per core unless said (Time a run asks for one at a time).
        // `settings.measureMemory`: each sample sent to the window says the memory its run took (Time a run asks for it).
        const concurrency = Number.isInteger(settings?.concurrency) && settings.concurrency > 0 ? { concurrency: settings.concurrency } : {};
        active.completion = samplePart({ document, part, fitted, ...concurrency, measureMemory: settings?.measureMemory === true, options: await engineOptions(event), signal: active.controller.signal,
            onSample: (sample) => { if (!owner.isDestroyed()) owner.send('fittedPartSampled', sample); } });
        return await active.completion;
    } finally {
        activeSamplingOperations.delete(active);
    }
});
// No more runs start; the ones under way finish and are kept.
ipcMain.handle('fittedPartSampleStop', (event) => {
    const operations = [...activeSamplingOperations].filter((active) => active.owner === event.sender);
    for (const active of operations) active.controller.abort();
    return operations.length > 0;
});
// What the computer could give the runs now: its free memory (src/processTreeMemory.mjs) and its cores.
ipcMain.handle('fittedPartCapacity', async () => ({ available: await availableMemory(), cores: availableParallelism() }));
// The engine's fit of a part's samples (fitTable): every output's candidates and the preselected one.
ipcMain.handle('fittedPartFit', async (event, fitted, settings) => fitPartSamples({ fitted, settings, options: await engineOptions() }));

// The code editor's Test for a tuning objective written as a program (src/objectiveTest.mjs): the program run once on the trial the
// project window gives, as a tuning runs it, in the objective SDK's own process (a Python one as `python -m konjugate.objective`, a C++
// one built against include/konjugate/objectiveProgram.hpp with src/objectiveProgramMain.cpp, as the engine builds it). Answers
// { available, ok, value, reports, message, line }.
async function testObjectiveProgram({ language, source, run }) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateObjectiveTest-'));
    const paths = { applicationPath: app.getAppPath(), resourcesPath: process.resourcesPath, packaged: app.isPackaged };
    let program = null;
    try {
        let command;
        let args;
        let environment = process.env;
        const fileName = language === 'python' ? 'objective.py' : 'objective.cpp';
        const sourcePath = join(directory, fileName);
        await writeFile(sourcePath, source ?? '', 'utf8');
        if (language === 'python') {
            command = await resolvePythonInterpreter({ prepare: true });
            args = ['-m', 'konjugate.objective', sourcePath];
            const sdk = pythonProviderSdkPath(paths);
            environment = { ...process.env, PYTHONPATH: process.env.PYTHONPATH ? `${sdk}${delimiter}${process.env.PYTHONPATH}` : sdk };
        } else {
            const sdk = cppProviderSdkPath(paths);
            const { compiler, flavor, flags } = await cppLintSetup();
            const artifact = join(directory, process.platform === 'win32' ? 'objective.exe' : 'objective');
            const glue = join(sdk, 'src', 'objectiveProgramMain.cpp');
            const buildArgs = flavor === 'msvc'
                ? ['/std:c++20', '/O1', '/EHsc', '/nologo', ...flags.filter((flag) => flag.startsWith('/I')), sourcePath, glue, `/Fe${artifact}`]
                : objectiveBuildArguments(flavor, flags, [sourcePath, glue, '-o', artifact]);
            const built = await runProcess(compiler, buildArgs, { cwd: directory });
            if (built.code !== 0) {
                const output = `${built.stderr}\n${built.stdout}`.trim();
                const first = parseCompilerDiagnostics(output, sourcePath).find((diagnostic) => diagnostic.severity === 'error');
                return { available: true, ok: false, message: first?.message ?? (output || t('main.objective.didNotCompile')), line: first?.line ?? null };
            }
            command = artifact;
            args = [];
        }
        const answer = await new Promise((resolve) => {
            let child;
            try { child = spawn(command, args, { env: environment, cwd: directory }); } catch (error) { resolve({ failed: error.message }); return; }
            program = child;
            let received = Buffer.alloc(0);
            let stderr = '';
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try { child.stdin.end(); } catch { /* gone */ }
                setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 1000);
                resolve(value);
            };
            const timer = setTimeout(() => finish({ failed: 'The objective program did not answer within 30 s.', stderr }), 30000);
            child.stdout.on('data', (chunk) => {
                received = Buffer.concat([received, chunk]);
                if (received.length >= 4) {
                    const size = received.readUInt32BE(0);
                    if (received.length >= 4 + size) finish({ bytes: new Uint8Array(received.subarray(4, 4 + size)), stderr });
                }
            });
            child.stderr.on('data', (chunk) => { stderr += chunk; });
            child.on('error', (error) => finish({ failed: error.message, stderr }));
            child.on('close', (code) => finish({ failed: `The objective program stopped (exit code ${code}) without an answer.`, stderr }));
            child.stdin.on('error', () => { /* it stopped before reading: said on close */ });
            child.stdin.write(Buffer.from(frame(encodeObjectiveRunRequest(run ?? {}))));
        });
        if (answer.bytes) {
            const result = decodeObjectiveRunResult(answer.bytes);
            return { available: true, ok: result.ok, value: result.value, reports: result.reports, message: result.message,
                line: result.ok ? null : objectiveErrorLine(`${answer.stderr}\n${result.message}`, fileName) };
        }
        const said = String(answer.stderr ?? '').trim().split('\n').filter(Boolean);
        return { available: true, ok: false, message: said.at(-1) || answer.failed, line: objectiveErrorLine(answer.stderr, fileName) };
    } finally {
        // The program's folder goes once the program has: Windows will not remove the folder a running process works in (EBUSY), which
        // once turned an objective's answer into "The objective cannot be tested here" (2.1.1 and 2.1.3's packaged runs on Windows). The
        // answer stands whatever happens to the folder.
        if (program && program.exitCode === null && program.signalCode === null) {
            await Promise.race([new Promise((resolve) => program.once('exit', resolve)), new Promise((resolve) => setTimeout(resolve, 3000))]);
        }
        await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
    }
}
ipcMain.handle('engineTestObjective', (event, payload) => {
    requireProjectWindow(event);
    return testObjectiveProgram(payload ?? {});
});

ipcMain.handle('engineFitStop', async (event) => {
    const active = [...activeFittingOperations].find((operation) => operation.owner === event.sender);
    if (!active?.requestStop) return false;
    await active.requestStop();
    return true;
});

// Discarding ends the fit's process and keeps nothing, unlike a stop.
ipcMain.handle('engineFitDiscard', (event) => {
    const operations = [...activeFittingOperations].filter((operation) => operation.owner === event.sender);
    operations.forEach((operation) => operation.controller.abort());
    return operations.length > 0;
});

// Live twins (src/liveTwinHost.mjs): at most one per window, its events sent to that window as they come. A window that closes
// ends its twin, and the engines it started with it.
const liveTwins = new Map();
// For the interaction suite's memory log (KONJUGATE_INTERACTION_MEMORY_LOG=1): what this process holds, every fifteen seconds, so a
// collection that keeps growing is seen by name.
if (process.argv.includes('--interaction-test') && process.env.KONJUGATE_INTERACTION_MEMORY_LOG === '1') {
    setInterval(() => {
        const samples = [...completedEngineResults.values()].reduce((sum, stored) => sum + (stored.result?.samples?.length ?? 0), 0);
        const heap = process.memoryUsage();
        const twinsHeld = [...liveTwins.entries()].map(([ownerId, twin]) => {
            const owner = webContents.fromId(ownerId);
            return `#${ownerId}${owner && !owner.isDestroyed() ? '' : ' (window gone)'} ${twin.session?.cycles?.length ?? '?'} moves${twin.session?.sandbox ? ' +sandbox' : ''}`;
        }).join(', '); // i18n-ignore: a debugging log
        console.error(`  [held] twins: ${twinsHeld || 'none'}`);
        console.error(`  [held] heap ${Math.round(heap.heapUsed / 1048576)} MB (external ${Math.round(heap.external / 1048576)} MB) · results ${completedEngineResults.size} (${samples} samples) · jobs ${activeEngineJobs.size} · twins ${liveTwins.size} · windows ${BrowserWindow.getAllWindows().length} · validations ${activeValidationOperations.size} · fits ${activeFittingOperations.size} · inference ${activeInferenceOperations.size} · twin requests ${twinRequests.size}`);
    }, 15000).unref();
}
const liveTwinFor = (event) => {
    const twin = liveTwins.get(event.sender.id);
    if (!twin) throw new LocalizedError('main.error.noTwinRunning');
    return twin;
};
// Where what an MQTT broker sends is recorded: a `recordings` folder beside the project when it has been saved, otherwise the app's
// own, named after the broker and the time, never replacing a file. Nobody is asked where.
async function recordingPathFor(source, projectPath) {
    const folder = projectPath ? join(dirname(projectPath), 'recordings') : join(app.getPath('userData'), 'recordings');
    await mkdir(folder, { recursive: true });
    const host = source.kind === 'push' ? 'pushed' : source.kind === 'modbus' ? `modbus ${source.device?.host ?? basename(String(source.device?.path ?? 'device'))}` : source.kind === 'bacnet' ? `bacnet ${String(source.device?.address ?? 'device').split(':')[0]}` : (() => { try { return new URL(source.url).hostname || 'broker'; } catch { return 'broker'; } })();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const path = join(folder, `${host.replace(/[^A-Za-z0-9-]/g, '-')} ${stamp}.csv`);
    madeRecordings.add(path);
    return path;
}
// The recordings this app made, which a window may open again or show in their folder; no other path is read this way.
const madeRecordings = new Set();
const madeRecording = (path) => {
    if (!madeRecordings.has(path)) throw new LocalizedError('main.error.notThisTwinsRecording');
    return path;
};
ipcMain.handle('liveTwinReadRecording', async (_event, path) => readFile(madeRecording(path), 'utf8'));
ipcMain.handle('liveTwinShowRecording', async (_event, path) => { shell.showItemInFolder(madeRecording(path)); return true; });
// The push service's demonstration scripts (the simulated rig, sending its readings), saved where a person chooses, so the panel's
// command runs for someone with the installed app as well as from the repository.
ipcMain.handle('pushServiceSaveDemoScripts', async (event) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
        title: t('dialog.demoScriptsFolder'), properties: ['openDirectory', 'createDirectory'], buttonLabel: t('dialog.saveHere')
    });
    if (canceled || !filePaths[0]) return null;
    for (const name of ['pushTankRig.py', 'simulatedTankRig.py']) {
        await writeFile(join(filePaths[0], name), await readFile(join(examplesDir, 'dataSources', name)));
    }
    return filePaths[0];
});

// The topics heard, and the TLS agreed with the broker where it was encrypted (shown with the broker's address, connectionSecurity.mjs).
ipcMain.handle('liveTwinListen', async (_event, url, seconds) => {
    let tls = null;
    const topics = await listenToBroker(url, { seconds, onTls: (agreed) => { tls = agreed; } });
    return { topics, tls };
});
// The live twin's demonstrations (src/twinDemonstrations.mjs): a model and a recording made for it, both shipped with the app, so a
// person sees a twin running with one click and no equipment.
ipcMain.handle('liveTwinDemo', async (_event, variant = 'steady') => {
    const demo = twinDemonstrations[variant] ?? twinDemonstrations.steady;
    return {
        project: await decodeProjectForRenderer(await readFile(join(examplesDir, demo.project))),
        projectFileName: basename(demo.project),
        log: { content: await readFile(join(examplesDir, 'dataSources', demo.log), 'utf8'), fileName: demo.log },
        speed: demo.speed
    };
});
// "Read the registers" (src/modbusSource.mjs): a Modbus device's rows read once from the register map the person chose, so a wrong
// address or word order is seen before anything is mapped.
ipcMain.handle('liveTwinReadModbus', async (_event, device, map) => readModbusRegisters(device, map));
// Modbus on a serial line: offered where the app may open a serial port. A Snap on a desktop has no serial-port slot to connect (they come
// from gadget snaps, on Ubuntu Core), the Flatpak is granted no devices, and a Mac App Store build would need an entitlement for them:
// there it is not offered, and the card says why (docs/proposals/bacnetAndModbus.md, open decision 3).
const serialUnavailable = () => (process.env.SNAP ? 'snap' : process.env.FLATPAK_ID || existsSync('/.flatpak-info') ? 'flatpak' : process.mas ? 'appStore' : null);
ipcMain.handle('liveTwinSerialPorts', async () => {
    const unavailable = serialUnavailable();
    if (unavailable) return { available: false, reason: unavailable, ports: [] };
    try {
        return { available: true, ports: await listSerialPorts() };
    } catch (error) {
        return { available: true, ports: [], error: error.message };
    }
});
// "Browse the objects" (src/bacnetSource.mjs): a BACnet device's own description and its objects with their names, units and values.
ipcMain.handle('liveTwinBrowseBacnet', async (_event, device) => browseBacnet(device));
// "Find devices": a Who-Is, sent only when the person presses the button, Konjugate listening on the BACnet port for three seconds. The
// interaction tests point it at their simulated devices (KONJUGATE_INTERACTION_BACNET_FIND: { listenPort, targets }), and only they can.
ipcMain.handle('liveTwinFindBacnet', async (_event, { lowLimit, highLimit, bbmd } = {}) => {
    const testing = process.argv.includes('--interaction-test') && process.env.KONJUGATE_INTERACTION_BACNET_FIND ? JSON.parse(process.env.KONJUGATE_INTERACTION_BACNET_FIND) : {};
    return findBacnetDevices({ seconds: testing.seconds ?? 3, lowLimit, highLimit, bbmd, ...testing });
});
// A register map edited in the twin's window, saved where the person chooses, to keep beside the project or share.
ipcMain.handle('liveTwinSaveRegisterMap', async (event, map, fileName) => {
    const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
        title: t('dialog.saveRegisterMap'), defaultPath: fileName || 'registers.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] // i18n-ignore: a file type's name
    });
    if (canceled || !filePath) return null;
    await writeFile(filePath, map);
    return basename(filePath);
});
// A device demonstration's simulated device (src/twinDemoDevices.mjs), one at a time, on this computer only: started for the
// demonstration chosen, at its pace, and stopped when another starts, when the twin window asks, or when the app quits.
let demoDevice = null;
async function stopDemoDevice() {
    const running = demoDevice;
    demoDevice = null;
    await running?.stop().catch(() => {});
}
ipcMain.handle('liveTwinStartDemoDevice', async (_event, variant, pace) => {
    const demo = twinDemonstrations[variant];
    if (!demo?.device) return null;
    await stopDemoDevice();
    const speed = Number(pace) > 0 && Number.isFinite(Number(pace)) ? Number(pace) : Number(demo.speed);
    demoDevice = await startDemoDevice(demo, { examplesDirectory: examplesDir, speed });
    const { stop: _stop, ...described } = demoDevice;
    return described;
});
ipcMain.handle('liveTwinStopDemoDevice', async () => { await stopDemoDevice(); return true; });
// Konjugate's own OPC UA certificate, and the servers it has been told to trust, in the app's own folder.
const opcUaPkiFolder = () => join(app.getPath('userData'), 'opcua-pki');
ipcMain.handle('liveTwinBrowseOpcUa', async (_event, url, security, trustServer) => {
    try {
        return { tags: await browseOpcUa(url, { security, trustServer, pkiFolder: opcUaPkiFolder() }) };
    } catch (error) {
        if (error.untrusted) return { untrusted: true, message: error.message };
        throw error;
    }
});
// The push service (docs/proposals/pushService.md): started from Settings › Push service, in its own process, its keys in the app's own
// folder, what it takes published on a hub the live twins following pushed readings read from. Every window is told each change, for
// the panel and the toolbar chip.
const pushKeysDirectory = () => join(app.getPath('userData'), 'push');
let pushServiceHostInstance = null;
const pushServiceHost = () => (pushServiceHostInstance ??= new PushServiceHost({
    directory: pushKeysDirectory(),
    fork: (modulePath) => utilityProcess.fork(modulePath, [], { serviceName: 'Konjugate push service' }),
    onChange: (state) => {
        for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('pushServiceState', state);
    }
}));
ipcMain.handle('pushServiceState', async () => pushServiceHost().state());
// The message definition, for the panel to show beside the examples that use it.
ipcMain.handle('pushServiceProto', async () => readFile(join(currentDir, '..', 'protocol', 'pushReadings.proto'), 'utf8'));
ipcMain.handle('pushServiceStart', async (_event, port, network = false) => pushServiceHost().start({ ...(Number.isInteger(port) ? { port } : {}), network: network === true }));
// The certificate the service uses on the network (made the first time it is asked for), without its key; saved where a person
// chooses, to give to the scripts that will trust it; or a person's own chosen instead, or Konjugate's own again.
ipcMain.handle('pushServiceCertificate', async () => pushServiceHost().certificateInfo());
ipcMain.handle('pushServiceSaveCertificate', async (event) => {
    const { certificate } = await pushServiceHost().certificateInfo();
    const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
        title: t('dialog.saveCertificate'), defaultPath: 'konjugate-push.pem', filters: [{ name: t('dialog.filter.certificate'), extensions: ['pem', 'crt'] }]
    });
    if (canceled || !filePath) return null;
    await writeFile(filePath, certificate);
    return filePath;
});
ipcMain.handle('pushServiceChooseCertificate', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const pick = async (title, name) => {
        const { canceled, filePaths } = await dialog.showOpenDialog(owner, { title, properties: ['openFile'], filters: [{ name, extensions: ['pem', 'crt', 'key'] }, { name: t('dialog.filter.allFiles'), extensions: ['*'] }] });
        return canceled ? null : filePaths[0];
    };
    const certificate = await pick(t('dialog.chooseCertificate'), t('dialog.filter.certificate'));
    if (!certificate) return null;
    const key = await pick(t('dialog.choosePrivateKey'), t('dialog.filter.privateKey'));
    if (!key) return null;
    return pushServiceHost().useOwnCertificate(certificate, key);
});
ipcMain.handle('pushServiceUseKonjugateCertificate', async () => pushServiceHost().useKonjugateCertificate());
ipcMain.handle('pushServiceStop', async () => pushServiceHost().stop());
ipcMain.handle('pushKeysList', async () => pushServiceHost().keys.list());
ipcMain.handle('pushKeysAdd', async (_event, name, signals) => pushServiceHost().keys.add(name, signals));
ipcMain.handle('pushKeysRevoke', async (_event, name) => pushServiceHost().keys.revoke(name));

// The record of each window's latest twin, read for what its room draws of long ago, also once the twin has stopped. Beside the recording
// of what a broker, a server or a script sent; a twin that plays a log has its readings there, and a record in a folder of the app's own
// that goes with the window.
const twinRecords = new Map(); // owner id -> { twin, folder }
async function closeTwinRecord(ownerId) {
    const kept = twinRecords.get(ownerId);
    twinRecords.delete(ownerId);
    await kept?.twin?.stop({ quiet: true });
    await kept?.twin?.record?.close();
    if (kept?.folder) await rm(kept.folder, { recursive: true, force: true }).catch(() => {});
}
ipcMain.handle('liveTwinReadRecord', async (event, names, options) => await twinRecords.get(event.sender.id)?.twin?.record?.readSeries(names, options ?? {}) ?? []);

ipcMain.handle('liveTwinStart', async (event, settings, source, projectPath = null) => {
    const owner = event.sender;
    // A twin window gives the revision of the model it was told of, not the model: that comes from its project window, as text.
    if (!settings.document && projectWindowForAuxSender(event, 'twinWindow')) {
        const { revision = null, ...rest } = settings;
        settings = { ...rest, document: await modelForTwin(event, { revision, mapping: rest.mapping ?? [] }) };
    }
    await liveTwins.get(owner.id)?.stop();
    await closeTwinRecord(owner.id);
    if (source.kind === 'push' && !pushServiceHost().state().listening) throw new LocalizedError('main.error.pushNotListening');
    if (source.kind === 'push') source = { kind: 'push', signals: source.signals, hub: pushServiceHost().hub, recordTo: await recordingPathFor(source, projectPath) };
    if (['mqtt', 'opcua', 'modbus', 'bacnet'].includes(source.kind)) source = { ...source, recordTo: await recordingPathFor(source, projectPath), ...(source.kind === 'opcua' ? { pkiFolder: opcUaPkiFolder() } : {}) };
    const recordFolder = source.recordTo ? null : await mkdtemp(join(tmpdir(), 'konjugateTwin-'));
    // The twin is named before it is made, so an event can never find it unassigned (a LiveTwin sends none while it is being made).
    let twin = null;
    twin = new LiveTwin(settings, source, await engineOptions(event), (update) => {
        // As text: a move's update for a room of many signals is megabytes, which the bridge into the page copies slowly as an object.
        if (!owner.isDestroyed()) owner.send('liveTwinEvent', eventText(update));
        if (update.type === 'ended' || update.type === 'error') {
            if (twin && liveTwins.get(owner.id) === twin) liveTwins.delete(owner.id);
        }
    }, { base: source.recordTo ? source.recordTo.replace(/\.csv$/i, '') : join(recordFolder, 'record'), cache: resultColumns });
    liveTwins.set(owner.id, twin);
    twinRecords.set(owner.id, { twin, folder: recordFolder });
    owner.once('destroyed', () => closeTwinRecord(owner.id).catch(() => {}));
    return true;
});
ipcMain.handle('liveTwinStop', async (event) => {
    await liveTwins.get(event.sender.id)?.stop();
    return true;
});
ipcMain.handle('liveTwinDetach', async (event) => liveTwinFor(event).detach());
// A refit over the latest window, planned and run here (docs/proposals/twinFollowedStates.md, "What the twin's window is given"): the
// window is given the values found, what they were, and the move to apply them from.
ipcMain.handle('liveTwinRefit', async (event) => {
    const plan = liveTwinFor(event).refitPlan();
    const result = await runFit(event.sender, JSON.stringify(plan.document), plan.csv, { backend: 'nlopt-bobyqa', maxIterations: 400 });
    if (!result.available) throw new LocalizedError('main.error.fittingUnavailable');
    const values = result.report.finalParameters;
    return { anchor: plan.anchor, now: plan.now, cycle: plan.cycle, tunable: plan.tunable, values, rows: describeRefit(plan.document, values) };
});
ipcMain.handle('liveTwinApplyRefit', async (event, values, cycle) => liveTwinFor(event).applyRefit(values, cycle));
// A change to the model applied: the model from the project window, as it is now.
ipcMain.handle('liveTwinApplyModel', async (event) => {
    const twin = liveTwinFor(event);
    return twin.applyModel(await modelForTwin(event));
});
ipcMain.handle('liveTwinApplyLate', async (event) => liveTwinFor(event).applyLate());
ipcMain.handle('liveTwinSetFollow', async (event, follow) => liveTwinFor(event).setFollow(follow));
ipcMain.handle('liveTwinSetDetailed', async (event, signals) => liveTwins.get(event.sender.id)?.setDetailed(signals) ?? false);
ipcMain.handle('liveTwinSetAlert', async (event, alertAt) => liveTwinFor(event).setAlert(alertAt));
ipcMain.handle('liveTwinSandboxSetInput', async (event, signal, value) => liveTwinFor(event).sandboxSetInput(signal, value));
ipcMain.handle('liveTwinSandboxRunFor', async (event, seconds) => liveTwinFor(event).sandboxRunFor(seconds));
ipcMain.handle('liveTwinSandboxClose', async (event) => {
    const twin = liveTwins.get(event.sender.id);
    return twin ? await twin.closeSandbox() : null;
});

ipcMain.handle('engineRun', async (event, given, configuration) => {
    const execution = await startEngineRun(engineContentOf(given, event), configuration, await engineOptions(event));
    if (!execution.available) return execution;
    activeEngineJobs.set(execution.jobId, { owner: event.sender, latestResult: null, ...execution });
    try {
        return { available: true, result: await execution.completion };
    } finally {
        activeEngineJobs.delete(execution.jobId);
    }
});

ipcMain.handle('engineStart', async (event, given, configuration) => {
    const content = engineContentOf(given, event);
    const owner = event.sender;
    const projectWindow = getWindowFromEvent(event);
    let execution;
    let latestUpdate = null;
    let updateTimer = null;
    const flushUpdate = () => {
        updateTimer = null;
        if (latestUpdate && !owner.isDestroyed()) owner.send('engineRunUpdate', latestUpdate);
        latestUpdate = null;
    };
    const projectLiveResult = (result) => ({
        ...result,
        samples: result.samples?.length ? [result.samples.at(-1)] : [],
        checkpoints: []
    });
    // An extended run names the run it continues, by its job: its result file goes to the engine, which writes that run's earlier
    // part into this one's, so the result holds the whole run. Only a result this window's own runs left is accepted.
    const { continuesJobId, ...runConfiguration } = configuration ?? {};
    const continued = continuesJobId ? completedEngineResults.get(continuesJobId) : null;
    if (continuesJobId && !continued?.path) throw new LocalizedError('main.error.runToExtendGone');
    if (continued) runConfiguration.continuesResultPath = continued.path;
    execution = await startEngineRun(content, runConfiguration, await engineOptions(event), {
        retainResult: true,
        growing: true,
        onUpdate: (result) => {
            const job = activeEngineJobs.get(execution.jobId);
            if (job) job.latestResult = result;
            updateVisualizerResult(projectWindow, execution.jobId, result);
            latestUpdate = { jobId: execution.jobId, result: projectLiveResult(result) };
            updateTimer ??= setTimeout(flushUpdate, 100);
        }
    });
    if (!execution.available) return { available: false };
    activeEngineJobs.set(execution.jobId, { owner, latestResult: null, ...execution });
    continueVisualizerSession(projectWindow, continuesJobId, execution.jobId, runConfiguration.targetTime);
    execution.completion.then(async (result) => {
        if (updateTimer) clearTimeout(updateTimer);
        updateTimer = null;
        latestUpdate = null;
        const reader = await openResult(execution.resultPath, { cache: resultColumns });
        completedEngineResults.set(execution.jobId, { result, reader, cleanup: execution.cleanup, path: execution.resultPath });
        updateVisualizerResult(projectWindow, execution.jobId, result);
        if (!owner.isDestroyed()) owner.send('engineRunComplete', {
            jobId: execution.jobId,
            result: rendererResultProjection(result)
        });
    }).catch(async (error) => {
        if (updateTimer) clearTimeout(updateTimer);
        console.error(`[Engine Error] Simulation job ${execution.jobId} failed:`, error.message || error);
        latestUpdate = null;
        // What there is of it is kept as a stopped run's is, for the window to open or let go.
        let partial = null;
        try {
            if (error.partial && !owner.isDestroyed()) {
                const reader = await openResult(execution.resultPath, { cache: resultColumns });
                completedEngineResults.set(execution.jobId, { result: error.partial, reader, cleanup: execution.cleanup, path: execution.resultPath });
                updateVisualizerResult(projectWindow, execution.jobId, error.partial);
                partial = rendererResultProjection(error.partial);
            }
        } catch (unreadable) {
            console.error(`[Engine Error] What job ${execution.jobId} had could not be read:`, unreadable.message);
        }
        if (!partial) execution.cleanup().catch(() => { });
        if (!owner.isDestroyed()) owner.send('engineRunError', { jobId: execution.jobId, message: localizedMessage(error), partial, runFailure: error.runFailure ?? null });
    }).finally(() => {
        const job = activeEngineJobs.get(execution.jobId);
        activeEngineJobs.delete(execution.jobId);
        job?.reader?.then((reader) => reader.close()).catch(() => {});
    });
    return { available: true, jobId: execution.jobId };
});

ipcMain.handle('engineSetPacing', async (event, jobId, pacing) => {
    const job = activeEngineJobs.get(jobId);
    if (!job || job.owner !== event.sender) throw new Error('That simulation job is not active.');
    return job.setPacing(pacing);
});

ipcMain.handle('engineSetExecutionState', async (event, jobId, executionState, options) => {
    const job = activeEngineJobs.get(jobId);
    if (!job || job.owner !== event.sender) throw new Error('That simulation job is not active.');
    return job.setExecutionState(executionState, { applyAt: options?.applyAt });
});

ipcMain.handle('engineSetParameterValue', async (event, jobId, parameterId, value, options) => {
    const job = activeEngineJobs.get(jobId);
    if (!job || job.owner !== event.sender) throw new Error('That simulation job is not active.');
    return job.setParameterValue(parameterId, value, { applyAt: options?.applyAt });
});

ipcMain.handle('engineScheduleParameterValue', async (event, jobId, parameterId, schedule, options) => {
    const job = activeEngineJobs.get(jobId);
    if (!job || job.owner !== event.sender) throw new Error('That simulation job is not active.');
    return job.scheduleParameterValue(parameterId, schedule, { applyAt: options?.applyAt });
});

ipcMain.handle('engineCancel', async (event, jobId) => {
    const job = activeEngineJobs.get(jobId);
    if (!job || job.owner !== event.sender) return false;
    await job.cancel();
    return true;
});

ipcMain.handle('engineReadResultSeries', async (event, jobId, signalIds, options) => {
    if (!senderIsProjectWindow(event)) return [];
    return await completedEngineResults.get(jobId)?.reader.readSeries(signalIds, options ?? {}) ?? [];
});

// The same of what relationships and nodes' own terms added (result.parts), by their places there.
ipcMain.handle('engineReadResultPartSeries', async (event, jobId, parts, options) => {
    if (!senderIsProjectWindow(event)) return [];
    return await completedEngineResults.get(jobId)?.reader.readPartSeries(parts, options ?? {}) ?? [];
});

ipcMain.handle('engineReadResultSample', async (event, jobId, time) => {
    if (!senderIsProjectWindow(event)) return null;
    const stored = completedEngineResults.get(jobId);
    if (!stored) return null;
    return stored.reader.readNearestSample(Number(time));
});

// The checkpoint nearest a time, read from the result's file: a fork starts from it.
ipcMain.handle('engineReadCheckpoint', async (event, jobId, time, options) => {
    if (!senderIsProjectWindow(event)) return null;
    return await completedEngineResults.get(jobId)?.reader.readCheckpoint(Number(time), { atOrBefore: options?.atOrBefore === true }) ?? null;
});

ipcMain.handle('engineReleaseResult', async (event, jobId) => {
    if (!senderIsProjectWindow(event)) return false;
    const stored = completedEngineResults.get(jobId);
    if (!stored) return false;
    completedEngineResults.delete(jobId);
    await stored.reader.close();
    await stored.cleanup();
    return true;
});

ipcMain.handle('engineRetainComparison', async (event, jobId) => {
    if (!senderIsProjectWindow(event)) return null;
    const comparisonId = await createComparisonEntry(jobId);
    if (!comparisonId) return null;
    retainComparisonForSender(event.sender, comparisonId);
    const entry = comparisonResults.get(comparisonId);
    return { comparisonId, sampleCount: entry.sampleCount, availableResultTime: entry.availableResultTime };
});

ipcMain.handle('enginePrepareComparison', async (event, { jobId = null, comparisonId = null, modelName = '', outputs = [], maxPoints = 4000 } = {}) => {
    if (!senderIsProjectWindow(event)) return null;
    let id = comparisonId;
    if (!id && jobId) id = await createComparisonEntry(jobId);
    if (!id || !comparisonResults.has(id)) return null;
    retainComparisonForSender(event.sender, id);
    const entry = comparisonResults.get(id);
    const prepared = await prepareReaderComparison(entry.reader, {
        modelName,
        outputs,
        availableResultTime: entry.availableResultTime,
        maxPoints
    });
    if (!prepared) {
        await releaseComparisonForSender(event.sender, id);
        return null;
    }
    return { ...prepared, comparisonId: id };
});

ipcMain.handle('engineReadComparisonSeries', async (event, comparisonId, signalIds, options) => {
    if (!senderIsProjectWindow(event)) return [];
    return await comparisonResults.get(comparisonId)?.reader.readSeries(signalIds, options ?? {}) ?? [];
});

ipcMain.handle('engineCompareWithOriginal', async (event, { comparisonId, jobId, modelName = '', outputs = [] } = {}) => {
    if (!senderIsProjectWindow(event)) return null;
    const origEntry = comparisonResults.get(comparisonId);
    const fmuEntry = completedEngineResults.get(jobId);
    if (!origEntry || !fmuEntry) return null;
    return await compareReadersWithOriginal({
        originalReader: origEntry.reader,
        fmuReader: fmuEntry.reader,
        modelName,
        outputs
    });
});

ipcMain.handle('engineReleaseComparison', async (event, comparisonId) => {
    if (!senderIsProjectWindow(event)) return false;
    return await releaseComparisonForSender(event.sender, comparisonId);
});

app.whenReady().then(async () => {
    if (isCliMode) {
        try {
            await runCliMode();
        } catch (error) {
            // A command that failed in a way it did not report itself still ends (see exitsOnUncaughtError above).
            console.error(error?.stack ?? error);
            app.exit(1);
        }
        return;
    }
    const operationSchema = JSON.parse(await readFile(join(currentDir, '..', 'schemas', 'assistantOperations.schema.json'), 'utf8'));
    aiProviderRegistry = createAIProviderRegistry([...createRemoteAIProviders({ operationSchema }), ...createVendorToolProviders({ operationSchema, ...(process.argv.includes('--interaction-test') ? { runner: drivenVendorToolRunner() } : {}), claudeConfigDirectory: join(app.getPath('userData'), 'claudeCode'), claudeAccountsDirectory: join(app.getPath('userData'), 'claudeAccounts'), copilotAccountsDirectory: join(app.getPath('userData'), 'copilotAccounts'), antigravityModelsFile: join(app.getPath('userData'), 'antigravityModels.json'), antigravitySignInFolder: join(app.getPath('userData'), 'antigravitySignIn') })]);
    // Every assistant conversation, kept for the person (docs/proposals/assistantHistory.md).
    assistantHistory = createAssistantHistory({ directory: join(app.getPath('userData'), 'assistantHistory') });
    aiConfigurationStore = createAIConfigurationStore({
        directory: join(app.getPath('userData'), 'ai'),
        credentialVault: createElectronCredentialVault(safeStorage)
    });
    providerToolchainStore = createProviderToolchainStore({
        directory: join(app.getPath('userData'), 'providers')
    });
    extensionStateStore = createExtensionStateStore({ directory: join(app.getPath('userData'), 'packages') });
    installMidiPermission();
    installControllerListing();
    installControllerFocus();
    await startLanguage();

    // A file passed on the initial launch (Windows/Linux double-click, or a path Electron
    // handed us via process.argv) opens directly into the first window rather than opening
    // blank and then a second one; any additional macOS open-file paths queued before ready
    // get their own window each via the normal open-or-focus routing.
    registerLinkHandlerForDevelopment();
    const initialPath = parseOpenedPathFromArgv(process.argv) ?? openFileQueue.shift() ?? null;
    // A launch from a link opens its example in the first window (the Welcome window and the tour then wait for another launch: the
    // person asked for something specific).
    const initialLink = initialPath ? null : ((takesLinks ? parseOpenLinkFromArgv(process.argv) : null) ?? openLinkQueue.shift() ?? null);
    // A driven run (the interaction tests, scripts/exploreApp.mjs) answers the operating system's dialogs itself, from before the first
    // window opens, so none is left on the screen for a person to close (docs/drivingTheApp.md).
    // Its windows open off the screen unless it asks for them on it (src/drivenWindows.mjs): the driver shows and focuses them there from
    // the first window on.
    if (process.argv.includes('--interaction-test')) {
        const driverModule = await import('../tests/drivers/electronWindowDriver.mjs');
        driverModule.interceptNativeDialogs();
        driverModule.installWindowDisplay();
    }
    const firstWindow = initialPath
        ? createProjectWindow(openedFilePayload(initialPath).catch((error) => ({ error: errorForWindow(error).message })))
        : createProjectWindow(initialLink ? linkedExamplePending(initialLink) : undefined);
    if (initialLink) rememberExampleLink(initialLink, firstWindow);
    for (const queuedPath of openFileQueue.splice(0)) openOrFocusProjectFile(queuedPath);
    for (const queuedLink of openLinkQueue.splice(0)) openExampleFromLink(queuedLink);
    agentLinkInstance = installAgentLink({ ipcMain, BrowserWindow, projectWindows, userData: app.getPath('userData'), version: app.getVersion() });
    agentLinkInstance.begin().catch((error) => console.warn(`[agent link] ${error.message}`));

    // These CLI-driven harness hooks are wired only for this one, first-created window --
    // never inside createProjectWindow() itself, since that factory is also used for every
    // window a user opens via "New Window" (and every window the interaction-test suite itself
    // opens to exercise multi-window behavior), which must never recursively re-run the suite.
    if (process.argv.includes('--interaction-test')) {
        startUpdateChecks({ forTests: true }).catch((error) => console.warn('Update checks could not start:', error.message));
        firstWindow.webContents.once('did-finish-load', async () => {
            try {
                const { createElectronDriver } = await import('../tests/drivers/electronWindowDriver.mjs');
                // scripts/exploreApp.mjs runs one script of its own in place of the suite.
                if (process.env.KONJUGATE_EXPLORE_SCRIPT) {
                    const { runExploration } = await import('../tests/exploreRunner.mjs');
                    await runExploration(createElectronDriver(firstWindow), {
                        scriptPath: process.env.KONJUGATE_EXPLORE_SCRIPT,
                        outputDirectory: process.env.KONJUGATE_EXPLORE_OUTPUT,
                        heartbeatFile: process.env.KONJUGATE_EXPLORE_HEARTBEAT
                    });
                } else {
                    const { runInteractionTests } = await import('../tests/interactionRunner.mjs');
                    await runInteractionTests(createElectronDriver(firstWindow));
                }
                app.exit(0);
            } catch (error) {
                console.error(error);
                app.exit(1);
            }
        });
    } else {
        startUpdateChecks().catch((error) => console.warn('Update checks could not start:', error.message));
    }
    if (process.argv.includes('--generate-example-thumbnails')) {
        firstWindow.webContents.once('did-finish-load', async () => {
            try {
                const { generateExampleThumbnails } = await import('../tests/generateExampleThumbnails.mjs');
                await generateExampleThumbnails(firstWindow);
                app.exit(0);
            } catch (error) {
                console.error(error);
                app.exit(1);
            }
        });
    }
    if (!shouldSkipWelcomeTrigger() && !initialLink) openWelcomeOrOfferTour(firstWindow, { projectOpened: Boolean(initialPath) });

    app.on('activate', () => {
        if (projectWindows.size === 0) {
            const window = createProjectWindow();
            if (!shouldSkipWelcomeTrigger()) openWelcomeWindow(window, { automatic: true });
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('before-quit', (event) => {
    if (applicationShutdownComplete) return;
    event.preventDefault();
    beginApplicationShutdown().finally(() => {
        applicationShutdownComplete = true;
        app.quit();
    });
});
