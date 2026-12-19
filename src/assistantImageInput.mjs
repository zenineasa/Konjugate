/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Pictures of document pages sent to a model that reads them (docs/proposals/assistantDocuments.md, stage 2): a page without text (a
// scan, a drawing) or a picture document (a photo of a nameplate). Each provider's request carries them in its own shape; this module
// holds what they share: how a picture is checked when it crosses from the window, how it is captioned for the model, and, for a
// provider that cannot say, whether a model reads pictures, told by its name.

// At most this many pictures with one request, each at most this many bytes of base64 (a JPEG of 1568 pixels is well under 1 MB).
export const maximumPictures = 8;
export const maximumPictureCharacters = 4_000_000;
const pictureMediaTypes = new Set(['image/jpeg', 'image/png']);

// The pictures as the window sent them, checked: [{ mediaType, data, document, page, name }], or an error.
export function validatePictures(pictures) {
    if (pictures === undefined || pictures === null) return [];
    if (!Array.isArray(pictures) || pictures.length > maximumPictures) throw new Error('The pictures sent with the request are invalid.'); // i18n-ignore: a fault in how the window calls this
    return pictures.map((picture) => {
        const valid = picture && typeof picture === 'object' && pictureMediaTypes.has(picture.mediaType)
            && typeof picture.data === 'string' && picture.data.length > 0 && picture.data.length <= maximumPictureCharacters && /^[A-Za-z0-9+/]+=*$/.test(picture.data)
            && Number.isInteger(picture.document) && Number.isInteger(picture.page) && picture.page >= 1;
        if (!valid) throw new Error('A picture sent with the request is invalid.'); // i18n-ignore: a fault in how the window calls this
        return { mediaType: picture.mediaType, data: picture.data, document: picture.document, page: picture.page, name: String(picture.name ?? '').slice(0, 200) };
    });
}

// What the model is told a picture is, before it: the number documentPages gives it, and its page and document.
export function pictureCaption(picture, index) {
    return `Picture ${index + 1}: page ${picture.page} of document ${picture.document}${picture.name ? ` (${picture.name})` : ''}.`; // i18n-ignore: told to the model, which reads English
}
export const pictureDataUrl = (picture) => `data:${picture.mediaType};base64,${picture.data}`;
// All captions as one text, for a provider that takes the pictures apart from the words (Ollama's `images`).
export const picturesText = (pictures) => (pictures.length ? `\n\nPICTURES SENT WITH THIS REQUEST, in order:\n${pictures.map(pictureCaption).join('\n')}` : ''); // i18n-ignore: told to the model, which reads English

// Whether a model reads pictures, by its name, for a provider that does not list what each model takes: the families known to (vision
// and multimodal models, the current hosted families), and not those known not to (embeddings, code-only and small text models).
// A name is matched by whole parts (between /, :, - and the ends), so "o4" is OpenAI's o4 and not a part of another name; the smallest
// Gemma 3 models (1B, 270M) read only text.
const readsByName = /vision|(^|[\/:-])vl($|[\/:-])|llava|bakllava|moondream|minicpm-v|pixtral|gemma-?3|gemma-?4|llama-?4|qwen2(\.5)?-?vl|qwen3-?vl|qwen-?vl|internvl|phi-?4-multimodal|mistral-small-3|mistral-medium|kimi-vl|glm-4\.?\dv|gpt-4o|gpt-4\.1|gpt-5|(^|[\/:])o[34]($|[\/:-])|claude|gemini|grok-4|multimodal/i;
const neverReads = /embed|rerank|whisper|tts|coder|code-|codestral|deepseek-r1|qwq|math|gemma-?3[:-](1b|270m)/i;
export function modelReadsImagesByName(model) {
    const name = String(model ?? '');
    return Boolean(name) && !neverReads.test(name) && readsByName.test(name);
}
