targetScope = 'resourceGroup'

@description('Short name used to build resource names.')
@minLength(3)
@maxLength(16)
param name string = 'cloudblueprint'

param location string = resourceGroup().location

@description('App Service plan SKU. B1 keeps a single instance with persistent storage.')
param skuName string = 'B1'

@description('Public URL users reach the site on. Leave empty to use the default azurewebsites.net host name.')
param publicUrl string = ''

@description('Object ID of the person deploying, granted Key Vault Secrets Officer so they can store secrets.')
param deployerObjectId string = ''

var suffix = uniqueString(resourceGroup().id)
var appName = '${name}-${suffix}'
var vaultName = take('kv-${name}-${suffix}', 24)

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-${name}'
  location: location
  properties: { sku: { name: 'PerGB2018' }, retentionInDays: 30 }
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-${name}'
  location: location
  kind: 'web'
  properties: { Application_Type: 'web', WorkspaceResourceId: logs.id }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: vaultName
  location: location
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
  }
}

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'asp-${name}'
  location: location
  kind: 'linux'
  sku: { name: skuName }
  properties: { reserved: true }
}

var siteUrl = empty(publicUrl) ? 'https://${appName}.azurewebsites.net' : publicUrl
var secretReference = '@Microsoft.KeyVault(VaultName=${vaultName};SecretName='

resource site 'Microsoft.Web/sites@2023-12-01' = {
  name: appName
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      linuxFxVersion: 'NODE|22-lts'
      appCommandLine: 'sh startup.sh'
      alwaysOn: true
      ftpsState: 'Disabled'
      minTlsVersion: '1.2'
      http20Enabled: true
      healthCheckPath: '/api/health'
      appSettings: [
        { name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' }
        { name: 'WEBSITES_PORT', value: '8080' }
        { name: 'NODE_ENV', value: 'production' }
        { name: 'NEXT_TELEMETRY_DISABLED', value: '1' }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: insights.properties.ConnectionString }
        { name: 'PROFILE_DB_PATH', value: '/home/data/cloudblueprint.sqlite' }
        { name: 'BICEP_PATH', value: '/home/tools/bicep' }
        { name: 'NEXTAUTH_URL', value: siteUrl }
        { name: 'AZURE_KEY_VAULT_URL', value: vault.properties.vaultUri }
        { name: 'AZURE_PLATFORM_IDENTITY_NAME', value: appName }
        { name: 'NEXTAUTH_SECRET', value: '${secretReference}nextauth-secret)' }
        { name: 'ENTRA_EXTERNAL_TENANT_SUBDOMAIN', value: '${secretReference}entra-tenant-subdomain)' }
        { name: 'ENTRA_EXTERNAL_TENANT_ID', value: '${secretReference}entra-tenant-id)' }
        { name: 'ENTRA_EXTERNAL_CLIENT_ID', value: '${secretReference}entra-client-id)' }
        { name: 'ENTRA_EXTERNAL_CLIENT_SECRET', value: '${secretReference}entra-client-secret)' }
        { name: 'GITHUB_APP_SLUG', value: '${secretReference}github-app-slug)' }
        { name: 'GITHUB_APP_CLIENT_ID', value: '${secretReference}github-app-client-id)' }
        { name: 'GITHUB_APP_CLIENT_SECRET', value: '${secretReference}github-app-client-secret)' }
        { name: 'GITHUB_TOKEN_ENCRYPTION_SECRET', value: '${secretReference}github-token-encryption-secret)' }
        { name: 'GITHUB_APP_ID', value: '${secretReference}github-app-id)' }
        { name: 'GITHUB_APP_PRIVATE_KEY', value: '${secretReference}github-app-private-key)' }
        // The app owners sign in with to create a pipeline's Azure identity. Without these secrets that option is hidden and owners use the manual steps.
        { name: 'AZURE_PROVISIONING_CLIENT_ID', value: '${secretReference}azure-provisioning-client-id)' }
        { name: 'AZURE_PROVISIONING_CLIENT_SECRET', value: '${secretReference}azure-provisioning-client-secret)' }
      ]
    }
  }
}

resource diagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'to-log-analytics'
  scope: site
  properties: {
    workspaceId: logs.id
    logs: [
      { category: 'AppServiceHTTPLogs', enabled: true }
      { category: 'AppServiceConsoleLogs', enabled: true }
    ]
  }
}

var secretsOfficer = 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'

resource siteVaultAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(vault.id, site.id, secretsOfficer)
  scope: vault
  properties: {
    principalId: site.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', secretsOfficer)
  }
}

resource deployerVaultAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(deployerObjectId)) {
  name: guid(vault.id, deployerObjectId, secretsOfficer)
  scope: vault
  properties: {
    principalId: deployerObjectId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', secretsOfficer)
  }
}

output siteName string = site.name
output siteUrl string = siteUrl
output vaultName string = vault.name
output vaultUri string = vault.properties.vaultUri
output principalId string = site.identity.principalId
