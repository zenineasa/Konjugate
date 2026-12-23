@echo off
rem Konjugate's Zig as ranlib on Windows; see zig-cc beside it.
"%KONJUGATE_ZIG%" ranlib %*
exit /b %ERRORLEVEL%
