/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How a report names the engine build a timing used: its build type, optimisation, whether it is the shipped build, the compiler and
// its flags. In a module of its own, with no imports, so the report pages (benchmarks/pages.mjs) can be built without npm ci.

export function describeEngineBuild(build) {
    if (!build) return null;
    const optimisation = build.optimisation ?? [...`${build.flags ?? ''}`.matchAll(/(?:^|\s)(-O\S*)/g)].at(-1)?.[1];
    const kind = [build.buildType, optimisation, build.shipped ? 'the shipped build' : build.shipped === false ? 'not the shipped build' : null].filter(Boolean).join(', ');
    return [kind, build.compilerVersion, build.compileFlags ?? build.flags].filter(Boolean).join(' · ');
}
