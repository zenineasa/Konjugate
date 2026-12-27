/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// A static fit of a table of samples (docs/proposals/fittedParts.md, Fitting; recommendation 6): for each output, candidate equations of
// the inputs fitted to the table and scored by k-fold cross-validation, and the simplest within reach of the best preselected. The
// table is a part's runs, each a row of its inputs and outputs (and an output's standard deviation where a run gives one); nothing is
// simulated here. `konjugateEngine fitTable samples.csv --configuration fit.json --report report.json` (docs/engineCli.md).

#include <boost/property_tree/ptree.hpp>

#include <string>
#include <vector>

namespace konjugate {

// A CSV of numbers under a header of column names. An empty cell, or one that is not a number, is NaN.
struct SampleTable {
    std::vector<std::string> columns;
    std::vector<std::vector<double>> rows;
};

SampleTable parseSampleTable(const std::string& csv);

// The report, as JSON text, of fitting `table` as `configuration` says (docs/engineCli.md, fitTable).
std::string fitTable(const SampleTable& table, const boost::property_tree::ptree& configuration);

}
