#!/bin/sh
# Build a drag-to-Applications disk image from a built .app (macOS only: hdiutil).
#   make-dmg.sh "<path>/Omo Spatial IDE.app" <out.dmg>
# Layout: the app and an "Applications" symlink side by side (icon positions set by Finder
# AppleScript when a GUI session exists; skipped on headless CI, where the plain layout still works).
set -eu
APP="${1:?usage: make-dmg.sh <App.app> <out.dmg>}"
DMG="${2:?usage: make-dmg.sh <App.app> <out.dmg>}"
NAME="$(basename "$APP" .app)"
VOLNAME="$NAME"
[ -d "$APP/Contents/MacOS" ] || { echo "make-dmg: $APP is not an app bundle" >&2; exit 1; }
command -v hdiutil >/dev/null 2>&1 || { echo "make-dmg: hdiutil not found (macOS only)" >&2; exit 1; }
WORK="$(mktemp -d "${TMPDIR:-/tmp}/omo-dmg.XXXXXX")"
MOUNT=""
# shellcheck disable=SC2015  # best-effort detach; `|| true` covers both failures on purpose
cleanup() { [ -n "$MOUNT" ] && hdiutil detach "$MOUNT" -quiet -force >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT INT TERM
# hdiutil on hosted macOS runners intermittently fails with exit 16 ("Resource busy", often while
# Spotlight/diskarbitrationd still holds a fresh image). Retry each hdiutil step a few times.
retry() { n=0; until "$@"; do rc=$?; n=$((n + 1)); [ "$n" -ge 5 ] && { echo "make-dmg: '$*' failed $n times (exit $rc)" >&2; return "$rc"; }; echo "make-dmg: '$*' exit $rc, try $((n + 1))/5" >&2; sleep $((n * 5)); done; }

SRC="$WORK/src"
mkdir -p "$SRC"
# ditto keeps bundle metadata, symlinks and any code signature intact.
ditto "$APP" "$SRC/$NAME.app"
ln -s /Applications "$SRC/Applications"
# Licence fix: the EPL-2.0 text and NOTICE.md (with the Source line) sit visibly at the top of the disk image, next to
# the app (package-release.cjs writes them into Contents/Resources; the app is copied unchanged).
for f in LICENSE-EPL LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION NOTICE.md; do
    [ -f "$APP/Contents/Resources/$f" ] || { echo "make-dmg: $APP/Contents/Resources/$f is missing" >&2; exit 1; }
    cp "$APP/Contents/Resources/$f" "$SRC/$f"
done

# Read-write image first (so Finder can store the window layout), then compress to UDZO.
SIZE_MB=$(( $(du -sm "$SRC" | cut -f1) + 200 ))
# A failed try can leave a partial rw.dmg, and create will not overwrite it: remove it before every try.
create_rw() { rm -f "$WORK/rw.dmg"; hdiutil create -quiet -srcfolder "$SRC" -volname "$VOLNAME" -fs HFS+ -format UDRW -size "${SIZE_MB}m" "$WORK/rw.dmg"; }
retry create_rw
attach_rw() { hdiutil attach "$WORK/rw.dmg" -readwrite -noverify -noautoopen -nobrowse > "$WORK/attach.txt"; }
retry attach_rw
MOUNT="$(awk -F'\t' '/\/Volumes\//{print $NF; exit}' "$WORK/attach.txt")"
[ -n "$MOUNT" ] || { echo "make-dmg: could not mount the image" >&2; exit 1; }
if [ "${CI:-}" != true ] && command -v osascript >/dev/null 2>&1; then
    osascript <<EOF >/dev/null 2>&1 || echo "make-dmg: Finder layout skipped" >&2
tell application "Finder"
    tell disk "$VOLNAME"
        open
        set current view of container window to icon view
        set toolbar visible of container window to false
        set statusbar visible of container window to false
        set the bounds of container window to {200, 120, 760, 560}
        set opts to the icon view options of container window
        set arrangement of opts to not arranged
        set icon size of opts to 128
        set position of item "$NAME.app" of container window to {140, 170}
        set position of item "Applications" of container window to {420, 170}
        set position of item "NOTICE.md" of container window to {140, 330}
        set position of item "LICENSE-EPL" of container window to {280, 330}
        set position of item "LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION" of container window to {420, 330}
        close
    end tell
end tell
EOF
fi
sync
retry hdiutil detach "$MOUNT" -quiet -force
MOUNT=""
convert_dmg() { rm -f "$DMG"; hdiutil convert -quiet "$WORK/rw.dmg" -format UDZO -imagekey zlib-level=9 -o "$DMG"; }
retry convert_dmg
retry hdiutil verify -quiet "$DMG"
echo "$DMG"
