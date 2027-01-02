# Copyright © 2027 Zenin Easa Panthakkalakath

"""The pip package's Python API (packaging/python/konjugate), against a real engine: each result must be the engine's own, byte for byte.

Run against an installed wheel (scripts/smokeTestEngineWheel.sh does: KONJUGATE_TEST_INSTALLED=1, the bundled engine) or from a checkout:

    KONJUGATE_ENGINE_PATH=out/engineArchive/konjugate-engine-<version>-<platform>/konjugate PYTHONPATH=packaging/python \\
        python3 -m unittest discover -s packaging/python/tests -v

KONJUGATE_TEST_PROJECTS names the checkout whose examples it runs (by default the one this file is in).
"""

import filecmp
import importlib
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

import konjugate

PROJECTS = Path(os.environ.get("KONJUGATE_TEST_PROJECTS") or Path(__file__).resolve().parents[3])
EXAMPLE = str(PROJECTS / "examples" / "thermalEquilibrium.kjt")
TABLE = {"Conduction.conductance": [20, 45, 70, 95], "Hot body.temperature": [330, 360, 390, 420]}
SUMMARY = ["Hot body.temperature", "max(Cold body.temperature)"]

try:
    import pandas
except ImportError:
    pandas = None


def engine(*arguments):
    return subprocess.run([konjugate.engine_path(), *arguments], capture_output=True, text=True, encoding="utf-8")


