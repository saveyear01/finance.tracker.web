-- Savings: something you're saving for, as a set of amounts to put in one at a
-- time. A TRACKER only: nothing here touches the ledger, a wallet or an
-- allocation, and kept_in is free text, not a link to a wallet.
--
-- The first rows that can be private: visibility 'me' means only
-- created_by_user_id ever gets them (server.ts leaves them out of everyone
-- else's copy).

CREATE TABLE public.savings (
    id uuid PRIMARY KEY,
    household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
    created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
    purpose character varying(100) NOT NULL,
    description character varying(500),
    target numeric(18,2) NOT NULL,
    use_on date NOT NULL,
    kept_in character varying(100),
    visibility character varying(20) NOT NULL,
    smallest numeric(18,2) NOT NULL,
    spread character varying(20) NOT NULL,
    started_on date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_savings_target CHECK (target > 0),
    CONSTRAINT ck_savings_smallest CHECK (smallest > 0),
    CONSTRAINT ck_savings_visibility CHECK (visibility IN ('everyone', 'me')),
    CONSTRAINT ck_savings_spread CHECK (spread IN ('equal', 'climb', 'small'))
);

-- One amount to put in. In once it has a put_in_id, which every amount put in
-- together shares; the three are set and cleared together.
CREATE TABLE public.saving_amounts (
    id uuid PRIMARY KEY,
    saving_id uuid NOT NULL REFERENCES public.savings(id) ON DELETE CASCADE,
    amount numeric(18,2) NOT NULL,
    put_in_id uuid,
    put_in_on date,
    put_in_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_saving_amounts_amount CHECK (amount > 0),
    CONSTRAINT ck_saving_amounts_put_in CHECK ((put_in_id IS NULL) = (put_in_on IS NULL))
);

CREATE INDEX ix_savings_household_id ON public.savings (household_id);
CREATE INDEX ix_savings_created_by_user_id ON public.savings (created_by_user_id);
CREATE INDEX ix_saving_amounts_saving_id ON public.saving_amounts (saving_id);
CREATE INDEX ix_saving_amounts_put_in_by_user_id ON public.saving_amounts (put_in_by_user_id);

-- Like every table: reached only through the `api` function.
ALTER TABLE public.savings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saving_amounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.savings, public.saving_amounts FROM anon, authenticated;
