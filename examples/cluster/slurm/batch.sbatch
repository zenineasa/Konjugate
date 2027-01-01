#!/usr/bin/env bash
# Copyright © 2027 Zenin Easa Panthakkalakath

# One task of the job array submit.sh submits: the slice <task>/<tasks> of the batch, on the cores SLURM gave the task, into
# <output folder>/slice-<task>. Memory grows with the rows run at once: a large model may need more memory per core, or fewer cores.
#SBATCH --cpus-per-task=4
#SBATCH --mem-per-cpu=2G
#SBATCH --time=02:00:00

set -euo pipefail

output="$1"
shift
read -r -a konjugate <<< "${KONJUGATE:-konjugate}"
task="$SLURM_ARRAY_TASK_ID"
# SLURM_ARRAY_TASK_COUNT, or on a Slurm too old to set it the array's last id, the count for an array 1-<tasks>.
count="${SLURM_ARRAY_TASK_COUNT:-$SLURM_ARRAY_TASK_MAX}"
folders=()
if [ -n "${KONJUGATE_TOOLCHAINS:-}" ]; then folders+=(--toolchains "$KONJUGATE_TOOLCHAINS"); fi
# A cache of the task's own on the node's disk: FMUs unpacked and built there are not written by two tasks at once.
cache="$(mktemp -d "${TMPDIR:-/tmp}/konjugateCache-$SLURM_ARRAY_JOB_ID-$task.XXXXXX")"
trap 'rm -rf "$cache"' EXIT

"${konjugate[@]}" batch "$@" --slice "$task/$count" --jobs "${SLURM_CPUS_PER_TASK:-1}" --output-dir "$output/slice-$task" \
    --cache "$cache" ${folders[@]+"${folders[@]}"}
