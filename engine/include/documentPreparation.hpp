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
#include <optional>
#include <string>
#include <string_view>

namespace konjugate {

// Whether a model's text might need preparing: false only when it names nothing any step changes, so the common model is not parsed twice.
bool mayNeedPreparation(std::string_view json);

// Prepares the document in place; whether anything changed.
bool prepareDocument(jsonText::Value& document);

// The model's text prepared (JSON.stringify of the prepared document), or nothing when preparing changes nothing.
std::optional<std::string> preparedModelText(std::string_view json);

// An opened project's model prepared in place: its text, or, for a model read in chunks, a reader of the prepared model's chunks.
void prepareOpenedProject(OpenedProject& opened);

// The opened project's model as the engine runs it, as JSON.stringify writes it, whether or not preparing changed it (`prepare`).
std::string preparedDocumentText(OpenedProject& opened);

}
