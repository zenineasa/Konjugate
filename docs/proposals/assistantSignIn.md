---
type: Proposal
title: "The best model a person has access to, with the least setup"
description: How the model assistant can use the models people already pay for or can reach — a Claude subscription through Claude Code, a ChatGPT plan through Sign in with ChatGPT, a Copilot subscription, a Google account through the Antigravity CLI, OpenRouter and Hugging Face sign-in, local models — by detecting what is there, installing a vendor's own tool when needed, and signing in through the vendor's own flow; what each vendor's terms allow, where Anthropic's documentation is unclear, how a desktop app that shows Claude logins does it, and a staged plan.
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
| A Google account, free or with a Google AI Pro or Ultra plan | Their own Antigravity CLI, unmodified, in headless mode, for whole assistant tasks (built); or an API key from Google AI Studio (has a free tier) | Their Antigravity quota; or the key's free tier or Cloud billing | Antigravity headless as a subagent: yes, not as a "raw model proxy" (see [Gemini](#gemini)); key: yes. Using Gemini CLI's sign-in from another app is **forbidden** |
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

Google's Gemini CLI terms say that "directly accessing the services powering Gemini CLI" from other software "is a violation of applicable terms and policies" and "may be grounds for suspension or termination of your account", naming third-party use of Gemini CLI's OAuth as the example. Free individual access and Google One plans also moved from Gemini CLI to Antigravity CLI on 18 June 2026. So Konjugate does not use a person's Google login through Gemini CLI, which since then serves only Gemini Code Assist Standard and Enterprise. Antigravity's terms, read on 2026-12-02, differ: they allow running the unmodified Antigravity CLI in headless mode as a subagent of another harness, which Konjugate now does for whole assistant tasks (see [Gemini](#gemini)). Signing in to the Gemini API with Google OAuth directly needs a sensitive scope and Google's app verification, which is not worth it while the API key path works: a key from Google AI Studio is free to make and has a free tier, so the settings page should make that path short ("Get a free key from Google AI Studio" opening the page, then a paste field).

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
7. **Built, waiting on a signed-in run: the Antigravity CLI** (`antigravityCli` in `src/aiVendorTools.mjs`), for a Google account, free or with a Google AI Pro or Ultra plan (maintainer's decision, 2026-12-02), running whole assistant tasks only; see [The Antigravity CLI](#the-antigravity-cli-built-stage-7) and [its terms, clause by clause](#antigravitys-terms-clause-by-clause).

## Questions to settle before the stages that need them

- **Anthropic (stage 4, shipped without the answer by the maintainer's choice):** may a free, open-source desktop app run a person's own, unmodified Claude Code, signed in with their own subscription through Anthropic's flow, as the model behind one of its features, and install Claude Code for them with its official installer? Does Konjugate need to accept Anthropic's Commercial Terms to do so? This needs a written answer, sought by the maintainer.
- **OpenAI (stage 3):** is Konjugate an eligible open-source app for ChatGPT plan usage, given it is also distributed through app stores? (Token lifetimes and refresh are now known: an hour, and a refresh token of thirty days replaced on each use.)
- **GitHub (stage 4, answered as far as the terms go):** no clause found either way; the SDK's documentation describes this use. A signed-in run should be checked on a computer with a Copilot subscription.

## Gemini

Assessed on 2026-12-02 from Google's and OpenRouter's public pages and the installed `agy --help`; nothing was signed in to and no prompt was sent.

### Where Google's command-line tools stand

- **Gemini CLI** (`gemini`, [repository](https://github.com/google-gemini/gemini-cli)) is not archived and still released (v0.72.0 on 2 December 2026), but its README now says it is for **Gemini Code Assist Standard / Enterprise** and Code Assist for GitHub on Google Cloud, "plus legacy paid API / Vertex keys": "Free individual access and Google AI Pro / Ultra (Google One) moved to Antigravity CLI on June 18, 2026" ([transition post](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/), 19 May 2026). It is "not optimized for Gemini 4+" and not to be used to benchmark Gemini models. For a person's own Gemini access it is retired, and its terms forbid other software using its sign-in. Konjugate does not use it.
- **Antigravity CLI** (`agy`, [product page](https://antigravity.google/product/antigravity-cli/)) is its successor for free accounts, Google AI Pro and Ultra, and Google Cloud. Konjugate uses it (built, below).
- **Gemini API CLI** (`gemini-api`, [repository](https://github.com/google-gemini/gemini-api-cli), Apache-2.0, "experimental") is a stateless command line over the Gemini API for scripts and agents, signed in with an API key only. Konjugate already calls the API itself, so it adds nothing.

### What was there before

Gemini was reachable in two ways, and both stay as they are (maintainer's decision, 2026-12-02): **Use an API key…** with Google Gemini (`geminiProvider` in `src/aiRemoteProviders.mjs`: streaming from `streamGenerateContent?alt=sse`, **Get a free key from Google AI Studio ›**, a hint when a 401 means an old key Google no longer accepts), and OpenRouter. Gaps noted in the direct adapter, for later: it asks only for JSON mode, so the schema goes as text and nothing constrains the answer (`generationConfig.responseJsonSchema` would); it has no `suggestModel`; it shows no reasoning; and a free tier's daily quota (an HTTP 429 that lasts until the quota resets) is treated as a passing "wait a little" (`src/assistantFailure.mjs`). On the key's terms ([Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms), effective 23 March 2026): on unpaid services Google "uses the content you submit" to improve its products and "human reviewers may read, annotate, and process your API input and output"; "You may use only Paid Services when making API Clients available to users in the European Economic Area", Switzerland and the UK; users must be 18 or older; "for professional or business purposes, not for consumer use".

### The Antigravity CLI (built, stage 7)

**What it reaches.** A person's own Google account: a free individual tier ("Baseline agent quota refreshed weekly", no figures published), Google AI Pro ("refreshed every 5 hours until the weekly limit is reached") or Ultra, with optional AI-credit overage; or a Cloud project. Workspace accounts get only "a limited starter quota". It can also run on a Gemini API key or Cloud credentials, set in its own settings.

**The rule Konjugate keeps.** Google's [Antigravity terms](https://antigravity.google/terms) (§6, read 2026-12-02) permit "calling it as a tool or subagent from another harness, using the Antigravity CLI in headless mode", "running the unmodified Antigravity harness through its supported interfaces", and forbid "repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend". So the bridge only ever runs **whole assistant tasks**: Konjugate's instructions, the model's summary and the person's request in; a proposal (operations, summary, assumptions) or a question out, constrained by the proposal schema and validated by the host before the person reviews it. It offers no general prompt-in, text-out path to other code, to add-ons or to the person: the provider's only model call is `generateProposal`, reached only through the registry's `generate` (the assistant's request); `runner.run` stays inside `src/aiVendorTools.mjs`; add-ons have no assistant interface (`src/addonPreload.cjs`). The code says so where it would be tempting to add one. The maintainer judged this reading good enough to ship (2026-12-02); asking Google to confirm it stays open below.

**How it is driven** (from [headless mode](https://antigravity.google/docs/cli/headless/), the [reference](https://antigravity.google/docs/cli/reference/) and `agy --help` of 1.5.22), set against what `src/aiVendorTools.mjs` does for Claude Code and the Copilot CLI:

| Step | Claude Code / Copilot CLI | Antigravity CLI, as built |
| --- | --- | --- |
| Find | `PATH`, `~/.local/bin`, Homebrew, WinGet… | The same, plus `%LOCALAPPDATA%\agy\bin` and `~/.gemini/bin` (where 1.5.22 is on the maintainer's computer) |
| Install, with consent | The vendor's script, as published | Google's script, as published: `curl -fsSL https://antigravity.google/cli/install.sh \| bash`, or `irm https://antigravity.google/cli/install.ps1 \| iex` on Windows, after the person agrees in a dialog that names it and says Konjugate is not Google's |
| Sign in | The tool's sign-in command, in a folder of Konjugate's | `agy` has none and signs in only in its interactive session, so **Sign in** opens `agy` in a terminal window of the person's own (`runner.openTerminal`); the sign-in is the person's own, in the system's keychain, used as their terminal's `agy` uses it |
| Who is signed in | `claude auth status` | Nothing documented. `agy models` failing with "authentication required" means signed out (asked at most every six hours); otherwise unknown until a request |
| Request | Prompt on stdin | `--input-format stream-json --output-format stream-json`, one `{"event":"user","message":{"content":…}}` line on stdin, the run ending when it closes |
| Instructions | `--system-prompt` (Claude Code) | No flag: they lead the message, without the schema |
| Structured output | `--json-schema` → `structured_output` | `--json-schema <file>` (`claudeCodeSchema`, written into the run's folder) → `result.structured_output.response`; the host validates as always |
| Progress | stream-JSON | `step_update` with `step_type` `agent_response` → output; others → activity; `init`'s `model` → the model that answered |
| No tools, no harm | `--tools ""`, `--available-tools=` | No such flag. `--settings` (session-only settings, never saved: `agy --help`, 1.5.22) with `toolPermission: "strict"` (ask before every action, reads included, which headless mode refuses), the person's `allow` rules emptied for the run, and the terminal sandbox on; plus `--sandbox` and `--disable-slash-commands`, in an empty temporary folder, and the message tells the agent it has no tools. A refused action ends the run without an answer (`denied_actions`), which is said as such and asked once more. No `--mode plan`: with slash commands off it "has no effect" (agy 1.5.22). The answer is read only if `init` comes first and reports the expected permission mode (an allow-list, `antigravityPermissionModes`) |
| Person's own setup | `--safe-mode` (Claude Code), `--no-custom-instructions` (Copilot) | No documented way to leave it out: the person's global rules, MCP servers and plugins still load. The guide says so; with no action allowed, they can steer the answer but not act |
| Model | `--model` | `--model=<name>`, the name checked first (no leading `-`, letters, digits and a few signs); the choices are "Antigravity's default" and what `agy models` listed last (kept in `<userData>/antigravityModels.json`), in Settings and in the panel |
| Usage and limits | Claude Code's `/usage`; Copilot's premium requests | Token counts from `result.usage`. A used-up quota is said plainly (`planLimitReached`) and not retried; `agy usage --json` is not shown yet (its output is not documented) |

Built from the documentation and `--help`, then checked with `node scripts/checkAntigravity.mjs` and a signed-in `agy`. Its first run (2 December 2026, 1.5.22) showed the session settings accepted, `init` first with `permission_mode` `strict`, and a request to read a canary file outside the run's folder refused (with the person's own settings, `request-review`, the canary came back, so `strict` is what keeps it out). It also showed `agy models` printing tab-separated lines, which the parser had missed; `--mode plan` warning that it has no effect with slash commands off (now dropped); and a real assistant request ending without an answer, which matches a refused action. The provider now tells the agent it has no tools and says a refused action plainly. A second run confirms the final flags and the answer. A run whose `init` reports anything but `strict` is refused, so a wrong guess fails safe.

### Antigravity's terms, clause by clause

Read on 2026-12-02: the [Antigravity Additional Terms](https://antigravity.google/terms) (no date shown), the [FAQ](https://antigravity.google/docs/faq), [Plans](https://antigravity.google/docs/plans), [headless mode](https://antigravity.google/docs/cli/headless/), [Google's Terms of Service](https://policies.google.com/terms) (effective 30 July 2026; the version a person agrees to depends on their account's country), the [Generative AI Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy) (last modified 17 December 2024) and the [Privacy Policy](https://policies.google.com/privacy) (effective 30 November 2026). The terms incorporate those three Google documents (§1); no CLI-specific or acceptable-use terms beyond them were found.

| Clause | What it says | How Konjugate conforms |
| --- | --- | --- |
| Headless and harness use (§6, FAQ) | Permitted: "calling it as a tool or subagent from another harness, using the Antigravity CLI in headless mode"; "running the unmodified Antigravity CLI in headless mode (agy -p)… is permitted" | `antigravityProvider.generateProposal` runs `agy` in its documented headless mode (stream-JSON in and out) as a subagent for one assistant task |
| Unmodified, supported interfaces (§6, §6(b)) | Only "running the unmodified Antigravity harness through its supported interfaces"; not "modifying or bypassing the Antigravity runtime" | Konjugate runs the `agy` it finds, as installed, with flags from its documentation and its own `--help` only (`--input-format`, `--output-format`, `--json-schema`, `--sandbox`, `--disable-slash-commands`, `--settings`, `--model`; `antigravityRunArguments`); it never patches, wraps or replaces it, and changes no file of its (the session settings are never saved) |
| Raw model proxy (§6(b)) | Not "repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend" | Whole assistant tasks only (the rule above): no general completion path, no add-on access, schema-constrained answers validated by the host |
| Credentials (§6(a)) | Not "using entitlements or credentials (such as OAuth tokens) provided by the Antigravity service directly within third-party software" | Konjugate never reads, stores or passes on Antigravity's sign-in: it lives in the system's keychain and only `agy` uses it. **Sign in** opens `agy` itself (`signInWithTool` → `runner.openTerminal`); Konjugate reads no file under `~/.gemini` |
| Sharing, pooling, reselling (§6(c), FAQ) | Not "sharing, pooling, or reselling individual entitlements across multiple users" | Each person uses their own `agy` on their own computer; Konjugate has no server, pays for nothing and passes nothing between people. The web edition has no vendor tools |
| Limits and their circumvention (Plans; ToS "Don't abuse"; Prohibited Use 2.3) | Rate limits "exist to prevent abuse"; not "bypassing our systems or protective measures"; not "circumvention of abuse protections" | A used-up quota ends the request as a limit (`planLimitReached`, no automatic retry, `src/assistantFailure.mjs`); a request runs `agy` once, and again at most twice only when its own answer did not parse (`maximumRepairAttempts` in `src/aiProviderRegistry.mjs`); `detect()` asks `agy models` at most every six hours. Nothing switches accounts or models to get round a limit |
| Automated access (ToS "Don't abuse") | Not "using automated means to access content … in violation of the machine-readable instructions on our web pages" | Not applicable: Konjugate reads no Google web page; it runs the CLI, whose headless mode is a supported interface |
| AI agents (§4) | "You are solely responsible for … the actions and tasks performed by an AI Agent", with "judgment and supervision" | The agent can act on nothing (every action needing approval, which headless mode refuses; the sandbox; an empty folder); its proposal is applied only after the host validates it and the person approves it |
| Copying and distributing software (ToS "Software in Google services") | "You may not copy, modify, distribute, sell, or lease any part of our services or software" | Konjugate neither bundles nor redistributes `agy`: **Install…** runs Google's own installer from Google's address, with the person's consent, into the person's own folders (`antigravityInstaller`) |
| Data use (§3, §5) | Google uses "Interactions to evaluate, develop, and improve" its products; "Google employees and contractors may access, view, review and use Interactions"; telemetry off still leaves use "to provide the service" | Said in the install dialog (`installNotice`), the [guide](../aiAssistantGuide.md#use-a-model-you-have), and the confirmation before a project marked confidential is sent (`confidentialNote`, `assistant.confidentialNoteAntigravity`), which names Google's review and where to turn data collection off (`/config` in `agy`) |
| Training on output (ToS "Don't abuse") | Not "using AI-generated content from our services to develop machine learning models" | Antigravity's answers are never training material: the evaluation harness and request pools do not run it, and nothing collects its answers (rule in the comment above `antigravityProvider`) |
| Age, region, account type (FAQ, Plans, §1) | "Antigravity is unavailable to users under 18"; available only in listed countries; Workspace accounts get a starter quota, under their administrator's terms | Google checks these at sign-in, in `agy`; Konjugate adds nothing and works around nothing |
| Branding and origin (ToS "Google content", "Don't abuse") | Don't alter "our branding, logos, or legal notices"; no "services that appear to originate from us when they do not" (or the reverse) | No Google logo is used. The configuration is named "Gemini (through Google's Antigravity CLI)", plain words for what it is, and the install dialog says "Konjugate is not made or endorsed by Google" |
| Prohibited uses (Prohibited Use Policy; ToS) | E.g. automated decisions with material harm without supervision (1.8), prompt injection or jailbreaking | Konjugate's instructions only ask for a modelling proposal; every proposal is reviewed by the person before it changes anything. Text in a model (a node's name, say) could try to steer the agent; with every action refused (`strict`) it cannot read or send anything beyond what Konjugate put in the request |
| Third-party models (§8) | Choosing a third-party model inside Antigravity puts the person under that model's terms | The model list is what `agy models` offers the person's account; which model, and its terms, is the person's choice |
| Enforcement (§6) | "Violations may result in suspension of your Antigravity access with an appeal path" | The risk falls on the person, which is why the rule above is kept strictly and Google is to be asked |

### OpenRouter (built)

It lists Gemini (newest Pro `google/gemini-3.1-pro-preview`, several Flash models) through Google AI Studio or Vertex, at Google's prices plus 5.5% on buying credits, with no free Gemini variant. Its suggested default stays a stable Gemini Pro, never a `-preview` one (maintainer's decision, 2026-12-02): a preview model can change or be withdrawn without notice. A preview model can still be chosen by hand.

### Not recommended

- **Sign in with Google (OAuth for the Gemini API).** Documented for testing only; for everyone it needs Google's [app verification](https://support.google.com/cloud/answer/13463073) (home page, privacy policy on the same domain, verified domain, a reason per scope, a demo video, a user cap until verified), and the person still needs a Cloud project. Nothing gained over a key or Antigravity's own sign-in.
- **Vertex AI**, **Gemini CLI** and **Gemini API CLI**, for the reasons above.

### Evaluation before announcing it

The harness (`scripts/evalAssistant.mjs`) runs remote providers only. Google's terms forbid using Antigravity's output to develop models, so Antigravity is not added to the request pools; whether scoring it with the evaluation cases (measuring, not training) is acceptable is a question for Google too. Until then the check is a signed-in hand run of a few requests, compared by eye with Gemini through the API key on the same requests.

### Questions for the maintainer

- **Google's confirmation:** ask Google (the [forum question](https://discuss.ai.google.dev/t/antigravity-cli-agy-is-non-interactive-use-p-launched-from-a-terminal-ai-coding-assistant-allowed-under-the-additional-terms/205902) on this has no answer yet) whether whole-task subagent use like this is within §6, and whether scoring it with the evaluation cases is.
- **The signed-in check:** run `node scripts/checkAntigravity.mjs` once more with the final flags, to confirm that a real assistant request answers in the schema. The limit and signed-out messages are still guesses until one is seen.
- **The API key path:** leave it as it is (decided), or later add `responseJsonSchema`, a default model and the daily-limit message?

## Sources

Checked on 2026-11-27 and 2026-11-28.

- Anthropic: [Legal and compliance (Claude Code)](https://code.claude.com/docs/en/legal-and-compliance), [Authentication](https://code.claude.com/docs/en/authentication), [Setup](https://code.claude.com/docs/en/setup), [CLI reference](https://code.claude.com/docs/en/cli-reference), [Headless mode](https://code.claude.com/docs/en/headless), [Consumer terms](https://www.anthropic.com/legal/consumer-terms)
- WinBuzzer, [Anthropic bans Claude subscription OAuth in third-party apps](https://winbuzzer.com/2026/02/19/anthropic-bans-claude-subscription-oauth-in-third-party-apps-xcxwbn/) (press report)
- OpenAI: [Sign in with ChatGPT quickstart](https://developers.openai.com/siwc/quickstart), [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source), [Sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [Codex app server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server), [Request a client ID](https://developers.openai.com/siwc/request-client-id), [Codex repository](https://github.com/openai/codex)
- GitHub: [Copilot CLI repository](https://github.com/github/copilot-cli) and [licence](https://github.com/github/copilot-cli/blob/main/LICENSE.md), [Authenticate Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli), [Run the CLI programmatically](https://docs.github.com/en/copilot/how-tos/copilot-cli/automate-copilot-cli/run-cli-programmatically), [Programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference)
- Google: [Gemini CLI repository](https://github.com/google-gemini/gemini-cli), [Gemini CLI terms and privacy](https://www.geminicli.com/docs/resources/tos-privacy), [Quota and pricing](https://www.geminicli.com/docs/resources/quota-and-pricing), [Gemini API: authentication with OAuth](https://ai.google.dev/gemini-api/docs/oauth); checked on 2026-12-02: [Gemini API CLI](https://github.com/google-gemini/gemini-api-cli), [Transitioning Gemini CLI to Antigravity CLI](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/), [Antigravity CLI](https://antigravity.google/product/antigravity-cli/), [Getting started](https://antigravity.google/docs/getting-started/), [Authentication](https://antigravity.google/docs/install/), [Headless mode](https://antigravity.google/docs/cli/headless/), [CLI reference](https://antigravity.google/docs/cli/reference/), [Modes](https://antigravity.google/docs/cli/modes/), [Models](https://antigravity.google/docs/models/), [Permissions](https://antigravity.google/docs/permissions/), [Sandbox](https://antigravity.google/docs/sandbox/), [Plans](https://antigravity.google/docs/plans/), [Pricing](https://antigravity.google/pricing), [FAQ](https://antigravity.google/docs/faq), [Antigravity Additional Terms](https://antigravity.google/terms), [Google Terms of Service](https://policies.google.com/terms), [Generative AI Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy), [Privacy Policy](https://policies.google.com/privacy), [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms), [OAuth app verification](https://support.google.com/cloud/answer/13463073)
- OpenRouter: [OAuth](https://openrouter.ai/docs/guides/overview/auth/oauth); checked on 2026-12-02: [Google models](https://openrouter.ai/google), [Structured outputs](https://openrouter.ai/docs/features/structured-outputs), [Privacy and logging](https://openrouter.ai/docs/features/privacy-and-logging), [FAQ](https://openrouter.ai/docs/faq)
- Hugging Face: [OAuth](https://huggingface.co/docs/hub/oauth), and the forum thread [How to access Inference API using connected developer app](https://discuss.huggingface.co/t/how-to-access-inference-api-using-connected-developer-app/138626)
