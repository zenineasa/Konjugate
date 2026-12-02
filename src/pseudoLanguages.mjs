/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The pseudo-languages (docs/proposals/i18n.md, "Tests"): English made strange on purpose, to see on screen what is not yet
// translated and what is cut off, before any real translation exists. Never offered by the picker nor chosen for anyone by
// their system's language; opened with --lang=en-XA or ?lang=en-XA, and run by npm run test:interaction:pseudo. Their
// messages are made from English when asked for, so no catalog file exists for them.
//
// - en-XA: every letter accented, the whole message in brackets and made about 35 % longer, as German and longer
//   languages are: "Settings" is "[Šéţţîñĝš ···]". Text on screen without the accents is still hard-coded English.
// - ja-XA: each word as CJK characters, about as wide as the English, and without spaces, for the fonts and the line
//   breaking of Chinese, Japanese and Korean: "Run settings" is "[実行計算設定]".
// - x-dot: every message one character, "·", its values and all: any word left on screen is English that does not come
//   from the catalog, plain at a glance. A message that places elements (<0>…</0>) places each with "·" in it, so their
//   English goes too. Numbers, dates and lists are written as in English (`intl`), since x-dot is no locale Intl knows.
//
// In en-XA and ja-XA only a message's own words change: every {value}, plural and select, '{' quoted text and # is kept, so
// a message works as its English does. No DOM and no Node: the main process, the windows and the web edition share it.

export const pseudoLanguages = Object.freeze([
    Object.freeze({ code: 'en-XA', name: 'Pseudo-English (accented, longer)', englishName: 'Pseudo-English', reviewed: false, pseudo: true }),
    Object.freeze({ code: 'ja-XA', name: 'Pseudo-CJK', englishName: 'Pseudo-CJK', reviewed: false, pseudo: true }),
    Object.freeze({ code: 'x-dot', name: 'Pseudo (one character)', englishName: 'Pseudo (one character)', reviewed: false, pseudo: true, intl: 'en-GB' })
]);

const accented = {
    A: 'Å', B: 'Ɓ', C: 'Ç', D: 'Đ', E: 'É', F: 'Ƒ', G: 'Ĝ', H: 'Ĥ', I: 'Î', J: 'Ĵ', K: 'Ķ', L: 'Ļ', M: 'Ṁ',
    N: 'Ñ', O: 'Ö', P: 'Þ', Q: 'Ǫ', R: 'Ŕ', S: 'Š', T: 'Ţ', U: 'Û', V: 'Ṽ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž',
    a: 'å', b: 'ƀ', c: 'ç', d: 'ð', e: 'é', f: 'ƒ', g: 'ĝ', h: 'ĥ', i: 'î', j: 'ĵ', k: 'ķ', l: 'ļ', m: 'ɱ',
    n: 'ñ', o: 'ö', p: 'þ', q: 'ǫ', r: 'ŕ', s: 'š', t: 'ţ', u: 'û', v: 'ṽ', w: 'ŵ', x: 'ẋ', y: 'ý', z: 'ž'
};
// Common kanji, so a missing CJK font shows at once as boxes.
const ideographs = '設定実行計算節点関係状態変数時間結果表示保存開始停止追加削除編集選択入力出力名前値単位速度温度';

const transforms = {
    'en-XA': (text) => text.replace(/[A-Za-z]/g, (letter) => accented[letter]),
    'ja-XA': (text) => text.replace(/[A-Za-z]+/g, (word) => {
        let out = '';
        for (let index = 0; index < word.length; index += 2) out += ideographs[(word.charCodeAt(index) * 7 + index) % ideographs.length];
        return out;
    }).replace(/(\S) (?=\S)/g, '$1')
};

// Calls `literal(text)` on each piece of a message's own words, keeping its ICU structure; returns the rebuilt message.
function mapWords(message, literal) {
    let index = 0;
    // Words until a closing brace at this depth (or the end).
    const words = (inPlural) => {
        let out = '';
        let run = '';
        const flush = () => { out += literal(run); run = ''; };
        while (index < message.length) {
            const character = message[index];
            if (character === '}') break;
            if (character === '{') {
                flush();
                out += argument();
                continue;
            }
            if (character === "'") {
                const next = message[index + 1];
                if (next === "'") { run += "''"; index += 2; continue; }
                if (next === '{' || next === '}' || (inPlural && next === '#')) {
                    flush();
                    const close = message.indexOf("'", index + 1);
                    const end = close < 0 ? message.length : close + 1;
                    out += message.slice(index, end);
                    index = end;
                    continue;
                }
            }
            if (inPlural && character === '#') { flush(); out += '#'; index++; continue; }
            run += character;
            index++;
        }
        flush();
        return out;
    };
    // An argument from its opening brace: {name}, {name, number, style}, or a plural or select with its cases.
    const argument = () => {
        const start = index;
        index++;
        const head = /^\s*([^,{}\s]+)\s*(?:,\s*([A-Za-z]+)\s*)?/.exec(message.slice(index));
        const kind = head?.[2];
        if (!['plural', 'select', 'selectordinal'].includes(kind)) {
            const close = message.indexOf('}', index);
            index = close < 0 ? message.length : close + 1;
            return message.slice(start, index);
        }
        index += head[0].length;
        let out = message.slice(start, index);
        // Cases: , then pairs of a selector (one, =0, offset:1, other…) and {words}.
        while (index < message.length && message[index] !== '}') {
            const character = message[index];
            if (character === '{') {
                index++;
                out += `{${words(kind !== 'select')}}`;
                index++;
            } else {
                out += character;
                index++;
            }
        }
        index++;
        return `${out}}`;
    };
    return words(false);
}

// A message in a pseudo-language.
export function pseudoMessage(code, message) {
    if (code === 'x-dot') return `·${[...message.matchAll(/<(\d+)>[\s\S]*?<\/\1>/g)].map(([, index]) => `<${index}>·</${index}>`).join('')}`;
    const transform = transforms[code];
    if (!transform) throw new Error(`No pseudo-language '${code}'.`);
    let letters = 0;
    const words = mapWords(message, (text) => {
        letters += (text.match(/[A-Za-z]/g) ?? []).length;
        return transform(text);
    });
    const padding = code === 'en-XA' && letters ? ` ${'·'.repeat(Math.ceil(letters * 0.35))}` : '';
    return `[${words}${padding}]`;
}

// Every English message in a pseudo-language.
export const pseudoCatalog = (code, english) => Object.fromEntries(Object.entries(english).map(([key, message]) => [key, pseudoMessage(code, message)]));
