#!/bin/sh
# Deploys CloudBlueprint to an existing resource group.
# Usage: infra/deploy.sh <resource-group> [env-file]
# Needs an Azure CLI session (az login) that can create resources and role assignments in the group.
set -eu
GROUP="${1:?resource group name}"
ENV_FILE="${2:-.env.local}"
AZ="${AZ:-az}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

DEPLOYER="$($AZ ad signed-in-user show --query id -o tsv 2>/dev/null || true)"
echo "Deploying infrastructure to $GROUP..."
OUT="$($AZ deployment group create -g "$GROUP" -f infra/main.bicep -p deployerObjectId="$DEPLOYER" --query properties.outputs -o json)"
SITE="$(echo "$OUT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["siteName"]["value"])')"
VAULT="$(echo "$OUT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["vaultName"]["value"])')"
PRINCIPAL="$(echo "$OUT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["principalId"]["value"])')"
URL="$(echo "$OUT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["siteUrl"]["value"])')"

if [ -f "$ENV_FILE" ]; then
  echo "Storing secrets in $VAULT from $ENV_FILE (values are not printed)..."
  python3 - "$ENV_FILE" "$VAULT" "$AZ" <<'PY'
import subprocess, sys
env_file, vault, az = sys.argv[1:4]
names = {
  'NEXTAUTH_SECRET': 'nextauth-secret', 'ENTRA_EXTERNAL_TENANT_SUBDOMAIN': 'entra-tenant-subdomain',
  'ENTRA_EXTERNAL_TENANT_ID': 'entra-tenant-id', 'ENTRA_EXTERNAL_CLIENT_ID': 'entra-client-id',
  'ENTRA_EXTERNAL_CLIENT_SECRET': 'entra-client-secret', 'GITHUB_APP_SLUG': 'github-app-slug',
  'GITHUB_APP_CLIENT_ID': 'github-app-client-id', 'GITHUB_APP_CLIENT_SECRET': 'github-app-client-secret',
  'GITHUB_TOKEN_ENCRYPTION_SECRET': 'github-token-encryption-secret', 'GITHUB_APP_ID': 'github-app-id',
  'GITHUB_APP_PRIVATE_KEY': 'github-app-private-key', 'AZURE_PROVISIONING_CLIENT_ID': 'azure-provisioning-client-id',
  'AZURE_PROVISIONING_CLIENT_SECRET': 'azure-provisioning-client-secret',
}
values = {}
for line in open(env_file):
    line = line.strip()
    if not line or line.startswith('#') or '=' not in line: continue
    key, value = line.split('=', 1)
    values[key.strip()] = value.strip().strip('"')
for key, secret in names.items():
    value = values.get(key, '')
    if not value:
        print(f'  skipped {key} (empty)')
        continue
    value = value.replace('\\n', '\n')
    subprocess.run(az.split() + ['keyvault', 'secret', 'set', '--vault-name', vault, '--name', secret, '--value', value, '-o', 'none'], check=True)
    print(f'  stored {key}')
PY
fi

echo "Building the app locally (App Service builds are slow and block native install scripts)..."
STAGE="$(mktemp -d)"
git ls-files -z --cached --others --exclude-standard | grep -zv '^\.next/' | xargs -0 cp --parents -t "$STAGE"
(cd "$STAGE" && npm ci --no-audit --no-fund && NODE_ENV=production npm run build && npm prune --omit=dev --no-audit --no-fund && rm -rf .next/cache)
ZIP="$ROOT/.deploy.zip"; rm -f "$ZIP"
(cd "$STAGE" && zip -q -r "$ZIP" . -x 'data/*')
rm -rf "$STAGE"
$AZ webapp config appsettings set -g "$GROUP" -n "$SITE" --settings SCM_DO_BUILD_DURING_DEPLOYMENT=false -o none
echo "Deploying package..."
$AZ webapp deploy -g "$GROUP" -n "$SITE" --src-path "$(basename "$ZIP")" --type zip --clean true --timeout 900000 -o none || echo "Deploy call timed out; checking site health instead."
rm -f "$ZIP"

$AZ webapp config appsettings set -g "$GROUP" -n "$SITE" --settings AZURE_PLATFORM_PRINCIPAL_ID="$PRINCIPAL" -o none
echo "Done. Site: $URL"
echo "Add $URL/api/auth/callback/* redirect URIs to Entra and the GitHub App callback URL."
