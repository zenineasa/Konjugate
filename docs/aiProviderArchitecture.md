---
type: Architecture
title: Model assistant provider architecture
description: Design and security model for local (Ollama) and hosted (OpenAI, Anthropic, Gemini, NIM, HuggingFace, OpenRouter) model providers, and signing in to a provider in the browser.
tags: [assistant, architecture, security, credentials]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Model assistant provider architecture

## Design goals

The provider architecture separates model access from model mutation. Providers generate declarative proposals; Konjugate owns credentials, validation, preview, application and undo history.

The design aims to provide:

- interchangeable local and hosted providers;
- no provider-specific code in the renderer;
- no renderer access to persisted credentials;
- a stable, versioned proposal contract;
- deterministic host-side validation;
- bounded automatic repair;
- explicit user approval before mutation.

## Components

### Configuration store

`src/aiConfigurationStore.mjs` stores versioned provider configurations separately from credentials. Public configuration records indicate whether a credential exists but never contain the credential or its internal storage identifier.

Saved credentials are encrypted using Electron `safeStorage`. Draft resolution can combine unsaved fields with an existing stored credential without persisting the draft. This enables discovery and connection testing before Save.

### Provider registry

`src/aiProviderRegistry.mjs` presents one interface over every provider. It publishes safe descriptors and dispatches model discovery, connection testing and proposal generation.

The registry also:

- rejects unknown providers;
- limits proposal size;
- validates proposal structure;
- redacts credentials from propagated errors;
- performs bounded repairs for malformed or structurally invalid output.

### Provider adapters

`src/aiRemoteProviders.mjs` contains the built-in remote and local-service adapters:

| Provider | Protocol |
| --- | --- |
| Ollama | Ollama `/api/tags` and `/api/chat` |
| OpenAI | OpenAI models and chat-completions APIs |
| NVIDIA | OpenAI-compatible NVIDIA NIM endpoints |
| Hugging Face | OpenAI-compatible Inference Providers router |
| ChatGPT | ChatGPT plan usage: OAuth sign-in, then the Responses API with the person's plan |
| OpenRouter | OpenAI-compatible chat completions; models from `/v1/models/user`; OAuth sign-in |
| Anthropic | Messages API and Models API, through Anthropic's SDK (`@anthropic-ai/sdk`) |
| GitHub Copilot | The person's own Copilot CLI, run in print mode (`src/aiVendorTools.mjs`) |
| Claude Code | The person's own Claude Code, run in print mode (`src/aiVendorTools.mjs`) |
| Antigravity CLI | The person's own Antigravity CLI (`agy`), run headless with stream-JSON in and out (`src/aiVendorTools.mjs`) |
| Gemini | Gemini models and `generateContent` APIs |

Ollama uses portable JSON mode because its structured-output schema converter does not accept every construct in Konjugate's Draft 2020-12 operation schema. The complete schema remains in the prompt and the host remains the validation authority.

**What each provider's documentation says, and what the adapters do about it** (checked against the providers' own pages in October 2026):

- **OpenAI.** Schema mode (`response_format: json_schema`) is documented to need the schema's root to be an object and not `anyOf`; the operation schema's root is a `oneOf` of two shapes, and the documentation does not say what `strict: false` does with that. So the adapter asks for schema mode first and, if OpenAI answers HTTP 400 about the schema or `response_format`, asks again once in plain JSON mode. The host validates against the full schema either way.
- **NVIDIA.** The documentation supports `response_format: json_object` and streaming, and recommends `nvext.guided_json` for schema-constrained output. The adapter uses plain JSON mode and does not send `nvext`.
- **Hugging Face.** The chat-completion API takes `json_object` or `json_schema` and streams server-sent events with a bearer token; which of those a given model's provider honours varies. The adapter uses plain JSON mode.
- **Gemini.** The key goes in `x-goog-api-key` (which is what the adapter sends), and `streamGenerateContent?alt=sse` streams. Google has been retiring standard API keys for the Gemini API: unrestricted ones are rejected, with an HTTP 401 whose text talks about OAuth, and new keys made in Google AI Studio are the kind it accepts. A 401 from Gemini therefore carries a hint to create a new key. Reasoning summaries come from `generationConfig.thinkingConfig.includeThoughts`; the adapter does not send it, because models without thinking support can refuse the field, so Gemini shows no reasoning.
- **Ollama.** `/api/chat` streams newline-delimited JSON by default, takes `format: "json"`, and puts reasoning in `message.thinking` only when the `think` option is enabled. The adapter sends `think` only when a configuration sets it (**Reasoning** in Settings, `think` in the configuration: true, false, or unset for the model's own default), since a model that cannot reason may refuse the field. Its descriptor says `reasoningSetting: true`, which is what shows the setting.

- **OpenRouter.** Its API is OpenAI-compatible, so it is the same adapter as NVIDIA's and Hugging Face's, in plain JSON mode (structured output is supported per serving endpoint, not per model). The models listed are `/v1/models/user`, those the key may use after the account's own guardrails and privacy settings. Every request carries `HTTP-Referer` (the project's repository) and `X-OpenRouter-Title: Konjugate`, which name Konjugate on the person's activity page and change nothing about the request.

- **Anthropic.** The adapter uses Anthropic's own SDK, constructed for each call with the configuration's key, endpoint and the adapters' shared `fetch` (so the tests' mocked fetch serves it too); a key passed in is the only credential the SDK uses, and it does not read `ANTHROPIC_API_KEY` or a local sign-in. It streams `messages.stream` and turns `text_delta` and `thinking_delta` events into the panel's output and thinking, and every other event into activity, which keeps the silence timeout from firing while the model thinks. Proposals are asked for with structured outputs (`output_config.format`, `json_schema`), using a copy of the operation schema reduced to what structured outputs accept (`claudeOutputSchema`: `oneOf` as `anyOf`, no string, number or array limits, no patterns); if the API answers HTTP 400 about the format, it asks again without it. No `thinking` setting is sent, since models differ in which they accept: each model's default is used, and current models think without showing it, so the panel shows no reasoning. `max_tokens` is 32,000, room for the model's thinking, billed only as used. A `refusal` stop is reported as `providerRefused`, not repaired. The SDK's errors are converted: a cancel stays an `AbortError`, an HTTP error keeps its status, a failed connection is `connectionFailed`.
- **Key pages.** A provider's descriptor can name `keyPage`, where its keys are made, and `keyPageLabel` (by default "Get a key from …"). The configuration's page shows it under **API key**, and `aiOpenKeyPage` opens only the address in that provider's own descriptor, and only an `https:` one. Gemini's is Google AI Studio, whose keys are free and have a free tier.

### Signing in to a provider

A provider can offer signing in, in the person's own browser, instead of a pasted key ([proposal](proposals/assistantSignIn.md)). Its descriptor then says `signIn: true`, with `signInDescription` for the settings page, and the adapter supplies `signIn({ openExternal, signal })`, resolving to `{ credential }`, and `suggestModel(models)`, the model a new sign-in starts with.

