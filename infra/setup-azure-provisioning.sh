#!/bin/sh
# Creates the Entra app registration behind "Sign in to Azure and create it" on a pipeline access request,
# and stores its ID and secret in the Key Vault that infra/deploy.sh created.
# Usage: infra/setup-azure-provisioning.sh <site-url> <key-vault-name> [--no-consent]
#   site-url        the address of CloudBlueprint, e.g. https://azureblueprints.net
#   key-vault-name  the vault of the deployment (the vaultName output of infra/main.bicep)
# Needs an Azure CLI session (az login) that can create app registrations and set Key Vault secrets, and, for the
# consent step, a Global Administrator or Privileged Role Administrator. Pass --no-consent to skip it and have a
# tenant administrator approve the app on its first sign-in instead.
# After it runs, restart the web app so it reads the new Key Vault values.
set -eu
SITE="${1:?site url, for example https://azureblueprints.net}"
VAULT="${2:?key vault name}"
CONSENT="${3:-}"
AZ="${AZ:-az}"
NAME="${APP_NAME:-CloudBlueprint Azure provisioning}"
REDIRECT="$(echo "$SITE" | sed 's#/*$##')/api/azure-provisioning/callback"
GRAPH=00000003-0000-0000-c000-000000000000   # Microsoft Graph
ARM=797f4846-ba00-4fd7-ba43-dac1f8f63013     # Azure Service Management

scope_id() { $AZ ad sp show --id "$1" --query "oauth2PermissionScopes[?value=='$2'].id | [0]" -o tsv; }

EXISTING="$($AZ ad app list --display-name "$NAME" --query '[0].appId' -o tsv)"
if [ -n "$EXISTING" ]; then
  APP_ID="$EXISTING"
  echo "Using the existing app registration $APP_ID."
else
  APP_ID="$($AZ ad app create --display-name "$NAME" --sign-in-audience AzureADMultipleOrgs --query appId -o tsv)"
  echo "Created app registration $APP_ID."
fi
# A multi-tenant web app with the one redirect address; replaces any earlier list.
$AZ ad app update --id "$APP_ID" --web-redirect-uris "$REDIRECT" -o none
$AZ ad app permission add --id "$APP_ID" --api "$GRAPH" --api-permissions "$(scope_id "$GRAPH" Application.ReadWrite.All)=Scope" -o none
$AZ ad app permission add --id "$APP_ID" --api "$ARM" --api-permissions "$(scope_id "$ARM" user_impersonation)=Scope" -o none
if [ "$CONSENT" != "--no-consent" ]; then
  $AZ ad app permission admin-consent --id "$APP_ID" -o none || echo "Consent was not granted; a tenant administrator can approve on the first sign-in."
fi

SECRET="$($AZ ad app credential reset --id "$APP_ID" --append --display-name cloudblueprint --years 1 --query password -o tsv)"
$AZ keyvault secret set --vault-name "$VAULT" --name azure-provisioning-client-id --value "$APP_ID" -o none
$AZ keyvault secret set --vault-name "$VAULT" --name azure-provisioning-client-secret --value "$SECRET" -o none
echo "Stored azure-provisioning-client-id and azure-provisioning-client-secret in $VAULT (the secret expires in one year)."
echo "Redirect address: $REDIRECT"
echo "Restart the web app so it picks them up. The app also needs the AZURE_PROVISIONING_* settings, which infra/main.bicep sets."
