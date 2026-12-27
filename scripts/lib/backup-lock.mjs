// How a backup copy is locked, named and thrown away. No database and no network here: scripts/backup.mjs does those.
//
// TWO KEYS. The daily run holds only the key that LOCKS, so it needs nobody at the keyboard and cannot open what it made. The key that OPENS is
// itself locked with Jake's passphrase, and travels inside every copy: one copy plus the passphrase is all a restore needs.
//
// A copy is:  MAGIC, one line of readable JSON (when, from where, the wrapped keys), then the locked contents. Changing any byte of it, the readable
// line included, makes it refuse to open (AES-256-GCM).
import crypto from 'node:crypto'

const MAGIC = Buffer.from('COACHAPP-COPY-1\n')
const TAG = 16
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 }
export const MIN_PASSPHRASE = 14
export const KEEP_DAYS = 28          // the privacy policy names it
const DAY = 86400000

const lockBytes = (key, plain, aad) => {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  if (aad) c.setAAD(aad)
  return { iv, body: Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]) }
}
const openBytes = (key, iv, body, aad) => {
  if (body.length < TAG) throw new Error('too short')
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG })
  if (aad) d.setAAD(aad)
  d.setAuthTag(body.subarray(-TAG))
  return Buffer.concat([d.update(body.subarray(0, -TAG)), d.final()])
}
const b64 = b => b.toString('base64')
const un64 = s => Buffer.from(s, 'base64')
const fromPassphrase = (passphrase, salt) => crypto.scryptSync(passphrase.normalize('NFC'), salt, 32, SCRYPT)

/** A new pair of keys: `lock` (public) and `unlock`, which only the passphrase opens. */
export function makeKeys (passphrase) {
  if (typeof passphrase !== 'string' || passphrase.trim().length < MIN_PASSPHRASE) throw new Error(`The passphrase needs at least ${MIN_PASSPHRASE} characters.`)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 })
  const salt = crypto.randomBytes(16)
  const { iv, body } = lockBytes(fromPassphrase(passphrase, salt), privateKey.export({ type: 'pkcs8', format: 'der' }))
  return { lock: publicKey.export({ type: 'spki', format: 'pem' }), unlock: { salt: b64(salt), iv: b64(iv), body: b64(body) } }
}

/** The opening key, or an error saying the passphrase is wrong. */
export function openKey (unlock, passphrase) {
  try {
    const der = openBytes(fromPassphrase(passphrase, un64(unlock.salt)), un64(unlock.iv), un64(unlock.body))
    return crypto.createPrivateKey({ key: der, type: 'pkcs8', format: 'der' })
  } catch { throw new Error('That passphrase does not open this copy.') }
}

/** Lock `about` (small, any JSON) and `dump` (the database) into one file's bytes. */
export function lockCopy ({ keys, from, made, about, dump }) {
  const key = crypto.randomBytes(32)
  const wrapped = crypto.publicEncrypt({ key: keys.lock, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key)
  const head = Buffer.concat([MAGIC, Buffer.from(JSON.stringify({ made, from, key: b64(wrapped), unlock: keys.unlock }) + '\n')])
  const note = Buffer.from(JSON.stringify(about))
  const size = Buffer.alloc(4)
  size.writeUInt32BE(note.length)
  const { iv, body } = lockBytes(key, Buffer.concat([size, note, dump]), head)
  return Buffer.concat([head, iv, body])
}

/** The readable line of a copy. Not proved undamaged until openCopy has run. (Undamaged, not genuine: whoever has lock.json can make a copy that opens.) */
export function readHead (file) {
  const end = file.indexOf(10, MAGIC.length)
  if (!file.subarray(0, MAGIC.length).equals(MAGIC) || end < 0) throw new Error('This is not a CoachApp copy, or its start is damaged.')
  try { return { ...JSON.parse(file.subarray(MAGIC.length, end).toString()), end: end + 1 } } catch { throw new Error('This copy is damaged: its first line cannot be read.') }
}

/** Open a copy. A wrong passphrase, a missing piece or one changed byte is an error, never part of the data. */
export function openCopy (file, passphrase) {
  const head = readHead(file)
  const opener = openKey(head.unlock, passphrase)
  let plain
  try {
    const key = crypto.privateDecrypt({ key: opener, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, un64(head.key))
    plain = openBytes(key, file.subarray(head.end, head.end + 12), file.subarray(head.end + 12), file.subarray(0, head.end))
  } catch { throw new Error('This copy is damaged: it is not the file that was saved.') }
  const n = plain.readUInt32BE(0)
  return { made: head.made, from: head.from, about: JSON.parse(plain.subarray(4, 4 + n).toString()), dump: plain.subarray(4 + n) }
}

/** The one-way form of a password that Postgres stores (SCRAM-SHA-256), so the password itself never goes on the clipboard or into the SQL editor. */
export function scrambledPassword (password, salt = crypto.randomBytes(16), rounds = 4096) {
  if (!/^[\x21-\x7e]+$/.test(password)) throw new Error('only plain letters, digits and signs')
  const salted = crypto.pbkdf2Sync(password, salt, rounds, 32, 'sha256')
  const hmac = text => crypto.createHmac('sha256', salted).update(text).digest()
  const stored = crypto.createHash('sha256').update(hmac('Client Key')).digest()
  return `SCRAM-SHA-256$${rounds}:${b64(salt)}$${b64(stored)}:${b64(hmac('Server Key'))}`
}

// ---- names and ages. The name carries the date (UTC), so nothing depends on file times, which a copy or a move changes.
const NAME = /^coachapp-(live|test|local)-(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)(\d\d)Z\.locked$/
export const copyName = (from, when) => `coachapp-${from}-${when.toISOString().slice(0, 19).replace(/:/g, '')}Z.locked`
/** When a copy was made, from its name; null for a file that is not a copy. */
export function madeAt (name) {
  const m = NAME.exec(name ?? '')
  const t = m ? Date.parse(`${m[2]}T${m[3]}:${m[4]}:${m[5]}Z`) : NaN
  return Number.isNaN(t) ? null : t
}
const copiesOf = names => names.filter(n => madeAt(n) !== null).sort((a, b) => madeAt(a) - madeAt(b))
export const newestCopy = names => copiesOf(names).at(-1) ?? null

/**
 * The copies to throw away: more than KEEP_DAYS older than the NEWEST COPY, not older than now. The names carry the database's clock, so a laptop whose own
 * clock is wrong cannot throw good copies away; and while copying fails (the live database is gone, the laptop was shut for a month) nothing goes at all.
 */
export function tooOld (names) {
  const newest = madeAt(newestCopy(names))
  return copiesOf(names).filter(n => newest - madeAt(n) > KEEP_DAYS * DAY)
}

/** Do `job`; if it fails, wait and try again, once for each entry of `waits` (in minutes). The last failure is thrown. */
export async function retrying (job, waits, say, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  for (const minutes of waits) {
    try { return await job() } catch (e) { say(`Did not work: ${e.message} Trying again in ${minutes} minutes.`) }
    await sleep(minutes * 60000)
  }
  return job()
}
