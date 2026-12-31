/**
 * The `api` Edge Function: the only way to the household's data. It checks who
 * is calling and hands the operation to server.ts.
 */
import { createRemoteJWKSet, errors, jwtVerify } from 'jose'
import postgres from 'postgres'
import { answer } from './server.ts'

declare const Deno: {
  env: { get(name: string): string | undefined }
  serve(handler: (request: Request) => Promise<Response>): void
}

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2 })

const HEADERS = {
  // Any origin may ask: what answers is the token, and no cookie is involved.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store',
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: HEADERS })
const failure = (status: number, code: string, message: string) =>
  reply(status, { error: { code, message } })

const AUTH = `${Deno.env.get('SUPABASE_URL')}/auth/v1`
const signingKeys = createRemoteJWKSet(new URL(`${AUTH}/.well-known/jwks.json`))

/**
 * Who is calling, from a token whose signature is checked HERE. The gateway's
 * own check is not enough: it lets a request through on the publishable key
 * alone, whatever its Authorization header claims.
 */
async function caller(request: Request): Promise<{ userId: string; sessionId: string } | null> {
  const token = request.headers.get('authorization')?.replace(/^Bearer /i, '')
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, signingKeys, {
      issuer: AUTH,
      audience: 'authenticated',
    })
    if (!payload.sub || typeof payload.session_id !== 'string') return null
    return { userId: payload.sub, sessionId: payload.session_id }
  } catch (error) {
    // Only a bad token means "sign in again"; signing keys that could not be
    // fetched are our trouble, not the caller's.
    const ours = ['ERR_JOSE_GENERIC', 'ERR_JWKS_TIMEOUT', 'ERR_JWKS_INVALID']
    if (error instanceof errors.JOSEError && !ours.includes(error.code)) return null
    throw error
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS })
  if (request.method !== 'POST') return failure(405, 'method_not_allowed', 'Use POST.')
  try {
    const who = await caller(request)
    if (!who) return failure(401, 'token_invalid', 'Token is invalid or expired.')
    const operation = await request.json().catch(() => null)
    const { status, body } = await answer(sql, who, operation)
    return reply(status, body)
  } catch (error) {
    // The detail goes to the function's logs, never to the caller.
    console.error(error)
    return failure(500, 'internal_error', 'Something went wrong. Please try again.')
  }
})
