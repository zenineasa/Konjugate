/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { AssistantProviderError } from './assistantProviders.mjs';
import { englishText, messagePart, t } from './i18n.mjs';
import { isStreamingResponse, newlineDelimitedJson, serverSentEvents, streamLines } from './aiStreaming.mjs';
import { loopbackAuthorization } from './aiOAuth.mjs';
import Anthropic from '@anthropic-ai/sdk';
import { randomBytes } from 'node:crypto';
import { usageFrom } from './assistantUsage.mjs';

const defaults = Object.freeze({
    ollama: 'http://127.0.0.1:11434',
    openAi: 'https://api.openai.com',
    nvidia: 'https://integrate.api.nvidia.com',
    huggingFace: 'https://router.huggingface.co',
    openRouter: 'https://openrouter.ai/api',
    anthropic: 'https://api.anthropic.com',
    gemini: 'https://generativelanguage.googleapis.com'
});

function baseUrl(configuration) {
    const value = configuration.endpoint || defaults[configuration.provider];
    let url;
    try { url = new URL(value); } catch { throw new AssistantProviderError(messagePart('assistant.remote.invalidEndpoint'), 'invalidEndpoint'); }
    const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
        throw new AssistantProviderError(messagePart('assistant.remote.insecureEndpoint'), 'insecureEndpoint');
    }
    return url.href.replace(/\/$/, '');
}

async function responseOk(fetchImpl, url, options = {}, { unauthorizedHint = '' } = {}) {
    let response;
    try { response = await fetchImpl(url, options); } catch (error) {
        if (error.name === 'AbortError') throw error;
        throw new AssistantProviderError(messagePart('assistant.remote.connectionFailed', { reason: error.message }), 'connectionFailed');
    }
    if (!response.ok) {
        const text = await response.text();
        let detail = text.slice(0, 500);
        let providerCode = null;
        try {
            const body = JSON.parse(text);
            detail = String(body.error?.message ?? body.message ?? body.detail ?? detail).slice(0, 500);
            providerCode = typeof body.error?.code === 'string' ? body.error.code : null;
        } catch { /* use bounded text */ }
        const hint = response.status === 401 && unauthorizedHint ? ` ${englishText(unauthorizedHint)}` : '';
        const failure = new AssistantProviderError(`The AI provider returned HTTP ${response.status}${detail ? `: ${detail}` : '.'}${hint}`, 'providerHttpError'); // i18n-ignore: read by plainAssistantError, which shows it as a translated headline
        failure.status = response.status;
        // The provider's own name for what went wrong (OpenAI's `error.code`), for an adapter that explains some of them.
        failure.providerCode = providerCode;
        throw failure;
    }
    return response;
}

async function jsonBody(response) {
    try { return JSON.parse(await response.text()); } catch { throw new AssistantProviderError(messagePart('assistant.remote.invalidJson'), 'invalidProviderResponse'); }
}

async function responseJson(fetchImpl, url, options = {}, hints = {}) {
    return jsonBody(await responseOk(fetchImpl, url, options, hints));
}

// Google is retiring standard API keys for the Gemini API: unrestricted ones are already refused, and the
// refusal reads like an OAuth problem, which sends people looking in the wrong place. New keys made in
// Google AI Studio are the kind it accepts.
// A key: the message is added in English after the provider's answer and shown translated (assistantFailure.mjs).
const geminiUnauthorizedHint = 'assistant.remote.geminiOldKey';

const maximumOutputCharacters = 2_000_000;

function streamError(chunk) {
    const detail = chunk?.error?.message ?? (typeof chunk?.error === 'string' ? chunk.error : null);
    if (detail !== null && detail !== undefined) {
        throw new AssistantProviderError(messagePart('assistant.remote.providerError', { detail: String(detail).slice(0, 500) }), 'providerHttpError');
    }
}

// One generation request. A server that streams (server-sent events or newline-delimited JSON) is read
// as it arrives, reporting each piece of the model's reasoning and output through `onEvent` so the panel
// can show what is happening and the idle clock can see the model is alive; one that answers with a
// plain JSON body (a proxy that buffers, an older server) still works, reporting everything at the end.
// `fromChunk` and `fromWhole` read one provider's own shapes and return { output, thinking }.
// The model a reply says answered it: OpenAI-compatible chunks and Ollama's carry `model`, Gemini's `modelVersion`.
export const answeringModel = (body) => {
    const named = body?.model ?? body?.modelVersion ?? body?.message?.model ?? body?.response?.model;
    return typeof named === 'string' && named.length <= 200 ? named : '';
};

async function generateText(fetchImpl, url, options, { protocol, fromChunk, fromWhole, unauthorizedHint }, onEvent) {
    const response = await responseOk(fetchImpl, url, options, { unauthorizedHint });
    let output = '';
    if (!isStreamingResponse(response)) {
        const whole = await jsonBody(response);
        streamError(whole);
        const read = fromWhole(whole);
        const named = answeringModel(whole);
        if (named) onEvent?.({ type: 'model', id: named });
        if (read.thinking) onEvent?.({ type: 'thinking', text: read.thinking });
        if (read.output) onEvent?.({ type: 'output', text: read.output });
        if (read.usage) onEvent?.({ type: 'usage', usage: read.usage });
        return typeof read.output === 'string' && read.output !== '' ? read.output : undefined;
    }
    const events = protocol === 'sse' ? serverSentEvents : newlineDelimitedJson;
    // What the request used, as the stream last said it (some providers repeat running totals in every chunk): told once, at the end.
    let lastUsage = null;
    // The exact model that answered, as the provider names it in its reply (a request may name an alias, or a default).
    let lastModel = '';
    try {
        output = await readStream();
    } finally {
        if (lastModel) onEvent?.({ type: 'model', id: lastModel });
        if (lastUsage) onEvent?.({ type: 'usage', usage: lastUsage });
    }
    return output === '' ? undefined : output;

    async function readStream() {
    let text = '';
    for await (const chunk of events(streamLines(response, () => onEvent?.({ type: 'activity' })))) {
        streamError(chunk);
        const read = fromChunk(chunk);
        lastModel = answeringModel(chunk) || lastModel;
        if (read.usage) lastUsage = read.usage;
        if (read.thinking) onEvent?.({ type: 'thinking', text: read.thinking });
        if (read.output) {
            text += read.output;
            if (text.length > maximumOutputCharacters) {
                throw new AssistantProviderError(messagePart('assistant.remote.tooLarge'), 'responseTooLarge');
            }
            onEvent?.({ type: 'output', text: read.output });
        }
    }
    return text;
    }
}

