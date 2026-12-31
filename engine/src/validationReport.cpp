/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "validationReport.hpp"
#include "engineProtocol.pb.h"
#include "messageArgumentsProtocol.hpp"
#include <fstream>

namespace konjugate {
namespace {
void atomicWrite(const std::filesystem::path& path, const std::string& bytes) {
    const auto temporary = path.string() + ".tmp";
    std::ofstream stream(temporary, std::ios::binary | std::ios::trunc);
    if (!stream) throw std::runtime_error("The report file could not be created.");
    stream << bytes;
    stream.close();
    std::error_code error;
    std::filesystem::rename(temporary, path, error);
    if (error) {
        std::filesystem::remove(path, error);
        std::filesystem::rename(temporary, path);
    }
}
}

// Binary protobuf, not JSON -- see protocol/engineProtocol.proto's ValidationReport message.
void writeValidationReport(const std::filesystem::path& path, const ValidationResult& result) {
    protocol::ValidationReport message;
    message.set_report_version(1);
    message.set_engine_version("0.2.0");
    message.set_valid(result.valid);
    message.mutable_summary()->set_nodes(result.nodeCount);
    message.mutable_summary()->set_edges(result.edgeCount);
    for (const auto& item : result.issues) {
        auto* entry = message.add_issues();
        entry->set_code(item.code);
        entry->set_severity(item.severity);
        entry->set_message(item.message);
        entry->mutable_location()->set_kind(item.location.kind);
        entry->mutable_location()->set_entity_id(item.location.entityId);
        entry->mutable_location()->set_field(item.location.field);
        if (item.attributedParameter) {
            auto* attributed = entry->mutable_attributed_parameter();
            attributed->set_kind(item.attributedParameter->kind);
            attributed->set_owner_id(item.attributedParameter->ownerId);
            attributed->set_parameter_id(item.attributedParameter->parameterId);
        }
        writeMessageArguments(item.arguments, entry->mutable_arguments());
        for (const auto& chain : item.derivedChains) {
            auto* report = entry->add_derived_chains();
            report->set_label(chain.label);
            report->set_owner_kind(chain.ownerKind);
            report->set_owner_id(chain.ownerId);
            report->set_condition_id(chain.conditionId);
            report->set_state_id(chain.stateId);
            for (const auto& level : chain.levels) {
                auto* written = report->add_levels();
                written->set_math_json(level.mathJson);
                written->set_shown_math_json(level.shownMathJson);
                for (const auto& state : level.moves) written->add_moves(state);
            }
            for (const auto& [state, rate] : chain.rates) {
                auto* written = report->add_rates();
                written->set_state_id(state);
                written->set_math_json(rate);
            }
            for (const auto& state : chain.startsNear) report->add_starts_near(state);
        }
    }
    atomicWrite(path, message.SerializeAsString());
}

void writeInspectionReport(const std::filesystem::path& path, const std::string& format, unsigned version, bool encrypted) {
    protocol::InspectionReport message;
    message.set_report_version(1);
    message.set_format(format);
    message.set_container_version(version);
    message.set_encrypted(encrypted);
    atomicWrite(path, message.SerializeAsString());
}

}
