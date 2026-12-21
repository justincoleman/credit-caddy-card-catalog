# Local launchd agent (Mac mini)

Runs the monthly card catalog refresh on a Mac that's on 24/7, instead of
in the Anthropic cloud trigger environment. Local execution sidesteps the
WAF/proxy-pool blocking we hit from cloud IPs against issuer sites.

## Files

| File | Purpose |
| --- | --- |
| `agent-prompt.md` | The canonical prompt the agent receives. Single source of truth. References `$FIRECRAWL_API_KEY` from the environment — never holds the key directly. |
| `run-agent.sh` | Wrapper: sources secrets, refreshes the repo, runs `claude -p`, logs to `~/Library/Logs/credit-caddy-agent/`. |
| `watch-news.sh` | Daily news watcher carrying the 48h SLA: free RSS keyword pass against catalog card names, then a Haiku triage pass ($1 cap) only when a headline matches — files `data-report` issues, never edits data. Test with `DRY_RUN=1 ./watch-news.sh`. |
| `watcher-prompt.md` | Prompt for the watcher's triage pass. |
| `com.creditcaddy.catalog-agent.plist.template` | launchd job spec — fires monthly on the 1st at 08:00 local. |
| `com.creditcaddy.news-watcher.plist.template` | launchd job spec — fires daily at 09:15 local. |
| `install.sh` | Renders both plists with your `$HOME` path and loads the launchd jobs. |
| `uninstall.sh` | Unloads + removes both plists. Preserves logs. |
| `secrets.env.example` | Template for the secrets file you create at `~/.config/credit-caddy/secrets.env` (NOT in this repo). |

## Prerequisites on the Mac mini

The runner needs these on `PATH` (Homebrew Apple Silicon defaults work):

- `claude` — Claude Code CLI, **logged in** (run `claude` once interactively to verify)
- `git` — installed, with an **SSH key registered with GitHub** (the wrapper uses SSH for push, so OAuth-token scopes don't matter for push)
- `gh` — GitHub CLI, authenticated with `repo` scope (`gh auth status` should pass; needed for `gh pr create`)
- `node`, `npm` — for the validator
- `jq`, `curl` — for the FireCrawl fetch pattern

Quick check:
```sh
for cmd in claude git gh jq node npm curl; do command -v $cmd >/dev/null && echo "✓ $cmd" || echo "✗ $cmd MISSING"; done
gh auth status
ssh -T git@github.com   # should print "Hi <username>! You've successfully authenticated"
```

If SSH auth doesn't work yet:
```sh
# Generate a key if you don't have one
[ -f ~/.ssh/id_ed25519 ] || ssh-keygen -t ed25519 -C "$(hostname)-credit-caddy"
# Register the public key with GitHub
gh ssh-key add ~/.ssh/id_ed25519.pub --title "$(hostname) credit-caddy"
# Verify
ssh -T git@github.com
```

If `gh` is missing the `repo` scope:
```sh
gh auth refresh -h github.com -s repo
```

## Setup

```sh
# 1. Clone the catalog repo into your home directory
git clone https://github.com/justincoleman/credit-caddy-card-catalog ~/credit-caddy-card-catalog

# 2. Create the local secrets file with your FireCrawl key
mkdir -p ~/.config/credit-caddy
cp ~/credit-caddy-card-catalog/local/secrets.env.example ~/.config/credit-caddy/secrets.env
$EDITOR ~/.config/credit-caddy/secrets.env   # paste your real fc-... key
chmod 600 ~/.config/credit-caddy/secrets.env

# 3. Run the installer
~/credit-caddy-card-catalog/local/install.sh
```

That's it. The job is now registered with launchd and will fire at **08:00 local time on the 1st of each month**.

The secrets file lives **outside** the repo (this repo is public). The wrapper script sources it before invoking the agent, so the FireCrawl key is in the agent's environment but never written to disk inside the repo.

## Manual test (recommended before waiting for the 1st)

```sh
# Fire a run right now without waiting for the cron
launchctl start com.creditcaddy.catalog-agent

# Watch live progress (Ctrl-C to stop tailing — the run continues)
tail -f ~/Library/Logs/credit-caddy-agent/run-*.log
```

Expected outcome on a successful run: a new branch `refresh/<date>` and an open PR titled "Catalog refresh `<date>`" in [credit-caddy-card-catalog](https://github.com/justincoleman/credit-caddy-card-catalog/pulls).

If FireCrawl fails or no cards changed, the agent should print "no changes" and **not** open a PR (per the prompt's Step 5 + Step 7 rules — version bumps are conditional on real card-level changes).

## Cost

Each run uses your Anthropic API quota via Claude Code. The wrapper caps each run at **\$15** via `--max-budget-usd`; set `CATALOG_AGENT_BUDGET_USD` (and `CATALOG_AGENT_MODEL`) in `secrets.env` to change it. Full-catalog runs inspect more issuer pages than the earlier narrower setup, so review the first few full runs and adjust the cap if the agent exits early before completing useful coverage.

FireCrawl usage depends on how many issuer pages changed or need re-checking. The prompt caches fetches per run and should avoid repeated scrapes for the same URL.

## Updating the prompt

The agent reads `local/agent-prompt.md` from the repo at the start of every run. To change behavior:

1. Edit `local/agent-prompt.md` on any machine
2. Commit + push to `main`
3. Next monthly run (or next manual `launchctl start`) automatically picks up the new version

No redeploy of the launchd job needed.

## Troubleshooting

- **`launchctl list` shows the job, but it doesn't fire on the 1st** — check the Mac mini was awake at 08:00. launchd skips missed runs unless you set `StartCalendarInterval` differently. If the mini sleeps, fire on next wake or use `pmset` to keep awake.
- **`claude` command not found from launchd** — launchd doesn't load your shell rc files. `install.sh` writes the folder of each required tool into the plist's `PATH`, so re-run it (from a terminal where `claude` and `node` work) after a tool moves or Node is upgraded.
- **`gh auth status` fails inside the run** — the wrapper aborts early with a clear error. Run `gh auth login` once interactively to fix.
- **"OAuth access token has expired" / "Invalid authentication credentials"** — the Claude login on the mini lapsed (this silently stopped the July, August and September 2026 runs). On the mini, run `claude setup-token`, sign in, and put the printed token in `~/.config/credit-caddy/secrets.env` as `CLAUDE_CODE_OAUTH_TOKEN=...`. The wrapper now checks the login before the long run and opens a "Monthly catalog agent failed" GitHub issue when a run fails.
- **PR never opens but the log says the agent ran** — read the run log; the agent prints a final report explaining "no changes" or "manual review needed". This is by design when FireCrawl can't fetch real data.

## Removing

```sh
~/credit-caddy-card-catalog/local/uninstall.sh
```

Logs in `~/Library/Logs/credit-caddy-agent/` are preserved for reference.
