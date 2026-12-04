/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's Python (src/pythonToolchain.mjs, src/pythonPackages.mjs): which Python is used and in what order, the trim, the
// environment made once and again when its Python moves, installs from PyPI and from files, and the project's package list. The
// interpreter is faked throughout; tests/engine/konjugatePython.mjs runs the real one through the engine.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
    choosePython, createKonjugatePython, downloadSize, environmentExecutable, installedFromReport, missingModuleOf, missingModules,
    normalizePythonPackages, packageForModule, packagesToInstall, pythonArchiveName, pythonArchiveUrl, pythonExecutableIn, pythonPins,
    pythonSourcesOf, pythonTrimPaths, pythonVersion, shippedPython, trimPython, validPackageName, withPythonPackages
} from '../src/pythonToolchain.mjs';

const konjugate = (available) => ({ available: () => available, executable: () => '/data/python/environment/bin/python3' });

test('the order: a path set wins, then the choice, then Konjugate\'s when carried, then this computer\'s, then a bare python3', async () => {
    const computer = async () => '/usr/bin/python3';
    const none = async () => null;
    assert.deepEqual(await choosePython({ python: { interpreterPath: ' /opt/conda/bin/python ', use: 'konjugate' }, konjugate: konjugate(true), computer }),
        { interpreter: '/opt/conda/bin/python', source: 'another', chosen: true });
    assert.deepEqual(await choosePython({ python: { interpreterPath: '', use: '' }, konjugate: konjugate(true), computer }),
        { interpreter: '/data/python/environment/bin/python3', source: 'konjugate', chosen: false });
    assert.deepEqual(await choosePython({ python: { interpreterPath: '', use: 'konjugate' }, konjugate: konjugate(true), computer }),
        { interpreter: '/data/python/environment/bin/python3', source: 'konjugate', chosen: true });
    assert.deepEqual(await choosePython({ python: { interpreterPath: '', use: 'computer' }, konjugate: konjugate(true), computer }),
        { interpreter: '/usr/bin/python3', source: 'computer', chosen: true });
    // As before this stage: no Python of Konjugate's (a checkout, or before it is packed), the one on the PATH.
    assert.deepEqual(await choosePython({ python: { interpreterPath: '' }, konjugate: konjugate(false), computer }),
        { interpreter: '/usr/bin/python3', source: 'computer', chosen: false });
    assert.deepEqual(await choosePython({ python: { interpreterPath: '', use: 'konjugate' }, konjugate: konjugate(false), computer }),
        { interpreter: '/usr/bin/python3', source: 'computer', chosen: false, fallback: 'konjugateMissing' });
    assert.deepEqual(await choosePython({ python: {}, konjugate: null, computer: none }), { interpreter: 'python3', source: 'none', chosen: false });
});

