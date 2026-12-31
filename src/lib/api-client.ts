import axios, { type AxiosResponse } from 'axios'

import { offlineAdapter } from '@/lib/offline/adapter'

/**
 * How every feature reads and changes data: the calls of a REST API, answered
 * by this device's copy of the data and synced with Supabase behind it. See
 * `lib/offline`.
 */
export const apiClient = axios.create({ adapter: offlineAdapter })

/**
 * Every error this API returns shares one envelope, including framework-raised
 * 404s and Pydantic validation failures:
 *
 *     {"error": {"code": "...", "message": "...", "details": {...}}}
 */
type ApiErrorBody = {
  error?: {
    code?: string
    message?: string
    details?: { errors?: Array<{ loc?: string[]; msg?: string }> }
  }
}

/** The API's `error.code` for the failure, when there is one. */
export function getApiErrorCode(error: unknown): string | undefined {
  if (!axios.isAxiosError(error)) {
    return undefined
  }

  return (error.response?.data as ApiErrorBody | undefined)?.error?.code
}

/**
 * Turn an unknown thrown value into a message safe to show a user.
 * The API already writes human-readable messages, so prefer its own.
 */
export function getApiErrorMessage(
  error: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (!axios.isAxiosError(error)) {
    return fallback
  }

  if (!error.response) {
    return 'Unable to reach the server. Check your connection and try again.'
  }

  const body = error.response.data as ApiErrorBody | undefined
  const apiError = body?.error

  if (!apiError) {
    return fallback
  }

  // A validation failure's top-level message is generic ("The request failed
  // validation."); the useful text is in the first field error.
  if (apiError.code === 'validation_error') {
    const first = apiError.details?.errors?.[0]
    if (first?.msg) {
      return first.msg
    }
  }

  return apiError.message ?? fallback
}

/** Narrow helper for endpoints that return a body. */
export async function unwrap<T>(promise: Promise<AxiosResponse<T>>): Promise<T> {
  const response = await promise
  return response.data
}
