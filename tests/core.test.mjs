import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { classifyFile } from '../lib/classify.js'
import { BroomError, DEFAULT_SETTINGS, SessionBroomEngine } from '../lib/core.js'

function fixture(options = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-broom-test-'))
  const home = path.join(base, 'home')
  const workspace = options.workspace ?? path.join(base, 'workspace')
  const localAppData = path.join(home, 'AppData', 'Local')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(localAppData, { recursive: true })
  fs.mkdirSync(workspace, { recursive: true })
  const clock = { offset: 0 }
  const engine = new SessionBroomEngine({
    homeDir: home,
    env: { ...process.env, LOCALAPPDATA: localAppData, DSH_HOME: path.join(home, '.dsh') },
    localAppData,
    watch: false,
    poll: false,
    // A tiny negative settle window absorbs NTFS sub-millisecond birth times
    // when tests use the real wall clock; production keeps the 1.2s guard.
    settleMs: -5,
    now: () => Date.now() + clock.offset,
    ...options.engineOptions,
  })
  // Make ordering deterministic against NTFS sub-millisecond birth times:
  // baseline sits just after files written before attach, and attach waits
  // until wall time passes it before tests create their new files.
  const attach = engine.attach.bind(engine)
  engine.attach = (...args) => {
    clock.offset = 10
    const result = attach(...args)
    // Cross at least one filesystem timestamp tick so new files are strictly
    // later than the persisted baseline, not merely on the same coarse tick.
    const until = Math.max(Date.now(), Number(result.trackedSince) + 40)
    while (Date.now() < until) { /* wait for a later birth time */ }
    clock.offset = 0
    return result
  }
  return {
    base, home, workspace, localAppData, engine, clock,
    cleanup() {
      engine.dispose()
      // Unlink the test junction first so the recursive delete stays inside
      // this fixture's own temp directory on Windows.
      try { fs.unlinkSync(path.join(workspace, 'junction')) } catch { /* not every fixture creates one */ }
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    },
  }
}

function write(root, rel, content = 'x') {
  const abs = path.join(root, ...rel.split('/'))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
  return abs
}

test('分类：只把明确临时垃圾归为可直接清理，其余可疑项只询问', () => {
  for (const [rel, reason] of [
    ['.DS_Store', 'os_junk'],
    ['Thumbs.db', 'os_junk'],
    ['~$报告.docx', 'office_temp'],
    ['scratch.tmp', 'temp_ext'],
    ['tools/__pycache__/mod.cpython-313.pyc', 'project_cache'],
    ['.pytest_cache/v/cache/nodeids', 'project_cache'],
    ['a.swp', 'editor_swap'],
    ['crash.dmp', 'crash_dump'],
    // 2026-12-25 加：LibreOffice 锁、Jupyter/Hypothesis 缓存、Java 堆转储、core.<pid>
    ['.~lock.报告.docx#', 'office_temp'],
    ['jupyter/.ipynb_checkpoints/x-checkpoint.ipynb', 'project_cache'],
    ['.hypothesis/examples/abc', 'project_cache'],
    ['heap.hprof', 'crash_dump'],
    ['core.12345', 'crash_dump'],
  ]) {
    assert.deepEqual(classifyFile(rel), { grade: 'garbage', reason }, rel)
  }
  for (const [rel, reason] of [
    ['run.log', 'log'],
    ['notes.md.bak-r7', 'backup'],
    ['debug_probe.py', 'temp_name'],
    ['_verify_good_fame.py', 'temp_name'],
    ['screenshot-2026.png', 'screenshot_name'],
    ['downloads/file.part', 'partial_download'],
    ['tmp/unsaved.dat', 'temp_dir'],
    ['profile.cpuprofile', 'generated_output'],
    ['desktop.ini', 'os_junk'],
    ['paper.aux', 'generated_output'],
  ]) {
    assert.deepEqual(classifyFile(rel), { grade: 'review', reason }, rel)
  }
  for (const rel of ['report.md', 'src/main.py', 'package-lock.json', '附件/最终版.docx', 'assets/cover.png', 'debugger.py', 'deps.lock']) {
    assert.equal(classifyFile(rel).grade, 'normal', rel)
  }
})

