#!/bin/zsh
# Install the launchd job for the Credit Caddy card catalog agent.
#
# Run this once on the Mac mini, after cloning this repo into ~/credit-caddy-card-catalog.
# Re-running is safe — it overwrites the existing plist and reloads launchd.

set -euo pipefail

REPO_DIR="${HOME}/credit-caddy-card-catalog"
LOCAL_DIR="${REPO_DIR}/local"
LABELS=("com.creditcaddy.catalog-agent" "com.creditcaddy.news-watcher")

# launchd doesn't read shell startup files, so bake in the folders where this
# Mac keeps each tool (claude is often in ~/.local/bin, node under ~/.nvm).
# Re-run this script after moving or upgrading any of them.
RUN_PATH=""
MISSING=()
for CMD in claude git gh jq node npm curl python3; do
  if CMD_PATH=$(whence -p "${CMD}"); then
    CMD_DIR="${CMD_PATH:h}"
    [[ ":${RUN_PATH}:" == *":${CMD_DIR}:"* ]] || RUN_PATH="${RUN_PATH:+${RUN_PATH}:}${CMD_DIR}"
  else
    MISSING+=("${CMD}")
  fi
done
if [[ ${#MISSING[@]} -gt 0 ]]; then
  echo "ERROR: not found on PATH: ${MISSING[*]}. Install them, then re-run." >&2
  exit 1
fi
RUN_PATH="${RUN_PATH}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

mkdir -p "${HOME}/Library/LaunchAgents"
mkdir -p "${HOME}/Library/Logs/credit-caddy-agent"

# Make sure the runner scripts are executable
chmod +x "${LOCAL_DIR}/run-agent.sh" "${LOCAL_DIR}/watch-news.sh"

for LABEL in "${LABELS[@]}"; do
  PLIST_TEMPLATE="${LOCAL_DIR}/${LABEL}.plist.template"
  PLIST_TARGET="${HOME}/Library/LaunchAgents/${LABEL}.plist"

  if [[ ! -f "${PLIST_TEMPLATE}" ]]; then
    echo "ERROR: ${PLIST_TEMPLATE} not found. Did you clone the catalog repo into ~/credit-caddy-card-catalog?" >&2
    exit 1
  fi

  # Render template → plist with the user's $HOME and tool folders baked in
  sed -e "s|__HOME__|${HOME}|g" -e "s|__PATH__|${RUN_PATH}|g" "${PLIST_TEMPLATE}" > "${PLIST_TARGET}"
  echo "Wrote ${PLIST_TARGET}"

  # Load (or reload) the job
  if launchctl list "${LABEL}" >/dev/null 2>&1; then
    echo "${LABEL} already loaded; reloading"
    launchctl unload "${PLIST_TARGET}" || true
  fi
  launchctl load "${PLIST_TARGET}"
  echo "Loaded ${LABEL}"
done

# Confirm
launchctl list | grep "com.creditcaddy" || true

cat <<EOF

✓ Install complete.

Scheduled runs:
  catalog agent  — 1st of each month, 08:00 local (full audit)
  news watcher   — daily, 09:15 local (48h SLA detection; quiet days cost \$0)

Manual tests:
  launchctl start com.creditcaddy.catalog-agent
  DRY_RUN=1 ${LOCAL_DIR}/watch-news.sh    # watcher without side effects

Watch live progress:
  tail -f ~/Library/Logs/credit-caddy-agent/run-*.log
  tail -f ~/Library/Logs/credit-caddy-agent/watch-*.log

To remove:
  ${LOCAL_DIR}/uninstall.sh
EOF
