/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#include "validationReport.hpp"
#include "engineProtocol.pb.h"
#include "jsonText.hpp"
#include "messageArgumentsProtocol.hpp"
#include <google/protobuf/descriptor.h>
#include <google/protobuf/message.h>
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

// The report as protocol/engineProtocol.proto's ValidationReport message.
namespace {
protocol::ValidationReport validationReportMessage(const ValidationResult& result) {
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
    return message;
}

// A message as the app reads it (src/reportProtocol.mjs: protobufjs's toObject with defaults and arrays): its repeated fields first, then
// every other field outside a oneof with its value (a message field null when it is not there), then the oneof fields that are set, each
// in the order the protocol declares them, numbers as numbers.
jsonText::Value objectOf(const google::protobuf::Message& message) {
    using google::protobuf::FieldDescriptor;
    const auto* descriptor = message.GetDescriptor();
    const auto* reflection = message.GetReflection();
    const auto scalar = [&](const FieldDescriptor* field, int index) {
        const bool repeated = index >= 0;
        switch (field->cpp_type()) {
        case FieldDescriptor::CPPTYPE_INT32: return jsonText::Value::ofNumber(repeated ? reflection->GetRepeatedInt32(message, field, index) : reflection->GetInt32(message, field));
        case FieldDescriptor::CPPTYPE_INT64: return jsonText::Value::ofNumber(static_cast<double>(repeated ? reflection->GetRepeatedInt64(message, field, index) : reflection->GetInt64(message, field)));
        case FieldDescriptor::CPPTYPE_UINT32: return jsonText::Value::ofNumber(repeated ? reflection->GetRepeatedUInt32(message, field, index) : reflection->GetUInt32(message, field));
        case FieldDescriptor::CPPTYPE_UINT64: return jsonText::Value::ofNumber(static_cast<double>(repeated ? reflection->GetRepeatedUInt64(message, field, index) : reflection->GetUInt64(message, field)));
        case FieldDescriptor::CPPTYPE_DOUBLE: return jsonText::Value::ofNumber(repeated ? reflection->GetRepeatedDouble(message, field, index) : reflection->GetDouble(message, field));
        case FieldDescriptor::CPPTYPE_FLOAT: return jsonText::Value::ofNumber(repeated ? reflection->GetRepeatedFloat(message, field, index) : reflection->GetFloat(message, field));
        case FieldDescriptor::CPPTYPE_BOOL: return jsonText::Value::ofBoolean(repeated ? reflection->GetRepeatedBool(message, field, index) : reflection->GetBool(message, field));
        case FieldDescriptor::CPPTYPE_ENUM: return jsonText::Value::ofNumber(repeated ? reflection->GetRepeatedEnumValue(message, field, index) : reflection->GetEnumValue(message, field));
        case FieldDescriptor::CPPTYPE_STRING: return jsonText::Value::ofString(repeated ? reflection->GetRepeatedString(message, field, index) : reflection->GetString(message, field));
        case FieldDescriptor::CPPTYPE_MESSAGE:
            if (repeated) return objectOf(reflection->GetRepeatedMessage(message, field, index));
            return reflection->HasField(message, field) ? objectOf(reflection->GetMessage(message, field)) : jsonText::Value{};
        }
        return jsonText::Value{};
    };
    auto object = jsonText::Value::object();
    for (int index = 0; index < descriptor->field_count(); ++index) {
        const auto* field = descriptor->field(index);
        if (!field->is_repeated()) continue;
        auto items = jsonText::Value::array();
        for (int item = 0; item < reflection->FieldSize(message, field); ++item) items.items.push_back(scalar(field, item));
        object.set(std::string(field->json_name()), std::move(items));
    }
    for (int index = 0; index < descriptor->field_count(); ++index) {
        const auto* field = descriptor->field(index);
        if (!field->is_repeated() && !field->containing_oneof()) object.set(std::string(field->json_name()), scalar(field, -1));
    }
    for (int index = 0; index < descriptor->field_count(); ++index) {
        const auto* field = descriptor->field(index);
        if (!field->is_repeated() && field->containing_oneof() && reflection->HasField(message, field)) object.set(std::string(field->json_name()), scalar(field, -1));
    }
    return object;
}
}

// Binary protobuf, the report the app reads (validateWithEngine in src/engineAdapter.mjs).
void writeValidationReport(const std::filesystem::path& path, const ValidationResult& result) {
    atomicWrite(path, validationReportMessage(result).SerializeAsString());
}

std::string validationReportJson(const ValidationResult& result) {
    return jsonText::stringify(objectOf(validationReportMessage(result)), 2);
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
