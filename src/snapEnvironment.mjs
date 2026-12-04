/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate inside its strict snap (docs/proposals/oneCompilerEveryPlatform.md, Part E): where snapd's AppArmor profile lets it build and
// run what it builds. The snap carries Zig and Python unpacked, in $SNAP (read and run, never written), so they are used in place with no
// unpack step; Zig's cache and the program builds go to $SNAP_USER_COMMON, kept across refreshes so a refresh does not rebuild them; the
// Python environment to $SNAP_USER_DATA, per revision, so a refresh that changes Python starts a fresh one; temporary builds to the snap's
// private /tmp, as anywhere. Never the person's home folder or a project's: the home interface grants no `m`, so a library there could
// not be loaded. distribution/snap/launch.sh sets the same paths for whatever it starts; this is how the app finds them. Plain Node.

import { join } from 'node:path';

// The layout when this is the Konjugate snap (snapd sets SNAP, SNAP_NAME, SNAP_USER_DATA and SNAP_USER_COMMON), else null.
export function snapLayout(env = process.env) {
    if (env.SNAP_NAME !== 'konjugate' || !env.SNAP || !env.SNAP_USER_DATA || !env.SNAP_USER_COMMON) return null;
    const toolchains = join(env.SNAP, 'usr', 'lib', 'konjugate', 'resources', 'toolchains');
    return {
        instance: env.SNAP_INSTANCE_NAME || env.SNAP_NAME,
        toolchains,
        zig: join(toolchains, 'zig'),
        python: join(toolchains, 'python'),
        zigCache: join(env.SNAP_USER_COMMON, 'zig-cache'),
        programBuilds: join(env.SNAP_USER_COMMON, 'programs'),
        pythonEnvironment: join(env.SNAP_USER_DATA, 'python-env')
    };
}
