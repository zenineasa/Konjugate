/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Settings › Model assistant › Use a model you have (docs/proposals/assistantSignIn.md): the vendors' own tools (Claude Code, the
// Copilot CLI and the Antigravity CLI), found on this computer or ready to install. A tool that is signed in offers
// Use it, which makes a configuration for it with its default model and puts it in use. One that is not installed offers
// Install…, which runs the vendor's own installer once the person agrees in the dialog the main process shows; one that is
// not signed in offers Sign in, which runs the tool's own sign-in (or, for a tool that signs in only in its own interactive
// session, opens it in a terminal window, where the person finishes it). While either runs, its last lines are shown (a sign-in
// may print a link or a code) with Stop. `api` is window.aiProviders; `providers()` and `configurations()` are the catalog's,
// `activeUuid()` the configuration in use, and `use(uuid)` puts a configuration in use. Hidden when there is no tool at all
// (the web edition).
//
// A tool that keeps several accounts in Konjugate (Claude: a work and a personal one, say, each signed in to separately) lists
// them (on its card in Your models), each named by its email ("Claude (me@work.example)", with the plan where two share an email), with its
// own plan meters, Sign in when it is signed out, and Remove. Add another account signs in a new one. The models stay the
// tool's, not an account's: which account a request runs as is chosen in the assistant's panel, and with two or more accounts,
// "Confidential projects use" picks the one for projects marked confidential (`choices()` are the app's choices,
// `changed()` is told when an account was signed in, signed out or removed, or a choice changed).

import { planUsageMeters } from './assistantPlanUsage.mjs';
import { localizedMessage, t } from '../i18n.mjs';

const shownLines = 4;
// How long an account's plan usage is shown before it is asked again (each ask runs the tool once; it costs nothing).
const planUsageSeconds = 60;
const firstAccount = 'default';

// What an account is called wherever it is chosen: the tool's short name and the email, with the plan where another account
// has the same email (a personal and a company plan, say). Shared with the panel.
export function toolAccountName(tool, account, accounts = tool.accounts ?? []) {
    const short = tool.shortName ?? tool.name.replace(/\s*\(.*\)\s*$/, '');
    if (account.signedIn !== true || !account.account) return t('settings.tools.accountSignedOut', { tool: short });
    const shared = accounts.filter((item) => item.account === account.account).length > 1;
    return `${short} (${account.account}${shared && account.plan ? ` · ${account.plan}` : ''})`;
}

