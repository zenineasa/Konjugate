@echo off
rem Konjugate's Zig as ar on Windows; see zig-cc beside it.
"%KONJUGATE_ZIG%" ar %*
exit /b %ERRORLEVEL%
