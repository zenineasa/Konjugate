// Copyright © 2027 Zenin Easa Panthakkalakath
//
// FMU resolution as the tests call it: the engine resolves a project's FMU nodes (engine/src/fmuResolution.cpp, docs/proposals/engineCommandLine.md,
// stage 5) through its resolveFmus test command, which prepares only that and writes the model back. A refusal comes back as the
// FmiResolutionError the app shows (src/fmuRefusals.mjs), with the same code and message key the JavaScript resolver gave.

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveEnginePath } from '../src/enginePath.mjs';
import { fmuRefusalError } from '../src/fmuRefusals.mjs';

const enginePath = () => resolveEnginePath({ applicationPath: join(import.meta.dirname, '..'), resourcesPath: '', packaged: false });

const runEngine = async (args) => {
    const executable = await enginePath();
    return new Promise((resolvePromise, reject) => {
        const child = spawn(executable, args, { env: { ...process.env, KONJUGATE_APP_EVENTS: 'json' }, stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', (status) => resolvePromise({ status, stderr }));
    });
};

// The model text with every FMU node resolved, as the engine runs it. options: fmuDirectory (the library), cache, noFmus, buildFmus.
export async function resolveInstalledFmus(content, { fmuDirectory, cache, noFmus = false, buildFmus = false } = {}) {
    const scratch = await mkdtemp(join(tmpdir(), 'konjugate-fmu-resolve-'));
    try {
        await writeFile(join(scratch, 'model.json'), typeof content === 'string' ? content : JSON.stringify(content));
        const args = ['resolveFmus', join(scratch, 'model.json'), '--output', join(scratch, 'resolved.json'), '--library', fmuDirectory ?? join(scratch, 'library'), '--cache', cache ?? join(scratch, 'cache')];
        if (noFmus) args.push('--no-fmus');
        if (buildFmus) args.push('--build-fmus');
        const { status, stderr } = await runEngine(args);
        if (status === 0) return await readFile(join(scratch, 'resolved.json'), 'utf8');
        const line = stderr.split('\n').find((text) => text.startsWith('PREPARATION_REFUSED '));
        const refusal = line ? fmuRefusalError(JSON.parse(line.slice('PREPARATION_REFUSED '.length))) : null;
        if (refusal) throw refusal;
        throw new Error(`The engine's resolveFmus ended with status ${status}: ${stderr.trim()}`);
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

// One FMU implementation resolved, as resolveInstalledFmus resolves it inside a model: the implementation the engine runs in its place.
export async function resolveFmiSource(implementation, fmuDirectory, options = {}) {
    const requires = implementation?.interface === 'modelExchange' ? ['fmiModelExchange'] : [];
    const document = { format: 'konjugate', version: 1, requires, nodes: [{ id: 1, name: 'FMU', implementation }], edges: [] };
    const resolved = JSON.parse(await resolveInstalledFmus(document, { ...options, fmuDirectory }));
    return resolved.nodes[0].implementation;
}
