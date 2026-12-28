# Copyright © 2026 Zenin Easa Panthakkalakath

"""Konjugate provider worker — runs a RelationshipProvider over the engine protocol.

Launch with:  python -m konjugate <provider_module_path>

The worker communicates with the engine using framed Protobuf-compatible binary
messages on stdin/stdout. It uses a hand-written wire-format codec so the SDK
remains standard-library-only.
"""

import importlib.util
import json
import os
import signal
import struct
import sys
from pathlib import Path

from konjugate import (
    EvaluationContext,
    InitializationContext,
    InputView,
    NodeOutputCollector,
    NodeProvider,
    OutputCollector,
    RelationshipProvider,
    program_settings,
)

# ── Minimal protobuf wire-format helpers ─────────────────────────────────────


def _encode_varint(value):
    result = bytearray()
    while value > 0x7F:
        result.append((value & 0x7F) | 0x80)
        value >>= 7
    result.append(value & 0x7F)
    return bytes(result)


def _decode_varint(data, offset):
    value = 0
    shift = 0
    while offset < len(data):
        byte = data[offset]
        offset += 1
        value |= (byte & 0x7F) << shift
        if not (byte & 0x80):
            return value, offset
        shift += 7
        if shift >= 64:
            raise RuntimeError("Malformed varint in provider protocol.")
    raise RuntimeError("Truncated varint in provider protocol.")


def _encode_tag(field, wire_type):
    return _encode_varint((field << 3) | wire_type)


def _encode_length_delimited(field, payload):
    if isinstance(payload, str):
        payload = payload.encode("utf-8")
    return _encode_tag(field, 2) + _encode_varint(len(payload)) + payload


def _encode_varint_field(field, value):
    return _encode_tag(field, 0) + _encode_varint(value)


def _encode_double_field(field, value):
    return _encode_tag(field, 1) + struct.pack("<d", value)


def _encode_bool_field(field, value):
    return _encode_varint_field(field, 1 if value else 0)


def _decode_fields(data):
    """Yield (field_number, wire_type, value) tuples from a protobuf message."""
    offset = 0
    while offset < len(data):
        tag, offset = _decode_varint(data, offset)
        field = tag >> 3
        wire = tag & 7
        if wire == 0:
            value, offset = _decode_varint(data, offset)
        elif wire == 1:
            value = struct.unpack_from("<d", data, offset)[0]
            offset += 8
        elif wire == 2:
            length, offset = _decode_varint(data, offset)
            value = data[offset : offset + length]
            offset += length
        elif wire == 5:
            value = data[offset : offset + 4]
            offset += 4
        else:
            raise RuntimeError(f"Unknown wire type {wire} in provider protocol.")
        yield field, wire, value


# ── Message decoders ─────────────────────────────────────────────────────────


def _decode_handshake_request(data):
    protocol_version = 0
    provider_api_version = 0
    for field, wire, value in _decode_fields(data):
        if field == 1 and wire == 0:
            protocol_version = value
        elif field == 2 and wire == 0:
            provider_api_version = value
    return protocol_version, provider_api_version


def _decode_provider_instance(data):
    instance_id = 0
    input_keys = []
    for field, wire, value in _decode_fields(data):
        if field == 1 and wire == 0:
            instance_id = value
        elif field == 2 and wire == 2:
            input_keys.append(value.decode("utf-8"))
    return instance_id, input_keys


def _decode_initialize_request(data):
    instances = []
    for field, wire, value in _decode_fields(data):
        if field == 1 and wire == 2:
            instances.append(_decode_provider_instance(value))
    return instances


def _decode_evaluation(data):
    instance_id = 0
    inputs = []
    for field, wire, value in _decode_fields(data):
        if field == 1 and wire == 0:
            instance_id = value
        elif field == 2 and wire == 2:
            count = len(value) // 8
            inputs = list(struct.unpack_from(f"<{count}d", value))
    return instance_id, inputs


