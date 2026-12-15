#!/bin/bash
# r3 quit reason 2: start a desk's Claude Code tab so its conversation survives an app restart.
# Called by the bridge's omo_agent as: claude_session.sh --resume|--session-id <tab session id>.
# omo_agent picks the mode by looking for <config dir>/projects/*/<id>.jsonl, which misses a
# conversation kept under another config dir (a CLAUDE_CONFIG_DIR set in a claude wrapper or
# the user's own setup). Then `--session-id` fails at once with "Session ID ... is already in
# use" and the tab looks lost. Here a FAST refusal (exit 1 under OMO_CLAUDE_FALLBACK_SECONDS) of one
# mode tries the other mode once, so the same tab id always reaches the same conversation.
# Nothing is typed into a terminal; the real CLI comes from OMO_CLAUDE_REAL_BIN (set by the host).
bin=${OMO_CLAUDE_REAL_BIN:-}
if [ -z "$bin" ] || [ ! -x "$bin" ]; then
    echo "Claude Code is not set up for this tab. Start Claude yourself, or open a new Claude tab." >&2
    exit 127
fi
extra=()
if [ -n "${OMO_CLAUDE_STATUS_SETTINGS:-}" ]; then extra=(--settings "$OMO_CLAUDE_STATUS_SETTINGS"); fi
mode=${1:-}
sid=${2:-}
case "$mode" in
    --resume) other=--session-id ;;
    --session-id) other=--resume ;;
    *) exec "$bin" "${extra[@]}" "$@" ;;
esac
shift 2
# r5 (persona s1): when this tab's conversation file already exists, resume it directly. Trying
# --session-id first made Claude print a scary "Session ID ... is already in use" line before the
# fast-refusal fallback below could help. Both config dirs Claude may be using are checked.
cfg_dirs=()
[ -n "${CLAUDE_CONFIG_DIR:-}" ] && cfg_dirs+=("$CLAUDE_CONFIG_DIR")
cfg_dirs+=("$HOME/.claude")
if [ "$mode" = --session-id ]; then
    for d in "${cfg_dirs[@]}"; do
        if ls "$d"/projects/*/"$sid".jsonl >/dev/null 2>&1; then
            printf '\033[2mClaude Code: this tab already has a conversation; resuming it with its history\033[0m\n'
            mode=--resume; other=--session-id
            break
        fi
    done
fi
# Kaviru's pick ("manual"): a NEW conversation starts in manual mode, so Claude asks before every edit.
# A resumed conversation keeps its own mode, and a person who set permissions.defaultMode keeps theirs.
new_mode=(--permission-mode manual)
settings="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"
if [ -f "$settings" ] && grep -Eq '"defaultMode"[[:space:]]*:[[:space:]]*"[^"[:space:]][^"]*"' "$settings" 2>/dev/null; then new_mode=(); fi
first=("${extra[@]}"); [ "$mode" = --session-id ] && first+=("${new_mode[@]}")
limit=${OMO_CLAUDE_FALLBACK_SECONDS:-8}
start=$SECONDS
"$bin" "${first[@]}" "$mode" "$sid" "$@"
rc=$?
# Only Claude Code's own refusal (plain exit 1 within seconds): never a Ctrl-C / signal death (rc >= 128) or a crash code.
if [ "$rc" -eq 1 ] && [ -n "$sid" ] && [ $((SECONDS - start)) -lt "$limit" ]; then
    if [ "$other" = --resume ]; then
        printf '\033[2mClaude Code: this tab already has a conversation; resuming it with its history\033[0m\n'
    else
        printf '\033[2mClaude Code: no saved conversation for this tab yet; starting it\033[0m\n'
    fi
    [ "$other" = --session-id ] && extra+=("${new_mode[@]}")
    exec "$bin" "${extra[@]}" "$other" "$sid" "$@"
fi
exit "$rc"
