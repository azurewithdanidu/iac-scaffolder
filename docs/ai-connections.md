---
title: Configure AI connections
description: Connect a Claude API account or GitHub Copilot to a CloudBlueprint profile.
---

## Claude API

Claude connections use a Claude developer API key, not a Claude subscription or Claude Code
login. API usage is billed according to your Anthropic account. To enable the connection:

1. Configure Entra sign-in and create an Azure Key Vault for this application.
2. Set `AZURE_KEY_VAULT_URL` to the vault's HTTPS URL in the server environment.
3. Give the server identity permission to get, set, and delete secrets in the vault.
   The application uses Azure's default credential chain, which can use a managed identity
   in Azure or your Azure developer credentials locally.
4. Restart the server, sign in, and enter a Claude API key in your profile.
5. Test the connection and select an available default model.

The server validates the key against Anthropic's models API before storing it in Key Vault.
The profile database stores a secret reference, not the key. A model-list test does not
guarantee that future requests will succeed or that every model is available for inference.
Never paste keys into chat or commit them to source control.

Disconnect requests deletion of the vault secret and removes the local connection. Key Vault
soft delete may retain a recoverable copy according to its retention policy. Disconnect does
not revoke the key at Anthropic. Revoke it there if it is no longer needed. To rotate a key,
disconnect and connect again with the replacement.

## GitHub Copilot

Configure and connect the [GitHub App](github-app.md) first. Then select **Connect Copilot**
in your profile. This is a separate opt-in that uses your existing GitHub user token. The
token is currently encrypted in local SQLite, not stored in Key Vault. No personal access
token or model API key is needed.

Copilot requires an eligible account and may be restricted by your organization. The app
uses the official Copilot SDK to check authentication and list models with that user's token.
Select a default model after a successful check. Available models and permissions can change;
a model-list check does not guarantee future requests will succeed. Reconnect GitHub if its
authorization expires. Disconnecting Copilot does not disconnect GitHub.

The SDK uses an isolated runtime directory and disables ambient coding-agent tools for each
check. This integration has not been tested end-to-end with a real Copilot account.

## Design assistant

Open an IaC group and choose **Ask AI** to describe a change, such as "add a key vault with a
private endpoint and let the app read its secrets". The assistant uses the default model of the
selected provider.

1. The first time you use a provider in a project, CloudBlueprint asks for consent. You can also
   choose whether to share the group's custom Bicep. Consent is stored per user, project and
   provider, and you can stop sharing at any time.
2. Each request sends your prompt and the group's canvas design: resource identifiers, modules,
   versions, parameter values and links. Canvas positions are not sent. Custom Bicep is sent only
   when you allowed it.
3. The model can call two read-only tools on the CloudBlueprint server: one searches Azure
   Verified Modules and one reads the exact parameters, outputs and roles of a module version.
   It then proposes changes as structured operations.
4. The server checks every operation against the module catalog, parameter names, secure
   parameter rules and link rules. Invalid operations are skipped and shown with a reason.
5. The canvas previews the proposal: new items are marked green, changed items amber and
   removed items red and dashed. You review it and choose **Apply** or **Discard**. Applying only updates the canvas;
   **Undo** restores the previous design. Checking and saving work as usual.

The assistant cannot save, commit or deploy. Copilot sessions run without file, shell or web
tools. Requests are limited to one at a time per user and can take a minute or more.

## Landing zone assistant

The landing zone page has its own **Ask AI** chat for changing parameter file values. It uses the same connections,
default models and per-project consent as the design assistant, but reads parameter files from the organization's
landing zone repository instead of a canvas, and can only propose new values for parameters that are already set. See
[Landing zone](landing-zone.md#ask-ai) for what is shared and how proposals are checked.

## Data and production limitations

Connecting Claude sends the API key to Anthropic for model discovery. Connecting Copilot
uses the GitHub token with the Copilot SDK. Neither connection sends project data. The design
assistant sends project data only after consent, as described above. Usage is billed to your
Anthropic account or counts toward your Copilot plan.

Profiles, project data, GitHub tokens, and connection metadata use local SQLite and are
intended for local development and single-instance evaluation. Before production, use
shared persistent storage, establish tenant isolation, protect and audit vault access,
verify provider terms and enterprise policies, and validate both flows with real accounts.
