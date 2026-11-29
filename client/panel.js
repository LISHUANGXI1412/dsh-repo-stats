// dsh-repo-stats — Web client half.
// Lives in the conversation View tab row. Data: repoStats/snapshot,
// repoStats/refresh, repoStats/track and repoStats/untrack. The host decides
// when to refetch upstream; this panel renders whatever history exists and is
// responsible for never showing an unexplained blank state.
window.__ModuleLoader__.load({
  id: 'dsh-repo-stats',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const EN = {
      label: 'Stats',
      title: 'Package stats',
      subtitle: 'npm weekly downloads and GitHub stars, sampled over time so the panel can show a trend instead of one number.',
      refresh: 'Refresh',
      refreshing: 'Fetching…',
      live: 'Live',
      paused: 'Paused',
      updated: 'updated',
      never: 'not fetched yet',
      emptyTitle: 'No stats objects yet',
      emptyHint: 'You can also add rows under config.packages (npm package name and/or owner/repo) in cordis.patch.yml.',
      reason_detectDisabled: 'Auto-detection is off and no object has been added yet.',
      reason_detectUnavailable: 'The Host cannot run auto-detection right now.',
      reason_detectFailed: 'Auto-detection failed:',
      reason_noProfile: 'No DSH profile directory was found, so local plugins could not be scanned.',
      reason_noCandidates: 'The profile was scanned, but no installed package looks like one of yours (no dsh-* plugin, no dsh-plugin keyword, no GitHub repository).',
      reason_notTracked: 'Local plugins were found, but none is under stats yet.',
      reason_trackedOnly: 'A stats object is tracked, but it has no usable npm or GitHub identity yet.',
      reason_unknown: 'No stats object is available and the reason could not be determined.',
      candidatesTitle: 'Found in this profile — add one:',
      pinTitle: 'Local plugins (pin as manual):',
      pin: 'Pin',
      track: 'Track',
      tracking: 'Adding…',
      untrack: 'Remove',
      untracking: 'Removing…',
      manualBadge: 'manual',
      autoBadge: 'auto',
      addTitle: 'Add a stats object',
      addToggle: 'Add object',
      npmPlaceholder: 'npm package, e.g. dsh-repo-stats',
      ghPlaceholder: 'GitHub repo, e.g. owner/name',
      add: 'Add',
      adding: 'Adding…',
      addError: 'Could not add:',
      removeError: 'Could not remove:',
      weekly: 'Downloads · 7d',
      monthly: 'Downloads · 30d',
      stars: 'Stars',
      forks: 'Forks',
      views: 'Views · 14d',
      uniques: 'Unique visitors · 14d',
      trafficNeedsGh: 'Traffic needs a `gh` login with push access.',
      since: 'since first sample',
      samples: 'samples',
      errorNpm: 'npm',
      errorGh: 'GitHub',
      errorTraffic: 'traffic',
      sourceStatus: 'Data sources',
      sourceOk: 'OK',
      sourcePending: 'waiting for first fetch',
      sourceTimeout: 'timed out — the network did not answer in time',
      sourceNetwork: 'network unreachable — direct connection failed',
      sourceAuth: 'authentication failed',
      sourceForbidden: 'forbidden (no permission)',
      sourceNotFound: 'not found',
      sourceHttp: 'request failed',
      sourceNpmNotFound: 'npm package not found — is it published?',
      sourceRepoNotFound: 'GitHub repository not found — renamed or private?',
      trafficGhMissing: 'Traffic needs the GitHub CLI (gh), which is not installed. Install it, then run `gh auth login`.',
      trafficGhLogin: 'Traffic needs a gh login. Run `gh auth login`, then check `gh auth status`.',
      trafficGhForbidden: 'Traffic needs push access to this repository. Run `gh auth status` and use an account with write permission.',
      trafficProxy: 'The GitHub CLI could not reach GitHub even without a proxy. Check the network, then retry.',
      trafficUnknown: 'The GitHub CLI failed.',
      noData: '—',
      history: 'History',
      hostPending: 'The Host half is not loaded yet. Restart DSH once after installing this plugin.',
      error: 'Error',
    }

    const ZH = {
      label: '数据',
      title: '包数据',
      subtitle: 'npm 周下载量与 GitHub star，按时间采样，所以能看趋势而不是单点数字。',
      refresh: '刷新',
      refreshing: '抓取中…',
      live: '实时',
      paused: '已暂停',
      updated: '更新于',
      never: '尚未抓取',
      emptyTitle: '还没有可统计的对象',
      emptyHint: '也可以在 cordis.patch.yml 的 config.packages 里加行（npm 包名 和/或 owner/repo）。',
      reason_detectDisabled: '自动探测已关闭，而且还没有手动加入任何对象。',
      reason_detectUnavailable: '宿主当前无法执行自动探测。',
      reason_detectFailed: '自动探测失败：',
      reason_noProfile: '没有找到 DSH profile 目录，所以无法扫描本地插件。',
      reason_noCandidates: '已扫描 profile，但没有发现像你自己项目的已安装包（没有 dsh-* 插件、没有 dsh-plugin 关键字、也没有 GitHub 仓库地址）。',
      reason_notTracked: '发现了本地插件，但还没有加入统计。',
      reason_trackedOnly: '已记录的统计对象还没有可用的 npm 或 GitHub 标识。',
      reason_unknown: '当前没有可统计对象，而且无法确定具体原因。',
      candidatesTitle: '在本地发现这些插件，点一下加入统计：',
      pinTitle: '本地插件（可固定为手动）：',
      pin: '固定',
      track: '加入统计',
      tracking: '正在加入…',
      untrack: '移除',
      untracking: '正在移除…',
      manualBadge: '手动',
      autoBadge: '自动',
      addTitle: '添加统计对象',
      addToggle: '添加对象',
      npmPlaceholder: 'npm 包名，例如 dsh-repo-stats',
      ghPlaceholder: 'GitHub 仓库，例如 owner/name',
      add: '添加',
      adding: '正在添加…',
      addError: '添加失败：',
      removeError: '移除失败：',
      weekly: '下载 · 7 天',
      monthly: '下载 · 30 天',
      stars: 'Star',
      forks: 'Fork',
      views: '访问 · 14 天',
      uniques: '独立访客 · 14 天',
      trafficNeedsGh: '流量数据需要 gh 登录且有 push 权限。',
      since: '较首次采样',
      samples: '个采样',
      errorNpm: 'npm',
      errorGh: 'GitHub',
      errorTraffic: '流量',
      sourceStatus: '数据源',
      sourceOk: '正常',
      sourcePending: '等待首次抓取',
      sourceTimeout: '请求超时——网络没有按时响应',
      sourceNetwork: '网络不可达——直连失败',
      sourceAuth: '鉴权失败',
      sourceForbidden: '无权限',
      sourceNotFound: '未找到',
      sourceHttp: '请求失败',
      sourceNpmNotFound: 'npm 包不存在——还没发布？',
      sourceRepoNotFound: 'GitHub 仓库不存在——改名了还是私有？',
      trafficGhMissing: '流量数据需要 GitHub CLI（gh），但没装。安装后运行 `gh auth login`。',
      trafficGhLogin: '流量数据需要 gh 登录。运行 `gh auth login`，再用 `gh auth status` 检查。',
      trafficGhForbidden: '流量数据需要对该仓库的 push 权限。用 `gh auth status` 确认当前账号有写权限。',
      trafficProxy: 'gh 在去掉代理后仍连不上 GitHub。检查网络后重试。',
      trafficUnknown: 'gh 命令执行失败。',
      noData: '—',
      history: '历史',
      hostPending: '宿主侧尚未加载。安装本插件后需要重启一次 DSH。',
      error: '出错',
    }

    const CSS = [
      '.rs_view { display: flex; flex-direction: column; gap: 14px; padding: 18px 22px 40px; max-width: 1040px; box-sizing: border-box; color: inherit; }',
      '.rs_head h2 { margin: 0 0 4px; font-size: 16px; font-weight: 600; }',
      '.rs_head p { margin: 0; opacity: .7; font-size: 12px; line-height: 1.5; max-width: 760px; }',
      '.rs_bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
      '.rs_btn { font: inherit; font-size: 12px; padding: 3px 10px; border-radius: 6px; border: 1px solid rgba(127,127,127,.35); background: transparent; color: inherit; cursor: pointer; }',
      '.rs_btn:hover { background: rgba(127,127,127,.14); }',
      '.rs_btn:disabled { opacity: .45; cursor: default; }',
      '.rs_btn_primary { border-color: rgba(56,189,248,.6); color: #38bdf8; }',
      '.rs_meta { font-size: 12px; opacity: .6; }',
      '.rs_grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }',
      '.rs_card { border: 1px solid rgba(127,127,127,.25); border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }',
      '.rs_card_head { display: flex; align-items: flex-start; gap: 8px; }',
      '.rs_card_titles { min-width: 0; flex: 1; }',
      '.rs_card h3 { margin: 0; font-size: 13.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.rs_slug { font-size: 11px; opacity: .5; margin-top: 2px; }',
      '.rs_badge { font-size: 10px; padding: 1px 6px; border-radius: 999px; border: 1px solid rgba(127,127,127,.3); opacity: .7; white-space: nowrap; }',
      '.rs_metrics { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; }',
      '.rs_metric { min-width: 0; }',
      '.rs_label { font-size: 10.5px; opacity: .55; letter-spacing: .02em; text-transform: uppercase; }',
      '.rs_value { font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1.25; }',
      '.rs_delta { font-size: 11px; font-variant-numeric: tabular-nums; }',
      '.rs_up { color: #22c55e; }',
      '.rs_down { color: #ef4444; }',
      '.rs_flat { opacity: .5; }',
      '.rs_spark { display: block; margin-top: 2px; }',
      '.rs_note { font-size: 11px; opacity: .5; line-height: 1.5; }',
      '.rs_empty { border: 1px dashed rgba(127,127,127,.35); border-radius: 10px; padding: 18px 16px; font-size: 13px; display: flex; flex-direction: column; gap: 10px; }',
      '.rs_empty strong { font-size: 14px; }',
      '.rs_empty small { display: block; opacity: .65; line-height: 1.6; }',
      '.rs_empty_reason { opacity: .8; line-height: 1.6; }',
      '.rs_candidates { display: flex; flex-direction: column; gap: 6px; }',
      '.rs_details summary { cursor: pointer; opacity: .6; font-size: 11px; letter-spacing: .02em; text-transform: uppercase; }',
      '.rs_details { margin-top: 4px; }',
      '.rs_candidate { display: flex; align-items: center; gap: 10px; border: 1px solid rgba(127,127,127,.22); border-radius: 8px; padding: 7px 10px; }',
      '.rs_candidate_main { flex: 1; min-width: 0; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.rs_candidate_name { font-weight: 600; }',
      '.rs_form { border: 1px solid rgba(127,127,127,.25); border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }',
      '.rs_form_row { display: flex; gap: 8px; flex-wrap: wrap; }',
      '.rs_input { font: inherit; font-size: 12px; padding: 5px 9px; border-radius: 6px; border: 1px solid rgba(127,127,127,.35); background: transparent; color: inherit; min-width: 200px; flex: 1; }',
      '.rs_err { padding: 9px 12px; border-radius: 8px; background: rgba(239,68,68,.12); color: #ef4444; font-size: 12px; }',
      '.rs_sources { display: flex; flex-direction: column; gap: 3px; border: 1px solid rgba(127,127,127,.2); border-radius: 8px; padding: 8px 12px; }',
      '.rs_source { display: flex; gap: 10px; font-size: 11.5px; align-items: baseline; }',
      '.rs_source_name { min-width: 62px; font-weight: 600; opacity: .8; }',
      '.rs_source_ok { color: #22c55e; }',
      '.rs_source_bad { color: #ef4444; }',
      '.rs_source_pending { opacity: .5; }',
      '.rs_source_msg { opacity: .85; line-height: 1.5; }',
    ].join('\n')

    function makeT(ctx) {
      return function t(key, fallback) {
        let id = 'en'
        try {
          // LocaleSnapshot has `active` (not `id`); the old `.id` read was always
          // undefined, which pinned every panel to English.
          const snap = typeof ctx.locale.getLocale === 'function' ? ctx.locale.getLocale() : ctx.locale.getSnapshot()
          id = String((snap && (snap.active || snap.id || snap.locale)) || id)
        } catch {}
        const dict = String(id).toLowerCase().startsWith('zh') ? ZH : EN
        return dict[key] || fallback || key
      }
    }

    function makeApi(ctx) {
      function call(method, args) {
        return ctx.connection.rpc.call('/api', 'repoStats/' + method, { args: args || {} }).then(
          function (response) {
            if (response && response.ok) return response.value
            const error = new Error(response && response.error ? response.error.message : 'repo stats call failed')
            error.code = response && response.error ? response.error.code : 'REMOTE_FAILED'
            throw error
          },
          function (failure) {
            const text = String((failure && failure.message) || failure || '')
            if (/404/.test(text)) {
              const error = new Error(text)
              error.code = 'HOST_NOT_LOADED'
              throw error
            }
            throw failure
          },
        )
      }
      return {
        snapshot: function () {
          return call('snapshot', {})
        },
        refresh: function () {
          return call('refresh', {})
        },
        track: function (input) {
          return call('track', input || {})
        },
        untrack: function (input) {
          return call('untrack', input || {})
        },
      }
    }

    function formatCount(value) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '—'
      const abs = Math.abs(n)
      if (abs < 1000) return String(Math.round(n))
      if (abs < 1e6) return (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + 'k'
      if (abs < 1e9) return (n / 1e6).toFixed(1) + 'M'
      return (n / 1e9).toFixed(1) + 'B'
    }

    function seriesStats(points) {
      const rows = Array.isArray(points) ? points.filter(function (p) { return p && Number.isFinite(Number(p.v)) }) : []
      if (rows.length === 0) return { count: 0, last: null, deltaPct: null }
      const first = Number(rows[0].v)
      const last = Number(rows[rows.length - 1].v)
      const deltaPct = first === 0 ? (last === 0 ? 0 : null) : Number((((last - first) / first) * 100).toFixed(1))
      return { count: rows.length, last, deltaPct }
    }

    function Spark(props) {
      const values = (Array.isArray(props.points) ? props.points : []).map(function (p) { return Number(p.v) })
      if (values.length < 2) return null
      const width = 128
      const height = 26
      const min = Math.min.apply(null, values)
      const max = Math.max.apply(null, values)
      const span = max - min
      const step = width / (values.length - 1)
      const poly = values
        .map(function (value, index) {
          const ratio = span === 0 ? 0.5 : (value - min) / span
          return (index * step).toFixed(1) + ',' + (height - ratio * height).toFixed(1)
        })
        .join(' ')
      return h(
        'svg',
        { className: 'rs_spark', width: width, height: height, viewBox: '0 0 ' + width + ' ' + height, 'aria-hidden': 'true' },
        h('polyline', { points: poly, fill: 'none', stroke: '#38bdf8', strokeWidth: 1.3, strokeLinejoin: 'round' }),
      )
    }

    function Metric(props) {
      const t = props.t
      const stats = seriesStats(props.points)
      if (stats.last === null) {
        return h('div', { className: 'rs_metric' }, h('div', { className: 'rs_label' }, props.label), h('div', { className: 'rs_value' }, t('noData')))
      }
      const delta = stats.deltaPct
      const deltaClass = delta === null ? 'rs_flat' : delta > 0 ? 'rs_up' : delta < 0 ? 'rs_down' : 'rs_flat'
      const deltaText = delta === null ? '' : (delta > 0 ? '+' : '') + delta + '%'
      return h(
        'div',
        { className: 'rs_metric' },
        h('div', { className: 'rs_label' }, props.label),
        h(
          'div',
          { className: 'rs_value' },
          formatCount(stats.last),
          deltaText ? h('span', { className: 'rs_delta ' + deltaClass, style: { marginLeft: '6px' } }, deltaText) : null,
        ),
        h(Spark, { points: props.points }),
        props.note ? h('div', { className: 'rs_note' }, props.note) : null,
      )
    }

    function Card(props) {
      const t = props.t
      const row = props.row
      const title = row.npm || row.github || '—'
      return h(
        'div',
        { className: 'rs_card' },
        h(
          'div',
          { className: 'rs_card_head' },
          h(
            'div',
            { className: 'rs_card_titles' },
            h('h3', { title: title }, title),
            row.github && row.npm ? h('div', { className: 'rs_slug' }, row.github) : null,
          ),
          row.manual ? h('span', { className: 'rs_badge' }, t('manualBadge')) : null,
          row.auto && !row.manual ? h('span', { className: 'rs_badge' }, t('autoBadge')) : null,
          row.manual
            ? h(
                'button',
                {
                  className: 'rs_btn',
                  type: 'button',
                  disabled: props.busy,
                  onClick: function () { props.onUntrack(row) },
                },
                props.busy ? t('untracking') : t('untrack'),
              )
            : null,
        ),
        h(
          'div',
          { className: 'rs_metrics' },
          row.npm ? h(Metric, { t: t, label: t('weekly'), points: row.npmWeek }) : null,
          row.npm ? h(Metric, { t: t, label: t('monthly'), points: row.npmMonth }) : null,
          row.github ? h(Metric, { t: t, label: t('stars'), points: row.stars }) : null,
          row.github ? h(Metric, { t: t, label: t('forks'), points: row.forks }) : null,
          row.github ? h(Metric, { t: t, label: t('views'), points: row.views }) : null,
          row.github ? h(Metric, { t: t, label: t('uniques'), points: row.uniques }) : null,
        ),
        row.github && row.views.length === 0 ? h('div', { className: 'rs_note' }, t('trafficNeedsGh')) : null,
      )
    }

    function AddForm(props) {
      const t = props.t
      const [npm, setNpm] = React.useState('')
      const [github, setGithub] = React.useState('')
      const submit = function (event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        const input = {}
        if (npm.trim()) input.npm = npm.trim()
        if (github.trim()) input.github = github.trim()
        if (!input.npm && !input.github) return
        props.onSubmit(input).then(function (ok) {
          if (ok) {
            setNpm('')
            setGithub('')
          }
        })
      }
      return h(
        'form',
        { className: 'rs_form', onSubmit: submit },
        h('div', { className: 'rs_label' }, t('addTitle')),
        h(
          'div',
          { className: 'rs_form_row' },
          h('input', {
            className: 'rs_input',
            value: npm,
            placeholder: t('npmPlaceholder'),
            onChange: function (event) { setNpm(event.target.value) },
          }),
          h('input', {
            className: 'rs_input',
            value: github,
            placeholder: t('ghPlaceholder'),
            onChange: function (event) { setGithub(event.target.value) },
          }),
          h(
            'button',
            { className: 'rs_btn rs_btn_primary', type: 'submit', disabled: props.busy },
            props.busy ? t('adding') : t('add'),
          ),
        ),
        props.error ? h('div', { className: 'rs_note' }, t('addError') + ' ' + props.error) : null,
      )
    }

    function Candidates(props) {
      const t = props.t
      if (!props.candidates.length) return null
      return h(
        'div',
        { className: 'rs_candidates' },
        props.title ? h('div', { className: 'rs_label' }, props.title) : null,
        props.candidates.map(function (candidate) {
          const key = candidate.npm || candidate.github || candidate.name
          const input = {}
          if (candidate.npm) input.npm = candidate.npm
          if (candidate.github) input.github = candidate.github
          return h(
            'div',
            { className: 'rs_candidate', key: key },
            h(
              'div',
              { className: 'rs_candidate_main', title: candidate.dir || '' },
              h('span', { className: 'rs_candidate_name' }, candidate.name || key),
              candidate.version ? h('span', { className: 'rs_slug' }, ' v' + candidate.version) : null,
              candidate.repository ? h('span', { className: 'rs_slug' }, ' · ' + candidate.repository) : null,
            ),
            h(
              'button',
              {
                className: 'rs_btn rs_btn_primary',
                type: 'button',
                disabled: props.pending === key,
                onClick: function () { props.onTrack(input, key) },
              },
              props.pending === key ? t('tracking') : t(props.actionLabel || 'track'),
            ),
          )
        }),
      )
    }

    function reasonText(t, reason) {
      if (!reason) return ''
      const key = 'reason_' + String(reason.code || 'unknown')
      let text = t(key, '')
      if (!text || text === key) text = t('reason_unknown')
      if (reason.code === 'detectFailed' && reason.message) text = text + ' ' + reason.message
      return text
    }

    /**
     * One localized, actionable line per data source. Traffic failures from `gh`
     * are split into missing CLI / not logged in / no push access, each with the
     * command the user should run next.
     */
    function describeSourceError(t, source, info) {
      const kind = info && info.kind
      const message = info && info.message ? String(info.message) : ''
      if (source === 'traffic') {
        if (kind === 'gh-not-installed') return t('trafficGhMissing')
        if (kind === 'gh-not-authenticated') return t('trafficGhLogin')
        if (kind === 'gh-forbidden') return t('trafficGhForbidden')
        if (kind === 'gh-proxy' || kind === 'network') return t('trafficProxy')
        if (kind === 'timeout') return t('sourceTimeout')
        if (kind === 'gh-unknown' || kind === 'gh-bad-response') return t('trafficUnknown') + (message ? ' · ' + message : '')
      }
      if (kind === 'timeout') return t('sourceTimeout')
      if (kind === 'network') return t('sourceNetwork') + (message ? ' · ' + message : '')
      if (kind === 'auth') return t('sourceAuth') + (message ? ' · ' + message : '')
      if (kind === 'forbidden') return t('sourceForbidden') + (message ? ' · ' + message : '')
      if (kind === 'not-found') {
        const label = source === 'npm' ? t('sourceNpmNotFound') : t('sourceRepoNotFound')
        return label + (message ? ' · ' + message : '')
      }
      const fallback = message || t('sourceHttp')
      return fallback
    }

    function SourceStatus(props) {
      const t = props.t
      const sources = props.sources
      if (!sources.length) return null
      return h(
        'div',
        { className: 'rs_sources' },
        sources.map(function (source) {
          return h(
            'div',
            { className: 'rs_source', key: source.key },
            h('span', { className: 'rs_source_name' }, source.label),
            h('span', { className: 'rs_source_msg ' + source.className }, source.text),
          )
        }),
      )
    }

    function Panel(props) {
      const api = props.api
      const t = props.t
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [paused, setPaused] = React.useState(false)
      const [addOpen, setAddOpen] = React.useState(false)
      const [formBusy, setFormBusy] = React.useState(false)
      const [formError, setFormError] = React.useState(null)
      const [pending, setPending] = React.useState(null)

      const load = React.useCallback(function () {
        return api
          .snapshot()
          .then(function (value) {
            setData(value)
            setError(null)
            return value
          })
          .catch(function (failure) {
            setError({ code: failure && failure.code, message: (failure && failure.message) || String(failure) })
            return null
          })
      }, [api])

      React.useEffect(
        function () {
          if (paused) return undefined
          let alive = true
          let timer = null
          const tick = function () {
            if (!alive) return
            load().then(function () {
              if (alive) timer = setTimeout(tick, 5000)
            })
          }
          tick()
          return function () {
            alive = false
            if (timer) clearTimeout(timer)
          }
        },
        [paused, load],
      )

      const doRefresh = function () {
        setBusy(true)
        api
          .refresh()
          .then(function () {
            return load()
          })
          .catch(function (failure) {
            setError({ code: failure && failure.code, message: (failure && failure.message) || String(failure) })
          })
          .then(function () {
            setBusy(false)
          })
      }

      const track = function (input, key) {
        setPending(key)
        return api
          .track(input)
          .then(function () {
            return load()
          })
          .then(function () {
            setPending(null)
            setFormError(null)
            return true
          })
          .catch(function (failure) {
            setPending(null)
            setFormError((failure && failure.message) || String(failure))
            return false
          })
      }

      const untrack = function (row) {
        const key = 'untrack:' + (row.npm || row.github)
        setPending(key)
        api
          .untrack({ npm: row.npm, github: row.github })
          .then(function () {
            return load()
          })
          .then(function () {
            setPending(null)
            setError(null)
          })
          .catch(function (failure) {
            setPending(null)
            setError({ code: failure && failure.code, message: t('removeError') + ' ' + ((failure && failure.message) || String(failure)) })
          })
      }

      const doSubmit = function (input) {
        setFormBusy(true)
        return track(input, 'form').then(function (ok) {
          setFormBusy(false)
          return ok
        })
      }

      const packages = (data && data.packages) || []
      const candidates = (data && data.candidates) || []
      const errors = (data && data.errors) || {}
      const errorDetails = (data && data.errorDetails) || {}
      const emptyReason = data && data.emptyReason
      const fetched = Boolean(data && data.lastRefreshAt)

      // Each source gets its own status line: one failing source never hides the
      // others or replaces them with a single generic "fetch failed".
      const sourceStatus = [
        { key: 'npm', label: t('errorNpm') },
        { key: 'github', label: t('errorGh') },
        { key: 'traffic', label: t('errorTraffic') },
      ].map(function (source) {
        const detail = errorDetails[source.key]
        const failure = errors[source.key]
        if (failure) {
          return {
            key: source.key,
            label: source.label,
            className: 'rs_source_bad',
            text: describeSourceError(t, source.key, detail || { message: failure }),
          }
        }
        return {
          key: source.key,
          label: source.label,
          className: fetched ? 'rs_source_ok' : 'rs_source_pending',
          text: fetched ? t('sourceOk') : t('sourcePending'),
        }
      })

      // The empty state always shows the add form: "nothing here" must come with
      // an action, never a blank pane.
      const addForm = addOpen || packages.length === 0
        ? h(AddForm, { t: t, busy: formBusy, error: formError, onSubmit: doSubmit })
        : null

      return h(
        'div',
        { className: 'rs_view' },
        h('div', { className: 'rs_head' }, h('h2', null, t('title')), h('p', null, t('subtitle'))),
        h(
          'div',
          { className: 'rs_bar' },
          h('button', { className: 'rs_btn', type: 'button', disabled: busy, onClick: doRefresh }, busy ? t('refreshing') : t('refresh')),
          h('button', { className: 'rs_btn', type: 'button', onClick: function () { setPaused(function (value) { return !value }) } }, paused ? t('paused') : t('live')),
          h('button', { className: 'rs_btn', type: 'button', onClick: function () { setAddOpen(function (value) { return !value }) } }, t('addToggle')),
          h(
            'span',
            { className: 'rs_meta' },
            data && data.lastRefreshAt ? t('updated') + ' ' + new Date(data.lastRefreshAt).toLocaleTimeString() : t('never'),
            data && data.refreshMinutes ? ' · ' + data.refreshMinutes + ' min' : '',
          ),
        ),
        error
          ? h('div', { className: 'rs_err' }, error.code === 'HOST_NOT_LOADED' ? t('hostPending') : t('error') + ': ' + error.message)
          : null,
        data ? h(SourceStatus, { t: t, sources: sourceStatus }) : null,
        addForm,
        packages.length === 0
          ? h(
              'div',
              { className: 'rs_empty' },
              h('strong', null, t('emptyTitle')),
              h('div', { className: 'rs_empty_reason' }, reasonText(t, emptyReason || (error ? null : { code: 'unknown' }))),
              h(Candidates, {
                t: t,
                candidates: candidates,
                pending: pending,
                title: t('candidatesTitle'),
                onTrack: track,
              }),
              h('small', null, t('emptyHint')),
            )
          : h(
              'div',
              null,
              h(
                'div',
                { className: 'rs_grid' },
                packages.map(function (row) {
                  const key = (row.npm || '') + '|' + (row.github || '')
                  return h(Card, {
                    key: key,
                    t: t,
                    row: row,
                    busy: pending === 'untrack:' + (row.npm || row.github),
                    onUntrack: untrack,
                  })
                }),
              ),
              candidates.length > 0
                ? h(
                    'details',
                    { className: 'rs_details' },
                    h('summary', { className: 'rs_label' }, t('pinTitle') + ' (' + candidates.length + ')'),
                    h(Candidates, { t: t, candidates: candidates, pending: pending, title: '', actionLabel: 'pin', onTrack: track }),
                  )
                : null,
            ),
      )
    }

    return {
      inject: ['slots', 'connection', 'locale'],
      apply(ctx) {
        const style = document.createElement('style')
        style.dataset.plugin = 'dsh-repo-stats'
        style.textContent = CSS
        document.head.appendChild(style)
        ctx.effect(function () {
          return function () {
            style.remove()
          }
        })

        const t = makeT(ctx)
        const api = makeApi(ctx)

        ctx.slots.inject('conversation.view', function () {
          return ctx.slots.register(
            {
              name: 'conversation.view',
              id: 'repo-stats',
              order: 70,
              label: function () {
                return t('label', 'Stats')
              },
              inject: function () {
                return { api: api, t: t }
              },
            },
            Panel,
          )
        })
      },
    }
  },
})
