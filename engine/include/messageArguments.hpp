/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include <optional>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace konjugate {

// A value an English message puts into its sentence, kept beside it so the app can say the sentence in the person's language
// (docs/proposals/i18n.md, Engine messages; MessageArgument in protocol/engineProtocol.proto). The engine stays English: its
// sentence is what the CLI and the logs show, and what the app shows for a code or a value it does not know. Several arguments
// of one name are a list, in their order.
struct MessageArgument {
    std::string name;
    std::optional<double> number;
    // The text; for a part of the model, the name the English sentence gave it.
    std::string text;
    // A part of the model, for the app to name as the person sees it: node, edge, state, parameter, sharedParameter, sourceTerm,
    // nodeProgram (a node's program, by its node's id), runConfiguration, or part (an edge or a source term: ids are the project's
    // own, so the id says which), and its id.
    std::string entityKind;
    std::string entityId;
};

// The arguments of one message, added as its sentence is written. Conventions, so the app reads every code alike: `variant`
// names which wording a code has, where it has several; an optional part is a flag; a list is its items under one name, at most
// the three the English names, with `<name>Count` the whole count; a part of the model is an entity. For example
// issue.arguments.variant("missingParameter").entity("node", "node", id, name).number("limit", 12).
struct MessageArguments {
    std::vector<MessageArgument> items;

    MessageArguments& text(std::string name, std::string value) {
        items.push_back({std::move(name), std::nullopt, std::move(value), {}, {}});
        return *this;
    }
    MessageArguments& number(std::string name, double value) {
        items.push_back({std::move(name), value, {}, {}, {}});
        return *this;
    }
    MessageArguments& entity(std::string name, std::string kind, std::string id, std::string label) {
        items.push_back({std::move(name), std::nullopt, std::move(label), std::move(kind), std::move(id)});
        return *this;
    }
    // Which of a code's wordings the sentence is, where one code has several.
    MessageArguments& variant(std::string value) { return text("variant", std::move(value)); }
    // Whether an optional part of the sentence is there ("true" or "false"), so a message chooses by a value rather than by one
    // being left out, which the app reads as a value missing.
    MessageArguments& flag(std::string name, bool value) { return text(std::move(name), value ? "true" : "false"); }
    [[nodiscard]] bool empty() const noexcept { return items.empty(); }
};

// What an error is, as a code and the values of its sentence (RunFailure in protocol/engineProtocol.proto), beside its English: a
// base of CodedError, and of an error of another kind that says it too (ProgramOutOfDomain, an integrator's stage rejection). An
// empty code says nothing.
class MessageCode {
public:
    MessageCode() = default;
    MessageCode(std::string code, MessageArguments arguments) : code_(std::move(code)), arguments_(std::move(arguments)) {}
    virtual ~MessageCode() = default;
    [[nodiscard]] const std::string& code() const noexcept { return code_; }
    [[nodiscard]] const MessageArguments& arguments() const noexcept { return arguments_; }

private:
    std::string code_;
    MessageArguments arguments_;
};

// An error the engine stops on that says what it is as a code and arguments as well as in English: what() is the English, as
// every other error's.
class CodedError : public std::runtime_error, public MessageCode {
public:
    CodedError(std::string code, const std::string& message, MessageArguments arguments = {})
        : std::runtime_error(message), MessageCode(std::move(code), std::move(arguments)) {}
};

}
