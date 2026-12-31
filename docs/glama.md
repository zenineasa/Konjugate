---
type: Guide
title: Konjugate's MCP server on Glama
description: Settings for Glama's Admin form, the build script and a container check for hosting Konjugate's MCP server with plain Node.
tags: [mcp, glama, hosting, guide]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Konjugate's MCP server on Glama

[Glama](https://glama.ai/mcp/servers) lists MCP servers and checks each one by building it in a container from settings its maintainer gives in the server's **Admin › Dockerfile** form, starting it over standard input and output, connecting and listing its tools. Glama makes the Dockerfile from those fields itself; a Dockerfile cannot be pasted. Its Dockerfile starts from `debian:bookworm-slim`, installs Node.js from NodeSource and `git`, `curl` and `ca-certificates`, clones the repository into `/app`, runs each build step there, and starts the server with the CMD arguments, which run it through `mcp-proxy`.

The container has no Konjugate app and no Electron, so it runs the server with plain Node: `node bin/konjugate-mcp.mjs` ([Command-line use](engineCli.md#konjugates-mcp-server-without-the-app)). That is the same server as the app's `konjugate --cli mcp`, minus what needs the app: `open_in_app`, `list_app_projects`, `show`, `get_selection`, `fork_run` and window ids (`w3`) answer that this copy runs without the app. Models are built, run, fitted and saved as in the app's server, with Konjugate's engine.

## The settings

| Field | Value |
| --- | --- |
| Base image | `debian:bookworm-slim` |
| Node.js version | `24` (the repository's `engines` asks for 24.19.0 or newer; NodeSource's 24.x is newer) |
| Python version | any; the server does not use Python |
| Build steps | `["bash scripts/glamaBuild.sh"]` |
| CMD arguments | `["mcp-proxy", "--", "node", "bin/konjugate-mcp.mjs", "--workspace", "/data"]` |
| Environment variables JSON schema | `{"type": "object", "properties": {}, "required": []}` |
| Pinned commit SHA | empty: the build step checks out the latest release itself |

Glama writes the CMD arguments into the Dockerfile as they are, so they start with `mcp-proxy`, which serves the standard-input server to Glama; after `--` come the server's command and its arguments, so that `--workspace` reaches the server rather than the proxy. Projects are read and written in `/data`, Glama's optional volume; without it, the folder is made in the container and lost with it.

## What the build step does

`scripts/glamaBuild.sh` is the whole build, so that the steps are tested once and Glama's form holds one line. In the checkout Glama cloned, it:

1. finds the latest release's tag from GitHub's API (`/repos/zenineasa/konjugate/releases/latest`), or else the newest `v*` tag in the clone, and checks it out, so the server's source is that release's;
2. downloads that same release's Linux package, `konjugate_<version>-1_amd64.deb` (or `arm64`), and takes the engine's folder out of it (`usr/lib/konjugate/resources/engine`, with `dpkg-deb --fsys-tarfile` and `tar`, only that folder) into `out/engine`, where `bin/konjugate-mcp.mjs` finds it without `KONJUGATE_ENGINE_PATH`; on Linux it then runs `konjugateEngine capabilities`, which fails if one of the engine's libraries is missing. The releases carry the engine only inside the app's packages, so the server and the engine always come from the same release;
3. generates `src/generated/reportMessages.mjs` (the engine protocol's messages, which are never committed) with `npm exec` of the `protobufjs-cli` version the lockfile pins, since it is a development dependency;
4. installs the run-time dependencies: `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --omit=dev --ignore-scripts`. Electron is a development dependency and is not installed. The server itself imports only `fast-xml-parser`, `fflate` and `protobufjs` (`tests/mcpPlainNode.e2e.mjs` checks that nothing it imports is Electron or a development dependency), and no install script is needed.

The script runs whole before the checkout replaces it. Optional settings, for a test: `KONJUGATE_RELEASE=v3.2.0` (that release instead of the latest), `KONJUGATE_SKIP_CHECKOUT=1` (build the checkout as it is, still with the latest release's engine), `KONJUGATE_DEB=<file>` (a package already downloaded), `KONJUGATE_ARCH=amd64|arm64` and `KONJUGATE_SKIP_NPM=1`. On macOS it opens the package with `ar` and `tar` instead of `dpkg-deb`.

**The first release with `bin/konjugate-mcp.mjs` is the one after 3.1.3.** Until it is published, the build checks out 3.1.3, which has no plain-Node start, and stops saying so. `KONJUGATE_SKIP_CHECKOUT=1` builds the default branch with 3.1.3's engine instead, which works only while the engine's protocol has not changed since that release.

## Checking it before Glama does

The same build in a container like Glama's, from this checkout and with the latest release's engine, then the server started there with a client that lists the tools and runs a model (Docker must be running; `--rm` removes the container afterwards):

```sh
docker run --rm --platform linux/amd64 -v "$PWD":/src:ro debian:bookworm-slim bash -o pipefail -ec '
  apt-get update -qq && apt-get install -y -qq --no-install-recommends ca-certificates curl git > /dev/null
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash - > /dev/null && apt-get install -y -qq nodejs > /dev/null
  mkdir /app && tar -C /src --exclude=./.git --exclude=./node_modules --exclude=./out --exclude=./src/generated -cf - . | tar -C /app -xf -
  cd /app && KONJUGATE_SKIP_CHECKOUT=1 bash scripts/glamaBuild.sh
  printf "%s\n" "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{},\"clientInfo\":{\"name\":\"check\",\"version\":\"0\"}}}" "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}" | node bin/konjugate-mcp.mjs --workspace /data'
```

On a computer with the app's engine built, `npm run test:mcpPlainNode` runs the server the same way with the official MCP client, builds and runs a model, and checks the import graph.
