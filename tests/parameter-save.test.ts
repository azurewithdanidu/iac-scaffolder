import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { generateBicep } from '../src/lib/canvas/generate'
import { newCanvas, parameterFilePath, serializeCanvas, type CanvasModel } from '../src/lib/canvas/model'
import { addParameterSet, deleteParameterSet } from '../src/lib/canvas/parameters'
import { createGitHubHandlers } from '../src/lib/github/api'
import { GitHubClient } from '../src/lib/github/client'
import type { GitHubConfig } from '../src/lib/github/config'
import { GitHubStore } from '../src/lib/github/store'
import { ProjectStore } from '../src/lib/project-store'

const config: GitHubConfig = { slug: 'example', clientId: 'id', clientSecret: 'secret', encryptionSecret: 'independent-test-secret-0123456789', origin: 'http://localhost:3000', callbackUrl: 'http://localhost:3000/api/github/callback' }
const sha = (text: string) => createHash('sha1').update(text).digest('hex')
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-param-save-'))
  const database = join(directory, 'db.sqlite')
  const projects = new ProjectStore(database)
  const store = new GitHubStore(database)
  const project = projects.create('alice', { name: 'Params', description: '' })
  const files = new Map<string, { sha: string; content: string }>()
  const put = (path: string, content: string) => files.set(path, { sha: sha(content), content })
  const state = { committed: [] as Array<{ path: string; content?: string; deleted: boolean }>, branch: '', pullBody: '' }
  const fetchGitHub: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (url.pathname === '/user') return Response.json({ id: 15, login: 'example' })
    if (url.pathname === '/user/installations') return Response.json({ installations: [{ id: 12 }] })
    if (url.pathname === '/user/installations/12/repositories') return Response.json({ repositories: [{ id: 24, full_name: 'example/repo', private: true }] })
    if (url.pathname === '/repos/example/repo') return Response.json({ default_branch: 'main' })
    if (url.pathname === '/repos/example/repo/commits/main') return Response.json({ sha: 'a'.repeat(40), commit: { tree: { sha: 'b'.repeat(40) } } })
    if (url.pathname === '/repos/example/repo/git/trees/' + 'b'.repeat(40)) {
      return Response.json({ truncated: false, tree: Array.from(files, ([path, file]) => ({ path, type: 'blob', mode: '100644', sha: file.sha, size: Buffer.byteLength(file.content) })) })
    }
    const blob = Array.from(files.values()).find(file => url.pathname.endsWith(`/git/blobs/${file.sha}`))
    if (blob) return Response.json({ sha: blob.sha, size: Buffer.byteLength(blob.content), encoding: 'base64', content: Buffer.from(blob.content).toString('base64') })
    if (url.pathname.endsWith('/git/trees') && init?.method === 'POST') {
      state.committed = body.tree.map((entry: { path: string; content?: string; sha?: string | null }) => ({ path: entry.path, content: entry.content, deleted: entry.sha === null }))
      return Response.json({ sha: 'c'.repeat(40) }, { status: 201 })
    }
    if (url.pathname.endsWith('/git/commits') && init?.method === 'POST') return Response.json({ sha: 'd'.repeat(40) }, { status: 201 })
    if (url.pathname.endsWith('/git/refs') && init?.method === 'POST') { state.branch = body.ref; return Response.json({ ref: body.ref, object: { sha: body.sha } }, { status: 201 }) }
    if (url.pathname.endsWith('/pulls') && init?.method === 'POST') { state.pullBody = body.body; return Response.json({ html_url: 'https://github.com/example/repo/pull/9', number: 9 }, { status: 201 }) }
    throw new Error(`Unexpected GitHub request: ${init?.method ?? 'GET'} ${url.pathname}`)
  }
  const handlers = createGitHubHandlers({ identity: async () => ({ id: 'alice' }), config: () => config, store: () => store, client: token => new GitHubClient(token, fetchGitHub) })
  const save = (canvas: CanvasModel, extra: object) => handlers.iac(new Request('http://localhost:3000/api/github/iac', {
    method: 'PUT', headers: { origin: config.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: project.id, path: 'infra/main.bicep', canvas, bicepSha: null, canvasSha: null, repositoryId: 24, installationId: 12, branch: 'main', ...extra }),
  }))
  await store.saveConnection('alice', { id: 15, login: 'example' }, 'token', 3600, config.encryptionSecret)
  store.link('alice', project.id, 15, { id: 24, installationId: 12, fullName: 'example/repo', private: true })
  put('README.md', 'x')
  const open = (path?: string) => handlers.iac(new Request(`http://localhost:3000/api/github/iac?projectId=${project.id}${path ? `&path=${encodeURIComponent(path)}` : ''}`))
  const close = () => { store.close(); projects.close(); rmSync(directory, { recursive: true, force: true }) }
  return { files, put, state, save, open, close }
}

