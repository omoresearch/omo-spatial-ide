#!/bin/bash
# presence v1 — two-instance desk-watch measurement. Room server on THIS PC (loopback; Tailscale Serve https in
# front when MODE=mac). DIR=pc2mac: PC shares, Mac watches. DIR=mac2pc: Mac shares, PC watches. MODE=local: both here.
# Secrets (owner key, invites) live only in 0600 files under $R and the Mac scratch dir; all removed at the end.
set -u
DIR=${DIR:-pc2mac}; MODE=${MODE:-mac}; PORT=${PORT:-8795}; SPORT=${SPORT:-8796}
OMO=$(cd "$(dirname "$0")/.." && pwd); R=${R:-${TMPDIR:-/tmp}/omo-dwm-$DIR}; OUT=${OUT:-$R}
[ -n "${NODE_DIR:-}" ] && export PATH=$NODE_DIR:$PATH   # optional: a Node 22+ bin dir
# Mac side: MAC=<ssh alias> and MAC_DMG=<path of an Omo .dmg on the Mac> (its app's own Node runs the script).
MAC=${MAC:-intelmac}; MAC_DMG=${MAC_DMG:-'~/omo-r2/look4-x64.dmg'}; MS='~/omo-dwm'; MNODE='ELECTRON_RUN_AS_NODE=1 /tmp/omo-dwm-app/mnt/Omo\ Spatial\ IDE.app/Contents/MacOS/Omo\ Spatial\ IDE'
rm -rf "$R"; mkdir -m 700 -p "$R" "$OUT"
cleanup() {
  [ -f "$R/server.pid" ] && kill "$(cat $R/server.pid)" 2>/dev/null
  [ "$MODE" = mac ] && { tailscale serve --https=$SPORT off >/dev/null 2>&1; ssh $MAC "pkill -f omo-dwm/scripts/desk-watch-measure 2>/dev/null; hdiutil detach /tmp/omo-dwm-app/mnt -quiet 2>/dev/null; rm -rf $MS /tmp/omo-dwm-app" 2>/dev/null; }
  rm -f "$R"/*.key "$R"/*.inv; true
}
trap cleanup EXIT
node $OMO/server/omo-room-server.cjs create-room --data $R/rooms --id watch-room --name "Watch room" --owner Harry > $R/create.txt 2>&1
grep -oE 'omo1\.[^ ]+' $R/create.txt | head -1 > $R/owner.key; chmod 600 $R/owner.key; rm $R/create.txt
inv() { printf 'watch-room %s\n' "$(node $OMO/server/omo-room-server.cjs invite --data $R/rooms --room watch-room --role ${1:-member} --ttl 2h 2>&1 | grep -oE 'omoinv1\.[^ ]+' | head -1)" > $R/$2.inv; chmod 600 $R/$2.inv; }
inv member watcher
node $OMO/server/omo-room-server.cjs --data $R/rooms --host 127.0.0.1 --port $PORT --trace-frames $R/frames.jsonl > $R/server.log 2>&1 &
echo $! > $R/server.pid; sleep 1.2; curl -s 127.0.0.1:$PORT/healthz; echo
LOCAL=http://127.0.0.1:$PORT; REMOTE=$LOCAL
if [ "$MODE" = mac ]; then
  tailscale serve --bg --https=$SPORT http://127.0.0.1:$PORT >/dev/null 2>&1 || { echo "tailscale serve failed"; exit 3; }
  REMOTE=https://$(tailscale status --json | python3 -c 'import sys,json;print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))'):$SPORT
  # Mac kit: the IDE's compiled backend libs + runtime + this script; Node = the packaged app's own (ELECTRON_RUN_AS_NODE).
  ssh $MAC "rm -rf $MS /tmp/omo-dwm-app; mkdir -m 700 -p $MS/extension /tmp/omo-dwm-app/mnt && hdiutil attach -nobrowse -readonly -mountpoint /tmp/omo-dwm-app/mnt $MAC_DMG >/dev/null" || exit 4
  tar -C $OMO -czf - extension/lib/node extension/lib/common runtime scripts/desk-watch-measure.cjs | ssh $MAC "tar -C $MS -xzf -"
  ssh $MAC "curl -s -m 5 $REMOTE/healthz"; echo " <- Mac reaches the room server over Tailscale"
fi
run_here() { node $OMO/scripts/desk-watch-measure.cjs "$@"; }
run_mac() { local f; f=$1; shift; scp -q "$R/$f" $MAC:omo-dwm/$f; ssh $MAC "chmod 600 $MS/$f; cd $MS && PATH=\$HOME/.omo-desk/bin:\$HOME/omo-remote-spike/python/bin:/usr/bin:/bin:/usr/sbin:/sbin OMO_SPATIAL_TMUX=\$HOME/.omo-desk/bin/tmux $MNODE scripts/desk-watch-measure.cjs $* --invite-file $f"; }
if [ "$MODE" = local ]; then
  run_here watch --server $LOCAL --invite-file $R/watcher.inv --name Kaviru --out $OUT/watch.json > $OUT/watch.log 2>&1 & W=$!
  sleep 1; run_here share --server $LOCAL --owner-key-file $R/owner.key --name Harry --out $OUT/share.json > $OUT/share.log 2>&1; wait $W
elif [ "$DIR" = pc2mac ]; then
  run_mac watcher.inv watch --server $REMOTE --name Kaviru > $OUT/watch.log 2>&1 & W=$!
  sleep 3; run_here share --server $LOCAL --owner-key-file $R/owner.key --name Harry --out $OUT/share.json > $OUT/share.log 2>&1; wait $W
else # mac2pc: the Mac member shares its own desk, the PC owner watches
  inv member sharer; cp $R/owner.key $R/ownerw.key
  run_here watch --server $LOCAL --owner-key-file $R/ownerw.key --name Harry --out $OUT/watch.json > $OUT/watch.log 2>&1 & W=$!
  sleep 2; run_mac sharer.inv share --server $REMOTE --name Kaviru > $OUT/share.log 2>&1; wait $W
fi
grep -h 'DESK-WATCH-MEASURE' $OUT/share.log $OUT/watch.log | sed 's/^DESK-WATCH-MEASURE //' > $OUT/results.jsonl
grep -hE 'PASS|FAIL|ERROR' $OUT/share.log $OUT/watch.log
python3 - "$R/frames.jsonl" <<'EOF'
import sys, json, collections
c = collections.Counter(); leaked = 0; inputs = 0
for l in open(sys.argv[1]):
    r = json.loads(l); t = r['text']
    try: c[(r['dir'], json.loads(t).get('t'))] += 1
    except Exception: pass
    if 'MEASUREFAKE' in t and r['dir'] == 'out': leaked += 1
    if '"t":"desk-input"' in t or '"t":"input"' in t: inputs += 1
print('server trace frame types:', dict(c)); print('fixture key in server OUTPUT frames:', leaked, '| input frames:', inputs)
EOF
