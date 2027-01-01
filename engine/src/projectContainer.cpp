/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#include "projectContainer.hpp"
#include "wholeModelIntegration.hpp"
#include <algorithm>
#include <array>
#include <boost/property_tree/json_parser.hpp>
#include <cctype>
#include <future>
#include <fstream>
#include <iterator>
#include <limits>
#include <openssl/evp.h>
#include <set>
#include <sstream>
#include <vector>
#include <zlib.h>

namespace konjugate {
namespace {
constexpr std::size_t fixedHeaderLength = 10;
constexpr std::size_t maximumHeaderLength = 64ULL * 1024;
constexpr std::size_t maximumOutputLength = 1024ULL * 1024ULL * 1024ULL;
constexpr unsigned char gzipFlag = 1;
constexpr unsigned char encryptedFlag = 2;
constexpr std::size_t encryptedChunkFooterLength = 12;
const std::array<unsigned char, 8> encryptedChunkFooterMagic = {'K', 'J', 'T', 'F', 'C', 'H', 'K', '3'};

struct ParsedHeader {
    std::size_t payloadStart = 0;
    std::size_t fileSize = 0;
    unsigned char flags = 0;
    unsigned char version = 0;
    std::string format;
    boost::property_tree::ptree metadata;
};

boost::property_tree::ptree parseJsonTree(const std::string& text, char expectedOpening) {
    auto first = text.begin();
    while (first != text.end() && (*first == ' ' || *first == '\t' || *first == '\r' || *first == '\n')) ++first;
    if (first == text.end() || *first != expectedOpening) {
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload is damaged.");
    }
    try {
        using Callbacks = boost::property_tree::json_parser::detail::standard_callbacks<boost::property_tree::ptree>;
        Callbacks callbacks;
        boost::property_tree::json_parser::detail::encoding<char> encoding;
        boost::property_tree::json_parser::detail::read_json_internal(text.cbegin(), text.cend(), encoding, callbacks, std::string{});
        boost::property_tree::ptree output;
        output.swap(callbacks.output());
        return output;
    } catch (const ContainerError&) {
        throw;
    } catch (...) {
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload is damaged.");
    }
}

std::optional<std::size_t> parseStrictUnsigned(const boost::property_tree::ptree& tree) {
    if (!tree.empty()) return std::nullopt;
    const auto& text = tree.data();
    if (text.empty() || text.find_first_not_of("0123456789") != std::string::npos) return std::nullopt;
    try {
        std::size_t consumed = 0;
        const auto parsed = std::stoull(text, &consumed);
        if (consumed != text.size()) return std::nullopt;
        return static_cast<std::size_t>(parsed);
    } catch (...) {
        return std::nullopt;
    }
}

ParsedHeader parseContainerHeader(const std::filesystem::path& path, std::ifstream& stream) {
    stream.open(path, std::ios::binary);
    if (!stream) throw ContainerError("INPUT_NOT_FOUND", "The project file could not be opened.");
    stream.seekg(0, std::ios::end);
    const auto endPosition = stream.tellg();
    if (endPosition < 0) throw ContainerError("INPUT_NOT_FOUND", "The project file could not be opened.");
    const auto fileSize = static_cast<std::size_t>(endPosition);
    stream.seekg(0, std::ios::beg);

    std::array<unsigned char, fixedHeaderLength> prefix{};
    if (fileSize < fixedHeaderLength ||
        !stream.read(reinterpret_cast<char*>(prefix.data()), static_cast<std::streamsize>(fixedHeaderLength)) ||
        !std::equal(prefix.begin(), prefix.begin() + 4, "KJTF")) {
        throw ContainerError("INVALID_FORMAT", "This is not a Konjugate project file.");
    }

    ParsedHeader parsed;
    parsed.fileSize = fileSize;
    parsed.format = "kjt";
    parsed.version = prefix[4];
    // Version 2 is a project that keeps files after its results (attachments: an FMU's archive, docs/proposals/fmuImportWorkflow.md stage 8).
    if (parsed.version != 1 && parsed.version != 2) throw ContainerError("UNSUPPORTED_VERSION", "The Konjugate container version is not supported.");
    parsed.flags = prefix[5];
    const std::size_t headerLength = (static_cast<std::size_t>(prefix[6]) << 24) |
        (static_cast<std::size_t>(prefix[7]) << 16) | (static_cast<std::size_t>(prefix[8]) << 8) | prefix[9];
    if (headerLength > maximumHeaderLength || fixedHeaderLength + headerLength > fileSize) {
        throw ContainerError("INVALID_HEADER", "The project header is damaged.");
    }
    std::string headerText(headerLength, '\0');
    if (headerLength > 0 && !stream.read(headerText.data(), static_cast<std::streamsize>(headerLength))) {
        throw ContainerError("INVALID_HEADER", "The project header is damaged.");
    }
    try {
        parsed.metadata = parseJsonTree(headerText, '{');
    } catch (...) {
        throw ContainerError("INVALID_HEADER", "The project header is damaged.");
    }
    parsed.payloadStart = fixedHeaderLength + headerLength;
    return parsed;
}

std::vector<unsigned char> readExactBytes(std::ifstream& stream, std::size_t offset, std::size_t length) {
    std::vector<unsigned char> buffer(length);
    if (length == 0) return buffer;
    stream.seekg(static_cast<std::streamoff>(offset), std::ios::beg);
    if (!stream || !stream.read(reinterpret_cast<char*>(buffer.data()), static_cast<std::streamsize>(length))) {
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
    }
    return buffer;
}

std::vector<unsigned char> decodeBase64(const std::string& encoded, std::size_t expectedSize) {
    if (encoded.empty() || encoded.size() % 4) throw ContainerError("INVALID_HEADER", "The encrypted-project metadata is invalid.");
    std::vector<unsigned char> decoded(encoded.size() / 4 * 3);
    const auto size = EVP_DecodeBlock(decoded.data(), reinterpret_cast<const unsigned char*>(encoded.data()), static_cast<int>(encoded.size()));
    if (size < 0) throw ContainerError("INVALID_HEADER", "The encrypted-project metadata is invalid.");
    std::size_t actual = static_cast<std::size_t>(size);
    if (encoded.ends_with("==")) actual -= 2;
    else if (encoded.ends_with("=")) actual -= 1;
    decoded.resize(actual);
    if (decoded.size() != expectedSize) throw ContainerError("INVALID_HEADER", "The encrypted-project metadata has an invalid size.");
    return decoded;
}

std::vector<unsigned char> decrypt(const ParsedHeader& parsed, std::ifstream& stream, const std::string& password) {
    if (password.empty()) throw ContainerError("PASSWORD_REQUIRED", "A password is required.");
    if (parsed.metadata.get<std::string>("kdf.name", "") != "scrypt" ||
        parsed.metadata.get<std::string>("cipher.name", "") != "aes-256-gcm") {
        throw ContainerError("UNSUPPORTED_ENCRYPTION", "The encrypted project uses unsupported cryptography.");
    }
    const auto cost = parsed.metadata.get<std::uint64_t>("kdf.cost", 0);
    const auto blockSize = parsed.metadata.get<std::uint64_t>("kdf.blockSize", 0);
    const auto parallelization = parsed.metadata.get<std::uint64_t>("kdf.parallelization", 0);
    if (cost < (1ULL << 14) || cost > (1ULL << 18) || blockSize != 8 || parallelization < 1 || parallelization > 4) {
        throw ContainerError("INVALID_HEADER", "The project contains unsafe key derivation settings.");
    }
    const auto salt = decodeBase64(parsed.metadata.get<std::string>("kdf.salt", ""), 16);
    const auto iv = decodeBase64(parsed.metadata.get<std::string>("cipher.iv", ""), 12);
    const auto tag = decodeBase64(parsed.metadata.get<std::string>("cipher.tag", ""), 16);
    std::array<unsigned char, 32> key{};
    const auto maximumMemory = std::max<std::uint64_t>(256ULL * 1024ULL * 1024ULL, 256ULL * cost * blockSize);
    if (EVP_PBE_scrypt(password.data(), password.size(), salt.data(), salt.size(), cost, blockSize, parallelization, maximumMemory, key.data(), key.size()) != 1) {
        throw ContainerError("DECRYPTION_FAILED", "The password is incorrect or the project has been modified.");
    }
    const auto payloadSize = parsed.fileSize - parsed.payloadStart;
    auto ciphertext = readExactBytes(stream, parsed.payloadStart, payloadSize);
    std::vector<unsigned char> plaintext(payloadSize + 16);
    EVP_CIPHER_CTX* context = EVP_CIPHER_CTX_new();
    int written = 0;
    int finalWritten = 0;
    bool success = context && EVP_DecryptInit_ex(context, EVP_aes_256_gcm(), nullptr, nullptr, nullptr) == 1 &&
        EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_GCM_SET_IVLEN, static_cast<int>(iv.size()), nullptr) == 1 &&
        EVP_DecryptInit_ex(context, nullptr, nullptr, key.data(), iv.data()) == 1 &&
        EVP_DecryptUpdate(context, plaintext.data(), &written, ciphertext.data(), static_cast<int>(payloadSize)) == 1 &&
        EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_GCM_SET_TAG, static_cast<int>(tag.size()), const_cast<unsigned char*>(tag.data())) == 1 &&
        EVP_DecryptFinal_ex(context, plaintext.data() + written, &finalWritten) == 1;
    EVP_CIPHER_CTX_free(context);
    std::fill(key.begin(), key.end(), 0);
    if (!success) throw ContainerError("DECRYPTION_FAILED", "The password is incorrect or the project has been modified.");
    plaintext.resize(static_cast<std::size_t>(written) + static_cast<std::size_t>(finalWritten));
    return plaintext;
}

