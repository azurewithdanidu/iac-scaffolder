import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHubStore } from '../src/lib/github/store'
import { createOrganizationHandlers } from '../src/lib/organization-api'
import { ProjectStore } from '../src/lib/project-store'

const input = { name: 'App', description: '' }

test('projects live in organizations and organization admins reach all of them', () => {
  const store = new ProjectStore(':memory:')
  const org = store.createOrganization('alice', 'Alice', 'Contoso')
  assert.ok(store.createIn('alice', org.id, input))
  const invite = store.createOrganizationInvite(org.id, 'member', 'alice')
  assert.equal(store.previewOrganizationInvite(invite.token)?.organizationName, 'Contoso')
  assert.deepEqual(store.acceptOrganizationInvite('bob', 'Bob', invite.token), { organizationId: org.id, role: 'member' })
  assert.equal(store.acceptOrganizationInvite('carol', 'Carol', invite.token), 'invalid')

  // A plain member sees only what they are added to, but can create projects and then owns them.
  const project = store.listAccessible('alice').find(item => item.organizationId === org.id)!
  assert.equal(store.role('bob', project.id), null)
  assert.equal(store.createIn('stranger', org.id, input), null)
  const bobs = store.createIn('bob', org.id, input)!
  assert.equal(store.role('bob', bobs.id), 'admin')
  assert.equal(store.access('bob', bobs.id)?.owner, true)
  assert.equal(store.role('alice', bobs.id), 'admin')
  assert.equal(store.role('bob', project.id), null)
  store.setOrganizationMemberRole(org.id, 'bob', 'admin')
  assert.equal(store.role('bob', project.id), 'admin')
  assert.equal(store.listAccessible('bob').some(item => item.id === project.id && item.role === 'admin'), true)
  assert.equal(store.setOrganizationMemberRole(org.id, 'alice', 'member'), false)
  assert.equal(store.removeOrganizationMember(org.id, 'alice'), false)
})

test('existing projects move into a personal organization and organizations delete only when empty', () => {
  const store = new ProjectStore(':memory:')
  const legacy = store.create('dave', input)
  const access = store.access('dave', legacy.id)!
  const personal = store.organizations('dave').find(item => item.personal)!
  assert.equal(access.organizationId, personal.id)
  assert.equal(store.deleteOrganization(personal.id), 'personal')
  const org = store.createOrganization('dave', 'Dave', 'Team')
  const project = store.createIn('dave', org.id, input)!
  assert.equal(store.deleteOrganization(org.id), 'not-empty')
  assert.equal(store.delete('dave', project.id), true)
  assert.equal(store.deleteOrganization(org.id), 'deleted')
})

test('organization API enforces roles on the server', async () => {
  const store = new ProjectStore(':memory:')
  const org = store.createOrganization('alice', 'Alice', 'Contoso')
  store.acceptOrganizationInvite('bob', 'Bob', store.createOrganizationInvite(org.id, 'member', 'alice').token)
  let user = 'bob'
  const handlers = createOrganizationHandlers({ configured: () => true, identity: async () => ({ id: user }), store: () => store, origin: () => 'http://x.test' })
  const post = (body: unknown) => new Request('http://x.test', { method: 'POST', headers: { origin: 'http://x.test' }, body: JSON.stringify(body) })
  assert.equal((await handlers.invite(post({ role: 'admin' }), org.id)).status, 403)
  assert.equal((await handlers.rename(post({ name: 'X' }), org.id)).status, 403)
  assert.equal((await handlers.remove(post({}), org.id)).status, 403)
  user = 'alice'
  assert.equal((await handlers.invite(post({ role: 'admin' }), org.id)).status, 201)
  user = 'stranger'
  assert.equal((await handlers.get(new Request('http://x.test'), org.id)).status, 404)
})