// In Settings' tabs: the tools' rows are on Sign in (to install, sign in and add an account; `manage(provider)` is Manage ›), and
// each tool's accounts, limits, Remove and confidential choice are built by `manageRows(provider)` for its card in Your models.
// `rendered()` is told whenever they change, so the card is drawn again; messages go to every `statusLines()` element too.
export function createAssistantToolsSection({ root, api, providers = () => [], configurations = () => [], activeUuid = () => null, use, choices = () => ({}), changed = async () => {}, manage = () => {}, rendered = () => {}, statusLines = () => [] }) {
    const find = (selector) => root.querySelector(selector);
    let tools = [];
    // Counts the lists a task's result put in place: a detection asked before one of them answers with what was there before the
    // task (a sign-out it had not seen), so what it says is left out.
    let taskLists = 0;
    let checking = null;
    let message = { text: '', tone: 'neutral' };
    let task = null; // { provider, account, kind: 'install' | 'signIn' | 'add' | 'signOut' | 'remove', lines: [] }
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

    const configurationFor = (provider) => configurations().find((configuration) => configuration.provider === provider);
    const several = (tool) => tool.multipleAccounts === true;
    const accountsOf = (tool) => (several(tool) ? tool.accounts ?? [] : []);
    const describe = (tool) => {
        if (!tool.installed) return tool.description || t('settings.tools.notInstalled');
        if (several(tool)) {
            const signedIn = accountsOf(tool).filter((account) => account.signedIn === true).length;
            if (signedIn) return t('settings.tools.signedInAccounts', { count: signedIn });
        } else if (tool.signedIn === true) return `${tool.account ? t('settings.signIn.signedInAs', { account: tool.account }) : t('settings.signIn.signedIn')}${tool.plan ? ` · ${t('settings.tools.plan', { plan: tool.plan })}` : ''}`;
        if (tool.signedIn === false && tool.elsewhere) return t('settings.tools.signedInElsewhere', { account: tool.elsewhere });
        // A tool whose sign-in Konjugate cannot ask (Copilot) and that has no account of Konjugate's own: the terminal's is used.
        if (several(tool) && tool.signedIn === null && !accountsOf(tool).length) return t('settings.tools.usesTerminal');
        // One that signs in only in its own session (the Antigravity CLI): its own sign-in is used, and Sign in opens it in a terminal.
        if (tool.terminalSignIn && tool.signedIn === null) return t('settings.tools.usesToolSignIn');
        if (tool.signedIn === false) return t('settings.tools.notSignedIn');
        return t('settings.tools.installed');
    };

    async function useTool(tool) {
        message = { text: '', tone: 'neutral' };
        try {
            let configuration = configurationFor(tool.provider);
            if (!configuration) {
                const descriptor = providers().find((provider) => provider.id === tool.provider);
                configuration = await api.saveConfiguration({
                    name: tool.name, provider: tool.provider, model: 'default', timeoutSeconds: descriptor?.defaultTimeoutSeconds ?? 180
                });
            }
            await use(configuration.uuid);
        } catch (error) {
            message = { text: localizedMessage(error), tone: 'error' };
        }
        render();
    }

    // Installing, signing in (an account again, or a new one), signing out or removing an account; afterwards the tools are as
    // the main process found them again.
    async function runTask(tool, kind, account = null) {
        task = { provider: tool.provider, account, kind, lines: [] };
        message = { text: '', tone: 'neutral' };
        render();
        try {
            const result = kind === 'install' ? await api.installTool(tool.provider)
                : kind === 'signIn' || kind === 'add' ? await api.signInWithTool(tool.provider, account ? { account } : {})
                    : kind === 'remove' ? await api.removeToolAccount(tool.provider, account)
                        : await api.signOutOfTool(tool.provider, account ? { account } : {});
            const which = result?.account ?? account;
            planUsage.delete(usageKey(tool.provider, which));
            if (result?.tools) {
                tools = result.tools;
                taskLists += 1;
            }
            const now = tools.find((item) => item.provider === tool.provider);
            const nowAccount = now && several(now) ? accountsOf(now).find((item) => item.id === which) : now;
            if (result?.ok) {
                const accountName = nowAccount?.account ?? '';
                const twice = now && several(now) && nowAccount?.account && accountsOf(now).filter((item) => item.account === nowAccount.account).length > 1;
                const terminal = tool.ownSignIn ? ` ${t('settings.tools.terminalUnaffected')}` : '';
                message = kind === 'install'
                    ? { text: now?.installed ? `${t('settings.tools.isInstalled', { tool: tool.name })}${now.signedIn === true ? '' : ` ${t('settings.tools.signInToUse')}`}` : t('settings.tools.installerCannotFind', { tool: tool.name }), tone: now?.installed ? 'success' : 'warning' }
                    : result.inTerminal
                        ? { text: t('settings.tools.signInOpened', { tool: tool.name }), tone: 'neutral' }
                    : kind === 'signOut'
                        ? { text: `${t('settings.tools.signedOut', { tool: tool.name })}${terminal}`, tone: 'success' }
                        : kind === 'remove'
                            ? { text: tool.removalNote ? `${t('settings.tools.removed')} ${tool.removalNote}` : `${t('settings.tools.signedOutRemoved')}${terminal}`, tone: 'success' }
                            : twice && !nowAccount.plan
                                ? { text: t(accountName ? 'settings.tools.signedInTwiceAs' : 'settings.tools.signedInTwice', { tool: tool.name, account: accountName }), tone: 'warning' }
                                : { text: t(accountName ? 'settings.tools.signedInToAs' : 'settings.tools.signedInTo', { tool: tool.name, account: accountName }), tone: 'success' };
                if (kind !== 'install') await changed();
            } else if (!['installCancelled', 'taskCancelled'].includes(result?.error?.code)) {
                message = { text: result?.error?.message || t('settings.tools.didNotFinish'), tone: 'error' };
            }
        } catch (error) {
            message = { text: localizedMessage(error), tone: 'error' };
        } finally {
            task = null;
            render();
            readPlanUsage();
        }
    }

    function progress(text, control) {
        text.append(element('small', 'assistantToolProgress', task.lines.join('\n') || t(task.kind === 'install' ? 'settings.tools.installing' : task.kind === 'signOut' ? 'settings.tools.signingOut' : task.kind === 'remove' ? 'settings.tools.removing' : 'settings.signIn.waiting')));
        const stop = element('button', 'settingsButton', t('settings.tools.stop'));
        stop.type = 'button';
        stop.dataset.toolStop = task.provider;
        stop.addEventListener('click', () => api.cancelToolTask());
        control.append(stop);
    }

    function item(className) {
        const node = element('div', `settingsItem assistantToolRow ${className}`.trim());
        node.setAttribute('role', 'listitem');
        return node;
    }

    // The tool's own row, then, for a tool that keeps several accounts, one row for each, Confidential projects use, and Add
    // another account.
    function rows(tool) {
        const row = item('');
        row.dataset.toolRow = tool.provider;
        const text = element('div', 'settingsItemText');
        // A tool not answered yet is named, with nothing to do until it has.
        text.append(element('span', 'settingsItemLabel', tool.name), element('small', 'settingsItemHint', tool.checking ? t('settings.tools.checking') : describe(tool)));
        const control = element('div', 'settingsItemControl');
        row.append(text, control);
        if (tool.checking) {
            row.dataset.toolChecking = '';
            return [row];
        }
        const accounts = accountsOf(tool);
        if (task?.provider === tool.provider && (!task.account || !several(tool)) && task.kind !== 'add') progress(text, control);
        else if (!tool.installed) {
            if (tool.installable) {
                const install = button(t('settings.tools.install'), { toolInstall: tool.provider });
                install.addEventListener('click', () => runTask(tool, 'install'));
                control.append(install);
            }
        } else {
            const existing = configurationFor(tool.provider);
            if (existing && existing.uuid === activeUuid()) control.append(element('i', 'settingsBadge', t('settings.inUse')));
            else if (tool.signedIn !== false) {
                const useIt = button(t('settings.useIt'), { toolUse: tool.provider }, { primary: true });
                useIt.addEventListener('click', async () => { useIt.disabled = true; await useTool(tool); });
                control.append(useIt);
            }
            if (several(tool)) {
                // With no account yet, signing in adds the first.
                if (!accounts.length && task?.provider !== tool.provider) {
                    // The main step only when nothing else can be used yet; beside Use it, a second one.
                    const signIn = button(t('settings.tools.signIn'), { toolSignIn: tool.provider }, { primary: tool.signedIn === false });
                    signIn.addEventListener('click', () => runTask(tool, 'add'));
                    control.append(signIn);
                }
            } else if (tool.signedIn !== true) {
                const signIn = button(t('settings.tools.signIn'), { toolSignIn: tool.provider }, { primary: tool.signedIn === false });
                signIn.addEventListener('click', () => runTask(tool, 'signIn'));
                control.append(signIn);
            } else if (tool.signOutable) {
                const out = button(t('settings.tools.signOut'), { toolSignOut: tool.provider });
                out.title = tool.ownSignIn ? t('settings.tools.signOutKonjugateTitle') : t('settings.tools.signOutTitle');
                out.addEventListener('click', () => runTask(tool, 'signOut'));
                control.append(out);
            }
            const used = !several(tool) && tool.signedIn === true && planUsage.get(usageKey(tool.provider))?.value;
            if (used) text.append(planUsageMeters(used));
        }
        if (!tool.installed || !several(tool)) return [row];
        const shown = [row];
        if (accounts.length) {
            // Its accounts are managed on its card in Your models; here, the way there, and adding another.
            const manageButton = button(t('settings.tools.manage'), { toolManage: tool.provider });
            manageButton.title = t('settings.tools.manageTitle');
            manageButton.addEventListener('click', () => manage(tool.provider));
            control.append(manageButton);
            const add = item('assistantToolAddAccount');
            const addText = element('div', 'settingsItemText');
            addText.append(element('small', 'settingsItemHint', t('settings.tools.addHint')));
            const addControl = element('div', 'settingsItemControl');
            if (task?.provider === tool.provider && task.kind === 'add') progress(addText, addControl);
            else {
                const another = button(t('settings.tools.addAccount'), { toolAddAccount: tool.provider });
                another.title = t('settings.tools.addAccountTitle', { tool: tool.name });
                another.addEventListener('click', () => runTask(tool, 'add'));
                addControl.append(another);
            }
            add.append(addText, addControl);
            shown.push(add);
        } else if (task?.provider === tool.provider && task.kind === 'add') progress(text, control);
        return shown;
    }

    function accountRow(tool, account) {
        const row = item('assistantToolAccount');
        row.dataset.toolAccount = account.id;
        const text = element('div', 'settingsItemText');
        const control = element('div', 'settingsItemControl');
        const data = (key) => ({ [key]: tool.provider, toolAccount: account.id });
        const hint = account.signedIn === true ? (account.plan ? t('settings.tools.plan', { plan: account.plan }) : t('settings.signIn.signedIn'))
            : account.signedIn === false ? t('settings.tools.accountSignedOutHint') : t('settings.tools.accountUnknown');
        // On the tool's own card, an account goes by its email (and plan where two share it); the tool is named above.
        const label = account.signedIn === true && account.account ? toolAccountName(tool, account).replace(/^[^(]*\((.*)\)$/, '$1') : t('settings.tools.anAccountSignedOut');
        text.append(element('span', 'settingsItemLabel', label), element('small', 'settingsItemHint', hint));
        if (task?.provider === tool.provider && task.account === account.id) progress(text, control);
        else {
            if (account.signedIn === false) {
                const signIn = button(t('settings.tools.signIn'), data('toolSignIn'), { primary: true });
                signIn.addEventListener('click', () => runTask(tool, 'signIn', account.id));
                control.append(signIn);
            }
            const remove = button(t('common.remove'), data('toolRemoveAccount'));
            remove.title = tool.removalNote ? t('settings.tools.forgetTitle') : tool.ownSignIn ? t('settings.tools.signOutForgetKonjugateTitle') : t('settings.tools.signOutForgetTitle');
            remove.addEventListener('click', () => {
                if (window.confirm(`${t('settings.tools.removeConfirm', { account: toolAccountName(tool, account) })} ${tool.removalNote || t('settings.tools.signedOutFirst')}`)) runTask(tool, 'remove', account.id);
            });
            control.append(remove);
            const used = account.signedIn === true && planUsage.get(usageKey(tool.provider, account.id))?.value;
            if (used) text.append(planUsageMeters(used));
        }
        row.append(text, control);
        return row;
    }

    // Which account projects marked confidential ask with, whatever was chosen last: kept by the app, not in the projects.
    function confidentialRow(tool) {
        const row = item('assistantToolConfidential');
        const text = element('div', 'settingsItemText');
        text.append(element('span', 'settingsItemLabel', t('settings.tools.confidentialUse')), element('small', 'settingsItemHint', t('settings.tools.confidentialHint')));
        const control = element('div', 'settingsItemControl');
        const select = element('select', 'settingsSelect');
        select.dataset.toolConfidential = tool.provider;
        select.ariaLabel = t('settings.tools.confidentialLabel');
        select.append(new Option(t('settings.tools.chosenLast'), ''), ...accountsOf(tool).filter((account) => account.signedIn === true).map((account) => new Option(toolAccountName(tool, account), account.id)));
        select.value = choices()?.[tool.provider]?.confidential ?? '';
        if (select.value !== (choices()?.[tool.provider]?.confidential ?? '')) select.value = '';
        select.disabled = task !== null;
        select.addEventListener('change', async () => {
            try {
                await api.setToolAccountChoice(tool.provider, 'confidential', select.value || null);
                await changed();
            } catch (error) {
                message = { text: localizedMessage(error), tone: 'error' };
                render();
            }
        });
        control.append(select);
        row.append(text, control);
        return row;
    }

    function render() {
        const shown = tools.filter((tool) => tool.checking || tool.installed || tool.installable);
        root.hidden = !shown.length;
        find('#assistantToolList').replaceChildren(...shown.flatMap(rows));
        const line = find('#assistantToolStatus');
        if (message.tone === 'error' && message.text && message.text !== render.lastLogged) {
            console.warn(`[assistant] ${message.text}`);
            render.lastLogged = message.text;
        }
        for (const each of [line, ...statusLines()].filter(Boolean)) {
            each.textContent = message.text;
            each.className = `settingsNote assistantConfigurationStatus ${message.tone}`;
            each.hidden = !message.text;
        }
        rendered();
    }

    // Asks the main process what is installed. Each tool's row shows at once, Checking… until that tool answers (asking Claude
    // Code takes a few seconds, the Antigravity CLI up to twenty), and fills in as it does; a tool already found keeps what was
    // found until it answers again. An ask while one is under way asks again once that one ends, since a tool may have been
    // installed or signed in to in between.
    let askAgain = false;
    function heard(found) {
        if (!Array.isArray(found)) return;
        tools = found.map((tool) => (tool.checking ? tools.find((known) => known.provider === tool.provider && !known.checking) ?? tool : tool));
        render();
        readPlanUsage();
    }
    function check() {
        if (checking) {
            askAgain = true;
            return checking;
        }
        const asked = taskLists;
        const current = () => taskLists === asked;
        checking = api.detectTools((found) => { if (current()) heard(found); })
            .then((found) => { if (current()) tools = Array.isArray(found) ? found : []; })
            .catch(() => { if (current()) tools = []; })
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
            const accounts = several(tool) ? accountsOf(tool) : tool.signedIn === true ? [{ id: null, signedIn: true }] : [];
            for (const account of accounts) {
                if (account.signedIn !== true) continue;
                const key = usageKey(tool.provider, account.id);
                const last = planUsage.get(key);
                if (last && (last.pending || Date.now() - last.at < planUsageSeconds * 1000)) continue;
                planUsage.set(key, { ...last, pending: true });
                (account.id ? api.planUsage?.(tool.provider, account.id) : api.planUsage?.(tool.provider))
                    ?.then((value) => { planUsage.set(key, { value, at: Date.now() }); })
                    .catch(() => { planUsage.set(key, { value: null, at: Date.now() }); })
                    .finally(render);
            }
        }
    }

    // A tool's accounts (each with its limits and Remove, or Sign in when signed out) and, with two or more signed in, which
    // confidential projects use: for its card in Your models. Empty for a tool with no accounts of Konjugate's own.
    function manageRows(provider) {
        const tool = tools.find((item) => item.provider === provider);
        if (!tool?.installed || !several(tool)) return [];
        const accounts = accountsOf(tool);
        const shown = accounts.map((account) => accountRow(tool, account));
        if (accounts.filter((account) => account.signedIn === true).length > 1) shown.push(confidentialRow(tool));
        return shown;
    }

    // The tools as last found, for the panel's account choice.
    // Use it, from a card in Your models for a tool signed in that no model uses yet.
    const useProvider = (provider) => { const tool = tools.find((item) => item.provider === provider); return tool ? useTool(tool) : null; };
    return Object.freeze({ check, render, tools: () => tools, manageRows, useProvider });
}
