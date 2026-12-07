/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include "engineProtocol.pb.h"
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <functional>
#include <string>
#include <string_view>
#include <vector>

namespace konjugate {

// A result written as it grows (docs/resultFileFormat.md, Version 3): frames, one after another, never changed once written. Samples are
// added one at a time and written a block at a time, so what is held does not depend on how long the run is, and a run that ends without
// warning leaves every block already written. Each frame is its kind, its length, a checksum of both and of the payload, and the payload.
class ResultWriter {
public:
    ResultWriter(const std::filesystem::path& path, const protocol::ResultRunHeader& header);

    // The next sample: its states in the state table's order and its parts in the part table's (NaN, all of them, when `parts` is empty).
    // `extra` is what its checkpoint needs besides these values, or null when it needs nothing else; `checkpointed` is false for a
    // sample no run can be forked from.
    void add(double time, const std::vector<double>& states, const std::vector<std::size_t>& stateOrder,
             const std::vector<double>& parts, const protocol::ResultCheckpoint* extra, bool checkpointed = true);
    // What is known of the run so far (a ResultFile without checkpoints or tables). The last one written is the run's.
    void note(const protocol::ResultFile& metadata);
    // Writes what is not written yet, so that it is there whatever happens next.
    void flush();
    // The run's end: everything, the last note and the index.
    void finish(const protocol::ResultFile& metadata);
    std::uint64_t sampleCount() const { return run.firstSample + run.count; }

    // The next sample of another of the header's streams, whose times go forward: one that does not is left out, and false.
    bool addTo(std::uint32_t stream, double time, const double* values, std::size_t count);
    std::size_t columnsOf(std::uint32_t stream) const;

private:
    struct Level {
        std::uint64_t firstGroup = 0;
        std::size_t groups = 0;
        std::vector<double> startTimes, endTimes, low, high;
        // The group being filled.
        std::uint32_t members = 0;
        double startTime = 0, endTime = 0;
        std::vector<double> lowSoFar, highSoFar;
    };
    // Samples with times and columns of their own: the run's (0), or another.
    struct Stream {
        std::uint32_t id = 0;
        std::size_t columnCount = 0;
        std::size_t blockSize = 0;
        std::size_t groupsPerFrame = 0;
        // The block being filled: the number of the stream's first sample in it, how many it has, how many of those are in the file
        // already (as a part of it), its times, and its columns one after another.
        std::uint64_t firstSample = 0;
        std::size_t count = 0;
        std::size_t written = 0;
        double lastTime = 0;
        std::vector<double> times;
        std::vector<double> columns;
        std::vector<std::uint32_t> uncheckpointed;
        std::vector<Level> levels;
    };

    void makeRoom(Stream& stream);
    void writeFrame(char kind, std::uint32_t stream, const std::string& payload, protocol::ResultFrame frame, std::size_t dataStart = 0);
    void writeBlock(Stream& stream, std::size_t from, std::size_t to);
    void writeExtras();
    void writeIndex();
    void writeSummary(Stream& stream, std::size_t level);
    void addToLevel(Stream& stream, std::size_t level, double startTime, double endTime, const double* low, const double* high, std::size_t stride);
    // The sample whose time and columns are in place: counted, and its block written when it is full.
    bool endSample(Stream& stream);

    std::ofstream file;
    std::uint64_t position = 0;
    std::size_t stateCount = 0;
    Stream run;
    std::vector<Stream> others;
    protocol::ResultCheckpointExtras extras;
    std::size_t extraBytes = 0;
    std::uint64_t extrasFirst = 0;
    protocol::ResultFrameIndex index;
    std::chrono::steady_clock::time_point lastFlush;
};

// The uuid of a run's checkpoint at a sample.
std::string checkpointUuid(std::string_view runUuid, std::uint64_t sample);

// A result of version 3 read in order, a block at a time: its header, then the visitor for each sample (its number, time, states in the state
// table's order, parts in the part table's, and its checkpoint's extra, or null, and whether it has a checkpoint), then its last note.
// A file cut short is read up to its last whole frame.
struct GrowingResult {
    protocol::ResultRunHeader header;
    protocol::ResultFile note;
    bool complete = false;
};
struct GrowingCheckpointLayout {
    std::size_t sampleCount = 0;
    std::size_t checkpointCount = 0;
    std::size_t maxCheckpointGap = 1;
};
using ResultSampleVisitor = std::function<void(std::uint64_t, double, const std::vector<double>&, const std::vector<double>&, const protocol::ResultCheckpoint*, bool)>;
bool isGrowingResult(const std::filesystem::path& path);
// `begin` is given the header before the first sample.
GrowingResult readGrowingResult(const std::filesystem::path& path, const std::function<void(const protocol::ResultRunHeader&)>& begin, const ResultSampleVisitor& visit);
// The same, also reading the note and the checkpoint layout before `beforeTime` before visiting samples.
GrowingResult readGrowingResultBefore(const std::filesystem::path& path, double beforeTime,
    const std::function<void(const protocol::ResultRunHeader&, const protocol::ResultFile&, const GrowingCheckpointLayout&)>& begin,
    const ResultSampleVisitor& visit);

// The same result as a file of version 2, which a project keeps (a Konjugate that does not know version 3 opens it too): as the engine
// would have written it, its checkpoints' uuids aside. Read and written a block at a time.
void convertToVersion2(const std::filesystem::path& from, const std::filesystem::path& to);

}
