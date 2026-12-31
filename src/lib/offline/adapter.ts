/**
 * What `apiClient` sends its requests to instead of the network. Features keep
 * calling `/wallets/`, `/transactions/…` exactly as they did a REST API; reads
 * are answered from this device and changes go through `Sync`.
 */
import {
  AxiosError,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'

import type { ExportedFile, Method } from '@engine/index'

import { readLogo, refreshSoon, signedInId, withSync } from './device'
import { ServerFailed, SessionEnded, Unreachable } from './sync'

type Answer = { status: number; data: unknown; headers?: Record<string, string> }

const SIGNED_OUT = {
  error: { code: 'not_authenticated', message: 'Authentication is required.' },
}

function queryOf(params: unknown): string {
  if (params instanceof URLSearchParams) return params.toString()
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null) query.append(key, String(item))
    }
  }
  return query.toString()
}

function base64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

const LOGO = /^\/wallets\/([^/]+)\/logo\/$/

async function answer(config: InternalAxiosRequestConfig): Promise<Answer> {
  const method = (config.method ?? 'get').toUpperCase() as Method
  const [path, search = ''] = (config.url ?? '').split('?')
  const query = [search, queryOf(config.params)].filter(Boolean).join('&')

  if (method !== 'GET') {
    let body: unknown = config.data
    if (body instanceof FormData) body = { content: await base64(body.get('file') as File) }
    else if (typeof body === 'string') body = JSON.parse(body)
    const result = await withSync((sync) => sync.change({ method, path, query, body }))
    return { status: result.status, data: result.body }
  }

  const logo = LOGO.exec(path)
  if (logo) {
    const found = await withSync(async (sync) =>
      readLogo(sync, (await signedInId()) ?? '', logo[1]),
    )
    if (!found) return { status: 404, data: null }
    const bytes = Uint8Array.from(atob(found.content), (char) => char.charCodeAt(0))
    return { status: 200, data: new Blob([bytes], { type: found.media_type }) }
  }

  const { status, body } = await withSync((sync) => sync.read({ method, path, query }))
  refreshSoon()
  if (path === '/export/' && status === 200) {
    const file = body as ExportedFile
    return {
      status,
      data: new Blob([file.content as Uint8Array<ArrayBuffer>], { type: file.media_type }),
      headers: { 'content-disposition': `attachment; filename="${file.filename}"` },
    }
  }
  return { status, data: body }
}

export async function offlineAdapter(config: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  let result: Answer
  try {
    result = await answer(config)
  } catch (error) {
    if (error instanceof Unreachable) {
      throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
    }
    if (error instanceof SessionEnded) result = { status: 401, data: error.body ?? SIGNED_OUT }
    else if (error instanceof ServerFailed) result = { status: error.status, data: error.body }
    else throw error
  }
  const response: AxiosResponse = {
    data: result.data,
    status: result.status,
    statusText: '',
    headers: result.headers ?? {},
    config,
  }
  if (result.status < 400) return response
  throw new AxiosError(
    `Request failed with status code ${result.status}`,
    result.status < 500 ? AxiosError.ERR_BAD_REQUEST : AxiosError.ERR_BAD_RESPONSE,
    config,
    null,
    response,
  )
}

/** The same error a refused request gives, for what doesn't go through it. */
export function apiError(status: number, code: string, message: string): AxiosError {
  const config = {} as InternalAxiosRequestConfig
  return new AxiosError(message, AxiosError.ERR_BAD_REQUEST, config, null, {
    data: { error: { code, message } },
    status,
    statusText: '',
    headers: {},
    config,
  })
}

export const networkError = () => new AxiosError('Network Error', AxiosError.ERR_NETWORK)
