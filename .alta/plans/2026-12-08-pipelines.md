---
title: Pipelines - gallery, per-user panel and OIDC access requests
status: in-progress
created: 2026-12-08
summary: A Pipelines panel for each person, a gallery with one Bicep build-and-deploy template, a wizard that writes the workflow to the project repository as a pull request, and an OIDC access request that a developer sends to an org owner. The owner can approve by signing in to Azure inside CloudBlueprint, which creates the app registration, the GitHub federated credential (repository and main branch) and the role assignment, or approve manually with a generated runbook. The IDs come back on the same request. Deployments use Azure deployment stacks. Pipeline identities get the Owner role for now. Owners are told about requests, and requesters about decisions, by a bell in a new top bar.
---

# Pipelines: gallery, per-user panel and OIDC access requests

## 1. What was asked

1. A **Pipelines panel for each user** in the left menu.
2. People **build a pipeline from a gallery** of IaC deployment pipelines. For now the gallery has **one template: build and deploy Bicep**.
3. When building it they provide the **subscription, app (client) ID and tenant ID**.
4. For OIDC, a developer or team **sends a request to an admin** for an app identity with permission delegated to a subscription. The request is **visible to the admin**.
5. The admin **acts on the request and returns the details** (app ID, tenant ID and so on) **in the same request**.
6. **New:** the admin can **sign in to Azure inside the system**. Approving then **creates the app registration, the OIDC trust and the permission at the subscription** automatically. For that, the system sends the admin everything it needs.
7. OIDC trust is **GitHub: the organization, the repository and the main branch**, not an environment.
8. Deployments use **Azure deployment stacks**, not plain `az deployment`.

## 2. Decisions (answered, and the assumptions made where nothing was said)

| # | Decision | Source |
|---|----------|--------|
| 1 | **Only organization owners** decide requests. Org admins and project admins do not. In a personal workspace the owner decides their own. | answered |
| 2 | **Self-approval is allowed.** An owner can approve a request they made. | answered |
| 3 | The three IDs are written into the workflow as **plain values**. | answered |
| 4 | Pull requests **only build and lint**. They get no Azure sign-in. | answered |
| 5 | The federated credential trusts **`repo:<org>/<repo>:ref:refs/heads/<default branch>`** (the default branch, normally `main`). The deploy job has **no `environment:`**. | answered |
| 6 | The owner has **two ways to approve**: **Approve and create in Azure** (signs in, system does it) or **Approve with details** (runbook, paste the IDs back). Either way the result is stored on the request. | answered + kept as fallback |
| 7 | Every pipeline identity gets the built-in **Owner** role for now, at the resource group or the subscription. **Contributor** stays selectable as the narrower choice; Reader is dropped (this template cannot run with read-only access). | answered ("owner access to all the SPs for now") |
| 8 | **GitHub Actions only**, one template, but the template is a registry entry (id, version, inputs, `render`) so more can be added. | assumed |
| 9 | The workflow is written to the repository **as a pull request**, approved on the existing Approvals page. Nothing is committed to the default branch. | assumed (existing rule) |
| 10 | The per-user panel is a person's own pipelines and requests across projects, plus the review queue for owners. | assumed |
| 11 | **One multi-tenant Entra app, operated by CloudBlueprint**, is used for the Azure sign-in; each customer tenant consents to it once. | answered |
| 12 | The `Application.ReadWrite.All` consent is acceptable. Tenants that refuse it use the manual route. | answered |
| 13 | The trusted branch is always the repository's default branch. | answered |
| 14 | Built-in roles only (Owner, Contributor), never custom roles. | answered |
| 15 | **One repository can have several apps.** Each request creates its own app, with a purpose label (for example `dev`, `prod-network`), so a repository can deploy to several subscriptions with separate identities. | answered |
| 16 | **No email.** Notifications are in the app: a **bell in a top bar, at the right, next to the profile button**. | answered |
| 19 | The deploy step creates or updates an **Azure deployment stack** (`azure/bicep-deploy@v2`, `type: deploymentStack`), not a plain deployment. | answered |
| 20 | **Deploy only when a change is merged to the default branch.** No manual trigger, no `workflow_dispatch`. | answered |
| 21 | **Removing things from Azure stays manual.** CloudBlueprint creates, and never deletes, in Azure. Revoking a request records the decision and the runbook lists what to delete by hand. | answered |
| 22 | **An organization can have one or more owners.** | answered |
| 23 | The role is a **drop-down** on the request: Owner (default) or Contributor. | answered |
| 17 | Gaps found in review are closed in this build (section 12): notifications and more than one owner per organization. | answered ("bridge the gaps") |
| 18 | Build order: **a short spike first, then the manual route end to end, then the Azure sign-in.** | accepted with the above |

