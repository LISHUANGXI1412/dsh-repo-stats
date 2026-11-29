// dsh-repo-stats — Web client half.
// Lives in the conversation View tab row. Data: repoStats/snapshot and
// repoStats/refresh. The host decides when to refetch upstream; this panel only
// renders whatever history exists.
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
      empty: 'Nothing detected yet.',
      emptyHint: 'Add rows under config.packages (npm package name and/or owner/repo), or publish a dsh-* plugin in this profile so it is detected automatically.',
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
      empty: '还没有可统计的对象。',
      emptyHint: '在 config.packages 里加行（npm 包名 和/或 owner/repo），或者本 profile 里已发布的 dsh-* 插件会被自动发现。',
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
      '.rs_meta { font-size: 12px; opacity: .6; }',
      '.rs_grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }',
      '.rs_card { border: 1px solid rgba(127,127,127,.25); border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }',
      '.rs_card h3 { margin: 0; font-size: 13.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.rs_slug { font-size: 11px; opacity: .5; margin-top: 2px; }',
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
      '.rs_empty { padding: 22px 4px; font-size: 13px; opacity: .75; }',
      '.rs_empty small { display: block; margin-top: 6px; opacity: .8; line-height: 1.6; }',
      '.rs_err { padding: 9px 12px; border-radius: 8px; background: rgba(239,68,68,.12); color: #ef4444; font-size: 12px; }',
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
      function call(method) {
        return ctx.connection.rpc.call('/api', 'repoStats/' + method, { args: {} }).then(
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
          return call('snapshot')
        },
        refresh: function () {
          return call('refresh')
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
        h('div', null, h('h3', { title: title }, title), row.github && row.npm ? h('div', { className: 'rs_slug' }, row.github) : null),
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

    function Panel(props) {
      const api = props.api
      const t = props.t
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [paused, setPaused] = React.useState(false)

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

      const packages = (data && data.packages) || []
      const errors = (data && data.errors) || {}
      const errorRows = Object.keys(errors).map(function (key) {
        return key + ': ' + errors[key]
      })

      return h(
        'div',
        { className: 'rs_view' },
        h('div', { className: 'rs_head' }, h('h2', null, t('title')), h('p', null, t('subtitle'))),
        h(
          'div',
          { className: 'rs_bar' },
          h('button', { className: 'rs_btn', type: 'button', disabled: busy, onClick: doRefresh }, busy ? t('refreshing') : t('refresh')),
          h('button', { className: 'rs_btn', type: 'button', onClick: function () { setPaused(function (value) { return !value }) } }, paused ? t('paused') : t('live')),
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
        errorRows.length ? h('div', { className: 'rs_err' }, errorRows.join(' · ')) : null,
        packages.length === 0
          ? h('div', { className: 'rs_empty' }, error ? null : t('empty'), h('small', null, t('emptyHint')))
          : h('div', { className: 'rs_grid' }, packages.map(function (row) {
              return h(Card, { key: (row.npm || '') + '|' + (row.github || ''), t: t, row: row })
            })),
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
