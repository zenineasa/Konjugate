# Copyright © 2027 Zenin Easa Panthakkalakath

"""Konjugate's simulation engine for Python: run, validate and batch-run Konjugate projects from a notebook or a script.

The package carries the engine on its own (the `konjugate` command of the engine's archive, docs/engineCli.md) and drives it: every
function here runs that command and reads what it writes, so a result is, byte for byte, the engine's::

    import konjugate
    result = konjugate.run("thermalEquilibrium.kjt", target_time=10)
    batch = konjugate.batch("thermalEquilibrium.kjt", {"Conduction.conductance": [20, 45, 70]}, summary=["Hot body.temperature"])
    batch.summary

Results are tables: pandas DataFrames when pandas is installed (and `konjugate.use_pandas` is true), else `konjugate.Table`. A refusal
raises `KonjugateError` with the engine's code. The program SDK that projects' Python programs are written against (`from konjugate
import NodeProvider`, `konjugate.v2`) is the same package: it is the SDK the engine carries, importable here too.

docs/proposals/engineCommandLine.md, stage 8; docs/engineCli.md, "Python: the konjugate package".
"""

import csv
import json
import math
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import weakref
from pathlib import Path

__version__ = "development"

# True: tables are pandas DataFrames when pandas can be imported. False: always konjugate.Table.
use_pandas = True

_PACKAGE = Path(__file__).resolve().parent
_BINARY = "konjugate.exe" if os.name == "nt" else "konjugate"


def engine_path():
    """The `konjugate` binary this package runs: the one it carries, or the one the environment variable KONJUGATE_ENGINE_PATH names."""
    given = os.environ.get("KONJUGATE_ENGINE_PATH")
    path = Path(given) if given else _PACKAGE / "engine" / _BINARY
    if not path.is_file():
        raise KonjugateError("ENGINE_UNAVAILABLE", f"There is no Konjugate engine at {path}.", 1)
    if os.name != "nt" and not os.access(path, os.X_OK):
        try:
            # Executable for whoever may read it, no one more (pip may drop the bit a wheel gives it).
            mode = path.stat().st_mode
            path.chmod(mode | ((mode & 0o444) >> 2))
        except OSError:
            pass
    return str(path)


# ---- The program SDK ------------------------------------------------------------------------------------------------------------------

def _sdk_directory():
    # Where the engine finds it (engine/src/runFolders.cpp engineSdkDirectory): beside the binary, or a checkout's engine folder.
    try:
        here = Path(engine_path()).resolve().parent
    except KonjugateError:
        return None
    for candidate in (here, here.parent.parent / "engine"):
        package = candidate / "sdk" / "python" / "konjugate"
        if (package / "__init__.py").is_file():
            return package
    return None


def _load_sdk():
    # The SDK's own package, konjugate, made part of this one: its names here, its modules (konjugate.v2, konjugate.objective) found
    # through __path__. A program the engine runs imports the SDK itself (the engine puts it first on PYTHONPATH), never this file.
    package = _sdk_directory()
    if package is None:
        return
    source = package / "__init__.py"
    # Named konjugate, so its classes say they are konjugate's, as they do when the engine imports the SDK itself.
    names = {"__name__": __name__}
    exec(compile(source.read_text(encoding="utf-8"), str(source), "exec"), names)
    for name in names.get("__all__", []):
        globals()[name] = names[name]
    __path__.append(str(package))


# ---- Errors and tables ----------------------------------------------------------------------------------------------------------------

class KonjugateError(Exception):
    """The engine refused a command, or failed: `code` is its code (docs/engineCli.md lists them), `message` its sentence, `exit_status`
    the command's exit status and `values` what the message holds (a path, a column, ...)."""

    def __init__(self, code, message, exit_status, values=None, output=""):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.exit_status = exit_status
        self.values = dict(values or {})
        self.output = output