const equationRules = `EQUATION RULES:\n- The latex field must be real LaTeX math notation, exactly what you would typeset in a document, never a function-call expression. Function-call syntax like Name(args) is not LaTeX and will be misparsed letter by letter.\n- Wrap every state and parameter symbol in \\mathrm{...}, for example \\mathrm{sourceTemperature}, never bare sourceTemperature. Without \\mathrm{}, a run of letters that is not exactly a declared symbol is read as single letters multiplied together (temperature as t times e times m times p and so on) or as an unknown symbol, which is the single most common cause of an equation being rejected.\n- Write multiplication as juxtaposition or \\cdot, e.g. "5 \\cdot \\mathrm{heatingPower}", never "Multiply(5, heatingPower)". Write subtraction as "\\mathrm{a} - \\mathrm{b}", never "Subtract(a, b)". Write powers as "\\mathrm{x}^{2}", never "Power(x, 2)". Write division as "\\frac{\\mathrm{a}}{\\mathrm{b}}", never "Divide(a, b)". Write square roots as "\\sqrt{\\mathrm{x}}", never "Sqrt(x)", and other roots as "\\sqrt[3]{\\mathrm{x}}" for Root.\n- Named functions use their literal lowercase LaTeX command applied like a function, e.g. "\\max(\\mathrm{a}, \\mathrm{b})", "\\min(\\mathrm{a}, \\mathrm{b}, \\mathrm{c})", "\\sin(\\mathrm{x})", "\\ln(\\mathrm{x})". \\ln and \\log are both the natural logarithm; for a logarithm to a base write the base as a subscript, "\\log_{10}(\\mathrm{x})". Never write these as "\\operatorname{Max}(...)" or a bare capitalized word like "Max(a, b)" -- both are rejected. Write Abs as "\\left|\\mathrm{x}\\right|", never "Abs(x)". Write Negate as a unary minus, "-\\mathrm{x}", never "Negate(x)".\n- For a piecewise value write a LaTeX cases environment with a final otherwise branch, e.g. "\\begin{cases} \\mathrm{rate} & \\mathrm{sourceStock} > 0 \\\\ 0 & \\text{otherwise} \\end{cases}". Conditions may use <, >, \\le, \\ge, =, \\ne, \\land, \\lor and \\lnot; comparisons are only allowed as conditions, never as values.\n- Only these are supported: + - \\cdot \\frac powers and roots, |x|, \\exp, \\ln, \\log and \\log_{b}, \\sin, \\cos, \\tan, \\sec, \\csc, \\cot, \\arcsin, \\arccos, \\arctan (and \\arctan(y, x) for the angle of the point (x, y)), \\sinh, \\cosh, \\tanh, \\operatorname{arsinh}, \\operatorname{arcosh}, \\operatorname{artanh}, \\operatorname{sgn}, \\operatorname{erf}, \\lfloor x\\rfloor, \\lceil x\\rceil, \\min and \\max of two or more, and cases with <, >, \\le, \\ge, =, \\ne, \\land, \\lor, \\lnot in its conditions. Never use complex numbers, derivatives, summations, or any other operator or function.\n- Every equation may use t, the simulation time in seconds, for schedules and time-varying inputs (e.g. \"\\begin{cases} \\mathrm{rate} & 3600 \\le t < 7200 \\\\ 0 & \\text{otherwise} \\end{cases}\"). Write it as a bare t, never \\mathrm{t}. Never use t to integrate a state yourself; the engine integrates states over time automatically. A bare e is Euler's number and \\pi is pi unless a symbol of that name is declared; write any symbol of one letter other than t inside \\mathrm{} too.\n- A local source-term equation (addSourceTerm) may only reference that same node's own declared state symbols, used exactly as declared, and the parameters declared in that addSourceTerm's own parameters list. Give a coefficient someone may want to tune or fit (a rate, a gain, a capacity) a named parameter there rather than writing it as a bare number.\n- One value used by several equations is a shared parameter: addSharedParameter, then give each equation a parameter of its own (in addParameter or in addSourceTerm's parameters) with sharedParameterRef naming it; the equation reads its own parameter's symbol. To change a shared value, updateParameter the shared parameter itself, never a parameter linked to it (one with sharedParameterId).\n- A relationship equation (setEdgeEquation) may only reference: for each state on the edge's source node, "source" followed by that state's symbol capitalized (a state with symbol "temperature" becomes "sourceTemperature"); for each state on the edge's target node, "target" followed by that state's symbol capitalized ("targetTemperature"); and any parameter already added to that edge with addParameter, using exactly the symbol declared there.\n- Declare every state and every edge parameter an equation will use before the operation that writes the equation, and use no symbol that was not declared this way.`;

// Rates and Updates (docs/projectSchema.md): when a state is a value set each step, and how to make one.
const ratesAndUpdatesRules = `RATES AND UPDATES:\n- Every state is a Rate or an Update. What reaches a Rate (its source terms and relationships) is its rate of change, which the engine integrates: dx/dt = .... What reaches an Update is its new value, worked out after each step: x = .... Use a Rate for anything that accumulates (a temperature, a charge, a level, a position). Use an Update only for a value set each step: a counter (n = n + 1), a value kept from the previous step, a quantity computed from other states (a total, an average, a power from a voltage and a current), or a discrete-time model.\n- To make an Update: addState with "stateKind": "update", then addSourceTerm with "setsValue": true whose equation is the new value; it may read its own state, which is then its value from the step before (e.g. "\\mathrm{n} + 1"). A relationship whose setEdgeEquation output is an Update sets that value.\n- Never add a rate to an Update or set the value of a Rate. To change which a state is, use updateState with stateKind, and change what reaches it to match.\n- An Update that reads another Update reads it as it was a step before, unless the node settles: updateNode with "updates": "settle" works the node's Updates out in order within the step, so a chain of them agrees at once ("updatesLimit" caps the sweeps of a ring of them); "oncePerStep" reads them a step back.`;

// Write it in C++ (docs/proposals/oneCompilerEveryPlatform.md, stage 5): a request started there carries MODEL CONTEXT.writeInCpp, the one
// program's Python source and the C++ version being written beside it, and is answered with one setProgram. Nothing else ever sends
// a program's source.
const writeInCppRules = `WRITE IT IN C++:\n- Only when MODEL CONTEXT has writeInCpp: the user is writing the C++ version of that one Python program (writeInCpp.python) and asks you to write its body. Answer with a proposal of exactly one setProgram operation, { "kind": "setProgram", "programRef": writeInCpp.programRef, "language": "cpp", "source": the whole C++ program }, and no other operation.\n- Start from writeInCpp.cpp, the C++ draft: keep every line outside the method bodies exactly as it is (the includes, the class, every k::Input, k::Parameter, k::Constant, k::Output, k::Memory and k::Clock declaration, and createProgram()), and replace each method body, which gives zeros, with C++20 that computes what the Python method above it computes, the same operations in the same order so the numbers agree to the bit.\n- The C++ SDK (namespace k = konjugate::sdk::v2): an input, parameter, constant or memory value is read as x[member]; a node program sets each output as y[member] = value; a relationship program returns its one output; advance() changes memory only as m[member] = value and draws from a Random as m[member].normal() or m[member].uniform(); step.size and step.first are the Python step.size and step.first; throw k::OutOfDomain("why") where Python raises OutOfDomain. Use std::min, std::max, std::clamp, std::exp, std::log, std::sqrt, std::pow and the like from <algorithm> and <cmath>.\n- Never send setProgram without writeInCpp, and never change the model in the same proposal.`;

