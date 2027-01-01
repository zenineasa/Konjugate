/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#pragma once

#include <boost/property_tree/ptree.hpp>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <mutex>
#include <unordered_map>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace konjugate {

class ContainerError : public std::runtime_error {
public:
    ContainerError(std::string code, const std::string& message);
    std::string code;
};

struct ProjectPayload {
    std::string json;
    std::string format;
    std::uint8_t version;
    bool encrypted;
};

struct ProjectInspection {
    std::string format;
    std::uint8_t version;
    bool encrypted;
};

// Streams a chunked model's core and array chunks one chunk at a time so the caller never holds
// every chunk's JSON text or property tree in memory together.
class ChunkedModelReader {
public:
    virtual ~ChunkedModelReader() = default;
    virtual const std::vector<std::string>& extraPreludeRequirements() const = 0;
    virtual std::size_t chunkCount() const = 0;
    virtual const std::string& chunkKind(std::size_t index) const = 0;
    virtual std::string readChunkJson(std::size_t index) = 0;
};

// A file a project keeps (container version 2): listed in its header by kind ("fmu"), a name to show, its length and SHA-256, after the
// project's results; `offset` is where it starts in the payload (after decryption, for an encrypted project), and `bytes` the file itself,
// checked against its SHA-256, which a project the command line writes keeps as it was.
struct ProjectAttachment {
    std::string kind;
    std::string name;
    std::string sha256;
    std::size_t offset = 0;
    std::size_t length = 0;
    std::string bytes;
};

struct OpenedProject {
    std::string format;
    std::uint8_t version = 0;
    bool encrypted = false;
    bool chunked = false;
    std::string json;
    std::unique_ptr<ChunkedModelReader> chunks;
    std::vector<ProjectAttachment> attachments;
};

// Abstraction over a model document, whether held as one full ptree (unchunked files, keeping the
// exact tree of today) or streamed chunk by chunk (Form 3 and chunked engine inputs).
class ModelSource {
public:
    // Each node's states by symbol (the state's id as written), keyed by the node's id: what a relationship array's members' ends are read
    // by (relationshipArrays.cpp). Read once per source, on the first call, and kept: a compact index, not a tree.
    using NodeStatesBySymbol = std::unordered_map<std::uint64_t, std::unordered_map<std::string, std::string>>;

    virtual ~ModelSource() = default;
    virtual const NodeStatesBySymbol& nodeStatesBySymbol() const;
    virtual const boost::property_tree::ptree& core() const = 0;
    virtual bool hasNodesField() const = 0;
    virtual bool hasEdgesField() const = 0;
    virtual void forEachNode(const std::function<void(const boost::property_tree::ptree&)>& visit) const = 0;
    virtual void forEachEdge(const std::function<void(const boost::property_tree::ptree&)>& visit) const = 0;
    virtual void forEachRelationshipArray(const std::function<void(const boost::property_tree::ptree&)>& visit) const = 0;
    // Every tree the model is read as, one at a time: the whole document, or the core then each chunk's array of items, in the file's order.
    virtual void forEachTree(const std::function<void(const boost::property_tree::ptree&)>& visit) const = 0;

private:
    mutable std::once_flag statesOnce_;
    mutable std::unique_ptr<NodeStatesBySymbol> states_;
};

class PtreeModelSource final : public ModelSource {
public:
    explicit PtreeModelSource(const boost::property_tree::ptree& document);
    const boost::property_tree::ptree& core() const override;
    bool hasNodesField() const override;
    bool hasEdgesField() const override;
    void forEachNode(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;
    void forEachEdge(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;
    void forEachRelationshipArray(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;
    void forEachTree(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;

private:
    const boost::property_tree::ptree& document_;
};

class ChunkedModelSource final : public ModelSource {
public:
    explicit ChunkedModelSource(ChunkedModelReader& reader);
    const boost::property_tree::ptree& core() const override;
    bool hasNodesField() const override;
    bool hasEdgesField() const override;
    void forEachNode(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;
    void forEachEdge(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;
    void forEachRelationshipArray(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;
    void forEachTree(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;

    // Verifies every remaining chunk (such as subsystemDefinitions and resultComponents) parses as a JSON array.
    void verifyAllChunks() const;

private:
    void visitKind(const std::string& kind, const std::function<void(const boost::property_tree::ptree&)>& visit) const;
    bool hasChunkKind(const std::string& kind) const;
    std::string readChunk(std::size_t index) const;
    std::unique_ptr<boost::property_tree::ptree> parseChunk(std::size_t index) const;

    ChunkedModelReader& reader_;
    boost::property_tree::ptree core_;
    mutable std::vector<bool> verified_;
    // The reader reads one file stream: a fit's probes, side by side, read the chunks from several threads.
    mutable std::mutex mutex_;

};

ProjectInspection inspectProject(const std::filesystem::path& path);
ProjectPayload readProject(const std::filesystem::path& path, const std::string& password = {});
OpenedProject openProject(const std::filesystem::path& path, const std::string& password = {});

// The SHA-256 of `bytes`, as 64 lowercase hexadecimal digits.
std::string sha256Hex(std::string_view bytes);

}
