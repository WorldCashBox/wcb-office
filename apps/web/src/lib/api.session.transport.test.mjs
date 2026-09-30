/**
 * Office C5 session transport probes (no vitest in Office package).
 * Run: node --experimental-strip-types apps/web/src/lib/api.session.transport.test.mjs
 * from office repo root (or this file's directory-relative import).
 */
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const apiTs = pathToFileURL(path.join(here, 'api.ts')).href

function installGlobals() {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  }
  globalThis.window = {
    location: {
      origin: 'https://office.worldcashbox.ru',
      pathname: '/dashboard',
      search: '',
      hash: '',
      href: 'https://office.worldcashbox.ru/dashboard',
    },
  }
}

function meUser(id = 'user-a', org = 'org-a') {
  return {
    id,
    email: `${id}@example.com`,
    name: id,
    role: 'admin',
    org_id: org,
    modules: ['content'],
  }
}

async function loadApi(fetchImpl) {
  // Bust module cache between scenarios via query (Node ESM caches by URL).
  const bust = `${apiTs}?t=${Date.now()}-${Math.random()}`
  globalThis.fetch = fetchImpl
  return import(bust)
}

async function scenarioSingleFlightDelayedMe() {
  installGlobals()
  const calls = []
  let mode = 'bootstrap'
  let finishMe
  let meStarted
  const confirmingStarted = new Promise((resolve) => {
    meStarted = resolve
  })
  const confirming = new Promise((resolve) => {
    finishMe = resolve
  })
  let probes = 0
  let resourceHits = 0

  const { api, getConfirmedSessionContext } = await loadApi(async (url, options) => {
    const href = String(url)
    calls.push({ url: href, method: (options?.method || 'GET').toUpperCase() })
    if (href.includes('/api/v1/auth/me')) {
      if (mode === 'bootstrap') return Response.json(meUser())
      probes += 1
      if (probes === 1) {
        meStarted()
        return confirming
      }
      return Response.json(meUser())
    }
    if (href.includes('/api/v1/auth/refresh')) return Response.json({ ok: true, user: meUser() })
    if (href.includes('/api/v1/modules')) {
      resourceHits += 1
      if (resourceHits <= 2) return Response.json({ detail: 'expired' }, { status: 401 })
      return Response.json({ items: [] })
    }
    return new Response('x', { status: 500 })
  })

  await api('/api/v1/auth/me')
  assert.ok(getConfirmedSessionContext())
  mode = 'pending'
  const first = api('/api/v1/modules').catch((e) => e)
  await confirmingStarted
  const second = api('/api/v1/modules').catch((e) => e)
  await new Promise((r) => setTimeout(r, 20))
  const refreshCalls = calls.filter((c) => c.url.includes('/auth/refresh')).length
  assert.equal(refreshCalls, 1, `expected 1 refresh, got ${refreshCalls}`)
  finishMe(Response.json(meUser()))
  await Promise.all([first, second])
  console.log(JSON.stringify({ office: 'single_flight_delayed_me', refreshCalls, ok: true }))
}

async function scenarioDelayedCookieCasLoser() {
  installGlobals()
  let resourceHits = 0
  let meHits = 0
  let winnerCookieAt = 0
  const { api, getConfirmedSessionContext } = await loadApi(async (url) => {
    const href = String(url)
    if (href.includes('/api/v1/auth/refresh')) {
      winnerCookieAt = Date.now() + 300
      return Response.json({ detail: 'cas' }, { status: 401 })
    }
    if (href.includes('/api/v1/auth/me')) {
      meHits += 1
      if (meHits === 1) return Response.json(meUser())
      if (Date.now() < winnerCookieAt) return Response.json({ detail: 'stale' }, { status: 401 })
      return Response.json(meUser())
    }
    if (href.includes('/api/v1/modules')) {
      resourceHits += 1
      if (resourceHits === 1) return Response.json({ detail: 'expired' }, { status: 401 })
      return Response.json({ items: [] })
    }
    return new Response('x', { status: 500 })
  })

  await api('/api/v1/auth/me')
  const before = { ...getConfirmedSessionContext() }
  await api('/api/v1/modules')
  assert.deepEqual(getConfirmedSessionContext(), before)
  assert.ok(meHits >= 3)
  console.log(JSON.stringify({ office: 'delayed_cookie_cas_loser', meHits, ok: true }))
}

