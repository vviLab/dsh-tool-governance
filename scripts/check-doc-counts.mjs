/**
 * Documentation counts must equal what the tools report.
 *
 * Prose drifted repeatedly in this milestone (313 → 328 → 329 → 337, and the
 * dictionary was documented as 508 while it held 512), so the numbers are
 * checked mechanically instead of by eye. Run from the package root.
 */
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const run = execFileSync('npm', ['test'], { encoding: 'utf8' })
const tests = Number(/ℹ tests (\d+)/.exec(run)[1])

const source = readFileSync('src/client.js', 'utf8')
const dictStart = source.indexOf('const DICTIONARY_EN = {')
const dictEnd = source.indexOf('Object.fromEntries(Object.keys(DICTIONARY_EN)', dictStart)
const main = (source.slice(dictStart, dictEnd).match(/^      "(?:[^"\\]|\\.)*":/gm) ?? []).length
const fragStart = source.indexOf('Object.assign(DICTIONARY_EN, {')
const frag = (source.slice(fragStart, dictEnd).match(/^      "(?:[^"\\]|\\.)*":/gm) ?? []).length
const allowed = new Set([tests, main, frag, main + frag])

const docs = ['AGENTS.md', 'README.md', 'docs/spec.md', 'CONTRIBUTING.md',
  'docs/handoffs/2026-12-08-ui-review-fixes.md',
  'docs/handoffs/2026-12-08-live-verification-and-polish.md']
let bad = 0
for (const file of docs) {
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, index) => {
    // A count inside a "baseline / previously / wrongly documented as" sentence
    // describes past state, not the current tree.
    const historical = /基线|此前|原本|曾经|实测/.test(line)
    for (const [, count] of line.matchAll(/(\d{3}) 条/g)) {
      const value = Number(count)
      if (allowed.has(value) || historical) continue
      console.log(`${file}:${index + 1}: "${value} 条" matches no measured count (tests ${tests}, dict ${main}+${frag})`)
      bad += 1
    }
    // A "X/Y" pair only counts as a test claim when both halves agree.
    for (const [, left, right] of line.matchAll(/(\d{3})\/(\d{3})/g)) {
      if (left !== right) continue
      if (allowed.has(Number(left))) continue
      console.log(`${file}:${index + 1}: "${left}/${right}" is not the measured test count (${tests})`)
      bad += 1
    }
  })
}
console.log(`tests=${tests} dict=${main}+${frag}=${main + frag} mismatches=${bad}`)
process.exit(bad === 0 ? 0 : 1)
