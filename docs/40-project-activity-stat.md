# 40 · 项目动态后台统计（P7.14）

> 日期：2026-12-26 · 版本：`0.9.33-p7.14` · 状态：代码/单测已落地，`npm run check` exit 0、`node --test selfcheck/*.test.mjs` **292/292** 通过。
> 用户拍板（2026-12-26）：项目动态由「后台定时统计」写入项目册静态字段；参谋长读 `assistant_project list` / `assistant_brief` 时直接读缓存，不再现场扫目录/会话/git；只有要操作某个具体项目时才细查。

## 1. 设计结论

```
插件 apply
  └─ startActivityLoop（独立定时器，和 watch.enabled 无关）
       ├─ 启动后 setTimeout(0) 异步预热一次（不阻塞 apply / 工具调用）
       └─ 每 activity_refresh_sec 秒 tick：串行、逐项目扫描
            ├─ 会话：sessionController.list + 活会话 agents.list 补全
            ├─ git：仅当项目根 == 仓库顶层；log + status --porcelain
            └─ 文件：异步递归取最新 mtime（跳过依赖/缓存目录、符号链接）
                 ↓
         ProjectStore.setActivity → $DSH_HOME/personal-core/projects.json
                 ↓
assistant_project list / assistant_brief ──只读 projects[].activity──▶ 摘要
assistant_project action=refresh_activity ──显式手动扫描一次──▶ 同一套扫描器
```

- **后台写、前台读**：`list` / `brief` 的渲染路径只读 `ProjectStore` 内存中的 `activity`（来自 `projects.json`）；不 import/调用 `refreshProjectActivities` / `startActivityLoop`，不列项目目录、不读 git、不调会话服务。`list` 原有的 `workspaceRegistry.list()` 合并展示未登记工作区保持原样，不属于动态扫描。
- **零外部调度依赖**：不依赖 `watch.enabled`、不创建值守会话、不唤醒 LLM、不触网。定时器 `unref()`，插件卸载/HMR 由 `ctx.effect` 清理；`startActivityLoop` 自身也是进程级单例，重复启动先停旧定时器。
- **失败降级**：会话服务缺席/抛错/超时 → 会话字段 `null`；非 git 仓或 git 不可用 → 提交字段 `null`、`dirty:null`；目录不存在/不可读 → 文件字段 `null`。单项目写盘失败只计 `failed` 并保留旧缓存；定时器 tick 兜底永不把异常抛给宿主。
- **串行 tick**：上一轮未结束时下一次 tick 返回 `{skipped:true,reason:'busy'}`；`stop()` 后 tick 返回 `reason:'stopped'`。

## 2. 配置

`lib/config-schema.js` 新增顶层 volatile 字段（设置页 `personal-core` 命名空间可编辑）：

| 配置项 | 类型 | 默认 | 范围 | 说明 |
|---|---|---|---|---|
| `activity_refresh_sec` | number（整数秒） | `3600` | `0..86400` | 自动统计间隔。`0` = 关闭自动刷新（不建定时器、不预热；**手动 `refresh_activity` 仍可用**）。 |

`activityRefreshSecOf(config)` 兼容 Config 访问器（`readConfigValue`）；非法/负数回落 3600，0 保留为关闭。当前配置在插件启动时读取；修改后需重载插件生效（与现有 watch 间隔的启动读取一致）。

## 3. 持久化字段

选择**内联在 `projects.json` 每个项目上**（不另起 activity.json），读项目册即拿到缓存，旧数据零迁移。

```json
{
  "version": 1,
  "active_project_id": "p_xxxxxxxx",
  "projects": [
    {
      "id": "p_xxxxxxxx",
      "path": "D:\\Codes\\example",
      "title": "示例项目",
      "activity": {
        "scanned_at": "2026-12-26T10:00:00.000Z",
        "last_activity_at": "2026-12-26T09:30:00.000Z",
        "recent_session": {
          "id": "session-...",
          "title": "实现项目动态",
          "updated_at": "2026-12-26T09:30:00.000Z"
        },
        "recent_commit": {
          "sha": "6d35f04...",
          "date": "2026-12-26T09:20:00.000Z",
          "subject": "docs: ..."
        },
        "last_file_modified_at": "2026-12-26T09:25:00.000Z",
        "recent_file": "lib/activity.js",
        "dirty": true,
        "files_scanned": 42,
        "files_truncated": false
      }
    }
  ]
}
```

