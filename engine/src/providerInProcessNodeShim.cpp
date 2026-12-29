/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "konjugate/relationshipProvider.hpp"
#include "konjugate/providerInProcessAbi.hpp"

#include <algorithm>
#include <cstring>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace {

// Mirrors providerInProcessShim.cpp exactly (see that file's comments for the full rationale):
// no C++ exception is ever allowed to cross the C ABI boundary, so every entry point below
// catches internally and reports failure through the vtable's return values/lastError() instead.
//
// Unlike the relationship shim, a NodeProvider is explicitly stateful (it declares checkpoint()/
// restore()), and one compiled artifact can back MULTIPLE bound Konjugate node instances sharing
// the same source/provider process key (e.g. two different nodes importing the identical FMU) --
// so, unlike RelationshipProvider (stateless by design, one shared object is safe), each instance
// here gets its OWN freshly constructed NodeProvider object rather than sharing one.

thread_local std::string g_createError;

struct InstanceBinding {
    std::vector<std::size_t> keyIndexes;
    std::unique_ptr<konjugate::sdk::v1::NodeProvider> provider;
    // Filled by requestCheckpoint()'s "query" call and read back by its matching "fill" half --
    // per-instance (not shared) so two instances' in-flight checkpoint sequences on the same
    // artifact can never cross-contaminate, even though the engine serializes calls with a mutex.
    std::vector<std::byte> pendingCheckpoint;
};

struct ShimState {
    // Fixed per artifact, exactly like inputCount()/inputKey() already are: populated once from a
    // throwaway probe instance in create() (constructed and immediately discarded -- describe()
    // must not depend on initialize() having run), never from any bound instance's own object.
    konjugate::sdk::v1::NodeProviderDescription description;
    std::map<std::uint64_t, InstanceBinding> instanceBindings;
    std::string lastError;
    std::vector<std::string_view> inputKeys;
    std::vector<double> scratchValues;
    // Each output key and the first declared output with it, and whether no two share a key (placeOutputs): built once in create().
    std::unordered_map<std::string, std::size_t> outputIndexes;
    bool outputKeysDistinct = false;
    // The node's settings, "{}" for none (create_with_settings); seen by every instance made, as by the probe.
    std::string settings = "{}";
    // The ports as JSON (konjugate_in_process_node_ports_v1), made when first asked.
    std::string portsJson;
    // Whether the program is a node with events (konjugate::sdk::v1::NodeWithEvents), and how many event indicators it has, read from
    // the probe in create().
    bool withEvents = false;
    std::uint32_t indicatorCount = 0;
    // Whether it gives its derivatives (NodeWithEvents::providesJacobian), read from the probe too.
    bool providesJacobian = false;
};

// Sets programSettings() for the duration of a createNodeProvider() call, and puts back what was there.
class SettingsScope {
public:
    explicit SettingsScope(const std::string& settings) : previous_(konjugate::sdk::v1::programSettingsStorage()) {
        konjugate::sdk::v1::programSettingsStorage() = settings;
    }
    ~SettingsScope() { konjugate::sdk::v1::programSettingsStorage() = previous_; }
    SettingsScope(const SettingsScope&) = delete;
    SettingsScope& operator=(const SettingsScope&) = delete;
private:
    std::string previous_;
};

ShimState& state(void* self) { return *static_cast<ShimState*>(self); }

