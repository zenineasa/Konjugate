<!-- Copyright © 2027 Zenin Easa Panthakkalakath -->
<!-- The pip package's description (scripts/packEngineWheel.mjs puts it in the wheel's METADATA, without these comments). One paragraph per line. -->

# Konjugate for Python

Konjugate's simulation engine, as a Python package: run, validate and batch-run Konjugate projects (`.kjt`) from a notebook or a script, with the same numbers the Konjugate app gives, byte for byte. The wheel carries the engine itself, so `pip install konjugate` is all a computer needs, Google Colab and Kaggle included. No app, no Electron and no Node.

```python
import konjugate

result = konjugate.run("thermalEquilibrium.kjt", target_time=10)      # a table: time (s), then each state
report = konjugate.validate("thermalEquilibrium.kjt")                  # a dict: valid, summary, issues

batch = konjugate.batch(
    "thermalEquilibrium.kjt",
    {"Conduction.conductance": [20, 45, 70, 95], "Hot body.temperature": [330, 360, 390, 420]},
    target_time=10,
    summary=["Hot body.temperature", "max(Cold body.temperature)"],
)
batch.summary        # a line per row: its values, its status and the outputs asked for
batch.row(3)         # row 3's result

design = konjugate.batch("thermalEquilibrium.kjt", ranges={"Conduction.conductance": (10, 100)}, samples=100, seed=1)
```

Tables are pandas DataFrames when pandas is installed (`pip install konjugate[pandas]`), else `konjugate.Table` (`columns`, `rows`, `table["column"]`, `to_pandas()`). A refusal raises `konjugate.KonjugateError`, whose `code` is the engine's (`PARAMETER_NOT_FOUND`, `MODEL_INVALID`, ...); a batch row that fails is recorded in the result and the other rows run.

`batch` runs every core (`jobs=`), in slices (`slice=(i, n)`) merged with `konjugate.batch_merge`, and into a folder (`output_dir=`) that a batch run again completes. The package also puts the engine's own command, `konjugate`, on `PATH`: `konjugate run model.kjt --target-time 30 --output-csv result.csv`.

A project's programs and FMUs run as native code, exactly as pressing Run in the app does; `no_fmus=True` refuses any project with an FMU. Programs are built with this computer's C++ compiler and Python, or with Konjugate's own after `konjugate toolchains install`. The program SDK their Python programs are written against (`from konjugate import NodeProvider`, `konjugate.v2`) is in this package too.

Wheels: macOS 15 or newer (Apple silicon and Intel), Linux x86-64 and arm64 with glibc 2.28 or newer (`manylinux_2_28`), Windows x64; any Python from 3.9.

Every command, option and refusal code: https://github.com/zenineasa/Konjugate/blob/master/docs/engineCli.md. Konjugate is licensed under the Mozilla Public License 2.0; the software the engine is built with is listed in `konjugate/engine/ThirdPartyNotices.md`, with its licences in `konjugate/engine/thirdPartyLicenses`.
