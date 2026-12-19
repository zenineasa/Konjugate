/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { generateAssistantProposal } from './assistantProviders.mjs';
import { addUsage } from './assistantUsage.mjs';
import { LocalizedError, localizedMessage, t } from './i18n.mjs';
import { AssistantProposalError, validateAssistantClarification, validateAssistantElsewhere, validateAssistantPagesRequest, validateAssistantProposal } from './assistantOperations.mjs';

const maximumRepairAttempts = 2;
const thinkingTailCharacters = 8000;
const outputTailCharacters = 2000;
const repairReasonCharacters = 300;
const tail = (text, limit) => (text.length > limit ? text.slice(text.length - limit) : text);

export class AIProviderRegistryError extends LocalizedError {
    constructor(key, values = {}, code = 'providerError') {
        super(key, values);
        this.name = 'AIProviderRegistryError';
        this.code = code;
    }
}

const listedModels = (known) => {
    const models = typeof known === 'function' ? known() : known;
    return Array.isArray(models) ? models.map(({ id, name }) => ({ id, name })) : null;
};

export function createAIProviderRegistry(providers = [], { detectTimeoutMilliseconds = 60_000 } = {}) {
    const registry = new Map(providers.map((provider) => [provider.id, provider]));
    return Object.freeze({
        descriptors() {
            // `reasoningSetting`: whether the provider can be told to reason before answering, or not (a configuration's `think`).
            // `signIn`: whether a person can sign in to it in their browser instead of pasting a key, described by
            // `vendorTool`: the vendor's own tool it runs ('claude', 'copilot', 'agy'), which signs in by itself and has no endpoint or key.
            // `signInDescription`; `signInOnly` when a key cannot be typed in for it (ChatGPT plan usage). `keyPage`: where its keys are made, for a person who will paste one, offered as `keyPageLabel`.
            return [...registry.values()].map(({ id, name, shortName = '', through = '', defaultEndpoint = '', defaultTimeoutSeconds = 60, credentialRequired = false, locality = 'local', reasoningSetting = false, signIn, signInOnly = false, signInDescription = '', keyPage = '', keyPageLabel = '', vendorTool = '', knownModels = null, confidentialNote = '' }) => ({
                id, name, defaultEndpoint, defaultTimeoutSeconds, credentialRequired, locality, reasoningSetting,
                // A vendor tool's model's own name ("Claude") and how it is reached ("through Claude Code"), where it has them.
                ...(shortName ? { shortName } : {}), ...(through ? { through } : {}),
                signIn: typeof signIn === 'function', signInOnly, signInDescription, keyPage, keyPageLabel: keyPage ? keyPageLabel || t('settings.assistant.keyPage', { site: name }) : '',
                vendorTool,
                // A note of the provider's own for a project marked confidential (Antigravity's: Google's people may review it).
                confidentialNote,
                // A provider's own list of models ({ id, name }), to choose from where the model is asked (Claude's fixed names, or what
                // the Antigravity CLI listed last, given by a function); null when its models are only known by asking it.
                models: listedModels(knownModels)
            }));
        },
        // Signs in to a provider in the person's browser; resolves to { credential, account? }. `openExternal` opens the browser,
        // `hostId` names this installation, and `previous` is the credential of an earlier sign-in being renewed, if any.
        // `registeredClientId` is a client the provider issued to this computer before, and `onClientIssued(id)` keeps a new one.
        async signIn({ provider: id, openExternal, signal, hostId, previous, registeredClientId, onClientIssued }) {
            const provider = registry.get(id);
            if (typeof provider?.signIn !== 'function') throw new AIProviderRegistryError('assistant.provider.signInUnavailable', { provider: id }, 'signInUnavailable');
            const result = await provider.signIn({ openExternal, signal, hostId, previous, registeredClientId, onClientIssued });
            if (typeof result?.credential !== 'string' || !result.credential) throw new AIProviderRegistryError('assistant.provider.noCredential', {}, 'invalidProviderResponse');
            return result;
        },
        // The model a configuration starts with when the person has not chosen one: the provider's pick from `models`, or the first.
        // What each vendor-tool provider finds on this computer: { provider, name, installed, signedIn (true, false or null for
        // unknown), account, plan }. A tool that cannot be asked is reported as installed with its sign-in unknown.
        // Each tool is asked at once and on its own (Claude Code's status takes seconds, `agy models` up to twenty): `onUpdate(tools)`,
        // where given, hears the whole list straight away, a tool not answered yet as { …, checking: true, installed: null }, and
        // again each time one answers, so a slow tool does not hold the others. One that has not answered in
        // `detectTimeoutMilliseconds` is reported as one that failed, so the list always ends.
        async detectTools({ onUpdate } = {}) {
            const tools = [...registry.values()].filter((provider) => typeof provider.detect === 'function');
            const base = (provider) => ({
                provider: provider.id, name: provider.name, ...(provider.shortName ? { shortName: provider.shortName } : {}), account: '', plan: '', signedIn: null,
                description: provider.toolDescription ?? '', installable: typeof provider.install === 'function',
                ownSignIn: provider.ownSignIn === true, terminalSignIn: provider.terminalSignIn === true, multipleAccounts: provider.multipleAccounts === true, removalNote: provider.removalNote ?? '', signOutable: typeof provider.signOutOfTool === 'function', planUsage: typeof provider.planUsage === 'function'
            });
            const found = tools.map((provider) => ({ ...base(provider), checking: true, installed: null }));
            const tell = () => { try { onUpdate?.(found.map((tool) => ({ ...tool }))); } catch { /* a listener's trouble is its own */ } };
            tell();
            const ask = (provider) => {
                let timer;
                const late = new Promise((resolve) => { timer = setTimeout(() => resolve({ installed: false }), detectTimeoutMilliseconds); timer.unref?.(); });
                return Promise.race([Promise.resolve().then(() => provider.detect()).catch(() => ({ installed: false })), late]).finally(() => clearTimeout(timer));
            };
            return Promise.all(tools.map(async (provider, index) => {
                found[index] = { ...base(provider), ...(await ask(provider)) };
                tell();
                return found[index];
            }));
        },
        // What installing a vendor tool will do, for the person to agree to first: { name, notice, source }, or null.
        toolInstaller(id, platform = process.platform) {
            const provider = registry.get(id);
            if (typeof provider?.install !== 'function') return null;
            const plan = provider.installer?.(platform);
            return plan ? { name: provider.name, notice: provider.installNotice ?? '', source: plan.source ?? '' } : null;
        },
        // Runs a vendor tool's own installer, or its own sign-in; `onOutput(line)` hears what it prints.
        async installTool({ provider: id, signal, onOutput }) {
            const provider = registry.get(id);
            if (typeof provider?.install !== 'function') throw new AIProviderRegistryError('assistant.provider.toolNotInstallable', {}, 'installUnavailable');
            return provider.install({ signal, onOutput });
        },
        // `account`: which of a tool's accounts kept in Konjugate (Claude's), the first when not given.
        async signInWithTool({ provider: id, signal, onOutput, account }) {
            const provider = registry.get(id);
            if (typeof provider?.signInWithTool !== 'function') throw new AIProviderRegistryError('assistant.provider.toolNoSignIn', {}, 'signInUnavailable');
            return provider.signInWithTool({ signal, onOutput, account });
        },
        // Signs a vendor tool out (Konjugate's own sign-in of it), for signing out or switching account.
        async signOutOfTool({ provider: id, signal, account }) {
            const provider = registry.get(id);
            if (typeof provider?.signOutOfTool !== 'function') throw new AIProviderRegistryError('assistant.provider.toolNoSignOut', {}, 'signOutUnavailable');
            return provider.signOutOfTool({ signal, account });
        },
        // Forgets one of a tool's accounts (Claude's), signed out first.
        async removeToolAccount({ provider: id, account, signal }) {
            const provider = registry.get(id);
            if (typeof provider?.removeAccount !== 'function') throw new AIProviderRegistryError('assistant.provider.toolOneAccount', {}, 'accountsUnavailable');
            return provider.removeAccount({ account, signal });
        },
        // What each of a vendor tool's model names stands for now (Claude's "fable" → "claude-fable-5-2"); null where it cannot say.
        async resolveToolModels({ provider: id, signal, account }) {
            const provider = registry.get(id);
            if (typeof provider?.resolveModels !== 'function') return null;
            return provider.resolveModels({ signal, account });
        },
        // How much of a subscription's limits is used (Claude's session and week), as the vendor's tool says; null where it cannot.
        async planUsage({ provider: id, signal, account }) {
            const provider = registry.get(id);
            if (typeof provider?.planUsage !== 'function') return null;
            return provider.planUsage({ signal, account });
        },
        // Ends a sign-in at the provider as well, where it can; false where there is nothing to end.
        async signOut({ provider: id, credential, signal }) {
            const provider = registry.get(id);
            if (typeof provider?.signOut !== 'function' || !credential) return false;
            return provider.signOut({ credential, signal });
        },
        suggestModel(id, models) {
            const provider = registry.get(id);
            return provider?.suggestModel ? provider.suggestModel(models) : models[0]?.id ?? '';
        },
        // `onCredential(value)`, where given, saves a credential the provider renewed on the way (a refreshed sign-in).
        async testConnection({ configuration, credential, onCredential, signal }) {
            const provider = registry.get(configuration.provider);
            if (!provider) throw new AIProviderRegistryError('assistant.provider.unavailable', { provider: configuration.provider }, 'providerUnavailable');
            if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError');
            if (provider.testConnection) return provider.testConnection({ configuration, credential, onCredential, signal });
            return { connected: true, provider: provider.id };
        },
        async listModels({ configuration, credential, onCredential, signal }) {
            const provider = registry.get(configuration.provider);
            if (!provider) throw new AIProviderRegistryError('assistant.provider.unavailable', { provider: configuration.provider }, 'providerUnavailable');
            if (!provider.listModels) return [];
            return provider.listModels({ configuration, credential, onCredential, signal });
        },
        // Whether the configured model reads pictures (docs/proposals/assistantDocuments.md, stage 2): a page without text is sent to
        // it as a picture, and left out, with the person told, for one that does not. False where the provider cannot say.
        async readsImages({ configuration, credential, signal }) {
            const provider = registry.get(configuration?.provider);
            if (typeof provider?.readsImages !== 'function') return false;
            try {
                return (await provider.readsImages({ configuration, credential, signal })) === true;
            } catch (error) {
                if (error?.name === 'AbortError') throw error;
                return false;
            }
        },
        // `initialRepair` ({ error, proposal }): this request is the model fixing a proposal the host or the engine rejected.
        // `onUsage(total)` is told, once the request ends however it ends, what all its attempts used together (or null).
        // `vary`: another answer to a request already answered, for a provider that would otherwise repeat itself (Ollama at temperature 0).
        // `pictures`: pages without text, drawn ([{ mediaType, data, document, page, name }], src/assistantImageInput.mjs), sent with
        // every attempt of the request.
        async generate({ configuration, credential, onCredential, context, request, history, initialRepair = null, signal, onProgress, onUsage, vary = false, pictures = [] }) {
            const provider = registry.get(configuration.provider);
            if (!provider) throw new AIProviderRegistryError('assistant.provider.unavailable', { provider: configuration.provider }, 'providerUnavailable');
            // What the panel shows while this runs: which attempt, what stage, and the latest of what the
            // model is saying. Every publish also tells the caller the request is alive.
            const progress = { attempt: 0, attempts: maximumRepairAttempts + 1, phase: 'sending', outputCharacters: 0, thinking: '', output: '', repairReason: '', fixingProblems: Boolean(initialRepair), attemptStartedAt: Date.now() };
            const publish = () => onProgress?.({ ...progress });
            const redact = (text) => (credential ? text.replaceAll(credential, '[redacted]') : text);
            if (initialRepair) progress.repairReason = redact(String(initialRepair.error ?? '')).slice(0, repairReasonCharacters);
            let used = null;
            // The exact model that answered, as the provider named it (the last attempt's).
            let answeredBy = '';
            const onEvent = (event) => {
                if (event.type === 'usage') { used = addUsage(used, event.usage); return; }
                if (event.type === 'model') { answeredBy = String(event.id ?? '').slice(0, 200); return; }
                if (event.type === 'thinking') {
                    progress.phase = 'receiving';
                    progress.thinking = tail(progress.thinking + event.text, thinkingTailCharacters);
                } else if (event.type === 'output') {
                    progress.phase = 'receiving';
                    progress.outputCharacters += event.text.length;
                    progress.output = tail(progress.output + event.text, outputTailCharacters);
                }
                publish();
            };
            try {
                let repair = initialRepair ? { error: String(initialRepair.error ?? ''), proposal: initialRepair.proposal ?? null } : null;
                for (let attempt = 0; attempt <= maximumRepairAttempts; attempt += 1) {
                    let response;
                    Object.assign(progress, { attempt: attempt + 1, phase: 'sending', outputCharacters: 0, thinking: '', output: '', attemptStartedAt: Date.now() });
                    publish();
                    try {
                        response = await generateAssistantProposal(provider, {
                            configuration, credential, onCredential, context, request, history, repair, signal, onEvent, vary, ...(pictures.length ? { pictures } : {})
                        });
                    } catch (error) {
                        // Only what the model itself got wrong is worth asking it to fix: JSON that does not parse, or
                        // no text at all. Transport trouble (a gateway's HTML error page, a stream that is not a
                        // stream, `invalidProviderResponse`) is not the model's doing, and a retry would only repeat
                        // it, at the cost of another request, with a correction note about something it never wrote.
                        const recoverableOutputError = ['invalidProposalJson', 'emptyProviderOutput'].includes(error.code);
                        if (!recoverableOutputError || attempt === maximumRepairAttempts) throw error;
                        repair = { error: error.message, proposal: null };
                        progress.repairReason = redact(localizedMessage(error)).slice(0, repairReasonCharacters);
                        continue;
                    }
                    if (JSON.stringify(response).length > 1_000_000) {
                        throw new AIProviderRegistryError('assistant.provider.responseTooLarge', {}, 'responseTooLarge');
                    }
                    // A clarification isn't something to repair against the operations schema --
                    // it never reaches applyAssistantProposal/native validation either -- so it
                    // skips the repair loop and returns as soon as its own light shape check
                    // passes.
                    if (response?.responseKind === 'clarification') {
                        validateAssistantClarification(response);
                        return response;
                    }
                    if (response?.responseKind === 'elsewhere') {
                        validateAssistantElsewhere(response);
                        return response;
                    }
                    if (response?.responseKind === 'pages') {
                        validateAssistantPagesRequest(response);
                        return response;
                    }
                    progress.phase = 'validating';
                    publish();
                    try {
                        validateAssistantProposal(response);
                        return response;
                    } catch (error) {
                        if (!(error instanceof AssistantProposalError) || attempt === maximumRepairAttempts) throw error;
                        repair = { error: error.message, proposal: response };
                        progress.repairReason = redact(localizedMessage(error)).slice(0, repairReasonCharacters);
                    }
                }
            } catch (error) {
                if (error.name === 'AbortError') throw error;
                const message = credential ? error.message.replaceAll(credential, '[redacted]') : error.message;
                if (message === error.message) throw error;
                throw new AIProviderRegistryError('assistant.provider.failedRedacted', { reason: message }, error.code);
            } finally {
                onUsage?.(used, { answeredBy });
            }
        }
    });
}
