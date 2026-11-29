# dsh-repo-stats

npm weekly downloads, GitHub stars and repository traffic for your own packages — in the [DeepSeek Harness](https://github.com/deepseek-ai) Web UI, with a locally stored trend.

Any single number is a snapshot; the useful question is "is this going up?". This plugin samples each metric on a schedule, keeps the samples in a local JSONL history, and draws a sparkline per metric. So `1.2k weekly downloads` also shows whether that is up from 400 last month.

## Data sources, and what each one can and cannot give

| Metric | Source | Caveats |
|---|---|---|
| npm downloads (7d / 30d) | `api.npmjs.org/downloads/point` | Public, no auth. Only fixed windows — there is no daily series, so the trend is built from repeated samples. |
| GitHub stars / forks | `gh api repos/{owner}/{repo}` | Uses the user's existing `gh` login. Without it, falls back to the anonymous public API (60 requests/hour). |
| GitHub traffic (views, unique visitors, clones) | `gh api repos/{owner}/{repo}/traffic/*` | Requires **push access** and only returns a **14-day rolling window**. GitHub keeps nothing older, so this metric can never be backfilled. |

No GitHub token is stored in configuration. The host borrows `gh` when it is installed and authenticated; traffic simply reports "needs a `gh` login" when it is not.

## Auto-detection

With `detect: true` (the default) and no explicit `packages`, the host scans the installed profile's `package.json` dependencies, keeps the `dsh-*` packages, and reads each one's `repository` URL. Publish a dsh plugin in this profile and it appears on its own.

Explicit configuration always wins:

```yaml
- insert:
    - id: repo-stats
      name: dsh-repo-stats
      config:
        detect: false
        packages:
          - npm: some-package
            github: owner/some-repo
          - github: owner/another-repo
        refreshMinutes: 30
```

| Field | Default | Meaning |
|---|---|---|
| `detect` | `true` | auto-detect installed `dsh-*` packages when `packages` is empty |
| `packages` | `[]` | `{ npm?, github? }` rows; `github` accepts `owner/name` or a URL |
| `refreshMinutes` | `30` | minimum age before a snapshot refetches upstream |

## Storage

- `~/.dsh/repo-stats/history.jsonl` — append-only samples, one JSON object per line.
- Malformed or torn lines are skipped, so a crash mid-append cannot destroy history.
- Nothing leaves the machine except the upstream requests above.

## Behaviour notes

- The panel polls every 5 seconds but the host only refetches when the data is older than `refreshMinutes`; polling is cheap.
- A refresh is never run twice concurrently.
- A failing source is reported on its own line and does not hide the other metrics.

## Install

```
dsh plugin add dsh-repo-stats
```

**Restart DSH once after the first install.** The panel reloads with a page refresh, but the RPC service behind it registers on process start.

From a local checkout, install the dependency inside the package directory first (the host resolves it from the package real path):

```bash
cd dsh-repo-stats && npm install
```

## License

MIT
