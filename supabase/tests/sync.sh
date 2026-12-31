#!/bin/sh
# The offline and sync tests, on a throwaway local database.
set -eu
WEB=$(cd "$(dirname "$0")/../.." && pwd)
ADMIN=${PG_ADMIN:-postgres://postgres@localhost:5432}
DB=finance_supabase_sync_test
export TEST_DATABASE_URL="$ADMIN/$DB" TSX_TSCONFIG_PATH="$WEB/supabase/tests/tsconfig.json"
psql -q "$ADMIN/postgres" -c "drop database if exists $DB" -c "create database $DB" 2>/dev/null
for file in "$WEB/supabase/tests/stub.sql" "$WEB"/supabase/migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 "$TEST_DATABASE_URL" -f "$file" >/dev/null
done
cd "$WEB"
exec node --import tsx --test "$@" supabase/tests/sync.test.ts
