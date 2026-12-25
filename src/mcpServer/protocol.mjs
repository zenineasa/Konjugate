/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The Model Context Protocol over standard input and output (docs/proposals/mcpServer.md): JSON-RPC 2.0, one message a line, as the
// specification's stdio transport has it. Only what a server of tools and resources needs: initialize and ping, tools/list and
// tools/call, resources/list and resources/read, progress notifications for a call that asked for them, and cancellation. Written here
// rather than taken from the SDK, whose HTTP transports would bring their web servers into the app for a protocol this small. Nothing
// is written to standard output but messages; anything to say otherwise goes to standard error.
//
// What the server says is English, for the agent, which answers the person in their own language; it is not shown in a window.

export const supportedProtocolVersions = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);

const errors = Object.freeze({ parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603 });

// A fault in what the agent asked, answered as the tool's own error (isError) rather than a protocol error, so the agent reads it and
// can try again: the specification's advice for errors a model can correct.
export class ToolInputError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ToolInputError';
    }
}

// The arguments checked against the parts of a tool's input schema an agent most often gets wrong: a required property missing, a
// property of the wrong JSON type, or one the schema does not name. The handler checks the rest (ranges, what an id refers to).
export function checkArguments(schema, args) {
    if (args === undefined || args === null) args = {};
    if (typeof args !== 'object' || Array.isArray(args)) throw new ToolInputError('The arguments must be a JSON object.');
    const properties = schema?.properties ?? {};
    for (const name of schema?.required ?? []) {
        if (args[name] === undefined) throw new ToolInputError(`"${name}" is required.`);
    }
    for (const [name, value] of Object.entries(args)) {
        const declared = properties[name];
        if (!declared) {
            if (schema?.additionalProperties === false) throw new ToolInputError(`"${name}" is not an argument of this tool. Its arguments are: ${Object.keys(properties).join(', ') || 'none'}.`);
            continue;
        }
        const types = [declared.type].flat().filter(Boolean);
        if (types.length && !types.some((type) => matchesType(type, value))) {
            throw new ToolInputError(`"${name}" must be ${types.map((type) => (type === 'array' || type === 'object' || type === 'integer' ? `an ${type}` : `a ${type}`)).join(' or ')}.`);
        }
        if (declared.enum && !declared.enum.includes(value)) throw new ToolInputError(`"${name}" must be one of: ${declared.enum.join(', ')}.`);
    }
    return args;
}

function matchesType(type, value) {
    switch (type) {
        case 'string': return typeof value === 'string';
        case 'number': return typeof value === 'number' && Number.isFinite(value);
        case 'integer': return Number.isInteger(value);
        case 'boolean': return typeof value === 'boolean';
        case 'array': return Array.isArray(value);
        case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
        case 'null': return value === null;
        default: return true;
    }
}

