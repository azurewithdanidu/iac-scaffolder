---
title: Configure Microsoft Entra External ID
description: Configure customer sign-in and local profiles for CloudBlueprint.
---

## Set up the external tenant

1. Create a [Microsoft Entra external tenant](https://learn.microsoft.com/entra/external-id/customers/how-to-create-external-tenant-portal).
   This is a customer tenant, not a workforce tenant or Azure AD B2C tenant.
2. In that tenant, register a web application and add the redirect URI
   `http://localhost:3000/api/auth/callback/entra-external-id`.
3. Configure and associate a [sign-up and sign-in user flow](https://learn.microsoft.com/entra/external-id/customers/how-to-user-flow-sign-up-sign-in-customers)
   with the application. Select the identity providers and sign-up attributes you want to offer.
4. Create an application client secret for local development. Copy its value into `.env.local`,
   not the secret ID. Do not commit credentials.

## Run locally

Copy `.env.example` to `.env.local` and set the following values:

* `ENTRA_EXTERNAL_TENANT_SUBDOMAIN`: the subdomain of your external tenant, such as `contoso`
* `ENTRA_EXTERNAL_TENANT_ID`: the directory (tenant) ID of the external tenant
* `ENTRA_EXTERNAL_CLIENT_ID`: the application (client) ID from the app registration
* `ENTRA_EXTERNAL_CLIENT_SECRET`: the client secret value
* `NEXTAUTH_URL`: `http://localhost:3000` for local development
* `NEXTAUTH_SECRET`: a random secret of at least 32 characters, generated with `openssl rand -base64 32`

Run `npm install` and `npm run dev`, then use **Sign in** on the home page. After sign-in,
the app opens your project workspace. Restart the development server after changing environment
variables. Without configuration the sign-in page reports that sign-in is unavailable.

## Storage and security

Profiles and local project drafts are stored in `data/profiles.sqlite` by default, outside source control. Set
`PROFILE_DB_PATH` to an absolute path on persistent, access-controlled storage to use another
location. SQLite is intended for local development and single-instance evaluation, not a
multi-instance hosted service. Back up the database and restrict filesystem access. Use a shared
database with suitable backup and access controls before scaling the application.

The server associates profiles with a hash of the external tenant ID and validated subject claim,
not an email address supplied by the browser. Profile requests require an authenticated session;
updates also require a same-origin request. Sessions expire after eight hours of inactivity.
Signing out ends the application session but does not sign the user out of Microsoft Entra.

This implementation is for local development and evaluation, not production use. Before
hosting it, replace local-only storage with shared persistent storage and implement production
client authentication. Certificate or federated client authentication is not yet implemented.
For hosted evaluation, set `NEXTAUTH_URL` to the HTTPS application origin, register the
matching callback URI, use separate app registrations and databases for each environment,
and protect and rotate secrets. Project deployments are not yet implemented.