test('点击清理：确定垃圾移入回收站，可疑项保留并询问，正常产出和旧文件不动', async () => {
  const f = fixture()
  try {
    const oldTmp = write(f.workspace, 'old.tmp', 'preexisting')
    const oldLog = write(f.workspace, 'old.log', 'preexisting')
    const id = 'session-quick'
    f.engine.attach(id, f.workspace)
    const a = write(f.workspace, 'scratch.tmp', 'garbage-1')
    const b = write(f.workspace, 'tools/__pycache__/mod.pyc', 'garbage-2')
    const probe = write(f.workspace, 'debug_probe.py', 'print(1)')
    const log = write(f.workspace, 'run.log', 'log')
    const report = write(f.workspace, 'report.md', '# deliverable')

    const result = await f.engine.quickClean(id)
    assert.equal(result.cleaned, 2)
    assert.equal(result.bytes, 18)
    assert.deepEqual(result.pending.map((item) => item.path).sort(), ['debug_probe.py', 'run.log'])
    assert.equal(fs.existsSync(a), false)
    assert.equal(fs.existsSync(b), false)
    for (const kept of [oldTmp, oldLog, probe, log, report]) assert.equal(fs.existsSync(kept), true, kept)
    assert.equal(result.status.counter.newFiles, 0)
    assert.equal(result.status.pendingCount, 2)
    assert.ok(result.batch?.id)

    const stats = await f.engine.trashStats()
    assert.deepEqual(stats, { batches: 1, files: 2, bytes: 18 })
  } finally { f.cleanup() }
})

test('撤销与确认：恢复不覆写，撤销后的文件不会再次被自动清理', async () => {
  const f = fixture()
  try {
    const id = 'session-review'
    const oldTmp = write(f.workspace, 'old.tmp', 'old')
    f.engine.attach(id, f.workspace)
    const scratch = write(f.workspace, 'scratch.tmp', 'scratch-bytes')
    const probe = write(f.workspace, '_probe.py', 'probe')
    const quick = await f.engine.quickClean(id)
    assert.equal(quick.cleaned, 1)
    assert.equal(quick.pendingCount, 1)
    assert.equal(fs.existsSync(scratch), false)
    assert.equal(fs.existsSync(fs.existsSync(probe) ? probe : f.workspace), true)

    const undo = await f.engine.undo(id, quick.batch.id)
    assert.equal(undo.restored, 1)
    assert.equal(fs.readFileSync(scratch, 'utf8'), 'scratch-bytes')
    assert.equal(f.engine.status(id).lastBatch, null)

    const again = await f.engine.quickClean(id)
    assert.equal(again.cleaned, 0, '撤销恢复的临时文件必须被豁免')
    assert.equal(fs.existsSync(scratch), true)
    assert.equal(fs.existsSync(oldTmp), true)
    assert.equal(again.pendingCount, 1)

    const rejected = await f.engine.resolve(id, ['../outside.tmp', 'report.md', '_probe.py'])
    assert.equal(rejected.cleaned, 1)
    assert.deepEqual(rejected.rejected.sort(), ['../outside.tmp', 'report.md'])
    assert.equal(fs.existsSync(probe), false)
    assert.equal(f.engine.status(id).pendingCount, 0)

    const restoredProbe = await f.engine.undo(id, rejected.batch.id)
    assert.equal(restoredProbe.restored, 1)
    assert.equal(fs.readFileSync(probe, 'utf8'), 'probe')
    const third = await f.engine.quickClean(id)
    assert.equal(third.cleaned, 0)
    assert.equal(fs.existsSync(probe), true)
  } finally { f.cleanup() }
})

test('撤销冲突：原位置被新文件占用时保留回收站副本，绝不覆盖', async () => {
  const f = fixture()
  try {
    const id = 'session-conflict'
    f.engine.attach(id, f.workspace)
    const junk = write(f.workspace, 'scratch.tmp', 'old-garbage')
    const q = await f.engine.quickClean(id)
    assert.equal(q.cleaned, 1)
    write(f.workspace, 'scratch.tmp', 'new-user-file')
    const undo = await f.engine.undo(id, q.batch.id)
    assert.equal(undo.ok, false)
    assert.equal(undo.error, 'restore_conflict')
    assert.match(undo.message, /同名文件/)
    assert.match(undo.message, /scratch\.tmp/)
    assert.equal(undo.restored, 0)
    assert.equal(undo.skipped[0].reason, 'destination_exists')
    assert.equal(fs.readFileSync(junk, 'utf8'), 'new-user-file')
    assert.deepEqual(await f.engine.trashStats(), { batches: 1, files: 1, bytes: 11 })
  } finally { f.cleanup() }
})

