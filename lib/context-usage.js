/**
 * 浮窗「上下文 xx%」的统一口径（纯函数；orb host 路由与 selfcheck 共用）。
 *
 * 目标：与 DSH Web GUI 主窗口的 ContextMeter（@deepseek-ai/dsh-client-ui-conversation
 * 的 contextOccupancy）逐字段一致。主窗口读 @deepseek-ai/dsh-token-meter 的
 * contextPressure 投影（wire view）：
 *   - pressureTokens  = inputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)
 *                       （提示侧压力：不含 outputTokens / reasoningTokens）
 *   - projectedTokens = max(0, pressureTokens + surfaceTokens - sampledSurfaceTokens)
 *                       （usage 采样之后会话表面又增减的量；主窗口优先取它）
 *   - contextWindow   = 最新 request/context 事件记录的 contextWindow
 *   - percent         = min(100, round(usedTokens / contextWindow * 100))（整数、封顶 100）
 *
 * 历史浮窗口径（docs/47 根因）：usedTokens = inputTokens + cacheWriteTokens，
 * 漏掉 cacheReadTokens（DeepSeek 前缀缓存的主力桶，实测占提示侧 98%+），
 * 且一位小数、不封顶——缓存命中率高的会话里浮窗比主窗口低一两个数量级
 * （实测同一会话 0.1% vs 10%）。
 *
 * 降级路径（投影服务缺席/未注册/读取抛错）：orb host 自扫 assistant/message 的
 * 最后一条 usage，用同一 pressureFrom 口径与同一取整规则折算；与主窗口的
 * 差别只剩「无采样后表面增量」（projectedTokens 不可得）与 contextWindow
 * 的 requestContext/模型信息回退链，见 docs/47。
 */

/**
 * 提示侧压力：input + cacheRead + cacheWrite（镜像 token-meter 的 pressureFrom）。
 * cache 桶缺字段按 0 计；inputTokens 缺失/非法则整体不可用（返回 undefined）。
 * @param {object | undefined} usage 已通过宿主 readUsage 校验的 usage 记录。
 * @returns {number | undefined} 提示侧 token 数；输入不可用时 undefined。
 */
export function pressureUsageTokens(usage) {
  if (usage === null || typeof usage !== 'object') return undefined
  const inputTokens = usage.inputTokens
  if (typeof inputTokens !== 'number' || !Number.isFinite(inputTokens) || inputTokens < 0) return undefined
  const bucket = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
  return inputTokens + bucket(usage.cacheReadTokens) + bucket(usage.cacheWriteTokens)
}

/**
 * 主窗口同款占用率：usedTokens 优先 projectedTokens、回退 pressureTokens；
 * percent 整数取整并封顶 100（镜像 contextOccupancy，逐字段一致）。
 * @param {{pressureTokens?: number, projectedTokens?: number, contextWindow?: number} | undefined} pressure
 *   contextPressure 投影的 wire view（宿主已按 schema 校验；此处再防御一次）。
 * @returns {{percent: number, usedTokens: number, contextWindow: number} | undefined}
 */
export function occupancyFromPressure(pressure) {
  if (pressure === null || typeof pressure !== 'object') return undefined
  const usedTokens = pressure.projectedTokens ?? pressure.pressureTokens
  const contextWindow = pressure.contextWindow
  if (typeof usedTokens !== 'number' || !Number.isFinite(usedTokens) || usedTokens < 0) return undefined
  if (typeof contextWindow !== 'number' || !Number.isFinite(contextWindow) || contextWindow <= 0) return undefined
  return {
    percent: Math.min(100, Math.round(usedTokens / contextWindow * 100)),
    usedTokens,
    contextWindow
  }
}

/**
 * 降级口径：把最后一条 assistant usage 按同一 pressureFrom/取整规则折算。
 * usedTokens 含 cacheReadTokens；percent 整数、封顶 100——与主窗口共享公式。
 * @param {object | undefined} usage 已校验的 usage 记录（可缺 cache 桶）。
 * @param {number | undefined} contextWindow 回退链解析出的模型窗口（须为正数）。
 * @returns {{percent: number, usedTokens: number, contextWindow: number} | undefined}
 */
export function occupancyFromUsage(usage, contextWindow) {
  const usedTokens = pressureUsageTokens(usage)
  if (usedTokens === undefined) return undefined
  if (typeof contextWindow !== 'number' || !Number.isFinite(contextWindow) || contextWindow <= 0) return undefined
  return {
    percent: Math.min(100, Math.round(usedTokens / contextWindow * 100)),
    usedTokens,
    contextWindow
  }
}
