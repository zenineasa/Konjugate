#!/bin/sh
# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Starts Konjugate inside its strict snap (docs/proposals/oneCompilerEveryPlatform.md, Part E).
#
# Where it builds: snapd's AppArmor profile lets the snap map and run what is in $SNAP, $SNAP_USER_DATA, $SNAP_USER_COMMON and its private
# /tmp, but not what is in the person's home folder (the home interface grants no `m`), so nothing is ever built next to a project. Zig's
# cache (each target's runtime, built once) and the program builds go to $SNAP_USER_COMMON, kept across refreshes so a refresh does not
# rebuild them; Konjugate's Python environment goes to $SNAP_USER_DATA/python-env (per revision, made by the app); temporary builds to
# /tmp, which TMPDIR already is. The app finds the same paths itself (src/snapEnvironment.mjs) and uses the Zig and Python unpacked in the
# snap in place. A person's own user-site Python packages are left out: they would be home-folder code the profile cannot load. So is the
# PYTHONPATH the gnome extension's launcher (desktop-launch, run before this) points at its runtime's Python 3.12 packages: Konjugate's
# Python is another version, and its environment holds what a program imports.
#
# Electron always starts with --no-sandbox here. Chromium's sandbox needs unprivileged user namespaces, which a snap may create only with
# browser-support's allow-sandbox, and the Snap Store grants that only to vetted publishers, mostly real browsers; the snap does not ask
# for it (snapcraft.yaml), so the strict confinement is the boundary, as for most Electron snaps. Revisit if Konjugate becomes a verified
# publisher.

if [ -n "$SNAP_USER_COMMON" ]; then
    export ZIG_GLOBAL_CACHE_DIR="${ZIG_GLOBAL_CACHE_DIR:-$SNAP_USER_COMMON/zig-cache}"
    export ZIG_LOCAL_CACHE_DIR="${ZIG_LOCAL_CACHE_DIR:-$ZIG_GLOBAL_CACHE_DIR}"
    mkdir -p "$ZIG_GLOBAL_CACHE_DIR" "$SNAP_USER_COMMON/programs"
fi
export PYTHONNOUSERSITE=1
unset PYTHONPATH

exec "$SNAP/usr/lib/konjugate/Konjugate" --no-sandbox "$@"