test('an organization uses one GitHub installation, fixed by its first linked repository', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-org-test-'))
  const path = join(directory, 'db.sqlite')
  const projects = new ProjectStore(path)
  const github = new GitHubStore(path)
  try {
    const org = projects.createOrganization('alice', 'Alice', 'Contoso')
    const first = projects.createIn('alice', org.id, input)!
    const second = projects.createIn('alice', org.id, input)!
    assert.equal(github.organizationInstallation(first.id), null)
    assert.equal(github.link('alice', first.id, 1, { id: 10, installationId: 100, fullName: 'a/b', private: true }), true)
    github.bindOrganizationInstallation(first.id, 100)
    assert.equal(github.organizationInstallation(second.id), 100)
    github.bindOrganizationInstallation(second.id, 200)
    assert.equal(github.organizationInstallation(second.id), 100)
  } finally {
    github.close()
    projects.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('an invitation as admin promotes an existing member or developer and never lowers a role', () => {
  const store = new ProjectStore(':memory:')
  const org = store.createOrganization('alice', 'Alice', 'Contoso')
  const accept = (token: string, userId: string) => store.acceptOrganizationInvite(userId, userId, token)
  const invite = (role: 'admin' | 'member') => store.createOrganizationInvite(org.id, role, 'alice').token

  // A new person joins with the invited role; an existing member invited as admin becomes an admin.
  assert.deepEqual(accept(invite('member'), 'bob'), { organizationId: org.id, role: 'member' })
  assert.equal(accept(invite('member'), 'bob'), 'already-member')
  assert.deepEqual(accept(invite('admin'), 'bob'), { organizationId: org.id, role: 'admin' })
  assert.equal(store.organizationRole('bob', org.id), 'admin')
  // An admin invited as member stays admin, the owner stays the owner, and the single-use link is spent either way.
  assert.equal(accept(invite('member'), 'bob'), 'already-member')
  assert.equal(accept(invite('admin'), 'alice'), 'already-member')
  assert.equal(store.organizationRole('bob', org.id), 'admin')
  assert.equal(store.organizationRole('alice', org.id), 'owner')
  const spent = invite('admin')
  assert.equal(accept(spent, 'carol') !== 'invalid', true)
  assert.equal(accept(spent, 'dave'), 'invalid')

  const project = store.createIn('alice', org.id, input)!
  const projectInvite = (role: 'admin' | 'developer') => store.createInvite(project.id, role, 'alice').token
  assert.deepEqual(store.acceptInvite('erin', 'Erin', projectInvite('developer')), { projectId: project.id, role: 'developer' })
  assert.equal(store.acceptInvite('erin', 'Erin', projectInvite('developer')), 'already-member')
  assert.deepEqual(store.acceptInvite('erin', 'Erin', projectInvite('admin')), { projectId: project.id, role: 'admin' })
  assert.equal(store.role('erin', project.id), 'admin')
  assert.equal(store.acceptInvite('erin', 'Erin', projectInvite('developer')), 'already-member')
  assert.equal(store.role('erin', project.id), 'admin')
  // Organization admins are already admins of every project, so a project invitation changes nothing for them.
  assert.equal(store.acceptInvite('bob', 'Bob', projectInvite('admin')), 'already-member')
  assert.equal(store.members(project.id).filter(member => member.userId === 'erin').length, 1)
})

test('an organization has one or more owners, never none, and a database from before owner invitations is upgraded', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-owners-'))
  const path = join(directory, 'db.sqlite')
  try {
    // A database written before owners could be invited: invitations are limited to admin or member in the table itself, and one is still waiting.
    const old = new Database(path)
    old.exec(`CREATE TABLE organization_invites (
      token_hash TEXT PRIMARY KEY, organization_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
      created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_by TEXT, accepted_at TEXT)`)
    const waiting = 'a-waiting-invitation-token-from-before-0123456789'
    old.prepare('INSERT INTO organization_invites VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)').run(createHash('sha256').update(waiting).digest('hex'), 'org-old', 'admin', 'alice', new Date().toISOString(), new Date(Date.now() + 3_600_000).toISOString())
    old.close()

    const store = new ProjectStore(path)
    assert.deepEqual(store.previewOrganizationInvite(waiting), undefined) // its organization does not exist, but the row survived the rebuild
    const org = store.createOrganization('alice', 'Alice', 'Contoso')
    assert.equal(store.ownerCount(org.id), 1)
    // The last owner can be neither demoted nor removed.
    assert.equal(store.setOrganizationMemberRole(org.id, 'alice', 'admin'), false)
    assert.equal(store.removeOrganizationMember(org.id, 'alice'), false)

    // A second owner by invitation, and an admin promoted by invitation.
    assert.deepEqual(store.acceptOrganizationInvite('bob', 'Bob', store.createOrganizationInvite(org.id, 'owner', 'alice').token), { organizationId: org.id, role: 'owner' })
    store.acceptOrganizationInvite('carol', 'Carol', store.createOrganizationInvite(org.id, 'admin', 'alice').token)
    assert.deepEqual(store.acceptOrganizationInvite('carol', 'Carol', store.createOrganizationInvite(org.id, 'owner', 'alice').token), { organizationId: org.id, role: 'owner' })
    assert.equal(store.ownerCount(org.id), 3)
    // An invitation never lowers a role.
    assert.equal(store.acceptOrganizationInvite('bob', 'Bob', store.createOrganizationInvite(org.id, 'admin', 'alice').token), 'already-member')
    assert.equal(store.organizationRole('bob', org.id), 'owner')

    // Owners can step back or be removed while another owner remains.
    assert.equal(store.setOrganizationMemberRole(org.id, 'alice', 'admin'), true)
    assert.equal(store.removeOrganizationMember(org.id, 'carol'), true)
    assert.equal(store.ownerCount(org.id), 1)
    assert.equal(store.setOrganizationMemberRole(org.id, 'bob', 'member'), false)
    assert.equal(store.removeOrganizationMember(org.id, 'bob'), false)
    assert.equal(store.setOrganizationMemberRole(org.id, 'alice', 'owner'), true)
    assert.equal(store.setOrganizationMemberRole(org.id, 'nobody', 'owner'), false)

    // The API: only an owner makes owners, and the last owner is protected with a clear message.
    let user = 'alice'
    const handlers = createOrganizationHandlers({ configured: () => true, identity: async () => ({ id: user }), store: () => store, origin: () => 'http://x.test' })
    const send = (method: string, body: unknown) => new Request('http://x.test', { method, headers: { origin: 'http://x.test' }, body: JSON.stringify(body) })
    store.setOrganizationMemberRole(org.id, 'carol', 'admin')
    store.acceptOrganizationInvite('carol', 'Carol', store.createOrganizationInvite(org.id, 'admin', 'alice').token)
    user = 'carol'
    assert.equal((await handlers.invite(send('POST', { role: 'owner' }), org.id)).status, 403)
    assert.equal((await handlers.setRole(send('PATCH', { userId: 'dave', role: 'owner' }), org.id)).status, 403)
    assert.equal((await handlers.setRole(send('PATCH', { userId: 'bob', role: 'admin' }), org.id)).status, 403)
    assert.equal((await handlers.removeMember(send('DELETE', { userId: 'bob' }), org.id)).status, 403)
    assert.equal((await handlers.invite(send('POST', { role: 'admin' }), org.id)).status, 201)
    user = 'alice'
    assert.equal((await handlers.invite(send('POST', { role: 'owner' }), org.id)).status, 201)
    assert.equal((await handlers.setRole(send('PATCH', { userId: 'carol', role: 'owner' }), org.id)).status, 200)
    assert.equal(store.ownerCount(org.id), 3)
    store.removeOrganizationMember(org.id, 'bob')
    store.removeOrganizationMember(org.id, 'carol')
    const refused = await handlers.setRole(send('PATCH', { userId: 'alice', role: 'admin' }), org.id)
    assert.deepEqual([refused.status, (await refused.json()).error], [409, 'An organization needs at least one owner. Make someone else an owner first.'])
    assert.equal((await handlers.removeMember(send('DELETE', { userId: 'alice' }), org.id)).status, 409)
    store.close()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
