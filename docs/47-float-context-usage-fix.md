# 47 · 浮窗「上下文 xx%」与主窗口口径不一致修复（P7.14.1）

- 日期：2026-12-27
- 版本：`0.9.33-p7.14` → `0.9.33-p7.14.1`（hotfix，模式同 `0.9.32-p7.13.1`）
- 现象：用户 2026-12-27 报障——orb 浮窗顶栏的「上下文 xx%」与会话主窗口（DSH Web GUI）显示的上下文占用数值不一致（浮窗显著偏低）。
- 结论先行：根因是浮窗口径漏算 `cacheReadTokens`（DeepSeek 前缀缓存的主力桶）且取整规则不同；修复后浮窗**直接读宿主 token-meter 的 `contextPressure` 投影 wire view**——与主窗口 ContextMeter 同一数据源、同一公式，逐字段一致。

## 1. 数据通路（修复前后不变）

```
浮窗 shell.js renderCtxUsage（每 5s）
  → preload requestUsage → helper 主进程 orb:usage（dist/helper/lib/main.js fetchSessionUsage）
  → HTTP GET /.dsh-orb/usage?session=<id>（helper token 鉴权，docs/32）
  → orb host 路由 readSessionUsage（dist/host/index.js）
```

浮窗前端（`dist/helper/assets/shell.js` renderCtxUsage）本次**未改**：它只渲染 host 返回的 `percent/usedTokens/contextWindow`，口径在 host 侧统一。

## 2. 口径逐项对比（根因）

主窗口（DSH 0.3.0-rc.4，`@deepseek-ai/dsh-client-ui-conversation` `contextOccupancy` + `@deepseek-ai/dsh-token-meter` `contextPressure` 投影）：

| 项 | 主窗口（ContextMeter） | 浮窗（修复前 readSessionUsage） | 差异 |
|---|---|---|---|
| 分子 usedTokens | `projectedTokens ?? pressureTokens`，其中 `pressureTokens = inputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)`（提示侧，不含 output/reasoning） | `inputTokens + (cacheWriteTokens ?? 0)` | **漏 `cacheReadTokens`**（根因①） |
| 采样后增量 | `projectedTokens = max(0, pressureTokens + surfaceTokens − sampledSurfaceTokens)`（usage 采样后表面增减） | 无 | 根因②（次要） |
| 分母 contextWindow | 最新 `request/context` 事件 | `session.requestContext().contextWindow` → `ctx.llm.resolveModelInfo` 回退 | 来源不同（次要） |
| percent | `min(100, round(used/window*100))`（整数、封顶 100） | `round(used/window*1000)/10`（一位小数、不封顶） | 根因③（显示层） |

### 真实会话证据（非猜测）

实测会话：`C:\Users\sir_c\.dsh\sessions\--D-DSH~52A9~7406--\session-9a7386f5-9a92-4988-8786-e5bf8ad03a0c`（参谋长根会话，2026-12-27，provider opencode / model deepseek-v4.1-flash，`request/context` 记 `contextWindow=1000000`）。最后一条带 usage 的 `assistant/message`（seq 164）：

```json
{"inputTokens":1342,"outputTokens":417,"totalTokens":96479,"cacheReadTokens":94720}
```

按宿主 `contextPressure` 投影同公式离线重放该日志（surface fold + estimate 启发式与 `dsh-token-meter` 同源）得 wire view：

```json
{"contextWindow":1000000,"pressureTokens":96062,"projectedTokens":96350}
```

| 口径 | usedTokens | percent |
|---|---|---|
| 主窗口（Web GUI 实际显示） | 96350（projected） | **10%** |
| 浮窗（修复前） | 1342 | **0.1%** |

`cacheReadTokens`（94720）占提示侧 98.6%——缓存命中率越高的会话，浮窗偏差越大（约 72 倍）；无缓存的短会话两边才碰巧接近。

## 3. 改动内容

### 3.1 新增 `lib/context-usage.js`（纯函数，host 与 selfcheck 共用）

- `pressureUsageTokens(usage)`：镜像 token-meter `pressureFrom`——`input + cacheRead + cacheWrite`，cache 桶缺字段按 0 计，`inputTokens` 不可用则整体 `undefined`。
- `occupancyFromPressure(pressure)`：镜像主窗口 `contextOccupancy`——`usedTokens = projectedTokens ?? pressureTokens`，`percent = min(100, round(used/window*100))`。
- `occupancyFromUsage(usage, contextWindow)`：降级口径——同一公式作用于最后一条 assistant usage。

