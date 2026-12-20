/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A value written into JavaScript that a test runs in a page (evaluate, waitFor): JSON.stringify's literal, with <, >, /, U+2028 and
// U+2029 written as \u escapes too. It is still JSON and still JavaScript for the same value, and it can be put anywhere in code, even
// code that ends up inside a <script> element, where `</script>` or `<!--` in a plain JSON string would end or change the element.
// CodeQL's js/bad-code-sanitization asks for exactly this beyond JSON.stringify.

const unsafe = /[<>/\u2028\u2029]/g;

export const pageLiteral = (value) => JSON.stringify(value)?.replace(unsafe, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
