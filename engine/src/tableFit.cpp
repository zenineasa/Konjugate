/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "tableFit.hpp"

#include "executionPlan.hpp"
#include "jacobianAssembly.hpp"
#include "levenbergMarquardt.hpp"
#include "optimizerBackend.hpp"

#include <Eigen/Dense>
#include <boost/property_tree/json_parser.hpp>

#include <algorithm>
#include <atomic>
#include <exception>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <limits>
#include <memory>
#include <numeric>
#include <optional>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <system_error>
#include <thread>
#include <unordered_map>
#include <vector>

namespace konjugate {
namespace {

using boost::property_tree::ptree;
constexpr double notANumber = std::numeric_limits<double>::quiet_NaN();
constexpr double infinity = std::numeric_limits<double>::infinity();

// ---- JSON, with numbers as numbers -------------------------------------------------------------------------------------------------

std::string jsonNumber(double value) {
    if (!std::isfinite(value)) return "null";
    char text[40];
    std::snprintf(text, sizeof text, "%.17g", value);
    return text;
}

std::string jsonString(const std::string& text) {
    std::string out = "\"";
    for (const unsigned char character : text) {
        switch (character) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (character < 0x20) {
                    char escaped[8];
                    std::snprintf(escaped, sizeof escaped, "\\u%04x", character);
                    out += escaped;
                } else {
                    out += static_cast<char>(character);
                }
        }
    }
    return out + "\"";
}

// An equation as MathJSON: a number, a symbol, or an operation of arguments.
struct Expression {
    enum class Kind { number, symbol, call } kind = Kind::number;
    double number = 0;
    std::string name;
    std::vector<Expression> arguments;
};

Expression number(double value) { return {Expression::Kind::number, value, {}, {}}; }
Expression symbol(const std::string& name) { return {Expression::Kind::symbol, 0, name, {}}; }
Expression call(const std::string& operation, std::vector<Expression> arguments) { return {Expression::Kind::call, 0, operation, std::move(arguments)}; }

std::string toJson(const Expression& expression) {
    if (expression.kind == Expression::Kind::number) return jsonNumber(expression.number);
    if (expression.kind == Expression::Kind::symbol) return jsonString(expression.name);
    std::string out = "[" + jsonString(expression.name);
    for (const auto& argument : expression.arguments) out += "," + toJson(argument);
    return out + "]";
}

ptree toTree(const Expression& expression) {
    ptree tree;
    if (expression.kind == Expression::Kind::number) {
        char text[40];
        std::snprintf(text, sizeof text, "%.17g", expression.number);
        tree.put_value(std::string(text));
        return tree;
    }
    if (expression.kind == Expression::Kind::symbol) {
        tree.put_value(expression.name);
        return tree;
    }
    ptree head;
    head.put_value(expression.name);
    tree.push_back({"", head});
    for (const auto& argument : expression.arguments) tree.push_back({"", toTree(argument)});
    return tree;
}

bool numericText(const std::string& text) {
    if (text.empty()) return false;
    char* end = nullptr;
    std::strtod(text.c_str(), &end);
    return end && *end == '\0';
}

// A MathJSON tree from a configuration as JSON, each symbol in `values` written as its number.
std::string treeJson(const ptree& tree, const std::unordered_map<std::string, double>& values) {
    if (tree.empty()) {
        const auto& text = tree.data();
        const auto found = values.find(text);
        if (found != values.end()) return jsonNumber(found->second);
        if (numericText(text)) return jsonNumber(std::strtod(text.c_str(), nullptr));
        return jsonString(text);
    }
    std::string out = "[";
    bool first = true;
    for (const auto& [unused, child] : tree) {
        out += (first ? "" : ",") + treeJson(child, values);
        first = false;
    }
    return out + "]";
}

// ---- The table -------------------------------------------------------------------------------------------------------------------

std::vector<std::string> splitCsvLine(const std::string& line) {
    std::vector<std::string> cells;
    std::string cell;
    bool quoted = false;
    for (std::size_t index = 0; index < line.size(); ++index) {
        const char character = line[index];
        if (quoted) {
            if (character == '"' && index + 1 < line.size() && line[index + 1] == '"') cell += '"', ++index;
            else if (character == '"') quoted = false;
            else cell += character;
        } else if (character == '"') {
            quoted = true;
        } else if (character == ',') {
            cells.push_back(cell);
            cell.clear();
        } else if (character != '\r') {
            cell += character;
        }
    }
    cells.push_back(cell);
    for (auto& entry : cells) {
        const auto start = entry.find_first_not_of(" \t");
        const auto end = entry.find_last_not_of(" \t");
        entry = start == std::string::npos ? std::string() : entry.substr(start, end - start + 1);
    }
    return cells;
}

// ---- Candidates ------------------------------------------------------------------------------------------------------------------

enum class Transform { identity, inverse, logarithm, squareRoot };

const char* transformName(Transform transform) {
    switch (transform) {
        case Transform::inverse: return "inverse";
        case Transform::logarithm: return "log";
        case Transform::squareRoot: return "sqrt";
        default: return "identity";
    }
}

double applyTransform(Transform transform, double value) {
    switch (transform) {
        case Transform::inverse: return 1.0 / value;
        case Transform::logarithm: return std::log(value);
        case Transform::squareRoot: return std::sqrt(value);
        default: return value;
    }
}

Expression transformExpression(Transform transform, const std::string& key) {
    switch (transform) {
        case Transform::inverse: return call("Divide", {number(1), symbol(key)});
        case Transform::logarithm: return call("Ln", {symbol(key)});
        case Transform::squareRoot: return call("Sqrt", {symbol(key)});
        default: return symbol(key);
    }
}

std::string transformText(Transform transform, const std::string& key) {
    switch (transform) {
        case Transform::inverse: return "1/" + key;
        case Transform::logarithm: return "ln " + key;
        case Transform::squareRoot: return "√" + key;
        default: return key;
    }
}

struct Structure {
    std::vector<Transform> transforms;
    int degree = 1;
    bool cross = false;
    bool logOutput = false;
};

// Each input as the candidate reads it: transformed, then mapped onto [-1, 1] over the table (z = (u − center) / halfRange), so high
// powers stay well conditioned. An input that does not vary has halfRange 0 and no term.
struct ScaledInput {
    std::string key;
    Transform transform = Transform::identity;
    double center = 0;
    double halfRange = 0;
};

struct Scores {
    double rms = notANumber, maximum = notANumber, rmsOfSpread = notANumber, maximumOfSpread = notANumber, largestRelative = notANumber;
    double standardisedRms = notANumber, standardError = notANumber, score = infinity;
};

struct Coefficient {
    std::vector<int> exponents; // a polynomial's term
    std::string symbol;         // a form's coefficient
    double value = 0;
    double standardError = notANumber;
};

struct Candidate {
    std::string id, family, description;
    Structure structure;
    std::vector<ScaledInput> inputs;
    double ridge = 0;
    std::vector<Coefficient> coefficients;
    std::string mathJson;
    ptree mathJsonTree;
    Scores scores;
    std::vector<double> heldOut;
    std::vector<std::vector<double>> curves; // [input][grid point]: the equation along each input, the others at the middle of the box
    std::vector<double> fittedValues;        // [row]: the equation at each row's inputs
    bool signChange = false;
    bool form = false;
    bool converged = true;
    std::string terminationReason;
};

// The output's rows the fit uses, and what it knows of each.
struct OutputData {
    std::string key;
    std::vector<std::vector<double>> inputs; // [row][input]
    std::vector<double> values;
    std::vector<double> deviations;          // empty when unweighted
    std::vector<int> fold;
    int folds = 0;
    double spread = 0;
};

Scores scoreHeldOut(const OutputData& data, const std::vector<double>& predictions) {
    Scores scores;
    const auto rows = data.values.size();
    const bool weighted = !data.deviations.empty();
    double squares = 0, standardisedSquares = 0, largest = 0, relative = 0;
    bool anyRelative = false, finite = true;
    std::vector<double> foldSquares(static_cast<std::size_t>(data.folds), 0.0), foldCounts(static_cast<std::size_t>(data.folds), 0.0);
    for (std::size_t row = 0; row < rows; ++row) {
        const double error = predictions[row] - data.values[row];
        if (!std::isfinite(error)) finite = false;
        squares += error * error;
        largest = std::max(largest, std::abs(error));
        if (data.values[row] != 0) {
            relative = std::max(relative, std::abs(error) / std::abs(data.values[row]));
            anyRelative = true;
        }
        const double standardised = weighted ? error / data.deviations[row] : error;
        standardisedSquares += standardised * standardised;
        foldSquares[static_cast<std::size_t>(data.fold[row])] += standardised * standardised;
        foldCounts[static_cast<std::size_t>(data.fold[row])] += 1;
    }
    if (!finite) return scores;
    scores.rms = std::sqrt(squares / static_cast<double>(rows));
    scores.maximum = largest;
    scores.rmsOfSpread = data.spread > 0 ? scores.rms / data.spread : notANumber;
    scores.maximumOfSpread = data.spread > 0 ? largest / data.spread : notANumber;
    scores.largestRelative = anyRelative ? relative : notANumber;
    if (weighted) scores.standardisedRms = std::sqrt(standardisedSquares / static_cast<double>(rows));
    // The error of each fold's held-out rows, and how much it varies: the standard error of the score.
    std::vector<double> foldScores;
    for (std::size_t fold = 0; fold < foldSquares.size(); ++fold) {
        if (foldCounts[fold] > 0) foldScores.push_back(std::sqrt(foldSquares[fold] / foldCounts[fold]));
    }
    if (foldScores.size() >= 2) {
        const double mean = std::accumulate(foldScores.begin(), foldScores.end(), 0.0) / static_cast<double>(foldScores.size());
        double variance = 0;
        for (const double value : foldScores) variance += (value - mean) * (value - mean);
        variance /= static_cast<double>(foldScores.size() - 1);
        scores.standardError = std::sqrt(variance / static_cast<double>(foldScores.size()));
    }
    scores.score = weighted ? scores.standardisedRms : scores.rms;
    return scores;
}

// Every term of total degree at most `degree` in `count` inputs (with cross terms), or each input's own powers (without), the constant
// first, in order of degree.
std::vector<std::vector<int>> monomials(std::size_t count, const std::vector<bool>& varies, int degree, bool cross) {
    std::vector<std::vector<int>> terms{std::vector<int>(count, 0)};
    if (!cross) {
        for (int power = 1; power <= degree; ++power) {
            for (std::size_t input = 0; input < count; ++input) {
                if (!varies[input]) continue;
                std::vector<int> term(count, 0);
                term[input] = power;
                terms.push_back(term);
            }
        }
        return terms;
    }
    for (int total = 1; total <= degree; ++total) {
        std::vector<int> term(count, 0);
        // Every way of sharing `total` among the inputs that vary, the first input's power highest first.
        const std::function<void(std::size_t, int)> share = [&](std::size_t input, int left) {
            if (input == count) {
                if (left == 0) terms.push_back(term);
                return;
            }
            if (!varies[input]) {
                term[input] = 0;
                share(input + 1, left);
                return;
            }
            for (int power = left; power >= 0; --power) {
                term[input] = power;
                share(input + 1, left - power);
            }
            term[input] = 0;
        };
        share(0, total);
    }
    return terms;
}

struct LinearFit {
    Eigen::VectorXd coefficients;
    Eigen::VectorXd standardErrors;
};

// Ridge least squares on the rows in `use`, weighted by `weights` scaled to a mean of 1 (so the penalty means the same whatever the
// output's noise), the penalty on every coefficient but the constant. With `covariance`, the coefficients' standard errors too:
// σ² M⁻¹ ZᵀWZ M⁻¹ (M the penalised normal matrix), σ² from the given deviations, or from the residuals when there are none.
LinearFit solveRidge(const Eigen::MatrixXd& design, const Eigen::VectorXd& targets, const Eigen::VectorXd& weights, const std::vector<std::size_t>& use,
                     double penalty, bool weighted, bool covariance) {
    const auto rows = static_cast<Eigen::Index>(use.size());
    const auto columns = design.cols();
    double meanWeight = 0;
    for (const auto row : use) meanWeight += weights[static_cast<Eigen::Index>(row)];
    meanWeight /= static_cast<double>(use.size());
    const Eigen::Index penaltyRows = penalty > 0 ? columns - 1 : 0;
    Eigen::MatrixXd system = Eigen::MatrixXd::Zero(rows + penaltyRows, columns);
    Eigen::VectorXd right = Eigen::VectorXd::Zero(rows + penaltyRows);
    for (Eigen::Index index = 0; index < rows; ++index) {
        const auto row = static_cast<Eigen::Index>(use[static_cast<std::size_t>(index)]);
        const double scale = std::sqrt(weights[row] / meanWeight);
        system.row(index) = scale * design.row(row);
        right[index] = scale * targets[row];
    }
    const double root = std::sqrt(penalty * static_cast<double>(rows));
    for (Eigen::Index column = 1; column <= penaltyRows; ++column) system(rows + column - 1, column) = root;
    LinearFit fit;
    fit.coefficients = system.colPivHouseholderQr().solve(right);
    if (!covariance) return fit;
    const Eigen::MatrixXd weightedDesign = system.topRows(rows);
    const Eigen::MatrixXd normal = weightedDesign.transpose() * weightedDesign;
    const Eigen::MatrixXd penalised = system.transpose() * system;
    const Eigen::MatrixXd inverse = penalised.completeOrthogonalDecomposition().pseudoInverse();
    double variance;
    if (weighted) {
        variance = 1.0 / meanWeight;
    } else {
        const Eigen::VectorXd residuals = weightedDesign * fit.coefficients - right.head(rows);
        const double freedom = static_cast<double>(rows - columns);
        variance = freedom > 0 ? residuals.squaredNorm() / freedom : notANumber;
    }
    const Eigen::MatrixXd covarianceMatrix = variance * inverse * normal * inverse;
    fit.standardErrors = covarianceMatrix.diagonal().cwiseMax(0.0).cwiseSqrt();
    return fit;
}

std::string structureDescription(const Structure& structure, const std::vector<ScaledInput>& inputs) {
    std::vector<std::string> names;
    for (const auto& input : inputs) if (input.halfRange > 0) names.push_back(transformText(input.transform, input.key));
    std::string list;
    for (std::size_t index = 0; index < names.size(); ++index) list += (index ? (index + 1 == names.size() ? " and " : ", ") : "") + names[index];
    std::string text = (structure.logOutput ? "ln of the output, " : "") + std::string("degree ") + std::to_string(structure.degree) + " in " + list;
    if (names.size() > 1 && structure.degree > 1) text += structure.cross ? ", with cross terms" : ", without cross terms";
    return text;
}

std::string structureId(const Structure& structure, const std::vector<ScaledInput>& inputs) {
    std::string id = std::string(structure.logOutput ? "logOutput" : "polynomial") + ":" + std::to_string(structure.degree) + ":" + (structure.cross ? "cross" : "additive") + ":";
    for (std::size_t index = 0; index < inputs.size(); ++index) id += (index ? "," : "") + inputs[index].key + "=" + transformName(inputs[index].transform);
    return id;
}

// A deterministic shuffle of 0..count-1 for `seed`, the same on every platform (std::shuffle's algorithm is the library's own).
std::vector<std::size_t> shuffled(std::size_t count, std::uint64_t seed) {
    std::vector<std::size_t> order(count);
    std::iota(order.begin(), order.end(), std::size_t{0});
    std::mt19937_64 generator(seed);
    for (std::size_t index = count; index > 1; --index) {
        const auto pick = static_cast<std::size_t>(generator() % index);
        std::swap(order[index - 1], order[pick]);
    }
    return order;
}

// Where a fitted equation is checked for a change of sign: the table's rows and a grid over the box of its inputs.
std::vector<std::vector<double>> checkPoints(const OutputData& data) {
    const auto count = data.inputs.front().size();
    std::vector<double> lows(count, infinity), highs(count, -infinity);
    for (const auto& row : data.inputs) {
        for (std::size_t input = 0; input < count; ++input) lows[input] = std::min(lows[input], row[input]), highs[input] = std::max(highs[input], row[input]);
    }
    const auto perInput = static_cast<std::size_t>(std::clamp(std::floor(std::pow(4096.0, 1.0 / static_cast<double>(count))), 2.0, 65.0));
    std::vector<std::vector<double>> points = data.inputs;
    std::vector<std::size_t> index(count, 0);
    while (true) {
        std::vector<double> point(count);
        for (std::size_t input = 0; input < count; ++input) {
            point[input] = lows[input] + (highs[input] - lows[input]) * static_cast<double>(index[input]) / static_cast<double>(perInput - 1);
        }
        points.push_back(point);
        std::size_t input = 0;
        while (input < count && ++index[input] == perInput) index[input++] = 0;
        if (input == count) break;
    }
    return points;
}

bool changesSign(const OutputData& data, const CompiledExpression& expression, const std::vector<std::vector<double>>& points) {
    const bool positive = std::all_of(data.values.begin(), data.values.end(), [](double value) { return value > 0; });
    const bool negative = std::all_of(data.values.begin(), data.values.end(), [](double value) { return value < 0; });
    if (!positive && !negative) return false;
    for (const auto& point : points) {
        const double value = expression.evaluate(point);
        if (!std::isfinite(value) || (positive && value < 0) || (negative && value > 0)) return true;
    }
    return false;
}

struct Settings {
    std::vector<std::string> inputKeys;
    int folds = 5;
    std::uint64_t seed = 1;
    int maximumDegree = 4;
    bool transforms = true;
    bool logOutput = true;
    std::vector<double> penalties{0.0, 1e-10, 1e-8, 1e-6, 1e-4, 1e-2};
    std::size_t predictionsFor = 12;
    std::size_t curvePoints = 65;
};

// Where a candidate's curves are drawn: along each input from its lowest to its highest value among the rows, the other inputs held at
// the middle of theirs. points[input][index] is the input's value; middles[input] where it is held while another input is drawn.
struct CurveGrid {
    std::vector<double> middles;
    std::vector<std::vector<double>> points;
};

CurveGrid curveGrid(const OutputData& data, std::size_t count) {
    const auto inputs = data.inputs.front().size();
    std::vector<double> lows(inputs, infinity), highs(inputs, -infinity);
    for (const auto& row : data.inputs) {
        for (std::size_t input = 0; input < inputs; ++input) lows[input] = std::min(lows[input], row[input]), highs[input] = std::max(highs[input], row[input]);
    }
    CurveGrid grid;
    for (std::size_t input = 0; input < inputs; ++input) {
        grid.middles.push_back((lows[input] + highs[input]) / 2);
        std::vector<double> points(count);
        for (std::size_t index = 0; index < count; ++index) {
            points[index] = count == 1 ? lows[input] : lows[input] + (highs[input] - lows[input]) * static_cast<double>(index) / static_cast<double>(count - 1);
        }
        grid.points.push_back(std::move(points));
    }
    return grid;
}

// A candidate's curves over the grid and its values at the rows, as the engine evaluates its equation.
void addCurves(Candidate& candidate, const OutputData& data, const CurveGrid& grid, const std::vector<std::string>& inputKeys) {
    const auto expression = compileNamedExpression(candidate.mathJsonTree, inputKeys);
    candidate.curves.clear();
    for (std::size_t input = 0; input < grid.points.size(); ++input) {
        std::vector<double> values;
        std::vector<double> point = grid.middles;
        for (const double at : grid.points[input]) {
            point[input] = at;
            values.push_back(expression.evaluate(point));
        }
        candidate.curves.push_back(std::move(values));
    }
    candidate.fittedValues.clear();
    for (const auto& row : data.inputs) candidate.fittedValues.push_back(expression.evaluate(row));
}

std::string numberArray(const std::vector<double>& values) {
    std::string out = "[";
    for (std::size_t index = 0; index < values.size(); ++index) out += (index ? "," : "") + jsonNumber(values[index]);
    return out + "]";
}

// The polynomial candidates of one output.
std::vector<Candidate> polynomialCandidates(const OutputData& data, const Settings& settings, std::size_t& skipped) {
    const auto count = settings.inputKeys.size();
    const auto rows = data.values.size();
    std::vector<std::vector<Transform>> allowed(count);
    for (std::size_t input = 0; input < count; ++input) {
        allowed[input].push_back(Transform::identity);
        const bool positive = std::all_of(data.inputs.begin(), data.inputs.end(), [&](const auto& row) { return row[input] > 0; });
        if (settings.transforms && positive) allowed[input].insert(allowed[input].end(), {Transform::inverse, Transform::logarithm, Transform::squareRoot});
    }
    // Every combination of transforms for up to three inputs; beyond, one input transformed at a time, the others as they are.
    std::vector<std::vector<Transform>> combinations;
    if (count <= 3) {
        std::vector<std::size_t> choice(count, 0);
        while (true) {
            std::vector<Transform> combination(count);
            for (std::size_t input = 0; input < count; ++input) combination[input] = allowed[input][choice[input]];
            combinations.push_back(combination);
            std::size_t input = 0;
            while (input < count && ++choice[input] == allowed[input].size()) choice[input++] = 0;
            if (input == count) break;
        }
    } else {
        combinations.emplace_back(count, Transform::identity);
        for (std::size_t input = 0; input < count; ++input) {
            for (std::size_t option = 1; option < allowed[input].size(); ++option) {
                std::vector<Transform> combination(count, Transform::identity);
                combination[input] = allowed[input][option];
                combinations.push_back(combination);
            }
        }
    }
    const bool positiveOutput = std::all_of(data.values.begin(), data.values.end(), [](double value) { return value > 0; });
    const bool weighted = !data.deviations.empty();
    std::size_t smallestTraining = rows;
    for (int fold = 0; fold < data.folds; ++fold) {
        smallestTraining = std::min<std::size_t>(smallestTraining, static_cast<std::size_t>(std::count_if(data.fold.begin(), data.fold.end(), [&](int entry) { return entry != fold; })));
    }
    std::vector<std::function<Candidate()>> tasks;
    for (const auto& combination : combinations) {
        std::vector<ScaledInput> inputs(count);
        Eigen::MatrixXd scaled(static_cast<Eigen::Index>(rows), static_cast<Eigen::Index>(count));
        std::vector<bool> varies(count, false);
        for (std::size_t input = 0; input < count; ++input) {
            double low = infinity, high = -infinity;
            for (std::size_t row = 0; row < rows; ++row) {
                const double value = applyTransform(combination[input], data.inputs[row][input]);
                low = std::min(low, value);
                high = std::max(high, value);
            }
            inputs[input] = {settings.inputKeys[input], combination[input], (low + high) / 2, (high - low) / 2};
            varies[input] = inputs[input].halfRange > 0;
            for (std::size_t row = 0; row < rows; ++row) {
                scaled(static_cast<Eigen::Index>(row), static_cast<Eigen::Index>(input)) =
                    varies[input] ? (applyTransform(combination[input], data.inputs[row][input]) - inputs[input].center) / inputs[input].halfRange : 0.0;
            }
        }
        // A transform of an input that does not vary is the same candidate as the input as it is.
        bool redundant = false;
        for (std::size_t input = 0; input < count; ++input) if (!varies[input] && combination[input] != Transform::identity) redundant = true;
        if (redundant) continue;
        const auto varying = static_cast<std::size_t>(std::count(varies.begin(), varies.end(), true));
        for (const bool logOutput : {false, true}) {
            if (logOutput && (!settings.logOutput || !positiveOutput)) continue;
            Eigen::VectorXd targets(static_cast<Eigen::Index>(rows)), weights(static_cast<Eigen::Index>(rows));
            for (std::size_t row = 0; row < rows; ++row) {
                const double value = data.values[row];
                targets[static_cast<Eigen::Index>(row)] = logOutput ? std::log(value) : value;
                // ln y's deviation is about y's over y.
                const double deviation = weighted ? (logOutput ? data.deviations[row] / value : data.deviations[row]) : 1.0;
                weights[static_cast<Eigen::Index>(row)] = 1.0 / (deviation * deviation);
            }
            for (int degree = 1; degree <= settings.maximumDegree; ++degree) {
                for (const bool cross : {true, false}) {
                    // Without cross terms is the same as with them for one input, or at degree 1.
                    if (!cross && (varying <= 1 || degree == 1)) continue;
                    Structure structure{combination, degree, cross, logOutput};
                    const auto terms = monomials(count, varies, degree, cross);
                    if (terms.size() > smallestTraining) {
                        ++skipped;
                        continue;
                    }
                    // Each candidate is fitted on its own, so they are fitted side by side, and kept in this order.
                    tasks.push_back([=, &data, &settings]() -> Candidate {
                        Eigen::MatrixXd design(static_cast<Eigen::Index>(rows), static_cast<Eigen::Index>(terms.size()));
                        for (std::size_t row = 0; row < rows; ++row) {
                            for (std::size_t term = 0; term < terms.size(); ++term) {
                                double product = 1;
                                for (std::size_t input = 0; input < count; ++input) {
                                    for (int power = 0; power < terms[term][input]; ++power) product *= scaled(static_cast<Eigen::Index>(row), static_cast<Eigen::Index>(input));
                                }
                                design(static_cast<Eigen::Index>(row), static_cast<Eigen::Index>(term)) = product;
                            }
                        }
                        const auto predict = [&](const Eigen::VectorXd& coefficients, std::size_t row) {
                            const double value = design.row(static_cast<Eigen::Index>(row)).dot(coefficients);
                            return logOutput ? std::exp(value) : value;
                        };
                        // The penalty with the best held-out score.
                        Candidate best;
                        for (const double penalty : settings.penalties) {
                            std::vector<double> heldOut(rows, notANumber);
                            for (int fold = 0; fold < data.folds; ++fold) {
                                std::vector<std::size_t> training;
                                for (std::size_t row = 0; row < rows; ++row) if (data.fold[row] != fold) training.push_back(row);
                                const auto fit = solveRidge(design, targets, weights, training, penalty, weighted, false);
                                for (std::size_t row = 0; row < rows; ++row) if (data.fold[row] == fold) heldOut[row] = predict(fit.coefficients, row);
                            }
                            const auto scores = scoreHeldOut(data, heldOut);
                            if (best.id.empty() || scores.score < best.scores.score) {
                                best.id = "chosen";
                                best.ridge = penalty;
                                best.scores = scores;
                                best.heldOut = heldOut;
                            }
                        }
                        best.structure = structure;
                        best.inputs = inputs;
                        best.family = logOutput ? "logOutput" : "polynomial";
                        best.id = structureId(structure, inputs);
                        best.description = structureDescription(structure, inputs);
                        std::vector<std::size_t> all(rows);
                        std::iota(all.begin(), all.end(), std::size_t{0});
                        const auto fit = solveRidge(design, targets, weights, all, best.ridge, weighted, true);
                        // The equation: each term its coefficient times the scaled inputs' powers; of ln y, its exponential.
                        std::vector<Expression> sum;
                        for (std::size_t term = 0; term < terms.size(); ++term) {
                            Coefficient coefficient;
                            coefficient.exponents = terms[term];
                            coefficient.value = fit.coefficients[static_cast<Eigen::Index>(term)];
                            coefficient.standardError = fit.standardErrors[static_cast<Eigen::Index>(term)];
                            best.coefficients.push_back(coefficient);
                            std::vector<Expression> product{number(coefficient.value)};
                            for (std::size_t input = 0; input < count; ++input) {
                                const int power = terms[term][input];
                                if (!power) continue;
                                const auto& scaledInput = inputs[input];
                                auto z = call("Add", {call("Multiply", {number(1.0 / scaledInput.halfRange), transformExpression(scaledInput.transform, scaledInput.key)}),
                                                      number(-scaledInput.center / scaledInput.halfRange)});
                                product.push_back(power == 1 ? z : call("Power", {z, number(power)}));
                            }
                            sum.push_back(product.size() == 1 ? product.front() : call("Multiply", product));
                        }
                        Expression equation = sum.size() == 1 ? sum.front() : call("Add", sum);
                        if (logOutput) equation = call("Exp", {equation});
                        best.mathJson = toJson(equation);
                        best.mathJsonTree = toTree(equation);
                        // The equation written is the fit: it gives the fit's own values, as the engine evaluates it.
                        const auto compiled = compileNamedExpression(best.mathJsonTree, settings.inputKeys);
                        for (std::size_t row = 0; row < rows; ++row) {
                            const double fitted = predict(fit.coefficients, row);
                            const double written = compiled.evaluate(data.inputs[row]);
                            if (std::isfinite(fitted) && !(std::abs(written - fitted) <= 1e-8 * std::max(1.0, std::abs(fitted)))) {
                                throw std::runtime_error("fitTable wrote an equation for candidate " + best.id + " that does not give its fit's values.");
                            }
                        }
                        return best;
                    });
                }
            }
        }
    }
    std::vector<Candidate> candidates(tasks.size());
    std::vector<std::exception_ptr> failures(tasks.size());
    std::atomic<std::size_t> next{0};
    const auto work = [&]() {
        for (std::size_t index = next++; index < tasks.size(); index = next++) {
            try {
                candidates[index] = tasks[index]();
            } catch (...) {
                failures[index] = std::current_exception();
            }
        }
    };
    const auto threads = std::min<std::size_t>(tasks.size(), std::max(1u, std::thread::hardware_concurrency()));
    std::vector<std::thread> workers;
    // Where threads cannot be started (a build without them), the rest is fitted on this one.
    for (std::size_t thread = 1; thread < threads; ++thread) {
        try {
            workers.emplace_back(work);
        } catch (const std::system_error&) {
            break;
        }
    }
    work();
    for (auto& worker : workers) worker.join();
    for (const auto& failure : failures) if (failure) std::rethrow_exception(failure);
    return candidates;
}

// A form the person wrote, its coefficients fitted by Levenberg–Marquardt on each fold's training rows and then on them all.
Candidate formCandidate(const OutputData& data, const Settings& settings, const ptree& form) {
    Candidate candidate;
    candidate.form = true;
    candidate.family = "form";
    const auto name = form.get<std::string>("name", "form");
    candidate.id = "form:" + name;
    candidate.description = name;
    std::vector<std::string> coefficientNames;
    std::vector<double> starts;
    std::vector<ParameterBounds> bounds;
    if (const auto declared = form.get_child_optional("coefficients")) {
        for (const auto& [unused, coefficient] : *declared) {
            coefficientNames.push_back(coefficient.get<std::string>("symbol"));
            starts.push_back(coefficient.get<double>("start", 1.0));
            bounds.push_back({coefficient.get<double>("minimum", -1e300), coefficient.get<double>("maximum", 1e300)});
        }
    }
    if (coefficientNames.empty()) throw std::runtime_error("The form " + name + " names no coefficients to fit.");
    auto symbols = settings.inputKeys;
    symbols.insert(symbols.end(), coefficientNames.begin(), coefficientNames.end());
    const auto& tree = form.get_child("mathJson");
    const auto expression = compileNamedExpression(tree, symbols);
    std::vector<std::optional<CompiledExpression>> slopes;
    for (std::size_t index = 0; index < coefficientNames.size(); ++index) slopes.push_back(differentiateExpression(expression, settings.inputKeys.size() + index));
    const auto inputCount = settings.inputKeys.size();
    const auto count = coefficientNames.size();
    const bool weighted = !data.deviations.empty();
    const auto at = [&](std::size_t row, const std::vector<double>& coefficients) {
        auto values = data.inputs[row];
        values.insert(values.end(), coefficients.begin(), coefficients.end());
        return values;
    };
    const auto scaleOf = [&](std::size_t row) { return weighted ? data.deviations[row] : 1.0; };
    struct Fitted {
        std::vector<double> coefficients;
        bool converged = false;
        std::string reason;
    };
    const auto fitRows = [&](const std::vector<std::size_t>& use) {
        OptimizationObjective objective;
        const auto residualsAt = [&](const std::vector<double>& coefficients, std::vector<double>& residuals) {
            residuals.resize(use.size());
            for (std::size_t index = 0; index < use.size(); ++index) {
                const auto row = use[index];
                residuals[index] = (expression.evaluate(at(row, coefficients)) - data.values[row]) / scaleOf(row);
            }
        };
        objective.residuals = [&](const std::vector<double>& coefficients, std::vector<double>& residuals, std::vector<double>& jacobian) {
            residualsAt(coefficients, residuals);
            jacobian.assign(use.size() * count, notANumber);
            for (std::size_t index = 0; index < use.size(); ++index) {
                const auto values = at(use[index], coefficients);
                for (std::size_t column = 0; column < count; ++column) {
                    if (slopes[column]) jacobian[index * count + column] = slopes[column]->evaluate(values) / scaleOf(use[index]);
                }
            }
            double loss = 0;
            for (const double residual : residuals) loss += residual * residual;
            return std::isfinite(loss) ? loss : infinity;
        };
        objective.residualProbes = [&](const std::vector<std::vector<double>>& points) {
            std::vector<std::vector<double>> out;
            for (const auto& point : points) {
                std::vector<double> residuals;
                residualsAt(point, residuals);
                out.push_back(residuals);
            }
            return out;
        };
        objective.loss = [&](const std::vector<double>& coefficients) {
            std::vector<double> residuals;
            residualsAt(coefficients, residuals);
            double loss = 0;
            for (const double residual : residuals) loss += residual * residual;
            return loss;
        };
        FittingOptions options;
        options.maxIterations = static_cast<std::size_t>(form.get<int>("maxIterations", 500));
        options.probeThreads = 1;
        const auto result = createLevenbergMarquardtBackend()->optimize(objective, starts, bounds, options, nullptr);
        return Fitted{result.parameterValues, result.converged, result.terminationReason};
    };
    const auto rows = data.values.size();
    std::vector<double> heldOut(rows, notANumber);
    for (int fold = 0; fold < data.folds; ++fold) {
        std::vector<std::size_t> training;
        for (std::size_t row = 0; row < rows; ++row) if (data.fold[row] != fold) training.push_back(row);
        const auto fitted = fitRows(training);
        for (std::size_t row = 0; row < rows; ++row) if (data.fold[row] == fold) heldOut[row] = expression.evaluate(at(row, fitted.coefficients));
    }
    candidate.scores = scoreHeldOut(data, heldOut);
    candidate.heldOut = heldOut;
    std::vector<std::size_t> all(rows);
    std::iota(all.begin(), all.end(), std::size_t{0});
    const auto fitted = fitRows(all);
    candidate.converged = fitted.converged;
    candidate.terminationReason = fitted.reason;
    // Standard errors from the Jacobian at the fit: σ² (JᵀJ)⁻¹, σ² 1 with the runs' deviations, else from the residuals.
    Eigen::MatrixXd jacobian(static_cast<Eigen::Index>(rows), static_cast<Eigen::Index>(count));
    double squares = 0;
    for (std::size_t row = 0; row < rows; ++row) {
        const auto values = at(row, fitted.coefficients);
        const double residual = (expression.evaluate(values) - data.values[row]) / scaleOf(row);
        squares += residual * residual;
        for (std::size_t column = 0; column < count; ++column) {
            double slope;
            if (slopes[column]) {
                slope = slopes[column]->evaluate(values);
            } else {
                auto shifted = values;
                const double step = 1e-6 * std::max(1.0, std::abs(values[inputCount + column]));
                shifted[inputCount + column] += step;
                slope = (expression.evaluate(shifted) - expression.evaluate(values)) / step;
            }
            jacobian(static_cast<Eigen::Index>(row), static_cast<Eigen::Index>(column)) = slope / scaleOf(row);
        }
    }
    const double freedom = static_cast<double>(rows) - static_cast<double>(count);
    const double variance = weighted ? 1.0 : (freedom > 0 ? squares / freedom : notANumber);
    const Eigen::MatrixXd covariance = variance * (jacobian.transpose() * jacobian).completeOrthogonalDecomposition().pseudoInverse();
    std::unordered_map<std::string, double> values;
    for (std::size_t index = 0; index < count; ++index) {
        Coefficient coefficient;
        coefficient.symbol = coefficientNames[index];
        coefficient.value = fitted.coefficients[index];
        coefficient.standardError = std::sqrt(std::max(0.0, covariance(static_cast<Eigen::Index>(index), static_cast<Eigen::Index>(index))));
        candidate.coefficients.push_back(coefficient);
        values[coefficient.symbol] = coefficient.value;
    }
    candidate.mathJson = treeJson(tree, values);
    std::stringstream text(candidate.mathJson);
    boost::property_tree::read_json(text, candidate.mathJsonTree);
    // read_json reads an array's numbers as text, which is how an equation's tree holds them.
    return candidate;
}

std::string candidateJson(const Candidate& candidate, const std::vector<std::string>& inputKeys, bool withPredictions) {
    std::string out = "{\"id\":" + jsonString(candidate.id) + ",\"family\":" + jsonString(candidate.family) + ",\"description\":" + jsonString(candidate.description);
    if (!candidate.form) {
        out += ",\"degree\":" + std::to_string(candidate.structure.degree) + ",\"crossTerms\":" + (candidate.structure.cross ? "true" : "false") +
               ",\"logOutput\":" + (candidate.structure.logOutput ? "true" : "false") + ",\"ridge\":" + jsonNumber(candidate.ridge) + ",\"inputs\":[";
        for (std::size_t index = 0; index < candidate.inputs.size(); ++index) {
            const auto& input = candidate.inputs[index];
            out += std::string(index ? "," : "") + "{\"key\":" + jsonString(input.key) + ",\"transform\":" + jsonString(transformName(input.transform)) +
                   ",\"center\":" + jsonNumber(input.center) + ",\"halfRange\":" + jsonNumber(input.halfRange) + "}";
        }
        out += "]";
    } else {
        out += ",\"converged\":" + std::string(candidate.converged ? "true" : "false") + ",\"terminationReason\":" + jsonString(candidate.terminationReason);
    }
    out += ",\"coefficientCount\":" + std::to_string(candidate.coefficients.size()) + ",\"coefficients\":[";
    for (std::size_t index = 0; index < candidate.coefficients.size(); ++index) {
        const auto& coefficient = candidate.coefficients[index];
        out += index ? ",{" : "{";
        if (candidate.form) {
            out += "\"symbol\":" + jsonString(coefficient.symbol);
        } else {
            out += "\"exponents\":{";
            bool first = true;
            for (std::size_t input = 0; input < coefficient.exponents.size(); ++input) {
                if (!coefficient.exponents[input]) continue;
                out += (first ? "" : ",") + jsonString(inputKeys[input]) + ":" + std::to_string(coefficient.exponents[input]);
                first = false;
            }
            out += "}";
        }
        out += ",\"value\":" + jsonNumber(coefficient.value) + ",\"standardError\":" + jsonNumber(coefficient.standardError) + "}";
    }
    const auto& scores = candidate.scores;
    out += "],\"mathJson\":" + candidate.mathJson + ",\"score\":" + jsonNumber(scores.score) + ",\"errors\":{\"rms\":" + jsonNumber(scores.rms) +
           ",\"maximum\":" + jsonNumber(scores.maximum) + ",\"rmsOfSpread\":" + jsonNumber(scores.rmsOfSpread) + ",\"maximumOfSpread\":" +
           jsonNumber(scores.maximumOfSpread) + ",\"largestRelative\":" + jsonNumber(scores.largestRelative) + ",\"standardisedRms\":" +
           jsonNumber(scores.standardisedRms) + ",\"standardError\":" + jsonNumber(scores.standardError) + "},\"signChange\":" + (candidate.signChange ? "true" : "false");
    if (withPredictions) {
        out += ",\"heldOutPredictions\":" + numberArray(candidate.heldOut) + ",\"fittedValues\":" + numberArray(candidate.fittedValues) + ",\"curves\":{";
        for (std::size_t input = 0; input < candidate.curves.size(); ++input) out += (input ? "," : "") + jsonString(inputKeys[input]) + ":" + numberArray(candidate.curves[input]);
        out += "}";
    }
    return out + "}";
}

}

