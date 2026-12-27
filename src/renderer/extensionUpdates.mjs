/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the Extensions dialog does with the update check's answer, as plain data: which installed
// packages are outdated, how to say so, which registry entries an "Update all" has to install, and how
// to report what happened. The check itself is main.mjs's packageCheckUpdates; the buttons are the
// dialog's.

import { formatList, joinList, t } from '../i18n.mjs';

// Read when shown, so they are in the language in use.
export const installedTypeLabels = {
    get addon() { return t('dialogs.extensions.type.addon'); },
    get plugin() { return t('dialogs.extensions.type.plugin'); },
    get suite() { return t('dialogs.extensions.type.suite'); },
    fmu: 'FMU'
};

// The installed entries that have a newer release, in the order they are listed. `updateInfoFor` is the
// dialog's own lookup of a package's update (or null).
export function outdatedEntries(entries, updateInfoFor) {
    return entries.filter((entry) => updateInfoFor(entry.packageId));
}

export function outdatedCountsByType(outdated) {
    const counts = {};
    // A suite is listed under both the Add-ons and the Plugins tab, so each tab counts it.
    outdated.forEach((entry) => {
        for (const type of entry.packageType === 'suite' ? ['addon', 'plugin'] : [entry.packageType]) counts[type] = (counts[type] ?? 0) + 1;
    });
    return counts;
}

// "3 updates available: A, B and C" -- the names are what a person scans for, so a long list is cut
// short with a count rather than pushing the buttons off the strip.
export function describeOutdated(outdated, { namesShown = 3 } = {}) {
    if (!outdated.length) return '';
    const names = outdated.map((entry) => entry.name);
    const shown = names.slice(0, namesShown);
    const hidden = names.length - shown.length;
    const list = hidden > 0 ? t('dialogs.extensions.andMore', { names: joinList(shown), count: hidden }) : formatList(shown);
    return t('dialogs.extensions.updatesAvailable', { count: outdated.length, list });
}

// A registry entry is installed whole, so a bundle with two outdated packages is one install, not two.
// `packageUpdates` is the dialog's prefix -> { latestVersion, outdated: [...] } map.
export function updatePlan(packageUpdates) {
    return [...packageUpdates.entries()]
        .filter(([, update]) => update.outdated.length > 0)
        .map(([prefix, update]) => ({ prefix, latestVersion: update.latestVersion }));
}

// The outcomes are one per planned install: { prefix, latestVersion, results: [{ packageId, version }] }
// on success, { prefix, latestVersion, error } on failure. A release tagged newer than the package
// inside it reinstalls the same version; that is reported as nothing updated, not as an update.
export function summarizeUpdateAll(outcomes) {
    const succeeded = outcomes.filter((outcome) => !outcome.error);
    const failed = outcomes.filter((outcome) => outcome.error);
    const installed = succeeded.flatMap((outcome) => outcome.results.map((result) => ({ ...result, latestVersion: outcome.latestVersion })));
    const updated = installed.filter((result) => result.version === result.latestVersion);
    const stale = installed.filter((result) => result.version !== result.latestVersion);
    const label = (result) => `${result.packageId} ${result.version}`;
    const sentences = [];
    if (updated.length) sentences.push(t('dialogs.extensions.updatedAll', { names: joinList(updated.map(label)) }));
    if (stale.length) sentences.push(t('dialogs.extensions.stillAt', { names: joinList(stale.map(label)), count: stale.length }));
    failed.forEach((outcome) => sentences.push(t('dialogs.extensions.couldNotUpdate', { name: outcome.prefix, error: outcome.error })));
    if (updated.length) sentences.push(t('dialogs.extensions.restartThem'));
    return {
        message: sentences.join(' '),
        severity: failed.length ? 'error' : stale.length ? 'warning' : null,
        updatedCount: updated.length
    };
}

// ---- Compatibility (docs/proposals/packageCompatibility.md) ----
//
// A newer release can exist that the running Konjugate cannot use. The update check reports it as `heldBack`
// ({ version, required, reason }) beside, never inside, the list of outdated packages, so it is a note and never a badge
// count. An installed package the running Konjugate cannot load is `incompatible` ({ required, running }).

// "1.5.0 needs Konjugate 1.2.0" -- null when there is nothing useful to say (an unusable release is not worth mentioning).
export function heldBackText(heldBack) {
    if (!heldBack) return null;
    if (heldBack.reason === 'app-version' && heldBack.required) return t('dialogs.extensions.needsVersion', { version: heldBack.version, required: heldBack.required });
    if (heldBack.reason === 'api-version') return t('dialogs.extensions.needsNewer', { version: heldBack.version });
    return null;
}

export function incompatibleText(incompatible) {
    return incompatible ? t('dialogs.extensions.needsLater', { required: incompatible.required, running: incompatible.running }) : null;
}

// The sentence to add to an install or update notice when the newest release was passed over for an earlier one that this
// Konjugate can use. `results` are the install results; each may carry `heldBack`. Empty when nothing was held back.
export function heldBackSentence(results) {
    const text = heldBackText(results.find((result) => result.heldBack)?.heldBack);
    return text ? t('dialogs.extensions.heldBackInstalled', { heldBack: text }) : '';
}

// The installed packages this Konjugate cannot load, in list order.
export function incompatibleEntries(entries) {
    return entries.filter((entry) => entry.incompatible);
}
