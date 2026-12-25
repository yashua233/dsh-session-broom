/**
 * dsh-session-broom Host half.
 *
 * One engine watches each live top-level Session's workspace. The browser talks
 * to it only through same-origin, session-addressed routes below.
 */

import { BroomError, SessionBroomEngine } from './core.js'

export const name = 'dsh-session-broom'

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(payload))
}

function headerOf(request, key) {
  const value = request.headers?.[key]
  if (Array.isArray(value)) return String(value[0] ?? '')
  return value === undefined ? '' : String(value)
}

/** Mutation routes accept only the local Harness page (or a same-host origin). */
function allowMutation(request, response) {
  const site = headerOf(request, 'sec-fetch-site').toLowerCase()
  if (site === 'cross-site') {
    sendJson(response, 403, { ok: false, error: 'cross_origin_blocked', message: '跨站请求被拦截' })
    return false
  }
  const origin = headerOf(request, 'origin').trim()
  if (!origin) return true
  if (origin === 'null') {
    sendJson(response, 403, { ok: false, error: 'cross_origin_blocked', message: '跨站请求被拦截' })
    return false
  }
  let hostOfOrigin = ''
  try { hostOfOrigin = new URL(origin).host } catch {
    sendJson(response, 403, { ok: false, error: 'cross_origin_blocked', message: '跨站请求被拦截' })
    return false
  }
  const host = headerOf(request, 'host').trim()
  if (!host || origin.startsWith('dsh-app:') || hostOfOrigin.toLowerCase() === host.toLowerCase()) return true
  sendJson(response, 403, { ok: false, error: 'cross_origin_blocked', message: '跨站请求被拦截' })
  return false
}

async function readJsonBody(request, maxBytes = 128 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > maxBytes) throw new BroomError('body_too_large', '请求体过大')
    chunks.push(buffer)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    const value = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
    return value
  } catch {
    throw new BroomError('invalid_json', '请求体不是有效 JSON 对象')
  }
}

function errorStatus(error) {
  if (!(error instanceof BroomError)) return 500
  if (error.code === 'not_tracked' || error.code === 'batch_not_found' || error.code === 'invalid_batch') return 404
  if (error.code === 'protected_workspace' || error.code === 'protected_path' || error.code === 'unsafe_link') return 403
  if (error.code === 'invalid_settings' || error.code === 'invalid_session' || error.code === 'invalid_selection'
    || error.code === 'invalid_path' || error.code === 'invalid_json' || error.code === 'body_too_large') return 400
  if (error.code === 'controller_unavailable') return 503
  return 409
}

function eligible(session) {
  const header = session?.header ?? {}
  return header.origin !== 'subagent' && (header.delegationDepth ?? 0) <= 0 && typeof header.cwd === 'string'
}

// 2026-12-25：两个「发给 AI」的提示词跟随界面语言。界面只有中文和英文（其它语言宿主回退英文），
//   所以除 zh 外都给英文提示词，让会话里的 AI 用同一种语言回复用户。
function wantsEnglish(localeHint) {
  const tag = typeof localeHint === 'string' ? localeHint.trim().toLowerCase() : ''
  return tag !== '' && !tag.startsWith('zh')
}

function buildAskPrompt(pending, english) {
  if (english) {
    const lines = pending.map((item, index) => {
      const size = Number(item.size) || 0
      return `${index + 1}. ${item.path} (${size} bytes, broom flag: ${item.reason ?? 'unknown'})`
    })
    return [
      '[Session Broom · Please take a look]',
      `This session's workspace has ${pending.length} new files that Session Broom cannot confidently judge as garbage, so they were left untouched. Please take a look:`,
      '',
      ...lines,
      '',
      'Read these files (at least their contents, not just the names) and say for each one "keep" or "safe to remove", with a one-sentence reason.',
      'Do not delete anything yourself — after reading your verdict the user will tick the files and click "Move to trash".',
    ].join('\n')
  }
  const lines = pending.map((item, index) => {
    const size = Number(item.size) || 0
    return `${index + 1}. ${item.path}（${size} 字节，小扫帚标记：${item.reason ?? 'unknown'}）`
  })
  return [
    '【会话小扫帚 · 请你帮我看看】',
    `本会话工作区有 ${pending.length} 个新文件，小扫帚拿不准是不是垃圾，原样留着没动。你帮我看看：`,
    '',
    ...lines,
    '',
    '请读一下这些文件（至少看内容，别只看名字），逐条说「留着」还是「可以清掉」，一句话理由。',
    '先别自己删——我看完你的结论后会自己勾选、点「移到回收站」。',
  ].join('\n')
}

