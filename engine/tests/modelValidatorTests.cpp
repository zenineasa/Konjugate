/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The validator's text checks, written by hand where std::regex made validating a large model slow, against the regular expressions
// they replace (kept here as the reference): the same errors, in the same order, for hand-picked equations and for many random ones
// made of the pieces those expressions look at.

#include "executionPlan.hpp"
#include "modelValidator.hpp"
#include "projectContainer.hpp"
#include <algorithm>
#include <boost/property_tree/json_parser.hpp>
#include <sstream>
#include <cctype>
#include <iostream>
#include <random>
#include <regex>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

void require(bool condition, const std::string& message) {
    if (!condition) throw std::runtime_error(message);
}

// The scan as equationErrors did it with std::regex before latexTextErrors.
std::vector<std::string> referenceLatexTextErrors(const std::string& latex, const std::set<std::string>& knownSymbols) {
    std::vector<std::string> errors;
    const std::regex environmentExpression(R"(\\begin\{([A-Za-z*]+)\})");
    for (auto match = std::sregex_iterator(latex.begin(), latex.end(), environmentExpression); match != std::sregex_iterator(); ++match) {
        if ((*match)[1].str() != "cases") errors.push_back("Unsupported LaTeX environment: " + (*match)[1].str() + ".");
    }
    const std::set<std::string> operatorNames = {
        "abs", "acosh", "arccos", "arccosh", "arcosh", "arcsin", "arcsinh", "arctan", "arctan2", "arctanh", "arsinh", "artanh", "asinh", "atan2",
        "atanh", "cos", "cosh", "exp", "ln", "log", "max", "min", "negate", "sin", "sinh", "sqrt", "tan", "tanh"};
    const std::regex operatornameExpression(R"(\\operatorname\{(?:\\mathrm\{([A-Za-z][A-Za-z0-9]*)\}|([A-Za-z][A-Za-z0-9]*))\})");
    for (auto match = std::sregex_iterator(latex.begin(), latex.end(), operatornameExpression); match != std::sregex_iterator(); ++match) {
        const auto original = (*match)[1].matched ? (*match)[1].str() : (*match)[2].str();
        auto name = original;
        std::transform(name.begin(), name.end(), name.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        if (!operatorNames.contains(name)) errors.push_back("\\operatorname{} does not name a supported function: " + original + ".");
    }
    const std::regex casesMarkupExpression(R"(\\(?:begin|end)\{[A-Za-z*]+\}|\\text\{[^}]*\})");
    const auto latexWithoutOperatorname = std::regex_replace(std::regex_replace(latex, operatornameExpression, " "), casesMarkupExpression, " ");
    const std::set<std::string> supportedCommands = {
        "arccos", "arcsin", "arctan", "cdot", "cos", "cosh", "exp", "frac", "left", "ln", "log", "max", "min", "mathrm", "right", "sin",
        "sinh", "sqrt", "tan", "tanh",
        "ge", "geq", "gt", "land", "le", "leq", "lnot", "lor", "lt", "ne", "neg", "neq", "vee", "wedge"
    };
    const std::regex commandExpression(R"(\\([A-Za-z]+))");
    for (auto match = std::sregex_iterator(latexWithoutOperatorname.begin(), latexWithoutOperatorname.end(), commandExpression); match != std::sregex_iterator(); ++match) {
        const auto command = (*match)[1].str();
        if (!supportedCommands.contains(command)) errors.push_back("Unsupported LaTeX command: \\" + command + ".");
    }
    const auto expressionWithoutCommands = std::regex_replace(latexWithoutOperatorname, commandExpression, " ");
    const std::regex identifierExpression(R"([A-Za-z][A-Za-z0-9]*)");
    std::set<std::string> unknownSymbols;
    for (auto match = std::sregex_iterator(expressionWithoutCommands.begin(), expressionWithoutCommands.end(), identifierExpression);
         match != std::sregex_iterator(); ++match) {
        const auto symbol = match->str();
        if (!knownSymbols.contains(symbol)) unknownSymbols.insert(symbol);
    }
    for (const auto& symbol : unknownSymbols) errors.push_back("Unknown symbol: " + symbol + ".");
    return errors;
}

void sameAsReference(const std::string& latex, const std::set<std::string>& known) {
    const auto expected = referenceLatexTextErrors(latex, known);
    const auto actual = konjugate::latexTextErrors(latex, known);
    if (actual != expected) {
        std::string detail = "latexTextErrors differs from the regular expressions for: " + latex + "\n  expected:";
        for (const auto& error : expected) detail += " [" + error + "]";
        detail += "\n  actual:";
        for (const auto& error : actual) detail += " [" + error + "]";
        throw std::runtime_error(detail);
    }
}

void latexScanMatchesTheRegularExpressions() {
    const std::set<std::string> known = {"targetTemperature", "sourceTemperature", "conductance", "x", "y2", "k"};
    const std::vector<std::string> cases = {
        "",
        "\\mathrm{conductance} \\cdot (\\mathrm{sourceTemperature} - \\mathrm{targetTemperature})",
        "\\begin{cases} x & \\text{if } x > 0 \\\\ -x & \\text{otherwise} \\end{cases}",
        "\\begin{matrix} x \\end{matrix}",
        "\\begin{} x", "\\begin{1} x", "\\begin{cases*} x \\end{cases*}", "\\begin{cases x", "\\begin{ca}ses}",
        "\\operatorname{Max}(x, k)", "\\operatorname{softplus}(x)", "\\operatorname{}(x)", "\\operatorname{abs2}(x)", "\\operatorname{ABS}(x)",
        "\\text{unclosed x", "\\text{} x", "\\text{a}b}c", "\\textx{y}", "\\texts", "\\\\x", "\\\\\\alpha", "\\", "x\\", "\\1x",
        "\\alpha + \\alpha + \\beta", "\\frac{x}{y2} + 2x + x2y + y2_3", "\\mathrm{unknownName} + q",
        "\\begin{cases}\\begin{cases}x\\end{cases}\\end{cases}", "\\end{cases} x \\end{matrix}", "\\begin{aligned*}",
        "\\operatorname{sin}\\operatorname{cos}(x)\\operatorname{bad}", "\\operatorname{\\text{x}}", "\\text{\\operatorname{max}} y",
        "\\tanh(x) + \\sinh(k) \\cdot \\cosh(y2) - \\arcsin(x) + \\arccos(x) + \\arctan(x) + \\coth(x)",
        "\\operatorname{atan2}(y2, x) + \\operatorname{arsinh}(x) + \\operatorname{ARTANH}(k) + \\operatorname{acosh}(x) + \\operatorname{2x}(x)",
        "\\operatorname{atan2x}(x) + \\operatorname{abs2}(x) + \\operatorname{a1b2}(k)",
        "\\operatorname{\\mathrm{arsinh}}\\left(x\\right)+\\operatorname{\\mathrm{bogus}}(k) + \\operatorname{\\mathrm{artanh}(x) + \\operatorname{\\mathrm{}}(x)",
        "x \xC3\xA9 y \xE2\x88\x92 k", "\\left(x\\right)\n+\tk", "\\begin{cases}\nx\n\\end{cases}"
    };
    for (const auto& latex : cases) sameAsReference(latex, known);

    // Random equations from the pieces the scan treats specially.
    const std::vector<std::string> pieces = {
        "\\", "{", "}", "*", " ", "\n", "x", "k", "y2", "q", "Z", "7", "0", "_", "+", "&", "begin", "end", "text", "cases", "matrix",
        "operatorname", "max", "Abs", "atan2", "tanh", "2", "\\tanh", "\\sinh", "mathrm", "frac", "alpha", "\\begin{", "\\end{", "\\text{",
        "\\operatorname{", "\\mathrm{", "\\operatorname{\\mathrm{",
        "conductance", "\xC3\xA9", "\xFF"
    };
    std::mt19937 generator(20261125);
    std::uniform_int_distribution<std::size_t> length(0, 14), pick(0, pieces.size() - 1);
    for (int sample = 0; sample < 200000; ++sample) {
        std::string latex;
        for (std::size_t count = length(generator); count-- > 0;) latex += pieces[pick(generator)];
        sameAsReference(latex, known);
    }
}

// Every function the equation parser reads, as the app and MathLive write it, passes the text check: a relationship using tanh
// was once refused for "\\tanh" while its MathJSON ran.
void everyFunctionSpellingPasses() {
    const std::set<std::string> known = {"x", "k"};
    for (const std::string latex : {"\\tanh(x)", "\\sinh(x)+\\cosh(k)", "\\arcsin(x)+\\arccos(x)+\\arctan(x)", "\\arctan(x, k)",
                                    "\\operatorname{atan2}(x, k)", "\\operatorname{arsinh}(x)", "\\operatorname{arcosh}(x)", "\\operatorname{artanh}(x)",
                                    "\\operatorname{arctanh}(x)", "\\operatorname{asinh}(x)", "\\operatorname{\\mathrm{arsinh}}\\left(x\\right)", "\\sinh^{-1}(x)", "\\sqrt{x}+\\exp(x)+\\ln(k)"}) {
        const auto errors = konjugate::latexTextErrors(latex, known);
        require(errors.empty(), "The text check refused " + latex + ": " + (errors.empty() ? std::string() : errors.front()));
    }
    require(konjugate::latexTextErrors("\\coth(x)", known) == std::vector<std::string>{"Unsupported LaTeX command: \\coth."}, "\\coth is not supported.");
}

void nameChecksMatchTheRegularExpressions() {
    const std::regex entityId("^[1-9][0-9]{0,15}$");
    const std::regex symbol("^[a-z][A-Za-z0-9]*$");
    const std::regex definition("^[A-Za-z][A-Za-z0-9_]*$");
    const std::string alphabet = "019aAzZ_ -\n\xC3";
    std::mt19937 generator(7);
    std::uniform_int_distribution<std::size_t> length(0, 18), pick(0, alphabet.size() - 1);
    std::vector<std::string> samples = {"", "0", "1", "10", "1234567890123456", "12345678901234567", "a", "aB3", "Ab", "a_b", "_a", "a-b", "x\n"};
    for (int sample = 0; sample < 100000; ++sample) {
        std::string text;
        for (std::size_t count = length(generator); count-- > 0;) text += alphabet[pick(generator)];
        samples.push_back(text);
    }
    for (const auto& text : samples) {
        require(konjugate::isEntityId(text) == std::regex_match(text, entityId), "isEntityId differs from its expression for \"" + text + "\".");
        require(konjugate::isLowerCamelSymbol(text) == std::regex_match(text, symbol), "isLowerCamelSymbol differs from its expression for \"" + text + "\".");
        require(konjugate::isDefinitionSymbol(text) == std::regex_match(text, definition), "isDefinitionSymbol differs from its expression for \"" + text + "\".");
    }
}

}