void* createFor(const char* settingsJson) {
    try {
        auto shimState = std::make_unique<ShimState>();
        if (settingsJson && *settingsJson) shimState->settings = settingsJson;
        const SettingsScope scope(shimState->settings);
        const auto probe = createNodeProvider();
        if (!probe) {
            g_createError = "createNodeProvider returned null.";
            return nullptr;
        }
        shimState->description = probe->describe();
        const auto* events = dynamic_cast<konjugate::sdk::v1::NodeWithEvents*>(probe.get());
        shimState->withEvents = events != nullptr;
        if (events) shimState->indicatorCount = static_cast<std::uint32_t>(events->eventIndicatorCount());
        if (events) shimState->providesJacobian = events->providesJacobian();
        shimState->inputKeys.reserve(shimState->description.inputs.size());
        for (const auto& input : shimState->description.inputs) shimState->inputKeys.push_back(input.key);
        shimState->scratchValues.assign(shimState->description.inputs.size(), 0.0);
        const auto& outputs = shimState->description.outputs;
        shimState->outputIndexes.reserve(outputs.size());
        for (std::size_t index = 0; index < outputs.size(); ++index) shimState->outputIndexes.emplace(outputs[index].key, index);
        shimState->outputKeysDistinct = shimState->outputIndexes.size() == outputs.size();
        return shimState.release();
    } catch (const std::exception& error) {
        g_createError = error.what();
        return nullptr;
    } catch (...) {
        g_createError = "createNodeProvider threw a non-standard exception.";
        return nullptr;
    }
}

void* create() { return createFor(nullptr); }

void destroy(void* self) { delete static_cast<ShimState*>(self); } // NOLINT(cppcoreguidelines-owning-memory)

std::uint32_t inputCount(void* self) {
    return static_cast<std::uint32_t>(state(self).description.inputs.size());
}

const char* inputKey(void* self, std::uint32_t index) {
    return state(self).description.inputs.at(index).key.c_str();
}

std::uint32_t outputCount(void* self) {
    return static_cast<std::uint32_t>(state(self).description.outputs.size());
}

const char* outputKey(void* self, std::uint32_t index) {
    return state(self).description.outputs.at(index).key.c_str();
}

bool initializeInstance(void* self, std::uint64_t instanceId,
                        const char* const* inputKeys, std::uint32_t inputKeyCount) {
    auto& shimState = state(self);
    try {
        InstanceBinding binding;
        for (std::uint32_t index = 0; index < inputKeyCount; ++index) {
            const std::string_view key = inputKeys[index];
            const auto& inputs = shimState.description.inputs;
            const auto found = std::find_if(inputs.begin(), inputs.end(),
                [&](const auto& port) { return port.key == key; });
            if (found == inputs.end()) {
                throw std::runtime_error("In-process node instance binding references an unknown input key: " + std::string(key));
            }
            binding.keyIndexes.push_back(static_cast<std::size_t>(found - inputs.begin()));
        }
        {
            const SettingsScope scope(shimState.settings);
            binding.provider = createNodeProvider();
        }
        if (!binding.provider) throw std::runtime_error("createNodeProvider returned null for a new instance.");
        binding.provider->initialize({instanceId, shimState.settings});
        shimState.instanceBindings[instanceId] = std::move(binding);
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "initializeInstance threw a non-standard exception.";
        return false;
    }
}

// The instance's binding, its inputs placed in the provider's declared order (in shimState.scratchValues).
InstanceBinding& bindInputs(ShimState& shimState, std::uint64_t instanceId, const double* inputs, std::uint32_t inputCountArg,
                            std::uint32_t outValueCount) {
    const auto found = shimState.instanceBindings.find(instanceId);
    if (found == shimState.instanceBindings.end()) {
        throw std::runtime_error("In-process node evaluation references an uninitialized instance.");
    }
    if (outValueCount != shimState.description.outputs.size()) {
        throw std::runtime_error("In-process node evaluation was given a mismatched output buffer size.");
    }
    auto& binding = found->second;
    std::fill(shimState.scratchValues.begin(), shimState.scratchValues.end(), 0.0);
    for (std::size_t index = 0; index < binding.keyIndexes.size() && index < inputCountArg; ++index) {
        shimState.scratchValues[binding.keyIndexes[index]] = inputs[index];
    }
    return binding;
}