std::string inflateGzip(const unsigned char* data, std::size_t size) {
    z_stream stream{};
    stream.next_in = const_cast<Bytef*>(data);
    stream.avail_in = static_cast<uInt>(size);
    if (inflateInit2(&stream, 16 + MAX_WBITS) != Z_OK) throw ContainerError("CORRUPT_PAYLOAD", "The gzip decoder could not be initialized.");
    std::string output;
    std::array<char, 64ULL * 1024> buffer{};
    int status = Z_OK;
    while (status == Z_OK) {
        stream.next_out = reinterpret_cast<Bytef*>(buffer.data());
        stream.avail_out = static_cast<uInt>(buffer.size());
        status = inflate(&stream, Z_NO_FLUSH);
        output.append(buffer.data(), buffer.size() - stream.avail_out);
        if (output.size() > maximumOutputLength) {
            inflateEnd(&stream);
            throw ContainerError("PAYLOAD_TOO_LARGE", "The decoded project exceeds the size limit.");
        }
    }
    inflateEnd(&stream);
    if (status != Z_STREAM_END) throw ContainerError("CORRUPT_PAYLOAD", "The project payload is damaged.");
    return output;
}

// The model's text: gzip, as every project file is, or, for the input the app hands this engine to validate or run (a temporary file
// of its own, never a project a person keeps), the text as it is, flagged without gzip and said to be "none"
// (docs/proposals/largerProjects.md, recommendation 2): compressing it at level 9 for one read was most of a large model's validation.
std::string modelText(bool gzip, const unsigned char* data, std::size_t size) {
    if (!gzip) {
        if (size > maximumOutputLength) throw ContainerError("PAYLOAD_TOO_LARGE", "The decoded project exceeds the size limit.");
        return {reinterpret_cast<const char*>(data), size};
    }
    return inflateGzip(data, size);
}

