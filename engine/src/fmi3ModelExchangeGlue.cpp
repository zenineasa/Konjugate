/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Implements the FMI 3.0 Model Exchange C API over a generated model's konjugate::sdk::v1::ModelExchangeModel
// (konjugate/modelExchangeModel.hpp; docs/proposals/modelExchange.md, Export) -- the FMI 3.0 sibling of fmi2ModelExchangeGlue.cpp, compiled
// and linked together with the same generated model source by the engine's buildSharedLibrary command (src/fmiExport.mjs). An FMI 3.0
// export appends the same constants a Co-Simulation one does (its instantiationToken, the value reference of "time" and the number of
// outputs), so the model itself, its value references and its numbers are the FMI 2.0 Model Exchange export's. Model Exchange only: every
// other function of the standard is exported too (a host such as FMPy binds them all by name) and refuses with fmi3Error, saying so
// through the logger. No C++ exception ever crosses the extern "C" boundary.

// The FMI 3.0 standard's own headers, as published (as in fmi3Glue.cpp: built from an FMU's sources by an importer, the importer's).
#if __has_include("fmi3Functions.h")
#include "fmi3Functions.h"
#else
#include "fmiStandard/fmi3/fmi3Functions.h"
#endif
#include "konjugate/modelExchangeModel.hpp"

#include <cstring>
#include <exception>
#include <memory>
#include <string>
#include <vector>

// Written by the FMI 3.0 export into the model's source (src/fmiExport.mjs, fmi3IdentitySource).
namespace konjugate::sdk::v1 {
extern const char* const fmi3InstantiationToken;
// The value reference of the independent variable "time": one past the model's states and parameters, as in a Co-Simulation export.
extern const unsigned int fmi3TimeValueReference;
// The outputs (value references 0 to this - 1), which a host reads and never sets.
extern const unsigned int fmi3OutputCount;
}

namespace {

using konjugate::sdk::v1::fmi3InstantiationToken;
using konjugate::sdk::v1::fmi3OutputCount;
using konjugate::sdk::v1::fmi3TimeValueReference;

struct FmuInstance {
    std::unique_ptr<konjugate::sdk::v1::ModelExchangeModel> model;
    std::string instanceName;
    fmi3InstanceEnvironment environment = nullptr;
    fmi3LogMessageCallback logMessage = nullptr;
};

FmuInstance* asInstance(fmi3Instance instance) {
    return static_cast<FmuInstance*>(instance);
}

// Errors are always reported through the host's logger (FMI 3.0 section 2.4.5, "logStatusError"), whether or not debug logging is on.
fmi3Status fail(FmuInstance* instance, const std::string& message) {
    if (instance && instance->logMessage) instance->logMessage(instance->environment, fmi3Error, "logStatusError", message.c_str());
    return fmi3Error;
}

// A model refusing the states it was given (a program's OutOfDomain, a value that is not finite): fmi3Discard, so a host may try a smaller
// step.
fmi3Status discard(FmuInstance* instance, const std::string& message) {
    if (instance && instance->logMessage) instance->logMessage(instance->environment, fmi3Discard, "logStatusDiscard", message.c_str());
    return fmi3Discard;
}

fmi3Status unsupported(fmi3Instance instance, const char* function) {
    return fail(asInstance(instance), std::string(function) + " is not supported: this FMU declares no such capability in its modelDescription.xml.");
}

fmi3Status coSimulationOnly(fmi3Instance instance, const char* function) {
    return fail(asInstance(instance), std::string(function) + " is not Model Exchange's: this FMU offers Model Exchange only.");
}

template <typename Body>
fmi3Status guarded(fmi3Instance handle, const char* function, Body&& body) {
    auto* instance = asInstance(handle);
    if (!instance) return fmi3Error;
    try {
        return body(*instance);
    } catch (const konjugate::sdk::v1::EvaluationRefused& error) {
        return discard(instance, std::string(function) + ": " + error.what());
    } catch (const std::exception& error) {
        return fail(instance, std::string(function) + ": " + error.what());
    } catch (...) {
        return fail(instance, std::string(function) + " failed.");
    }
}

fmi3Status countChecked(FmuInstance& instance, const char* function, size_t given, std::size_t expected, const char* what) {
    if (given == expected) return fmi3OK;
    return fail(&instance, std::string(function) + ": " + std::to_string(given) + " " + what + " given, this FMU has " + std::to_string(expected) + ".");
}

} // namespace

