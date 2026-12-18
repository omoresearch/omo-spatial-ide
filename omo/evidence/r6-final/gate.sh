#!/bin/bash
# r6 final gate on head 067c8c99: the real-app suites that cover seating, startup and the desktop shell.
set -u
W=<worktree>/omo
EV=$W/evidence/r6-final
export PATH=<node-24.22.3>/bin:$PATH
export OMO_SPATIAL_TMUX=<tmux> OMO_SPATIAL_TEST_TMUX=<tmux> PAGER=cat GIT_PAGER=cat
cd $W
echo "node $(node -v) head $(git rev-parse HEAD) start $(date -Is) load $(cut -d' ' -f1-3 /proc/loadavg)" > $EV/BASELINE.md
run() { local name=$1; shift; echo "== $name $(date -Is) load $(cut -d' ' -f1-3 /proc/loadavg)" >> $EV/summary.log; "$@" > $EV/$name.log 2>&1; local rc=$?; echo "   $name exit=$rc pass=$(grep -c '^PASS\|^ok \|✔' $EV/$name.log) fail=$(grep -c '^FAIL\|^not ok\|✖' $EV/$name.log)" >> $EV/summary.log; }
: > $EV/summary.log
run ide-home node scripts/ide-home-real.cjs $EV/ide-home 3779
run r5 node scripts/r5-real.cjs $EV/r5 3791
run r4 node scripts/r4-real.cjs $EV/r4 3787
run onboarding node scripts/onboarding-real.cjs $EV/onboarding 3754
run desktop-real node scripts/desktop-real.cjs $EV/desktop-real
OMO_CI_PORT=3199 run ci-e2e node scripts/ci-e2e.cjs
echo "done $(date -Is)" >> $EV/summary.log
