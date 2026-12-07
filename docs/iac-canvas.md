---
title: Design IaC groups on the canvas
description: Build Bicep IaC groups visually from Azure Verified Modules, link resources, and save changes through pull requests.
---

## Overview

An IaC group is one Bicep template in a linked repository, and the group's name is the file name:
a group called `network` is `network.bicep`. Open a group to design it on a canvas. CloudBlueprint
generates the template from the canvas and saves it, with its canvas and parameter files, through a
new branch and pull request. Nothing is deployed.

Every `main.bicep` is listed as a group, and so is every other Bicep file CloudBlueprint has saved
a canvas for. Other Bicep files, such as modules, are not listed. To create a group, enter its name and a folder: the name `network` in the folder `infrastructure` is the file
`infrastructure/network.bicep`. If a file already exists at that path, it is opened instead and its
Bicep is kept as custom Bicep.

## Add resources

Choose **Add resource** to search Azure Verified Modules (AVM). The catalog comes from the
official AVM Bicep module indexes and lists top-level resource modules and pattern modules.
Available modules are shown by default; you can include proposed and orphaned modules. Child
modules, such as blob containers, are configured through their parent module's parameters.

A new resource uses the latest published version. Its form is built from the compiled template of
that exact version in the public Bicep registry:

* Required and conditional parameters are listed first, using the module's own labels.
* Optional parameters are under **Advanced settings**.
* Values use matching inputs, such as choices for allowed values and on, off, or default for
  booleans. Lists and objects are entered as JSON.
* Any parameter can use a Bicep expression instead of a fixed value.
* Secure parameters accept only expressions, so secrets are never stored in the repository.

Changing a resource's version reloads its parameters and flags values that the new version no
longer accepts.

## Link resources

Drag from a card's handle to another card. CloudBlueprint creates a link only when both modules
support it, and explains when they cannot be linked.

| Link                    | Between                                                                   | Generates                                                                                                                   |
|-------------------------|---------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------|
| Private endpoint        | A module with private endpoint support and a virtual network              | A private endpoint in a subnet, an optional private DNS zone linked to the network, and optionally disabled public access |
| VNet integration        | App Service or Function App and a virtual network                         | A subnet delegated to `Microsoft.Web/serverFarms` and the app's outbound integration                                        |
| Managed identity access | A module with a managed identity and a module that accepts role assignments | A system-assigned identity and a role assignment, using a role the target module accepts by name                           |

When two resources support more than one link, such as App Service and a virtual network, choose
the link type in its panel. You can add both. Links suggest a free subnet range from the virtual
network's address space. Private endpoints in the same network share a subnet and DNS zone by
default. Built-in private DNS zone names are known for Storage, Key Vault, App Service, Container
Registry, SQL Database and Cosmos DB; for other services, enter the private link group ID and an
existing zone.

Parameters that a link sets are marked in the resource form.

## Arrange

**Auto-arrange** lays resources out left to right by their links, placing sources before the
resources they link to. It can be undone from the notice that follows, and the layout is saved
with the canvas file.

## Deployment scope

Groups that use parameters can deploy at **subscription** scope. Under **Deployment scope** (shown when
nothing is selected), choose Subscription and add the names of existing resource groups. `main.bicep`
then starts with `targetScope = 'subscription'`, declares each group as an `existing` resource with a
`<id>Name` parameter, and every module gets `scope: <group>`. Choose the group on each resource.
Each parameter file can point the same template at different resource groups. Resource groups are
not created. The `location` default that uses `resourceGroup()` is left to the module at this scope.

## Parameters, variables and outputs

New groups generate a reusable template. `main.bicep` declares a `param` for every parameter of each module (with the module default),
`var`s for values built from links (such as subnet IDs and combined lists), and `output`s you
choose. The values live in **parameter files** (`parameters/<name>.bicepparam`), one per
environment, so the same template can be deployed many times. Use the **Parameters** section below the
canvas to switch parameter files, and **New parameter file** to add one. See
[Parameter files](./parameter-files.md).

