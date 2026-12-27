/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A node program's settings (docs/proposals/solverPlugins.md, recommendation 2), without a disk: what a plugin's manifest may declare for
// a node provider, the values a node keeps (`implementation.settings`), and what is missing before a run. Shared by the package check at
// install (packageInspection.mjs), the desktop's and the web edition's resolvers (pluginResolver.mjs, webPackageStore.mjs) and the node's
// card, so each reads a declaration the same way.
//
// A declaration: { key, label, kind, unit?, default?, choices?: [{ value, label }], required?, description? }. `kind` is one of
// settingKinds. A text, number or choice value is kept as itself; a file or folder value as a link, { path, relativePath }, as the
// project's other links are (docs/projectSchema.md, `documents`): `relativePath` from the project's folder, tried first, then `path`.

export const settingKinds = ['text', 'number', 'choice', 'file', 'folder'];
export const settingKeyPattern = /^[a-z][A-Za-z0-9]*$/;

export const isNodeProviderContribution = (contribution) => contribution?.providerKind === 'computationalNode';
export const isPathSetting = (declaration) => declaration?.kind === 'file' || declaration?.kind === 'folder';
export const isSettingLink = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
    && (typeof value.path === 'string' || typeof value.relativePath === 'string');

// What is wrong with a contribution's settings declarations, in words for the plugin's author; null when they are right.
export function settingDeclarationProblem(contribution) {
    const settings = contribution?.settings;
    if (settings === undefined) return null;
    if (!isNodeProviderContribution(contribution)) return `Only a node provider (providerKind "computationalNode") declares settings: ${contribution.providerId} does.`; // i18n-ignore: for the plugin's author (docs/proposals/i18n.md: author-facing messages stay English)
    if (!Array.isArray(settings)) return `The settings of ${contribution.providerId} must be a list.`; // i18n-ignore: for the plugin's author
    const keys = new Set();
    for (const setting of settings) {
        const key = setting?.key;
        if (typeof key !== 'string' || !settingKeyPattern.test(key)) return `A setting of ${contribution.providerId} needs a key in lower camel case.`; // i18n-ignore: for the plugin's author
        if (keys.has(key)) return `The setting ${key} of ${contribution.providerId} is declared twice.`; // i18n-ignore: for the plugin's author
        keys.add(key);
        if (typeof setting.label !== 'string' || !setting.label.trim()) return `The setting ${key} of ${contribution.providerId} needs a label.`; // i18n-ignore: for the plugin's author
        if (!settingKinds.includes(setting.kind)) return `The setting ${key} of ${contribution.providerId} has kind ${setting.kind}; it must be one of ${settingKinds.join(', ')}.`; // i18n-ignore: for the plugin's author
        if (setting.kind === 'choice') {
            if (!Array.isArray(setting.choices) || !setting.choices.length || setting.choices.some((choice) => typeof choice?.value !== 'string' || typeof choice?.label !== 'string')) {
                return `The choice setting ${key} of ${contribution.providerId} needs choices, each { value, label } in text.`; // i18n-ignore: for the plugin's author
            }
            if (setting.default !== undefined && !setting.choices.some((choice) => choice.value === setting.default)) return `The default of ${key} of ${contribution.providerId} is not one of its choices.`; // i18n-ignore: for the plugin's author
        }
        if (setting.kind === 'number' && setting.default !== undefined && !Number.isFinite(setting.default)) return `The default of ${key} of ${contribution.providerId} must be a number.`; // i18n-ignore: for the plugin's author
        if (setting.kind === 'text' && setting.default !== undefined && typeof setting.default !== 'string') return `The default of ${key} of ${contribution.providerId} must be text.`; // i18n-ignore: for the plugin's author
        if (isPathSetting(setting) && setting.default !== undefined) return `The ${setting.kind} setting ${key} of ${contribution.providerId} cannot have a default: it names a place on the person's computer.`; // i18n-ignore: for the plugin's author
    }
    return null;
}

// A node's settings as its program is given them before paths are resolved: each declared setting's value, or its default, in the
// declaration's order; values the declarations do not name are left out.
export function settingValues(declarations = [], values = {}) {
    const given = {};
    for (const declaration of declarations) {
        const value = values?.[declaration.key];
        if (value !== undefined && value !== null && value !== '') given[declaration.key] = value;
        else if (declaration.default !== undefined) given[declaration.key] = declaration.default;
    }
    return given;
}

// The declared settings that have no value: a required one with nothing given, and nothing to default to. A file or folder is always
// required, as nothing can stand in for it.
export function missingSettings(declarations = [], values = {}) {
    const given = settingValues(declarations, values);
    return declarations.filter((declaration) => (declaration.required || isPathSetting(declaration)) && given[declaration.key] === undefined);
}

// What a value is in words, for the card and messages: a link by the path it was last found at.
export function settingText(value) {
    if (isSettingLink(value)) return value.path ?? value.relativePath ?? '';
    return value === undefined || value === null ? '' : String(value);
}
