#!/usr/bin/env bash
# Copyright © 2027 Zenin Easa Panthakkalakath

# A batch of runs on a SLURM cluster (docs/engineCli.md, "Clusters: SLURM and other job arrays"): a job array of <tasks> tasks, each running
# one slice of the batch (`konjugate batch ... --slice <task>/<tasks>`) into <output folder>/slice-<task>, then one job, started when every
# task has ended, putting the slices together with `konjugate batch-merge` into <output folder>/merged.
#
#   examples/cluster/slurm/submit.sh <output folder> <tasks> <project.kjt> (--parameters <table.csv> | --design latin-hypercube ...) [batch options]
#
# Everything after <tasks> is handed to `konjugate batch` as it is (--target-time, --summary, --configuration, --build-fmus, ...), so every
# task reads the same table or design and numbers the rows alike; --output-dir, --slice and --jobs are set here. Relative paths are read
# from the folder this is run in, as the jobs start there too. Set in the environment:
#   KONJUGATE                 the command to run, `konjugate` by default: a path, or `apptainer exec konjugate.sif konjugate` for the image
#                             packaging/apptainer/konjugate.def builds
#   KONJUGATE_TOOLCHAINS      a shared folder `konjugate toolchains install --toolchains <folder>` filled on a login node, for projects with
#                             programs on compute nodes without the internet
#   KONJUGATE_SBATCH_OPTIONS  more sbatch options for both jobs, such as "--partition=short --account=myproject"
# Each task asks for the cores and time the #SBATCH lines of batch.sbatch give; edit them there. A task that stops (a time limit, a node
# lost) leaves its slice's finished rows: submit again with the same arguments and each slice runs only the rows it lacks.

set -euo pipefail

if [ $# -lt 3 ]; then
    echo "Usage: $0 <output folder> <tasks> <project.kjt> (--parameters <table.csv> | --design latin-hypercube ...) [batch options]" >&2
    exit 64
fi
here="$(cd "$(dirname "$0")" && pwd)"
tasks="$2"
case "$tasks" in
    ''|*[!0-9]*|0*) echo "<tasks> must be a whole number from 1, not \"$tasks\"." >&2; exit 64 ;;
esac
mkdir -p "$1"
output="$(cd "$1" && pwd)"
shift 2
read -r -a options <<< "${KONJUGATE_SBATCH_OPTIONS:-}"
# sbatch reads % in --output as a pattern: a folder's own % is written %%.
logs="${output//%/%%}"

# --parsable prints the job's id (and ";cluster" on a federation). Every task is told the slices' count, whichever tasks run.
array="$(sbatch --parsable ${options[@]+"${options[@]}"} --array="1-$tasks" --export="ALL,KONJUGATE_SLICES=$tasks" --job-name=konjugate-batch \
    --output="$logs/slurm-%A_%a.out" "$here/batch.sbatch" "$output" "$@")"
array="${array%%;*}"
# afterany, not afterok: a slice with a failed row ends with status 1, and the merge still puts together what ran. If the merge cannot be
# submitted, the array is cancelled rather than left to run with nothing to put it together.
if ! merge="$(sbatch --parsable ${options[@]+"${options[@]}"} --dependency="afterany:$array" --job-name=konjugate-merge \
    --output="$logs/slurm-%j-merge.out" "$here/merge.sbatch" "$output")"; then
    scancel "$array" || true
    echo "The merge job could not be submitted, so the job array $array is cancelled." >&2
    exit 1
fi
merge="${merge%%;*}"
echo "Submitted the batch as job array $array ($tasks tasks) and its merge as job $merge; the merged batch will be in $output/merged."