function buildDeepPrompt(english) {
  if (english) {
    return [
      '[Session Broom · Deep clean]',
      'Session Broom has finished its routine cleanup based on preset rules (.tmp / .log / .bak and so on). The user clicked "Deep clean": please inspect this session\'s workspace and directly clean up junk / leftover files that are no longer needed — beyond the preset extensions, e.g. one-off debug scripts, intermediate artifacts that are no longer useful, duplicate temporary data, stale test files.',
      '',
      "Ground rules: only touch things inside this session's workspace that are clearly no longer needed; always keep the user's documents, source code, configuration, and anything of uncertain value; when in doubt, leave it or ask the user.",
      'Look at file contents and context before deciding; when done, list what you touched, why, and how much you removed.',
    ].join('\n')
  }
  return [
    '【会话小扫帚 · 深度清理】',
    '小扫帚按预设规则（.tmp / .log / .bak 等）的常规清理已经做完了。用户点了「深度清理」，请你在本会话工作区里检查并直接清理那些不再需要的垃圾 / 残留文件——不限于预设的扩展名，比如一次性调试脚本、跑完后没用的中间产物、重复的临时数据、过期的测试文件等。',
    '',
    '底线：只动本会话工作区里、明显不再需要的东西；用户的文档、源码、配置、不确定是否有用的文件一律留下；拿不准就留着或问用户。',
    '清理前先看一眼文件内容和上下文再决定；清完把动过哪些文件、为什么清、清掉多少，列个清单告诉用户。',
  ].join('\n')
}

