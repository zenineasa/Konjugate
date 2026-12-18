/* Copyright © 2026 Zenin Easa Panthakkalakath */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';

const root = join(import.meta.dirname, '..');
const engine = join(root, 'engine');

// The C++ a packaged app compiles a model's programs against (engine/CMakeLists.txt's install rules, under the app's resources): a few
// sources from engine/src and some folders of engine/include. A shipped source that includes a header outside them compiles in a checkout
// and fails in every package: 3.0.2 shipped providerWorker.cpp including engine/include/processExit.hpp, which no package carried, and
// only the strict Snap check, which compiles a program inside the package, saw it.
function installRules() {
    const cmake = readFileSync(join(engine, 'CMakeLists.txt'), 'utf8');
    const folders = [...cmake.matchAll(/install\(DIRECTORY "\$\{CMAKE_CURRENT_SOURCE_DIR\}\/include\/([\w/]+)" DESTINATION include\)/g)].map((match) => match[1]);
    const sourceBlock = /install\(FILES\s+([^)]*?)\s+DESTINATION src\s*\)/.exec(cmake);
    assert.ok(sourceBlock, 'engine/CMakeLists.txt installs sources into src');
    const sources = [...sourceBlock[1].matchAll(/"\$\{CMAKE_CURRENT_SOURCE_DIR\}\/src\/([\w.]+)"/g)].map((match) => match[1]);
    return { folders, sources };
}

const quotedIncludes = (file) => [...readFileSync(file, 'utf8').matchAll(/^\s*#\s*include\s+"([^"]+)"/gm)].map((match) => match[1]);

// Every header a file reaches through quoted includes, followed through the headers it reaches, as engine/include-relative paths (or
// sibling sources). Returns the ones that do not exist, or exist outside what is shipped.
function unshipped(startFile, { folders, sources }) {
    const problems = [];
    const seen = new Set();
    const visit = (file, from) => {
        for (const name of quotedIncludes(file)) {
            // As a build finds it: engine/include, the folder of the file including it, and each shipped include folder, which the FMI glue
            // is compiled with on its include path (fmiGlue.cpp's "fmi2Functions.h").
            const candidates = [join(engine, 'include', name), join(dirname(file), name), ...folders.map((folder) => join(engine, 'include', folder, name))];
            const target = candidates.find((candidate) => existsSync(candidate)) ?? null;
            if (!target) {
                problems.push(`${from} includes "${name}", which is not in engine/include, beside it or in a shipped include folder`);
                continue;
            }
            const path = relative(engine, target).split('\\').join('/');
            const shipped = (path.startsWith('include/') && folders.some((folder) => path.startsWith(`include/${folder}/`)))
                || (path.startsWith('src/') && sources.includes(path.slice('src/'.length)));
            if (!shipped) problems.push(`${from} includes "${name}" (engine/${path}), which no package carries`);
            if (seen.has(target)) continue;
            seen.add(target);
            visit(target, path);
        }
    };
    visit(startFile, relative(engine, startFile));
    return problems;
}

test('every header a shipped C++ source includes is shipped with it, in every package', () => {
    const rules = installRules();
    assert.ok(rules.folders.includes('konjugate') && rules.sources.includes('providerWorker.cpp'), JSON.stringify(rules));
    const problems = rules.sources.flatMap((source) => unshipped(join(engine, 'src', source), rules));
    assert.deepEqual(problems, []);
});

// The web edition compiles a C++ program in the browser against the files src/webCppProviderBridge.mjs mounts (copied into the web shell
// by scripts/buildWebShell.mjs): every header providerWorker.cpp reaches must be among them.
test('every header providerWorker.cpp includes is mounted for the web edition\'s in-browser compiler, and copied into the web shell', () => {
    const bridge = readFileSync(join(root, 'src', 'webCppProviderBridge.mjs'), 'utf8');
    const shell = readFileSync(join(root, 'scripts', 'buildWebShell.mjs'), 'utf8');
    const mounted = new Set([...bridge.matchAll(/\['([^']+)', 'include\/([^']+)'\]/g)].map((match) => match[2]));
    const reached = new Set();
    const visit = (file) => {
        for (const name of quotedIncludes(file)) {
            const target = join(engine, 'include', name);
            if (!existsSync(target) || reached.has(name)) continue;
            reached.add(name);
            visit(target);
        }
    };
    visit(join(engine, 'src', 'providerWorker.cpp'));
    assert.ok(reached.size > 0);
    for (const name of reached) {
        assert.ok(mounted.has(name), `providerWorker.cpp reaches "${name}", which src/webCppProviderBridge.mjs does not mount`);
        const parts = name.split('/').map((part) => `'${part}'`).join(', ');
        assert.ok(shell.includes(parts), `scripts/buildWebShell.mjs does not copy "${name}" into the web shell`);
    }
});