extern "C" {

FMI3_Export const char* fmi3GetVersion(void) {
    return "3.0";
}

FMI3_Export fmi3Status fmi3SetDebugLogging(fmi3Instance instance, fmi3Boolean, size_t, const fmi3String[]) {
    return asInstance(instance) ? fmi3OK : fmi3Error;
}

FMI3_Export fmi3Instance fmi3InstantiateModelExchange(fmi3String instanceName, fmi3String instantiationToken, fmi3String, fmi3Boolean, fmi3Boolean,
    fmi3InstanceEnvironment instanceEnvironment, fmi3LogMessageCallback logMessage) {
    // The token ties the binary to its modelDescription.xml (FMI 3.0 section 2.4.1): a different one means a different model.
    if (!instantiationToken || std::strcmp(instantiationToken, fmi3InstantiationToken) != 0) {
        if (logMessage) {
            const std::string message = instantiationToken
                ? std::string("The instantiationToken '") + instantiationToken + "' is not this FMU's ('" + fmi3InstantiationToken + "'): its modelDescription.xml belongs to another model."
                : std::string("No instantiationToken was given: this FMU starts only under its own ('") + fmi3InstantiationToken + "'), from its modelDescription.xml.";
            logMessage(instanceEnvironment, fmi3Error, "logStatusError", message.c_str());
        }
        return nullptr;
    }
    try {
        auto instance = std::make_unique<FmuInstance>();
        instance->instanceName = instanceName ? instanceName : "";
        instance->environment = instanceEnvironment;
        instance->logMessage = logMessage;
        instance->model = konjugate::sdk::v1::createModelExchangeModel();
        return instance.release();
    } catch (const std::exception& error) {
        if (logMessage) logMessage(instanceEnvironment, fmi3Error, "logStatusError", error.what());
        return nullptr;
    } catch (...) {
        return nullptr;
    }
}

FMI3_Export fmi3Instance fmi3InstantiateCoSimulation(fmi3String, fmi3String, fmi3String, fmi3Boolean, fmi3Boolean, fmi3Boolean, fmi3Boolean,
    const fmi3ValueReference[], size_t, fmi3InstanceEnvironment instanceEnvironment, fmi3LogMessageCallback logMessage, fmi3IntermediateUpdateCallback) {
    if (logMessage) logMessage(instanceEnvironment, fmi3Error, "logStatusError", "This FMU offers Model Exchange only: it offers no Co-Simulation.");
    return nullptr;
}

FMI3_Export fmi3Instance fmi3InstantiateScheduledExecution(fmi3String, fmi3String, fmi3String, fmi3Boolean, fmi3Boolean,
    fmi3InstanceEnvironment instanceEnvironment, fmi3LogMessageCallback logMessage, fmi3ClockUpdateCallback,
    fmi3LockPreemptionCallback, fmi3UnlockPreemptionCallback) {
    if (logMessage) logMessage(instanceEnvironment, fmi3Error, "logStatusError", "This FMU offers Model Exchange only: it offers no Scheduled Execution.");
    return nullptr;
}

FMI3_Export void fmi3FreeInstance(fmi3Instance instance) {
    delete asInstance(instance);
}

FMI3_Export fmi3Status fmi3EnterInitializationMode(fmi3Instance instance, fmi3Boolean, fmi3Float64, fmi3Float64 startTime, fmi3Boolean, fmi3Float64) {
    return guarded(instance, "fmi3EnterInitializationMode", [&](FmuInstance& fmu) {
        fmu.model->startAt(startTime);
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3ExitInitializationMode(fmi3Instance instance) {
    // A Model Exchange FMU goes on to Event Mode (FMI 3.0 section 3.2.1), where the host asks for the first event update.
    return guarded(instance, "fmi3ExitInitializationMode", [&](FmuInstance& fmu) {
        fmu.model->exitInitialization();
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3Terminate(fmi3Instance instance) {
    return asInstance(instance) ? fmi3OK : fmi3Error;
}

FMI3_Export fmi3Status fmi3Reset(fmi3Instance instance) {
    return guarded(instance, "fmi3Reset", [&](FmuInstance& fmu) {
        fmu.model = konjugate::sdk::v1::createModelExchangeModel();
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3GetFloat64(fmi3Instance instance, const fmi3ValueReference valueReferences[], size_t nValueReferences, fmi3Float64 values[], size_t nValues) {
    return guarded(instance, "fmi3GetFloat64", [&](FmuInstance& fmu) {
        // Every variable is a scalar, so there is one value per value reference.
        if (nValues != nValueReferences) return fail(&fmu, "fmi3GetFloat64: " + std::to_string(nValues) + " values asked for " + std::to_string(nValueReferences) + " scalar variables.");
        for (size_t index = 0; index < nValueReferences; ++index) {
            const fmi3ValueReference valueReference = valueReferences[index];
            values[index] = valueReference == fmi3TimeValueReference ? fmu.model->time() : fmu.model->getOutput(static_cast<int>(valueReference));
        }
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3SetFloat64(fmi3Instance instance, const fmi3ValueReference valueReferences[], size_t nValueReferences, const fmi3Float64 values[], size_t nValues) {
    return guarded(instance, "fmi3SetFloat64", [&](FmuInstance& fmu) {
        if (nValues != nValueReferences) return fail(&fmu, "fmi3SetFloat64: " + std::to_string(nValues) + " values given for " + std::to_string(nValueReferences) + " scalar variables.");
        for (size_t index = 0; index < nValueReferences; ++index) {
            const fmi3ValueReference valueReference = valueReferences[index];
            if (valueReference == fmi3TimeValueReference) return fail(&fmu, "fmi3SetFloat64: time is the independent variable; it cannot be set (fmi3SetTime sets it).");
            // A continuous-time state: FMI 3.0.2 allows it in Continuous-Time Mode (§3.2.1) and, its reinit being false (none is declared),
            // in Event Mode (§2.3.5); a host such as fmusim sets the states so for its Jacobian and event checks. As fmi3SetContinuousStates.
            if (fmu.model->setContinuousState(static_cast<int>(valueReference), values[index])) continue;
            if (valueReference < fmi3OutputCount) return fail(&fmu, "fmi3SetFloat64: value reference " + std::to_string(valueReference) + " is an output that is not a continuous-time state, which cannot be set.");
            fmu.model->setInput(static_cast<int>(valueReference), values[index]);
        }
        return fmi3OK;
    });
}

// --- Model Exchange (FMI 3.0 section 3) ---

// The mode is told to the model: an input a host sets in Event Mode is a jump, which crosses nothing.
FMI3_Export fmi3Status fmi3EnterEventMode(fmi3Instance instance) {
    auto* fmu = asInstance(instance);
    if (!fmu) return fmi3Error;
    fmu->model->enteredEventMode();
    return fmi3OK;
}

FMI3_Export fmi3Status fmi3UpdateDiscreteStates(fmi3Instance instance, fmi3Boolean* discreteStatesNeedUpdate, fmi3Boolean* terminateSimulation,
    fmi3Boolean* nominalsOfContinuousStatesChanged, fmi3Boolean* valuesOfContinuousStatesChanged, fmi3Boolean* nextEventTimeDefined, fmi3Float64* nextEventTime) {
    return guarded(instance, "fmi3UpdateDiscreteStates", [&](FmuInstance& fmu) {
        const auto step = fmu.model->eventUpdate();
        // Every round of the instant is taken in this one update: no further one is needed.
        if (discreteStatesNeedUpdate) *discreteStatesNeedUpdate = fmi3False;
        if (terminateSimulation) *terminateSimulation = step.terminate ? fmi3True : fmi3False;
        if (nominalsOfContinuousStatesChanged) *nominalsOfContinuousStatesChanged = step.nominalsChanged ? fmi3True : fmi3False;
        if (valuesOfContinuousStatesChanged) *valuesOfContinuousStatesChanged = step.continuousStatesChanged ? fmi3True : fmi3False;
        if (nextEventTimeDefined) *nextEventTimeDefined = step.nextEventTimeDefined ? fmi3True : fmi3False;
        if (nextEventTime) *nextEventTime = step.nextEventTimeDefined ? step.nextEventTime : 0.0;
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3EnterContinuousTimeMode(fmi3Instance instance) {
    auto* fmu = asInstance(instance);
    if (!fmu) return fmi3Error;
    fmu->model->enteredContinuousTimeMode();
    return fmi3OK;
}

// No step events: a model with algebraic states keeps them at each accepted step (modelDescription.xml then says
// needsCompletedIntegratorStep="true"); any other is told nothing (it says "false"), and a host that calls it anyway is told none.
FMI3_Export fmi3Status fmi3CompletedIntegratorStep(fmi3Instance instance, fmi3Boolean, fmi3Boolean* enterEventMode, fmi3Boolean* terminateSimulation) {
    if (!asInstance(instance)) return fmi3Error;
    if (enterEventMode) *enterEventMode = fmi3False;
    if (terminateSimulation) *terminateSimulation = fmi3False;
    return guarded(instance, "fmi3CompletedIntegratorStep", [&](FmuInstance& fmu) {
        if (fmu.model->needsCompletedIntegratorStep()) fmu.model->completedIntegratorStep();
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3SetTime(fmi3Instance instance, fmi3Float64 time) {
    return guarded(instance, "fmi3SetTime", [&](FmuInstance& fmu) {
        fmu.model->setTime(time);
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3SetContinuousStates(fmi3Instance instance, const fmi3Float64 continuousStates[], size_t nContinuousStates) {
    return guarded(instance, "fmi3SetContinuousStates", [&](FmuInstance& fmu) {
        if (const auto status = countChecked(fmu, "fmi3SetContinuousStates", nContinuousStates, fmu.model->continuousStateCount(), "states"); status != fmi3OK) return status;
        if (nContinuousStates) fmu.model->setContinuousStates(continuousStates);
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3GetContinuousStateDerivatives(fmi3Instance instance, fmi3Float64 derivatives[], size_t nContinuousStates) {
    return guarded(instance, "fmi3GetContinuousStateDerivatives", [&](FmuInstance& fmu) {
        if (const auto status = countChecked(fmu, "fmi3GetContinuousStateDerivatives", nContinuousStates, fmu.model->continuousStateCount(), "derivatives"); status != fmi3OK) return status;
        if (nContinuousStates) fmu.model->getDerivatives(derivatives);
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3GetEventIndicators(fmi3Instance instance, fmi3Float64 eventIndicators[], size_t nEventIndicators) {
    return guarded(instance, "fmi3GetEventIndicators", [&](FmuInstance& fmu) {
        if (const auto status = countChecked(fmu, "fmi3GetEventIndicators", nEventIndicators, fmu.model->eventIndicatorCount(), "event indicators"); status != fmi3OK) return status;
        if (nEventIndicators) fmu.model->getEventIndicators(eventIndicators);
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3GetContinuousStates(fmi3Instance instance, fmi3Float64 continuousStates[], size_t nContinuousStates) {
    return guarded(instance, "fmi3GetContinuousStates", [&](FmuInstance& fmu) {
        if (const auto status = countChecked(fmu, "fmi3GetContinuousStates", nContinuousStates, fmu.model->continuousStateCount(), "states"); status != fmi3OK) return status;
        if (nContinuousStates) fmu.model->getContinuousStates(continuousStates);
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3GetNominalsOfContinuousStates(fmi3Instance instance, fmi3Float64 nominals[], size_t nContinuousStates) {
    return guarded(instance, "fmi3GetNominalsOfContinuousStates", [&](FmuInstance& fmu) {
        if (const auto status = countChecked(fmu, "fmi3GetNominalsOfContinuousStates", nContinuousStates, fmu.model->continuousStateCount(), "nominals"); status != fmi3OK) return status;
        if (nContinuousStates) fmu.model->getNominals(nominals);
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3GetNumberOfEventIndicators(fmi3Instance instance, size_t* nEventIndicators) {
    return guarded(instance, "fmi3GetNumberOfEventIndicators", [&](FmuInstance& fmu) {
        if (!nEventIndicators) return fail(&fmu, "fmi3GetNumberOfEventIndicators: no place for the number given.");
        *nEventIndicators = fmu.model->eventIndicatorCount();
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3GetNumberOfContinuousStates(fmi3Instance instance, size_t* nContinuousStates) {
    return guarded(instance, "fmi3GetNumberOfContinuousStates", [&](FmuInstance& fmu) {
        if (!nContinuousStates) return fail(&fmu, "fmi3GetNumberOfContinuousStates: no place for the number given.");
        *nContinuousStates = fmu.model->continuousStateCount();
        return fmi3OK;
    });
}

// The discrete states are worked out at the event update itself (no clocks): nothing is left to evaluate.
FMI3_Export fmi3Status fmi3EvaluateDiscreteStates(fmi3Instance instance) {
    return asInstance(instance) ? fmi3OK : fmi3Error;
}

FMI3_Export fmi3Status fmi3GetDirectionalDerivative(fmi3Instance instance, const fmi3ValueReference unknowns[], size_t nUnknowns, const fmi3ValueReference knowns[], size_t nKnowns,
    const fmi3Float64 seed[], size_t nSeed, fmi3Float64 sensitivity[], size_t nSensitivity) {
    return guarded(instance, "fmi3GetDirectionalDerivative", [&](FmuInstance& fmu) {
        if (!fmu.model->providesDirectionalDerivatives()) return unsupported(instance, "fmi3GetDirectionalDerivative");
        // Every variable is a scalar: one seed per known, one sensitivity per unknown.
        if (nSeed != nKnowns || nSensitivity != nUnknowns) {
            return fail(&fmu, "fmi3GetDirectionalDerivative: " + std::to_string(nSeed) + " seeds for " + std::to_string(nKnowns) + " knowns and " + std::to_string(nSensitivity)
                + " sensitivities for " + std::to_string(nUnknowns) + " unknowns; every variable is a scalar.");
        }
        fmu.model->directionalDerivative(unknowns, nUnknowns, knowns, nKnowns, seed, sensitivity);
        return fmi3OK;
    });
}

// --- FMU state (FMI 3.0 section 2.2.7.4): the model's own captured values, its time among them, serialized as raw doubles. ---

FMI3_Export fmi3Status fmi3GetFMUState(fmi3Instance instance, fmi3FMUState* FMUState) {
    return guarded(instance, "fmi3GetFMUState", [&](FmuInstance& fmu) {
        if (!FMUState) return fail(&fmu, "fmi3GetFMUState: no place for the FMU state given.");
        if (!fmu.model->supportsStateCapture()) return unsupported(instance, "fmi3GetFMUState");
        auto values = fmu.model->captureState();
        if (*FMUState) *static_cast<std::vector<double>*>(*FMUState) = std::move(values);
        else *FMUState = new std::vector<double>(std::move(values));
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3SetFMUState(fmi3Instance instance, fmi3FMUState FMUState) {
    return guarded(instance, "fmi3SetFMUState", [&](FmuInstance& fmu) {
        if (!FMUState) return fail(&fmu, "fmi3SetFMUState: no FMU state given.");
        if (!fmu.model->supportsStateCapture()) return unsupported(instance, "fmi3SetFMUState");
        fmu.model->restoreState(*static_cast<const std::vector<double>*>(FMUState));
        return fmi3OK;
    });
}

FMI3_Export fmi3Status fmi3FreeFMUState(fmi3Instance, fmi3FMUState* FMUState) {
    if (!FMUState) return fmi3Error;
    delete static_cast<std::vector<double>*>(*FMUState);
    *FMUState = nullptr;
    return fmi3OK;
}

FMI3_Export fmi3Status fmi3SerializedFMUStateSize(fmi3Instance instance, fmi3FMUState FMUState, size_t* size) {
    if (!FMUState || !size) return fail(asInstance(instance), "fmi3SerializedFMUStateSize: no FMU state given.");
    *size = static_cast<const std::vector<double>*>(FMUState)->size() * sizeof(double);
    return fmi3OK;
}

FMI3_Export fmi3Status fmi3SerializeFMUState(fmi3Instance instance, fmi3FMUState FMUState, fmi3Byte serializedState[], size_t size) {
    if (!FMUState || !serializedState) return fail(asInstance(instance), "fmi3SerializeFMUState: no FMU state given.");
    const auto* snapshot = static_cast<const std::vector<double>*>(FMUState);
    const size_t needed = snapshot->size() * sizeof(double);
    if (size < needed) return fail(asInstance(instance), "fmi3SerializeFMUState: " + std::to_string(size) + " bytes given, " + std::to_string(needed) + " needed.");
    if (needed) std::memcpy(serializedState, snapshot->data(), needed);
    return fmi3OK;
}

FMI3_Export fmi3Status fmi3DeserializeFMUState(fmi3Instance instance, const fmi3Byte serializedState[], size_t size, fmi3FMUState* FMUState) {
    if (!serializedState || !FMUState || size % sizeof(double) != 0) {
        return fail(asInstance(instance), "fmi3DeserializeFMUState: " + std::to_string(size) + " bytes are not a state serialized by this FMU.");
    }
    try {
        std::vector<double> values(size / sizeof(double));
        if (size) std::memcpy(values.data(), serializedState, size);
        // Another model's state, or one from another version of this one, is refused here, before it could be set.
        if (auto* fmu = asInstance(instance); fmu && !fmu->model->acceptsState(values)) {
            return fail(fmu, "fmi3DeserializeFMUState: the " + std::to_string(size) + " bytes are not an FMU state this FMU wrote.");
        }
        *FMUState = new std::vector<double>(std::move(values));
        return fmi3OK;
    } catch (...) {
        return fmi3Error;
    }
}

// --- Declined: modelDescription.xml declares no variable of these types and none of these capabilities, so a compliant host never calls
// them. They are exported, and refuse, rather than left unresolved. ---

#define KONJUGATE_FMI3_REFUSE_GET_SET(Type) \
    FMI3_Export fmi3Status fmi3Get##Type(fmi3Instance instance, const fmi3ValueReference[], size_t nValueReferences, fmi3##Type[], size_t) { \
        return nValueReferences == 0 ? fmi3OK : fail(asInstance(instance), "fmi3Get" #Type ": this FMU has no " #Type " variables."); } \
    FMI3_Export fmi3Status fmi3Set##Type(fmi3Instance instance, const fmi3ValueReference[], size_t nValueReferences, const fmi3##Type[], size_t) { \
        return nValueReferences == 0 ? fmi3OK : fail(asInstance(instance), "fmi3Set" #Type ": this FMU has no " #Type " variables."); }

KONJUGATE_FMI3_REFUSE_GET_SET(Float32)
KONJUGATE_FMI3_REFUSE_GET_SET(Int8)
KONJUGATE_FMI3_REFUSE_GET_SET(UInt8)
KONJUGATE_FMI3_REFUSE_GET_SET(Int16)
KONJUGATE_FMI3_REFUSE_GET_SET(UInt16)
KONJUGATE_FMI3_REFUSE_GET_SET(Int32)
KONJUGATE_FMI3_REFUSE_GET_SET(UInt32)
KONJUGATE_FMI3_REFUSE_GET_SET(Int64)
KONJUGATE_FMI3_REFUSE_GET_SET(UInt64)
KONJUGATE_FMI3_REFUSE_GET_SET(Boolean)
KONJUGATE_FMI3_REFUSE_GET_SET(String)

#undef KONJUGATE_FMI3_REFUSE_GET_SET

FMI3_Export fmi3Status fmi3GetBinary(fmi3Instance instance, const fmi3ValueReference[], size_t nValueReferences, size_t[], fmi3Binary[], size_t) {
    return nValueReferences == 0 ? fmi3OK : fail(asInstance(instance), "fmi3GetBinary: this FMU has no Binary variables.");
}
FMI3_Export fmi3Status fmi3SetBinary(fmi3Instance instance, const fmi3ValueReference[], size_t nValueReferences, const size_t[], const fmi3Binary[], size_t) {
    return nValueReferences == 0 ? fmi3OK : fail(asInstance(instance), "fmi3SetBinary: this FMU has no Binary variables.");
}
FMI3_Export fmi3Status fmi3GetClock(fmi3Instance instance, const fmi3ValueReference[], size_t nValueReferences, fmi3Clock[]) {
    return nValueReferences == 0 ? fmi3OK : fail(asInstance(instance), "fmi3GetClock: this FMU has no clocks.");
}
FMI3_Export fmi3Status fmi3SetClock(fmi3Instance instance, const fmi3ValueReference[], size_t nValueReferences, const fmi3Clock[]) {
    return nValueReferences == 0 ? fmi3OK : fail(asInstance(instance), "fmi3SetClock: this FMU has no clocks.");
}

FMI3_Export fmi3Status fmi3EnterStepMode(fmi3Instance instance) { return coSimulationOnly(instance, "fmi3EnterStepMode"); }
FMI3_Export fmi3Status fmi3DoStep(fmi3Instance instance, fmi3Float64, fmi3Float64, fmi3Boolean, fmi3Boolean*, fmi3Boolean*, fmi3Boolean*, fmi3Float64*) {
    return coSimulationOnly(instance, "fmi3DoStep");
}
FMI3_Export fmi3Status fmi3GetOutputDerivatives(fmi3Instance instance, const fmi3ValueReference[], size_t, const fmi3Int32[], fmi3Float64[], size_t) {
    return coSimulationOnly(instance, "fmi3GetOutputDerivatives");
}
FMI3_Export fmi3Status fmi3EnterConfigurationMode(fmi3Instance instance) { return unsupported(instance, "fmi3EnterConfigurationMode"); }
FMI3_Export fmi3Status fmi3ExitConfigurationMode(fmi3Instance instance) { return unsupported(instance, "fmi3ExitConfigurationMode"); }
FMI3_Export fmi3Status fmi3GetNumberOfVariableDependencies(fmi3Instance instance, fmi3ValueReference, size_t*) {
    return unsupported(instance, "fmi3GetNumberOfVariableDependencies");
}
FMI3_Export fmi3Status fmi3GetVariableDependencies(fmi3Instance instance, fmi3ValueReference, size_t[], fmi3ValueReference[], size_t[], fmi3DependencyKind[], size_t) {
    return unsupported(instance, "fmi3GetVariableDependencies");
}
FMI3_Export fmi3Status fmi3GetAdjointDerivative(fmi3Instance instance, const fmi3ValueReference[], size_t, const fmi3ValueReference[], size_t, const fmi3Float64[], size_t, fmi3Float64[], size_t) {
    return unsupported(instance, "fmi3GetAdjointDerivative");
}
FMI3_Export fmi3Status fmi3GetIntervalDecimal(fmi3Instance instance, const fmi3ValueReference[], size_t, fmi3Float64[], fmi3IntervalQualifier[]) { return unsupported(instance, "fmi3GetIntervalDecimal"); }
FMI3_Export fmi3Status fmi3GetIntervalFraction(fmi3Instance instance, const fmi3ValueReference[], size_t, fmi3UInt64[], fmi3UInt64[], fmi3IntervalQualifier[]) { return unsupported(instance, "fmi3GetIntervalFraction"); }
FMI3_Export fmi3Status fmi3GetShiftDecimal(fmi3Instance instance, const fmi3ValueReference[], size_t, fmi3Float64[]) { return unsupported(instance, "fmi3GetShiftDecimal"); }
FMI3_Export fmi3Status fmi3GetShiftFraction(fmi3Instance instance, const fmi3ValueReference[], size_t, fmi3UInt64[], fmi3UInt64[]) { return unsupported(instance, "fmi3GetShiftFraction"); }
FMI3_Export fmi3Status fmi3SetIntervalDecimal(fmi3Instance instance, const fmi3ValueReference[], size_t, const fmi3Float64[]) { return unsupported(instance, "fmi3SetIntervalDecimal"); }
FMI3_Export fmi3Status fmi3SetIntervalFraction(fmi3Instance instance, const fmi3ValueReference[], size_t, const fmi3UInt64[], const fmi3UInt64[]) { return unsupported(instance, "fmi3SetIntervalFraction"); }
FMI3_Export fmi3Status fmi3SetShiftDecimal(fmi3Instance instance, const fmi3ValueReference[], size_t, const fmi3Float64[]) { return unsupported(instance, "fmi3SetShiftDecimal"); }
FMI3_Export fmi3Status fmi3SetShiftFraction(fmi3Instance instance, const fmi3ValueReference[], size_t, const fmi3UInt64[], const fmi3UInt64[]) { return unsupported(instance, "fmi3SetShiftFraction"); }
FMI3_Export fmi3Status fmi3ActivateModelPartition(fmi3Instance instance, fmi3ValueReference, fmi3Float64) { return unsupported(instance, "fmi3ActivateModelPartition"); }

} // extern "C"
