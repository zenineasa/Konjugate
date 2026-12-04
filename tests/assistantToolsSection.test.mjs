/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { t } from '../src/i18n.mjs';

// Just enough of the DOM for the section to draw its rows into.
class FakeElement extends EventTarget {
    constructor(tag = 'div') {
        super();
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.dataset = {};
        this.attributes = {};
        this.className = '';
        this.textContent = '';
        this.hidden = false;
    }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    setAttribute(name, value) { this.attributes[name] = value; }
    get text() { return [this.textContent, ...this.children.map((child) => child.text)].filter(Boolean).join(' '); }
    all() { return [this, ...this.children.flatMap((child) => child.all())]; }
}
globalThis.document = { createElement: (tag) => new FakeElement(tag) };

const { createAssistantToolsSection } = await import('../src/renderer/assistantToolsSection.mjs');

function make() {
    const list = new FakeElement();
    const status = new FakeElement();
    const root = new FakeElement();
    root.querySelector = (selector) => ({ '#assistantToolList': list, '#assistantToolStatus': status })[selector] ?? null;
    const asks = [];
    const api = {
        detectTools(onUpdate) {
            let answer;
            const done = new Promise((resolve) => { answer = resolve; });
            asks.push({ onUpdate, answer });
            return done;
        }
    };
    const section = createAssistantToolsSection({ root, api, use: async () => {} });
    const row = (provider) => list.children.find((child) => child.dataset.toolRow === provider);
    const buttons = (provider) => row(provider).all().filter((node) => node.tagName === 'BUTTON');
    return { section, root, api, asks, row, buttons };
}

const tool = (provider, extra = {}) => ({ provider, name: provider, account: '', plan: '', signedIn: null, description: '', installable: true, ownSignIn: false, terminalSignIn: false, multipleAccounts: false, removalNote: '', signOutable: false, planUsage: false, ...extra });
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('every tool has a row at once, saying Checking… with nothing to press until it answers', async () => {
    const { section, root, asks, row, buttons } = make();
    const checked = section.check();
    asks[0].onUpdate([tool('claudeCode', { checking: true, installed: null }), tool('antigravityCli', { checking: true, installed: null })]);
    assert.equal(root.hidden, false);
    for (const provider of ['claudeCode', 'antigravityCli']) {
        assert.match(row(provider).text, new RegExp(t('settings.tools.checking')));
        assert.equal(buttons(provider).length, 0);
    }
    // Claude Code answers; the Antigravity CLI is still being asked.
    asks[0].onUpdate([tool('claudeCode', { installed: true, signedIn: true, account: 'me@example.com' }), tool('antigravityCli', { checking: true, installed: null })]);
    assert.match(row('claudeCode').text, /me@example\.com/);
    assert.ok(buttons('claudeCode').some((button) => button.dataset.toolUse === 'claudeCode'), 'Use it is offered as soon as Claude Code answered.');
    assert.match(row('antigravityCli').text, new RegExp(t('settings.tools.checking')));
    asks[0].answer([tool('claudeCode', { installed: true, signedIn: true, account: 'me@example.com' }), tool('antigravityCli', { installed: true, signedIn: null, terminalSignIn: true })]);
    await checked;
    assert.doesNotMatch(row('antigravityCli').text, new RegExp(t('settings.tools.checking')));
    assert.equal(section.tools().some((item) => item.checking), false);
});

test('asked again, a tool already found keeps what was found until it answers again', async () => {
    const { section, asks, row } = make();
    const first = section.check();
    asks[0].answer([tool('claudeCode', { installed: true, signedIn: true, account: 'me@example.com' }), tool('copilotCli', { installed: false })]);
    await first;
    const second = section.check();
    await tick();
    asks[1].onUpdate([tool('claudeCode', { checking: true, installed: null }), tool('copilotCli', { checking: true, installed: null }), tool('antigravityCli', { checking: true, installed: null })]);
    assert.match(row('claudeCode').text, /me@example\.com/);
    assert.doesNotMatch(row('claudeCode').text, new RegExp(t('settings.tools.checking')));
    // One not found before is Checking… like any other.
    assert.match(row('antigravityCli').text, new RegExp(t('settings.tools.checking')));
    asks[1].answer([tool('claudeCode', { installed: true, signedIn: false }), tool('copilotCli', { installed: false }), tool('antigravityCli', { installed: false })]);
    await second;
    assert.doesNotMatch(row('claudeCode').text, /me@example\.com/);
});

test('a detection asked before a sign-out does not bring the signed-out account back when it answers', async () => {
    const { section, api, asks, row, buttons } = make();
    const signedIn = () => tool('copilotCli', { installed: true, signedIn: true, account: 'octocat', signOutable: true });
    const first = section.check();
    asks[0].answer([signedIn()]);
    await first;
    // Asked again (Settings opened again), and signed out while that is under way.
    const again = section.check();
    await tick();
    api.signOutOfTool = async () => ({ ok: true, tools: [tool('copilotCli', { installed: true, signedIn: false, signOutable: true })] });
    buttons('copilotCli').find((button) => button.dataset.toolSignOut === 'copilotCli').dispatchEvent(new Event('click'));
    await tick();
    assert.doesNotMatch(row('copilotCli').text, /octocat/);
    // The detection answers with what it found before the sign-out.
    asks[1].onUpdate([signedIn()]);
    assert.doesNotMatch(row('copilotCli').text, /octocat/);
    asks[1].answer([signedIn()]);
    await again;
    assert.doesNotMatch(row('copilotCli').text, /octocat/);
    assert.equal(section.tools().find((item) => item.provider === 'copilotCli').signedIn, false);
});