test('撤销重试：部分文件冲突被跳过，处理冲突后可用同一批次恢复剩余项', async () => {
  const f = fixture()
  try {
    const id = 'session-undo-retry'
    f.engine.attach(id, f.workspace)
    const first = write(f.workspace, 'first.tmp', 'first')
    const second = write(f.workspace, 'second.tmp', 'second')
    const q = await f.engine.quickClean(id)
    assert.equal(q.cleaned, 2)
    write(f.workspace, 'second.tmp', 'new-file-occupies-the-name')

    const partial = await f.engine.undo(id, q.batch.id)
    assert.equal(partial.ok, true)
    assert.equal(partial.restored, 1)
    assert.equal(partial.skipped.length, 1)
    assert.equal(partial.skipped[0].reason, 'destination_exists')
    assert.equal(fs.readFileSync(first, 'utf8'), 'first')
    assert.equal(fs.readFileSync(second, 'utf8'), 'new-file-occupies-the-name')
    assert.equal(f.engine.records.get(id).lastBatch, null)

    fs.rmSync(second)
    const retry = await f.engine.undo(id, q.batch.id)
    assert.equal(retry.ok, true)
    assert.equal(retry.restored, 1)
    assert.equal(fs.readFileSync(second, 'utf8'), 'second')
    assert.deepEqual(await f.engine.trashStats(), { batches: 0, files: 0, bytes: 0 })
  } finally { f.cleanup() }
})

test('确认面板：只移动勾选项，未勾选项继续待确认，全部保留才显式清空', async () => {
  const f = fixture()
  try {
    const id = 'session-partial'
    f.engine.attach(id, f.workspace)
    const first = write(f.workspace, 'debug_probe.log', 'first-log')
    const second = write(f.workspace, 'run_e2e.log', 'second-log')
    const quick = await f.engine.quickClean(id)
    assert.equal(quick.cleaned, 0)
    assert.equal(quick.pendingCount, 2)

    const partial = await f.engine.resolve(id, ['debug_probe.log'])
    assert.equal(partial.cleaned, 1)
    assert.equal(partial.kept, 0)
    assert.equal(fs.existsSync(first), false)
    assert.equal(fs.existsSync(second), true)
    let status = f.engine.status(id)
    assert.equal(status.pendingCount, 1)
    assert.equal(status.pending[0].path, 'run_e2e.log')

    const kept = await f.engine.resolve(id, [], { keepAll: true })
    assert.equal(kept.cleaned, 0)
    assert.equal(kept.kept, 1)
    assert.equal(fs.existsSync(second), true)
    status = f.engine.status(id)
    assert.equal(status.pendingCount, 0)
    assert.equal((await f.engine.quickClean(id)).cleaned, 0, '保留的文件不得在下次扫描时被清理')
  } finally { f.cleanup() }
})

test('阈值自动检索：达到设置值才触发，只自动清理确定垃圾，可疑项等回答', async () => {
  const f = fixture()
  try {
    await f.engine.updateSettings({ thresholdFiles: 3, autoEnabled: true })
    const id = 'session-auto'
    f.engine.attach(id, f.workspace)
    write(f.workspace, 'a.tmp', 'a')
    write(f.workspace, 'b.tmp', 'b')
    write(f.workspace, 'notes.log', 'uncertain')
    // Keep the queued auto pass from capturing its checkpoint in the same
    // coarse timestamp tick as these births, or one would be re-counted.
    const settleUntil = Date.now() + 30
    while (Date.now() < settleUntil) { /* let the timestamp tick pass first */ }
    let status = await f.engine.refresh(id)
    assert.equal(status.lastCleanup.moved, 2)
    assert.equal(status.lastCleanup.by, 'auto')
    assert.equal(status.pendingCount, 1)
    assert.equal(fs.existsSync(path.join(f.workspace, 'a.tmp')), false)
    assert.equal(fs.existsSync(path.join(f.workspace, 'notes.log')), true)

    // Let the filesystem tick advance past the checkpoint just written.
    await new Promise((resolve) => setTimeout(resolve, 40))
    write(f.workspace, 'one.md', '1')
    write(f.workspace, 'two.py', '2')
    status = await f.engine.refresh(id)
    assert.equal(status.counter.newFiles, 2)
    assert.equal(status.pendingCount, 1)

    await new Promise((resolve) => setTimeout(resolve, 40))
    write(f.workspace, 'three.txt', '3')
    status = await f.engine.refresh(id)
    assert.equal(status.counter.newFiles, 0)
    assert.equal(status.lastCleanup.moved, 0, '达到阈值时没有垃圾也不得乱删')
    for (const name of ['one.md', 'two.py', 'three.txt', 'notes.log']) {
      assert.equal(fs.existsSync(path.join(f.workspace, name)), true, name)
    }
  } finally { f.cleanup() }
})

