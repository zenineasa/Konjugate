/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// The document as the engine runs it (docs/proposals/engineCommandLine.md, stage 2: the document's preparation). The app used to prepare a
// project before handing it to the engine (src/relationshipArrays.mjs withArrayLiveLinked, src/components.mjs applyRootPortSignals,
// src/subsystems.mjs executionProjectDocument, src/edgeGroups.mjs engineDocument); the engine now takes the project as it is and prepares
// it here, in the same steps and to the same document, key for key and number for number, so a run gives the numbers it gave. The steps:
//   1. an array's own live parameter linked to a shared parameter of its own (withArrayParametersLinked);
//   2. the project's in ports' test signals made value-setting parts (applyRootPortSignals);
//   3. components' traces taken out (stripComponents), a settling subsystem's Updates and its solving of rings said on its nodes, and the
//      subsystems taken out (executionProjectDocument);
//   4. relationship groups' records taken out, algebraic states marked as a file marks them (markAlgebraicStates), and relationship arrays
//      packed as a file holds them (relationshipArraysForEngine).
// A document prepared already is left as it is: preparing is idempotent, so a caller that still prepares gets what it got.

#include "jsonText.hpp"
#include "projectContainer.hpp"
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace konjugate {

// Whether a model's text might need preparing: false only when it names nothing any step changes, so the common model is not parsed twice.
bool mayNeedPreparation(std::string_view json);

// Prepares the document in place; whether anything changed.
bool prepareDocument(jsonText::Value& document);

// A step of the engine's own after the preparation, on the prepared document (stage 3: the plugins resolved, pluginResolution.hpp):
// `names` are what it reads before it changes anything, each written after a quote (with its closing quote when it is a whole key or value),
// looked for in the preparation's own pass over the text; `apply` changes the document and says whether it did.
struct DocumentStep {
    std::vector<std::string_view> names;
    std::function<bool(jsonText::Value&)> apply;
};

// What a model's text may need, from one pass over it: the preparation (mayNeedPreparation), and the step after it (its names).
struct PreparationNeeds {
    bool preparation = false;
    bool step = false;
};
PreparationNeeds preparationNeeds(std::string_view json, const DocumentStep* after);

// The model's text prepared (JSON.stringify of the prepared document), or nothing when preparing changes nothing. `after`, when given, runs
// on the prepared document too.
std::optional<std::string> preparedModelText(std::string_view json, const DocumentStep* after = nullptr);

// An opened project's model prepared in place: its text, or, for a model read in chunks, a reader of the prepared model's chunks.
void prepareOpenedProject(OpenedProject& opened, const DocumentStep* after = nullptr);

// The opened project's model as the engine runs it, as JSON.stringify writes it, whether or not preparing changed it (`prepare`).
std::string preparedDocumentText(OpenedProject& opened);

// A model read in chunks as one text (the chunks put together as the app's reader puts them), for a command that reads the model whole (the
// portable run and validate, stage 5): the project is left holding that text, no longer chunked. A project that is not chunked is left as it is.
void assembleChunkedModel(OpenedProject& opened);

// The command line's code for a project the preparation cannot read (RELATIONSHIP_ARRAY_INVALID for relationshipArrayInvalid), refused as
// the input's (exit 3); empty for any other code.
std::string preparationRefusalCode(const std::string& code);

}
