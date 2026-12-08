---
title: CloudBlueprint
description: Local project workspace with Entra External ID and GitHub connections.
---

## Current features

* Sign in using Microsoft Entra External ID
* Manage a profile and create local project drafts
* Connect a GitHub App and create or link a repository to a project
* Open a project to design Bicep IaC groups on a canvas with Azure Verified Modules, link
  resources, and save changes through pull requests (see [IaC canvas](iac-canvas.md) and
  [Parameter files](parameter-files.md))
* Host the platform on Azure with `infra/deploy.sh` (see [Hosting on Azure](azure-hosting.md))
* Connect a project to an Azure resource group from its settings page
* Invite admins and developers to a project; developers propose changes as pull requests and an
  admin approves them (see [Team access](team-access.md))
* Rename or delete a project and review AI sharing from its settings page
* Link a central landing zone repository to an organization and let chosen people change its parameter files
  through pull requests, without access to its Bicep templates (see [Landing zone](landing-zone.md))
* Build a deployment pipeline from a gallery (build and deploy Bicep with an Azure deployment stack over OpenID Connect) and ask an
  organization owner for the Azure identity it needs (see [Pipelines](pipelines.md))
* Connect Claude API and GitHub Copilot accounts, then ask either to propose canvas changes
  with your consent (see [AI connections](ai-connections.md))

GitHub authorization and repository creation require a configured GitHub App and have not yet
been verified end-to-end with a real account. Claude and Copilot connections and the design assistant also
require configuration and real-account verification. Saving IaC groups requires repository contents
permissions and has not yet been verified against a real GitHub installation. Bicep checks
require the Bicep CLI on the server. Azure deployment is not implemented.

## Run locally

Use Node.js 22 or later. Install dependencies with `npm install`, configure
[Entra External ID](entra-external-id.md), and run `npm run dev`. Open
<http://localhost:3000>. See [GitHub App setup](github-app.md) to enable GitHub connections.
See [AI connections](ai-connections.md) to configure Claude and Copilot.

Run `npm test` for the focused tests and `npm run build` for a production build.

## Storage

Profiles, projects, connection metadata, and encrypted GitHub user tokens are stored in local
SQLite by default. Claude API keys are stored in Azure Key Vault when configured.
This storage is intended for local development and single-instance evaluation, not production.
See the sign-in guide for configuration and security limitations. Existing resource and
environment draft data, if present, remains in the database but is no longer shown by the app.

Documents in [legacy](legacy/) describe the removed application and are retained for historical
reference only. They are not instructions for the current app.
