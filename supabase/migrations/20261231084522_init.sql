-- The finance tracker's tables, as the FastAPI version's migrations left them
-- (alembic d7a4e2c9b815), plus what running on Supabase needs:
--
--   * public.users is the profile of an auth.users account. Passwords live in
--     Supabase Auth, so there is no password_hash here.
--   * households.version goes up with every change, so a device can ask "has
--     anything changed since the copy I hold?".
--   * applied_commands remembers which changes were already applied, so one
--     re-sent after a lost connection is never applied twice.
--
-- NOTHING here is reachable through the Data API: row level security is on with
-- no policies, and anon/authenticated hold no grants. The `api` Edge Function
-- is the only way in, because every balance change has to go through the
-- ledger's rules (supabase/functions/api/engine).

CREATE TABLE public.allocation_rules (
    fund_id uuid NOT NULL,
    percentage integer NOT NULL,
    "position" integer NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    household_id uuid NOT NULL,
    CONSTRAINT ck_allocation_rules_percentage CHECK (((percentage >= 1) AND (percentage <= 100)))
);

CREATE TABLE public.debt_charges (
    debt_id uuid NOT NULL,
    amount numeric(18,2) NOT NULL,
    charged_on date NOT NULL,
    note character varying(500),
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_debt_charges_amount_positive CHECK ((amount > (0)::numeric))
);