class PlainTables(unittest.TestCase):
    """Tables as konjugate.Table, whether or not pandas is installed."""

    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory(prefix="konjugateTest-")
        self.folder = Path(self.scratch.name)
        self.addCleanup(self.scratch.cleanup)
        konjugate.use_pandas = False
        self.addCleanup(setattr, konjugate, "use_pandas", True)

    def test_the_engine_is_the_one_carried(self):
        path = Path(konjugate.engine_path())
        self.assertTrue(path.is_file())
        if os.environ.get("KONJUGATE_TEST_INSTALLED") == "1":
            self.assertEqual(path.parent, Path(konjugate.__file__).resolve().parent / "engine")
            self.assertNotEqual(konjugate.__version__, "development")
        capabilities = json.loads(konjugate.command("capabilities").stdout)
        self.assertTrue(capabilities["metis"]["available"])

    def test_run_gives_the_engines_csv(self):
        kept = self.folder / "kept.csv"
        project = self.folder / "withResult.kjt"
        table = konjugate.run(EXAMPLE, target_time=10, output_csv=kept, output_kjt=project)
        self.assertIsInstance(table, konjugate.Table)
        self.assertEqual(len(table), 101)
        self.assertEqual(table.columns[0], "time (s)")
        self.assertEqual(table["time (s)"][-1], 10.0)
        direct = self.folder / "direct.csv"
        self.assertEqual(engine("run", EXAMPLE, "--target-time", "10", "--output-csv", str(direct)).returncode, 0)
        self.assertEqual(kept.read_bytes(), direct.read_bytes())
        self.assertTrue(project.is_file())
        self.assertTrue(konjugate.validate(project)["valid"])

    def test_validate_returns_the_report(self):
        report = konjugate.validate(EXAMPLE)
        self.assertIs(report["valid"], True)
        self.assertIn("issues", report)

    def test_refusals_carry_the_engines_code(self):
        with self.assertRaises(konjugate.KonjugateError) as raised:
            konjugate.run(str(self.folder / "missing.kjt"), target_time=1)
        self.assertEqual(raised.exception.code, "INPUT_NOT_FOUND")
        self.assertEqual(raised.exception.exit_status, 3)
        self.assertEqual(raised.exception.values["path"], str(self.folder / "missing.kjt"))
        with self.assertRaises(konjugate.KonjugateError) as raised:
            konjugate.run(EXAMPLE, target_time=-1)
        self.assertEqual(raised.exception.code, "TARGET_TIME_INVALID")
        with self.assertRaises(konjugate.KonjugateError) as raised:
            konjugate.batch(EXAMPLE, {"Nothing.here": [1]}, target_time=1, output_dir=self.folder / "refused")
        self.assertEqual(raised.exception.code, "PARAMETER_NOT_FOUND")
        self.assertEqual(raised.exception.exit_status, 3)
        with self.assertRaises(konjugate.KonjugateError) as raised:
            konjugate.validate(str(self.folder / "missing.kjt"))
        self.assertEqual(raised.exception.code, "INPUT_NOT_FOUND")

    def test_batch_of_a_table(self):
        result = konjugate.batch(EXAMPLE, TABLE, target_time=10, summary=SUMMARY, jobs=2, output_dir=self.folder / "batch")
        self.assertEqual((result.succeeded, result.failed), (4, 0))
        summary = result.summary
        self.assertEqual(summary.columns, ["row", "Conduction.conductance", "Hot body.temperature", "status", "code", *SUMMARY])
        self.assertEqual(summary["status"], ["ok"] * 4)
        self.assertEqual(summary["Conduction.conductance"], [20.0, 45.0, 70.0, 95.0])
        self.assertEqual(result.parameters["Hot body.temperature"], [330.0, 360.0, 390.0, 420.0])
        row = result.row(3)
        self.assertEqual(len(row), 101)
        # Row 3 is the run of the project with row 3's values: its last hot temperature is the summary's (the column after code, as the
        # start value's column has the same name).
        self.assertEqual(row[row.columns[1]][-1], summary.rows[2][5])
        self.assertEqual(row[row.columns[1]][0], 390.0)
        self.assertEqual(result.info["rows"], 4)
        # The same table as a list of rows is the same batch: run again into the folder, it finds every row there.
        rows = [dict(zip(TABLE, values)) for values in zip(*TABLE.values())]
        again = konjugate.batch(EXAMPLE, rows, target_time=10, summary=SUMMARY, output_dir=self.folder / "batch")
        self.assertIn("4 already there, 0 to run", again.output)
        self.assertEqual(again.info, result.info)

    def test_batch_of_a_csv_file_equals_the_engines_batch(self):
        table = self.folder / "table.csv"
        table.write_text("Conduction.conductance,Hot body.temperature\n20,330\n45,360\n70,390\n95,420\n", encoding="utf-8")
        konjugate.batch(EXAMPLE, table, target_time=10, summary=SUMMARY, output_dir=self.folder / "api")
        direct = engine("batch", EXAMPLE, "--parameters", str(table), "--target-time", "10", "--summary", ",".join(SUMMARY),
                        "--output-dir", str(self.folder / "direct"))
        self.assertEqual(direct.returncode, 0, direct.stderr)
        comparison = filecmp.dircmp(self.folder / "api", self.folder / "direct")
        self.assertEqual((comparison.left_only, comparison.right_only, comparison.diff_files), ([], [], []))
        self.assertEqual(filecmp.dircmp(self.folder / "api" / "runs", self.folder / "direct" / "runs").diff_files, [])

    def test_slices_merged_equal_one_batch(self):
        whole = konjugate.batch(EXAMPLE, TABLE, target_time=10, summary=SUMMARY, output_dir=self.folder / "whole")
        first = konjugate.batch(EXAMPLE, TABLE, target_time=10, summary=SUMMARY, slice=(1, 2), output_dir=self.folder / "slice1")
        second = konjugate.batch(EXAMPLE, TABLE, target_time=10, summary=SUMMARY, slice="2/2", output_dir=self.folder / "slice2")
        self.assertEqual((first.succeeded, second.succeeded), (2, 2))
        merged = konjugate.batch_merge([first.output_dir, second.output_dir], self.folder / "merged")
        for name in ("summary.csv", "batch.json", "parameters.csv"):
            self.assertEqual((whole.output_dir / name).read_bytes(), (merged.output_dir / name).read_bytes(), name)
        with self.assertRaises(konjugate.KonjugateError) as raised:
            konjugate.batch_merge([first.output_dir], self.folder / "half")
        self.assertEqual(raised.exception.code, "BATCH_INCOMPLETE")

    def test_latin_hypercube_is_the_engines_design(self):
        ranges = {"Conduction.conductance": (10, 100), "Hot body.temperature": (320, 420)}
        result = konjugate.batch(EXAMPLE, ranges=ranges, samples=6, seed=7, target_time=5, output_dir=self.folder / "design")
        self.assertEqual(result.succeeded, 6)
        ranges_file = self.folder / "ranges.json"
        ranges_file.write_text(json.dumps([{"key": key, "minimum": low, "maximum": high} for key, (low, high) in ranges.items()]), encoding="utf-8")
        points = json.loads(engine("designPoints", "--ranges", str(ranges_file), "--samples", "6", "--seed", "7").stdout)
        self.assertEqual(result.parameters["Conduction.conductance"], [point["Conduction.conductance"] for point in points])
        self.assertEqual(result.info["table"]["seed"], 7)

    def test_a_table_must_be_whole(self):
        with self.assertRaises(ValueError):
            konjugate.batch(EXAMPLE, {"Conduction.conductance": [1, 2], "Hot body.temperature": [300]}, output_dir=self.folder / "ragged")
        with self.assertRaises(TypeError):
            konjugate.batch(EXAMPLE, output_dir=self.folder / "none")
        with self.assertRaises(TypeError):
            konjugate.batch(EXAMPLE, {"Conduction.conductance": [True]}, output_dir=self.folder / "boolean")

    def test_the_program_sdk_is_importable(self):
        self.assertTrue(issubclass(konjugate.NodeProvider, object))
        self.assertEqual(konjugate.ScalarPort("a", "A").key, "a")
        self.assertTrue(hasattr(importlib.import_module("konjugate.v2"), "Relationship"))


