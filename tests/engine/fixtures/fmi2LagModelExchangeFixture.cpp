/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A hand-authored, real FMI 2.0 Model Exchange shared library, for tests/engine/fmiModelExchangeImport.mjs: an FMU Konjugate did not
// write, with what the Reference FMUs lack for Model Exchange import's checks:
//   - an output worked out from the FMU's own state and its input at the same instant (y = c x + u, x' = -k x + u), so a Konjugate
//     state reading y depends on x through the FMU (the Stiff methods' Jacobian pattern, switching conditions on y);
//   - memory Konjugate does not hold (`steps`, the integrator steps completed, an output), so a run continued from a checkpoint matches
//     the whole run only if the FMU's own state was restored;
//   - a tunable parameter k and fixed parameters c, n (an Integer) and failAfter (getDerivatives refuses after that time), so a
//     checkpoint continued with another k, a fixed parameter changed, and an FMU in its error state can be checked;
//   - a fixed parameter stopAt (never, by default): the FMU asks for a time event there and ends the simulation at it (terminateSimulation);
//   - a fixed parameter staleEventAt (never, by default): the FMU reports that time as its next event, and keeps reporting it once
//     taken and past, as a careless FMU might;
//   - a fixed parameter stepEventAt (never, by default): the first completed integrator step at or after it asks for a step event, at which
//     x is halved (a jump);
//   - installed with one event indicator (lagFixture.mjs, { chatter: true }): sin(2 pi chatterFrequency t), and an output eventsSeen counting
//     the event updates, so an indicator that changes faster than the event location's limit can be checked;
//   - directional derivatives (stage 4; lagFixture.mjs { directional: true } says providesDirectionalDerivative): d der(x) = -k dx + du,
//     dy = c dx + du, with a fixed parameter derivativeError added to d der(x)/dx so a wrong derivative can be checked; the state's nominal a
//     fixed parameter xNominal, which a step event (stepEventAt) changes to nominalAfterEvent, when that is set, saying
//     nominalsOfContinuousStatesChanged;
//   - a fixed parameter speedUpAt (never, by default): the FMU asks for a time event there, from which x' = -2 k x + u (no state jumps, so
//     the event's instant alone decides the run); an output held (discrete, described with lagFixture.mjs { discrete: true }): x at the
//     FMU's last event, x's start before any (a sample and hold);
//   - a fixed parameter nanAbove (never, by default): x' is not a number where x > nanAbove, which only a point away from the run's (a
//     finite difference's) reaches;
//   - a fixed parameter g (1, by default) multiplying the input in y = c x + g u, so two instances can make a loop that decides its values
//     (tests/engine/modelExchangeLoops.mjs: a plant y = x + u / 2 and a gain y = -2 u, each passing its input straight through); a second
//     input v (described with lagFixture.mjs { second: true }) adding gv v to y, gv a fixed parameter (1, by default), so a ring needs two
//     tears; a fixed parameter gAfterEvent (never, by default) that g becomes at the step event; and a fixed parameter
//     outputDerivativeError added to dy/du in the directional derivatives, a wrong derivative of an output in a loop;
//   - a count of its derivatives' and directional derivatives' calls (KONJUGATE_FMU_FIXTURE_CALLS), so a test sees how often it is asked;
//   - a record of calls the standard forbids in the state the FMU is in (fmi2Terminate in initialization mode or after an error, any call
//     after an error but fmi2FreeInstance, fmi2SetFMUstate to an earlier point after noSetFMUStatePriorToCurrentPoint), appended to the
//     file KONJUGATE_FMU_FIXTURE_LOG names, which the test reads.
//
// Value references: 0 x (state, output), 1 der(x), 2 y (output), 3 u (input), 4 k (tunable), 5 c (fixed), 6 steps (output),
// 7 failAfter (fixed), 8 n (fixed Integer), 9 stopAt (fixed), 10 staleEventAt (fixed), 11 stepEventAt (fixed), 25 xAfterK (fixed),
// 12 chatterFrequency (fixed), 13 eventsSeen (output), 14 xNominal (fixed), 15 nominalAfterEvent (fixed), 16 derivativeError (fixed),
// 17 speedUpAt (fixed), 18 held (discrete output), 19 nanAbove (fixed), 20 g (fixed), 21 outputDerivativeError (fixed), 22 gAfterEvent
// (fixed), 23 v (input), 24 gv (fixed). Compiled by the test with a plain compiler invocation, as fmi3DecayFixture.cpp is.

#include "fmi2/fmi2Functions.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>

namespace {

enum class Mode { instantiated, initialization, event, continuous, terminated, error };

struct LagInstance {
    double time = 0;
    double x = 1.0;
    double u = 0.0;
    double k = 1.0;
    double c = 3.0;
    double steps = 0.0;
    double failAfter = 1e300;
    int n = 0;
    double stopAt = 1e300;
    double staleEventAt = 1e300;
    double stepEventAt = 1e300;
    double halving = 0;
    double halved = 0;
    double chatterFrequency = 0;
    double eventsSeen = 0;
    double xNominal = 1;
    double nominalAfterEvent = 0;
    double derivativeError = 0;
    double speedUpAt = 1e300;
    double spedUp = 0;
    double held = 1.0;
    double nanAbove = 1e300;
    double g = 1.0;
    double outputDerivativeError = 0;
    double gAfterEvent = 1e300;
    double v = 0;
    double gv = 1.0;
    // A fixed parameter xAfterK (never, by default): k changed in event mode puts x there at that event (a reinit), saying its value changed.
    double xAfterK = 1e300;
    bool kChanged = false;
    Mode mode = Mode::instantiated;
    bool noSetPrior = false;
    double latestCompleted = -1e300;
    fmi2CallbackFunctions functions{};
};

struct LagState {
    double time, x, u, k, c, steps, failAfter;
    int n;
    double stopAt, staleEventAt, stepEventAt, halving, halved, chatterFrequency, eventsSeen, xNominal, nominalAfterEvent, derivativeError;
    double speedUpAt, spedUp, held, nanAbove, g, outputDerivativeError, gAfterEvent, v, gv, xAfterK;
};

// x' = -k x + u, -2 k x + u from speedUpAt on; not a number above nanAbove.
double rateOf(const LagInstance* self) {
    if (self->x > self->nanAbove) return std::nan("");
    return -(self->spedUp != 0 ? 2.0 : 1.0) * self->k * self->x + self->u;
}

void violation(const char* what) {
    const char* path = std::getenv("KONJUGATE_FMU_FIXTURE_LOG");
    if (!path || !*path) return;
    if (std::FILE* file = std::fopen(path, "a")) {
        std::fprintf(file, "%s\n", what);
        std::fclose(file);
    }
}

// Counts the calls that work something out (KONJUGATE_FMU_FIXTURE_CALLS names a file: one letter per call, d for fmi2GetDerivatives, j for
// fmi2GetDirectionalDerivative), so a test can see how often the engine asks.
void counted(char letter) {
    const char* path = std::getenv("KONJUGATE_FMU_FIXTURE_CALLS");
    if (!path || !*path) return;
    if (std::FILE* file = std::fopen(path, "a")) {
        std::fputc(letter, file);
        std::fclose(file);
    }
}

LagInstance* lag(fmi2Component component, const char* call) {
    auto* self = static_cast<LagInstance*>(component);
    if (self && self->mode == Mode::error) {
        char text[160];
        std::snprintf(text, sizeof text, "%s called after the FMU returned fmi2Error", call);
        violation(text);
    }
    return self;
}

fmi2Status refuse(LagInstance* self, const char* message) {
    if (self->functions.logger) self->functions.logger(self->functions.componentEnvironment, "lag", fmi2Error, "logStatusError", message);
    self->mode = Mode::error;
    return fmi2Error;
}

double* real(LagInstance* self, fmi2ValueReference reference) {
    switch (reference) {
    case 0: return &self->x;
    case 2: return nullptr;
    case 3: return &self->u;
    case 4: return &self->k;
    case 5: return &self->c;
    case 6: return &self->steps;
    case 7: return &self->failAfter;
    case 9: return &self->stopAt;
    case 10: return &self->staleEventAt;
    case 11: return &self->stepEventAt;
    case 12: return &self->chatterFrequency;
    case 13: return &self->eventsSeen;
    case 14: return &self->xNominal;
    case 15: return &self->nominalAfterEvent;
    case 16: return &self->derivativeError;
    case 17: return &self->speedUpAt;
    case 18: return &self->held;
    case 19: return &self->nanAbove;
    case 20: return &self->g;
    case 21: return &self->outputDerivativeError;
    case 22: return &self->gAfterEvent;
    case 23: return &self->v;
    case 24: return &self->gv;
    case 25: return &self->xAfterK;
    default: return nullptr;
    }
}

} // namespace