`src/aiOAuth.mjs` holds what every flow shares. `loopbackAuthorization` makes a PKCE verifier and S256 challenge and a random `state`, listens on this computer's loopback address on a port the system chooses (for a redirect to `localhost`, on both `127.0.0.1` and `::1`, since a browser may resolve the name to either), opens the provider's page with `openExternal`, and waits for the browser to come back to `/callback`. Anything else is answered 404; a callback with a different `state` is answered 400 and ignored, since another page on the computer could send one; a callback with no `state` is accepted only where the provider sets `requireState: false`, which is safe only where the code is useless without the verifier, which never leaves the main process. A refusal (`error=access_denied`) ends it as `signInDenied`; Cancel, or the window closing, aborts it; five minutes without an answer ends it as `signInTimedOut`. The listener is closed however it ends. The browser is always the person's own, never a window of the app's, so the provider's page is the only thing that sees their password.

OpenRouter's flow sends the browser to `https://openrouter.ai/auth` with the challenge, `state` and `key_label=Konjugate`, and exchanges the code and verifier at `POST /api/v1/auth/keys` for an ordinary key on the person's account. Its documentation names `localhost` callbacks, so that is the redirect host, and it returns `state` when the person allows access, but is not relied on to (`requireState: false`): the PKCE exchange is what binds the code to this sign-in.

ChatGPT plan usage (`chatGpt`, `signInOnly`, so it is not offered for a typed key) follows OpenAI's documentation for open-source, locally run apps. The first sign-in sends `client_id=dynamic_agent_client`, the installation's host id (`ext_agent_host_id`, a `urn:uuid:` made once by the configuration store's `hostIdentifier()` and kept in its file) and `agent_name_hint=Konjugate`, to `https://auth.openai.com/api/accounts/authorize`, with the redirect on `127.0.0.1` at `/auth/callback` (OpenAI's documentation rules out `localhost`), scopes `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, `resource=https://api.openai.com/v1`, a nonce and PKCE. The listener takes port 1455, the port in OpenAI's own example, when it is free, and any free port otherwise. The callback names the client OpenAI issued (`client_id`, `oaiapp_…`); it is kept at once in the configuration store (`registeredClient`, apart from any configuration), so that a sign-in whose exchange fails, or a configuration deleted, does not lose it: OpenAI's documentation says to retain the issued client and start a fresh authorization with it rather than register again. A later first sign-in from this computer uses it (without `agent_name_hint`); one OpenAI refuses as `invalid_client` is forgotten, so the next sign-in registers again. The code is exchanged, form-encoded, at `/api/accounts/oauth/token` for that client; a refusal is reported with OpenAI's own `error_description`. The ID token is checked for issuer, audience (the issued client) and nonce; its signature is not checked, since it came straight from the token endpoint over TLS, which OpenID Connect accepts in its place. A grant without `chatgpt.tokens.use.direct` is refused (`planUsageNotAllowed`) and nothing is kept. The credential is one JSON string (`kind: 'chatGptSignIn'`: the issued client, host id, `sub`, email, ID token, access and refresh tokens, expiry, scope), stored encrypted like a key; the email is the configuration's `account`. **Sign in again** sends the issued client and the ID token as `id_token_hint`, without registering again.

An access token lasts an hour. Before a request, an adapter whose token expires within a minute refreshes it (`grant_type=refresh_token`), one refresh per refresh token at a time, since OpenAI replaces the refresh token on each use. The refresh has a 30-second limit of its own and is not ended by the request's cancel, since OpenAI may already have replaced the refresh token and the new one would then never be saved; a request cancelled meanwhile stops waiting while the refresh finishes. The renewed credential goes through `onCredential`, which the main process saves over the configuration's with the store's `replaceCredential`. A refresh refused as ended (`invalid_grant`, `refresh_token_reused` and the others OpenAI lists) asks the person to sign in again (`signInExpired`). Requests go to `POST /v1/responses` with `store: false` and `stream: true`, `instructions` and the history and request as `input`, and a `text.format` JSON schema; whether plan usage accepts that format is not documented, so a refusal of it (HTTP 400, or `subscription_sharing_unsupported_capability`) is answered by asking again without it. The stream is read through to `response.completed`; one that ends without it is an error. OpenAI's own error codes are explained: the plan's limit (`planLimitReached`, linking to the usage page), a plan or workspace that cannot be used (`planNotEligible`), plan checks unavailable for now, and an ended sign-in. Models are `GET /v1/models`, those with `visibility: "list"` in OpenAI's order, the first being the one a sign-in starts with. Deleting a signed-in configuration calls the provider's `signOut` first (for ChatGPT, revoking the refresh token at the `revocation_endpoint` OpenAI publishes, used only if it is on `auth.openai.com`), within ten seconds and as best it can; the configuration is removed either way.

Hugging Face sign-in is built but offered only once Konjugate's own Hugging Face OAuth app exists: `huggingFaceClientId` in `src/aiRemoteProviders.mjs` (or `KONJUGATE_HUGGING_FACE_CLIENT_ID`) is empty until then, and the provider then has no `signIn`. The app is to be registered at huggingface.co/settings/applications/new as a public app (no secret) with the redirect `http://127.0.0.1/callback`; Hugging Face accepts any port on a registered loopback redirect. The flow asks for `openid profile inference-api` with PKCE at `/oauth/authorize`, exchanges the code (form-encoded, with the verifier and no secret) at `/oauth/token`, refuses a grant without `inference-api`, keeps the access token as the configuration's key (the router takes it as a bearer token the same way), and shows `preferred_username` from the ID token. Hugging Face documents neither how long such a token lasts nor how it is renewed, so an ended sign-in is refused at its next request and the person signs in again. Whether the router accepts these tokens for chat completions is to be confirmed with a real sign-in before the client id is filled in.

The main process's `aiSignIn` runs one sign-in at a time. The credential is saved like a typed key, in the configuration an earlier sign-in to that provider made (keeping its name, model and timeout) or a new one named after the provider, with `credentialSource: 'signIn'` so the settings page can say it is signed in; a key typed on the configuration's page later clears that mark. A new configuration starts with the provider's suggested model from its model list (asked with a 30-second limit; a list that does not come leaves the model to be chosen), and the configuration is put in use. The renderer is told only the saved public configuration. `aiCancelSignIn` aborts the sign-in its own window started.

### The vendors' own tools

