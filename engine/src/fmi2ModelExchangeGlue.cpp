/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Implements the FMI 2.0 Model Exchange C API (fmi2Functions.h) over a generated model's konjugate::sdk::v1::ModelExchangeModel
// (konjugate/modelExchangeModel.hpp; docs/proposals/modelExchange.md, Export) -- the Model Exchange sibling of fmiGlue.cpp, compiled and
// linked together with the generated model source into one shared library by the engine's buildSharedLibrary command
// (src/fmiExport.mjs). The host's solver integrates the model's continuous states (its integrated Rate states); the model gives their
// derivatives (the engine's right-hand side), its event indicators (its conditions' switching functions) and, at an event, applies its
// resets and Updates. Every function of the standard is exported, Co-Simulation's refusing (the FMU offers Model Exchange only), and no
// C++ exception ever crosses the extern "C" boundary.

// The FMI 2.0 standard's own headers, as published (as in fmiGlue.cpp: built from an FMU's sources by an importer, the importer's).
#if __has_include("fmi2Functions.h")
#include "fmi2Functions.h"
#else
#include "fmiStandard/fmi2/fmi2Functions.h"
#endif
#include "konjugate/modelExchangeModel.hpp"

#include <cstring>
#include <memory>
#include <string>
#include <vector>

// The model's GUID, appended to the generated source by src/fmiExport.mjs (fmi2IdentitySource), as for Co-Simulation.
namespace konjugate::sdk::v1 {
extern const char* const fmi2Guid;
}

