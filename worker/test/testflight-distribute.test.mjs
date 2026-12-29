import { generateKeyPairSync, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { candidateBuilds, createClient, createToken, distribute } from '../scripts/testflight-distribute.mjs'

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const credentials = { keyId: 'KEY', issuerId: 'ISSUER', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) }
const options = { bundleId: 'dev.example.app', groupName: 'Public Beta', builds: ['10.2', '10.1'], whatsNew: 'Try it', delay: 0, wait: async () => {}, log: () => {} }

function appStore({ states = ['VALID'], version = '10.1', submissions = [], waiting = [], texts = [], internal = false } = {}) {
  const calls = []
  let polls = 0
  const request = async (method, path, { query, body } = {}) => {
    calls.push({ method, path, body })
    if (method !== 'GET') return null
    if (path === '/v1/apps') return { data: [{ id: 'app', attributes: { bundleId: 'dev.example.app', primaryLocale: 'en-AU' } }] }
    if (path === '/v1/betaGroups') return { data: [{ id: 'group', attributes: { name: 'Public Beta', isInternalGroup: internal } }] }
    if (path === '/v1/betaAppReviewSubmissions') return { data: submissions }
    if (path.endsWith('/betaBuildLocalizations')) return { data: texts }
    if (path.endsWith('/buildBetaDetail')) return { data: { id: 'detail' } }
    if (query['filter[betaAppReviewSubmission.betaReviewState]']) return { data: waiting }
    const state = states[Math.min(polls++, states.length - 1)]
    if (state instanceof Error) throw state
    return { data: state ? [{ id: 'build', attributes: { version, processingState: state, expired: false } }] : [] }
  }
  return { request, calls, writes: () => calls.filter(({ method }) => method !== 'GET').map(({ method, path }) => `${method} ${path}`) }
}

test('waits for Apple, submits the build for review, then adds it to the group', async () => {
  const store = appStore({ states: [null, 'PROCESSING', Object.assign(new Error('busy'), { status: 503 }), 'VALID'] })
  await expect(distribute(store.request, options)).resolves.toEqual({ status: 'added', version: '10.1' })
  expect(store.writes()).toEqual([
    'POST /v1/betaBuildLocalizations',
    'PATCH /v1/buildBetaDetails/detail',
    'POST /v1/betaAppReviewSubmissions',
    'POST /v1/builds/build/relationships/betaGroups',
  ])
  expect(store.calls.at(-1).body).toEqual({ data: [{ type: 'betaGroups', id: 'group' }] })
})

test('a rerun does not submit twice or replace the test notes', async () => {
  const store = appStore({ submissions: [{ id: 'review' }], texts: [{ id: 'text', attributes: { whatsNew: 'Written by hand' } }] })
  await distribute(store.request, options)
  expect(store.writes()).toEqual(['POST /v1/builds/build/relationships/betaGroups'])
})

test('leaves the build out while another one is in review', async () => {
  const store = appStore({ waiting: [{ attributes: { version: '9.1' } }], texts: [{ id: 'text', attributes: { whatsNew: 'Notes' } }] })
  await expect(distribute(store.request, options)).resolves.toEqual({ status: 'waiting', version: '10.1', other: '9.1' })
  expect(store.writes()).toEqual([])
})

test('stops when the build or group cannot be used', async () => {
  await expect(distribute(appStore({ states: ['INVALID'] }).request, options)).rejects.toThrow('could not process')
  await expect(distribute(appStore({ states: ['PROCESSING'] }).request, { ...options, attempts: 2 })).rejects.toThrow('not ready in time')
  await expect(distribute(appStore({ states: [Object.assign(new Error('denied'), { status: 403 })] }).request, options)).rejects.toThrow('denied')
  await expect(distribute(appStore({ internal: true }).request, options)).rejects.toThrow('No external TestFlight group')
})

test('finds the upload after a rerun and rejects malformed build numbers', () => {
  expect(candidateBuilds({ runId: '52', runAttempt: '3' })).toEqual(['52.3', '52.2', '52.1'])
  expect(candidateBuilds({ build: '52.1' })).toEqual(['52.1'])
  expect(() => candidateBuilds({ build: '52.1,53.1' })).toThrow('Invalid build number')
  expect(() => candidateBuilds({})).toThrow('is required')
})

test('signs requests with ES256 and reports Apple errors', async () => {
  const [header, payload, signature] = createToken(credentials, 1_000_000).split('.')
  expect(JSON.parse(Buffer.from(header, 'base64url'))).toEqual({ alg: 'ES256', kid: 'KEY', typ: 'JWT' })
  expect(JSON.parse(Buffer.from(payload, 'base64url'))).toEqual({ iss: 'ISSUER', iat: 1000, exp: 1600, aud: 'appstoreconnect-v1' })
  expect(verify('sha256', Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true)

  const client = createClient(credentials, async () => Response.json({ errors: [{ code: 'FORBIDDEN_ERROR', detail: 'Wrong role' }] }, { status: 403 }))
  await expect(client('GET', '/v1/apps')).rejects.toMatchObject({ status: 403, message: expect.stringContaining('FORBIDDEN_ERROR: Wrong role') })
})

test('the workflow follows both upload workflows by name', () => {
  const read = (name) => readFileSync(resolve(import.meta.dirname, `../../.github/workflows/${name}.yml`), 'utf8')
  expect(read('testflight-distribute')).toContain('workflows: ["TestFlight", "Release"]')
  expect(read('testflight')).toMatch(/^name: TestFlight$/m)
  expect(read('release')).toMatch(/^name: Release$/m)
})
