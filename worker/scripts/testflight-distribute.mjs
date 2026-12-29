#!/usr/bin/env node

// Submits an uploaded iOS build for beta review and adds it to the public TestFlight group.
import { sign } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const API = 'https://api.appstoreconnect.apple.com'
const IN_REVIEW = 'WAITING_FOR_REVIEW,IN_REVIEW'

export function candidateBuilds({ build, runId, runAttempt }) {
  if (build) {
    if (!/^[1-9]\d*\.[1-9]\d*$/.test(build)) throw new Error(`Invalid build number: ${build}`)
    return [build]
  }
  if (!/^[1-9]\d*$/.test(runId ?? '') || !/^[1-9]\d?$/.test(runAttempt ?? '')) throw new Error('A build number, or a run ID and attempt, is required')
  // Rerunning only the failed jobs raises the attempt without a new upload.
  return Array.from({ length: Number(runAttempt) }, (_, i) => `${runId}.${Number(runAttempt) - i}`)
}

export function createToken({ keyId, issuerId, privateKey }, now = Date.now()) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const iat = Math.floor(now / 1000)
  const unsigned = `${encode({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${encode({ iss: issuerId, iat, exp: iat + 600, aud: 'appstoreconnect-v1' })}`
  return `${unsigned}.${sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

export function createClient(credentials, fetcher = fetch) {
  return async (method, path, { query, body } = {}) => {
    const url = new URL(path, API)
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
    const response = await fetcher(url, {
      method,
      signal: AbortSignal.timeout(30_000),
      // A new token each time, because waiting for Apple can outlast one.
      headers: { Authorization: `Bearer ${createToken(credentials)}`, ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    })
    const json = await response.json().catch(() => null)
    if (response.ok) return json
    const details = (json?.errors ?? []).map((error) => `${error.code}: ${error.detail ?? error.title}`).join('; ')
    throw Object.assign(new Error(`${method} ${url.pathname} failed with ${response.status}. ${details}`), { status: response.status })
  }
}

async function waitForBuild(request, appId, builds, { attempts, delay, wait, log }) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let found = []
    try {
      found = (await request('GET', '/v1/builds', { query: { 'filter[app]': appId, 'filter[version]': builds.join(',') } })).data
    } catch (error) {
      // Rejected requests will not fix themselves. Network and server errors may.
      if (error.status >= 400 && error.status < 500 && error.status !== 429) throw error
      log(error.message)
    }
    const build = builds.map((version) => found.find((item) => item.attributes.version === version)).find(Boolean)
    const state = build?.attributes.processingState ?? 'not listed yet'
    if (build?.attributes.expired) throw new Error(`Build ${build.attributes.version} has expired`)
    if (state === 'VALID') return build
    if (state === 'FAILED' || state === 'INVALID') throw new Error(`Apple could not process build ${build.attributes.version}: ${state}`)
    log(`Build ${builds[0]}: ${state}`)
    if (attempt < attempts) await wait(delay)
  }
  throw new Error(`Build ${builds[0]} was not ready in time`)
}

export async function distribute(request, { bundleId, groupName, builds, whatsNew, attempts = 80, delay = 30_000, wait = sleep, log = console.log }) {
  const apps = (await request('GET', '/v1/apps', { query: { 'filter[bundleId]': bundleId } })).data
  const app = apps.find((item) => item.attributes.bundleId === bundleId)
  if (!app) throw new Error(`No app with the bundle ID ${bundleId}`)
  const groups = (await request('GET', '/v1/betaGroups', { query: { 'filter[app]': app.id, 'filter[name]': groupName } })).data
  const group = groups.find((item) => item.attributes.name === groupName && !item.attributes.isInternalGroup)
  if (!group) throw new Error(`No external TestFlight group named ${groupName}`)

  const build = await waitForBuild(request, app.id, builds, { attempts, delay, wait, log })
  const version = build.attributes.version

  const texts = (await request('GET', `/v1/builds/${build.id}/betaBuildLocalizations`)).data
  if (texts.length === 0) {
    await request('POST', '/v1/betaBuildLocalizations', { body: { data: {
      type: 'betaBuildLocalizations',
      attributes: { locale: app.attributes.primaryLocale, whatsNew },
      relationships: { build: { data: { type: 'builds', id: build.id } } },
    } } })
  }
  for (const text of texts.filter((item) => !item.attributes.whatsNew)) {
    await request('PATCH', `/v1/betaBuildLocalizations/${text.id}`, { body: { data: { type: 'betaBuildLocalizations', id: text.id, attributes: { whatsNew } } } })
  }

  const submissions = (await request('GET', '/v1/betaAppReviewSubmissions', { query: { 'filter[build]': build.id } })).data
  if (submissions.length === 0) {
    const waiting = (await request('GET', '/v1/builds', { query: {
      'filter[app]': app.id, 'filter[expired]': 'false', 'filter[betaAppReviewSubmission.betaReviewState]': IN_REVIEW,
    } })).data
    if (waiting.length > 0) return { status: 'waiting', version, other: waiting[0].attributes.version }
    const detail = (await request('GET', `/v1/builds/${build.id}/buildBetaDetail`)).data
    // Without this, an approved build waits for someone to press a button.
    await request('PATCH', `/v1/buildBetaDetails/${detail.id}`, { body: { data: { type: 'buildBetaDetails', id: detail.id, attributes: { autoNotifyEnabled: true } } } })
    await request('POST', '/v1/betaAppReviewSubmissions', { body: { data: {
      type: 'betaAppReviewSubmissions',
      relationships: { build: { data: { type: 'builds', id: build.id } } },
    } } })
  }
  await request('POST', `/v1/builds/${build.id}/relationships/betaGroups`, { body: { data: [{ type: 'betaGroups', id: group.id }] } })
  return { status: 'added', version }
}

async function main(env) {
  for (const name of ['ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_PRIVATE_KEY', 'BUNDLE_ID', 'TESTFLIGHT_GROUP']) {
    if (!env[name]) throw new Error(`${name} is not set`)
  }
  const builds = candidateBuilds({ build: env.BUILD_NUMBER, runId: env.UPLOAD_RUN_ID, runAttempt: env.UPLOAD_RUN_ATTEMPT })
  const request = createClient({ keyId: env.ASC_KEY_ID, issuerId: env.ASC_ISSUER_ID, privateKey: env.ASC_PRIVATE_KEY })
  const result = await distribute(request, {
    bundleId: env.BUNDLE_ID,
    groupName: env.TESTFLIGHT_GROUP,
    builds,
    whatsNew: 'Please try signing in, creating an alias and turning it off. See what changed at https://cuttlepost.com/changelog/',
  })
  const message = result.status === 'added'
    ? `Build ${result.version} is in ${env.TESTFLIGHT_GROUP}. Testers get it once Apple approves it.`
    : `Build ${result.version} was not added, because Apple is still reviewing build ${result.other}. Run this workflow again after that review.`
  console.log(result.status === 'added' ? message : `::warning::${message}`)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${message}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`TestFlight distribution failed: ${error.message}`)
    process.exit(1)
  })
}
