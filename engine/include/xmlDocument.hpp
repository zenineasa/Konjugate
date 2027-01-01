/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// A small XML reader for the FMI files the engine reads (docs/proposals/engineCommandLine.md, stage 5): an FMU's modelDescription.xml and
// its sources/buildDescription.xml. It reads them as the app's fast-xml-parser did (src/fmiModelDescription.mjs, src/fmuBuildInformation.mjs,
// with ignoreAttributes false and parseAttributeValue false): elements with their attributes and children, an attribute's value trimmed and
// the five entities of XML read (&lt; &gt; &amp; &apos; &quot;; a character reference is kept as it is written, as fast-xml-parser keeps it),
// comments, processing instructions and a DOCTYPE passed over. Text that is not well formed is refused, as XMLValidator refused it: a tag
// closed by another's name, one never closed, an attribute without a value or written twice, text outside the elements.

#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace konjugate::xml {

struct Element {
    std::string name;
    std::vector<std::pair<std::string, std::string>> attributes;
    std::vector<Element> children;
    std::string text;

    // The attribute's value, or null when the element has none of that name.
    const std::string* attribute(std::string_view attributeName) const;
    // The children of that name, in their order.
    std::vector<const Element*> all(std::string_view childName) const;
    // The first child of that name, or null.
    const Element* first(std::string_view childName) const;
    // Whether JavaScript took the parsed element as true: fast-xml-parser made an element with no attribute, no child and no text an empty
    // string, which is false.
    bool truthy() const { return !attributes.empty() || !children.empty() || !text.empty(); }
};

// What a child read as fast-xml-parser gave it (`root.Name`): none, one element, or (for a name it did not always make an array) an array
// when there are several, whose attributes read as undefined.
struct Child {
    std::vector<const Element*> elements;
    bool present() const { return !elements.empty(); }
    bool truthy() const { return elements.size() > 1 || (elements.size() == 1 && elements.front()->truthy()); }
    // `root.Name['@_attribute']`: the attribute of the one element, else null.
    const std::string* attribute(std::string_view name) const { return elements.size() == 1 ? elements.front()->attribute(name) : nullptr; }
    const Element* single() const { return elements.size() == 1 ? elements.front() : nullptr; }
};
Child child(const Element& parent, std::string_view name);

struct ParseError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

// The document's elements at the top level (XMLValidator took several), or ParseError for text that is not well formed.
std::vector<Element> parse(std::string_view text);

}
