/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "zipReader.hpp"
#include <algorithm>

#include <zlib.h>
#include <cstdint>
#include <map>

namespace konjugate::zip {

namespace {

[[noreturn]] void notZip(const std::string& reason) {
    throw ZipError("INVALID_ARCHIVE", "notZip", reason, "The file is not a valid FMU archive (a zip file): " + reason);
}

std::uint32_t little16(std::string_view bytes, std::size_t at) {
    if (at > bytes.size() || bytes.size() - at < 2) notZip("the archive is truncated");
    return static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[at])) | (static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[at + 1])) << 8);
}
std::uint32_t little32(std::string_view bytes, std::size_t at) { return little16(bytes, at) | (little16(bytes, at + 2) << 16); }
std::uint64_t little64(std::string_view bytes, std::size_t at) { return static_cast<std::uint64_t>(little32(bytes, at)) | (static_cast<std::uint64_t>(little32(bytes, at + 4)) << 32); }

// src/fmuPackage.mjs safeArchivePath. A colon is refused too: on Windows `C:/x` or `C:x` would leave the folder it is unpacked into, and
// `name:stream` would write an alternate data stream.
void checkPath(const std::string& name) {
    bool unsafe = name.empty() || name.find_first_of(std::string_view("\\:\0", 3)) != std::string::npos || name.front() == '/';
    if (!unsafe) {
        std::size_t start = 0;
        for (;;) {
            const auto end = name.find('/', start);
            const auto segment = std::string_view(name).substr(start, end == std::string::npos ? std::string::npos : end - start);
            if (segment == "." || segment == "..") unsafe = true;
            if (end == std::string::npos) break;
            start = end + 1;
        }
    }
    if (unsafe) throw ZipError("UNSAFE_PATH", "unsafeEntry", name.empty() ? "<empty>" : name, "The FMU contains an unsafe entry path: " + (name.empty() ? std::string("<empty>") : name));
}

// A name not flagged as UTF-8 read as fflate reads it: each byte one character (Latin-1), written here as UTF-8.
std::string nameText(std::string_view raw, bool utf8) {
    if (utf8) return std::string(raw);
    std::string out;
    for (const char character : raw) {
        const auto byte = static_cast<unsigned char>(character);
        if (byte < 0x80) out += character;
        else { out += static_cast<char>(0xC0 | (byte >> 6)); out += static_cast<char>(0x80 | (byte & 0x3F)); }
    }
    return out;
}

[[noreturn]] void tooLargeUnpacked() {
    throw ZipError("ARCHIVE_LIMIT", "expandedSize", "", "The FMU archive is larger than 256 MB unpacked.");
}

// `room`: what is left of the 256 MB for all files; an entry whose sizes say less than it holds grows only into that, so entries that
// claim nothing cannot each inflate to 64 MB before the total is looked at.
std::string inflated(std::string_view compressed, std::size_t expected, std::size_t room) {
    const auto limit = std::min(maximumFileBytes, room);
    struct Stream {
        z_stream value{};
        bool started = false;
        ~Stream() { if (started) inflateEnd(&value); }
    } guarded;
    auto& stream = guarded.value;
    if (inflateInit2(&stream, -MAX_WBITS) != Z_OK) notZip("the decoder could not start");
    guarded.started = true;
    std::string out;
    out.resize(std::min(expected, limit));
    stream.next_in = reinterpret_cast<Bytef*>(const_cast<char*>(compressed.data()));
    stream.avail_in = static_cast<uInt>(compressed.size());
    stream.next_out = reinterpret_cast<Bytef*>(out.data());
    stream.avail_out = static_cast<uInt>(out.size());
    int status = inflate(&stream, Z_FINISH);
    // A size that says less than the entry holds: grown as it goes, up to the limit for one file.
    while (status == Z_BUF_ERROR && stream.avail_out == 0 && out.size() < limit) {
        const auto written = out.size();
        out.resize(std::min(limit, written * 2 + 4096));
        stream.next_out = reinterpret_cast<Bytef*>(out.data() + written);
        stream.avail_out = static_cast<uInt>(out.size() - written);
        status = inflate(&stream, Z_FINISH);
    }
    const auto total = stream.total_out;
    if (status == Z_BUF_ERROR && stream.avail_out == 0 && limit < maximumFileBytes) tooLargeUnpacked();
    if (status != Z_STREAM_END) notZip("an entry's compressed data is damaged");
    out.resize(total);
    return out;
}

}