CREATE TABLE public.debt_payments (
    debt_id uuid NOT NULL,
    group_id uuid NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.debt_rates (
    debt_id uuid NOT NULL,
    monthly_rate numeric(6,3) NOT NULL,
    effective_from date NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_debt_rates_monthly_rate_range CHECK (((monthly_rate >= (0)::numeric) AND (monthly_rate <= (100)::numeric)))
);

CREATE TABLE public.debts (
    household_id uuid NOT NULL,
    created_by_user_id uuid,
    name character varying(100) NOT NULL,
    lender character varying(100),
    principal numeric(18,2) NOT NULL,
    minimum_payment numeric(18,2),
    opened_on date NOT NULL,
    rate_kind character varying(10) NOT NULL,
    note character varying(500),
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    tenure_months integer,
    "position" integer NOT NULL,
    CONSTRAINT ck_debts_minimum_payment_positive CHECK (((minimum_payment IS NULL) OR (minimum_payment > (0)::numeric))),
    CONSTRAINT ck_debts_principal_positive CHECK ((principal > (0)::numeric)),
    CONSTRAINT ck_debts_rate_kind CHECK (((rate_kind)::text = ANY ((ARRAY['fixed'::character varying, 'variable'::character varying])::text[]))),
    CONSTRAINT ck_debts_tenure_months_positive CHECK (((tenure_months IS NULL) OR (tenure_months > 0)))
);

CREATE TABLE public.funds (
    name character varying(100) NOT NULL,
    is_unallocated boolean DEFAULT false NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    household_id uuid NOT NULL,
    in_total boolean DEFAULT true NOT NULL
);

CREATE TABLE public.households (
    id uuid NOT NULL,
    name character varying(100) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.reminder_dones (
    id uuid NOT NULL,
    reminder_id uuid NOT NULL,
    due_date date NOT NULL,
    done_by_user_id uuid,
    done_at timestamp with time zone DEFAULT now() NOT NULL,
    group_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.reminder_snoozes (
    id uuid NOT NULL,
    reminder_id uuid NOT NULL,
    due_date date NOT NULL,
    until date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.reminders (
    id uuid NOT NULL,
    household_id uuid NOT NULL,
    created_by_user_id uuid,
    title character varying(100) NOT NULL,
    due_date date NOT NULL,
    due_time time without time zone,
    recurrence character varying(10) NOT NULL,
    amount numeric(18,2),
    notify character varying(10) NOT NULL,
    note character varying(500),
    action_kind character varying(15),
    wallet_id uuid,
    to_wallet_id uuid,
    fund_id uuid,
    to_fund_id uuid,
    debt_id uuid,
    auto_allocate boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_reminders_action_kind CHECK (((action_kind IS NULL) OR ((action_kind)::text = ANY ((ARRAY['expense'::character varying, 'income'::character varying, 'reallocation'::character varying, 'transfer'::character varying, 'debt_payment'::character varying])::text[])))),
    CONSTRAINT ck_reminders_amount_positive CHECK (((amount IS NULL) OR (amount > (0)::numeric))),
    CONSTRAINT ck_reminders_notify CHECK (((notify)::text = ANY ((ARRAY['none'::character varying, 'on_day'::character varying, 'day_before'::character varying])::text[]))),
    CONSTRAINT ck_reminders_recurrence CHECK (((recurrence)::text = ANY ((ARRAY['none'::character varying, 'weekly'::character varying, 'monthly'::character varying, 'yearly'::character varying])::text[])))
);

CREATE TABLE public.transactions (
    wallet_id uuid NOT NULL,
    fund_id uuid,
    type character varying(30) NOT NULL,
    amount numeric(18,2) NOT NULL,
    date date DEFAULT CURRENT_DATE NOT NULL,
    note character varying(500),
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    group_id uuid NOT NULL,
    reverses_group_id uuid,
    created_by_user_id uuid,
    CONSTRAINT ck_transactions_amount_nonzero CHECK ((amount <> (0)::numeric)),
    CONSTRAINT ck_transactions_fund_required CHECK (((fund_id IS NOT NULL) OR ((type)::text = 'transfer'::text))),
    CONSTRAINT ck_transactions_reversal_target CHECK ((((type)::text = 'reversal'::text) = (reverses_group_id IS NOT NULL))),
    CONSTRAINT ck_transactions_type CHECK (((type)::text = ANY ((ARRAY['income'::character varying, 'income_auto_split'::character varying, 'manual_adjustment'::character varying, 'expense'::character varying, 'reallocation'::character varying, 'transfer'::character varying, 'reversal'::character varying])::text[])))
);

CREATE TABLE public.upcoming_expenses (
    name character varying(100) NOT NULL,
    amount numeric(18,2) NOT NULL,
    due_date date NOT NULL,
    recurrence character varying(10) NOT NULL,
    note character varying(500),
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    household_id uuid NOT NULL,
    whole_month boolean NOT NULL,
    CONSTRAINT ck_upcoming_expenses_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT ck_upcoming_expenses_recurrence CHECK (((recurrence)::text = ANY ((ARRAY['none'::character varying, 'monthly'::character varying, 'yearly'::character varying])::text[]))),
    CONSTRAINT ck_upcoming_expenses_whole_month_first CHECK (((NOT whole_month) OR (EXTRACT(day FROM due_date) = (1)::numeric)))
);

CREATE TABLE public.upcoming_payments (
    upcoming_expense_id uuid NOT NULL,
    due_date date NOT NULL,
    group_id uuid NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.upcoming_skips (
    upcoming_expense_id uuid NOT NULL,
    due_date date NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.users (
    email character varying(500) NOT NULL,
    first_name character varying(50) NOT NULL,
    last_name character varying(50) NOT NULL,
    is_active boolean NOT NULL,
    last_login timestamp with time zone,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    theme character varying(10) DEFAULT 'light'::character varying NOT NULL,
    household_id uuid NOT NULL,
    CONSTRAINT ck_users_theme CHECK (((theme)::text = ANY ((ARRAY['light'::character varying, 'dark'::character varying])::text[])))
);

CREATE TABLE public.wallet_fund_balances (
    wallet_id uuid NOT NULL,
    fund_id uuid NOT NULL,
    balance numeric(18,2) DEFAULT '0'::numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.wallet_logos (
    wallet_id uuid NOT NULL,
    content text NOT NULL, -- base64
    media_type character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_wallet_logos_media_type CHECK (((media_type)::text = ANY ((ARRAY['image/png'::character varying, 'image/jpeg'::character varying, 'image/svg+xml'::character varying])::text[])))
);

CREATE TABLE public.wallets (
    name character varying(100) NOT NULL,
    type character varying(20) NOT NULL,
    archived_at timestamp with time zone,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    household_id uuid NOT NULL,
    CONSTRAINT ck_wallets_type CHECK (((type)::text = ANY ((ARRAY['bank'::character varying, 'ewallet'::character varying, 'cash'::character varying])::text[])))
);
ALTER TABLE public.allocation_rules
    ADD CONSTRAINT allocation_rules_pkey PRIMARY KEY (id);
ALTER TABLE public.debt_charges
    ADD CONSTRAINT debt_charges_pkey PRIMARY KEY (id);
ALTER TABLE public.debt_payments
    ADD CONSTRAINT debt_payments_pkey PRIMARY KEY (id);
ALTER TABLE public.debt_rates
    ADD CONSTRAINT debt_rates_pkey PRIMARY KEY (id);
ALTER TABLE public.debts
    ADD CONSTRAINT debts_pkey PRIMARY KEY (id);
ALTER TABLE public.funds
    ADD CONSTRAINT funds_pkey PRIMARY KEY (id);
ALTER TABLE public.households
    ADD CONSTRAINT households_pkey PRIMARY KEY (id);
ALTER TABLE public.reminder_dones
    ADD CONSTRAINT reminder_dones_pkey PRIMARY KEY (id);
ALTER TABLE public.reminder_snoozes
    ADD CONSTRAINT reminder_snoozes_pkey PRIMARY KEY (id);
ALTER TABLE public.reminders
    ADD CONSTRAINT reminders_pkey PRIMARY KEY (id);
ALTER TABLE public.transactions
    ADD CONSTRAINT transactions_pkey PRIMARY KEY (id);
ALTER TABLE public.upcoming_expenses
    ADD CONSTRAINT upcoming_expenses_pkey PRIMARY KEY (id);
ALTER TABLE public.upcoming_payments
    ADD CONSTRAINT upcoming_payments_pkey PRIMARY KEY (id);
ALTER TABLE public.upcoming_skips
    ADD CONSTRAINT upcoming_skips_pkey PRIMARY KEY (id);
ALTER TABLE public.allocation_rules
    ADD CONSTRAINT uq_allocation_rules_household_fund UNIQUE (household_id, fund_id);
ALTER TABLE public.debt_rates
    ADD CONSTRAINT uq_debt_rates_effective_from UNIQUE (debt_id, effective_from);
ALTER TABLE public.reminder_dones
    ADD CONSTRAINT uq_reminder_dones_date UNIQUE (reminder_id, due_date);
ALTER TABLE public.reminder_snoozes
    ADD CONSTRAINT uq_reminder_snoozes_date UNIQUE (reminder_id, due_date);
ALTER TABLE public.upcoming_skips
    ADD CONSTRAINT uq_upcoming_skips_occurrence UNIQUE (upcoming_expense_id, due_date);
ALTER TABLE public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE public.wallet_fund_balances
    ADD CONSTRAINT wallet_fund_balances_pkey PRIMARY KEY (wallet_id, fund_id);
ALTER TABLE public.wallet_logos
    ADD CONSTRAINT wallet_logos_pkey PRIMARY KEY (wallet_id);
ALTER TABLE public.wallets
    ADD CONSTRAINT wallets_pkey PRIMARY KEY (id);
CREATE INDEX ix_allocation_rules_fund_id ON public.allocation_rules USING btree (fund_id);
CREATE INDEX ix_allocation_rules_household_id ON public.allocation_rules USING btree (household_id);
CREATE INDEX ix_debt_charges_debt_id ON public.debt_charges USING btree (debt_id);
CREATE INDEX ix_debt_payments_debt_id ON public.debt_payments USING btree (debt_id);
CREATE INDEX ix_debt_rates_debt_id ON public.debt_rates USING btree (debt_id);
CREATE INDEX ix_debts_household_id ON public.debts USING btree (household_id);
CREATE INDEX ix_funds_household_id ON public.funds USING btree (household_id);
CREATE INDEX ix_reminder_dones_reminder_id ON public.reminder_dones USING btree (reminder_id);
CREATE INDEX ix_reminder_snoozes_reminder_id ON public.reminder_snoozes USING btree (reminder_id);
CREATE INDEX ix_reminders_household_id ON public.reminders USING btree (household_id);
CREATE INDEX ix_transactions_fund_id ON public.transactions USING btree (fund_id);
CREATE INDEX ix_transactions_group_id ON public.transactions USING btree (group_id);
CREATE INDEX ix_transactions_reverses_group_id ON public.transactions USING btree (reverses_group_id);
CREATE INDEX ix_transactions_wallet_id ON public.transactions USING btree (wallet_id);
CREATE INDEX ix_upcoming_expenses_household_id ON public.upcoming_expenses USING btree (household_id);
CREATE INDEX ix_upcoming_payments_upcoming_expense_id ON public.upcoming_payments USING btree (upcoming_expense_id);
CREATE INDEX ix_upcoming_skips_upcoming_expense_id ON public.upcoming_skips USING btree (upcoming_expense_id);
CREATE UNIQUE INDEX ix_users_email ON public.users USING btree (email);
CREATE INDEX ix_users_household_id ON public.users USING btree (household_id);
CREATE INDEX ix_wallet_fund_balances_fund_id ON public.wallet_fund_balances USING btree (fund_id);
CREATE INDEX ix_wallets_household_id ON public.wallets USING btree (household_id);
CREATE UNIQUE INDEX uq_funds_household_name_active ON public.funds USING btree (household_id, lower((name)::text)) WHERE (archived_at IS NULL);
CREATE UNIQUE INDEX uq_funds_household_unallocated ON public.funds USING btree (household_id) WHERE is_unallocated;
CREATE UNIQUE INDEX uq_wallets_household_name_active ON public.wallets USING btree (household_id, lower((name)::text)) WHERE (archived_at IS NULL);
ALTER TABLE public.allocation_rules
    ADD CONSTRAINT allocation_rules_fund_id_fkey FOREIGN KEY (fund_id) REFERENCES public.funds(id);
ALTER TABLE public.allocation_rules
    ADD CONSTRAINT allocation_rules_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE;
ALTER TABLE public.debt_charges
    ADD CONSTRAINT debt_charges_debt_id_fkey FOREIGN KEY (debt_id) REFERENCES public.debts(id) ON DELETE CASCADE;
ALTER TABLE public.debt_payments
    ADD CONSTRAINT debt_payments_debt_id_fkey FOREIGN KEY (debt_id) REFERENCES public.debts(id) ON DELETE CASCADE;
ALTER TABLE public.debt_rates
    ADD CONSTRAINT debt_rates_debt_id_fkey FOREIGN KEY (debt_id) REFERENCES public.debts(id) ON DELETE CASCADE;
ALTER TABLE public.debts
    ADD CONSTRAINT debts_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.debts
    ADD CONSTRAINT debts_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE;
ALTER TABLE public.funds
    ADD CONSTRAINT funds_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE;
ALTER TABLE public.reminder_dones
    ADD CONSTRAINT reminder_dones_done_by_user_id_fkey FOREIGN KEY (done_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.reminder_dones
    ADD CONSTRAINT reminder_dones_reminder_id_fkey FOREIGN KEY (reminder_id) REFERENCES public.reminders(id) ON DELETE CASCADE;
ALTER TABLE public.reminder_snoozes
    ADD CONSTRAINT reminder_snoozes_reminder_id_fkey FOREIGN KEY (reminder_id) REFERENCES public.reminders(id) ON DELETE CASCADE;
ALTER TABLE public.reminders
    ADD CONSTRAINT reminders_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.reminders
    ADD CONSTRAINT reminders_debt_id_fkey FOREIGN KEY (debt_id) REFERENCES public.debts(id) ON DELETE SET NULL;
ALTER TABLE public.reminders
    ADD CONSTRAINT reminders_fund_id_fkey FOREIGN KEY (fund_id) REFERENCES public.funds(id) ON DELETE SET NULL;
ALTER TABLE public.reminders
    ADD CONSTRAINT reminders_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE;
ALTER TABLE public.reminders
    ADD CONSTRAINT reminders_to_fund_id_fkey FOREIGN KEY (to_fund_id) REFERENCES public.funds(id) ON DELETE SET NULL;
ALTER TABLE public.reminders
    ADD CONSTRAINT reminders_to_wallet_id_fkey FOREIGN KEY (to_wallet_id) REFERENCES public.wallets(id) ON DELETE SET NULL;
ALTER TABLE public.reminders
    ADD CONSTRAINT reminders_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES public.wallets(id) ON DELETE SET NULL;
ALTER TABLE public.transactions
    ADD CONSTRAINT transactions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.transactions
    ADD CONSTRAINT transactions_fund_id_fkey FOREIGN KEY (fund_id) REFERENCES public.funds(id);
ALTER TABLE public.transactions
    ADD CONSTRAINT transactions_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES public.wallets(id) ON DELETE CASCADE;
ALTER TABLE public.upcoming_expenses
    ADD CONSTRAINT upcoming_expenses_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.upcoming_expenses
    ADD CONSTRAINT upcoming_expenses_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE;
ALTER TABLE public.upcoming_payments
    ADD CONSTRAINT upcoming_payments_upcoming_expense_id_fkey FOREIGN KEY (upcoming_expense_id) REFERENCES public.upcoming_expenses(id) ON DELETE CASCADE;
ALTER TABLE public.upcoming_skips
    ADD CONSTRAINT upcoming_skips_upcoming_expense_id_fkey FOREIGN KEY (upcoming_expense_id) REFERENCES public.upcoming_expenses(id) ON DELETE CASCADE;
ALTER TABLE public.users
    ADD CONSTRAINT users_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE RESTRICT;
ALTER TABLE public.wallet_fund_balances
    ADD CONSTRAINT wallet_fund_balances_fund_id_fkey FOREIGN KEY (fund_id) REFERENCES public.funds(id);
ALTER TABLE public.wallet_fund_balances
    ADD CONSTRAINT wallet_fund_balances_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES public.wallets(id) ON DELETE CASCADE;
ALTER TABLE public.wallet_logos
    ADD CONSTRAINT wallet_logos_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES public.wallets(id) ON DELETE CASCADE;
ALTER TABLE public.wallets
    ADD CONSTRAINT wallets_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE;

ALTER TABLE public.users
    ADD CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.households ADD COLUMN version bigint DEFAULT 0 NOT NULL;

CREATE TABLE public.applied_commands (
    id uuid PRIMARY KEY,
    household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX ix_applied_commands_household_id ON public.applied_commands USING btree (household_id);

-- Foreign keys the original schema left without an index.
CREATE INDEX ix_debts_created_by_user_id ON public.debts (created_by_user_id);
CREATE INDEX ix_reminder_dones_done_by_user_id ON public.reminder_dones (done_by_user_id);
CREATE INDEX ix_reminders_created_by_user_id ON public.reminders (created_by_user_id);
CREATE INDEX ix_reminders_debt_id ON public.reminders (debt_id);
CREATE INDEX ix_reminders_fund_id ON public.reminders (fund_id);
CREATE INDEX ix_reminders_to_fund_id ON public.reminders (to_fund_id);
CREATE INDEX ix_reminders_to_wallet_id ON public.reminders (to_wallet_id);
CREATE INDEX ix_reminders_wallet_id ON public.reminders (wallet_id);
CREATE INDEX ix_transactions_created_by_user_id ON public.transactions (created_by_user_id);
CREATE INDEX ix_upcoming_expenses_created_by_user_id ON public.upcoming_expenses (created_by_user_id);

ALTER TABLE public.allocation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debt_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debt_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debt_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.funds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_dones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_snoozes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upcoming_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upcoming_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upcoming_skips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_fund_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_logos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applied_commands ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.allocation_rules,
    public.debt_charges,
    public.debt_payments,
    public.debt_rates,
    public.debts,
    public.funds,
    public.households,
    public.reminder_dones,
    public.reminder_snoozes,
    public.reminders,
    public.transactions,
    public.upcoming_expenses,
    public.upcoming_payments,
    public.upcoming_skips,
    public.users,
    public.wallet_fund_balances,
    public.wallet_logos,
    public.wallets,
    public.applied_commands
FROM anon, authenticated;

-- Adding someone to the household. Being able to sign in is NOT enough to see
-- anything: an account without a public.users row is refused by the API. So a
-- stranger who signs up gets nothing until this is run for them on purpose.
--
-- Create the account first (Dashboard > Authentication > Add user), then, in
-- the SQL editor:  select private.add_member('ada@example.com', 'Ada', 'Lovelace');
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.add_member(p_email text, p_first_name text, p_last_name text)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_user uuid;
    v_household uuid;
BEGIN
    SELECT id INTO v_user FROM auth.users WHERE lower(email) = lower(trim(p_email));
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'No sign-in account for that email. Add it under Authentication first.';
    END IF;

    -- Everyone shares one household: the first, made if there is none.
    SELECT id INTO v_household FROM public.households ORDER BY created_at LIMIT 1;
    IF v_household IS NULL THEN
        INSERT INTO public.households (id, name) VALUES (gen_random_uuid(), 'Home')
        RETURNING id INTO v_household;
    END IF;

    INSERT INTO public.users (id, household_id, email, first_name, last_name, is_active)
    VALUES (v_user, v_household, lower(trim(p_email)), trim(p_first_name), trim(p_last_name), true);
    -- Devices holding a copy need the new member's name.
    UPDATE public.households SET version = version + 1 WHERE id = v_household;
    RETURN v_user;
END;
$$;
REVOKE ALL ON FUNCTION private.add_member(text, text, text) FROM PUBLIC, anon, authenticated;