`src/aiVendorTools.mjs` offers a model a person already has through a vendor's own command-line tool ([proposal](proposals/assistantSignIn.md)). Its providers have `vendorTool` set (`'copilot'`, `'claude'`, `'agy'`), no endpoint and no credential: the tool signs in by itself, and Konjugate never handles a token. `createVendorToolRunner` finds a tool on the PATH and in its installers' folders (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, npm's and Volta's folders, and on Windows the user's `Programs`, npm and WinGet folders), and runs it with its prompt on standard input, reading its output a line at a time, ended by the request's cancel or a time limit. On Windows a tool installed by npm is a `.cmd` launcher, which would need `cmd.exe`: that rewrites quotes, `%` and `^` in the arguments and refuses a command line over 8,191 characters, too short for Claude Code's instructions and schema. So the runner reads the launcher, finds the Node script npm's `cmd-shim` wrote into it (`npmShimScript`), and runs that script with the launcher's own `node.exe` or Node on the PATH, with no shell; any other `.cmd` still goes through `cmd.exe`. Each request runs in a new empty temporary folder, removed afterwards. The registry's `detectTools()` asks each tool's `detect()` and the main process's `aiDetectTools` gives the result to **Use a model you have**.

- **GitHub Copilot CLI** (`copilotCli`), always offered when installed. It has no status command and keeps its login in the system's credential store, which Konjugate does not read, so whether it is signed in shows on first use. A request runs `copilot -s --output-format=json --stream on --available-tools= --no-ask-user --no-auto-update --no-custom-instructions --disable-builtin-mcps` (and `--model=` when one is chosen) with the instructions, history and prompt on standard input (`-p` would ignore piped input, and would put the prompt on the command line). The JSONL is read as GitHub's Copilot SDK documents its events: `assistant.message_delta` (`data.deltaContent`) as output, `assistant.reasoning_delta` as thinking, `assistant.message` (`data.content`) as the whole reply, and the final `result` line's `exitCode`. A signed-out run was observed (Copilot CLI 1.0.117): "No authentication information found" on standard error and `{"type":"result","exitCode":1}`; it is reported as `toolNotSignedIn`, with `copilot login` to run. A signed-in run's events have not been observed here (no Copilot subscription to run one with) and are read as documented.
- **Claude Code** (`claudeCode`), always offered when installed: the person's own, unmodified Claude Code, signed in by its own login, as Orchestrator and similar apps host it, and signed in for Konjugate on its own: every run (`auth status`, `auth login`, `auth logout`, requests, `/usage`) has `CLAUDE_CONFIG_DIR` set to `<userData>/claudeCode` (made private to the person), so Konjugate's sign-in, settings and history of it are apart from the terminal's Claude Code, and Konjugate signs in, switches account and signs out without touching the terminal's. Observed with Claude Code 2.1.332: another `CLAUDE_CONFIG_DIR` is another sign-in (`auth status` signed out there while the terminal's is signed in). When Konjugate's is signed out, `detect()` asks the terminal's too and returns its account as `elsewhere`, so the row can say why it is not signed in here. Anthropic's terms allow a platform to host it; whether they allow an app to use it as the model behind one of its features is unclear, and the maintainer chose to offer it (see the [proposal](proposals/assistantSignIn.md)). `detect()` runs `claude auth status` (JSON, exit code 1 when signed out: `loggedIn`, `authMethod`, `email`, `subscriptionType`, `planTier`, `loginExpiresAt`, as seen with Claude Code 2.1.332). A request runs `claude -p --output-format stream-json --verbose --include-partial-messages --tools "" --json-schema <claudeCodeSchema> --max-turns 4 --system-prompt <instructions> --safe-mode` (and `--model` unless the configuration says `default`) with the prompt on standard input. With no tools, Claude Code's only tool is `StructuredOutput`, which the JSON schema uses, so a few turns are allowed for it; `--safe-mode` leaves out the person's CLAUDE.md, hooks, skills, plugins and MCP servers while keeping the sign-in, which `--bare` would drop. Two things about the schema were found by running it for real (Claude Code 2.1.332): Claude Code checks `--json-schema` strictly and refuses draft 2020-12's `prefixItems`, so `claudeOutputSchema` turns a tuple into an array of its item types; and it gives the schema to the API as the input of its `StructuredOutput` tool, which must be an object, so `claudeCodeSchema` puts the proposal-or-clarification choice in a `response` property, unwrapped again from the answer. `stream_event` deltas (`text_delta`, `input_json_delta`, `thinking_delta`) are shown as they come; the `result` line's `structured_output.response` (or its `result` text) is the proposal. A real run with a Pro plan's default model answered a small request in about five seconds with a proposal that passed validation. A signed-out run (observed: an `assistant` line with `error: "authentication_failed"`, then a `result` with `is_error: true`, exit code 1) is reported as `toolNotSignedIn`, with `claude auth login` to run.

- **Antigravity CLI** (`antigravityCli`), always offered when installed: Google's `agy`, for a Google account, free or with a Google AI Pro or Ultra plan ([proposal](proposals/assistantSignIn.md#the-antigravity-cli-built-stage-7)). Google's terms allow running the unmodified CLI headless as a subagent of another harness and forbid using it as a "raw model proxy", so the provider only runs whole assistant tasks: its one model call is `generateProposal`, reached only through the registry's `generate`, with the proposal schema enforced and the answer validated; there is no general completion path, add-ons cannot reach it, and its answers are never used as training material. It also lives in `~/.gemini/bin` (seen with 1.5.22). It signs in only in its interactive session and has no status command or folder setting, so the provider has `terminalSignIn`: `signInWithTool()` opens `agy` in a terminal window of the person's own (`createVendorToolRunner().openTerminal`: a `.command` file opened with `open` on a Mac, `start` on Windows, the first of `x-terminal-emulator`, `gnome-terminal`, `konsole`, `xfce4-terminal`, `xterm` on Linux), in the app's own folder `<userData>/antigravitySignIn` rather than one under the temporary folder, which every account on a Linux computer shares, and returns `{ inTerminal: true }`, which the row reports. `detect()` runs `agy models` at most every six hours, and again after Sign in: "authentication required" means signed out, otherwise the sign-in is unknown. A request runs `agy --input-format stream-json --output-format stream-json --json-schema <file> --sandbox --disable-slash-commands --settings <antigravitySessionSettings>` (and `--model=<name>`, a validated name) in an empty folder. `--settings` sets settings for that session only and never saves them (`agy --help`, 1.5.22): `toolPermission: "strict"` asks before every action, reading a file included, which headless mode cannot ask and so refuses; the person's `allow` rules are emptied for the run; the terminal sandbox is on. No `--mode plan`: with slash commands off, agy 1.5.22 warns that it "has no effect", and under `strict` no action runs anyway. The person's rules, MCP servers and plugins still load: there is no documented way to leave them out. The run starts with one `{"event":"user","message":{"content":…}}` line on standard input (instructions first, schema included, as there is no system-prompt flag and `--json-schema` only checks the final answer, then a line saying no action runs and asking for the answer at once; without the schema a real run took two turns and fourteen tries) and the run ending when the input closes. The schema is `claudeCodeSchema`, written to a file in that folder. `step_update` events of type `agent_response` stream their `text_delta` as output; `init` (fields under `init`) gives the model, and the run is read only when its `permission_mode` is one of `antigravityPermissionModes` (`strict`) and it came before any other event; the `result` (under `result`) gives `status`, `structured_output` and `usage`. Sign-in and quota failures are recognised only in standard error and the result's `error`, never in a tool's output. A refused action ends the run with `status` SUCCESS, an empty `response`, no `structured_output` and the action under `denied_actions`: that is `emptyProviderOutput`, naming the tool, which the registry asks once more with the reason. `scripts/checkAntigravity.mjs` is the check to run with a signed-in `agy`; its first run (2 December 2026, 1.5.22) confirmed the settings, `strict` in `init` before any other event, and a canary outside the folder kept out (with the person's own settings it was read). Its models are those `agy models` printed last ("slug<TAB>Display name" lines, as 1.5.22 prints them, or two spaces apart; `parseAntigravityModels`), after `default`, kept in `<userData>/antigravityModels.json`, given to the descriptor by a `knownModels` function.

Signing out and plan usage. Claude Code's provider also has `signOutOfTool()` (`claude auth logout`, Konjugate's own sign-in only) and `planUsage()`. `aiSignOutOfTool(provider, { account })` signs an account out, as one tool task like a sign-in; Settings no longer offers it for Claude, whose accounts are removed instead (below). `planUsage()` runs `claude -p /usage --output-format json`, a local command that asks the model nothing (observed: `num_turns: 0`, `total_cost_usd: 0`, `local_command: "usage"`), and reads its `result` text's limit lines ("Current session: 16% used · resets Nov 28 at 11:50pm (Asia/Calcutta)", "Current week (all models): 59% used · resets …", and a line for each model-specific week) with `parsePlanUsage` into `{ windows: [{ kind, label, percent, resets }] }`, the reset in Claude Code's own words. Konjugate thus never reads the sign-in's token, which the plan usage API (`/api/oauth/usage`) would need. A line it does not recognise is left out, and no line at all is null, so a change in the wording hides the meters rather than showing wrong ones. Settings reads it for a signed-in tool when it looks for the tools (at most once a minute), and the panel while that tool answers, after each request.

