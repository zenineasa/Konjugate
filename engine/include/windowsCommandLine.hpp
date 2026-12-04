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

} // namespace konjugate::windowsCommandLine
