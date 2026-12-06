/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's MCP server on its own, for a person without the desktop app (docs/proposals/mcpServer.md, "Setting it up" and
// "Distribution"): for this computer's platform, one folder that is both
//   - an MCP Bundle (manifest.json; zipped as konjugate-<platform>-<arch>.mcpb), which Claude Desktop installs and runs on the Node it
//     carries, and
//   - the npm package konjugate-mcp-<platform>-<arch>,
// and the npm package konjugate-mcp, whose `konjugate-mcp` command starts the one for the platform it is installed on (each platform's
// is an optional dependency, installed only where it fits, as esbuild's are).
//
// Each holds the server bundled into one file (as the app bundles it, scripts/bundlePackagedApp.mjs), the engine as the app's resources
// hold it (out/packageResources/engine, from `make engine`), the change format's schema, the bundled examples' models, and the notices of
// everything it carries. Nothing is published: `npm publish` and the release's upload are the maintainer's, by hand.
//
//   node scripts/packageMcpServer.mjs [--engine out/packageResources/engine] [--out out/mcpServer]

import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const option = (name, fallback) => {
    const index = process.argv.indexOf(name);
    return index >= 0 && process.argv[index + 1] ? resolve(process.argv[index + 1]) : fallback;
};

export const platformPackageName = (platform = process.platform, arch = process.arch) => `konjugate-mcp-${platform}-${arch}`;
const copyright = 'Copyright © 2026 Zenin Easa Panthakkalakath';

// The engine's parts the server uses: the program and the libraries beside it, and its notices; not the SDKs and sources a program
// is built against, since the server runs no programs.
const engineParts = (name) => !['include', 'src', 'sdk'].includes(name);

async function filesUnder(directory) {
    const files = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) files.push(...await filesUnder(path));
        else files.push(path);
    }
    return files;
}

// The server and everything it imports, in one file at the path the server runs from; the npm packages it took in, by name.
async function bundleServer(directory) {
    const result = await build({
        absWorkingDir: root,
        entryPoints: [join(root, 'src', 'mcpServer', 'main.mjs')],
        outfile: join(directory, 'src', 'mcpServer', 'main.mjs'),
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'node20',
        minify: true,
        keepNames: true,
        legalComments: 'none',
        // Optional native helpers of a WebSocket library the server never opens a socket with.
        external: ['electron', 'bufferutil', 'utf-8-validate'],
        // The entry's own #! line is kept first by esbuild.
        banner: { js: `/* ${copyright} */\nimport{createRequire as __konjugateCreateRequire}from'node:module';const require=__konjugateCreateRequire(import.meta.url);` },
        metafile: true,
        logLevel: 'error'
    });
    const packages = new Set();
    for (const input of Object.keys(result.metafile.inputs)) {
        const match = input.split('/').join(sep).split(`node_modules${sep}`).at(-1);
        if (match === input.split('/').join(sep)) continue;
        const parts = match.split(sep);
        packages.add(parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]);
    }
    return [...packages].sort();
}

// The licence texts of the npm packages bundled in, and a notice listing them with the engine's.
async function writeNotices(directory, packages) {
    const lines = [`# Third-party notices\n\nKonjugate's MCP server, ${copyright}, carries the following.\n\n## Bundled into src/mcpServer/main.mjs\n`];
    for (const name of packages) {
        const folder = join(root, 'node_modules', name);
        const { version, license, author } = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
        const licenceFile = (await readdir(folder)).find((file) => /^(licen[cs]e|copying|notice)/i.test(file));
        const target = join(directory, 'thirdPartyLicenses', 'npm', `${name.replace('/', '__')}.txt`);
        await mkdir(dirname(target), { recursive: true });
        if (licenceFile) await cp(join(folder, licenceFile), target);
        // A package published without its licence's text: the licence its package.json declares, and its author, said in its place.
        else if (license) await writeFile(target, `${name} ${version}\nLicence: ${license} (as its package.json declares; the package carries no licence text)\nAuthor: ${typeof author === 'string' ? author : author?.name ?? 'not given'}\n`);
        else throw new Error(`${name} declares no licence: it cannot be carried.`);
        lines.push(`- ${name} ${version} (${license ?? 'see its licence'}): thirdPartyLicenses/npm/${name.replace('/', '__')}.txt`);
    }
    lines.push('\n## The engine (engine/)\n\nSee engine/ThirdPartyNotices.md and engine/thirdPartyLicenses/.\n');
    await writeFile(join(directory, 'ThirdPartyNotices.md'), lines.join('\n'));
}

