/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "xmlDocument.hpp"

#include <cctype>
#include <unordered_set>

namespace konjugate::xml {

const std::string* Element::attribute(std::string_view attributeName) const {
    for (const auto& [key, value] : attributes) if (key == attributeName) return &value;
    return nullptr;
}

std::vector<const Element*> Element::all(std::string_view childName) const {
    std::vector<const Element*> found;
    for (const auto& item : children) if (item.name == childName) found.push_back(&item);
    return found;
}

const Element* Element::first(std::string_view childName) const {
    for (const auto& item : children) if (item.name == childName) return &item;
    return nullptr;
}

Child child(const Element& parent, std::string_view name) { return {parent.all(name)}; }

namespace {

bool space(char character) { return character == ' ' || character == '\t' || character == '\n' || character == '\r'; }

std::string trimmed(std::string_view text) {
    std::size_t begin = 0;
    std::size_t end = text.size();
    while (begin < end && space(text[begin])) ++begin;
    while (end > begin && space(text[end - 1])) --end;
    return std::string(text.substr(begin, end - begin));
}

// The five entities of XML read; any other reference (a character reference, an entity the document would declare) kept as written.
std::string entitiesRead(std::string_view text) {
    std::string out;
    out.reserve(text.size());
    for (std::size_t at = 0; at < text.size(); ++at) {
        if (text[at] == '&') {
            static const std::pair<std::string_view, char> entities[] = {{"&lt;", '<'}, {"&gt;", '>'}, {"&amp;", '&'}, {"&apos;", '\''}, {"&quot;", '"'}};
            bool read = false;
            for (const auto& [entity, character] : entities) {
                if (text.compare(at, entity.size(), entity) == 0) {
                    out += character;
                    at += entity.size() - 1;
                    read = true;
                    break;
                }
            }
            if (read) continue;
        }
        out += text[at];
    }
    return out;
}

class Parser {
public:
    explicit Parser(std::string_view text) : text_(text) {}

    std::vector<Element> document() {
        // A byte order mark is read as nothing.
        if (text_.substr(0, 3) == "\xEF\xBB\xBF") at_ = 3;
        std::vector<Element> roots;
        skipSpace();
        if (at_ >= text_.size()) fail("Start tag expected.");
        while (at_ < text_.size()) {
            if (text_[at_] != '<') fail(std::string("char '") + text_[at_] + "' is not expected.");
            if (misc()) {
                skipSpace();
                continue;
            }
            roots.push_back(element());
            skipSpace();
        }
        if (roots.empty()) fail("Start tag expected.");
        return roots;
    }

private:
    [[noreturn]] void fail(const std::string& message) const {
        std::size_t line = 1;
        std::size_t column = 1;
        for (std::size_t index = 0; index < at_ && index < text_.size(); ++index) {
            if (text_[index] == '\n') { ++line; column = 1; } else ++column;
        }
        throw ParseError(message + " (line " + std::to_string(line) + ", column " + std::to_string(column) + ")");
    }

    void skipSpace() { while (at_ < text_.size() && space(text_[at_])) ++at_; }

    bool startsHere(std::string_view what) const { return text_.compare(at_, what.size(), what) == 0; }

    void skipPast(std::string_view end, const char* what) {
        const auto found = text_.find(end, at_);
        if (found == std::string_view::npos) fail(std::string(what) + " is not closed.");
        at_ = found + end.size();
    }

    // A comment, a processing instruction or a DOCTYPE at `<`: passed over; whether it was one.
    bool misc() {
        if (startsHere("<!--")) { at_ += 4; skipPast("-->", "A comment"); return true; }
        if (startsHere("<?")) { at_ += 2; skipPast("?>", "A processing instruction"); return true; }
        if (startsHere("<!DOCTYPE")) {
            // A DOCTYPE with an internal subset in brackets.
            int depth = 0;
            for (; at_ < text_.size(); ++at_) {
                if (text_[at_] == '[') ++depth;
                else if (text_[at_] == ']') --depth;
                else if (text_[at_] == '>' && depth <= 0) { ++at_; return true; }
            }
            fail("A DOCTYPE is not closed.");
        }
        return false;
    }

