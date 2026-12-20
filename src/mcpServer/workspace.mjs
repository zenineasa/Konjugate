/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The one folder the server reads and writes (docs/proposals/mcpServer.md, "Files and limits"): `~/Konjugate agent` unless the person
// names another. A path an agent gives is read inside it; one that leaves it, by `..`, an absolute path elsewhere or a link pointing
// out, is refused. Only models (.kjt) and data (.csv) are read or written. What the server last read or wrote of each file is kept as a
// SHA-256, so a save never writes over a change it has not seen (the person's, in the app) without saying so.

import { mkdir, readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { readFileAtMost } from '../readFileAtMost.mjs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { sha256Hex } from '../projectFile.mjs';
import { ToolInputError } from './protocol.mjs';

// In a strict snap, HOME is the snap's own folder for this revision (~/snap/konjugate/<revision>), which moves with every update: the
// person's home is SNAP_REAL_HOME, which the snap's home interface lets it write in.
export const defaultWorkspace = (env = process.env) => join(env.SNAP_REAL_HOME || homedir(), 'Konjugate agent');

const allowedExtensions = new Set(['.kjt', '.csv']);
// Larger than any model the examples hold by far, small enough that an agent's mistake cannot fill the disk or the memory.
export const maximumFileBytes = 64 * 1024 * 1024;

export async function openWorkspace(folder = defaultWorkspace()) {
    await mkdir(folder, { recursive: true });
    const root = await realpath(folder);
    const seen = new Map();

    const inside = (path) => path === root || path.startsWith(root + sep);

    // `name`: as the agent gave it, relative to the workspace or absolute inside it. `extensions`: those allowed for this use.
    async function resolvePath(name, extensions = allowedExtensions) {
        if (typeof name !== 'string' || !name.trim()) throw new ToolInputError('A file name is needed.');
        if (name.includes('\0')) throw new ToolInputError('That is not a file name.');
        const candidate = resolve(root, name.trim());
        if (!inside(candidate)) throw new ToolInputError(`Konjugate only reads and writes files in its folder, ${root}. Give a name inside it, such as "tank.kjt".`);
        const extension = extname(candidate).toLowerCase();
        if (!extensions.has(extension)) {
            throw new ToolInputError(`Only ${[...extensions].join(' and ')} files are read or written here; "${basename(candidate)}" is not one.`);
        }
        // A link, or a folder that is a link, may point out of the workspace: what the path is once followed must still be inside it.
        // Folders a save would make do not exist yet, so the nearest one that does is followed, or a link above them would let the save
        // make them, and write the file, outside.
        let existing = dirname(candidate);
        let parent = null;
        while (!parent) {
            parent = await realpath(existing).catch((error) => (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? null : Promise.reject(error)));
            if (!parent) existing = dirname(existing);
        }
        if (!inside(parent)) throw new ToolInputError(`"${name}" leads out of Konjugate's folder, ${root}.`);
        const followed = await realpath(candidate).catch(() => null);
        if (followed && !inside(followed)) throw new ToolInputError(`"${name}" leads out of Konjugate's folder, ${root}.`);
        return candidate;
    }

    const display = (path) => relative(root, path).split(sep).join('/');

    async function read(name, extensions) {
        const path = await resolvePath(name, extensions);
        const missing = () => { throw new ToolInputError(`There is no file "${display(path)}" in ${root}.`); };
        const { bytes } = await readFileAtMost(path, maximumFileBytes, (info) => {
            if (!info.isFile()) missing();
            throw new ToolInputError(`"${display(path)}" is ${Math.ceil(info.size / 1024 / 1024)} MB, more than the ${maximumFileBytes / 1024 / 1024} MB read here.`);
        }).catch((error) => (error instanceof ToolInputError ? Promise.reject(error) : missing()));
        seen.set(path, sha256Hex(bytes));
        return { path, name: display(path), bytes };
    }

    // `overwrite`: write even though the file changed since the server last read or wrote it. Without it, such a file is not written,
    // and the error says so, for the agent to ask the person.
    async function write(name, bytes, { overwrite = false, extensions } = {}) {
        const path = await resolvePath(name, extensions);
        const existing = await readFile(path).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
        if (existing && !overwrite) {
            const known = seen.get(path);
            if (known !== sha256Hex(existing)) {
                throw new ToolInputError(known
                    ? `"${display(path)}" has changed since Konjugate last read or saved it, perhaps in the app. Open it again with open_model to see what changed, or save under another name; save with overwrite only if the person agrees to lose those changes.`
                    : `"${display(path)}" already exists and has not been opened here. Open it with open_model first, or save under another name; save with overwrite only if the person agrees to replace it.`);
            }
        }
        await mkdir(dirname(path), { recursive: true });
        // Written beside and renamed over, so the app, or a reader at the same moment, never meets half a file.
        const temporary = `${path}.${process.pid}.partial`;
        await writeFile(temporary, bytes);
        await rename(temporary, path);
        seen.set(path, sha256Hex(bytes));
        return { path, name: display(path) };
    }

    // The files directly in the folder with one of `extensions`, by name: at most `limit`, in name order.
    async function list(extensions, { limit = 200 } = {}) {
        const entries = await readdir(root, { withFileTypes: true });
        return entries.filter((entry) => entry.isFile() && extensions.has(extname(entry.name).toLowerCase())).map((entry) => entry.name).sort().slice(0, limit);
    }

    return Object.freeze({ root, resolvePath, read, write, display, list });
}
