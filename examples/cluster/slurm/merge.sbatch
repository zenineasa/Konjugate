#!/usr/bin/env bash
# Copyright © 2027 Zenin Easa Panthakkalakath

# The job submit.sh starts when every task of the array has ended: the slices put together into <output folder>/merged, which then holds
# the files one batch run in one go gives. Rows no slice finished are named on standard error (BATCH_INCOMPLETE, status 1): submit again
# to finish the slices, or run the batch into the merged folder to finish it there.
#SBATCH --cpus-per-task=1
#SBATCH --time=00:30:00

set -euo pipefail

output="$1"
read -r -a konjugate <<< "${KONJUGATE:-konjugate}"
# The slices' folders that hold a batch: a task that never started (cancelled, or refused before it began) has none, and its rows are then
# the ones BATCH_INCOMPLETE names, not a reason to merge nothing.
shopt -s nullglob
slices=()
for folder in "$output"/slice-[0-9]*/; do
    if [ -f "$folder/batch.json" ]; then slices+=("${folder%/}"); else echo "Skipped ${folder%/}: it holds no batch.json." >&2; fi
done
if [ ${#slices[@]} -eq 0 ]; then
    echo "No slice in $output holds a batch: see the tasks' slurm-*.out files." >&2
    exit 1
fi
"${konjugate[@]}" batch-merge "${slices[@]}" --output-dir "$output/merged"
