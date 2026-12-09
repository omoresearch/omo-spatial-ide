#!/bin/bash
# usage: mac-run.sh <appdir-glob-root> <label> ; runs app on 3290 with isolated data, Chrome (Metal) on 9333, then the fps script
set -u
ROOT=$1; LABEL=$2; APPDIR=$(ls -d $ROOT/*/ | head -1)
S=/tmp/omo-fps-$LABEL; rm -rf $S; mkdir -p $S/ws $S/data $S/theia $S/chrome $S/out
echo "# fps" > $S/ws/README.md
export THEIA_CONFIG_DIR=$S/theia OMO_SPATIAL_DATA=$S/data OMO_SPATIAL_TMUX_SOCKET=omo-fps-$LABEL
"$APPDIR/omo" --workspace $S/ws --port 3290 > $S/app.log 2>&1 &
APP=$!
for i in $(seq 1 120); do curl -sf http://127.0.0.1:3290/ >/dev/null && break; sleep 1; done
B="/tmp/omo-cft/chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
"$B" --headless=new --no-first-run --disable-gpu-sandbox --use-angle=metal --enable-gpu --ignore-gpu-blocklist --remote-debugging-port=9333 --user-data-dir=$S/chrome --window-size=1440,900 about:blank > $S/chrome.log 2>&1 &
CH=$!
sleep 4
CDP_URL=http://127.0.0.1:9333 OMO_URL=http://127.0.0.1:3290 "$APPDIR/vendor/node/bin/node" /tmp/omo-cft/space-fps-cdp.cjs $S/out $LABEL > $S/fps.log 2>&1
kill $CH 2>/dev/null; kill $APP 2>/dev/null; sleep 2; pkill -f "omo-fps-$LABEL" 2>/dev/null; pkill -f "Chrome for Testing" 2>/dev/null
"$APPDIR/vendor/tmux/tmux" -L omo-fps-$LABEL kill-server 2>/dev/null
pkill -f "$APPDIR" 2>/dev/null
echo "out: $S/out"; ls $S/out
