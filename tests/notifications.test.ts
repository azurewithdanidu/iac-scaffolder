import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NotificationStore } from '../src/lib/notifications'
import { createNotificationHandlers } from '../src/lib/notifications-api'
import { createSubmissionEvents } from '../src/lib/notification-events'
import { ProjectStore } from '../src/lib/project-store'

const origin = 'http://localhost:3000'

test('the notification API is about the signed-in person only, and marking read needs the same origin', async () => {
  const store = new NotificationStore(':memory:')
  let user: { id: string } | null = null
  const handlers = createNotificationHandlers({ identity: async () => user, store: () => store, origin: () => origin })
  const read = (body: unknown, from = origin) => handlers.read(new Request(`${origin}/api/notifications/read`, { method: 'POST', headers: { origin: from }, body: JSON.stringify(body) }))
  assert.equal((await handlers.GET()).status, 401)
  assert.equal((await read({})).status, 401)
  store.notify(['olivia'], { kind: 'x', title: 'For Olivia', body: 'b', link: '/a' })
  store.notify(['dave'], { kind: 'x', title: 'For Dave', body: 'b', link: '/b' })
  user = { id: 'olivia' }
  const mine = await (await handlers.GET()).json()
  assert.deepEqual([mine.unread, mine.notifications.map((item: { title: string }) => item.title)], [1, ['For Olivia']])
  assert.equal('userId' in mine.notifications[0], false)
  assert.equal((await read({}, 'https://evil.example')).status, 403)
  assert.equal((await read({ ids: ['not-a-uuid'] })).status, 400)
  assert.equal((await read({ extra: 1 })).status, 400)
  // Someone else's notification id changes nothing; reading all only touches the signed-in person's.
  const dave = store.list('dave')[0].id
  assert.equal((await (await read({ ids: [dave] })).json()).unread, 1)
  assert.equal((await (await read({})).json()).unread, 0)
  assert.equal(store.unreadCount('dave'), 1)
})

test('people who can approve are told of a new pull request, and its author of the decision', () => {
  const projects = new ProjectStore(':memory:')
  const notes = new NotificationStore(':memory:')
  const org = projects.createOrganization('olivia', 'Olivia', 'Contoso')
  projects.acceptOrganizationInvite('adam', 'Adam', projects.createOrganizationInvite(org.id, 'admin', 'olivia').token)
  projects.acceptOrganizationInvite('mia', 'Mia', projects.createOrganizationInvite(org.id, 'member', 'olivia').token)
  const project = projects.createIn('olivia', org.id, { name: 'Platform', description: '' })!
  projects.acceptInvite('lena', 'Lena', projects.createInvite(project.id, 'admin', 'olivia').token)
  projects.acceptInvite('dave', 'Dave', projects.createInvite(project.id, 'developer', 'olivia').token)
  // Admins of the project: its owner, its admins, and the organization's owners and admins; never a developer or a plain member.
  assert.deepEqual(projects.adminsOfProject(project.id).sort(), ['adam', 'lena', 'olivia'])
  assert.equal(projects.projectName(project.id), 'Platform')

  const events = createSubmissionEvents({ projects: () => projects, notifications: () => notes })
  events.submitted({ projectId: project.id, number: 7, groupPath: 'infra/main.bicep', userId: 'dave', userName: 'Dave' })
  assert.deepEqual(['olivia', 'adam', 'lena', 'dave', 'mia'].map(id => notes.unreadCount(id)), [1, 1, 1, 0, 0])
  const [first] = notes.list('adam')
  assert.deepEqual([first.title, first.body, first.link], ['Dave opened a pull request in Platform', 'infra/main.bicep', `/projects/${project.id}/approvals`])
  // An admin who opens one is not told about it themselves.
  events.submitted({ projectId: project.id, number: 8, groupPath: 'infra/main.bicep', userId: 'lena', userName: 'Lena' })
  assert.deepEqual(['olivia', 'adam', 'lena'].map(id => notes.unreadCount(id)), [2, 2, 1])
  events.decided({ projectId: project.id, number: 7, groupPath: 'infra/main.bicep', status: 'merged', submittedBy: 'dave', decidedByName: 'Olivia', decidedBy: 'olivia' })
  assert.deepEqual(notes.list('dave').map(item => [item.title, item.body]), [['Your pull request #7 was merged', 'infra/main.bicep, by Olivia']])
  events.decided({ projectId: project.id, number: 9, groupPath: 'x', status: 'rejected', submittedBy: 'olivia', decidedByName: 'Olivia', decidedBy: 'olivia' })
  assert.equal(notes.unreadCount('olivia'), 2)
})
