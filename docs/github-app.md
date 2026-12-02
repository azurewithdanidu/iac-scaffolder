---
title: Configure GitHub project connections
description: Configure a GitHub App to link selected repositories to local project drafts.
---

## Register the GitHub App

1. Configure [Entra External ID](./entra-external-id.md) so users can sign in.
2. Register a [GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)
   and set its user authorization callback URL to `http://localhost:3000/api/github/callback`.
3. Use a public app if users outside the owning account or organization need to install it.
   The current repository picker needs the automatically granted repository **Metadata: read-only**
   permission. It does not need repository contents or administration permissions. To enable
   optional repository creation, grant **Repository creation: read and write** instead of the
   broader Administration permission. Existing installations and user authorizations may need
   to accept updated permissions.
4. Enable expiring user access tokens. The app also requests an expiring token during authorization.
   A user installing the app should choose only the repositories to be used with CloudBlueprint.
5. Record the app's slug and client ID. Generate a client secret and keep its value private.

## Configure and connect

In `.env.local`, configure `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`,
`GITHUB_APP_CLIENT_SECRET`, and `GITHUB_TOKEN_ENCRYPTION_SECRET`. Generate a separate encryption
secret with `openssl rand -base64 32`. Never paste secrets into chat or commit them to source control.
Restart the local server after changing the environment.

Sign in and select **Connect GitHub** from your profile or a selected project. Authorize the app,
then install or configure the app on the relevant account and select the repositories it can
access. Select a project and use **Refresh repositories** to choose a repository. The picker only
lists repositories accessible to both the signed-in GitHub user and the GitHub App installation.

To create a private, empty repository in your personal GitHub account, enter a name in the
selected project and confirm creation. This makes a real GitHub repository but does not link it
automatically. If it does not appear in the picker, grant the app access to it in GitHub, then
refresh and link it. If creation cannot be confirmed, check GitHub before retrying.
Organization repository creation is not supported.

## Current limitations

The app stores user access tokens encrypted in the local SQLite database. Tokens remain on the
server and expire after at most eight hours; reconnect when they expire. Refresh tokens are not
stored. Disconnect removes the local token, but to revoke GitHub authorization or uninstall the
app, use GitHub settings. Protect the database and encryption secret and back up both securely.
Changing or losing the encryption secret requires reconnecting existing GitHub accounts.

Links are checked against current user and installation access whenever the repository picker
loads or a link is saved. If access is revoked, the project displays a warning. Project data
and connections currently use local, single-instance storage and are not production ready.
Installation access tokens, GitHub webhooks, and deployment workflows are not yet implemented.