class Table:
    """A table read from a CSV the engine wrote: `columns` (the header) and `rows` (lists of values, numbers as floats, other text as it
    is, an empty cell as None). `table["name"]` is one column as a list; `to_pandas()` makes a DataFrame."""

    def __init__(self, columns, rows):
        self.columns = list(columns)
        self.rows = [list(row) for row in rows]

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, column):
        index = self.columns.index(column)
        return [row[index] for row in self.rows]

    def __iter__(self):
        return (dict(zip(self.columns, row)) for row in self.rows)

    def __repr__(self):
        return f"Table({len(self.rows)} rows: {', '.join(self.columns)})"

    def to_pandas(self):
        import pandas

        return pandas.DataFrame(self.rows, columns=self.columns)


def _cell(text):
    if text == "":
        return None
    try:
        return float(text)
    except ValueError:
        return text


def read_table(path):
    """A CSV the engine wrote (a run's, a batch's summary.csv or parameters.csv) as a table: a DataFrame or a Table (see use_pandas)."""
    if use_pandas:
        try:
            import pandas
        except ImportError:
            pandas = None
        if pandas is not None:
            # Round-trip parsing: pandas' default float parser can be one unit in the last place off the engine's numbers.
            return pandas.read_csv(path, float_precision="round_trip")
    with open(path, newline="", encoding="utf-8") as stream:
        reader = csv.reader(stream)
        header = next(reader, [])
        return Table(header, [[_cell(cell) for cell in row] for row in reader])


# ---- Running the engine ---------------------------------------------------------------------------------------------------------------

def _stop(child):
    """Stops an engine this started, as Ctrl-C in a terminal stops it: asked first (SIGINT, or on Windows the end of its process), so it
    ends the programs it started in process groups of their own and a batch ends its workers; killed only if it has not ended after ten
    seconds."""
    try:
        if os.name == "nt":
            child.terminate()
        else:
            child.send_signal(signal.SIGINT)
        child.wait(timeout=10)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait()
    except OSError:
        pass


def command(*arguments, check=True, password=None, progress=False):
    """Runs `konjugate <arguments>` and returns its subprocess.CompletedProcess (stdout and stderr as text). With check, a nonzero exit
    raises KonjugateError read from its `CODE: message` line. With progress, standard output is printed as it comes."""
    environment = dict(os.environ)
    if password is not None:
        environment["KONJUGATE_PASSWORD"] = password
    line = [engine_path(), *[str(argument) for argument in arguments]]
    child = subprocess.Popen(line, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8",
                             errors="replace", env=environment)
    printed = []
    errors = []
    # Standard error read meanwhile, on a thread of its own: an engine that writes more of it than a pipe holds (a compiler's
    # diagnostics, a program's prints) would otherwise wait for it to be read while this waits for standard output to end.
    reader = threading.Thread(target=lambda: errors.append(child.stderr.read()), daemon=True)
    reader.start()
    try:
        for text in child.stdout:
            printed.append(text)
            if progress:
                sys.stdout.write(text)
                sys.stdout.flush()
        child.wait()
    except BaseException:
        # Interrupted (KeyboardInterrupt in a notebook): the engine is stopped, not left running, and its own programs with it.
        _stop(child)
        raise
    finally:
        reader.join()
        child.stdout.close()
        child.stderr.close()
    completed = subprocess.CompletedProcess(line, child.returncode, "".join(printed), "".join(errors))
    if check and completed.returncode != 0:
        raise _refusal(completed)
    return completed


def _refusal(completed, report=None):
    if report is not None and report.get("ok") is False and report.get("code"):
        return KonjugateError(report["code"], report.get("message", ""), completed.returncode, report.get("values"), completed.stderr)
    # The engine's refusal is the last such line it writes: a program's print before it ("NOTE: ...") is not the engine's code.
    for line in reversed(completed.stderr.splitlines()):
        code, separator, message = line.partition(": ")
        if separator and code and code.replace("_", "").isalnum() and code.upper() == code:
            return KonjugateError(code, message, completed.returncode, None, completed.stderr)
    text = completed.stderr.strip() or completed.stdout.strip()
    return KonjugateError("ENGINE_FAILURE", text or f"konjugate exited with {completed.returncode}.", completed.returncode, None, completed.stderr)


