---
title: CloudBlueprint
description: Local project workspace with Entra External ID and GitHub connections.
---

## Current features

* Sign in using Microsoft Entra External ID
* Manage a profile and create local project drafts
* Connect a GitHub App and create or link a repository to a project

GitHub authorization and repository creation require a configured GitHub App and have not yet
been verified end-to-end with a real account. Infrastructure generation and deployment are not
implemented in this version. Claude and GitHub Copilot connections are placeholders.

## Run locally

Use Node.js 22 or later. Install dependencies with `npm install`, configure
[Entra External ID](docs/entra-external-id.md), and run `npm run dev`. Open
<http://localhost:3000>. See [GitHub App setup](docs/github-app.md) to enable GitHub connections.

Run `npm test` for the focused tests and `npm run build` for a production build.

## Storage

Profiles, projects, and encrypted GitHub user tokens are stored in local SQLite by default.
This storage is intended for local development and single-instance evaluation, not production.
See the sign-in guide for configuration and security limitations. Existing resource and
environment draft data, if present, remains in the database but is no longer shown by the app.