// A relationship to a node that is there but has no state is told apart from one to a node that is gone, and names the node.
void relationshipToANodeWithoutStatesNamesIt() {
    std::istringstream input(R"json({
        "format": "konjugate", "version": 1,
        "nodes": [
            {"id": 1, "name": "Shell Cell", "states": [{"id": 11, "name": "Temperature", "symbol": "temperature", "initialValue": 300}]},
            {"id": 2, "name": "Ambient", "states": []}
        ],
        "edges": [
            {"id": 5, "name": "Heat Loss", "source": {"nodeId": 1, "stateId": 11}, "target": {"nodeId": 2, "stateId": ""}, "parameters": []},
            {"id": 6, "name": "Dangling", "source": {"nodeId": 1, "stateId": 11}, "target": {"nodeId": 9, "stateId": ""}, "parameters": []}
        ]
    })json");
    boost::property_tree::ptree document;
    boost::property_tree::read_json(input, document);
    const auto result = konjugate::validateModel(document);
    const auto find = [&](const std::string& code, const std::string& edgeId) {
        return std::find_if(result.issues.begin(), result.issues.end(), [&](const auto& issue) { return issue.code == code && issue.location.entityId == edgeId; });
    };
    const auto stateless = find("edgeTargetStateless", "5");
    require(stateless != result.issues.end(), "A relationship to a node without states was not reported as such.");
    require(stateless->message.find("\"Ambient\"") != std::string::npos && stateless->message.find("no state variables") != std::string::npos,
        "The message does not name the node or say what is wrong: " + stateless->message);
    require(find("edgeTargetMissing", "5") == result.issues.end(), "A node that is there was reported as gone.");
    require(find("edgeTargetMissing", "6") != result.issues.end(), "A relationship to a node that is gone was not reported as such.");
    require(find("edgeTargetStateless", "6") == result.issues.end(), "A node that is gone was reported as having no states.");
}

