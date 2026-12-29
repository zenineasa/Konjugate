/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { access, readFile, stat } from 'node:fs/promises';
import { isAbsolute, resolve, sep } from 'node:path';
import { packageKey } from './packageArchive.mjs';
import { PluginResolutionError, pluginIdPattern, pluginVersionPattern, resolveReferencesInDocument } from './pluginReferences.mjs';
import { messagePart } from './i18n.mjs';
import { isNodeProviderContribution, isPathSetting, isSettingLink, missingSettings, settingText, settingValues } from './nodeProgramSettings.mjs';

export { PluginResolutionError };

function safeRelativePath(value, field) {
    if (typeof value !== 'string' || !value || value.startsWith('/') || value.includes('\\') || value.split('/').some((segment) => segment === '..' || segment === '.')) {
        throw new PluginResolutionError(`Plugin ${field} must be a safe relative path.`, 'PLUGIN_MANIFEST_INVALID'); // i18n-ignore: for the plugin's author (docs/proposals/i18n.md: author-facing messages stay English)
    }
    return value;
}

async function readJson(path, description) {
    try {
        return JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
        throw new PluginResolutionError(`Could not read ${description}: ${error.message}`, 'PLUGIN_MANIFEST_INVALID'); // i18n-ignore: for the plugin's author (docs/proposals/i18n.md: author-facing messages stay English)
    }
}

// Where a file or folder setting is: relative to the project's folder first (a project moved with its case keeps working), then its
// absolute path; null when neither is there, or is not the kind it should be.
async function settingPath(value, declaration, projectDirectory) {
    const candidates = [];
    if (isSettingLink(value)) {
        if (projectDirectory && typeof value.relativePath === 'string' && value.relativePath) candidates.push(resolve(projectDirectory, ...value.relativePath.split('/')));
        if (typeof value.path === 'string' && isAbsolute(value.path)) candidates.push(value.path);
    } else if (typeof value === 'string' && value) {
        candidates.push(isAbsolute(value) || !projectDirectory ? value : resolve(projectDirectory, value));
    }
    for (const candidate of candidates) {
        try {
            const found = await stat(candidate);
            if (declaration.kind === 'folder' ? found.isDirectory() : found.isFile()) return candidate;
        } catch { /* not there: the next candidate */ }
    }
    return null;
}

// A node's settings as its program is given them (docs/proposals/solverPlugins.md, recommendation 2): defaults filled in, files and
// folders as absolute paths. A required setting with no value, or a file or folder not found, is refused before the run, naming the node.
async function resolveNodeSettings(implementation, contribution, owner, projectDirectory) {
    const declarations = contribution.settings ?? [];
    const node = owner?.node?.name ?? '';
    const missing = missingSettings(declarations, implementation.settings);
    if (missing.length) {
        throw new PluginResolutionError(messagePart('packages.plugin.settingMissing', { node, setting: missing[0].label }), 'PLUGIN_SETTING_MISSING');
    }
    const given = settingValues(declarations, implementation.settings);
    for (const declaration of declarations.filter(isPathSetting)) {
        const found = await settingPath(given[declaration.key], declaration, projectDirectory);
        if (!found) {
            throw new PluginResolutionError(messagePart(declaration.kind === 'folder' ? 'packages.plugin.settingFolderMissing' : 'packages.plugin.settingFileMissing',
                { node, setting: declaration.label, path: settingText(given[declaration.key]) }), 'PLUGIN_SETTING_NOT_FOUND');
        }
        given[declaration.key] = found;
    }
    return given;
}