std::string sha256HexBytes(const unsigned char* data, std::size_t length) {
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int digestLength = 0;
    if (EVP_Digest(data, length, digest.data(), &digestLength, EVP_sha256(), nullptr) != 1) {
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload hash could not be computed.");
    }
    std::string hex(digestLength * 2, '\0');
    static constexpr char digits[] = "0123456789abcdef";
    for (unsigned int index = 0; index < digestLength; ++index) {
        hex[index * 2] = digits[(digest[index] >> 4) & 0x0f];
        hex[index * 2 + 1] = digits[digest[index] & 0x0f];
    }
    return hex;
}

std::string sha256HexStream(std::ifstream& stream, std::size_t offset, std::size_t length) {
    EVP_MD_CTX* context = EVP_MD_CTX_new();
    if (!context || EVP_DigestInit_ex(context, EVP_sha256(), nullptr) != 1) {
        if (context) EVP_MD_CTX_free(context);
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload hash could not be computed.");
    }
    stream.seekg(static_cast<std::streamoff>(offset), std::ios::beg);
    std::array<unsigned char, 64ULL * 1024> buffer{};
    std::size_t remaining = length;
    while (remaining > 0) {
        const auto toRead = std::min(remaining, buffer.size());
        if (!stream.read(reinterpret_cast<char*>(buffer.data()), static_cast<std::streamsize>(toRead))) {
            EVP_MD_CTX_free(context);
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        }
        if (EVP_DigestUpdate(context, buffer.data(), toRead) != 1) {
            EVP_MD_CTX_free(context);
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload hash could not be computed.");
        }
        remaining -= toRead;
    }
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int digestLength = 0;
    const bool ok = EVP_DigestFinal_ex(context, digest.data(), &digestLength) == 1;
    EVP_MD_CTX_free(context);
    if (!ok) throw ContainerError("CORRUPT_PAYLOAD", "The project payload hash could not be computed.");
    std::string hex(digestLength * 2, '\0');
    static constexpr char digits[] = "0123456789abcdef";
    for (unsigned int index = 0; index < digestLength; ++index) {
        hex[index * 2] = digits[(digest[index] >> 4) & 0x0f];
        hex[index * 2 + 1] = digits[digest[index] & 0x0f];
    }
    return hex;
}

