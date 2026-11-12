/**
 * Grouping/ordering probes for /infra (no vitest in Office package).
 * Run from the office repo root:
 *   node --experimental-strip-types "apps/web/src/app/(app)/infra/model.test.mjs"
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const { attentionChecks, groupChecks, eventTitle } = await import(pathToFileURL(path.join(here, 'model.ts')).href)

const c = (key, status, group, name = key) => ({ key, name, status, group })

// attention: only non-ok, worst first, then by name
const checks = [c('a', 'ok', 'sites'), c('b', 'warn', 'backup', 'Б'), c('c', 'crit', 'sites', 'В'), c('d', 'unknown', null, 'Г'), c('e', 'warn', 'backup', 'А')]
assert.deepEqual(attentionChecks(checks).map((x) => x.key), ['c', 'e', 'b', 'd'])

// groups: agreed order, «other» last, empty groups dropped, counters
const groups = groupChecks([...checks, c('f', 'ok', 'zzz-new'), c('g', 'ok', 'services'), c('h', 'ok', '')])
assert.deepEqual(groups.map((g) => g.id), ['sites', 'services', 'backup', 'zzz-new', 'other'])
const sites = groups.find((g) => g.id === 'sites')
assert.deepEqual([sites.ok, sites.problems], [1, 1])
assert.equal(sites.checks[0].key, 'c') // problems first inside a group
assert.deepEqual(groups.find((g) => g.id === 'other').checks.map((x) => x.key).sort(), ['d', 'h'])

// old format: no group at all -> everything lands in «other»
assert.deepEqual(groupChecks([{ key: 'x', status: 'ok' }]).map((g) => g.id), ['other'])
assert.deepEqual(groupChecks([]), [])

// event titles
assert.equal(eventTitle({ key: 'baseline.accepted', title: 'x' }), 'Изменения на сервере подтверждены')
assert.equal(eventTitle({ key: 'disk.root', title: 'Диск' }), 'Диск')
console.log('infra model ok')
