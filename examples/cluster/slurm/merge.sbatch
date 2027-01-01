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
"${konjugate[@]}" batch-merge "$output"/slice-* --output-dir "$output/merged"
