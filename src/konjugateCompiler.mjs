/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Which C++ compiler builds a program, an FMU export or an FMU from its sources (docs/proposals/oneCompilerEveryPlatform.md, Part A,
// recommendations 3 and 4): the one set in Settings › Providers; else this computer's own, when it has one that runs, since every
// existing setup and every measured equality rests on it; else Konjugate's own compiler, Zig, which the installation carries and
// unpacks the first time it is needed. Nothing here starts a process: the main process passes what finds and prepares compilers.

// This computer's target as Zig names it, with the oldest system Konjugate supports (engine/src/cppToolchain.cpp, zigHostTarget).
export function zigTarget(platform = process.platform, arch = process.arch) {
    const architecture = arch === 'arm64' ? 'aarch64' : 'x86_64';
    if (platform === 'darwin') return `${architecture}-macos.11.0`;
    if (platform === 'win32') return `${architecture}-windows-gnu`;
    return `${architecture}-linux-gnu.2.28`;
}

// Whether a compiler path is Zig's executable.
export const isZig = (compiler) => /(^|[\\/])zig(\.exe)?$/i.test(String(compiler ?? ''));

// Whether this installation's packed Zig can build for this computer: it is carried, and on a Mac it carries the macOS headers
// (recommendation 21: a Zig packed without them leaves macOS builds to Xcode's tools).
export function konjugateZigUsable(descriptor, platform = process.platform) {
    return Boolean(descriptor) && (platform !== 'darwin' || descriptor.parts?.darwinHeaders !== false);
}

// The compiler to use, with where it comes from and why (for Settings and the build record):
//   { compiler, flavor, source: 'settings' | 'computer' | 'konjugate' | 'missing', reason }
// `choice` and `compilerPath` are the stored setting (src/providerToolchainStore.mjs). `detectComputer()` gives this computer's
// compiler when one runs ({ compiler, flavor }) or null; `fallbackComputer` is what to name when none does (today's bare "c++", so the
// build's own message says what is missing). `konjugate`: { usable(): boolean, prepare(): the zig executable's path }.
export async function chooseCppCompiler({ choice = '', compilerPath = '', detectComputer, konjugate, fallbackComputer = { compiler: 'c++', flavor: 'clang' } }) {
    if (compilerPath && (choice === 'other' || choice === '')) return { compiler: compilerPath, flavor: /(^|[\\/])cl(\.exe)?$/i.test(compilerPath) ? 'msvc' : isZig(compilerPath) ? 'zig' : 'clang', source: 'settings', reason: 'chosenOther' };
    const useKonjugate = async (reason) => ({ compiler: await konjugate.prepare(), flavor: 'zig', source: 'konjugate', reason });
    if (choice === 'konjugate') {
        if (await konjugate.usable()) return useKonjugate('chosenKonjugate');
        const computer = await detectComputer();
        return computer ? { ...computer, source: 'computer', reason: 'konjugateMissing' } : { ...fallbackComputer, source: 'missing', reason: 'konjugateMissing' };
    }
    const computer = await detectComputer();
    if (choice === 'computer') return computer ? { ...computer, source: 'computer', reason: 'chosenComputer' } : { ...fallbackComputer, source: 'missing', reason: 'noneFound' };
    if (computer) return { ...computer, source: 'computer', reason: 'automaticComputer' };
    if (await konjugate.usable()) return useKonjugate('automaticKonjugate');
    return { ...fallbackComputer, source: 'missing', reason: 'noneFound' };
}

// The C++ syntax check's command for Zig (the code editor's lint): `zig c++ -target …` and the engine's include folder.
export function zigLintFlags(includePath, platform = process.platform, arch = process.arch) {
    return ['c++', '-target', zigTarget(platform, arch), '-std=c++20', '-fsyntax-only', `-I${includePath}`];
}
