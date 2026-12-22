# Crilly Studio Web

Clipping vidéo 9:16 dans le navigateur. Next.js (Vercel) + Supabase + Gemini côté serveur.
Plan : doc Projet `claude/roadmap-v2.md`. Une branche et une PR par phase, validation entre deux phases.

## Carte
- `src/app/` pages (`/` studio, `/login`)
- `src/proxy.ts` session Supabase et protection des pages (règle dans `src/lib/routes.ts`)
- `src/lib/supabase/` client serveur et variables d'environnement
- `supabase/migrations/` schéma et RLS ; `supabase/tests/` test RLS sur Postgres nu
- `public/models/` YuNet (phase 3), `public/fonts/` polices des sous-titres (phase 4)
- Ancienne version Python (référence d'algorithmes) : branche `python-local`, `app/services/`

## Vérifier
`npm run lint && npm run typecheck && npm test && npm run build`, puis `npm run test:db` (DATABASE_URL = base vide).

## Règles
- `GEMINI_API_KEY` reste côté serveur.
- Toute nouvelle table : `user_id`, RLS, cas dans `supabase/tests/rls.sql`.
- Fichiers Storage sous `<user_id>/...`.
