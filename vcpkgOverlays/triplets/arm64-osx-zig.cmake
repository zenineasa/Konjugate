# Konjugate's vcpkg dependencies built by Zig for macOS arm64 (engine/cmake/zig/zigToolchain.cmake, docs/proposals/zigEngine.md).
set(VCPKG_TARGET_ARCHITECTURE arm64)
set(VCPKG_CRT_LINKAGE dynamic)
set(VCPKG_LIBRARY_LINKAGE static)
set(VCPKG_CMAKE_SYSTEM_NAME Darwin)
set(VCPKG_CHAINLOAD_TOOLCHAIN_FILE "${CMAKE_CURRENT_LIST_DIR}/../../engine/cmake/zig/zigToolchain.cmake")
set(VCPKG_ENV_PASSTHROUGH KONJUGATE_ZIG KONJUGATE_ZIG_TARGET KONJUGATE_ZIG_SDK)
set(VCPKG_BUILD_TYPE release)
