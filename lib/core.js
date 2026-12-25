/**
 * Durable per-session file tracker and conservative cleanup engine.
 *
 * The engine never accepts an arbitrary path from the UI for deletion. Every
 * action rescans the live workspace and only moves regular, single-link files
 * born after this session's tracking began. Unattended cleanup accepts only
 * the `garbage` grade; suspicious files become a persisted user question.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { classifyFile } from './classify.js'

export const DEFAULT_SETTINGS = Object.freeze({
  autoEnabled: true,
  thresholdFiles: 20,
  trashRetentionDays: 7,
})

export const SETTING_LIMITS = Object.freeze({
  thresholdFiles: Object.freeze({ min: 1, max: 10_000 }),
  trashRetentionDays: Object.freeze({ min: 1, max: 365 }),
})

/** Directories whose contents are never counted, displayed, or cleaned. */
export const IGNORED_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', '.venv', 'venv', '.pylibs', '.tools',
  '.workbuddy', 'vendor', 'dist', 'build', 'target', 'coverage', '.next',
  '.nuxt', '.turbo', '.dsh-session-broom',
])

export class BroomError extends Error {
  constructor(code, message) {
    super(message || code)
    this.name = 'BroomError'
    this.code = code
  }
}

export function normalizeSettings(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const next = { ...DEFAULT_SETTINGS }
  if (typeof raw.autoEnabled === 'boolean') next.autoEnabled = raw.autoEnabled
  for (const key of Object.keys(SETTING_LIMITS)) {
    const value = raw[key]
    const lim = SETTING_LIMITS[key]
    if (Number.isSafeInteger(value) && value >= lim.min && value <= lim.max) next[key] = value
  }
  return next
}

export function validateSettingsPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new BroomError('invalid_settings', '设置必须是一个对象')
  }
  const out = {}
  if ('autoEnabled' in patch) {
    if (typeof patch.autoEnabled !== 'boolean') throw new BroomError('invalid_settings', 'autoEnabled 必须是布尔值')
    out.autoEnabled = patch.autoEnabled
  }
  for (const key of Object.keys(SETTING_LIMITS)) {
    if (!(key in patch)) continue
    const value = patch[key]
    const lim = SETTING_LIMITS[key]
    if (!Number.isSafeInteger(value) || value < lim.min || value > lim.max) {
      throw new BroomError('invalid_settings', `${key} 必须是 ${lim.min} 到 ${lim.max} 的整数`)
    }
    out[key] = value
  }
  if (Object.keys(out).length === 0) throw new BroomError('invalid_settings', '没有可识别的设置项')
  return out
}

function toRel(value) {
  return String(value).replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/^\/+/, '')
}

function fold(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function within(child, parent) {
  const c = fold(path.resolve(child))
  const p = fold(path.resolve(parent))
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep)
}

function safeBase(name) {
  const cleaned = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80)
  return cleaned || 'file'
}

function fileInfo(rel, stat) {
  return {
    path: toRel(rel),
    size: Number(stat.size) || 0,
    birthtimeMs: Math.trunc(Number(stat.birthtimeMs) || 0),
    mtimeMs: Math.trunc(Number(stat.mtimeMs) || 0),
  }
}

async function sha256(file) {
  const hash = crypto.createHash('sha256')
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', resolve)
  })
  return hash.digest('hex')
}

export class SessionBroomEngine {
  constructor(options = {}) {
    this.homeDir = options.homeDir ?? os.homedir()
    this.env = options.env ?? process.env
    this.dshHome = options.dshHome ?? this.env.DSH_HOME ?? path.join(this.homeDir, '.dsh')
    this.dataDir = options.dataDir ?? path.join(this.dshHome, 'session-broom')
    this.stateDir = path.join(this.dataDir, 'state')
    this.trashRoot = path.join(this.dataDir, 'trash')
    this.settingsFile = path.join(this.dataDir, 'settings.json')
    this.now = options.now ?? (() => Date.now())
    this.watch = options.watch !== false
    this.poll = options.poll !== false
    this.reconcileMs = options.reconcileMs ?? 30_000
    this.fallbackPollMs = options.fallbackPollMs ?? 4_000
    this.debounceMs = options.debounceMs ?? 220
    this.settleMs = options.settleMs ?? 1_200
    this.maxScanFiles = options.maxScanFiles ?? 200_000
    this.log = options.logger ?? (() => {})
    this.records = new Map()
    this.disposed = false

    fs.mkdirSync(this.stateDir, { recursive: true })
    fs.mkdirSync(this.trashRoot, { recursive: true })
    this.settings = this._readSettings()

    const localAppData = options.localAppData ?? this.env.LOCALAPPDATA ?? path.join(this.homeDir, 'AppData', 'Local')
    const protectedRoots = [
      this.dshHome,
      path.join(localAppData, 'Doubao', 'User Data'),
      this.env.WINDIR,
      this.env.SystemRoot,
      this.env.ProgramFiles,
      this.env['ProgramFiles(x86)'],
      this.env.ProgramData,
    ].filter((value) => typeof value === 'string' && value.trim() !== '')
    this.protectedRoots = [...new Set(protectedRoots.map((value) => path.resolve(value)))]
  }