async function resolvePluginSource(implementation, pluginDirectory, disabledPluginKeys, incompatiblePluginKeys = {}, owner = null, projectDirectory = null) {
    if (!pluginDirectory) throw new PluginResolutionError('Plugin execution requires an installed plugin directory.', 'PLUGIN_DIRECTORY_MISSING'); // i18n-ignore: an internal check: a bug if a person ever meets it
    const pluginId = implementation.pluginId;
    const version = implementation.pluginVersion;
    if (typeof pluginId !== 'string' || typeof version !== 'string' || !pluginIdPattern.test(pluginId) || !pluginVersionPattern.test(version)) {
        throw new PluginResolutionError('A plugin implementation requires pluginId and pluginVersion.', 'PLUGIN_REFERENCE_INVALID'); // i18n-ignore: for the plugin's author (docs/proposals/i18n.md: author-facing messages stay English)
    }
    if (disabledPluginKeys.includes(packageKey('plugin', pluginId, version))) {
        throw new PluginResolutionError(messagePart('packages.plugin.disabled', { plugin: pluginId }), 'PLUGIN_DISABLED');
    }
    // `incompatiblePluginKeys` maps a plugin's key to `{ required, running }`, the Konjugate it needs and this one
    // (docs/proposals/packageCompatibility.md).
    const incompatibility = incompatiblePluginKeys[packageKey('plugin', pluginId, version)];
    if (incompatibility) {
        throw new PluginResolutionError(messagePart('packages.plugin.needsNewerKonjugate', { plugin: pluginId, version, required: incompatibility.required, running: incompatibility.running }), 'PLUGIN_INCOMPATIBLE');
    }
    const pluginRoot = resolve(pluginDirectory, 'plugins', pluginId, version);
    if (!pluginRoot.startsWith(`${resolve(pluginDirectory, 'plugins')}${sep}`)) {
        throw new PluginResolutionError('The plugin reference path is unsafe.', 'PLUGIN_REFERENCE_INVALID'); // i18n-ignore: for the plugin's author (docs/proposals/i18n.md: author-facing messages stay English)
    }
    // Not installed at that version: said as the web edition says it (src/webPackageStore.mjs), with what to do, not as a file not found.
    try {
        await access(resolve(pluginRoot, 'plugin.json'));
    } catch {
        throw new PluginResolutionError(messagePart('packages.plugin.notInstalled', { plugin: pluginId, version }), 'PLUGIN_NOT_INSTALLED');
    }
    const manifest = await readJson(resolve(pluginRoot, 'plugin.json'), `plugin ${pluginId} manifest`);
    if (manifest.pluginId !== pluginId || manifest.version !== version || manifest.apiVersion !== 1) {
        throw new PluginResolutionError('The installed plugin identity or API version does not match the model reference.', 'PLUGIN_REFERENCE_INVALID'); // i18n-ignore: for the plugin's author (docs/proposals/i18n.md: author-facing messages stay English)
    }
    const contribution = (manifest.contributes ?? []).find((item) => item.providerId === implementation.providerId);
    // A node's own program is a node provider's, and only a node runs one (docs/proposals/solverPlugins.md, recommendation 1).
    const forNode = owner?.kind === 'node';
    if (!contribution || !['cpp', 'python'].includes(contribution.runtime) || contribution.apiVersion !== 1 || forNode !== isNodeProviderContribution(contribution)) {
        throw new PluginResolutionError(messagePart('packages.plugin.noProvider', { plugin: pluginId }), 'PLUGIN_PROVIDER_MISSING');
    }
    const entry = safeRelativePath(contribution.entry, 'entry');
    const sourcePath = resolve(pluginRoot, entry);
    if (!sourcePath.startsWith(`${pluginRoot}${sep}`)) throw new PluginResolutionError('The plugin entry path is unsafe.', 'PLUGIN_MANIFEST_INVALID'); // i18n-ignore: for the plugin's author (docs/proposals/i18n.md: author-facing messages stay English)
    try {
        await access(sourcePath);
    } catch {
        throw new PluginResolutionError(messagePart('packages.plugin.entryMissing', { entry }), 'PLUGIN_ENTRY_MISSING');
    }
    // `sourceIsEntryPath`: the source is this plugin's entry file, which the engine reads; any other program's source is its text, however
    // it reads (pluginReferences.mjs strips the mark from every implementation it did not resolve).
    const resolved = { ...implementation, kind: contribution.runtime, providerApiVersion: contribution.apiVersion, source: sourcePath, sourceIsEntryPath: true };
    delete resolved.textSettings;
    if (forNode) {
        const settings = await resolveNodeSettings(implementation, contribution, owner, projectDirectory);
        if (Object.keys(settings).length) resolved.settings = settings;
        else delete resolved.settings;
        // The settings declared as text (a file or folder too, by its path, and a choice whose value is text): given to the program as text
        // even when they read as a number or true or false (the engine guesses the others from how they read: docs/projectSchema.md).
        const textSettings = (contribution.settings ?? [])
            .filter((declaration) => Object.hasOwn(settings, declaration.key)
                && (['text', 'file', 'folder'].includes(declaration.kind) || (declaration.kind === 'choice' && typeof settings[declaration.key] === 'string')))
            .map((declaration) => declaration.key);
        if (textSettings.length) resolved.textSettings = textSettings;
    }
    return resolved;
}

// `owned` as resolveReferencesInDocument takes it.
// `projectDirectory`: the folder of the project's file, which a node's file and folder settings are found from first; none for one not saved.
export async function resolveInstalledPlugins(content, { pluginDirectory, disabledPluginKeys = [], incompatiblePluginKeys = {}, projectDirectory = null } = {}, { owned = false } = {}) {
    return resolveReferencesInDocument(content, (implementation, owner) => resolvePluginSource(implementation, pluginDirectory, disabledPluginKeys, incompatiblePluginKeys, owner, projectDirectory), { owned });
}
