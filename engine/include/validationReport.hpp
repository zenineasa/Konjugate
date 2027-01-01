/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#pragma once

#include "modelValidator.hpp"
#include <filesystem>
#include <string>

namespace konjugate {

void writeValidationReport(const std::filesystem::path& path, const ValidationResult& result);
// The same report as the JSON the app's `konjugate --cli validate` printed (JSON.stringify of src/reportProtocol.mjs's decodeValidationReport,
// indented by two): what the engine's portable `validate` writes (docs/engineCli.md).
std::string validationReportJson(const ValidationResult& result);
void writeInspectionReport(const std::filesystem::path& path, const std::string& format, unsigned version, bool encrypted);

}
