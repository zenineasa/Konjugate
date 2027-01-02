/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// Boost's JSON parser (read_json_internal) reads arrays and objects by recursion: a project nesting tens of thousands of them runs it out of
// stack. These callbacks, in place of its standard ones, refuse nesting deeper than jsonText's parser takes (1,000 levels), before the
// stack is at risk, at no cost to a project that nests less (every project: a few dozen levels at most).

#include <boost/property_tree/json_parser.hpp>
#include <stdexcept>
#include <string>

namespace konjugate {

template <class Tree>
struct BoundedJsonCallbacks : boost::property_tree::json_parser::detail::standard_callbacks<Tree> {
    using Standard = boost::property_tree::json_parser::detail::standard_callbacks<Tree>;
    static constexpr int maximumDepth = 1000;
    int depth = 0;
    void enter() {
        if (++depth > maximumDepth) throw std::runtime_error("The JSON text nests deeper than " + std::to_string(maximumDepth) + " levels.");
    }
    void on_begin_array() {
        enter();
        Standard::on_begin_array();
    }
    void on_begin_object() {
        enter();
        Standard::on_begin_object();
    }
    void on_end_array() {
        --depth;
        Standard::on_end_array();
    }
    void on_end_object() {
        --depth;
        Standard::on_end_object();
    }
};

}
