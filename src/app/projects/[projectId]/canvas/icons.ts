import { Boxes, Container, Database, FileCode2, Globe, KeyRound, Layers, Network, Server, ShieldCheck, type LucideIcon } from 'lucide-react'

export function moduleIcon(module: string): LucideIcon {
  if (module.startsWith('avm/ptn/')) return Layers
  if (/network/.test(module)) return Network
  if (/key-vault/.test(module)) return KeyRound
  if (/storage|sql|document-db|db-for|cache|database/.test(module)) return Database
  if (/web|app|api-management|cdn|front-door/.test(module)) return Globe
  if (/container/.test(module)) return Container
  if (/compute|virtual-machine/.test(module)) return Server
  if (/security|managed-identity|authorization/.test(module)) return ShieldCheck
  return Boxes
}

export const CustomCodeIcon = FileCode2

export function friendlyModuleName(module: string): string {
  return module.split('/').slice(2).join(' / ').replace(/-/g, ' ')
}
