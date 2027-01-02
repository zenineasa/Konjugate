/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// A zip archive read as the app's fflate unzipSync read an FMU (src/fmuPackage.mjs inspectFmuArchive; docs/proposals/engineCommandLine.md,
// stage 5): its entries by the central directory, stored or deflated, each path checked before anything is inflated (no backslash, no
// leading slash, no NUL, no colon, no `.` or `..` segment), folders left out, and the same limits held as the entries come: an archive of at most
// 64 MB, at most 5,000 files, each at most 64 MB unpacked and 256 MB in all.

#include <cstddef>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace konjugate::zip {

struct Entry {
    std::string name;
    std::string bytes;
};

// Why an archive is refused: `code` as src/fmuPackage.mjs named it (INVALID_ARCHIVE, ARCHIVE_LIMIT, UNSAFE_PATH), `variant` which of its
// sentences (notZip, fileSize, entrySize, fileCount, expandedSize, unsafeEntry), `detail` what the sentence holds (a reason, an entry's name).
struct ZipError : std::runtime_error {
    ZipError(std::string codeGiven, std::string variantGiven, std::string detailGiven, const std::string& message)
        : std::runtime_error(message), code(std::move(codeGiven)), variant(std::move(variantGiven)), detail(std::move(detailGiven)) {}
    std::string code;
    std::string variant;
    std::string detail;
};

constexpr std::size_t maximumArchiveBytes = 64ull * 1024 * 1024;
constexpr std::size_t maximumFileCount = 5000;
constexpr std::size_t maximumFileBytes = 64ull * 1024 * 1024;
constexpr std::size_t maximumExpandedBytes = 256ull * 1024 * 1024;

// The archive's files in the order its central directory lists them. Throws ZipError.
std::vector<Entry> readArchive(std::string_view archive);

}