namespace {

struct FmuInstance {
    std::unique_ptr<konjugate::sdk::v1::ModelExchangeModel> model;
    std::string instanceName;
    fmi2CallbackLogger logger = nullptr;
    fmi2ComponentEnvironment environment = nullptr;
    double startTime = 0.0;
};

FmuInstance* asInstance(fmi2Component c) {
    return static_cast<FmuInstance*>(c);
}

// Every refusal says why through the host's logger (FMI 2.0.4 section 2.1.5, category "logStatusError"), as fmiGlue.cpp's.
fmi2Status fail(FmuInstance* instance, const std::string& message) {
    if (instance && instance->logger) instance->logger(instance->environment, instance->instanceName.c_str(), fmi2Error, "logStatusError", "%s", message.c_str());
    return fmi2Error;
}

// A model refusing the states it was given (a program's OutOfDomain, a value that is not finite): fmi2Discard, so a host may try a smaller
// step, said through the logger as a warning.
fmi2Status discard(FmuInstance* instance, const std::string& message) {
    if (instance && instance->logger) instance->logger(instance->environment, instance->instanceName.c_str(), fmi2Discard, "logStatusDiscard", "%s", message.c_str());
    return fmi2Discard;
}

// Runs `body`, answering what it threw as the status FMI 2.0 asks: a refused evaluation fmi2Discard, any other error fmi2Error.
template <typename Body>
fmi2Status guarded(fmi2Component c, const char* function, Body&& body) {
    auto* instance = asInstance(c);
    if (!instance) return fmi2Error;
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

fmi2Status countChecked(FmuInstance& instance, const char* function, size_t given, std::size_t expected, const char* what) {
    if (given == expected) return fmi2OK;
    return fail(&instance, std::string(function) + ": " + std::to_string(given) + " " + what + " given, this FMU has " + std::to_string(expected) + ".");
}

} // namespace

extern "C" {

const char* fmi2GetTypesPlatform(void) {
    return fmi2TypesPlatform;
}

const char* fmi2GetVersion(void) {
    return "2.0";
}

fmi2Status fmi2SetDebugLogging(fmi2Component c, fmi2Boolean, size_t, const fmi2String[]) {
    return asInstance(c) ? fmi2OK : fmi2Error; // Errors are always logged; there are no debug messages to turn on or off.
}

fmi2Component fmi2Instantiate(fmi2String instanceName, fmi2Type fmuType, fmi2String fmuGUID, fmi2String, const fmi2CallbackFunctions* functions, fmi2Boolean, fmi2Boolean) {
    const auto refuse = [&](const std::string& message) -> fmi2Component {
        if (functions && functions->logger) functions->logger(functions->componentEnvironment, instanceName ? instanceName : "", fmi2Error, "logStatusError", "%s", message.c_str());
        return nullptr;
    };
    if (fmuType != fmi2ModelExchange) return refuse("This FMU offers Model Exchange only: it offers no Co-Simulation.");
    // The GUID ties the binary to its modelDescription.xml (FMI 2.0.4 section 2.1.5): another one means another model's description.
    if (!fmuGUID) return refuse(std::string("No GUID was given: this FMU starts only under its own ('") + konjugate::sdk::v1::fmi2Guid + "'), from its modelDescription.xml.");
    if (std::strcmp(fmuGUID, konjugate::sdk::v1::fmi2Guid) != 0) {
        return refuse(std::string("The GUID '") + fmuGUID + "' is not this FMU's ('" + konjugate::sdk::v1::fmi2Guid + "'): its modelDescription.xml belongs to another model.");
    }
    try {
        auto instance = std::make_unique<FmuInstance>();
        instance->instanceName = instanceName ? instanceName : "";
        if (functions) {
            instance->logger = functions->logger;
            instance->environment = functions->componentEnvironment;
        }
        instance->model = konjugate::sdk::v1::createModelExchangeModel();
        return instance.release();
    } catch (const std::exception& error) {
        return refuse(error.what());
    } catch (...) {
        return nullptr;
    }
}

void fmi2FreeInstance(fmi2Component c) {
    delete asInstance(c);
}

fmi2Status fmi2SetupExperiment(fmi2Component c, fmi2Boolean, fmi2Real, fmi2Real startTime, fmi2Boolean, fmi2Real) {
    return guarded(c, "fmi2SetupExperiment", [&](FmuInstance& instance) {
        instance.startTime = startTime;
        instance.model->startAt(startTime);
        return fmi2OK;
    });
}

fmi2Status fmi2EnterInitializationMode(fmi2Component c) {
    return asInstance(c) ? fmi2OK : fmi2Error;
}

fmi2Status fmi2ExitInitializationMode(fmi2Component c) {
    return guarded(c, "fmi2ExitInitializationMode", [&](FmuInstance& instance) {
        instance.model->exitInitialization();
        return fmi2OK;
    });
}

fmi2Status fmi2Terminate(fmi2Component c) {
    return asInstance(c) ? fmi2OK : fmi2Error;
}

fmi2Status fmi2Reset(fmi2Component c) {
    return guarded(c, "fmi2Reset", [&](FmuInstance& instance) {
        instance.model = konjugate::sdk::v1::createModelExchangeModel();
        instance.startTime = 0.0;
        return fmi2OK;
    });
}

fmi2Status fmi2GetReal(fmi2Component c, const fmi2ValueReference vr[], size_t nvr, fmi2Real value[]) {
    return guarded(c, "fmi2GetReal", [&](FmuInstance& instance) {
        for (size_t index = 0; index < nvr; ++index) value[index] = instance.model->getOutput(static_cast<int>(vr[index]));
        return fmi2OK;
    });
}

fmi2Status fmi2SetReal(fmi2Component c, const fmi2ValueReference vr[], size_t nvr, const fmi2Real value[]) {
    return guarded(c, "fmi2SetReal", [&](FmuInstance& instance) {
        for (size_t index = 0; index < nvr; ++index) instance.model->setInput(static_cast<int>(vr[index]), value[index]);
        return fmi2OK;
    });
}

// --- Model Exchange (FMI 2.0.4 section 3.2) ---

// The mode is told to the model: an input a host sets in Event Mode is a jump, which crosses nothing.
fmi2Status fmi2EnterEventMode(fmi2Component c) {
    auto* instance = asInstance(c);
    if (!instance) return fmi2Error;
    instance->model->enteredEventMode();
    return fmi2OK;
}

fmi2Status fmi2NewDiscreteStates(fmi2Component c, fmi2EventInfo* eventInfo) {
    return guarded(c, "fmi2NewDiscreteStates", [&](FmuInstance& instance) {
        if (!eventInfo) return fail(&instance, "fmi2NewDiscreteStates: no place for the event information given.");
        const auto step = instance.model->eventUpdate();
        // Every round of the instant is taken in this one update: no further one is needed.
        eventInfo->newDiscreteStatesNeeded = fmi2False;
        eventInfo->terminateSimulation = step.terminate ? fmi2True : fmi2False;
        eventInfo->nominalsOfContinuousStatesChanged = step.nominalsChanged ? fmi2True : fmi2False;
        eventInfo->valuesOfContinuousStatesChanged = step.continuousStatesChanged ? fmi2True : fmi2False;
        eventInfo->nextEventTimeDefined = step.nextEventTimeDefined ? fmi2True : fmi2False;
        eventInfo->nextEventTime = step.nextEventTimeDefined ? step.nextEventTime : 0.0;
        return fmi2OK;
    });
}

fmi2Status fmi2EnterContinuousTimeMode(fmi2Component c) {
    auto* instance = asInstance(c);
    if (!instance) return fmi2Error;
    instance->model->enteredContinuousTimeMode();
    return fmi2OK;
}

// No step events: a model with algebraic states keeps them at each accepted step (modelDescription.xml then says
// completedIntegratorStepNotNeeded="false"); any other is told nothing (it says "true"), and a host that calls it anyway is told none.
fmi2Status fmi2CompletedIntegratorStep(fmi2Component c, fmi2Boolean, fmi2Boolean* enterEventMode, fmi2Boolean* terminateSimulation) {
    if (!asInstance(c)) return fmi2Error;
    if (enterEventMode) *enterEventMode = fmi2False;
    if (terminateSimulation) *terminateSimulation = fmi2False;
    return guarded(c, "fmi2CompletedIntegratorStep", [&](FmuInstance& instance) {
        if (instance.model->needsCompletedIntegratorStep()) instance.model->completedIntegratorStep();
        return fmi2OK;
    });
}

fmi2Status fmi2SetTime(fmi2Component c, fmi2Real time) {
    return guarded(c, "fmi2SetTime", [&](FmuInstance& instance) {
        instance.model->setTime(time);
        return fmi2OK;
    });
}

fmi2Status fmi2SetContinuousStates(fmi2Component c, const fmi2Real x[], size_t nx) {
    return guarded(c, "fmi2SetContinuousStates", [&](FmuInstance& instance) {
        if (const auto status = countChecked(instance, "fmi2SetContinuousStates", nx, instance.model->continuousStateCount(), "states"); status != fmi2OK) return status;
        if (nx) instance.model->setContinuousStates(x);
        return fmi2OK;
    });
}

fmi2Status fmi2GetDerivatives(fmi2Component c, fmi2Real derivatives[], size_t nx) {
    return guarded(c, "fmi2GetDerivatives", [&](FmuInstance& instance) {
        if (const auto status = countChecked(instance, "fmi2GetDerivatives", nx, instance.model->continuousStateCount(), "derivatives"); status != fmi2OK) return status;
        if (nx) instance.model->getDerivatives(derivatives);
        return fmi2OK;
    });
}

fmi2Status fmi2GetEventIndicators(fmi2Component c, fmi2Real eventIndicators[], size_t ni) {
    return guarded(c, "fmi2GetEventIndicators", [&](FmuInstance& instance) {
        if (const auto status = countChecked(instance, "fmi2GetEventIndicators", ni, instance.model->eventIndicatorCount(), "event indicators"); status != fmi2OK) return status;
        if (ni) instance.model->getEventIndicators(eventIndicators);
        return fmi2OK;
    });
}

fmi2Status fmi2GetContinuousStates(fmi2Component c, fmi2Real x[], size_t nx) {
    return guarded(c, "fmi2GetContinuousStates", [&](FmuInstance& instance) {
        if (const auto status = countChecked(instance, "fmi2GetContinuousStates", nx, instance.model->continuousStateCount(), "states"); status != fmi2OK) return status;
        if (nx) instance.model->getContinuousStates(x);
        return fmi2OK;
    });
}

fmi2Status fmi2GetNominalsOfContinuousStates(fmi2Component c, fmi2Real x_nominal[], size_t nx) {
    return guarded(c, "fmi2GetNominalsOfContinuousStates", [&](FmuInstance& instance) {
        if (const auto status = countChecked(instance, "fmi2GetNominalsOfContinuousStates", nx, instance.model->continuousStateCount(), "nominals"); status != fmi2OK) return status;
        if (nx) instance.model->getNominals(x_nominal);
        return fmi2OK;
    });
}

fmi2Status fmi2GetDirectionalDerivative(fmi2Component c, const fmi2ValueReference vUnknown_ref[], size_t nUnknown, const fmi2ValueReference vKnown_ref[], size_t nKnown,
    const fmi2Real dvKnown[], fmi2Real dvUnknown[]) {
    return guarded(c, "fmi2GetDirectionalDerivative", [&](FmuInstance& instance) {
        if (!instance.model->providesDirectionalDerivatives()) {
            return fail(&instance, "fmi2GetDirectionalDerivative is not supported: this FMU declares providesDirectionalDerivative=\"false\" in its modelDescription.xml.");
        }
        instance.model->directionalDerivative(vUnknown_ref, nUnknown, vKnown_ref, nKnown, dvKnown, dvUnknown);
        return fmi2OK;
    });
}

// --- The FMU state: the model's own captured values (states, parameters, Updates, latches, resets' held flags, programs' memory, the
// time), a plain std::vector<double> behind the opaque handle, serialized as raw doubles: a serialized state is only ever read back by the
// same binary. ---

fmi2Status fmi2GetFMUstate(fmi2Component c, fmi2FMUstate* FMUstate) {
    return guarded(c, "fmi2GetFMUstate", [&](FmuInstance& instance) {
        if (!FMUstate) return fail(&instance, "fmi2GetFMUstate: no place for the FMU state given.");
        if (!instance.model->supportsStateCapture()) return fail(&instance, "fmi2GetFMUstate is not supported: this FMU declares canGetAndSetFMUstate=\"false\" in its modelDescription.xml.");
        auto values = instance.model->captureState();
        if (*FMUstate) *static_cast<std::vector<double>*>(*FMUstate) = std::move(values);
        else *FMUstate = new std::vector<double>(std::move(values));
        return fmi2OK;
    });
}

fmi2Status fmi2SetFMUstate(fmi2Component c, fmi2FMUstate FMUstate) {
    return guarded(c, "fmi2SetFMUstate", [&](FmuInstance& instance) {
        if (!FMUstate) return fail(&instance, "fmi2SetFMUstate: no FMU state given.");
        if (!instance.model->supportsStateCapture()) return fail(&instance, "fmi2SetFMUstate is not supported: this FMU declares canGetAndSetFMUstate=\"false\" in its modelDescription.xml.");
        instance.model->restoreState(*static_cast<const std::vector<double>*>(FMUstate));
        return fmi2OK;
    });
}

fmi2Status fmi2FreeFMUstate(fmi2Component, fmi2FMUstate* FMUstate) {
    if (!FMUstate) return fmi2Error;
    delete static_cast<std::vector<double>*>(*FMUstate);
    *FMUstate = nullptr;
    return fmi2OK;
}

fmi2Status fmi2SerializedFMUstateSize(fmi2Component c, fmi2FMUstate FMUstate, size_t* size) {
    if (!FMUstate || !size) return fail(asInstance(c), "fmi2SerializedFMUstateSize: no FMU state given.");
    *size = static_cast<const std::vector<double>*>(FMUstate)->size() * sizeof(double);
    return fmi2OK;
}

fmi2Status fmi2SerializeFMUstate(fmi2Component c, fmi2FMUstate FMUstate, fmi2Byte serializedState[], size_t size) {
    if (!FMUstate || !serializedState) return fail(asInstance(c), "fmi2SerializeFMUstate: no FMU state given.");
    const auto* snapshot = static_cast<const std::vector<double>*>(FMUstate);
    const size_t needed = snapshot->size() * sizeof(double);
    if (size < needed) return fail(asInstance(c), "fmi2SerializeFMUstate: " + std::to_string(size) + " bytes given, " + std::to_string(needed) + " needed.");
    if (needed) std::memcpy(serializedState, snapshot->data(), needed);
    return fmi2OK;
}

fmi2Status fmi2DeSerializeFMUstate(fmi2Component c, const fmi2Byte serializedState[], size_t size, fmi2FMUstate* FMUstate) {
    if (!serializedState || !FMUstate || size % sizeof(double) != 0) return fail(asInstance(c), "fmi2DeSerializeFMUstate: " + std::to_string(size) + " bytes are not a state serialized by this FMU.");
    try {
        std::vector<double> values(size / sizeof(double));
        if (size) std::memcpy(values.data(), serializedState, size);
        // Another model's state, or one from another version of this one, is refused here, before it could be set.
        if (auto* instance = asInstance(c); instance && !instance->model->acceptsState(values)) {
            return fail(instance, "fmi2DeSerializeFMUstate: the " + std::to_string(size) + " bytes are not an FMU state this FMU wrote.");
        }
        *FMUstate = new std::vector<double>(std::move(values));
        return fmi2OK;
    } catch (...) {
        return fmi2Error;
    }
}

// --- Declined: modelDescription.xml declares no variable of these types and no Co-Simulation, so a compliant host never calls them.
// They are exported, and refuse, rather than left unresolved. ---

fmi2Status fmi2GetInteger(fmi2Component c, const fmi2ValueReference[], size_t nvr, fmi2Integer[]) { return nvr == 0 ? fmi2OK : fail(asInstance(c), "fmi2GetInteger: this FMU has no Integer variables."); }
fmi2Status fmi2GetBoolean(fmi2Component c, const fmi2ValueReference[], size_t nvr, fmi2Boolean[]) { return nvr == 0 ? fmi2OK : fail(asInstance(c), "fmi2GetBoolean: this FMU has no Boolean variables."); }
fmi2Status fmi2GetString(fmi2Component c, const fmi2ValueReference[], size_t nvr, fmi2String[]) { return nvr == 0 ? fmi2OK : fail(asInstance(c), "fmi2GetString: this FMU has no String variables."); }
fmi2Status fmi2SetInteger(fmi2Component c, const fmi2ValueReference[], size_t nvr, const fmi2Integer[]) { return nvr == 0 ? fmi2OK : fail(asInstance(c), "fmi2SetInteger: this FMU has no Integer variables."); }
fmi2Status fmi2SetBoolean(fmi2Component c, const fmi2ValueReference[], size_t nvr, const fmi2Boolean[]) { return nvr == 0 ? fmi2OK : fail(asInstance(c), "fmi2SetBoolean: this FMU has no Boolean variables."); }
fmi2Status fmi2SetString(fmi2Component c, const fmi2ValueReference[], size_t nvr, const fmi2String[]) { return nvr == 0 ? fmi2OK : fail(asInstance(c), "fmi2SetString: this FMU has no String variables."); }

fmi2Status fmi2SetRealInputDerivatives(fmi2Component c, const fmi2ValueReference[], size_t, const fmi2Integer[], const fmi2Real[]) { return fail(asInstance(c), "fmi2SetRealInputDerivatives is Co-Simulation's: this FMU offers Model Exchange only."); }
fmi2Status fmi2GetRealOutputDerivatives(fmi2Component c, const fmi2ValueReference[], size_t, const fmi2Integer[], fmi2Real[]) { return fail(asInstance(c), "fmi2GetRealOutputDerivatives is Co-Simulation's: this FMU offers Model Exchange only."); }
fmi2Status fmi2DoStep(fmi2Component c, fmi2Real, fmi2Real, fmi2Boolean) { return fail(asInstance(c), "fmi2DoStep is Co-Simulation's: this FMU offers Model Exchange only."); }
fmi2Status fmi2CancelStep(fmi2Component c) { return fail(asInstance(c), "fmi2CancelStep is Co-Simulation's: this FMU offers Model Exchange only."); }
fmi2Status fmi2GetStatus(fmi2Component, const fmi2StatusKind, fmi2Status*) { return fmi2Discard; }
fmi2Status fmi2GetRealStatus(fmi2Component, const fmi2StatusKind, fmi2Real*) { return fmi2Discard; }
fmi2Status fmi2GetIntegerStatus(fmi2Component, const fmi2StatusKind, fmi2Integer*) { return fmi2Discard; }
fmi2Status fmi2GetBooleanStatus(fmi2Component, const fmi2StatusKind, fmi2Boolean*) { return fmi2Discard; }
fmi2Status fmi2GetStringStatus(fmi2Component, const fmi2StatusKind, fmi2String*) { return fmi2Discard; }

} // extern "C"
