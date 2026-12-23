@echo off
rem Konjugate's Zig as a C compiler for CMake and vcpkg on Windows; see zig-cc beside it.
"%KONJUGATE_ZIG%" cc -target %KONJUGATE_ZIG_TARGET% -fno-sanitize=all %*
exit /b %ERRORLEVEL%