def _flags(configuration=None, target_time=None, record_array_parts=False, no_fmus=False, build_fmus=False, library=None, toolchains=None,
           cache=None):
    flags = []
    if configuration is not None:
        flags += ["--configuration", os.fspath(configuration)]
    if target_time is not None:
        flags += ["--target-time", _number(target_time)]
    if record_array_parts:
        flags.append("--record-array-parts")
    if no_fmus:
        flags.append("--no-fmus")
    if build_fmus:
        flags.append("--build-fmus")
    for name, folder in (("library", library), ("toolchains", toolchains), ("cache", cache)):
        if folder is not None:
            flags += [f"--{name}", os.fspath(folder)]
    return flags


def _number(value):
    if isinstance(value, bool):
        raise TypeError("a number is wanted, not True or False")
    if isinstance(value, int):
        return str(value)
    number = float(value)
    if not math.isfinite(number):
        raise ValueError(f"a finite number is wanted, not {number!r}")
    return repr(number)


def _read_report(path):
    try:
        with open(path, encoding="utf-8") as stream:
            return json.load(stream)
    except (OSError, ValueError):
        return None


def run(project, *, configuration=None, target_time=None, record_array_parts=False, output_csv=None, output_kjt=None, no_fmus=False,
        build_fmus=False, library=None, toolchains=None, cache=None, password=None):
    """Runs a project (`konjugate run`) and returns its result as a table: a `time (s)` column, then one column per state, as
    `run --output-csv` writes it. `output_csv` and `output_kjt` keep the CSV and the project with its result as files too."""
    flags = _flags(configuration, target_time, record_array_parts, no_fmus, build_fmus, library, toolchains, cache)
    with tempfile.TemporaryDirectory(prefix="konjugate-") as scratch:
        csv_path = os.fspath(output_csv) if output_csv is not None else os.path.join(scratch, "result.csv")
        report_path = os.path.join(scratch, "report.json")
        arguments = ["run", os.fspath(project), *flags, "--output-csv", csv_path, "--report", report_path]
        if output_kjt is not None:
            arguments += ["--output-kjt", os.fspath(output_kjt)]
        completed = command(*arguments, check=False, password=password)
        if completed.returncode != 0:
            raise _refusal(completed, _read_report(report_path))
        return read_table(csv_path)


def validate(project, *, no_fmus=False, build_fmus=False, library=None, toolchains=None, cache=None, password=None):
    """Validates a project (`konjugate validate`) and returns its report as a dict: `valid`, `summary` and `issues`. A model that does not
    pass is a report with `valid` false, not an error."""
    flags = _flags(None, None, False, no_fmus, build_fmus, library, toolchains, cache)
    with tempfile.TemporaryDirectory(prefix="konjugate-") as scratch:
        report_path = os.path.join(scratch, "report.json")
        completed = command("validate", os.fspath(project), *flags, "--report", report_path, check=False, password=password)
        report = _read_report(report_path)
        if completed.returncode not in (0, 2) or report is None or report.get("ok") is False:
            raise _refusal(completed, report)
        return report


# ---- Batch runs -----------------------------------------------------------------------------------------------------------------------