## 3. How it fits what already exists

| Need | Existing piece |
|------|----------------|
| Write a file without touching the default branch | `GitHubClient.commitToNewBranch` + `createPullRequest`, `project_submissions`, the Approvals page |
| Who may do what | `ProjectStore.role` (projects) and `organizationRole` (owners decide requests) |
| Admin inbox pattern | `PullRequests` component, approvals pages |
| Azure target of a project | `project_azure_environments` (tenant, subscription, resource group) |
| Which Bicep file and parameters to deploy | IaC groups: the group path and `parameters/<name>/<set>.bicepparam` |
| OIDC shape in practice | `.github/workflows/deploy.yml` already uses `azure/login@v2` with a federated credential |
| Secrets for the server | Key Vault, as for the sign-in and GitHub App secrets |

## 4. User flows

### Developer builds a pipeline
1. **Pipelines** in the left menu opens the person's panel.
2. **New pipeline** shows the gallery; choose **Bicep: build and deploy**.
3. Wizard:
   1. **What to deploy.** A project the person can write to, one of its IaC groups (the `.bicep` path) and a parameter file; deployment scope (resource group or subscription), resource group name and location. The branch is shown read-only (the repository's default branch).
   2. **Azure identity.** Tenant ID, subscription ID and app (client) ID: **I have these** (enter them) or **Request them from an owner** (opens the request form, already filled in).
   3. **Review.** The generated `.github/workflows/<name>.yml` in full.
   4. **Open pull request.**
4. A pipeline waiting on a request is a **draft** ("waiting for access"). When the request is approved the draft shows the returned IDs and **Continue** goes to Review.

### Developer requests OIDC access
Everything the owner needs is on the request, filled from the pipeline where there is one: project and so the **GitHub organization, repository and branch**; tenant ID (if known); subscription ID; scope and resource group; role (a drop-down: Owner by default, or Contributor); the **exact federated credential** that will be trusted (issuer, subject, audience); the suggested app name; a justification. The request can also be sent without a pipeline.

### Owner decides a request
1. Pending requests appear in the owner's panel and as a **count on the Pipelines menu item**.
2. The request page shows who asked and why, **what will be created** (app registration, federated credential, role assignment), and what the owner needs to have: an Entra role to create apps and an Azure role that can assign roles at that scope.
3. Three actions:
   - **Approve and create in Azure.** The owner signs in to Azure (section 7); the system creates everything, stores the IDs on the request and shows what was done.
   - **Approve with details.** The owner follows the generated runbook (Azure CLI and portal steps) and pastes back the app (client) ID, tenant ID, subscription ID, role and a note.
   - **Reject** with a reason.
4. The requester sees the outcome and the IDs on the request and on the pipeline. The requester can **cancel** a pending request. An owner can mark an approved request **revoked**: it records the decision and tells the requester, and the runbook lists what to delete in Azure by hand (CloudBlueprint never deletes in Azure).

```mermaid
stateDiagram-v2
  [*] --> pending: developer sends
  pending --> approved: owner creates in Azure, or pastes the details
  pending --> rejected: owner gives a reason
  pending --> cancelled: requester withdraws
  approved --> revoked: owner withdraws
```

## 5. Data model (SQLite, same constructor pattern as the other stores)

`pipelines`: `id`, `project_id`, `name`, `template_id`, `template_version`, `config_json`, `status` (`draft`, `waiting-for-access`, `ready`, `pull-request-open`, `merged`), `workflow_path`, `oidc_request_id`, `azure_tenant_id`, `azure_subscription_id`, `azure_client_id`, `created_by`, `created_at`, `updated_at`, `pr_number`.

`oidc_requests`: `id`, `organization_id`, `project_id`, `pipeline_id`, `requested_by`, `requested_by_name`, `status`; request: `purpose` (short label, part of the app name), `github_owner`, `github_repo`, `branch`, `subject`, `tenant_id`, `subscription_id`, `scope_kind`, `resource_group`, `role`, `app_name` (`cloudblueprint-<organization>-<repository>-<purpose>`), `justification`, `created_at`; decision: `decided_by`, `decided_by_name`, `decided_at`, `decision_note`, `method` (`azure` | `manual`), `client_id`, `granted_tenant_id`, `granted_subscription_id`, `granted_role`, `application_object_id`, `service_principal_object_id`, `role_assignment_id`, `steps_json` (what was done, no tokens), `last_error`.

Pull requests for workflows reuse `project_submissions` (`group_path` = the workflow path). A repository can have many requests and so many apps; a pipeline points at the request whose identity it uses.

## 6. The template: Bicep build and deploy with a deployment stack

Inputs (zod-validated):
- `name`, `bicepPath`, `parametersPath`, the three IDs, and `location`.
- `scope`: **resource group** (the stack lives in that resource group and deploys into it) or **subscription** (a subscription-scoped stack, for templates with `targetScope = 'subscription'`; needs `location`).
- `stackName`: defaults to the pipeline name. A stack is a named resource at its scope, so the name is the identity of the deployment and must be unique there.
- `actionOnUnmanage` drop-down: **Detach** (default; resources removed from the template are left in Azure) or **Delete resources** (they are deleted). Delete is shown with a warning, because removing a module from the Bicep then deletes real resources.
- `denySettingsMode` drop-down: **None** (default), **Deny delete** or **Deny write and delete**, which block changes made outside the stack to the resources it manages. Optional excluded principals (object IDs, at most five).

Paths follow the same safety rules as IaC groups. The branch comes from the repository.

```yaml
name: <name>
on:
  pull_request: { paths: ['<folder>/**'] }
  push: { branches: [<default branch>], paths: ['<folder>/**'] }
jobs:
  build:                         # every pull request: no Azure sign-in
    permissions: { contents: read }
    steps: [checkout, bicep build, bicep lint, build-params]
  deploy:                        # a push to the default branch, which is a merge
    if: github.event_name == 'push'
    needs: build
    permissions: { id-token: write, contents: read }
    steps:
      - azure/login@v2           # client-id, tenant-id, subscription-id as written values
      - azure/bicep-deploy@v2    # type: deploymentStack, operation: whatIf
      - azure/bicep-deploy@v2    # type: deploymentStack, operation: create,
                                 # action-on-unmanage-resources, deny-settings-mode, name
```

- The deploy job is not tied to a GitHub environment, so its token's subject is `repo:<org>/<repo>:ref:refs/heads/<branch>`. There is no manual trigger, so the only way to reach Azure is a change merged to the default branch.
- `azure/bicep-deploy@v2` is the action Microsoft recommends for Bicep. It takes a `.bicepparam` directly and supports deployment stacks at resource group, subscription and management group scope, with a stack **what-if** and the unmanage and deny settings above. A golden-file test pins the output for each scope and each setting.
- **Roles.** Creating a stack needs rights on stacks at that scope, and any deny setting other than None also needs the `manageDenySetting` permission, which Owner has and Contributor does not (Azure's own **Azure Deployment Stack Owner** role grants it). The request form therefore shows, when Contributor is chosen with deny settings on, that the identity would also need that role.
- A stack that is out of sync fails with a "stack out of sync" error; the template does not bypass it by default, and the run shows the error for a person to resolve.
- The deploy step runs the stack what-if and then the stack create in one job, so merging is the approval. The pull request approval in CloudBlueprint and the branch's protection are the gates.

## 7. Approve and create in Azure

This is a **delegated sign-in of the owner**, so everything the system does is limited to what that person is allowed to do in their own tenant.

**One-time setup (operator and tenant):**
- A **multi-tenant Entra app registration for CloudBlueprint** (separate from the sign-in app) with delegated permissions **Microsoft Graph `Application.ReadWrite.All`** and **Azure Service Management `user_impersonation`**. Its client ID and secret are server settings (secret in Key Vault).
- A tenant administrator **consents once** to that app for the tenant. The request page shows the consent link when needed. Without the setting or the consent, the button is hidden or explains why, and the manual route stays available.

**What the system does when the owner approves:**
1. Sends the owner to the Microsoft sign-in for **the request's tenant** (authorization code with PKCE), with a signed, short-lived `state` that carries the request and a one-time nonce.
2. On return, **checks the signed-in account is in the request's tenant** and that the person is still an owner of the organization and the request is still pending.
3. With the Graph token: **upsert the app registration** named `cloudblueprint-<organization>-<repository>-<purpose>` (`PATCH /applications(uniqueName=cb-<request id>)` with `Prefer: create-if-missing`, so a retry finds the same app and another request for the same repository gets its own), **create its service principal**, and **upsert the federated credential** (issuer `https://token.actions.githubusercontent.com`, the request's subject, audience `api://AzureADTokenExchange`).
4. With an ARM token obtained from the same sign-in: **assign the role** (`PUT …/roleAssignments/{id}?api-version=2022-04-01`) at the subscription or resource group, with `principalType: ServicePrincipal` so a replication delay does not fail it. The assignment id is derived from the scope, principal and role, so a retry is safe.
5. **Stores** the app (client) ID, tenant ID, subscription ID, role, object ids and the steps taken on the request, and marks it approved. Tokens are used inside that one request and **never stored or logged**.
6. If a step fails, the request stays pending with what completed and the error ("you need the Application Administrator role", "you cannot assign roles at this scope"); the owner can retry or approve manually. Nothing is deleted automatically.

**Prerequisites the owner must hold** (checked by attempting, and explained on failure): an Entra role that can create app registrations (Application Administrator or Cloud Application Administrator, or default user rights where users may register apps), and an Azure role with `Microsoft.Authorization/roleAssignments/write` at the scope (Owner, User Access Administrator or Role Based Access Control Administrator).

**Subject format:** repositories created, renamed or transferred on or after **2026-07-15** use a subject with numeric organization and repository IDs. The system reads the repository's creation date and IDs from GitHub and creates the matching credential, and when it cannot tell it creates both (an app can hold at most 20). The runbook shows the same values. **To verify against GitHub's documentation before building.**

## 8. Backend

- `src/lib/pipelines/templates.ts`, `generate.ts`, `store.ts`.
- `src/lib/pipelines/api.ts` (injected dependencies, as `landing-zone/api.ts`):
  - `GET /api/pipelines/templates`, `GET /api/pipelines`, `POST /api/pipelines`, `PATCH /api/pipelines/[id]`, `POST /api/pipelines/[id]/pull-request`.
  - `GET/POST /api/oidc-requests`, `GET /api/oidc-requests/[id]`, `.../approve` (manual details), `.../reject`, `.../cancel`, `.../revoke`, `GET .../runbook`.
- `src/lib/azure/provisioning.ts`: the sign-in (`start`, `callback`) and the Graph and ARM steps, behind small injectable `fetch` clients so tests use mocks.
  - `GET /api/oidc-requests/[id]/azure/start` and `GET /api/azure-provisioning/callback`.
- The pull request writer accepts only `.github/workflows/<slug>.yml`.
- Permissions are enforced on the server on every call: project role for pipelines, **organization owner** for deciding requests and for the Azure sign-in.

## 9. UI

- **Top bar (new, for every page).** At the right, a **bell** with an unread count and, next to it, the **profile button** (the person's name; it opens a small menu with Profile and AI and Sign out). On narrow screens it joins the existing mobile header. The bell opens a list of the latest notifications, each a link, with **Mark all read**.
- Left menu: **Pipelines**, with the pending count for owners.
- `/pipelines`: tabs **My pipelines**, **My requests**, **To review** (owners only).
- `/pipelines/new`: gallery, then the wizard.
- `/pipelines/[id]`: status, workflow, linked request and IDs, pull request link.
- `/pipelines/requests/[id]`: the request and its timeline; for owners the "what will be created" summary, **Approve and create in Azure**, **Approve with details** (runbook), **Reject**.

## 10. Security notes

- **Ref-based trust is broader than environment-based trust.** Anyone who can push to or merge into the default branch can reach Azure through the workflow. The gates are CloudBlueprint's pull request approval and the repository's branch protection; the docs and the request page say to turn branch protection on.
- **Several apps on one repository share its trust.** Every app trusts the same repository and branch, so code on that branch can sign in as any of them by choosing a client ID. Give each app only what its pipeline needs, and treat the branch's write access as access to all of them. An environment-based trust mode would separate them; the data model keeps a `trust` field (`branch` now) so that can be added without a migration.
- **Owner is the most powerful role Azure has.** An identity with Owner can read and change everything in its scope and can grant itself or anyone else access. With branch-based trust, anyone who can merge to the default branch can act as that Owner through the workflow. This was chosen for now (a landing zone deployment often has to create role assignments, which Contributor cannot do). To limit the damage: prefer the **resource group** scope over the subscription; the request page shows the role and scope in red with this explanation; the justification is required; branch protection is strongly recommended in the docs and on the request page; and the role is a field, so narrowing it later (for example Contributor plus User Access Administrator limited to certain roles) needs no redesign. The approving owner must themselves be able to assign Owner at that scope.
- Subscription scope is flagged on the request.
- The Azure sign-in uses PKCE, a signed `state` with a nonce, a tenant check on return, and the owner check again at the callback. Tokens are never persisted. Only an owner can start it.
- `Application.ReadWrite.All` is a high consent for a tenant. It is only exercised at approval, by a person who already holds the rights, and the manual route needs no consent.
- Validate every ID as a GUID and every name against a strict pattern; values go into YAML through a serializer, not string concatenation.
- Every decision is stored with who and when, and shown on the request. Rate limit request creation per person.

## 11. GitHub App permission

Writing under `.github/workflows` through the GitHub API needs the app to have **Workflows: read and write**. Existing installations must accept the update. The pull request step maps the GitHub error to a clear message, and `docs/github-app.md` lists the change. Nothing else is new: no Actions variables, Environments or Secrets.

## 12. Closing the gaps found in review

1. **Notifications in the app.** A generic `notifications` table (`id`, `user_id`, `kind`, `title`, `body`, `link`, `created_at`, `read_at`) and `GET /api/notifications`, `POST /api/notifications/read`. The top bar bell polls about once a minute and when the tab regains focus; no email and no websockets. Events:
   - OIDC request sent: **every owner** of the organization.
   - Request approved, rejected, cancelled or revoked: **the requester**.
   - Workflow pull request opened: **the project's admins**; decided: **the person who opened it**. The same events are added for IaC group and landing zone pull requests, which have the same gap today.
   Kept for 30 days, at most 200 per person. A person never gets a notification for their own action.
2. **One or more owners.** Today an organization has exactly one owner, and the code cannot create another, so "only owners decide" would mean one person. An owner can **make an admin an owner** and an owner can **step back to admin** (never the last owner). Owners can be invited directly. Deleting the organization and the landing zone link stay owner-only.
3. **Removing from Azure is manual.** Revoking a request records the decision and tells the requester; the runbook lists the role assignment, the federated credential and the app registration to delete by hand. CloudBlueprint never deletes anything in Azure. (A stack's own `actionOnUnmanage` is a deployment setting, separate from this.)
4. **Deploy only on merge to the default branch.** There is no manual trigger option.
5. **Role is a drop-down** on the request (Owner by default, Contributor), stored as a field so more can be added later.
6. Not in this build: pipeline drift detection and regenerating a pipeline when its IaC group moves, other CI systems, a second template.

## 13. Phases

### Phase 0: spike (a real repository and tenant)
- [ ] A hand-made app, federated credential for the repository and default branch, and the generated workflow signing in; settles the subject format for the repository
- [ ] Confirm the **Workflows** permission on the GitHub App is what blocks writing under `.github/workflows`
- [ ] Run `azure/bicep-deploy@v2` as a **deployment stack** at resource group and at subscription scope (the inputs it needs for a subscription-scoped stack, `location` and where the stack lives) with the chosen role, including the stack what-if

### Phase 1: template, generator and stores
- [x] Registry with the Bicep build-and-deploy template and its input schema (stack name, unmanage action, deny settings, scope)
- [x] Workflow renderer through a YAML serializer; golden tests for both scopes, both unmanage actions and the deny settings; unsafe input rejected
- [x] `PipelineStore` and `oidc_requests`; lifecycle methods; tests for each transition and who may make it

### Phase 2: notifications and the top bar
- [x] `notifications` store and API; tests for recipients, own-action skip, read state and retention
- [x] Top bar with the bell and the profile button; mobile header kept; browser check
- [x] Notifications for the existing pull request flows (opened, decided)

### Phase 3: co-owners
- [x] Owners can make an admin an owner and step back; the last owner is protected; invite as owner
- [x] Tests for every organization role rule that mentions the owner

### Phase 4: requests and the manual route
- [x] Request, approve with details, reject, cancel, revoke handlers (owner only to decide; self-approval allowed); notifications on each
- [x] Runbook generator with the exact subject for the repository, role and scope shown clearly
- [x] Tests: permissions, validation, runbook content, rate limit

### Phase 5: pipeline builder and pull request
- [x] Draft, update and continue-after-approval handlers
- [x] Workflow-only pull request writer; Workflows-permission error mapped; submissions recorded for Approvals
- [x] Tests against a mocked GitHub

### Phase 6: pipelines UI
- [x] **Pipelines** menu item with the owner count, `/pipelines` tabs, gallery and wizard, request form, "waiting for access" state
- [x] Request page: summary, actions, result; browser check as developer and as owner

### Phase 7: approve and create in Azure
- [x] Settings, sign-in start and callback (PKCE, signed state, tenant and owner checks)
- [x] Graph and ARM steps, idempotent, with error mapping; result stored on the request; partial failure and retry
- [x] Tests with mocked Microsoft endpoints, including tampered state, wrong tenant, a non-owner at the callback, and a retry after a partial failure

### Phase 8: docs and proof
- [x] `docs/pipelines.md`, update `docs/github-app.md`, `docs/team-access.md`, `.env.example`, deploy settings
- [ ] One real end-to-end run: request, approve in Azure, merge the workflow pull request, watch the stack deploy (and then a second merge that removes a module, to see the unmanage action behave as set)

### Progress note (2026-12-08)
Phases 1-7 and the docs of phase 8 are built and tested (103 tests, tsc, lint, production build, and a browser check of the developer and owner flows with GitHub and Microsoft stubbed or unreachable). **Phase 0 and the real end-to-end run of phase 8 are not done**: they need a real tenant and repository. Until they run, these are unproven: the trust subject format, the GitHub Workflows permission behaviour, `azure/bicep-deploy@v2` inputs for a subscription-scoped stack, and the Azure sign-in against real Microsoft endpoints.

## 14. Tests

Unit: template inputs and golden YAML; lifecycle and permission rules; GUID and path validation; runbook text; notification recipients; organization role rules with several owners; the Azure steps against mocked Graph and ARM, including idempotent retry. Handler tests with a mocked GitHub as in `landing-zone.test.ts`. Browser checks of the top bar, the wizard and the owner inbox. **The OIDC trust and the Azure sign-in cannot be proven without a real tenant**, which is what Phase 0 and Phase 8 are for.

## 15. Still open

Nothing blocks starting. Two things to settle in the spike (Phase 0): the exact action inputs for a **subscription-scoped stack**, and whether the identity needs the **Azure Deployment Stack Owner** role in addition to Owner or Contributor for the deny settings you choose. Both are checked against a real subscription rather than assumed.
