#!/usr/bin/env bash
# Copyright © 2027 Zenin Easa Panthakkalakath

# The pip package checked as a person gets it (docs/proposals/engineCommandLine.md, stage 8): the wheel scripts/packEngineWheel.mjs made,
# installed with no index and nothing else into a fresh virtual environment, then the package's tests (packaging/python/tests) run against
# it with `python -I`, from a folder outside the checkout, so the installed package and the engine it carries are what they use; and the
# `konjugate` command pip puts on PATH. Bash only: it runs on a clean runner and in a manylinux_2_28 container.
#
#   scripts/smokeTestEngineWheel.sh <wheel> --projects <checkout> [--python <python 3.9 or newer>]

set -euo pipefail

wheel=""
projects=""
python=""
while [ $# -gt 0 ]; do
    case "$1" in
        --projects) projects="$2"; shift 2 ;;
        --python) python="$2"; shift 2 ;;
        -*) echo "Unknown option $1" >&2; exit 64 ;;
        *) wheel="$1"; shift ;;
    esac
done
if [ -z "$wheel" ] || [ -z "$projects" ]; then
    echo "Usage: scripts/smokeTestEngineWheel.sh <wheel> --projects <checkout> [--python <python>]" >&2
    exit 64
fi

fail() { echo "FAILED: $*" >&2; exit 1; }
case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) windows=true ;;
    *) windows=false ;;
esac
native() { if $windows; then cygpath -w "$1"; else echo "$1"; fi; }
wheel="$(cd "$(dirname "$wheel")" && pwd)/$(basename "$wheel")"
projects="$(cd "$projects" && pwd)"
if [ -z "$python" ]; then
    if $windows; then python=python; else python=python3; fi
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/konjugateWheelSmoke.XXXXXX")"
trap 'rm -rf "$work"' EXIT
unset KONJUGATE_ENGINE_PATH PYTHONPATH

"$python" -I -m venv "$(native "$work/venv")"
if $windows; then bin="$work/venv/Scripts"; venvPython="$bin/python.exe"; command="$bin/konjugate.exe"
else bin="$work/venv/bin"; venvPython="$bin/python"; command="$bin/konjugate"; fi
echo "Python: $("$venvPython" -I --version 2>&1)"
"$venvPython" -I -m pip install --no-index --no-deps --disable-pip-version-check --quiet "$(native "$wheel")"
installed="$("$venvPython" -I -c 'import konjugate, os; print(os.path.dirname(konjugate.__file__))')"
echo "Installed $(basename "$wheel") in a fresh virtual environment: $installed"

if $windows; then binary="$installed\\engine\\konjugate.exe"; else binary="$installed/engine/konjugate"; fi
if [ "$(uname -s)" = Darwin ]; then
    codesign --verify --strict "$binary" || fail "the installed engine's signature does not verify."
    echo "The installed engine's signature verifies."
fi
if [ "$(uname -s)" = Linux ]; then
    if command -v objdump >/dev/null 2>&1; then
        newest="$(objdump -T "$binary" | grep -o 'GLIBC_[0-9][0-9.]*' | sed 's/GLIBC_//' | sort -u -t. -k1,1n -k2,2n -k3,3n | tail -n 1)"
        [ "$(printf '%s\n2.28\n' "$newest" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)" = 2.28 ] || fail "the wheel's engine needs glibc $newest, newer than manylinux_2_28 allows."
        echo "The newest glibc symbol version the wheel's engine needs: $newest"
    fi
    if command -v auditwheel >/dev/null 2>&1; then auditwheel show "$wheel" || fail "auditwheel could not read the wheel."; fi
fi

# The package's tests from a folder outside the checkout, against the installed package.
mkdir "$work/tests"
cp "$projects/packaging/python/tests/test_konjugate.py" "$work/tests/"
(cd "$work" && KONJUGATE_TEST_INSTALLED=1 KONJUGATE_TEST_PROJECTS="$(native "$projects")" "$venvPython" -I -m unittest discover -s tests -v) \
    || fail "the package's tests."

# The command pip put on PATH is the engine, named konjugate.
[ -f "$command" ] || fail "pip put no konjugate command in $bin."
"$command" capabilities | grep -q '"metis":{"available":true' || fail "konjugate capabilities from the command pip installed."
"$command" run "$(native "$projects/examples/thermalEquilibrium.kjt")" --target-time 10 --output-csv "$(native "$work/command.csv")" > /dev/null \
    || fail "konjugate run from the command pip installed."
[ "$(wc -l < "$work/command.csv" | tr -d ' ')" = 101 ] || fail "konjugate run wrote $(wc -l < "$work/command.csv") lines."
usage="$("$command" batch 2>&1 || true)"
echo "$usage" | grep -q 'Usage: konjugate batch' || fail "the usage line does not name konjugate: $usage"
echo "The konjugate command pip installed runs the engine."
echo "The pip package works here."
