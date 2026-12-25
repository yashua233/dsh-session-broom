/**
 * dsh-session-broom Web half.
 *
 * The sidebar-footer action owns "clean this session now". A companion in the
 * current conversation's composer dock is the only place uncertain files are
 * put to the user: nothing suspicious is moved until they tick and confirm it.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-broom',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } = React

    const NS = 'dsh-session-broom'
    const POLL_MS = 2000

    const DICT = {
      zh: {
        'footer.label': '清理本会话',
        'footer.hint': '立即扫描并清理当前会话新产生的垃圾；不确定的文件会先问你',
        'footer.busy': '清理中…',
        'footer.noSession': '先打开一个会话',
        'footer.loading': '正在读取会话状态…',
        'footer.cleaned': '已清 {count} 项',
        'footer.nothing': '没有垃圾可清',
        'footer.pending': '待确认 {count} 项',
        'footer.failed': '清理失败',
        'review.title': '本会话有 {count} 个文件不确定是不是垃圾',
        'review.hint': '它们仍原样保留。只勾选你确认要清理的；文件会移到可撤销的回收站。',
        'review.collapsed': '{count} 个文件待确认',
        'review.hoverHint': '鼠标移上来展开',
        'review.selectFile': '选择清理 {name}',
        'review.selectAll': '全选这 {count} 个待确认文件',
        'review.clean': '移到回收站（{count}）',
        'review.keep': '全部保留',
        'review.askAI': '你帮我看看',
        'review.askAIHint': '把这几项发给当前会话的 AI，让它读完给个主意（不会自动删）',
        'review.asked': '已把 {count} 个文件发给 AI，等它回答（看上面的对话）',
        'review.askNone': '没有待确认的文件',
        'review.deepOffer': '常规清理做完了。要不要再做一次深度清理？',
        'review.deepClean': '深度清理',
        'review.deepNo': '不用了',
        'review.deepAsked': '已把深度清理交给 AI，等它动手（看上面的对话）',
        'review.working': '正在处理…',
        'review.loading': '正在读取本会话的新文件…',
        'review.error': '处理失败：{message}',
        'review.counter': '距上次检查后新增 {count} 个文件 · 达到 {threshold} 个自动检索',
        'review.counterOff': '距上次检查后新增 {count} 个文件 · 自动检索已关闭',
        'review.cleaned': '已把 {count} 个文件移到回收站（{size}）',
        'review.kept': '已保留 {count} 个文件',
        'review.undo': '撤销',
        'review.undoing': '正在恢复…',
        'review.restored': '已恢复 {count} 个文件',
        'review.restoredPartial': '已恢复 {count} 个，另有 {skipped} 个留在回收站',
        'review.undoFailed': '撤销失败：{message}',
        'review.dismiss': '知道了',
        'review.autoNote': '达到阈值时只自动清理确定垃圾，其余一定先问你。',
        'settings.title': '会话垃圾清理',
        'settings.hint': '只清理本会话新产生且能确认是垃圾的文件；可疑文件先列出来让你决定。',
        'settings.auto': '自动检索并清理确定垃圾',
        'settings.autoHint': '达到下面的新增文件数就自动扫描。只移动确定垃圾，其余原样保留并询问。',
        'settings.threshold': '新增文件阈值',
        'settings.thresholdHint': '距离上次检查后，工作区新增多少个文件开始自动检索（1–10000）。',
        'settings.retention': '回收站保留天数',
        'settings.retentionHint': '已移入回收站的垃圾超过这个天数才会永久清除（1–365）。',
        'settings.save': '保存设置',
        'settings.saving': '正在保存…',
        'settings.saved': '设置已保存，立即生效。',
        'settings.invalid': '请输入有效范围内的整数。',
        'settings.loading': '正在读取设置…',
        'settings.loadError': '读取设置失败：{message}',
        'settings.trash': '回收站现有 {batches} 批、{files} 个文件，共 {size}。',
        'reason.os_junk': '系统缩略图/元数据垃圾',
        'reason.office_temp': 'Office 临时锁文件',
        'reason.temp_ext': '临时文件碎片',
        'reason.python_cache': 'Python 字节码缓存',
        'reason.editor_swap': '编辑器交换文件',
        'reason.crash_dump': '崩溃转储',
        'reason.project_cache': '可再生成的工程缓存',
        'reason.log': '日志文件',
        'reason.backup': '备份文件',
        'reason.partial_download': '未完成下载',
        'reason.generated_output': '运行产物或剖析数据',
        'reason.temp_name': '临时/调试命名',
        'reason.temp_dir': '位于临时目录',
        'reason.screenshot_name': '疑似临时截图',
        'reason.underscore_temp': '下划线开头的临时脚本或产物',
        'reason.file_busy': '文件仍在写入，暂未移动',
        'reason.move_failed': '移入回收站失败，文件仍在原处',
        'reason.destination_exists': '原位置已有同名文件',
        'reason.trash_file_missing': '回收站副本已不存在',
        'reason.new_file': '新文件',
        'error.cross_origin_blocked': '跨站请求被拦截',
        'error.body_too_large': '请求内容过大',
        'error.invalid_json': '请求格式不正确',
        'error.invalid_session': '缺少会话标识',
        'error.not_tracked': '这个会话当前不在清理追踪中',
        'error.invalid_workspace': '会话的工作目录不可用',
        'error.protected_workspace': '受保护的目录不会纳入清理',
        'error.controller_unavailable': '当前环境拿不到会话控制器，消息没发出去',
        'error.invalid_selection': '要确认的文件列表无效',
        'error.invalid_settings': '设置值无效',
        'error.invalid_path': '文件路径无效',
        'error.protected_path': '受保护的路径不会清理',
        'error.unsafe_file': '只处理普通的单链接文件',
        'error.preexisting_file': '文件早于本次追踪，不会动它',
        'error.unsafe_link': '真实路径超出了会话目录，已跳过',
        'error.copy_verify_failed': '复制后校验不一致，已放弃',
        'error.invalid_batch': '没有可撤销的清理批次',
        'error.batch_not_found': '回收站里找不到这批文件',
        'error.root_changed': '工作目录变了，停止恢复',
        'error.restore_conflict': '有文件没能恢复，仍安全留在回收站',
        'error.trash_file_missing': '回收站里的副本已经不在了',
        'error.internal_error': '插件内部出错',
        'error.disposed': '清理引擎已停止',
      },
      en: {
        'footer.label': 'Clean this session',
        'footer.hint': 'Scan and clean new garbage from this session now; uncertain files are asked about first',
        'footer.busy': 'Cleaning…',
        'footer.noSession': 'Open a session first',
        'footer.loading': 'Reading session status…',
        'footer.cleaned': 'Cleaned {count}',
        'footer.nothing': 'Nothing to clean',
        'footer.pending': '{count} to review',
        'footer.failed': 'Cleanup failed',
        'review.title': '{count} new files may not be garbage',
        'review.hint': 'They are still untouched. Tick only what you confirm should go; files move to a restorable trash.',
        'review.collapsed': '{count} files to review',
        'review.hoverHint': 'Hover to expand',
        'review.selectFile': 'Select {name} for cleanup',
        'review.selectAll': 'Select all {count} files to review',
        'review.clean': 'Move to trash ({count})',
        'review.keep': 'Keep all',
        'review.askAI': 'Ask the model to take a look',
        'review.askAIHint': 'Send these items to the AI in this session for a read-only verdict (no automatic delete)',
        'review.asked': 'Sent {count} files to the AI — see its reply above',
        'review.askNone': 'Nothing to review',
        'review.deepOffer': 'Routine cleanup is done. Do a deep clean as well?',
        'review.deepClean': 'Deep clean',
        'review.deepNo': 'Not now',
        'review.deepAsked': 'Handed the deep clean to the AI — see the conversation above',
        'review.working': 'Working…',
        'review.loading': 'Reading new files in this session…',
        'review.error': 'Could not complete: {message}',
        'review.counter': '{count} new files since last check · auto-scan at {threshold}',
        'review.counterOff': '{count} new files since last check · auto-scan off',
        'review.cleaned': 'Moved {count} files to trash ({size})',
        'review.kept': 'Kept {count} files',
        'review.undo': 'Undo',
        'review.undoing': 'Restoring…',
        'review.restored': 'Restored {count} files',
        'review.restoredPartial': 'Restored {count}; {skipped} remain in trash',
        'review.undoFailed': 'Undo failed: {message}',
        'review.dismiss': 'Dismiss',
        'review.autoNote': 'At the threshold only certain garbage is moved automatically; everything else asks first.',
        'settings.title': 'Session garbage cleanup',
        'settings.hint': 'Only new files from this session that are confirmed garbage are cleaned; suspicious files ask you first.',
        'settings.auto': 'Auto-scan and clean certain garbage',
        'settings.autoHint': 'Scan automatically at the new-file threshold below. Only certain garbage moves; the rest stays and asks.',
        'settings.threshold': 'New-file threshold',
        'settings.thresholdHint': 'How many new workspace files since the last check trigger an automatic scan (1–10000).',
        'settings.retention': 'Trash retention (days)',
        'settings.retentionHint': 'Garbage already in trash is permanently removed after this many days (1–365).',
        'settings.save': 'Save settings',
        'settings.saving': 'Saving…',
        'settings.saved': 'Settings saved and active now.',
        'settings.invalid': 'Enter whole numbers within the allowed ranges.',
        'settings.loading': 'Loading settings…',
        'settings.loadError': 'Could not load settings: {message}',
        'settings.trash': 'Trash holds {batches} batches, {files} files, {size}.',
        'reason.os_junk': 'OS thumbnail or metadata junk',
        'reason.office_temp': 'Office temporary lock file',
        'reason.temp_ext': 'Temporary fragment',
        'reason.python_cache': 'Python bytecode cache',
        'reason.editor_swap': 'Editor swap file',
        'reason.crash_dump': 'Crash dump',
        'reason.project_cache': 'Regenerable project cache',
        'reason.log': 'Log file',
        'reason.backup': 'Backup file',
        'reason.partial_download': 'Incomplete download',
        'reason.generated_output': 'Generated output or profile data',
        'reason.temp_name': 'Temporary or debug name',
        'reason.temp_dir': 'Inside a temporary directory',
        'reason.screenshot_name': 'Possibly temporary screenshot',
        'reason.underscore_temp': 'Underscore-prefixed scratch script or output',
        'reason.file_busy': 'Still being written; not moved yet',
        'reason.move_failed': 'Move to trash failed; file is still in place',
        'reason.destination_exists': 'A file with the same name already exists there',
        'reason.trash_file_missing': 'The copy in trash no longer exists',
        'reason.new_file': 'New file',
        'error.cross_origin_blocked': 'Cross-site request blocked',
        'error.body_too_large': 'Request body too large',
        'error.invalid_json': 'Malformed request',
        'error.invalid_session': 'Missing session id',
        'error.not_tracked': 'This session is not being tracked',
        'error.invalid_workspace': 'The session workspace is unavailable',
        'error.protected_workspace': 'Protected directories are never tracked',
        'error.controller_unavailable': 'The session controller is unavailable; the message was not sent',
        'error.invalid_selection': 'The list of files to confirm is invalid',
        'error.invalid_settings': 'Invalid settings value',
        'error.invalid_path': 'Invalid file path',
        'error.protected_path': 'Protected paths are never cleaned',
        'error.unsafe_file': 'Only regular single-link files are handled',
        'error.preexisting_file': 'The file predates tracking and is left alone',
        'error.unsafe_link': 'The real path is outside the session workspace; skipped',
        'error.copy_verify_failed': 'Copy verification failed; aborted',
        'error.invalid_batch': 'No cleanup batch to undo',
        'error.batch_not_found': 'That batch is not in the trash',
        'error.root_changed': 'The workspace changed; restore stopped',
        'error.restore_conflict': 'Some files could not be restored and stay safe in trash',
        'error.trash_file_missing': 'The trash copies are gone',
        'error.internal_error': 'Internal plugin error',
        'error.disposed': 'The cleanup engine has stopped',
      },
    }

    // 2026-12-25：界面语言自动跟随。正常路径用宿主 ctx.locale（会自动切换并带反应式刷新），
    //   fallback 只在拿不到宿主 locale 时用：看 <html lang>（宿主按当前语言写入，如 zh-CN / en），
    //   没有就退回浏览器语言；除中文外都用英文（和宿主「其它语言回退 en」的规则一致）。
    const detectLocale = () => {
      let tag = ''
      try { tag = (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || '' } catch { /* ignore */ }
      if (!tag) {
        try {
          const nav = typeof navigator !== 'undefined' ? navigator : null
          tag = (nav && ((nav.languages && nav.languages[0]) || nav.language)) || ''
        } catch { /* ignore */ }
      }
      return /^zh\b/i.test(String(tag)) ? 'zh' : 'en'
    }

    const fallback = (key, params) => {
      const dict = DICT[detectLocale()] || DICT.en
      const template = dict[key] ?? DICT.en[key] ?? key
      return String(template).replace(/\{(\w+)\}/g, (_match, name) => params && name in params ? String(params[name]) : `{${name}}`)
    }

    /** 当前界面语言 id（给发给 AI 的中文/英文提示词用）。 */
    const localeTagOf = (locale) => {
      try {
        const active = locale && typeof locale.getSnapshot === 'function' ? locale.getSnapshot()?.active : ''
        if (typeof active === 'string' && active) return active
      } catch { /* ignore */ }
      return detectLocale()
    }

    /**
     * 2026-12-25：宿主的 slot 只在插槽重新渲染时才把新文案送进来；注进来的 t 虽然每次都读
     * 最新语言，组件本身不重渲染就看不到变化。这里直接订阅宿主 locale 的 revision 强制刷新。
     */
    const useLocaleRevision = (locale) => {
      const subscribe = useCallback((listener) => {
        if (locale && typeof locale.subscribe === 'function') return locale.subscribe(listener)
        return () => {}
      }, [locale])
      const read = useCallback(() => {
        try {
          if (locale && typeof locale.getSnapshot === 'function') return Number(locale.getSnapshot()?.revision) || 0
        } catch { /* ignore */ }
        return 0
      }, [locale])
      useSyncExternalStore(subscribe, read, read)
    }

    const formatBytes = (value) => {
      let n = Number(value) || 0
      if (n < 1024) return `${n} B`
      const units = ['KB', 'MB', 'GB', 'TB']
      let i = -1
      do { n /= 1024; i += 1 } while (n >= 1024 && i < units.length - 1)
      return `${n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)} ${units[i]}`
    }

    const reasonText = (t, code) => {
      const key = `reason.${code}`
      const text = t(key)
      return text === key ? t('reason.new_file') : text
    }

    // 服务端错误统一带 error 代码；按代码查词典，查不到才用服务端原话。
    const errorText = (t, error) => {
      const code = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
      if (code && typeof t === 'function') {
        const key = `error.${code}`
        const text = t(key)
        if (text && text !== key) return text
      }
      return String(error && error.message ? error.message : error)
    }

    async function requestJson(url, options) {
      const response = await fetch(url, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...options,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.ok === false) {
        const failure = new Error(data.message || data.error || `HTTP ${response.status}`)
        failure.code = data.error || 'request_failed'
        throw failure
      }
      return data
    }

    const postJson = (url, body) => requestJson(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

    // The footer slot is root-scoped and receives only `wide`. The dock slot
    // is session-scoped, so it publishes the visible session id to this tiny
    // in-module store for the footer action to consume.
    const activeSession = {
      id: null,
      listeners: new Set(),
      subscribe(listener) {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      },
      set(id) {
        if (this.id === id) return
        this.id = id
        for (const listener of [...this.listeners]) listener()
      },
      clear(id) {
        if (this.id !== id) return
        this.id = null
        for (const listener of [...this.listeners]) listener()
      },
    }

    function useActiveSession() {
      return useSyncExternalStore(
        (listener) => activeSession.subscribe(listener),
        () => activeSession.id,
        () => null,
      )
    }

    // 2026-12-25：常规清理做完后（包括「没有垃圾可清」）→ 询问要不要深度清理。
    //   FooterCleanButton 和 ReviewDock 是两个组件，用这个小 store 传话。
    const deepOfferRequests = new Map()
    const deepOfferListeners = new Set()
    const pingDeepOffer = () => { for (const listener of [...deepOfferListeners]) listener() }
    function requestDeepOffer(sessionId) {
      if (!sessionId) return
      deepOfferRequests.set(sessionId, Date.now())
      pingDeepOffer()
    }
    function clearDeepOffer(sessionId) {
      if (!sessionId || !deepOfferRequests.has(sessionId)) return
      deepOfferRequests.delete(sessionId)
      pingDeepOffer()
    }
    function useDeepOfferRequest(sessionId) {
      return useSyncExternalStore(
        (listener) => { deepOfferListeners.add(listener); return () => deepOfferListeners.delete(listener) },
        () => (sessionId ? deepOfferRequests.get(sessionId) || 0 : 0),
        () => 0,
      )
    }

    const statusEntries = new Map()

    function statusEntry(id) {
      let entry = statusEntries.get(id)
      if (!entry) {
        entry = { data: null, error: null, loading: false, listeners: new Set(), inFlight: null }
        statusEntries.set(id, entry)
      }
      return entry
    }

    function publishStatus(entry) {
      for (const listener of [...entry.listeners]) listener()
    }

    function refreshStatus(id, force = false) {
      if (!id) return Promise.resolve()
      const entry = statusEntry(id)
      if (entry.inFlight) return force ? entry.inFlight.then(() => refreshStatus(id, true)) : entry.inFlight
      entry.loading = true
      publishStatus(entry)
      const pending = requestJson(`/dsh-session-broom/status?sessionId=${encodeURIComponent(id)}`)
        .then((data) => {
          entry.data = data
          entry.error = null
        })
        .catch((error) => {
          entry.error = error
        })
        .finally(() => {
          entry.loading = false
          entry.inFlight = null
          publishStatus(entry)
        })
      entry.inFlight = pending
      return pending
    }

    function useBroomStatus(sessionId) {
      const [snapshot, setSnapshot] = useState({ data: null, error: null, loading: false })
      useEffect(() => {
        if (!sessionId) {
          setSnapshot({ data: null, error: null, loading: false })
          return undefined
        }
        const entry = statusEntry(sessionId)
        const listener = () => setSnapshot({ data: entry.data, error: entry.error, loading: entry.loading })
        entry.listeners.add(listener)
        listener()
        refreshStatus(sessionId)
        const timer = setInterval(() => { refreshStatus(sessionId) }, POLL_MS)
        return () => {
          clearInterval(timer)
          entry.listeners.delete(listener)
        }
      }, [sessionId])
      return snapshot
    }

    const buttonBase = {
      font: 'inherit',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
      lineHeight: 1,
    }

    const visuallyHidden = {
      position: 'absolute',
      width: 1,
      height: 1,
      padding: 0,
      margin: -1,
      overflow: 'hidden',
      clip: 'rect(0, 0, 0, 0)',
      clipPath: 'inset(50%)',
      whiteSpace: 'nowrap',
      border: 0,
    }

    function BroomGlyph({ size = 16 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          fill: 'none',
          'aria-hidden': true,
          style: { display: 'block', flex: 'none' },
        },
        h('path', { d: 'M30.1 6 19.7 16.4', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round' }),
        h('path', { d: 'm18.7 16.4 2.7 2.4', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round', opacity: 0.8 }),
        h('path', {
          d: 'M15.8 18.8 18.8 21.8 13.34 30.48 7.12 24.26Z',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinejoin: 'round',
          fill: 'currentColor',
          fillOpacity: 0.12,
        }),
        h('path', { d: 'm16.4 21.2-5.2 5m6.7-3.4-4.8 6.1', stroke: 'currentColor', strokeWidth: 1.1, strokeLinecap: 'round', opacity: 0.8 }),
        h('path', { d: 'M27.2 21.3c.25 1.45.9 2.1 2.35 2.35-1.45.25-2.1.9-2.35 2.35-.25-1.45-.9-2.1-2.35-2.35 1.45-.25 2.1-.9 2.35-2.35Z', fill: 'currentColor' }),
      )
    }

    function FooterCleanButton(props) {
      const wide = Boolean(props && props.wide)
      const t = typeof props?.t === 'function' ? props.t : fallback
      const locale = props?.locale ?? null
      useLocaleRevision(locale)
      const sessionId = useActiveSession()
      const snapshot = useBroomStatus(sessionId)
      const data = snapshot.data
      const [busy, setBusy] = useState(false)
      const [hover, setHover] = useState(false)
      const [flash, setFlash] = useState(null)
      const timer = useRef(null)
      const alive = useRef(true)

      useEffect(() => {
        alive.current = true
        return () => {
          alive.current = false
          if (timer.current) clearTimeout(timer.current)
        }
      }, [])
      useEffect(() => {
        setFlash(null)
        setBusy(false)
      }, [sessionId])

      const showFlash = useCallback((next, ms) => {
        if (timer.current) clearTimeout(timer.current)
        setFlash(next)
        timer.current = setTimeout(() => {
          if (alive.current) setFlash(null)
        }, ms)
      }, [])

      const pendingCount = Number(data?.pendingCount) || 0
      const tracked = Boolean(data && data.ok && data.tracked)
      const ready = Boolean(sessionId && tracked && !busy)
      const failed = Boolean(flash && flash.kind === 'error')

      const click = useCallback(async () => {
        if (!sessionId || busy || !tracked) return
        setBusy(true)
        try {
          const result = await postJson('/dsh-session-broom/quick-clean', { sessionId })
          await refreshStatus(sessionId, true)
          requestDeepOffer(sessionId)
          if (!alive.current) return
          if (Number(result.cleaned) > 0) showFlash({ kind: 'cleaned', count: Number(result.cleaned) }, 4200)
          else if (Number(result.pendingCount) > 0) showFlash({ kind: 'pending', count: Number(result.pendingCount) }, 3000)
          else showFlash({ kind: 'nothing' }, 2800)
        } catch (error) {
          if (alive.current) showFlash({ kind: 'error', message: errorText(t, error) }, 6000)
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [sessionId, busy, tracked, showFlash])

      let label = t('footer.label')
      let title = t('footer.hint')
      if (!sessionId) title = t('footer.noSession')
      else if (!data) title = snapshot.error ? errorText(t, snapshot.error) : t('footer.loading')
      else if (!tracked) title = data.error ? errorText(t, { code: data.error, message: data.message }) : snapshot.error ? errorText(t, snapshot.error) : t('footer.failed')
      else if (data.counter) {
        const counterText = data.autoEnabled
          ? t('review.counter', { count: data.counter.newFiles, threshold: data.thresholdFiles })
          : t('review.counterOff', { count: data.counter.newFiles })
        title = `${t('footer.hint')} · ${counterText}`
      }
      if (busy) label = t('footer.busy')
      else if (flash?.kind === 'cleaned') label = t('footer.cleaned', { count: flash.count })
      else if (flash?.kind === 'pending') label = t('footer.pending', { count: flash.count })
      else if (flash?.kind === 'nothing') label = t('footer.nothing')
      else if (flash?.kind === 'error') {
        label = t('footer.failed')
        title = flash.message
      }
      // Keep the action name stable so the visible label and the accessible
      // name still start with "清理本会话" while files await confirmation.
      const pendingSuffix = pendingCount > 0 && tracked ? ` · ${t('footer.pending', { count: pendingCount })}` : ''

      const accent = failed
        ? 'var(--dsw-alias-state-error-primary)'
        : busy
          ? 'var(--dsw-alias-brand-primary)'
          : hover && ready
            ? 'var(--dsw-alias-label-primary)'
            : 'var(--dsw-alias-label-secondary)'

      return h(
        'button',
        {
          type: 'button',
          onClick: click,
          disabled: !ready,
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false),
          title,
          'aria-label': `${label}${pendingSuffix}: ${title}`,
          'aria-busy': busy,
          'data-dsh-session-broom': 'footer',
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: wide ? 'flex-start' : 'center',
            gap: 6,
            height: 32,
            minWidth: 32,
            padding: wide ? '0 8px' : 0,
            margin: 0,
            border: 'none',
            borderRadius: 8,
            background: 'transparent',
            color: accent,
            font: 'inherit',
            fontSize: 13,
            lineHeight: 1,
            cursor: ready ? 'pointer' : 'default',
            whiteSpace: 'nowrap',
            opacity: ready || busy ? 1 : 0.58,
            transition: 'color 120ms ease, opacity 120ms ease',
          },
        },
        h(BroomGlyph, { size: 16 }),
        wide ? h('span', null, label) : null,
        wide && pendingSuffix ? h('span', { style: { fontSize: 11.5, fontWeight: 600 } }, pendingSuffix) : null,
      )
    }

    const iconTone = (code) => code === 'review.cleaned' ? 'var(--dsw-alias-state-success-primary)' : code === 'review.error' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-state-warn-primary)'

    function StatusDot({ tone }) {
      return h(
        'svg',
        { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block', flex: 'none', color: tone } },
        h('circle', { cx: 8, cy: 8, r: 6.5, fill: 'currentColor', opacity: 0.16 }),
        h('circle', { cx: 8, cy: 8, r: 2.6, fill: 'currentColor' }),
      )
    }

    function ReviewDock(props) {
      const sessionId = props?.sessionId
      const t = typeof props?.t === 'function' ? props.t : fallback
      const locale = props?.locale ?? null
      useLocaleRevision(locale)
      useLayoutEffect(() => {
        if (sessionId) activeSession.set(sessionId)
        return () => { if (sessionId) activeSession.clear(sessionId) }
      }, [sessionId])

      const snapshot = useBroomStatus(sessionId)
      const data = snapshot.data
      const pending = Array.isArray(data?.pending) ? data.pending : []
      const pendingKey = pending.map((item) => item.path).join('\u0000')
      const [selected, setSelected] = useState(() => new Set())
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState(null)
      const [deepOffer, setDeepOffer] = useState(false)
      const deepRequest = useDeepOfferRequest(sessionId)
      useEffect(() => {
        if (deepRequest) setDeepOffer(true)
      }, [deepRequest])
      // 2026-12-25：待确认面板平时收成一个小条，鼠标移上去（或键盘 focus）才展开完整列表
      const [hovered, setHovered] = useState(false)
      // 2026-12-25：鼠标飞快划过 / 面板还在动的时候 enter/leave 会连着触发，框框会闪。
      //   离开先等 150ms，期间再进来就取消；到点再用 :hover 确认指针是不是真的不在里面了。
      const hoverEl = useRef(null)
      const hoverTimer = useRef(null)
      const cancelHoverTimer = () => { if (hoverTimer.current) { clearTimeout(hoverTimer.current); hoverTimer.current = null } }
      const enterHover = () => { cancelHoverTimer(); setHovered(true) }
      const leaveHover = () => {
        cancelHoverTimer()
        hoverTimer.current = setTimeout(() => {
          hoverTimer.current = null
          const el = hoverEl.current
          try { if (el && el.matches && el.matches(':hover')) return } catch { /* ignore */ }
          try { if (el && el.contains && el.contains(document.activeElement)) return } catch { /* ignore */ }
          setHovered(false)
        }, 150)
      }
      useEffect(() => () => { if (hoverTimer.current) clearTimeout(hoverTimer.current) }, [])
      const showList = pending.length > 0 && hovered
      // 2026-12-25 v0.3.9：卡顿的根子是展开内容在正常文档流里 —— 每帧改高度都要把上方整条对话重新排版，
      //   再加上 scaleY 让文字逐帧重绘、boxShadow 逐帧重光栅。现在改成顶层弹出层（popover，顶层不受容器
      //   overflow 裁剪），不占文档流、不推对话；动画只动 transform / opacity，交给合成器，不触发布局和重绘。
      const popRef = useRef(null)
      const glowRef = useRef(null)
      const popAnim = useRef(null)
      const popMounted = useRef(false)
      const placePopover = () => {
        const el = popRef.current
        const anchor = hoverEl.current
        if (!el || !anchor) return
        const r = anchor.getBoundingClientRect()
        const left = Math.max(8, r.left)
        const width = Math.min(r.right, window.innerWidth - 8) - left
        el.style.left = left + 'px'
        el.style.width = Math.max(240, width) + 'px'
        el.style.bottom = Math.max(8, window.innerHeight - r.top + 8) + 'px'
      }
      useLayoutEffect(() => {
        const el = popRef.current
        if (!el) { popMounted.current = false; return }
        let first = false
        if (!popMounted.current) {
          popMounted.current = true
          first = true
          try { if (typeof el.showPopover === 'function' && !el.matches(':popover-open')) el.showPopover() } catch { /* ignore */ }
          el.style.opacity = '0'
          el.style.visibility = 'hidden'
          el.style.pointerEvents = 'none'
        }
        if (popAnim.current) { try { popAnim.current.cancel() } catch { /* ignore */ } popAnim.current = null }
        if (showList) {
          placePopover()
          el.style.visibility = 'visible'
          el.style.pointerEvents = 'auto'
          el.style.opacity = '1'
          // 果冻回弹：整体从扁到略冲过头再落定（纯 transform，不引起排版）
          const anim = el.animate(
            [
              { transform: 'translateY(16px) scale(0.9, 0.55)', opacity: 0, offset: 0 },
              { transform: 'translateY(-2px) scale(1.018, 1.035)', opacity: 1, offset: 0.62 },
              { transform: 'translateY(0) scale(0.995, 0.992)', opacity: 1, offset: 0.82 },
              { transform: 'translateY(0) scale(1, 1)', opacity: 1, offset: 1 },
            ],
            { duration: 440, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
          )
          popAnim.current = anim
          anim.onfinish = () => { if (popAnim.current === anim) popAnim.current = null }
          const glow = glowRef.current
          if (glow && typeof glow.animate === 'function') {
            glow.animate(
              [{ opacity: 0, offset: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 0, offset: 1 }],
              { duration: 640, easing: 'ease-out' },
            )
          }
        } else if (!first) {
          const anim = el.animate(
            [
              { transform: 'translateY(0) scale(1, 1)', opacity: 1, offset: 0 },
              { transform: 'translateY(10px) scale(0.95, 0.72)', opacity: 0, offset: 1 },
            ],
            { duration: 170, easing: 'cubic-bezier(0.4, 0, 1, 1)' },
          )
          popAnim.current = anim
          anim.onfinish = () => {
            if (popAnim.current !== anim) return
            popAnim.current = null
            el.style.opacity = '0'
            el.style.visibility = 'hidden'
            el.style.pointerEvents = 'none'
          }
        }
      }, [showList, pending.length])
      useEffect(() => {
        if (!showList) return undefined
        const onMove = () => placePopover()
        window.addEventListener('resize', onMove)
        window.addEventListener('scroll', onMove, true)
        return () => { window.removeEventListener('resize', onMove); window.removeEventListener('scroll', onMove, true) }
      }, [showList])
      const noticeTimer = useRef(null)
      const lastBatch = data?.lastBatch

      useEffect(() => {
        setSelected((previous) => {
          const next = new Set()
          for (const path of previous) if (pending.some((item) => item.path === path)) next.add(path)
          return next
        })
      }, [pendingKey])

      useEffect(() => {
        setError('')
      }, [sessionId])

      const showNotice = useCallback((next, ms) => {
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
        setNotice(next)
        if (ms > 0) {
          noticeTimer.current = setTimeout(() => setNotice(null), ms)
        }
      }, [])
      useEffect(() => () => { if (noticeTimer.current) clearTimeout(noticeTimer.current) }, [])

      useEffect(() => {
        if (!lastBatch || !lastBatch.id) return
        if (Date.now() - Number(lastBatch.at || 0) > 15000) return
        showNotice({
          kind: 'cleaned',
          batchId: lastBatch.id,
          count: Number(lastBatch.moved) || 0,
          bytes: Number(lastBatch.bytes) || 0,
        }, 0)
        if (Number(lastBatch.moved) > 0) setDeepOffer(true)
      }, [lastBatch && lastBatch.id])

      const toggle = (path) => {
        if (busy) return
        setSelected((previous) => {
          const next = new Set(previous)
          if (next.has(path)) next.delete(path)
          else next.add(path)
          return next
        })
      }

      const clearSelected = async (paths, keepAll = false) => {
        if (busy) return
        setBusy(true)
        setError('')
        try {
          const result = await postJson('/dsh-session-broom/resolve', {
            sessionId,
            clean: paths,
            ...(keepAll ? { keepAll: true } : {}),
          })
          await refreshStatus(sessionId, true)
          setSelected(new Set())
          if (keepAll) {
            showNotice({ kind: 'kept', count: Number(result.kept) || 0 }, 4500)
          } else if (Number(result.cleaned) > 0) {
            setDeepOffer(true)
          }
        } catch (failure) {
          setError(errorText(t, failure))
        } finally {
          setBusy(false)
        }
      }

      const askAI = async () => {
        if (busy) return
        setBusy(true)
        setError('')
        try {
          const result = await postJson('/dsh-session-broom/ask', { sessionId, locale: localeTagOf(locale) })
          // 点过「你帮我看看」之后就把「要不要深度清理」那行收起来，别让它挂在那儿像没点动
          clearDeepOffer(sessionId)
          setDeepOffer(false)
          if (result && result.sent) showNotice({ kind: 'asked', count: Number(result.count) || pending.length }, 8000)
          else showNotice({ kind: 'askNone', count: 0 }, 3000)
        } catch (failure) {
          setError(errorText(t, failure))
        } finally {
          setBusy(false)
        }
      }

      const deepClean = async () => {
        if (busy) return
        setBusy(true)
        setError('')
        try {
          await postJson('/dsh-session-broom/deep-clean', { sessionId, locale: localeTagOf(locale) })
          clearDeepOffer(sessionId)
          setDeepOffer(false)
          showNotice({ kind: 'deepAsked' }, 8000)
        } catch (failure) {
          setError(errorText(t, failure))
        } finally {
          setBusy(false)
        }
      }

      const undo = async () => {
        if (busy || !notice?.batchId) return
        setBusy(true)
        setError('')
        const batchId = notice.batchId
        try {
          const result = await postJson('/dsh-session-broom/undo', { sessionId, batchId })
          await refreshStatus(sessionId, true)
          if (result.skipped && result.skipped.length > 0) {
            const retryable = result.skipped.some((entry) => entry.reason !== 'trash_file_missing')
            showNotice({
              kind: 'restoredPartial',
              ...(retryable ? { batchId } : {}),
              count: result.restored,
              skipped: result.skipped,
            }, retryable ? 0 : 4500)
          } else {
            showNotice({ kind: 'restored', count: result.restored }, 4500)
          }
        } catch (failure) {
          const retryable = failure?.code === 'restore_conflict'
          showNotice({ kind: 'error', message: errorText(t, failure), ...(retryable ? { batchId } : {}) }, retryable ? 0 : 8000)
        } finally {
          setBusy(false)
        }
      }

      // Keep one live region mounted for the whole session so that a newly
      // arriving review request is announced even though it appears later.
      const liveRegion = h(
        'div',
        { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', style: visuallyHidden },
        pending.length > 0 ? t('review.title', { count: pending.length }) : '',
      )
      if (!sessionId) return null
      if (!data) {
        const detail = snapshot.error
          ? h('div', { style: { padding: '8px 12px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, t('review.error', { message: errorText(t, snapshot.error) }))
          : null
        return h(React.Fragment, null, liveRegion, detail)
      }
      if (pending.length === 0 && !notice && !deepOffer) return h(React.Fragment, null, liveRegion)

      const allSelected = pending.length > 0 && selected.size === pending.length
      const selectAll = () => {
        if (busy) return
        setSelected(allSelected ? new Set() : new Set(pending.map((item) => item.path)))
      }
      const containerStyle = {
        margin: '0 0 8px',
        padding: '11px 13px 12px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderLeft: `3px solid ${notice && pending.length === 0 ? iconTone(notice.kind === 'error' ? 'review.error' : notice.kind === 'restored' || notice.kind === 'restoredPartial' ? 'review.cleaned' : 'review.cleaned') : 'var(--dsw-alias-state-warn-primary)'}`,
        borderRadius: 10,
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        boxSizing: 'border-box',
        maxWidth: '100%',
        fontSize: 13,
        lineHeight: 1.45,
      }
      const secondaryButton = {
        ...buttonBase,
        height: 28,
        padding: '0 11px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 7,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12,
        opacity: busy ? 0.55 : 1,
      }

      // 2026-12-25：「常规清理做完 → 要不要再来一次深度清理（交给当前会话 AI 自己清）」
      const errorBlock = error ? h('div', { role: 'alert', style: { marginTop: 8, color: 'var(--dsw-alias-state-error-primary)', fontSize: 12 }, 'data-dsh-session-broom': 'error' }, t('review.error', { message: error })) : null

      const deepOfferBlock = deepOffer ? h(
        'div',
        { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 8 }, 'data-dsh-session-broom': 'deep-offer' },
        h('span', { style: { fontSize: 12.5 } }, t('review.deepOffer')),
        h('button', { type: 'button', disabled: busy, onClick: deepClean, style: secondaryButton, 'data-dsh-session-broom': 'deep-clean' }, t('review.deepClean')),
        h('button', { type: 'button', disabled: busy, onClick: () => { clearDeepOffer(sessionId); setDeepOffer(false) }, style: secondaryButton, 'data-dsh-session-broom': 'deep-decline' }, t('review.deepNo')),
      ) : null

      const noticeTone = notice?.kind === 'error' ? 'review.error' : 'review.cleaned'
      const noticeBlock = notice ? h(
        'div',
        { role: notice.kind === 'error' ? 'alert' : 'status', style: { display: 'flex', alignItems: 'center', gap: 8, minHeight: 26 } },
        h(StatusDot, { tone: iconTone(noticeTone) }),
        h(
          'span',
          { style: { flex: 1, minWidth: 0, color: notice.kind === 'error' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)' } },
          notice.kind === 'cleaned'
            ? t('review.cleaned', { count: notice.count, size: formatBytes(notice.bytes) })
            : notice.kind === 'restored'
              ? t('review.restored', { count: notice.count })
              : notice.kind === 'restoredPartial'
                ? `${t('review.restoredPartial', { count: notice.count, skipped: notice.skipped.length })}${notice.skipped.length > 0 ? `：${notice.skipped.map((entry) => `${entry.path}（${reasonText(t, entry.reason)}）`).join('、')}` : ''}`
                : notice.kind === 'kept'
                  ? t('review.kept', { count: notice.count })
                  : notice.kind === 'asked'
                    ? t('review.asked', { count: notice.count })
                    : notice.kind === 'askNone'
                      ? t('review.askNone')
                      : notice.kind === 'deepAsked'
                        ? t('review.deepAsked')
                        : t('review.undoFailed', { message: notice.message }),
        ),
        notice.batchId ? h(
          'button',
          { type: 'button', onClick: undo, disabled: busy, style: { ...buttonBase, border: 'none', background: 'transparent', padding: '2px 4px', color: 'var(--dsw-alias-link)', fontSize: 12, fontWeight: 600 }, 'data-dsh-session-broom': 'undo' },
          busy ? t('review.undoing') : t('review.undo'),
        ) : null,
        h(
          'button',
          { type: 'button', onClick: () => setNotice(null), disabled: busy, title: t('review.dismiss'), 'aria-label': t('review.dismiss'), style: { ...buttonBase, border: 'none', background: 'transparent', padding: '2px 5px', color: 'var(--dsw-alias-label-secondary)', fontSize: 15 } },
          '×',
        ),
      ) : null

      const collapsed = pending.length > 0 && !hovered
      const reviewBlock = pending.length > 0 ? h(
        React.Fragment,
        null,
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h(StatusDot, { tone: 'var(--dsw-alias-state-warn-primary)' }),
          h('span', { style: { fontWeight: 600, fontSize: 12.5 } }, t('review.collapsed', { count: pending.length })),
          collapsed ? h('span', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5 } }, t('review.hoverHint')) : null,
        ),
        // 2026-12-25 v0.3.9：展开内容是顶层弹出层（popover），脱离文档流，不会推动上方对话
        h(
          'div',
          {
            ref: popRef,
            popover: 'manual',
            'data-dsh-session-broom': 'review-popover',
            'aria-hidden': showList ? undefined : true,
            style: {
              position: 'fixed',
              inset: 'auto',
              margin: 0,
              padding: 0,
              border: 'none',
              background: 'transparent',
              overflow: 'visible',
              color: 'inherit',
              left: 0,
              bottom: 0,
              width: 320,
              maxWidth: 'calc(100vw - 16px)',
              transformOrigin: 'center bottom',
              opacity: 0,
              visibility: 'hidden',
              pointerEvents: 'none',
            },
          },
          h(
            'div',
            {
              style: {
                position: 'relative',
                padding: '10px 12px 11px',
                background: 'var(--dsw-alias-bg-layer-1)',
                border: '1px solid var(--dsw-alias-border-l2)',
                borderRadius: 10,
                boxShadow: '0 12px 30px rgba(0, 0, 0, 0.28)',
                color: 'var(--dsw-alias-label-primary)',
                fontSize: 13,
                lineHeight: 1.45,
              },
            },
            h('div', { style: { marginTop: 2, color: 'var(--dsw-alias-label-secondary)', fontSize: 12 } }, t('review.hint')),
            h(
              'div',
              { style: { marginTop: 9, border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 8, overflow: 'hidden' } },
          pending.length > 1 ? h(
            'label',
            { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', cursor: 'pointer', borderBottom: '1px solid var(--dsw-alias-border-l1)', color: 'var(--dsw-alias-label-secondary)', fontSize: 12 } },
            h('input', { type: 'checkbox', checked: allSelected, onChange: selectAll, disabled: busy, 'aria-label': t('review.selectAll', { count: pending.length }) }),
            h('span', null, t('review.selectAll', { count: pending.length })),
          ) : null,
          h(
            'div',
            { style: { maxHeight: 190, overflowY: 'auto' } },
            pending.map((item, index) => {
              const checked = selected.has(item.path)
              return h(
                'label',
                { key: item.path, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', cursor: busy ? 'default' : 'pointer', borderTop: index === 0 ? 'none' : '1px solid var(--dsw-alias-border-l1)', background: checked ? 'var(--dsw-alias-bg-layer-2)' : 'transparent' } },
                h('input', { type: 'checkbox', checked, onChange: () => toggle(item.path), disabled: busy, 'aria-label': t('review.selectFile', { name: item.name }) }),
                h(
                  'span',
                  { style: { flex: 1, minWidth: 0 } },
                  h('span', { title: item.path, style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12.5 } }, item.path),
                  h('span', { style: { display: 'block', marginTop: 1, color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5 } }, `${reasonText(t, item.reason)} · ${formatBytes(item.size)}`),
                ),
              )
            }),
          ),
        ),
            h('div', { style: { marginTop: 7, color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5 } }, t('review.autoNote')),
            h('div', {
              ref: glowRef,
              'aria-hidden': true,
              style: {
                position: 'absolute',
                inset: 2,
                borderRadius: 9,
                pointerEvents: 'none',
                opacity: 0,
                boxShadow: '0 0 0 4px rgba(140, 200, 255, 0.22), 0 0 26px 4px rgba(140, 200, 255, 0.38)',
              },
            }),
          ),
        ),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 } },
          h(
            'button',
            {
              type: 'button',
              disabled: busy || selected.size === 0,
              onClick: () => clearSelected([...selected]),
              style: { ...buttonBase, height: 28, padding: '0 12px', border: 'none', borderRadius: 7, background: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-base)', fontSize: 12.5, fontWeight: 600, opacity: busy || selected.size === 0 ? 0.52 : 1 },
              'data-dsh-session-broom': 'confirm',
            },
            busy ? t('review.working') : t('review.clean', { count: selected.size }),
          ),
          h(
            'button',
            { type: 'button', disabled: busy, onClick: () => clearSelected([], true), style: secondaryButton, 'data-dsh-session-broom': 'keep' },
            t('review.keep'),
          ),
          h(
            'button',
            { type: 'button', disabled: busy, onClick: askAI, title: t('review.askAIHint'), style: secondaryButton, 'data-dsh-session-broom': 'ask-ai' },
            t('review.askAI'),
          ),
          data.counter ? h(
            'span',
            { style: { marginLeft: 'auto', color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5, textAlign: 'right' } },
            data.autoEnabled
              ? t('review.counter', { count: data.counter.newFiles, threshold: data.thresholdFiles })
              : t('review.counterOff', { count: data.counter.newFiles }),
          ) : null,
        ),
      ) : null

      return h(
        React.Fragment,
        null,
        liveRegion,
        h(
          'div',
          {
            ref: hoverEl,
            style: containerStyle,
            'data-dsh-session-broom': 'dock',
            onMouseEnter: enterHover,
            onMouseLeave: leaveHover,
            onFocus: enterHover,
            onBlur: leaveHover,
          },
          noticeBlock,
          deepOfferBlock,
          errorBlock,
          noticeBlock && reviewBlock ? h('div', { style: { height: 1, background: 'var(--dsw-alias-border-l1)', margin: '9px 0' } }) : null,
          reviewBlock,
        ),
      )
    }

    function SettingsPanel(props) {
      const t = typeof props?.t === 'function' ? props.t : fallback
      const locale = props?.locale ?? null
      useLocaleRevision(locale)
      const [form, setForm] = useState(null)
      const [trash, setTrash] = useState(null)
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')
      const [loadError, setLoadError] = useState('')

      useEffect(() => {
        let alive = true
        requestJson('/dsh-session-broom/settings')
          .then((data) => {
            if (!alive) return
            setForm({ ...data.settings })
            setTrash(data.trash || null)
          })
          .catch((error) => { if (alive) setLoadError(errorText(t, error)) })
        return () => { alive = false }
      }, [])

      const save = async () => {
        if (!form || busy) return
        const thresholdFiles = Number(form.thresholdFiles)
        const trashRetentionDays = Number(form.trashRetentionDays)
        if (!Number.isInteger(thresholdFiles) || thresholdFiles < 1 || thresholdFiles > 10000
          || !Number.isInteger(trashRetentionDays) || trashRetentionDays < 1 || trashRetentionDays > 365) {
          setNote(t('settings.invalid'))
          return
        }
        setBusy(true)
        setNote('')
        try {
          const data = await postJson('/dsh-session-broom/settings', {
            settings: { autoEnabled: Boolean(form.autoEnabled), thresholdFiles, trashRetentionDays },
          })
          setForm({ ...data.settings })
          setTrash(data.trash || null)
          setNote(t('settings.saved'))
          for (const id of statusEntries.keys()) refreshStatus(id, true)
        } catch (error) {
          setNote(errorText(t, error))
        } finally {
          setBusy(false)
        }
      }

      const rootStyle = { padding: '4px 2px 20px', fontSize: 13, color: 'var(--dsw-alias-label-primary)' }
      if (!form) {
        return h('div', { style: { ...rootStyle, color: 'var(--dsw-alias-label-secondary)' } }, loadError ? t('settings.loadError', { message: loadError }) : t('settings.loading'))
      }
      const row = (label, hint, control) => h(
        'div',
        { style: { display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 14 } },
        h(
          'div',
          { style: { flex: 1, minWidth: 0 } },
          h('div', { style: { fontSize: 13 } }, label),
          h('div', { style: { marginTop: 2, color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5, lineHeight: 1.45 } }, hint),
        ),
        control,
      )
      const numberInput = (key, min, max) => h('input', {
        type: 'number',
        min,
        max,
        step: 1,
        value: String(form[key] ?? ''),
        disabled: busy,
        'aria-label': key === 'thresholdFiles' ? t('settings.threshold') : t('settings.retention'),
        onChange: (event) => {
          const raw = event.target.value
          setForm((previous) => previous ? { ...previous, [key]: raw === '' ? '' : Number(raw) } : previous)
          setNote('')
        },
        style: {
          width: 92,
          height: 30,
          padding: '0 9px',
          boxSizing: 'border-box',
          border: '1px solid var(--dsw-alias-border-l2)',
          borderRadius: 7,
          background: 'var(--dsw-alias-bg-base)',
          color: 'var(--dsw-alias-label-primary)',
          font: 'inherit',
          fontSize: 13,
        },
      })
      return h(
        'div',
        { style: rootStyle },
        h('div', { style: { fontSize: 15, fontWeight: 600, marginBottom: 4 } }, t('settings.title')),
        h('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, lineHeight: 1.5, marginBottom: 16 } }, t('settings.hint')),
        row(
          t('settings.auto'),
          t('settings.autoHint'),
          h('input', {
            type: 'checkbox',
            checked: form.autoEnabled !== false,
            disabled: busy,
            'aria-label': t('settings.auto'),
            onChange: () => { setForm((previous) => ({ ...previous, autoEnabled: !previous.autoEnabled })); setNote('') },
            style: { width: 16, height: 16, marginTop: 2, accentColor: 'var(--dsw-alias-brand-primary)' },
          }),
        ),
        row(t('settings.threshold'), t('settings.thresholdHint'), numberInput('thresholdFiles', 1, 10000)),
        row(t('settings.retention'), t('settings.retentionHint'), numberInput('trashRetentionDays', 1, 365)),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 4 } },
          h(
            'button',
            {
              type: 'button',
              onClick: save,
              disabled: busy,
              style: { ...buttonBase, height: 30, padding: '0 14px', border: 'none', borderRadius: 8, background: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-base)', fontSize: 13, fontWeight: 600, opacity: busy ? 0.6 : 1 },
              'data-dsh-session-broom': 'save-settings',
            },
            busy ? t('settings.saving') : t('settings.save'),
          ),
          note ? h('span', { role: 'status', style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 } }, note) : null,
        ),
        trash ? h('div', { style: { marginTop: 14, color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5 } }, t('settings.trash', { batches: trash.batches, files: trash.files, size: formatBytes(trash.bytes) })) : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        if (ctx.locale && typeof ctx.locale.register === 'function') {
          ctx.effect(() => ctx.locale.register(NS, DICT), 'dsh-session-broom: dictionaries')
        }
        const t = ctx.locale && typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : fallback

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register(
          {
            name: 'sidebar.footer.action',
            id: 'dsh-session-broom-action',
            order: 21,
            label: () => t('footer.label'),
            inject: () => ({ t, locale: ctx.locale ?? null }),
          },
          FooterCleanButton,
        ))

        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register(
          {
            name: 'conversation.input.dock',
            id: 'dsh-session-broom-review',
            order: 40,
            label: () => t('settings.title'),
            inject: () => ({ t, locale: ctx.locale ?? null }),
          },
          ReviewDock,
        ))

        ctx.slots.inject('settings.section', () => ctx.slots.register(
          {
            name: 'settings.section',
            id: 'dsh-session-broom-settings',
            order: 80,
            label: () => t('settings.title'),
            inject: () => ({ t, locale: ctx.locale ?? null }),
          },
          SettingsPanel,
        ))
      },
    }
  },
})