@unittest.skipIf(os.name == "nt", "the stand-in engine is a script run by its #! line")
class StandInEngine(unittest.TestCase):
    """The wrapper's own handling of what an engine writes, against a script in the engine's place."""

    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory(prefix="konjugateTest-")
        self.folder = Path(self.scratch.name)
        self.addCleanup(self.scratch.cleanup)
        previous = os.environ.get("KONJUGATE_ENGINE_PATH")
        self.addCleanup(lambda: os.environ.__setitem__("KONJUGATE_ENGINE_PATH", previous) if previous is not None
                        else os.environ.pop("KONJUGATE_ENGINE_PATH", None))

    def stand_in(self, body):
        script = self.folder / "engine"
        script.write_text(f"#!{sys.executable}\nimport sys\n{body}\n", encoding="utf-8")
        script.chmod(0o755)
        os.environ["KONJUGATE_ENGINE_PATH"] = str(script)

    def test_progress_reads_standard_error_meanwhile(self):
        # More standard error than a pipe holds, written before standard output ends: read only afterwards, both sides would wait.
        self.stand_in("sys.stderr.write('x' * 4000000)\nsys.stderr.flush()\nprint('done')")
        finished = []
        worker = threading.Thread(target=lambda: finished.append(konjugate.command("run", progress=True)), daemon=True)
        worker.start()
        worker.join(60)
        self.assertFalse(worker.is_alive(), "command(progress=True) waits forever on an engine with much standard error")
        self.assertEqual(finished[0].stdout, "done\n")
        self.assertEqual(len(finished[0].stderr), 4000000)

    def test_the_refusal_is_the_last_code_line(self):
        self.stand_in("sys.stderr.write('NOTE: a program printed this\\nSIMULATION_FAILED: the engine refused\\n')\nsys.exit(5)")
        with self.assertRaises(konjugate.KonjugateError) as raised:
            konjugate.command("run")
        self.assertEqual(raised.exception.code, "SIMULATION_FAILED")

    def test_a_refused_batch_leaves_no_folder_of_its_own(self):
        self.stand_in("sys.stderr.write('PARAMETER_NOT_FOUND: no such parameter\\n')\nsys.exit(3)")
        temporary = self.folder / "temporary"
        temporary.mkdir()
        self.addCleanup(setattr, tempfile, "tempdir", tempfile.tempdir)
        tempfile.tempdir = str(temporary)
        with self.assertRaises(konjugate.KonjugateError):
            konjugate.batch(EXAMPLE, {"Conduction.conductance": [1]})
        self.assertEqual(list(temporary.iterdir()), [])


    @unittest.skipIf(os.name == "nt", "the stand-in is stopped by SIGINT")
    def test_an_interrupted_command_stops_its_engine(self):
        # KeyboardInterrupt while the engine runs (Ctrl-C in a notebook): the engine is asked to stop (SIGINT), not left running.
        record = self.folder / "record.txt"
        self.stand_in("import signal, time\n"
                      f"signal.signal(signal.SIGINT, lambda *unused: (open({str(record)!r}, 'w').write('stopped'), sys.exit(130)))\n"
                      "print('started', flush=True)\nwhile True: time.sleep(0.05)")
        original = konjugate.sys.stdout.write
        def interrupt(text):
            original(text)
            if text.startswith("started"):
                raise KeyboardInterrupt
        self.addCleanup(setattr, konjugate.sys.stdout, "write", original)
        konjugate.sys.stdout.write = interrupt
        with self.assertRaises(KeyboardInterrupt):
            konjugate.command("run", progress=True)
        konjugate.sys.stdout.write = original
        self.assertEqual(record.read_text(encoding="utf-8"), "stopped")

    def test_a_batch_in_a_folder_of_its_own_is_removed_with_its_result(self):
        # batch() without output_dir makes a folder of its own, removed by remove() (or when the result is no longer used).
        self.stand_in("import json, os, sys\n"
                      "folder = sys.argv[sys.argv.index('--output-dir') + 1]\n"
                      "os.makedirs(folder, exist_ok=True)\n"
                      "open(os.path.join(folder, 'batch.json'), 'w').write(json.dumps({'rows': 1, 'succeeded': 1, 'failed': 0, 'runs': []}))")
        result = konjugate.batch(EXAMPLE, {"Conduction.conductance": [1]})
        folder = result.output_dir
        self.assertTrue(folder.is_dir())
        result.remove()
        self.assertFalse(folder.exists())
        kept = self.folder / "kept"
        konjugate.batch(EXAMPLE, {"Conduction.conductance": [1]}, output_dir=kept).remove()
        self.assertTrue(kept.is_dir(), "a folder the caller named is theirs")
        again = konjugate.batch(EXAMPLE, {"Conduction.conductance": [1]})
        folder = again.output_dir
        del again
        import gc
        gc.collect()
        self.assertFalse(folder.exists())

    def test_summary_names_with_commas_are_quoted(self):
        self.assertEqual(konjugate._summary_item("Hot body.temperature"), "Hot body.temperature")
        self.assertEqual(konjugate._summary_item("Hot, body.temperature"), '"Hot, body.temperature"')
        self.assertEqual(konjugate._summary_item('max(Say "hi".x)'), '"max(Say ""hi"".x)"')


