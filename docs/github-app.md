---
title: Configure GitHub project connections
description: Configure a GitHub App to link selected repositories to local project drafts.
---

## Register the GitHub App

1. Configure [Entra External ID](./entra-external-id.md) so users can sign in.
2. Register a [GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)
   and set its user authorization callback URL to `http://localhost:3000/api/github/callback`.
3. Use a public app if users outside the owning account or organization need to install it.
   The repository picker needs the automatically granted repository **Metadata: read-only**
   permission. To view and save IaC groups, grant **Contents: read and write** for the selected
   repositories. To let CloudBlueprint open pull requests for saved groups, also grant
   **Pull requests: read and write**. To let CloudBlueprint save a [pipeline](pipelines.md) it also needs
   **Workflows: read and write**, because GitHub requires that permission to write under `.github/workflows`. To enable optional repository creation, grant **Repository creation: read and
   write** instead of the broader Administration permission. Existing installations and user
   authorizations may need to accept updated permissions.
4. Enable expiring user access tokens. The app also requests an expiring token during authorization.
   A user installing the app should choose only the repositories to be used with CloudBlueprint.
5. Record the app's slug and client ID. Generate a client secret and keep its value private.

## Configure and connect

In `.env.local`, configure `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`,
`GITHUB_APP_CLIENT_SECRET`, and `GITHUB_TOKEN_ENCRYPTION_SECRET`. Generate a separate encryption
secret with `openssl rand -base64 32`. Never paste secrets into chat or commit them to source control.
Restart the local server after changing the environment.

Sign in and select **Connect GitHub** from your profile or a project's **Repository** page. Authorize the app,
then install or configure the app on the relevant account and select the repositories it can
access. Open a project, choose **Repository**, and use **Refresh repositories** to choose a repository. The picker only
lists repositories accessible to both the signed-in GitHub user and the GitHub App installation.

To create a private, empty repository in your personal GitHub account, enter a name in the
project's **Repository** page and confirm creation. This makes a real GitHub repository but does not link it
automatically. If it does not appear in the picker, grant the app access to it in GitHub, then
refresh and link it. If creation cannot be confirmed, check GitHub before retrying.
Organization repository creation is not supported.

## Work with IaC groups

Open a project and link a repository from its **Repository** page. Its `main.bicep` files, and the other Bicep files CloudBlueprint has saved a canvas for, on the default branch appear as IaC
groups. Open a group to design it on a canvas with Azure Verified Modules and resource links. See
[Design IaC groups on the canvas](./iac-canvas.md).

Saving only opens a pull request. CloudBlueprint creates a branch with the template, its parameter files and its canvas
file and opens the pull request, or saves nothing if the pull request cannot be opened. It never
commits to the default branch. Branch protection and GitHub permissions still apply, and file
versions are checked so changes made since the group was opened are not overwritten. Nothing is
deployed.

## Repository access for project members

Project admins link the repository with their own GitHub connection. Everyone else on the project
(developers and other admins) reaches the repository through the GitHub App itself, using
short-lived installation tokens limited to that one repository. This lets developers propose
changes without a GitHub account. To enable it:

1. In the GitHub App settings, choose **Generate a private key** and store the downloaded file
   securely. Note the numeric **App ID**.
2. Set `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` on the server. The private key can be the PEM
   text, with line breaks as `\n` if the variable must be on one line. Never commit it. Moving it to
   Azure Key Vault is planned.
3. Make sure the app has **Contents: read and write**, **Pull requests: read and write** and
   **Metadata: read-only**, and accept the permission update on the installation.

Without these two settings only the admin who linked the repository can use it, and other members
see a message asking an administrator to finish setup. The app, not the person, appears as the
author of the generated branch; CloudBlueprint records who submitted and who approved each change.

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