// The files a project keeps, as its header lists them (src/projectFile.mjs decodeProjectBundle): each after the results, in order.
std::vector<ProjectAttachment> listedAttachments(const boost::property_tree::ptree& metadata) {
    std::vector<ProjectAttachment> attachments;
    const auto entries = metadata.get_child_optional("attachments");
    if (!entries) return attachments;
    for (const auto& [unusedKey, entry] : *entries) {
        ProjectAttachment attachment;
        const auto length = entry.get_child_optional("length");
        const auto parsed = length ? parseStrictUnsigned(*length) : std::nullopt;
        if (!parsed) throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        attachment.length = *parsed;
        attachment.kind = entry.get<std::string>("kind", "");
        attachment.name = entry.get<std::string>("name", "");
        attachment.sha256 = entry.get<std::string>("sha256", "");
        attachments.push_back(std::move(attachment));
    }
    return attachments;
}

std::pair<std::size_t, std::size_t> validatedSectionLengths(const boost::property_tree::ptree& metadata, std::size_t totalSize) {
    std::size_t modelPayloadLength = totalSize;
    if (const auto explicitLength = metadata.get_child_optional("modelPayloadLength")) {
        const auto parsed = parseStrictUnsigned(*explicitLength);
        if (!parsed) throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        modelPayloadLength = *parsed;
    }
    std::size_t totalResultLength = 0;
    if (const auto sections = metadata.get_child_optional("resultSections"); sections && !sections->empty()) {
        for (const auto& section : *sections) {
            const auto length = section.second.get_child_optional("length");
            const auto parsed = length ? parseStrictUnsigned(*length) : std::nullopt;
            if (!parsed || *parsed > totalSize - totalResultLength) {
                throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
            }
            totalResultLength += *parsed;
        }
    } else if (const auto resultLength = metadata.get_child_optional("resultPayloadLength")) {
        const auto parsed = parseStrictUnsigned(*resultLength);
        if (!parsed) throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        totalResultLength = *parsed;
    }
    std::size_t totalAttachmentLength = 0;
    for (const auto& attachment : listedAttachments(metadata)) {
        if (attachment.length > totalSize - totalAttachmentLength) throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        totalAttachmentLength += attachment.length;
    }
    if (modelPayloadLength == 0 || modelPayloadLength > totalSize || totalResultLength > totalSize - modelPayloadLength ||
        totalAttachmentLength != totalSize - modelPayloadLength - totalResultLength) {
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
    }
    return {modelPayloadLength, totalResultLength};
}

// The attachments listed, each where it is in the payload and checked against the SHA-256 the header gives it, by which the document refers
// to it (src/projectFile.mjs decodeProjectBundle: projectFile.attachmentDamaged), and kept, for a project the command line writes. What is
// in them is read in stage 5 (FMUs in the engine).
template <typename BytesFn>
std::vector<ProjectAttachment> checkedAttachments(const boost::property_tree::ptree& metadata, std::size_t firstOffset, BytesFn bytesOf) {
    auto attachments = listedAttachments(metadata);
    std::size_t offset = firstOffset;
    for (std::size_t index = 0; index < attachments.size(); ++index) {
        auto& attachment = attachments[index];
        attachment.offset = offset;
        offset += attachment.length;
        attachment.bytes = bytesOf(attachment.offset, attachment.length);
        if (attachment.sha256.empty() ||
            sha256HexBytes(reinterpret_cast<const unsigned char*>(attachment.bytes.data()), attachment.bytes.size()) != attachment.sha256) {
            throw ContainerError("CORRUPT_PAYLOAD", "The file \"" + (attachment.name.empty() ? std::to_string(index + 1) : attachment.name) + "\" the project keeps is damaged.");
        }
    }
    return attachments;
}

bool isChunkedModelHeader(const boost::property_tree::ptree& metadata) {
    return static_cast<bool>(metadata.get_child_optional("modelChunks")) ||
           static_cast<bool>(metadata.get_child_optional("modelPreludeLength"));
}

struct UnpackedEncryptedChunks {
    std::size_t modelSectionLength = 0;
    boost::property_tree::ptree chunkMetadata;
};

