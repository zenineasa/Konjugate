#!/usr/bin/env bash
# Copyright © 2027 Zenin Easa Panthakkalakath

# The SLURM example (examples/cluster/slurm, docs/proposals/engineCommandLine.md, stage 8) run as a cluster's user runs it: submit.sh submits
# a batch of 8 rows as a job array of 3 tasks and a dependent merge, and the merged folder must hold, byte for byte, what one batch run in one
# go gives (summary.csv, batch.json, parameters.csv and every row's CSV).
#
#   scripts/checkSlurmExample.sh <engine archive or unpacked engine folder> --projects <checkout> (--start-slurm | --simulate)
#
# --start-slurm makes this computer a one-node SLURM cluster first (munge, slurmctld and slurmd with a slurm.conf written here): for a fresh
# Debian or Ubuntu container run as root, which is how the release checks it (`docker run ubuntu:24.04`). --simulate runs no SLURM: an sbatch
# of its own runs each task of the array, then the merge, one after the other with the variables SLURM gives them, which checks the scripts'
# slicing and merging anywhere.

set -euo pipefail

engine=""
projects=""
mode=""
while [ $# -gt 0 ]; do
    case "$1" in
        --projects) projects="$2"; shift 2 ;;
        --start-slurm) mode=slurm; shift ;;
        --simulate) mode=simulate; shift ;;
        -*) echo "Unknown option $1" >&2; exit 64 ;;
        *) engine="$1"; shift ;;
    esac
done
if [ -z "$engine" ] || [ -z "$projects" ] || [ -z "$mode" ]; then
    echo "Usage: scripts/checkSlurmExample.sh <engine archive or folder> --projects <checkout> (--start-slurm | --simulate)" >&2
    exit 64
fi
fail() { echo "FAILED: $*" >&2; exit 1; }
projects="$(cd "$projects" && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/konjugateSlurm.XXXXXX")"
chmod 755 "$work"
trap 'rm -rf "$work"' EXIT

if [ -d "$engine" ]; then engineFolder="$(cd "$engine" && pwd)"
else
    mkdir "$work/engine"
    tar -xzf "$engine" -C "$work/engine"
    engineFolder="$work/engine/$(ls "$work/engine")"
fi
[ -x "$engineFolder/konjugate" ] || fail "no konjugate in $engineFolder."

if [ "$mode" = slurm ]; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    apt-get install -y -qq slurm-wlm munge > /dev/null
    host="$(hostname -s)"
    cpus="$(nproc)"
    memory="$(awk '/MemTotal/ { print int($2 / 1024) - 512 }' /proc/meminfo)"
    mkdir -p /etc/slurm /var/spool/slurmctld /var/spool/slurmd /var/log/slurm /run/munge
    cat > /etc/slurm/slurm.conf <<CONF
