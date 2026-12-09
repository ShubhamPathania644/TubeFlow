#!/bin/bash
# TubeFlow one-step installer (macOS). Also updates an existing install: just run it again.
#
#   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/ShubhamPathania644/TubeFlow/main/install.sh)"
#
# What it does, in order:
#   1. Installs Homebrew if missing (asks for your password), then only the tools that are missing:
#      git, node, yt-dlp, ffmpeg, deno. Tools you already have are left as they are.
#   2. Downloads TubeFlow into ~/TubeFlow (or updates it there), installs its packages and builds it.
#   3. Registers the desktop helper with Chrome (one small file Chrome reads; nothing runs in the background).
#   4. Copies the extension folder's path to the clipboard and shows it in Finder for "Load unpacked".
#
# Options (environment variables):
#   TUBEFLOW_DIR=/path        install somewhere other than ~/TubeFlow
#   TUBEFLOW_BROWSER=all      also register the helper for Chromium, Brave, Edge (default: chrome)
set -euo pipefail

REPO="${TUBEFLOW_REPO:-https://github.com/ShubhamPathania644/TubeFlow.git}"
DIR="${TUBEFLOW_DIR:-$HOME/TubeFlow}"
BROWSER="${TUBEFLOW_BROWSER:-chrome}"

bold=$'\033[1m'; dim=$'\033[2m'; green=$'\033[32m'; red=$'\033[31m'; reset=$'\033[0m'
step() { printf '\n%s==> %s%s\n' "$bold" "$1" "$reset"; }
ok() { printf '%s✓%s %s\n' "$green" "$reset" "$1"; }
fail() { printf '\n%s✗ %s%s\n' "$red" "$1" "$reset" >&2; exit 1; }

[[ "$(uname -s)" == "Darwin" ]] || fail "This installer is for macOS. On Linux, follow the manual steps in the README."

# ── 1. Tools ───────────────────────────────────────────────────────────────────
step "Checking tools"
if ! command -v brew >/dev/null 2>&1; then
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [[ -x "$b" ]] && eval "$("$b" shellenv)" && break; done
fi
if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew isn't installed. Installing it now (it will ask for your Mac password)…"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [[ -x "$b" ]] && eval "$("$b" shellenv)" && break; done
  command -v brew >/dev/null 2>&1 || fail "Homebrew didn't install. See https://brew.sh and run this installer again."
  # Make brew available in future Terminal windows too.
  if ! grep -qs 'brew shellenv' "$HOME/.zprofile"; then
    echo "eval \"\$($(command -v brew) shellenv)\"" >>"$HOME/.zprofile"
  fi
fi
ok "Homebrew $(brew --version | head -1 | awk '{print $2}')"

node_ok() { command -v node >/dev/null 2>&1 && [[ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" -ge 20 ]]; }
missing=()
command -v git >/dev/null 2>&1 || missing+=(git)
node_ok || missing+=(node)
command -v yt-dlp >/dev/null 2>&1 || missing+=(yt-dlp)
{ command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; } || missing+=(ffmpeg)
command -v deno >/dev/null 2>&1 || missing+=(deno)
if ((${#missing[@]})); then
  echo "Installing: ${missing[*]}"
  HOMEBREW_NO_INSTALL_CLEANUP=1 brew install "${missing[@]}"
fi
node_ok || fail "Node.js 20 or newer is needed but 'node' isn't on your PATH. Run: brew install node"
ok "git, node $(node -v), yt-dlp $(yt-dlp --version), ffmpeg, deno"

# ── 2. Download and build ──────────────────────────────────────────────────────
if [[ -d "$DIR/.git" ]]; then
  step "Updating TubeFlow in $DIR"
  git -C "$DIR" pull --ff-only || fail "Couldn't update $DIR (local changes?). Move it aside and run the installer again."
elif [[ -e "$DIR" ]]; then
  fail "$DIR already exists and isn't a TubeFlow checkout. Move it aside or set TUBEFLOW_DIR=/another/path."
else
  step "Downloading TubeFlow into $DIR"
  git clone --quiet "$REPO" "$DIR"
fi
cd "$DIR"

step "Building (about a minute)"
LOG="$(mktemp -t tubeflow-install)"
run_logged() { "$@" >>"$LOG" 2>&1 || { tail -25 "$LOG" >&2; fail "'$*' failed (full log: $LOG)"; }; }
run_logged npm install --no-audit --no-fund
run_logged npm run build
[[ -f extension/dist/manifest.json && -f desktop-helper/dist/main.js ]] || fail "The build didn't finish (log: $LOG)."
rm -f "$LOG"
ok "Built"

# ── 3. Register the helper ─────────────────────────────────────────────────────
step "Connecting the desktop helper to Chrome"
if [[ -n "${TUBEFLOW_HOST_DIR:-}" ]]; then
  node desktop-helper/dist/install-host.js --dir "$TUBEFLOW_HOST_DIR" >/dev/null # used by tests
else
  node desktop-helper/dist/install-host.js --browser "$BROWSER" >/dev/null
fi
ok "Registered"

# ── 4. Hand over to Chrome ─────────────────────────────────────────────────────
EXT="$DIR/extension/dist"
if [[ -z "${TUBEFLOW_NO_OPEN:-}" ]]; then # set by tests
  printf '%s' "$EXT" | pbcopy 2>/dev/null || true
  open "$EXT" 2>/dev/null || true
fi

cat <<EOF

${green}${bold}TubeFlow is installed.${reset}

${bold}Last step, in Chrome${reset} (only needed the first time):
  1. Go to ${bold}chrome://extensions${reset} and turn on ${bold}Developer mode${reset} (top right).
  2. Click ${bold}Load unpacked${reset}, press ${bold}⌘⇧G${reset}, paste ${bold}⌘V${reset} (the path is on your clipboard), press Return, then ${bold}Select${reset}.
     ${dim}$EXT${reset}

Already added? Just click ↻ on TubeFlow in chrome://extensions to load this version.
To update later, run the same install command again.
EOF
