# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Checks a toolchain the snap build unpacked (distribution/snap/snapcraft.yaml) against the manifest packed with it
# (.konjugate-toolchain.json, written by src/packedToolchains.mjs's packToolchain): every file there, with its size, its SHA-256 and,
# when it is a program, its executable bit; every link pointing where it pointed. The same checks the app makes when it unpacks one
# (checkUnpacked in src/packedToolchains.mjs), made once at build time, since the snap is read-only and the app uses it in place.
# Exits 1, naming what is wrong, so a damaged or incomplete toolchain fails the snap's build rather than reaching anyone.
#
#   python3 checkUnpacked.py <unpacked toolchain folder>

import hashlib
import json
import os
import sys


def main(root):
    with open(os.path.join(root, '.konjugate-toolchain.json'), encoding='utf-8') as handle:
        manifest = json.load(handle)
    problems = []
    for path, expected in manifest.get('files', {}).items():
        full = os.path.join(root, *path.split('/'))
        if not os.path.isfile(full) or os.path.islink(full):
            problems.append(f'{path} is missing')
            continue
        if os.path.getsize(full) != expected['size']:
            problems.append(f'{path} has the wrong size')
            continue
        digest = hashlib.sha256()
        with open(full, 'rb') as handle:
            for chunk in iter(lambda: handle.read(1 << 20), b''):
                digest.update(chunk)
        if digest.hexdigest() != expected['sha256']:
            problems.append(f'{path} has the wrong contents')
        if expected.get('executable') and not os.access(full, os.X_OK):
            problems.append(f'{path} is not executable')
    for path, target in manifest.get('links', {}).items():
        full = os.path.join(root, *path.split('/'))
        if not os.path.islink(full) or os.readlink(full) != target:
            problems.append(f'{path} does not link to {target}')
    if problems:
        print(f'{manifest.get("name", root)}: {len(problems)} problem(s): ' + '; '.join(problems[:10]), file=sys.stderr)
        return 1
    print(f'{manifest.get("name")} {manifest.get("version")}: {len(manifest.get("files", {}))} files and {len(manifest.get("links", {}))} links as packed')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
