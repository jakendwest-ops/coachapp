// Shared by wrap-auth-calls.verify.mjs and schema-blueprint.verify.mjs (WRAP_AUTH=1): helpers to put the local blueprint back into its state BEFORE
// scripts/wrap-auth-calls-2026-12-21.sql ran, whether the blueprint was captured before or after that script went live.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const wrapScriptPath = path.join(here, '..', 'wrap-auth-calls-2026-12-21.sql')
export const loadWrapScript = () => fs.readFileSync(wrapScriptPath, 'utf8').replace(/\r\n/g, '\n')

// [{ name, table: 'schema.table' }] for every ALTER POLICY the (unmutated) script holds, outside its commented rollback block.
export function policyList(script) {
  return [...script.matchAll(/^alter policy "((?:[^"]|"")+)" on (\S+)\s*$/gm)].map(m => ({ name: m[1].replaceAll('""', '"'), table: m[2] }))
}

// In the blueprint text, turn `( SELECT auth.uid() AS uid)` back into `auth.uid()` inside exactly the listed CREATE POLICY statements.
export function unwrapFixture(sql, list) {
  let out = sql
  for (const p of list) {
    const head = `CREATE POLICY "${p.name.replaceAll('"', '""')}" ON ${p.table} `
    const at = out.indexOf(head)
    if (at < 0 || out.indexOf(head, at + 1) >= 0) throw new Error(`policy not found exactly once in the blueprint: ${p.table} ${p.name}`)
    const end = out.indexOf(';\n', at)
    const stmt = out.slice(at, end).replaceAll('( SELECT auth.uid() AS uid)', 'auth.uid()').replaceAll('( SELECT auth.email() AS email)', 'auth.email()')
    out = out.slice(0, at) + stmt + out.slice(end)
  }
  return out
}

// scripts/revoke-table-privileges-2026-12-21.sql, for revoke-table-privileges.verify.mjs and schema-blueprint.verify.mjs (REVOKE_PRIV=1).
export const revokeScriptPath = path.join(here, '..', 'revoke-table-privileges-2026-12-21.sql')
export const loadRevokeScript = () => fs.readFileSync(revokeScriptPath, 'utf8').replace(/\r\n/g, '\n')