| 字段 | 类型 | 取值规则 |
|---|---|---|
| `activity` | object \| null | 旧版 `projects.json` 没有该字段 → 载入补 `null`；`add` 新项目写 `null`；首次统计成功后写入对象（**向后兼容**）。 |
| `scanned_at` | ISO string | 本次扫描时间（`now` 注入值，UTC ISO）。 |
| `last_activity_at` | ISO string \| null | `recent_session.updated_at`、`recent_commit.date`、`last_file_modified_at` 三者最大时间；全拿不到为 `null`。**不包含**项目册 `updated_at`/人工编辑时间。 |
| `recent_session` | object \| null | `{id, title, updated_at}`。取 `cwd` 位于项目路径内（含子目录）且 `updated_at` 最大的会话；标题/更新时间为空分别写 `null`；没有匹配会话写 `null`。 |
| `recent_commit` | object \| null | `{sha, date, subject}`；`sha` 为完整 40 位，`date` 取 committer date（`%cI`），`subject` 为提交标题；非 git 仓/无提交/git 失败为 `null`。 |
| `last_file_modified_at` | ISO string \| null | 递归扫描到的普通文件最大 mtime；无文件/目录不可读为 `null`。 |
| `recent_file` | string \| null | 上述最新文件相对项目根的路径（`/` 分隔、截断显示时最长 28 字）。 |
| `dirty` | boolean \| null | git 仓：`git status --porcelain --untracked-files=normal` 有输出为 `true`（含未跟踪文件）；非 git/命令失败为 `null`。 |
| `files_scanned` | number | 本次实际 stat 的文件数（辅助诊断）。 |
| `files_truncated` | boolean | 达到 `MAX_ACTIVITY_FILE_ENTRIES=20000` 条目录项或 `MAX_ACTIVITY_DIR_DEPTH=20` 层时 `true`，提示结果可能不完整。 |

### 3.1 数据来源与取舍

1. **会话**：`sessionController.list({}, AbortSignal.timeout(6000))`（接受数组或 `{items}`，并再套 6500ms 兜底超时）；字段兼容 `sessionId`/`id`、`cwd`/`workingDirectory`/`projectPath`、`projections.values.title`/`title`、`updatedAt`/`updated_at`/`lastActivityAt`/`lastMessageAt`。随后用活会话 `agents.list()`（`session.header`）补全同 id 缺失字段并追加 controller 未返回的活会话。会话服务拿不到的行不猜测；宿主若不对后台上下文暴露冷会话，只能统计到 API 实际提供的部分（见 §7 风险）。
2. **git**：先 `git rev-parse --show-toplevel`，仅当规范化后等于项目路径才统计（避免子目录项目被父级 monorepo 的提交/脏状态污染）。然后并行 `git log -1 --format=%H%x00%cI%x00%s` 与 `git status --porcelain --untracked-files=normal`；每条命令 timeout 5s，环境 `GIT_OPTIONAL_LOCKS=0` 避免统计写索引锁，不执行 fetch/commit 等写操作。
3. **文件 mtime**：`fs.promises.readdir/stat` 深度优先遍历，跳过符号链接与忽略目录 `.git/node_modules/.next/.nuxt/.cache/.venv/venv/__pycache__/coverage`；不忽略 `dist/build` 等可能包含真实产物的目录。上限触发写 `files_truncated:true`，不假装完整。

## 4. 并发写安全与隔离

- `ProjectStore.setActivity(id, activity)` / `setActivities(entries)` 只写 `activity`，**不碰** `title/goal/next/status/updated_at`；`updated_at` 仍只表示用户元数据编辑。经 `atomicWriteJson` 整册原子替换（`tmp-<pid>` → rename），写盘失败回滚内存中的 `activity`。
- 后台扫描先取项目快照，但写回时调用**同一个活 store** 的 `setActivity`：等待文件/git/会话期间，若人工 `update` 了标题/目标/下一步，扫描完成不会用旧快照覆盖；若项目被 `remove`，`setActivity` 返回 `undefined`，结果计 `skipped` 且不写回。`refreshProjectActivities` 在一次刷新中只读一次会话表。
- `load()`/`list()`/`get()`/`mergeWorkspaces()` 对 `activity` 做 JSON 深拷贝，调用方改返回值不会污染 store 的未保存状态。
- 单宿主单进程内定时写入与工具写入均为同步原子写，不存在 await 间交错覆盖。**不支持**多个宿主进程同时写同一个 `$DSH_HOME/personal-core/projects.json`（既有 ProjectStore 限制；若多开宿主需避免共用 home，本次未改锁模型）。

## 5. 输出与工具入口

### 5.1 `assistant_project list` / `assistant_brief`

每个在册项目行尾追加 `formatActivitySummary(project.activity)`（`lib/format.js`，纯函数），示例：

```text
最近活动 12-26 18:45 · 提交 6d35f04「docs: …」· 会话「实现项目动态」 12-26 18:40 · 文件 12-26 18:42（lib/activity.js）· 有未提交改动 · 统计于 12-26 19:00
```

- 有 activity：`动态：` 后依次给最近活动（本地时区 `MM-DD HH:mm`，跨年带年份）、提交 sha 前 7 位+标题（截 18 字）、最近会话标题（截 18 字）+时间、最新文件时间+相对路径、`有未提交改动`/`工作区干净`（仅 git 仓）、`统计于 …`。
- 无数据源（`last_activity_at:null`）：`动态：暂无活动 · 统计于 …`。
- 尚未统计（`activity` 为 `null`，或对象里没有任何已统计字段）：`动态：尚未统计（可 assistant_project action=refresh_activity 刷新）`。
- 未登记的 DSH 工作区仍只显示 `[未登记] …`，不为其扫描/写缓存。