def _decode_evaluate_batch_request(data):
    sequence = 0
    simulation_time = 0.0
    step_size = 0.0
    evaluations = []
    for field, wire, value in _decode_fields(data):
        if field == 1 and wire == 0:
            sequence = value
        elif field == 2 and wire == 1:
            simulation_time = value
        elif field == 3 and wire == 1:
            step_size = value
        elif field == 4 and wire == 2:
            evaluations.append(_decode_evaluation(value))
    return sequence, simulation_time, step_size, evaluations


def _decode_node_evaluate_request(data):
    sequence, simulation_time, step_size, evaluations = 0, 0.0, 0.0, []
    for field, wire, value in _decode_fields(data):
        if field == 1 and wire == 0: sequence = value
        elif field == 2 and wire == 1: simulation_time = value
        elif field == 3 and wire == 1: step_size = value
        elif field == 4 and wire == 2: evaluations.append(_decode_evaluation(value))
    return sequence, simulation_time, step_size, evaluations


def _decode_checkpoint_request(data):
    for field, wire, value in _decode_fields(data):
        if field == 1 and wire == 0: return value
    return 0


def _decode_restore_request(data):
    instance_id, payload = 0, b''
    for field, wire, value in _decode_fields(data):
        if field == 1 and wire == 0: instance_id = value
        elif field == 2 and wire == 2: payload = value
    return instance_id, payload


def _decode_engine_to_provider(data):
    for field, wire, value in _decode_fields(data):
        if wire == 2:
            if field == 1:
                return "handshake", _decode_handshake_request(value)
            if field == 2:
                return "initialize", _decode_initialize_request(value)
            if field == 3:
                return "evaluateBatch", _decode_evaluate_batch_request(value)
            if field == 4:
                return "shutdown", None
            if field == 6:
                return "nodeEvaluate", _decode_node_evaluate_request(value)
            if field == 7:
                return "checkpoint", _decode_checkpoint_request(value)
            if field == 8:
                return "restore", _decode_restore_request(value)
    raise RuntimeError("Unrecognized EngineToProvider message.")


# ── Message encoders ─────────────────────────────────────────────────────────


def _encode_handshake_response(description, node_provider=False):
    payload = b""
    payload += _encode_varint_field(1, 1)
    payload += _encode_varint_field(2, 1)
    payload += _encode_varint_field(3, 2)  # RUNTIME_KIND_PYTHON
    payload += _encode_length_delimited(4, description.provider_id)
    for inp in description.inputs:
        payload += _encode_length_delimited(5, inp.key)
    payload += _encode_length_delimited(6, description.output.key)
    if node_provider: payload += _encode_bool_field(7, True)
    return _encode_length_delimited(1, payload)


def _encode_node_handshake_response(description):
    payload = _encode_varint_field(1, 1) + _encode_varint_field(2, 1)
    payload += _encode_varint_field(3, 2) + _encode_length_delimited(4, description.provider_id)
    for port in description.inputs: payload += _encode_length_delimited(5, port.key)
    for port in description.outputs: payload += _encode_length_delimited(8, port.key)
    ports = {"inputs": [{"key": p.key, "name": p.name, "unit": p.unit} for p in description.inputs],
             "outputs": [{"key": p.key, "name": p.name, "unit": p.unit} for p in description.outputs]}
    # Said only when it declines checkpoints, so a program that keeps its state answers as before.
    if not getattr(description, "checkpoints", True):
        ports["checkpoints"] = False
    if not getattr(description, "remembers", True):
        ports["remembers"] = False
    payload += _encode_length_delimited(10, json.dumps(ports, separators=(",", ":")))
    return _encode_length_delimited(1, payload)


def _encode_initialize_response(instance_ids):
    packed = b""
    for iid in instance_ids:
        packed += _encode_varint(iid)
    payload = _encode_length_delimited(1, packed)
    return _encode_length_delimited(2, payload)


def _encode_evaluate_batch_response(sequence, contributions):
    payload = _encode_varint_field(1, sequence)
    for instance_id, value in contributions:
        contribution = _encode_varint_field(1, instance_id) + _encode_double_field(2, value)
        payload += _encode_length_delimited(2, contribution)
    return _encode_length_delimited(3, payload)


def _encode_shutdown_response():
    return _encode_length_delimited(4, b"")


