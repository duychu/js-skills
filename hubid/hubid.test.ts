import { test, expect } from 'bun:test'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { makeVerifier, parseKeys } from './hubid'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
const keys = parseKeys(`k1:${raw.toString('base64')}`)
const NOW = 1_000_000

function token(over: Record<string, unknown> = {}, body = 'hello', signer = privateKey) {
  const env = Buffer.from(JSON.stringify({
    v: 1, kid: 'k1', hub_user: '7', sender_id: 'u1', sender_name: 'Cuong', session: 'dev', turn_id: 't1', ts: NOW,
    nonce: Math.random().toString(16), body_sha: createHash('sha256').update(body).digest('hex'), ...over,
  }))
  return `v1.${env.toString('base64url')}.${sign(null, env, signer).toString('base64url')}`
}
const ver = () => makeVerifier(keys, 'dev', () => NOW)

test('valid', () => expect(ver()(token(), 't1', 'hello')).toEqual({ ok: true, sender_id: 'u1', sender_name: 'Cuong', hub_user: '7' }))
test('missing', () => expect(ver()(undefined, 't1', 'hello')).toEqual({ ok: false, reason: 'missing' }))
test('not a string', () => expect(ver()({ x: 1 }, 't1', 'hello')).toEqual({ ok: false, reason: 'missing' }))
test('no key configured', () => expect(makeVerifier(new Map(), 'dev')(token(), 't1', 'hello')).toEqual({ ok: false, reason: 'no_key' }))
test('a key of the wrong length is skipped', () => expect(parseKeys('k1:AAAA,k2:' + raw.toString('base64')).size).toBe(1))
test('tampered body', () => expect(ver()(token(), 't1', 'hello!')).toEqual({ ok: false, reason: 'body_mismatch' }))
test('other key', () => expect(ver()(token({}, 'hello', generateKeyPairSync('ed25519').privateKey), 't1', 'hello')).toEqual({ ok: false, reason: 'bad_signature' }))
test('garbage signature', () => expect(ver()(token().replace(/\.[^.]+$/, '.AA'), 't1', 'hello')).toEqual({ ok: false, reason: 'bad_signature' }))
test('extra part', () => expect(ver()(token() + '.x', 't1', 'hello')).toEqual({ ok: false, reason: 'format' }))
test('unknown kid', () => expect(ver()(token({ kid: 'zz' }), 't1', 'hello')).toEqual({ ok: false, reason: 'unknown_kid' }))
test('wrong session', () => expect(ver()(token({ session: 'other' }), 't1', 'hello')).toEqual({ ok: false, reason: 'wrong_session' }))
test('wrong turn', () => expect(ver()(token(), 't2', 'hello')).toEqual({ ok: false, reason: 'wrong_turn' }))
test('expired', () => expect(ver()(token({ ts: NOW - 500 }), 't1', 'hello')).toEqual({ ok: false, reason: 'expired' }))
test('no ts', () => expect(ver()(token({ ts: undefined }), 't1', 'hello')).toEqual({ ok: false, reason: 'expired' }))
test('replay', () => { const v = ver(), t = token(); expect(v(t, 't1', 'hello').ok).toBe(true); expect(v(t, 't1', 'hello')).toEqual({ ok: false, reason: 'replay' }) })