// The provider is free to name gradients in any order (and to omit an output it did not
// contribute to this step, defaulting it to 0), so results are placed by matching key
// against description.outputs rather than assumed positional -- through the index create() built, trying the gradient's own place first.
void placeOutputs(const ShimState& shimState, const konjugate::sdk::v1::NodeOutputCollector& output, double* outValues, std::uint32_t outValueCount) {
    std::fill(outValues, outValues + outValueCount, 0.0);
    const auto& gradients = output.gradients();
    const auto& outputs = shimState.description.outputs;
    for (std::size_t position = 0; position < gradients.size(); ++position) {
        const auto& [key, value] = gradients[position];
        std::size_t matched = position;
        if (!shimState.outputKeysDistinct || position >= outputs.size() || outputs[position].key != key) {
            const auto found = shimState.outputIndexes.find(key);
            if (found == shimState.outputIndexes.end()) {
                throw std::runtime_error("Node provider produced an undeclared output key: " + key);
            }
            matched = found->second;
        }
        outValues[matched] += value;
    }
}

bool evaluateInstance(void* self, std::uint64_t instanceId, double simulationTime, double stepSize,
                      const double* inputs, std::uint32_t inputCountArg,
                      double* outValues, std::uint32_t outValueCount) {
    auto& shimState = state(self);
    try {
        auto& binding = bindInputs(shimState, instanceId, inputs, inputCountArg, outValueCount);
        konjugate::sdk::v1::NodeOutputCollector output;
        binding.provider->evaluate(
            {simulationTime, stepSize, {shimState.scratchValues, shimState.inputKeys}}, output);
        placeOutputs(shimState, output, outValues, outValueCount);
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "evaluateInstance threw a non-standard exception.";
        return false;
    }
}

bool requestCheckpoint(void* self, std::uint64_t instanceId,
                      std::uint8_t* buffer, std::uint32_t bufferCapacity, std::uint32_t* outSize) {
    auto& shimState = state(self);
    try {
        const auto found = shimState.instanceBindings.find(instanceId);
        if (found == shimState.instanceBindings.end()) {
            throw std::runtime_error("In-process node checkpoint references an uninitialized instance.");
        }
        auto& binding = found->second;
        if (buffer == nullptr) {
            // Query call: (re)compute the checkpoint now and cache it for the matching fill call,
            // rather than computing it twice -- checkpoint() may not be cheap or side-effect-free
            // to call repeatedly (an FMU's fmi2GetFMUstate, say, allocates on the vendor side).
            binding.pendingCheckpoint = binding.provider->checkpoint();
            *outSize = static_cast<std::uint32_t>(binding.pendingCheckpoint.size());
            return true;
        }
        if (bufferCapacity < binding.pendingCheckpoint.size()) {
            throw std::runtime_error("In-process node checkpoint buffer is smaller than the queried size.");
        }
        std::memcpy(buffer, binding.pendingCheckpoint.data(), binding.pendingCheckpoint.size());
        *outSize = static_cast<std::uint32_t>(binding.pendingCheckpoint.size());
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "requestCheckpoint threw a non-standard exception.";
        return false;
    }
}

bool requestRestore(void* self, std::uint64_t instanceId, const std::uint8_t* payload, std::uint32_t payloadSize) {
    auto& shimState = state(self);
    try {
        const auto found = shimState.instanceBindings.find(instanceId);
        if (found == shimState.instanceBindings.end()) {
            throw std::runtime_error("In-process node restore references an uninitialized instance.");
        }
        std::vector<std::byte> bytes(payloadSize);
        std::memcpy(bytes.data(), payload, payloadSize);
        found->second.provider->restore(bytes);
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "requestRestore threw a non-standard exception.";
        return false;
    }
}

const char* lastError(void* self) {
    if (!self) return g_createError.c_str();
    return state(self).lastError.c_str();
}

void shutdownProvider(void* self) {
    auto& shimState = state(self);
    for (auto& [instanceId, binding] : shimState.instanceBindings) {
        try {
            binding.provider->shutdown();
        } catch (...) {} // NOLINT(bugprone-empty-catch)
    }
}

