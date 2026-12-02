/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include "engineProtocol.pb.h"
#include "messageArguments.hpp"

namespace konjugate {

// A message's arguments as protocol::MessageArgument, for a report, a result file or an event.
inline void writeMessageArguments(const MessageArguments& arguments, google::protobuf::RepeatedPtrField<protocol::MessageArgument>* output) {
    for (const auto& argument : arguments.items) {
        auto* entry = output->Add();
        entry->set_name(argument.name);
        if (argument.number) entry->set_number(*argument.number);
        else entry->set_text(argument.text);
        if (!argument.entityKind.empty()) {
            entry->set_entity_kind(argument.entityKind);
            entry->set_entity_id(argument.entityId);
        }
    }
}

}
