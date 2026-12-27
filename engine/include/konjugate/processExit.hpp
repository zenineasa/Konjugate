/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Ends the process at once, as std::_Exit does: the engine leaves this way on purpose (see main.cpp, before its first exit, for why), so
// no exit handler runs. In a coverage build (the "coverage" preset of CMakePresets.json, which defines KONJUGATE_COVERAGE) the one
// handler that matters, Clang's writing of the counts, is done first, or every run that ends here would read as not run. A child process
// that fails to start its program (after fork, before exec) leaves with ::_exit instead, writing nothing: its counts are its parent's.

#include <atomic>
#include <cstdlib>

#ifdef KONJUGATE_COVERAGE
extern "C" int __llvm_profile_write_file(void);
#endif

namespace konjugate {

// Set by the engine once it has started a program of its own (childProcess.cpp's endChildProcessGroups), so that leaving ends those
// programs too; left empty in a program's worker, which starts none.
inline std::atomic<void (*)() noexcept> childProcessGroupsEnder{nullptr};

[[noreturn]] inline void exitImmediately(int code) {
    if (const auto ender = childProcessGroupsEnder.load()) ender();
#ifdef KONJUGATE_COVERAGE
    __llvm_profile_write_file();
#endif
    std::_Exit(code);
}

}  // namespace konjugate
