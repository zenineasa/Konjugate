#!/usr/bin/env bash
# Copyright © 2027 Zenin Easa Panthakkalakath

# The engine on its own, checked as a person gets it (docs/proposals/engineCommandLine.md, stage 6): the archive
# scripts/packEngineArchive.mjs made, unpacked into a fresh folder, its `konjugate` run with no Node and no app, with a PATH of the system's
# own folders only and fresh library, toolchains and cache folders, so nothing of a Konjugate installed here is used. It runs
# `capabilities`, `validate`, `run` (to a CSV and to a project) and `cat` on a plain example, and checks what they give. Bash only, so it
# runs on a clean runner and in a container with nothing else (the release runs it in Rocky Linux 8, whose glibc is 2.28).
#
#   scripts/smokeTestEngineArchive.sh <archive or unpacked engine folder> --projects <checkout> [--programs] [--fmus] [--developer-id]
#
# --programs also runs a project with a C++ and a Python program (tests/engine/fixtures/engineArchivePrograms.kjt), built with this
# computer's compiler and Python; --fmus runs examples/pidController/HeatedRoomPid.kjt, whose FMU's glue is compiled the same way. Both
# need a C++ compiler on the system's PATH, which a bare container lacks. --developer-id requires the macOS binary to be signed with a
# Developer ID and the hardened runtime, not ad hoc. On Linux, with objdump, no symbol may need a glibc newer than 2.28.

set -euo pipefail

archive=""
projects=""
programs=false
fmus=false
developerId=false
while [ $# -gt 0 ]; do
    case "$1" in
        --projects) projects="$2"; shift 2 ;;
        --programs) programs=true; shift ;;
        --fmus) fmus=true; shift ;;
        --developer-id) developerId=true; shift ;;
        -*) echo "Unknown option $1" >&2; exit 64 ;;
        *) archive="$1"; shift ;;
    esac
done
if [ -z "$archive" ] || [ -z "$projects" ]; then
    echo "Usage: scripts/smokeTestEngineArchive.sh <archive or unpacked engine folder> --projects <checkout> [--programs] [--fmus] [--developer-id]" >&2
    exit 64
fi

fail() { echo "FAILED: $*" >&2; exit 1; }
absolute() { (cd "$(dirname "$1")" && echo "$(pwd)/$(basename "$1")"); }
archive="$(absolute "$archive")"
projects="$(cd "$projects" && pwd)"

work="$(mktemp -d "${TMPDIR:-/tmp}/konjugateEngineSmoke.XXXXXX")"
trap 'rm -rf "$work"' EXIT
case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) windows=true ;;
    *) windows=false ;;
esac

# Unpacked into a fresh folder, as a person would: tar for the .tar.gz, unzip or PowerShell for the Windows .zip.
if [ -d "$archive" ]; then
    engineFolder="$archive"
else
    mkdir "$work/unpacked"
    case "$archive" in
        *.tar.gz) tar -xzf "$archive" -C "$work/unpacked" ;;
        *.zip)
            if command -v unzip >/dev/null 2>&1; then unzip -q "$archive" -d "$work/unpacked"
            else powershell.exe -NoProfile -Command "Expand-Archive -LiteralPath '$(cygpath -w "$archive")' -DestinationPath '$(cygpath -w "$work/unpacked")'"; fi ;;
        *) fail "$archive is neither a .tar.gz nor a .zip." ;;
    esac
    [ "$(ls "$work/unpacked" | wc -l | tr -d ' ')" = 1 ] || fail "the archive does not hold one folder."
    engineFolder="$work/unpacked/$(ls "$work/unpacked")"
fi
if $windows; then konjugate="$engineFolder/konjugate.exe"; else konjugate="$engineFolder/konjugate"; fi
[ -x "$konjugate" ] || [ -f "$konjugate" ] || fail "no konjugate binary in $engineFolder."
for file in LICENSE README.md ThirdPartyNotices.md thirdPartyLicenses/apache2.txt include/konjugate/relationshipProvider.hpp src/providerWorker.cpp \
    include/fmiStandard/fmi2/fmi2Functions.h include/fmiStandard/fmi3/fmi3Functions.h sdk/python/konjugate/__init__.py; do
    [ -f "$engineFolder/$file" ] || fail "the archive has no $file."
done
echo "Unpacked $(basename "$engineFolder") into a fresh folder."

