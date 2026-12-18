/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const welcomeStateVersion = 1;
const maxOpenedEpisodes = 100;
const maxShownEntries = 200;
const maxTutorials = 200;

export const emptyWelcomeState = () => ({ version: welcomeStateVersion, highlightShown: {}, openedEpisodes: [], lastSeenVersion: null, tourOffered: false, tourCompleted: false, tutorialsCompleted: [], assistantOpensOnLaunch: true, language: null, updateMode: 'automatic' });

const strings = (value, max) => (Array.isArray(value) ? [...new Set(value.filter((entry) => typeof entry === 'string' && entry !== ''))].slice(-max) : []);

// Keeps whatever part of a stored file is valid and drops the rest, so a damaged or older file costs
// at most the damaged part, never a failure. Used on every read and write.
export function normalizeWelcomeState(raw) {
    const state = emptyWelcomeState();
    if (!raw || typeof raw !== 'object' || raw.version !== welcomeStateVersion) return state;
    state.openedEpisodes = strings(raw.openedEpisodes, maxOpenedEpisodes);
    // Kept as featuredShown before the highlight took turns through the videos; a file from then keeps its counts.
    const shown = raw.highlightShown ?? raw.featuredShown;
    if (shown && typeof shown === 'object' && !Array.isArray(shown)) {
        for (const [id, count] of Object.entries(shown).slice(-maxShownEntries)) {
            if (Number.isInteger(count) && count > 0) state.highlightShown[id] = count;
        }
    }
    if (typeof raw.lastSeenVersion === 'string' && raw.lastSeenVersion !== '') state.lastSeenVersion = raw.lastSeenVersion;
    state.tourOffered = raw.tourOffered === true;
    state.tourCompleted = raw.tourCompleted === true;
    state.tutorialsCompleted = strings(raw.tutorialsCompleted, maxTutorials);
    // Whether the model assistant opens by itself when Konjugate starts with no project (on unless turned off).
    state.assistantOpensOnLaunch = raw.assistantOpensOnLaunch !== false;
    // The language picked in the picker (docs/proposals/i18n.md), or null to follow the system's.
    if (typeof raw.language === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(raw.language)) state.language = raw.language;
    // Settings › General › Updates (docs/proposals/autoUpdates.md, "The setting"): download and install by itself, tell and let the
    // person choose, or not check. A file from before the choice existed is 'automatic', the default.
    if (updateModes.includes(raw.updateMode)) state.updateMode = raw.updateMode;
    // Finished before tutorials were kept by name: the tour is the first-model tutorial.
    if (state.tourCompleted && !state.tutorialsCompleted.includes('firstModel')) state.tutorialsCompleted = [...state.tutorialsCompleted, 'firstModel'];
    return state;
}

// ---- Changes, as pure functions from a state to a new state

export const withEpisodeOpened = (state, videoId) => ({ ...state, openedEpisodes: strings([...state.openedEpisodes, videoId], maxOpenedEpisodes) });
export const withHighlightShown = (state, id) => ({ ...state, highlightShown: { ...state.highlightShown, [id]: (state.highlightShown[id] ?? 0) + 1 } });
export const withLastSeenVersion = (state, version) => ({ ...state, lastSeenVersion: version });
// The first-model tour (docs/proposals/guidedTour.md): offered once, on the first launch, whether or not it was taken; completed when its last step was reached.
export const withTourOffered = (state) => ({ ...state, tourOffered: true });
// The model assistant opening by itself on a launch with no project: on, or turned off in Settings › General.
export const withAssistantOpensOnLaunch = (state, on) => ({ ...state, assistantOpensOnLaunch: on === true });
export const updateModes = Object.freeze(['automatic', 'notify', 'off']);
export const withUpdateMode = (state, mode) => ({ ...state, updateMode: updateModes.includes(mode) ? mode : state.updateMode });
// The language picked, or null to follow the system's again.
export const withLanguage = (state, code) => ({ ...state, language: typeof code === 'string' ? code : null });
export const withTourCompleted = (state) => withTutorialCompleted({ ...state, tourOffered: true, tourCompleted: true }, 'firstModel');
// The tutorials (docs/proposals/tutorials.md): which ones a person has finished, for the ticks in the Tutorials list. Finishing the
// first-model tutorial is finishing the tour.
export function withTutorialCompleted(state, id) {
    const next = { ...state, tutorialsCompleted: strings([...(state.tutorialsCompleted ?? []), id], maxTutorials) };
    return id === 'firstModel' ? { ...next, tourOffered: true, tourCompleted: true } : next;
}

// What the Welcome window remembers between launches, in one small file in the user data folder: how
// many launches each highlight has been shown on, which videos were opened, the tutorials completed,
// and the last version whose "What's new" was shown. It stays on this computer and identifies no one. Updates are applied one after another, so two changes made close together cannot
// overwrite each other.
export function createWelcomeStateStore({ directory, uuidFactory = randomUUID } = {}) {
    if (!directory) throw new Error('The Welcome state store requires a directory.'); // i18n-ignore: a store made without its folder: a bug
    const path = join(directory, 'welcomeState.json');
    let queue = Promise.resolve();

    async function read() {
        try {
            return normalizeWelcomeState(JSON.parse(await readFile(path, 'utf8')));
        } catch {
            return emptyWelcomeState();
        }
    }

    async function write(state) {
        await mkdir(directory, { recursive: true });
        const temporaryPath = `${path}.${uuidFactory()}.tmp`;
        await writeFile(temporaryPath, JSON.stringify(state), { mode: 0o600 });
        try {
            await rename(temporaryPath, path);
        } catch (error) {
            await unlink(temporaryPath).catch(() => {});
            throw error;
        }
    }

    return {
        get: read,

        // `change` takes the current state and returns the new one (the withX functions above).
        update(change) {
            const run = queue.then(async () => {
                const next = normalizeWelcomeState(change(await read()));
                await write(next);
                return next;
            });
            queue = run.catch(() => {});
            return run;
        }
    };
}
