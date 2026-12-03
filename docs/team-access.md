---
title: Team access and approvals
description: Invite admins and developers to a project and approve proposed changes.
---

## Roles

| Role      | Can do                                                                                                              |
|-----------|---------------------------------------------------------------------------------------------------------------------|
| Admin     | Everything a developer can, plus link the repository, manage members, approve or reject changes, rename the project |
| Developer | Open groups, design on the canvas, use the assistant, and propose changes as pull requests                          |

The person who creates a project is its owner and is always an admin. Only the owner can delete the
project. Roles are enforced on the server for every request, not only in the interface.

## Invite people

An admin opens the project's **Settings**, chooses a role and selects **Create invite link**. The
link works once and expires after 72 hours. The invited person signs in, sees which project and
role they are joining, and accepts. Admins can change a member's role or remove them, and anyone can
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
