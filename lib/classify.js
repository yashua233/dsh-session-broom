/**
 * Conservative file triage for the session broom.
 *
 * Only `garbage` is eligible for unattended cleanup. `review` is suspicious
 * enough to ask the user, and `normal` is treated as a deliverable by default.
 * A path alone never grants deletion: the engine also checks that the file is
 * new in this session, regular, outside protected roots, and still unchanged.
 */

const CERTAIN_CACHE_DIRS = new Set([
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.nyc_output',
  '.parcel-cache',
])

const REVIEW_DIRS = new Set(['.cache', 'tmp', 'temp', '.tmp', '.temp', 'scratch', '.scratch'])

const GARBAGE_EXTENSIONS = new Map([
  ['.tmp', 'temp_ext'],
  ['.temp', 'temp_ext'],
  ['.pyc', 'python_cache'],
  ['.pyo', 'python_cache'],
  ['.swp', 'editor_swap'],
  ['.swo', 'editor_swap'],
  ['.swx', 'editor_swap'],
  ['.stackdump', 'crash_dump'],
  ['.dmp', 'crash_dump'],
  ['.hdmp', 'crash_dump'],
  ['.mdmp', 'crash_dump'],
])

const REVIEW_EXTENSIONS = new Map([
  ['.log', 'log'],
  ['.old', 'backup'],
  ['.orig', 'backup'],
  ['.rej', 'backup'],
  ['.save', 'backup'],
  ['.part', 'partial_download'],
  ['.partial', 'partial_download'],
  ['.crdownload', 'partial_download'],
  ['.download', 'partial_download'],
  ['.out', 'generated_output'],
  ['.err', 'generated_output'],
  ['.trace', 'generated_output'],
  ['.cpuprofile', 'generated_output'],
  ['.heapprofile', 'generated_output'],
  ['.heapsnapshot', 'generated_output'],
  ['.tsbuildinfo', 'generated_output'],
  ['.pid', 'generated_output'],
])

const TEMP_NAME = /^(?:tmp|temp|debug|dbg|probe|scratch|diag|dump)(?:[-_.]|$)/i
const TEMP_UNDERSCORE_NAME = /^_(?:tmp|temp|debug|dbg|probe|scratch|diag|dump|check|verify|qa|fix|test)(?:[-_.]|$)/i
const SCREENSHOT_NAME = /^(?:screenshot|screen[-_ ]?shot|capture|captured)(?:[-_. ]|\d)/i
const BACKUP_NAME = /\.(?:bak|backup)(?:$|[-._])/i
const GENERATED_LOG_NAME = /\.log(?:$|[-._]\d)/i
const TEMP_INFIX = /\.(?:tmp|temp)(?:[-._][^/]+)?$/i

/**
 * Classify one path relative to the session workspace.
 * @param {string} relPath POSIX-style relative path.
 * @returns {{ grade: 'garbage' | 'review' | 'normal', reason: string }}
 */
export function classifyFile(relPath) {
  const rel = String(relPath ?? '').replaceAll('\\', '/').replace(/^\/+/, '')
  const segments = rel.split('/').filter(Boolean)
  const base = segments.at(-1) ?? ''
  const lower = base.toLowerCase()
  const parentDirs = segments.slice(0, -1).map((part) => part.toLowerCase())
  const ext = lower.includes('.') && !lower.startsWith('.') || lower.lastIndexOf('.') > 0
    ? lower.slice(lower.lastIndexOf('.'))
    : ''

  if (parentDirs.some((part) => CERTAIN_CACHE_DIRS.has(part))) {
    return { grade: 'garbage', reason: 'project_cache' }
  }
  if (lower.startsWith('~$')) return { grade: 'garbage', reason: 'office_temp' }
  if (lower === '.ds_store' || lower === 'thumbs.db' || lower === 'ehthumbs.db') {
    return { grade: 'garbage', reason: 'os_junk' }
  }
  if (GARBAGE_EXTENSIONS.has(ext)) {
    return { grade: 'garbage', reason: GARBAGE_EXTENSIONS.get(ext) }
  }
  // Emacs autosaves and simple tilde backups share the same trailing-tilde form.
  if (lower.length > 1 && lower.endsWith('~') && !lower.startsWith('~$')) {
    return { grade: 'review', reason: 'backup' }
  }
  if (REVIEW_EXTENSIONS.has(ext)) {
    return { grade: 'review', reason: REVIEW_EXTENSIONS.get(ext) }
  }
  if (lower === '.coverage' || lower === '.eslintcache') {
    return { grade: 'review', reason: 'generated_output' }
  }
  if (BACKUP_NAME.test(lower)) return { grade: 'review', reason: 'backup' }
  if (GENERATED_LOG_NAME.test(lower)) return { grade: 'review', reason: 'log' }
  if (TEMP_INFIX.test(lower)) return { grade: 'review', reason: 'temp_name' }
  if (TEMP_NAME.test(lower) || TEMP_UNDERSCORE_NAME.test(lower)) {
    return { grade: 'review', reason: 'temp_name' }
  }
  if (SCREENSHOT_NAME.test(lower) && ext) {
    return { grade: 'review', reason: 'screenshot_name' }
  }
  if (parentDirs.some((part) => REVIEW_DIRS.has(part))) {
    return { grade: 'review', reason: 'temp_dir' }
  }
  // Many one-off probes in this workspace use a leading underscore. It is a
  // hint, never a deletion rule: these files only ever enter user review.
  if (looksLikeHiddenScratch(lower)) {
    return { grade: 'review', reason: 'underscore_temp' }
  }
  return { grade: 'normal', reason: 'new_file' }
}

function looksLikeHiddenScratch(lower) {
  if (!lower.startsWith('_') || lower.startsWith('__')) return false
  // Keep clearly named dot/config files and well-known metadata as normal.
  if (['_redirects', '_headers', '_config.yml', '_config.yaml'].includes(lower)) return false
  return true
}

/** Grade order used when the same path is reclassified for display. */
export function gradeRank(grade) {
  if (grade === 'garbage') return 0
  if (grade === 'review') return 1
  return 2
}