export function apply(ctx, _config = {}) {
  const logger = {
    info: (message) => { try { ctx.logger?.info?.(message) } catch { /* ignore */ } },
    warn: (message) => { try { ctx.logger?.warn?.(message) } catch { /* ignore */ } },
  }
  const engine = new SessionBroomEngine({ logger })

  const attachSession = (session) => {
    if (!session || !eligible(session)) return
    const id = String(session.id ?? '')
    if (!id || engine.has(id)) return
    try {
      const current = ctx.get?.('workingDirectory')?.get?.(session)
      const result = engine.attach(id, current || session.header.cwd)
      logger.info(`session-broom: tracking ${result.root}`)
    } catch (error) {
      if (error?.code !== 'protected_workspace') logger.warn(`session-broom: ${id} 未追踪：${error?.message ?? error}`)
    }
  }

  const ensureTracked = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') throw new BroomError('invalid_session', '缺少会话标识')
    const id = sessionId.trim()
    if (engine.has(id)) return
    const session = ctx.get?.('sessions')?.get?.(id)
    if (!session) throw new BroomError('not_tracked', '这个会话当前不在此 Harness 进程中')
    const agent = ctx.get?.('agents')?.get?.(id)
    if (!agent && !eligible(session)) throw new BroomError('not_tracked', '子代理会话不单独清理工作区')
    attachSession(session)
    if (!engine.has(id)) throw new BroomError('not_tracked', '当前会话无法纳入清理追踪')
  }

  ctx.effect(() => () => engine.dispose())

  // Live sessions present when the plugin activates (including HMR reload).
  for (const agent of ctx.get?.('agents')?.list?.() ?? []) attachSession(agent.session)
  for (const session of ctx.get?.('sessions')?.list?.() ?? []) attachSession(session)

  ctx.on('agent/created', (payload) => {
    const agent = payload?.agent ?? payload
    attachSession(agent?.session)
  })
  ctx.on('agent/disposed', (payload) => {
    const agent = payload?.agent ?? payload
    const id = String(agent?.id ?? agent?.session?.id ?? '')
    if (id) engine.detach(id)
  })
  ctx.on('session/disposed', (session) => {
    if (session?.id) engine.detach(String(session.id))
  })

  engine.purgeExpiredTrash().catch((error) => logger.warn(`session-broom: 清理过期回收站失败：${error?.message ?? error}`))

  ctx.inject(['webServer'], (host) => {
    host.effect(() => {
      const offs = []
      const route = (pathName, methods, handler) => {
        offs.push(host.webServer.register({
          kind: 'exact',
          path: pathName,
          handler: async (request, response) => {
            if (!methods.includes(request.method ?? 'GET')) {
              response.writeHead(405, { allow: methods.join(', ') })
              response.end()
              return
            }
            try {
              await handler(request, response)
            } catch (error) {
              const status = errorStatus(error)
              if (status === 500) logger.warn(`session-broom: ${request.method} ${pathName} 失败：${error?.stack ?? error}`)
              sendJson(response, status, {
                ok: false,
                error: String(error?.code && error.code !== 'ERR_INVALID_ARG_TYPE' ? error.code : 'internal_error'),
                message: String(error?.message ?? error),
              })
            }
          },
        }))
      }

      route('/dsh-session-broom/status', ['GET'], async (request, response) => {
        const url = new URL(request.url ?? '/', 'http://dsh.local')
        const sessionId = url.searchParams.get('sessionId') ?? ''
        ensureTracked(sessionId)
        sendJson(response, 200, engine.status(sessionId))
      })

      route('/dsh-session-broom/settings', ['GET', 'POST'], async (request, response) => {
        if (request.method === 'GET') {
          sendJson(response, 200, {
            ok: true,
            settings: engine.getSettings(),
            trash: await engine.trashStats(),
            limits: { thresholdFiles: { min: 1, max: 10_000 }, trashRetentionDays: { min: 1, max: 365 } },
          })
          return
        }
        if (!allowMutation(request, response)) return
        const body = await readJsonBody(request)
        const settings = await engine.updateSettings(body.settings ?? body)
        sendJson(response, 200, { ok: true, settings, trash: await engine.trashStats() })
      })

      route('/dsh-session-broom/quick-clean', ['POST'], async (request, response) => {
        if (!allowMutation(request, response)) return
        const body = await readJsonBody(request)
        const sessionId = String(body.sessionId ?? '')
        ensureTracked(sessionId)
        sendJson(response, 200, await engine.quickClean(sessionId))
      })

      route('/dsh-session-broom/resolve', ['POST'], async (request, response) => {
        if (!allowMutation(request, response)) return
        const body = await readJsonBody(request)
        const sessionId = String(body.sessionId ?? '')
        ensureTracked(sessionId)
        if (!Array.isArray(body.clean)) throw new BroomError('invalid_selection', 'clean 必须是路径数组')
        if (body.clean.length > 500) throw new BroomError('invalid_selection', '一次最多确认 500 个文件')
        sendJson(response, 200, await engine.resolve(sessionId, body.clean, { keepAll: body.keepAll === true }))
      })

      route('/dsh-session-broom/undo', ['POST'], async (request, response) => {
        if (!allowMutation(request, response)) return
        const body = await readJsonBody(request)
        const sessionId = String(body.sessionId ?? '')
        ensureTracked(sessionId)
        const batchId = typeof body.batchId === 'string' ? body.batchId : undefined
        sendJson(response, 200, await engine.undo(sessionId, batchId))
      })

      // 2026-12-25：「你帮我看看」——把待确认文件发给当前会话的 AI，让它出个主意。
      //   只发生消息，不动文件；要不要清还是用户在确认面板里自己勾。
      route('/dsh-session-broom/ask', ['POST'], async (request, response) => {
        if (!allowMutation(request, response)) return
        const body = await readJsonBody(request)
        const sessionId = String(body.sessionId ?? '')
        ensureTracked(sessionId)
        const state = engine.status(sessionId)
        const pending = Array.isArray(state?.pending) ? state.pending : []
        if (pending.length === 0) {
          sendJson(response, 200, { ok: true, sent: false, count: 0 })
          return
        }
        const controller = ctx.get?.('sessionController') ?? ctx.sessionController
        if (!controller || typeof controller.prompt !== 'function') {
          throw new BroomError('controller_unavailable', '当前宿主没有会话控制器，没法把这个问题发给 AI')
        }
        const text = buildAskPrompt(pending, wantsEnglish(body.locale))
        // 0.4.0 的 prompt(request, signal) 第一句就是 signal.throwIfAborted() —— 不传 signal 会抛
        // TypeError（之前两次「点了没效果」就是它）。给它一个永不中止的 signal 即可。
        const ac = new AbortController()
        await controller.prompt({
          requestId: `session-broom-ask-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text }],
        }, ac.signal)
        sendJson(response, 200, { ok: true, sent: true, count: pending.length })
      })

      // 2026-12-25：「深度清理」——常规清理做完后，用户点「深度清理」就把这活交给当前会话的 AI，
      //   让它清理预设规则（.tmp/.log/.bak…）之外的、不再需要的残留。这里只发消息，动不动手由 AI 决定。
      route('/dsh-session-broom/deep-clean', ['POST'], async (request, response) => {
        if (!allowMutation(request, response)) return
        const body = await readJsonBody(request)
        const sessionId = String(body.sessionId ?? '')
        ensureTracked(sessionId)
        const controller = ctx.get?.('sessionController') ?? ctx.sessionController
        if (!controller || typeof controller.prompt !== 'function') {
          throw new BroomError('controller_unavailable', '当前宿主没有会话控制器，没法把这个问题发给 AI')
        }
        const text = buildDeepPrompt(wantsEnglish(body.locale))
        const ac = new AbortController()
        await controller.prompt({
          requestId: `session-broom-deep-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text }],
        }, ac.signal)
        sendJson(response, 200, { ok: true, sent: true })
      })

      return () => {
        for (const off of offs.reverse()) {
          try { off?.() } catch { /* ignore */ }
        }
      }
    })
  })
}
