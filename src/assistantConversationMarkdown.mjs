/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { modelDisplayName } from './assistantModelNames.mjs';
import { t } from './i18n.mjs';

// An assistant conversation as Markdown (docs/proposals/assistantHistory.md): a record of what was asked, what the model
// assumed and proposed, what came of it and when, with which model, for a report or a design review. From the conversation as
// the history keeps it (src/assistantHistory.mjs); plain data in, text out.

const outcomeLabels = {
    applied: 'assistant.markdown.applied', proposed: 'assistant.markdown.proposed', discarded: 'assistant.markdown.discarded', rejected: 'assistant.markdown.rejected',
    asked: 'assistant.markdown.asked', told: 'assistant.markdown.told', unanswered: 'assistant.markdown.unanswered', error: 'assistant.markdown.failed', cancelled: 'assistant.markdown.cancelled', pending: 'assistant.markdown.pending'
};

// Markdown that a request or a reply cannot break out of: a line starting like a heading or a list is kept as text.
const escapeLine = (line) => line.replace(/^(\s*)([#>*+-]|\d+\.)(\s)/, '$1\\$2$3');
const escapeText = (text) => String(text ?? '').split('\n').map(escapeLine).join('\n');
const inline = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
// The exact model that answered, as people read it, when it says more than the model asked for (an alias made exact).
const answered = (model) => (model?.answeredBy && model.answeredBy !== model.model ? modelDisplayName(model.answeredBy) : '');

// The outcome's own words without the prefix it was kept with ("Applied: …" says Applied already).
const outcomeText = (outcome) => inline(String(outcome?.text ?? '').replace(/^(Proposed|Applied|Discarded|Rejected|Asked|Told|Error):\s*/, ''));

export function conversationMarkdown(conversation, { exportedAt = Date.now(), formatTime = (time) => new Date(time).toISOString().replace('T', ' ').slice(0, 16) } = {}) {
    const lines = [`# ${inline(conversation.title) || t('assistant.markdown.untitled')}`, ''];
    lines.push(t('assistant.markdown.exported', { time: formatTime(exportedAt) }));
    if (conversation.forkedFrom) lines.push(t('assistant.markdown.forkedFrom', { conversation: inline(conversation.forkedFrom.title) }));
    lines.push('');
    conversation.turns.forEach((turn, index) => {
        lines.push(`## ${index + 1}. ${inline(turn.request).slice(0, 120) || t('assistant.markdown.request')}`, '');
        const model = [turn.model?.configuration, answered(turn.model) || (turn.model?.model && turn.model.model !== 'default' ? turn.model.model : ''), turn.model?.account ? t('assistant.markdown.asAccount', { account: inline(turn.model.account) }) : ''].filter(Boolean).join(', ');
        lines.push(`*${[formatTime(turn.createdAt), turn.project?.title ? t('assistant.markdown.project', { project: inline(turn.project.title) }) : '', model].filter(Boolean).join(' · ')}*`, '');
        if (turn.request && inline(turn.request).length > 120) lines.push(escapeText(turn.request), '');
        if (turn.reference?.summary) lines.push(t('assistant.markdown.aboutEarlier', { summary: inline(turn.reference.summary) }), '');
        const kind = turn.outcome?.kind ?? 'pending';
        // A told outcome is kept in English for the model; its topics are written below in the reader's words.
        const said = kind === 'told' ? '' : outcomeText(turn.outcome);
        lines.push(`**${t(outcomeLabels[kind] ?? 'assistant.markdown.outcome')}**${said ? `: ${escapeText(said)}` : ''}`, '');
        const reply = turn.reply;
        // What is done in the app is said in the reader's words, from the topics the model named.
        const elsewhere = reply?.responseKind === 'elsewhere' ? reply.topics : reply?.responseKind === 'proposal' ? reply.elsewhere : null;
        if (reply?.responseKind === 'elsewhere' && reply.note) lines.push(escapeText(reply.note), '');
        if (Array.isArray(elsewhere) && elsewhere.length) {
            lines.push(t('assistant.markdown.elsewhere'), '', ...elsewhere.map((topic) => `- ${inline(t(`assistant.elsewhere.${topic}.what`))}: ${inline(t(`assistant.elsewhere.${topic}.where`))}`), '');
        }
        if (reply?.responseKind === 'proposal') {
            const assumptions = (reply.assumptions ?? []).filter((item) => typeof item === 'string' && item.trim());
            if (assumptions.length) lines.push(t('assistant.markdown.assumptions'), '', ...assumptions.map((item) => `- ${inline(item)}`), '');
            const count = Array.isArray(reply.operations) ? reply.operations.length : 0;
            lines.push(t('assistant.markdown.operations', { count }), '');
        }
        if (turn.versions?.length > 1) {
            const chosen = (turn.version ?? 0) + 1;
            lines.push(t('assistant.markdown.regenerated', { count: turn.versions.length, chosen, applied: String(kind === 'applied') }), '');
            // Which model gave each, when more than one did (Try with…).
            const modelOf = (version) => inline([answered(version.model) || version.model?.configuration || [version.model?.provider, version.model?.model].filter(Boolean).join(' · '), version.model?.account ? `(${version.model.account})` : ''].filter(Boolean).join(' '));
            const mixed = new Set(turn.versions.map(modelOf)).size > 1;
            turn.versions.forEach((version, at) => {
                const said = version.note ? ` ${t('assistant.markdown.askedFor', { note: inline(version.note) })}` : '';
                const from = mixed && modelOf(version) ? ` — ${modelOf(version)}` : '';
                lines.push(`${at + 1}. ${inline(version.reply?.summary) || t('assistant.markdown.aProposal')}${from}${said}${at + 1 === chosen ? ` ${t('assistant.markdown.thisOne')}` : ''}`);
            });
            lines.push('');
        }
        if (turn.problems?.length) lines.push(t('assistant.markdown.problems'), '', ...turn.problems.map((item) => `- ${inline(item)}`), '');
        if (turn.before && turn.after) lines.push(t('assistant.markdown.keptBeforeAfter'), '');
    });
    if (!conversation.turns.length) lines.push(t('assistant.markdown.noTurns'), '');
    return `${lines.join('\n').trimEnd()}\n`;
}
