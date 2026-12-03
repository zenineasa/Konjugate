/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The models Settings › Model assistant suggests for running on this computer, through Ollama
// (docs/proposals/suggestedLocalModels.md), written down once. Each is one we have measured with the evaluation harness
// (docs/assistantModelFindings.md), and `configuration` is the setup it was measured with, which **Use it** creates.
// After a new measurement, this list and the findings change together, and nothing else. No DOM.

const gigabyte = 1e9;

export const ollamaDownloadPage = 'https://ollama.com/download';
import { t } from './i18n.mjs';

export const ollamaDefaultEndpoint = 'http://127.0.0.1:11434';

export const suggestedLocalModels = Object.freeze([
    {
        model: 'qwen3.5:4b',
        title: 'Qwen3.5 4B',
        get badge() { return t('localModels.suggested.recommended'); },
        get description() { return t('localModels.suggested.qwen4b'); },
        downloadBytes: 4.0 * gigabyte,
        memoryBytes: 8 * 2 ** 30,
        configuration: { think: false, timeoutSeconds: 180 }
    },
    {
        model: 'qwen3.5:2b',
        title: 'Qwen3.5 2B',
        get badge() { return t('localModels.suggested.slower'); },
        get description() { return t('localModels.suggested.qwen2b'); },
        downloadBytes: 3.1 * gigabyte,
        memoryBytes: 8 * 2 ** 30,
        configuration: { think: false, timeoutSeconds: 180 }
    }
].map((entry) => {
    // Frozen in place, so the badge and description stay getters, said in the language in use when read.
    Object.freeze(entry.configuration);
    return Object.freeze(entry);
}));

// What turning reasoning on was measured to cost (docs/proposals/suggestedLocalModels.md#reasoning), shown under the setting.
export const reasoningCostNote = 'Much slower. In a test on an 8 GB M1, Qwen3.5 4B took about 3½ to 10 minutes an answer with reasoning on, against about 20 seconds with it off, and fixed one of two requests it had got wrong. While the model reasons, the assistant shows its reasoning as it is written.'; // i18n-ignore: the window shows settings.assistant.reasoningCost, kept the same by tests/i18nSharedText.test.mjs

// Ollama names a model pulled from Hugging Face by its repository and quantization.
export const huggingFaceOllamaName = (repository, quantization) => `hf.co/${repository}${quantization ? `:${quantization}` : ''}`;

// Whether a model of `memoryBytes` is expected to fit in a computer of `totalBytes`, as the cards and the browser say it.
export function memoryFit(memoryBytes, totalBytes) {
    if (!Number.isFinite(memoryBytes) || !Number.isFinite(totalBytes) || totalBytes <= 0) return { fits: true, note: '' };
    if (memoryBytes <= totalBytes) return { fits: true, note: '' };
    return { fits: false, note: t('localModels.memoryNote', { gigabytes: Math.round(totalBytes / 2 ** 30) }) };
}

// The memory a GGUF file of `bytes` needs to run: the weights, plus room for the context and the runtime.
export const memoryForFile = (bytes) => Math.round(bytes * 1.2 + 1.5 * 2 ** 30);

export function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
    if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
    return `${Math.max(1, Math.round(bytes / 1e3))} kB`;
}
