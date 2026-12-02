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

