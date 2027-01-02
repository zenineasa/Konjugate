# Copyright © 2026-2027 Zenin Easa Panthakkalakath

cmake_minimum_required(VERSION 3.20)

if(APPLE AND NOT CMAKE_OSX_DEPLOYMENT_TARGET)
    set(CMAKE_OSX_DEPLOYMENT_TARGET "15.0" CACHE STRING "Minimum macOS deployment target: 15, the oldest Konjugate supports" FORCE)
endif()

project(konjugateEngine VERSION 0.2.0 LANGUAGES CXX)

if(NOT CMAKE_CONFIGURATION_TYPES AND NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE RelWithDebInfo CACHE STRING "Build type" FORCE)
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Multiply-add contraction, said outright so the engine rounds as the programs and FMUs it builds do (cppToolchain.cpp, fpContractFlag,
# which follows this): within one source expression on macOS (AppleClang's own default), never elsewhere. GCC's C++ default (fast)
# fuses across statements from -O2, which made an FMU differ from the engine in the last bit on aarch64 Linux; and GCC before 14
# treats "on" as "off", so the Linux engine (GCC 11.4 on the release's runners) has never fused: "off" keeps it so when GCC changes.
# No effect on x86-64 without FMA. MSVC does not take the flag; its /fp:precise generates no contractions since Visual Studio 2022.
if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
    if(APPLE)
        add_compile_options(-ffp-contract=on)
    else()
        add_compile_options(-ffp-contract=off)
    endif()
endif()

find_package(ZLIB REQUIRED)
find_package(OpenSSL REQUIRED)
find_package(Protobuf REQUIRED)
find_package(Threads REQUIRED)
find_package(Eigen3 CONFIG REQUIRED)
find_package(NLopt CONFIG REQUIRED)
# zstd unpacks Konjugate's toolchain archives (src/toolchains.cpp, docs/proposals/engineCommandLine.md, stage 3); the web edition has none.
if(NOT EMSCRIPTEN)
    find_package(zstd CONFIG REQUIRED)
endif()
find_path(BOOST_INCLUDE_DIR boost/property_tree/json_parser.hpp REQUIRED)

protobuf_generate_cpp(PROTOCOL_SOURCES PROTOCOL_HEADERS "${CMAKE_CURRENT_SOURCE_DIR}/../protocol/engineProtocol.proto")
protobuf_generate_cpp(PROVIDER_PROTOCOL_SOURCES PROVIDER_PROTOCOL_HEADERS "${CMAKE_CURRENT_SOURCE_DIR}/../protocol/relationshipProvider.proto")

option(KONJUGATE_ENABLE_METIS "Enable METIS graph partitioning when the library is available" ON)
option(KONJUGATE_REQUIRE_METIS "Fail configuration when METIS is unavailable" OFF)
# Only meaningful under the "web-threads" CMake preset (docs/proposals/webEdition.md, phase 6) --
# adds -pthread so the threadPool/partitioned execution backends' real std::threads work under
# Emscripten. Deliberately a separate preset/output from the default "web" build rather than a
# flag flip on it: every wasm32 vcpkg dependency needs rebuilding under a pthread-compatible
# triplet (see vcpkgOverlays/triplets/wasm32-emscripten-threads.cmake), and COOP/COEP response
# headers (required for SharedArrayBuffer) aren't something every host can serve.
option(KONJUGATE_WEB_THREADS "Build with Emscripten pthread support (web-threads preset only)" OFF)
if(KONJUGATE_REQUIRE_METIS AND NOT KONJUGATE_ENABLE_METIS)
    message(FATAL_ERROR "KONJUGATE_REQUIRE_METIS cannot be enabled when KONJUGATE_ENABLE_METIS is disabled")
endif()
# KONJUGATE_VCPKG_METIS: on macOS too, vcpkg's METIS, built for the engine's own target (docs/proposals/zigEngine.md), linked statically
# as on Linux and Windows, instead of the build computer's Homebrew dylib, which is built for that computer's macOS (26.0 on the release
# runner in v2.3.5) and so refuses to load on an older one.
option(KONJUGATE_VCPKG_METIS "Use vcpkg's METIS on macOS too, instead of Homebrew's" OFF)
if(KONJUGATE_ENABLE_METIS)
    if(APPLE AND NOT KONJUGATE_VCPKG_METIS)
        # Prefer a system/Homebrew METIS on macOS: it is the long-verified configuration here
        # (see the dylib rpath-fixup below), whereas vcpkg's statically-linked metis+GKlib port
        # is only exercised on Windows/Linux, where there is no equivalent system package.
        find_path(METIS_INCLUDE_DIR metis.h PATHS /usr/local/include /opt/homebrew/include NO_DEFAULT_PATH)
        find_library(METIS_LIBRARY NAMES metis PATHS /usr/local/lib /opt/homebrew/lib NO_DEFAULT_PATH)
    endif()
    if(NOT METIS_INCLUDE_DIR OR NOT METIS_LIBRARY)
        find_path(METIS_INCLUDE_DIR metis.h)
        find_library(METIS_LIBRARY NAMES metis)
        find_library(GKLIB_LIBRARY NAMES GKlib gklib)
    endif()
endif()

if(METIS_INCLUDE_DIR AND METIS_LIBRARY)
    set(KONJUGATE_HAS_METIS 1)
    message(STATUS "METIS partitioning enabled: ${METIS_LIBRARY}")
    if(APPLE AND NOT KONJUGATE_VCPKG_METIS AND NOT METIS_LIBRARY MATCHES "\\.dylib$")
        message(FATAL_ERROR "METIS resolved to a static library (${METIS_LIBRARY}) on macOS instead of a "
            "Homebrew dylib. This exact combination previously corrupted the live simulation event stream at "
            "runtime (surfacing as 'The engine protocol frame is too large' on the Electron side) rather than "
            "failing at build time, so it is rejected here instead. Run 'brew install metis' so this build uses "
            "the verified dylib path, or delete METIS_INCLUDE_DIR/METIS_LIBRARY/GKLIB_LIBRARY from the CMake "
            "cache if you intentionally need to test the vcpkg static path on this platform.")
    endif()
else()
    set(KONJUGATE_HAS_METIS 0)
    if(KONJUGATE_REQUIRE_METIS)
        message(FATAL_ERROR "METIS is required by this build. Use the development-no-metis preset to test the fallback path.")
    endif()
    message(STATUS "METIS was not found; the built-in greedy partitioner remains available")
endif()

set(KONJUGATE_METIS_LINK_LIBRARY ${METIS_LIBRARY})
if(KONJUGATE_HAS_METIS AND APPLE AND METIS_LIBRARY MATCHES "\\.dylib$")
    file(REAL_PATH "${METIS_LIBRARY}" METIS_REAL_LIBRARY)
    set(METIS_BUNDLED_LIBRARY "${CMAKE_BINARY_DIR}/libmetis.dylib")
    set(METIS_PREPARED_LIBRARY "${CMAKE_BINARY_DIR}/libmetis.prepared.dylib")
    configure_file("${METIS_REAL_LIBRARY}" "${METIS_PREPARED_LIBRARY}" COPYONLY)
    file(CHMOD "${METIS_PREPARED_LIBRARY}" PERMISSIONS OWNER_READ OWNER_WRITE OWNER_EXECUTE GROUP_READ GROUP_EXECUTE WORLD_READ WORLD_EXECUTE)
    execute_process(
        COMMAND install_name_tool -id "@loader_path/libmetis.dylib" "${METIS_PREPARED_LIBRARY}"
        RESULT_VARIABLE METIS_INSTALL_NAME_RESULT
    )
    if(NOT METIS_INSTALL_NAME_RESULT EQUAL 0)
        message(FATAL_ERROR "Could not prepare the METIS runtime library for application packaging")
    endif()
    execute_process(
        COMMAND codesign --force --sign - "${METIS_PREPARED_LIBRARY}"
        RESULT_VARIABLE METIS_CODESIGN_RESULT
    )
    if(NOT METIS_CODESIGN_RESULT EQUAL 0)
        message(FATAL_ERROR "Could not re-sign the METIS runtime library after install_name_tool modification")
    endif()
    execute_process(COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${METIS_PREPARED_LIBRARY}" "${METIS_BUNDLED_LIBRARY}")
    file(REMOVE "${METIS_PREPARED_LIBRARY}")
    set(KONJUGATE_METIS_LINK_LIBRARY "${METIS_BUNDLED_LIBRARY}")
endif()
if(GKLIB_LIBRARY)
    list(APPEND KONJUGATE_METIS_LINK_LIBRARY ${GKLIB_LIBRARY})
endif()


# Every dependency documented here (boost-property-tree, eigen3, nlopt, openssl, protobuf, zlib,
# zstd off the web, and their transitive deps) is a core, always-present dependency, not a METIS-conditional one --
# this used to be gated behind KONJUGATE_HAS_METIS back when METIS was the only documented
# dependency, which silently dropped ThirdPartyNotices.md entirely from a --no-metis build.
file(MAKE_DIRECTORY "${CMAKE_BINARY_DIR}/thirdPartyLicenses")
configure_file(
    "${CMAKE_CURRENT_SOURCE_DIR}/../ThirdPartyNotices.md"
    "${CMAKE_BINARY_DIR}/ThirdPartyNotices.md"
    COPYONLY
)
foreach(licenseFile apache2.txt metis.txt gklib.txt boostSoftwareLicense1.0.txt nlopt.txt protobuf.txt utf8Range.txt zlib.txt zstd.txt)
    configure_file(
        "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/${licenseFile}"
        "${CMAKE_BINARY_DIR}/thirdPartyLicenses/${licenseFile}"
        COPYONLY
    )
endforeach()

# Every engine source but main() is compiled once, here, and linked by konjugateEngine and the tests alike: the tests used to list
# and recompile the sources they need, up to eleven times each. A static library's objects are the same code the executable's own
# were, built with the same flags (no link-time optimisation either way).
add_library(konjugateCore STATIC
    ${PROTOCOL_SOURCES}
    ${PROTOCOL_HEADERS}
    ${PROVIDER_PROTOCOL_SOURCES}
    ${PROVIDER_PROTOCOL_HEADERS}
    src/dependencyGraph.cpp
    src/executionBackend.cpp
    src/executionPlan.cpp
    src/fittedParts.cpp
    src/tableFit.cpp
    src/wholeModelIntegration.cpp
    src/eventLocation.cpp
    src/jacobianAssembly.cpp
    src/instantSystem.cpp
    src/conditionPlan.cpp
    src/indexReduction.cpp
    src/causalInference.cpp
    src/causalInferenceReport.cpp
    src/batchRuns.cpp
    src/commandLine.cpp
    src/documentPreparation.cpp
    src/finiteDifferenceGradient.cpp
    src/jsonText.cpp
    src/modelValidator.cpp
    src/relationshipArrays.cpp
    src/nloptBackend.cpp
    src/levenbergMarquardt.cpp
    src/fittingObjective.cpp
    src/runMeasure.cpp
    src/childProcess.cpp
    src/parameterFitting.cpp
    src/parameterFittingReport.cpp
    src/partitionPlan.cpp
    src/partitionRuntime.cpp
    src/projectContainer.cpp
    src/projectCat.cpp
    src/pluginResolution.cpp
    src/runFolders.cpp
    src/samplingDesign.cpp
    src/toolchains.cpp
    src/cppToolchain.cpp
    src/fmuResolution.cpp
    src/programUnits.cpp
    src/providerRuntime.cpp
    src/runFailureCodes.cpp
    src/duringRunStabilityMonitor.cpp
    src/resultWriter.cpp
    src/sensitivities.cpp
    src/simulationRunner.cpp
    src/stabilityAnalysis.cpp
    src/taskExecutor.cpp
    src/validationReport.cpp
)
target_include_directories(konjugateCore PUBLIC include ${BOOST_INCLUDE_DIR} "${CMAKE_CURRENT_BINARY_DIR}")
target_link_libraries(konjugateCore PUBLIC ZLIB::ZLIB OpenSSL::Crypto protobuf::libprotobuf Threads::Threads Eigen3::Eigen NLopt::nlopt ${CMAKE_DL_LIBS})
target_compile_definitions(konjugateCore PRIVATE KONJUGATE_HAS_METIS=${KONJUGATE_HAS_METIS})
if(NOT EMSCRIPTEN)
    target_link_libraries(konjugateCore PUBLIC $<IF:$<TARGET_EXISTS:zstd::libzstd_shared>,zstd::libzstd_shared,zstd::libzstd_static>)
    # FMI is compiled out of the web edition (docs/proposals/engineCommandLine.md, stage 5): reading FMU archives and model descriptions, and
    # loading an FMU's binary, are the desktop engine's only.
    target_sources(konjugateCore PRIVATE src/fmiImport.cpp src/xmlDocument.cpp src/zipReader.cpp)
endif()
# The Konjugate release the engine belongs to, which a project its command line writes names as saved with (src/commandLine.cpp): the
# app's version in package.json, read again whenever that file changes.
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/../package.json" KONJUGATE_PACKAGE_JSON)
string(JSON KONJUGATE_RELEASE_VERSION ERROR_VARIABLE KONJUGATE_PACKAGE_JSON_ERROR GET "${KONJUGATE_PACKAGE_JSON}" version)
if(KONJUGATE_PACKAGE_JSON_ERROR OR NOT KONJUGATE_RELEASE_VERSION)
    message(FATAL_ERROR "package.json names no version for the engine (${KONJUGATE_PACKAGE_JSON_ERROR})")
endif()
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/../package.json")
set_source_files_properties(src/commandLine.cpp src/toolchains.cpp src/pluginResolution.cpp PROPERTIES COMPILE_DEFINITIONS "KONJUGATE_VERSION=\"${KONJUGATE_RELEASE_VERSION}\"")
# METIS is linked only by the targets that use partitionPlan.cpp (here and executionPlanTests, parameterFittingTests), not every test.
if(KONJUGATE_HAS_METIS)
    target_include_directories(konjugateCore PRIVATE ${METIS_INCLUDE_DIR})
endif()

add_executable(konjugateEngine
    src/main.cpp
    src/wasmPosixStubs.cpp
)
set_target_properties(konjugateEngine PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
    RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}"
    RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}"
    RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}"
    INSTALL_RPATH "$<IF:$<PLATFORM_ID:Darwin>,@loader_path,$ORIGIN>"
)
target_link_libraries(konjugateEngine PRIVATE konjugateCore)
if(WIN32)
    # UTF-8 as the engine's code page (the manifest says why). MSVC's linker merges a .manifest source into the manifest it writes;
    # any other linker would leave it out without a word (Zig's did: the engine then ran in the computer's code page and could not
    # open a project in a folder named outside it), so there the manifest goes in as a resource, which zig c++ compiles from the .rc.
    if(MSVC)
        target_sources(konjugateEngine PRIVATE konjugateEngine.manifest)
    else()
        target_link_options(konjugateEngine PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/konjugateEngine.rc")
        set_property(TARGET konjugateEngine APPEND PROPERTY LINK_DEPENDS
            "${CMAKE_CURRENT_SOURCE_DIR}/konjugateEngine.rc" "${CMAKE_CURRENT_SOURCE_DIR}/konjugateEngine.manifest")
    endif()
endif()
target_compile_definitions(konjugateEngine PRIVATE KONJUGATE_HAS_METIS=${KONJUGATE_HAS_METIS})
if(KONJUGATE_HAS_METIS)
    target_include_directories(konjugateEngine PRIVATE ${METIS_INCLUDE_DIR})
    target_link_libraries(konjugateEngine PRIVATE ${KONJUGATE_METIS_LINK_LIBRARY})
endif()

add_library(konjugateProviderWorker STATIC
    src/providerWorker.cpp
)
target_include_directories(konjugateProviderWorker PUBLIC include)

# Compile-check only, same purpose as konjugateProviderWorker above: buildCppProvider() compiles
# and links this against a user's inline source at run time, outside of CMake entirely, but
# building it here as part of the ordinary CMake build catches a broken shim early.
add_library(konjugateProviderInProcessShim STATIC
    src/providerInProcessShim.cpp
)
target_include_directories(konjugateProviderInProcessShim PUBLIC include)

# Node-shaped counterpart to konjugateProviderInProcessShim above, same compile-check purpose:
# buildCppProvider() compiles and links this against a user's inline computational-node-provider
# source at run time, outside of CMake entirely.
add_library(konjugateProviderInProcessNodeShim STATIC
    src/providerInProcessNodeShim.cpp
)
target_include_directories(konjugateProviderInProcessNodeShim PUBLIC include)

# The version 2 program SDK's glue (konjugate/sdk/v2/program.hpp), same compile-check purpose: buildCppProvider() compiles and links
# it against a version 2 program's source at run time. It defines no createProgram(), which each program does.
add_library(konjugateProviderInProcessProgramShim STATIC
    src/providerInProcessProgramShim.cpp
)
target_include_directories(konjugateProviderInProcessProgramShim PUBLIC include)

install(TARGETS konjugateEngine RUNTIME DESTINATION .)
# The C++/Python provider SDKs are source, not build output, but a packaged app still needs
# them on disk: buildCppProvider() compiles inline C++ providers against the public header and
# links them against providerWorker.cpp (or, for ProviderExecutionMode::inProcess,
# providerInProcessShim.cpp) at run time, and Python providers need the konjugate package on
# PYTHONPATH. See cppProviderSdkPath()/pythonProviderSdkPath() in engineAdapter.mjs, which
# expect exactly this layout under the packaged resources directory.
install(DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/include/konjugate" DESTINATION include)
# fmi2/ and fmi3/ (the vendored FMI headers) and fmiGlue.cpp/fmi3Glue.cpp are this same convention's
# FMU-export sibling: buildSharedLibrary (main.cpp) compiles a generated model's source against
# include/konjugate/simulationModel.hpp and links it against src/fmiGlue.cpp (FMI 2.0) or
# src/fmi3Glue.cpp (FMI 3.0), exactly how
# buildCppProvider() already compiles/links relationship providers against this same include dir. A Model Exchange export
# (docs/proposals/modelExchange.md, Export) compiles against include/konjugate/modelExchangeModel.hpp and links against
# src/fmi2ModelExchangeGlue.cpp or src/fmi3ModelExchangeGlue.cpp.
install(DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/include/fmi2" DESTINATION include)
install(DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/include/fmi3" DESTINATION include)
# The FMI standard's full headers, which buildFmuSources compiles an FMU's own sources against (docs/proposals/sourceFmuImport.md), and
# which fmiGlue.cpp and fmi3Glue.cpp are written on (docs/proposals/oneCompilerEveryPlatform.md, recommendation 14).
install(DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/include/fmiStandard" DESTINATION include)
install(FILES
    "${CMAKE_CURRENT_SOURCE_DIR}/src/providerWorker.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/providerInProcessShim.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/providerInProcessNodeShim.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/providerInProcessProgramShim.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/fmiGlue.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/fmi3Glue.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/fmi2ModelExchangeGlue.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/fmi3ModelExchangeGlue.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/objectiveProgramMain.cpp"
    DESTINATION src
)
install(DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/sdk/python/konjugate" DESTINATION sdk/python
    PATTERN "__pycache__" EXCLUDE
)
if(KONJUGATE_HAS_METIS AND APPLE AND METIS_BUNDLED_LIBRARY)
    install(FILES "${METIS_BUNDLED_LIBRARY}" DESTINATION .)
elseif(KONJUGATE_HAS_METIS AND UNIX AND METIS_LIBRARY MATCHES "\\.so(\\.[0-9.]+)?$")
    install(FILES "${METIS_LIBRARY}" DESTINATION .)
endif()
if(WIN32)
    install(DIRECTORY "${CMAKE_BINARY_DIR}/" DESTINATION . FILES_MATCHING PATTERN "*.dll")
endif()
install(FILES "${CMAKE_CURRENT_SOURCE_DIR}/../ThirdPartyNotices.md" DESTINATION .)
install(FILES
    "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/apache2.txt"
    "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/metis.txt"
    "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/gklib.txt"
    "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/boostSoftwareLicense1.0.txt"
    "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/nlopt.txt"
    "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/protobuf.txt"
    "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/utf8Range.txt"
    "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/zlib.txt"
    "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/zstd.txt"
    DESTINATION thirdPartyLicenses
)
# A Windows engine built by Zig carries parts of the mingw-w64 runtime (ThirdPartyNotices.md), whose notice goes with it: in the app and in
# the engine's own archive (scripts/packEngineArchive.mjs).
if(WIN32)
    install(FILES "${CMAKE_CURRENT_SOURCE_DIR}/../thirdPartyLicenses/mingwW64.txt" DESTINATION thirdPartyLicenses)
endif()

include(CTest)
if(BUILD_TESTING)
    find_package(Python3 COMPONENTS Interpreter)
    add_executable(executionPlanTests
        tests/executionPlanTests.cpp
    )
    set_target_properties(executionPlanTests PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}"
    )
    target_include_directories(executionPlanTests PRIVATE include ${BOOST_INCLUDE_DIR})
    target_link_libraries(executionPlanTests PRIVATE konjugateCore)
    target_compile_definitions(executionPlanTests PRIVATE KONJUGATE_HAS_METIS=${KONJUGATE_HAS_METIS})
    if(KONJUGATE_HAS_METIS)
        target_include_directories(executionPlanTests PRIVATE ${METIS_INCLUDE_DIR})
        target_link_libraries(executionPlanTests PRIVATE ${KONJUGATE_METIS_LINK_LIBRARY})
    endif()
    add_test(NAME executionPlanTests COMMAND executionPlanTests)

    add_executable(instantSystemTests
        tests/instantSystemTests.cpp
    )
    target_include_directories(instantSystemTests PRIVATE include ${BOOST_INCLUDE_DIR})
    target_link_libraries(instantSystemTests PRIVATE konjugateCore)
    add_test(NAME instantSystemTests COMMAND instantSystemTests)

    add_executable(relationshipProviderTests
        tests/relationshipProviderTests.cpp
    )
    target_include_directories(relationshipProviderTests PRIVATE include ${BOOST_INCLUDE_DIR} "${CMAKE_CURRENT_BINARY_DIR}")
    target_link_libraries(relationshipProviderTests PRIVATE konjugateCore)
    add_test(NAME relationshipProviderTests COMMAND relationshipProviderTests)
    # The test binary resolves provider sources/SDK paths (e.g. "../tests/...", cppSdkPath "..")
    # relative to engine/tests, and its Python-provider cases need the SDK on PYTHONPATH; ctest's
    # default working directory is the build directory, not the source tree, so both must be set
    # explicitly here (mirroring the pythonRelationshipProviderTest entry below).
    set_tests_properties(relationshipProviderTests PROPERTIES
        WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/tests"
        ENVIRONMENT "PYTHONPATH=${CMAKE_CURRENT_SOURCE_DIR}/sdk/python"
    )
    if(Python3_Interpreter_FOUND)
        add_test(
            NAME pythonRelationshipProviderTest
            COMMAND "${CMAKE_COMMAND}" -E env
                "PYTHONPATH=${CMAKE_CURRENT_SOURCE_DIR}/sdk/python"
                "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/tests/pythonRelationshipProviderTest.py"
        )
            add_test(
                NAME nodeProviderWorkerTest
                COMMAND "${CMAKE_COMMAND}" -E env
                "PYTHONPATH=${CMAKE_CURRENT_SOURCE_DIR}/sdk/python"
                "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/tests/nodeProviderWorkerTest.py"
            )
            add_test(
                NAME programSdkV2Test
                COMMAND "${CMAKE_COMMAND}" -E env
                "PYTHONPATH=${CMAKE_CURRENT_SOURCE_DIR}/sdk/python"
                "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/tests/programSdkV2Test.py"
            )
    endif()

    # Version 2 of the program SDK: the header-only C++ SDK and its harness, compiled with every warning on.
    add_executable(programSdkV2HarnessTests tests/programSdkV2HarnessTests.cpp)
    target_include_directories(programSdkV2HarnessTests PRIVATE include)
    target_compile_options(programSdkV2HarnessTests PRIVATE $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wall -Wextra -Wpedantic>)
    add_test(NAME programSdkV2HarnessTests COMMAND programSdkV2HarnessTests)

    add_executable(algebraicRelationshipTests
        tests/algebraicRelationshipTests.cpp
    )
    target_include_directories(algebraicRelationshipTests PRIVATE include ${BOOST_INCLUDE_DIR})
    target_link_libraries(algebraicRelationshipTests PRIVATE konjugateCore)
    add_test(NAME algebraicRelationshipTests COMMAND algebraicRelationshipTests)

    # The validator's hand-written text checks against the regular expressions they replace.
    add_executable(modelValidatorTests
        tests/modelValidatorTests.cpp
    )
    target_include_directories(modelValidatorTests PRIVATE include ${BOOST_INCLUDE_DIR})
    target_link_libraries(modelValidatorTests PRIVATE konjugateCore)
    add_test(NAME modelValidatorTests COMMAND modelValidatorTests)

    add_executable(verletIntegrationTests
        tests/verletIntegrationTests.cpp
    )
    target_include_directories(verletIntegrationTests PRIVATE include ${BOOST_INCLUDE_DIR})
    target_link_libraries(verletIntegrationTests PRIVATE konjugateCore)
    add_test(NAME verletIntegrationTests COMMAND verletIntegrationTests)

    add_executable(nodeProviderRuntimeTests
        tests/nodeProviderRuntimeTests.cpp
    )
    target_include_directories(nodeProviderRuntimeTests PRIVATE include ${BOOST_INCLUDE_DIR} "${CMAKE_CURRENT_BINARY_DIR}")
    target_link_libraries(nodeProviderRuntimeTests PRIVATE konjugateCore)
    add_test(NAME nodeProviderRuntimeTests COMMAND nodeProviderRuntimeTests)
    # Same resolution reasoning as relationshipProviderTests above: this test's Python provider
    # case resolves PYTHONPATH relative to engine/tests, not ctest's default working directory.
    set_tests_properties(nodeProviderRuntimeTests PROPERTIES
        WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/tests"
        ENVIRONMENT "PYTHONPATH=${CMAKE_CURRENT_SOURCE_DIR}/sdk/python"
    )

    # Focused unit coverage for assessNodeStability() (docs/proposals/numericalStabilityDiagnostics.md's
    # pre-run phase) -- only needs compileExecutionPlan()/evaluateContributionTasks() and its own
    # stabilityAnalysis.cpp, not the provider runtime relationshipProviderTests/nodeProviderRuntimeTests
    # need, since assessNodeStability() only ever runs against equation-only nodes.
    add_executable(stabilityAnalysisTests
        tests/stabilityAnalysisTests.cpp
    )
    set_target_properties(stabilityAnalysisTests PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}"
    )
    target_include_directories(stabilityAnalysisTests PRIVATE include ${BOOST_INCLUDE_DIR})
    target_link_libraries(stabilityAnalysisTests PRIVATE konjugateCore)
    add_test(NAME stabilityAnalysisTests COMMAND stabilityAnalysisTests)

    # Focused unit coverage for DuringRunStabilityMonitor (docs/proposals/numericalStabilityDiagnostics.md's
    # during-run phase) -- needs the same compileExecutionPlan()/assessNodeStability() dependencies
    # as stabilityAnalysisTests above, plus its own duringRunStabilityMonitor.cpp.
    add_executable(duringRunStabilityMonitorTests
        tests/duringRunStabilityMonitorTests.cpp
    )
    set_target_properties(duringRunStabilityMonitorTests PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}"
    )
    target_include_directories(duringRunStabilityMonitorTests PRIVATE include ${BOOST_INCLUDE_DIR})
    target_link_libraries(duringRunStabilityMonitorTests PRIVATE konjugateCore)
    add_test(NAME duringRunStabilityMonitorTests COMMAND duringRunStabilityMonitorTests)

    add_executable(fmiGlueTests
        tests/fmiGlueTests.cpp
        src/fmiGlue.cpp
    )
    set_target_properties(fmiGlueTests PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}"
    )
    target_include_directories(fmiGlueTests PRIVATE include)
    add_test(NAME fmiGlueTests COMMAND fmiGlueTests)

    add_executable(fmi3GlueTests
        tests/fmi3GlueTests.cpp
        src/fmi3Glue.cpp
    )
    set_target_properties(fmi3GlueTests PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}"
    )
    target_include_directories(fmi3GlueTests PRIVATE include)
    add_test(NAME fmi3GlueTests COMMAND fmi3GlueTests)

    add_executable(causalInferenceTests
        tests/causalInferenceTests.cpp
    )
    set_target_properties(causalInferenceTests PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}"
    )
    target_include_directories(causalInferenceTests PRIVATE include)
    target_link_libraries(causalInferenceTests PRIVATE konjugateCore)
    add_test(NAME causalInferenceTests COMMAND causalInferenceTests)

    # Round-trips writeInferenceReport()/writeValidationReport()/writeInspectionReport() through
    # real protobuf encode+decode -- these had no coverage of their own report-writing logic
    # before this target existed (writeFittingReport()'s equivalent lives in
    # parameterFittingTests.cpp instead). Only needs the report structs' header definitions, not
    # inferGraph()/validateModel()'s own implementations (causalInference.cpp/modelValidator.cpp),
    # since what's under test is serialization of a given struct, not how that struct gets built.
    add_executable(reportProtocolTests
        tests/reportProtocolTests.cpp
    )
    set_target_properties(reportProtocolTests PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}"
    )
    target_include_directories(reportProtocolTests PRIVATE include ${BOOST_INCLUDE_DIR} "${CMAKE_CURRENT_BINARY_DIR}")
    target_link_libraries(reportProtocolTests PRIVATE konjugateCore)
    add_test(NAME reportProtocolTests COMMAND reportProtocolTests)

    # Needs the full simulation stack (runSimulation() and everything it depends on), not just
    # parameterFitting.cpp itself -- the recovery tests below drive real simulations end to end.
    add_executable(parameterFittingTests
        tests/parameterFittingTests.cpp
    )
    set_target_properties(parameterFittingTests PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}"
        RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}"
    )
    target_include_directories(parameterFittingTests PRIVATE include ${BOOST_INCLUDE_DIR} "${CMAKE_CURRENT_BINARY_DIR}")
    target_link_libraries(parameterFittingTests PRIVATE konjugateCore)
    target_compile_definitions(parameterFittingTests PRIVATE KONJUGATE_HAS_METIS=${KONJUGATE_HAS_METIS}
        KONJUGATE_SOURCE_ROOT="${CMAKE_CURRENT_SOURCE_DIR}/..")
    if(KONJUGATE_HAS_METIS)
        target_include_directories(parameterFittingTests PRIVATE ${METIS_INCLUDE_DIR})
        target_link_libraries(parameterFittingTests PRIVATE ${KONJUGATE_METIS_LINK_LIBRARY})
    endif()
    add_test(NAME parameterFittingTests COMMAND parameterFittingTests)

    # A manual perf tool, not a pass/fail test: intentionally left out of add_test/ctest.
    add_executable(providerBatchingBenchmark
        tests/providerBatchingBenchmark.cpp
    )
    target_include_directories(providerBatchingBenchmark PRIVATE include ${BOOST_INCLUDE_DIR} "${CMAKE_CURRENT_BINARY_DIR}")
    target_link_libraries(providerBatchingBenchmark PRIVATE konjugateCore)