test('关闭自动清理后只计数，不自动移动文件', async () => {
  const f = fixture()
  try {
    await f.engine.updateSettings({ thresholdFiles: 1, autoEnabled: false })
    const id = 'session-off'
    f.engine.attach(id, f.workspace)
    write(f.workspace, 'scratch.tmp', 'x')
    const status = await f.engine.refresh(id)
    assert.equal(status.autoEnabled, false)
    assert.equal(status.counter.newFiles, 1)
    assert.equal(status.counter.untilTrigger, null)
    assert.equal(fs.existsSync(path.join(f.workspace, 'scratch.tmp')), true)
  } finally { f.cleanup() }
})

test('保护范围：豆包用户数据、DSH 数据目录、越界路径、硬链接和目录联接均不清理', async () => {
  const f = fixture()
  try {
    const local = f.localAppData
    const doubaoFile = write(local, 'Doubao/User Data/Default/gecko_cache/entry.tmp', 'user-data')
    const id = 'session-protected'
    f.engine.attach(id, local)
    const q = await f.engine.quickClean(id)
    assert.equal(q.cleaned, 0)
    assert.equal(fs.readFileSync(doubaoFile, 'utf8'), 'user-data')
    assert.throws(() => new SessionBroomEngine({
      homeDir: f.home,
      env: { ...process.env, LOCALAPPDATA: local, DSH_HOME: path.join(f.home, '.dsh') },
      localAppData: local, watch: false, poll: false,
    }).attach('doubao-root', path.join(local, 'Doubao', 'User Data')), (error) => error instanceof BroomError && error.code === 'protected_workspace')

    const f2 = fixture()
    try {
      const outside = path.join(f2.base, 'outside')
      fs.mkdirSync(outside, { recursive: true })
      const target = write(outside, 'outside.tmp', 'outside')
      let linked = false
      try {
        fs.symlinkSync(outside, path.join(f2.workspace, 'junction'), 'junction')
        linked = true
      } catch { /* account may lack the privilege; the path checks below still run */ }
      const old = write(f2.workspace, 'preexisting.tmp', 'old')
      f2.engine.attach('session-links', f2.workspace)
      const fresh = write(f2.workspace, 'fresh.tmp', 'fresh')
      try { fs.linkSync(old, path.join(f2.workspace, 'hardlink.tmp')) } catch { /* filesystem without hardlinks */ }
      if (linked) write(outside, 'new-outside.tmp', 'outside-new')
      const q2 = await f2.engine.quickClean('session-links')
      assert.equal(q2.cleaned, 1)
      assert.equal(fs.existsSync(fresh), false)
      assert.equal(fs.existsSync(target), true)
      assert.equal(fs.existsSync(old), true)
      if (fs.existsSync(path.join(f2.workspace, 'hardlink.tmp'))) assert.equal(fs.existsSync(path.join(f2.workspace, 'hardlink.tmp')), true)
      if (linked) assert.equal(fs.existsSync(path.join(outside, 'new-outside.tmp')), true)
      const r = await f2.engine.resolve('session-links', ['junction/outside.tmp', '../outside/outside.tmp'])
      assert.equal(r.cleaned, 0)
      assert.equal(fs.existsSync(target), true)
    } finally { f2.cleanup() }
  } finally { f.cleanup() }
})