### 3.2 `dist/host/index.js`（`readSessionUsage` 及路由，`bundle-v2/dist/host/index.js` 字节级同步）

- 新增 import：`import { occupancyFromPressure, occupancyFromUsage } from "../../lib/context-usage.js";`
- `readSessionUsage` 重写为两级：
  1. **`pressureOccupancy(ctx, session)`（首选）**：`ctx.get("sessionProjections")` → `getProjections(session, ["contextPressure"])` → `values.contextPressure` → `occupancyFromPressure`。这就是主窗口订阅的同一 wire view（同一注册、同一 fold、同一 schema 校验），值天然一致。服务缺席/键未注册/读取抛错（含旧宿主）时返回 `undefined`。
  2. **`transcriptOccupancy(ctx, session, context)`（降级）**：保留原 transcript 扫描（`snapshotEvents()` 取最后一条 `assistant/message` usage），但分子改用 `pressureUsageTokens`（含 cacheRead）、`percent` 改整数封顶 100；`contextWindow` 回退链（`requestContext()` → `ctx.llm.resolveModelInfo`）原样保留。降级口径与主窗口仅剩两处可接受偏差：无采样后表面增量（projectedTokens 不可得）、分母可能来自模型信息而非 `request/context`。
- 响应字段 `ok/sessionId/model?/usedTokens?/contextWindow?/percent?/at` 形状不变，仅数值口径更新；浮窗 title（`usedTokens / contextWindow`）自动跟随。
- `sessionProjections` 用 `ctx.get()` 可选查找（同文件既有 `ctx.get("pluginManager")` 先例），不新增 inject 依赖，不改变插件加载契约。

### 3.3 版本与构建脚本

- `package.json` / `bundle-v2/package.json`：版本 → `0.9.33-p7.14.1`；`check` 脚本加 `node --check lib/context-usage.js`。
- `bundle-v2/lib/context-usage.js`：与 `lib/` 同步（`verify-parity` 要求 dist 树 diff 为空；lib 树按仓库惯例镜像）。

### 3.4 测试 `selfcheck/context-usage.test.mjs`（4 条）

1. `pressureUsageTokens`：cacheRead 计入、output/total/reasoning 不计入；cache 桶缺字段降级为 0；input 缺失/非法 → `undefined`。
2. `occupancyFromPressure`：projectedTokens 优先；整数取整（9.48%→9、9.6%→10）；封顶 100；空会话（无 pressureTokens）→ `undefined`。含实测数字回归（96350/1000000 → 10%）。
3. `occupancyFromUsage`：真实 usage 下旧口径 0.1% vs 新口径 10%；usage 缺字段降级；contextWindow 回退（131072 → 73%）。
4. host 布线断言：dist/host 含投影读取与 import；旧公式（`inputTokens + (cacheWriteTokens ?? 0)`、`Math.round(... * 1e3) / 10`）已移除；`bundle-v2` 镜像字节一致。

## 4. 验证结果（本机实测，2026-12-27）

```
npm.cmd run check                 → exit 0（含 lib/context-usage.js 与 dist/host/index.js）
node --test selfcheck/*.test.mjs  → 334 pass / 0 fail（工作树原有 330 + 新增 context-usage 4）
node devtools/verify-parity.mjs   → diff:[]、versions 0.9.33-p7.14.1 一致、hooks []、baks []
git diff --check                  → 无输出（无空白错误；dist/ 在 .gitignore，git 面只覆盖跟踪文件）
```

静态/自检不等于真机验证：真机需按 §5 生效后目视比对浮窗与主窗口读数（同一会话应一致；5s 轮询与主窗口实时推送之间存在秒级时差属预期）。

## 5. 生效条件

