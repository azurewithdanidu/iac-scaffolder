import type { SubmissionEvents } from './github/submissions'
import type { NotificationStore } from './notifications'
import type { ProjectStore } from './project-store'

// Turns what happens to pull requests into notifications: the people who can approve hear about a new one, and its author hears how it was decided.
export function createSubmissionEvents(dependencies: {
  projects: () => Pick<ProjectStore, 'adminsOfProject' | 'projectName'>
  notifications: () => Pick<NotificationStore, 'notify'>
}): SubmissionEvents {
  const approvals = (projectId: string) => `/projects/${projectId}/approvals`
  return {
    submitted: info => {
      const projects = dependencies.projects()
      dependencies.notifications().notify(projects.adminsOfProject(info.projectId), {
        kind: 'pull-request', title: `${info.userName} opened a pull request in ${projects.projectName(info.projectId) ?? 'a project'}`, body: info.groupPath, link: approvals(info.projectId),
      }, info.userId)
    },
    decided: info => {
      dependencies.notifications().notify([info.submittedBy], {
        kind: 'pull-request', title: `Your pull request #${info.number} was ${info.status}`, body: `${info.groupPath}, by ${info.decidedByName}`, link: approvals(info.projectId),
      }, info.decidedBy)
    },
  }
}
