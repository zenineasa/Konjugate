# Copyright © 2026 Zenin Easa Panthakkalakath

# The engine and its vcpkg dependencies built by Konjugate's own compiler, Zig (docs/proposals/zigEngine.md), the compiler that builds
# people's programs and FMUs, so the engine and what it builds share one compiler and one way of rounding on every platform. On macOS
# the C++ library is the system's and Apple's linker links (zig-c++ says why). Chain-loaded by vcpkg (VCPKG_CHAINLOAD_TOOLCHAIN_FILE,
# from the zig triplets in vcpkgOverlays/triplets and the zig preset); KONJUGATE_ZIG names the zig executable and KONJUGATE_ZIG_TARGET
# the target, read by the wrappers beside this file.

# vcpkg keys a built package to this file's text, not to the wrappers': change this line whenever a wrapper changes what it builds, so
# packages built by the old wrappers are built again.
set(KONJUGATE_ZIG_WRAPPERS_REVISION 5) # 4: on macOS, the system libc++ and Apple's linker (zig-c++); no implicit UBSan. 5: PIE on Linux

if(NOT DEFINED ENV{KONJUGATE_ZIG} OR NOT DEFINED ENV{KONJUGATE_ZIG_TARGET})
    message(FATAL_ERROR "The Zig build needs KONJUGATE_ZIG (the zig executable) and KONJUGATE_ZIG_TARGET (its target) in the environment.")
endif()

if(CMAKE_HOST_WIN32)
    set(_konjugateZigSuffix ".cmd")
else()
    set(_konjugateZigSuffix "")
endif()
set(CMAKE_C_COMPILER "${CMAKE_CURRENT_LIST_DIR}/zig-cc${_konjugateZigSuffix}")
set(CMAKE_CXX_COMPILER "${CMAKE_CURRENT_LIST_DIR}/zig-c++${_konjugateZigSuffix}")
set(CMAKE_AR "${CMAKE_CURRENT_LIST_DIR}/zig-ar${_konjugateZigSuffix}" CACHE FILEPATH "Zig's archiver" FORCE)
set(CMAKE_RANLIB "${CMAKE_CURRENT_LIST_DIR}/zig-ranlib${_konjugateZigSuffix}" CACHE FILEPATH "Zig's ranlib" FORCE)

set(_konjugateZigTarget "$ENV{KONJUGATE_ZIG_TARGET}")
if(_konjugateZigTarget MATCHES "macos")
    set(CMAKE_SYSTEM_NAME Darwin)
    # The SDK (for Apple's frameworks) is given by the wrappers, so builds that are not CMake's get it too; none here, and no -arch: the
    # target says it.
    set(CMAKE_OSX_SYSROOT "" CACHE PATH "" FORCE)
    set(CMAKE_OSX_ARCHITECTURES "" CACHE STRING "" FORCE)
elseif(_konjugateZigTarget MATCHES "windows")
    set(CMAKE_SYSTEM_NAME Windows)
elseif(_konjugateZigTarget MATCHES "linux")
    set(CMAKE_SYSTEM_NAME Linux)
    # Zig links an optimised build with --gc-sections, where GCC's toolchain keeps every section, and LLD then drops the section
    # behind protobuf's __start_/__stop_linkarr_upb_AllExts, which its plugins need: kept, as GCC kept it.
    foreach(_konjugateLinkKind EXE SHARED MODULE)
        set(CMAKE_${_konjugateLinkKind}_LINKER_FLAGS_INIT "-Wl,--no-gc-sections")
    endforeach()
    # A position-independent executable, as Ubuntu's GCC makes by default, so the system loads the engine at a random address: Zig
    # links a non-PIE executable for glibc unless told. Every dependency is compiled -fPIE to be linked into it; CMake still compiles a
    # shared library -fPIC, its flag coming after these.
    set(CMAKE_C_FLAGS_INIT "-fPIE")
    set(CMAKE_CXX_FLAGS_INIT "-fPIE")
    string(APPEND CMAKE_EXE_LINKER_FLAGS_INIT " -pie")
endif()
if(_konjugateZigTarget MATCHES "^aarch64")
    set(CMAKE_SYSTEM_PROCESSOR aarch64)
else()
    set(CMAKE_SYSTEM_PROCESSOR x86_64)
endif()