async function scenarioRefresh200Me503() {
  installGlobals()
  let meHits = 0
  const { api, getConfirmedSessionContext, SessionError } = await loadApi(async (url) => {
    const href = String(url)
    if (href.includes('/api/v1/auth/me')) {
      meHits += 1
      if (meHits === 1) return Response.json(meUser())
      return Response.json({ detail: 'down' }, { status: 503 })
    }
    if (href.includes('/api/v1/auth/refresh')) {
      return Response.json({ ok: true, user: meUser() })
    }
    if (href.includes('/api/v1/modules')) {
      return Response.json({ detail: 'expired' }, { status: 401 })
    }
    return new Response('x', { status: 500 })
  })

  await api('/api/v1/auth/me')
  const before = { ...getConfirmedSessionContext() }
  let err
  try {
    await api('/api/v1/modules')
  } catch (e) {
    err = e
  }
  assert.ok(err instanceof SessionError)
  assert.equal(err.kind, 'office_unavailable')
  assert.deepEqual(getConfirmedSessionContext(), before)
  console.log(JSON.stringify({ office: 'refresh200_me503', ok: true }))
}

async function scenarioTrueRevoke() {
  installGlobals()
  let confirmOk = true
  const { api, getConfirmedSessionContext, SessionError } = await loadApi(async (url) => {
    const href = String(url)
    if (href.includes('/api/v1/auth/me')) {
      if (confirmOk) return Response.json(meUser())
      return Response.json({ detail: 'gone' }, { status: 401 })
    }
    if (href.includes('/api/v1/auth/refresh')) {
      return Response.json({ detail: 'revoked' }, { status: 401 })
    }
    if (href.includes('/api/v1/modules')) {
      return Response.json({ detail: 'expired' }, { status: 401 })
    }
    return new Response('x', { status: 500 })
  })

  await api('/api/v1/auth/me')
  confirmOk = false
  let err
  try {
    await api('/api/v1/modules')
  } catch (e) {
    err = e
  }
  assert.ok(err instanceof SessionError)
  assert.equal(err.kind, 'unauthorized')
  assert.equal(getConfirmedSessionContext(), null)
  console.log(JSON.stringify({ office: 'true_revoke', ok: true }))
}

async function scenarioScopeChange() {
  installGlobals()
  let mePhase = 0
  const { api, SessionError } = await loadApi(async (url, options) => {
    const href = String(url)
    if (href.includes('/api/v1/auth/me')) {
      mePhase += 1
      if (mePhase === 1) return Response.json(meUser('user-a', 'org-a'))
      return Response.json(meUser('user-b', 'org-b'))
    }
    if (href.includes('/api/v1/auth/refresh')) {
      return Response.json({ ok: true, user: meUser('user-b', 'org-b') })
    }
    if (href.includes('/api/v1/modules') && (options?.method || 'GET').toUpperCase() !== 'GET') {
      return Response.json({ detail: 'expired' }, { status: 401 })
    }
    if (href.includes('/api/v1/modules')) {
      return Response.json({ detail: 'expired' }, { status: 401 })
    }
    return new Response('x', { status: 500 })
  })

  await api('/api/v1/auth/me')
  let err
  try {
    await api('/api/v1/modules', { method: 'PATCH', body: JSON.stringify({ x: 1 }) })
  } catch (e) {
    err = e
  }
  assert.ok(err instanceof SessionError)
  assert.equal(err.kind, 'session_context_changed')
  console.log(JSON.stringify({ office: 'scope_change', ok: true }))
}

await scenarioSingleFlightDelayedMe()
await scenarioDelayedCookieCasLoser()
await scenarioRefresh200Me503()
await scenarioTrueRevoke()
await scenarioScopeChange()
console.log('Office C5 transport: all scenarios passed')