- 插件经 junction `C:\Users\sir_c\.dsh\profiles\desktop\node_modules\@local\dsh-personal-core → D:\Codes\dsh-personal-core` 直连本仓库，**无需重装**。
- `dist/host/index.js` 在插件激活时加载：需**重启 DSH**（或重载 desktop profile / 插件 HMR 重载）后生效；浮窗 helper 进程由 host 拉起，随 host 重启一起更新。helper 前端本次未改，无需单独处理。
- 首选路径依赖宿主 `sessionProjections` 服务与 token-meter 注册的 `contextPressure` 投影（DSH 0.3.0-rc.x 的 dsh-base bundle 自带，`- id: token-meter`）；缺席时自动走降级路径，功能不中断。

## 6. 回滚方式

注意：`**/dist/` 在 `.gitignore`（dist/bundle-v2/dist 是运行面产物，git 只跟踪 `lib/`、`selfcheck/`、`docs/` 等），**dist 文件不能 `git checkout` 回滚**；verify-parity 也会拒绝 dist 内的 `.bak` 文件，所以不留备份文件，回滚按下面任一方式：

1. 行为级（最小改动）：把 `dist/host/index.js`（及 `bundle-v2/dist/host/index.js` 同步）中 `pressureOccupancy` 函数体首行改为 `return void 0;`——路由退回降级路径（仍是修复后口径，含 cacheRead）。
2. 完全回滚（恢复旧口径）：把 `readSessionUsage` 恢复为下述原实现，删除 `pressureOccupancy`/`transcriptOccupancy` 与顶部 `../../lib/context-usage.js` import，同步镜像到 `bundle-v2/dist/host/index.js`：

```js
/** Context-window usage of one live session: last assistant usage over the model window. */
async function readSessionUsage(ctx, rawSessionId) {
	const sessionId = typeof rawSessionId === "string" ? rawSessionId.trim() : "";
	if (sessionId === "" || sessionId.length > 120) return {
		ok: false,
		error: "invalid-session"
	};
	const session = ctx.sessions.get(sessionId);
	if (session === void 0) return {
		ok: false,
		error: "session-not-live",
		sessionId
	};
	let context = void 0;
	try {
		context = session.requestContext();
	} catch {}
	let contextWindow = typeof context?.contextWindow === "number" && context.contextWindow > 0 ? context.contextWindow : void 0;
	if (contextWindow === void 0 && context !== void 0) try {
		const info = await ctx.llm.resolveModelInfo(context.provider, context.model);
		const window = info?.context?.contextWindow;
		if (typeof window === "number" && window > 0) contextWindow = window;
	} catch {}
	let usage = void 0;
	try {
		for (const event of session.snapshotEvents()) {
			if (event?.type !== "assistant/message") continue;
			const parsed = readUsage(event?.data?.usage);
			if (parsed !== void 0) usage = parsed;
		}
	} catch {}
	const usedTokens = usage === void 0 ? void 0 : usage.inputTokens + (usage.cacheWriteTokens ?? 0);
	const percent = usedTokens !== void 0 && contextWindow !== void 0 ? Math.round(usedTokens / contextWindow * 1e3) / 10 : void 0;
	return {
		ok: true,
		sessionId,
		...context?.model !== void 0 ? { model: context.model } : {},
		...usedTokens !== void 0 ? { usedTokens } : {},
		...contextWindow !== void 0 ? { contextWindow } : {},
		...percent !== void 0 ? { percent } : {},
		at: Date.now()
	};
}
```

3. 源码侧：`git checkout -- lib/context-usage.js selfcheck/context-usage.test.mjs`（未跟踪新文件直接删除；`package.json`/`bundle-v2/package.json`/`README.md` 为跟踪文件可 `git checkout`，注意其中还叠有 P7.14 未提交改动，按 hunk 回退而非整文件）。
4. 回滚后同样需重启 DSH 生效；建议回滚后重跑 `node devtools/verify-parity.mjs` 确认镜像一致。

## 7. 风险与边界

- 首选路径 `getProjections` 首读会惰性折叠会话日志（长会话首次读略慢，毫秒级；staff 路由的扫描远重于此）。读取全程 try/catch，异常降级。
- 降级路径与主窗口的残余偏差（无 projectedTokens、分母回退链）已写入本文件 §3.2；投影可用时不存在。
- `percent` 由一位小数改整数并封顶——浮窗显示会从「12.3%」变「12%」，与主窗口一致，属预期口径统一。
- 未触碰个人信息/记忆/配置/运行数据；未改 `dist/helper`；契约面（导出、路由、响应形状）不变。
