/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the app knows of Python packages without running anything (src/pythonToolchain.mjs runs them): the package that gives an
// imported module, the module a run says is missing, and a project's list of the packages its programs use (docs/projectSchema.md,
// `python.packages`). Used by the main process and the project window alike.

// The import names whose package on PyPI is named otherwise; any other module is installed under its own name.
const packageNames = Object.freeze({
    sklearn: 'scikit-learn', skimage: 'scikit-image', cv2: 'opencv-python', PIL: 'pillow', yaml: 'pyyaml', bs4: 'beautifulsoup4',
    serial: 'pyserial', usb: 'pyusb', Crypto: 'pycryptodome', dateutil: 'python-dateutil', jwt: 'pyjwt', zmq: 'pyzmq',
    attr: 'attrs', google: 'protobuf', grpc: 'grpcio', paho: 'paho-mqtt', OpenGL: 'pyopengl', wx: 'wxpython', fitz: 'pymupdf',
    dotenv: 'python-dotenv', magic: 'python-magic', pkg_resources: 'setuptools', casadi: 'casadi', control: 'control', mpl_toolkits: 'matplotlib',
    torch: 'torch', jax: 'jax', tf: 'tensorflow', sympy: 'sympy', pyvisa: 'pyvisa', can: 'python-can', modbus_tk: 'modbus-tk',
    pymodbus: 'pymodbus', opcua: 'opcua', asyncua: 'asyncua', snap7: 'python-snap7'
});
export function packageForModule(module) {
    const top = String(module ?? '').split('.')[0];
    return packageNames[top] ?? top;
}

// The module a run, check or test says is missing: Python's own "No module named 'numpy'" (also "'numpy.linalg'"; the top level is
// what is installed). Null when the text says no such thing.
export function missingModuleOf(text) {
    const match = /(?:ModuleNotFoundError: )?No module named '([A-Za-z_][A-Za-z0-9_]*)(?:\.[A-Za-z0-9_.]*)?'/.exec(String(text ?? ''));
    if (!match || match[1] === 'konjugate') return null;
    return match[1];
}

// The source of every Python program a project document carries (terms, node programs, objectives written in Python), however deep.
export function pythonSourcesOf(document) {
    const sources = [];
    const visit = (value) => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) { value.forEach(visit); return; }
        if (value.kind === 'python' && typeof value.source === 'string') sources.push(value.source);
        else if (value.language === 'python' && typeof value.source === 'string') sources.push(value.source);
        for (const child of Object.values(value)) visit(child);
    };
    visit(document);
    return sources;
}

const packageNamePattern = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;
export const validPackageName = (name) => typeof name === 'string' && packageNamePattern.test(name);
export const validVersion = (version) => typeof version === 'string' && /^[A-Za-z0-9.+!_-]{1,64}$/.test(version);

// A project's list of the packages its programs use ({ name, version }, docs/projectSchema.md `python.packages`): kept in order,
// one entry per package (by its normalised name), anything else dropped.
export const normalisedPackageName = (name) => String(name).toLowerCase().replace(/[-_.]+/g, '-');
export function normalizePythonPackages(packages) {
    const list = [];
    const seen = new Set();
    for (const entry of Array.isArray(packages) ? packages : []) {
        if (!entry || !validPackageName(entry.name) || seen.has(normalisedPackageName(entry.name))) continue;
        seen.add(normalisedPackageName(entry.name));
        list.push({ name: entry.name, ...(validVersion(entry.version) ? { version: entry.version } : {}) });
    }
    return list;
}
export function withPythonPackages(packages, added) {
    const byName = new Map(normalizePythonPackages(packages).map((entry) => [normalisedPackageName(entry.name), entry]));
    for (const entry of normalizePythonPackages(added)) byName.set(normalisedPackageName(entry.name), entry);
    return [...byName.values()];
}

// The packages a project lists that `installed` ([{ name, version }]) lacks.
export function packagesToInstall(projectPackages, installed) {
    const have = new Set((installed ?? []).map((entry) => normalisedPackageName(entry.name)));
    return normalizePythonPackages(projectPackages).filter((entry) => !have.has(normalisedPackageName(entry.name)));
}