std::optional<UnpackedEncryptedChunks> unpackEncryptedChunkedModel(const std::vector<unsigned char>& modelSection) {
    if (modelSection.size() < encryptedChunkFooterLength) return std::nullopt;
    const auto magicStart = modelSection.size() - encryptedChunkFooterMagic.size();
    if (!std::equal(encryptedChunkFooterMagic.begin(), encryptedChunkFooterMagic.end(), modelSection.begin() + static_cast<std::ptrdiff_t>(magicStart))) {
        return std::nullopt;
    }
    const auto lengthOffset = modelSection.size() - encryptedChunkFooterLength;
    const std::size_t tableLength = (static_cast<std::size_t>(modelSection[lengthOffset]) << 24) |
        (static_cast<std::size_t>(modelSection[lengthOffset + 1]) << 16) |
        (static_cast<std::size_t>(modelSection[lengthOffset + 2]) << 8) |
        static_cast<std::size_t>(modelSection[lengthOffset + 3]);
    if (tableLength == 0 || tableLength + encryptedChunkFooterLength >= modelSection.size()) return std::nullopt;
    const auto tableStart = modelSection.size() - encryptedChunkFooterLength - tableLength;
    try {
        std::string tableText(reinterpret_cast<const char*>(modelSection.data() + tableStart), tableLength);
        auto table = parseJsonTree(tableText, '{');
        if (!isChunkedModelHeader(table)) return std::nullopt;
        return UnpackedEncryptedChunks{tableStart, std::move(table)};
    } catch (...) {
        return std::nullopt;
    }
}

struct ChunkDescriptor {
    std::string kind;
    std::size_t offset = 0;
    std::size_t length = 0;
    std::string sha256;
    bool hasSha256 = false;
};

struct ValidatedChunkTable {
    std::size_t preludeLength = 0;
    std::vector<ChunkDescriptor> chunks;
    std::vector<std::string> extraPreludeRequirements;
};

const std::set<std::string>& validChunkKinds() {
    static const std::set<std::string> kinds{
        "core", "nodes", "edges", "relationshipArrays", "subsystemDefinitions", "resultComponents"
    };
    return kinds;
}

void checkPreludeRequirements(const boost::property_tree::ptree& prelude, std::vector<std::string>& extraRequirements) {
    const auto required = prelude.get_child_optional("requires");
    if (!required) return;
    const auto& known = knownRequirements();
    for (const auto& entry : *required) {
        const auto name = entry.second.empty() ? entry.second.data() : std::string("[invalid]");
        if (!known.contains(name)) {
            throw ContainerError("UNKNOWN_REQUIREMENT",
                "This model requires \"" + name + "\", which this version of Konjugate does not know; open it in a newer version.");
        }
        if (name != "chunkedModel" &&
            std::find(extraRequirements.begin(), extraRequirements.end(), name) == extraRequirements.end()) {
            extraRequirements.push_back(name);
        }
    }
}

template <typename ReadBytesFn, typename Sha256Fn>
ValidatedChunkTable parseAndVerifyChunkTable(
    const boost::property_tree::ptree& metadata,
    std::size_t modelSectionLength,
    bool gzip,
    ReadBytesFn&& readBytesFn,
    Sha256Fn&& sha256Fn) {
    ValidatedChunkTable result;
    if (const auto preludeNode = metadata.get_child_optional("modelPreludeLength")) {
        const auto parsedPrelude = parseStrictUnsigned(*preludeNode);
        if (!parsedPrelude || (gzip && *parsedPrelude == 0)) {
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        }
        result.preludeLength = *parsedPrelude;
    } else if (gzip) {
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
    }

    const auto chunksNode = metadata.get_child_optional("modelChunks");
    if (!chunksNode || chunksNode->empty()) {
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
    }

    std::size_t chunkTotal = 0;
    std::size_t index = 0;
    for (const auto& entryNode : *chunksNode) {
        const auto& entry = entryNode.second;
        const auto kindNode = entry.get_child_optional("kind");
        const auto lengthNode = entry.get_child_optional("length");
        if (!kindNode || !kindNode->empty() || kindNode->data().empty() || !lengthNode) {
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        }
        const auto& kind = kindNode->data();
        if ((index == 0) != (kind == "core")) {
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        }
        const auto parsedLength = parseStrictUnsigned(*lengthNode);
        if (!parsedLength || *parsedLength == 0 || *parsedLength > modelSectionLength - chunkTotal) {
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        }
        ChunkDescriptor descriptor;
        descriptor.kind = kind;
        descriptor.length = *parsedLength;
        if (const auto shaNode = entry.get_child_optional("sha256")) {
            if (!shaNode->empty()) throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
            descriptor.sha256 = shaNode->data();
            descriptor.hasSha256 = true;
        } else if (gzip) {
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        }
        chunkTotal += descriptor.length;
        result.chunks.push_back(std::move(descriptor));
        ++index;
    }

    if (result.preludeLength > 0) {
        if (result.preludeLength >= modelSectionLength ||
            chunkTotal != modelSectionLength - result.preludeLength - 1) {
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
        }
        const auto stopByte = readBytesFn(result.preludeLength, 1);
        if (stopByte.size() != 1 || stopByte[0] != 0) {
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload is damaged.");
        }
        const auto preludeBytes = readBytesFn(0, result.preludeLength);
        const auto preludeJson = modelText(gzip, preludeBytes.data(), preludeBytes.size());
        const auto preludeTree = parseJsonTree(preludeJson, '{');
        checkPreludeRequirements(preludeTree, result.extraPreludeRequirements);
    } else if (chunkTotal != modelSectionLength) {
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
    }

    const auto& allowedKinds = validChunkKinds();
    for (const auto& chunk : result.chunks) {
        if (!allowedKinds.contains(chunk.kind)) {
            throw ContainerError("CORRUPT_PAYLOAD", "Unsupported chunk kind: " + chunk.kind + ".");
        }
    }

    std::size_t offset = result.preludeLength > 0 ? result.preludeLength + 1 : 0;
    for (auto& chunk : result.chunks) {
        chunk.offset = offset;
        if (chunk.hasSha256 && sha256Fn(offset, chunk.length) != chunk.sha256) {
            throw ContainerError("CORRUPT_PAYLOAD", "The project payload is damaged.");
        }
        offset += chunk.length;
    }
    return result;
}

