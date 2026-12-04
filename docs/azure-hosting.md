---
title: Hosting CloudBlueprint on Azure
description: Deploy the platform infrastructure and application code to a resource group.
---

## What gets created

`infra/main.bicep` deploys into an existing resource group:

| Resource | Purpose |
|----------|---------|
| App Service plan (Linux, B1) and web app | Runs the Next.js server on Node 22 with a system-assigned managed identity |
| Key Vault (RBAC) | Holds every secret; app settings reference it, so no secret appears in configuration |
| Log Analytics and Application Insights | HTTP and console logs, plus telemetry |

The managed identity gets **Key Vault Secrets Officer**, which also lets the assistant store users' Claude keys.

## Data and storage

App data (profiles, projects, members, repository links, approvals) stays in SQLite at
`/home/data/cloudblueprint.sqlite`. On App Service Linux `/home` is persistent shared storage, so the
data survives restarts and deployments. This is correct for **one instance**; do not scale out until the
data moves to a managed database (tracked in #27). Take backups by copying the file.

Secrets stay in Key Vault. GitHub user tokens in the database are encrypted with
`GITHUB_TOKEN_ENCRYPTION_SECRET`, which comes from Key Vault.

## Deploy

1. Sign in with `az login` as someone who can create resources and role assignments in the group.
2. Run `infra/deploy.sh <resource-group> [env-file]`. The env file defaults to `.env.local` and its values are copied into Key Vault; they are never printed.
3. The script deploys the infrastructure, stores secrets, zips the tracked source and deploys it. the app is built locally with production dependencies, because App Service builds are slow and block native install scripts, and `startup.sh` installs the pinned Bicep CLI (v0.49.2) onto persistent storage the first time it starts.
4. Check `https://<site>.azurewebsites.net/api/health`.

## Automatic deployment

`.github/workflows/deploy.yml` builds, tests and deploys to the web app on every push to `main`, and can be run by hand from the Actions tab. It signs in to Azure with a federated credential (no stored password) for the app registration `cloudblueprint-github-deploy`, which has only **Website Contributor** on the web app. The repository secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` identify it. The credential is limited to the `main` branch of this repository, so other branches cannot deploy. The job succeeds only when `https://azureblueprints.net/api/health` answers.

## After the first deployment

- Add `https://<site>/api/auth/callback/entra-external-id` (and your sign-in redirect) to the Entra External ID app registration.
- Set the GitHub App callback URL to `https://<site>/api/github/callback` and keep the webhook off.
- Add `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` to your env file and run the script again so project members can use linked repositories.
- Connecting a custom domain later only needs the `publicUrl` parameter and the same two redirect updates.
- To let CloudBlueprint inspect or deploy to a project's Azure environment, give the web app identity **Reader** or **Contributor** on that resource group; the project settings page shows the identity to use.

## Limits

- Single instance only (see above).
- Rate limits are in memory per instance: 30 Bicep checks and 10 assistant requests per user per minute.
- Nothing here deploys users' infrastructure; connecting an environment only verifies access.