SampleTable parseSampleTable(const std::string& csv) {
    SampleTable table;
    std::stringstream stream(csv);
    std::string line;
    bool header = true;
    while (std::getline(stream, line)) {
        if (line.find_first_not_of(" \t\r") == std::string::npos) continue;
        auto cells = splitCsvLine(line);
        if (header) {
            table.columns = std::move(cells);
            header = false;
            continue;
        }
        std::vector<double> row(table.columns.size(), notANumber);
        for (std::size_t index = 0; index < std::min(cells.size(), row.size()); ++index) {
            if (numericText(cells[index])) row[index] = std::strtod(cells[index].c_str(), nullptr);
        }
        table.rows.push_back(std::move(row));
    }
    if (table.columns.empty()) throw std::runtime_error("The samples table has no header row.");
    return table;
}

std::string fitTable(const SampleTable& table, const ptree& configuration) {
    Settings settings;
    if (const auto inputs = configuration.get_child_optional("inputs")) for (const auto& [unused, input] : *inputs) settings.inputKeys.push_back(input.data());
    if (settings.inputKeys.empty()) throw std::runtime_error("The fit configuration names no inputs.");
    settings.folds = std::clamp(configuration.get<int>("folds", 5), 2, 50);
    settings.seed = configuration.get<std::uint64_t>("seed", 1);
    settings.maximumDegree = std::clamp(configuration.get<int>("maximumDegree", 4), 1, 6);
    settings.transforms = configuration.get<bool>("transforms", true);
    settings.logOutput = configuration.get<bool>("logOutput", true);
    settings.predictionsFor = static_cast<std::size_t>(std::max(0, configuration.get<int>("predictionsFor", 12)));
    settings.curvePoints = static_cast<std::size_t>(std::clamp(configuration.get<int>("curvePoints", 65), 2, 1025));
    if (const auto penalties = configuration.get_child_optional("ridgePenalties")) {
        settings.penalties.clear();
        for (const auto& [unused, penalty] : *penalties) settings.penalties.push_back(std::max(0.0, penalty.get_value<double>()));
        if (settings.penalties.empty()) settings.penalties.push_back(0.0);
    }
    const auto column = [&](const std::string& name) {
        const auto found = std::find(table.columns.begin(), table.columns.end(), name);
        if (found == table.columns.end()) throw std::runtime_error("The samples table has no column " + name + ".");
        return static_cast<std::size_t>(std::distance(table.columns.begin(), found));
    };
    std::vector<std::size_t> inputColumns;
    for (const auto& key : settings.inputKeys) inputColumns.push_back(column(key));
    std::string out = "{\"reportVersion\":1,\"rows\":" + std::to_string(table.rows.size()) + ",\"folds\":" + std::to_string(settings.folds) +
                      ",\"seed\":" + std::to_string(settings.seed) + ",\"inputs\":[";
    for (std::size_t index = 0; index < settings.inputKeys.size(); ++index) out += (index ? "," : "") + jsonString(settings.inputKeys[index]);
    out += "],\"outputs\":[";
    const auto outputs = configuration.get_child_optional("outputs");
    if (!outputs || outputs->empty()) throw std::runtime_error("The fit configuration names no outputs.");
    bool firstOutput = true;
    for (const auto& [unused, output] : *outputs) {
        OutputData data;
        data.key = output.empty() ? output.data() : output.get<std::string>("key");
        const auto deviationName = output.empty() ? std::string() : output.get<std::string>("standardDeviation", "");
        const auto valueColumn = column(data.key);
        const auto deviationColumn = deviationName.empty() ? std::optional<std::size_t>() : std::optional<std::size_t>(column(deviationName));
        // The rows with every input and the output a number (and a positive deviation): the others are left out, and counted.
        std::size_t left = 0;
        for (const auto& row : table.rows) {
            std::vector<double> inputs;
            for (const auto index : inputColumns) inputs.push_back(row[index]);
            const double value = row[valueColumn];
            const double deviation = deviationColumn ? row[*deviationColumn] : 1.0;
            if (!std::isfinite(value) || !std::all_of(inputs.begin(), inputs.end(), [](double entry) { return std::isfinite(entry); }) ||
                !(std::isfinite(deviation) && deviation > 0)) {
                ++left;
                continue;
            }
            data.inputs.push_back(inputs);
            data.values.push_back(value);
            if (deviationColumn) data.deviations.push_back(deviation);
        }
        out += std::string(firstOutput ? "" : ",") + "{\"key\":" + jsonString(data.key) + ",\"rows\":" + std::to_string(data.values.size()) +
               ",\"rowsLeftOut\":" + std::to_string(left) + ",\"weighted\":" + (deviationColumn ? "true" : "false");
        firstOutput = false;
        const auto rows = data.values.size();
        if (rows < 4) {
            out += ",\"error\":" + jsonString("Output " + data.key + " has " + std::to_string(rows) + " usable rows; a fit needs at least 4.") + ",\"candidates\":[]}";
            continue;
        }
        data.folds = static_cast<int>(std::min<std::size_t>(static_cast<std::size_t>(settings.folds), rows));
        data.fold.assign(rows, 0);
        const auto order = shuffled(rows, settings.seed);
        for (std::size_t position = 0; position < rows; ++position) data.fold[order[position]] = static_cast<int>(position % static_cast<std::size_t>(data.folds));
        const auto [low, high] = std::minmax_element(data.values.begin(), data.values.end());
        data.spread = *high - *low;
        std::size_t skipped = 0;
        auto candidates = polynomialCandidates(data, settings, skipped);
        std::vector<std::string> formErrors;
        if (const auto forms = configuration.get_child_optional("forms")) {
            for (const auto& [unusedForm, form] : *forms) {
                if (form.get<std::string>("output", data.key) != data.key) continue;
                try {
                    candidates.push_back(formCandidate(data, settings, form));
                } catch (const std::exception& error) {
                    formErrors.push_back(form.get<std::string>("name", "form") + ": " + error.what());
                }
            }
        }
        const auto points = checkPoints(data);
        for (auto& candidate : candidates) candidate.signChange = changesSign(data, compileNamedExpression(candidate.mathJsonTree, settings.inputKeys), points);
        std::stable_sort(candidates.begin(), candidates.end(), [](const auto& left, const auto& right) { return left.scores.score < right.scores.score; });
        // The preselection: the fewest coefficients within reach of the best (docs/proposals/fittedParts.md, Fitting).
        std::string preselected, bestId;
        double threshold = notANumber;
        if (!candidates.empty() && std::isfinite(candidates.front().scores.score)) {
            const auto& best = candidates.front();
            bestId = best.id;
            const double error = std::isfinite(best.scores.standardError) ? best.scores.standardError : 0.0;
            threshold = deviationColumn ? std::max(best.scores.score + error, 1.0) : best.scores.score + std::max(error, 1e-9 * data.spread);
            const Candidate* chosen = nullptr;
            for (const auto& candidate : candidates) {
                if (!(candidate.scores.score <= threshold)) continue;
                if (!chosen || candidate.coefficients.size() < chosen->coefficients.size()) chosen = &candidate;
            }
            preselected = chosen->id;
        }
        out += ",\"spread\":" + jsonNumber(data.spread) + ",\"skippedForSize\":" + std::to_string(skipped) + ",\"best\":" +
               (bestId.empty() ? "null" : jsonString(bestId)) + ",\"threshold\":" + jsonNumber(threshold) + ",\"preselected\":" +
               (preselected.empty() ? "null" : jsonString(preselected));
        const auto grid = curveGrid(data, settings.curvePoints);
        out += ",\"curve\":{\"middles\":{";
        for (std::size_t input = 0; input < grid.middles.size(); ++input) out += (input ? "," : "") + jsonString(settings.inputKeys[input]) + ":" + jsonNumber(grid.middles[input]);
        out += "},\"points\":{";
        for (std::size_t input = 0; input < grid.points.size(); ++input) out += (input ? "," : "") + jsonString(settings.inputKeys[input]) + ":" + numberArray(grid.points[input]);
        out += "}},\"formErrors\":[";
        for (std::size_t index = 0; index < formErrors.size(); ++index) out += (index ? "," : "") + jsonString(formErrors[index]);
        out += "],\"candidates\":[";
        for (std::size_t index = 0; index < candidates.size(); ++index) {
            const bool withPredictions = index < settings.predictionsFor || candidates[index].id == preselected;
            if (withPredictions) addCurves(candidates[index], data, grid, settings.inputKeys);
            out += (index ? "," : "") + candidateJson(candidates[index], settings.inputKeys, withPredictions);
        }
        out += "]}";
    }
    return out + "]}";
}

}
