# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Overlay triplet for the web build (docs/proposals/webEdition.md), in place of vcpkg's own
# upstream `wasm32-emscripten` community triplet of the same name (.tools/vcpkg/triplets/community/
# wasm32-emscripten.cmake), which it copies except for the flags at the end. It is found first
# because the "web" preset names this folder in VCPKG_OVERLAY_TRIPLETS; see
# wasm32-emscripten-threads.cmake beside it for why an overlay rather than an edit in .tools/.

set(VCPKG_ENV_PASSTHROUGH_UNTRACKED EMSCRIPTEN_ROOT EMSDK PATH)

if(NOT DEFINED ENV{EMSCRIPTEN_ROOT})
   find_path(EMSCRIPTEN_ROOT "emcc")
else()
   set(EMSCRIPTEN_ROOT "$ENV{EMSCRIPTEN_ROOT}")
endif()

if(NOT EMSCRIPTEN_ROOT)
   if(NOT DEFINED ENV{EMSDK})
      message(FATAL_ERROR "The emcc compiler not found in PATH")
   endif()
   set(EMSCRIPTEN_ROOT "$ENV{EMSDK}/upstream/emscripten")
endif()

if(NOT EXISTS "${EMSCRIPTEN_ROOT}/cmake/Modules/Platform/Emscripten.cmake")
   message(FATAL_ERROR "Emscripten.cmake toolchain file not found")
endif()

set(VCPKG_TARGET_ARCHITECTURE wasm32)
set(VCPKG_CRT_LINKAGE dynamic)
set(VCPKG_LIBRARY_LINKAGE static)
set(VCPKG_CMAKE_SYSTEM_NAME Emscripten)
set(VCPKG_CHAINLOAD_TOOLCHAIN_FILE "${VCPKG_ROOT_DIR}/scripts/toolchains/emscripten.cmake")

# The only difference from the upstream triplet: every dependency gets -fwasm-exceptions, so that
# its setjmp/longjmp (METIS's GKlib) are wasm's own as the engine's are (engine/CMakeLists.txt);
# wasm-ld refuses to link the two kinds together.
set(VCPKG_C_FLAGS "-fwasm-exceptions")
set(VCPKG_CXX_FLAGS "-fwasm-exceptions")
set(VCPKG_LINKER_FLAGS "-fwasm-exceptions")
