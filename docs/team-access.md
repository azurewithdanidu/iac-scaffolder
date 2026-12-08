---
title: Team access and approvals
description: Invite admins and developers to a project and approve proposed changes.
---

## Organizations

Every project belongs to an organization. Organization roles sit above project roles:

| Role   | Can do |
|--------|--------|
| Owner  | Everything an admin can, plus make others owners, delete the organization (only when it has no projects), link the landing zone repository and decide [pipeline access requests](pipelines.md#owners-decide) |
| Admin  | Open and manage every project in the organization, invite people, change roles |
| Member | Create projects (and own them), and see the other projects they are added to, with that project's role |

The left menu lists every organization you belong to with the projects you can open under it, including the landing zone. Fold an organization away with its arrow; the menu remembers that, and keeps open the organization of the page you are on. The pages of the project you are in (Overview, Approvals, Repository, Settings) are listed under it.

Each person gets a personal workspace automatically, and projects that existed before organizations were
moved into their creator's personal workspace. Create more organizations from the Projects page, then use
the organization page to rename it, see its projects and invite admins or members with a single-use link
(72 hours). Someone who is already a member and is invited as an admin is promoted; an invitation never lowers a role. Any member can create a project in it and becomes that project's owner. One organization uses one GitHub installation: the first linked repository fixes it, and later projects can only link repositories from that installation. All of this is stored in CloudBlueprint's
own database, not in Entra groups, because people can belong to several organizations and every request
needs a fast role check. Entra remains the sign-in provider.

An organization has **one or more owners**: an owner can make an admin an owner (or invite someone as an owner) and can step back to admin, but the last owner can be neither demoted nor removed. An organization can also have one **landing zone**: a project with its own list of people and a central
repository that is linked at organization level. See [Landing zone](./landing-zone.md).

## Project roles

| Role      | Can do                                                                                                              |
|-----------|---------------------------------------------------------------------------------------------------------------------|
| Admin     | Everything a developer can, plus link the repository, manage members, approve or reject changes, rename the project |
| Developer | Open groups, design on the canvas, use the assistant, and propose changes as pull requests                          |

The person who creates a project is its owner and is always an admin, and organization admins are admins of every project in their organization. Only the owner can delete the
project. Roles are enforced on the server for every request, not only in the interface.

## Invite people

An admin opens the project's **Settings**, chooses a role and selects **Create invite link**. The
link works once and expires after 72 hours. The invited person signs in, sees which project and
role they are joining, and accepts; a developer who accepts an invitation as admin is promoted. Admins can change a member's role or remove them, and anyone can
leave a project they were invited to.

## Propose and approve changes

When a developer saves a group, CloudBlueprint opens a pull request and records who submitted it.
Nothing reaches the default branch until an admin approves it:

1. The pull request appears under **Changes for review** on the project page with the submitter
   and a link to review the diff on GitHub.
2. An admin selects **Approve and merge** or **Reject**. Approval merges the exact commit the admin
   was shown; if the pull request changed in the meantime the merge is refused and must be reviewed
   again. Merges are squashed and merged branches are deleted.
3. The project page shows recent decisions with who made them. Pull requests closed or merged
   directly on GitHub are picked up the next time the list loads.

An admin can approve their own pull request, so projects with one admin can still work. For stricter
control, require reviews with branch protection on GitHub. Branch protection still applies to merges
made by CloudBlueprint.

Merging does not deploy infrastructure. Repository access for members is described in
[GitHub App setup](./github-app.md#repository-access-for-project-members).
