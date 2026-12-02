---
type: Proposal
title: "The best model a person has access to, with the least setup"
description: How the model assistant can use the models people already pay for or can reach — a Claude subscription through Claude Code, a ChatGPT plan through Sign in with ChatGPT, a Copilot subscription, OpenRouter and Hugging Face sign-in, local models — by detecting what is there, installing a vendor's own tool when needed, and signing in through the vendor's own flow; what each vendor's terms allow, where Anthropic's documentation is unclear, how a desktop app that shows Claude logins does it, and a staged plan.
tags: [proposals, assistant, providers, oauth, credentials, settings, claude-code]
status: draft
implementation: partial
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# The best model a person has access to, with the least setup

## The requirement

A person should be able to use the best model they already have access to through Konjugate, and getting there should be easy. Today every hosted provider needs an API key: create a developer account, add a payment method, make a key, paste it into **Settings › Model assistant**. Most people who would use the assistant never do that, but many already pay for a chat or coding subscription (Claude, ChatGPT, GitHub Copilot) or already have one of the vendors' tools installed.

So the assistant should:

1. **Find what the person already has**: a signed-in Claude Code, Copilot CLI or Codex, an Ollama with models, configurations saved before.
2. **Offer the best of it first**, with a one-click way to use it.
3. **Install what is missing**, when the vendor's own tool is the only allowed way in, with the person's consent and without sending them to a terminal.
4. **Sign in through the vendor's own flow** in the person's browser, never through a form of Konjugate's.
5. **Fall back to an API key** for everything else, as today.

