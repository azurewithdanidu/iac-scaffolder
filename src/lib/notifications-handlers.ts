import { getCurrentIdentity } from './auth'
import { getNotificationStore } from './notifications'
import { createNotificationHandlers } from './notifications-api'

export const notificationHandlers = createNotificationHandlers({
  identity: getCurrentIdentity,
  store: getNotificationStore,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
})
