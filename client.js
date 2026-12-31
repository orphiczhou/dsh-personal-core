/**
 * personal-core 浏览器半：DSH 原生设置页「参谋长」分区（P1.1 A 设置半）。
 *
 * 挂载：settings.section slot（仿 plugin-mroute/client.js；dsh-orb order:25 运行实证）。
 * 数据链路：remote.settings.describe() 读镜像（桌面端返回 {ok,value} 信封，数据在 value.namespaces）
 *   → 找 ns='personal-core' → 草稿编辑 → remote.settings.mutate('personal-core', ops, revision)
 *   → SETTINGS_CONFLICT 冲突重拉镜像，不覆盖他人修改。
 *
 * 只编辑 personal-core 的设置子集（工作区/身份/记忆/置顶/工具开关/局域网；
 * ui_enabled / ui_width / ui_height 由浮窗半持有，本面板不读不写）。
 *
 * 红线：
 * - 不展示、不写任何密钥；不 import 宿主内部模块；React 仅 require('react')。
 * - 样式只用 --dsw-alias-* / --dsw-static-* 主题变量；类名 pc- 前缀；控件自写。
 * - 降级：ctx.remote.settings 缺失时 apply 直接返回，不注册不报错（幂等激活）。
 *
 * exports.__pc 为纯函数 + 常量的只读测试面（非插件契约），供 selfcheck/settings.test.mjs 直测。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-personal-core',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    const React = require('react')
    const h = React.createElement

    // ── 常量（镜像 lib/config-schema.js；host 为权威，此处只用于缺省值/下拉与范围校验）──
    const NS = 'personal-core'
    const SECTION_ID = 'personal-core'
    const ORDER = 19
    const LABEL = '参谋长'

    const DEFAULTS = Object.freeze({
      assistant_workspace: 'D:\\DSH助理',
      identity_scope: 'assistant',
      memory_boot_chars: 2000,
      max_recall: 8,
      auto_create_assistant_workspace: true,
      ui_always_on_top: true,
      disabled_tools: [],
      tools_catalog: [],
      tools_catalog_at: '',
      session_send_enabled: true,
      session_send_confirm: true,
      lan_enabled: true,
      lan_allow_write: false,
      lan_token_ref: '',
      lan_base_url: 'http://192.168.3.23:3091',
      lan_write_base_url: '',
      lan_timeout_ms: 5000,
      lan_write_timeout_ms: 15000,
      allow_exec: false,
    })

    /** 身份注入范围闭集（schema 宽 string，值域由 lib/assistant-scope.js 解释）。 */
    const IDENTITY_SCOPES = ['assistant', 'all']
    const LIMITS = Object.freeze({
      memory_boot_chars: { min: 200, max: 20000 },
      max_recall: { min: 1, max: 20 },
    })

    // ── 豆包语音对话（A 方案）：Config 只存非秘密参数；真值只写 DSH credentials ──
    const VOICE_CHAT_DEFAULTS = Object.freeze({
      enabled: false,
      auth_mode: 'legacy',
      asr_app_id: '',
      tts_app_id: '',
      asr_resource_id: 'volc.seedasr.sauc.duration',
      tts_enabled: true,
      tts_resource_id: 'seed-tts-2.0',
      tts_voice: 'zh_female_vv_uranus_bigtts',
      hotkey: 'CommandOrControl+Alt+V',
      wake_thresholds: Object.freeze({ canmou: 0.12, dafeiyu: 0.10, goutou: 0.26 }),
      merge_enabled: true,
      merge_quiet_ms: 1000,
      merge_max_ms: 9000,
      merge_max_chars: 600,
    })
    const VOICE_MERGE_LIMITS = Object.freeze({
      merge_quiet_ms: Object.freeze({ min: 300, max: 5000 }),
      merge_max_ms: Object.freeze({ min: 2000, max: 30000 }),
      merge_max_chars: Object.freeze({ min: 50, max: 5000 }),
    })
    const VOICE_CHAT_CREDENTIALS = Object.freeze({
      apiKey: 'DOUBAO_SPEECH_API_KEY',
      asrAccessKey: 'DOUBAO_SPEECH_ASR_ACCESS_KEY',
      ttsAccessKey: 'DOUBAO_SPEECH_TTS_ACCESS_KEY',
    })
    const WAKE_THRESHOLD_RANGE = Object.freeze({ min: 0.05, max: 0.9, step: 0.01 })
    const WAKE_WORD_CONTROLS = Object.freeze([
      { key: 'dafeiyu', word: '大肥鱼', hint: '短词，建议比另外两个更低' },
      { key: 'canmou', word: '参谋长', hint: '三音节，适中' },
      { key: 'goutou', word: '狗头参谋', hint: '四音节，太灵敏可调高' },
    ])
    const KWS_TEST_URL = '/.dsh-orb/voice-chat/kws-test'

    function clampWakeThreshold(value, fallback) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
      return Math.round(Math.min(WAKE_THRESHOLD_RANGE.max, Math.max(WAKE_THRESHOLD_RANGE.min, value)) * 100) / 100
    }

    function clampVoiceMergeInt(value, fallback, limits) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
      return Math.round(Math.min(limits.max, Math.max(limits.min, value)))
    }

    function normalizeVoiceChat(value) {
      const src = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
      const clean = (v, max = 120) => typeof v === 'string' ? v.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : ''
      const wt = src.wake_thresholds && typeof src.wake_thresholds === 'object' && !Array.isArray(src.wake_thresholds) ? src.wake_thresholds : {}
      const mergeQuiet = clampVoiceMergeInt(src.merge_quiet_ms, VOICE_CHAT_DEFAULTS.merge_quiet_ms, VOICE_MERGE_LIMITS.merge_quiet_ms)
      let mergeMax = clampVoiceMergeInt(src.merge_max_ms, VOICE_CHAT_DEFAULTS.merge_max_ms, VOICE_MERGE_LIMITS.merge_max_ms)
      if (mergeMax < mergeQuiet) mergeMax = mergeQuiet
      return {
        enabled: src.enabled === true,
        auth_mode: src.auth_mode === 'api_key' ? 'api_key' : 'legacy',
        asr_app_id: clean(src.asr_app_id, 24).replace(/\D/g, ''),
        tts_app_id: clean(src.tts_app_id, 24).replace(/\D/g, ''),
        asr_resource_id: src.asr_resource_id === 'volc.seedasr.sauc.concurrent'
          ? 'volc.seedasr.sauc.concurrent' : 'volc.seedasr.sauc.duration',
        tts_enabled: src.tts_enabled !== false,
        tts_resource_id: 'seed-tts-2.0',
        tts_voice: clean(src.tts_voice, 100) || VOICE_CHAT_DEFAULTS.tts_voice,
        hotkey: src.hotkey === undefined ? VOICE_CHAT_DEFAULTS.hotkey : clean(src.hotkey, 80),
        wake_thresholds: {
          canmou: clampWakeThreshold(wt.canmou, VOICE_CHAT_DEFAULTS.wake_thresholds.canmou),
          dafeiyu: clampWakeThreshold(wt.dafeiyu, VOICE_CHAT_DEFAULTS.wake_thresholds.dafeiyu),
          goutou: clampWakeThreshold(wt.goutou, VOICE_CHAT_DEFAULTS.wake_thresholds.goutou),
        },
        merge_enabled: src.merge_enabled !== false,
        merge_quiet_ms: mergeQuiet,
        merge_max_ms: mergeMax,
        merge_max_chars: clampVoiceMergeInt(src.merge_max_chars, VOICE_CHAT_DEFAULTS.merge_max_chars, VOICE_MERGE_LIMITS.merge_max_chars),
      }
    }

    /** 工具开关目录：与 index.js 的注册表同名；勾选=可见/可用，取消=不注册。 */
    const TOOL_CATALOG = Object.freeze([
      { id: 'assistant_project', label: '项目册', hint: '登记项目路径与说明' },
      { id: 'assistant_goal', label: '目标', hint: '给项目立目标' },
      { id: 'assistant_dispatch', label: '派发子会话', hint: '派一次性子会话（派发）' },
      { id: 'assistant_run', label: '启动项目', hint: '在项目里跑持续会话' },
      { id: 'assistant_continue', label: '续接会话', hint: '继续既有子会话' },
      { id: 'assistant_remember', label: '写入记忆', hint: '把结论写进长期记忆' },
      { id: 'assistant_recall', label: '回忆', hint: '检索长期记忆' },
      { id: 'assistant_brief', label: '会话简报', hint: '生成/读取会话简报' },
      { id: 'assistant_skill', label: '技能清单', hint: '列出/读取专属技能' },
      { id: 'assistant_skill_index', label: '技能索引', hint: '重建技能索引' },
      { id: 'assistant_skill_run', label: '技能执行', hint: '执行已确认技能的脚本' },
      { id: 'assistant_watch', label: '值守', hint: '值守开关打开时才存在' },
      { id: 'assistant_lan', label: '局域网调度', hint: 'LAN 节点状态/写口' },
    ])

    /** assistant_* 中文标签（目录只给名字，标签按此表补；其它工具显示原名）。 */
    const SESSION_TOOL_LABELS = Object.freeze({
      read: '读取文件',
      write: '写入文件',
      edit: '编辑文件',
      glob: '文件匹配',
      grep: '内容搜索',
      pwsh: '命令行',
      working_directory: '工作目录',
      todo_write: '待办清单',
      ask_user_question: '询问用户',
      web_search: '联网搜索',
      web_fetch: '抓取网页',
      load_workspace_dependencies: '依赖路径',
    })
    const TOOL_LABELS = Object.freeze({
      ...Object.fromEntries(TOOL_CATALOG.map((tool) => [tool.id, tool.label])),
      ...SESSION_TOOL_LABELS,
    })

    /**
     * 工具分组规则（顺序即展示顺序）：越靠前越先匹配，`match` 对工具名生效。
     * host 扫描出的真实工具面（185+）按前缀归入十类；未知前缀落「其他」。
     */
    const TOOL_GROUPS = Object.freeze([
      { title: '参谋长专属', match: /^assistant_/ },
      { title: '元方法论', match: /^ma_/ },
      { title: '树式调度', match: /^tree_/ },
      { title: '流程与固化', match: /^(flow_|keeper_)/ },
      { title: '模型路由与额度', match: /^(model_route_|model_eval_|quota_)/ },
      { title: '会话与协作', match: /^(session_|subagent|send_message|list_agents|wait_agent|team_)/ },
      { title: '桌面与终端', match: /^(windows_|terminal_|user_terminal_|job_)/ },
      {
        title: '文件与基础',
        match: /^(read|write|edit|glob|grep|pwsh|working_directory|todo_write|ask_user_question|web_search|web_fetch|load_workspace_dependencies|skill)$/,
        note: '会话内置工具：开关=执行级阻断（不改变工具面）；其余大类=从工具面隐藏',
      },
      {
        title: '技能与外部',
        match: /^(create_skill|feishu_send|ralph|self_spec|present|plugin_|cordis_|schedule_|office|mcp__|skill)/,
      },
      { title: 'RSI 自改进', match: /^rsi_/ },
      { title: '上下文管理', match: /^(compress|decompress|search_context|acp_)/ },
    ])

    /** 工具名 → 中文标签（没登记的返回原名）。 */
    function labelForTool(id) {
      return TOOL_LABELS[id] || id
    }

    /**
     * 真实工具清单 → 分组（保持输入顺序；空组不返回）。
     * 纯函数，selfcheck 直测：分组必须是全集的划分，未知前缀落「其他」。
     */
    function groupTools(names) {
      const buckets = TOOL_GROUPS.map((group) => ({ title: group.title, tools: [] }))
      const other = { title: '其他', tools: [] }
      for (const raw of Array.isArray(names) ? names : []) {
        if (typeof raw !== 'string' || raw.trim() === '') continue
        const name = raw.trim()
        const index = TOOL_GROUPS.findIndex((group) => group.match.test(name))
        if (index >= 0) buckets[index].tools.push(name)
        else other.tools.push(name)
      }
      const groups = buckets.filter((group) => group.tools.length > 0)
      if (other.tools.length > 0) groups.push(other)
      return groups
    }

    // ── 纯函数（selfcheck 直测；见 exports.__pc）──

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function toNumber(value, fallback) {
      const n = Number(value)
      return Number.isFinite(n) ? n : fallback
    }

    /** 数字输入框空串不能落成 0（Number('') === 0），统一回 NaN 让校验拦下。 */
    function parseNumber(raw) {
      if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN
      const n = Number(raw)
      return Number.isFinite(n) ? n : Number.NaN
    }

    /**
     * 远端调用信封解包（桌面端实测：`dsh-app://app` 下 settings.describe() 解析出 `{ok, value}`）。
     * ok === false → 抛带 code/name 的 Error（保留 conflict 分类）；非信封形态原样返回（向前兼容）。
     */
    function unwrapResult(response) {
      if (response && typeof response === 'object' && 'ok' in response) {
        if (response.ok === false) {
          const detail = response.error && typeof response.error === 'object' ? response.error : {}
          const error = new Error(typeof detail.message === 'string' ? detail.message : String(response.error))
          if (typeof detail.code === 'string') error.code = detail.code
          if (typeof detail.name === 'string') error.name = detail.name
          throw error
        }
        return response.value
      }
      return response
    }

    /** SETTINGS_CONFLICT / RemoteError("settings/conflict") 分类（与 plugin-mroute 同口径）。 */
    function isConflictError(error) {
      if (error && error.code === 'settings/conflict') return true
      if (error && error.name === 'SettingsConflictError') return true
      return false
    }

    /** describe 镜像的单个 namespace view → 可编辑 form（缺字段回落 schema 缺省）。 */
    function formFromView(view) {
      const value = view && typeof view.value === 'object' && view.value !== null ? view.value : {}
      return {
        assistant_workspace: typeof value.assistant_workspace === 'string' && value.assistant_workspace.trim() !== ''
          ? value.assistant_workspace
          : DEFAULTS.assistant_workspace,
        identity_scope: IDENTITY_SCOPES.includes(value.identity_scope) ? value.identity_scope : DEFAULTS.identity_scope,
        memory_boot_chars: toNumber(value.memory_boot_chars, DEFAULTS.memory_boot_chars),
        max_recall: toNumber(value.max_recall, DEFAULTS.max_recall),
        auto_create_assistant_workspace: value.auto_create_assistant_workspace !== false,
        ui_always_on_top: value.ui_always_on_top !== false,
        disabled_tools: Array.isArray(value.disabled_tools)
          ? value.disabled_tools.filter((name) => typeof name === 'string' && name.trim() !== '')
          : [],
        tools_catalog: Array.isArray(value.tools_catalog)
          ? value.tools_catalog.filter((name) => typeof name === 'string' && name.trim() !== '')
          : [],
        tools_catalog_at: typeof value.tools_catalog_at === 'string' ? value.tools_catalog_at : '',
        // P7-G1 跨会话：总开关/二次确认（2026-12-10 起不再有工作区白名单，桥接全局可见）。
        session_send_enabled: value.session_send_enabled !== false,
        session_send_confirm: value.session_send_confirm !== false,
        // LAN 分组：保留原始 lan 对象（含 token/nodes 等本页不编辑的键），保存时整体合并回去。
        lan_raw: value.lan && typeof value.lan === 'object' && !Array.isArray(value.lan) ? value.lan : {},
        lan_enabled: !value.lan || value.lan.enabled !== false,
        lan_allow_write: Boolean(value.lan && value.lan.allow_write === true),
        lan_token_ref: typeof value.lan?.token_ref === 'string' ? value.lan.token_ref : '',
        lan_base_url: typeof value.lan?.base_url === 'string' && value.lan.base_url.trim() !== ''
          ? value.lan.base_url
          : DEFAULTS.lan_base_url,
        lan_write_base_url: typeof value.lan?.write_base_url === 'string' ? value.lan.write_base_url : '',
        lan_timeout_ms: toNumber(value.lan?.timeout_ms, DEFAULTS.lan_timeout_ms),
        lan_write_timeout_ms: toNumber(value.lan?.write_timeout_ms, DEFAULTS.lan_write_timeout_ms),
        allow_exec: value.allow_exec === true,
        voice_chat: normalizeVoiceChat(value.voice_chat),
      }
    }

    /** 保存 ops：8 条 set（LAN 整对象合并，保留 token/nodes 等未编辑键）；不触碰 ui_* 等其它键。 */
    function buildSaveOps(form) {
      const lanRaw = form.lan_raw && typeof form.lan_raw === 'object' && !Array.isArray(form.lan_raw) ? form.lan_raw : {}
      return [
        { op: 'set', path: ['assistant_workspace'], value: String(form.assistant_workspace).trim() },
        { op: 'set', path: ['identity_scope'], value: form.identity_scope },
        { op: 'set', path: ['memory_boot_chars'], value: Math.trunc(form.memory_boot_chars) },
        { op: 'set', path: ['max_recall'], value: Math.trunc(form.max_recall) },
        { op: 'set', path: ['auto_create_assistant_workspace'], value: form.auto_create_assistant_workspace === true },
        { op: 'set', path: ['ui_always_on_top'], value: form.ui_always_on_top === true },
        { op: 'set', path: ['disabled_tools'], value: Array.isArray(form.disabled_tools) ? [...form.disabled_tools] : [] },
        { op: 'set', path: ['allow_exec'], value: form.allow_exec === true },
        {
          op: 'set',
          path: ['session_send_enabled'],
          value: form.session_send_enabled === true,
        },
        {
          op: 'set',
          path: ['session_send_confirm'],
          value: form.session_send_confirm === true,
        },
        {
          op: 'set',
          path: ['lan'],
          value: {
            ...lanRaw,
            enabled: form.lan_enabled === true,
            allow_write: form.lan_allow_write === true,
            token_ref: String(form.lan_token_ref ?? '').trim(),
            base_url: String(form.lan_base_url ?? '').trim(),
            write_base_url: String(form.lan_write_base_url ?? '').trim(),
            timeout_ms: Math.trunc(form.lan_timeout_ms),
            write_timeout_ms: Math.trunc(form.lan_write_timeout_ms),
          },
        },
        { op: 'set', path: ['voice_chat'], value: normalizeVoiceChat(form.voice_chat) },
      ]
    }

    /** 客户端校验（只拦明显脏值；host schema 仍是最终守门）。返回中文错误串数组，空数组=可保存。 */
    function validateForm(form) {
      const errors = []
      const workspace = typeof form.assistant_workspace === 'string' ? form.assistant_workspace.trim() : ''
      if (workspace === '') errors.push('「参谋长工作区」不能为空（需要绝对路径）')
      if (!IDENTITY_SCOPES.includes(form.identity_scope)) {
        errors.push(`「身份注入范围」只能是 ${IDENTITY_SCOPES.join(' / ')}`)
      }
      const boot = form.memory_boot_chars
      const bootLimits = LIMITS.memory_boot_chars
      if (!Number.isInteger(boot) || boot < bootLimits.min || boot > bootLimits.max) {
        errors.push(`「记忆注入上限」需为 ${bootLimits.min}–${bootLimits.max} 的整数`)
      }
      const recall = form.max_recall
      const recallLimits = LIMITS.max_recall
      if (!Number.isInteger(recall) || recall < recallLimits.min || recall > recallLimits.max) {
        errors.push(`「回忆条数上限」需为 ${recallLimits.min}–${recallLimits.max} 的整数`)
      }
      const isHttpUrl = (text) => /^https?:\/\/\S+$/i.test(String(text ?? '').trim())
      if (!isHttpUrl(form.lan_base_url)) errors.push('「局域网面板地址」需为 http(s):// 开头的 URL')
      const writeUrl = String(form.lan_write_base_url ?? '').trim()
      if (writeUrl !== '' && !isHttpUrl(writeUrl)) errors.push('「写口地址」留空或填 http(s):// 开头的 URL')
      const lanTimeout = form.lan_timeout_ms
      if (!Number.isInteger(lanTimeout) || lanTimeout < 500 || lanTimeout > 60000) {
        errors.push('「面板超时」需为 500–60000 的整数（毫秒）')
      }
      const lanWriteTimeout = form.lan_write_timeout_ms
      if (!Number.isInteger(lanWriteTimeout) || lanWriteTimeout < 1000 || lanWriteTimeout > 120000) {
        errors.push('「写口超时」需为 1000–120000 的整数（毫秒）')
      }
      const vc = normalizeVoiceChat(form.voice_chat)
      if (vc.hotkey !== '' && !/^[A-Za-z0-9+_-]+$/.test(vc.hotkey)) {
        errors.push('语音对话热键格式无效（例如 CommandOrControl+Alt+V；留空=不注册全局热键）')
      }
      const rawVoice = form.voice_chat && typeof form.voice_chat === 'object' ? form.voice_chat : {}
      const mergeLabels = {
        merge_quiet_ms: '静默合并窗',
        merge_max_ms: '最长等待上限',
        merge_max_chars: '最大合并字数',
      }
      for (const [key, label] of Object.entries(mergeLabels)) {
        const limits = VOICE_MERGE_LIMITS[key]
        const value = rawVoice[key]
        if (rawVoice.merge_enabled === false) continue
        if (!Number.isInteger(value) || value < limits.min || value > limits.max) {
          errors.push(`「${label}」需为 ${limits.min}–${limits.max} 的整数`)
        }
      }
      if (rawVoice.merge_enabled !== false && Number.isInteger(rawVoice.merge_quiet_ms) && Number.isInteger(rawVoice.merge_max_ms) && rawVoice.merge_max_ms < rawVoice.merge_quiet_ms) {
        errors.push('「最长等待上限」不能小于「静默合并窗」')
      }
      // 2026-12-10 起桥接全局可见，不再校验工作区白名单。
      return errors
    }

    // ── 渲染小件（无 hook 的纯渲染函数；只有 PersonalCoreSection 持有 hook 链）──

    function fieldLabel(zh, key) {
      return `${zh} · ${key}`
    }

    function hintOf(text) {
      return text ? h('span', { className: 'pc-hint' }, text) : null
    }

    function textField(props) {
      return h('label', { className: props.wide ? 'pc-field pc-field-wide' : 'pc-field' },
        h('span', { className: 'pc-field-label' }, props.label),
        h('input', {
          type: 'text',
          className: 'pc-input',
          value: typeof props.value === 'string' ? props.value : '',
          'aria-label': props.label,
          'data-pc-field': props.field,
          disabled: props.disabled === true,
          spellCheck: false,
          autoComplete: 'off',
          onChange: (event) => props.onChange(event?.target?.value ?? ''),
        }),
        hintOf(props.hint))
    }

    function selectField(props) {
      return h('label', { className: 'pc-field' },
        h('span', { className: 'pc-field-label' }, props.label),
        h('span', { className: 'pc-select-wrap' },
          h('select', {
            className: 'pc-input',
            value: props.value,
            'aria-label': props.label,
            'data-pc-field': props.field,
            disabled: props.disabled === true,
            onChange: (event) => props.onChange(event?.target?.value ?? ''),
          }, props.options.map((option) => h('option', { key: option.value, value: option.value }, option.label)))),
        hintOf(props.hint))
    }

    function numberField(props) {
      return h('label', { className: 'pc-field' },
        h('span', { className: 'pc-field-label' }, props.label),
        h('input', {
          type: 'number',
          className: 'pc-input',
          value: Number.isFinite(props.value) ? String(props.value) : '',
          min: props.min,
          max: props.max,
          step: 1,
          'aria-label': props.label,
          'data-pc-field': props.field,
          disabled: props.disabled === true,
          inputMode: 'numeric',
          onChange: (event) => props.onChange(parseNumber(event?.target?.value)),
        }),
        hintOf(props.hint))
    }

    function toggleField(props) {
      const checked = props.checked === true
      return h('div', { className: 'pc-toggle-row' },
        h('div', { className: 'pc-toggle-text' },
          h('span', { className: 'pc-field-label' }, props.label),
          hintOf(props.hint)),
        h('button', {
          type: 'button',
          className: checked ? 'pc-switch is-on' : 'pc-switch',
          role: 'switch',
          'aria-checked': checked ? 'true' : 'false',
          'aria-label': props.label,
          'data-pc-field': props.field,
          disabled: props.disabled === true,
          onClick: () => props.onChange(!checked),
        }))
    }

    function credentialEntry(raw, ref) {
      let value = raw
      try { value = unwrapResult(raw) } catch { /* keep raw */ }
      if (!value || typeof value !== 'object') return null
      const maps = [value.credentials, value.entries, value.fields, value]
      for (const map of maps) {
        if (!map) continue
        if (Array.isArray(map)) {
          const hit = map.find((item) => item && (item.ref === ref || item.name === ref || item.id === ref))
          if (hit) return hit
        } else if (typeof map === 'object' && map[ref] !== undefined) return map[ref]
      }
      return null
    }

    /** 密码框只写不读：保存时写 DSH credentials；页面只显示 configured 状态，从不回显值。 */
    function VoiceCredentialPanel(props) {
      const remote = props.remote
      const credentials = remote && remote.credentials
      const rows = props.authMode === 'api_key'
        ? [{ key: 'apiKey', ref: VOICE_CHAT_CREDENTIALS.apiKey, label: 'API Key（新版控制台）', placeholder: '粘贴新版控制台 API Key' }]
        : [
            { key: 'asrAccessKey', ref: VOICE_CHAT_CREDENTIALS.asrAccessKey, label: 'ASR Access Token（旧版）', placeholder: '流式语音识别应用的 Access Token' },
            { key: 'ttsAccessKey', ref: VOICE_CHAT_CREDENTIALS.ttsAccessKey, label: 'TTS Access Token（旧版）', placeholder: '语音合成应用的 Access Token' },
          ]
      const [status, setStatus] = React.useState({})
      const [drafts, setDrafts] = React.useState({})
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState('')
      const [error, setError] = React.useState('')

      async function refresh() {
        if (!credentials || typeof credentials.describe !== 'function') return
        try {
          const raw = await credentials.describe(rows.map((row) => row.ref))
          const next = {}
          for (const row of rows) {
            const entry = credentialEntry(raw, row.ref)
            next[row.key] = Boolean(entry && entry.configured === true)
          }
          setStatus(next)
        } catch (err) {
          setError(`读取凭据状态失败：${messageOf(err)}`)
        }
      }

      React.useEffect(() => {
        setDrafts({})
        setNotice('')
        void refresh()
      }, [props.authMode])

      async function saveDrafts() {
        if (!credentials || typeof credentials.set !== 'function') {
          setError('当前 DSH 构建未提供 remote.credentials，无法保存密钥。')
          return
        }
        const pending = rows.filter((row) => typeof drafts[row.key] === 'string' && drafts[row.key].trim() !== '')
        if (pending.length === 0) { setNotice('没有填写新密钥。'); setError(''); return }
        setBusy(true); setNotice(''); setError('')
        try {
          for (const row of pending) await credentials.set(row.ref, drafts[row.key].trim())
          setDrafts({})
          setNotice('密钥已写入 DSH 凭据；配置文件里只保存引用名，不回显密钥。')
          await refresh()
        } catch (err) {
          setError(`保存密钥失败：${messageOf(err)}`)
        } finally {
          setBusy(false)
        }
      }

      async function clearSecret(row) {
        if (!credentials || typeof credentials.unset !== 'function') {
          setError('当前 DSH 构建未提供 remote.credentials.unset。')
          return
        }
        setBusy(true); setNotice(''); setError('')
        try {
          await credentials.unset(row.ref)
          setNotice(`已清除 ${row.label}。`)
          await refresh()
        } catch (err) {
          setError(`清除密钥失败：${messageOf(err)}`)
        } finally { setBusy(false) }
      }

      return h('div', { className: 'pc-voice-credentials' },
        h('span', { className: 'pc-field-label' }, '语音服务密钥（只写，不回显）'),
        credentials
          ? null
          : h('p', { className: 'pc-hint' }, '当前 DSH 未提供 remote.credentials；语音对话不可用，但其它设置仍可保存。'),
        rows.map((row) => h('div', { key: row.key, className: 'pc-secret-row' },
          h('input', {
            type: 'password',
            className: 'pc-input',
            value: drafts[row.key] ?? '',
            placeholder: row.placeholder,
            'aria-label': row.label,
            'data-pc-secret': row.key,
            disabled: busy || !credentials,
            autoComplete: 'new-password',
            spellCheck: false,
            onChange: (event) => setDrafts((prev) => ({ ...prev, [row.key]: event?.target?.value ?? '' })),
          }),
          h('span', { className: status[row.key] ? 'pc-cred-state is-on' : 'pc-cred-state' },
            `${row.label}：${status[row.key] ? '已配置' : '未配置'}`),
          status[row.key]
            ? h('button', { type: 'button', className: 'pc-link-button', disabled: busy, onClick: () => { void clearSecret(row) } }, '清除')
            : null)),
        h('div', { className: 'pc-cred-actions' },
          h('button', { type: 'button', className: 'pc-button', 'data-pc-action': 'save-voice-credentials', disabled: busy || !credentials, onClick: () => { void saveDrafts() } }, busy ? '处理中…' : '保存密钥')),
        notice ? h('p', { className: 'pc-saved', role: 'status' }, notice) : null,
        error ? h('p', { className: 'pc-error', role: 'alert' }, error) : null)
    }

    /** 本地 KWS 每词阈值拉条：0.05–0.90，越低越灵敏；保存后由 host 热更新到唤醒子进程。 */
    function WakeThresholdPanel(props) {
      const thresholds = props.thresholds ?? VOICE_CHAT_DEFAULTS.wake_thresholds
      return h('div', { className: 'pc-kws-tuning' },
        h('div', { className: 'pc-kws-head' },
          h('span', { className: 'pc-field-label' }, '本地唤醒词灵敏度'),
          h('button', {
            type: 'button',
            className: 'pc-link-button',
            disabled: props.disabled === true,
            'data-pc-action': 'reset-wake-thresholds',
            onClick: () => { props.onReset?.() },
          }, '恢复推荐值')),
        h('p', { className: 'pc-hint' },
          '只影响本机 sherpa-onnx 关键词唤醒。数值是触发阈值：越低越灵敏、越容易误唤醒；越高越迟钝、越不容易误触。改完点页面底部「保存」热更新，再用右侧测试灯试说。'),
        WAKE_WORD_CONTROLS.map((item) => {
          const value = clampWakeThreshold(thresholds?.[item.key], VOICE_CHAT_DEFAULTS.wake_thresholds[item.key])
          return h('label', { key: item.key, className: 'pc-kws-slider' },
            h('span', { className: 'pc-kws-slider-name' }, item.word,
              h('span', { className: 'pc-kws-slider-value' }, value.toFixed(2))),
            h('input', {
              type: 'range',
              min: WAKE_THRESHOLD_RANGE.min,
              max: WAKE_THRESHOLD_RANGE.max,
              step: WAKE_THRESHOLD_RANGE.step,
              value,
              disabled: props.disabled === true,
              'aria-label': `${item.word} 唤醒阈值（越低越灵敏）`,
              'data-pc-threshold': item.key,
              onChange: (event) => { props.onChange?.(item.key, Number(event?.target?.value)) },
            }),
            h('span', { className: 'pc-kws-slider-hint' }, `${item.hint} · 越低越灵敏`))
        }))
    }

    /** 实时试听灯：通过同源 /voice-chat/kws-test 轮询 host 的本地 KWS 命中，不写任何会话状态。 */
    function WakeKeywordTestPanel(props) {
      const disabled = props.disabled === true
      const [state, setState] = React.useState(null)
      const [error, setError] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [now, setNow] = React.useState(Date.now())
      const active = state?.active === true

      function testUrls(params) {
        const query = new URLSearchParams({ ...params, _: String(Date.now()) }).toString()
        const relative = `${KWS_TEST_URL}?${query}`
        const urls = [relative]
        try {
          const absolute = new URL(KWS_TEST_URL, window.location.href).href
          const withQuery = `${absolute}?${query}`
          if (withQuery !== relative) urls.push(withQuery)
        } catch { /* keep relative only */ }
        return urls
      }

      // 桌面端页面走 dsh-app://app/ 自定义协议并经主进程转发；用 GET + 查询参数，
      // 避免部分桌面版本对自定义协议 POST body 转发不稳定导致按钮静默失败。
      async function request(params = {}) {
        let lastError
        for (const url of testUrls(params)) {
          try {
            const res = await fetch(url, {
              method: 'GET',
              credentials: 'same-origin',
              cache: 'no-store',
              headers: { Accept: 'application/json' },
            })
            let data
            try { data = await res.json() } catch { throw new Error(`唤醒测试接口返回异常（HTTP ${res.status}）`) }
            if (!data || typeof data !== 'object') throw new Error('唤醒测试接口返回为空')
            if (!res.ok && data.ok !== false) throw new Error(`唤醒测试接口返回异常（HTTP ${res.status}）`)
            return data
          } catch (err) {
            lastError = err
          }
        }
        throw lastError instanceof Error ? lastError : new Error(String(lastError ?? '唤醒测试接口不可达'))
      }

      React.useEffect(() => {
        let stop = false
        void (async () => {
          try {
            const data = await request()
            if (!stop) {
              setState(data)
              if (data.ok === false) setError(data.error || '唤醒测试不可用')
            }
          } catch (err) { if (!stop) setError(messageOf(err)) }
        })()
        return () => { stop = true }
      }, [])

      React.useEffect(() => {
        if (!active) return undefined
        let stop = false
        let timer
        const poll = async () => {
          try {
            const data = await request()
            if (stop) return
            if (data.ok === false) {
              setError(data.error || '唤醒测试不可用')
              setState((prev) => (prev ? { ...prev, active: false } : data))
              return
            }
            setState(data)
            setNow(Date.now())
            setError('')
          } catch (err) {
            if (stop) return
            setError(messageOf(err))
            setState((prev) => (prev ? { ...prev, active: false } : prev))
            return
          }
          if (!stop) timer = setTimeout(() => { void poll() }, 260)
        }
        void poll()
        return () => {
          stop = true
          if (timer !== undefined) clearTimeout(timer)
          const urls = testUrls({ active: '0' })
          void fetch(urls[urls.length - 1], { method: 'GET', credentials: 'same-origin', cache: 'no-store' }).catch(() => {})
        }
      }, [active])

      async function toggle() {
        if (disabled || busy) return
        setBusy(true)
        setError('')
        try {
          if (active) {
            const data = await request({ active: '0' })
            setState(data)
            setNow(Date.now())
          } else {
            const data = await request({ active: '1' })
            if (data.ok === false) {
              setError(data.error || '无法启动唤醒测试')
              setState((prev) => (prev ? { ...prev, active: false } : data))
            } else {
              setState(data)
              setNow(Date.now())
            }
          }
        } catch (err) {
          setError(messageOf(err))
          setState((prev) => (prev ? { ...prev, active: false } : prev))
        } finally {
          setBusy(false)
        }
      }

      const lamps = WAKE_WORD_CONTROLS.map((item) => {
        const last = Number(state?.last?.[item.word] ?? 0)
        const age = now - last
        const lit = active && last > 0 && age >= 0 && age < 1500
        const count = Number(state?.counts?.[item.word] ?? 0)
        return h('div', {
          key: item.key,
          className: lit ? 'pc-kws-lamp is-lit' : 'pc-kws-lamp',
          'data-pc-kws-word': item.word,
          'data-lit': lit ? 'true' : 'false',
          role: 'status',
          'aria-label': `${item.word}${lit ? ' 已命中' : ' 未命中'}，累计 ${count} 次`,
        },
        h('span', { className: 'pc-kws-lamp-led', 'aria-hidden': 'true' }),
        h('span', { className: 'pc-kws-lamp-name' }, item.word),
        h('span', { className: 'pc-kws-lamp-count' }, lit ? `命中 · ${count} 次` : `${count} 次`))
      })

      return h('div', { className: active ? 'pc-kws-test is-active' : 'pc-kws-test', 'data-kws-test-active': active ? 'true' : 'false' },
        h('div', { className: 'pc-kws-test-head' },
          h('span', { className: 'pc-field-label' }, '本地唤醒词测试灯'),
          h('button', {
            type: 'button',
            className: active ? 'pc-button pc-kws-stop' : 'pc-button',
            'data-pc-action': 'toggle-kws-test',
            'aria-pressed': active ? 'true' : 'false',
            disabled: busy || disabled,
            onClick: () => { void toggle() },
          }, busy ? '处理中…' : active ? '停止试听（监听中）' : '开始试听测试')),
        h('p', { className: 'pc-hint' },
          '使用已保存的阈值，在本机麦克风前依次说「大肥鱼」「参谋长」「狗头参谋」，命中的词会亮灯并计数；只做本地 KWS 试听，不触发对话、不发送提示词、不写会话。若某个词不亮，把它的拉条调低，点底部「保存」后再测。'),
        h('div', { className: 'pc-kws-lamps', role: 'group', 'aria-label': '唤醒词实时命中灯' }, lamps),
        h('p', { className: active ? 'pc-kws-state is-on' : 'pc-kws-state', role: 'status' },
          active ? '试听中：请说话…（离开设置页或停止按钮会自动关闭测试麦克风）' : '试听未开始'),
        error ? h('p', { className: 'pc-error', role: 'alert' }, error) : null)
    }

    // ── 设置分区 ────────────────────────────────────────────────────────────────

    function PersonalCoreSection(props) {
      const settings = props.settings
      const remote = props.remote

      const [phase, setPhase] = React.useState('loading')
      const [revision, setRevision] = React.useState(0)
      const [form, setForm] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState('')
      const [error, setError] = React.useState('')
      const [saveErrors, setSaveErrors] = React.useState([])
      const [diag, setDiag] = React.useState('')
      const [toolQuery, setToolQuery] = React.useState('')
      const [expandedGroups, setExpandedGroups] = React.useState([])

      async function load() {
        try {
          const result = unwrapResult(await settings.describe())
          const namespaces = result && Array.isArray(result.namespaces) ? result.namespaces : []
          const nsView = namespaces.find((item) => item && item.ns === NS)
          if (!nsView) {
            // 只列 ns id（不含任何配置值/密钥），便于判断是未启用还是未暴露配置。
            setDiag(`namespaces: ${namespaces.map((item) => (item && item.ns !== undefined ? item.ns : '?')).join(', ') || '(none)'}`)
            setPhase('unavailable')
            return
          }
          setForm(formFromView(nsView))
          setRevision(typeof nsView.revision === 'number' ? nsView.revision : 0)
          setPhase('ready')
          setError('')
          setSaveErrors([])
        } catch (err) {
          setPhase('error')
          setError(messageOf(err))
        }
      }

      React.useEffect(() => {
        let cancelled = false
        void (async () => { if (!cancelled) await load() })()
        return () => { cancelled = true }
      }, [])

      // 其它入口（原生配置文件、别的窗口）改写本 ns → settings/document-updated 广播 → 重拉镜像。
      React.useEffect(() => {
        if (!remote || typeof remote.$on !== 'function') return undefined
        const off = remote.$on('settings/document-updated', (ns) => {
          if (ns !== NS || busy) return
          void load()
        })
        return typeof off === 'function' ? off : undefined
      }, [busy])

      function patch(key, value) {
        setForm((prev) => (prev ? { ...prev, [key]: value } : prev))
        setNotice('')
      }

      function patchVoice(key, value) {
        setForm((prev) => (prev
          ? { ...prev, voice_chat: { ...normalizeVoiceChat(prev.voice_chat), [key]: value } }
          : prev))
        setNotice('')
      }

      function onSave() {
        if (busy || !form) return
        const errors = validateForm(form)
        if (errors.length > 0) {
          setSaveErrors(errors)
          setNotice('')
          return
        }
        if (typeof settings.mutate !== 'function') {
          setError('当前 DSH 构建缺少 settings.mutate，无法保存（只能读取）。')
          return
        }
        setSaveErrors([])
        setBusy(true)
        setNotice('')
        setError('')
        const ops = buildSaveOps(form)
        let pending
        try {
          pending = settings.mutate(NS, ops, revision)
        } catch (err) {
          setBusy(false)
          setError(`保存失败：${messageOf(err)}`)
          return
        }
        // 先解包信封再分派：unwrapResult 抛错必须进错误分支（放在成功回调里会变成未处理拒绝）。
        Promise.resolve(pending).then((raw) => unwrapResult(raw)).then(
          (response) => {
            setBusy(false)
            if (response && typeof response === 'object' && response.value && typeof response.value === 'object') {
              setForm(formFromView(response))
              setRevision(typeof response.revision === 'number' ? response.revision : revision + 1)
            } else {
              // 返回值不含镜像时不臆造 revision，直接重读权威值。
              void load()
            }
            setNotice('已保存。新会话或浮窗重载后生效。')
          },
          (err) => {
            setBusy(false)
            if (isConflictError(err)) {
              // 冲突：重拉镜像覆盖本地草稿，不静默覆盖他人修改。
              void load().then(() => setNotice('设置已在别处修改，已重新加载，请确认后再保存。'))
              return
            }
            setError(`保存失败：${messageOf(err)}`)
          },
        )
      }

      if (phase === 'loading') {
        return h('div', { className: 'pc-set' }, h('p', { className: 'pc-muted' }, '正在读取 personal-core 配置…'))
      }
      if (phase === 'unavailable') {
        return h('div', { className: 'pc-set' },
          h('p', { className: 'pc-banner', role: 'status' }, '宿主没有暴露 personal-core 配置命名空间：插件可能未启用，或当前 DSH 构建不支持在设置页编辑。'),
          diag ? h('p', { className: 'pc-muted pc-diag' }, diag) : null)
      }
      if (phase === 'error') {
        return h('div', { className: 'pc-set' },
          h('p', { className: 'pc-error', role: 'alert' }, `读取设置失败：${error}`),
          h('button', { type: 'button', className: 'pc-button', onClick: () => { void load() } }, '重试'))
      }
      if (!form) {
        return h('div', { className: 'pc-set' }, h('p', { className: 'pc-muted' }, '暂无配置。'))
      }

      const disabled = busy
      // 真实工具面来自 host 扫描（tools_catalog）；尚未扫描时回落到内置 13 项，
      // 面板不因宿主缺席而空白。分组/搜索只影响展示，保存的仍是 disabled_tools。
      const catalog = form.tools_catalog.length > 0
        ? form.tools_catalog
        : TOOL_CATALOG.map((tool) => tool.id)
      const query = toolQuery.trim().toLowerCase()
      const filteredTools = query === ''
        ? catalog
        : catalog.filter((name) => name.toLowerCase().includes(query))
      const toolGroups = groupTools(filteredTools)
      const scannedAt = form.tools_catalog_at !== ''
        ? `扫描于 ${form.tools_catalog_at.replace('T', ' ').slice(0, 16)}`
        : '尚未扫描（重载插件后自动填充）'
      return h('div', { className: 'pc-set' },
        h('header', { className: 'pc-hero' },
          h('h2', { className: 'pc-title' }, LABEL),
          h('p', { className: 'pc-intro' }, '参谋长（personal core）的身份注入、记忆、工作区与工具开关。保存后写入 personal-core 配置，不需要重启 DSH；新会话或浮窗重载后生效。')),
        h('div', { className: 'pc-grid' },
          textField({
            field: 'assistant_workspace',
            label: fieldLabel('参谋长工作区', 'assistant_workspace'),
            value: form.assistant_workspace,
            hint: '该目录下的会话会被注入参谋长身份（身份注入范围为「仅参谋长工作区」时）。',
            wide: true,
            disabled,
            onChange: (value) => patch('assistant_workspace', value),
          }),
          selectField({
            field: 'identity_scope',
            label: fieldLabel('身份注入范围', 'identity_scope'),
            value: form.identity_scope,
            options: [
              { value: 'assistant', label: '仅参谋长工作区 · assistant' },
              { value: 'all', label: '所有 Agent 会话 · all' },
            ],
            hint: '「所有会话」会对每个 Agent 会话注入参谋长身份，慎用。',
            disabled,
            onChange: (value) => patch('identity_scope', value),
          }),
          numberField({
            field: 'memory_boot_chars',
            label: fieldLabel('记忆注入上限（字符）', 'memory_boot_chars'),
            value: form.memory_boot_chars,
            min: LIMITS.memory_boot_chars.min,
            max: LIMITS.memory_boot_chars.max,
            hint: '会话首次 assembly 时记忆段落最多截取的字符数（200–20000）。',
            disabled,
            onChange: (value) => patch('memory_boot_chars', value),
          }),
          numberField({
            field: 'max_recall',
            label: fieldLabel('回忆条数上限', 'max_recall'),
            value: form.max_recall,
            min: LIMITS.max_recall.min,
            max: LIMITS.max_recall.max,
            hint: 'assistant_recall 缺省返回条数（1–20）。',
            disabled,
            onChange: (value) => patch('max_recall', value),
          })),
        h('div', { className: 'pc-toggles' },
          toggleField({
            field: 'auto_create_assistant_workspace',
            label: fieldLabel('自动创建参谋长工作区', 'auto_create_assistant_workspace'),
            checked: form.auto_create_assistant_workspace,
            hint: '插件加载时自动创建目录并注册 DSH 工作区。',
            disabled,
            onChange: (value) => patch('auto_create_assistant_workspace', value),
          }),
          toggleField({
            field: 'ui_always_on_top',
            label: fieldLabel('浮窗置顶', 'ui_always_on_top'),
            checked: form.ui_always_on_top,
            hint: '参谋长独立浮窗启动时保持置顶（浮窗半消费该项）。',
            disabled,
            onChange: (value) => patch('ui_always_on_top', value),
          }),
          toggleField({
            field: 'allow_exec',
            label: fieldLabel('允许参谋长执行命令', 'allow_exec'),
            checked: form.allow_exec,
            hint: '默认关闭：参谋长会话的 pwsh/终端类工具被隐藏并在执行层阻断。开启后仅「不追加该类限制」，仍受会话沙箱与审批策略约束。',
            disabled,
            onChange: (value) => patch('allow_exec', value),
          })),
        h('section', { className: 'pc-lan', 'aria-label': '局域网调度' },
          h('div', { className: 'pc-tools-head' },
            h('span', { className: 'pc-field-label' }, fieldLabel('局域网调度', 'lan')),
            h('span', { className: 'pc-hint' },
              '只读走协调者的 3091 状态面板；写口走 3093（需协调者部署 http-write-api 并配置 token）。token 不在本页回显：填宿主凭据名，由 ctx.credentials 解析；留空=不启用写口。')),
          h('div', { className: 'pc-toggles' },
            toggleField({
              field: 'lan_enabled',
              label: fieldLabel('启用局域网工具', 'lan.enabled'),
              checked: form.lan_enabled,
              hint: '关闭后 assistant_lan 不再注册（本页设置保留）。',
              disabled,
              onChange: (value) => patch('lan_enabled', value),
            }),
            toggleField({
              field: 'lan_allow_write',
              label: fieldLabel('允许提交任务（写口）', 'lan.allow_write'),
              checked: form.lan_allow_write,
              hint: '开启后参谋长可向协调者提交/撤销任务；需 token_ref 有值。默认只读。',
              disabled,
              onChange: (value) => patch('lan_allow_write', value),
            })),
          h('div', { className: 'pc-grid' },
            textField({
              field: 'lan_token_ref',
              label: fieldLabel('写口 token 凭据名', 'lan.token_ref'),
              value: form.lan_token_ref,
              hint: '例：LAN_SCHED_TOKEN；值为凭据内容，不写进配置文件。',
              wide: true,
              disabled,
              onChange: (value) => patch('lan_token_ref', value),
            }),
            textField({
              field: 'lan_base_url',
              label: fieldLabel('协调者面板地址', 'lan.base_url'),
              value: form.lan_base_url,
              hint: '例：http://192.168.3.23:3091（只读状态）。',
              wide: true,
              disabled,
              onChange: (value) => patch('lan_base_url', value),
            }),
            textField({
              field: 'lan_write_base_url',
              label: fieldLabel('写口地址（可空）', 'lan.write_base_url'),
              value: form.lan_write_base_url,
              hint: '空=按面板主机名推导 :3093。',
              wide: true,
              disabled,
              onChange: (value) => patch('lan_write_base_url', value),
            }),
            numberField({
              field: 'lan_timeout_ms',
              label: fieldLabel('面板超时（毫秒）', 'lan.timeout_ms'),
              value: form.lan_timeout_ms,
              min: 500,
              max: 60000,
              hint: '只读状态请求超时。',
              disabled,
              onChange: (value) => patch('lan_timeout_ms', value),
            }),
            numberField({
              field: 'lan_write_timeout_ms',
              label: fieldLabel('写口超时（毫秒）', 'lan.write_timeout_ms'),
              value: form.lan_write_timeout_ms,
              min: 1000,
              max: 120000,
              hint: '提交/查询任务请求超时。',
              disabled,
              onChange: (value) => patch('lan_write_timeout_ms', value),
            }))),
        h('section', { className: 'pc-lan', 'aria-label': '跨会话' },
          h('div', { className: 'pc-tools-head' },
            h('span', { className: 'pc-field-label' }, fieldLabel('跨会话', 'session_send')),
            h('span', { className: 'pc-hint' },
              '参谋长 / 任意第一层会话可以读取任意会话最近几轮、并经用户确认后代传一条文本（assistant_session_read / assistant_session_send）。目标全局可见，不限制工作区；真投递会加「来自参谋长会话…非用户本人输入」标记、写审计并限流（同一目标 60 秒最多 3 条）。')),
          h('div', { className: 'pc-toggles' },
            toggleField({
              field: 'session_send_enabled',
              label: fieldLabel('允许跨会话投递', 'session_send_enabled'),
              checked: form.session_send_enabled,
              hint: '关闭后 assistant_session_send 直接拒绝（只读的 assistant_session_read 不受影响）。',
              disabled,
              onChange: (value) => patch('session_send_enabled', value),
            }),
            toggleField({
              field: 'session_send_confirm',
              label: fieldLabel('投递需要用户确认', 'session_send_confirm'),
              checked: form.session_send_confirm,
              hint: '开启（推荐）：真投递必须带 confirmed_by_user=true。关闭后模型可直接投递，仍建议先 dry-run。',
              disabled,
              onChange: (value) => patch('session_send_confirm', value),
            }))),
        h('section', { className: 'pc-lan pc-voice', 'aria-label': '语音对话' },
          h('div', { className: 'pc-tools-head' },
            h('span', { className: 'pc-field-label' }, fieldLabel('语音对话（豆包听/说 · 参谋长回答）', 'voice_chat')),
            h('span', { className: 'pc-hint' },
              '独立语音模式：浮球面板新增「语音对话」按钮，并按下方热键全局开始/停止；不改现有微信语音热键。豆包流式语音识别 2.0 负责听，参谋长回答，豆包语音合成 2.0 负责播报。保存配置后点「保存密钥」写入 DSH 凭据（可填新版 API Key，或继续用旧版控制台 APP ID + Access Token）。')),
          h('div', { className: 'pc-toggles' },
            toggleField({
              field: 'voice_chat_enabled',
              label: fieldLabel('启用语音对话', 'voice_chat.enabled'),
              checked: form.voice_chat.enabled === true,
              hint: '默认关闭。需同时保存密钥；配置/密钥不全时不会打开麦克风或产生调用。',
              disabled,
              onChange: (value) => patchVoice('enabled', value),
            }),
            toggleField({
              field: 'voice_chat_tts_enabled',
              label: fieldLabel('语音播报（豆包 TTS 2.0）', 'voice_chat.tts_enabled'),
              checked: form.voice_chat.tts_enabled !== false,
              hint: '关闭后仅识别并发送文字，不播报；需要火山账号已开通豆包语音合成模型 2.0。',
              disabled,
              onChange: (value) => patchVoice('tts_enabled', value),
            })),
          h('div', { className: 'pc-grid' },
            selectField({
              field: 'voice_chat_auth_mode',
              label: fieldLabel('控制台认证方式', 'voice_chat.auth_mode'),
              value: form.voice_chat.auth_mode,
              options: [
                { value: 'legacy', label: '旧版控制台 · APP ID + Access Token（兼容当前 Key 文件）' },
                { value: 'api_key', label: '新版控制台 · X-Api-Key' },
              ],
              hint: '两种鉴权不通用；与密钥文件/控制台一致即可。新版仅需一个 API Key。',
              disabled,
              onChange: (value) => patchVoice('auth_mode', value),
            }),
            textField({
              field: 'voice_chat_hotkey',
              label: fieldLabel('独立语音对话热键', 'voice_chat.hotkey'),
              value: form.voice_chat.hotkey,
              hint: 'Electron accelerator，例 CommandOrControl+Alt+V；留空=不注册全局热键，只用面板按钮。右 Ctrl / 右 Alt 不变。',
              disabled,
              onChange: (value) => patchVoice('hotkey', value),
            }),
            selectField({
              field: 'voice_chat_asr_resource',
              label: fieldLabel('豆包 ASR 2.0 资源', 'voice_chat.asr_resource_id'),
              value: form.voice_chat.asr_resource_id,
              options: [
                { value: 'volc.seedasr.sauc.duration', label: '小时版 · volc.seedasr.sauc.duration' },
                { value: 'volc.seedasr.sauc.concurrent', label: '并发版 · volc.seedasr.sauc.concurrent' },
              ],
              disabled,
              onChange: (value) => patchVoice('asr_resource_id', value),
            }),
            textField({
              field: 'voice_chat_tts_voice',
              label: fieldLabel('豆包 TTS 音色', 'voice_chat.tts_voice'),
              value: form.voice_chat.tts_voice,
              hint: '默认 zh_female_vv_uranus_bigtts（TTS 2.0）；需为账号可用的音色 ID。',
              disabled,
              onChange: (value) => patchVoice('tts_voice', value),
            }),
            textField({
              field: 'voice_chat_asr_app_id',
              label: fieldLabel('ASR API ID / APP ID（仅旧版认证）', 'voice_chat.asr_app_id'),
              value: form.voice_chat.asr_app_id,
              hint: '旧版流式语音识别应用的 API ID / APP ID；新版 API Key 模式留空。',
              disabled: disabled || form.voice_chat.auth_mode !== 'legacy',
              onChange: (value) => patchVoice('asr_app_id', value),
            }),
            textField({
              field: 'voice_chat_tts_app_id',
              label: fieldLabel('TTS APP ID（仅旧版认证）', 'voice_chat.tts_app_id'),
              value: form.voice_chat.tts_app_id,
              hint: '旧版「语音合成」应用的 APP ID；与 ASR 应用可以不同。新版模式留空。',
              disabled: disabled || form.voice_chat.auth_mode !== 'legacy',
              onChange: (value) => patchVoice('tts_app_id', value),
            })),
          h(VoiceCredentialPanel, { remote, authMode: form.voice_chat.auth_mode }),
          h(WakeThresholdPanel, {
            thresholds: normalizeVoiceChat(form.voice_chat).wake_thresholds,
            disabled,
            onChange: (key, value) => patchVoice('wake_thresholds', {
              ...normalizeVoiceChat(form.voice_chat).wake_thresholds,
              [key]: value,
            }),
            onReset: () => patchVoice('wake_thresholds', { ...VOICE_CHAT_DEFAULTS.wake_thresholds }),
          }),
          h('div', { className: 'pc-tools-head' },
            h('span', { className: 'pc-field-label' }, fieldLabel('连续说话分段合并', 'voice_chat.merge_*')),
            h('span', { className: 'pc-hint' }, '默认开启：静默窗内连续几句先合并成一条再提交，避免半句抢答；关闭=旧逐段即时提交。退下/打断/提问卡/停止等规则不变。')),
          h('div', { className: 'pc-toggles' },
            toggleField({
              field: 'voice_chat_merge_enabled',
              label: fieldLabel('合并连续语音', 'voice_chat.merge_enabled'),
              checked: form.voice_chat.merge_enabled !== false,
              hint: '关掉后恢复每段即提交（回退开关）；默认开启。',
              disabled,
              onChange: (value) => patchVoice('merge_enabled', value),
            })),
          h('div', { className: 'pc-grid' },
            numberField({
              field: 'voice_chat_merge_quiet_ms',
              label: fieldLabel('静默合并窗（毫秒）', 'voice_chat.merge_quiet_ms'),
              value: form.voice_chat.merge_quiet_ms,
              min: VOICE_MERGE_LIMITS.merge_quiet_ms.min,
              max: VOICE_MERGE_LIMITS.merge_quiet_ms.max,
              hint: '默认 1000；每收到新一段就重新计时，窗口内保持等待。',
              disabled: disabled || form.voice_chat.merge_enabled === false,
              onChange: (value) => patchVoice('merge_quiet_ms', value),
            }),
            numberField({
              field: 'voice_chat_merge_max_ms',
              label: fieldLabel('最长等待上限（毫秒）', 'voice_chat.merge_max_ms'),
              value: form.voice_chat.merge_max_ms,
              min: VOICE_MERGE_LIMITS.merge_max_ms.min,
              max: VOICE_MERGE_LIMITS.merge_max_ms.max,
              hint: '默认 9000；从第一段起算，到点强制提交并记录 reason=maxWait。',
              disabled: disabled || form.voice_chat.merge_enabled === false,
              onChange: (value) => patchVoice('merge_max_ms', value),
            }),
            numberField({
              field: 'voice_chat_merge_max_chars',
              label: fieldLabel('最大合并字数', 'voice_chat.merge_max_chars'),
              value: form.voice_chat.merge_max_chars,
              min: VOICE_MERGE_LIMITS.merge_max_chars.min,
              max: VOICE_MERGE_LIMITS.merge_max_chars.max,
              hint: '默认 600；超出即提交当前批（不截断），记录 reason=too_long。',
              disabled: disabled || form.voice_chat.merge_enabled === false,
              onChange: (value) => patchVoice('merge_max_chars', value),
            })),
          h(WakeKeywordTestPanel, { disabled: busy })),
        h('section', { className: 'pc-tools', 'aria-label': '工具开关' },
          h('div', { className: 'pc-tools-head' },
            h('span', { className: 'pc-field-label' }, fieldLabel('工具开关', 'disabled_tools')),
            h('span', { className: 'pc-hint' },
              `共 ${catalog.length} 个工具 · 已关闭 ${form.disabled_tools.length} 个 · ${scannedAt}。按大类开关：每个大类对应一个插件注册的一组工具（分组只是展示归类，不是 DSH 官方分类）；点击右侧按钮整组开关，点「明细」可单独勾选。保存后对参谋长会话生效（已打开会话从下一个 turn 起可见）。`)),
          h('input', {
            type: 'search',
            className: 'pc-input pc-tools-search',
            placeholder: '搜索工具名…',
            value: toolQuery,
            disabled,
            'aria-label': '搜索工具',
            'data-pc-field': 'tool-search',
            spellCheck: false,
            onChange: (event) => setToolQuery(event?.target?.value ?? ''),
          }),
          toolGroups.length === 0
            ? h('p', { className: 'pc-muted' }, '没有匹配的工具名。')
            : h('div', { className: 'pc-tools-scroll' },
              toolGroups.map((group) => {
                const ids = group.tools
                const offCount = ids.filter((id) => form.disabled_tools.includes(id)).length
                const allOff = offCount === ids.length
                const state = allOff ? 'off' : offCount > 0 ? 'partial' : 'on'
                const open = toolQuery.trim() !== '' || expandedGroups.includes(group.title)
                return h('div', { key: group.title, className: `pc-tool-group is-${state}` },
                  h('div', { className: 'pc-tool-group-head' },
                    h('span', { className: 'pc-tool-group-title' }, group.title),
                    h('span', { className: 'pc-tool-group-count' }, `${ids.length} 个工具`),
                    h('span', { className: 'pc-tool-group-state' }, allOff ? '关' : offCount > 0 ? `关 ${offCount}` : '开'),
                    group.note ? h('span', { className: 'pc-tool-group-note' }, group.note) : null,
                    h('button', {
                      type: 'button',
                      className: `pc-group-switch is-${state}`,
                      disabled,
                      'data-pc-group': group.title,
                      title: allOff ? '开启该大类的全部工具' : '关闭该大类的全部工具',
                      onClick: () => patch('disabled_tools', allOff
                        ? form.disabled_tools.filter((name) => !ids.includes(name))
                        : Array.from(new Set([...form.disabled_tools, ...ids]))),
                    }, allOff ? '全部开启' : '全部关闭'),
                    h('button', {
                      type: 'button',
                      className: 'pc-link-button',
                      disabled,
                      'data-pc-group-toggle': group.title,
                      onClick: () => setExpandedGroups((prev) => (prev.includes(group.title)
                        ? prev.filter((title) => title !== group.title)
                        : [...prev, group.title])),
                    }, open ? '收起明细' : '明细')),
                  open
                    ? h('div', { className: 'pc-tool-grid' },
                      ids.map((id) => {
                        const enabled = !form.disabled_tools.includes(id)
                        const label = labelForTool(id)
                        return h('label', {
                          key: id,
                          className: enabled ? 'pc-tool-row is-on' : 'pc-tool-row',
                          title: id,
                        },
                          h('input', {
                            type: 'checkbox',
                            className: 'pc-tool-check',
                            checked: enabled,
                            disabled,
                            'data-pc-tool': id,
                            onChange: (event) => {
                              const next = event?.target?.checked === true
                              patch('disabled_tools', next
                                ? form.disabled_tools.filter((name) => name !== id)
                                : [...form.disabled_tools, id])
                            },
                          }),
                          h('span', { className: 'pc-tool-name' }, label),
                          label !== id ? h('code', { className: 'pc-tool-id' }, id) : null)
                      }))
                    : null)
              }))),
        saveErrors.length > 0
          ? h('div', { className: 'pc-error-block', role: 'alert' },
            saveErrors.map((message) => h('p', { key: message, className: 'pc-error' }, message)))
          : null,
        error ? h('p', { className: 'pc-error', role: 'alert' }, error) : null,
        notice ? h('p', { className: 'pc-saved', role: 'status' }, notice) : null,
        h('div', { className: 'pc-actions' },
          h('button', {
            type: 'button',
            className: 'pc-button pc-primary',
            'data-pc-action': 'save',
            disabled,
            onClick: onSave,
          }, busy ? '保存中…' : '保存')))
    }

    const style = `
/* personal-core settings section — theme tokens only, pc- prefixed classes */
.pc-set { display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 720px; min-width: 0; box-sizing: border-box; color: inherit; }
.pc-set p { margin: 0; color: color-mix(in srgb, currentColor 68%, transparent); font-size: 13px; line-height: 1.5; }
.pc-set h2 { margin: 0; }
.pc-hero { display: flex; flex-direction: column; gap: 4px; padding: 2px 0 4px; }
.pc-title { margin: 0; font-size: 22px; font-weight: 650; letter-spacing: -0.02em; line-height: 1.25; }
.pc-intro { margin: 0; font-size: 13px; line-height: 1.5; color: color-mix(in srgb, currentColor 62%, transparent); }
.pc-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px 16px; align-items: start; min-width: 0; }
.pc-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: 12px; }
.pc-field-wide { grid-column: 1 / -1; }
.pc-field-label { font-size: 12.5px; font-weight: 500; line-height: 1.4; color: color-mix(in srgb, currentColor 84%, transparent); overflow-wrap: anywhere; }
.pc-input {
  box-sizing: border-box; width: 100%; min-width: 0;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 9px;
  background: color-mix(in srgb, currentColor 2.5%, transparent); color: inherit;
  font: inherit; font-size: 12.5px; line-height: 1.45; padding: 7px 10px;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
.pc-input:focus { outline: none; border-color: var(--dsw-alias-button-info-fill, #2f6fed); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-button-info-fill, #2f6fed) 15%, transparent); }
.pc-textarea { resize: vertical; min-height: 68px; font-family: inherit; }
.pc-textarea:disabled { opacity: 0.6; }
.pc-select-wrap { position: relative; display: block; min-width: 0; }
.pc-select-wrap::after {
  content: ''; position: absolute; right: 13px; top: 50%; width: 6px; height: 6px;
  border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor;
  transform: translateY(-70%) rotate(45deg); opacity: 0.5; pointer-events: none;
}
.pc-select-wrap select.pc-input { appearance: none; -webkit-appearance: none; padding-right: 30px; cursor: pointer; background-color: var(--dsw-alias-bg-overlay, rgba(127, 127, 127, 0.08)); }
.pc-select-wrap option { background-color: var(--dsw-alias-bg-overlay, #ffffff); color: var(--dsw-alias-label-primary, #1f2329); }
.pc-hint { font-size: 11px; line-height: 1.5; color: color-mix(in srgb, currentColor 56%, transparent); }
.pc-toggles { display: flex; flex-direction: column; gap: 12px; border: 1px solid color-mix(in srgb, currentColor 9%, transparent); border-radius: 14px; padding: 14px 16px; }
.pc-lan { display: flex; flex-direction: column; gap: 12px; border: 1px solid color-mix(in srgb, currentColor 9%, transparent); border-radius: 14px; padding: 14px 16px; min-width: 0; }
.pc-lan .pc-toggles { border: 0; border-radius: 0; padding: 0; }
.pc-toggle-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; min-width: 0; }
.pc-toggle-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.pc-switch {
  width: 40px; height: 24px; border-radius: 999px; border: 0; padding: 0; flex: none; margin-top: 2px;
  background: color-mix(in srgb, currentColor 18%, transparent); position: relative;
  cursor: pointer; transition: background 160ms ease;
}
.pc-switch:hover:not(:disabled) { background: color-mix(in srgb, currentColor 26%, transparent); }
.pc-switch::after {
  content: ''; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px;
  border-radius: 50%; background: var(--dsw-static-neutral-bluish-00, #fff);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2); transition: transform 140ms ease;
}
.pc-switch.is-on { background: var(--dsw-alias-button-info-fill, #2f6fed); }
.pc-switch.is-on::after { transform: translateX(16px); }
.pc-switch:focus-visible { outline: 2px solid var(--dsw-alias-button-info-fill, #2f6fed); outline-offset: 2px; }
.pc-switch:disabled { opacity: 0.55; cursor: default; }
.pc-tools { display: flex; flex-direction: column; gap: 10px; border: 1px solid color-mix(in srgb, currentColor 9%, transparent); border-radius: 14px; padding: 14px 16px; }
.pc-tools-head { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.pc-tools-search { flex: none; }
.pc-tools-scroll { display: flex; flex-direction: column; gap: 12px; max-height: 420px; overflow: auto; padding-right: 4px; }
.pc-tool-group { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid color-mix(in srgb, currentColor 9%, transparent); border-radius: 11px; background: color-mix(in srgb, currentColor 1.5%, transparent); }
.pc-tool-group.is-off { opacity: 0.8; }
.pc-tool-group-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.pc-tool-group-title { font-size: 13px; font-weight: 600; letter-spacing: 0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pc-tool-group-count { margin-right: auto; font-size: 11.5px; color: color-mix(in srgb, currentColor 55%, transparent); white-space: nowrap; }
.pc-tool-group-note { flex-basis: 100%; font-size: 11px; color: color-mix(in srgb, currentColor 50%, transparent); }
.pc-tool-group-state { font-size: 11px; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, currentColor 7%, transparent); color: color-mix(in srgb, currentColor 66%, transparent); white-space: nowrap; }
.pc-tool-group.is-off .pc-tool-group-state { background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d92d20) 12%, transparent); color: var(--dsw-alias-state-error-primary, #d92d20); }
.pc-group-switch { border: 1px solid color-mix(in srgb, currentColor 18%, transparent); background: none; color: inherit; border-radius: 7px; padding: 4px 10px; font: inherit; font-size: 11.5px; line-height: 1.2; cursor: pointer; white-space: nowrap; }
.pc-group-switch:hover:not(:disabled) { background: color-mix(in srgb, currentColor 6%, transparent); }
.pc-group-switch.is-off { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d92d20) 35%, transparent); color: var(--dsw-alias-state-error-primary, #d92d20); }
.pc-link-button { border: none; background: none; color: color-mix(in srgb, currentColor 62%, transparent); font: inherit; font-size: 11.5px; cursor: pointer; padding: 2px 4px; text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }
.pc-link-button:hover:not(:disabled) { color: inherit; }
.pc-group-switch:disabled, .pc-link-button:disabled { opacity: 0.55; cursor: default; }
.pc-voice-credentials { display: flex; flex-direction: column; gap: 8px; padding-top: 2px; }
.pc-secret-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pc-secret-row .pc-input { flex: 1 1 240px; }
.pc-cred-state { font-size: 11.5px; color: color-mix(in srgb, currentColor 58%, transparent); white-space: nowrap; }
.pc-cred-state.is-on { color: var(--dsw-alias-state-success-primary, #12b76a); }
.pc-cred-actions { display: flex; justify-content: flex-start; }
.pc-kws-tuning { display: flex; flex-direction: column; gap: 10px; padding-top: 8px; margin-top: 4px; border-top: 1px dashed color-mix(in srgb, currentColor 12%, transparent); }
.pc-kws-head, .pc-kws-test-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.pc-kws-slider { display: grid; grid-template-columns: 128px minmax(0, 1fr); align-items: center; column-gap: 12px; row-gap: 2px; font-size: 12px; }
.pc-kws-slider-name { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-weight: 550; white-space: nowrap; }
.pc-kws-slider-value { font-variant-numeric: tabular-nums; font-size: 11.5px; padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, currentColor 8%, transparent); }
.pc-kws-slider input[type="range"] { width: 100%; accent-color: var(--dsw-alias-button-info-fill, #2f6fed); cursor: pointer; }
.pc-kws-slider input[type="range"]:disabled { opacity: 0.5; cursor: default; }
.pc-kws-slider-hint { grid-column: 2; font-size: 10.5px; line-height: 1.4; color: color-mix(in srgb, currentColor 52%, transparent); }
.pc-kws-test { display: flex; flex-direction: column; gap: 10px; padding: 12px; margin-top: 2px; border: 1px solid color-mix(in srgb, currentColor 11%, transparent); border-radius: 12px; background: color-mix(in srgb, currentColor 2.5%, transparent); }
.pc-kws-test.is-active { border-color: #22d3ee; background: color-mix(in srgb, #22d3ee 7%, transparent); box-shadow: 0 0 0 1px rgba(34, 211, 238, 0.2), 0 0 18px rgba(34, 211, 238, 0.12); }
.pc-kws-test-head .pc-button { padding: 6px 10px; font-size: 12px; }
.pc-kws-stop { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d92d20) 55%, transparent); color: var(--dsw-alias-state-error-primary, #d92d20); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d92d20) 14%, transparent); font-weight: 600; }
.pc-kws-lamps { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 8px; }
.pc-kws-lamp { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 9px 11px; border-radius: 10px; border: 1px solid color-mix(in srgb, currentColor 14%, transparent); background: color-mix(in srgb, currentColor 3%, transparent); font-size: 12px; font-weight: 550; transition: transform 120ms ease, box-shadow 160ms ease, background 140ms ease, border-color 140ms ease; }
.pc-kws-lamp-led { width: 11px; height: 11px; border-radius: 50%; flex: none; background: color-mix(in srgb, currentColor 22%, transparent); transition: background 120ms ease, box-shadow 140ms ease; }
.pc-kws-lamp-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-kws-lamp-count { font-size: 10.5px; opacity: 0.62; white-space: nowrap; font-variant-numeric: tabular-nums; }
.pc-kws-lamp.is-lit { color: #fff; border-color: #22d3ee; background: linear-gradient(135deg, #0ea5e9, #8b5cf6 55%, #ec4899); box-shadow: 0 0 0 2px rgba(34, 211, 238, 0.25), 0 0 18px rgba(139, 92, 246, 0.55); transform: translateY(-1px); animation: pc-kws-lamp-pulse 620ms ease-in-out infinite alternate; }
.pc-kws-lamp.is-lit .pc-kws-lamp-led { background: #bbf7d0; box-shadow: 0 0 10px 3px rgba(134, 239, 172, 0.95); }
.pc-kws-lamp.is-lit .pc-kws-lamp-count { opacity: 0.95; }
.pc-kws-state { margin: 0; font-size: 11.5px; color: color-mix(in srgb, currentColor 55%, transparent); }
.pc-kws-state.is-on { color: #22d3ee; font-weight: 600; }
@keyframes pc-kws-lamp-pulse {
  from { box-shadow: 0 0 0 2px rgba(34, 211, 238, 0.2), 0 0 12px rgba(139, 92, 246, 0.45); filter: brightness(1); }
  to { box-shadow: 0 0 0 3px rgba(34, 211, 238, 0.35), 0 0 24px rgba(236, 72, 153, 0.65); filter: brightness(1.12); }
}
.pc-tool-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px 14px; max-height: 240px; overflow: auto; padding: 2px; }
.pc-tool-row {
  display: flex; align-items: center; gap: 8px; min-width: 0;
  padding: 7px 10px; border-radius: 9px; cursor: pointer;
  border: 1px solid color-mix(in srgb, currentColor 8%, transparent);
  background: color-mix(in srgb, currentColor 2%, transparent);
  font-size: 12.5px; line-height: 1.3;
}
.pc-tool-row:hover { border-color: color-mix(in srgb, currentColor 18%, transparent); }
.pc-tool-row:not(.is-on) { opacity: 0.62; }
.pc-tool-check { margin: 0; accent-color: var(--dsw-alias-button-info-fill, #2f6fed); flex: none; }
.pc-tool-name { font-weight: 500; white-space: nowrap; }
.pc-tool-id { margin-left: auto; font-size: 10.5px; opacity: 0.55; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-banner { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border: 1px solid color-mix(in srgb, currentColor 10%, transparent); border-radius: 10px; background: color-mix(in srgb, currentColor 2.5%, transparent); font-size: 12.5px; }
.pc-muted { color: color-mix(in srgb, currentColor 58%, transparent); font-size: 12px; }
.pc-diag { word-break: break-all; }
/* 状态色必须压过上面的 .pc-set p（0,1,1）：orb-quota 曾因 .dsh-orb-set p 覆盖错误色而从未变红，这里显式抬到 (0,2,1)。 */
.pc-set p.pc-error { color: var(--dsw-alias-state-error-primary, #d92d20); }
.pc-error-block { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary, #d92d20) 40%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d92d20) 8%, transparent); }
.pc-set p.pc-saved { color: var(--dsw-alias-state-success-primary, #12b76a); }
.pc-set p.pc-muted { color: color-mix(in srgb, currentColor 58%, transparent); }
.pc-actions { display: flex; justify-content: flex-end; gap: 8px; }
.pc-button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  background: color-mix(in srgb, currentColor 2%, transparent); color: inherit;
  border-radius: 8px; padding: 7px 12px; font: inherit; font-size: 12.5px; font-weight: 500;
  line-height: 1.2; white-space: nowrap; cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease;
}
.pc-button:hover:not(:disabled) { background: color-mix(in srgb, currentColor 6%, transparent); border-color: color-mix(in srgb, currentColor 26%, transparent); }
.pc-button:focus-visible { outline: 2px solid var(--dsw-alias-button-info-fill, #2f6fed); outline-offset: 2px; }
.pc-button:disabled { opacity: 0.5; cursor: default; }
.pc-primary { background: var(--dsw-alias-button-info-fill, #2f6fed); border-color: transparent; color: var(--dsw-alias-label-primary-inverted, #fff); }
.pc-primary:hover:not(:disabled) { background: var(--dsw-alias-button-info-fill, #2f6fed); filter: brightness(1.06); }
@media (max-width: 620px) {
  .pc-grid { grid-template-columns: 1fr; }
  .pc-toggle-row { flex-direction: column; }
}
`

    // ── 注册 ────────────────────────────────────────────────────────────────────

    function apply(ctx) {
      // 降级容错（任务书 §要交付）：settings 服务缺席（旧 build / headless）→ 不注册不报错。
      const remote = ctx && ctx.remote
      if (!remote || !remote.settings || typeof remote.settings.describe !== 'function') return
      // 热重载时重写 <style> 节点，而非「存在即跳过」（避免旧规则残留）。
      let styleNode = document.getElementById('dsh-personal-core-settings-style')
      if (!styleNode) {
        styleNode = document.createElement('style')
        styleNode.id = 'dsh-personal-core-settings-style'
        document.head.append(styleNode)
      }
      styleNode.textContent = style
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: SECTION_ID,
        order: ORDER,
        label: () => LABEL,
        inject: () => ({ settings: remote.settings, remote }),
      }, PersonalCoreSection))
    }

    exports.apply = apply
    exports.inject = ['slots', 'remote', 'remote:settings', 'remote:credentials']
    exports.__pc = {
      NS, SECTION_ID, ORDER, LABEL,
      DEFAULTS, IDENTITY_SCOPES, LIMITS,
      parseNumber, unwrapResult, isConflictError,
      formFromView, buildSaveOps, validateForm,
      VOICE_CHAT_DEFAULTS, VOICE_CHAT_CREDENTIALS, normalizeVoiceChat,
      WAKE_THRESHOLD_RANGE, WAKE_WORD_CONTROLS, clampWakeThreshold, KWS_TEST_URL,
      TOOL_GROUPS, labelForTool, groupTools,
    }
    return module.exports
  },
})
