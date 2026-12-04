/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's Python (src/pythonToolchain.mjs, src/pythonPackages.mjs): which Python is used and in what order, the trim, the
// environment made once and again when its Python moves, installs from PyPI and from files, and the project's package list. The
// interpreter is faked throughout; tests/engine/konjugatePython.mjs runs the real one through the engine.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { selectEntries } from '../src/packedToolchains.mjs';
import {
    choosePython, createKonjugatePython, downloadSize, environmentExecutable, installedFromReport, missingModuleOf, missingModules,
    normalizePythonPackages, packageForModule, packagesToInstall, pythonDescriptorFile, pythonExecutableIn,
    pythonSourcesOf, pythonVersion, shippedPython, validPackageName, withPythonPackages
} from '../src/pythonToolchain.mjs';
import { packedFileName, pythonPin, toolchainPins } from '../src/toolchainPins.mjs';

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

test('one pin per platform, each a python-build-standalone CPython 3.14 archive with its SHA-256, among the toolchains packed', () => {
    assert.equal(toolchainPins.python, pythonPin);
    assert.deepEqual(Object.keys(pythonPin.sources).sort(), ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64']);
    assert.match(pythonVersion, /^3\.14\.\d+$/);
    assert.equal(pythonPin.minisignPublicKey, undefined, 'python-build-standalone publishes SHA256SUMS, no signatures.');
    for (const [key, source] of Object.entries(pythonPin.sources)) {
        assert.match(source.sha256, /^[0-9a-f]{64}$/, key);
        assert.ok(source.size > 10e6 && source.size < 60e6, key);
        assert.match(source.url, new RegExp(`^https://github\\.com/astral-sh/python-build-standalone/releases/download/${pythonPin.upstreamRelease}/cpython-${pythonVersion.replaceAll('.', '\\.')}%2B${pythonPin.upstreamRelease}-.+-install_only_stripped\\.tar\\.gz$`), key);
    }
    assert.equal(pythonDescriptorFile('linux-x64'), `python-${pythonVersion}-linux-x64.tar.zst.json`);
    for (const notice of pythonPin.notices) assert.ok(existsSync(join(import.meta.dirname, '..', 'thirdPartyLicenses', notice.file)), notice.file);
});

test('the trim drops Tcl/Tk, IDLE, the tests, the manual pages and _dbm (Berkeley DB on Linux); pip, venv and the headers stay', () => {
    const files = [
        'bin/python3', 'bin/idle3', 'lib/libpython3.14.dylib', 'lib/libtcl9.0.so', 'lib/tcl9.0/init.tcl', 'lib/tk9.0/tk.tcl', 'lib/itcl4.3.8/x',
        'share/man/man1/python3.1', 'lib/python3.14/tkinter/__init__.py', 'lib/python3.14/idlelib/idle.py', 'lib/python3.14/test/test_os.py',
        'lib/python3.14/venv/__init__.py', 'lib/python3.14/ensurepip/__init__.py', 'lib/python3.14/turtle.py', 'lib/python3.14/turtledemo/a.py',
        'lib/python3.14/lib-dynload/_dbm.cpython-314-x86_64-linux-gnu.so', 'lib/python3.14/lib-dynload/_ssl.cpython-314-x86_64-linux-gnu.so',
        'lib/python3.14/lib-dynload/_tkinter.cpython-314-x86_64-linux-gnu.so', 'lib/python3.14/site-packages/pip/__init__.py',
        'lib/python3.14/LICENSE.txt', 'include/python3.14/Python.h', 'lib/python3.14/encodings/__pycache__/utf_8.cpython-314.pyc', 'Lib/__pycache__/os.cpython-314.pyc',
        'python.exe', 'Lib/tkinter/__init__.py', 'Lib/idlelib/x.py', 'Lib/test/t.py', 'Lib/venv/__init__.py', 'DLLs/_tkinter.pyd', 'DLLs/tcl86t.dll',
        'DLLs/tk86t.dll', 'DLLs/_ssl.pyd', 'DLLs/sqlite3.dll', 'tcl/tcl8.6/init.tcl', 'Lib/site-packages/pip/__init__.py', 'LICENSE.txt'
    ].map((path) => ({ path, type: 'file', size: 1, mode: 0o644 }));
    const kept = selectEntries(files, pythonPin).filter((entry) => entry.type === 'file').map((entry) => entry.path);
    assert.deepEqual(kept, [
        'bin/python3', 'lib/libpython3.14.dylib', 'lib/python3.14/venv/__init__.py', 'lib/python3.14/ensurepip/__init__.py',
        'lib/python3.14/lib-dynload/_ssl.cpython-314-x86_64-linux-gnu.so', 'lib/python3.14/site-packages/pip/__init__.py',
        'lib/python3.14/LICENSE.txt', 'include/python3.14/Python.h',
        'python.exe', 'Lib/venv/__init__.py', 'DLLs/_ssl.pyd', 'DLLs/sqlite3.dll', 'Lib/site-packages/pip/__init__.py', 'LICENSE.txt'
    ]);
});

test('interpreters: python/ and the environment, per platform', () => {
    assert.equal(pythonExecutableIn('/t/python', 'darwin'), join('/t/python', 'bin', 'python3'));
    assert.equal(pythonExecutableIn('C:\\t\\python', 'win32'), join('C:\\t\\python', 'python.exe'));
    assert.equal(environmentExecutable('/d/environment', 'linux'), join('/d/environment', 'bin', 'python3'));
    assert.equal(environmentExecutable('/d/environment', 'win32'), join('/d/environment', 'Scripts', 'python.exe'));
});

test('the installation carries Konjugate\'s Python when its packed archive\'s descriptor is in the toolchains folder, or KONJUGATE_PYTHON_HOME', async () => {
    const resources = await mkdtemp(join(tmpdir(), 'pythonResources-'));
    try {
        const made = [];
        const create = (options) => {
            made.push(options);
            return { prepare: async () => {
                options.onProgress({ name: 'python', phase: 'unpacking', done: 1, total: 2 });
                options.onProgress({ name: 'python', phase: 'ready' });
                return { directory: join('/data/toolchains', 'python-x'), prepared: true };
            } };
        };
        const shipped = shippedPython({ resourcesDirectory: resources, dataDirectory: '/data', appVersion: '2.4.0', env: {}, platformKey: 'darwin-arm64', create });
        assert.equal(made[0].pin, pythonPin);
        assert.deepEqual([made[0].resourcesDirectory, made[0].dataDirectory, made[0].appVersion, made[0].platform], [resources, '/data', '2.4.0', 'darwin-arm64']);
        assert.equal(shipped.available(), false);
        await writeFile(join(resources, pythonDescriptorFile('darwin-arm64')), '{}');
        assert.equal(shipped.available(), true);
        const heard = [];
        assert.equal(await shipped.ensure({ onProgress: (progress) => heard.push(progress.phase) }), join('/data/toolchains', 'python-x'));
        assert.deepEqual(heard, ['unpacking'], 'Its own ready is not passed on: the environment is still to be made.');
        assert.equal(shippedPython({ resourcesDirectory: null, env: {}, platformKey: 'darwin-arm64', create }).available(), false);
        const home = join(resources, 'home');
        await mkdir(join(home, 'bin'), { recursive: true });
        await writeFile(join(home, 'bin', 'python3'), '');
        const fromHome = shippedPython({ resourcesDirectory: null, env: { KONJUGATE_PYTHON_HOME: home }, platformKey: 'darwin-arm64', create });
        if (process.platform !== 'win32') assert.equal(fromHome.available(), true);
        assert.equal(await fromHome.ensure(), home);
        assert.equal(made.length, 2, 'None is made for KONJUGATE_PYTHON_HOME.');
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

test('preparing is said as the shared toolchain notice takes it: the unpacking, the environment, ready; or failed with its code', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugatePythonProgress-'));
    try {
        const heard = [];
        const shipped = { available: () => true, ensure: async ({ onProgress }) => { onProgress({ phase: 'unpacking', done: 5, total: 10 }); return directory; } };
        const python = createKonjugatePython({ directory, shipped, run: fakePython({}).run, onProgress: (progress) => heard.push(progress) });
        await python.prepare();
        assert.deepEqual(heard, [{ name: 'python', phase: 'unpacking', done: 5, total: 10 }, { name: 'python', phase: 'environment' }, { name: 'python', phase: 'ready' }]);
        heard.length = 0;
        const failing = createKonjugatePython({ directory: join(directory, 'other'), shipped, run: fakePython({ venvFails: true }).run, onProgress: (progress) => heard.push(progress) });
        await assert.rejects(failing.prepare());
        assert.deepEqual(heard.at(-1), { name: 'python', phase: 'failed', code: 'pythonEnvironment' });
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
