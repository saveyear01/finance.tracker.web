#!/bin/sh
# Run the FastAPI version's test suite against the Supabase backend, on a
# throwaway local database. Usage: supabase/tests/run.sh [pytest arguments]
#
#   API_DIR   the API's checkout             (default ../api)
#   PYTHON    a Python that can import it    (default python3)
#   PG_ADMIN  a local server to use          (default postgres://postgres@localhost:5432)
#
# Left out: what tests the API's own internals (its tokens, cookies and
# password hashing, now Supabase Auth's, and its Python functions).
set -eu
WEB=$(cd "$(dirname "$0")/../.." && pwd)
API=$(cd "${API_DIR:-$WEB/../api}" && pwd)
ADMIN=${PG_ADMIN:-postgres://postgres@localhost:5432}
PORT=${PORT:-8765}
DB=finance_supabase_test_$PORT # its own per port, so parts can run side by side
export TEST_DATABASE_URL="$ADMIN/$DB" TEST_SERVER="http://127.0.0.1:$PORT"

psql -q "$ADMIN/postgres" -c "drop database if exists $DB" -c "create database $DB"
for file in "$WEB/supabase/tests/stub.sql" "$WEB"/supabase/migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 "$TEST_DATABASE_URL" -f "$file" >/dev/null
done

WORK=$(mktemp -d)
PORT=$PORT node "$WEB/node_modules/tsx/dist/cli.mjs" "$WEB/supabase/tests/serve.ts" >"$WORK/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; cat "$WORK/server.log" | head -${LOG_LINES:-40}; rm -rf "$WORK"' EXIT
until grep -q ready "$WORK/server.log"; do kill -0 $SERVER; sleep 0.2; done

cp -R "$API/tests" "$WORK/tests"
cp "$WEB/supabase/tests/conftest.py" "$WORK/tests/conftest.py"
cp "$API/pyproject.toml" "$WORK/"
rm -rf "$WORK/tests/core" "$WORK/tests/health" "$WORK/tests/allocations/test_split.py"
# Written for an allocation spread over several wallets, which this backend
# refuses; sync.test.ts has the rules that replaced it.
TWO_WALLETS="test_type_filter_uses_the_uis_kinds \
  or test_exclude_type_drops_transfers_from_an_allocations_legs or test_filters_combine \
  or test_a_borrowed_fund_has_nothing_to_move_or_transfer \
  or test_other_users_wallets_and_funds_are_refused \
  or test_wallet_filter_lists_only_that_wallets_legs \
  or test_fund_filter_lists_only_that_funds_legs"
cd "$WORK"
# Settings are read from the API's folder but nothing here connects with them.
[ -f "$API/.env" ] && cp "$API/.env" "$WORK/.env"
PYTHONPATH="$API" "${PYTHON:-python3}" -m pytest -q -p no:cacheprovider \
  -k "not (cookie or token or refresh or create_user or change_password or new_accounts \
    or validates_its_input or once_the_account_is_deactivated \
    or $TWO_WALLETS)" "${@:-tests}"
