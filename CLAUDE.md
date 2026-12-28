# Crilly Studio Web

Clipping vidéo 9:16 dans le navigateur. Next.js (Vercel) + Supabase + Gemini côté serveur.
Plan : doc Projet `claude/roadmap-v2.md`. État : doc Projet `claude/crilly-memo.md`.

## Carte
- `src/app/` pages (`/`, `/projects/[id]`, `/login`) et routes Gemini `api/{transcribe,scout,rate,youtube}`
- `src/components/` interface (studio : `Studio`, `Editor`, `Preview`)
- `src/engine/` worker navigateur : audio, visages (YuNet), analyse, dessin, rendu. `draw.ts` sert à l'aperçu et à l'export
- `src/lib/core/` logique pure testée (sélection, montage, cadrage, sous-titres, loudness)
- `src/lib/` pipeline reprenable (`pipeline.ts`, table `jobs`), données, lecteur YouTube (aperçu seul : aucune capture d'écran)
- `src/server/` appels Gemini, prompts, schémas
- `src/proxy.ts` session et pages protégées (règle dans `src/lib/routes.ts`)
- `supabase/migrations/` schéma et RLS ; `supabase/tests/` test RLS sur Postgres nu
- `e2e/` parcours complet avec faux Supabase et faux Gemini
- Ancienne version Python (référence d'algorithmes) : branche `python-local`, `app/services/`

## Vérifier
`npm run lint && npm run typecheck && npm test && npm run build`, puis `npm run test:db` (DATABASE_URL = base vide)
et `npm run test:e2e` (Google Chrome et ffmpeg requis ; `E2E_VIDEO` remplace l'image de test).

## Règles
- `GEMINI_API_KEY` reste côté serveur.
- Toute nouvelle table : `user_id`, RLS, cas dans `supabase/tests/rls.sql`.
- Fichiers Storage sous `<user_id>/...`.