Groups saved before this feature keep their inline values until you choose **Upgrade to
parameters**.

## Canvas and code

The **Canvas | Code** switch above the canvas shows the group's files as code.

* **Template.** The modules, parameters and outputs the canvas generates are shown read-only; change them on the canvas.
  The **Custom Bicep** box is the code you write yourself. It is kept exactly as written and added after the generated
  modules, and it can use the canvas resources by their identifiers. A group imported from hand-written Bicep has
  all of its code here.
* **Parameter files.** Each file is shown as it will be saved. Edit it as text and choose **Apply to design**: plain values
  (text, whole numbers, true or false, lists and objects) go back into the design, and anything that cannot be applied,
  such as an expression or a name the template does not declare, is listed with the reason. The file is regenerated from
  the design, so comments and ordering are not kept.

Code you have typed is a draft until you apply it; **Review and save** waits for that, and switching back to the canvas asks
before discarding a draft. The canvas-only buttons (Add resource, Auto-arrange, Ask AI) are off in code view.

## Existing Bicep

Groups without a canvas file are imported when opened. Modules previously added with the
CloudBlueprint form appear as cards. All other Bicep is kept exactly as written on a
**Custom Bicep** card and added after the generated modules.

The modules written in that custom Bicep are drawn on the canvas as read-only cards below the Custom Bicep card, with arrows
between modules that depend on or read from each other (`dependsOn`, or an output, id or name used as a value). Open a card
for its source and version, the parameters it is given, its condition, loop and scope, and what it depends on. A local module
(`./modules/x.bicep`) also shows the modules inside its own file, read from the repository when you open it, and each of those
opens the same way. These cards are a picture of the code: change the code in **Code** view, or move the module onto the
canvas by adding it as a resource.

The canvas file records a hash of the template it generated. If the template is later edited
outside CloudBlueprint, the group warns you and lets you keep the canvas design or start again
from the current file.

## Ask AI

Choose **Ask AI** to have Claude or GitHub Copilot propose canvas changes from a description. The
assistant looks up modules and parameters in the AVM catalog, and CloudBlueprint checks each
proposed change before you apply it. See [AI connections](./ai-connections.md#design-assistant)
for setup, consent and the data that is shared.

## Check and save

**Check Bicep** compiles the generated template on the server with the Bicep CLI, restoring the
published modules. Errors are shown on the related card. The server uses the `bicep` command on
its `PATH`, or the path in `BICEP_PATH`. If the CLI is unavailable, the review explains that the
check did not run. For safety, the server does not compile templates that use local files,
`load*()` functions, imports or modules outside the public AVM registry; validate those in your
repository or pipeline instead.

Checking also compiles every parameter file against the template with `bicep build-params`, using
placeholder values for secure parameters.

**Review and save** shows the line changes to the template and to each parameter file, including
new and deleted files. Saving opens a pull request and does nothing else: CloudBlueprint never
commits to the default branch. It creates a branch named `cloudblueprint/<group>-<timestamp>` with
`main.bicep`, the parameter files and `.cloudblueprint/groups/<path>.canvas.json`, then opens a
pull request into the default branch. The save stops if any of these files changed on GitHub since
the group was opened.

If the pull request cannot be opened, for example because the GitHub App lacks **Pull requests:
read and write**, the branch is deleted again and nothing is saved. A pull request needs an
existing branch to merge into, so an empty repository needs an initial commit on GitHub first.

A project admin approves the pull request under **Changes for review** on the project page. See
[Team access and approvals](./team-access.md).

## Limitations

* The canvas shows the default branch. Changes appear after their pull request is merged, and
  each save opens a new pull request with the complete design.
* Compilation does not check Azure permissions, quotas, naming availability, or what-if results.
* Subscription scope places modules in resource groups that already exist, and only for groups that use
  parameters. Creating resource groups and other subscription-level resources, such as policy and role
  assignments, is not supported; use custom Bicep for them.
* Link rules cover the scenarios above. Other connections can be added as custom Bicep or module
  parameters.
