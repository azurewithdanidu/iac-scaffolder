import { createSubmissionEvents } from './notification-events'
import { getNotificationStore } from './notifications'
import { getProjectStore } from './project-store'

// One set of pull request notifications for every part of the app that opens or decides pull requests.
export const submissionEvents = createSubmissionEvents({ projects: getProjectStore, notifications: getNotificationStore })
