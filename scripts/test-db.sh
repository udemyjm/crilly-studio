#!/usr/bin/env bash
# Applique la migration sur une base jetable et vérifie la RLS. Exige DATABASE_URL (superutilisateur).
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL manquant (base Postgres vide)}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -f supabase/tests/stubs.sql \
  $(printf -- "-f %s " supabase/migrations/*.sql) \
  -f supabase/tests/rls.sql
echo "RLS OK"
