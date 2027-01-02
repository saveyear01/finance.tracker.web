-- An allocation (fund) lives in ONE wallet; a wallet can hold many.
--
-- Null means "not chosen yet": an allocation from before this rule whose money
-- sits in several wallets. Its owner picks one in the app, which also records
-- the transfers that bring the rest there. Unallocated never has one — it is
-- whatever a wallet holds with no purpose, so it can sit in any of them.

ALTER TABLE public.funds
    ADD COLUMN wallet_id uuid REFERENCES public.wallets(id),
    ADD CONSTRAINT ck_funds_unallocated_has_no_wallet
        CHECK (NOT (is_unallocated AND wallet_id IS NOT NULL));

CREATE INDEX ix_funds_wallet_id ON public.funds USING btree (wallet_id);

-- Where there is nothing to choose: all of its money is already in one wallet.
UPDATE public.funds f
SET wallet_id = held.wallet_id
FROM (
    SELECT b.fund_id, (array_agg(b.wallet_id))[1] AS wallet_id
    FROM public.wallet_fund_balances b
    WHERE b.balance <> 0
    GROUP BY b.fund_id
    HAVING count(*) = 1
) held
JOIN public.wallets w ON w.id = held.wallet_id AND w.archived_at IS NULL
WHERE held.fund_id = f.id AND NOT f.is_unallocated AND f.archived_at IS NULL;

-- Every device's copy predates the column: have them all pull again.
UPDATE public.households SET version = version + 1;