class BatchResult:
    """A batch's folder (`konjugate batch`, docs/engineCli.md "Batch runs"): `output_dir`, `info` (its batch.json), `succeeded` and
    `failed` (rows), `summary` (summary.csv: a line per finished row) and `parameters` (parameters.csv) as tables, and `row(n)`, the CSV of
    row n (counting from 1)."""

    def __init__(self, output_dir, output="", temporary=False):
        self.output_dir = Path(output_dir)
        self.output = output
        with open(self.output_dir / "batch.json", encoding="utf-8") as stream:
            self.info = json.load(stream)
        self.succeeded = self.info.get("succeeded", 0)
        self.failed = self.info.get("failed", 0)
        # A folder batch() made for itself (no output_dir given) is removed with the result: when it is no longer used, at the latest when
        # Python ends, or by remove().
        self._remover = weakref.finalize(self, shutil.rmtree, str(self.output_dir), True) if temporary else None

    def remove(self):
        """Removes the batch's folder now, when batch() made it for itself (no output_dir given)."""
        if self._remover is not None:
            self._remover()

    @property
    def summary(self):
        return read_table(self.output_dir / "summary.csv")

    @property
    def parameters(self):
        return read_table(self.output_dir / "parameters.csv")

    def row(self, number):
        for entry in self.info.get("runs", []):
            if entry.get("row") == number:
                if not entry.get("file"):
                    raise KonjugateError(entry.get("code", "ROW_FAILED"), entry.get("message", f"Row {number} failed."), 1, {"row": number})
                # A batch.json someone else wrote may name any file: only one in the batch's own folder is read.
                folder = self.output_dir.resolve()
                path = (folder / str(entry["file"])).resolve()
                if folder not in path.parents:
                    raise KonjugateError("BATCH_NOT_FOUND", f"Row {number}'s file ({entry['file']}) is not in {self.output_dir}.", 3, {"row": number})
                return read_table(path)
        raise KeyError(f"row {number} is not in {self.output_dir}")

    def __repr__(self):
        return f"BatchResult({self.output_dir}: {self.succeeded} succeeded, {self.failed} failed)"