// The prompt in two parts (docs/aiProviderArchitecture.md, "What a request costs"). The instructions are the same for every
// request (the task, the equation rules and, unless the provider enforces it, the operation schema), so each adapter sends them
// first, as the provider's system instructions where it has them: a repeated prefix is what providers cache, and are charged
// less for. What changes (the model context, the request and any correction) comes last, after the conversation's turns.
// `includeSchema: false` where the provider is given the schema to enforce (structured outputs), which shows it to the model
// itself; sending it in the text as well would only cost tokens.
export function assistantInstructions(operationSchema, { includeSchema = true } = {}) {
    const schema = includeSchema ? `\n\nOPERATION SCHEMA:\n${JSON.stringify(operationSchema)}` : '\n\nThe response must match the JSON schema this request enforces.';
    return `You are the Konjugate modelling assistant. Create a Konjugate model-operation proposal for the user's request. Return only JSON matching the supplied schema: either a { "responseKind": "proposal", ... } object, or, if the request is ambiguous (could reasonably apply to more than one entity) or missing information needed to act (e.g. a value), a { "responseKind": "clarification", "question": "...", "suggestions": ["...", ...] } object instead of guessing. suggestions is optional and capped at 5 short options. Prefer a clarification over inventing a plausible-sounding assumption whenever there's a genuine choice to make; state engineering assumptions explicitly when you do proceed with a proposal instead. Use existing numeric entity IDs exactly. Use lower camel case for temporary refs and symbols. Do not invent existing entities. MODEL CONTEXT gives each relationship's equation, the state it writes (outputStateId) and its parameters, each node's source terms, and any shared parameters, with their ids and values: change a value with updateParameter on that parameter's id, and rewrite an equation with setEdgeEquation using only the symbols it may reference. A state with kind "update" is an Update: what reaches it is its new value each step, not a rate of change; a state without kind is a Rate. A node holding Updates says how they are worked out (updates: "oncePerStep" or "settle"). A relationship with equations (in place of one equation) sets several states, one equation each: never give it setEdgeEquation.\n\n${equationRules}\n\n${ratesAndUpdatesRules}\n\n${writeInCppRules}${schema}`; // i18n-ignore: told to the model, which reads English
}

export function requestPrompt(context, request, repair) {
    const correction = repair ? `\n\nCORRECTION REQUIRED:\nYour previous proposal was rejected: ${repair.error}\nPrevious rejected proposal:\n${JSON.stringify(repair.proposal)}\nReturn a complete corrected proposal, not a patch or explanation.` : '';
    return `MODEL CONTEXT:\n${JSON.stringify(context)}\n\nUSER REQUEST:\n${request}${correction}`; // i18n-ignore: told to the model, which reads English
}

// Regenerate (docs/aiProviderArchitecture.md, "Another answer"): the person wants a different proposal for the same request, so
// the proposals they did not take and what they want different go with it, for the model to propose something else rather
// than a near copy. Appended to the request; bounded by the caller.
export function alternativesPrompt({ earlier = [], note = '' } = {}) {
    const said = String(note ?? '').trim();
    const shown = earlier.map((proposal) => ({ summary: proposal?.summary ?? '', assumptions: proposal?.assumptions ?? [], operations: proposal?.operations ?? [] }));
    return `\n\nANOTHER ANSWER WANTED: the person asked for a different proposal for this same request. ${shown.length === 1 ? 'An earlier proposal they did not take' : 'Earlier proposals they did not take'}:\n${JSON.stringify(shown)}\n${said ? `What should be different: ${said}\n` : ''}Propose a different approach that still does what the request asks${said ? ' and does what they said' : ''}; do not repeat an earlier proposal.`; // i18n-ignore: told to the model, which reads English
}

// Both parts as one text, for a provider that takes a single prompt.
export function proposalPrompt(operationSchema, context, request, repair) {
    return `${assistantInstructions(operationSchema)}\n\n${requestPrompt(context, request, repair)}`;
}

// Prior turns are a compact { request, outcome } summary the renderer builds (never the raw
// proposal JSON, to keep the payload bounded) -- see assistantTurnHistory in renderer.mjs. Two
// shapes: real alternating messages for chat-completions APIs that support them, and a single
// prepended text block for the providers below that only ever send one blob.
function historyMessages(history) {
    return (history ?? []).flatMap((turn) => [
        { role: 'user', content: turn.request },
        { role: 'assistant', content: turn.outcome }
    ]);
}

export function historyText(history) {
    if (!history?.length) return '';
    const lines = history.map((turn) => `User: ${turn.request}\nAssistant: ${turn.outcome}`).join('\n');
    return `CONVERSATION SO FAR:\n${lines}\n\n`; // i18n-ignore: told to the model, which reads English
}

// Small models often quote an entity id ("stateRef": "2"). A temporary ref must start with a letter, so a string of digits
// can only mean the numeric id; reading it as one cannot select a different entity.
const referenceFields = new Set(['stateRef', 'nodeRef', 'edgeRef', 'entityRef', 'parameterRef', 'outputStateRef', 'sourceNodeRef', 'targetNodeRef']);
function numericReferences(proposal) {
    if (!Array.isArray(proposal?.operations)) return proposal;
    for (const operation of proposal.operations) {
        if (!operation || typeof operation !== 'object') continue;
        for (const field of referenceFields) {
            if (typeof operation[field] === 'string' && /^[1-9]\d{0,15}$/.test(operation[field])) operation[field] = Number(operation[field]);
        }
    }
    return proposal;
}

// For adapters elsewhere (the vendor tools) that read a proposal the same way.
export const parseProposalText = (text) => parseProposal(text);

function parseProposal(text) {
    if (typeof text !== 'string') throw new AssistantProviderError(messagePart('assistant.remote.noText'), 'emptyProviderOutput');
    const normalized = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { return numericReferences(JSON.parse(normalized)); } catch { throw new AssistantProviderError(messagePart('assistant.remote.malformedJson'), 'invalidProposalJson'); }
}

function requireCredential(credential, providerName) {
    if (!credential) throw new AssistantProviderError(messagePart('assistant.remote.keyRequired', { provider: providerName }), 'credentialRequired');
}

// `headers`: sent with every request besides the key. `modelsPath`: where the models this key can use are listed.
// `extra`: what else the provider offers (signing in, choosing a model after it).
// `streamUsage`: the API takes stream_options.include_usage, so a stream ends with what it used (OpenAI); others report it unasked
// (OpenRouter) or not at all, and are not sent an option they may refuse.
function openAICompatibleProvider({ id, name, endpoint, schemaResponse = false, headers = {}, modelsPath = '/v1/models', extra = {}, streamUsage = false }) {
    return {
        id, name, defaultEndpoint: endpoint, defaultTimeoutSeconds: 60, credentialRequired: true, locality: 'online', ...extra,
        async listModels({ configuration, credential, signal, fetchImpl }) {
            requireCredential(credential, name);
            const result = await responseJson(fetchImpl, `${baseUrl({ ...configuration, provider: id, endpoint: configuration.endpoint || endpoint })}${modelsPath}`, {
                headers: { ...headers, Authorization: `Bearer ${credential}` }, signal
            });
            return (result.data ?? []).map((model) => ({ id: model.id, name: typeof model.name === 'string' && model.name ? model.name : model.id }));
        },
        async testConnection(input) {
            const models = await this.listModels(input);
            return { connected: true, provider: id, modelCount: models.length };
        },
        async generateProposal({ configuration, credential, context, request, history, repair, signal, fetchImpl, operationSchema, onEvent }) {
            requireCredential(credential, name);
            if (!configuration.model) throw new AssistantProviderError(messagePart('assistant.remote.selectModel'), 'modelRequired');
            const url = `${baseUrl({ ...configuration, provider: id, endpoint: configuration.endpoint || endpoint })}/v1/chat/completions`;
            // The instructions first (cacheable), the schema in them only when the response format is not the schema itself.
            const attempt = (responseFormat) => generateText(fetchImpl, url, {
                method: 'POST', signal,
                headers: { ...headers, Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: configuration.model,
                    messages: [
                        { role: 'system', content: assistantInstructions(operationSchema, { includeSchema: responseFormat.type !== 'json_schema' }) },
                        ...historyMessages(history),
                        { role: 'user', content: requestPrompt(context, request, repair) }
                    ],
                    response_format: responseFormat,
                    stream: true,
                    ...(streamUsage ? { stream_options: { include_usage: true } } : {})
                })
            }, {
                protocol: 'sse',
                // Reasoning models name the reasoning field differently depending on who serves them.
                fromChunk: (chunk) => {
                    const delta = chunk.choices?.[0]?.delta ?? {};
                    return { output: delta.content ?? '', thinking: delta.reasoning_content ?? delta.reasoning ?? '', usage: usageFrom.chatCompletions(chunk.usage) };
                },
                fromWhole: (body) => {
                    const message = body.choices?.[0]?.message ?? {};
                    return { output: message.content, thinking: message.reasoning_content ?? message.reasoning ?? '', usage: usageFrom.chatCompletions(body.usage) };
                }
            }, onEvent);
            const schemaFormat = { type: 'json_schema', json_schema: { name: 'konjugate_proposal', strict: false, schema: operationSchema } };
            let text;
            try {
                text = await attempt(schemaResponse ? schemaFormat : { type: 'json_object' });
            } catch (error) {
                // OpenAI's schema mode has rules of its own about the schema (its documentation says the root must
                // be an object and not anyOf, while this proposal schema is a oneOf of two shapes). If the schema is
                // what it refused, ask again in plain JSON mode, which every provider here supports: the host
                // validates the proposal against the full schema either way.
                if (!schemaResponse || error.status !== 400 || !/response_format|json_schema|schema/i.test(error.message)) throw error;
                text = await attempt({ type: 'json_object' });
            }
            return parseProposal(text);
        }
    };
}

