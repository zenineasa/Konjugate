/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Settings › Model assistant › Use a model you have (docs/proposals/assistantSignIn.md): the vendors' own tools (the Copilot
// CLI, and Claude Code where it is switched on), found on this computer or ready to install. A tool that is signed in offers
// Use it, which makes a configuration for it with its default model and puts it in use. One that is not installed offers
// Install…, which runs the vendor's own installer once the person agrees in the dialog the main process shows; one that is
// not signed in offers Sign in, which runs the tool's own sign-in. While either runs, its last lines are shown (a sign-in
// may print a link or a code) with Stop. `api` is window.aiProviders; `providers()` and `configurations()` are the catalog's,
// `activeUuid()` the configuration in use, and `use(uuid)` puts a configuration in use. Hidden when there is no tool at all
// (the web edition).
//
// A tool that keeps several accounts in Konjugate (Claude: a work and a personal account, say, each signed in to separately)
// has a row for each, each with its own sign-in, plan meters and Use it (a configuration of its own, naming the account), and
// Add another account under them. Rename and Remove are under More while there is more than one. `changed()` is told when
// configurations were removed with an account.

import { planUsageMeters } from './assistantPlanUsage.mjs';

const shownLines = 4;
// How long a tool's plan usage is shown before it is asked again (each ask runs the tool once; it costs nothing).
const planUsageSeconds = 60;

const firstAccount = 'default';

