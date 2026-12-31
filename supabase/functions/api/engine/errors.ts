/**
 * What a refused request answers, in the one shape the app reads:
 * `{"error": {"code", "message", "details"?}}`.
 */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: Record<string, unknown>

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }

  toBody() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details && { details: this.details }),
      },
    }
  }
}

export const badRequest = (message: string, code = 'bad_request') =>
  new ApiError(400, code, message)

export const unauthorized = (message = 'Authentication is required.', code = 'unauthorized') =>
  new ApiError(401, code, message)

export const notFound = (message: string, code = 'not_found') => new ApiError(404, code, message)

export const conflict = (
  message: string,
  code = 'conflict',
  details?: Record<string, unknown>,
) => new ApiError(409, code, message, details)

export const unprocessable = (message: string, code = 'unprocessable') =>
  new ApiError(422, code, message)

export type FieldError = { loc: string[]; msg: string; type: string }

export const invalid = (errors: FieldError[]) =>
  new ApiError(422, 'validation_error', 'The request failed validation.', { errors })