test('saving a group writes the template, every parameter file and the canvas, and deletes removed files', async () => {
  const { files, put, state, save, open, close } = await fixture()
  try {
    let model: CanvasModel = { ...newCanvas(), resources: [{ id: 'storage', module: 'avm/res/storage/storage-account', version: '0.33.3', deploymentName: 'storage', position: { x: 0, y: 0 }, params: { name: { mode: 'value', value: 'stdemo' } } }] }
    model = addParameterSet(model, { name: 'prod', environment: 'prod' }).model

    // New group: both files are created. Claiming a file already exists is a conflict.
    put('infra/parameters/prod.bicepparam', 'someone else\n')
    assert.equal((await save(model, { parameterShas: { 'infra/parameters/default.bicepparam': null, 'infra/parameters/prod.bicepparam': null } })).status, 409)
    files.delete('infra/parameters/prod.bicepparam')
    assert.equal((await save(model, { parameterShas: { 'other/parameters/x.bicepparam': null } })).status, 400)

    const saved = await save(model, { parameterShas: { 'infra/parameters/default.bicepparam': null, 'infra/parameters/prod.bicepparam': null } })
    assert.equal(saved.status, 200)
    assert.match(state.pullBody, /parameters\/prod\.bicepparam/)
    const generated = generateBicep(model)
    const byPath = new Map(state.committed.map(entry => [entry.path, entry]))
    assert.equal(byPath.get('infra/main.bicep')?.content, generated.content)
    assert.equal(byPath.get('infra/parameters/default.bicepparam')?.content, generated.parameterFiles[0].content)
    assert.equal(byPath.get('infra/parameters/prod.bicepparam')?.content, generated.parameterFiles[1].content)
    const canvas = JSON.parse(byPath.get('.cloudblueprint/groups/infra/main.bicep.canvas.json')?.content ?? '{}')
    assert.equal(canvas.parameterHashes.prod, sha256(generated.parameterFiles[1].content))

    // Open it again: managed parameter files come back with content and hashes, unmanaged ones as a listing.
    put('infra/main.bicep', generated.content)
    put('.cloudblueprint/groups/infra/main.bicep.canvas.json', byPath.get('.cloudblueprint/groups/infra/main.bicep.canvas.json')?.content ?? '')
    for (const file of generated.parameterFiles) put(parameterFilePath('infra/main.bicep', file.setId), file.content)
    put('infra/parameters/extra.bicepparam', 'using \'../main.bicep\'\n')
    const opened = await (await open('infra/main.bicep')).json()
    const prod = opened.parameterFiles.find((file: { path: string }) => file.path === 'infra/parameters/prod.bicepparam')
    assert.equal(prod.content, generated.parameterFiles[1].content)
    assert.equal(prod.contentHash, sha256(generated.parameterFiles[1].content))
    const extra = opened.parameterFiles.find((file: { path: string }) => file.path === 'infra/parameters/extra.bicepparam')
    assert.deepEqual(extra, { path: 'infra/parameters/extra.bicepparam', sha: sha('using \'../main.bicep\'\n'), managed: false, content: 'using \'../main.bicep\'\n', contentHash: sha256('using \'../main.bicep\'\n') })
    assert.equal(prod.managed, true)

    // Removing a file deletes it, but only when it was not changed on GitHub since it was opened.
    const without = deleteParameterSet(model, 'prod')
    const shas = Object.fromEntries(opened.parameterFiles.filter((file: { managed: boolean }) => file.managed).map((file: { path: string; sha: string }) => [file.path, file.sha]))
    assert.equal((await save(without, { bicepSha: sha(generated.content), canvasSha: opened.canvas.sha, parameterShas: { ...shas, 'infra/parameters/prod.bicepparam': '9'.repeat(40) } })).status, 409)
    assert.equal((await save(without, { bicepSha: sha(generated.content), canvasSha: opened.canvas.sha, parameterShas: shas })).status, 200)
    assert.deepEqual(state.committed.filter(entry => entry.deleted).map(entry => entry.path), ['infra/parameters/prod.bicepparam'])
    assert.equal(state.committed.some(entry => entry.path === 'infra/parameters/extra.bicepparam'), false)
    assert.ok(serializeCanvas(without).length > 0)
  } finally {
    close()
  }
})

