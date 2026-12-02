/* Copyright © 2026 Zenin Easa Panthakkalakath */

// `message`: the words, or messagePart(key, values) for a catalog message, which .message then holds in English (what a
// model sent back to retry reads) and localizedMessage shows in the person's language.
import { englishText, messagePart } from './i18n.mjs';

export class AssistantProviderError extends Error {
    constructor(message, code = 'providerError') {
        const part = typeof message === 'object' && typeof message?.messageKey === 'string';
        super(part ? englishText(message.messageKey, message.values) : message);
        if (part) {
            this.key = message.messageKey;
            this.values = message.values ?? {};
        }
        this.name = 'AssistantProviderError';
        this.code = code;
    }
}

export async function generateAssistantProposal(provider, request) {
    if (!provider || typeof provider.generateProposal !== 'function') {
        throw new AssistantProviderError(messagePart('assistant.remote.providerUnavailable'), 'providerUnavailable');
    }
    if (!request?.context || !Array.isArray(request.context.nodes)) {
        throw new AssistantProviderError(messagePart('assistant.remote.invalidContext'), 'invalidContext');
    }
    return provider.generateProposal(request);
}