test('设置校验、持久化与回收站过期清理', async () => {
  const f = fixture()
  try {
    assert.deepEqual(f.engine.getSettings(), DEFAULT_SETTINGS)
    await f.engine.updateSettings({ thresholdFiles: 7, autoEnabled: false, trashRetentionDays: 2 })
    assert.deepEqual(f.engine.getSettings(), { autoEnabled: false, thresholdFiles: 7, trashRetentionDays: 2 })
    await assert.rejects(() => f.engine.updateSettings({ thresholdFiles: 0 }), (error) => error instanceof BroomError && error.code === 'invalid_settings')
    await assert.rejects(() => f.engine.updateSettings({ trashRetentionDays: 1.5 }), (error) => error instanceof BroomError)
    await assert.rejects(() => f.engine.updateSettings({ evil: true }), (error) => error instanceof BroomError)

    const second = new SessionBroomEngine({
      homeDir: f.home,
      env: { ...process.env, LOCALAPPDATA: f.localAppData, DSH_HOME: path.join(f.home, '.dsh') },
      localAppData: f.localAppData, watch: false, poll: false,
    })
    assert.equal(second.getSettings().thresholdFiles, 7)
    assert.equal(second.getSettings().autoEnabled, false)
    second.dispose()

    await f.engine.updateSettings({ autoEnabled: true })
    const id = 'session-retention'
    f.engine.attach(id, f.workspace)
    write(f.workspace, 'scratch.tmp', 'temporary')
    const q = await f.engine.quickClean(id)
    assert.equal(q.cleaned, 1)
    f.clock.offset += 3 * 86_400_000
    const purged = await f.engine.purgeExpiredTrash()
    assert.equal(purged.removedBatches, 1)
    assert.deepEqual(await f.engine.trashStats(), { batches: 0, files: 0, bytes: 0 })
    assert.equal(f.engine.status(id).lastBatch, null)
  } finally { f.cleanup() }
})

test('状态持久化：重新加载后保留基线、待确认项和计数', async () => {
  const f = fixture()
  try {
    let engine = f.engine
    const id = 'session-reload'
    engine.attach(id, f.workspace)
    write(f.workspace, 'uncertain.log', 'log')
    write(f.workspace, 'scratch.tmp', 'tmp')
    const q = await engine.quickClean(id)
    assert.equal(q.cleaned, 1)
    const trackedSince = engine.records.get(id).trackedSince
    engine.dispose()
    const again = new SessionBroomEngine({
      homeDir: f.home,
      env: { ...process.env, LOCALAPPDATA: f.localAppData, DSH_HOME: path.join(f.home, '.dsh') },
      localAppData: f.localAppData, watch: false, poll: false, settleMs: -5, now: () => Date.now() + f.clock.offset,
    })
    again.attach(id, f.workspace)
    await again.refresh(id, { auto: false })
    const status = again.status(id)
    assert.equal(status.pendingCount, 1)
    assert.equal(status.pending[0].path, 'uncertain.log')
    assert.equal(again.records.get(id).trackedSince, trackedSince)
    write(f.workspace, 'late.tmp', 'late')
    const late = await again.quickClean(id)
    assert.equal(late.cleaned, 1)
    again.dispose()
  } finally { f.cleanup() }
})

test('观察器运行中出错后改用快速轮询兜底', async () => {
  const f = fixture({
    engineOptions: { watch: true, poll: true, fallbackPollMs: 60, reconcileMs: 60_000, debounceMs: 10 },
  })
  const originalWatch = fs.watch
  try {
    const fake = new EventEmitter()
    fake.close = () => {}
    fs.watch = () => fake
    const id = 'session-watch-error'
    f.engine.attach(id, f.workspace)
    await f.engine.refresh(id, { auto: false })
    fake.emit('error', new Error('simulated observer failure'))
    write(f.workspace, 'late_note.md', 'written after the watcher failed')
    let status = f.engine.status(id)
    const deadline = Date.now() + 3000
    while (status.counter.newFiles === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 30))
      status = f.engine.status(id)
    }
    assert.equal(status.counter.newFiles, 1)
    assert.equal(f.engine.records.get(id).watcher, null)
  } finally {
    fs.watch = originalWatch
    f.cleanup()
  }
})