class UntrustedBatchFolders(unittest.TestCase):
    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory(prefix="konjugateTest-")
        self.folder = Path(self.scratch.name)
        self.addCleanup(self.scratch.cleanup)
        konjugate.use_pandas = False
        self.addCleanup(setattr, konjugate, "use_pandas", True)

    def test_a_row_is_read_only_from_the_batch_folder(self):
        (self.folder / "outside.csv").write_text("time,x\n0,1\n", encoding="utf-8")
        folder = self.folder / "batch"
        folder.mkdir()
        (folder / "batch.json").write_text(json.dumps({"rows": 1, "succeeded": 1, "runs": [{"row": 1, "file": "../outside.csv"}]}), encoding="utf-8")
        with self.assertRaises(konjugate.KonjugateError) as raised:
            konjugate.BatchResult(folder).row(1)
        self.assertEqual(raised.exception.code, "BATCH_NOT_FOUND")

    def test_numbers_must_be_finite(self):
        with self.assertRaises(ValueError):
            konjugate.batch(EXAMPLE, {"Conduction.conductance": [float("nan")]}, output_dir=self.folder / "nan")
        with self.assertRaises(ValueError):
            konjugate.batch(EXAMPLE, ranges={"Conduction.conductance": (0, float("inf"))}, samples=2, seed=1, output_dir=self.folder / "inf")
        with self.assertRaises(TypeError):
            konjugate.batch(EXAMPLE, ranges={"Conduction.conductance": (False, 1)}, samples=2, seed=1, output_dir=self.folder / "bool")


@unittest.skipIf(pandas is None, "pandas is not installed")
class PandasTables(unittest.TestCase):
    def test_results_are_dataframes(self):
        with tempfile.TemporaryDirectory(prefix="konjugateTest-") as folder:
            frame = konjugate.run(EXAMPLE, target_time=10)
            self.assertIsInstance(frame, pandas.DataFrame)
            self.assertEqual(frame.shape, (101, 3))
            table = pandas.DataFrame(TABLE)
            result = konjugate.batch(EXAMPLE, table, target_time=10, summary=SUMMARY, output_dir=Path(folder) / "batch")
            self.assertEqual(list(result.summary["status"]), ["ok"] * 4)
            konjugate.use_pandas = False
            try:
                plain = konjugate.run(EXAMPLE, target_time=10)
            finally:
                konjugate.use_pandas = True
            self.assertEqual(plain.to_pandas().values.tolist(), frame.values.tolist())


if __name__ == "__main__":
    sys.exit(unittest.main())
