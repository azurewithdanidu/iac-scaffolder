import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { createProjectHandlers } from '../src/lib/project-api'
import { ProjectStore } from '../src/lib/project-store'

test('project drafts require authentication, valid input and same-origin writes', async () => {
  const store = new ProjectStore(':memory:')
  let user: { id: string } | null = null
  const handlers = createProjectHandlers({
    configured: () => true,
    identity: async () => user,
    store: () => store,
    origin: () => 'http://localhost:3000',
  })
  const create = (body: object, origin = 'http://localhost:3000') => handlers.POST(new Request('http://localhost:3000/api/projects', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
  try {
    assert.equal((await handlers.GET()).status, 401)
    assert.equal((await create({ name: 'Project', description: '' })).status, 401)
    user = { id: 'alice' }
    assert.equal((await create({ name: 'Project', description: '' }, 'https://other.example')).status, 403)
    assert.equal((await create({ name: '  ', description: '' })).status, 400)
    assert.equal((await create({ name: 'Project', description: '', userId: 'bob' })).status, 400)
    const result = await create({ name: '  My project  ', description: 'Development' })
    assert.equal(result.status, 201)
    assert.equal((await result.json()).project.name, 'My project')
    assert.equal((await (await handlers.GET()).json()).projects.length, 1)
    user = { id: 'bob' }
    assert.deepEqual((await (await handlers.GET()).json()).projects, [])
  } finally {
    store.close()
  }
})

test('project drafts persist across restarts and remain owned by their creator', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-project-test-'))
  const path = join(directory, 'profiles.sqlite')
  let store = new ProjectStore(path)
  try {
    const project = store.create('alice', { name: 'Example', description: '' })
    store.close()
    store = new ProjectStore(path)
    assert.deepEqual(store.list('alice'), [project])
    assert.deepEqual(store.list('bob'), [])
    assert.deepEqual(store.get('alice', project.id), project)
    assert.equal(store.get('bob', project.id), undefined)
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('opening existing projects does not remove previously saved draft data', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-preserve-test-'))
  const path = join(directory, 'profiles.sqlite')
  const db = new Database(path)
  db.exec("CREATE TABLE project_catalog_drafts (configuration TEXT); INSERT INTO project_catalog_drafts VALUES ('saved catalog'); CREATE TABLE project_environment_drafts (configuration TEXT); INSERT INTO project_environment_drafts VALUES ('saved environment')")
  db.close()
  const store = new ProjectStore(path)
  try {
    store.create('alice', { name: 'Project', description: '' })
    const check = new Database(path, { readonly: true })
    try {
      assert.deepEqual(check.prepare('SELECT configuration FROM project_catalog_drafts').get(), { configuration: 'saved catalog' })
      assert.deepEqual(check.prepare('SELECT configuration FROM project_environment_drafts').get(), { configuration: 'saved environment' })
    } finally {
      check.close()
    }
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
})


test('project settings update and delete only the owner’s project and clean up linked data', async () => {
  const { createProjectItemHandlers } = await import('../src/lib/project-api')
  const { GitHubStore } = await import('../src/lib/github/store')
  const { AiStore } = await import('../src/lib/ai/store')
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-settings-test-'))
  const path = join(directory, 'profiles.sqlite')
  const projects = new ProjectStore(path)
  const github = new GitHubStore(path)
  const ai = new AiStore(path)
  let user: { id: string } | null = null
  const handlers = createProjectItemHandlers({ configured: () => true, identity: async () => user, store: () => projects, origin: () => 'http://localhost:3000' })
  const request = (method: string, body?: object, origin = 'http://localhost:3000') => new Request('http://localhost:3000/api/projects/x', { method, headers: { origin, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  try {
    const mine = projects.create('alice', { name: 'Mine', description: '' })
    const other = projects.create('alice', { name: 'Other', description: '' })
    assert.equal(github.link('alice', mine.id, 15, { id: 24, installationId: 12, fullName: 'example/repo', private: true }), true)
    assert.equal(github.link('alice', other.id, 15, { id: 25, installationId: 12, fullName: 'example/other', private: true }), true)
    ai.grantConsent('alice', mine.id, 'claude', false)
    ai.grantConsent('alice', other.id, 'claude', false)

    assert.equal((await handlers.PATCH(request('PATCH', { name: 'x', description: '' }), mine.id)).status, 401)
    user = { id: 'bob' }
    assert.equal((await handlers.PATCH(request('PATCH', { name: 'Hijack', description: '' }), mine.id)).status, 404)
    assert.equal((await handlers.DELETE(request('DELETE'), mine.id)).status, 404)
    user = { id: 'alice' }
    assert.equal((await handlers.PATCH(request('PATCH', { name: 'x', description: '' }, 'https://evil.example'), mine.id)).status, 403)
    assert.equal((await handlers.PATCH(request('PATCH', { name: '  ', description: '' }), mine.id)).status, 400)
    assert.equal((await handlers.PATCH(request('PATCH', { name: 'x', description: '', userId: 'bob' }), mine.id)).status, 400)
    assert.equal((await handlers.PATCH(request('PATCH', { name: 'x', description: '' }), 'not-a-uuid')).status, 404)
    const updated = await handlers.PATCH(request('PATCH', { name: '  Renamed  ', description: 'New text' }), mine.id)
    assert.equal(updated.status, 200)
    assert.deepEqual((await updated.json()).project, { ...mine, name: 'Renamed', description: 'New text' })

    assert.equal((await handlers.DELETE(request('DELETE'), mine.id)).status, 200)
    assert.equal(projects.get('alice', mine.id), undefined)
    assert.equal(github.getLink('alice', mine.id), null)
    assert.deepEqual(ai.getConsents('alice', mine.id), [])
    assert.equal(projects.get('alice', other.id)?.name, 'Other')
    assert.equal(github.getLink('alice', other.id)?.fullName, 'example/other')
    assert.equal(ai.getConsents('alice', other.id).length, 1)
    assert.equal((await handlers.DELETE(request('DELETE'), mine.id)).status, 404)
  } finally {
    ai.close()
    github.close()
    projects.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