class FileChunkedModelReader final : public ChunkedModelReader {
public:
    FileChunkedModelReader(std::filesystem::path path, std::size_t payloadStart, bool gzip, ValidatedChunkTable table)
        : path_(std::move(path)),
          stream_(path_, std::ios::binary),
          payloadStart_(payloadStart),
          gzip_(gzip),
          table_(std::move(table)) {
        if (!stream_) throw ContainerError("INPUT_NOT_FOUND", "The project file could not be opened.");
    }

    const std::vector<std::string>& extraPreludeRequirements() const override {
        return table_.extraPreludeRequirements;
    }

    std::size_t chunkCount() const override { return table_.chunks.size(); }

    const std::string& chunkKind(std::size_t index) const override { return table_.chunks.at(index).kind; }

    std::string readChunkJson(std::size_t index) override {
        const auto& chunk = table_.chunks.at(index);
        const auto bytes = readExactBytes(stream_, payloadStart_ + chunk.offset, chunk.length);
        return modelText(gzip_, bytes.data(), bytes.size());
    }

private:
    std::filesystem::path path_;
    std::ifstream stream_;
    std::size_t payloadStart_ = 0;
    bool gzip_ = true;
    ValidatedChunkTable table_;
};

class MemoryChunkedModelReader final : public ChunkedModelReader {
public:
    MemoryChunkedModelReader(std::vector<unsigned char> modelSection, bool gzip, ValidatedChunkTable table)
        : modelSection_(std::move(modelSection)), gzip_(gzip), table_(std::move(table)) {}

    const std::vector<std::string>& extraPreludeRequirements() const override {
        return table_.extraPreludeRequirements;
    }

    std::size_t chunkCount() const override { return table_.chunks.size(); }

    const std::string& chunkKind(std::size_t index) const override { return table_.chunks.at(index).kind; }

    std::string readChunkJson(std::size_t index) override {
        const auto& chunk = table_.chunks.at(index);
        return modelText(gzip_, modelSection_.data() + chunk.offset, chunk.length);
    }

private:
    std::vector<unsigned char> modelSection_;
    bool gzip_ = true;
    ValidatedChunkTable table_;
};

}  // namespace

std::string sha256Hex(std::string_view bytes) {
    return sha256HexBytes(reinterpret_cast<const unsigned char*>(bytes.data()), bytes.size());
}

ContainerError::ContainerError(std::string errorCode, const std::string& message)
    : std::runtime_error(message), code(std::move(errorCode)) {}

PtreeModelSource::PtreeModelSource(const boost::property_tree::ptree& document) : document_(document) {}

const boost::property_tree::ptree& PtreeModelSource::core() const { return document_; }

bool PtreeModelSource::hasNodesField() const { return static_cast<bool>(document_.get_child_optional("nodes")); }

bool PtreeModelSource::hasEdgesField() const { return static_cast<bool>(document_.get_child_optional("edges")); }

void PtreeModelSource::forEachNode(const std::function<void(const boost::property_tree::ptree&)>& visit) const {
    if (const auto nodes = document_.get_child_optional("nodes")) {
        for (const auto& entry : *nodes) visit(entry.second);
    }
}

void PtreeModelSource::forEachEdge(const std::function<void(const boost::property_tree::ptree&)>& visit) const {
    if (const auto edges = document_.get_child_optional("edges")) {
        for (const auto& entry : *edges) visit(entry.second);
    }
}

void PtreeModelSource::forEachRelationshipArray(const std::function<void(const boost::property_tree::ptree&)>& visit) const {
    if (const auto arrays = document_.get_child_optional("relationshipArrays")) {
        for (const auto& entry : *arrays) visit(entry.second);
    }
}