test('one pin per platform, each a python-build-standalone CPython 3.14 archive with its SHA-256', () => {
    assert.deepEqual(Object.keys(pythonPins).sort(), ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64']);
    assert.match(pythonVersion, /^3\.14\.\d+$/);
    for (const [key, pin] of Object.entries(pythonPins)) {
        assert.match(pin.sha256, /^[0-9a-f]{64}$/, key);
        assert.ok(pin.size > 10e6 && pin.size < 60e6, key);
        assert.ok(pythonArchiveName(key).endsWith(`-${pin.triple}-install_only_stripped.tar.gz`));
        assert.ok(pythonArchiveUrl(key).startsWith('https://github.com/astral-sh/python-build-standalone/releases/download/'));
    }
    assert.equal(pythonArchiveName('freebsd-x64'), null);
});

test('the trim removes Tcl/Tk, IDLE, the tests and, on Linux only, _dbm; pip and venv stay', async () => {
    assert.ok(pythonTrimPaths('linux-x64').some((path) => path.includes('_dbm')));
    assert.ok(!pythonTrimPaths('darwin-arm64').some((path) => path.includes('_dbm')));
    assert.ok(pythonTrimPaths('win32-x64').includes('tcl'));
    const root = await mkdtemp(join(tmpdir(), 'pythonTrim-'));
    try {
        const files = [
            'bin/python3', 'bin/idle3', 'lib/libtcl9.0.so', 'lib/tcl9.0/init.tcl', 'lib/tk9.0/tk.tcl', 'share/man/man1/python3.1',
            'lib/python3.14/tkinter/__init__.py', 'lib/python3.14/idlelib/idle.py', 'lib/python3.14/test/test_os.py', 'lib/python3.14/venv/__init__.py',
            'lib/python3.14/lib-dynload/_dbm.cpython-314-x86_64-linux-gnu.so', 'lib/python3.14/lib-dynload/_ssl.cpython-314-x86_64-linux-gnu.so',
            'lib/python3.14/lib-dynload/_tkinter.cpython-314-x86_64-linux-gnu.so', 'lib/python3.14/site-packages/pip/__init__.py', 'include/python3.14/Python.h'
        ];
        for (const file of files) {
            await mkdir(join(root, file, '..'), { recursive: true });
            await writeFile(join(root, file), '');
        }
        const removed = await trimPython(root, 'linux-x64');
        const exists = async (file) => readFile(join(root, file)).then(() => true, () => false);
        for (const kept of ['bin/python3', 'lib/python3.14/venv/__init__.py', 'lib/python3.14/site-packages/pip/__init__.py', 'include/python3.14/Python.h',
            'lib/python3.14/lib-dynload/_ssl.cpython-314-x86_64-linux-gnu.so']) assert.ok(await exists(kept), kept);
        for (const gone of ['bin/idle3', 'lib/libtcl9.0.so', 'lib/tcl9.0/init.tcl', 'lib/tk9.0/tk.tcl', 'share/man/man1/python3.1', 'lib/python3.14/tkinter/__init__.py',
            'lib/python3.14/idlelib/idle.py', 'lib/python3.14/test/test_os.py', 'lib/python3.14/lib-dynload/_dbm.cpython-314-x86_64-linux-gnu.so',
            'lib/python3.14/lib-dynload/_tkinter.cpython-314-x86_64-linux-gnu.so']) assert.ok(!await exists(gone), gone);
        assert.ok(removed.includes('lib/python3.14/test'));
        assert.deepEqual(await trimPython(root, 'linux-x64'), [], 'A second trim finds nothing left.');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('interpreters: python/ and the environment, per platform', () => {
    assert.equal(pythonExecutableIn('/t/python', 'darwin'), join('/t/python', 'bin', 'python3'));
    assert.equal(pythonExecutableIn('C:\\t\\python', 'win32'), join('C:\\t\\python', 'python.exe'));
    assert.equal(environmentExecutable('/d/environment', 'linux'), join('/d/environment', 'bin', 'python3'));
    assert.equal(environmentExecutable('/d/environment', 'win32'), join('/d/environment', 'Scripts', 'python.exe'));
});

test('the installation carries Konjugate\'s Python when its packed archive is there and the machinery to unpack it, or KONJUGATE_PYTHON_HOME', async () => {
    const resources = await mkdtemp(join(tmpdir(), 'pythonResources-'));
    try {
        const ensureToolchain = async (request) => ({ root: join('/data/toolchains', `${request.name}-${request.version}`) });
        const without = shippedPython({ resourcesPath: resources, packaged: true, env: {}, platformKey: 'darwin-arm64', ensureToolchain });
        assert.equal(without.available(), false);
        await mkdir(join(resources, 'toolchains'));
        await writeFile(join(resources, 'toolchains', `python-${pythonVersion}-darwin-arm64.tar.xz`), '');
        const shipped = shippedPython({ resourcesPath: resources, packaged: true, env: {}, platformKey: 'darwin-arm64', ensureToolchain });
        assert.equal(shipped.available(), true);
        assert.equal(await shipped.ensure(), join('/data/toolchains', `python-${pythonVersion}`, 'python'));
        assert.equal(shippedPython({ resourcesPath: resources, packaged: true, env: {}, platformKey: 'darwin-arm64' }).available(), false, 'Not without the machinery.');
        assert.equal(shippedPython({ resourcesPath: resources, packaged: false, env: {}, platformKey: 'darwin-arm64', ensureToolchain }).available(), false, 'Not in a checkout.');
        const home = join(resources, 'home');
        await mkdir(join(home, 'bin'), { recursive: true });
        await writeFile(join(home, 'bin', 'python3'), '');
        const fromHome = shippedPython({ resourcesPath: null, packaged: false, env: { KONJUGATE_PYTHON_HOME: home }, platformKey: 'darwin-arm64' });
        if (process.platform !== 'win32') assert.equal(fromHome.available(), true);
        assert.equal(await fromHome.ensure(), home);
    } finally {
        await rm(resources, { recursive: true, force: true });
    }
});

// A fake interpreter: `venv` makes the environment's python, `pip` answers from `state`.
function fakePython(state) {
    const calls = [];
    const run = async (command, args) => {
        calls.push([command, ...args]);
        if (args.includes('venv')) {
            if (state.venvFails) return { code: 1, stdout: '', stderr: 'Error: no space left on device' };
            const directory = args.at(-1);
            await mkdir(join(directory, 'bin'), { recursive: true });
            await mkdir(join(directory, 'Scripts'), { recursive: true });
            await writeFile(environmentExecutable(directory), '');
            state.made = (state.made ?? 0) + 1;
            return { code: 0, stdout: '', stderr: '' };
        }
        const pip = args.indexOf('pip');
        if (pip >= 0 && args[pip + 1] === 'list') return { code: 0, stdout: JSON.stringify(state.installed ?? []), stderr: '' };
        if (pip >= 0 && args[pip + 1] === 'uninstall') {
            state.installed = (state.installed ?? []).filter((entry) => entry.name !== args.at(-1));
            return { code: 0, stdout: '', stderr: '' };
        }
        if (pip >= 0 && args[pip + 1] === 'install') {
            if (state.installFails) return { code: 1, stdout: '', stderr: 'ERROR: Could not find a version that satisfies the requirement nonesuch\nERROR: No matching distribution found for nonesuch' };
            const report = args[args.indexOf('--report') + 1];
            const install = (state.toInstall ?? []).map(({ name, version, requested }) => ({ requested, metadata: { name, version } }));
            await writeFile(report, JSON.stringify({ version: '1', install }));
            state.installed = [...(state.installed ?? []), ...(state.toInstall ?? []).map(({ name, version }) => ({ name, version }))];
            return { code: 0, stdout: '', stderr: '' };
        }
        return { code: 2, stdout: '', stderr: 'unexpected' };
    };
    return { run, calls };
}

test('Konjugate\'s environment is made once, on first use, and made again when its Python moves', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugatePythonEnvironment-'));
    try {
        const state = {};
        const { run, calls } = fakePython(state);
        let root = join(directory, 'toolchains', 'python-a');
        await mkdir(join(root, 'bin'), { recursive: true });
        let unpacked = 0;
        const shipped = { available: () => true, ensure: async () => { unpacked += 1; return root; } };
        const python = createKonjugatePython({ directory: join(directory, 'python'), shipped, run, platform: process.platform });
        assert.equal(await python.ready(), false);
        assert.deepEqual(await python.installed(), [], 'Nothing is made to list what is not there.');
        assert.equal(state.made, undefined);
        const [first, second] = await Promise.all([python.prepare(), python.prepare()]);
        assert.equal(first, python.executable());
        assert.equal(second, first);
        assert.equal(state.made, 1, 'Two at once make it once.');
        await python.prepare();
        assert.equal(state.made, 1);
        assert.deepEqual(calls.find((call) => call.includes('venv')).slice(0, 4), [pythonExecutableIn(root), '-I', '-m', 'venv']);
        const marker = JSON.parse(await readFile(join(directory, 'python', 'environment', 'konjugate.json'), 'utf8'));
        assert.equal(marker.version, pythonVersion);
        assert.equal(unpacked, 1, 'Once ready, not asked again in this session.');
        // A new Konjugate whose pin unpacks elsewhere: the environment is made again from it.
        root = join(directory, 'toolchains', 'python-b');
        await mkdir(join(root, 'bin'), { recursive: true });
        const next = createKonjugatePython({ directory: join(directory, 'python'), shipped, run, platform: process.platform });
        await next.prepare();
        assert.equal(state.made, 2);
        // And the same one again, opened by a later session: kept.
        await createKonjugatePython({ directory: join(directory, 'python'), shipped, run, platform: process.platform }).prepare();
        assert.equal(state.made, 2);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('an environment that cannot be made says why and leaves nothing behind; none without Konjugate\'s Python', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugatePythonFailure-'));
    try {
        const { run } = fakePython({ venvFails: true });
        const python = createKonjugatePython({ directory, shipped: { available: () => true, ensure: async () => directory }, run });
        await assert.rejects(python.prepare(), /no space left on device/);
        assert.equal(await python.ready(), false);
        const absent = createKonjugatePython({ directory, shipped: { available: () => false, ensure: async () => assert.fail('never unpacked') }, run });
        assert.equal(await absent.prepare(), null);
        assert.deepEqual(await absent.install({ packages: ['numpy'] }), { ok: false, installed: [], message: 'konjugateMissing' });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('installs from PyPI and from files go into the environment, by pip, and say what was installed', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugatePythonInstall-'));
    try {
        const state = { toInstall: [{ name: 'numpy', version: '2.5.5', requested: true }] };
        const { run, calls } = fakePython(state);
        await mkdir(join(directory, 'bin'), { recursive: true });
        await writeFile(pythonExecutableIn(directory), '');
        const python = createKonjugatePython({ directory, shipped: { available: () => true, ensure: async () => directory }, run });
        const answer = await python.install({ packages: ['numpy'] });
        assert.deepEqual(answer, { ok: true, installed: [{ name: 'numpy', version: '2.5.5', requested: true }], message: '' });
        const install = calls.find((call) => call.includes('install'));
        assert.equal(install[0], python.executable());
        assert.ok(install.includes('--no-input') && install.at(-1) === 'numpy');
        assert.ok(!install.includes('--no-index'), 'From PyPI.');
        assert.deepEqual(await python.installed(), [{ name: 'numpy', version: '2.5.5' }]);

        state.toInstall = [{ name: 'scipy', version: '1.18.1', requested: true }];
        const wheel = join(directory, 'wheels', 'scipy-1.18.1-cp314-cp314-macosx_14_0_arm64.whl');
        await python.install({ files: [wheel] });
        const offline = calls.filter((call) => call.includes('install')).at(-1);
        assert.ok(offline.includes('--no-index'), 'A file installs with no index: offline.');
        assert.equal(offline[offline.indexOf('--find-links') + 1], join(directory, 'wheels'));
        assert.equal(offline.at(-1), wheel);

        state.installFails = true;
        const refused = await python.install({ packages: ['nonesuch'] });
        assert.equal(refused.ok, false);
        assert.equal(refused.message, 'No matching distribution found for nonesuch');
        await assert.rejects(python.install({ packages: ['numpy; rm -rf /'] }), /Not a package name/);
        await python.remove('numpy');
        assert.deepEqual((await python.installed()).map((entry) => entry.name), ['scipy']);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('the module a run says is missing, and the package that gives it', () => {
    assert.equal(missingModuleOf("Traceback ...\nModuleNotFoundError: No module named 'numpy'"), 'numpy');
    assert.equal(missingModuleOf("A node program failed: No module named 'scipy.signal'"), 'scipy');
    assert.equal(missingModuleOf("No module named 'konjugate'"), null, 'The SDK missing is not a package to install.');
    assert.equal(missingModuleOf('The relationship 3 returned NaN'), null);
    assert.equal(packageForModule('sklearn'), 'scikit-learn');
    assert.equal(packageForModule('cv2.aruco'), 'opencv-python');
    assert.equal(packageForModule('numpy'), 'numpy');
});

test('missingModules asks the interpreter which imports it lacks, with their lines', async () => {
    let asked;
    const run = async (command, args, { input }) => {
        asked = { command, args, input };
        return { code: 0, stdout: JSON.stringify({ imports: ['math', 'numpy'], missing: ['numpy'], lines: { math: 1, numpy: 2 } }), stderr: '' };
    };
    assert.deepEqual(await missingModules('/env/python3', ['import math', 'import numpy'], { run }), { imports: ['math', 'numpy'], missing: ['numpy'], lines: { math: 1, numpy: 2 } });
    assert.equal(asked.command, '/env/python3');
    assert.ok(!asked.args.includes('-I'), 'Not isolated: a person\'s Python finds its user site-packages, as its runs do.');
    assert.equal(asked.input, 'import math\n\nimport numpy');
    assert.equal(await missingModules('/env/python3', 'x', { run: async () => ({ code: 1, stdout: '', stderr: 'boom' }) }), null);
});

test('a project\'s Python programs and its package list', () => {
    const document = {
        nodes: [{ implementation: { kind: 'python', source: 'import numpy' } }, { implementation: { kind: 'cpp', source: 'int x;' } }],
        edges: [{ implementation: { kind: 'python', source: 'import scipy' } }],
        tuningSetup: { objective: { program: { language: 'python', source: 'import pandas' } } }
    };
    assert.deepEqual(pythonSourcesOf(document), ['import numpy', 'import scipy', 'import pandas']);
    assert.deepEqual(normalizePythonPackages([{ name: 'numpy', version: '2.5.5' }, { name: 'NumPy' }, { name: 'bad name' }, { name: 'scipy', version: '1 2' }, null]),
        [{ name: 'numpy', version: '2.5.5' }, { name: 'scipy' }]);
    assert.deepEqual(withPythonPackages([{ name: 'numpy', version: '2.4.0' }], [{ name: 'numpy', version: '2.5.5' }, { name: 'scikit_learn', version: '1.8' }]),
        [{ name: 'numpy', version: '2.5.5' }, { name: 'scikit_learn', version: '1.8' }]);
    assert.deepEqual(packagesToInstall([{ name: 'numpy' }, { name: 'scikit-learn' }], [{ name: 'NumPy', version: '2.5.5' }, { name: 'scikit_learn', version: '1.8' }]), []);
    assert.deepEqual(packagesToInstall([{ name: 'numpy' }], []), [{ name: 'numpy' }]);
    assert.ok(validPackageName('python-dateutil') && !validPackageName('-x') && !validPackageName('a b'));
});

test('pip\'s report, and a download size from PyPI for this platform', async () => {
    assert.deepEqual(installedFromReport(JSON.stringify({ install: [{ requested: true, metadata: { name: 'numpy', version: '2.5.5' } }, { metadata: { name: 'six', version: '1.17' } }] })),
        [{ name: 'numpy', version: '2.5.5', requested: true }, { name: 'six', version: '1.17', requested: false }]);
    assert.deepEqual(installedFromReport('not json'), []);
    const urls = [
        { filename: 'numpy-2.5.5.tar.gz', packagetype: 'sdist', size: 20e6 },
        { filename: 'numpy-2.5.5-cp313-cp313-macosx_14_0_arm64.whl', packagetype: 'bdist_wheel', size: 5e6 },
        { filename: 'numpy-2.5.5-cp314-cp314-macosx_14_0_arm64.whl', packagetype: 'bdist_wheel', size: 5.2e6 },
        { filename: 'numpy-2.5.5-cp314-cp314-win_amd64.whl', packagetype: 'bdist_wheel', size: 12e6 }
    ];
    const fetch = async (url) => ({ ok: true, status: 200, json: async () => ({ info: { version: '2.5.5' }, urls, url }) });
    assert.deepEqual(await downloadSize('numpy', { fetch, platformKey: 'darwin-arm64' }), { found: true, version: '2.5.5', size: 5.2e6 });
    assert.deepEqual(await downloadSize('numpy', { fetch, platformKey: 'win32-x64' }), { found: true, version: '2.5.5', size: 12e6 });
    assert.deepEqual(await downloadSize('numpy', { fetch, platformKey: 'linux-arm64' }), { found: true, version: '2.5.5', size: 20e6 }, 'The source when no wheel fits.');
    assert.deepEqual(await downloadSize('nonesuch', { fetch: async () => ({ ok: false, status: 404 }) }), { found: false });
    assert.equal(await downloadSize('numpy', { fetch: async () => { throw new Error('offline'); } }), null);
    assert.equal(await downloadSize('bad name', { fetch }), null);
});
