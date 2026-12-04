/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a release of Konjugate has checked of an Every platform FMU (docs/proposals/oneCompilerEveryPlatform.md, the release check,
// recommendation 16): the crossBuiltFmus job builds the FMUs once, each of the five CI runners runs them against its own engine and its
// own export, and scripts/everyPlatformChecks.mjs writes the result here from that release's artifacts. Per platform
// (`${platform}-${arch}`): 'matched' (every value of every case to the bit, or within the Stiff checks' tolerance where the native export
// is), 'differs' (with the largest relative difference), or absent (built, not run: no runner has that platform). null until a release has
// checked one; the export dialog then says so.
export const everyPlatformChecks = null;
