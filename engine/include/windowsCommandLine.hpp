// Copyright © 2026 Zenin Easa Panthakkalakath

#pragma once

// A Windows command line from a program and its arguments, as CreateProcess takes it and the Microsoft C runtime (cl.exe, link.exe,
// gcc, Python, the engine's own workers) splits it back into argv. Each argument is quoted when it holds a space, a tab or a quote, or
// is empty; inside the quotes a quote is escaped with a backslash, and the backslashes before a quote, or before the closing quote, are
// doubled, since only there does a backslash escape anything. Without that, an argument ending in a backslash (an include folder such as
// "/IC:\...\sources\") escaped its own closing quote and every argument after it was split at its spaces ("C:\Program Files\...").
// The program itself is parsed by other rules (quotes only, no escapes), and a path never holds a quote, so it is only quoted.
// Plain C++, so its tests run on every platform.

#include <string>
#include <vector>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace konjugate::windowsCommandLine {

inline std::string quoteArgument(const std::string& argument) {
    if (!argument.empty() && argument.find_first_of(" \t\n\v\"") == std::string::npos) return argument;
    std::string result = "\"";
    std::size_t backslashes = 0;
    for (const char character : argument) {
        if (character == '\\') {
            ++backslashes;
            continue;
        }
        if (character == '"') {
            result.append(backslashes * 2 + 1, '\\');
        } else {
            result.append(backslashes, '\\');
        }
        backslashes = 0;
        result += character;
    }
    result.append(backslashes * 2, '\\');
    return result + '"';
}

inline std::string commandLine(const std::string& program, const std::vector<std::string>& arguments) {
    std::string line = "\"" + program + "\"";
    for (const auto& argument : arguments) line += " " + quoteArgument(argument);
    return line;
}

#ifdef _WIN32
// UTF-8 text as the wide text CreateProcessW and the other wide calls take. The engine's narrow strings are UTF-8 on Windows too:
// its manifest makes UTF-8 its code page (engine/konjugateEngine.manifest), so a path turned into text and one read from a project
// are written alike, and a folder named outside any one code page (a user name, say) reaches the program started as it is.
inline std::wstring wide(const std::string& text) {
    if (text.empty()) return {};
    const int length = ::MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0);
    std::wstring result(static_cast<std::size_t>(length), L'\0');
    ::MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), result.data(), length);
    return result;
}
#endif

} // namespace konjugate::windowsCommandLine
