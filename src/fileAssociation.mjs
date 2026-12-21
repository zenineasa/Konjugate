/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { fileURLToPath } from 'node:url';
import { parseAppLink } from './exampleLink.mjs';
import { openedFileKind } from './fileTypes.mjs';

// Finds a path Konjugate opens from outside in an argv array (an OS double-click, a relaunch's second-instance argv,
// or the initial launch's process.argv): a .kjt project, or an .ssp or .fmu file (src/fileTypes.mjs) -- skips anything that
// looks like a flag so CLI switches like --interaction-test are never mistaken for a file path.
// A Linux desktop entry passes its argument as %u (so it can take konjugate:// links too), and a file manager may then hand over a
// file:// URL instead of a path: that is turned back into the path.
export function parseOpenedPathFromArgv(argv) {
    const found = argv.find((arg) => !arg.startsWith('-') && !/^konjugate:/i.test(arg) && openedFileKind(arg) !== null) ?? null;
    if (found && /^file:\/\//i.test(found)) {
        try { return fileURLToPath(found); } catch { return null; }
    }
    return found;
}

// A konjugate:// link in an argv array (Windows and Linux hand the app its link this way, at launch and in a second instance), parsed
// (src/exampleLink.mjs parseAppLink), or null when there is none.
export function parseOpenLinkFromArgv(argv) {
    const found = argv.find((arg) => /^konjugate:/i.test(arg));
    return found ? parseAppLink(found) : null;
}
