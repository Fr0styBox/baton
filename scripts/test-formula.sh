#!/usr/bin/env bash
# Installs the prepared package through Homebrew, tests it and removes it.
# Only for throwaway CI machines, because it changes the Homebrew it runs in.
set -euo pipefail
test "${CI:-}" = true || { echo "This only runs in CI."; exit 1; }
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
brew tap-new --no-git local/trial
tap="$(brew --repository local/trial)"
node scripts/release.mjs formula "$tap" "$1"
brew trust local/trial 2>/dev/null || true
brew style local/trial/baton
brew install --formula local/trial/baton
brew test local/trial/baton
# Hooks must point at the link that survives an upgrade, not at this version's folder.
export CLAUDE_CONFIG_DIR="$(mktemp -d)"
"$(brew --prefix)/bin/baton" setup claude
hooks="$CLAUDE_CONFIG_DIR/settings.json"
grep -q "/opt/baton/" "$hooks"
if grep -q "/Cellar/" "$hooks"; then echo "A hook points into the Cellar:"; cat "$hooks"; exit 1; fi
brew uninstall local/trial/baton
echo "Homebrew install, test, hooks and uninstall all work."