What is allowed differs a great deal between vendors; this proposal records what each allows (checked on 2026-11-27 and 2026-11-28 against the vendors' own pages unless marked otherwise) and builds the design around it. It extends the existing [Model assistant provider architecture](../aiProviderArchitecture.md).

## What a person may have, and how Konjugate can use it

| What the person has | Best way in for Konjugate | What it costs them | Allowed? |
| --- | --- | --- | --- |
| A Claude subscription (Pro, Max, Team…) | Their own Claude Code, unmodified, signed in through Anthropic's flow; Konjugate runs it in print mode | Their Claude plan's limits | Unclear; needs a written answer from Anthropic (below) |
| A ChatGPT Plus or Pro plan | **Sign in with ChatGPT**, *ChatGPT plan usage*: Konjugate signs in directly and calls the Responses API | Their ChatGPT plan, within a weekly limit per app | Yes, documented for open-source, locally run apps; a preview; eligibility to confirm |
| A GitHub Copilot subscription | The Copilot CLI (or GitHub's Copilot SDK) in programmatic mode, signed in through GitHub's flow | One premium request per prompt from their monthly allowance | Licence allows shipping it inside an app; no clause found on apps invoking it; to confirm |
| A Google account | An API key from Google AI Studio (has a free tier) | Free tier, or their Cloud billing | Yes. Using Gemini CLI's sign-in from another app is **forbidden**; running the unmodified Antigravity CLI headless is allowed (see [Gemini](#gemini)) |
| An OpenRouter account, or willing to make one | **Sign in with OpenRouter** (OAuth with PKCE); reaches Claude, GPT, Gemini, Llama and more | Their OpenRouter credits | Yes, self-serve |
| A Hugging Face account | **Sign in with Hugging Face** (`inference-api` scope) | Their Hugging Face account | Yes, after registering a free OAuth app |
| A capable computer | **Run a model on this computer** through Ollama (built) | Nothing | Yes |
| A developer API key from any provider | **Use an API key…** (built for OpenAI, Gemini, NVIDIA, Hugging Face; Anthropic to add) | Their API billing | Yes |

## Vendor by vendor

### Anthropic

#### What the documentation says

Anthropic's Claude Code *Legal and compliance* page, under *Authentication and credential use*:

> OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications.

> Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow.

The same page allows something narrower. An end user may sign in to "the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code". Preinstalling or running Claude Code in a product "requires agreeing to our Commercial Terms of Service" and these conditions: the binary "must not be modified"; the product must not "remove, disable, or restrict any authentication method built into it"; it "may not pay for, resell, or intermediate Claude usage on their end users' behalf", each end user authenticating with their own key, subscription or cloud-provider credential; and it may say "in plain text, that your product has Claude Code preinstalled or that it runs Claude Code" but may not use Claude Code's or Anthropic's names or logos as part of its own product or feature names. Questions go to Anthropic's sales team.

Anthropic offers no "Sign in with Claude" OAuth for other developers' apps. Enforcement against third-party tools using subscription tokens began in January 2026 and the policy text was tightened in February and April 2026 (reported by the press; Anthropic's own announcement was not found).

#### How a desktop app shows Claude logins and usage

Orchestrator, a desktop app that runs several coding agents, lists Claude accounts with their plan, a five-hour session meter and weekly meters (the same figures as claude.ai's own usage page), and offers **Sign in again**, **Make default** and **Log out**. It does this without a Claude.ai login of its own:

- **Signing in** runs Claude Code's own `claude auth login`, with `CLAUDE_CONFIG_DIR` pointing at a folder per account. The browser sign-in is Anthropic's flow and the login is kept by Claude Code (in the keychain, keyed by that folder); Orchestrator never receives the OAuth tokens.
- **Who is signed in** comes from `claude auth status`, which reports the email, plan and organisation.
- **The meters** come from Claude Code too: Orchestrator starts the CLI in stream-JSON mode and sends a `get_usage` control request; the CLI reads the limits with its own login and Orchestrator only sees the answer. That is why the weekly meter matches claude.ai exactly.
- **Agents** are the unmodified binary from Anthropic's official installer.

That is the "unmodified Claude Code binary ... where a platform hosts Claude Code" allowance, not a contradiction of the ban on offering Claude.ai login. One part is less clear: it also accepts a token from `claude setup-token` (a long-lived subscription token Anthropic documents for CI and scripts), stores it in the account's folder and passes it to the binary as `CLAUDE_CODE_OAUTH_TOKEN`, which sits awkwardly next to "may not collect, store, or intermediate ... session tokens".

#### Where the documentation is unclear

The pages agree on the main point: a third-party app may not run its own Claude.ai sign-in or call Anthropic with a subscription token. They are unclear at the edges:

1. **The Agent SDK and the binary.** Products "using the Agent SDK" must use API keys, yet the SDK works by running the Claude Code binary, and a platform that hosts the unmodified binary may let people sign in with their subscription. Where "hosting Claude Code" ends and "building a product on the SDK" begins is not defined.
2. **Storing a setup token.** `claude setup-token` exists so a subscription can be used outside an interactive session, but storing someone's token for them reads as "store ... session tokens".
3. **Automation.** The consumer terms forbid access "through automated or non-human means" except with an API key "or where we otherwise explicitly permit it"; setup tokens for CI and scripts are such a permission, but the line between a person's own script and a product is not drawn.

Konjugate's use falls on point 1. Orchestrator hosts Claude Code as the agent a person works with; Konjugate would use Claude Code as the model behind one of its own features, which is closer to "a product that interacts with Claude's capabilities". The risk of guessing wrong falls on the people using Konjugate: Anthropic says it may enforce "without prior notice", and enforcement has meant refused requests and suspended accounts. The bridge was first built switched off for that reason; the maintainer then chose to offer it (2026-11-28), as Orchestrator does. If Anthropic says no, it is taken out, and Claude stays reachable through an Anthropic API key and through OpenRouter.

#### What the Claude Code bridge would do

From Claude Code's CLI reference and setup pages:

- **Install** (when missing, after the person agrees): Anthropic's native installer (`curl -fsSL https://claude.ai/install.sh | bash` on macOS and Linux, `irm https://claude.ai/install.ps1 | iex` on Windows) puts it in `~/.local/bin` and `~/.local/share/claude` without administrator rights and keeps it updated in the background. Konjugate runs the installer as published (it does not download, repackage or pin the binary itself), shows its progress, and leaves updates on. An existing installation from Homebrew, WinGet, a Linux package or npm is used as it is.
- **Sign in**: `claude auth login` opens Anthropic's sign-in in the browser; `claude auth status` (JSON, exit code 1 when signed out) gives `authMethod` (`claude.ai` for a subscription), the email, plan and, from v2.1.318, `loginExpiresAt`. Konjugate stores nothing: the login stays where Claude Code keeps it. Konjugate does not offer the setup-token route.
- **Generate a proposal**: `claude -p` with `--output-format stream-json --verbose` (for the progress the panel shows), `--json-schema` with the proposal schema (the result arrives in `structured_output`, which may be missing, so the host validates as it does for every provider), `--tools ""` so the model can use no tools, `--system-prompt` with the assistant's prompt, `--max-turns 1`, `--model` when the person chose one (otherwise the plan's default), and `--safe-mode` in an empty working directory so the person's own CLAUDE.md, hooks, skills and MCP servers do not enter the request. `--bare` cannot be used: it never reads the subscription login.
- **Show the plan and limits** through the `get_usage` control request, as Orchestrator does, so a person sees how much of their plan the assistant is using.
- **Naming**: the configuration is shown as "Claude (through Claude Code)", which is the plain-text description the terms allow.

### OpenAI

OpenAI's *Sign in with ChatGPT* has two parts. Identity sign-in is "currently available to selected commercial partners through a limited trial". *ChatGPT plan usage*, which lets an app spend the person's ChatGPT plan instead of a developer's API key, "is available to all open-source partners and selected private clients", and its documentation is written for "open-source and locally hosted apps"; paid or remotely hosted apps are sent to an interest form. Konjugate is MPL-2.0 and runs on the person's computer, which is the case described, but the documentation does not say how an open-source project becomes a "partner", so eligibility is confirmed before building.

This is OpenAI's sanctioned route, and it needs no tool installed: Konjugate signs in and calls the API itself. From the documentation:

- A public client with PKCE (`S256`), no client secret and no partner API key.
- No registration in advance: the first authorization request uses `client_id=dynamic_agent_client` with a stable `ext_agent_host_id` the app chooses and keeps, and `agent_name_hint=Konjugate`; the callback returns an issued client ID (`oaiapp_…`) the app stores and uses from then on.
- The redirect is an HTTP listener on `127.0.0.1` (not `localhost`) started before the browser opens; the port may change between sign-ins, the scheme, host and path may not.
- Scopes `offline_access resource.invoke chatgpt.tokens.use.direct` with `resource=https://api.openai.com/v1`. A sign-in that did not grant `chatgpt.tokens.use.direct` cannot be used; `error=access_denied` at the callback means plan usage is not enabled for that person.
- Requests go to `POST https://api.openai.com/v1/responses` with the access token as a bearer token, `store: false` and `stream: true`, success only on `response.completed`; models from `GET /v1/models` with `visibility == "list"`. Not ChatGPT's own `backend-api`. The preview has no hosted tools (file search, code interpreter), which the assistant does not use.
- A plan limit arrives as `response.failed` with `subscription_sharing_usage_limit_exceeded` or `subscription_sharing_usage_unavailable`.

Konjugate's OpenAI adapter uses chat completions, so this needs a Responses API request path. OpenAI also documents running its open-source Codex CLI as an *app server* with such a token; Konjugate does not need that, since it only needs the Responses API. A person's existing Codex CLI login (`~/.codex/auth.json`) is not read: no page permits another app to use it.

### GitHub Copilot

A Copilot subscription is common among developers (and free for verified students and maintainers of popular open-source projects), and it reaches models from several vendors, Claude and GPT among them. The Copilot CLI's licence is not open source, but it allows redistribution, unmodified, "as part of an application or service that provides material functionality beyond the Software". It has a programmatic mode (`copilot -p`, `--output-format=json`, `--model`, and `--available-tools`/`--excluded-tools`/`--deny-tool` to give the model no tools), signs in through GitHub's own browser or device flow (`copilot login`), keeps the login in the system keychain, and each prompt uses one premium request. GitHub also documents a Copilot SDK for client applications, in which "your backend can pass each user's GitHub token when it creates or resumes an SDK session", which suggests GitHub intends apps to build on it.

No clause was found on third-party apps invoking the CLI or SDK for a person (GitHub's Copilot product terms were not read), so this needs reading and, if unclear, asking before it is built. What Konjugate will not do is what some community tools do: sign in with GitHub's device flow using another product's client ID to reach Copilot's model API directly.

### Google

Google's Gemini CLI terms say that "directly accessing the services powering Gemini CLI" from other software "is a violation of applicable terms and policies" and "may be grounds for suspension or termination of your account", naming third-party use of Gemini CLI's OAuth as the example. Free individual access and Google One plans also moved from Gemini CLI to Antigravity CLI on 18 June 2026. So Konjugate does not use a person's Google login through Gemini CLI. Antigravity's terms, read on 2026-12-02, differ: they allow running the unmodified Antigravity CLI in headless mode from another app; the [Gemini](#gemini) section assesses that. Signing in to the Gemini API with Google OAuth directly needs a sensitive scope and Google's app verification, which is not worth it while the API key path works: a key from Google AI Studio is free to make and has a free tier, so the settings page should make that path short ("Get a free key from Google AI Studio" opening the page, then a paste field).

### OpenRouter

OpenRouter's OAuth with PKCE sends the person to OpenRouter with a callback address and exchanges the returned code (with the PKCE verifier) at `/auth/keys` for an API key that belongs to the person's own account and that they can revoke. Localhost callbacks on any port are accepted, there is no registration and no client secret, and its API is OpenAI-compatible, so the existing `openAICompatibleProvider` serves it. One sign-in reaches models from every major vendor, which makes it the dependable way to reach Claude by signing in whatever Anthropic answers.

### Hugging Face

Hugging Face OAuth apps can be public (no client secret), and the `inference-api` scope grants "access to the Inference Providers ... on behalf of the user". Konjugate already has a Hugging Face adapter. One forum report says the token from a connected app did not work for inference, so the first step is a test against the real service.

## Design

The provider architecture stays as it is: credentials live in the main process, the renderer only ever sees public configuration, provider output is untrusted, and the host validates every proposal.

### Settings: what you have, then how to get more

**Settings › Model assistant** opens on **Use a model you have**, a short list of what Konjugate found on this computer, best first, each with one button:

- *Claude, through Claude Code — signed in as a…@… (Max plan)* · **Use**
- *GitHub Copilot — signed in as …* · **Use**
- *Ollama — 2 models installed* · **Use**

Below it, **Connect another**:

- **Sign in with ChatGPT**
- **Sign in with OpenRouter**
- **Sign in with Hugging Face**
- **Claude** (install Claude Code and sign in) · **GitHub Copilot** (install the Copilot CLI and sign in), for people who have the subscription but not the tool
- **Run a model on this computer** (as today)
- **Use an API key…** for every provider, including Anthropic, with "Get a free key from Google AI Studio" next to Gemini.

After any of these, Konjugate chooses the strongest model the account offers as the default and makes the configuration active, so one click gives a working assistant; the person can change the model. Each configuration shows who is signed in, the plan limit when the provider reports one, and **Sign out**. A plan-limit error says so plainly ("Your ChatGPT plan's limit for Konjugate is reached until …") and offers the other configurations, which is where a second account or provider earns its place.

### Finding what is installed

A new `src/aiDetection.mjs` in the main process looks for each vendor tool on the `PATH` and in its installer's usual places (`~/.local/bin/claude`, Homebrew, WinGet), asks its status command (`claude auth status`; the Copilot CLI's account check), and reports name, version, signed-in account and plan. It runs when the settings page opens and when the assistant has no configuration, never on a timer, and reads no credential files.

### Installing a vendor tool

A new `src/aiToolInstall.mjs` runs a vendor's published installer, only after the person presses the button, in a dialog that says what will be installed, by whom, where, and that it updates itself. It streams the installer's output into a progress line, can be cancelled, and installs into the person's own folders without administrator rights. It never downloads or repackages a vendor binary itself, so the tool stays the vendor's own, unmodified and updated by the vendor. Removing the configuration does not uninstall the tool; the dialog says how to.

### Vendor tools as providers

A *vendor tool* provider has the same shape as the others (`listModels`, `testConnection`, `generateProposal`), but its main-process side runs the tool as a child process: the prompt and schema on stdin, stream-JSON on stdout turned into the same `thinking`/`output` events the panel already shows, cancellation by ending the process, and the existing silence timeout. No credential passes through Konjugate; the tool signs in by itself. Each runs in an empty temporary working directory with the tool's customisations off and no tools available to the model, so a proposal is all it can produce.

### Direct sign-in

For OpenAI, OpenRouter and Hugging Face, Konjugate signs in itself:

- **Two kinds of credential.** `src/aiConfigurationStore.mjs` gains a sign-in record next to the API key string: access token, refresh token if any, expiry, the issued client ID where there is one (OpenAI), and the account's display name, encrypted with `safeStorage` like keys today. The public configuration gains `signedInAs`; it never carries a token. OpenRouter's sign-in produces an ordinary key and is stored as one.
- **One sign-in module.** `src/aiOAuth.mjs` generates the PKCE verifier and challenge and a `state`, starts a listener on `127.0.0.1` before opening the person's default browser with `shell.openExternal` (never a window inside the app, which providers refuse and which would let the app see the password), checks `state`, answers the browser with a short "You can return to Konjugate" page, exchanges the code, and can time out or be cancelled. A provider supplies its addresses, scopes and how to read its token answer.
- **Refresh.** Providers declare `auth: ['oauth', 'apiKey']` and supply `signIn` and `refresh`. The registry refreshes a token that expires within a minute before a call and saves the new one; a failed refresh turns into **Sign in again**, not a generic error. Redaction covers tokens as it covers keys.

### Web edition

Nothing now: the assistant is not in the web edition yet. When it is, OpenRouter's flow works from a browser with an HTTPS callback; the loopback flows and vendor tools do not.

### Tests

- A fake OAuth server in `tests/fixtures/`, like the fake Ollama server, drives sign-in, a denied sign-in, refresh, an expired refresh token, cancellation and a timeout.
- Fake `claude` and `copilot` executables answer the status, print-mode and usage requests by fixed rules, so detection, installation-free runs, streaming and cancellation are tested without the vendors.
- Provider tests check that no token reaches public configuration, errors or progress text.
- `scripts/checkAIProvider.mjs` gains signed-in configurations and vendor tools for the real-service check.

## Stages

1. **Built: direct sign-in plumbing and OpenRouter** (`src/aiOAuth.mjs`, the OpenRouter adapter, **Sign in to a provider** at the top of the settings page; described in the [provider architecture](../aiProviderArchitecture.md#signing-in-to-a-provider) and the [guide](../aiAssistantGuide.md#sign-in-to-a-provider)). An OpenRouter key is an ordinary key, so the sign-in record with a refresh token waits for ChatGPT plan usage, the first provider that needs it.
2. **Built: Anthropic with an API key**, through the Messages API with Anthropic's SDK and structured outputs, and a link to each provider's key page under **API key** ("Get a free key from Google AI Studio ›" for Gemini).
3. **Built: ChatGPT plan usage**, with the Responses API request path, dynamic registration and refresh-token rotation, as OpenAI documents it for open-source, locally run apps. Whether OpenAI counts Konjugate among those apps (it is also distributed through app stores) is still to be confirmed with OpenAI before it is announced.
4. **Built: detection and vendor-tool providers** (`src/aiVendorTools.mjs`, **Use a model you have** at the top of the settings page). The Claude Code bridge is offered to everyone (maintainer's decision, 2026-11-28): people use their own Claude Code, as Orchestrator offers it, rather than waiting for Anthropic's written answer. The question below stays open, and the risk it describes (Anthropic enforcing against the people using it) is accepted. The Copilot provider is on: GitHub's terms neither permit nor forbid an app using a person's Copilot entitlement, and GitHub's own Copilot SDK is documented for embedding Copilot "in your application" with each user's own GitHub token, which is the use made here. A signed-in Copilot run's events are read as the SDK documents them and have not been observed here.
5. **Built: installing vendor tools** from the settings page, with the person's consent in a native dialog, through the vendors' own installers (GitHub's for the Copilot CLI; Anthropic's for Claude Code, only where Claude Code is switched on), and **Sign in** through each tool's own sign-in.
6. **Built, waiting on its OAuth app: Hugging Face sign-in.** The flow is in place and offered once `huggingFaceClientId` names Konjugate's own public OAuth app on Hugging Face (redirect `http://127.0.0.1/callback`), which the maintainer registers, and after one real sign-in shows the token works for inference.

## Questions to settle before the stages that need them

- **Anthropic (stage 4, shipped without the answer by the maintainer's choice):** may a free, open-source desktop app run a person's own, unmodified Claude Code, signed in with their own subscription through Anthropic's flow, as the model behind one of its features, and install Claude Code for them with its official installer? Does Konjugate need to accept Anthropic's Commercial Terms to do so? This needs a written answer, sought by the maintainer.
- **OpenAI (stage 3):** is Konjugate an eligible open-source app for ChatGPT plan usage, given it is also distributed through app stores? (Token lifetimes and refresh are now known: an hour, and a refresh token of thirty days replaced on each use.)
- **GitHub (stage 4, answered as far as the terms go):** no clause found either way; the SDK's documentation describes this use. A signed-in run should be checked on a computer with a Copilot subscription.

## Gemini

Assessed on 2026-12-02 from Google's and OpenRouter's public pages; nothing was signed in to and no prompt was sent.

### What is there today

Gemini is reachable already, in two ways: **Use an API key…** with Google Gemini (`geminiProvider` in `src/aiRemoteProviders.mjs`, streaming from `streamGenerateContent?alt=sse`, the key in `x-goog-api-key`, **Get a free key from Google AI Studio ›**, and a hint when a 401 means an old key Google no longer accepts), and OpenRouter. The direct adapter has gaps the others do not: it asks only for JSON mode (`responseMimeType: application/json`), so the schema goes as text and nothing constrains the answer; it has no `suggestModel`, so a new configuration starts on whichever model the list names first; it shows no reasoning; and a free tier's daily quota, an HTTP 429 that lasts until the quota resets, is treated as a passing "wait a little" and retried (`src/assistantFailure.mjs`). No Gemini model has been evaluated, although `node scripts/evalAssistant.mjs gemini <model>` exists.

### The options

1. **The Gemini API with a key from Google AI Studio (built; to finish).** Setup: sign in to AI Studio with a Google account, **Create API key**, paste it. Keys made since 28 May 2026 are "auth keys"; unrestricted standard keys are refused. Cost: the Flash and mid-range models have a free tier, the most capable one has none; beyond that, paid per token through a Cloud billing account. Structured output: the API takes JSON Schema (`generationConfig.responseJsonSchema`, with `anyOf`, `$ref`, `prefixItems`, `enum`, `minimum`/`maximum`; `minLength`/`maxLength` are dropped; a very large or deep schema can be refused with HTTP 400), and streaming works with it. The operation schema would go through a reduced copy, as `claudeOutputSchema` does for Claude, falling back to JSON mode on a 400 about the schema. Function calling is not needed, since the answer is one JSON document. Rate limits are per project and shown in AI Studio; the free tier's are small and daily. Terms (Gemini API Additional Terms, effective 23 March 2026): on unpaid services Google "uses the content you submit" to improve its products and "human reviewers may read, annotate, and process your API input and output", so "do not submit sensitive, confidential, or personal information"; on paid services it does not. Also: "You may use only Paid Services when making API Clients available to users in the European Economic Area", Switzerland and the UK (for users there, unpaid use falls under the paid data terms); users must be 18 or older; and the APIs are "for professional or business purposes, not for consumer use". Each person uses their own key, so Konjugate pays for, pools and resells nothing. **Vertex AI** offers the same models through a Cloud project, under Cloud terms and with no free tier, signed in with Cloud credentials rather than a key; it adds nothing for people the assistant is for. Effort: small.
2. **Sign in with Google (OAuth for the Gemini API).** Google documents it for testing: a *Desktop app* client, the `generative-language.retriever` scope (with `cloud-platform` through gcloud), a consent screen saying "Google hasn't verified this app", and test users added by hand. Offering it to everyone needs Google's OAuth app verification for the scopes: a public home page, a privacy policy on the same domain, the domain verified in Search Console, a reason for each scope and a demo video, a review that "can take up to 10 days", and a user cap until then. The person still needs a Cloud project with the API turned on, and gets no free tier the key does not give. Effort: large and ongoing, for no gain over a key. Not recommended.
3. **The Gemini CLI as a local tool.** It is Apache-2.0 and has a headless mode (`gemini -p`, `--output-format json|stream-json`; JSON has `response`, `stats` and `error`), but no schema flag, no system-prompt flag (only replacing its whole system prompt through a `GEMINI_SYSTEM_MD` file), and tools are turned off only through its settings. Google replaced it with the Antigravity CLI on 18 June 2026: it no longer serves Google AI Pro and Ultra or free individual sign-in, and stays usable with API keys, which Konjugate already uses directly. Its terms forbid other software using its sign-in. Nothing to gain. Not recommended.
4. **The Antigravity CLI (`agy`) as a local tool, like Claude Code.** This is where a Google AI Pro or Ultra plan, and free individual access, now go. Its Additional Terms (item 6) forbid using Antigravity "directly within third-party software, tools, or services outside the official Antigravity runtime" and using its OAuth tokens or credentials elsewhere, but permit "calling it as a tool or subagent from another harness, using the Antigravity CLI in headless mode"; the FAQ answers "Yes, running the unmodified Antigravity CLI in headless mode", and forbids sharing or pooling entitlements. That is firmer ground than Claude Code's. Headless mode: `agy -p` with `--output-format json|stream-json` (events `init`, `step_update`, `result`; the JSON has `status`, `response`, `structured_output` and `usage` with input, output, thinking and cached tokens), `--json-schema` (the answer in `structured_output`), `--model`, `--effort`, `--mode plan`, `--sandbox` and `--print-timeout`; an action that needs approval is refused in headless mode. Gaps compared with Claude Code: no system-prompt flag (the instructions go in the prompt); no flag for "no tools" (permissions live in its `settings.json`; `--mode plan`, `--sandbox` and an empty working folder are the nearest, to be checked); no sign-in status command (Orchestrator treats an installed `agy` as signed in); sign-in only in an interactive session ("Authenticate once with an interactive agy session first"; a run without a terminal fails with `authentication required`), so **Sign in** would open a terminal; no documented way to keep Konjugate's sign-in apart from the person's own, as `CLAUDE_CONFIG_DIR` does (its files are under `~/.gemini` or `$GEMINI_HOME`, to be checked); and its docs name neither an installer address nor a licence. Item 5 of its terms: "Google employees and contractors may access, view, review and use Interactions." On the maintainer's computer `agy` is not on the `PATH` or in the usual places: only the Antigravity IDE app is installed, whose `antigravity-ide` command is an editor launcher, not the agent. Effort: medium, like the Copilot bridge, after a run with a signed-in `agy` shows its real stream.
5. **OpenRouter (built).** It lists Gemini (the newest Pro as `google/gemini-3.1-pro-preview`, and several Flash models), served through Google AI Studio or Vertex, at Google's prices plus 5.5% on buying credits, with no free Gemini variant. Structured outputs are supported per endpoint; Konjugate's OpenRouter adapter uses JSON mode anyway. One thing is missing: the default-model rule `^google/gemini-[\d.]+-pro$` does not match `-preview` ids, so Gemini is never chosen as the fallback default. Whether Google may train on requests follows the person's OpenRouter privacy settings.

### Decision table

| Option | Setup for a person | Cost | Schema-constrained output | Streaming | Data use | Allowed | Effort |
| --- | --- | --- | --- | --- | --- | --- | --- |
| API key from AI Studio | Make a key, paste it | Free tier (Flash, mid-range), then per token | Yes, `responseJsonSchema` | Yes | Free tier: used for training, human review; paid: not | Yes; paid only for apps offered in the EEA, CH, UK; 18+; professional use | Small (finish what is built) |
| Vertex AI | Cloud project, billing, Cloud credentials | Per token | Yes | Yes | Cloud terms, not used for training | Yes | Medium, for few people |
| Sign in with Google | Click, consent (after Google verifies the app) | As the key, plus a Cloud project | Yes | Yes | As the key | Only after verification | Large, ongoing |
| Gemini CLI | Install, then a key anyway | As the key | No | Yes | As the key | Its sign-in: no | Medium, for nothing new |
| Antigravity CLI | Install `agy`, sign in once in a terminal | Their Google plan or free quota | Yes, `--json-schema` | Yes (`stream-json`) | Google may review interactions | Yes, unmodified and headless | Medium |
| OpenRouter | Sign in with OpenRouter | Google's prices + 5.5% | JSON mode here | Yes | Per OpenRouter's privacy settings | Yes | Tiny (default-model rule) |

### Recommendation

1. **Finish the API key path first.** Ask for `responseJsonSchema` with a reduced copy of the operation schema (falling back to JSON mode on a 400 about the schema, as the Anthropic and OpenAI adapters do); suggest a default model (see the questions); read a daily-quota 429 (`RESOURCE_EXHAUSTED` naming a per-day quota) as a limit, not a passing error; and say under **Get a free key from Google AI Studio ›**, in one line, that on the free tier Google may use requests to improve its products and people may read them, so a model with anything confidential needs billing turned on. Optionally ask for reasoning (`thinkingConfig.includeThoughts`) where the model list says the model thinks.
2. **Then the Antigravity CLI** as a third vendor tool beside Claude Code and the Copilot CLI, through `src/aiVendorTools.mjs`: find `agy`, run it with `-p --output-format stream-json --json-schema`, `--mode plan --sandbox` in an empty folder, read `structured_output` and `usage`, and offer **Sign in** in a terminal window. Install only once Google publishes an installer to run as it is. Before building, someone with `agy` installed and signed in checks one headless run by hand: the stream's events, that no tool runs, and where the sign-in is kept. The Gemini CLI is not the route: Google retired its sign-in for that use.
3. **OpenRouter:** let the default-model rule accept `-preview` ids. Nothing else.
4. **Not now:** Sign in with Google, Vertex AI, the Gemini CLI.

### Evaluation before shipping

Once the maintainer provides a key (in `KONJUGATE_AI_KEY`, never printed), and before a Gemini default is chosen or the schema change ships:

1. `node scripts/evalAssistant.mjs reference` passes, to check the harness.
2. The candidate default model on today's adapter (JSON mode) on a sample covering every family (`--cases` by domain or family, `--out gemini-json.json`), then on the adapter with `responseJsonSchema` (`--out gemini-schema.json`), and `--compare` the two. The schema change ships if first-attempt passes go up and neither dangerous rate (`wrongProceed`, `confidentWrong`) goes up.
3. The full set on the chosen default with `--repeat 2`, compared with the default people get through OpenRouter (Claude Sonnet), so the guide can say how Gemini compares.
4. For the Antigravity bridge, the harness first needs vendor-tool providers (its `knownProviders` lists only the remote ones), then the same comparison through `agy`.

A free key's daily limits may not cover the full set in one day; a key with billing is quicker. The cases hold nothing confidential, so the free tier's data use does not matter for the evaluation itself.

### Questions for the maintainer

- **Default model:** the newest Flash (free tier, fast) or the newest Pro (no free tier, stronger)? The evaluation can decide between the two if both are run.
- **The free tier's wording:** keep "Get a free key" with the one-line note on data use, or point people to billing? And does the "professional or business purposes" clause, or the EEA, Switzerland and UK clause, need more than each person using their own key?
- **Antigravity:** build the bridge? It needs a computer with `agy` installed and signed in for the hand check, and an answer on whether Konjugate may install it for people once Google names an installer.
- **The key for the evaluation:** a key with billing (quicker, not used for training) or a free one?

## Sources

Checked on 2026-11-27 and 2026-11-28.

- Anthropic: [Legal and compliance (Claude Code)](https://code.claude.com/docs/en/legal-and-compliance), [Authentication](https://code.claude.com/docs/en/authentication), [Setup](https://code.claude.com/docs/en/setup), [CLI reference](https://code.claude.com/docs/en/cli-reference), [Headless mode](https://code.claude.com/docs/en/headless), [Consumer terms](https://www.anthropic.com/legal/consumer-terms)
- WinBuzzer, [Anthropic bans Claude subscription OAuth in third-party apps](https://winbuzzer.com/2026/02/19/anthropic-bans-claude-subscription-oauth-in-third-party-apps-xcxwbn/) (press report)
- OpenAI: [Sign in with ChatGPT quickstart](https://developers.openai.com/siwc/quickstart), [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source), [Sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [Codex app server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server), [Request a client ID](https://developers.openai.com/siwc/request-client-id), [Codex repository](https://github.com/openai/codex)
- GitHub: [Copilot CLI repository](https://github.com/github/copilot-cli) and [licence](https://github.com/github/copilot-cli/blob/main/LICENSE.md), [Authenticate Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli), [Run the CLI programmatically](https://docs.github.com/en/copilot/how-tos/copilot-cli/automate-copilot-cli/run-cli-programmatically), [Programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference)
- Google: [Gemini CLI repository](https://github.com/google-gemini/gemini-cli), [Gemini CLI terms and privacy](https://www.geminicli.com/docs/resources/tos-privacy), [Quota and pricing](https://www.geminicli.com/docs/resources/quota-and-pricing), [Gemini API: authentication with OAuth](https://ai.google.dev/gemini-api/docs/oauth); checked on 2026-12-02: [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms), [Pricing](https://ai.google.dev/gemini-api/docs/pricing), [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits), [Structured outputs](https://ai.google.dev/gemini-api/docs/structured-output), [Improving structured outputs](https://blog.google/technology/developers/gemini-api-structured-outputs/), [API keys](https://ai.google.dev/gemini-api/docs/api-key), [Transitioning Gemini CLI to Antigravity CLI](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/), [Gemini CLI headless mode](https://geminicli.com/docs/cli/headless/), [Antigravity CLI headless mode](https://antigravity.google/docs/cli/headless/), [Antigravity CLI reference](https://antigravity.google/docs/cli/reference/), [Antigravity terms](https://antigravity.google/terms), [Antigravity FAQ](https://antigravity.google/docs/faq), [OAuth app verification](https://support.google.com/cloud/answer/13463073), [Sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)
- OpenRouter: [OAuth](https://openrouter.ai/docs/guides/overview/auth/oauth); checked on 2026-12-02: [Google models](https://openrouter.ai/google), [Structured outputs](https://openrouter.ai/docs/features/structured-outputs), [Privacy and logging](https://openrouter.ai/docs/features/privacy-and-logging), [FAQ](https://openrouter.ai/docs/faq)
- Hugging Face: [OAuth](https://huggingface.co/docs/hub/oauth), and the forum thread [How to access Inference API using connected developer app](https://discuss.huggingface.co/t/how-to-access-inference-api-using-connected-developer-app/138626)
