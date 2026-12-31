#!/usr/bin/env bash
# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Makes this checkout ready to run Konjugate's MCP server with plain Node, without the app (bin/konjugate-mcp.mjs), as Glama's
# container builds it (docs/glama.md): the latest release's source and that same release's engine, so the two always match.
#
#   bash scripts/glamaBuild.sh
#
# 1. Finds the latest release's tag (GitHub's API, or else the newest v* tag in the checkout) and checks it out.
# 2. Downloads that release's Linux package (konjugate_<version>-1_<amd64|arm64>.deb) and takes the engine out of it, from
#    usr/lib/konjugate/resources/engine into out/engine, where bin/konjugate-mcp.mjs finds it without KONJUGATE_ENGINE_PATH.
# 3. Generates src/generated/reportMessages.mjs (the engine protocol's messages, never committed) with the protobufjs-cli version the
#    lockfile pins.
# 4. Installs the run-time dependencies only: npm ci --omit=dev --ignore-scripts (Electron, a development dependency, is not
#    installed, and no package's install script is needed by the server).
#
# Needs bash, git, curl, tar, Node and npm; dpkg-deb (Debian's) or else ar (macOS, binutils) to open the package. Settings, all optional:
#   KONJUGATE_RELEASE=v3.1.3   that release instead of the latest
#   KONJUGATE_SKIP_CHECKOUT=1  build the checkout as it is (a test of a change not yet released); the engine is still the release's
#   KONJUGATE_DEB=<file.deb>   use this package instead of downloading it
#   KONJUGATE_ARCH=amd64       the package's architecture, when it is not this computer's
#   KONJUGATE_SKIP_NPM=1       stop after the engine and the generated file (a check of the steps above)

set -euo pipefail

repository=zenineasa/konjugate

# Everything is in a function, read whole before it runs: the checkout below replaces this file with the release's own copy.
main() {
    cd "$(dirname "${BASH_SOURCE[0]}")/.."

    local tag="${KONJUGATE_RELEASE:-}"
    if [[ -z "$tag" ]]; then
        tag="$(node -e '
            fetch(`https://api.github.com/repos/${process.argv[1]}/releases/latest`, { headers: { accept: "application/vnd.github+json", "user-agent": "konjugate-glama-build" } })
                .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`GitHub answered ${response.status}`))))
                .then((release) => console.log(release.tag_name))
                .catch((error) => { console.error(`The latest release could not be read from GitHub: ${error.message}`); process.exit(1); });
        ' "$repository")" || tag=""
    fi
    if [[ -z "$tag" ]]; then
        git fetch --quiet --tags origin || true
        tag="$(git tag --list 'v[0-9]*' --sort=-v:refname | head -n 1)"
    fi
    [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "No release tag found (got \"$tag\"); set KONJUGATE_RELEASE=vX.Y.Z." >&2; exit 1; }
    local version="${tag#v}"
    echo "Konjugate release $tag"

    if [[ "${KONJUGATE_SKIP_CHECKOUT:-}" != 1 ]]; then
        # Works in a shallow clone as in a full one: --depth=1 only where the clone is shallow already, so a full clone keeps its history.
        if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
            git fetch --quiet --force --depth=1 origin "refs/tags/$tag:refs/tags/$tag"
        else
            git fetch --quiet --force origin "refs/tags/$tag:refs/tags/$tag"
        fi
        git -c advice.detachedHead=false checkout --quiet "$tag"
        echo "Checked out $tag ($(git rev-parse --short HEAD))"
    fi
    if [[ ! -f bin/konjugate-mcp.mjs ]]; then
        echo "$tag has no bin/konjugate-mcp.mjs (it came before the server could start without the app); a later release is needed." >&2
        exit 1
    fi

    local arch="${KONJUGATE_ARCH:-}"
    if [[ -z "$arch" ]]; then
        case "$(uname -m)" in
            x86_64 | amd64) arch=amd64 ;;
            aarch64 | arm64) arch=arm64 ;;
            *) echo "No Konjugate package for $(uname -m)." >&2; exit 1 ;;
        esac
    fi

    # Not local: the trap runs after main returns.
    work="$(mktemp -d)"
    trap 'rm -rf "$work"' EXIT
    local deb="${KONJUGATE_DEB:-}"
    if [[ -z "$deb" ]]; then
        deb="$work/konjugate_${version}-1_${arch}.deb"
        echo "Downloading konjugate_${version}-1_${arch}.deb"
        curl --fail --location --silent --show-error --retry 3 --output "$deb" \
            "https://github.com/$repository/releases/download/$tag/konjugate_${version}-1_${arch}.deb"
    fi

    # Only the engine's folder is unpacked, not the whole app.
    local member=./usr/lib/konjugate/resources/engine
    mkdir -p "$work/root"
    if command -v dpkg-deb > /dev/null; then
        dpkg-deb --fsys-tarfile "$deb" | tar -x -C "$work/root" "$member"
    else
        # A .deb is an ar archive; its data.tar.* is read straight from it, tar finding its compression.
        ar p "$deb" "$(ar t "$deb" | grep '^data\.tar' | head -n 1)" | tar -x -f - -C "$work/root" "$member"
    fi
    rm -rf out/engine
    mkdir -p out
    mv "$work/root/usr/lib/konjugate/resources/engine" out/engine
    [[ -x out/engine/konjugateEngine ]] || { echo "The package has no engine at usr/lib/konjugate/resources/engine/konjugateEngine." >&2; exit 1; }
    # Where it can run here, the engine is asked what it supports, which proves its libraries load.
    if [[ "$(uname -s)" == Linux ]]; then
        out/engine/konjugateEngine capabilities > /dev/null
    fi
    echo "Engine of $tag in out/engine"

    local pbjs_version
    pbjs_version="$(node -p 'require("./package-lock.json").packages["node_modules/protobufjs-cli"].version')"
    mkdir -p src/generated
    npm exec --yes --package="protobufjs-cli@$pbjs_version" -- \
        pbjs -t static-module -w esm -o src/generated/reportMessages.mjs protocol/engineProtocol.proto
    echo "Generated src/generated/reportMessages.mjs with protobufjs-cli $pbjs_version"

    if [[ "${KONJUGATE_SKIP_NPM:-}" == 1 ]]; then
        echo "Skipped npm ci (KONJUGATE_SKIP_NPM=1)."
        return
    fi
    ELECTRON_SKIP_BINARY_DOWNLOAD=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --omit=dev --ignore-scripts --no-audit --no-fund
    echo "Ready: node bin/konjugate-mcp.mjs --workspace /data"
}

main "$@"
exit
