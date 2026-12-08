---
title: Landing zone
description: A central landing zone repository that people with access can change through parameter file pull requests.
---

## Overview

An organization can link one central **landing zone** repository. It is separate from the repositories of
individual projects, which are linked from each project's Repository page and are not affected.
The landing zone is also a project, listed on the Projects page as "Landing zone" for the people who have
access, and it works on the landing zone repository like any project: its **IaC groups** open the repository's Bicep
files on the canvas or [as code](iac-canvas.md#canvas-and-code), so people with the right to do so can change the
templates there. The left menu entry is the safer, narrower way in: people who open **Landing zone** there see a
read-only picture of the components, and can change the values in the parameter files and propose the change as a
pull request. They cannot change a Bicep template from that page.

## Set up (organization owners)

Open the organization page. The **Landing zone** section is shown to owners and admins; only owners can
change it.

1. **Link the repository.** Connect GitHub on your profile first, then choose the repository. It must be in the
   GitHub installation the organization uses. If the organization has no installation yet, linking the landing
   zone repository fixes it, in the same way the first project repository does, and later project repositories
   then have to come from the same installation. Project members can only use the landing zone when the GitHub
   App ID and private key are configured on the server (see [GitHub App setup](github-app.md)).
2. **The landing zone is created for you.** Linking the repository creates the landing zone project, one per
   organization, with the owner as its admin. An organization that linked its repository earlier gets its landing zone
   the next time an owner or admin opens the **Landing zone** menu or the organization page.
3. **Add people.** Open the landing zone's **People** page and invite people as developers or admins.

Unlinking the repository also removes the landing zone and its list of people, and is refused while pull requests are
waiting for a decision. The repository itself is never touched. Linking again creates a new landing zone.

## Who can do what

| Person | Open and edit parameters | Approve pull requests | Manage people |
|--------|--------------------------|-----------------------|---------------|
| Organization owner or admin | Yes | Yes | Yes |
| Landing zone admin | Yes | Yes | Yes |
| Landing zone developer | Yes | No | No |
| Other organization members | No | No | No |

Organization owners and admins see the **Landing zone** menu item and project as soon as the repository is linked. Other
organization members who were not added to the landing zone do not see either and get "not found".

The project's repository is the organization's landing zone repository: its Repository page cannot change it, and the
project cannot be deleted from its own settings. Both are done by unlinking on the organization page.

## What you see

* **Components.** The modules each template deploys, read from its `module` statements, with arrows between modules that
  depend on or read from each other. Open a module to see its source and version, what it is given, its condition, loop and
  scope, and what it depends on. A local module (a Bicep file in the repository) also shows the modules inside its own file,
  loaded when you open it, and each of those opens the same way. Select a template to show only the parameter files that use it.
  Nothing on this picture can be moved or changed.
* **Parameter files.** Every `.bicepparam` file in the repository, with the template it uses (from its `using`
  line). Each value shows the description and type the template declares for it.

## Changing parameter files

Edit any value that is a plain value: text, a whole number, true or false, a list or an object. A value keeps
its kind. Values that are expressions or function calls, such as `readEnvironmentVariable('X')`, are shown locked.
Only parameters that are already set in the file can be changed.

**Review changes** lists each old and new value. **Open pull request** creates a branch
`cloudblueprint/landing-zone-<timestamp>` and a pull request into the default branch. The save is refused if a
file changed on GitHub since you opened it.

The server applies your changes to the file on GitHub itself, replacing only the value text, and checks that nothing
else in the file differs, including the `using` line, comments and every other parameter. It accepts
`.bicepparam` paths only: Bicep templates and every other file are refused. This matters because a
parameter file is code that a pipeline runs.

## Ask AI

Choose **Ask AI** above the parameter files to chat with Claude or GitHub Copilot about the values, for example "set
`deployBastion` to false in the test files" or "which values differ between prod and test?". It uses the AI connections
and default model from your profile (see [AI connections](ai-connections.md)).

* The first time you use a provider in a landing zone, CloudBlueprint asks for consent. Consent is stored per person,
  landing zone and provider, and you can stop sharing at any time.
* Each request sends your prompt, the file you have open, your unsaved changes, the last few messages, and the parameter
  files the assistant reads: file names, parameter names, descriptions and plain values. Expressions, environment
  variable lines and values the template marks secure are never sent.
* The assistant reads files through two read-only tools and proposes new values. The server tries every proposed value on
  the file as it is on GitHub, with the same rules as saving: the parameter must already be set, be a plain value and keep its
  kind. Anything that fails is shown with the reason and is not offered.
* **Add changes to my changes** puts the accepted values into your own unsaved changes. You can edit or revert them, review
  them and open the pull request as usual, so an admin still approves every change. The assistant cannot save, change
  templates or deploy.

Requests are limited to one at a time per person and to ten a minute, and can take a minute or more.

## Approvals

Pull requests appear under **Approvals** for landing zone admins and organization owners and admins, who can approve
and merge or reject them, as for [project approvals](team-access.md). Everyone with access sees the status of the
pull requests in the list at the bottom of the landing zone page. Merging does not deploy anything.

## Limitations

* One landing zone per organization.
* Hand-written Bicep is read with a simple line reader. Modules are listed, but links between them are not drawn.
* Changes are checked against the file's own values, not compiled: modules in the repository (`./modules/x.bicep`)
  cannot be restored on the server. Validate in your pipeline.
* At most 150 parameter files and 80 templates of up to 256 KiB each are shown; the page says when there are more.
* A repository whose tree GitHub reports as truncated cannot be listed.
* CloudBlueprint canvas files in the repository are not updated. If the repository also holds groups that
  CloudBlueprint manages, those groups report "edited outside CloudBlueprint" the next time they are opened.