Claude accounts. Each account Konjugate keeps for Claude Code is a `CLAUDE_CONFIG_DIR` of its own, `<userData>/claudeAccounts/<uuid>`, made private to the person, with `konjugateAccount.json` holding when it was added (`createdAt`, for the order). The single folder Konjugate kept before, `<userData>/claudeCode`, is listed first as the account `default` while it exists. It is not moved, since Claude Code may key the sign-in it keeps in the system keychain to the folder's path. The account folders are found by listing the directory. An account is named by the email `claude auth status` reports in its folder, never by a stored label, so the name cannot go stale when someone signs another account into it; where two accounts share an email, the plan tells them apart (`toolAccountName` in `src/renderer/assistantToolsSection.mjs`). `detect()` lists the accounts (`accounts: [{ id, signedIn, account, plan }]`); the tool counts as signed in when any account is, and the registry reports `multipleAccounts`. `signInWithTool({ account })` signs that account in again; without an account it signs in a new one in a new folder, and returns `{ account }`. A new account whose sign-in does not finish is deleted. `removeAccount` signs the account out first, because the sign-in may be kept in the keychain rather than in the folder, and then deletes the folder; any account can be removed. `planUsage` and `signOutOfTool` take `account`. Configurations do not name an account. A request names it instead: the renderer passes `account` with `generateProposal`, the main process sets `configuration.toolAccount` from it for that request, and the provider runs in that folder or refuses an account it does not keep (`toolAccountNotFound`). With no account named, the provider uses the first account kept. The app keeps which account the person asks with in the configuration store (`toolAccountChoices: { [provider]: { last, confidential } }`, through `aiSetToolAccountChoice`; `aiRemoveToolAccount` forgets a removed account's choices), never in a project, because projects are shared and account ids mean nothing on another computer. The panel asks with, in order: the account picked in this window; for a project marked confidential, the `confidential` choice; then `last`; then the first account signed in. The turn's `model.account` (the email) records which account answered, and the reuse key includes the account id. Accounts are offered to keep separate purposes apart, such as work and personal, under different data terms; Konjugate never changes account on its own, for example when a plan's limit is reached.

Installing and signing in. A vendor-tool provider can supply `installer(platform)` (`{ command, args, source, extraEnv }`, or null where Konjugate cannot install it), `installNotice`, `install({ signal, onOutput })` and `signInWithTool({ signal, onOutput })`. Installing runs the vendor's own published installer as published, so the tool stays the vendor's own, unmodified and updated by the vendor: for the Copilot CLI, `curl -fsSL https://gh.io/copilot-install | bash` with `PREFIX=~/.local` (GitHub's script installs into `$PREFIX/bin`, and only offers to edit a shell profile when it can read from a terminal, which a child process cannot), or `winget install --id GitHub.Copilot` on Windows; for Claude Code, `curl -fsSL https://claude.ai/install.sh | bash` or `irm https://claude.ai/install.ps1 | iex`, both into `~/.local`. Neither needs administrator rights, and both put the tool where `createVendorToolRunner` looks. The main process's `aiInstallTool` first shows a native dialog naming the tool, what will happen and the installer's source, and runs nothing unless the person presses **Install**; `aiSignInWithTool` runs the tool's own sign-in (`copilot login --web-flow`, `claude auth login`), which opens the vendor's page in the browser. Both run one at a time, within ten and five minutes, send every line the tool prints to the window (`aiToolProgress`, so a sign-in's link or code is never skipped), can be stopped (`aiCancelToolTask`, or the window closing), and look for the tools again afterwards. Whether each tool's sign-in completes from a process with no terminal has not been tried here; the row says it can also be done from a terminal.

### Running a model on this computer

`src/localModels.mjs` is the main process's side of **Settings › Model assistant › Run a model on this computer** ([proposal](proposals/suggestedLocalModels.md)): whether Ollama is running (`/api/version`, `/api/tags`), pulling a model with progress (`/api/pull`, streamed, cancellable, one at a time per model), and finding GGUF models on Hugging Face that Ollama can pull (`/api/models?filter=gguf`, and a repository's `tree/main` for its files by quantization). It only asks an Ollama on this computer, never downloads Ollama, and stores no model itself. The suggested models, and the setup each was measured with, are data in `src/suggestedLocalModels.mjs`. The window reaches it through `window.localModels` (`src/preload.mjs`); pull progress is sent to every project window. The only pages it opens are Ollama's download page and a model's page on Hugging Face.

There is no built-in model. A new installation has no configuration, and the configuration store's version 2 moves a version 1 file forward without the demonstration configuration it used to start with. The tests drive the assistant through a fake Ollama server (`tests/fixtures/fakeOllama.mjs`), which answers by fixed rules (`tests/fixtures/demonstrationAssistant.mjs`) through the app's own Ollama provider.

### Main-process boundary

`src/main.mjs` owns configuration resolution, credentials, timeouts, provider calls and active-request cancellation. The preload exposes narrow IPC methods rather than raw network or credential access.

Provider errors are converted into structured IPC results before reaching the renderer. Intentional cancellation is kept distinct from a deadline timeout.

Every assistant failure the main process meets is also logged with `console.warn` as `[assistant] <what was being done>: <message> (<code>, HTTP <status>, <provider's code>)`, which prints it in the terminal and records it in the diagnostics panel. That covers generating a proposal, listing models, testing a connection, signing in and out, installing or signing in with a vendor tool, and the failures that are otherwise passed over on purpose (a model list that does not come after a sign-in, a sign-out at the provider that does not go through, a renewed sign-in that cannot be saved). Where an adapter keeps the provider's error response (ChatGPT's token endpoint does), it is logged as well, size-limited, since an error response carries no token. Only messages, codes and error responses are logged, with the configuration's key taken out wherever a provider repeated it; cancels are not logged. The settings page and the assistant panel also log the errors they show with `console.warn`, so they appear in the window's own developer console.

### Renderer

The renderer selects configurations, collects draft fields and displays proposals. It receives public configuration metadata and proposal data only. It never receives a persisted API key.

The renderer prepares a proposed document in memory, invokes the native validator and enables **Apply proposal** only after validation succeeds.