// A state whose initial value is tuned is still a state its node's own part lands on, and its symbol still counts for duplicates.
void tunedInitialValueKeepsItsState() {
    std::istringstream input(R"json({
        "format": "konjugate", "version": 1,
        "nodes": [
            {"id": 1, "name": "Tank", "states": [
                {"id": 11, "name": "Level", "symbol": "level", "initialValue": 1, "tuning": {"minimum": 0.5, "maximum": 2}},
                {"id": 12, "name": "Copy", "symbol": "level", "initialValue": 1}
            ],
             "sourceTerms": [{"id": 13, "state": "level", "expression": "-level",
                 "expressionModel": {"latex": "-\\mathrm{level}", "output": {"stateId": 11}, "mathJson": ["Negate", "level"],
                     "bindings": [{"kind": "state", "nodeId": 1, "stateId": 11, "symbol": "level"}]}}]}
        ],
        "edges": []
    })json");
    boost::property_tree::ptree document;
    boost::property_tree::read_json(input, document);
    const auto result = konjugate::validateModel(document);
    const auto has = [&](const std::string& code) {
        return std::any_of(result.issues.begin(), result.issues.end(), [&](const auto& issue) { return issue.code == code; });
    };
    require(!has("sourceStateMissing"), "A source term on a state whose initial value is tuned was reported as landing on no state.");
    require(has("stateSymbolDuplicate"), "A tuned state's symbol did not count for duplicates.");
}