endif()

if(MSVC)
    target_compile_options(konjugateEngine PRIVATE /W4 /permissive- /MP)
    target_compile_options(konjugateCore PRIVATE /W4 /permissive- /MP)
    if(BUILD_TESTING)
        target_compile_options(executionPlanTests PRIVATE /W4 /permissive- /MP)
        target_compile_options(instantSystemTests PRIVATE /W4 /permissive- /MP)
        target_compile_options(relationshipProviderTests PRIVATE /W4 /permissive- /MP)
        target_compile_options(nodeProviderRuntimeTests PRIVATE /W4 /permissive- /MP)
        target_compile_options(causalInferenceTests PRIVATE /W4 /permissive- /MP)
        target_compile_options(parameterFittingTests PRIVATE /W4 /permissive- /MP)
    endif()
else()
    target_compile_options(konjugateEngine PRIVATE -Wall -Wextra -Wpedantic)
    target_compile_options(konjugateCore PRIVATE -Wall -Wextra -Wpedantic)
    if(BUILD_TESTING)
        target_compile_options(executionPlanTests PRIVATE -Wall -Wextra -Wpedantic)
        target_compile_options(instantSystemTests PRIVATE -Wall -Wextra -Wpedantic)
        target_compile_options(relationshipProviderTests PRIVATE -Wall -Wextra -Wpedantic)
        target_compile_options(nodeProviderRuntimeTests PRIVATE -Wall -Wextra -Wpedantic)
        target_compile_options(causalInferenceTests PRIVATE -Wall -Wextra -Wpedantic)
        target_compile_options(parameterFittingTests PRIVATE -Wall -Wextra -Wpedantic)
    endif()