test('a group can be named after any Bicep file: its parameters get their own folder and it is listed once it has a canvas', async () => {
  const { files, put, state, save, open, close } = await fixture()
  try {
    const model: CanvasModel = { ...newCanvas(), resources: [{ id: 'storage', module: 'avm/res/storage/storage-account', version: '0.33.3', deploymentName: 'storage', position: { x: 0, y: 0 }, params: { name: { mode: 'value', value: 'stdemo' } } }] }
    const path = 'infra/network.bicep'
    const saveAt = (target: string, extra: object = {}) => save(model, { path: target, parameterShas: { [parameterFilePath(target, 'default')]: null }, ...extra })

    // Only a .bicep file with a plain name is accepted, and the parameter file must sit in the group's own folder.
    assert.equal((await saveAt('infra/network.txt')).status, 400)
    assert.equal((await saveAt('infra/.bicep')).status, 400)
    assert.equal((await saveAt('infra/net work.bicep')).status, 400)
    assert.equal((await save(model, { path, parameterShas: { 'infra/parameters/default.bicepparam': null } })).status, 400)

    assert.equal((await saveAt(path)).status, 200)
    const generated = generateBicep(model, { groupPath: path })
    const byPath = new Map(state.committed.map(entry => [entry.path, entry]))
    assert.deepEqual(Array.from(byPath.keys()).sort(), ['.cloudblueprint/groups/infra/network.bicep.canvas.json', 'infra/network.bicep', 'infra/parameters/network/default.bicepparam'])
    assert.match(byPath.get('infra/parameters/network/default.bicepparam')?.content ?? '', /^using '\.\.\/\.\.\/network\.bicep'$/m)
    assert.equal(byPath.get('infra/parameters/network/default.bicepparam')?.content, generated.parameterFiles[0].content)
    assert.match(state.branch, /^refs\/heads\/cloudblueprint\/infra-network-\d{14}-[0-9a-f]{4}$/)

    // Groups in one folder do not share parameter files, and the main group keeps the original layout.
    assert.equal((await saveAt('infra/storage.bicep')).status, 200)
    assert.ok(state.committed.some(entry => entry.path === 'infra/parameters/storage/default.bicepparam'))
    assert.equal((await save(model, { parameterShas: { 'infra/parameters/default.bicepparam': null } })).status, 200)
    assert.match(state.branch, /^refs\/heads\/cloudblueprint\/infra-\d{14}-[0-9a-f]{4}$/)
    assert.match(state.committed.find(entry => entry.path === 'infra/parameters/default.bicepparam')?.content ?? '', /^using '\.\.\/main\.bicep'$/m)

    // Merged into the repository: the group is listed because it has a canvas; plain modules are not.
    put('infra/network.bicep', generated.content)
    put('.cloudblueprint/groups/infra/network.bicep.canvas.json', byPath.get('.cloudblueprint/groups/infra/network.bicep.canvas.json')?.content ?? '')
    put('infra/parameters/network/default.bicepparam', generated.parameterFiles[0].content)
    put('infra/modules.bicep', 'param location string\n')
    put('main.bicep', 'param location string\n')
    assert.deepEqual((await (await open()).json()).groups.map((group: { path: string }) => group.path), ['infra/network.bicep', 'main.bicep'])
    const opened = await (await open(path)).json()
    assert.deepEqual(opened.parameterFiles.map((file: { path: string; managed: boolean }) => [file.path, file.managed]), [['infra/parameters/network/default.bicepparam', true]])
    assert.equal(files.has('infra/parameters/default.bicepparam'), false)
    assert.equal((await open('infra/modules.bicep')).status, 200)
  } finally {
    close()
  }
})