function ollamaProvider() {
    return {
        id: 'ollama', name: 'Ollama', defaultEndpoint: defaults.ollama, defaultTimeoutSeconds: 180,
        credentialRequired: false, locality: 'local', reasoningSetting: true,
        async listModels({ configuration, signal, fetchImpl }) {
            const result = await responseJson(fetchImpl, `${baseUrl({ ...configuration, provider: 'ollama' })}/api/tags`, { signal });
            return (result.models ?? []).map((model) => ({ id: model.model ?? model.name, name: model.name ?? model.model }));
        },
        async testConnection(input) {
            const models = await this.listModels(input);
            return { connected: true, provider: 'ollama', modelCount: models.length };
        },
        async generateProposal({ configuration, context, request, history, repair, signal, fetchImpl, operationSchema, onEvent, vary = false }) {
            if (!configuration.model) throw new AssistantProviderError(messagePart('assistant.remote.selectOllamaModel'), 'modelRequired');
            // `constrained`: the response's format given to Ollama as the schema itself (structured outputs), which shows it to the
            // model, so the instructions leave it out, about 1,500 tokens of an 8,192-token window. An Ollama or model that cannot
            // take the schema is asked again the older way: any JSON, with the schema in the instructions.
            const ask = (constrained) => generateText(fetchImpl, `${baseUrl({ ...configuration, provider: 'ollama' })}/api/chat`, {
                method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: configuration.model, stream: true,
                    format: constrained ? claudeOutputSchema(operationSchema) : 'json',
                    // Only when set: models that cannot think reject `think`, and the default is the model's own.
                    ...(typeof configuration.think === 'boolean' ? { think: configuration.think } : {}),
                    // Edits should repeat for the same request, and Ollama's default window (4096 tokens) is barely larger than this prompt. A proposal is a few hundred tokens, so the cap only ever stops a model that has started to loop.
                    // `vary` (another answer to the same request) lifts the temperature for that request, or the same answer comes back.
                    options: { temperature: vary ? 0.8 : 0, num_ctx: 8192, num_predict: 4096 },
                    // The instructions first: Ollama keeps a loaded model's work on an unchanged prompt start, so requests start sooner.
                    messages: [
                        { role: 'system', content: assistantInstructions(operationSchema, { includeSchema: !constrained }) },
                        { role: 'user', content: historyText(history) + requestPrompt(context, request, repair) }
                    ]
                })
            }, {
                protocol: 'ndjson',
                fromChunk: (chunk) => ({ output: chunk.message?.content ?? '', thinking: chunk.message?.thinking ?? '', usage: chunk.done ? usageFrom.ollama(chunk) : null }),
                fromWhole: (body) => ({ output: body.message?.content, thinking: body.message?.thinking ?? '', usage: usageFrom.ollama(body) })
            }, onEvent);
            let text;
            try {
                text = await ask(true);
            } catch (error) {
                const refusedFormat = error.code === 'providerHttpError' && (error.status === 400 || error.status === 500) && /format|schema|grammar|json/i.test(error.message);
                if (!refusedFormat) throw error;
                text = await ask(false);
            }
            return parseProposal(text);
        }
    };
}

