<!-- Copyright © 2027 Zenin Easa Panthakkalakath -->
<!-- The README inside the engine's archive (scripts/packEngineArchive.mjs leaves this comment out). One paragraph per line. -->

# Konjugate's engine, on its own

This is Konjugate's simulation engine as one command, `konjugate`, with no app, no Electron and no Node. It runs, validates and prints the same projects the Konjugate app does, and gives the same numbers, byte for byte.

```text
./konjugate validate model.kjt
./konjugate run model.kjt --target-time 30 --output-csv result.csv
./konjugate run model.kjt --output-kjt result.kjt     (the project with its result, to open in the app)
./konjugate cat model.kjt                             (the project as text, for Git diffs)
./konjugate batch model.kjt --parameters table.csv --output-dir runs    (one run per row of a table)
./konjugate batch model.kjt --design latin-hypercube --ranges ranges.json --samples 100 --seed 1 --output-dir runs
./konjugate batch-merge runs1 runs2 --output-dir runs  (slices of a batch, `--slice i/n`, put together)
./konjugate toolchains install                        (Konjugate's Zig and Python, for projects with programs)
./konjugate capabilities
```

Keep the folder together: `konjugate` finds the headers and sources it builds programs and FMUs against (`include`, `src`) and its Python SDK (`sdk`) beside it. Put the folder anywhere and add it to `PATH`, or link `konjugate` from a folder on `PATH`.

A project's programs and FMUs are built with Konjugate's own compiler and Python once `konjugate toolchains install` has fetched them (checked against the release's signed manifest), else with this computer's C++ compiler and Python. On a cluster, install them once on a login node into a shared folder and name it with `--toolchains <folder>` on the compute nodes. Plugins and FMUs are read from the same folders the app uses, so an engine and an app on one computer share them; `--library`, `--toolchains` and `--cache` name others.

`batch` runs a project once per row of a CSV table of parameter values (a header of `Owner.symbol` names, a row per run) or per point of a seeded Latin hypercube, on every core (`--jobs`), and writes each row's CSV, a `summary.csv` and a `batch.json`. `--slice i/n` runs every n-th row, so n processes, or the tasks of a cluster's job array, share a batch with no coordination, and `batch-merge` puts their folders together, giving the same files one batch gives. A batch run again into its folder runs only the rows not yet there.

On a cluster, the repository's `examples/cluster/slurm` runs a batch as a SLURM job array and merges it, and `packaging/apptainer/konjugate.def` builds an Apptainer image of this engine with Konjugate's toolchains.

Running a project runs its programs and FMUs as native code, with your rights, exactly as pressing Run in the app does: nothing is sandboxed. `--no-fmus` refuses any project with an FMU, and an FMU that has only its sources is built only with `--build-fmus`.

The Linux engine needs glibc 2.28 or newer (RHEL and Rocky 8, Debian 10, Ubuntu 18.10 and later). The macOS engine is signed and notarized by Konjugate's developer and needs macOS 15 or newer. The Windows engine is not code-signed yet; check its SHA-256 against the release's signed `update-manifest.json`.

Every command, option, exit status and refusal code is described in the engine's command-line reference: https://github.com/zenineasa/Konjugate/blob/master/docs/engineCli.md

Konjugate is licensed under the Mozilla Public License 2.0 (`LICENSE`). The software it is built with is listed in `ThirdPartyNotices.md`, with its licences in `thirdPartyLicenses`.
