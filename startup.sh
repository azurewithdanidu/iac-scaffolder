#!/bin/sh
# Installs a pinned Bicep CLI once onto persistent storage, then starts the app.
BICEP_VERSION="v0.49.2"
mkdir -p /home/tools /home/data
if [ ! -x /home/tools/bicep ] || ! /home/tools/bicep --version 2>/dev/null | grep -q "${BICEP_VERSION#v}"; then
  curl -fsSL "https://github.com/Azure/bicep/releases/download/${BICEP_VERSION}/bicep-linux-x64" -o /home/tools/bicep.tmp \
    && chmod +x /home/tools/bicep.tmp && mv /home/tools/bicep.tmp /home/tools/bicep \
    || echo "Bicep CLI install failed; Check Bicep will be unavailable."
fi
export AZURE_PLATFORM_PRINCIPAL_ID="${AZURE_PLATFORM_PRINCIPAL_ID:-}"
exec node server.js
