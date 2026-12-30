/**
 * Documentation counts must equal what the tools report.
 *
 * Prose drifted repeatedly in this milestone (313 → 328 → 329 → 337, and the
 * dictionary was documented as 508 while it held 512), so the numbers are
 * checked mechanically instead of by eye. Run from the package root.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const DEFAULT_DOCS = [
  'AGENTS.md',
  'README.md',
  'README.en.md',
  'docs/spec.md',
  'docs/design.md',
  'CONTRIBUTING.md',
]

/**
 * Count main and fragment entries in `src/client.js`'s `DICTIONARY_EN` without
 * double-counting the trailing `Object.assign(DICTIONARY_EN, { ... })` block.
 * @param {string} source - full contents of `src/client.js`.
 * @returns {{ main: number, frag: number, total: number }}
 */
export function countClientDictionary(source) {
  const dictStart = source.indexOf('const DICTIONARY_EN = {')
  if (dictStart === -1) throw new Error('DICTIONARY_EN declaration not found')
  const dictEnd = source.indexOf('Object.fromEntries(Object.keys(DICTIONARY_EN)', dictStart)
  if (dictEnd === -1) throw new Error('DICTIONARY_ZH terminator not found')
  const fragStart = source.indexOf('Object.assign(DICTIONARY_EN, {', dictStart)
  const hasFrag = fragStart !== -1 && fragStart < dictEnd
  const mainEnd = hasFrag ? fragStart : dictEnd
  const keyPattern = /^      "(?:[^"\\]|\\.)*":/gm
  const main = (source.slice(dictStart, mainEnd).match(keyPattern) ?? []).length
  const frag = hasFrag ? (source.slice(fragStart, dictEnd).match(keyPattern) ?? []).length : 0
  return { main, frag, total: main + frag }
}

/**
 * Scan documentation files for stale test or dictionary counts.
 * @param {object} options
 * @param {string[]} [options.docs]
 * @param {(file: string) => string} [options.readText]
 * @param {number} options.tests
 * @param {number} options.main
 * @param {number} options.frag
 * @returns {string[]} human-readable mismatch messages.
 */
export function findDocCountMismatches({
  docs = DEFAULT_DOCS,
  readText = file => readFileSync(file, 'utf8'),
  tests,
  main,
  frag,
}) {
  const total = main + frag
  const allowed = new Set([tests, main, frag, total])
  const mismatches = []
  for (const file of docs) {
    const lines = readText(file).split('\n')
    lines.forEach((line, index) => {
      // A count inside a historical milestone or revision-log entry describes
      // past state, not the current tree.
      const historical = /基线|此前|原本|曾经|实测|22d86ee|→ 依据：|docs\/handoffs\//.test(line)
      for (const [, count] of line.matchAll(/(\d{3,}) 条/g)) {
        const value = Number(count)
        if (allowed.has(value) || historical) continue
        mismatches.push(`${file}:${index + 1}: "${value} 条" matches no measured count (tests ${tests}, dict ${main}+${frag}=${total})`)
      }
      // A "X/Y" pair only counts as a test claim when both halves agree.
      for (const [, left, right] of line.matchAll(/(\d{3,})\/(\d{3,})/g)) {
        if (left !== right || historical) continue
        if (allowed.has(Number(left))) continue
        mismatches.push(`${file}:${index + 1}: "${left}/${right}" is not the measured test count (${tests})`)
      }
      for (const [, count, unit] of line.matchAll(/\b(\d{3,}) (tests|entries)\b/gi)) {
        const value = Number(count)
        if (allowed.has(value) || historical) continue
        mismatches.push(`${file}:${index + 1}: "${value} ${unit}" matches no measured count (tests ${tests}, dict ${main}+${frag}=${total})`)
      }
    })
  }
  return mismatches
}

/**
 * Extract the test count from Node's test runner summary. Node prints the
 * spec summary (`ℹ tests N`) on a TTY and TAP (`# tests N`) when stdout is
 * not a TTY, for example on GitHub Actions.
 * @param {string} output - combined test runner output.
 * @returns {number | null} parsed test count, or null when absent.
 */
export function parseTestCount(output) {
  const plain = String(output).replace(/\x1b\[[0-9;]*m/g, '')
  const match = /(?:^|\n)\s*(?:ℹ|#)\s*tests\s+(\d+)/.exec(plain)
  return match === null ? null : Number(match[1])
}

function isCliEntry() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return fileURLToPath(import.meta.url) === process.argv[1]
  }
}

if (isCliEntry()) {
  const run = execFileSync('npm', ['test'], { encoding: 'utf8' })
  const tests = parseTestCount(run)
  if (tests === null) {
    console.error('could not parse test count from npm test output')
    process.exit(1)
  }
  const { main, frag, total } = countClientDictionary(readFileSync('src/client.js', 'utf8'))
  const mismatches = findDocCountMismatches({ tests, main, frag })
  for (const line of mismatches) console.log(line)
  console.log(`tests=${tests} dict=${main}+${frag}=${total} mismatches=${mismatches.length}`)
  process.exit(mismatches.length === 0 ? 0 : 1)
}
