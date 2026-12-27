/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The review a person sees before a package is installed in the web edition: what it is, what it adds and what it may do. The desktop
// shows the same facts in a native message box (packageInstall in src/main.mjs); a browser has none to match, so this is a <dialog>.

import { listSeparator, t } from '../../i18n.mjs';

// What each permission a package may ask for lets it do, in words (read when shown, so in the language chosen); one not listed here is
// shown by its id.
const permissionWords = {
    get 'results.read'() { return t('packages.review.permission.results_read'); },
    get 'timeline.read'() { return t('packages.review.permission.timeline_read'); },
    get 'timeline.seek'() { return t('packages.review.permission.timeline_seek'); },
    get 'selection.read'() { return t('packages.review.permission.selection_read'); },
    get 'results.live.read'() { return t('packages.review.permission.results_live_read'); },
    get 'simulation.status.read'() { return t('packages.review.permission.simulation_status_read'); },
    get 'simulation.pacing.read'() { return t('packages.review.permission.simulation_pacing_read'); },
    get 'simulation.pacing.control'() { return t('packages.review.permission.simulation_pacing_control'); },
    get 'results.export'() { return t('packages.review.permission.results_export'); },
    get 'project.data'() { return t('packages.review.permission.project_data'); },
    get 'settings.store'() { return t('packages.review.permission.settings_store'); },
    get 'data.import'() { return t('packages.review.permission.data_import'); },
    get 'scenario.run'() { return t('packages.review.permission.scenario_run'); },
    get 'model.open'() { return t('packages.review.permission.model_open'); },
    get 'pages.open'() { return t('packages.review.permission.pages_open'); },
    get 'analysis.infer'() { return t('packages.review.permission.analysis_infer'); },
    get 'network.fetch'() { return t('packages.review.permission.network_fetch'); },
    get 'links.open'() { return t('packages.review.permission.links_open'); },
    get 'files.store'() { return t('packages.review.permission.files_store'); },
    get 'component.save'() { return t('packages.review.permission.component_save'); }
};

// What the publisher check found, in words the person can act on. Advisory, as on the desktop: nothing here stops an install.
function describeVerification(verification) {
    if (!verification) return null;
    switch (verification.status) {
        case 'verified': return t(verification.postQuantum ? 'packages.review.verifiedPostQuantum' : 'packages.review.verified', { owner: verification.owner, prefix: verification.prefix });
        case 'unsigned': return t('packages.review.unsigned', { prefix: verification.reservedPrefix });
        case 'unclaimed': return t('packages.review.unclaimed');
        // Which algorithm this browser lacks (ML-DSA-87 is not yet in every browser's WebCrypto).
        case 'unverifiable': return `${t('packages.review.unverifiable')} ${verification.reason ?? ''}`.trim();
        default: return t('packages.review.invalid', { reason: verification.reason });
    }
}

const kindWords = { get addon() { return t('packages.review.kind.addon'); }, get plugin() { return t('packages.review.kind.plugin'); } };

const count = (items, kind) => items.filter((item) => item.kind === kind).length;

function describeAdditions(contributionManifest) {
    const items = contributionManifest.contributes ?? [];
    if (!Array.isArray(items)) {
        const launcher = contributionManifest.kind === 'launcher';
        return (items.toolstrip ?? []).map((button) => ({ text: t(launcher ? 'packages.review.adds.launcherButton' : 'packages.review.adds.viewButton', { label: button.label }) }));
    }
    const components = count(items, 'component');
    const examples = count(items, 'example');
    const providers = items.filter((item) => item.runtime === 'python').length;
    // Each with whether it is a Python provider, which the review says more of.
    return [
        providers ? { text: t('packages.review.adds.providers', { count: providers, n: String(providers) }), python: true } : null,
        components ? { text: t('packages.review.adds.components', { count: components, n: String(components) }) } : null,
        examples ? { text: t('packages.review.adds.examples', { count: examples, n: String(examples) }) } : null
    ].filter(Boolean);
}

function text(tag, content, className = '') {
    const element = document.createElement(tag);
    element.textContent = content;
    if (className) element.className = className;
    return element;
}

// Resolves true when the person chooses Install, false when they cancel or dismiss the dialog.
export function reviewPackage({ packageManifest, contributionManifest, notes = [], verification = null }) {
    return new Promise((resolve) => {
        const dialog = document.createElement('dialog');
        dialog.className = 'passwordDialog webPackageReviewDialog';
        const form = document.createElement('form');
        form.method = 'dialog';
        const additions = describeAdditions(contributionManifest);
        const permissions = contributionManifest.permissions ?? [];
        form.append(
            text('span', t('packages.review.kicker'), 'contextKicker'),
            text('strong', t('packages.review.title', { name: packageManifest.name, version: packageManifest.version })),
            text('p', `${kindWords[packageManifest.packageType] ?? t('packages.review.kind.package')} · ${packageManifest.packageId}`)
        );
        const list = document.createElement('ul');
        list.className = 'webPackageReviewList';
        list.append(...(additions.length ? additions.map((item) => text('li', item.text)) : [text('li', t('packages.review.addsNothing'))]));
        form.append(list);
        const publisher = describeVerification(verification);
        if (publisher) form.append(text('p', publisher, verification.status === 'verified' ? 'webPackageVerified' : 'webPackageUnverified'));
        if (notes.length) form.append(...notes.map((note) => text('p', note)));
        form.append(text('p', permissions.length ? t('packages.review.mayIntro') : t('packages.review.noPermissions')));
        if (permissions.length) {
            const allowed = document.createElement('ul');
            allowed.className = 'webPackageReviewList';
            allowed.append(...permissions.map((permission) => text('li', permissionWords[permission] ?? permission)));
            form.append(allowed);
        }
        // Pyodide can reach the page's own scripts, so a provider is not walled off from it as an add-on will be (stage 3 of the proposal).
        if (additions.some((item) => item.python)) form.append(text('p', t('packages.review.pythonAccess')));
        if (packageManifest.packageType === 'addon') form.append(text('p', t('packages.review.addonWalled')));
        const hosts = contributionManifest.network?.hosts ?? [];
        if (permissions.includes('network.fetch') && hosts.length) form.append(text('p', t('packages.review.network', { hosts: hosts.join(listSeparator()) })));
        form.append(text('p', t('packages.review.storedHere')));
        const footer = document.createElement('footer');
        const cancel = text('button', t('common.cancel'));
        cancel.type = 'button';
        const install = text('button', t('packages.review.install'), 'doneButton');
        install.type = 'submit';
        footer.append(cancel, install);
        form.append(footer);
        dialog.append(form);
        let answer = false;
        cancel.addEventListener('click', () => dialog.close());
        form.addEventListener('submit', () => { answer = true; });
        dialog.addEventListener('close', () => { dialog.remove(); resolve(answer); });
        document.body.append(dialog);
        dialog.showModal();
    });
}