  /** Whether an absolute path is inside a root this plugin must never touch. */
  isProtected(absPath) {
    const resolved = path.resolve(absPath)
    if (this.protectedRoots.some((root) => within(resolved, root))) return true
    // Keep the user's explicit rule even if LOCALAPPDATA is redirected.
    const folded = fold(resolved).replaceAll('/', '\\')
    return folded.includes('\\doubao\\user data\\') || folded.endsWith('\\doubao\\user data')
  }

  _readJson(file, fallback = null) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return fallback
    }
  }

  _writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
    fs.renameSync(tmp, file)
  }

  _readSettings() {
    return normalizeSettings(this._readJson(this.settingsFile, {}))
  }

  getSettings() {
    return { ...this.settings }
  }

  async updateSettings(patch) {
    const validated = validateSettingsPatch(patch)
    this.settings = normalizeSettings({ ...this.settings, ...validated })
    this._writeJson(this.settingsFile, this.settings)
    await this.purgeExpiredTrash().catch((error) => this.log('warn', `清理过期回收站失败：${error?.message ?? error}`))
    if (this.settings.autoEnabled) {
      for (const rec of this.records.values()) {
        if (rec.discovered.size >= this.settings.thresholdFiles) {
          this._enqueue(rec, () => this._runAuto(rec)).catch((error) => this._fail(rec, error))
        }
      }
    }
    return this.getSettings()
  }

  _statePath(sessionId) {
    const key = crypto.createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 32)
    return path.join(this.stateDir, `${key}.json`)
  }

  _save(rec) {
    const state = {
      version: 1,
      sessionId: rec.id,
      root: rec.root,
      trackedSince: rec.trackedSince,
      checkpointAt: rec.checkpointAt,
      pending: [...rec.pending.values()].map((entry) => ({ path: entry.path, ...(entry.reasonOverride ? { reasonOverride: entry.reasonOverride } : {}) })),
      exempt: [...rec.exempt],
      lastCleanup: rec.lastCleanup ?? null,
      lastBatch: rec.lastBatch ?? null,
    }
    try {
      this._writeJson(rec.statePath, state)
    } catch (error) {
      this.log('warn', `保存会话清理状态失败：${error?.message ?? error}`)
    }
  }

  /**
   * Begin tracking one top-level Session's workspace.
   * A persisted baseline is reused after hot reload or restart; a different
   * workspace starts a fresh, conservative baseline at the current time.
   */
  attach(sessionId, workspaceRoot) {
    if (this.disposed) throw new BroomError('disposed', 'engine disposed')
    const id = String(sessionId ?? '').trim()
    if (!id) throw new BroomError('invalid_session', '缺少会话标识')
    const existing = this.records.get(id)
    if (existing) return { sessionId: id, root: existing.root, trackedSince: existing.trackedSince }
    if (typeof workspaceRoot !== 'string' || workspaceRoot.trim() === '') throw new BroomError('invalid_workspace', '会话没有工作目录')

    let root
    try {
      root = fs.realpathSync(workspaceRoot)
      if (!fs.statSync(root).isDirectory()) throw new Error('not a directory')
    } catch {
      throw new BroomError('invalid_workspace', '会话工作目录不存在或不是目录')
    }
    if (this.isProtected(root)) throw new BroomError('protected_workspace', '受保护目录不会纳入会话清理')

    const statePath = this._statePath(id)
    const saved = this._readJson(statePath, null)
    let trackedSince = this.now()
    let checkpointAt = trackedSince
    let pending = new Map()
    let exempt = new Set()
    let lastCleanup = null
    let lastBatch = null
    if (
      saved && saved.version === 1 && saved.sessionId === id
      && typeof saved.root === 'string' && fold(path.resolve(saved.root)) === fold(root)
      && Number.isFinite(saved.trackedSince) && Number.isFinite(saved.checkpointAt)
    ) {
      trackedSince = saved.trackedSince
      checkpointAt = saved.checkpointAt
      lastCleanup = saved.lastCleanup ?? null
      lastBatch = saved.lastBatch ?? null
      exempt = new Set(Array.isArray(saved.exempt) ? saved.exempt.map(toRel) : [])
      if (Array.isArray(saved.pending)) {
        for (const raw of saved.pending) {
          const entry = typeof raw === 'string' ? { path: raw } : raw
          if (!entry || typeof entry.path !== 'string') continue
          const rel = toRel(entry.path)
          if (rel && !rel.split('/').includes('..')) {
            pending.set(rel, { path: rel, ...(typeof entry.reasonOverride === 'string' ? { reasonOverride: entry.reasonOverride } : {}) })
          }
        }
      }
    }

    const rec = {
      id,
      root,
      statePath,
      trackedSince,
      checkpointAt,
      pending,
      exempt,
      lastCleanup,
      lastBatch,
      discovered: new Map(),
      carried: new Map(),
      dirty: new Set(),
      dirtyTimer: null,
      retryTimer: null,
      retryAuto: false,
      retryCount: 0,
      reconcileTimer: null,
      watcher: null,
      chain: Promise.resolve(),
      disposed: false,
      activeTasks: 0,
      lastError: null,
      truncated: false,
    }
    this.records.set(id, rec)
    this._save(rec)
    this._startWatchers(rec)
    this._enqueue(rec, () => this._refreshFull(rec, { auto: true })).catch((error) => this._fail(rec, error))
    return { sessionId: id, root, trackedSince }
  }

  has(sessionId) {
    return this.records.has(String(sessionId))
  }

  detach(sessionId) {
    const rec = this.records.get(String(sessionId))
    if (!rec) return
    rec.disposed = true
    if (rec.dirtyTimer) clearTimeout(rec.dirtyTimer)
    if (rec.retryTimer) clearTimeout(rec.retryTimer)
    if (rec.reconcileTimer) clearInterval(rec.reconcileTimer)
    try { rec.watcher?.close() } catch { /* already closed */ }
    rec.watcher = null
    this.records.delete(rec.id)
  }

  dispose() {
    this.disposed = true
    for (const id of [...this.records.keys()]) this.detach(id)
  }

  _warn(message) {
    try { this.log('warn', message) } catch { /* logging must not break cleanup */ }
  }

  _fail(rec, error) {
    rec.lastError = String(error?.message ?? error)
    this._warn(`会话 ${rec.id} 清理任务失败：${rec.lastError}`)
  }

  _enqueue(rec, task) {
    const run = rec.chain.then(async () => {
      if (rec.disposed) return undefined
      rec.activeTasks += 1
      try {
        return await task()
      } catch (error) {
        rec.lastError = String(error?.message ?? error)
        throw error
      } finally {
        rec.activeTasks -= 1
      }
    })
    rec.chain = run.catch(() => undefined)
    return run
  }

  _armReconcile(rec, ms) {
    if (rec.reconcileTimer) clearInterval(rec.reconcileTimer)
    rec.reconcileTimer = null
    if (!this.poll || rec.disposed) return
    rec.reconcileTimer = setInterval(() => {
      if (rec.disposed) return
      this._enqueue(rec, () => this._refreshFull(rec, { auto: true })).catch((error) => this._fail(rec, error))
    }, ms)
    rec.reconcileTimer.unref?.()
  }

  _startWatchers(rec) {
    if (this.watch && typeof fs.watch === 'function') {
      try {
        rec.watcher = fs.watch(rec.root, { recursive: true, persistent: false }, (_event, filename) => {
          this._watchEvent(rec, filename)
        })
        rec.watcher.on('error', (error) => {
          this._warn(`会话 ${rec.id} 文件观察器出错，改用轮询：${error?.message ?? error}`)
          try { rec.watcher?.close() } catch { /* ignore */ }
          rec.watcher = null
          // An observer that fails after startup must also switch to fast polling.
          this._armReconcile(rec, this.fallbackPollMs)
        })
      } catch (error) {
        rec.watcher = null
        this._warn(`会话 ${rec.id} 无法启动文件观察器，改用轮询：${error?.message ?? error}`)
      }
    }
    if (rec.watcher || this.poll) this._armReconcile(rec, rec.watcher ? this.reconcileMs : this.fallbackPollMs)
  }

  _watchEvent(rec, filename) {
    if (rec.disposed) return
    if (filename === null || filename === undefined || filename === '') {
      this._scheduleFull(rec)
      return
    }
    const rel = toRel(String(filename))
    if (!rel || this._ignoredRel(rel)) return
    rec.dirty.add(rel)
    if (rec.dirtyTimer) clearTimeout(rec.dirtyTimer)
    rec.dirtyTimer = setTimeout(() => {
      rec.dirtyTimer = null
      this._enqueue(rec, () => this._flushDirty(rec)).catch((error) => this._fail(rec, error))
    }, this.debounceMs)
    rec.dirtyTimer.unref?.()
  }

  _scheduleFull(rec) {
    rec.dirty.add('')
    if (rec.dirtyTimer) clearTimeout(rec.dirtyTimer)
    rec.dirtyTimer = setTimeout(() => {
      rec.dirtyTimer = null
      this._enqueue(rec, async () => {
        rec.dirty.clear()
        await this._refreshFull(rec, { auto: true })
      }).catch((error) => this._fail(rec, error))
    }, this.debounceMs)
    rec.dirtyTimer.unref?.()
  }

  _ignoredRel(rel) {
    return toRel(rel).split('/').filter(Boolean).some((part) => IGNORED_DIRS.has(part.toLowerCase()))
  }

  _eligibleStat(rec, abs, rel, stat, since) {
    if (!stat || !stat.isFile() || stat.isSymbolicLink()) return false
    if (typeof stat.nlink === 'number' && stat.nlink > 1) return false
    if (this._ignoredRel(rel) || this.isProtected(abs)) return false
    if (rec.exempt.has(rel)) return false
    return Number(stat.birthtimeMs) >= since
  }

  async _walkFiles(rec, dirAbs, since, output) {
    const stack = [dirAbs]
    while (stack.length > 0) {
      const current = stack.pop()
      let entries
      try {
        entries = await fsp.readdir(current, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        const abs = path.join(current, entry.name)
        const rel = toRel(path.relative(rec.root, abs))
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name.toLowerCase()) || this.isProtected(abs)) continue
          stack.push(abs)
          continue
        }
        if (!entry.isFile()) continue
        let stat
        try { stat = await fsp.lstat(abs) } catch { continue }
        if (!this._eligibleStat(rec, abs, rel, stat, since)) continue
        output.set(rel, fileInfo(rel, stat))
        if (output.size >= this.maxScanFiles) {
          rec.truncated = true
          return
        }
      }
    }
  }

  async _scanSince(rec, since) {
    const output = new Map()
    await this._walkFiles(rec, rec.root, since, output)
    return output
  }

  async _refreshFull(rec, options = {}) {
    const fresh = await this._scanSince(rec, rec.checkpointAt)
    // A carried garbage file may predate the latest checkpoint by a few ms.
    for (const rel of rec.carried.keys()) {
      const abs = path.join(rec.root, rel)
      try {
        const stat = await fsp.lstat(abs)
        if (this._eligibleStat(rec, abs, rel, stat, rec.trackedSince)) fresh.set(rel, fileInfo(rel, stat))
      } catch { /* disappeared */ }
    }
    rec.discovered = fresh
    rec.lastError = null
    if (options.auto) await this._maybeAuto(rec, Boolean(options.force))
  }

  async _flushDirty(rec) {
    const paths = [...rec.dirty]
    rec.dirty.clear()
    for (const rel of paths) {
      if (!rel) continue
      const abs = path.join(rec.root, rel)
      if (!within(abs, rec.root) || this._ignoredRel(rel) || this.isProtected(abs)) continue
      let stat
      try { stat = await fsp.lstat(abs) } catch {
        rec.discovered.delete(rel)
        continue
      }
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        const nested = new Map()
        await this._walkFiles(rec, abs, rec.checkpointAt, nested)
        for (const [childRel, info] of nested) rec.discovered.set(childRel, info)
      } else if (this._eligibleStat(rec, abs, rel, stat, rec.checkpointAt)) {
        rec.discovered.set(rel, fileInfo(rel, stat))
      } else if (stat.birthtimeMs < rec.checkpointAt) {
        // Existing files never become candidates merely because they were touched.
        rec.discovered.delete(rel)
      }
    }
    await this._maybeAuto(rec, false)
  }

  async _maybeAuto(rec, force) {
    if (!this.settings.autoEnabled || rec.disposed) return
    if (force || rec.retryAuto || rec.discovered.size >= this.settings.thresholdFiles) {
      await this._runAuto(rec)
    }
  }

  _addPending(rec, item, reasonOverride) {
    rec.pending.set(item.path, {
      path: item.path,
      ...(reasonOverride ? { reasonOverride } : {}),
      ...(item.grade ? { grade: item.grade } : {}),
    })
  }

  _scheduleRetry(rec) {
    if (rec.retryTimer || rec.disposed || !this.settings.autoEnabled) return
    rec.retryTimer = setTimeout(() => {
      rec.retryTimer = null
      if (rec.disposed || !this.settings.autoEnabled) return
      this._enqueue(rec, () => this._maybeAuto(rec, true)).catch((error) => this._fail(rec, error))
    }, Math.max(100, this.settleMs + 100))
    rec.retryTimer.unref?.()
  }

  /** Threshold-triggered pass: move only certain garbage, ask about review files. */
  async _runAuto(rec) {
    const now = this.now()
    rec.retryAuto = false
    const candidates = await this._scanSince(rec, rec.checkpointAt)
    for (const rel of rec.carried.keys()) {
      const abs = path.join(rec.root, rel)
      try {
        const stat = await fsp.lstat(abs)
        if (this._eligibleStat(rec, abs, rel, stat, rec.trackedSince)) candidates.set(rel, fileInfo(rel, stat))
      } catch { /* gone */ }
    }

    if (candidates.size === 0) {
      rec.discovered.clear()
      rec.carried.clear()
      rec.checkpointAt = now
      rec.retryCount = 0
      this._save(rec)
      return
    }

    const garbage = []
    const freshGarbage = []
    const review = []
    for (const info of candidates.values()) {
      const triage = classifyFile(info.path)
      if (triage.grade === 'garbage') {
        const quietFor = now - Math.max(info.mtimeMs, info.birthtimeMs)
        if (quietFor >= this.settleMs) garbage.push({ ...info, reason: triage.reason })
        else freshGarbage.push({ ...info, reason: triage.reason })
      } else if (triage.grade === 'review') {
        review.push({ ...info, reason: triage.reason })
      }
    }

    const moved = garbage.length > 0 ? await this._moveMany(rec, garbage, 'auto') : { moved: [], failed: [], batch: null }
    for (const item of moved.moved) {
      rec.discovered.delete(item.path)
      rec.carried.delete(item.path)
      rec.pending.delete(item.path)
    }
    for (const item of review) this._addPending(rec, { ...item, grade: 'review' })

    const carry = freshGarbage.map((item) => [item.path, item])
    for (const failure of moved.failed) {
      const original = garbage.find((item) => item.path === failure.path)
      if (original) carry.push([original.path, original])
    }

    if (carry.length > 0 && rec.retryCount < 3) {
      rec.carried = new Map(carry)
      rec.discovered = new Map(carry)
      rec.retryAuto = true
      rec.retryCount += 1
      if (moved.failed.length > 0) {
        // A locked file gets a few retries before it is handed to the user.
        rec.lastError = moved.failed[0].error
      }
    } else {
      for (const [rel, item] of carry) {
        const reason = moved.failed.some((failure) => failure.path === rel) ? 'move_failed' : 'file_busy'
        this._addPending(rec, { ...item, grade: 'review' }, reason)
      }
      rec.carried.clear()
      rec.discovered.clear()
      rec.retryCount = 0
    }

    rec.checkpointAt = now
    rec.lastCleanup = {
      at: now,
      moved: moved.moved.length,
      bytes: moved.moved.reduce((sum, item) => sum + item.size, 0),
      by: 'auto',
      pending: rec.pending.size,
      batchId: moved.batch?.id ?? null,
    }
    if (moved.batch) rec.lastBatch = { ...moved.batch, moved: moved.moved.length, bytes: moved.moved.reduce((sum, item) => sum + item.size, 0), at: now, by: 'auto' }
    this._save(rec)
    if (rec.retryAuto) this._scheduleRetry(rec)
  }

  async _validateForMove(rec, rel) {
    if (typeof rel !== 'string' || rel === '') throw new BroomError('invalid_path', '路径为空')
    const normalized = toRel(rel)
    if (normalized.split('/').includes('..') || path.isAbsolute(rel)) throw new BroomError('invalid_path', `越界路径：${rel}`)
    const abs = path.join(rec.root, normalized)
    if (!within(abs, rec.root) || this.isProtected(abs) || this._ignoredRel(normalized)) {
      throw new BroomError('protected_path', `受保护路径：${normalized}`)
    }
    const stat = await fsp.lstat(abs)
    if (!stat.isFile() || stat.isSymbolicLink() || (typeof stat.nlink === 'number' && stat.nlink > 1)) {
      throw new BroomError('unsafe_file', `不是单链接普通文件：${normalized}`)
    }
    if (Number(stat.birthtimeMs) < rec.trackedSince) {
      throw new BroomError('preexisting_file', `文件早于本会话基线：${normalized}`)
    }
    const realRoot = await fsp.realpath(rec.root)
    const realFile = await fsp.realpath(abs)
    if (!within(realFile, realRoot)) throw new BroomError('unsafe_link', `真实路径在会话目录之外：${normalized}`)
    return { abs, stat }
  }

  async _relocate(src, dst) {
    await fsp.mkdir(path.dirname(dst), { recursive: true })
    try {
      await fsp.rename(src, dst)
      return { method: 'rename', sha256: null }
    } catch (error) {
      if (error?.code !== 'EXDEV') throw error
    }
    const before = await sha256(src)
    await fsp.copyFile(src, dst, fs.constants.COPYFILE_EXCL)
    try {
      const after = await sha256(dst)
      if (before !== after) throw new BroomError('copy_verify_failed', '复制后校验不一致')
      await fsp.unlink(src)
    } catch (error) {
      await fsp.rm(dst, { force: true }).catch(() => {})
      throw error
    }
    return { method: 'copy', sha256: before }
  }

  async _moveMany(rec, items, by) {
    if (items.length === 0) return { moved: [], failed: [], batch: null }
    const at = this.now()
    const id = `${at.toString(36)}-${crypto.randomBytes(4).toString('hex')}`
    const batchDir = path.join(this.trashRoot, id)
    const filesDir = path.join(batchDir, 'files')
    await fsp.mkdir(filesDir, { recursive: true })
    const manifestItems = []
    const moved = []
    const failed = []
    let index = 0
    for (const item of [...items].sort((a, b) => a.path.localeCompare(b.path))) {
      try {
        const checked = await this._validateForMove(rec, item.path)
        const storedName = `${String(index).padStart(4, '0')}-${safeBase(path.basename(item.path))}`
        const dst = path.join(filesDir, storedName)
        const relocation = await this._relocate(checked.abs, dst)
        const entry = {
          path: toRel(item.path),
          stored: `files/${storedName}`,
          size: Number(checked.stat.size) || 0,
          mtimeMs: Math.trunc(Number(checked.stat.mtimeMs) || 0),
          birthtimeMs: Math.trunc(Number(checked.stat.birthtimeMs) || 0),
          method: relocation.method,
          sha256: relocation.sha256,
        }
        manifestItems.push(entry)
        moved.push({ ...entry, reason: item.reason ?? 'garbage' })
        index += 1
      } catch (error) {
        failed.push({ path: toRel(item.path), error: String(error?.message ?? error), code: error?.code ?? 'move_failed' })
      }
    }
    if (moved.length === 0) {
      await fsp.rm(batchDir, { recursive: true, force: true }).catch(() => {})
      return { moved, failed, batch: null }
    }
    const manifest = { version: 1, id, sessionId: rec.id, root: rec.root, createdAt: at, by, items: manifestItems }
    this._writeJson(path.join(batchDir, 'manifest.json'), manifest)
    const bytes = moved.reduce((sum, item) => sum + (Number(item.size) || 0), 0)
    return { moved, failed, batch: { id, moved: moved.length, bytes, at, by } }
  }

  _statusPending(rec) {
    const items = []
    for (const entry of rec.pending.values()) {
      const abs = path.join(rec.root, entry.path)
      let stat
      try { stat = fs.lstatSync(abs) } catch { continue }
      if (!stat.isFile() || stat.isSymbolicLink()) continue
      const triage = classifyFile(entry.path)
      items.push({
        path: entry.path,
        name: path.posix.basename(entry.path),
        size: Number(stat.size) || 0,
        mtimeMs: Math.trunc(Number(stat.mtimeMs) || 0),
        grade: 'review',
        reason: entry.reasonOverride ?? triage.reason,
      })
    }
    return items.sort((a, b) => a.path.localeCompare(b.path))
  }

  _publicStatus(rec) {
    const pending = this._statusPending(rec)
    const newFiles = rec.discovered.size
    return {
      ok: true,
      tracked: true,
      sessionId: rec.id,
      root: rec.root,
      autoEnabled: this.settings.autoEnabled,
      thresholdFiles: this.settings.thresholdFiles,
      counter: {
        newFiles,
        untilTrigger: this.settings.autoEnabled ? Math.max(0, this.settings.thresholdFiles - newFiles) : null,
        since: rec.checkpointAt,
      },
      pending,
      pendingCount: pending.length,
      working: rec.activeTasks > 0,
      truncated: rec.truncated,
      lastCleanup: rec.lastCleanup,
      lastBatch: rec.lastBatch,
      error: rec.lastError,
    }
  }

  status(sessionId) {
    const rec = this.records.get(String(sessionId))
    if (!rec) return { ok: false, tracked: false, error: 'not_tracked', message: '当前会话尚未纳入清理追踪' }
    return this._publicStatus(rec)
  }

  /** Reconcile the workspace now and, when enabled, let the threshold act. */
  async refresh(sessionId, options = {}) {
    const rec = this.records.get(String(sessionId))
    if (!rec) throw new BroomError('not_tracked', '当前会话尚未纳入清理追踪')
    return this._enqueue(rec, async () => {
      await this._refreshFull(rec, { auto: options.auto !== false })
      return this._publicStatus(rec)
    })
  }

  /** Manual "clean this session now": safe garbage moves; uncertain files ask. */
  async quickClean(sessionId) {
    const rec = this.records.get(String(sessionId))
    if (!rec) throw new BroomError('not_tracked', '当前会话尚未纳入清理追踪')
    return this._enqueue(rec, async () => {
      const now = this.now()
      const candidates = await this._scanSince(rec, rec.checkpointAt)
      for (const rel of rec.carried.keys()) {
        const abs = path.join(rec.root, rel)
        try {
          const stat = await fsp.lstat(abs)
          if (this._eligibleStat(rec, abs, rel, stat, rec.trackedSince)) candidates.set(rel, fileInfo(rel, stat))
        } catch { /* gone */ }
      }
      for (const rel of rec.discovered.keys()) {
        if (candidates.has(rel)) continue
        const abs = path.join(rec.root, rel)
        try {
          const stat = await fsp.lstat(abs)
          if (this._eligibleStat(rec, abs, rel, stat, rec.trackedSince)) candidates.set(rel, fileInfo(rel, stat))
        } catch { /* gone */ }
      }

      const review = new Map()
      for (const entry of rec.pending.values()) {
        const abs = path.join(rec.root, entry.path)
        try {
          const stat = await fsp.lstat(abs)
          if (stat.isFile() && !stat.isSymbolicLink()) review.set(entry.path, entry)
        } catch { /* already removed */ }
      }

      const garbage = []
      const busy = new Map()
      for (const info of candidates.values()) {
        if (rec.pending.has(info.path)) continue
        const triage = classifyFile(info.path)
        if (triage.grade === 'garbage') {
          const quietFor = now - Math.max(info.mtimeMs, info.birthtimeMs)
          if (quietFor >= this.settleMs) garbage.push({ ...info, reason: triage.reason })
          else busy.set(info.path, { ...info, grade: 'garbage', reason: triage.reason })
        } else if (triage.grade === 'review') {
          review.set(info.path, { path: info.path, grade: 'review' })
        }
      }

      const moved = await this._moveMany(rec, garbage, 'manual')
      for (const item of moved.moved) {
        rec.discovered.delete(item.path)
        rec.carried.delete(item.path)
        rec.pending.delete(item.path)
      }
      for (const failure of moved.failed) {
        const original = garbage.find((item) => item.path === failure.path)
        if (original) busy.set(original.path, { ...original, grade: 'review', reason: 'move_failed' })
      }
      for (const item of busy.values()) {
        if (item.reason === 'move_failed') review.set(item.path, { path: item.path, reasonOverride: 'move_failed' })
      }

      rec.pending = new Map([...review.entries()])
      rec.checkpointAt = now
      rec.carried = new Map([...busy.entries()].filter(([, item]) => item.grade === 'garbage'))
      rec.discovered = new Map(rec.carried)
      rec.retryAuto = rec.carried.size > 0 && this.settings.autoEnabled
      rec.retryCount = 0
      const bytes = moved.moved.reduce((sum, item) => sum + (Number(item.size) || 0), 0)
      rec.lastCleanup = {
        at: now,
        moved: moved.moved.length,
        bytes,
        by: 'manual',
        pending: rec.pending.size,
        batchId: moved.batch?.id ?? null,
      }
      if (moved.batch) rec.lastBatch = moved.batch
      this._save(rec)
      if (rec.retryAuto) this._scheduleRetry(rec)
      return {
        ok: true,
        cleaned: moved.moved.length,
        bytes,
        pending: this._statusPending(rec),
        pendingCount: rec.pending.size,
        busy: rec.carried.size,
        failed: moved.failed,
        batch: moved.batch,
        status: this._publicStatus(rec),
      }
    })
  }

  /**
   * Move only the ticked pending items. Unselected items stay pending and are
   * asked about again until the user explicitly confirms or keeps them all.
   */
  async resolve(sessionId, selectedPaths, options = {}) {
    const rec = this.records.get(String(sessionId))
    if (!rec) throw new BroomError('not_tracked', '当前会话尚未纳入清理追踪')
    if (!Array.isArray(selectedPaths)) throw new BroomError('invalid_selection', 'selectedPaths 必须是数组')
    const keepAll = options.keepAll === true
    return this._enqueue(rec, async () => {
      const pendingBefore = new Map(rec.pending)
      const selected = new Set()
      const rejected = []
      for (const raw of selectedPaths) {
        if (typeof raw !== 'string') { rejected.push(String(raw)); continue }
        const rel = toRel(raw)
        if (pendingBefore.has(rel)) selected.add(rel)
        else rejected.push(rel)
      }
      const items = []
      for (const rel of selected) {
        const abs = path.join(rec.root, rel)
        try {
          const stat = await fsp.lstat(abs)
          if (!stat.isFile() || stat.isSymbolicLink()) continue
          items.push({ ...fileInfo(rel, stat), reason: pendingBefore.get(rel)?.reasonOverride ?? classifyFile(rel).reason })
        } catch { /* already gone; it is simply resolved as kept/missing */ }
      }
      const moved = await this._moveMany(rec, items, 'review')
      const failedSet = new Set(moved.failed.map((entry) => entry.path))
      const movedSet = new Set(moved.moved.map((entry) => entry.path))
      const kept = []
      for (const rel of pendingBefore.keys()) {
        if (movedSet.has(rel) || (selected.has(rel) && !failedSet.has(rel))) {
          // Moved, or the selected file vanished before it could be moved.
          rec.pending.delete(rel)
        } else if (failedSet.has(rel)) {
          const entry = rec.pending.get(rel)
          if (entry) rec.pending.set(rel, { ...entry, reasonOverride: 'move_failed' })
        } else if (keepAll) {
          rec.pending.delete(rel)
          kept.push(rel)
        }
      }
      for (const item of moved.moved) {
        rec.discovered.delete(item.path)
        rec.carried.delete(item.path)
        rec.pending.delete(item.path)
      }
      const now = this.now()
      const bytes = moved.moved.reduce((sum, item) => sum + (Number(item.size) || 0), 0)
      rec.lastCleanup = {
        at: now,
        moved: moved.moved.length,
        bytes,
        by: 'review',
        pending: rec.pending.size,
        batchId: moved.batch?.id ?? null,
      }
      if (moved.batch) rec.lastBatch = moved.batch
      this._save(rec)
      return {
        ok: true,
        cleaned: moved.moved.length,
        bytes,
        kept: kept.length,
        rejected,
        failed: moved.failed,
        batch: moved.batch,
        status: this._publicStatus(rec),
      }
    })
  }

  async trashStats() {
    let batches = 0
    let files = 0
    let bytes = 0
    let entries = []
    try { entries = await fsp.readdir(this.trashRoot, { withFileTypes: true }) } catch { return { batches, files, bytes } }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const manifest = this._readJson(path.join(this.trashRoot, entry.name, 'manifest.json'), null)
      if (!manifest || !Array.isArray(manifest.items)) continue
      batches += 1
      for (const item of manifest.items) {
        files += 1
        bytes += Number(item.size) || 0
      }
    }
    return { batches, files, bytes }
  }

  async purgeExpiredTrash() {
    const days = this.settings.trashRetentionDays
    const cutoff = this.now() - days * 86_400_000
    let removedBatches = 0
    let removedFiles = 0
    let entries = []
    try { entries = await fsp.readdir(this.trashRoot, { withFileTypes: true }) } catch { return { removedBatches, removedFiles } }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const dir = path.join(this.trashRoot, entry.name)
      const manifest = this._readJson(path.join(dir, 'manifest.json'), null)
      const createdAt = Number(manifest?.createdAt)
      if (!Number.isFinite(createdAt) || createdAt > cutoff) continue
      if (!within(dir, this.trashRoot) || path.dirname(path.resolve(dir)) !== path.resolve(this.trashRoot)) continue
      await fsp.rm(dir, { recursive: true, force: true })
      removedBatches += 1
      removedFiles += Array.isArray(manifest.items) ? manifest.items.length : 0
      for (const rec of this.records.values()) {
        if (rec.lastBatch?.id === entry.name) rec.lastBatch = null
      }
    }
    return { removedBatches, removedFiles }
  }

  /** Restore one moved batch, refusing to overwrite files that reappeared. */
  async undo(sessionId, batchId) {
    const rec = this.records.get(String(sessionId))
    if (!rec) throw new BroomError('not_tracked', '当前会话尚未纳入清理追踪')
    return this._enqueue(rec, async () => {
      const id = batchId ?? rec.lastBatch?.id
      if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id)) throw new BroomError('invalid_batch', '没有可撤销的清理批次')
      const batchDir = path.join(this.trashRoot, id)
      const manifestPath = path.join(batchDir, 'manifest.json')
      const manifest = this._readJson(manifestPath, null)
      if (!manifest || manifest.version !== 1 || manifest.sessionId !== rec.id) throw new BroomError('batch_not_found', '回收站中找不到这批文件')
      if (typeof manifest.root !== 'string' || fold(path.resolve(manifest.root)) !== fold(rec.root)) {
        throw new BroomError('root_changed', '工作目录已改变，停止恢复')
      }
      const remaining = []
      const restored = []
      const skipped = []
      for (const item of Array.isArray(manifest.items) ? manifest.items : []) {
        const rel = toRel(item.path)
        const original = path.join(rec.root, rel)
        const stored = path.join(batchDir, String(item.stored ?? ''))
        if (!within(original, rec.root) || this.isProtected(original) || !within(stored, batchDir) || rel.split('/').includes('..')) {
          skipped.push({ path: rel, reason: 'protected_path' })
          remaining.push(item)
          continue
        }
        if (fs.existsSync(original)) {
          skipped.push({ path: rel, reason: 'destination_exists' })
          remaining.push(item)
          continue
        }
        try {
          await fsp.lstat(stored)
        } catch {
          skipped.push({ path: rel, reason: 'trash_file_missing' })
          continue
        }
        try {
          await this._relocate(stored, original)
          // Cross-volume restore gives the file a new birth time. Exempt it so
          // an undo can never feed the same file back into automatic cleanup.
          rec.exempt.add(rel)
          rec.discovered.delete(rel)
          rec.carried.delete(rel)
          restored.push({ path: rel, size: Number(item.size) || 0 })
        } catch (error) {
          skipped.push({ path: rel, reason: String(error?.message ?? error) })
          remaining.push(item)
        }
      }
      if (remaining.length > 0) {
        manifest.items = remaining
        this._writeJson(manifestPath, manifest)
      } else {
        await fsp.rm(batchDir, { recursive: true, force: true }).catch(() => {})
      }
      if (rec.lastBatch?.id === id && restored.length > 0) rec.lastBatch = null
      this._save(rec)
      let failure = null
      if (restored.length === 0 && skipped.length > 0) {
        const labelOf = (reason) => reason === 'destination_exists' ? '原位置已有同名文件'
          : reason === 'protected_path' ? '目标路径受保护'
            : reason === 'trash_file_missing' ? '回收站副本不存在' : String(reason)
        const details = skipped.map((entry) => `${entry.path}（${labelOf(entry.reason)}）`).join('、')
        const retryable = skipped.some((entry) => entry.reason !== 'trash_file_missing')
        failure = retryable
          ? { error: 'restore_conflict', message: `有文件未能恢复，仍安全留在回收站：${details}` }
          : { error: 'trash_file_missing', message: `回收站里的文件副本已不存在：${details}` }
      }
      return {
        ok: !failure,
        ...(failure ?? {}),
        restored: restored.length,
        restoredBytes: restored.reduce((sum, item) => sum + item.size, 0),
        skipped,
        status: this._publicStatus(rec),
      }
    })
  }
}