constexpr KonjugateInProcessNodeProviderV1 kVtable{
    &create,
    &destroy,
    &inputCount,
    &inputKey,
    &outputCount,
    &outputKey,
    &initializeInstance,
    &evaluateInstance,
    &requestCheckpoint,
    &requestRestore,
    &lastError,
    &shutdownProvider,
};

} // anonymous namespace

extern "C" KONJUGATE_IN_PROCESS_EXPORT const KonjugateInProcessNodeProviderV1* konjugate_in_process_node_provider_v1() {
    return &kVtable;
}

// NodeProvider::initialOutputs, through the optional entry point beside the vtable (providerInProcessAbi.hpp).
extern "C" KONJUGATE_IN_PROCESS_EXPORT bool konjugate_in_process_node_initial_outputs_v1(void* self, std::uint64_t instanceId, double simulationTime,
    const double* inputs, std::uint32_t inputCountArg, double* outValues, std::uint32_t outValueCount, std::int32_t* given) {
    auto& shimState = state(self);
    try {
        auto& binding = bindInputs(shimState, instanceId, inputs, inputCountArg, outValueCount);
        konjugate::sdk::v1::NodeOutputCollector output;
        const bool has = binding.provider->initialOutputs({simulationTime, 0.0, {shimState.scratchValues, shimState.inputKeys}}, output);
        *given = has ? 1 : 0;
        if (has) placeOutputs(shimState, output, outValues, outValueCount);
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "initialOutputs threw a non-standard exception.";
        return false;
    }
}

// The artifact made for one node's settings, through the optional entry point beside the vtable (providerInProcessAbi.hpp).
extern "C" KONJUGATE_IN_PROCESS_EXPORT void* konjugate_in_process_node_create_with_settings_v1(const char* settingsJson) {
    return createFor(settingsJson);
}

namespace {

void appendJsonString(std::string& out, std::string_view text) {
    out += '"';
    for (const char character : text) {
        switch (character) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(character) < 0x20) {
                    constexpr const char* digits = "0123456789abcdef";
                    out += "\\u00";
                    out += digits[(static_cast<unsigned char>(character) >> 4) & 0xF];
                    out += digits[static_cast<unsigned char>(character) & 0xF];
                } else {
                    out += character;
                }
        }
    }
    out += '"';
}

void appendPorts(std::string& out, const std::vector<konjugate::sdk::v1::ScalarPort>& ports) {
    out += '[';
    for (std::size_t index = 0; index < ports.size(); ++index) {
        if (index) out += ',';
        out += "{\"key\":";
        appendJsonString(out, ports[index].key);
        out += ",\"name\":";
        appendJsonString(out, ports[index].name);
        out += ",\"unit\":";
        appendJsonString(out, ports[index].unit);
        out += '}';
    }
    out += ']';
}

} // anonymous namespace

// The ports with their names and units, through the optional entry point beside the vtable (providerInProcessAbi.hpp).
extern "C" KONJUGATE_IN_PROCESS_EXPORT const char* konjugate_in_process_node_ports_v1(void* self) {
    auto& shimState = state(self);
    if (shimState.portsJson.empty()) {
        std::string json = "{\"inputs\":";
        appendPorts(json, shimState.description.inputs);
        json += ",\"outputs\":";
        appendPorts(json, shimState.description.outputs);
        // Said only when it declines, so a program that keeps its state answers as before.
        if (!shimState.description.checkpoints) json += ",\"checkpoints\":false";
        if (!shimState.description.remembers) json += ",\"remembers\":false";
        json += '}';
        shimState.portsJson = std::move(json);
    }
    return shimState.portsJson.c_str();
}