void PtreeModelSource::forEachTree(const std::function<void(const boost::property_tree::ptree&)>& visit) const {
    visit(document_);
}

ChunkedModelSource::ChunkedModelSource(ChunkedModelReader& reader) : reader_(reader), verified_(reader.chunkCount(), false) {
    if (reader_.chunkCount() == 0 || reader_.chunkKind(0) != "core") {
        throw ContainerError("CORRUPT_PAYLOAD", "The project payload sections are damaged.");
    }
    auto coreJson = reader_.readChunkJson(0);
    core_ = parseJsonTree(coreJson, '{');
    std::string().swap(coreJson);
    verified_[0] = true;

    const auto& extra = reader_.extraPreludeRequirements();
    if (!extra.empty()) {
        auto existing = core_.get_child_optional("requires");
        boost::property_tree::ptree merged;
        std::set<std::string> seen;
        if (existing) {
            for (const auto& entry : *existing) {
                merged.push_back(entry);
                if (entry.second.empty()) seen.insert(entry.second.data());
            }
        }
        for (const auto& requirement : extra) {
            if (seen.insert(requirement).second) {
                merged.push_back(std::make_pair(std::string(), boost::property_tree::ptree(requirement)));
            }
        }
        core_.put_child("requires", merged);
    }
}

const boost::property_tree::ptree& ChunkedModelSource::core() const { return core_; }

bool ChunkedModelSource::hasChunkKind(const std::string& kind) const {
    for (std::size_t index = 1; index < reader_.chunkCount(); ++index) {
        if (reader_.chunkKind(index) == kind) return true;
    }
    return false;
}

bool ChunkedModelSource::hasNodesField() const {
    return static_cast<bool>(core_.get_child_optional("nodes")) || hasChunkKind("nodes");
}

bool ChunkedModelSource::hasEdgesField() const {
    return static_cast<bool>(core_.get_child_optional("edges")) || hasChunkKind("edges");
}

void ChunkedModelSource::visitKind(const std::string& kind, const std::function<void(const boost::property_tree::ptree&)>& visit) const {
    if (const auto inlineArray = core_.get_child_optional(kind)) {
        for (const auto& entry : *inlineArray) visit(entry.second);
    }
    std::vector<std::size_t> indexes;
    for (std::size_t index = 1; index < reader_.chunkCount(); ++index) {
        if (reader_.chunkKind(index) == kind) indexes.push_back(index);
    }
    // Each chunk is read and parsed, its items visited, and its tree dropped. Every pass over a kind reads its chunks again (a parsed
    // tree takes about ten times its text, so keeping them would hold the whole model's tree); the next chunk is read and parsed on
    // another thread while this one's items are visited, so that reading overlaps the pass's own work, and at most two chunks' trees
    // are held at once.
    // A tree is handed on by pointer: a ptree has no move constructor, so passing one by value copies it whole.
#if defined(__EMSCRIPTEN__) && !defined(__EMSCRIPTEN_PTHREADS__)
    for (const auto index : indexes) {
        const auto arrayTree = parseChunk(index);
        for (const auto& entry : *arrayTree) visit(entry.second);
    }
#else
    std::future<std::unique_ptr<boost::property_tree::ptree>> next;
    for (std::size_t place = 0; place < indexes.size(); ++place) {
        auto arrayTree = place == 0 ? parseChunk(indexes[place]) : next.get();
        if (place + 1 < indexes.size()) next = std::async(std::launch::async, [this, index = indexes[place + 1]] { return parseChunk(index); });
        for (const auto& entry : *arrayTree) visit(entry.second);
    }
#endif
}

std::unique_ptr<boost::property_tree::ptree> ChunkedModelSource::parseChunk(std::size_t index) const {
    std::string json = readChunk(index);
    auto tree = std::make_unique<boost::property_tree::ptree>();
    {
        auto parsed = parseJsonTree(json, '[');
        std::string().swap(json);
        tree->swap(parsed);
    }
    return tree;
}

void ChunkedModelSource::forEachNode(const std::function<void(const boost::property_tree::ptree&)>& visit) const {
    visitKind("nodes", visit);
}

void ChunkedModelSource::forEachEdge(const std::function<void(const boost::property_tree::ptree&)>& visit) const {
    visitKind("edges", visit);
}

void ChunkedModelSource::forEachRelationshipArray(const std::function<void(const boost::property_tree::ptree&)>& visit) const {
    visitKind("relationshipArrays", visit);
}

void ChunkedModelSource::forEachTree(const std::function<void(const boost::property_tree::ptree&)>& visit) const {
    visit(core_);
    for (std::size_t index = 1; index < reader_.chunkCount(); ++index) {
        visit(*parseChunk(index));
    }
}

