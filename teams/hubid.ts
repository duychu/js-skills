/**
 * hubid — verify the hub's signature on an inbound turn.
 *
 * The hub adds meta `hubid` = `v1.<b64url envelope>.<b64url Ed25519 signature>`
 * (hub: src/backend/proxy/hubid.py). We hold only public keys, from
 * `HUBID_PUBLIC_KEYS=<kid>:<base64 raw 32-byte key>[,<kid>:<key>]`. A turn is
 * verified only when the signature, session, turn, time window, nonce and body
 * hash all hold. No key configured: every turn is unverified and nothing else
 * changes. The plugin, never the model, decides: server.ts strips any `hubid*` /
 * `verified*` meta it did not set and sets `verified` only from this check.
 */
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
export const MAX_AGE_S = 120

export type Check =
  | { ok: true; sender_id: string; sender_name: string; hub_user: string }
  | { ok: false; reason: string }

export function parseKeys(raw: string | undefined): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>()
  for (const part of (raw ?? '').split(',')) {
    const [kid, b64] = part.trim().split(':')
    if (!kid || !b64) continue
    const bytes = Buffer.from(b64, 'base64')
    if (bytes.length !== 32) continue // not a raw Ed25519 public key; skip it
    keys.set(kid, createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, bytes]), format: 'der', type: 'spki' }))
  }
  return keys
}

export function makeVerifier(keys: Map<string, KeyObject>, session: string, now: () => number = () => Date.now() / 1000) {
  // nonce -> ts. Only validly signed turns land here, and entries older than the
  // window are dropped, so it stays small.
  const seen = new Map<string, number>()
  return function check(token: unknown, turn_id: string, content: string): Check {
    if (!keys.size) return { ok: false, reason: 'no_key' }
    if (typeof token !== 'string' || !token) return { ok: false, reason: 'missing' }
    const [v, envB64, sigB64, extra] = token.split('.')
    if (v !== 'v1' || !envB64 || !sigB64 || extra !== undefined) return { ok: false, reason: 'format' }
    const envBytes = Buffer.from(envB64, 'base64url')
    let env: Record<string, unknown>
    try { env = JSON.parse(envBytes.toString()) } catch { return { ok: false, reason: 'format' } }
    if (!env || typeof env !== 'object') return { ok: false, reason: 'format' }
    const pub = keys.get(String(env.kid))
    if (!pub) return { ok: false, reason: 'unknown_kid' }
    let good = false
    try { good = verify(null, envBytes, pub, Buffer.from(sigB64, 'base64url')) } catch { /* malformed signature */ }
    if (!good) return { ok: false, reason: 'bad_signature' }
    if (env.session !== session) return { ok: false, reason: 'wrong_session' }
    if (env.turn_id !== turn_id) return { ok: false, reason: 'wrong_turn' }
    const ts = Number(env.ts), t = now()
    if (!Number.isFinite(ts) || Math.abs(t - ts) > MAX_AGE_S) return { ok: false, reason: 'expired' }
    if (env.body_sha !== createHash('sha256').update(content).digest('hex')) return { ok: false, reason: 'body_mismatch' }
    for (const [n, at] of seen) if (t - at > MAX_AGE_S) seen.delete(n)
    const nonce = String(env.nonce ?? '')
    if (!nonce || seen.has(nonce)) return { ok: false, reason: 'replay' }
    seen.set(nonce, ts)
    return { ok: true, sender_id: String(env.sender_id ?? ''), sender_name: String(env.sender_name ?? ''), hub_user: String(env.hub_user ?? '') }
  }
}
