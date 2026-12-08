import type { OidcRequest } from './store'
import { roleDefinitionIds } from './templates'

// What the owner needs to create, by hand, the identity a request asks for. The same values are what the Azure sign-in creates.
export const githubIssuer = 'https://token.actions.githubusercontent.com'
export const federatedAudience = 'api://AzureADTokenExchange'

const slug = (text: string, max: number) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '')

// The identity GitHub presents: this repository, running on this branch. Azure matches it exactly.
export const githubSubject = (owner: string, repo: string, branch: string) => `repo:${owner}/${repo}:ref:refs/heads/${branch}`

// One app per request, so a repository can have several (for example one per subscription).
export const appNameFor = (organization: string, repo: string, purpose: string) => `cloudblueprint-${slug(organization, 30) || 'org'}-${slug(repo, 40) || 'repo'}-${slug(purpose, 24) || 'access'}`.slice(0, 120)

export const credentialNameFor = (owner: string, repo: string, branch: string) => `github-${slug(`${owner}-${repo}-${branch}`, 100)}`

export const scopeOf = (request: Pick<OidcRequest, 'subscriptionId' | 'scopeKind' | 'resourceGroup'>) =>
  request.scopeKind === 'resourceGroup' ? `/subscriptions/${request.subscriptionId}/resourceGroups/${request.resourceGroup}` : `/subscriptions/${request.subscriptionId}`

export const roleDefinitionPath = (request: Pick<OidcRequest, 'subscriptionId' | 'role'>) => `/subscriptions/${request.subscriptionId}/providers/Microsoft.Authorization/roleDefinitions/${roleDefinitionIds[request.role]}`

export interface RunbookStep { title: string; detail?: string; commands?: string[] }

export function runbook(request: OidcRequest): { steps: RunbookStep[]; script: string; credential: { name: string; issuer: string; subject: string; audiences: string[] } } {
  const credential = { name: credentialNameFor(request.githubOwner, request.githubRepo, request.branch), issuer: githubIssuer, subject: request.subject, audiences: [federatedAudience] }
  const scope = scopeOf(request)
  const commands = {
    app: [`APP_ID=$(az ad app create --display-name "${request.appName}" --query appId -o tsv)`, 'az ad sp create --id "$APP_ID"'],
    credential: [`az ad app federated-credential create --id "$APP_ID" --parameters '${JSON.stringify(credential)}'`],
    role: ['SP_ID=$(az ad sp show --id "$APP_ID" --query id -o tsv)', `az role assignment create --assignee-object-id "$SP_ID" --assignee-principal-type ServicePrincipal --role "${request.role}" --scope "${scope}"`],
    show: ['echo "Application (client) ID: $APP_ID"', 'echo "Directory (tenant) ID: $(az account show --query tenantId -o tsv)"'],
  }
  const steps: RunbookStep[] = [
    { title: 'Sign in to the right tenant and subscription', detail: `Use an account that can create app registrations and assign roles at ${scope}.`, commands: [`az login --tenant ${request.tenantId}`, `az account set --subscription ${request.subscriptionId}`] },
    { title: 'Create the app registration and its service principal', detail: `Name: ${request.appName}.`, commands: commands.app },
    { title: 'Trust this repository and branch', detail: `GitHub must present exactly this subject: ${request.subject}. Repositories created or transferred on or after 2026-07-15 may use a longer subject that includes numeric owner and repository IDs; if the first sign-in fails, Azure shows the subject it received, and that is the one to trust.`, commands: commands.credential },
    { title: `Give it the ${request.role} role`, detail: `At ${scope}.`, commands: commands.role },
    { title: 'Send the details back', detail: 'Paste the application (client) ID, directory (tenant) ID and subscription ID into the approval.', commands: commands.show },
  ]
  return { steps, script: ['set -euo pipefail', ...steps.flatMap(step => [`# ${step.title}`, ...(step.commands ?? [])])].join('\n'), credential }
}
