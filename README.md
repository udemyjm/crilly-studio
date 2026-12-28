# Crilly Studio

Studio web de clipping vidéo : une longue vidéo devient des clips 9:16 sous-titrés.
Rien à installer : le cadrage et le rendu se font dans Chrome, Edge ou Brave sur ordinateur.
Uniquement pour tes contenus ou ceux que tu as le droit d'utiliser.

## Utiliser
1. Se connecter, puis déposer un fichier vidéo ou coller un lien YouTube public.
2. Choisir la durée des clips (10 à 180 s), le cadrage, le style et la taille des sous-titres. L’IA décide du nombre.
3. **Générer les clips** : analyse, puis les MP4 se préparent en arrière-plan.
4. Vérifier, **Télécharger** ou **Tout télécharger**. Un clip modifié est refait avant le téléchargement.

Un lien YouTube suffit pour l'analyse et l'aperçu. Les MP4 demandent le fichier de la vidéo : l'application ne le
télécharge pas depuis YouTube et n'enregistre pas l'écran.

## Limites de l'offre gratuite
- 1 Go de clips en ligne, 50 Mo par fichier ; rien n'est supprimé automatiquement.
- Quotas Gemini par minute et par jour : une analyse interrompue reprend où elle s'était arrêtée.
- Supabase met en pause un projet inactif pendant une semaine : le relancer depuis son tableau de bord.

## Mise en ligne
1. Supabase : appliquer `supabase/migrations/`, désactiver les inscriptions publiques, créer le compte à la main.
2. Vercel : variables de `.env.example`, puis déployer.

## Développer
Voir `CLAUDE.md`.
