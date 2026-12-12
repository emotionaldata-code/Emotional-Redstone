import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { and, eq, gt, lte } from 'drizzle-orm'
import { sessions, users } from './schema'
import { db } from './store'

export const cookieName = 'redstone_session'
export const lifetime = 7 * 24 * 60 * 60 * 1000
const derive = promisify(scrypt)
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + (await derive(password, salt, 64) as Buffer).toString('hex')
}

export async function verifyPassword(password: string, hash?: string) {
  const [salt, key] = hash?.split(':') ?? ['0'.repeat(32), '0'.repeat(128)]
  const valid = timingSafeEqual(await derive(password, salt, 64) as Buffer, Buffer.from(key, 'hex'))
  return !!hash && valid
}

function tokenHash(cookie?: string | null) {
  const token = cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1)
  return token && /^[a-f0-9]{64}$/.test(token) ? digest(token) : undefined
}

export function account(cookie?: string | null) {
  const hash = tokenHash(cookie)
  if (!hash) return
  return db.select({ id: users.id, username: users.username }).from(sessions)
    .innerJoin(users, eq(users.id, sessions.owner))
    .where(and(eq(sessions.tokenHash, hash), gt(sessions.expires, Date.now()))).get()
}

export function startSession(owner: number) {
  const token = randomBytes(32).toString('hex')
  db.delete(sessions).where(lte(sessions.expires, Date.now())).run()
  db.insert(sessions).values({ owner, tokenHash: digest(token), expires: Date.now() + lifetime }).run()
  return token
}

export function endSession(cookie?: string) {
  const hash = tokenHash(cookie)
  if (hash) db.delete(sessions).where(eq(sessions.tokenHash, hash)).run()
}

export function sameOrigin(origin?: string | null, host?: string | null) {
  if (!origin) return true
  return URL.canParse(origin) && new URL(origin).host === host
}