ClusterName=konjugate
SlurmctldHost=$host
SlurmUser=root
AuthType=auth/munge
ProctrackType=proctrack/linuxproc
TaskPlugin=task/none
JobAcctGatherType=jobacct_gather/none
SelectType=select/cons_tres
SelectTypeParameters=CR_Core
ReturnToService=2
MpiDefault=none
StateSaveLocation=/var/spool/slurmctld
SlurmdSpoolDir=/var/spool/slurmd
SlurmctldLogFile=/var/log/slurm/slurmctld.log
SlurmdLogFile=/var/log/slurm/slurmd.log
NodeName=$host CPUs=$cpus RealMemory=$memory State=UNKNOWN
PartitionName=main Nodes=$host Default=YES MaxTime=INFINITE State=UP
CONF
    [ -f /etc/munge/munge.key ] || { mungekey --create 2> /dev/null || /usr/sbin/create-munge-key; }
    chown -R munge:munge /etc/munge /run/munge /var/lib/munge /var/log/munge 2> /dev/null || true
    runuser -u munge -- /usr/sbin/munged
    slurmctld
    slurmd
    for attempt in $(seq 1 60); do
        if sinfo -h -o '%t' 2> /dev/null | grep -qE '^(idle|mix|alloc)'; then break; fi
        [ "$attempt" = 60 ] && { sinfo || true; cat /var/log/slurm/*.log || true; fail "SLURM's node did not come up."; }
        sleep 1
    done
    echo "SLURM $(sinfo --version | awk '{ print $2 }') runs here, one node of $cpus cores."
    # A task of the example asks for 4 cores; a runner may have fewer.
    export KONJUGATE_SBATCH_OPTIONS="--cpus-per-task=$(( cpus < 2 ? 1 : 2 )) --mem-per-cpu=256M"
else
    # An sbatch that runs the job at once: each task of an --array=1-N in turn with SLURM's variables, its output where --output says.
    mkdir "$work/bin"
    cat > "$work/bin/sbatch" <<'SBATCH'
#!/usr/bin/env bash
set -euo pipefail
array=""; output=""; cpus=2
while [ $# -gt 0 ]; do
    case "$1" in
        --array=*) array="${1#--array=}"; shift ;;
        --output=*) output="${1#--output=}"; shift ;;
        --cpus-per-task=*) cpus="${1#--cpus-per-task=}"; shift ;;
        --export=*) IFS=, read -r -a exports <<< "${1#--export=}"; for pair in "${exports[@]}"; do [ "$pair" = ALL ] || export "$pair"; done; shift ;;
        --*) shift ;;
        *) break ;;
    esac
done
script="$1"; shift
id=$(( $(cat "$SIMULATED_SLURM_IDS" 2> /dev/null || echo 100) + 1 )); echo "$id" > "$SIMULATED_SLURM_IDS"
if [ -n "$array" ]; then
    count="${array#1-}"
    for task in $(seq 1 "$count"); do
        log="${output//%A/$id}"; log="${log//%a/$task}"
        SLURM_JOB_ID="$id$task" SLURM_ARRAY_JOB_ID="$id" SLURM_ARRAY_TASK_ID="$task" SLURM_ARRAY_TASK_COUNT="$count" SLURM_ARRAY_TASK_MAX="$count" \
            SLURM_CPUS_PER_TASK="$cpus" bash "$script" "$@" > "$log" 2>&1 || echo "task $task ended with $?" >> "$log"
    done
else
    log="${output//%j/$id}"
    SLURM_JOB_ID="$id" bash "$script" "$@" > "$log" 2>&1 || echo "job ended with $?" >> "$log"
fi
echo "$id"
SBATCH
    chmod +x "$work/bin/sbatch"
    export PATH="$work/bin:$PATH" SIMULATED_SLURM_IDS="$work/ids"
fi

# A user's folder: the example's scripts, a project and a table of 8 rows, fresh engine folders.
mkdir -p "$work/user"
cp -R "$projects/examples/cluster/slurm" "$work/user/slurm"
cp "$projects/examples/thermalEquilibrium.kjt" "$work/user/model.kjt"
printf 'Conduction.conductance,Hot body.temperature\n' > "$work/user/table.csv"
for row in 1 2 3 4 5 6 7 8; do echo "$(( 10 + row * 10 )),$(( 320 + row * 10 ))" >> "$work/user/table.csv"; done
export HOME="$work/user" KONJUGATE="$engineFolder/konjugate"
batch=(model.kjt --parameters table.csv --target-time 10 --summary "Hot body.temperature,max(Cold body.temperature)")
cd "$work/user"
# A folder of a slice whose task never started: merge.sbatch leaves it out rather than merging nothing.
mkdir -p runs/slice-9
submitted="$(bash slurm/submit.sh runs 3 "${batch[@]}")"
echo "$submitted"
merge="$(echo "$submitted" | sed -n 's/.* merge as job \([0-9]*\);.*/\1/p')"

if [ "$mode" = slurm ]; then
    for attempt in $(seq 1 300); do
        [ -z "$(squeue -h -o '%i' 2> /dev/null)" ] && break
        [ "$attempt" = 300 ] && { squeue; fail "the jobs did not finish in 5 minutes."; }
        sleep 1
    done
fi
for task in 1 2 3; do [ -f "runs/slice-$task/batch.json" ] || { cat runs/slurm-*.out || true; fail "task $task wrote no slice."; }; done
[ -f "runs/merged/batch.json" ] || { cat runs/slurm-*.out || true; fail "the merge (job $merge) wrote nothing."; }
grep -q '"slice"' runs/slice-2/batch.json || fail "slice 2's batch.json names no slice."
[ "$(ls runs/slice-1/runs | grep -c '\.csv$')" = 3 ] || fail "slice 1 of 3 ran $(ls runs/slice-1/runs | grep -c '\.csv$') rows of 8, not rows 1, 4 and 7."

"$KONJUGATE" batch "${batch[@]}" --output-dir once > /dev/null || fail "the batch run in one go."
for file in summary.csv batch.json parameters.csv $(cd once && ls runs/*.csv); do
    cmp -s "once/$file" "runs/merged/$file" || fail "runs/merged/$file differs from the batch run in one go."
done
echo "The SLURM example ($mode): 3 array tasks and their merge gave the files of one batch, byte for byte."