// The examples' models and their list, without the guides and pictures the app shows beside them.
async function copyExamples(directory) {
    const source = join(root, 'examples');
    for (const file of await filesUnder(source)) {
        const name = relative(source, file);
        if (!name.endsWith('.kjt') && name !== 'manifest.json') continue;
        await mkdir(dirname(join(directory, 'examples', name)), { recursive: true });
        await cp(file, join(directory, 'examples', name));
    }
}

const tools = [
    ['new_model', 'Start a model, empty or from one of Konjugate\'s examples'],
    ['open_model', 'Open a Konjugate project from its folder, with what changed since'],
    ['describe_model', 'Describe the model\'s nodes, states, equations and parameters'],
    ['change_model', 'Change the model, checked by Konjugate\'s engine'],
    ['run_model', 'Simulate the model and summarise each state'],
    ['read_results', 'Read a run\'s values over time'],
    ['fit_model', 'Fit parameters to measured data'],
    ['save_model', 'Save the model as a Konjugate project'],
    ['open_in_app', 'Open the model in the Konjugate app']
];

function bundleManifest({ version, platform, license }) {
    return {
        manifest_version: '0.3',
        name: 'konjugate',
        display_name: 'Konjugate',
        version,
        description: 'Build, run and fit simulation models with Konjugate\'s engine, and open them in the Konjugate app.',
        long_description: 'Konjugate simulates systems that change over time: tanks, circuits, heat, populations, machines. Your agent builds the model from equations, Konjugate checks it, runs it and fits it to your data, and saves it as a project the Konjugate app opens. Models are kept in a folder of their own; programs, FMUs and password-protected projects are left to the app.',
        author: { name: 'Zenin Easa Panthakkalakath' },
        homepage: 'https://konjugate.com',
        repository: { type: 'git', url: 'https://github.com/zenineasa/Konjugate' },
        ...(license ? { license } : {}),
        server: {
            type: 'node',
            entry_point: 'src/mcpServer/main.mjs',
            mcp_config: { command: 'node', args: ['${__dirname}/src/mcpServer/main.mjs', '--workspace', '${user_config.workspace}'], env: {} }
        },
        user_config: {
            workspace: {
                type: 'directory', title: 'Konjugate\'s folder', required: false, default: '${HOME}/Konjugate agent',
                description: 'The one folder Konjugate reads and writes: the models the agent saves, and the data it fits them to.'
            }
        },
        tools: tools.map(([name, description]) => ({ name, description })),
        compatibility: { platforms: [platform], runtimes: { node: '>=20.0.0' } }
    };
}