def _encode_node_evaluate_response(sequence, contributions):
    payload = _encode_varint_field(1, sequence)
    for instance_id, outputs in contributions:
        item = _encode_varint_field(1, instance_id)
        for key, value in outputs.items():
            item += _encode_length_delimited(2, _encode_length_delimited(1, key) + _encode_double_field(2, value))
        payload += _encode_length_delimited(2, item)
    return _encode_length_delimited(6, payload)


def _encode_checkpoint_response(instance_id, payload_bytes):
    payload = _encode_varint_field(1, instance_id) + _encode_length_delimited(2, payload_bytes)
    return _encode_length_delimited(7, payload)


def _encode_restore_response(instance_id):
    payload = _encode_varint_field(1, instance_id) + _encode_bool_field(2, True)
    return _encode_length_delimited(8, payload)


def _encode_provider_failure(sequence, code, message, fatal):
    payload = b""
    payload += _encode_varint_field(1, sequence)
    payload += _encode_length_delimited(2, code)
    payload += _encode_length_delimited(3, message)
    payload += _encode_bool_field(4, fatal)
    return _encode_length_delimited(5, payload)


# ── Framed I/O ───────────────────────────────────────────────────────────────


def _read_exact(stream, count):
    data = b""
    while len(data) < count:
        chunk = stream.read(count - len(data))
        if not chunk:
            return None
        data += chunk
    return data


def _read_framed(stream):
    header = _read_exact(stream, 4)
    if header is None:
        return None
    size = struct.unpack(">I", header)[0]
    payload = _read_exact(stream, size)
    if payload is None:
        return None
    return payload


def _write_framed(stream, message):
    stream.write(struct.pack(">I", len(message)))
    stream.write(message)
    stream.flush()


# ── Worker lifecycle ─────────────────────────────────────────────────────────


