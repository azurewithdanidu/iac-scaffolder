---
title: Pipelines
description: Deploy Bicep from GitHub Actions with a deployment stack, signing in to Azure with OpenID Connect, and ask an organization owner for the Azure identity it needs.
---

## Overview

**Pipelines** in the left menu lists the pipelines of the projects you can open, the Azure access requests you made and, for
organization owners, the requests waiting for them. **New pipeline** opens the gallery. There is one template today,
**Bicep: build and deploy**.

Select a pipeline or request to see its details alongside the list. On narrower screens, details appear below the list.
Each selection also has a link you can bookmark or share with someone who has access.

A pipeline is a GitHub Actions workflow that CloudBlueprint writes to the project's repository as a **pull request**
(`.github/workflows/cloudblueprint-<name>.yml`). It is approved on the project's **Approvals** page like any other change. Saving a
pipeline deploys nothing.

## What the workflow does

* **On a pull request** it builds and lints the Bicep (and its parameter file). It never signs in to Azure.
* **When a change is merged to the default branch** (and touches the Bicep or its parameters) it signs in to Azure and creates or
  updates an **Azure deployment stack**, first a what-if preview and then the deployment, using the `azure/bicep-deploy` action.
  There is no manual trigger.

Choices in the wizard:

| Choice | Meaning |
|--------|---------|
| Bicep file and parameter file | The IaC group to deploy and, if it has one, its `.bicepparam` file |
| Stack scope | **Resource group** (the stack lives in, and deploys to, that resource group) or **subscription** (for a template with `targetScope = 'subscription'`; needs a location) |
| Stack name | The name of the deployment stack; it identifies the deployment at that scope |
| When a resource is removed from the Bicep | **Leave it in Azure** (detach, the default) or **delete it from Azure**. Delete is a real deletion the next time a change is merged |
| Protect managed resources | None, block deletes, or block changes and deletes made outside the stack. Up to five principals can be excluded. Anything other than None needs the `manageDenySetting` permission, which the Owner role has and Contributor does not |

## The Azure identity

The workflow signs in with an **app registration that trusts your repository**, so there is no password to store. It needs three IDs:
the directory (tenant) ID, the subscription ID and the application (client) ID. They are not secrets and are written into the workflow.

In the wizard you either enter IDs you already have, or **ask an organization owner**. A request says which repository and branch,
which subscription and scope, which role (**Owner** by default, or Contributor) and why. One repository can have several apps, one per
request, named `cloudblueprint-<organization>-<repository>-<purpose>`.

The app trusts exactly this repository on its **default branch**
(`repo:<owner>/<repo>:ref:refs/heads/<branch>`, audience `api://AzureADTokenExchange`). It is not tied to a GitHub environment.

> [!WARNING]
> Anyone who can merge to that branch can use the identity through the workflow, and **Owner** can change everything in its scope and
> grant access to others. Prefer a resource group over a subscription, turn on branch protection, and use Contributor unless the
> Bicep creates role assignments. Several apps for one repository trust the same branch, so code on it can use any of them.

### Owners decide

Only **organization owners** decide requests (an organization can have more than one owner, and an owner may approve their own
request). Owners are told in the bell at the top right, see a count on **Pipelines**, and answer on the request page, which shows
what will be created. The requester sees the answer, and the IDs, on the same request, and their pipeline continues.

* **Approve and create in Azure.** The owner signs in to Azure, then selects **Create the identity** within five minutes.
  CloudBlueprint creates the app registration and service principal, the federated credential and the role assignment with the
  owner's own rights, and stores the IDs on the request. It needs an Entra
  role that can create app registrations (Application Administrator or Cloud Application Administrator), an Azure role that can
  assign roles at the scope (Owner, User Access Administrator or Role Based Access Control Administrator), and the CloudBlueprint
  Azure app consented to in the tenant. A refresh token is held in an encrypted, HTTP-only browser cookie for up to five minutes,
  scoped to that owner and request, and cleared after creation is attempted. If a step fails, the request stays
  pending with what was done and why it stopped, and trying again finds the same app.
* **Approve with details.** The request page has the commands to create the same things by hand. The owner pastes back the application
  (client) ID. The tenant and subscription must be the ones that were requested.
* **Reject** needs a reason. The requester can **withdraw** a pending request. An owner can **revoke** an approved one: this records
  the decision and tells the requester; **CloudBlueprint never deletes anything in Azure**, so the app, credential and role
  assignment are removed by hand.

### Set up the sign-in (operators)

Create a **multi-tenant** app registration in Microsoft Entra for CloudBlueprint with the redirect URI
`<site>/api/azure-provisioning/callback`, a client secret, and the delegated permissions **Microsoft Graph `Application.ReadWrite.All`**
and **Azure Service Management `user_impersonation`**. Set `AZURE_PROVISIONING_CLIENT_ID` and `AZURE_PROVISIONING_CLIENT_SECRET`
(in Key Vault as `azure-provisioning-client-id` and `azure-provisioning-client-secret` when hosted with `infra/deploy.sh`). Each customer
tenant's administrator consents to the app once. Without these settings the page says the button is not set up and owners use the
manual steps.

`infra/setup-azure-provisioning.sh <site-url> <key-vault-name>` does all of this with the Azure CLI: it creates (or reuses) the app,
sets the redirect address and both permissions, grants admin consent (skip with `--no-consent`), and stores the ID and a one-year
secret in the Key Vault. Restart the web app afterwards.

## GitHub App permission

Writing a file under `.github/workflows` needs the GitHub App to have **Workflows: read and write**, in addition to Contents and Pull
requests. Existing installations must accept the updated permission. If it is missing, saving the pipeline says so. See
[GitHub App setup](github-app.md).

## Notifications

The bell at the top right shows requests sent to you, decisions on your requests, and pull requests opened in projects you administer or
decided on ones you opened. It is in the app only; there is no email. Notifications are kept for 30 days.

## Limits

* GitHub Actions and one template only.
* A pipeline is saved once; to change a saved pipeline, make a new one with the same name (CloudBlueprint updates the workflow file it
  wrote) or edit the workflow in the repository.
* The subject format for repositories created or transferred on or after 2026-07-15 can include numeric IDs. If the first sign-in fails,
  Azure shows the subject it received; trust that one.
* Not yet proven against a real tenant and repository: the OIDC trust, the Azure sign-in and the deployment stack action. Try a first
  pipeline on a test resource group.
