/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// `konjugate cat <project.kjt>` (docs/proposals/engineCommandLine.md, stage 4; docs/proposals/largerProjects.md, recommendation 18): a
// project printed as canonical JSON lines for Git's textconv, what the app's `--cli cat` printed (src/projectCat.mjs until this stage), byte
// for byte:
//   - one line per top-level field, the known ones first in their order, then the others by name;
//   - one order line per known entity list that has any entity, its ids in the file's order;
//   - one line per entity, in a deterministic order by id (numbers, then strings, then the rest), with every object's keys sorted.
// An encrypted project is never decrypted, with or without KONJUGATE_PASSWORD: its readable header alone is printed. A file that is not a
// project, or is damaged, prints one line saying why, on standard output and on standard error, and exits 0, so `git diff` still shows
// something; a file that cannot be read at all is refused (INPUT_NOT_FOUND, exit 3).

namespace konjugate {

// Never returns: exits 0 (printed, or a file that is not a readable project said as such), 3 (the file cannot be read), 5 (standard output
// cannot be written) or 64 (usage).
[[noreturn]] void catCommand(int argc, char** argv);

}
