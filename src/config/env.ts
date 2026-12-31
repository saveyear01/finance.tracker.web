/**
 * Runtime configuration, read once from Vite's env so the rest of the app
 * never touches `import.meta.env` directly.
 */
export const env = {
  /** The Supabase project: sign-in, and the `api` Edge Function. */
  SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL as string,
  /** The publishable key. Public by design — it opens no data on its own. */
  SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
  APP_NAME: import.meta.env.VITE_APP_NAME ?? 'Finance Tracker',
  /**
   * ISO 4217 code every amount is displayed in. One currency for the whole
   * app: fund totals add up balances across wallets, which only means
   * something if they are all in the same unit.
   */
  CURRENCY: import.meta.env.VITE_CURRENCY ?? 'PHP',
} as const
