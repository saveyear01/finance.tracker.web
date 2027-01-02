/** One wallet's share of a fund — a row of the fund view (`FundHolding`). */
export type FundHolding = {
  wallet_id: string
  wallet_name: string
  /** Decimal string. Never zero: empty holdings are left out by the API.
   * Negative when expenses took it past what it held — borrowed against. */
  balance: string
}

/** Response of `GET /api/funds/` and friends (`FundRead`). */
export type Fund = {
  id: string
  name: string
  /** The one wallet it lives in. Null for Unallocated, which can sit in any, and
   * for one from before the rule (2027-01-02) whose wallet isn't chosen yet. */
  wallet_id: string | null
  wallet_name: string | null
  /** The built-in fund for money with no purpose yet. Not editable. */
  is_unallocated: boolean
  /** Decimal string — the sum of `holdings`. Parse only to format. */
  balance: string
  /** Which wallets hold this fund's money, largest first. Normally just its own;
   * more until a wallet is chosen, or when an old entry was edited or deleted. */
  holdings: FundHolding[]
  /** This fund's share of every income (1–100), or null if not allocated. */
  allocation_percentage: number | null
  /** Whether Home's balance card counts it. A display setting, nothing more. */
  in_total: boolean
  /** ISO-8601 when archived, null while active. */
  archived_at: string | null
  created_at: string
}

/** Input for `POST /api/funds/`. Funds start empty. */
export type CreateFundInput = {
  name: string
  wallet_id: string
}

/** Input for `PUT /api/funds/{id}/wallet/`. */
export type SetFundWalletInput = {
  id: string
  wallet_id: string
}

/** Input for `PUT /api/funds/{id}/`. */
export type UpdateFundInput = {
  id: string
  name: string
}

/** Input for `PUT /api/funds/{id}/in-total/`. */
export type SetFundInTotalInput = {
  id: string
  in_total: boolean
}
