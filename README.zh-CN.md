# dsh-repo-stats

在 DeepSeek Harness 的 Web UI 里看自己包的 **npm 周下载量、GitHub star 与仓库流量**，并在本地留存时间序列。

单个数字只是快照，真正有用的问题是「在涨吗」。这个插件按日程采样每个指标，把样本存进本地 JSONL 历史，再给每个指标画一条迷你曲线。所以「本周 1.2k 下载」旁边还能看到它比上个月是涨是跌。

## 数据源，以及各自能给什么、给不了什么

| 指标 | 来源 | 注意 |
|---|---|---|
| npm 下载（7 天 / 30 天） | `api.npmjs.org/downloads/point` | 公开免鉴权。只有固定窗口，**没有逐日序列**，所以趋势靠反复采样累积。 |
| GitHub star / fork | `gh api repos/{owner}/{repo}` | 借用本机已有的 `gh` 登录。没有 gh 时退回公开 API（每小时 60 次）。 |
| GitHub 流量（访问量、独立访客、克隆） | `gh api repos/{owner}/{repo}/traffic/*` | 需要**写权限**，且只给**最近 14 天滚动窗口**。GitHub 不保留更早数据，这部分永远补不回来。 |

配置里不存任何 GitHub token。宿主有 `gh` 就用 `gh`；没有时流量那两格直接显示「需要 gh 登录」，不会假装有数据。

## 自动发现

`detect: true`（默认）时，宿主会扫描它启动时带的 profile 目录（`host.js <app.asar> <profileDir> <resources>`；`DSH_PROFILE_DIR` 只注入子 shell，不能作为依据）。它会读取 profile `package.json` 的依赖（不限于 `dsh-*` 前缀），把 `link:` / `file:` / `workspace:` 形式的依赖解析到真实目录，再读那个目录自己的 `package.json` 拿到真正的 `name`、`version` 和 `repository.url`；同时扫描 `node_modules` 与 `dsh.profile.bundles`。看起来像你自己项目的包（`dsh-*` 名字、`dsh` 字段、`dsh-plugin` 关键字，或显式 link 进来的目录）会自动成为统计对象。如果连 profile 都定位不到，会兜底扫描 `~/.dsh/profiles` 下所有现有 profile。

## 手动添加统计对象

打开面板，点「添加对象」：填 npm 包名（`dsh-repo-stats`、`@scope/pkg`）或 GitHub 仓库（`owner/name`、完整 URL、`gh:owner/name`）。也可以用 RPC 管理：

```js
ctx.connection.rpc.call('/api', 'repoStats/track', { args: { npm: 'dsh-repo-stats', github: 'LISHUANGXI1412/dsh-repo-stats' } })
ctx.connection.rpc.call('/api', 'repoStats/untrack', { args: { npm: 'dsh-repo-stats' } })
```

手动条目会持久化到 `~/.dsh/repo-stats/tracked.json`；同一个包同时被手动和自动发现时，以手动项为准。面板没有任何数据显示时一定会说明原因（找不到 profile / 自动探测已关闭 / 自动探测失败 / 没有候选项 / 还没有加入统计），并给出添加表单和已探测到插件的「加入统计」按钮——不会静默空白。即使 `detect: false`，空状态也会做一次只读扫描并列出本地插件，可以一键加入，但不会自动计入统计。

显式配置优先，并会关闭自动探测：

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
        # profileDir: /path/to/profile   # 仅在启动参数发现失败时需要
```

| 字段 | 默认 | 含义 |
|---|---|---|
| `detect` | `true` | `packages` 为空时自动发现已安装/已链接的插件 |
| `packages` | `[]` | `{ npm?, github? }` 行；`github` 可写 `owner/name` 或完整 URL |
| `refreshMinutes` | `30` | 距上次抓取至少多久才重新请求上游 |
| `profileDir` | 自动 | 显式指定要扫描的 profile，覆盖启动参数发现 |

## 网络与代理

宿主进程会从桌面 shell 继承 `HTTP_PROXY` / `HTTPS_PROXY`。本机常把它们指向本地代理内核，而内核空闲一段时间会被回收，于是走代理的请求会报：

```
proxyconnect tcp: dial tcp 127.0.0.1:7897: connectex: No connection could be made because the target machine actively refused it
```

直连其实是通的，所以本插件不走环境代理：

- **HTTP 请求**（npm、匿名 GitHub）：`fetchJson` 用 `node:https` + `agent: false` 直连，完全不读代理变量。失败会区分 `timeout`（超时）、`network`（网络不可达）、`HTTP 401`（鉴权）、`HTTP 403`（无权限）、`HTTP 404`（npm 包或 GitHub 仓库不存在），面板据此显示具体原因。
- **`gh` 调用**（已登录时的 GitHub star、以及流量）：子进程环境里会删掉 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`（大小写都删），并设置 `NO_PROXY=api.github.com,github.com`（保留已有条目）。如果仍报 `proxyconnect` / `ECONNREFUSED`，会在同样的无代理环境里重试一次。
- **流量数据还需要权限**：views/clones 来自 `gh api repos/{owner}/{repo}/traffic/*`，要求 GitHub CLI 已安装、已登录，且对该仓库有 push 权限。面板会区分三种情况：
  - 没装 `gh` → 装上后运行 `gh auth login`；
  - `gh` 未登录 → 运行 `gh auth login`，再用 `gh auth status` 检查；
  - 无 push 权限（HTTP 403）→ `gh auth status` 确认并换成有写权限的账号。

一个数据源失败不会影响其它源：面板分别显示 npm / GitHub / 流量 三行状态；流量不可用时 star 仍然展示（反之亦然）。如果你的网络确实必须经过代理才能访问 GitHub，本插件会按设计绕过代理——它默认直连可用。

## 存储

- `~/.dsh/repo-stats/history.jsonl` —— 只追加的采样，每行一个 JSON。
- `~/.dsh/repo-stats/tracked.json` —— 手动统计对象，原子重写。
- 解析时跳过损坏行，所以写到一半崩溃不会毁掉已有历史。
- 除上面那几个上游请求外，没有任何数据离开本机。

## 行为说明

- 面板每 5 秒轮询一次，但宿主只有数据超过 `refreshMinutes` 才真的去抓；轮询很便宜。
- 同一时刻绝不会跑两个 refresh。
- 某个数据源失败只会在自己那行报错，不会连累其他指标。

## 安装

```
dsh plugin add dsh-repo-stats
```

**首次安装后需要重启一次 DSH。** 面板刷新页面即可更新，但它背后的 RPC 服务在进程启动时注册。

从本地目录安装时，先在包目录里装依赖（宿主按包的真实路径解析）：

```bash
cd dsh-repo-stats && npm install
```

## 许可

MIT
