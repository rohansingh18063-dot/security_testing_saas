// Live status in the terminal. Run:  node scripts/watch-status.mjs
// Shows which stage of the Phases 3-7 merge/test is done, the newest reports, and which agent steps
// are still running (read from the workflow journal when it can be found). Read-only. Ctrl+C to stop.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const RUN = path.join(ROOT, 'docs', 'test-run')
const RUN_ID = process.argv[2] || 'wf_a94eefb9-34f'

const STAGES = [
  ['Merge (copy files)', ['phase37-m1-copy']],
  ['Wire (hub files)', ['phase37-wire-shared', 'phase37-wire-api-core', 'phase37-wire-api', 'phase37-wire-workers', 'phase37-wire-web-hub', 'phase37-wire-ci-docs']],
  ['Install + build', ['phase37-install-build']],
  ['Test: API AI/T2', ['phase37-api-ai-t2', 'phase37-ai-t2', 'phase37-llm-ai-t2']],
  ['Test: API remediation/live', ['phase37-api-remed-live', 'phase37-remediation-live']],
  ['Test: API advisory/enterprise', ['phase37-api-advisory-enterprise', 'phase37-advisory-enterprise', 'phase37-api-b', 'phase37-advisory']],
  ['Test: web', ['phase37-web']],
  ['Test: workers', ['phase37-workers']],
  ['Test: database', ['phase37-database', 'phase37-db']],
  ['Test: Docker', ['phase37-docker']],
  ['End-to-end', ['phase37-e2e']],
  ['Final verify', ['phase37-f1-verify']],
  ['Docs + summary', ['PHASE37-SUMMARY', 'phase37-docs']],
]

const has = n => fs.existsSync(path.join(RUN, n + '.md'))
const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago' }
const G = s => `\x1b[32m${s}\x1b[0m`, Y = s => `\x1b[33m${s}\x1b[0m`, D = s => `\x1b[90m${s}\x1b[0m`, B = s => `\x1b[1m${s}\x1b[0m`

function findJournal() {
  const base = path.join(os.homedir(), '.claude', 'projects')
  try {
    for (const proj of fs.readdirSync(base)) {
      for (const sess of fs.readdirSync(path.join(base, proj))) {
        const j = path.join(base, proj, sess, 'subagents', 'workflows', RUN_ID, 'journal.jsonl')
        if (fs.existsSync(j)) return j
      }
    }
  } catch { /* ignore */ }
  return null
}

function agentsDone() {
  const j = findJournal()
  if (!j) return null
  try {
    const lines = fs.readFileSync(j, 'utf8').split('\n').filter(Boolean)
    let done = 0
    for (const l of lines) { try { if (JSON.parse(l).type === 'result') done++ } catch { /* ignore */ } }
    return done
  } catch { return null }
}

function draw() {
  const out = []
  out.push(B('LIVE STATUS: Phases 3-7 merge and test') + D('   (run ' + RUN_ID + ', Ctrl+C to stop)'))
  out.push(D(new Date().toLocaleString()))
  const done = agentsDone()
  if (done !== null) out.push(`Agent steps finished so far: ${B(String(done))}`)
  out.push('')
  let current = null
  for (const [name, keys] of STAGES) {
    const have = keys.filter(has).length
    const full = have >= (name.startsWith('Test: API') || name === 'Test: database' || name === 'Docs + summary' ? 1 : keys.length)
    const mark = full ? G('[done]   ') : have ? Y('[partial]') : D('[waiting]')
    if (!full && current === null) current = name
    out.push(`${mark} ${name}`)
  }
  out.push('')
  out.push(Y('Probably working on now: ') + (current ?? 'everything has a report, check PHASE37-SUMMARY.md'))
  out.push('')
  out.push(B('Newest reports'))
  const files = fs.readdirSync(RUN).filter(f => f.startsWith('phase37-') || f === 'PHASE37-SUMMARY.md')
    .map(f => ({ f, t: fs.statSync(path.join(RUN, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(0, 6)
  for (const { f, t } of files) {
    out.push(`- ${f.replace(/\.md$/, '')} ${D('(' + ago(t) + ')')}`)
    try {
      const body = fs.readFileSync(path.join(RUN, f), 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#'))
      if (body[0]) out.push(D('    ' + body[0].slice(0, 150)))
    } catch { /* ignore */ }
  }
  out.push('')
  out.push(D('Risky features stay OFF by default. Gates G3-G6 are NOT met. Nothing is committed.'))
  process.stdout.write('\x1b[2J\x1b[H' + out.join('\n') + '\n')
}

draw()
setInterval(() => { try { draw() } catch (e) { /* keep running */ } }, 5000)