endif()

if(APPLE AND CMAKE_CXX_COMPILER_ID MATCHES "Clang")
    target_compile_options(konjugateEngine PRIVATE -Wno-nullability-extension -Wno-gcc-compat)
    target_compile_options(konjugateCore PRIVATE -Wno-nullability-extension -Wno-gcc-compat)
    target_compile_options(konjugateProviderWorker PRIVATE -Wno-nullability-extension -Wno-gcc-compat)
    if(BUILD_TESTING)
        target_compile_options(executionPlanTests PRIVATE -Wno-nullability-extension -Wno-gcc-compat)
        target_compile_options(instantSystemTests PRIVATE -Wno-nullability-extension -Wno-gcc-compat)
        target_compile_options(relationshipProviderTests PRIVATE -Wno-nullability-extension -Wno-gcc-compat)
        target_compile_options(nodeProviderRuntimeTests PRIVATE -Wno-nullability-extension -Wno-gcc-compat)
        target_compile_options(causalInferenceTests PRIVATE -Wno-nullability-extension -Wno-gcc-compat)
        target_compile_options(parameterFittingTests PRIVATE -Wno-nullability-extension -Wno-gcc-compat)
    endif()
endif()

# Experimental web build (docs/proposals/webEdition.md), targeted via the "web" CMake preset.
# EMSCRIPTEN is set by Emscripten's own toolchain file, which every Emscripten build already
# chainloads regardless of preset -- this only ever applies there, never to a native build.
if(EMSCRIPTEN)
    # Emscripten disables C++ exceptions by default; this codebase genuinely relies on them as
    # control flow in several places (e.g. executionPlan.cpp's compileExpression: try parsing a
    # literal number, catch means it's a symbol instead), so this isn't optional -- without it,
    # a caught exception calls abort() instead of unwinding to its handler.
    #
    # Wasm's own exceptions, not Emscripten's JavaScript ones (-fexceptions): with those, every call
    # that might throw went out to a JavaScript invoke_* wrapper and back, which took about 5.8 s of
    # the engine worker's 11.1 s on the 1,000-firefly array (docs/proposals/largerProjects.md). The
    # legacy encoding, Emscripten's default, runs in Chrome 95, Firefox 100 and Safari 15.2 and later.
    # setjmp/longjmp then use wasm's too, so every dependency is compiled with -fwasm-exceptions as
    # well (vcpkgOverlays/triplets): wasm-ld refuses to mix the two kinds of longjmp.
    target_compile_options(konjugateEngine PRIVATE -fwasm-exceptions)
    target_compile_options(konjugateCore PRIVATE -fwasm-exceptions)
    target_link_options(konjugateEngine PRIVATE
        -fwasm-exceptions
        # Emscripten's default stack (64KB) is far smaller than a native thread's and overflows
        # immediately on this codebase's recursive JSON/expression parsing. 8MB comfortably
        # covers it with headroom; revisit if a deeply nested model ever needs more.
        -sSTACK_SIZE=8388608
        # Cheap insurance for a still-experimental build: turns a silent wrong answer or a bare
        # "Aborted(undefined)" into an actual diagnostic (this is exactly what surfaced the stack
        # overflow above during development). Reasonable to drop later for an optimized build.
        -sASSERTIONS=1
        # Wraps the output as a reusable ES module factory (createKonjugateEngine()) instead of an
        # auto-running script -- the shape a browser embedding (or a Node caller, for that matter)
        # actually needs: instantiate once, then drive it explicitly via the exported FS (write a
        # .kjt into the virtual filesystem, read a report/result back out) and callMain (invoke
        # main() with an argv array on demand) runtime methods, exactly mirroring the real CLI
        # contract (docs/engineCli.md) without a single engine-side source change. INVOKE_RUN=0
        # stops main() from running automatically on instantiation, since there is no argv yet at
        # that point. Deliberately NOT using -sNODERAWFS (real host filesystem passthrough under
        # Node) even though that's simpler to smoke-test from a terminal: it only works under
        # Node, so relying on it here would leave the actual browser target unverified. Verified
        # working identically both under plain Node and in a real Chromium renderer (Electron)
        # using this exact FS/callMain pattern.
        -sMODULARIZE=1
        -sEXPORT_ES6=1
        -sEXPORT_NAME=createKonjugateEngine
        -sEXPORTED_RUNTIME_METHODS=FS,callMain
        -sINVOKE_RUN=0
        # Without this, Emscripten can tree-shake the stdin/stdout TTY device registration that a
        # caller-supplied Module.stdin actually needs at runtime -- confirmed directly: the
        # web-threads live-run path (src/webEngineLiveRunWorker.mjs) passes a real, working
        # Module.stdin (its own callback is never even invoked without this flag, confirmed via
        # instrumentation), and simulationRunner.cpp's startControlReader() (fed by that stdin)
        # never receives a single byte as a result -- pause/resume/live pacing/parameter commands
        # are silently ignored rather than erroring, since drainRunControl() simply sees an
        # eternally-empty inbox, not a failure.
        -sFORCE_FILESYSTEM=1
        # The engine holds a batch run's samples in memory, so how much it needs grows with the model and the run's length: without
        # growth it aborted at the default INITIAL_MEMORY on bundled examples run for their stated length (the 22-car ring for
        # 450 s, the 40-site Lorenz-96 ring for 30). 4GB, the most wasm32 addresses, is the ceiling in both builds: the Spiking Neuron Network
        # example (999,000 synapses with a weight each) passed 1GB while validating (docs/developmentSetup.md, Web build).
        -sALLOW_MEMORY_GROWTH=1
        -sMAXIMUM_MEMORY=4GB
    )
    if(KONJUGATE_WEB_THREADS)
        # -pthread is codegen-affecting (shared-memory atomics), not just a link flag, like
        # -fexceptions above -- must be a compile option too, and every linked dependency (see
        # the wasm32-emscripten-threads overlay triplet) has to agree, or wasm-ld hard-errors on
        # a shared-memory/atomics feature mismatch between object files.
        target_compile_options(konjugateEngine PRIVATE -pthread)
        target_compile_options(konjugateCore PRIVATE -pthread)
        target_link_options(konjugateEngine PRIVATE
            -pthread
            # pthread_create() can't synchronously spin up a Web Worker from the browser's main
            # thread, so Emscripten pre-warms a pool of ready Workers instead; size it to the
            # runtime's actual core count rather than a fixed guess.
            -sPTHREAD_POOL_SIZE=navigator.hardwareConcurrency
        )
    endif()
endif()