## Proposal contract

The canonical contract is `schemas/assistantOperations.schema.json`, a top-level `oneOf` between two response shapes distinguished by `responseKind`. A proposal has a version, optional summary and assumptions, and an ordered list of operations.

```json
{
    "responseKind": "proposal",
    "proposalVersion": 1,
    "summary": "Add two thermal bodies and connect them.",
    "assumptions": [
        "Temperatures are represented in kelvin."
    ],
    "operations": [
        {
            "kind": "addNode",
            "ref": "hotBody",
            "name": "Hot body"
        }
    ]
}
```

Temporary references are lower-camel-case identifiers used by later operations in the same proposal. References to existing entities use their numeric IDs exactly. Operation ordering is significant.

Supported operation families include:

- adding nodes, states, source terms, edges and parameters;
- assigning edge equations;
- updating existing nodes, states, edges and parameters;
- removing entities.

The schema describes transport structure. `src/assistantOperations.mjs` performs semantic preparation and checks ownership, references, symbols, values, shapes, directionality and equations.

### Clarification contract

A provider that judges a request ambiguous or missing required information may return a clarification instead of a proposal:

```json
{
    "responseKind": "clarification",
    "question": "Which node should I update?",
    "suggestions": ["Battery module", "Enclosed air"]
}
```

`suggestions` is optional and capped at five short strings. A clarification carries no operations, so it never reaches `applyAssistantProposal` or native validation — the registry returns it to the renderer directly, which shows it and waits for the user's reply. The reply becomes a new request, sent together with the conversation history described below so the provider has the original request and its own question in context.

## Repair after the native validator

The registry's own repair (below) sees only what it can check itself. The renderer prepares the proposal and runs the native validator afterwards; when either rejects it, it asks once more, in the same request, with `generateProposal(…, repair)` (`{ error, proposal }`), which the main process passes to the registry as `initialRepair`: the first attempt then already carries the correction, and the progress says the model is fixing the proposal (`fixingProblems`). The error sent is the problems as the panel lists them, each naming the node or relationship it is about (for a relationship to a node with no states, the validator's own message names the node). Whatever comes back is prepared and validated again and shown as it is; there is no second round. A proposal the native validator could not check at all (no engine) is not sent back.

## A reference to an earlier proposal

`generateProposal(…, repair, reference)` takes an earlier proposal (`{ summary, assumptions, operations }`, at most 60,000 characters as JSON) the person asked the model to draw on (**Ask about this** in the panel). The main process appends it to the request, after the request's own 8,000-character check, as a `REFERENCE PROPOSAL` the model is told to adapt to the current model context: to refer to the entities the context has, by their own ids, to use temporary refs for anything new, and to copy no id the context does not have. A repair round sends the same reference again. The history keeps the turn's reference by its summary.

## Automatic repair

Provider output is untrusted. When a proposal is malformed or fails structural validation, the registry can send the provider:

- the original user request;
- the unchanged model context;
- the rejected proposal when it could be parsed;
- the precise validation error.

The provider must return a complete replacement proposal, not a patch or explanation. Repair attempts are bounded to prevent unending requests, unexpected cost and repeated low-quality output.

Only output the model itself got wrong is repaired: JSON that does not parse (`invalidProposalJson`), no text at all (`emptyProviderOutput`), or a proposal the validator rejects. Network errors, authentication errors, insecure endpoints, timeouts and malformed transport (a non-JSON HTTP body or stream, `invalidProviderResponse`) are not repaired by the model. They require an environmental or configuration change.

A clarification response is not repaired against the operation schema — it isn't an operation proposal to begin with, and asking again isn't a malformed-output condition. The registry returns it as soon as its own light shape check (a non-empty question, and string suggestions if present) passes.

## Streaming, progress and timeouts

Every adapter asks its provider to stream the reply (server-sent events for the OpenAI-compatible providers and Gemini, newline-delimited JSON for Ollama) and falls back to reading a plain JSON body when the server does not stream. `src/aiStreaming.mjs` reads the stream; each adapter reports what arrives through an `onEvent` callback as `{ type: 'thinking' | 'output' | 'activity', text }`. The adapter still returns one complete proposal, and the registry still validates it as a whole: streaming changes what can be seen and when a request is judged stuck, not what is accepted.

Reasoning is shown only where the provider sends it: `reasoning_content` or `reasoning` on OpenAI-compatible streams, `message.thinking` from Ollama, and parts marked `thought` from Gemini (which sends none unless asked, and Konjugate does not ask, because models without thinking support reject the option). The model's output, which is the proposal JSON as it is written, is always available.

The registry turns those events into a progress snapshot (attempt, stage, character count, and bounded tails of the reasoning and the output) and passes it to the optional `onProgress` callback. The main process sends the latest snapshot to the panel a few times a second over `aiProgress`; the panel shows it as plain text, never HTML.

A configuration's timeout is how long the model may stay silent, not how long a request may take. `src/aiRequestTiming.mjs` restarts that clock on every progress snapshot, including the start of each repair attempt, so a model that keeps producing output is never cut off by it and a repair does not share one deadline with the attempts before it. A fixed maximum of 20 minutes for the whole request still ends one that never finishes. The silence timeout reports `requestTimedOut` with a message that says which limit was reached.

## What a request costs

A request is the same instructions every time (the task, the equation rules and the operation schema: about 2,700 tokens with the schema, of which the schema is about 1,500), then the conversation's last turns, then the model summary (about 300 tokens for a typical example model, 1,200 for the largest) and the request. For most models the fixed part costs more than the model itself, so it is built to be cheap to repeat:

