// Copyright © 2026 Zenin Easa Panthakkalakath

// Runs the command-line tests (tests/cliMode.e2e.mjs) against the packaged app instead of `electron .`: its own executable started
// with --cli, as a person, a script or an agent's client starts it (`konjugate --cli mcp` among it, docs/engineCli.md). Catches what
// only the package can get wrong: the schema and examples read from app.asar, the engine in its resources, and on Windows a client's
// pipes reaching Konjugate.exe, which is built for windows, not the console. The test's own comparisons still use the development
// engine (out/engine), which the package is built with. Requires a package built for the host platform, as
// scripts/testPackagedEngine.mjs does: `make verifyPackagedCli` builds one first.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { rootDirectory, run } from './developmentEnvironment.mjs';
import { packagedAppExecutable, packagedEngineExecutable } from './packagedPaths.mjs';

const executable = packagedAppExecutable(rootDirectory);
if (!existsSync(executable)) {
    throw new Error(`No packaged app found at ${executable}. Run "make packageApp" (or the platform-specific package target) first.`);
}

const environment = { ...process.env, KONJUGATE_CLI_APP: executable };
// The packaged app finds its own engine; a development override would test that engine instead.
delete environment.KONJUGATE_ENGINE_PATH;
await run(process.execPath, ['--test', join(rootDirectory, 'tests', 'cliMode.e2e.mjs')], { cwd: rootDirectory, env: environment });

// The serial port's native module (serialport, for Modbus on a serial line, docs/proposals/bacnetAndModbus.md stage 4), loaded inside the
// package as the app loads it: from app.asar, its binary unpacked beside it, the prebuild for this platform kept by the packager. The
// packaged executable runs as Node for this (ELECTRON_RUN_AS_NODE), and lists the computer's serial ports, which needs the binary.
const resources = dirname(dirname(packagedEngineExecutable(rootDirectory)));
const app = existsSync(join(resources, 'app.asar')) ? join(resources, 'app.asar') : join(resources, 'app');
const probe = `const { SerialPort } = require(${JSON.stringify(join(app, 'node_modules', 'serialport'))}); SerialPort.list().then((ports) => console.log('The packaged serial port module loads: ' + ports.length + ' serial ports here.')).catch((error) => { console.error(error.stack); process.exit(1); });`;
await run(executable, ['-e', probe], { cwd: rootDirectory, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });

