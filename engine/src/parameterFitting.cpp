/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "parameterFitting.hpp"
#include "runMeasure.hpp"
#include "sensitivities.hpp"
#include "wholeModelIntegration.hpp"
#include "eventLocation.hpp"
#include "nloptBackend.hpp"
#include "levenbergMarquardt.hpp"
#include "simulationRunner.hpp"
#include "projectContainer.hpp"
#include "relationshipArrays.hpp"
#include "executionPlan.hpp"
#include "taskExecutor.hpp"
#include "engineProtocol.pb.h"
#include <boost/property_tree/json_parser.hpp>
#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <limits>
#include <fstream>
#include <future>
#include <sstream>
#include <stdexcept>
#include <thread>

namespace konjugate {
namespace {

boost::property_tree::ptree& childAt(boost::property_tree::ptree& parent, std::size_t index) {
    auto iterator = parent.begin();
    std::advance(iterator, static_cast<std::ptrdiff_t>(index));
    return iterator->second;
}

// A key read as one name, never as a path: a symbol is lower camel case, but a dot in one must not split it.
boost::property_tree::ptree::path_type keyPath(const std::string& key) {
    return boost::property_tree::ptree::path_type(key, '\0');
}

// Writes a value tried for an array member's parameter into the array's perMember column for that symbol (docs/relationshipArrays.md),
// which a member's parameter takes its value from: made, the first time, with every place given the definition's value (or the column's
// it had), so every other member keeps its own. The value is put as put("value", v) puts a relationship's, so the member is given the same
// text, and the same number, as its expanded relationship would be.
void writeArrayMemberValue(boost::property_tree::ptree& record, const TunableParameter& tunable, double value) {
    auto& perMember = record.get_child_optional("perMember") ? record.get_child("perMember") : record.put_child("perMember", {});
    auto& columns = perMember.get_child_optional("parameters") ? perMember.get_child("parameters") : perMember.put_child("parameters", {});
    auto column = columns.get_child_optional(keyPath(tunable.symbol));
    if (!column) {
        boost::property_tree::ptree initial;
        if (const auto parameters = record.get_child_optional("definition.parameters")) {
            for (const auto& [unusedKey, parameter] : *parameters) {
                if (parameter.get<std::string>("symbol", "") == tunable.symbol) {
                    if (const auto given = parameter.get_child_optional("value")) initial = *given;
                    break;
                }
            }
        }
        boost::property_tree::ptree made;
        const auto count = relationshipArrayMemberCount(record);
        for (std::size_t index = 0; index < count; ++index) made.push_back(std::make_pair(std::string(), initial));
        column = columns.put_child(keyPath(tunable.symbol), made);
    }
    childAt(*column, tunable.memberIndex).put_value(value);
}

// A model read chunk by chunk with a trial's values in it: each node, relationship or array holding a tuned value is copied as it is read
// and the value written into the copy, as scoreFittingTrial writes a whole document's; every other tree is the base's, as it is read.
class FittingTrialSource final : public ModelSource {
public:
    FittingTrialSource(const ModelSource& base, const std::vector<TunableParameter>& tunables, const std::vector<double>& values)
        : base_(base), tunables_(tunables), values_(values) {
        // The core without the kinds read through base_ (a core read whole is the whole document): its settings, shared parameters among them.
        for (const auto& [key, child] : base_.core()) {
            if (key != "nodes" && key != "edges" && key != "relationshipArrays") core_.push_back(std::make_pair(key, child));
        }
        for (std::size_t index = 0; index < tunables_.size(); ++index) {
            const auto& tunable = tunables_[index];
            if (tunable.shared) childAt(core_.get_child("sharedParameters"), tunable.sharedIndex).put("value", values_[index]);
            else if (tunable.arrayMember) arrays_[tunable.arrayIndex].push_back(index);
            else if (tunable.state || tunable.sourceTerm || tunable.condition) nodes_[tunable.nodeIndex].push_back(index);
            else edges_[tunable.edgeIndex].push_back(index);
        }
    }
    const boost::property_tree::ptree& core() const override { return core_; }
    bool hasNodesField() const override { return base_.hasNodesField(); }
    bool hasEdgesField() const override { return base_.hasEdgesField(); }
    void forEachNode(const std::function<void(const boost::property_tree::ptree&)>& visit) const override {
        std::size_t place = 0;
        base_.forEachNode([&](const boost::property_tree::ptree& node) {
            const auto tuned = nodes_.find(place++);
            if (tuned == nodes_.end()) return visit(node);
            auto copy = node;
            for (const auto index : tuned->second) {
                const auto& tunable = tunables_[index];
                if (tunable.state) childAt(copy.get_child("states"), tunable.stateIndex).put("initialValue", values_[index]);
                else childAt(childAt(copy.get_child(tunable.condition ? "conditions" : "sourceTerms"), tunable.sourceTermIndex).get_child("parameters"), tunable.parameterIndex).put("value", values_[index]);
            }
            visit(copy);
        });
    }
    void forEachEdge(const std::function<void(const boost::property_tree::ptree&)>& visit) const override {
        std::size_t place = 0;
        base_.forEachEdge([&](const boost::property_tree::ptree& edge) {
            const auto tuned = edges_.find(place++);
            if (tuned == edges_.end()) return visit(edge);
            auto copy = edge;
            for (const auto index : tuned->second) {
                const auto& tunable = tunables_[index];
                childAt(copy.get_child("parameters"), tunable.parameterIndex).put("value", values_[index]);
            }
            visit(copy);
        });
    }
    void forEachRelationshipArray(const std::function<void(const boost::property_tree::ptree&)>& visit) const override {
        std::size_t place = 0;
        base_.forEachRelationshipArray([&](const boost::property_tree::ptree& record) {
            const auto tuned = arrays_.find(place++);
            if (tuned == arrays_.end()) return visit(record);
            auto copy = record;
            for (const auto index : tuned->second) writeArrayMemberValue(copy, tunables_[index], values_[index]);
            visit(copy);
        });
    }
    void forEachTree(const std::function<void(const boost::property_tree::ptree&)>& visit) const override { base_.forEachTree(visit); }
    // A trial changes values, never a node's states: the base's index serves every trial.
    const NodeStatesBySymbol& nodeStatesBySymbol() const override { return base_.nodeStatesBySymbol(); }

private:
    const ModelSource& base_;
    const std::vector<TunableParameter>& tunables_;
    const std::vector<double>& values_;
    boost::property_tree::ptree core_;
    std::unordered_map<std::size_t, std::vector<std::size_t>> nodes_, edges_, arrays_;
};

std::unique_ptr<OptimizerBackend> createOptimizerBackend(const std::string& backendId) {
    if (backendId.starts_with("nlopt-")) return createNloptBackend(backendId);
    if (backendId == levenbergMarquardtBackendId) return createLevenbergMarquardtBackend();
    throw std::invalid_argument("Unrecognized optimizer backend id: " + backendId);
}

std::uint32_t readUint32BigEndian(const std::string& content, std::size_t offset) {
    if (offset + 4 > content.size()) throw std::runtime_error("The fitting trial's result file is truncated.");
    return (static_cast<std::uint32_t>(static_cast<unsigned char>(content[offset])) << 24) |
        (static_cast<std::uint32_t>(static_cast<unsigned char>(content[offset + 1])) << 16) |
        (static_cast<std::uint32_t>(static_cast<unsigned char>(content[offset + 2])) << 8) |
        static_cast<std::uint32_t>(static_cast<unsigned char>(content[offset + 3]));
}

}

// Minimal reader for the binary result format described in docs/resultFileFormat.md, built
// specifically for the fitting loop's own needs (just the packed samples, nothing about
// checkpoints or execution metadata) rather than a general-purpose result reader -- deliberately
// separate from runSimulation()'s own writer so the well-exercised `run` path stays untouched.
// Reads the trailing index first (footer magic "KJIX", then its own length, then the ResultIndex
// payload), exactly mirroring how the writer appends it -- see simulationRunner.cpp's
// writeResult().
SimulationSamples readSimulationSamples(const std::filesystem::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) throw std::runtime_error("The fitting trial's result file could not be opened.");
    std::ostringstream buffer;
    buffer << stream.rdbuf();
    const std::string content = buffer.str();
    if (content.size() < 8 || content.compare(0, 4, "KJR\x02", 4) != 0) {
        throw std::runtime_error("The fitting trial's result file is not a recognized result container.");
    }

    const auto headerLength = readUint32BigEndian(content, 4);
    protocol::ResultFile header;
    if (8 + headerLength > content.size() || !header.ParseFromArray(content.data() + 8, static_cast<int>(headerLength))) {
        throw std::runtime_error("The fitting trial's result header could not be parsed.");
    }

    if (content.compare(content.size() - 4, 4, "KJIX") != 0) {
        throw std::runtime_error("The fitting trial's result file is missing its footer.");
    }
    const auto indexLengthOffset = content.size() - 8;
    const auto indexLength = readUint32BigEndian(content, indexLengthOffset);
    if (indexLength > indexLengthOffset) throw std::runtime_error("The fitting trial's result index length is invalid.");
    const auto indexPayloadOffset = indexLengthOffset - indexLength;
    protocol::ResultIndex index;
    if (!index.ParseFromArray(content.data() + indexPayloadOffset, static_cast<int>(indexLength))) {
        throw std::runtime_error("The fitting trial's result index could not be parsed.");
    }

    SimulationSamples result;
    result.stateIds.reserve(static_cast<std::size_t>(header.state_table().states_size()));
    for (const auto& descriptor : header.state_table().states()) result.stateIds.push_back(descriptor.state_id());

    for (const auto& batchEntry : index.batches()) {
        // batchEntry.offset() is where the frame's own 4-byte length prefix begins (see
        // writeResult() in simulationRunner.cpp: set_offset(container.size()) is recorded before
        // appendLength()+payload are appended) -- the payload itself starts 4 bytes after that.
        const auto payloadOffset = batchEntry.offset() + 4;
        if (payloadOffset + batchEntry.length() > content.size()) {
            throw std::runtime_error("A fitting trial's result sample batch is out of bounds.");
        }
        protocol::SampleBatch batch;
        if (!batch.ParseFromArray(content.data() + payloadOffset, static_cast<int>(batchEntry.length()))) {
            throw std::runtime_error("A fitting trial's result sample batch could not be parsed.");
        }
        const auto stateCount = static_cast<std::size_t>(batch.state_count());
        for (int sampleIndex = 0; sampleIndex < batch.times_size(); ++sampleIndex) {
            result.times.push_back(batch.times(sampleIndex));
            std::vector<double> row(stateCount);
            for (std::size_t stateIndex = 0; stateIndex < stateCount; ++stateIndex) {
                row[stateIndex] = batch.values(static_cast<int>(static_cast<std::size_t>(sampleIndex) * stateCount + stateIndex));
            }
            result.valuesByTime.push_back(std::move(row));
        }
    }
    return result;
}

std::vector<TunableParameter> findTunableParameters(const boost::property_tree::ptree& document) {
    return findTunableParameters(PtreeModelSource(document));
}

std::vector<TunableParameter> findTunableParameters(const ModelSource& source) {
    std::vector<TunableParameter> found;
    if (const auto sharedParameters = source.core().get_child_optional("sharedParameters")) {
        std::size_t sharedIndex = 0;
        for (const auto& sharedEntry : *sharedParameters) {
            const auto& parameter = sharedEntry.second;
            if (parameter.get_child_optional("tuning")) {
                TunableParameter tunable;
                tunable.shared = true;
                tunable.sharedIndex = sharedIndex;
                tunable.parameterId = parameter.get<std::uint64_t>("id");
                tunable.name = parameter.get<std::string>("name", "");
                tunable.initialValue = parameter.get<double>("value");
                tunable.bounds.minimum = parameter.get<double>("tuning.minimum");
                tunable.bounds.maximum = parameter.get<double>("tuning.maximum");
                found.push_back(std::move(tunable));
            }
            ++sharedIndex;
        }
    }
    std::size_t edgeIndex = 0;
    source.forEachEdge([&](const boost::property_tree::ptree& edge) {
        if (const auto parameterList = edge.get_child_optional("parameters")) {
            std::size_t parameterIndex = 0;
            for (const auto& parameterEntry : *parameterList) {
                const auto& parameter = parameterEntry.second;
                if (parameter.get_child_optional("tuning")) {
                    TunableParameter tunable;
                    tunable.edgeIndex = edgeIndex;
                    tunable.parameterIndex = parameterIndex;
                    tunable.parameterId = parameter.get<std::uint64_t>("id");
                    tunable.name = parameter.get<std::string>("name", "");
                    tunable.initialValue = parameter.get<double>("value");
                    tunable.bounds.minimum = parameter.get<double>("tuning.minimum");
                    tunable.bounds.maximum = parameter.get<double>("tuning.maximum");
                    found.push_back(std::move(tunable));
                }
                ++parameterIndex;
            }
        }
        ++edgeIndex;
    });
    // A relationship array's members, after the model's relationships, as expanding the arrays lists them.
    forEachArrayMemberLazily(source, [&](const ArrayMemberSlot& slot, const std::function<const boost::property_tree::ptree&()>& made) {
        const auto& member = made();
        if (const auto parameterList = member.get_child_optional("parameters")) {
            std::size_t parameterIndex = 0;
            for (const auto& parameterEntry : *parameterList) {
                const auto& parameter = parameterEntry.second;
                if (parameter.get_child_optional("tuning")) {
                    TunableParameter tunable;
                    tunable.arrayMember = true;
                    tunable.arrayIndex = slot.array;
                    tunable.memberIndex = slot.index;
                    tunable.symbol = parameter.get<std::string>("symbol", "");
                    tunable.edgeIndex = edgeIndex;
                    tunable.parameterIndex = parameterIndex;
                    tunable.parameterId = parameter.get<std::uint64_t>("id");
                    tunable.name = parameter.get<std::string>("name", "");
                    tunable.initialValue = parameter.get<double>("value");
                    tunable.bounds.minimum = parameter.get<double>("tuning.minimum");
                    tunable.bounds.maximum = parameter.get<double>("tuning.maximum");
                    found.push_back(std::move(tunable));
                }
                ++parameterIndex;
            }
        }
        ++edgeIndex;
    });
    {
        std::size_t nodeIndex = 0;
        source.forEachNode([&](const boost::property_tree::ptree& node) {
            std::size_t stateIndex = 0;
            if (const auto states = node.get_child_optional("states")) for (const auto& stateEntry : *states) {
                const auto& state = stateEntry.second;
                if (state.get_child_optional("tuning")) {
                    TunableParameter tunable;
                    tunable.state = true;
                    tunable.nodeIndex = nodeIndex;
                    tunable.stateIndex = stateIndex;
                    tunable.parameterId = state.get<std::uint64_t>("id");
                    tunable.name = state.get<std::string>("name", "");
                    tunable.initialValue = state.get<double>("initialValue", 0.0);
                    tunable.bounds.minimum = state.get<double>("tuning.minimum");
                    tunable.bounds.maximum = state.get<double>("tuning.maximum");
                    found.push_back(std::move(tunable));
                }
                ++stateIndex;
            }
            std::size_t sourceTermIndex = 0;
            if (const auto terms = node.get_child_optional("sourceTerms")) for (const auto& termEntry : *terms) {
                std::size_t parameterIndex = 0;
                if (const auto parameters = termEntry.second.get_child_optional("parameters")) for (const auto& parameterEntry : *parameters) {
                    const auto& parameter = parameterEntry.second;
                    if (parameter.get_child_optional("tuning")) {
                        TunableParameter tunable;
                        tunable.sourceTerm = true;
                        tunable.nodeIndex = nodeIndex;
                        tunable.sourceTermIndex = sourceTermIndex;
                        tunable.parameterIndex = parameterIndex;
                        tunable.parameterId = parameter.get<std::uint64_t>("id");
                        tunable.name = parameter.get<std::string>("name", "");
                        tunable.initialValue = parameter.get<double>("value");
                        tunable.bounds.minimum = parameter.get<double>("tuning.minimum");
                        tunable.bounds.maximum = parameter.get<double>("tuning.maximum");
                        found.push_back(std::move(tunable));
                    }
                    ++parameterIndex;
                }
                ++sourceTermIndex;
            }
            // Its conditions' parameters, the node's own as its parts' are.
            std::size_t conditionIndex = 0;
            if (const auto conditions = node.get_child_optional("conditions")) for (const auto& conditionEntry : *conditions) {
                std::size_t parameterIndex = 0;
                if (const auto parameters = conditionEntry.second.get_child_optional("parameters")) for (const auto& parameterEntry : *parameters) {
                    const auto& parameter = parameterEntry.second;
                    if (parameter.get_child_optional("tuning")) {
                        TunableParameter tunable;
                        tunable.condition = true;
                        tunable.nodeIndex = nodeIndex;
                        tunable.sourceTermIndex = conditionIndex;
                        tunable.parameterIndex = parameterIndex;
                        tunable.parameterId = parameter.get<std::uint64_t>("id");
                        tunable.name = parameter.get<std::string>("name", "");
                        tunable.initialValue = parameter.get<double>("value");
                        tunable.bounds.minimum = parameter.get<double>("tuning.minimum");
                        tunable.bounds.maximum = parameter.get<double>("tuning.maximum");
                        found.push_back(std::move(tunable));
                    }
                    ++parameterIndex;
                }
                ++conditionIndex;
            }
            ++nodeIndex;
        });
    }
    return found;
}

std::vector<FittingSignalMapping> autoMapColumnsToStates(const std::vector<std::string>& csvColumnNames,
    const boost::property_tree::ptree& document) {
    const auto lowercase = [](std::string text) {
        std::transform(text.begin(), text.end(), text.begin(), [](unsigned char character) { return static_cast<char>(std::tolower(character)); });
        return text;
    };
    std::vector<FittingSignalMapping> mapping;
    const auto nodesOptional = document.get_child_optional("nodes");
    if (!nodesOptional) return mapping;
    for (const auto& columnName : csvColumnNames) {
        const auto normalizedColumn = lowercase(columnName);
        // "Node — State (unit)" is the heading Konjugate's own CSV export writes; it names one state
        // unambiguously even when several nodes share state names. A trailing "(unit)" is ignored.
        auto qualifiedColumn = normalizedColumn;
        if (!qualifiedColumn.empty() && qualifiedColumn.back() == ')') {
            const auto open = qualifiedColumn.rfind('(');
            if (open != std::string::npos) {
                qualifiedColumn.erase(open);
                while (!qualifiedColumn.empty() && qualifiedColumn.back() == ' ') qualifiedColumn.pop_back();
            }
        }
        bool matched = false;
        for (const auto& nodeEntry : *nodesOptional) {
            if (matched) break;
            const auto statesOptional = nodeEntry.second.get_child_optional("states");
            if (!statesOptional) continue;
            const auto nodeName = lowercase(nodeEntry.second.get<std::string>("name", ""));
            for (const auto& stateEntry : *statesOptional) {
                const auto& state = stateEntry.second;
                const auto symbol = lowercase(state.get<std::string>("symbol", ""));
                const auto name = lowercase(state.get<std::string>("name", ""));
                if (normalizedColumn == symbol || normalizedColumn == name ||
                    (!nodeName.empty() && qualifiedColumn == nodeName + " \xE2\x80\x94 " + name)) {
                    mapping.push_back({columnName, state.get<std::uint64_t>("id"), 1.0});
                    matched = true;
                    break;
                }
            }
        }
    }
    return mapping;
}

std::vector<FittingSignalMapping> autoMapColumnsToStates(const std::vector<std::string>& csvColumnNames, const ModelSource& source) {
    const auto lowercase = [](std::string text) {
        std::transform(text.begin(), text.end(), text.begin(), [](unsigned char character) { return static_cast<char>(std::tolower(character)); });
        return text;
    };
    // One pass over the nodes, chunk by chunk, each column taking the first state that matches it in the document's order, as the
    // document's search above finds it column by column.
    struct Column {
        std::string normalized;
        std::string qualified;
        std::optional<std::uint64_t> stateId;
    };
    std::vector<Column> columns;
    for (const auto& columnName : csvColumnNames) {
        Column column{lowercase(columnName), {}, std::nullopt};
        column.qualified = column.normalized;
        if (!column.qualified.empty() && column.qualified.back() == ')') {
            const auto open = column.qualified.rfind('(');
            if (open != std::string::npos) {
                column.qualified.erase(open);
                while (!column.qualified.empty() && column.qualified.back() == ' ') column.qualified.pop_back();
            }
        }
        columns.push_back(std::move(column));
    }
    if (!source.hasNodesField()) return {};
    source.forEachNode([&](const boost::property_tree::ptree& node) {
        const auto statesOptional = node.get_child_optional("states");
        if (!statesOptional) return;
        const auto nodeName = lowercase(node.get<std::string>("name", ""));
        for (auto& column : columns) {
            if (column.stateId) continue;
            for (const auto& stateEntry : *statesOptional) {
                const auto& state = stateEntry.second;
                const auto symbol = lowercase(state.get<std::string>("symbol", ""));
                const auto name = lowercase(state.get<std::string>("name", ""));
                if (column.normalized == symbol || column.normalized == name ||
                    (!nodeName.empty() && column.qualified == nodeName + " \xE2\x80\x94 " + name)) {
                    column.stateId = state.get<std::uint64_t>("id");
                    break;
                }
            }
        }
    });
    std::vector<FittingSignalMapping> mapping;
    for (std::size_t index = 0; index < columns.size(); ++index) {
        if (columns[index].stateId) mapping.push_back({csvColumnNames[index], *columns[index].stateId, 1.0});
    }
    return mapping;
}

void loadFittingObjective(const std::filesystem::path& path, FittingProblem& problem) {
    boost::property_tree::ptree objective;
    boost::property_tree::read_json(path.string(), objective);
    // An objective is an expression, or a program in its place.
    if (const auto program = objective.get_child_optional("program")) {
        ObjectiveProgram parsed;
        parsed.language = program->get<std::string>("language");
        parsed.source = program->get<std::string>("source");
        if (const auto bindings = program->get_child_optional("bindings")) for (const auto& entry : *bindings) {
            ProgramBinding binding;
            binding.key = entry.second.get<std::string>("key");
            binding.kind = entry.second.get<std::string>("kind");
            binding.id = entry.second.get<std::uint64_t>("id", 0);
            binding.column = entry.second.get<std::string>("column", "");
            parsed.bindings.push_back(std::move(binding));
        }
        parsed.pythonInterpreter = program->get<std::string>("python.interpreter", "");
        parsed.pythonSdkPath = program->get<std::string>("python.sdkPath", "");
        parsed.cppCompiler = program->get<std::string>("cpp.compiler", "");
        parsed.cppSdkPath = program->get<std::string>("cpp.sdkPath", "");
        parsed.buildDirectory = program->get<std::string>("buildDirectory", "");
        parsed.timeoutSeconds = program->get<double>("timeoutSeconds", 60.0);
        problem.program = std::move(parsed);
    } else {
        problem.objective = objective.get<std::string>("expression");
    }
    problem.maximize = objective.get<std::string>("direction", "minimise") == "maximise";
    problem.targetTime = objective.get<double>("targetTime", 0.0);
    problem.timeStep = objective.get<double>("timeStep", 0.0);
    if (const auto constraints = objective.get_child_optional("constraints")) for (const auto& entry : *constraints) {
        FittingConstraint constraint;
        constraint.report = entry.second.get<std::string>("report", "");
        constraint.expression = constraint.report.empty() ? entry.second.get<std::string>("expression") : entry.second.get<std::string>("expression", "");
        constraint.atMost = entry.second.get<std::string>("relation", "<=") != ">=";
        constraint.limit = entry.second.get<double>("limit");
        problem.constraints.push_back(std::move(constraint));
    }
    if (const auto variables = objective.get_child_optional("variables")) for (const auto& entry : *variables) {
        ObjectiveVariable variable;
        variable.name = entry.second.get<std::string>("name");
        const auto kind = entry.second.get<std::string>("kind");
        variable.kind = kind == "state" ? ObjectiveVariable::Kind::state
            : kind == "measured" ? ObjectiveVariable::Kind::measured : ObjectiveVariable::Kind::parameter;
        variable.id = entry.second.get<std::uint64_t>("id", 0);
        variable.column = entry.second.get<std::string>("column", "");
        variable.value = entry.second.get<double>("value", 0.0);
        problem.objectiveVariables.push_back(std::move(variable));
    }
}

void checkFittingObjective(const FittingProblem& problem) {
    // A program is checked by being made ready: its bindings read, and a C++ one compiled, so a mistake in it is reported before the
    // first trial, with the compiler's own words.
    if (problem.program) {
        ProgramMeasure check(problem, *problem.program);
        for (const auto& constraint : problem.constraints) if (constraint.report.empty()) (void)FittingObjective(constraint.expression, problem.objectiveVariables);
        return;
    }
    for (const auto& constraint : problem.constraints) {
        if (!constraint.report.empty()) throw std::invalid_argument("A limit on \"" + constraint.report + "\", a number a program reports, needs the objective to be that program.");
    }
    if (problem.objective.empty()) return;
    // Each one is made only to be checked: the constructor throws on an expression it cannot read, and nothing keeps it.
    (void)FittingObjective(problem.objective, problem.objectiveVariables);
    for (const auto& constraint : problem.constraints) (void)FittingObjective(constraint.expression, problem.objectiveVariables);
}

double evaluateFittingLoss(const FittingProblem& problem, const std::vector<double>& parameterValues,
    const std::filesystem::path& scratchOutputPath) {
    return evaluateFittingTrial(problem, parameterValues, scratchOutputPath).objective;
}

boost::property_tree::ptree fittingRunConfiguration(const boost::property_tree::ptree& document, const RunLength& length) {
    boost::property_tree::ptree configuration;
    configuration.put("targetTime", length.targetTime);
    configuration.put("globalTimeStep", length.timeStep);
    configuration.put("outputInterval", length.timeStep);
    // Tuning runs with the model's own method (docs/proposals/integrators.md, decision 8): the active run configuration's method,
    // steps per global step and tolerances, when it names them. A model that names none runs Euler node by node, as it always has.
    if (const auto configurations = document.get_child_optional("runConfigurations")) {
        const auto activeId = document.get<std::string>("activeRunConfigurationId", "");
        for (const auto& entry : *configurations) {
            if (entry.second.get<std::string>("id", "") != activeId) continue;
            for (const auto* key : {"method", "stepsPerGlobalStep"}) {
                if (const auto value = entry.second.get_optional<std::string>(key)) configuration.put(key, *value);
            }
            // Adaptive's tolerances too; a state's own absolute tolerance travels with the document.
            if (const auto tolerance = entry.second.get_child_optional("tolerance")) configuration.put_child("tolerance", *tolerance);
            // And how values found at every instant are solved (docs/proposals/algebraicConstraints.md): the Newton tolerance and try
            // limit, and the form under Stiff, so a trial and its sensitivities take the run's own.
            if (const auto constraints = entry.second.get_child_optional("constraints")) configuration.put_child("constraints", *constraints);
        }
    }
    return configuration;
}

// The document's settings a fit reads (its run configurations): the base document's, or the core of the model read chunk by chunk.
static const boost::property_tree::ptree& fittingCore(const FittingProblem& problem) {
    return problem.baseSource ? problem.baseSource->core() : problem.baseDocument;
}

std::vector<SensitivityParameter> sensitivityParameters(const FittingProblem& problem) {
    std::vector<SensitivityParameter> parameters;
    parameters.reserve(problem.tunableParameters.size());
    for (const auto& tunable : problem.tunableParameters) parameters.push_back({tunable.parameterId, tunable.state, tunable.shared});
    return parameters;
}

std::vector<std::optional<GradientLimitation>> gradientLimitations(const FittingProblem& problem, const FittingMeasures& measures) {
    const auto count = problem.tunableParameters.size();
    const auto all = [&](GradientLimitation limitation) { return std::vector<std::optional<GradientLimitation>>(count, limitation); };
    if (const auto* reason = measures.objective->noGradient()) return all(GradientLimitation{"programObjective", reason, {}});
    for (const auto& [constraint, measure] : measures.limits) {
        if (const auto* reason = measure->noGradient()) return all(GradientLimitation{"programObjective", reason, {}});
    }
    try {
        const auto configuration = fittingRunConfiguration(fittingCore(problem), measures.objective->runLength());
        const auto plan = problem.baseSource ? compileExecutionPlan(*problem.baseSource) : compileExecutionPlan(problem.baseDocument);
        const auto integration = integrationSettingsFromTree(configuration);
        const auto parameters = sensitivityParameters(problem);
        if (integration.method == IntegrationMethod::nodeByNode) {
            if (const auto unsupported = sensitivitiesUnsupported(plan, integration)) return all(*unsupported);
            return parametersReachingPrograms(plan, parameters, nullptr, nullptr, programTermRule(integration), nodeProgramRule());
        }
        // As the run decides: the whole-model plan, and whether its switching conditions are located (simulationRunner.cpp). With no
        // programs known to be pure here, every program is held or stepped, which reaches at least as far as the run's own plan does.
        auto whole = buildWholeModelPlan(plan, nullptr);
        const bool locates = integration.method == IntegrationMethod::rungeKutta4 || isAdaptive(integration) || isStiff(integration) ||
            integration.method == IntegrationMethod::bdf;
        const auto events = locates ? compileEventPlan(plan, whole) : EventPlan{};
        const bool switching = events.functionCount() > 0;
        if (const auto unsupported = sensitivitiesUnsupported(plan, integration, &whole, switching)) return all(*unsupported);
        return parametersReachingPrograms(plan, parameters, &whole, switching ? &events : nullptr, programTermRule(integration), nodeProgramRule());
    } catch (const std::exception& error) {
        return all(GradientLimitation{"other", error.what(), {}});
    }
}

std::optional<GradientLimitation> exactGradientUnavailable(const FittingProblem& problem, const FittingMeasures& measures) {
    const auto limitations = gradientLimitations(problem, measures);
    if (limitations.empty() || std::any_of(limitations.begin(), limitations.end(), [](const auto& limitation) { return !limitation; })) return std::nullopt;
    return limitations.front();
}

std::string exactGradientNote(const FittingProblem& problem, const FittingMeasures& measures) {
    try {
        const auto configuration = fittingRunConfiguration(fittingCore(problem), measures.objective->runLength());
        if (integrationSettingsFromTree(configuration).method != IntegrationMethod::nodeByNode) return {};
        const auto plan = problem.baseSource ? compileExecutionPlan(*problem.baseSource) : compileExecutionPlan(problem.baseDocument);
        if (unlocatedConditions(plan).empty()) return {};
        return "switches are not located under Euler, node by node, so the gradient does not see them; Runge–Kutta 4 gives a gradient that sees them";
    } catch (const std::exception&) {
        return {};
    }
}

static FittingTrialScore scoreTrialRun(const FittingProblem& problem, const FittingMeasures& measures, const std::vector<double>& parameterValues,
    const std::filesystem::path& scratchOutputPath, SensitivityRequest* sensitivities);

FittingTrialScore scoreFittingTrial(const FittingProblem& problem, const FittingMeasures& measures, const std::vector<double>& parameterValues,
    const std::filesystem::path& scratchOutputPath, SensitivityRequest* sensitivities) {
    if (problem.baseSource) {
        // Chunk by chunk: the trial's plan compiled from the chunks with its values written in, then run as the document's would be.
        const FittingTrialSource trial(*problem.baseSource, problem.tunableParameters, parameterValues);
        auto configuration = fittingRunConfiguration(trial.core(), measures.objective->runLength());
        if (!problem.providers.empty()) configuration.put_child("providers", problem.providers);
        auto plan = std::make_shared<const ExecutionPlan>(compileExecutionPlan(trial));
        runSimulation(boost::property_tree::ptree{}, configuration, scratchOutputPath, nullptr, nullptr, std::move(plan), sensitivities);
        return scoreTrialRun(problem, measures, parameterValues, scratchOutputPath, sensitivities);
    }
    // ptree assignment is a deep copy -- each trial gets its own document, the base is untouched.
    boost::property_tree::ptree document = problem.baseDocument;
    auto& edges = document.get_child("edges");
    auto& nodes = document.get_child("nodes");
    for (std::size_t index = 0; index < problem.tunableParameters.size(); ++index) {
        const auto& tunable = problem.tunableParameters[index];
        if (tunable.arrayMember) {
            writeArrayMemberValue(childAt(document.get_child("relationshipArrays"), tunable.arrayIndex), tunable, parameterValues[index]);
            continue;
        }
        if (tunable.shared) {
            childAt(document.get_child("sharedParameters"), tunable.sharedIndex).put("value", parameterValues[index]);
            continue;
        }
        if (tunable.state) {
            childAt(childAt(nodes, tunable.nodeIndex).get_child("states"), tunable.stateIndex).put("initialValue", parameterValues[index]);
            continue;
        }
        auto& parameters = tunable.sourceTerm || tunable.condition
            ? childAt(childAt(nodes, tunable.nodeIndex).get_child(tunable.condition ? "conditions" : "sourceTerms"), tunable.sourceTermIndex).get_child("parameters")
            : childAt(edges, tunable.edgeIndex).get_child("parameters");
        childAt(parameters, tunable.parameterIndex).put("value", parameterValues[index]);
    }

    // The run the objective needs; every limit is measured on the same run.
    auto configuration = fittingRunConfiguration(document, measures.objective->runLength());
    if (!problem.providers.empty()) configuration.put_child("providers", problem.providers);
    runSimulation(document, configuration, scratchOutputPath, nullptr, nullptr, nullptr, sensitivities);
    return scoreTrialRun(problem, measures, parameterValues, scratchOutputPath, sensitivities);
}

// A trial's score from the run it wrote: the objective, every limit, and their gradients when the run gave sensitivities.
static FittingTrialScore scoreTrialRun(const FittingProblem& problem, const FittingMeasures& measures, const std::vector<double>& parameterValues,
    const std::filesystem::path& scratchOutputPath, SensitivityRequest* sensitivities) {
    const auto samples = readSimulationSamples(scratchOutputPath);
    const TrialRun run(samples, problem, parameterValues, sensitivities);

    FittingTrialScore score;
    const double value = measures.objective->evaluate(run);
    score.objective = problem.maximize ? -value : value;
    for (const auto& [constraint, measure] : measures.limits) {
        const double reached = measure->evaluate(run);
        score.reached.push_back(reached);
        const double excess = constraint.atMost ? reached - constraint.limit : constraint.limit - reached;
        // Relative to the limit; against the size of the value itself when the limit is zero, which has no size to be relative to.
        const double scale = constraint.limit != 0.0 ? std::abs(constraint.limit) : std::max(1.0, std::abs(reached));
        const double relative = std::isnan(excess) ? std::numeric_limits<double>::infinity() : std::max(0.0, excess) / scale;
        score.violationSquares += relative * relative;
        score.worstViolation = std::max(score.worstViolation, relative);
    }
    // The gradients, from the same run's sensitivities, when every measure gives one.
    if (run.hasSensitivities()) {
        score.hasGradient = measures.objective->gradient(run, score.objectiveGradient);
        if (score.hasGradient && problem.maximize) for (auto& entry : score.objectiveGradient) entry = -entry;
        for (const auto& [constraint, measure] : measures.limits) {
            if (!score.hasGradient) break;
            score.reachedGradients.emplace_back();
            score.hasGradient = measure->gradient(run, score.reachedGradients.back());
        }
        if (!score.hasGradient) {
            score.objectiveGradient.clear();
            score.reachedGradients.clear();
        }
        // A parameter left to whole-run differences has no exact component, whatever its zero sensitivities gave.
        const auto differencedHere = [&](std::size_t index) {
            return sensitivities->parameters[index].differenced || (index < sensitivities->differencedInRun.size() && sensitivities->differencedInRun[index]);
        };
        for (std::size_t index = 0; score.hasGradient && index < sensitivities->parameters.size(); ++index) {
            if (!differencedHere(index)) continue;
            if (index < score.objectiveGradient.size()) score.objectiveGradient[index] = std::numeric_limits<double>::quiet_NaN();
            for (auto& gradient : score.reachedGradients) if (index < gradient.size()) gradient[index] = std::numeric_limits<double>::quiet_NaN();
        }
        // A fit to measured data, as written (never maximised, and with no limits): its residuals too, with a differenced parameter's
        // column NaN.
        if (score.hasGradient && !problem.maximize && measures.limits.empty() && !measures.objective->residuals(run, score.residuals, score.residualJacobian)) {
            score.residuals.clear();
            score.residualJacobian.clear();
        }
        const auto columns = sensitivities->parameters.size();
        for (std::size_t index = 0; columns && index < score.residualJacobian.size(); ++index) {
            if (differencedHere(index % columns)) score.residualJacobian[index] = std::numeric_limits<double>::quiet_NaN();
        }
    }
    return score;
}

FittingTrialScore evaluateFittingTrial(const FittingProblem& problem, const std::vector<double>& parameterValues,
    const std::filesystem::path& scratchOutputPath) {
    return scoreFittingTrial(problem, makeFittingMeasures(problem), parameterValues, scratchOutputPath);
}

namespace {
// Whether a document runs anything that keeps state outside one simulation: a program or an FMU, as a node's, a term's or a relationship's
// implementation, anywhere in it.
bool namesAnImplementation(const boost::property_tree::ptree& tree) {
    for (const auto& [key, child] : tree) {
        if (key == "implementation" || namesAnImplementation(child)) return true;
    }
    return false;
}

bool fittingNamesAnImplementation(const FittingProblem& problem) {
    if (!problem.baseSource) return namesAnImplementation(problem.baseDocument);
    bool found = false;
    problem.baseSource->forEachTree([&](const boost::property_tree::ptree& tree) { found = found || namesAnImplementation(tree); });
    return found;
}

// Thrown from inside the loss to unwind an optimizer when the fit is to end now; the optimizer backends turn any exception from the
// loss into an early return, and runParameterFit() reads the best simulated values from its own record, not from the optimizer.
struct FittingStopped : std::runtime_error {
    explicit FittingStopped(const std::string& reason) : std::runtime_error(reason) {}
};
}

GradientCheck checkFittingGradient(const FittingProblem& problem, const std::vector<std::vector<double>>& points) {
    checkFittingObjective(problem);
    const auto measures = makeFittingMeasures(problem);
    const auto limitations = problem.options.exactGradients ? gradientLimitations(problem, measures)
        : std::vector<std::optional<GradientLimitation>>(problem.tunableParameters.size(), GradientLimitation{"requested", "differences were asked for", {}});
    GradientCheck check;
    auto parameters = sensitivityParameters(problem);
    std::size_t exactCount = 0;
    for (std::size_t index = 0; index < problem.tunableParameters.size(); ++index) {
        check.parameterIds.push_back(problem.tunableParameters[index].parameterId);
        check.exact.push_back(limitations[index] ? 0 : 1);
        parameters[index].differenced = limitations[index].has_value();
        exactCount += limitations[index] ? 0 : 1;
        if (limitations[index] && check.reasonCode.empty()) check.reasonCode = limitations[index]->code;
    }
    check.kind = exactCount == 0 ? "differences" : exactCount == parameters.size() ? "exact" : "mixed";
    const auto scratch = std::filesystem::temp_directory_path() / ("konjugateGradientCheck-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + ".bin");
    const auto loss = [&](const std::vector<double>& values) { return scoreFittingTrial(problem, measures, values, scratch).objective; };
    for (const auto& values : points) {
        if (values.size() != parameters.size()) throw std::runtime_error("A point to check has " + std::to_string(values.size()) + " values for " +
            std::to_string(parameters.size()) + " tuned parameters.");
        GradientCheck::Point point;
        point.values = values;
        SensitivityRequest request;
        request.parameters = parameters;
        const auto score = scoreFittingTrial(problem, measures, values, scratch, exactCount ? &request : nullptr);
        point.objective = score.objective;
        point.plainObjective = loss(values);
        point.gradient.assign(values.size(), std::numeric_limits<double>::quiet_NaN());
        if (score.hasGradient) point.gradient = score.objectiveGradient;
        else point.unavailable = exactCount ? (request.computed ? "a measure gave no gradient" : request.unavailable) : "no parameter is exact";
        // A parameter the run left to differences (a program found to keep memory) is said so.
        for (std::size_t index = 0; index < request.differencedInRun.size() && index < check.exact.size(); ++index) {
            if (!request.differencedInRun[index] || !check.exact[index]) continue;
            check.exact[index] = 0;
            --exactCount;
            if (check.reasonCode.empty()) check.reasonCode = request.differencedInRunCode;
        }
        for (std::size_t index = 0; index < values.size(); ++index) {
            const auto central = [&](double step) {
                auto forward = values;
                auto backward = values;
                forward[index] += step;
                backward[index] -= step;
                return (loss(forward) - loss(backward)) / (2.0 * step);
            };
            const double step = std::max(1e-8, 1e-4 * std::abs(values[index]));
            point.differences.push_back(central(step));
            point.finerDifferences.push_back(central(step / 2.0));
        }
        check.points.push_back(std::move(point));
    }
    check.kind = exactCount == 0 ? "differences" : exactCount == parameters.size() ? "exact" : "mixed";
    std::error_code removeError;
    std::filesystem::remove(scratch, removeError);
    return check;
}

FittingReport runParameterFit(const FittingProblem& problem, const FittingProgressCallback& onProgress, const FittingMonitor& monitor) {
    // "automatic" is chosen below, once it is known whether the gradient is exact; any other id is checked now, before anything runs.
    const bool automatic = problem.optimizerBackendId == automaticBackendId;
    auto backend = automatic ? nullptr : createOptimizerBackend(problem.optimizerBackendId);
    // An objective that cannot be read is the person's to fix, so it ends the fit before any simulation instead of scoring every trial as failed.
    checkFittingObjective(problem);
    // What scores a trial, made once for the whole fit rather than read again for every simulation. Its limits may be drawn in a little
    // in the rounds that bring the best values back inside them (below); what a limit is judged against is always the one written.
    auto measures = makeFittingMeasures(problem);
    // Per tuned parameter, why its gradient is differenced (none for an exact one), worked out once; "unavailable" when none is exact, with
    // the first parameter's reason, and "mixed" when some are (docs/proposals/tuningGradients.md, "Where a person meets it").
    std::optional<std::vector<std::optional<GradientLimitation>>> knownLimitations;
    const auto limitationsNow = [&]() -> const std::vector<std::optional<GradientLimitation>>& {
        if (!knownLimitations) knownLimitations = problem.options.exactGradients ? gradientLimitations(problem, measures)
            : std::vector<std::optional<GradientLimitation>>(problem.tunableParameters.size(),
                GradientLimitation{"requested", "the fit was asked to difference every gradient", {}});
        return *knownLimitations;
    };
    const auto exactCount = [&] {
        const auto& limitations = limitationsNow();
        return static_cast<std::size_t>(std::count_if(limitations.begin(), limitations.end(), [](const auto& limitation) { return !limitation; }));
    };
    // The first differenced parameter's reason: for the whole gradient when none is exact, for the rest when some are.
    const auto firstLimitation = [&]() -> std::optional<GradientLimitation> {
        for (const auto& limitation : limitationsNow()) if (limitation) return limitation;
        return std::nullopt;
    };
    const auto unavailableNow = [&]() -> std::optional<GradientLimitation> {
        if (exactCount() > 0 || problem.tunableParameters.empty()) return std::nullopt;
        return firstLimitation();
    };
    const auto mixedNow = [&] { return exactCount() > 0 && exactCount() < problem.tunableParameters.size(); };
    // The automatic choice (docs/proposals/tuningGradients.md, "Where a person meets it"): Levenberg–Marquardt for measured data when the
    // gradient is exact, SLSQP for any other objective whose gradient is exact, BOBYQA, which needs none, when it is not.
    std::string backendId = problem.optimizerBackendId;
    std::string backendChoice;
    if (automatic) {
        const bool measuredData = problem.objective.empty() && !problem.program && measures.limits.empty() && !problem.maximize;
        // With some parameters differenced: Levenberg–Marquardt for measured data, their columns of the residuals' Jacobian by differences
        // at the points it accepts; SLSQP otherwise, the exact components and the rest differenced.
        if (!unavailableNow() && mixedNow()) {
            backendId = measuredData ? levenbergMarquardtBackendId : "nlopt-slsqp";
            backendChoice = measuredData ? "leastSquaresMixed" : "mixedGradient";
        } else if (!unavailableNow() && measuredData) {
            backendId = levenbergMarquardtBackendId;
            backendChoice = "leastSquares";
        } else if (!unavailableNow()) {
            backendId = "nlopt-slsqp";
            backendChoice = "exactGradient";
        } else {
            backendId = "nlopt-bobyqa";
            backendChoice = "noExactGradient";
        }
        backend = createOptimizerBackend(backendId);
    }
    std::vector<FittingConstraint> writtenLimits;
    for (const auto& [constraint, measure] : measures.limits) writtenLimits.push_back(constraint);
    // How far a trial's reached values pass the written limits, the largest, relative to each limit as the penalty measures it.
    const auto violationOf = [&](const std::vector<double>& reached) {
        double worst = 0.0;
        for (std::size_t index = 0; index < writtenLimits.size() && index < reached.size(); ++index) {
            const auto& limit = writtenLimits[index];
            const double excess = limit.atMost ? reached[index] - limit.limit : limit.limit - reached[index];
            const double scale = limit.limit != 0.0 ? std::abs(limit.limit) : std::max(1.0, std::abs(reached[index]));
            worst = std::max(worst, std::isnan(excess) ? std::numeric_limits<double>::infinity() : std::max(0.0, excess) / scale);
        }
        return worst;
    };
    // The search always minimises; maximising searches for the smallest negative. What is reported is the objective as written.
    const auto shown = [&](double loss) { return problem.maximize ? -loss : loss; };
    const auto scratchPath = std::filesystem::temp_directory_path() /
        ("konjugateFittingTrial-" + std::to_string(reinterpret_cast<std::uintptr_t>(&problem)) + ".bin");

    std::vector<double> initialValues;
    std::vector<ParameterBounds> bounds;
    initialValues.reserve(problem.tunableParameters.size());
    bounds.reserve(problem.tunableParameters.size());
    for (const auto& tunable : problem.tunableParameters) {
        initialValues.push_back(tunable.initialValue);
        bounds.push_back(tunable.bounds);
    }

    const auto started = std::chrono::steady_clock::now();
    const auto elapsedSeconds = [&] { return std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count(); };
    std::size_t evaluations = 0;
    std::size_t failedTrials = 0;
    double bestLoss = std::numeric_limits<double>::infinity();
    double worstLoss = 0.0;
    bool haveFinite = false;
    std::vector<double> bestValues = initialValues;
    std::string stopReason;
    // Constraints add `penaltyScale * (relative violation)^2` to the score. The scale is set from the starting values' own objective, so that
    // breaking a limit by 1% costs about a tenth of it, and any real violation outweighs the objective's own changes.
    double penaltyScale = 0.0;
    double bestViolation = 0.0;
    std::vector<double> bestReached;
    // The best values that keep every written limit, by the objective alone: what is reported when there are limits and any trial kept
    // them, so a limit reported as holding holds (the penalty alone lets the best values settle a little past a limit).
    double bestFeasibleObjective = std::numeric_limits<double>::infinity();
    // How far past a written limit still keeps it: nothing, but for limits passed to SLSQP as constraints, which it holds to its own
    // tolerance (and lands on, where the objective pulls past them).
    double keepsWithin = 0.0;
    double bestFeasibleViolation = 0.0;
    std::vector<double> bestFeasibleValues;
    std::vector<double> bestFeasibleReached;
    double startObjective = std::numeric_limits<double>::quiet_NaN();
    double startViolation = 0.0;

    // Whether to go on: asked before every simulation but the starting values' (and before each batch of probes run side by side).
    const auto checkGoOn = [&] {
        if (monitor.stopRequested && monitor.stopRequested()) {
            stopReason = "stoppedByUser";
            throw FittingStopped(stopReason);
        }
        if (problem.options.maxSeconds > 0.0 && elapsedSeconds() >= problem.options.maxSeconds) {
            stopReason = "maxTimeReached";
            throw FittingStopped(stopReason);
        }
    };
    // One simulation and its measures, touching nothing shared, so that several may run at once; a simulation that fails is a failed
    // trial, not an error.
    struct TrialOutcome {
        bool ran = false;
        FittingTrialScore trial;
    };
    const auto simulate = [&](const std::vector<double>& values, const std::filesystem::path& scratch) {
        TrialOutcome outcome;
        try {
            outcome.trial = scoreFittingTrial(problem, measures, values, scratch);
            outcome.ran = true;
        } catch (const std::exception&) {
        }
        return outcome;
    };
    // What a simulation's outcome does to the fit, one at a time, in the order the search asked for them: counts it, keeps the best, and
    // tells the monitor. A gradient's difference probe is a simulation like any other (counted, and a failed one is a failed trial), but
    // never a candidate for the best values: a probe a step past the best point is not an answer the search chose, and was reported as
    // one (a torque constant bounded at 2 given as 2.0002, docs/proposals/tuningGradients.md).
    const auto record = [&](const std::vector<double>& values, const TrialOutcome& outcome, bool baseline, bool probe) {
        evaluations += 1;
        double loss = 0.0;
        double violation = 0.0;
        bool failed = !outcome.ran;
        std::vector<double> reached;
        if (outcome.ran) {
            const auto& trial = outcome.trial;
            if (baseline) penaltyScale = std::isfinite(trial.objective) ? 1e3 * std::max(1.0, std::abs(trial.objective)) : 1e6;
            loss = trial.objective + penaltyScale * trial.violationSquares;
            reached = trial.reached;
            violation = violationOf(reached);
            failed = !std::isfinite(loss);
            if (baseline) {
                startObjective = shown(trial.objective);
                startViolation = violation;
            }
            if (!failed && !probe && !writtenLimits.empty() && violation <= keepsWithin && trial.objective < bestFeasibleObjective) {
                bestFeasibleObjective = trial.objective;
                bestFeasibleViolation = violation;
                bestFeasibleValues = values;
                bestFeasibleReached = reached;
            }
        }
        if (failed) {
            failedTrials += 1;
            loss = haveFinite ? std::max(10.0 * worstLoss, 1e-12) : 1e12;
        } else {
            haveFinite = true;
            worstLoss = std::max(worstLoss, loss);
            if (!probe && loss < bestLoss) {
                bestLoss = loss;
                bestValues = values;
                bestViolation = violation;
                bestReached = reached;
            }
        }
        if (monitor.onTrial) {
            FittingTrialEvent event;
            event.iteration = evaluations;
            event.loss = shown(loss);
            event.bestLoss = shown(bestLoss);
            event.failed = failed;
            event.failedTrials = failedTrials;
            event.elapsedSeconds = elapsedSeconds();
            event.parameterValues = values;
            event.bestParameterValues = bestValues;
            event.baseline = baseline;
            event.violation = failed ? 0.0 : violation;
            event.bestViolation = bestViolation;
            if (baseline) {
                for (const auto& tunable : problem.tunableParameters) event.parameterIds.push_back(tunable.parameterId);
                // What the search is and the gradient it takes, said from the start.
                event.backend = backendId;
                event.backendChoice = backendChoice;
                event.gradient = !backend->usesGradient() ? "none" : unavailableNow() ? "differences" : mixedNow() ? "mixed" : "exact";
                if (backend->usesGradient() && (unavailableNow() || mixedNow())) event.gradientReason = firstLimitation()->code;
                if (backend->usesGradient()) {
                    event.gradientExactParameters = exactCount();
                    event.gradientParameters = problem.tunableParameters.size();
                }
            }
            monitor.onTrial(event);
        }
        return loss;
    };
    const auto score = [&](const std::vector<double>& values, bool baseline, bool probe) {
        if (!baseline) checkGoOn();
        return record(values, simulate(values, scratchPath), baseline, probe);
    };

    // The starting values first, on their own: it is what every later value is compared with, and how long it took is the cost of
    // one simulation, which is what lets the app say how long the rest should take.
    score(initialValues, true, false);

    // A point's probes side by side (recommendation 2), each simulated into a result file of its own, and recorded afterwards in the
    // order they were asked for, so the gradient, the counts and the events are the same as one after another. Only when nothing a
    // trial runs keeps state outside it: a program or an FMU in the model, or a program as the objective, runs its probes one at a time.
#if defined(__EMSCRIPTEN__) && !defined(__EMSCRIPTEN_PTHREADS__)
    // The default web build has no threads; a TaskExecutor there would abort the whole WASM instance (see simulationRunner.cpp).
    const bool probesSideBySide = false;
#else
    const bool probesSideBySide = problem.options.probeThreads != 1 && !problem.program && !fittingNamesAnImplementation(problem);
#endif
    std::unique_ptr<TaskExecutor> probeExecutor;
    if (probesSideBySide) {
        const std::size_t cores = std::max(1u, std::thread::hardware_concurrency());
        const std::size_t threads = problem.options.probeThreads ? problem.options.probeThreads : cores;
        const std::size_t most = 2 * problem.tunableParameters.size();
        if (threads > 1 && most > 1) probeExecutor = std::make_unique<TaskExecutor>(std::min(threads, most));
    }
    const auto probeScratch = [&](std::size_t index) {
        auto path = scratchPath;
        path += "-probe" + std::to_string(index);
        return path;
    };

    std::vector<FittingProgressUpdate> iterationLog;
    const LossFunction loss = [&](const std::vector<double>& values) { return score(values, false, false); };
    const ProbeFunction probe = [&](const std::vector<std::vector<double>>& points) {
        std::vector<double> scores;
        scores.reserve(points.size());
        if (!probeExecutor || points.size() < 2) {
            for (const auto& point : points) scores.push_back(score(point, false, true));
            return scores;
        }
        checkGoOn();
        std::vector<std::future<TrialOutcome>> running;
        running.reserve(points.size());
        for (std::size_t index = 0; index < points.size(); ++index) {
            running.push_back(probeExecutor->submit([&, index] { return simulate(points[index], probeScratch(index)); }));
        }
        std::vector<TrialOutcome> outcomes;
        outcomes.reserve(points.size());
        for (auto& future : running) outcomes.push_back(future.get());
        for (std::size_t index = 0; index < points.size(); ++index) scores.push_back(record(points[index], outcomes[index], false, true));
        return scores;
    };
    const FittingProgressCallback captureProgress = [&](const FittingProgressUpdate& update) {
        iterationLog.push_back(update);
        if (onProgress) onProgress(update);
    };

    // Exact gradients (docs/proposals/tuningGradients.md, recommendations 3 and 6) for a search that asks for one, when the model, its
    // method and every measure allow them: the loss and its gradient from one simulation and its forward sensitivities. Otherwise, and
    // for any trial whose run could not give them, the gradient is differences, as it always was.
    OptimizationObjective objective{loss, probe, {}, {}, {}, {}, 0, {}};
    bool limitsAsConstraints = false;
    FittingReport::GradientUse gradientUse;
    std::size_t differencedTrials = 0;
    std::string differencedTrialReason;
    auto sensitivityList = sensitivityParameters(problem);
    // Parameters a trial's run left to differences although the fit did not (a version 2 program found to keep memory), and why.
    std::vector<unsigned char> differencedByRuns(problem.tunableParameters.size(), 0);
    std::optional<GradientLimitation> differencedByRunsReason;
    const auto noteRun = [&](const SensitivityRequest& request) {
        for (std::size_t index = 0; index < request.differencedInRun.size() && index < differencedByRuns.size(); ++index) {
            if (!request.differencedInRun[index]) continue;
            differencedByRuns[index] = 1;
            if (!differencedByRunsReason) differencedByRunsReason = GradientLimitation{request.differencedInRunCode, request.differencedInRunReason, {}};
        }
    };
    const bool mixed = backend->usesGradient() && mixedNow();
    if (backend->usesGradient()) {
        const auto unavailable = unavailableNow();
        const auto& limitations = limitationsNow();
        for (std::size_t index = 0; index < problem.tunableParameters.size(); ++index) {
            (limitations[index] ? gradientUse.differencedParameters : gradientUse.exactParameters).push_back(problem.tunableParameters[index].parameterId);
            sensitivityList[index].differenced = limitations[index].has_value();
        }
        gradientUse.kind = unavailable ? "differences" : mixed ? "mixed" : "exact";
        if (const auto limitation = firstLimitation()) {
            gradientUse.reason = limitation->message;
            gradientUse.reasonCode = limitation->code;
            gradientUse.reasonMethod = limitation->method;
        }
        if (!unavailable) gradientUse.note = exactGradientNote(problem, measures);
        if (!gradientUse.note.empty()) gradientUse.noteCode = "switchesNotLocated";
        if (!unavailable) {
            objective.exact.assign(problem.tunableParameters.size(), 1);
            for (std::size_t index = 0; index < problem.tunableParameters.size(); ++index) if (limitations[index]) objective.exact[index] = 0;
            // A fit to measured data: its residuals and their Jacobian from one simulation (Levenberg–Marquardt's), a differenced
            // parameter's column NaN, which the search fills from the residuals at difference probes.
            objective.residualProbes = [&](const std::vector<std::vector<double>>& points) {
                std::vector<std::vector<double>> probed;
                for (const auto& values : points) {
                    checkGoOn();
                    SensitivityRequest request;
                    request.parameters = sensitivityList;
                    TrialOutcome outcome;
                    try {
                        outcome.trial = scoreFittingTrial(problem, measures, values, scratchPath, &request);
                        noteRun(request);
                        outcome.ran = true;
                    } catch (const std::exception&) {
                    }
                    record(values, outcome, false, true);
                    probed.push_back(outcome.ran ? outcome.trial.residuals : std::vector<double>{});
                }
                return probed;
            };
            objective.residuals = [&](const std::vector<double>& values, std::vector<double>& residuals, std::vector<double>& jacobian) {
                checkGoOn();
                SensitivityRequest request;
                request.parameters = sensitivityList;
                TrialOutcome outcome;
                try {
                    outcome.trial = scoreFittingTrial(problem, measures, values, scratchPath, &request);
                    noteRun(request);
                    outcome.ran = true;
                } catch (const std::exception&) {
                }
                const double value = record(values, outcome, false, false);
                residuals.clear();
                jacobian.clear();
                if (!outcome.ran || outcome.trial.residuals.empty() || !std::isfinite(value)) {
                    ++differencedTrials;
                    differencedTrialReason = !outcome.ran ? "its simulation failed" : request.computed ? "a measure gave no residuals" : request.unavailable;
                    return value;
                }
                residuals = std::move(outcome.trial.residuals);
                jacobian = std::move(outcome.trial.residualJacobian);
                return value;
            };
            // Limits as constraints for SLSQP (recommendation 7): the objective without the penalty, and each limit's relative excess,
            // at most 0 when it holds, as scoreFittingTrial measures it, with their gradients from the same simulation.
            if (backendId == "nlopt-slsqp" && !measures.limits.empty() && !mixed) {
                limitsAsConstraints = true;
                keepsWithin = 1e-6;
                objective.constraintCount = measures.limits.size();
                objective.constrained = [&](const std::vector<double>& values, std::vector<double>& gradient, std::vector<double>& constraints,
                                            std::vector<double>& constraintGradients) {
                    checkGoOn();
                    SensitivityRequest request;
                    request.parameters = sensitivityList;
                    TrialOutcome outcome;
                    try {
                        outcome.trial = scoreFittingTrial(problem, measures, values, scratchPath, &request);
                        noteRun(request);
                        outcome.ran = true;
                    } catch (const std::exception&) {
                    }
                    const double penalised = record(values, outcome, false, false);
                    const auto count = values.size();
                    const auto limits = measures.limits.size();
                    gradient.assign(count, 0.0);
                    constraints.assign(limits, 1.0);
                    constraintGradients.assign(limits * count, 0.0);
                    if (!outcome.ran || !outcome.trial.hasGradient || !std::isfinite(penalised)) {
                        // A run that failed: a value worse than any seen, every limit counted as broken, no slope to follow.
                        ++differencedTrials;
                        differencedTrialReason = !outcome.ran ? "its simulation failed" : request.unavailable;
                        return penalised;
                    }
                    const auto& trial = outcome.trial;
                    gradient = trial.objectiveGradient;
                    for (std::size_t index = 0; index < limits; ++index) {
                        const auto& constraint = measures.limits[index].first;
                        const double reached = trial.reached[index];
                        const bool selfScaled = constraint.limit == 0.0 && std::abs(reached) > 1.0;
                        const double scale = constraint.limit != 0.0 ? std::abs(constraint.limit) : std::max(1.0, std::abs(reached));
                        const double excess = constraint.atMost ? reached - constraint.limit : constraint.limit - reached;
                        // A millionth inside the limit, so SLSQP, which lands on a limit to its own tolerance, lands within it.
                        constraints[index] = excess / scale + 1e-6;
                        for (std::size_t parameter = 0; parameter < count; ++parameter) {
                            const double moved = trial.reachedGradients[index][parameter];
                            const double excessMoved = constraint.atMost ? moved : -moved;
                            const double scaleMoved = selfScaled ? (reached > 0.0 ? moved : -moved) : 0.0;
                            constraintGradients[index * count + parameter] = (excessMoved * scale - excess * scaleMoved) / (scale * scale);
                        }
                    }
                    return trial.objective;
                };
            }
            objective.valueAndGradient = [&](const std::vector<double>& values, std::vector<double>& gradient) {
                checkGoOn();
                SensitivityRequest request;
                request.parameters = sensitivityList;
                TrialOutcome outcome;
                try {
                    outcome.trial = scoreFittingTrial(problem, measures, values, scratchPath, &request);
                    noteRun(request);
                    outcome.ran = true;
                } catch (const std::exception&) {
                }
                const double value = record(values, outcome, false, false);
                gradient.assign(values.size(), std::numeric_limits<double>::quiet_NaN());
                if (!outcome.ran || !outcome.trial.hasGradient || !std::isfinite(value)) {
                    ++differencedTrials;
                    differencedTrialReason = !outcome.ran ? "its simulation failed" : request.computed ? "a measure gave no gradient" : request.unavailable;
                    return value;
                }
                // The loss is the objective and the penalty for breaking each limit: penaltyScale times the square of how far past it,
                // relative to it, as scoreFittingTrial measures it against the limits as they stand (drawn in, in the later rounds).
                const auto& trial = outcome.trial;
                gradient = trial.objectiveGradient;
                for (std::size_t index = 0; index < measures.limits.size() && index < trial.reached.size(); ++index) {
                    const auto& constraint = measures.limits[index].first;
                    const double reached = trial.reached[index];
                    const double excess = constraint.atMost ? reached - constraint.limit : constraint.limit - reached;
                    if (!(excess > 0.0)) continue;
                    const bool selfScaled = constraint.limit == 0.0 && std::abs(reached) > 1.0;
                    const double scale = constraint.limit != 0.0 ? std::abs(constraint.limit) : std::max(1.0, std::abs(reached));
                    const double relative = excess / scale;
                    for (std::size_t parameter = 0; parameter < gradient.size(); ++parameter) {
                        const double moved = trial.reachedGradients[index][parameter];
                        const double excessMoved = constraint.atMost ? moved : -moved;
                        const double scaleMoved = selfScaled ? (reached > 0.0 ? moved : -moved) : 0.0;
                        const double relativeMoved = (excessMoved * scale - excess * scaleMoved) / (scale * scale);
                        gradient[parameter] += penaltyScale * 2.0 * relative * relativeMoved;
                    }
                }
                return value;
            };
        }
    }

    auto outcome = backend->optimize(objective, initialValues, bounds, problem.options, captureProgress);

    // A limit the best values still pass: the penalty grows with the square of how far, so it settles a little past a limit when the
    // objective pulls that way (a tank held to 340 K ending at 340.16 K). Each round draws the limits that are passed in by half as much
    // again as they were passed, and searches on from the best so far, until the best values keep them (at most three rounds; what was
    // found is kept, and a fit stopped or out of time is not carried on).
    for (int round = 0; round < 3 && !limitsAsConstraints && stopReason.empty() && std::isfinite(bestLoss) && bestViolation > 0.0; ++round) {
        for (std::size_t index = 0; index < measures.limits.size() && index < bestReached.size(); ++index) {
            const auto& written = writtenLimits[index];
            const double excess = written.atMost ? bestReached[index] - written.limit : written.limit - bestReached[index];
            if (!(excess > 0.0)) continue;
            auto& drawnIn = measures.limits[index].first.limit;
            drawnIn += (written.atMost ? -1.0 : 1.0) * 1.5 * excess;
        }
        // The penalty is measured from the drawn-in limits now: the best so far is scored again against them.
        bestLoss = std::numeric_limits<double>::infinity();
        try {
            outcome = backend->optimize(objective, bestValues.empty() ? initialValues : bestValues, bounds, problem.options, captureProgress);
        } catch (const FittingStopped&) {
            break;
        }
        if (bestFeasibleValues.size()) break;
    }

    std::error_code removeError;
    std::filesystem::remove(scratchPath, removeError);
    if (probeExecutor) for (std::size_t index = 0; index < 2 * problem.tunableParameters.size(); ++index) {
        std::filesystem::remove(probeScratch(index), removeError);
    }

    FittingReport report;
    report.backend = backendId;
    report.backendChoice = backendChoice;
    report.iterations = std::move(iterationLog);
    report.stopped = !stopReason.empty();
    report.converged = report.stopped ? false : outcome.converged;
    report.terminationReason = report.stopped ? stopReason : outcome.terminationReason;
    report.evaluations = evaluations;
    report.failedTrials = failedTrials;
    report.elapsedSeconds = elapsedSeconds();
    // The best values actually simulated, unless every simulation failed, when the optimizer's own answer is all there is; with limits,
    // the best values that keep them all when any did (their objective is the one reported, with no penalty in it).
    const bool feasible = !bestFeasibleValues.empty();
    const bool haveBest = feasible || std::isfinite(bestLoss);
    report.finalLoss = feasible ? shown(bestFeasibleObjective) : shown(haveBest ? bestLoss : outcome.loss);
    report.finalViolation = feasible ? bestFeasibleViolation : haveBest ? bestViolation : 0.0;
    const auto& finalValues = feasible ? bestFeasibleValues : haveBest ? bestValues : outcome.parameterValues;
    const auto& finalReached = feasible ? bestFeasibleReached : bestReached;
    for (std::size_t index = 0; index < writtenLimits.size(); ++index) {
        report.finalLimits.push_back({ writtenLimits[index].limit, writtenLimits[index].atMost,
            index < finalReached.size() ? finalReached[index] : std::numeric_limits<double>::quiet_NaN() });
    }
    report.startObjective = startObjective;
    report.startViolation = startViolation;
    // A trial whose run could not give its sensitivities was differenced: said beside the reason the rest were exact.
    // The parameters the runs left to differences are said as differenced, with why when nothing else was.
    if (std::any_of(differencedByRuns.begin(), differencedByRuns.end(), [](unsigned char flag) { return flag != 0; })) {
        gradientUse.exactParameters.clear();
        gradientUse.differencedParameters.clear();
        for (std::size_t index = 0; index < problem.tunableParameters.size(); ++index) {
            const bool differenced = differencedByRuns[index] || (knownLimitations && (*knownLimitations)[index]);
            (differenced ? gradientUse.differencedParameters : gradientUse.exactParameters).push_back(problem.tunableParameters[index].parameterId);
        }
        gradientUse.kind = gradientUse.exactParameters.empty() ? "differences" : "mixed";
        if (gradientUse.reasonCode.empty() && differencedByRunsReason) {
            gradientUse.reason = differencedByRunsReason->message;
            gradientUse.reasonCode = differencedByRunsReason->code;
        }
    }
    if ((gradientUse.kind == "exact" || gradientUse.kind == "mixed") && differencedTrials) {
        const auto trials = std::to_string(differencedTrials) + (differencedTrials == 1 ? " trial was" : " trials were") + " differenced: " + differencedTrialReason;
        gradientUse.reason = gradientUse.kind == "mixed" ? gradientUse.reason + "; " + trials : trials;
    }
    report.gradient = std::move(gradientUse);
    report.finalParameters.reserve(problem.tunableParameters.size());
    for (std::size_t index = 0; index < problem.tunableParameters.size(); ++index) {
        report.finalParameters.emplace_back(problem.tunableParameters[index].parameterId, finalValues[index]);
    }
    return report;
}

}
