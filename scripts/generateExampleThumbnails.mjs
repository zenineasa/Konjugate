/* Copyright © 2026 Zenin Easa Panthakkalakath */

import electronPath from 'electron';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureMacSoftwareWebgl } from './macSoftwareWebgl.mjs';

const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;

const userDataDirectory = await mkdtemp(join(tmpdir(), 'konjugate-thumbnails-'));
environment.KONJUGATE_INTERACTION_USER_DATA = userDataDirectory;
ensureMacSoftwareWebgl(electronPath);
const child = spawn(electronPath, ['.', '--generate-example-thumbnails', '--disable-gpu', '--enable-unsafe-swiftshader'], {
    cwd: process.cwd(),
    env: environment,
    stdio: 'inherit'
});

child.once('error', (error) => {
    console.error(error);
    process.exitCode = 1;
});
child.once('exit', (code, signal) => {
    rm(userDataDirectory, { recursive: true, force: true }).finally(() => {
        process.exitCode = code ?? (signal ? 1 : 0);
    });
});