    static bool nameCharacter(char character) {
        const auto byte = static_cast<unsigned char>(character);
        return std::isalnum(byte) || character == '_' || character == ':' || character == '-' || character == '.' || byte >= 0x80;
    }
    static bool nameStart(char character) {
        const auto byte = static_cast<unsigned char>(character);
        return std::isalpha(byte) || character == '_' || character == ':' || byte >= 0x80;
    }

    std::string name() {
        const auto start = at_;
        if (at_ >= text_.size() || !nameStart(text_[at_])) fail(at_ < text_.size() && space(text_[at_]) ? "Invalid space after '<'." : "A name is expected.");
        while (at_ < text_.size() && nameCharacter(text_[at_])) ++at_;
        return std::string(text_.substr(start, at_ - start));
    }

    Element element() {
        // Elements are read by recursion: a file nesting thousands of them (no FMU's does) is refused rather than running out of stack.
        struct Deeper {
            int& depth;
            explicit Deeper(int& given) : depth(given) { ++depth; }
            ~Deeper() { --depth; }
        } deeper(depth_);
        if (depth_ > maximumDepth) fail("The XML nests elements deeper than " + std::to_string(maximumDepth) + " levels.");
        ++at_; // '<'
        Element element;
        element.name = name();
        // Names already given, looked up by hash once there are more than a few (an element with a hundred thousand attributes would
        // otherwise be checked in quadratic time).
        std::unordered_set<std::string> given;
        for (;;) {
            const bool spaced = at_ < text_.size() && space(text_[at_]);
            skipSpace();
            if (at_ >= text_.size()) fail("The tag '" + element.name + "' is not closed.");
            if (startsHere("/>")) { at_ += 2; return element; }
            if (text_[at_] == '>') { ++at_; break; }
            if (!spaced) fail("An attribute of '" + element.name + "' is not preceded by a space.");
            auto attributeName = name();
            skipSpace();
            if (at_ >= text_.size() || text_[at_] != '=') fail("Attribute '" + attributeName + "' is without value.");
            ++at_;
            skipSpace();
            if (at_ >= text_.size() || (text_[at_] != '"' && text_[at_] != '\'')) fail("Attribute '" + attributeName + "' has no quoted value.");
            const char quote = text_[at_++];
            const auto end = text_.find(quote, at_);
            if (end == std::string_view::npos) fail("Attribute '" + attributeName + "' is not closed.");
            const auto raw = text_.substr(at_, end - at_);
            if (raw.find('<') != std::string_view::npos) fail("Attribute '" + attributeName + "' holds a '<'.");
            at_ = end + 1;
            const auto repeated = [&] {
                if (element.attributes.size() < 16) return element.attribute(attributeName) != nullptr;
                if (given.empty()) for (const auto& [earlier, value] : element.attributes) given.insert(earlier);
                return given.contains(attributeName);
            }();
            if (repeated) fail("Attribute '" + attributeName + "' is repeated.");
            element.attributes.emplace_back(std::move(attributeName), trimmed(entitiesRead(raw)));
            if (!given.empty()) given.insert(element.attributes.back().first);
        }
        std::string text;
        for (;;) {
            if (at_ >= text_.size()) fail("Unclosed tag '" + element.name + "'.");
            if (startsHere("</")) {
                at_ += 2;
                const auto closing = name();
                skipSpace();
                if (at_ >= text_.size() || text_[at_] != '>') fail("The closing tag '" + closing + "' is not closed.");
                ++at_;
                if (closing != element.name) fail("Expected closing tag '" + element.name + "' instead of closing tag '" + closing + "'.");
                break;
            }
            if (startsHere("<![CDATA[")) {
                at_ += 9;
                const auto end = text_.find("]]>", at_);
                if (end == std::string_view::npos) fail("A CDATA section is not closed.");
                text += text_.substr(at_, end - at_);
                at_ = end + 3;
                continue;
            }
            if (text_[at_] == '<') {
                if (misc()) continue;
                element.children.push_back(this->element());
                continue;
            }
            const auto next = text_.find('<', at_);
            text += entitiesRead(text_.substr(at_, (next == std::string_view::npos ? text_.size() : next) - at_));
            at_ = next == std::string_view::npos ? text_.size() : next;
        }
        element.text = trimmed(text);
        return element;
    }

    static constexpr int maximumDepth = 256;
    std::string_view text_;
    std::size_t at_ = 0;
    int depth_ = 0;
};

}

std::vector<Element> parse(std::string_view text) { return Parser(text).document(); }

}