// Per-chunk reading through ChunkedModelSource yields identical validation and plan outputs as the assembled single-document tree.
void chunkedSourceMatchesSingleDocumentValidation() {
    const std::string fullJson = R"json({
        "format": "konjugate",
        "version": 1,
        "requires": ["chunkedModel"],
        "activeRunConfigurationId": 9,
        "runConfigurations": [{"id": 9, "name": "Default", "targetTime": 1, "globalTimeStep": 0.1, "outputInterval": 0.1}],
        "nodes": [
            {"id": 1, "name": "A", "numerics": {"integration": "explicit", "substepsPerGlobalStep": 1}, "states": [{"id": 11, "name": "x", "symbol": "x", "initialValue": 1}], "sourceTerms": []},
            {"id": 2, "name": "B", "numerics": {"integration": "explicit", "substepsPerGlobalStep": 1}, "states": [{"id": 21, "name": "y", "symbol": "y", "initialValue": 0}], "sourceTerms": []}
        ],
        "edges": [
            {"id": 3, "name": "E", "source": {"nodeId": 1, "stateId": 11}, "target": {"nodeId": 2, "stateId": 21},
             "equation": "k * x",
             "equationModel": {"latex": "k \\cdot x", "mathJson": ["Multiply", "k", "x"],
                 "bindings": [{"kind": "parameter", "parameterId": 4, "symbol": "k"}, {"kind": "state", "nodeId": 1, "stateId": 11, "symbol": "x"}],
                 "output": {"role": "target", "stateId": 21}},
             "parameters": [{"id": 4, "name": "k", "symbol": "k", "value": 2, "mode": "constant"}]}
        ]
    })json";

    boost::property_tree::ptree fullDoc;
    std::istringstream stream(fullJson);
    boost::property_tree::read_json(stream, fullDoc);
    const auto wholeResult = konjugate::validateModel(fullDoc);

    struct MemoryChunks final : konjugate::ChunkedModelReader {
        std::vector<std::string> extras;
        std::vector<std::pair<std::string, std::string>> chunks;
        const std::vector<std::string>& extraPreludeRequirements() const override { return extras; }
        std::size_t chunkCount() const override { return chunks.size(); }
        const std::string& chunkKind(std::size_t index) const override { return chunks.at(index).first; }
        std::string readChunkJson(std::size_t index) override { return chunks.at(index).second; }
    } reader;
    reader.chunks = {
        {"core", R"({"format":"konjugate","version":1,"requires":["chunkedModel"],"activeRunConfigurationId":9,"runConfigurations":[{"id":9,"name":"Default","targetTime":1,"globalTimeStep":0.1,"outputInterval":0.1}],"nodes":[],"edges":[]})"},
        {"nodes", R"([{"id":1,"name":"A","numerics":{"integration":"explicit","substepsPerGlobalStep":1},"states":[{"id":11,"name":"x","symbol":"x","initialValue":1}],"sourceTerms":[]}])"},
        {"nodes", R"([{"id":2,"name":"B","numerics":{"integration":"explicit","substepsPerGlobalStep":1},"states":[{"id":21,"name":"y","symbol":"y","initialValue":0}],"sourceTerms":[]}])"},
        {"edges", R"([{"id":3,"name":"E","source":{"nodeId":1,"stateId":11},"target":{"nodeId":2,"stateId":21},"equation":"k * x","equationModel":{"latex":"k \\cdot x","mathJson":["Multiply","k","x"],"bindings":[{"kind":"parameter","parameterId":4,"symbol":"k"},{"kind":"state","nodeId":1,"stateId":11,"symbol":"x"}],"output":{"role":"target","stateId":21}},"parameters":[{"id":4,"name":"k","symbol":"k","value":2,"mode":"constant"}]}])"}
    };
    konjugate::ChunkedModelSource source(reader);
    const auto chunkedResult = konjugate::validateModel(source);

    require(wholeResult.valid && chunkedResult.valid, "Chunked validation failed unexpectedly.");
    require(wholeResult.nodeCount == chunkedResult.nodeCount && wholeResult.edgeCount == chunkedResult.edgeCount, "Entity counts differed for chunked validation.");
    require(wholeResult.issues.size() == chunkedResult.issues.size(), "Issue count differed for chunked validation.");
    require(wholeResult.plan && chunkedResult.plan && wholeResult.plan->initialStates == chunkedResult.plan->initialStates, "Compiled plan initial states differed.");
}

int main() {
    try {
        latexScanMatchesTheRegularExpressions();
        everyFunctionSpellingPasses();
        nameChecksMatchTheRegularExpressions();
        relationshipToANodeWithoutStatesNamesIt();
        tunedInitialValueKeepsItsState();
        chunkedSourceMatchesSingleDocumentValidation();
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
    std::cout << "Model validator tests passed.\n";
    return 0;
}
