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

With `detect: true` (the default), the host scans the profile directory it was launched with (`host.js <app.asar> <profileDir> <resources>`; `DSH_PROFILE_DIR` is only present in child shells, so the launch arguments are the reliable source). It reads `package.json` dependencies of any name, resolves `link:` / `file:` / `workspace:` specs to their real directory, reads that directory's own `package.json` for the real `name`, `version` and `repository.url`, and also scans `node_modules` plus `dsh.profile.bundles`. Packages that look like your own — `dsh-*` names, a `dsh` field, the `dsh-plugin` keyword, or an explicitly linked directory — become stats objects automatically. If no profile can be resolved, every existing profile under `~/.dsh/profiles` is scanned as a fallback.

## Adding stats objects by hand

Open the panel and use **Add object**: type an npm package name (`dsh-repo-stats`, `@scope/pkg`) or a GitHub repository (`owner/name`, a URL, `gh:owner/name`). The same objects can be managed over RPC:

```js
ctx.connection.rpc.call('/api', 'repoStats/track', { args: { npm: 'dsh-repo-stats', github: 'LISHUANGXI1412/dsh-repo-stats' } })
ctx.connection.rpc.call('/api', 'repoStats/untrack', { args: { npm: 'dsh-repo-stats' } })
```

Manual entries are persisted to `~/.dsh/repo-stats/tracked.json` and win over auto-detection when both name the same package. When the panel has nothing to show it always states the reason (no profile / detection disabled / detection failed / no candidates / not tracked yet) and offers the add form plus one-click buttons for local plugins it did find — it is never silently blank. Even with `detect: false` the empty state still performs a read-only scan and lists local plugins, so they can be added with one click without being auto-counted.

Explicit configuration still wins and disables auto-detection:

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
        # profileDir: /path/to/profile   # only needed when launch-arg discovery fails
```

| Field | Default | Meaning |
|---|---|---|
| `detect` | `true` | auto-detect installed/linked plugins when `packages` is empty |
| `packages` | `[]` | `{ npm?, github? }` rows; `github` accepts `owner/name` or a URL |
| `refreshMinutes` | `30` | minimum age before a snapshot refetches upstream |
| `profileDir` | auto | explicit profile to scan, overriding launch-argument discovery |

## Storage

- `~/.dsh/repo-stats/history.jsonl` — append-only samples, one JSON object per line.
- `~/.dsh/repo-stats/tracked.json` — manually tracked stats objects, rewritten atomically.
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
