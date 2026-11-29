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

`detect: true`（默认）且 `packages` 为空时，宿主扫描当前 profile 的 `package.json` 依赖，挑出 `dsh-*` 包，读它们各自的 `repository` URL。也就是说：在这个 profile 里发布的 dsh 插件会自动出现，零配置。

显式配置永远优先：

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

| 字段 | 默认 | 含义 |
|---|---|---|
| `detect` | `true` | `packages` 为空时自动发现已安装的 `dsh-*` 包 |
| `packages` | `[]` | `{ npm?, github? }` 行；`github` 可写 `owner/name` 或完整 URL |
| `refreshMinutes` | `30` | 距上次抓取至少多久才重新请求上游 |

## 存储

- `~/.dsh/repo-stats/history.jsonl` —— 只追加的采样，每行一个 JSON。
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
