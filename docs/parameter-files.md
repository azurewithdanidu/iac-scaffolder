---
title: Parameter files
description: How CloudBlueprint turns a canvas into a reusable Bicep template with parameter files.
---

## What is generated

For a group at `infra/main.bicep`, CloudBlueprint saves the files below. A group named after
another file, such as `infra/network.bicep`, keeps its parameter files in a folder of its own,
`infra/parameters/network/<name>.bicepparam`, whose files start with `using '../../network.bicep'`,
so groups in the same folder never share a parameter file.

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
* Every parameter of a module is declared in `main.bicep`, not only the ones you set. A parameter
  with a module default keeps that default in its `param`, so a parameter file only overrides what
  differs. Optional parameters without a default are nullable, and required parameters have no
  default and show as "required, not set" until you give them a value.
* A parameter file lists only the values that are set in it. Defaults that are Bicep expressions
  (other than `resourceGroup().location`) are not declared.
* Bicep allows at most 256 parameters per template. If a design exceeds that, the last resources
  are made compact: only the values you set are declared for them, and the Parameters section says
  which resources.
* Links contribute parameters too: subnet name and range, private link service, existing DNS zone
  ID and role name. The structure a link creates (private endpoints, DNS zones, role assignments)
  stays in the template.

Variables hold values the template builds: subnet resource IDs, and lists or objects that links add
to (`...<name>Combined`). Outputs are chosen per resource under **Outputs**; new resources start
with `resourceId` and `name` when the module provides them.

Bicep allows at most 256 parameters per template, and CloudBlueprint warns when a group exceeds it.

## Using several parameter files

Open the **Parameters** section below the canvas. It is expanded by default, and each tab is named
after a parameter file, such as `prod.bicepparam`.

* **New parameter file** creates a file with its own copy of the values of the file you choose.
  Enter the file name (lowercase letters, numbers and hyphens) and an optional environment label
  such as `prod`. **Rename** changes the file name; the old file is deleted and the new one written
  when you save.
* The table lists every parameter with its value in the selected file. Edit a value in place.
  Choose **Compare all files** to see every file side by side and edit any cell; rows that differ
  between files are highlighted.
* Selecting a tab also decides which file's values the cards and links show when you select them,
  so you can edit either way. The change applies to that file only.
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

The canvas file records a hash of each generated parameter file. If one is edited in the
repository, the group warns you when it opens, the file's tab is marked, and **Review and save**
stays disabled until you choose for each such file:

* **Use the repository values** reads the file and updates the canvas. Plain values (text, whole
  numbers, true or false, null, lists and objects) are adopted. Anything the canvas cannot edit is
  left alone and listed: expressions and function calls such as `toLower('X')`, string
  interpolation, multi-line strings, decimals, parameters the template does not declare, values of
  the wrong type, and secure parameters.
* **Keep the canvas values** continues with the canvas version; the review shows what saving would
  replace.

Parameter files in the `parameters` folder that are not part of the design are offered as
**Import**. An imported file starts from the primary file's values and takes the values it sets.

Changes to the template itself (`main.bicep`) outside CloudBlueprint are handled as before: choose
to keep the canvas design or start again from the current file.

## Limitations

* Template scope is the resource group, or the subscription with existing resource groups (see
  [Deployment scope](./iac-canvas.md#deployment-scope)). Resource groups are not created.
* Typed validation of nested objects is weaker than inline values, because each parameter is a
  plain `object` or `array`. CloudBlueprint checks types against the module, and **Check Bicep**
  compiles every file.
* A link's subnet name is shared by links that use the same subnet, so the first link's parameter
  controls it.
* Parameter files in the `parameters` folder that you do not import are left untouched. Their names must use lowercase letters, numbers and hyphens, up to 40 characters, and be under 256 KiB to be offered for import.
* Values that use Bicep expressions in a parameter file cannot be edited on the canvas.
