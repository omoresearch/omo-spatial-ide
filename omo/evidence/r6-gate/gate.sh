#!/bin/bash
# r6 full gate on the committed head. Logs to an absolute dir. One suite at a time.
set -u
W=<worktree>/omo
EV=$W/evidence/r6-gate
mkdir -p $EV
export PATH=<node-24.22.3>/bin:$PATH
export OMO_SPATIAL_TMUX=<tmux> OMO_SPATIAL_TEST_TMUX=<tmux> PAGER=cat GIT_PAGER=cat
cd $W
echo "node $(node -v) head $(git rev-parse HEAD) start $(date -Is) load $(cut -d' ' -f1-3 /proc/loadavg)" > $EV/BASELINE.md
run() { local name=$1; shift; echo "== $name $(date -Is) load $(cut -d' ' -f1-3 /proc/loadavg)" >> $EV/summary.log; "$@" > $EV/$name.log 2>&1; local rc=$?; echo "   $name exit=$rc pass=$(grep -c '^PASS\|^ok \|✔' $EV/$name.log) fail=$(grep -c '^FAIL\|^not ok\|✖' $EV/$name.log)" >> $EV/summary.log; }
run unit npm test
PYTHONPATH=$W run runtime python3 -m unittest discover -s runtime/tests
OMO_CI_PORT=3199 run ci-e2e node scripts/ci-e2e.cjs
OMO_CI_PORT=3198 run extra-three node evidence/run-extra-three.cjs
run ide-home node scripts/ide-home-real.cjs $EV/ide-home 3779
run onboarding node scripts/onboarding-real.cjs $EV/onboarding 3754
run hq9 node scripts/hq-floors-9-real.cjs $EV/hq9 3758
run arrange node scripts/auto-arrange-real.cjs $EV/arrange 3761
run r4 node scripts/r4-real.cjs $EV/r4 3787
run r5 node scripts/r5-real.cjs $EV/r5 3791
echo "done $(date -Is)" >> $EV/summary.log