std::string ChunkedModelSource::readChunk(std::size_t index) const {
    const std::lock_guard lock(mutex_);
    verified_[index] = true;
    return reader_.readChunkJson(index);
}

void ChunkedModelSource::verifyAllChunks() const {
    for (std::size_t index = 1; index < reader_.chunkCount(); ++index) {
        {
            const std::lock_guard lock(mutex_);
            if (verified_[index]) continue;
        }
        parseChunk(index);
    }
}

ProjectInspection inspectProject(const std::filesystem::path& path) {
    std::ifstream stream;
    const auto parsed = parseContainerHeader(path, stream);
    return {parsed.format, parsed.version, static_cast<bool>(parsed.flags & encryptedFlag)};
}

OpenedProject openProject(const std::filesystem::path& path, const std::string& password) {
    std::ifstream stream;
    const auto parsed = parseContainerHeader(path, stream);
    const auto compression = parsed.metadata.get<std::string>("compression", "");
    const bool gzip = (parsed.flags & gzipFlag) && compression == "gzip";
    const bool stored = !(parsed.flags & gzipFlag) && compression == "none";
    if (!gzip && !stored) {
        throw ContainerError("UNSUPPORTED_COMPRESSION", "The project does not use gzip compression.");
    }

    OpenedProject result;
    result.format = parsed.format;
    result.version = parsed.version;
    result.encrypted = static_cast<bool>(parsed.flags & encryptedFlag);

    if (result.encrypted) {
        auto plaintext = decrypt(parsed, stream, password);
        const auto [modelPayloadLength, totalResultLength] = validatedSectionLengths(parsed.metadata, plaintext.size());
        result.attachments = checkedAttachments(parsed.metadata, modelPayloadLength + totalResultLength,
            [&](std::size_t offset, std::size_t length) { return std::string(reinterpret_cast<const char*>(plaintext.data() + offset), length); });
        plaintext.resize(modelPayloadLength);
        if (auto unpacked = unpackEncryptedChunkedModel(plaintext)) {
            auto table = parseAndVerifyChunkTable(
                unpacked->chunkMetadata,
                unpacked->modelSectionLength,
                gzip,
                [&](std::size_t offset, std::size_t length) -> std::vector<unsigned char> {
                    return {plaintext.begin() + static_cast<std::ptrdiff_t>(offset),
                            plaintext.begin() + static_cast<std::ptrdiff_t>(offset + length)};
                },
                [&](std::size_t offset, std::size_t length) -> std::string {
                    return sha256HexBytes(plaintext.data() + offset, length);
                });
            plaintext.resize(unpacked->modelSectionLength);
            result.chunked = true;
            result.chunks = std::make_unique<MemoryChunkedModelReader>(std::move(plaintext), gzip, std::move(table));
            return result;
        }
        result.chunked = false;
        result.json = modelText(gzip, plaintext.data(), modelPayloadLength);
        return result;
    }

    const auto payloadLength = parsed.fileSize - parsed.payloadStart;
    const auto [modelPayloadLength, totalResultLength] = validatedSectionLengths(parsed.metadata, payloadLength);
    result.attachments = checkedAttachments(parsed.metadata, modelPayloadLength + totalResultLength,
        [&](std::size_t offset, std::size_t length) {
            const auto bytes = readExactBytes(stream, parsed.payloadStart + offset, length);
            return std::string(bytes.begin(), bytes.end());
        });
    if (isChunkedModelHeader(parsed.metadata)) {
        auto table = parseAndVerifyChunkTable(
            parsed.metadata,
            modelPayloadLength,
            gzip,
            [&](std::size_t offset, std::size_t length) -> std::vector<unsigned char> {
                return readExactBytes(stream, parsed.payloadStart + offset, length);
            },
            [&](std::size_t offset, std::size_t length) -> std::string {
                return sha256HexStream(stream, parsed.payloadStart + offset, length);
            });
        result.chunked = true;
        result.chunks = std::make_unique<FileChunkedModelReader>(path, parsed.payloadStart, gzip, std::move(table));
        return result;
    }

    const auto modelBytes = readExactBytes(stream, parsed.payloadStart, modelPayloadLength);
    result.chunked = false;
    result.json = modelText(gzip, modelBytes.data(), modelBytes.size());
    return result;
}

ProjectPayload readProject(const std::filesystem::path& path, const std::string& password) {
    auto opened = openProject(path, password);
    if (opened.chunked) {
        throw ContainerError("CHUNKED_MODEL", "The project is stored in chunks and must be opened with openProject().");
    }
    return {std::move(opened.json), std::move(opened.format), opened.version, opened.encrypted};
}

}