if [ "$(uname -s)" = Linux ]; then
    echo "glibc here: $(getconf GNU_LIBC_VERSION 2>/dev/null || ldd --version 2>&1 | head -n 1)"
    if command -v objdump >/dev/null 2>&1; then
        newest="$(objdump -T "$konjugate" | grep -o 'GLIBC_[0-9.]*' | sed 's/GLIBC_//' | sort -u -t. -k1,1n -k2,2n -k3,3n | tail -n 1)"
        echo "The newest glibc symbol version konjugate needs: $newest"
        [ "$(printf '%s\n2.28\n' "$newest" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)" = 2.28 ] || fail "konjugate needs glibc $newest, newer than 2.28."
    fi
    if command -v ldd >/dev/null 2>&1 && ldd "$konjugate" | grep -q 'not found'; then ldd "$konjugate"; fail "konjugate needs a library this computer lacks."; fi
fi
if [ "$(uname -s)" = Darwin ]; then
    codesign --verify --strict --verbose=2 "$konjugate" || fail "konjugate is not validly signed."
    signature="$(codesign -dv --verbose=4 "$konjugate" 2>&1)"
    echo "$signature" | grep -E '^(Identifier|Authority|TeamIdentifier|flags|Timestamp)' || true
    if $developerId; then
        echo "$signature" | grep -q '^Authority=Developer ID Application' || fail "konjugate is not signed with a Developer ID."
        echo "$signature" | grep -q 'flags=.*runtime' || fail "konjugate is not signed with the hardened runtime."
    fi
fi

# No Node and no app: the system's own folders only, and fresh folders for what the engine reads and writes.
if $windows; then systemPath="/usr/bin:$(cygpath -u "${SYSTEMROOT:-C:\\Windows}")/System32"; else systemPath="/usr/bin:/bin"; fi
mkdir -p "$work/home" "$work/library" "$work/toolchains" "$work/cache" "$work/out"
konjugate() {
    env -i HOME="$work/home" USERPROFILE="$work/home" APPDATA="$work/home" LOCALAPPDATA="$work/home" TMPDIR="$work" TEMP="$work" TMP="$work" \
        SYSTEMROOT="${SYSTEMROOT:-}" PATH="$systemPath" "$konjugate" "$@"
}
folders=(--library "$work/library" --toolchains "$work/toolchains" --cache "$work/cache")
if env -i PATH="$systemPath" sh -c 'command -v node' >/dev/null 2>&1; then echo "(node is in the system's own folders here; the engine does not use it)"; fi

capabilities="$(konjugate capabilities)"
echo "$capabilities" | grep -q '"metis":{"available":true' || fail "capabilities: $capabilities"
echo "capabilities: METIS available."

example="$projects/examples/thermalEquilibrium.kjt"
konjugate validate "$example" "${folders[@]}" --report "$work/out/validate.json"
grep -q '"valid": true' "$work/out/validate.json" || fail "validate: $(cat "$work/out/validate.json")"
echo "validate: the example is valid."

konjugate run "$example" "${folders[@]}" --target-time 10 --output-csv "$work/out/thermal.csv" --output-kjt "$work/out/thermal.kjt" --report "$work/out/run.json"
[ "$(wc -l < "$work/out/thermal.csv" | tr -d ' ')" = 101 ] || fail "run: $(wc -l < "$work/out/thermal.csv") lines in the CSV, not a header and 100 samples."
head -n 1 "$work/out/thermal.csv" | grep -q '^time (s),' || fail "run: the CSV's header is $(head -n 1 "$work/out/thermal.csv")."
grep -q '"ok": *true' "$work/out/run.json" || fail "run: $(cat "$work/out/run.json")"
konjugate validate "$work/out/thermal.kjt" "${folders[@]}" > /dev/null || fail "the project run wrote does not validate."
echo "run: 100 samples in the CSV, and the project with its result."

konjugate cat "$example" > "$work/out/cat.txt"
head -n 1 "$work/out/cat.txt" | grep -q '"format":"konjugate"' || fail "cat: $(head -n 1 "$work/out/cat.txt")"
echo "cat: $(wc -l < "$work/out/cat.txt" | tr -d ' ') lines."

if $programs; then
    konjugate run "$projects/tests/engine/fixtures/engineArchivePrograms.kjt" "${folders[@]}" --output-csv "$work/out/programs.csv"
    [ "$(tail -n 1 "$work/out/programs.csv" | tr -d '\r')" = "0.5,1,2,0.5,2,-1" ] || fail "programs: the last sample is $(tail -n 1 "$work/out/programs.csv")."
    echo "programs: the C++ and the Python program gave the expected values."
fi
if $fmus; then
    konjugate run "$projects/examples/pidController/HeatedRoomPid.kjt" "${folders[@]}" --build-fmus --output-csv "$work/out/heatedRoom.csv"
    [ "$(wc -l < "$work/out/heatedRoom.csv" | tr -d ' ')" = 241 ] || fail "FMUs: $(wc -l < "$work/out/heatedRoom.csv") lines in HeatedRoomPid's CSV, not 241."
    echo "FMUs: HeatedRoomPid ran its kept FMU."
fi
echo "The engine on its own works here."