def _write_table(table, path):
    # A table of parameter sets as the engine reads it: a header of column names, a row per run, every cell a number.
    if hasattr(table, "to_csv") and hasattr(table, "columns"):
        columns = [str(column) for column in table.columns]
        rows = table.itertuples(index=False, name=None)
    elif isinstance(table, Table):
        columns, rows = table.columns, table.rows
    elif isinstance(table, dict):
        columns = [str(column) for column in table]
        lengths = {len(values) for values in table.values()}
        if len(lengths) > 1:
            raise ValueError("every column of the table must have as many values")
        rows = zip(*table.values())
    else:
        listed = list(table)
        if not listed or not all(isinstance(row, dict) for row in listed):
            raise TypeError("a table is a CSV file, a DataFrame, a dict of columns or a list of dicts")
        columns = list(listed[0])
        if any(list(row) != columns for row in listed):
            raise ValueError("every row of the table must name the same columns in the same order")
        rows = ([row[column] for column in columns] for row in listed)
    with open(path, "w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(columns)
        for row in rows:
            writer.writerow([_number(value) for value in row])


def _bound(value):
    if isinstance(value, bool):
        raise TypeError("a range's bounds are numbers, not True or False")
    number = float(value)
    if not math.isfinite(number):
        raise ValueError(f"a range's bounds are finite numbers, not {number!r}")
    return number


def _ranges(ranges):
    if isinstance(ranges, dict):
        return [{"key": key, "minimum": _bound(bounds[0]), "maximum": _bound(bounds[1])} for key, bounds in ranges.items()]
    return [dict(entry) for entry in ranges]


def _slice(value):
    if isinstance(value, str):
        return value
    index, count = value
    return f"{int(index)}/{int(count)}"


def _summary_item(name):
    # One output of a list: quoted, as --summary reads a name holding a comma or a quote (its quotes doubled).
    name = str(name)
    if "," in name or '"' in name:
        return '"' + name.replace('"', '""') + '"'
    return name


def batch(project, table=None, *, ranges=None, samples=None, seed=None, output_dir=None, slice=None, jobs=None, summary=None,
          configuration=None, target_time=None, record_array_parts=False, no_fmus=False, build_fmus=False, library=None, toolchains=None,
          cache=None, password=None, progress=False):
    """Runs a project once per row of a table (`konjugate batch`) and returns a BatchResult.

    `table` is a CSV file, a DataFrame, a dict of columns ({"Conduction.conductance": [20, 45]}) or a list of dicts, its columns named as
    the engine names them (a shared parameter by its name, a node's or relationship's as "Owner.symbol", a start value as "Owner.state").
    Or, in place of a table, a seeded Latin hypercube: `ranges` ({"Owner.symbol": (minimum, maximum)}), `samples` and `seed`.
    `output_dir` is the batch's folder (a new temporary one when not given, removed with the result); run again into it, the batch runs
    only the rows not there yet.
    `slice` is (i, n) or "i/n", `jobs` the rows run at once, `summary` the outputs summary.csv gives ("Owner.state", "max(Owner.state)",
    ...; a list's names may hold commas). A row that fails is recorded in the result, not raised; a refusal of the batch itself raises
    KonjugateError."""
    if (table is None) == (ranges is None):
        raise TypeError("give a table, or ranges with samples and seed, not both")
    made = output_dir is None
    if made:
        output_dir = tempfile.mkdtemp(prefix="konjugate-batch-")
    try:
        return _batch(project, table, ranges, samples, seed, output_dir, slice, jobs, summary, configuration, target_time, record_array_parts,
                      no_fmus, build_fmus, library, toolchains, cache, password, progress, made)
    except BaseException:
        # A folder made here for a batch that was refused (or interrupted) is not left behind.
        if made:
            shutil.rmtree(output_dir, ignore_errors=True)
        raise


def _batch(project, table, ranges, samples, seed, output_dir, slice, jobs, summary, configuration, target_time, record_array_parts, no_fmus,
           build_fmus, library, toolchains, cache, password, progress, temporary=False):
    arguments = ["batch", os.fspath(project)]
    with tempfile.TemporaryDirectory(prefix="konjugate-") as scratch:
        if table is not None:
            if isinstance(table, (str, os.PathLike)):
                arguments += ["--parameters", os.fspath(table)]
            else:
                # Always this name and these bytes for the same values: batch.json records the table's name and SHA-256, and a batch run
                # again into its folder must find the same table.
                path = os.path.join(scratch, "table.csv")
                _write_table(table, path)
                arguments += ["--parameters", path]
        else:
            if samples is None or seed is None:
                raise TypeError("a Latin hypercube needs ranges, samples and seed")
            path = os.path.join(scratch, "ranges.json")
            with open(path, "w", encoding="utf-8") as stream:
                json.dump(_ranges(ranges), stream, allow_nan=False)
            arguments += ["--design", "latin-hypercube", "--ranges", path, "--samples", str(int(samples)), "--seed", _number(seed)]
        arguments += ["--output-dir", os.fspath(output_dir)]
        if slice is not None:
            arguments += ["--slice", _slice(slice)]
        if jobs is not None:
            arguments += ["--jobs", str(int(jobs))]
        if summary:
            arguments += ["--summary", summary if isinstance(summary, str) else ",".join(_summary_item(item) for item in summary)]
        arguments += _flags(configuration, target_time, record_array_parts, no_fmus, build_fmus, library, toolchains, cache)
        completed = command(*arguments, check=False, password=password, progress=progress)
    # 1: some rows failed, which the result records.
    if completed.returncode not in (0, 1) or not (Path(output_dir) / "batch.json").is_file():
        raise _refusal(completed)
    return BatchResult(output_dir, completed.stdout, temporary)


def batch_merge(directories, output_dir, *, progress=False):
    """Puts the folders of a batch's slices together (`konjugate batch-merge`) and returns the merged BatchResult. Rows that no folder has
    raise KonjugateError with the code BATCH_INCOMPLETE; failed rows are recorded in the result."""
    completed = command("batch-merge", *[os.fspath(directory) for directory in directories], "--output-dir", os.fspath(output_dir), check=False,
                        progress=progress)
    if completed.returncode != 0 and (completed.returncode != 1 or "BATCH_INCOMPLETE:" in completed.stderr or not (Path(output_dir) / "batch.json").is_file()):
        raise _refusal(completed)
    return BatchResult(output_dir, completed.stdout)


def _main():
    """The `konjugate` command pip puts on PATH: the engine itself, with the arguments as given."""
    line = [engine_path(), *sys.argv[1:]]
    if os.name == "nt":
        try:
            sys.exit(subprocess.call(line))
        except KeyboardInterrupt:
            sys.exit(130)
    # The engine names itself by argv[0] in its usage lines: konjugate, as the engine on its own is called.
    os.execv(line[0], ["konjugate", *line[1:]])


_load_sdk()