export function createAssistantToolsSection({ root, api, providers = () => [], configurations = () => [], activeUuid = () => null, use, changed = async () => {} }) {
    const find = (selector) => root.querySelector(selector);
    let tools = [];
    let checking = null;
    let message = { text: '', tone: 'neutral' };
    let task = null; // { provider, account, kind: 'install' | 'signIn' | 'switch' | 'signOut' | 'add' | 'remove', lines: [] }
    let renaming = null; // { provider, account }: the account whose name is being edited
    // Each signed-in account's plan usage, as last read: "provider|account" → { value, at }.
    const planUsage = new Map();
    const usageKey = (provider, account) => `${provider}|${account ?? firstAccount}`;

    api.onToolProgress?.((progress) => {
        if (!task || progress.provider !== task.provider) return;
        task.lines = [...task.lines, progress.line].slice(-shownLines);
        render();
    });

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function button(text, data, { primary = false } = {}) {
        const node = element('button', primary ? 'settingsButton primary' : 'settingsButton', text);
        node.type = 'button';
        Object.assign(node.dataset, data);
        node.disabled = task !== null;
        return node;
    }

    // The configuration that uses a tool's account (the first account for one that names none).
    const configurationFor = (provider, account = firstAccount) => configurations().find((configuration) => configuration.provider === provider
        && (configuration.toolAccount || firstAccount) === account);
    // The tool's accounts, or the tool itself as its one account when it keeps no others.
    const accountsOf = (tool) => (tool.multipleAccounts && tool.accounts?.length ? tool.accounts : [{ id: firstAccount, label: '', signedIn: tool.signedIn, account: tool.account, plan: tool.plan }]);
    const accountName = (tool, account) => account.label || account.account || `Account ${accountsOf(tool).indexOf(account) + 1}`;
    const rowLabel = (tool, account) => (accountsOf(tool).length > 1 || account.label ? `${tool.name} · ${accountName(tool, account)}` : tool.name);
    const describe = (tool) => {
        if (!tool.installed) return tool.description || 'Not installed';
        if (tool.signedIn === true) return `Signed in${tool.account ? ` as ${tool.account}` : ''}${tool.plan ? ` · ${tool.plan} plan` : ''}`;
        if (tool.signedIn === false && tool.elsewhere) return `Not signed in for Konjugate. Your terminal's Claude Code is signed in as ${tool.elsewhere}; Konjugate keeps a sign-in of its own.`;
        if (tool.signedIn === false) return 'Installed, not signed in';
        return 'Installed on this computer';
    };

    async function useTool(tool, account = accountsOf(tool)[0]) {
        message = { text: '', tone: 'neutral' };
        try {
            let configuration = configurationFor(tool.provider, account.id);
            if (!configuration) {
                const descriptor = providers().find((provider) => provider.id === tool.provider);
                configuration = await api.saveConfiguration({
                    name: rowLabel(tool, account), provider: tool.provider, model: 'default', timeoutSeconds: descriptor?.defaultTimeoutSeconds ?? 180,
                    ...(tool.multipleAccounts ? { toolAccount: account.id } : {})
                });
            }
            await use(configuration.uuid);
        } catch (error) {
            message = { text: error.message, tone: 'error' };
        }
        render();
    }

    // Installing or signing in; afterwards the tools are as the main process found them again.
    // `account`: which of the tool's accounts, for a tool that keeps several.
    async function runTask(tool, kind, account = firstAccount) {
        task = { provider: tool.provider, account: kind === 'add' ? null : account, kind, lines: [] };
        message = { text: '', tone: 'neutral' };
        render();
        const which = tool.multipleAccounts ? { account } : {};
        try {
            const result = kind === 'install' ? await api.installTool(tool.provider)
                : kind === 'signIn' ? await api.signInWithTool(tool.provider, which)
                    : kind === 'add' ? await api.addToolAccount(tool.provider)
                        : kind === 'remove' ? await api.removeToolAccount(tool.provider, account)
                            : await api.signOutOfTool(tool.provider, { thenSignIn: kind === 'switch', ...which });
            planUsage.delete(usageKey(tool.provider, kind === 'add' ? result?.account : account));
            if (result?.tools) tools = result.tools;
            const now = tools.find((item) => item.provider === tool.provider);
            const nowAccount = now && accountsOf(now).find((item) => item.id === (kind === 'add' ? result?.account : account));
            if (result?.ok) {
                const signedInAs = nowAccount?.account ? ` as ${nowAccount.account}` : '';
                message = kind === 'install'
                    ? { text: now?.installed ? `${tool.name} is installed.${now.signedIn === true ? '' : ' Sign in to use it.'}` : `The installer finished, but Konjugate cannot find ${tool.name} yet.`, tone: now?.installed ? 'success' : 'warning' }
                    : kind === 'signOut'
                        ? { text: `Signed out of ${tool.name} in Konjugate.${tool.ownSignIn ? ' Claude Code in your terminal is not affected.' : ''}`, tone: 'success' }
                        : kind === 'remove'
                            ? { text: `That ${tool.name} account was removed from Konjugate, with the models that used it.`, tone: 'success' }
                            : kind === 'add'
                                ? { text: `Another account added: signed in to ${tool.name}${signedInAs}. Choose Use it on its row to ask with it.`, tone: 'success' }
                                : { text: `Signed in to ${tool.name}${signedInAs}.`, tone: 'success' };
            } else if (kind === 'add' && result?.account && result?.error?.code !== 'installCancelled') {
                message = { text: `The new account was added, but not signed in${result?.error?.code === 'taskCancelled' ? '' : `: ${result?.error?.message || 'the sign-in did not finish'}`}. Sign in on its row, or remove it.`, tone: 'warning' };
            } else if (!['installCancelled', 'taskCancelled'].includes(result?.error?.code)) {
                message = { text: result?.error?.message || 'That did not finish.', tone: 'error' };
            }
            if (kind === 'remove' && result?.ok) await changed();
        } catch (error) {
            message = { text: error.message, tone: 'error' };
        } finally {
            task = null;
            render();
            readPlanUsage();
        }
    }

    async function rename(tool, account, label) {
        renaming = null;
        try {
            tools = await api.renameToolAccount(tool.provider, account.id, label);
        } catch (error) {
            message = { text: error.message, tone: 'error' };
        }
        render();
    }

    // A tool's row: for a tool not installed, the tool; installed, one row for each of its accounts (one for most tools).
    function rows(tool) {
        if (!tool.installed) {
            const item = element('div', 'settingsItem assistantToolRow');
            item.dataset.toolRow = tool.provider;
            item.setAttribute('role', 'listitem');
            const text = element('div', 'settingsItemText');
            text.append(element('span', 'settingsItemLabel', tool.name), element('small', 'settingsItemHint', describe(tool)));
            const control = element('div', 'settingsItemControl');
            if (task?.provider === tool.provider) appendProgress(text, control);
            else if (tool.installable) {
                const install = button('Install…', { toolInstall: tool.provider });
                install.addEventListener('click', () => runTask(tool, 'install'));
                control.append(install);
            }
            item.append(text, control);
            return [item];
        }
        const accounts = accountsOf(tool);
        const shown = accounts.map((account, index) => accountRow(tool, account, index));
        if (tool.multipleAccounts) {
            const item = element('div', 'settingsItem assistantToolRow assistantToolAddAccount');
            item.setAttribute('role', 'listitem');
            const text = element('div', 'settingsItemText');
            text.append(element('small', 'settingsItemHint', 'A work and a personal account, say: each is signed in to separately, and each of your models uses one.'));
            const control = element('div', 'settingsItemControl');
            if (task?.provider === tool.provider && task.kind === 'add') appendProgress(text, control);
            else {
                const add = button('Add another account…', { toolAddAccount: tool.provider });
                add.title = `Sign in to ${tool.name} with another account, kept beside this one`;
                add.addEventListener('click', () => runTask(tool, 'add'));
                control.append(add);
            }
            item.append(text, control);
            shown.push(item);
        }
        return shown;
    }

    function appendProgress(text, control) {
        text.append(element('small', 'assistantToolProgress', task.lines.join('\n') || (task.kind === 'install' ? 'Installing…' : task.kind === 'signOut' ? 'Signing out…' : task.kind === 'remove' ? 'Removing…' : 'Waiting for your browser…')));
        const stop = element('button', 'settingsButton', 'Stop');
        stop.type = 'button';
        stop.dataset.toolStop = task.provider;
        stop.addEventListener('click', () => api.cancelToolTask());
        control.append(stop);
    }

    function accountRow(tool, account, index) {
        const several = accountsOf(tool).length > 1;
        const item = element('div', 'settingsItem assistantToolRow');
        // The first account's row is the tool's row, as it is for a tool with one account.
        if (index === 0) item.dataset.toolRow = tool.provider;
        item.dataset.toolAccount = account.id;
        item.setAttribute('role', 'listitem');
        const text = element('div', 'settingsItemText');
        const control = element('div', 'settingsItemControl');
        const data = (key) => ({ [key]: tool.provider, toolAccount: account.id });
        if (renaming?.provider === tool.provider && renaming.account === account.id) {
            const field = element('input', 'settingsInput assistantToolAccountName');
            Object.assign(field, { type: 'text', maxLength: 80, value: account.label, placeholder: account.account || 'Work, Personal…' });
            field.ariaLabel = 'Name of this account';
            field.dataset.toolAccountName = account.id;
            const save = button('Save', data('toolRenameSave'), { primary: true });
            save.addEventListener('click', () => rename(tool, account, field.value));
            field.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') { event.preventDefault(); rename(tool, account, field.value); }
                if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); renaming = null; render(); }
            });
            const cancel = button('Cancel', data('toolRenameCancel'));
            cancel.addEventListener('click', () => { renaming = null; render(); });
            text.append(field);
            control.append(save, cancel);
            item.append(text, control);
            queueMicrotask(() => field.focus());
            return item;
        }
        const hint = describe({ ...tool, signedIn: account.signedIn, account: account.account, plan: account.plan, elsewhere: index === 0 ? tool.elsewhere : '' });
        text.append(element('span', 'settingsItemLabel', rowLabel(tool, account)), element('small', 'settingsItemHint', hint));
        if (task?.provider === tool.provider && task.account === account.id) {
            appendProgress(text, control);
            item.append(text, control);
            return item;
        }
        const existing = configurationFor(tool.provider, account.id);
        if (existing && existing.uuid === activeUuid()) control.append(element('i', 'settingsBadge', 'In use'));
        else if (account.signedIn !== false) {
            const useIt = button('Use it', data('toolUse'), { primary: true });
            useIt.addEventListener('click', async () => { useIt.disabled = true; await useTool(tool, account); });
            control.append(useIt);
        }
        if (account.signedIn !== true) {
            const signIn = button('Sign in', data('toolSignIn'), { primary: account.signedIn === false });
            signIn.addEventListener('click', () => runTask(tool, 'signIn', account.id));
            control.append(signIn);
        } else if (tool.signOutable) {
            // Konjugate's own sign-in of the tool: another account, or none.
            const change = button('Switch account…', data('toolSwitch'));
            change.title = 'Sign out, then sign in with another account in your browser';
            change.addEventListener('click', () => runTask(tool, 'switch', account.id));
            const out = button('Sign out', data('toolSignOut'));
            out.title = tool.ownSignIn ? 'Sign Konjugate out of this account (your terminal stays signed in)' : 'Sign out of this account';
            out.addEventListener('click', () => runTask(tool, 'signOut', account.id));
            control.append(change, out);
        }
        if (several) {
            const more = element('details', 'assistantToolMore');
            const summary = element('summary', 'settingsButton', 'More');
            summary.title = 'Rename or remove this account';
            const menu = element('div', 'assistantToolMoreMenu');
            const renameButton = button('Rename…', data('toolRename'));
            renameButton.addEventListener('click', () => { renaming = { provider: tool.provider, account: account.id }; render(); });
            menu.append(renameButton);
            if (account.id !== firstAccount) {
                const remove = button('Remove', data('toolRemoveAccount'));
                remove.title = 'Sign this account out and forget it here; the models that use it are removed too';
                remove.addEventListener('click', () => {
                    const used = configurations().filter((configuration) => configuration.provider === tool.provider && configuration.toolAccount === account.id);
                    const models = used.length ? ` The ${used.length === 1 ? 'model that uses it' : `${used.length} models that use it`} will be removed too.` : '';
                    if (window.confirm(`Remove ${rowLabel(tool, account)} from Konjugate? It is signed out here first.${models}`)) runTask(tool, 'remove', account.id);
                });
                menu.append(remove);
            }
            more.append(summary, menu);
            control.append(more);
        }
        const used = account.signedIn === true && planUsage.get(usageKey(tool.provider, account.id))?.value;
        if (used) text.append(planUsageMeters(used));
        item.append(text, control);
        return item;
    }

    function render() {
        const shown = tools.filter((tool) => tool.installed || tool.installable);
        root.hidden = !shown.length;
        find('#assistantToolList').replaceChildren(...shown.flatMap(rows));
        const line = find('#assistantToolStatus');
        if (message.tone === 'error' && message.text && message.text !== render.lastLogged) {
            console.warn(`[assistant] ${message.text}`);
            render.lastLogged = message.text;
        }
        line.textContent = message.text;
        line.className = `settingsNote assistantConfigurationStatus ${message.tone}`;
        line.hidden = !message.text;
    }

    // Asks the main process what is installed. An ask while one is under way (asking Claude Code takes a few seconds) asks
    // again once that one ends, since a tool may have been installed or signed in to in between.
    let askAgain = false;
    function check() {
        if (checking) {
            askAgain = true;
            return checking;
        }
        checking = api.detectTools()
            .then((found) => { tools = Array.isArray(found) ? found : []; })
            .catch(() => { tools = []; })
            .finally(() => {
                checking = null;
                render();
                readPlanUsage();
                if (askAgain) {
                    askAgain = false;
                    check();
                }
            });
        return checking;
    }

    // Each signed-in account's plan usage, read again once the last reading is older than planUsageSeconds.
    function readPlanUsage() {
        for (const tool of tools) {
            if (!tool.planUsage || !tool.installed) continue;
            for (const account of accountsOf(tool)) {
                if (account.signedIn !== true) continue;
                const key = usageKey(tool.provider, account.id);
                const last = planUsage.get(key);
                if (last && (last.pending || Date.now() - last.at < planUsageSeconds * 1000)) continue;
                planUsage.set(key, { ...last, pending: true });
                (tool.multipleAccounts ? api.planUsage?.(tool.provider, account.id) : api.planUsage?.(tool.provider))
                    ?.then((value) => { planUsage.set(key, { value, at: Date.now() }); })
                    .catch(() => { planUsage.set(key, { value: null, at: Date.now() }); })
                    .finally(render);
            }
        }
    }

    return Object.freeze({ check, render });
}
