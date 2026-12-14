// dsh-repo-stats — npm downloads, GitHub stars and traffic for your own
// packages, with a locally stored trend.
//
// The panel is mounted by package.json `dsh.client`; this Host half owns the
// collector and the `repoStats` RPC namespace. Registration is lazy so a profile
// without the typert protocol still loads the plugin, it just has no view.
export const name = 'dsh-repo-stats'
export const inject = []

export function apply(ctx, config = {}) {
  if (typeof ctx.plugin !== 'function') {
    console.error('[dsh-repo-stats] ctx.plugin is unavailable; the view is disabled')
    return
  }

  import('./lib/remote.mjs')
    .then(async (module) => {
      // `await`: an activation failure (e.g. an incompatible typert protocol)
      // must reject here instead of silently leaving the RPC service absent.
      await ctx.plugin(module.RepoStatsRemoteService, {
        packages: config.packages,
        detect: config.detect,
        refreshMinutes: config.refreshMinutes,
        // Optional override: without it the Host resolves the profile from its
        // launch arguments (DSH_PROFILE_DIR is not present in the Host process).
        profileDir: config.profileDir,
      })
    })
    .catch((error) => {
      console.error('[dsh-repo-stats] remote service failed to register:', error)
    })
}
