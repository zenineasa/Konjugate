/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "resultWriter.hpp"
#include "messageArguments.hpp"
#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <iomanip>
#include <limits>
#include <map>
#include <sstream>
#include <stdexcept>
#include <vector>

namespace konjugate {

static_assert(std::endian::native == std::endian::little, "A result's numbers are written as they are in memory, little-endian.");

namespace {

constexpr std::size_t frameHeaderSize = 12;
constexpr std::size_t mostBlockSamples = 4096;
constexpr std::size_t mostBlockBytes = 1 << 20;
constexpr std::size_t groupSize = 16;
constexpr int indexEvery = 64;

std::uint32_t crc32(std::uint32_t crc, const char* bytes, std::size_t length) {
    // Eight bytes at a time (slicing), from tables made once: the checksum is of every byte written.
    static const auto tables = [] {
        std::array<std::array<std::uint32_t, 256>, 8> made{};
        for (std::uint32_t value = 0; value < 256; ++value) {
            auto rest = value;
            for (int bit = 0; bit < 8; ++bit) rest = (rest & 1u) ? (rest >> 1) ^ 0xedb88320u : rest >> 1;
            made[0][value] = rest;
        }
        for (std::size_t slice = 1; slice < 8; ++slice) {
            for (std::size_t value = 0; value < 256; ++value) made[slice][value] = (made[slice - 1][value] >> 8) ^ made[0][made[slice - 1][value] & 0xffu];
        }
        return made;
    }();
    crc = ~crc;
    while (length >= 8) {
        std::uint64_t word;
        std::memcpy(&word, bytes, 8);
        word ^= crc;
        crc = tables[7][word & 0xff] ^ tables[6][(word >> 8) & 0xff] ^ tables[5][(word >> 16) & 0xff] ^ tables[4][(word >> 24) & 0xff] ^
            tables[3][(word >> 32) & 0xff] ^ tables[2][(word >> 40) & 0xff] ^ tables[1][(word >> 48) & 0xff] ^ tables[0][word >> 56];
        bytes += 8;
        length -= 8;
    }
    while (length--) crc = tables[0][(crc ^ static_cast<unsigned char>(*bytes++)) & 0xffu] ^ (crc >> 8);
    return ~crc;
}

template <typename Number>
void append(std::string& target, Number number) {
    char bytes[sizeof(Number)];
    std::memcpy(bytes, &number, sizeof(Number));
    target.append(bytes, sizeof(Number));
}

void appendDoubles(std::string& target, const double* values, std::size_t count) {
    target.append(reinterpret_cast<const char*>(values), count * sizeof(double));
}

template <typename Number>
Number readNumber(const char* bytes) {
    Number number;
    std::memcpy(&number, bytes, sizeof(Number));
    return number;
}

std::size_t powerOfTwoWithin(std::size_t most, std::size_t least, std::size_t bytesEach) {
    auto size = most;
    while (size > least && size * bytesEach > mostBlockBytes) size /= 2;
    return size;
}

const char* frameNames = "HBTSCNI";

}

std::string checkpointUuid(std::string_view runUuid, std::uint64_t sample) {
    if (runUuid.size() != 36) return std::string(runUuid);
    const auto tail = std::stoull(std::string(runUuid.substr(24)), nullptr, 16) ^ (sample & 0xffffffffffffull);
    char digits[13];
    std::snprintf(digits, sizeof(digits), "%012llx", static_cast<unsigned long long>(tail));
    return std::string(runUuid.substr(0, 24)) + digits;
}

ResultWriter::ResultWriter(const std::filesystem::path& path, const protocol::ResultRunHeader& header)
    : file(path, std::ios::binary | std::ios::trunc), lastFlush(std::chrono::steady_clock::now()) {
    if (!file) throw CodedError("resultNotCreated", "The simulation result could not be created.");
    stateCount = static_cast<std::size_t>(header.state_table().states_size());
    run.columnCount = stateCount + static_cast<std::size_t>(header.part_table().parts_size());
    for (const auto& described : header.streams()) {
        if (!described.id() || described.id() > 0xffff || columnsOf(described.id())) throw std::runtime_error("A record's streams are numbered from 1, each once.");
        if (!described.columns_size()) throw std::runtime_error("A record's stream has at least one column.");
        Stream stream;
        stream.id = described.id();
        stream.columnCount = static_cast<std::size_t>(described.columns_size());
        others.push_back(std::move(stream));
    }
    file.write("KJR\x03", 4);
    position = 4;
    writeFrame('H', 0, header.SerializeAsString(), {});
    file.flush();
}

std::size_t ResultWriter::columnsOf(std::uint32_t id) const {
    for (const auto& stream : others) if (stream.id == id) return stream.columnCount;
    return 0;
}

// A stream's buffers, when it has its first sample. The run's are large, since there is one of it; a record may have hundreds of streams.
void ResultWriter::makeRoom(Stream& stream) {
    if (stream.blockSize) return;
    const auto most = stream.id ? mostBlockSamples / 8 : mostBlockSamples;
    stream.blockSize = powerOfTwoWithin(most, groupSize, sizeof(double) * (stream.columnCount + 1));
    stream.groupsPerFrame = powerOfTwoWithin(stream.id ? most / 2 : most, groupSize, 2 * sizeof(double) * (stream.columnCount + 1));
    stream.times.resize(stream.blockSize);
    stream.columns.resize(stream.blockSize * stream.columnCount);
}

void ResultWriter::writeFrame(char kind, std::uint32_t stream, const std::string& payload, protocol::ResultFrame frame, std::size_t dataStart) {
    if (payload.size() > 0xffffffffu) throw std::runtime_error("A part of the simulation result is too large to write.");
    std::string head;
    head.push_back(kind);
    head.push_back('\0');
    append(head, static_cast<std::uint16_t>(stream));
    append(head, static_cast<std::uint32_t>(payload.size()));
    append(head, crc32(crc32(0, head.data(), head.size()), payload.data(), payload.size()));
    file.write(head.data(), static_cast<std::streamsize>(head.size()));
    file.write(payload.data(), static_cast<std::streamsize>(payload.size()));
    if (!file) throw std::runtime_error("The simulation result could not be written: the disk may be full.");
    if (kind != 'I') {
        frame.set_kind(static_cast<std::uint32_t>(kind));
        frame.set_offset(position);
        frame.set_length(static_cast<std::uint32_t>(payload.size()));
        frame.set_stream(stream);
        if (dataStart) frame.set_data_offset(position + frameHeaderSize + dataStart);
        *index.add_frames() = std::move(frame);
    }
    position += frameHeaderSize + payload.size();
}

void ResultWriter::writeIndex() {
    if (!index.frames_size()) return;
    const auto offset = position;
    writeFrame('I', 0, index.SerializeAsString(), {});
    index.Clear();
    index.set_previous(offset);
}

// The block's samples from one to another. A whole block takes the place of the parts of it written before: whoever reads the file goes by
// the last frame that has a sample.
void ResultWriter::writeBlock(Stream& stream, std::size_t from, std::size_t to) {
    if (from == to) return;
    std::string payload;
    std::vector<std::uint32_t> without;
    for (const auto sample : stream.uncheckpointed) if (sample >= from && sample < to) without.push_back(sample - static_cast<std::uint32_t>(from));
    payload.reserve(24 + 4 * (without.size() + 1) + sizeof(double) * (to - from) * (stream.columnCount + 1));
    append(payload, stream.firstSample + from);
    append(payload, static_cast<std::uint32_t>(to - from));
    append(payload, static_cast<std::uint32_t>(stream.columnCount));
    append(payload, static_cast<std::uint32_t>(without.size()));
    append(payload, std::uint32_t{0});
    for (const auto sample : without) append(payload, sample);
    if (without.size() % 2) append(payload, std::uint32_t{0});
    const auto dataStart = payload.size();
    appendDoubles(payload, stream.times.data() + from, to - from);
    for (std::size_t column = 0; column < stream.columnCount; ++column) appendDoubles(payload, stream.columns.data() + column * stream.blockSize + from, to - from);
    protocol::ResultFrame frame;
    frame.set_first_sample(stream.firstSample + from);
    frame.set_count(to - from);
    frame.set_start_time(stream.times[from]);
    frame.set_end_time(stream.times[to - 1]);
    writeFrame(to - from == stream.blockSize ? 'B' : 'T', stream.id, payload, frame, dataStart);
}

void ResultWriter::writeExtras() {
    if (!extras.extras_size()) return;
    protocol::ResultFrame frame;
    frame.set_first_sample(extrasFirst);
    frame.set_count(extras.extras(extras.extras_size() - 1).sample() - extrasFirst + 1);
    writeFrame('C', 0, extras.SerializeAsString(), frame);
    extras.Clear();
    extraBytes = 0;
}

void ResultWriter::writeSummary(Stream& stream, std::size_t number) {
    auto& level = stream.levels[number];
    if (!level.groups) return;
    std::string payload;
    append(payload, level.firstGroup);
    append(payload, static_cast<std::uint32_t>(level.groups));
    append(payload, static_cast<std::uint32_t>(stream.columnCount));
    append(payload, static_cast<std::uint32_t>(number + 1));
    append(payload, std::uint32_t{0});
    const auto dataStart = payload.size();
    appendDoubles(payload, level.startTimes.data(), level.groups);
    appendDoubles(payload, level.endTimes.data(), level.groups);
    for (std::size_t column = 0; column < stream.columnCount; ++column) {
        appendDoubles(payload, level.low.data() + column * stream.groupsPerFrame, level.groups);
        appendDoubles(payload, level.high.data() + column * stream.groupsPerFrame, level.groups);
    }
    std::uint64_t samplesPerGroup = 1;
    for (std::size_t power = 0; power <= number; ++power) samplesPerGroup *= groupSize;
    protocol::ResultFrame frame;
    frame.set_first_sample(level.firstGroup * samplesPerGroup);
    frame.set_count(level.groups * samplesPerGroup);
    frame.set_start_time(level.startTimes.front());
    frame.set_end_time(level.endTimes[level.groups - 1]);
    frame.set_level(static_cast<std::uint32_t>(number + 1));
    writeFrame('S', stream.id, payload, frame, dataStart);
    level.firstGroup += level.groups;
    level.groups = 0;
}

// Takes a value of each column (its lowest and highest over the stretch) into the group being filled at a level, and, when the group is
// full, that group into the level above.
void ResultWriter::addToLevel(Stream& stream, std::size_t number, double startTime, double endTime, const double* low, const double* high, std::size_t stride) {
    if (stream.levels.size() == number) {
        stream.levels.emplace_back();
        auto& made = stream.levels.back();
        made.startTimes.resize(stream.groupsPerFrame);
        made.endTimes.resize(stream.groupsPerFrame);
        made.low.resize(stream.groupsPerFrame * stream.columnCount);
        made.high.resize(stream.groupsPerFrame * stream.columnCount);
        made.lowSoFar.resize(stream.columnCount);
        made.highSoFar.resize(stream.columnCount);
    }
    auto& level = stream.levels[number];
    if (!level.members) {
        level.startTime = startTime;
        for (std::size_t column = 0; column < stream.columnCount; ++column) {
            level.lowSoFar[column] = low[column * stride];
            level.highSoFar[column] = high[column * stride];
        }
    } else {
        // A value that is not a number (a part not worked out, a model that ran away) is passed over while there is one that is.
        for (std::size_t column = 0; column < stream.columnCount; ++column) {
            level.lowSoFar[column] = std::fmin(level.lowSoFar[column], low[column * stride]);
            level.highSoFar[column] = std::fmax(level.highSoFar[column], high[column * stride]);
        }
    }
    level.endTime = endTime;
    if (++level.members < groupSize) return;
    level.members = 0;
    level.startTimes[level.groups] = level.startTime;
    level.endTimes[level.groups] = level.endTime;
    for (std::size_t column = 0; column < stream.columnCount; ++column) {
        level.low[column * stream.groupsPerFrame + level.groups] = level.lowSoFar[column];
        level.high[column * stream.groupsPerFrame + level.groups] = level.highSoFar[column];
    }
    const auto finished = level.groups++;
    if (level.groups == stream.groupsPerFrame) writeSummary(stream, number);
    // (The buffers stay as they were after writing; the level is found again, since one made above moves them all.)
    addToLevel(stream, number + 1, stream.levels[number].startTimes[finished], stream.levels[number].endTimes[finished],
        std::vector<double>(stream.levels[number].lowSoFar).data(), std::vector<double>(stream.levels[number].highSoFar).data(), 1);
}

bool ResultWriter::endSample(Stream& stream) {
    const auto time = stream.times[stream.count];
    addToLevel(stream, 0, time, time, stream.columns.data() + stream.count, stream.columns.data() + stream.count, stream.blockSize);
    stream.lastTime = time;
    if (++stream.count < stream.blockSize) return false;
    writeBlock(stream, 0, stream.count);
    stream.firstSample += stream.count;
    stream.count = 0;
    stream.written = 0;
    stream.uncheckpointed.clear();
    return true;
}

void ResultWriter::add(double time, const std::vector<double>& states, const std::vector<std::size_t>& stateOrder,
                       const std::vector<double>& parts, const protocol::ResultCheckpoint* extra, bool checkpointed) {
    makeRoom(run);
    const auto count = run.count;
    run.times[count] = time;
    for (std::size_t state = 0; state < stateCount; ++state) run.columns[state * run.blockSize + count] = states[stateOrder[state]];
    for (std::size_t part = stateCount; part < run.columnCount; ++part) {
        run.columns[part * run.blockSize + count] = parts.size() == run.columnCount - stateCount ? parts[part - stateCount] : std::numeric_limits<double>::quiet_NaN();
    }
    if (!checkpointed) run.uncheckpointed.push_back(static_cast<std::uint32_t>(count));
    if (extra) {
        if (!extras.extras_size()) extrasFirst = run.firstSample + count;
        auto* kept = extras.add_extras();
        kept->set_sample(run.firstSample + count);
        *kept->mutable_checkpoint() = *extra;
        extraBytes += extra->ByteSizeLong() + 16;
    }
    const auto filled = endSample(run);
    if (extraBytes >= mostBlockBytes || filled) writeExtras();
    if (filled) {
        if (index.frames_size() >= indexEvery) writeIndex();
        file.flush();
        lastFlush = std::chrono::steady_clock::now();
    } else if (run.count % groupSize == 0 || run.blockSize <= groupSize * 4) {
        // (The clock is read once in a while: a step of a small model takes less than reading it.)
        if (std::chrono::steady_clock::now() - lastFlush >= std::chrono::seconds(1)) flush();
    }
}

bool ResultWriter::addTo(std::uint32_t id, double time, const double* values, std::size_t count) {
    const auto found = std::find_if(others.begin(), others.end(), [&](const Stream& stream) { return stream.id == id; });
    if (found == others.end() || found->columnCount != count) throw std::runtime_error("The record has no such stream.");
    auto& stream = *found;
    if (!std::isfinite(time)) throw std::runtime_error("A record's times must be finite.");
    if (stream.firstSample + stream.count > 0 && !(time > stream.lastTime)) return false;
    makeRoom(stream);
    stream.times[stream.count] = time;
    for (std::size_t column = 0; column < count; ++column) stream.columns[column * stream.blockSize + stream.count] = values[column];
    if (endSample(stream) && index.frames_size() >= indexEvery) writeIndex();
    return true;
}

void ResultWriter::note(const protocol::ResultFile& metadata) {
    writeFrame('N', 0, metadata.SerializeAsString(), {});
}

void ResultWriter::flush() {
    const auto writeRest = [&](Stream& stream) {
        writeBlock(stream, stream.written, stream.count);
        stream.written = stream.count;
    };
    writeRest(run);
    for (auto& stream : others) writeRest(stream);
    writeExtras();
    if (index.frames_size() >= indexEvery) writeIndex();
    file.flush();
    if (!file) throw std::runtime_error("The simulation result could not be written: the disk may be full.");
    lastFlush = std::chrono::steady_clock::now();
}

void ResultWriter::finish(const protocol::ResultFile& metadata) {
    // What is left of each last block whole, in place of its parts.
    const auto end = [&](Stream& stream) {
        writeBlock(stream, 0, stream.count);
        stream.written = stream.count;
    };
    end(run);
    for (auto& stream : others) end(stream);
    writeExtras();
    for (std::size_t level = 0; level < run.levels.size(); ++level) writeSummary(run, level);
    for (auto& stream : others) for (std::size_t level = 0; level < stream.levels.size(); ++level) writeSummary(stream, level);
    note(metadata);
    const auto indexOffset = position;
    writeIndex();
    std::string ending;
    append(ending, indexOffset);
    ending += "KJIX";
    file.write(ending.data(), static_cast<std::streamsize>(ending.size()));
    file.close();
    if (!file) throw std::runtime_error("The simulation result could not be written: the disk may be full.");
}

bool isGrowingResult(const std::filesystem::path& path) {
    std::ifstream stream(path, std::ios::binary);
    char magic[4];
    return stream.read(magic, 4) && std::memcmp(magic, "KJR\x03", 4) == 0;
}

GrowingResult readGrowingResult(const std::filesystem::path& path, const std::function<void(const protocol::ResultRunHeader&)>& begin, const ResultSampleVisitor& visit) {
    return readGrowingResultBefore(path, -std::numeric_limits<double>::infinity(),
        [&](const protocol::ResultRunHeader& header, const protocol::ResultFile&, const GrowingCheckpointLayout&) { begin(header); }, visit);
}

GrowingResult readGrowingResultBefore(const std::filesystem::path& path, double beforeTime,
    const std::function<void(const protocol::ResultRunHeader&, const protocol::ResultFile&, const GrowingCheckpointLayout&)>& begin,
    const ResultSampleVisitor& visit) {
    std::ifstream stream(path, std::ios::binary);
    char magic[4];
    if (!stream || !stream.read(magic, 4) || std::memcmp(magic, "KJR\x03", 4) != 0) throw std::runtime_error("The result is not a result file.");
    GrowingResult result;
    struct Place { std::uint64_t offset; std::uint32_t length; };
    // Where each whole frame with samples is, by its first sample: a later one takes the place of the parts it covers.
    // The count is 32 bits in the file, widened here once: the readers below use it with sizes and offsets.
    std::map<std::uint64_t, std::pair<Place, std::size_t>> blocks;
    std::vector<Place> extraPlaces;
    std::uint64_t position = 4;
    std::string payload;
    const auto readPayload = [&](std::uint64_t offset, std::uint32_t length) {
        payload.resize(length);
        stream.clear();
        stream.seekg(static_cast<std::streamoff>(offset));
        return static_cast<bool>(stream.read(payload.data(), length));
    };
    for (;;) {
        char head[frameHeaderSize];
        stream.clear();
        stream.seekg(static_cast<std::streamoff>(position));
        if (!stream.read(head, frameHeaderSize) || !std::strchr(frameNames, head[0]) || !head[0]) break;
        const auto length = readNumber<std::uint32_t>(head + 4);
        if (!readPayload(position + frameHeaderSize, length)) break;
        if (crc32(crc32(0, head, 8), payload.data(), payload.size()) != readNumber<std::uint32_t>(head + 8)) break;
        const Place place{position + frameHeaderSize, length};
        if (head[0] == 'H') {
            if (!result.header.ParseFromString(payload)) throw std::runtime_error("The result has a header that cannot be read.");
        } else if (head[0] == 'N') {
            if (!result.note.ParseFromString(payload)) throw std::runtime_error("The result has a note that cannot be read.");
        } else if (head[0] == 'C') {
            extraPlaces.push_back(place);
        } else if ((head[0] == 'B' || head[0] == 'T') && readNumber<std::uint16_t>(head + 2) == 0) {
            // A block's head is 24 bytes, read here and by both readers below: a frame shorter than that is refused, not read past.
            if (payload.size() < 24) throw std::runtime_error("The result has samples that cannot be read.");
            const auto first = readNumber<std::uint64_t>(payload.data());
            const auto many = readNumber<std::uint32_t>(payload.data() + 8);
            blocks.erase(blocks.lower_bound(first), blocks.lower_bound(first + many));
            blocks[first] = {place, many};
        }
        position += frameHeaderSize + length;
    }
    if (result.header.result_version() != 3) throw std::runtime_error("The result has a header that cannot be read.");
    stream.clear();
    stream.seekg(0, std::ios::end);
    result.complete = static_cast<std::uint64_t>(stream.tellg()) == position + 12;
    GrowingCheckpointLayout layout;
    if (std::isfinite(beforeTime)) {
        std::uint64_t lastCheckpointSample = 0;
        bool hasCheckpoint = false;
        bool reachedCutoff = false;
        for (const auto& [first, block] : blocks) {
            if (reachedCutoff) break;
            const auto many = block.second;
            std::string blockHead(24, '\0');
            stream.clear();
            stream.seekg(static_cast<std::streamoff>(block.first.offset));
            if (!stream.read(blockHead.data(), 24)) throw std::runtime_error("The result has samples that cannot be read.");
            // The sizes the file gives, worked out in 64 bits on every platform (wasm32's size_t is 32 bits, where a count from the file
            // could wrap them) and checked against the block before any is used: past the check, each fits a size_t.
            const std::uint64_t withoutCount = readNumber<std::uint32_t>(blockHead.data() + 16);
            const std::uint64_t data = 24 + 4 * (withoutCount + withoutCount % 2);
            const std::uint64_t timesBytes = std::uint64_t{many} * 8;
            if (data + timesBytes > block.first.length) throw std::runtime_error("The result has samples that cannot be read.");
            std::string timesAndWithout(static_cast<std::size_t>(data - 24 + timesBytes), '\0');
            if (!stream.read(timesAndWithout.data(), static_cast<std::streamsize>(timesAndWithout.size()))) {
                throw std::runtime_error("The result has samples that cannot be read.");
            }
            const auto* withoutPtr = timesAndWithout.data();
            const auto* timesPtr = timesAndWithout.data() + static_cast<std::size_t>(data - 24);
            std::size_t nextWithout = 0;
            for (std::size_t row = 0; row < many; ++row) {
                const double time = readNumber<double>(timesPtr + 8 * row);
                if (!(time < beforeTime - 1e-12)) {
                    reachedCutoff = true;
                    break;
                }
                layout.sampleCount += 1;
                bool checkpointed = true;
                if (nextWithout < withoutCount && readNumber<std::uint32_t>(withoutPtr + 4 * nextWithout) == row) {
                    checkpointed = false;
                    ++nextWithout;
                }
                if (checkpointed) {
                    const auto sampleIndex = first + row;
                    if (hasCheckpoint) layout.maxCheckpointGap = std::max<std::size_t>(layout.maxCheckpointGap, static_cast<std::size_t>(sampleIndex - lastCheckpointSample));
                    lastCheckpointSample = sampleIndex;
                    hasCheckpoint = true;
                    layout.checkpointCount += 1;
                }
            }
        }
        if (hasCheckpoint) layout.maxCheckpointGap = std::max<std::size_t>(layout.maxCheckpointGap, static_cast<std::size_t>(layout.sampleCount - lastCheckpointSample));
    }
    begin(result.header, result.note, layout);
    const auto stateCount = static_cast<std::size_t>(result.header.state_table().states_size());
    const auto partCount = static_cast<std::size_t>(result.header.part_table().parts_size());
    protocol::ResultCheckpointExtras extras;
    std::size_t nextExtras = 0;
    int nextExtra = 0;
    std::vector<double> states(stateCount), parts(partCount);
    for (const auto& [first, block] : blocks) {
        std::string bytes;
        if (!readPayload(block.first.offset, block.first.length)) throw std::runtime_error("The result has samples that cannot be read.");
        bytes.swap(payload);
        const auto many = block.second;
        // As above: in 64 bits until checked against the block's bytes, so that no count from the file wraps the check on wasm32.
        const std::uint64_t columnCount = readNumber<std::uint32_t>(bytes.data() + 12);
        const std::uint64_t withoutCount = readNumber<std::uint32_t>(bytes.data() + 16);
        const std::uint64_t dataBytes = 24 + 4 * (withoutCount + withoutCount % 2);
        if (columnCount != stateCount + partCount || bytes.size() != dataBytes + 8 * std::uint64_t{many} * (columnCount + 1)) {
            throw std::runtime_error("The result has samples that cannot be read.");
        }
        const auto data = static_cast<std::size_t>(dataBytes);
        std::size_t nextWithout = 0;
        for (std::size_t row = 0; row < many; ++row) {
            const auto number = [&](std::size_t column) { return readNumber<double>(bytes.data() + data + 8 * (column * many + row)); };
            for (std::size_t state = 0; state < stateCount; ++state) states[state] = number(1 + state);
            for (std::size_t part = 0; part < partCount; ++part) parts[part] = number(1 + stateCount + part);
            bool checkpointed = true;
            if (nextWithout < withoutCount && readNumber<std::uint32_t>(bytes.data() + 24 + 4 * nextWithout) == row) { checkpointed = false; ++nextWithout; }
            const protocol::ResultCheckpoint* extra = nullptr;
            for (;;) {
                if (nextExtra < extras.extras_size()) {
                    if (extras.extras(nextExtra).sample() < first + row) { ++nextExtra; continue; }
                    if (extras.extras(nextExtra).sample() == first + row) extra = &extras.extras(nextExtra).checkpoint();
                    break;
                }
                if (nextExtras == extraPlaces.size()) break;
                const auto& place = extraPlaces[nextExtras++];
                if (!readPayload(place.offset, place.length) || !extras.ParseFromString(payload)) throw std::runtime_error("The result has checkpoints that cannot be read.");
                nextExtra = 0;
            }
            visit(first + row, number(0), states, parts, extra, checkpointed);
        }
    }
    return result;
}

namespace {

void appendBigEndian(std::string& target, std::uint32_t number) {
    for (int shift = 24; shift >= 0; shift -= 8) target.push_back(static_cast<char>((number >> shift) & 0xff));
}

std::uint32_t sectionLength(std::uint64_t length) {
    if (length > 0xffffffffu) throw std::runtime_error("A binary result section is too large to serialize.");
    return static_cast<std::uint32_t>(length);
}

}

void convertToVersion2(const std::filesystem::path& from, const std::filesystem::path& to) {
    // A buffer of 1 MiB, set before the file is opened, as atomicWrite() in simulationRunner.cpp does: the stream's own 4 KiB
    // one costs a write call per 4 KiB with macOS's libc++.
    std::vector<char> buffer(std::size_t{1} << 20);
    std::ofstream out;
    out.rdbuf()->pubsetbuf(buffer.data(), static_cast<std::streamsize>(buffer.size()));
    out.open(to, std::ios::binary | std::ios::trunc);
    if (!out) throw CodedError("resultNotCreated", "The simulation result could not be created.");
    std::uint64_t position = 0;
    const auto write = [&](const std::string& bytes) {
        out.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
        if (!out) throw std::runtime_error("The simulation result could not be written: the disk may be full.");
        position += bytes.size();
    };
    // The header, whose length is written once it is known. Its parts are written one after another, as they are parts of one message.
    write(std::string("KJR\x02\0\0\0\0", 8));
    protocol::ResultRunHeader header;
    const auto read = [&](const ResultSampleVisitor& visit) {
        return readGrowingResult(from, [&](const protocol::ResultRunHeader& found) { header = found; }, visit);
    };
    double lastTime = 0;
    const auto found = read([&](std::uint64_t, double time, auto&&...) { lastTime = time; });
    const auto& note = found.note;
    protocol::ResultFile beginning;
    beginning.set_result_version(2);
    auto metadata = std::string(note.metadata_json());
    const std::string version = "\"resultVersion\":3";
    if (const auto at = metadata.find(version); at != std::string::npos) metadata.replace(at, version.size(), "\"resultVersion\":2");
    // A run that ended without saying so stopped at its last sample.
    if (!found.complete) {
        std::ostringstream time;
        time << std::setprecision(17) << lastTime;
        const auto say = [&](const std::string& key, const std::string& value) {
            const auto at = metadata.find(key);
            if (at == std::string::npos) return;
            const auto from = at + key.size();
            metadata.replace(from, metadata.find_first_of(",}", from) - from, value);
        };
        say("\"lifecycle\":", "\"stopped\"");
        say("\"simulationTime\":", time.str());
        say("\"availableResultTime\":", time.str());
        say("\"snapshotMode\":", "\"full\"");
    }
    beginning.set_metadata_json(metadata);
    *beginning.mutable_state_table() = header.state_table();
    write(beginning.SerializeAsString());
    read([&](std::uint64_t sample, double time, const std::vector<double>& states, const std::vector<double>&, const protocol::ResultCheckpoint* extra, bool checkpointed) {
        if (!checkpointed) return;
        protocol::ResultFile one;
        auto* checkpoint = one.add_checkpoints();
        if (extra) *checkpoint = *extra;
        checkpoint->set_uuid(checkpointUuid(header.run_uuid(), sample));
        checkpoint->set_time(time);
        for (const auto value : states) checkpoint->add_values(value);
        if (checkpoint->solver_kind().empty()) checkpoint->set_solver_kind(header.solver_kind());
        checkpoint->set_solver_version(1);
        write(one.SerializeAsString());
    });
    protocol::ResultFile ending;
    *ending.mutable_stability_findings() = note.stability_findings();
    *ending.mutable_interventions() = note.interventions();
    if (header.part_table().parts_size()) *ending.mutable_part_table() = header.part_table();
    write(ending.SerializeAsString());
    const auto headerLength = sectionLength(position - 8);

    protocol::ResultIndex batches;
    batches.set_result_version(2);
    protocol::SampleBatch batch;
    const auto partCount = static_cast<std::uint32_t>(header.part_table().parts_size());
    const auto writeBatch = [&] {
        if (!batch.times_size()) return;
        batch.set_state_count(static_cast<std::uint32_t>(header.state_table().states_size()));
        if (partCount) batch.set_part_count(partCount);
        const auto payload = batch.SerializeAsString();
        auto* entry = batches.add_batches();
        entry->set_start_time(batch.times(0));
        entry->set_end_time(batch.times(batch.times_size() - 1));
        entry->set_offset(position);
        entry->set_length(sectionLength(payload.size()));
        entry->set_sample_count(static_cast<std::uint32_t>(batch.times_size()));
        std::string length;
        appendBigEndian(length, sectionLength(payload.size()));
        write(length);
        write(payload);
        batch.Clear();
    };
    std::uint64_t sampleCount = 0;
    read([&](std::uint64_t, double time, const std::vector<double>& states, const std::vector<double>& parts, const protocol::ResultCheckpoint*, bool) {
        batch.add_times(time);
        for (const auto value : states) batch.add_values(value);
        for (const auto value : parts) batch.add_part_values(value);
        ++sampleCount;
        if (batch.times_size() == 4096) writeBatch();
    });
    writeBatch();
    batches.set_sample_count(sampleCount);
    std::string end = batches.SerializeAsString();
    const auto indexLength = sectionLength(end.size());
    appendBigEndian(end, indexLength);
    end += "KJIX";
    write(end);
    out.seekp(4);
    std::string length;
    appendBigEndian(length, headerLength);
    out.write(length.data(), 4);
    out.close();
    if (!out) throw std::runtime_error("The simulation result could not be written: the disk may be full.");
}

}