namespace {

std::int32_t nodeWithEvents(void* self) { return state(self).withEvents ? 1 : 0; }

bool nodeAcceptedStep(void* self, std::uint64_t instanceId, double time, const double* inputs, std::uint32_t inputCountArg, std::int32_t* outcome) {
    auto& shimState = state(self);
    try {
        auto& binding = bindInputs(shimState, instanceId, inputs, inputCountArg, static_cast<std::uint32_t>(shimState.description.outputs.size()));
        auto* events = dynamic_cast<konjugate::sdk::v1::NodeWithEvents*>(binding.provider.get());
        if (!events) throw std::runtime_error("This node program is not a node with events.");
        const auto answer = events->acceptedStep({time, 0.0, {shimState.scratchValues, shimState.inputKeys}});
        *outcome = (answer.eventNeeded ? 1 : 0) | (answer.terminate ? 2 : 0);
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "acceptedStep threw a non-standard exception.";
        return false;
    }
}

konjugate::sdk::v1::NodeWithEvents& eventsOf(InstanceBinding& binding) {
    auto* events = dynamic_cast<konjugate::sdk::v1::NodeWithEvents*>(binding.provider.get());
    if (!events) throw std::runtime_error("This node program is not a node with events.");
    return *events;
}

std::uint32_t nodeIndicatorCount(void* self) { return state(self).indicatorCount; }

bool nodeIndicators(void* self, std::uint64_t instanceId, double time, const double* inputs, std::uint32_t inputCountArg, double* values, std::uint32_t count) {
    auto& shimState = state(self);
    try {
        auto& binding = bindInputs(shimState, instanceId, inputs, inputCountArg, static_cast<std::uint32_t>(shimState.description.outputs.size()));
        if (count != shimState.indicatorCount) throw std::runtime_error("In-process node event indicators were asked for with a mismatched count.");
        std::fill(values, values + count, 0.0);
        eventsOf(binding).eventIndicators({time, 0.0, {shimState.scratchValues, shimState.inputKeys}}, values);
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "eventIndicators threw a non-standard exception.";
        return false;
    }
}

std::int32_t outcomeBits(const konjugate::sdk::v1::EventUpdateOutcome& outcome) {
    return (outcome.took ? 1 : 0) | (outcome.statesChanged ? 2 : 0) | (outcome.terminate ? 4 : 0);
}

std::int32_t outcomeBitsWithNominals(const konjugate::sdk::v1::EventUpdateOutcome& outcome) {
    return outcomeBits(outcome) | (outcome.nominalsChanged ? 8 : 0);
}

bool nodeEventUpdate(void* self, std::uint64_t instanceId, double time, const double* inputs, std::uint32_t inputCountArg, std::int32_t kind,
                     std::int32_t* outcome, double* outValues, std::uint32_t outValueCount) {
    auto& shimState = state(self);
    try {
        auto& binding = bindInputs(shimState, instanceId, inputs, inputCountArg, outValueCount);
        konjugate::sdk::v1::NodeOutputCollector output;
        const auto answer = eventsOf(binding).eventUpdate({time, 0.0, {shimState.scratchValues, shimState.inputKeys}},
            static_cast<konjugate::sdk::v1::EventUpdateKind>(kind), output);
        *outcome = outcomeBitsWithNominals(answer);
        placeOutputs(shimState, output, outValues, outValueCount);
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "eventUpdate threw a non-standard exception.";
        return false;
    }
}

bool nodeSubstepEnd(void* self, std::uint64_t instanceId, double time, const double* inputs, std::uint32_t inputCountArg, std::int32_t* outcome,
                    double* outValues, std::uint32_t outValueCount) {
    auto& shimState = state(self);
    try {
        auto& binding = bindInputs(shimState, instanceId, inputs, inputCountArg, outValueCount);
        konjugate::sdk::v1::NodeOutputCollector output;
        const auto answer = eventsOf(binding).substepEnd({time, 0.0, {shimState.scratchValues, shimState.inputKeys}}, output);
        *outcome = outcomeBitsWithNominals(answer);
        placeOutputs(shimState, output, outValues, outValueCount);
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "substepEnd threw a non-standard exception.";
        return false;
    }
}

bool nodeNextEventTime(void* self, std::uint64_t instanceId, double* time, std::int32_t* defined) {
    auto& shimState = state(self);
    try {
        const auto found = shimState.instanceBindings.find(instanceId);
        if (found == shimState.instanceBindings.end()) throw std::runtime_error("In-process node event times reference an uninitialized instance.");
        auto& events = eventsOf(found->second);
        double next = 0.0;
        const bool has = events.nextEventTime(next);
        *time = next;
        *defined = (has ? 1 : 0) | (events.stepEventPending() ? 2 : 0);
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "nextEventTime threw a non-standard exception.";
        return false;
    }
}

std::int32_t nodeProvidesJacobian(void* self) { return state(self).providesJacobian ? 1 : 0; }

// The program's Jacobian (declared outputs by declared inputs) with its columns taken back to the engine's binding order.
bool nodeJacobian(void* self, std::uint64_t instanceId, double time, const double* inputs, std::uint32_t inputCountArg, double* entries, std::uint32_t entryCount) {
    auto& shimState = state(self);
    try {
        const auto outputCount = shimState.description.outputs.size();
        auto& binding = bindInputs(shimState, instanceId, inputs, inputCountArg, static_cast<std::uint32_t>(outputCount));
        if (entryCount != outputCount * inputCountArg) throw std::runtime_error("In-process node derivatives were asked for with a mismatched count.");
        const auto declaredCount = shimState.description.inputs.size();
        std::vector<double> declared(outputCount * declaredCount, 0.0);
        eventsOf(binding).jacobian({time, 0.0, {shimState.scratchValues, shimState.inputKeys}}, declared.data());
        for (std::size_t row = 0; row < outputCount; ++row) {
            for (std::uint32_t column = 0; column < inputCountArg; ++column) {
                entries[row * inputCountArg + column] = column < binding.keyIndexes.size() ? declared[row * declaredCount + binding.keyIndexes[column]] : 0.0;
            }
        }
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "jacobian threw a non-standard exception.";
        return false;
    }
}

bool nodeStateNominals(void* self, std::uint64_t instanceId, double* values, std::uint32_t count, std::int32_t* given) {
    auto& shimState = state(self);
    try {
        const auto found = shimState.instanceBindings.find(instanceId);
        if (found == shimState.instanceBindings.end()) throw std::runtime_error("In-process node nominals reference an uninitialized instance.");
        if (count != shimState.description.outputs.size()) throw std::runtime_error("In-process node nominals were asked for with a mismatched count.");
        std::fill(values, values + count, 1.0);
        *given = eventsOf(found->second).stateNominals(values) ? 1 : 0;
        return true;
    } catch (const std::exception& error) {
        shimState.lastError = error.what();
        return false;
    } catch (...) {
        shimState.lastError = "stateNominals threw a non-standard exception.";
        return false;
    }
}

constexpr KonjugateInProcessNodeEventsV1 kEventsTable{
    sizeof(KonjugateInProcessNodeEventsV1),
    kKonjugateInProcessNodeEventsAbiVersion,
    &nodeWithEvents,
    &nodeAcceptedStep,
    &nodeIndicatorCount,
    &nodeIndicators,
    &nodeEventUpdate,
    &nodeSubstepEnd,
    &nodeNextEventTime,
    &nodeProvidesJacobian,
    &nodeJacobian,
    &nodeStateNominals,
};

} // anonymous namespace

// A node with events (konjugate::sdk::v1::NodeWithEvents), through the optional entry point beside the vtable (providerInProcessAbi.hpp).
extern "C" KONJUGATE_IN_PROCESS_EXPORT const KonjugateInProcessNodeEventsV1* konjugate_in_process_node_events_v1() {
    return &kEventsTable;
}
