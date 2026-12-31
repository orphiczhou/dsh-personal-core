/**
 * DSH 工作区主目录解析（DSH 0.4.0-alpha.1 起 Workspace.path 移除）。
 *
 * 0.4.0-rc.1 的 Workspace 记录只有 defaultEnvironmentId；主目录在其默认环境上，
 * 经 ctx.workspaceRegistry.environments.mainDirectory(id) 读取。旧形状（path/cwd）
 * 仅作兼容兜底（单测/旧宿主）。
 */
export function workspacePathOf(registry, workspace) {
  if (!workspace || typeof workspace !== 'object') return ''
  const environments = registry?.environments
  const envId = workspace.defaultEnvironmentId
  if (typeof environments?.mainDirectory === 'function' && typeof envId === 'string' && envId !== '') {
    try {
      const directory = environments.mainDirectory(envId)
      if (typeof directory === 'string' && directory !== '') return directory
    } catch {
      // 环境记录缺失/宿主不可用时回退旧形状；取不到路径的调用方按空路径处理。
    }
  }
  if (typeof workspace.path === 'string' && workspace.path !== '') return workspace.path
  if (typeof workspace.cwd === 'string' && workspace.cwd !== '') return workspace.cwd
  return ''
}