function geminiProvider() {
    return {
        id: 'gemini', name: 'Google Gemini', defaultEndpoint: defaults.gemini, defaultTimeoutSeconds: 60,
        credentialRequired: true, locality: 'online',
        // Keys made in Google AI Studio are free and have a free tier, the shortest way to a working Gemini configuration.
        keyPage: 'https://aistudio.google.com/apikey', get keyPageLabel() { return t('settings.assistant.keyPageFree', { site: 'Google AI Studio' }); },
        async listModels({ configuration, credential, signal, fetchImpl }) {
            requireCredential(credential, 'Google Gemini');
            const result = await responseJson(fetchImpl, `${baseUrl({ ...configuration, provider: 'gemini' })}/v1beta/models`, {
                headers: { 'x-goog-api-key': credential }, signal
            }, { unauthorizedHint: geminiUnauthorizedHint });
            return (result.models ?? []).filter((model) => model.supportedGenerationMethods?.includes('generateContent'))
                .map((model) => ({ id: model.name.replace(/^models\//, ''), name: model.displayName ?? model.name }));
        },
        async testConnection(input) {
            const models = await this.listModels(input);
            return { connected: true, provider: 'gemini', modelCount: models.length };
        },
        async generateProposal({ configuration, credential, context, request, history, repair, signal, fetchImpl, operationSchema, onEvent }) {
            requireCredential(credential, 'Google Gemini');
            if (!configuration.model) throw new AssistantProviderError(messagePart('assistant.remote.selectGeminiModel'), 'modelRequired');
            const model = encodeURIComponent(configuration.model.replace(/^models\//, ''));
            // Gemini marks reasoning summaries with `thought: true` on a part, when the model sends any.
            const fromParts = (body) => {
                const parts = body.candidates?.[0]?.content?.parts ?? [];
                const textOf = (selected) => selected.map((part) => part.text ?? '').join('');
                return { output: textOf(parts.filter((part) => !part.thought)), thinking: textOf(parts.filter((part) => part.thought)), usage: usageFrom.gemini(body.usageMetadata) };
            };
            const text = await generateText(fetchImpl, `${baseUrl({ ...configuration, provider: 'gemini' })}/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
                method: 'POST', signal, headers: { 'x-goog-api-key': credential, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: assistantInstructions(operationSchema) }] },
                    contents: [{ role: 'user', parts: [{ text: historyText(history) + requestPrompt(context, request, repair) }] }],
                    generationConfig: { responseMimeType: 'application/json' }
                })
            }, { protocol: 'sse', fromChunk: fromParts, fromWhole: fromParts, unauthorizedHint: geminiUnauthorizedHint }, onEvent);
            return parseProposal(text);
        }
    };
}

// The numbers in a model id, for telling a newer version of a family from an older one ("…-4.5" before "…-5").
const versionOf = (id) => (id.match(/\d+/g) ?? []).map(Number);
const newerFirst = (a, b) => {
    const [left, right] = [versionOf(a.id), versionOf(b.id)];
    for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        const difference = (right[index] ?? -1) - (left[index] ?? -1);
        if (difference) return difference;
    }
    return 0;
};

// What a sign-in starts with when the person has not chosen: the newest of the first family the account offers. These are
// strong at the assistant's job and priced for everyday use; the largest models (Claude Opus, for one) cost several times
// more per request on an account that pays per use, so they are a choice the person makes, not the default. Variants
// (":free", ":thinking") are left out: their limits and behaviour differ from the model's own.
export const openRouterPreferredFamilies = Object.freeze([
    /^anthropic\/claude-sonnet-[\d.]+$/,
    /^openai\/gpt-[\d.]+$/,
    /^google\/gemini-[\d.]+-pro$/
]);

export function suggestedModel(models, families = openRouterPreferredFamilies) {
    const plain = models.filter((model) => typeof model?.id === 'string' && !model.id.includes(':'));
    for (const family of families) {
        const matches = plain.filter((model) => family.test(model.id)).sort(newerFirst);
        if (matches.length) return matches[0].id;
    }
    return plain[0]?.id ?? models[0]?.id ?? '';
}

// OpenRouter: one account for models from every major vendor, signed in to with OAuth and PKCE
// (https://openrouter.ai/docs/guides/overview/auth/oauth). The sign-in hands back an ordinary key that belongs to the
// person's own account, which they can see, limit and revoke on OpenRouter, so it is kept like any other key. The
// attribution headers name Konjugate on the person's OpenRouter activity page; they change nothing about a request.
const openRouterSite = 'https://openrouter.ai';
function openRouterProvider() {
    return openAICompatibleProvider({
        id: 'openRouter', name: 'OpenRouter', endpoint: defaults.openRouter,
        headers: { 'HTTP-Referer': 'https://github.com/zenineasa/Konjugate', 'X-OpenRouter-Title': 'Konjugate' },
        // The models this key may use, after the account's own guardrails and privacy settings.
        modelsPath: '/v1/models/user',
        extra: {
            signInDescription: 'One account for Claude, GPT, Gemini and many more. Pay only for what you use.', // i18n-ignore: a fallback; the window shows settings.signIn.description.<id>
            keyPage: `${openRouterSite}/settings/keys`,
            suggestModel: (models) => suggestedModel(models),
            async signIn({ openExternal, signal, fetchImpl }) {
                const { code, verifier } = await loopbackAuthorization({
                    host: 'localhost', requireState: false, openExternal, signal,
                    authorizationUrl: (redirectUri, { challenge, state }) => `${openRouterSite}/auth?${new URLSearchParams({
                        callback_url: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state, key_label: 'Konjugate'
                    })}`
                });
                const result = await responseJson(fetchImpl, `${openRouterSite}/api/v1/auth/keys`, {
                    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' })
                });
                if (typeof result?.key !== 'string' || !result.key.trim()) throw new AssistantProviderError(messagePart('assistant.remote.openRouterNoKey'), 'invalidProviderResponse');
                return { credential: result.key.trim() };
            }
        }
    });
}

// What Claude's structured outputs accept of the operation schema: a copy with `oneOf` as `anyOf` (the two shapes are told
// apart by `responseKind`, so either reads the same), and without the keywords structured outputs do not take (string
// and number limits, patterns, array sizes) or that describe the document rather than the value. Only the request is
// constrained by the copy: the host still validates the proposal against the full schema.
const unsupportedOutputKeywords = new Set(['$schema', '$id', '$comment', 'title', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minItems', 'maxItems', 'uniqueItems']);
export function claudeOutputSchema(schema) {
    if (Array.isArray(schema)) return schema.map(claudeOutputSchema);
    if (!schema || typeof schema !== 'object') return schema;
    // A tuple (`prefixItems`, draft 2020-12) becomes an array of its item types: Claude Code's schema check refuses
    // `prefixItems`, and structured outputs take no array sizes anyway. Its length is still checked by the full schema.
    if (Array.isArray(schema.prefixItems)) {
        const { prefixItems, items, ...rest } = schema;
        const kinds = [...new Map(prefixItems.map((item) => [JSON.stringify(item), item])).values()];
        return claudeOutputSchema({ ...rest, items: kinds.length === 1 ? kinds[0] : { anyOf: kinds } });
    }
    return Object.fromEntries(Object.entries(schema)
        .filter(([key]) => !unsupportedOutputKeywords.has(key))
        .map(([key, value]) => [key === 'oneOf' ? 'anyOf' : key, key === 'properties' || key === '$defs'
            ? Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, claudeOutputSchema(entry)]))
            : claudeOutputSchema(value)]));
}

// The SDK's failures as the adapters' own: a cancel stays an AbortError (which the main process tells from a timeout), an
// HTTP refusal keeps its status, and a connection that never opened says so.
function fromAnthropicError(error) {
    if (error instanceof Anthropic.APIUserAbortError || error?.name === 'AbortError') return new DOMException('The request was cancelled.', 'AbortError'); // i18n-ignore: a cancellation, which is never shown as an error
    if (error instanceof Anthropic.APIConnectionError) return new AssistantProviderError(messagePart('assistant.remote.connectionFailed', { reason: error.message }), 'connectionFailed');
    if (error instanceof Anthropic.APIError && error.status) {
        const detail = String(error.error?.error?.message ?? error.message ?? '').slice(0, 500);
        const failure = new AssistantProviderError(`The AI provider returned HTTP ${error.status}${detail ? `: ${detail}` : '.'}`, 'providerHttpError'); // i18n-ignore: read by plainAssistantError, which shows it as a translated headline
        failure.status = error.status;
        return failure;
    }
    return error;
}

// Anthropic (Claude) with an API key from the Claude Console, through Anthropic's own SDK, given this module's fetch so
// requests are made the same way as every other provider's. Proposals are asked for with structured outputs and the
// reduced schema above; a model or schema the API will not constrain (HTTP 400 naming the format) is asked again without
// it, as OpenAI's schema mode is. No `thinking` setting is sent: each model's own default is used, since models differ in
// which settings they accept, so the panel shows no reasoning (current models think without showing it by default).
function anthropicProvider() {
    const client = ({ configuration, credential, fetchImpl }) => new Anthropic({
        apiKey: credential, baseURL: baseUrl({ ...configuration, provider: 'anthropic' }), fetch: fetchImpl
    });
    return {
        id: 'anthropic', name: 'Anthropic (Claude)', defaultEndpoint: defaults.anthropic, defaultTimeoutSeconds: 120,
        credentialRequired: true, locality: 'online', keyPage: 'https://platform.claude.com/settings/keys',
        async listModels({ configuration, credential, signal, fetchImpl }) {
            requireCredential(credential, 'Anthropic');
            const models = [];
            try {
                for await (const model of client({ configuration, credential, fetchImpl }).models.list({}, { signal })) {
                    models.push({ id: model.id, name: model.display_name || model.id });
                }
            } catch (error) { throw fromAnthropicError(error); }
            return models;
        },
        async testConnection(input) {
            const models = await this.listModels(input);
            return { connected: true, provider: 'anthropic', modelCount: models.length };
        },
        async generateProposal({ configuration, credential, context, request, history, repair, signal, fetchImpl, operationSchema, onEvent }) {
            requireCredential(credential, 'Anthropic');
            if (!configuration.model) throw new AssistantProviderError(messagePart('assistant.remote.selectClaudeModel'), 'modelRequired');
            const anthropic = client({ configuration, credential, fetchImpl });
            const attempt = async (constrained) => {
                const stream = anthropic.messages.stream({
                    model: configuration.model,
                    // A proposal is a few hundred tokens; the room is for the model's own thinking, which is billed as used.
                    max_tokens: 32000,
                    // The instructions as a cached block (repeated requests read it at a fraction of the price), without the schema
                    // when the output format enforces it.
                    system: [{ type: 'text', text: assistantInstructions(operationSchema, { includeSchema: !constrained }), cache_control: { type: 'ephemeral' } }],
                    messages: [...historyMessages(history), { role: 'user', content: requestPrompt(context, request, repair) }],
                    ...(constrained ? { output_config: { format: { type: 'json_schema', schema: claudeOutputSchema(operationSchema) } } } : {})
                }, { signal });
                let output = '';
                for await (const event of stream) {
                    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
                        output += event.delta.text;
                        if (output.length > maximumOutputCharacters) throw new AssistantProviderError(messagePart('assistant.remote.tooLarge'), 'responseTooLarge');
                        onEvent?.({ type: 'output', text: event.delta.text });
                    } else if (event.type === 'content_block_delta' && event.delta.type === 'thinking_delta' && event.delta.thinking) {
                        onEvent?.({ type: 'thinking', text: event.delta.thinking });
                    } else {
                        // Any other event (a ping, a block starting) still shows the request is alive.
                        onEvent?.({ type: 'activity' });
                    }
                }
                const message = await stream.finalMessage();
                if (answeringModel(message)) onEvent?.({ type: 'model', id: answeringModel(message) });
                const used = usageFrom.anthropic(message.usage);
                if (used) onEvent?.({ type: 'usage', usage: used });
                if (message.stop_reason === 'refusal') {
                    throw new AssistantProviderError(messagePart('assistant.remote.claudeDeclined'), 'providerRefused');
                }
                return output === '' ? undefined : output;
            };
            let text;
            try {
                try {
                    text = await attempt(true);
                } catch (error) {
                    const failure = fromAnthropicError(error);
                    if (failure.status !== 400 || !/output_config|output_format|json_schema|schema|structured/i.test(failure.message)) throw failure;
                    text = await attempt(false);
                }
            } catch (error) { throw fromAnthropicError(error); }
            return parseProposal(text);
        }
    };
}

// ChatGPT plan usage (https://developers.openai.com/siwc/token-sharing-open-source): a person signs in with their ChatGPT
// account and Konjugate's requests are paid for by their Plus or Pro plan, within its limits, instead of by an API key.
// OpenAI documents it for open-source apps that run on the person's own computer, which Konjugate is; it is a preview.
// The first sign-in registers Konjugate with the account (client_id=dynamic_agent_client, a stable host id for this
// installation and the app's name), and the callback names the client OpenAI issued, which every later request uses.
// The credential is that client, the account and the tokens, kept together as one JSON string in the configuration's
// encrypted credential: an access token for an hour, and a refresh token for thirty days that is replaced by each refresh.
const chatGptAuth = 'https://auth.openai.com';
const chatGptResource = 'https://api.openai.com/v1';
const chatGptScopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const chatGptPlanScope = 'chatgpt.tokens.use.direct';
const chatGptUsagePage = 'https://chatgpt.com/settings/usage';

const decodeJwtPayload = (token) => {
    try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
};

function readChatGptCredential(credential) {
    let record = null;
    try { record = JSON.parse(credential); } catch { /* not a sign-in */ }
    if (record?.kind !== 'chatGptSignIn' || typeof record.accessToken !== 'string' || typeof record.clientId !== 'string') {
        throw new AssistantProviderError(messagePart('assistant.remote.chatGptNoSignIn'), 'credentialRequired');
    }
    return record;
}

// What OpenAI's own error codes mean for the person, and what to do. Anything else is reported as it came.
function chatGptFailure(error) {
    const plain = (message, code) => Object.assign(new AssistantProviderError(message, code), { status: error.status, providerCode: error.providerCode });
    switch (error.providerCode) {
        case 'subscription_sharing_usage_limit_exceeded':
            return plain(messagePart('assistant.remote.chatGptLimitReached', { page: chatGptUsagePage }), 'planLimitReached');
        case 'subscription_sharing_user_not_eligible':
            return plain(messagePart('assistant.remote.chatGptNotEligible'), 'planNotEligible');
        case 'subscription_sharing_usage_unavailable':
        case 'subscription_sharing_user_unavailable':
            return plain(messagePart('assistant.remote.chatGptCannotCheck'), 'planTemporarilyUnavailable');
        case 'subscription_sharing_invalid_user':
            return plain(messagePart('assistant.remote.chatGptSignInNoLonger'), 'signInExpired');
        case 'subscription_sharing_unsupported_capability':
            return plain(error.message ? messagePart('assistant.remote.chatGptUnsupportedSaid', { reason: error.message }) : messagePart('assistant.remote.chatGptUnsupported'), 'unsupportedCapability');
        default:
            if (error.status === 401) return plain(messagePart('assistant.remote.chatGptSignInNotAccepted'), 'signInExpired');
            if (error.status === 503) return plain(messagePart('assistant.remote.chatGptPlanUnavailable'), 'planTemporarilyUnavailable');
            return error;
    }
}

const terminalRefreshErrors = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

function chatGptProvider() {
    // One refresh at a time per refresh token: OpenAI replaces the refresh token on each use, so two at once would race.
    const refreshing = new Map();

    async function tokenRequest(fetchImpl, fields, signal) {
        let response;
        try {
            response = await fetchImpl(`${chatGptAuth}/api/accounts/oauth/token`, {
                method: 'POST', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(fields).toString()
            });
        } catch (error) {
            if (error.name === 'AbortError') throw error;
            throw new AssistantProviderError(messagePart('assistant.remote.chatGptConnection', { reason: error.message }), 'connectionFailed');
        }
        const text = await response.text();
        let body = null;
        try { body = JSON.parse(text); } catch { /* reported below */ }
        if (!response.ok) {
            const code = typeof body?.error === 'string' ? body.error : body?.error?.code ?? null;
            // OpenAI's own reason, which says more than the code (an expired code, a redirect that differs, a verifier that does not match).
            const reason = String(body?.error_description ?? body?.error?.message ?? (body ? '' : text) ?? '').trim().slice(0, 300);
            // An exchange refused as invalid_grant is, in others' experience and with no reason given, most often an account that
            // cannot share its plan with apps (Free, Go, or a work workspace), so the person is told that first.
            const advice = code === 'invalid_grant' && fields.grant_type === 'authorization_code' ? 'plan' : 'again';
            const failure = new AssistantProviderError(messagePart('assistant.chatgpt.refused', {
                status: `${response.status}${code ? `, ${code}` : ''}`, reason: reason ? `: ${reason}` : '.', advice: messagePart(`assistant.chatgpt.advice.${advice}`)
            }), 'signInFailed');
            failure.status = response.status;
            failure.providerCode = code;
            // What OpenAI answered, for the log: an error response carries no token.
            failure.responseBody = text.slice(0, 500);
            throw failure;
        }
        if (!body || typeof body.access_token !== 'string') throw new AssistantProviderError(messagePart('assistant.remote.chatGptSignInResponse'), 'invalidProviderResponse');
        return body;
    }

    // The credential with an access token good for at least another minute, refreshing (and saving through `onCredential`) if not.
    async function current({ credential, onCredential, signal, fetchImpl }) {
        const record = readChatGptCredential(credential);
        if (record.expiresAt - Date.now() > 60_000) return record;
        if (!record.refreshToken) throw new AssistantProviderError(messagePart('assistant.remote.chatGptSignInEnded'), 'signInExpired');
        let pending = refreshing.get(record.refreshToken);
        if (!pending) {
            pending = (async () => {
                try {
                    const body = await tokenRequest(fetchImpl, {
                        grant_type: 'refresh_token', client_id: record.clientId, refresh_token: record.refreshToken, resource: chatGptResource
                    }, signal);
                    const renewed = {
                        ...record, accessToken: body.access_token, refreshToken: body.refresh_token ?? record.refreshToken,
                        expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000, scope: body.scope ?? record.scope
                    };
                    await onCredential?.(JSON.stringify(renewed));
                    return renewed;
                } catch (error) {
                    if (terminalRefreshErrors.has(error.providerCode)) {
                        throw new AssistantProviderError(messagePart('assistant.remote.chatGptSignInEnded'), 'signInExpired');
                    }
                    throw error;
                } finally {
                    refreshing.delete(record.refreshToken);
                }
            })();
            refreshing.set(record.refreshToken, pending);
        }
        return pending;
    }

    const apiBase = (configuration) => baseUrl({ ...configuration, provider: 'chatGpt', endpoint: configuration.endpoint || defaults.openAi });

    return {
        id: 'chatGpt', name: 'ChatGPT', defaultEndpoint: defaults.openAi, defaultTimeoutSeconds: 120, credentialRequired: true, locality: 'online',
        signInOnly: true,
        signInDescription: 'Use your ChatGPT Plus or Pro plan, within its limits. No API key.', // i18n-ignore: a fallback; the window shows settings.signIn.description.<id>
        // The models the plan offers, in OpenAI's own order: its first is the one a sign-in starts with.
        suggestModel: (models) => models[0]?.id ?? '',
        async signIn({ openExternal, signal, fetchImpl, hostId, previous, registeredClientId = null, onClientIssued }) {
            if (typeof hostId !== 'string' || !hostId) throw new Error('Signing in to ChatGPT needs this installation\'s host id.'); // i18n-ignore: a fault in how the app calls this, not for a person
            // Signing in again to an account Konjugate is registered with uses the client OpenAI issued for it, and skips the account choice.
            let earlier = null;
            try { earlier = previous ? readChatGptCredential(previous) : null; } catch { /* a first sign-in */ }
            // A client OpenAI issued on an earlier attempt from this computer is used again, even if that attempt did not finish:
            // OpenAI's documentation says to retain it and start a fresh authorization with it, not to register again.
            if (!earlier && registeredClientId) earlier = { clientId: registeredClientId, idToken: null };
            const nonce = randomBytes(16).toString('base64url');
            const { code, verifier, redirectUri, params } = await loopbackAuthorization({
                host: '127.0.0.1', path: '/auth/callback', preferredPort: 1455, openExternal, signal,
                authorizationUrl: (redirect, { challenge, state }) => `${chatGptAuth}/api/accounts/authorize?${new URLSearchParams({
                    client_id: earlier?.clientId ?? 'dynamic_agent_client', ext_agent_host_id: hostId,
                    ...(earlier ? (earlier.idToken ? { id_token_hint: earlier.idToken } : {}) : { agent_name_hint: 'Konjugate' }),
                    response_type: 'code', redirect_uri: redirect, scope: chatGptScopes, resource: chatGptResource,
                    state, nonce, code_challenge: challenge, code_challenge_method: 'S256'
                })}`
            });
            const clientId = earlier?.clientId ?? params.client_id;
            if (!clientId) throw new AssistantProviderError(messagePart('assistant.remote.chatGptNotRegistered'), 'signInFailed');
            if (earlier && params.client_id && params.client_id !== earlier.clientId) throw new AssistantProviderError(messagePart('assistant.remote.chatGptOtherRegistration'), 'signInFailed');
            // Kept before the exchange, so a failed exchange does not lose it.
            if (!earlier) await onClientIssued?.(clientId);
            const body = await tokenRequest(fetchImpl, {
                grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri, resource: chatGptResource
            }, signal);
            // The ID token came straight from OpenAI's token endpoint over TLS, which OpenID Connect accepts in place of checking its
            // signature; what it says is still checked against this sign-in.
            const claims = decodeJwtPayload(body.id_token);
            const audiences = [claims?.aud].flat();
            if (!claims || claims.iss !== chatGptAuth || !audiences.includes(clientId) || claims.nonce !== nonce) {
                throw new AssistantProviderError(messagePart('assistant.remote.chatGptMismatch'), 'signInFailed');
            }
            const scope = String(body.scope ?? params.scope ?? '');
            if (!scope.split(/[\s+]+/).includes(chatGptPlanScope)) {
                throw new AssistantProviderError(messagePart('assistant.remote.chatGptPlanNotAllowed'), 'planUsageNotAllowed');
            }
            const record = {
                kind: 'chatGptSignIn', clientId, hostId, sub: claims.sub ?? null, email: typeof claims.email === 'string' ? claims.email : null,
                idToken: body.id_token, accessToken: body.access_token, refreshToken: body.refresh_token ?? null,
                expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000, scope
            };
            return { credential: JSON.stringify(record), account: record.email ?? '' };
        },
        // Ends the sign-in at OpenAI too (the registration stays, for a later sign-in). Best effort: the caller removes it here regardless.
        async signOut({ credential, signal, fetchImpl }) {
            const record = readChatGptCredential(credential);
            if (!record.refreshToken) return false;
            const discovery = await responseJson(fetchImpl, `${chatGptAuth}/.well-known/openid-configuration`, { signal });
            if (typeof discovery?.revocation_endpoint !== 'string' || !discovery.revocation_endpoint.startsWith(`${chatGptAuth}/`)) return false;
            await responseOk(fetchImpl, discovery.revocation_endpoint, {
                method: 'POST', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({ token: record.refreshToken, token_type_hint: 'refresh_token', client_id: record.clientId }).toString()
            });
            return true;
        },
        async listModels({ configuration, credential, onCredential, signal, fetchImpl }) {
            requireCredential(credential, 'ChatGPT');
            const record = await current({ credential, onCredential, signal, fetchImpl });
            let result;
            try {
                result = await responseJson(fetchImpl, `${apiBase(configuration)}/v1/models`, { headers: { Authorization: `Bearer ${record.accessToken}` }, signal });
            } catch (error) { throw chatGptFailure(error); }
            return (result.models ?? result.data ?? [])
                .filter((model) => (model.visibility ?? 'list') === 'list')
                .map((model) => ({ id: model.slug ?? model.id, name: model.display_name ?? model.slug ?? model.id }))
                .filter((model) => typeof model.id === 'string' && model.id);
        },
        async testConnection(input) {
            const models = await this.listModels(input);
            return { connected: true, provider: 'chatGpt', modelCount: models.length };
        },
        async generateProposal({ configuration, credential, onCredential, context, request, history, repair, signal, fetchImpl, operationSchema, onEvent }) {
            requireCredential(credential, 'ChatGPT');
            if (!configuration.model) throw new AssistantProviderError(messagePart('assistant.remote.selectModel'), 'modelRequired');
            const record = await current({ credential, onCredential, signal, fetchImpl });
            const attempt = async (constrained) => {
                const response = await responseOk(fetchImpl, `${apiBase(configuration)}/v1/responses`, {
                    method: 'POST', signal,
                    headers: { Authorization: `Bearer ${record.accessToken}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: configuration.model,
                        instructions: assistantInstructions(operationSchema, { includeSchema: !constrained }),
                        input: [...historyMessages(history), { role: 'user', content: requestPrompt(context, request, repair) }],
                        // Plan usage requires both: nothing is kept at OpenAI, and the reply streams.
                        store: false, stream: true,
                        ...(constrained ? { text: { format: { type: 'json_schema', name: 'konjugate_proposal', strict: false, schema: operationSchema } } } : {})
                    })
                });
                if (!isStreamingResponse(response)) throw new AssistantProviderError(messagePart('assistant.remote.chatGptNoStream'), 'invalidProviderResponse');
                let output = '';
                let completed = false;
                for await (const event of serverSentEvents(streamLines(response, () => onEvent?.({ type: 'activity' })))) {
                    if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
                        output += event.delta;
                        if (output.length > maximumOutputCharacters) throw new AssistantProviderError(messagePart('assistant.remote.tooLarge'), 'responseTooLarge');
                        onEvent?.({ type: 'output', text: event.delta });
                    } else if (/^response\.reasoning(_summary)?_text\.delta$/.test(event.type) && typeof event.delta === 'string') {
                        onEvent?.({ type: 'thinking', text: event.delta });
                    } else if (event.type === 'response.completed') {
                        completed = true;
                        if (answeringModel(event.response)) onEvent?.({ type: 'model', id: answeringModel(event.response) });
                        const used = usageFrom.responses(event.response?.usage);
                        if (used) onEvent?.({ type: 'usage', usage: used });
                    } else if (event.type === 'response.failed' || event.type === 'error') {
                        const failed = event.response?.error ?? event.error ?? {};
                        const failure = new AssistantProviderError(`ChatGPT stopped: ${String(failed.message ?? failed.code ?? 'unknown error').slice(0, 300)}`, 'providerHttpError');
                        failure.providerCode = failed.code ?? null;
                        throw chatGptFailure(failure);
                    } else if (event.type === 'response.incomplete') {
                        const reason = event.response?.incomplete_details?.reason;
                        throw new AssistantProviderError(messagePart('assistant.remote.chatGptStopped', { reason: reason || 'none' }), 'providerIncomplete');
                    }
                }
                // Only a reply that says it finished is a reply: a stream that just ends was cut off.
                if (!completed) throw new AssistantProviderError(messagePart('assistant.remote.chatGptReplyEnded'), 'invalidProviderResponse');
                return output === '' ? undefined : output;
            };
            let text;
            try {
                try {
                    text = await attempt(true);
                } catch (error) {
                    // Whether plan usage takes a schema for the reply is not documented: if it refuses that, ask in plain JSON instead.
                    const refusedFormat = (error.status === 400 || error.providerCode === 'subscription_sharing_unsupported_capability') && /text|format|schema|json/i.test(`${error.message} ${error.providerCode ?? ''}`);
                    if (!refusedFormat) throw error;
                    text = await attempt(false);
                }
            } catch (error) {
                if (error.name === 'AbortError') throw error;
                throw chatGptFailure(error);
            }
            return parseProposal(text);
        }
    };
}

// Signing in to Hugging Face (https://huggingface.co/docs/hub/oauth) with the `inference-api` scope, which grants inference
// through Inference Providers on the person's behalf. It needs Konjugate's own OAuth app, registered on Hugging Face as a
// public app (no secret) with the redirect http://127.0.0.1/callback, whose loopback rule accepts any port. Until its client
// id is filled in here (or given as KONJUGATE_HUGGING_FACE_CLIENT_ID), Hugging Face offers no sign-in, only a key. The access
// token is kept as the configuration's key: the router takes it as a bearer token the same way. Hugging Face does not say how
// long a sign-in lasts or whether it can be renewed; when it ends, its requests are refused and the person signs in again.
export const huggingFaceClientId = '';
const huggingFaceSite = 'https://huggingface.co';
function huggingFaceSignIn(clientId = process.env.KONJUGATE_HUGGING_FACE_CLIENT_ID || huggingFaceClientId) {
    if (!clientId) return {};
    return {
        signInDescription: 'Your Hugging Face account, for the models its Inference Providers serve.', // i18n-ignore: a fallback; the window shows settings.signIn.description.<id>
        async signIn({ openExternal, signal, fetchImpl }) {
            const { code, verifier, redirectUri } = await loopbackAuthorization({
                host: '127.0.0.1', path: '/callback', openExternal, signal,
                authorizationUrl: (redirect, { challenge, state }) => `${huggingFaceSite}/oauth/authorize?${new URLSearchParams({
                    client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: 'openid profile inference-api',
                    state, code_challenge: challenge, code_challenge_method: 'S256'
                })}`
            });
            const body = await responseJson(fetchImpl, `${huggingFaceSite}/oauth/token`, {
                method: 'POST', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri }).toString()
            });
            if (typeof body?.access_token !== 'string' || !body.access_token) throw new AssistantProviderError(messagePart('assistant.remote.huggingFaceNoToken'), 'invalidProviderResponse');
            if (body.scope && !String(body.scope).split(/\s+/).includes('inference-api')) {
                throw new AssistantProviderError(messagePart('assistant.remote.huggingFaceNotAllowed'), 'planUsageNotAllowed');
            }
            const claims = decodeJwtPayload(body.id_token);
            return { credential: body.access_token, account: typeof claims?.preferred_username === 'string' ? claims.preferred_username : '' };
        }
    };
}

