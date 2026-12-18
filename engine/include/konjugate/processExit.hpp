/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Ends the process at once, as std::_Exit does: the engine leaves this way on purpose (see main.cpp, before its first exit, for why), so
// no exit handler runs. In a coverage build (the "coverage" preset of CMakePresets.json, which defines KONJUGATE_COVERAGE) the one
// handler that matters, Clang's writing of the counts, is done first, or every run that ends here would read as not run. A child process
// that fails to start its program (after fork, before exec) leaves with ::_exit instead, writing nothing: its counts are its parent's.

#include <cstdlib>

#ifdef KONJUGATE_COVERAGE
extern "C" int __llvm_profile_write_file(void);
#endif

namespace konjugate {

[[noreturn]] inline void exitImmediately(int code) {
#ifdef KONJUGATE_COVERAGE
    __llvm_profile_write_file();
#endif
    std::_Exit(code);
}

}  // namespace konjugate
