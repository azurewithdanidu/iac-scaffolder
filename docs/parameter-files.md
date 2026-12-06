---
title: Parameter files
description: How CloudBlueprint turns a canvas into a reusable Bicep template with parameter files.
---

## What is generated

For a group at `infra/main.bicep`, CloudBlueprint saves:

| File | Purpose |
|------|---------|
| `infra/main.bicep` | The reusable template: `param`, `var`, `module` and `output` declarations. Contains no environment values. |
| `infra/parameters/<name>.bicepparam` | One parameter file per environment. Each starts with `using '../main.bicep'` and sets every parameter. |
| `.cloudblueprint/groups/infra/main.bicep.canvas.json` | The canvas: layout, links, module versions and each parameter file's values. |

Deploy the same template with any file, for example
`az deployment group create -g <group> -f infra/main.bicep -p infra/parameters/prod.bicepparam`.

## How values become parameters

* A scalar value (text, number, true or false) becomes its own typed parameter, such as
  `storageSkuName`.
* An object becomes one parameter per property, such as `storageNetworkAclsDefaultAction`.
* A list stays one `array` parameter so entries can be added or removed in a parameter file.
* Parameter names are the resource identifier followed by the module parameter path. Renaming a
  resource renames its parameters and keeps their values.
* Values you enter as a **Bicep expression** stay in the template, because a parameter file cannot
  hold expressions.
* Nothing has a default: the parameter file is the single place a value is set.
* Links contribute parameters too: subnet name and range, private link service, existing DNS zone
  ID and role name. The structure a link creates (private endpoints, DNS zones, role assignments)
  stays in the template.

Variables hold values the template builds: subnet resource IDs, and lists or objects that links add
to (`...<name>Combined`). Outputs are chosen per resource under **Outputs**; new resources start
with `resourceId` and `name` when the module provides them.

Bicep allows at most 256 parameters per template, and CloudBlueprint warns when a group exceeds it.

## Using several parameter files

Use the tabs above the canvas.

* **New parameter file** creates a file with its own copy of the values of the file you choose.
  Set an optional environment label such as `prod`.
* Select a tab, then change values on any card or link. The change applies to that file only.
* The first file is the **primary** file: the canvas, validation and the AI assistant read its
  values. **Make primary** switches which file that is without changing any file's output.
* Changing the shape of a value (adding an object property, switching to an expression) changes
  the template for every file. The other files receive the new value from the file you edited.
* **Delete** removes a file from the design and from the repository when you save.

## Secure values

A parameter the module marks as secure offers **Secure parameter**. No value is stored in the
canvas or repository. The template declares it with `@secure()`, and each parameter file reads it
with `readEnvironmentVariable('STORAGE_ADMIN_SECRET')` (the name is derived from the parameter).
Set that variable in your pipeline. Checks use a placeholder.

## Existing groups

Groups saved earlier keep their inline Bicep. **Upgrade to parameters** creates the primary file
from the current values and adds default outputs. Review the pull request before merging: the
template changes shape.

## Editing outside CloudBlueprint

The canvas file records a hash of each generated parameter file. If one is edited elsewhere, the
group warns you when it opens, and the review shows exactly what saving would replace. Adopting
values edited in a repository back into the canvas is not supported yet.

## Limitations

* Template scope is the resource group.
* Typed validation of nested objects is weaker than inline values, because each parameter is a
  plain `object` or `array`. CloudBlueprint checks types against the module, and **Check Bicep**
  compiles every file.
* A link's subnet name is shared by links that use the same subnet, so the first link's parameter
  controls it.
* Other `.bicepparam` files in the `parameters` folder are left untouched and are not managed.