export function createRemoteAIProviders({ fetchImpl = globalThis.fetch, operationSchema } = {}) {
    if (typeof fetchImpl !== 'function' || !operationSchema) throw new Error('Remote AI providers require fetch and an operation schema.'); // i18n-ignore: a fault in how the app calls this, not for a person
    // Copied with its getters (a label in the person's language), read each time rather than once here, before the language is known.
    const bind = (provider) => Object.freeze(Object.defineProperties({}, {
        ...Object.getOwnPropertyDescriptors(provider),
        ...Object.getOwnPropertyDescriptors({
            listModels: (input) => provider.listModels({ ...input, fetchImpl, operationSchema }),
            testConnection: (input) => provider.testConnection({ ...input, fetchImpl, operationSchema }),
            generateProposal: (input) => provider.generateProposal({ ...input, fetchImpl, operationSchema }),
            ...(provider.signIn ? { signIn: (input) => provider.signIn({ ...input, fetchImpl }) } : {}),
            ...(provider.signOut ? { signOut: (input) => provider.signOut({ ...input, fetchImpl }) } : {})
        })
    }));
    return [
        ollamaProvider(),
        chatGptProvider(),
        openAICompatibleProvider({ id: 'openAi', name: 'OpenAI', endpoint: defaults.openAi, schemaResponse: true, streamUsage: true, extra: { keyPage: 'https://platform.openai.com/api-keys' } }),
        openAICompatibleProvider({ id: 'nvidia', name: 'NVIDIA', endpoint: defaults.nvidia, extra: { keyPage: 'https://build.nvidia.com/settings/api-keys' } }),
        openAICompatibleProvider({ id: 'huggingFace', name: 'Hugging Face', endpoint: defaults.huggingFace, extra: { keyPage: 'https://huggingface.co/settings/tokens', ...huggingFaceSignIn() } }),
        openRouterProvider(),
        anthropicProvider(),
        geminiProvider()
    ].map(bind);
}
