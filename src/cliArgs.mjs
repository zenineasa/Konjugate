/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Flags that never take a separate following value token on `--cli`, so they cannot swallow a positional file path after them.
export const defaultBooleanCliFlags = new Set(['record-array-parts']);

// Splits CLI arguments after a subcommand into positional arguments and `--flag value` / `--flag` pairs.
export function splitCliArgs(args, { booleanFlags = defaultBooleanCliFlags } = {}) {
    const positionals = [];
    const flags = {};
    for (let index = 0; index < args.length; index += 1) {
        const token = args[index];
        if (!token.startsWith('--')) {
            positionals.push(token);
            continue;
        }
        const key = token.slice(2);
        const next = args[index + 1];
        if (!booleanFlags.has(key) && next !== undefined && !next.startsWith('--')) {
            flags[key] = next;
            index += 1;
        } else {
            flags[key] = true;
        }
    }
    return { positionals, flags };
}

// A rudimentary `--flag value` / `--flag` (boolean) parser -- no arg-parsing library, matching
// how the engine's own CLI (engine/src/main.cpp) parses its flags by hand.
export function parseCliFlags(args, options) {
    return splitCliArgs(args, options).flags;
}

// requested (from --configuration) matches a run configuration's name first, then its numeric
// id -- lets a CLI user address a configuration by its human name without needing to know the
// internal id, while still accepting the id for scripts that already have one. With no
// requested value, falls back to the project's own active configuration, then its first one, and for a project that keeps none
// (most of the bundled examples), the one the app gives it when it opens (renderer.mjs's defaultRunConfiguration): a project
// that runs in the app runs from the command line too.
export const defaultRunConfiguration = Object.freeze({ id: 0, name: 'Default', globalTimeStep: 0.01, outputInterval: 0.1 });

export function matchRunConfiguration(runConfigurations, activeRunConfigurationId, requested) {
    if (requested) {
        return runConfigurations.find((item) => item.name === requested)
            ?? runConfigurations.find((item) => String(item.id) === String(requested))
            ?? null;
    }
    return runConfigurations.find((item) => item.id === activeRunConfigurationId) ?? runConfigurations[0] ?? { ...defaultRunConfiguration };
}