### 5.2 手动刷新：`assistant_project action=refresh_activity`

- 可选 `id` 或 `path` 只刷新一个项目；都不传刷新整个项目册。项目不存在抛中文错误（先用 `list` 核对）。
- 显式等待扫描完成并返回：`项目动态刷新完成：成功 N，跳过 N，失败 N（用时 …ms）` + 每个项目摘要/失败原因。失败项保持原缓存。
- 额外参数沿用 `resolveTarget`；不要求 `activity_refresh_sec>0`（关闭自动统计也能手动刷新）。
- 仍是只读扫描外部项目，唯一写入是项目册 `activity` 缓存；不写项目文件/git。

## 6. 验收

新增 `selfcheck/project-activity.test.mjs`（8 条），覆盖：

1. Config 默认 3600、0=关闭、volatile、双面读取；时间归一化（秒级 epoch→ISO，非法→null）。
2. 旧项目册缺 `activity` 可读；`setActivity` 只写缓存、不改 `updated_at`、深拷贝隔离、跨实例持久、`update` 保留缓存。
3. 真实临时 git 仓：最近会话（忽略兄弟前缀目录，取最大 updatedAt）、最近提交 sha/date/subject、最新文件 mtime/path、未跟踪算 dirty、提交后 dirty=false、非 git 仓相关字段 null、`last_activity_at` 取最大值。
4. 后台 loop tick 写入缓存并落盘；随后 `assistant_project list` 与 `assistant_brief` 输出含 `最近活动`/会话/提交/`统计于`，且会话服务/活会话调用计数不增加（tick 后新建文件仍读旧缓存，证明不现场扫描）。
5. 手动 `refresh_activity` 按 id 限定、全量刷新、无缓存 list 显示尚未统计、不存在项目报错。
6. `activity_refresh_sec=0` 不挂 timer、不扫描；正数挂 unref `setInterval`，`stop` 清理且 tick 返回 stopped。
7. 会话/活会话服务抛错 + 项目目录不存在：tick 不抛、相关字段写 null、项目仍成功；重叠 tick 返回 busy。
8. 异步扫描等待期间人工 update/remove：update 保留、remove 跳过；写盘失败回滚内存；摘要格式化纯函数覆盖未统计/提交/脏状态。

验证记录（本机 Node `v24.20.0`，Windows）：

```text
npm.cmd run check                      → exit 0
node --test selfcheck/*.test.mjs       → tests 292 / pass 292 / fail 0
node --test selfcheck/project-activity.test.mjs → tests 8 / pass 8 / fail 0
node devtools/verify-parity.mjs        → 122/122、diff []、版本 0.9.33-p7.14 双树一致、hooks []、baks []
```

本次未改 `dist/` 与 `bundle-v2/dist/`；同步镜像了 `bundle-v2/index.js`、`bundle-v2/lib/*` 与 `bundle-v2/package.json` 的版本/check 脚本。真机重载 DSH 后对真实项目册的首次后台落盘/设置页生效情况**未在桌面端实测（UNVERIFIED）**；单测注入 fake 会话服务并真实调用临时 git 仓与文件系统。

## 7. 已知边界 / 后续可选

- 首次启动到预热 tick 完成前显示「尚未统计」；关闭自动统计且从未手动刷新则一直提示。没有在 `list`/`brief` 内兜底触发扫描（这是需求红线）。
- 会话时间依赖宿主 `sessionController.list` 返回的 `updatedAt`；拿不到为 `null`，不会用文件 mtime/事件正文推断。跨工作区冷会话是否可见取决于宿主 API 暴露范围，本实现不直接读宿主会话存储文件。
- 文件最新 mtime 可能被构建产物/编辑器临时文件刷新；已跳过依赖与缓存目录，未引入 `.gitignore` 解析（后续可配置忽略规则或改为 git ls-files 优先）。
- 大仓库遍历在 20000 条/20 层处截断并标记 `files_truncated`；git 命令 5s 超时只影响对应字段，不重试/不阻塞后续项目。
- 每项目写回一次 `projects.json`（N 个项目 → N 次原子写）；项目数量很大时可改为扫描完后用已有 `setActivities` 批量一次写。后台串行执行，不会并发覆盖。

## 8. 浮窗项目列表消费方（2026-12-27 追加）

- 浮窗侧栏「项目」页现直接消费每个项目的 `activity.last_activity_at`（以及 `scanned_at` 作为缓存存在性）来显示相对/日期时间、按最近活动倒序排序并以颜色+文字徽标区分活跃度；仍只读 `projects.json` 缓存，不触发本节的扫描逻辑。host staff snapshot 仅转发清洗后的 `activity.last_activity_at/scanned_at`，详见 [docs/45-staff-project-list-activity.md](45-staff-project-list-activity.md)。