def _load_provider_class(module_path):
    # A program's own folder is searched first for what it imports, as Python searches a script's: a plugin's program may be several
    # modules beside its entry (docs/pluginDevelopment.md).
    folder = str(Path(module_path).resolve().parent)
    if folder not in sys.path:
        sys.path.insert(0, folder)
    spec = importlib.util.spec_from_file_location("_konjugate_user_provider", module_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load provider module: {module_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for name in dir(module):
        obj = getattr(module, name)
        if (
            isinstance(obj, type)
            and ((issubclass(obj, RelationshipProvider) and obj is not RelationshipProvider)
                 or (issubclass(obj, NodeProvider) and obj is not NodeProvider))
        ):
            return obj()
    raise RuntimeError(f"No RelationshipProvider or NodeProvider subclass found in {module_path}")


class ProviderProtocolError(RuntimeError):
    """A handler's way of reporting a non-fatal-to-the-process, wire-reportable failure.

    Kept distinct from a bare RuntimeError so _run_worker knows to encode it as a
    ProviderFailure response (and, per the existing per-kind behavior, sometimes exit) rather
    than letting it propagate as an uncaught crash -- mirrors the several `return 1`-after-
    _write_framed(..._encode_provider_failure...) sites this function used to inline itself.
    """

    def __init__(self, code, message, fatal=True):
        super().__init__(message)
        self.code = code
        self.message = message
        self.fatal = fatal


# ── Shared per-message handlers ──────────────────────────────────────────────
#
# Extracted from _run_worker (below) so both the native stdin/stdout pipe loop AND the web
# edition's Pyodide bridge (konjugate/_webBridge.py) can call the exact same dispatch logic --
# these operate on already-decoded Python values, with zero knowledge of the wire format or of
# stdin/stdout, so neither caller has to duplicate instance-binding/lookup behavior.


def handle_initialize(provider, description, instance_bindings, instances):
    key_map = {inp.key: i for i, inp in enumerate(description.inputs)}
    initialized_ids = []
    for instance_id, input_keys in instances:
        key_indexes = []
        for key in input_keys:
            if key not in key_map:
                raise ProviderProtocolError("unknownInputKey", f"Instance binding references unknown input key: {key}")
            key_indexes.append(key_map[key])
        instance_bindings[instance_id] = (input_keys, key_indexes)
        provider.initialize(InitializationContext(instance_id, program_settings()))
        initialized_ids.append(instance_id)
    return initialized_ids


def _ordered_inputs(description, binding, raw_inputs):
    input_keys, key_indexes = binding
    input_count = len(description.inputs)
    ordered_values = [0.0] * input_count
    for index, key_index in enumerate(key_indexes):
        if index < len(raw_inputs):
            ordered_values[key_index] = raw_inputs[index]
    return {description.inputs[i].key: ordered_values[i] for i in range(input_count)}


def handle_evaluate_batch(provider, description, instance_bindings, initialized, sequence, simulation_time, step_size, evaluations):
    if not initialized:
        raise ProviderProtocolError("notInitialized", "Evaluation received before initialization.")
    contributions = []
    for instance_id, raw_inputs in evaluations:
        binding = instance_bindings.get(instance_id)
        if binding is None:
            raise ProviderProtocolError("unknownInstance", "Evaluation references an uninitialized instance.")
        inputs = InputView(_ordered_inputs(description, binding, raw_inputs))
        output = OutputCollector()
        provider.evaluate(EvaluationContext(simulation_time, step_size), inputs, output)
        contributions.append((instance_id, output.gradient))
    return contributions


def handle_node_evaluate(provider, description, instance_bindings, simulation_time, step_size, evaluations):
    contributions = []
    for instance_id, raw_inputs in evaluations:
        binding = instance_bindings.get(instance_id)
        if binding is None:
            raise RuntimeError("Evaluation references an uninitialized instance.")
        inputs = InputView(_ordered_inputs(description, binding, raw_inputs))
        outputs = NodeOutputCollector()
        provider.evaluate(EvaluationContext(simulation_time, step_size), inputs, outputs)
        contributions.append((instance_id, dict(outputs.gradients)))
    return contributions


def handle_checkpoint(provider, instance_bindings, instance_id):
    if instance_id not in instance_bindings:
        raise RuntimeError("Checkpoint references an uninitialized instance.")
    return provider.checkpoint()


def handle_restore(provider, instance_bindings, instance_id, payload):
    if instance_id not in instance_bindings:
        raise RuntimeError("Restore references an uninitialized instance.")
    provider.restore(payload)


def _run_worker(provider, stdin_stream, stdout_stream):
    node_provider = isinstance(provider, NodeProvider)
    description = provider.describe()
    instance_bindings = {}
    initialized = False

    while True:
        raw = _read_framed(stdin_stream)
        if raw is None:
            break

        kind, data = _decode_engine_to_provider(raw)

        if kind == "handshake":
            protocol_version, api_version = data
            if protocol_version != 1 or api_version != 1:
                _write_framed(
                    stdout_stream,
                    _encode_provider_failure(
                        0, "versionMismatch",
                        "This provider supports protocol version 1 and API version 1.",
                        True,
                    ),
                )
                return 1
            if node_provider:
                _write_framed(stdout_stream, _encode_node_handshake_response(description))
            else:
                _write_framed(stdout_stream, _encode_handshake_response(description))

        elif kind == "initialize":
            try:
                initialized_ids = handle_initialize(provider, description, instance_bindings, data)
            except ProviderProtocolError as error:
                _write_framed(stdout_stream, _encode_provider_failure(0, error.code, error.message, error.fatal))
                return 1
            initialized = True
            _write_framed(stdout_stream, _encode_initialize_response(initialized_ids))

        elif kind == "nodeEvaluate":
            if not node_provider:
                _write_framed(stdout_stream, _encode_provider_failure(data[0], "wrongProviderKind", "This provider is not a computational-node provider.", True))
                return 1
            sequence, simulation_time, step_size, evaluations = data
            contributions = handle_node_evaluate(provider, description, instance_bindings, simulation_time, step_size, evaluations)
            _write_framed(stdout_stream, _encode_node_evaluate_response(sequence, contributions))

        elif kind == "checkpoint":
            if not node_provider: raise RuntimeError("Checkpoint requested from a relationship provider.")
            instance_id = data
            _write_framed(stdout_stream, _encode_checkpoint_response(instance_id, handle_checkpoint(provider, instance_bindings, instance_id)))

        elif kind == "restore":
            if not node_provider: raise RuntimeError("Restore requested from a relationship provider.")
            instance_id, payload = data
            handle_restore(provider, instance_bindings, instance_id, payload)
            _write_framed(stdout_stream, _encode_restore_response(instance_id))

        elif kind == "evaluateBatch":
            if node_provider:
                _write_framed(stdout_stream, _encode_provider_failure(data[0], "wrongProviderKind", "This provider is a computational-node provider.", True))
                return 1
            sequence, simulation_time, step_size, evaluations = data
            try:
                contributions = handle_evaluate_batch(provider, description, instance_bindings, initialized, sequence, simulation_time, step_size, evaluations)
            except ProviderProtocolError as error:
                _write_framed(stdout_stream, _encode_provider_failure(sequence, error.code, error.message, error.fatal))
                return 1
            _write_framed(
                stdout_stream,
                _encode_evaluate_batch_response(sequence, contributions),
            )

        elif kind == "shutdown":
            provider.shutdown()
            _write_framed(stdout_stream, _encode_shutdown_response())
            return 0

    provider.shutdown()
    return 0


_VERSION2_IMPORT = None


def _is_version2_source(module_path):
    """Whether a program's source is written against version 2 of the SDK: it imports from konjugate.v2."""
    global _VERSION2_IMPORT
    if _VERSION2_IMPORT is None:
        import re

        _VERSION2_IMPORT = re.compile(r"^\s*(from\s+konjugate\.v2(\.\w+)*\s+import|import\s+konjugate\.v2)\b", re.MULTILINE)
    try:
        with open(module_path, encoding="utf-8") as stream:
            return _VERSION2_IMPORT.search(stream.read()) is not None
    except OSError:
        return False


def main():
    if len(sys.argv) < 2:
        print("Usage: python -m konjugate <provider_module.py>", file=sys.stderr)
        return 1

    module_path = str(Path(sys.argv[1]).resolve())
    stdin_stream = sys.stdin.buffer
    stdout_stream = sys.stdout.buffer

    # A version 2 program (it imports konjugate.v2) is served by its own loop (konjugate/v2/_wire.py); every other source is a
    # version 1 provider, served exactly as before.
    if _is_version2_source(module_path):
        try:
            from konjugate.v2._host import ProgramHost, load_program_class
            from konjugate.v2._wire import run_worker

            host = ProgramHost(load_program_class(module_path), module_path)
        except Exception as error:
            _write_framed(stdout_stream, _encode_provider_failure(0, "factoryFailed", str(error), True))
            return 1
        try:
            return run_worker(host, stdin_stream, stdout_stream)
        except Exception as error:
            try:
                _write_framed(stdout_stream, _encode_provider_failure(0, "workerFailure", str(error), True))
            except Exception:
                pass
            return 1

    try:
        provider = _load_provider_class(module_path)
    except Exception as error:
        _write_framed(
            stdout_stream,
            _encode_provider_failure(0, "factoryFailed", str(error), True),
        )
        return 1

    try:
        return _run_worker(provider, stdin_stream, stdout_stream)
    except Exception as error:
        try:
            _write_framed(
                stdout_stream,
                _encode_provider_failure(0, "workerFailure", str(error), True),
            )
        except Exception:
            pass
        try:
            provider.shutdown()
        except Exception:
            pass
        return 1


def _end_own_process_group():
    """Ends what the program started that is still running (a solver it ran, say), as the worker leaves.

    The engine starts each worker as the leader of a process group of its own and says so in KONJUGATE_OWN_PROCESS_GROUP; what the
    program starts joins that group. The engine ends the group itself when it ends the worker, but an engine that was killed cannot, so
    the worker does it too: it sends the group SIGTERM, which it ignores itself. A worker someone started by hand is not a group of its
    own, and leaves nothing to end.
    """
    if os.environ.get("KONJUGATE_OWN_PROCESS_GROUP") != "1" or not hasattr(os, "killpg"):
        return
    try:
        if os.getpgid(0) != os.getpid():
            return
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        os.killpg(os.getpid(), signal.SIGTERM)
    except OSError:
        pass


if __name__ == "__main__":
    try:
        exit_code = main()
    finally:
        _end_own_process_group()
    sys.exit(exit_code)