extern "C" {

FMI2_Export const char* fmi2GetTypesPlatform(void) { return fmi2TypesPlatform; }
FMI2_Export const char* fmi2GetVersion(void) { return fmi2Version; }

FMI2_Export fmi2Component fmi2Instantiate(fmi2String, fmi2Type type, fmi2String guid, fmi2String, const fmi2CallbackFunctions* functions, fmi2Boolean, fmi2Boolean) {
    if (type != fmi2ModelExchange || !guid || std::strcmp(guid, "{konjugate-lag-model-exchange-fixture}") != 0) return nullptr;
    auto* self = new (std::nothrow) LagInstance();
    if (self && functions) self->functions = *functions;
    return self;
}

FMI2_Export void fmi2FreeInstance(fmi2Component component) { delete static_cast<LagInstance*>(component); }

FMI2_Export fmi2Status fmi2SetDebugLogging(fmi2Component, fmi2Boolean, size_t, const fmi2String[]) { return fmi2OK; }

FMI2_Export fmi2Status fmi2SetupExperiment(fmi2Component component, fmi2Boolean, fmi2Real, fmi2Real startTime, fmi2Boolean, fmi2Real) {
    auto* self = lag(component, "fmi2SetupExperiment");
    self->time = startTime;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2EnterInitializationMode(fmi2Component component) {
    lag(component, "fmi2EnterInitializationMode")->mode = Mode::initialization;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2ExitInitializationMode(fmi2Component component) {
    auto* self = lag(component, "fmi2ExitInitializationMode");
    self->mode = Mode::event;
    self->held = self->x;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2Terminate(fmi2Component component) {
    auto* self = static_cast<LagInstance*>(component);
    if (self->mode == Mode::error) violation("fmi2Terminate called after the FMU returned fmi2Error");
    else if (self->mode == Mode::initialization || self->mode == Mode::instantiated) violation("fmi2Terminate called before initialization was finished");
    self->mode = Mode::terminated;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2Reset(fmi2Component component) {
    auto* self = static_cast<LagInstance*>(component);
    auto functions = self->functions;
    *self = LagInstance();
    self->functions = functions;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2GetReal(fmi2Component component, const fmi2ValueReference references[], size_t count, fmi2Real values[]) {
    auto* self = lag(component, "fmi2GetReal");
    for (size_t index = 0; index < count; ++index) {
        if (references[index] == 1) values[index] = rateOf(self);
        else if (references[index] == 2) values[index] = self->c * self->x + self->g * self->u + self->gv * self->v;
        else if (double* value = real(self, references[index])) values[index] = *value;
        else return refuse(self, "No such Real variable.");
    }
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2GetInteger(fmi2Component component, const fmi2ValueReference references[], size_t count, fmi2Integer values[]) {
    auto* self = lag(component, "fmi2GetInteger");
    for (size_t index = 0; index < count; ++index) {
        if (references[index] != 8) return refuse(self, "No such Integer variable.");
        values[index] = self->n;
    }
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2GetBoolean(fmi2Component component, const fmi2ValueReference[], size_t count, fmi2Boolean[]) {
    return count ? refuse(lag(component, "fmi2GetBoolean"), "No Boolean variables.") : fmi2OK;
}

FMI2_Export fmi2Status fmi2GetString(fmi2Component component, const fmi2ValueReference[], size_t count, fmi2String[]) {
    return count ? refuse(lag(component, "fmi2GetString"), "No String variables.") : fmi2OK;
}

FMI2_Export fmi2Status fmi2SetReal(fmi2Component component, const fmi2ValueReference references[], size_t count, const fmi2Real values[]) {
    auto* self = lag(component, "fmi2SetReal");
    for (size_t index = 0; index < count; ++index) {
        const auto reference = references[index];
        const bool initializing = self->mode == Mode::instantiated || self->mode == Mode::initialization;
        if (reference == 5 || reference == 7 || reference == 9 || reference == 10 || reference == 11 || reference == 12 || reference == 14 || reference == 15 || reference == 16 || reference == 17 || reference == 19 || reference == 20 || reference == 21 || reference == 22 || reference == 24 || reference == 25) {
            if (!initializing) return refuse(self, "A fixed parameter is set only before initialization ends.");
        } else if (reference == 4) {
            if (!initializing && self->mode != Mode::event) return refuse(self, "The tunable parameter k is set only in initialization or event mode.");
            if (self->mode == Mode::event && values[index] != self->k) self->kChanged = true;
        } else if (reference != 3 && reference != 23 && !(reference == 0 && initializing)) {
            return refuse(self, "That variable cannot be set.");
        }
        *real(self, reference) = values[index];
    }
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2SetInteger(fmi2Component component, const fmi2ValueReference references[], size_t count, const fmi2Integer values[]) {
    auto* self = lag(component, "fmi2SetInteger");
    for (size_t index = 0; index < count; ++index) {
        if (references[index] != 8) return refuse(self, "No such Integer variable.");
        self->n = values[index];
    }
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2SetBoolean(fmi2Component component, const fmi2ValueReference[], size_t count, const fmi2Boolean[]) {
    return count ? refuse(lag(component, "fmi2SetBoolean"), "No Boolean variables.") : fmi2OK;
}

FMI2_Export fmi2Status fmi2SetString(fmi2Component component, const fmi2ValueReference[], size_t count, const fmi2String[]) {
    return count ? refuse(lag(component, "fmi2SetString"), "No String variables.") : fmi2OK;
}

FMI2_Export fmi2Status fmi2GetFMUstate(fmi2Component component, fmi2FMUstate* state) {
    auto* self = lag(component, "fmi2GetFMUstate");
    auto* copy = new (std::nothrow) LagState{self->time, self->x, self->u, self->k, self->c, self->steps, self->failAfter, self->n, self->stopAt, self->staleEventAt, self->stepEventAt, self->halving, self->halved, self->chatterFrequency, self->eventsSeen, self->xNominal, self->nominalAfterEvent, self->derivativeError, self->speedUpAt, self->spedUp, self->held, self->nanAbove, self->g, self->outputDerivativeError, self->gAfterEvent, self->v, self->gv, self->xAfterK};
    if (!copy) return refuse(self, "Out of memory.");
    if (*state) delete static_cast<LagState*>(*state);
    *state = copy;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2SetFMUstate(fmi2Component component, fmi2FMUstate state) {
    auto* self = lag(component, "fmi2SetFMUstate");
    const auto* copy = static_cast<const LagState*>(state);
    if (self->noSetPrior && copy->time < self->latestCompleted) violation("fmi2SetFMUstate to an earlier point after noSetFMUStatePriorToCurrentPoint = fmi2True");
    self->time = copy->time;
    self->x = copy->x;
    self->u = copy->u;
    self->k = copy->k;
    self->c = copy->c;
    self->steps = copy->steps;
    self->failAfter = copy->failAfter;
    self->n = copy->n;
    self->stopAt = copy->stopAt;
    self->staleEventAt = copy->staleEventAt;
    self->stepEventAt = copy->stepEventAt;
    self->halving = copy->halving;
    self->halved = copy->halved;
    self->chatterFrequency = copy->chatterFrequency;
    self->eventsSeen = copy->eventsSeen;
    self->xNominal = copy->xNominal;
    self->nominalAfterEvent = copy->nominalAfterEvent;
    self->derivativeError = copy->derivativeError;
    self->speedUpAt = copy->speedUpAt;
    self->spedUp = copy->spedUp;
    self->held = copy->held;
    self->nanAbove = copy->nanAbove;
    self->g = copy->g;
    self->outputDerivativeError = copy->outputDerivativeError;
    self->gAfterEvent = copy->gAfterEvent;
    self->v = copy->v;
    self->gv = copy->gv;
    self->xAfterK = copy->xAfterK;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2FreeFMUstate(fmi2Component, fmi2FMUstate* state) {
    delete static_cast<LagState*>(*state);
    *state = nullptr;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2SerializedFMUstateSize(fmi2Component, fmi2FMUstate, size_t* size) {
    *size = sizeof(LagState);
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2SerializeFMUstate(fmi2Component component, fmi2FMUstate state, fmi2Byte bytes[], size_t size) {
    if (size != sizeof(LagState)) return refuse(lag(component, "fmi2SerializeFMUstate"), "Wrong size.");
    std::memcpy(bytes, state, sizeof(LagState));
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2DeSerializeFMUstate(fmi2Component component, const fmi2Byte bytes[], size_t size, fmi2FMUstate* state) {
    auto* self = lag(component, "fmi2DeSerializeFMUstate");
    if (size != sizeof(LagState)) return refuse(self, "Wrong size.");
    auto* copy = new (std::nothrow) LagState();
    if (!copy) return refuse(self, "Out of memory.");
    std::memcpy(copy, bytes, sizeof(LagState));
    *state = copy;
    return fmi2OK;
}

// Unknowns der(x) (1) and y (2), knowns x (0), u (3) and v (23), each seeded; anything else refused.
FMI2_Export fmi2Status fmi2GetDirectionalDerivative(fmi2Component component, const fmi2ValueReference unknowns[], size_t unknownCount,
                                                    const fmi2ValueReference knowns[], size_t knownCount, const fmi2Real seed[], fmi2Real sensitivity[]) {
    auto* self = lag(component, "fmi2GetDirectionalDerivative");
    counted('j');
    if (self->mode != Mode::continuous && self->mode != Mode::event && self->mode != Mode::initialization) return refuse(self, "Directional derivatives are given in initialization, event and continuous-time mode.");
    double dx = 0, du = 0, dv = 0;
    for (size_t index = 0; index < knownCount; ++index) {
        if (knowns[index] == 0) dx += seed[index];
        else if (knowns[index] == 3) du += seed[index];
        else if (knowns[index] == 23) dv += seed[index];
        else return refuse(self, "A known of the directional derivative is the state x or an input, u or v.");
    }
    for (size_t index = 0; index < unknownCount; ++index) {
        if (unknowns[index] == 1) sensitivity[index] = (-(self->spedUp != 0 ? 2.0 : 1.0) * self->k + self->derivativeError) * dx + du;
        else if (unknowns[index] == 2) sensitivity[index] = self->c * dx + (self->g + self->outputDerivativeError) * du + self->gv * dv;
        else return refuse(self, "An unknown of the directional derivative is der(x) or y.");
    }
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2EnterEventMode(fmi2Component component) {
    lag(component, "fmi2EnterEventMode")->mode = Mode::event;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2NewDiscreteStates(fmi2Component component, fmi2EventInfo* info) {
    auto* self = lag(component, "fmi2NewDiscreteStates");
    const bool stopping = self->stopAt < 1e300;
    self->eventsSeen += 1;
    info->newDiscreteStatesNeeded = fmi2False;
    info->terminateSimulation = stopping && self->time >= self->stopAt ? fmi2True : fmi2False;
    info->nominalsOfContinuousStatesChanged = fmi2False;
    info->valuesOfContinuousStatesChanged = fmi2False;
    info->nextEventTimeDefined = stopping && self->time < self->stopAt ? fmi2True : fmi2False;
    info->nextEventTime = stopping ? self->stopAt : 0;
    if (self->speedUpAt < 1e300 && self->spedUp == 0 && self->time >= self->speedUpAt) {
        self->spedUp = 1;
        self->held = self->x;
    }
    if (self->speedUpAt < 1e300 && self->spedUp == 0 && (info->nextEventTimeDefined == fmi2False || self->speedUpAt < info->nextEventTime)) {
        info->nextEventTimeDefined = fmi2True;
        info->nextEventTime = self->speedUpAt;
    }
    if (self->staleEventAt < 1e300) {
        info->nextEventTimeDefined = fmi2True;
        info->nextEventTime = self->staleEventAt;
    }
    if (self->kChanged && self->xAfterK < 1e300) {
        self->x = self->xAfterK;
        info->valuesOfContinuousStatesChanged = fmi2True;
    }
    self->kChanged = false;
    if (self->halving != 0) {
        self->x *= 0.5;
        self->held = self->x;
        self->halving = 0;
        self->halved = 1;
        if (self->gAfterEvent < 1e300) self->g = self->gAfterEvent;
        info->valuesOfContinuousStatesChanged = fmi2True;
        if (self->nominalAfterEvent > 0) {
            self->xNominal = self->nominalAfterEvent;
            info->nominalsOfContinuousStatesChanged = fmi2True;
        }
    }
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2EnterContinuousTimeMode(fmi2Component component) {
    lag(component, "fmi2EnterContinuousTimeMode")->mode = Mode::continuous;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2CompletedIntegratorStep(fmi2Component component, fmi2Boolean noSetFMUStatePriorToCurrentPoint, fmi2Boolean* enterEventMode, fmi2Boolean* terminateSimulation) {
    auto* self = lag(component, "fmi2CompletedIntegratorStep");
    self->steps += 1;
    self->latestCompleted = self->time;
    if (noSetFMUStatePriorToCurrentPoint) self->noSetPrior = true;
    *enterEventMode = fmi2False;
    *terminateSimulation = fmi2False;
    if (self->halved == 0 && self->halving == 0 && self->time >= self->stepEventAt) {
        self->halving = 1;
        *enterEventMode = fmi2True;
    }
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2SetTime(fmi2Component component, fmi2Real time) {
    lag(component, "fmi2SetTime")->time = time;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2SetContinuousStates(fmi2Component component, const fmi2Real states[], size_t count) {
    auto* self = lag(component, "fmi2SetContinuousStates");
    if (count != 1) return refuse(self, "One continuous state.");
    self->x = states[0];
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2GetDerivatives(fmi2Component component, fmi2Real derivatives[], size_t count) {
    auto* self = lag(component, "fmi2GetDerivatives");
    counted('d');
    if (count != 1) return refuse(self, "One continuous state.");
    if (self->time > self->failAfter) return refuse(self, "Lag gives up after failAfter.");
    derivatives[0] = rateOf(self);
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2GetEventIndicators(fmi2Component component, fmi2Real indicators[], size_t count) {
    auto* self = lag(component, "fmi2GetEventIndicators");
    if (count > 1) return refuse(self, "At most one event indicator.");
    if (count == 1) indicators[0] = self->chatterFrequency > 0 ? std::sin(2.0 * 3.14159265358979323846 * self->chatterFrequency * self->time) : 1.0;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2GetContinuousStates(fmi2Component component, fmi2Real states[], size_t count) {
    auto* self = lag(component, "fmi2GetContinuousStates");
    if (count != 1) return refuse(self, "One continuous state.");
    states[0] = self->x;
    return fmi2OK;
}

FMI2_Export fmi2Status fmi2GetNominalsOfContinuousStates(fmi2Component component, fmi2Real nominals[], size_t count) {
    auto* self = lag(component, "fmi2GetNominalsOfContinuousStates");
    for (size_t index = 0; index < count; ++index) nominals[index] = self->xNominal;
    return fmi2OK;
}

} // extern "C"