export async function packageMcpServer({ engine = join(root, 'out', 'packageResources', 'engine'), out = join(root, 'out', 'mcpServer'), platform = process.platform, arch = process.arch } = {}) {
    if (!existsSync(join(engine, platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine'))) {
        throw new Error(`There is no engine in ${engine}: run make engine first, or give --engine.`);
    }
    const appPackage = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const { version, license } = appPackage;
    const name = platformPackageName(platform, arch);
    const directory = join(out, name);
    await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true });

    const packages = await bundleServer(directory);
    for (const entry of await readdir(engine)) if (engineParts(entry)) await cp(join(engine, entry), join(directory, 'engine', entry), { recursive: true });
    await mkdir(join(directory, 'schemas'), { recursive: true });
    await cp(join(root, 'schemas', 'assistantOperations.schema.json'), join(directory, 'schemas', 'assistantOperations.schema.json'));
    await copyExamples(directory);
    await writeNotices(directory, packages);
    await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(bundleManifest({ version, platform, license }), null, 4)}\n`);
    await writeFile(join(directory, 'package.json'), `${JSON.stringify({
        name, version, description: `Konjugate's MCP server and engine for ${platform}-${arch}: installed by konjugate-mcp.`,
        license, type: 'module', os: [platform], cpu: [arch], bin: { [name]: 'src/mcpServer/main.mjs' },
        engines: { node: '>=20' }, repository: appPackage.repository, homepage: appPackage.homepage
    }, null, 4)}\n`);
    await writeFile(join(directory, 'ReadMe.md'), `# ${name}\n\nKonjugate's MCP server and engine for ${platform}-${arch}. Install \`konjugate-mcp\`, which chooses this package on this platform: \`claude mcp add konjugate -- npx -y konjugate-mcp\`.\n`);

    // The .mcpb: the same folder, zipped, its executables' modes kept.
    const entries = {};
    for (const file of await filesUnder(directory)) {
        const mode = (await stat(file)).mode & 0o777;
        entries[relative(directory, file).split(sep).join('/')] = [await readFile(file), { os: 3, attrs: (0o100000 | mode) << 16 }];
    }
    const mcpb = join(out, `konjugate-${platform}-${arch}.mcpb`);
    await writeFile(mcpb, zipSync(entries, { level: 9 }));

    // konjugate-mcp: the command, which starts the server of the platform package installed beside it.
    const launcher = join(out, 'konjugate-mcp');
    await rm(launcher, { recursive: true, force: true });
    await mkdir(join(launcher, 'bin'), { recursive: true });
    const targets = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'win32-x64'];
    await writeFile(join(launcher, 'package.json'), `${JSON.stringify({
        name: 'konjugate-mcp', version, description: 'Konjugate as a tool for AI agents: build, run and fit simulation models with Konjugate\'s engine (an MCP server).',
        license, type: 'module', bin: { 'konjugate-mcp': 'bin/konjugateMcp.mjs' }, engines: { node: '>=20' },
        optionalDependencies: Object.fromEntries(targets.map((target) => [`konjugate-mcp-${target}`, version])),
        repository: appPackage.repository, homepage: appPackage.homepage
    }, null, 4)}\n`);
    await writeFile(join(launcher, 'bin', 'konjugateMcp.mjs'), `#!/usr/bin/env node
/* ${copyright} */
// Starts Konjugate's MCP server from the package for this platform, which npm installed as an optional dependency.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const name = \`konjugate-mcp-\${process.platform}-\${process.arch}\`;
let folder;
try {
    folder = dirname(createRequire(import.meta.url).resolve(\`\${name}/package.json\`));
} catch {
    process.stderr.write(\`Konjugate's MCP server has no package for \${process.platform}-\${process.arch} (\${name}). The Konjugate app carries one for every platform it runs on: Settings › AI agents.\\n\`);
    process.exit(1);
}
// The server starts itself when it is the script being run, so it is made that, then loaded.
const server = join(folder, 'src', 'mcpServer', 'main.mjs');
process.argv[1] = server;
await import(pathToFileURL(server).href);
`, { mode: 0o755 });
    await writeFile(join(launcher, 'ReadMe.md'), `# konjugate-mcp\n\nKonjugate as a tool for AI agents: your agent builds simulation models, runs them and fits them with Konjugate's engine, and opens them in the Konjugate app.\n\n\`\`\`\nclaude mcp add konjugate -- npx -y konjugate-mcp\n\`\`\`\n\nModels are kept in \`Konjugate agent\` in your home folder (\`--workspace <folder>\` for another).\n`);
    return { directory, mcpb, launcher, packages };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const made = await packageMcpServer({ engine: option('--engine', undefined), out: option('--out', undefined) });
    console.log(`${made.directory}\n${made.mcpb}\n${made.launcher}\nBundled npm packages: ${made.packages.join(', ') || 'none'}`);
}
