/**
 * A stand-in for the Supabase project, for trying the app without touching the
 * real one: the sign-in endpoints the app uses, and the `api` function's own
 * code, on a local Postgres (stub.sql + the migrations).
 *
 *   LOCAL_DATABASE_URL=postgres://postgres@localhost/<db> npx tsx supabase/tests/local.ts
 *   VITE_SUPABASE_URL=http://localhost:8301 VITE_SUPABASE_PUBLISHABLE_KEY=local npm run dev
 */
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import { decodeJwt, exportJWK, generateKeyPair, importJWK, type JWK, jwtVerify, SignJWT } from 'jose'
import postgres from 'postgres'
import { answer, type Operation } from '../functions/api/server.ts'

const url = process.env.LOCAL_DATABASE_URL!
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('Only a local database is allowed.')
}
const PORT = Number(process.env.PORT ?? 8301)
const AUTH = `http://localhost:${PORT}/auth/v1`
const sql = postgres(url, { prepare: false, onnotice: () => undefined })

// Kept in the database, so a restart doesn't sign anyone out.
await sql`create table if not exists auth.local_key (public jsonb, private jsonb)`
let [key] = await sql<{ public: JWK; private: JWK }[]>`select * from auth.local_key`
if (!key) {
  const pair = await generateKeyPair('ES256', { extractable: true })
  key = { public: await exportJWK(pair.publicKey), private: await exportJWK(pair.privateKey) }
  await sql`insert into auth.local_key values (${sql.json(key.public as never)}, ${sql.json(key.private as never)})`
}
const publicKey = await importJWK(key.public, 'ES256')
const privateKey = await importJWK(key.private, 'ES256')

type Reply = [status: number, body?: unknown]
type Account = { id: string; email: string; password: string }

const userOf = ({ id, email }: Account) => ({
  id,
  email,
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: { provider: 'email' },
  user_metadata: {},
  created_at: '2026-01-01T00:00:00Z',
})

async function session(account: Account, sessionId: string) {
  const expires_in = 3600
  const access_token = await new SignJWT({ session_id: sessionId, email: account.email })
    .setProtectedHeader({ alg: 'ES256', kid: 'local' })
    .setSubject(account.id)
    .setIssuer(AUTH)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime(`${expires_in}s`)
    .sign(privateKey)
  return {
    access_token,
    // Good enough here: the session's own id, for as long as it lasts.
    refresh_token: sessionId,
    token_type: 'bearer',
    expires_in,
    expires_at: Math.floor(Date.now() / 1000) + expires_in,
    user: userOf(account),
  }
}

const refused = (status: number, code: string, msg: string): Reply => [
  status,
  { code: status, error_code: code, msg },
]

async function auth(path: string, body: Record<string, string>, token: string): Promise<Reply> {
  if (path === '/token?grant_type=password') {
    const [account] = await sql<Account[]>`
      select * from auth.users where lower(email) = lower(${body.email})`
    if (!account || account.password !== body.password) {
      return refused(400, 'invalid_credentials', 'Invalid login credentials')
    }
    const id = randomUUID()
    await sql`insert into auth.sessions (id, user_id) values (${id}, ${account.id})`
    return [200, await session(account, id)]
  }
  if (path === '/token?grant_type=refresh_token') {
    const [account] = await sql<Account[]>`
      select u.* from auth.users u join auth.sessions s on s.user_id = u.id where s.id::text = ${body.refresh_token}`
    if (!account) return refused(400, 'refresh_token_not_found', 'Invalid Refresh Token')
    return [200, await session(account, body.refresh_token)]
  }

  await jwtVerify(token, publicKey, { issuer: AUTH })
  const { sub, session_id } = decodeJwt<{ session_id: string }>(token)
  if (path.startsWith('/logout')) {
    const scope = new URLSearchParams(path.split('?')[1]).get('scope')
    if (scope === 'others') {
      await sql`delete from auth.sessions where user_id = ${sub!} and id <> ${session_id}`
    } else await sql`delete from auth.sessions where id = ${session_id}`
    return [204]
  }
  const [account] = await sql<Account[]>`select * from auth.users where id = ${sub!}`
  if (body.password) {
    if (body.password === account.password) {
      return refused(422, 'same_password', 'New password should be different.')
    }
    await sql`update auth.users set password = ${body.password} where id = ${sub!}`
  }
  return [200, userOf(account)]
}

async function api(body: unknown, token: string): Promise<Reply> {
  try {
    const { payload } = await jwtVerify(token, publicKey, { issuer: AUTH })
    const who = { userId: payload.sub!, sessionId: payload.session_id as string }
    const { status, body: answered } = await answer(sql, who, body as Operation)
    return [status, answered]
  } catch (error) {
    if (!(error as { code?: string }).code?.startsWith('ERR_J')) throw error
    return [401, { error: { code: 'token_invalid', message: 'Token is invalid or expired.' } }]
  }
}

async function read(request: IncomingMessage) {
  const parts: Buffer[] = []
  for await (const part of request) parts.push(part as Buffer)
  return parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {}
}

createServer(async (request, response) => {
  let reply: Reply = [404, {}]
  const path = request.url!
  const token = request.headers.authorization?.replace(/^Bearer /, '') ?? ''
  try {
    if (request.method === 'OPTIONS') reply = [204]
    else if (path === '/auth/v1/.well-known/jwks.json') {
      reply = [200, { keys: [{ ...key.public, alg: 'ES256', kid: 'local' }] }]
    } else if (path.startsWith('/auth/v1')) {
      reply = await auth(path.slice('/auth/v1'.length), await read(request), token)
    } else if (path === '/functions/v1/api') reply = await api(await read(request), token)
  } catch (error) {
    console.error(error)
    reply = [500, { error: { code: 'internal_error', message: 'Something went wrong.' } }]
  }
  response.writeHead(reply[0], {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': request.headers['access-control-request-headers'] ?? '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Content-Type': 'application/json',
  })
  response.end(reply[1] === undefined ? undefined : JSON.stringify(reply[1]))
}).listen(PORT, () => console.log(`Local stand-in for Supabase on http://localhost:${PORT}`))