- **It comes first.** `assistantInstructions(schema, { includeSchema })` is the fixed part and `requestPrompt(context, request, repair)` the rest (`proposalPrompt` joins them for a provider that takes one text). Every adapter sends the instructions first, as the provider's own system instructions where it has them (a system message for OpenAI-compatible APIs and Ollama, `systemInstruction` for Gemini, `system` for Anthropic, `instructions` for ChatGPT plan usage, `--system-prompt` for Claude Code), then the turns, then the request. A prefix that repeats is what providers cache and charge less for: OpenAI and Gemini cache long prefixes by themselves, Anthropic's adapter marks the instructions with `cache_control`, and Ollama starts sooner on a prompt whose start it has already processed. A repair round shares the same prefix.
- **The schema is sent once.** Where the provider enforces the schema (OpenAI's and ChatGPT's JSON schema format, Anthropic's structured outputs, Claude Code's `--json-schema`, and Ollama's `format`), it shows it to the model itself, so the instructions leave it out (`includeSchema: false`) and say the response must match the schema the request enforces. A fallback that drops the enforced format (on an HTTP 400 about the schema) puts the schema back in the text. Providers that only take plain JSON mode (Gemini, NVIDIA, Hugging Face, OpenRouter, the Copilot CLI) always have it in the text.
- **Ollama takes the schema as its format.** Ollama is given the schema as `format` (structured outputs, through `claudeOutputSchema`), so its instructions leave the schema out, about 1,500 of the 8,192 tokens its window holds. If Ollama answers HTTP 400 or 500 about the format, schema, grammar or JSON (an older Ollama, or a model whose vocabulary cannot follow it), the request is asked once more with `format: 'json'` and the schema in the instructions, as before. This has not been measured on a real local model yet, so speed and answer quality with the schema enforced still need checking. The window stays at 8,192 tokens, since changing `num_ctx` makes Ollama reload the model.
- **The rules come from the assistant's coverage.** The instructions are assembled from the rules in `src/assistantCoverage.mjs` (`assistantRules`: the task, reading the model, relationship arrays, several equations, equations, Rates and Updates, resets and kicks, subsystems and components, and Write it in C++), where each project field the assistant makes or reads names the rule that tells the model about it ([The assistant keeps up](proposals/assistantDriftCheck.md), stage 2). A hosted model is told every rule, the same for every request, which is what its provider caches. Ollama is told the task, reading the model and the equation rules always, and each other rule only when the model it works on holds the feature (an Update, a reset, a relationship array, a relationship with several equations, a subsystem or a component it may place, a program being written in C++) or the conversation's requests name it in English words ("bounce", "every step"), about 1,400 tokens in place of 3,000; the rules stay the same while the model and the conversation do, so Ollama keeps its work on the prompt's start. The MCP server serves the same rules, but the task and Write it in C++, with where new nodes go, as `konjugate://rules/equations`.

### What each request used

Every adapter reports what a request used, as its provider says it, through an `onEvent` of type `usage`, once for each attempt (from the last report in a stream, since some providers repeat running totals): `src/assistantUsage.mjs` reads each provider's own shape (`usageFrom.chatCompletions`, `responses`, `anthropic`, `gemini`, `ollama`, `copilot`) into `{ inputTokens, cachedInputTokens, outputTokens, costUsd, premiumRequests }`. The OpenAI adapter asks for it (`stream_options.include_usage`); the other OpenAI-compatible providers are read when they report it unasked (OpenRouter does, with its cost) and are not sent an option they may refuse. Claude Code's result carries usage and its own cost estimate at API prices; the Copilot CLI's carries premium requests.

The registry adds up every attempt of a request, repairs included, and tells `onUsage(total)` once the request ends, answered or failed; the main process returns it with the answer or the error, and the preload's `generateProposal(…, options)` tells `options.onUsage`. The panel shows it under the turn ("2.8k tokens in (2.6k cached) · 310 out"), with a cost only where the provider reported one (no price tables, since prices change), Claude Code's as an estimate at API prices, and the plan a subscription's usage counts against. The history keeps it with the turn, and History shows each conversation's total.

### Another answer

Regenerate sends the same request, model summary and earlier turns again, with `alternatives: { earlier, note }` (the proposals not taken, at most five, and what should be different). The main process appends them to the request (`alternativesPrompt` in `src/aiRemoteProviders.mjs`, bounded like a reference proposal) and passes `vary: true` to the registry and the adapter. Ollama, which otherwise runs at temperature 0 so that the same request repeats, uses 0.8 for that request; hosted providers vary on their own, and the note and the proposals not taken steer them away from a near copy. The renderer keeps each answer as a version of the turn (`versions`, each with its reply, usage, note and model, and `version`, the one chosen), runs the usual checks and the one repair round on it, and puts the chosen version in the turn's `reply` and outcome, which is what later requests are told of the turn. A regenerate counts the whole turn's usage, all versions together. A regenerate may name another of the person's configurations (Try with): that request goes to it, the confidential-project question asks about its provider, and the version's `model` names it; the panel's own choice does not change. An earlier turn is regenerated in a fork made from the turn before it (`forkAssistantConversation(..., { regenerate: { note } })`): the fork gets the turn again with its versions as they were, and then the same regenerate runs on it as on a last turn. For a fork in a new window, `assistantForkInNewWindow` takes `regenerate: { conversationId, turnId, note }`, checks that turn is kept, and the new window reads it from the history.

### Reusing an exact earlier answer

Before a request is sent, the panel computes a key for it: the SHA-256 of the request, the model summary, the recent turns sent with it, the proposal it is about (**Ask about this**) and the model configuration (its id, provider and model). Each kept turn holds its key. The history's `findAnswer(key)` looks across all conversations for the newest turn with that key. If that turn's answer was proposed, applied or a question, the panel shows the answer again, prepared and checked against the model open now like any reply, and sends nothing. If the answer was discarded or rejected, nothing is reused, because the person or the checks turned it down. The reused turn records where its answer came from (`reusedFrom`) and has no usage. Its caption says when the answer was given and offers **Ask the model instead**. That sets the reused answer aside (kept as discarded, and left out of the turns sent to the model) and sends the request, once, without looking for an earlier answer. The new answer is newer, so it is the one reused next time. The web edition keeps no history, so it reuses nothing.

### What the model is told

`summarizeDocumentForAssistant` describes every node, with its states and its own source terms (each term's equation and parameters), and every relationship, with its endpoints, its equation, the state it writes (`outputStateId`) and its parameters (id, name, symbol, value, unit, and `mode` when it is not constant). It also lists the shared parameters. That is what lets a request change existing physics, such as "double the convective heat transfer coefficient" (`updateParameter` on the id it was told) or a rewritten equation (`setEdgeEquation`), rather than only add to it. A source term or relationship written as a program says `program: "cpp"` or `"python"`; its source is never sent. An equation longer than 600 characters is cut and marked "(cut)".

It also says what is an Update ([Project schema](projectSchema.md), "Rates and updates"), as the engine reads the file: a state the engine sets each step rather than integrates says `kind: "update"` (a Rate says nothing, to keep the description short), a node holding one says `updates` (`"oncePerStep"` or `"settle"`, and `updatesLimit` when it is not the default), and a relationship with several equations lists them as `equations` (each with its `outputStateId`) and its `definitions`, in place of one equation; `setEdgeEquation` refuses such a relationship, since one equation in their place would drop the others and still be a valid model. A parameter linked to a shared one is described with the shared value and mode, which are what it runs with, and its `sharedParameterId`; `updateParameter` refuses to change its own value or mode and says to change the shared one.

The proposal can make Updates: `addState` and `updateState` take `stateKind` (`"rate"` or `"update"`), `addSourceTerm` takes `setsValue`, and `updateNode` takes `updates` and `updatesLimit`. In a model that says no kinds, a proposal that says one first makes the model say every state's kind as the engine reads it now, every node holding an Update settling (`sayKinds` in `src/ratesAndUpdates.mjs`, as the canvas does), shown as the proposal's first change: one state saying its kind would otherwise change how the engine reads the whole file. A source term may declare its own parameters (`addSourceTerm`'s `parameters`), `addSharedParameter` makes a project-level parameter, and a parameter of a relationship or a source term links to it with `sharedParameterRef`. Removing a shared parameter leaves each parameter that followed it with its value, as its own.

The proposal can make resets and additive kicks ([Project schema](projectSchema.md), "Resets at events" and "Additive kicks"; [The assistant keeps up](proposals/assistantDriftCheck.md), stage 1). `addReset` names the Rate state it sets (`stateRef`), its condition (`when`) and its new value (`value`) in LaTeX, and its own `parameters`; with `edgeRef` it is the relationship's, sets a state of either end (its `role` worked out from the state), reads both ends in the names the relationship's equation uses, and its parameters go to the relationship. `updateReset` rewrites a reset's condition or value (with `parameters` for any new symbol they read, as in `addReset`), `removeEntity` removes one, and `updateParameter` changes a node's reset's parameter. They are built as the canvas builds them (`resetFromFields` and `relationshipResetFromFields` in `src/resets.mjs`), and the file's `requires` gains `"resets"` (and `"resetCrossings"` when a condition crosses) as the canvas writes it, losing them with the last reset. A reset of an Update, of a node a program or an FMU gives, of a state neither end has, or with a condition or a value it cannot read is refused with the reason, which goes back to the model. A state with a reset cannot be made an Update, by `updateState` or by a term setting its value, which is refused saying to remove its resets first. Moving a relationship to another node takes its resets with its equation, since both read and set its ends by role. Removing a state takes the resets that set or read it; removing a parameter a reset reads leaves the reset unread, for validation to name, as a source term's equation is. The model context lists each node's and relationship's resets (`id`, `role` for a relationship's, `state`, `when`, `value`, the node's reset's `parameters`) and says `adds: true` of a kick. What the model is told is the resets rule in `src/assistantCoverage.mjs`, given to the MCP server's agents as well.

The proposal can group nodes and place components ([Subsystems](subsystems.md); [The assistant keeps up](proposals/assistantDriftCheck.md), stage 3). `addSubsystem` groups nodes that are all in one place into a new subsystem, which at the top becomes an instance of a component of its own, as Create subsystem makes it; `updateNode` moves a node with `subsystemRef` (null for the top) and `addNode` puts a new one in a subsystem; `removeEntity` deletes a subsystem with everything in it and the relationships to it, or with `keepContents` dissolves it, its nodes and subsystems going to its parent. `placeComponent` places an instance: another instance of one already in the model (`instanceOf`, Place another instance), or one the host offers (`component`, by the id MODEL CONTEXT's `components` gives it), linked to where it came from unless `copy`, and refused when it contains the model through its links. The panel offers My library's components (`library:<entry id>`), read again before each request; the MCP server offers the component files in its folder (`file:<name>`), and for a project open in the app, the app's library. `updateSubsystem` renames a subsystem, gives an instance a definition of its own (`separate`, which also ends a link), and sets its exposed parameters (`parameters`, each by its `key`: a `value`, a `sharedParameterRef` to follow, or `default`); `exposeParameter` exposes a parameter used inside, as the card's Expose a parameter does. Every one goes through `src/components.mjs`, as the canvas's do, and after the last operation the applier brings the instances in step (`syncDefinitions`) as the canvas would: a change inside one instance is carried to the others and the proposal says so ("Also changes “Heater unit 2”, the same component as “Heater unit”"), two instances of one component changed differently are refused, and so is any change inside a linked component (not being edited here), naming the file (Open in new window) or the library entry (Edit component) where it is changed and that `separate` makes a local copy. The model context gives each node in a subsystem its `subsystem`, and lists the subsystems: each one's parent, and for an instance how many instances share it (`instances`, when more than one), where a linked one lives (`linked`), the states its ports offer and its exposed parameters with this instance's value or the shared parameter it follows. What the model is told is the subsystems rule in `src/assistantCoverage.mjs`, given to the MCP server's agents as well. Placing the bundled templates of the Component library (a node, a relationship, an assembly) is not one of these: a component here is a subsystem's.

### Large models

A large model is described to the model only in part, so that it fits a local model's small window (Ollama runs with 8,192 tokens, and the instructions take most of it) and a hosted model is not charged for nodes the request is not about. `focusAssistantSummary(summary, { request, selectedIds, referenceIds, budget })` in `src/assistantOperations.mjs` leaves a summary under its budget as it is: 6,000 characters for a local model and 30,000 for a hosted one (`assistantContextBudget`), so every example model goes whole. Over the budget, the nodes in focus are described in full, with their states: those the request names (the whole name, all its words, or a word that at most two nodes' names have, such as "battery" but not "segment"; or a node type, as in "every water segment"), those selected on the canvas, and those the referred proposal (**Ask about this**) touched, by node, relationship or state id. The relationships touching them are described in full too, along with the nodes at their other ends, since a relationship's equation reads its endpoints' states. Every other node is listed by id, name and type, and every other relationship by id and endpoints. If that is still over the budget, the other relationships are left out, then the other nodes' types, then the neighbours, and finally everything is listed briefly. The summary then carries `abridged`, which tells the model what was left out and that it should ask a clarification rather than guess a node's states, and gives the counts. The turn keeps `described: { nodesInFull, nodes }`, and the panel shows it under the turn ("3 of 84 nodes described in full"). Measured on the 40-segment counterflow heat exchanger (84 nodes, 162 relationships, 92,000 characters whole with its equations and parameters), a request naming one segment sends about 5,900 characters to a local model and 15,000 to a hosted one. A request about much of the model sends about 5,300 and 13,000. A node listed briefly leaves out its source terms, and a relationship listed briefly leaves out its equation and parameters.


GitHub Copilot accounts. Each account Konjugate keeps for the Copilot CLI is a `COPILOT_HOME` of its own, `<userData>/copilotAccounts/<uuid>`. The CLI keeps the token in the system's credential store, keyed by host and login (observed with Copilot CLI 1.0.117: service `copilot-cli`, account `https://github.com:<login>`), and names the folder's account in its `config.json` (`lastLoggedInUser.login`, after `//` comment lines). `copilotLogin(folder)` reads only that login, never the token. Tests on 2026-11-29 with two GitHub accounts showed that a folder signed in as one login runs as that login, but a folder that names no login still runs, as some login the credential store holds. So an account is listed only once its folder names a login. A sign-in that does not finish, or names no login, or names a login Konjugate already has (`toolAccountAlreadyKept`), is deleted. With no account kept, requests run without `COPILOT_HOME`, as the terminal's Copilot CLI, as before. The CLI has no command to sign out: `-p /logout` is sent to the model as a prompt. So `removeAccount` deletes only the folder, and the provider's `removalNote` tells the person to revoke the login at GitHub. Copilot reports no plan usage, so the panel's line under the prompt shows only its account choice.


Choosing a vendor tool's model. A provider with its own list of models (`knownModels`: Claude Code's fixed `default`, `fable`, `opus`, `sonnet`, `haiku`, each an alias Claude Code resolves to the latest of its kind; or a function, for the Antigravity CLI's `default` and the models `agy models` listed last) lists them in its descriptor's `models`. The panel offers them as **Model** on the line under the prompt. The choice is kept by the app (`toolAccountChoices[provider].model`, through `aiSetToolAccountChoice(provider, 'model', name)`), the renderer passes `model` with `generateProposal`, and the main process sets `configuration.model` from it for that request. The configuration's own model is where the choice begins. The turn's `model.model` and the reuse key follow the chosen model. Changing the panel's model, or its configuration, no longer starts a new conversation, since each request carries its recent turns. When a conversation's turns came from more than one model, each turn says which.


The model that answered. A request may name an alias (Claude Code's `fable`, `default`) or a model whose replies name a dated version. Every adapter reports the exact model it was answered by as an `onEvent` of type `model`:
- Claude Code: the `model` of its first stream line (`system`/`init`).
- Antigravity CLI: the `model` of its `init` event, when it names one.
- OpenAI-compatible APIs and Ollama: a chunk's `model`.
- Gemini: `modelVersion`.
- Anthropic: the final message's `model`.
- ChatGPT: the completed response's `model`.

The registry tells it with what the request used (`onUsage(used, { answeredBy })`), the main process returns it as `answeredBy`, and the preload's `generateProposal` tells `options.onModel`. The turn keeps it as `model.answeredBy` (and each version its own), shown through `modelDisplayName` in `src/assistantModelNames.mjs` ("claude-fable-5-2" reads "Claude Fable 5.2"). The line under a turn shows it whenever it says more than the model asked for. What each short name stands for is also read before anything is asked. Claude Code's provider has `resolveModels({ account })`, which runs the local `/usage` command once for each name (`--model fable`, and without `--model` for the plan's default) and reads the `model` of each run's first line. Observed with Claude Code 2.1.332: `num_turns` 0 and `total_cost_usd` 0, so the model is asked nothing; on a Team and a Pro plan, `default` was `claude-opus-5-5` and `fable` `claude-fable-5-2`. Over IPC it is `aiResolveModels(provider, account)`. The panel reads it for the account asked with when the menu is shown and the last reading is missing or older than a day, and keeps it per provider and account (plans have different defaults) on the computer (`localStorage` `konjugate.assistant.resolvedModels.v2`), together with what each answer reports. So the Model menu reads "Fable 5.2" without a hard-coded list that would go stale. In the panel, models are named shortly ("Claude · Online", without "(through Claude Code)"), the account menu by email, and the account under a turn only when the conversation has more than one.

### When a request fails

`assistantFailureActions({ code, message })` in `src/assistantFailure.mjs` decides what the panel offers after a failed request:
- a sign-in no longer accepted (`toolNotSignedIn`, `signInExpired`, `credentialRequired`, `toolAccountNotFound`, HTTP 401 or 403) offers **Sign in again**;
- a plan's limit reached (`planLimitReached`) holds **Try again**, with when the limit resets taken from the message;
- a failure that may pass (connection, timeout, HTTP 429 or 5xx, a malformed answer) offers **Try again**;
- **Ask with another model** is always offered.

Claude Code's limit messages ("Claude AI usage limit reached|<epoch>", "5-hour limit reached ∙ resets 3pm") are recognised by `claudeLimitReached` and reported as `planLimitReached`, with the reset in the person's time where Claude Code gave a moment.

An error's own fields do not cross Electron's context bridge, only its message. So the preload's `generateProposal` tells `options.onFailure({ code, message })` before it throws.

`plainAssistantError(message)` turns a provider's HTTP failure into a plain headline (busy, too many requests, sign-in or key not accepted, unknown model, a problem answering), and keeps the provider's own words, with any JSON body read, as the detail shown folded away. A request that fails before any answer is kept as a turn with an `error` outcome, recorded with the model and account it asked. `assistantModelHistory` leaves such turns out of what later requests send. The card then shows only the failure and its actions (`setAssistantCardMode('failure')`: no Changes, no Apply, **Dismiss**). Each turn keeps the id of the conversation it was written in, so an update that comes right after a first turn's write, while that conversation is still being made, goes to the right one. `requestAssistantProposal({ configurationUuid, account })` asks another model or account for one request. The turn records that model and account, and the reuse key and the model description follow it.

## Conversation history

The renderer keeps a bounded window of the last five exchanges, each a compact `{ request, outcome }` summary rather than the full proposal JSON, and sends it with every `generateProposal` call as `history`. Adapters fold it in however suits their API: `openAICompatibleProvider` expands it into real alternating `user`/`assistant` messages ahead of the current turn; `ollamaProvider` and `geminiProvider`, which only ever send one text blob, prepend a `CONVERSATION SO FAR:` block instead.

## Adding a provider

A provider adapter supplies an identifier, display metadata and supported operations. A typical adapter has this shape:

```javascript
{
    id: 'exampleProvider',
    name: 'Example Provider',
    defaultEndpoint: 'https://api.example.com',
    defaultTimeoutSeconds: 60,
    credentialRequired: true,
    locality: 'online',
    async listModels({ configuration, credential, signal }) {},
    async testConnection({ configuration, credential, signal }) {},
    async generateProposal({ configuration, credential, context, request, history, repair, signal }) {}
}
```

Provider identifiers use lower camel case. Adapters should honour the supplied abort signal, avoid logging credentials, bound error content and return plain serialisable data.

`generateProposal` must return a parsed proposal object, or a clarification object (see above) when the request is ambiguous or underspecified. It should request JSON output through the strongest portable capability offered by the provider. Host validation remains mandatory even when a provider claims strict structured output.

Register the adapter through `createRemoteAIProviders`, then add tests covering:

- the default endpoint;
- authentication headers;
- discovery response conversion;
- generation request structure;
- malformed provider responses;
- missing credentials;
- insecure remote endpoints;
- cancellation and timeout behaviour;
- proposal repair.

## Security rules

Provider changes must preserve these invariants:

1. Persisted credentials never cross into renderer-visible configuration data.
2. Credentials are not written to logs, proposal errors or model context.
3. An endpoint may be HTTPS or plain HTTP at any address, since Ollama has no HTTPS of its own and is often reached on the person's own network. Where an endpoint is is read from its address alone (`src/endpointReach.mjs`): Settings flags one on the internet that is unencrypted or is an Ollama, and a project marked confidential asks before it goes to an Ollama on the internet, as before any hosted provider.
4. Provider output is treated as untrusted data.
5. No proposal mutates the active model before host and native validation. A clarification response never reaches that path at all.
6. The user explicitly approves the final proposal.
7. Cancellation and timeouts release request state, and progress text is shown as text.
8. Draft testing does not persist configuration fields or credentials.
9. Signing in happens in the person's own browser, never a window of the app's; the loopback listener answers only its callback with the `state` it sent, and closes when the sign-in ends.

## Testing

Provider adapters use mocked fetch implementations in `tests/aiRemoteProviders.test.mjs`. Registry dispatch, validation, repair and redaction are covered in `tests/aiProviderRegistry.test.mjs`. Secure configuration behavior is covered in `tests/aiConfigurationStore.test.mjs`. The Electron interaction suite verifies configuration management and proposal review across the IPC boundary.

The mocked tests cannot show that a provider's real behaviour still matches them. `KONJUGATE_AI_KEY=... node scripts/checkAIProvider.mjs <provider> <model>` sends one request through the same registry and adapter code to the real service and reports what it saw: whether the request was accepted, whether the reply streamed, whether the provider sent reasoning, how many attempts it took, and whether the proposal passed validation. The key comes from the environment, never an argument, and is never printed.

## Evaluating a model

`node scripts/evalAssistant.mjs <provider> <model>` scores a provider on the assistant's actual job, through the same registry and adapters as the app, and is how a model, a prompt change or a fine-tune is compared with another. The cases, assertions, reference answers, error-direction report, request pools and commands are specified in [Model assistant evaluation harness](assistantEvaluation.md), and the plan that motivates it is in [An embedded model for the assistant](proposals/embeddedAssistantModel.md).
