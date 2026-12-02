/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { englishText, messagePart } from './i18n.mjs';
import { renameRetrying } from './renameRetrying.mjs';

// Version 2: no built-in configuration. Version 1 began with a built-in "Local demonstration", which is gone
// (docs/proposals/suggestedLocalModels.md); a version 1 file is read and moved forward without it.
export const aiConfigurationStoreVersion = 2;
const retiredProviders = new Set(['localDemonstration']);
const providerPattern = /^[a-z][A-Za-z0-9]*$/;
const toolModelPattern = /^[a-z0-9][a-z0-9.\-]{0,79}$/;
const toolAccountPattern = /^(default|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class AIConfigurationError extends Error {
    // `message`: the words, or messagePart(key, values), which .message holds in English and localizedMessage shows translated.
    constructor(message, code = 'configurationError') {
        const part = typeof message === 'object' && typeof message?.messageKey === 'string';
        super(part ? englishText(message.messageKey, message.values) : message);
        if (part) {
            this.key = message.messageKey;
            this.values = message.values ?? {};
        }
        this.name = 'AIConfigurationError';
        this.code = code;
    }
}

function publicConfiguration(configuration) {
    const { credentialUuid, ...safe } = configuration;
    return { ...safe, credentialConfigured: Boolean(credentialUuid) };
}

function normalizeConfiguration(input, existing, uuidFactory) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AIConfigurationError('A model configuration is required.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const provider = typeof input.provider === 'string' ? input.provider.trim() : '';
    if (!name) throw new AIConfigurationError(messagePart('assistant.configuration.nameRequired'));
    if (!providerPattern.test(provider)) throw new AIConfigurationError('Provider must be a lower camel case identifier.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    const timeoutSeconds = input.timeoutSeconds ?? existing?.timeoutSeconds ?? 60;
    if (!Number.isFinite(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 600) {
        throw new AIConfigurationError(messagePart('assistant.configuration.timeoutRange'));
    }
    const endpoint = typeof input.endpoint === 'string' ? input.endpoint.trim() : '';
    const model = typeof input.model === 'string' ? input.model.trim() : '';
    const uuid = existing?.uuid ?? input.uuid ?? uuidFactory();
    if (!uuidPattern.test(uuid)) throw new AIConfigurationError('Configuration UUID is invalid.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    // Whether the model reasons before it answers: true, false, or null for the model's own default. Only providers
    // that can be told send it (Ollama's `think`).
    const think = input.think === true || input.think === false ? input.think : null;
    return {
        uuid,
        name,
        provider,
        endpoint,
        model,
        timeoutSeconds,
        think,
        // 'signIn' when the saved key came from signing in to the provider in the browser, null when it was typed in, and
        // `account` the account signed in to, as the provider named it (an email), for showing who is signed in.
        credentialSource: existing?.credentialSource ?? null,
        account: existing?.account ?? '',
        credentialUuid: existing?.credentialUuid ?? null
    };
}

// For a while (2026-11-29), a model was made for each Claude account, naming it (`toolAccount`); the account is now chosen in the
// panel instead. Such a model forgets its account, and one the same as another model is folded into it: the one in use
// stays in use, and the account it named becomes the account chosen last, so the person keeps asking as before.
function withoutAccountModels(loaded) {
    const sameAs = (a, b) => a.provider === b.provider && a.model === b.model && a.endpoint === b.endpoint && (a.think ?? null) === (b.think ?? null);
    const choices = structuredClone(loaded.toolAccountChoices ?? {});
    let active = loaded.activeConfigurationUuid;
    // Models that never named an account stay; each that did is kept only if no other is the same.
    const kept = loaded.configurations.filter((configuration) => !('toolAccount' in configuration));
    for (const { toolAccount, ...configuration } of loaded.configurations.filter((item) => 'toolAccount' in item)) {
        if (configuration.uuid === active && toolAccount && toolAccountPattern.test(toolAccount)) {
            choices[configuration.provider] = { ...(choices[configuration.provider] ?? {}), last: toolAccount };
        }
        const twin = kept.find((item) => sameAs(item, configuration));
        if (twin) {
            if (active === configuration.uuid) active = twin.uuid;
        } else kept.push(configuration);
    }
    const order = loaded.configurations.map((configuration) => configuration.uuid);
    kept.sort((a, b) => order.indexOf(a.uuid) - order.indexOf(b.uuid));
    return { ...loaded, activeConfigurationUuid: active, configurations: kept, toolAccountChoices: choices };
}

// A version 1 file, moved forward: the retired demonstration configuration is dropped, and the one in use becomes
// another configuration if there is one, or none.
function migrated(loaded) {
    const configurations = loaded.configurations
        .filter((configuration) => !retiredProviders.has(configuration.provider) && !configuration.builtIn)
        .map(({ builtIn, ...configuration }) => ({ think: null, ...configuration }));
    const active = configurations.some((configuration) => configuration.uuid === loaded.activeConfigurationUuid)
        ? loaded.activeConfigurationUuid : configurations[0]?.uuid ?? null;
    return { version: aiConfigurationStoreVersion, activeConfigurationUuid: active, configurations };
}

// What a person is told when a saved key cannot be read: the operating system's key store would not unlock it (on macOS the
// Keychain request was denied, on Linux the keyring is locked), and how to get it back.
export function unreadableCredentialPart(platform = process.platform) {
    const how = platform === 'darwin' ? 'assistant.configuration.unreadableMac' : platform === 'linux' ? 'assistant.configuration.unreadableLinux' : 'assistant.configuration.unreadableOther';
    return messagePart('assistant.configuration.unreadable', { how: messagePart(how) });
}
export const unreadableCredentialMessage = (platform = process.platform) => {
    const part = unreadableCredentialPart(platform);
    return englishText(part.messageKey, part.values);
};

export function createAIConfigurationStore({ directory, credentialVault, uuidFactory = randomUUID, platform = process.platform } = {}) {
    if (!directory || !credentialVault) throw new AIConfigurationError('Configuration storage requires a directory and credential vault.'); // i18n-ignore: a store made without its folder: a bug
    const configurationPath = join(directory, 'configurations.json');
    const credentialsDirectory = join(directory, 'credentials');
    let state = null;

    const writeAtomically = async (path, content, options) => {
        const temporaryPath = `${path}.${uuidFactory()}.tmp`;
        await writeFile(temporaryPath, content, options);
        try {
            await renameRetrying(temporaryPath, path);
        } catch (error) {
            await unlink(temporaryPath).catch(() => {});
            throw error;
        }
    };
    const persist = () => writeAtomically(configurationPath, `${JSON.stringify(state, null, 4)}\n`, { mode: 0o600 });
    const initialize = async () => {
        if (state) return;
        await mkdir(credentialsDirectory, { recursive: true, mode: 0o700 });
        try {
            const loaded = JSON.parse(await readFile(configurationPath, 'utf8'));
            if (![1, aiConfigurationStoreVersion].includes(loaded.version) || !Array.isArray(loaded.configurations)) {
                throw new AIConfigurationError(messagePart('assistant.configuration.unsupportedFormat'), 'unsupportedConfigurationFormat');
            }
            if (loaded.version === aiConfigurationStoreVersion) state = loaded;
            else {
                state = migrated(loaded);
                await persist();
            }
            if (state.configurations.some((configuration) => 'toolAccount' in configuration)) {
                state = withoutAccountModels(state);
                await persist();
            }
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
            state = { version: aiConfigurationStoreVersion, activeConfigurationUuid: null, configurations: [] };
            await persist();
        }
    };
    const find = (uuid) => state.configurations.find((configuration) => configuration.uuid === uuid);
    // A configuration's saved key, decrypted; a key the operating system will not decrypt is said plainly.
    const storedCredential = async (configuration) => {
        if (!configuration?.credentialUuid) return null;
        const encrypted = await readFile(join(credentialsDirectory, `${configuration.credentialUuid}.bin`));
        try {
            return await credentialVault.decrypt(encrypted);
        } catch {
            throw new AIConfigurationError(unreadableCredentialPart(platform), 'credentialUnreadable');
        }
    };

    return Object.freeze({
        async list() {
            await initialize();
            return {
                activeConfigurationUuid: state.activeConfigurationUuid,
                configurations: state.configurations.map(publicConfiguration),
                credentialStorage: credentialVault.kind(),
                toolAccountChoices: structuredClone(state.toolAccountChoices ?? {})
            };
        },
        // Which of a vendor tool's accounts the person asks with, kept by the app (never in a project): `last`, the one last
        // chosen, and `confidential`, the one confidential projects use. `account` null forgets that choice.
        async setToolAccountChoice(provider, kind, account) {
            await initialize();
            if (!providerPattern.test(provider ?? '') || !['last', 'confidential', 'model'].includes(kind)) throw new AIConfigurationError('That account choice is not one Konjugate keeps.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
            // `model`: the vendor tool's model chosen in the panel (Claude's 'fable', 'opus'…), in place of the configuration's.
            const pattern = kind === 'model' ? toolModelPattern : toolAccountPattern;
            if (account !== null && !pattern.test(account ?? '')) throw new AIConfigurationError(kind === 'model' ? 'That model name is not one Konjugate can pass on.' : 'That account is not one Konjugate keeps.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
            const choices = { ...(state.toolAccountChoices ?? {}) };
            const forProvider = { ...(choices[provider] ?? {}) };
            if (account === null) delete forProvider[kind];
            else forProvider[kind] = account;
            if (Object.keys(forProvider).length) choices[provider] = forProvider;
            else delete choices[provider];
            state.toolAccountChoices = choices;
            await persist();
            return structuredClone(choices);
        },
        // A removed account is no one's choice any more.
        async forgetToolAccount(provider, account) {
            await initialize();
            const forProvider = { ...(state.toolAccountChoices?.[provider] ?? {}) };
            for (const kind of Object.keys(forProvider)) if (forProvider[kind] === account) delete forProvider[kind];
            const choices = { ...(state.toolAccountChoices ?? {}), [provider]: forProvider };
            if (!Object.keys(forProvider).length) delete choices[provider];
            state.toolAccountChoices = choices;
            await persist();
        },
        async save(input, credential) {
            await initialize();
            const existing = input.uuid ? find(input.uuid) : null;
            if (input.uuid && !existing) throw new AIConfigurationError(messagePart('assistant.configuration.notFound'), 'configurationNotFound');
            const configuration = normalizeConfiguration(input, existing, uuidFactory);
            if (credential !== undefined) {
                if (typeof credential !== 'string' || !credential.trim()) throw new AIConfigurationError(messagePart('assistant.configuration.emptyKey'), 'emptyCredential');
                const status = await credentialVault.status();
                if (!status.available || status.plainText) {
                    throw new AIConfigurationError(messagePart('assistant.configuration.noSecureStorage'), 'secureStorageUnavailable');
                }
                configuration.credentialSource = input.credentialSource === 'signIn' ? 'signIn' : null;
                configuration.account = configuration.credentialSource === 'signIn' && typeof input.account === 'string' ? input.account.trim().slice(0, 200) : '';
                configuration.credentialUuid ??= uuidFactory();
                const encrypted = await credentialVault.encrypt(credential);
                await writeAtomically(join(credentialsDirectory, `${configuration.credentialUuid}.bin`), encrypted, { mode: 0o600 });
            }
            if (existing) state.configurations.splice(state.configurations.indexOf(existing), 1, configuration);
            else state.configurations.push(configuration);
            state.activeConfigurationUuid ??= configuration.uuid;
            await persist();
            return publicConfiguration(configuration);
        },
        async remove(uuid) {
            await initialize();
            const configuration = find(uuid);
            if (!configuration) return false;
            state.configurations = state.configurations.filter((item) => item.uuid !== uuid);
            if (state.activeConfigurationUuid === uuid) state.activeConfigurationUuid = state.configurations[0]?.uuid ?? null;
            if (configuration.credentialUuid) await unlink(join(credentialsDirectory, `${configuration.credentialUuid}.bin`)).catch((error) => {
                if (error.code !== 'ENOENT') throw error;
            });
            await persist();
            return true;
        },
        // A credential the provider renewed (a refreshed sign-in), saved over the configuration's own; nothing else changes.
        async replaceCredential(uuid, credential) {
            await initialize();
            const configuration = find(uuid);
            if (!configuration?.credentialUuid || typeof credential !== 'string' || !credential) return false;
            await writeAtomically(join(credentialsDirectory, `${configuration.credentialUuid}.bin`), await credentialVault.encrypt(credential), { mode: 0o600 });
            return true;
        },
        // This installation's own id for providers that tell computers apart (ChatGPT plan usage's host id): made once and kept,
        // so every sign-in from this computer names the same host. It identifies nothing else and is not a secret.
        async hostIdentifier() {
            await initialize();
            if (typeof state.hostId !== 'string' || !state.hostId) {
                state.hostId = `urn:uuid:${randomUUID()}`;
                await persist();
            }
            return state.hostId;
        },
        // The client a provider issued to this installation on registering it (ChatGPT plan usage), kept apart from any
        // configuration so that a sign-in that failed after registering, or a configuration deleted, does not lose it. Not a secret.
        async registeredClient(provider) {
            await initialize();
            return state.registeredClients?.[provider] ?? null;
        },
        // null forgets it (the provider refused it, so the next sign-in registers again).
        async rememberRegisteredClient(provider, clientId) {
            await initialize();
            const clients = { ...(state.registeredClients ?? {}) };
            if (typeof clientId === 'string' && clientId) clients[provider] = clientId;
            else delete clients[provider];
            state.registeredClients = clients;
            await persist();
        },
        async setActive(uuid) {
            await initialize();
            if (!find(uuid)) throw new AIConfigurationError(messagePart('assistant.configuration.notFound'), 'configurationNotFound');
            state.activeConfigurationUuid = uuid;
            await persist();
            return uuid;
        },
        // `useCredential: false` for a provider that needs no key, so its saved key (if any) is not decrypted, which on macOS
        // would ask the Keychain.
        async resolve(uuid, { useCredential = true } = {}) {
            await initialize();
            if (!uuid && !state.activeConfigurationUuid) {
                throw new AIConfigurationError(messagePart('assistant.configuration.noneSetUp'), 'noConfiguration');
            }
            const configuration = find(uuid || state.activeConfigurationUuid);
            if (!configuration) throw new AIConfigurationError(messagePart('assistant.configuration.notFound'), 'configurationNotFound');
            const credential = useCredential ? await storedCredential(configuration) : null;
            return { configuration: structuredClone(configuration), credential };
        },
        async resolveDraft(input, credential, { useCredential = true } = {}) {
            await initialize();
            const existing = input.uuid ? find(input.uuid) : null;
            const configuration = normalizeConfiguration(input, existing, uuidFactory);
            let resolvedCredential = typeof credential === 'string' && credential.trim() ? credential.trim() : null;
            if (!resolvedCredential && useCredential) resolvedCredential = await storedCredential(existing);
            return { configuration, credential: resolvedCredential };
        }
    });
}

export function createElectronCredentialVault(safeStorage, platform = process.platform) {
    const kind = () => {
        const backend = platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function'
            ? safeStorage.getSelectedStorageBackend() : platform;
        return { backend, plainText: backend === 'basic_text' };
    };
    return Object.freeze({
        kind,
        // Whether the operating system will actually unlock its store. On macOS this reads the Keychain item
        // and can prompt, so it is asked only when a key is about to be saved, not when configurations are listed.
        async status() { return { available: safeStorage.isEncryptionAvailable(), ...kind() }; },
        async encrypt(value) { return safeStorage.encryptString(value); },
        async decrypt(value) { return safeStorage.decryptString(Buffer.from(value)); }
    });
}
