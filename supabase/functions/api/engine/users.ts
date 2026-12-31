/** The signed-in person's own profile. Passwords live in Supabase Auth. */
import type { Context } from './context.ts'
import type { UserRow } from './tables.ts'
import { ifSent, object, oneOf, parse, text } from './validate.ts'

/** "ada mae" → "Ada Mae", the way Python's str.title() has it. */
const title = (value: string) =>
  value.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, before, letter) => {
    return before + letter.toUpperCase()
  })

export function readUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    first_name: user.first_name,
    last_name: user.last_name,
    is_active: user.is_active,
    last_login: user.last_login,
    theme: user.theme,
    name: [user.first_name, user.last_name].filter(Boolean).map(title).join(' '),
  }
}

const personName = text({ min: 1, max: 50 })
const profileUpdate = object(
  {
    first_name: ifSent(personName),
    last_name: ifSent(personName),
    theme: ifSent(oneOf('light', 'dark')),
  },
  undefined,
  { strict: true },
)

/** Only the fields sent change. */
export function updateProfile(ctx: Context, body: unknown) {
  const sent = Object.fromEntries(
    Object.entries(parse(profileUpdate, body, 'body')).filter(([, value]) => value !== undefined),
  )
  return readUser(
    Object.keys(sent).length ? ctx.db.update('users', ctx.user, sent) : ctx.user,
  )
}

export function signedIn(ctx: Context) {
  return readUser(ctx.db.update('users', ctx.user, { last_login: ctx.now }))
}