std::vector<Entry> readArchive(std::string_view archive) {
    if (archive.empty() || archive.size() > maximumArchiveBytes) {
        throw ZipError("ARCHIVE_LIMIT", "fileSize", "", "The FMU archive is empty or larger than 64 MB.");
    }
    // The end of central directory record, searched for from the end (it may be followed by a comment of up to 65,535 bytes).
    std::size_t end = std::string_view::npos;
    const std::size_t lowest = archive.size() > 22 + 65535 ? archive.size() - 22 - 65535 : 0;
    for (std::size_t at = archive.size() >= 22 ? archive.size() - 22 + 1 : 0; at-- > lowest;) {
        if (little32(archive, at) == 0x06054b50) { end = at; break; }
    }
    if (end == std::string_view::npos) notZip("invalid zip data");
    std::uint64_t count = little16(archive, end + 10);
    std::uint64_t directoryOffset = little32(archive, end + 16);
    // Zip64: the locator just before names the zip64 end record, which holds the real count and offset.
    if ((count == 0xFFFF || directoryOffset == 0xFFFFFFFF) && end >= 20 && little32(archive, end - 20) == 0x07064b50) {
        const auto record = little64(archive, end - 12);
        if (record > archive.size() || archive.size() - record < 56 || little32(archive, static_cast<std::size_t>(record)) != 0x06064b50) notZip("invalid zip64 data");
        count = little64(archive, static_cast<std::size_t>(record) + 32);
        directoryOffset = little64(archive, static_cast<std::size_t>(record) + 48);
    }
    std::vector<Entry> entries;
    std::map<std::string, std::size_t> positions;
    std::size_t declaredFiles = 0;
    std::uint64_t declaredBytes = 0;
    std::size_t unpackedBytes = 0;
    std::size_t at = static_cast<std::size_t>(directoryOffset);
    for (std::uint64_t index = 0; index < count; ++index) {
        if (little32(archive, at) != 0x02014b50) notZip("invalid zip data");
        const auto flags = little16(archive, at + 8);
        const auto method = little16(archive, at + 10);
        std::uint64_t compressedSize = little32(archive, at + 20);
        std::uint64_t size = little32(archive, at + 24);
        const auto nameLength = little16(archive, at + 28);
        const auto extraLength = little16(archive, at + 30);
        const auto commentLength = little16(archive, at + 32);
        std::uint64_t localOffset = little32(archive, at + 42);
        if (at + 46 + nameLength + extraLength + commentLength > archive.size()) notZip("the archive is truncated");
        const auto name = nameText(archive.substr(at + 46, nameLength), (flags & 0x800) != 0);
        // A zip64 extra field holds the sizes and offset written as 0xFFFFFFFF, in that order.
        for (std::size_t extra = at + 46 + nameLength; extra + 4 <= at + 46 + nameLength + extraLength;) {
            const auto id = little16(archive, extra);
            const auto length = little16(archive, extra + 2);
            if (id == 0x0001) {
                std::size_t field = extra + 4;
                const std::size_t fieldEnd = std::min<std::size_t>(field + length, at + 46 + nameLength + extraLength);
                const auto next = [&]() {
                    if (field + 8 > fieldEnd) notZip("invalid zip64 data");
                    const auto value = little64(archive, field);
                    field += 8;
                    return value;
                };
                if (size == 0xFFFFFFFF) size = next();
                if (compressedSize == 0xFFFFFFFF) compressedSize = next();
                if (localOffset == 0xFFFFFFFF) localOffset = next();
            }
            extra += 4 + length;
        }
        at += 46 + nameLength + extraLength + commentLength;
        checkPath(name);
        if (!name.empty() && name.back() == '/') continue;
        if (size > maximumFileBytes) throw ZipError("ARCHIVE_LIMIT", "entrySize", "", "A file in the FMU archive is larger than 64 MB unpacked.");
        declaredFiles += 1;
        declaredBytes += size;
        if (declaredFiles > maximumFileCount) throw ZipError("ARCHIVE_LIMIT", "fileCount", "", "The FMU archive holds no files, or more than 5,000.");
        if (declaredBytes > maximumExpandedBytes) throw ZipError("ARCHIVE_LIMIT", "expandedSize", "", "The FMU archive is larger than 256 MB unpacked.");
        if (little32(archive, static_cast<std::size_t>(localOffset)) != 0x04034b50) notZip("invalid zip data");
        const auto localName = little16(archive, static_cast<std::size_t>(localOffset) + 26);
        const auto localExtra = little16(archive, static_cast<std::size_t>(localOffset) + 28);
        const auto dataStart = static_cast<std::size_t>(localOffset) + 30 + localName + localExtra;
        if (dataStart > archive.size() || compressedSize > archive.size() - dataStart) notZip("the archive is truncated");
        const auto data = archive.substr(dataStart, static_cast<std::size_t>(compressedSize));
        // What is unpacked so far is counted as it comes (stored entries may overlap the same bytes and claim any size).
        const std::size_t room = maximumExpandedBytes - unpackedBytes;
        std::string bytes;
        if (method == 0) {
            if (data.size() > room) tooLargeUnpacked();
            bytes = std::string(data);
        } else if (method == 8) bytes = inflated(data, static_cast<std::size_t>(size), room);
        else notZip("unknown compression type " + std::to_string(method));
        unpackedBytes += bytes.size();
        // The same name twice: the later one, in the first one's place (an object's key, as fflate gives the files).
        if (const auto found = positions.find(name); found != positions.end()) {
            unpackedBytes -= entries[found->second].bytes.size();
            entries[found->second].bytes = std::move(bytes);
        } else {
            positions.emplace(name, entries.size());
            entries.push_back({name, std::move(bytes)});
        }
    }
    if (entries.empty() || entries.size() > maximumFileCount) throw ZipError("ARCHIVE_LIMIT", "fileCount", "", "The FMU archive holds no files, or more than 5,000.");
    std::uint64_t expanded = 0;
    for (const auto& entry : entries) expanded += entry.bytes.size();
    if (expanded > maximumExpandedBytes) tooLargeUnpacked();
    return entries;
}

}