// `tools`: [{ name, title, description, inputSchema, annotations, handler(args, { signal, progress }) }], a handler resolving to
// { text, structured, note } (structured: a JSON object for clients that read it; note: words for the agent, sent after the text as a
// second part, so a text that is JSON stays JSON) or throwing: a ToolInputError, or any error, is the
// tool's own error. `resources`: [{ uri, name, title, description, mimeType, read() }], read() resolving to the text.
// `log(text)`: where the server's own notes go (standard error). `onInitialize(clientInfo)`: hears the client's name and version.
export function createMcpServer({ serverInfo, instructions = '', tools = [], resources = [], log = () => {}, onInitialize = () => {} }) {
    const toolsByName = new Map(tools.map((tool) => [tool.name, tool]));
    const resourcesByUri = new Map(resources.map((resource) => [resource.uri, resource]));
    const active = new Map();
    let protocolVersion = null;
    let send = () => {};

    const respond = (id, result) => send({ jsonrpc: '2.0', id, result });
    const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

    const handlers = {
        initialize(params) {
            const asked = params?.protocolVersion;
            protocolVersion = supportedProtocolVersions.includes(asked) ? asked : supportedProtocolVersions[0];
            onInitialize(params?.clientInfo && typeof params.clientInfo === 'object' ? params.clientInfo : {});
            return {
                protocolVersion,
                capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
                serverInfo,
                ...(instructions ? { instructions } : {})
            };
        },
        ping: () => ({}),
        'tools/list': () => ({
            tools: tools.map(({ name, title, description, inputSchema, annotations }) => ({
                name, ...(title ? { title } : {}), description, inputSchema, ...(annotations ? { annotations } : {})
            }))
        }),
        'resources/list': () => ({
            resources: resources.map(({ uri, name, title, description, mimeType }) => ({ uri, name, ...(title ? { title } : {}), description, mimeType }))
        }),
        async 'resources/read'(params) {
            const resource = resourcesByUri.get(params?.uri);
            if (!resource) throw Object.assign(new Error(`There is no resource ${JSON.stringify(params?.uri)}.`), { rpcCode: errors.invalidParams });
            return { contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: await resource.read() }] };
        },
        async 'tools/call'(params, id) {
            const tool = toolsByName.get(params?.name);
            if (!tool) throw Object.assign(new Error(`There is no tool ${JSON.stringify(params?.name)}.`), { rpcCode: errors.invalidParams });
            const controller = new AbortController();
            active.set(id, controller);
            const token = params?._meta?.progressToken;
            const progress = token === undefined ? () => {} : (value, total, message) => send({
                jsonrpc: '2.0', method: 'notifications/progress',
                params: { progressToken: token, progress: value, ...(total !== undefined ? { total } : {}), ...(message ? { message } : {}) }
            });
            try {
                const args = checkArguments(tool.inputSchema, params?.arguments);
                const { text, structured, note } = await tool.handler(args, { signal: controller.signal, progress });
                return { content: [{ type: 'text', text }, ...(note ? [{ type: 'text', text: note }] : [])], ...(structured ? { structuredContent: structured } : {}) };
            } catch (error) {
                if (!(error instanceof ToolInputError)) log(`${tool.name}: ${error.stack ?? error.message}`);
                const text = controller.signal.aborted ? 'Cancelled.' : String(error.message ?? error);
                return { content: [{ type: 'text', text }], isError: true };
            } finally {
                active.delete(id);
            }
        }
    };

    const notifications = {
        'notifications/initialized': () => {},
        'notifications/cancelled': (params) => active.get(params?.requestId)?.abort(params?.reason),
        'notifications/progress': () => {}
    };

    async function handle(message) {
        if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
            fail(message?.id ?? null, errors.invalidRequest, 'Not a JSON-RPC 2.0 message.');
            return;
        }
        // A response to something the server asked: it asks nothing, so there is none to match.
        if (message.method === undefined) return;
        const isRequest = message.id !== undefined && message.id !== null;
        if (!isRequest) {
            notifications[message.method]?.(message.params);
            return;
        }
        const handler = handlers[message.method];
        if (!handler) {
            fail(message.id, errors.methodNotFound, `Unknown method ${message.method}.`);
            return;
        }
        if (message.method !== 'initialize' && message.method !== 'ping' && protocolVersion === null) {
            fail(message.id, errors.invalidRequest, 'The session has not been initialized.');
            return;
        }
        try {
            respond(message.id, await handler(message.params, message.id));
        } catch (error) {
            fail(message.id, error.rpcCode ?? errors.internal, String(error.message ?? error));
        }
    }

    return Object.freeze({
        handle,
        // Serves over a pair of streams: each line of `input` one message, each message to `output` one line. Resolves when input ends.
        serve({ input, output }) {
            send = (message) => output.write(`${JSON.stringify(message)}\n`);
            input.setEncoding('utf8');
            let pending = '';
            const running = new Set();
            return new Promise((resolve) => {
                input.on('data', (chunk) => {
                    pending += chunk;
                    let newline;
                    while ((newline = pending.indexOf('\n')) >= 0) {
                        const line = pending.slice(0, newline).trim();
                        pending = pending.slice(newline + 1);
                        if (!line) continue;
                        let message;
                        try { message = JSON.parse(line); } catch {
                            send({ jsonrpc: '2.0', id: null, error: { code: errors.parse, message: 'A line that is not JSON.' } });
                            continue;
                        }
                        const task = handle(message).catch((error) => log(error.stack ?? error.message));
                        running.add(task);
                        task.finally(() => running.delete(task));
                    }
                });
                input.on('end', async () => {
                    for (const controller of active.values()) controller.abort('The client closed the connection.');
                    await Promise.allSettled([...running]);
                    resolve();
                });
            });
        },
        // For tests: messages are given to `sink` instead of a stream.
        connect(sink) { send = sink; }
    });
}
