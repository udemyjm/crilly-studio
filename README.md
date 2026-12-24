# Crilly Studio

Studio web de clipping vidéo : une longue vidéo devient des clips 9:16 sous-titrés.
Rien à installer : le cadrage et le rendu se font dans Chrome, Edge ou Brave sur ordinateur.
Uniquement pour tes contenus ou ceux que tu as le droit d'utiliser.

## Utiliser
1. Se connecter, puis coller un lien YouTube public (ou déposer un fichier vidéo : plus net, sans enregistrement,
   seule option pour Twitch et Kick). La vidéo s'affiche pour vérification.
2. Choisir la durée des clips (10 à 180 s). Le nombre est facultatif : sans lui, seuls les bons extraits sont gardés.
3. **Générer les clips** : analyse, puis un MP4 par clip.
4. Vérifier, **Télécharger** ou **Tout télécharger**. Un clip modifié est refait avant le téléchargement.

Avec un lien YouTube, le navigateur ne reçoit pas le fichier : après l'analyse, chaque clip est lu et enregistré
dans l'onglet (autoriser au clic le partage de l'onglet courant avec le son, et le laisser au premier plan).
Des sous-titres incrustés dans l'image de la vidéo ne peuvent pas être retirés.

## Limites de l'offre gratuite
- 1 Go de clips en ligne, 50 Mo par fichier ; rien n'est supprimé automatiquement.
- Quotas Gemini par minute et par jour : une analyse interrompue reprend où elle s'était arrêtée.
- Supabase met en pause un projet inactif pendant une semaine : le relancer depuis son tableau de bord.

## Mise en ligne
1. Supabase : appliquer `supabase/migrations/`, désactiver les inscriptions publiques, créer le compte à la main.
2. Vercel : variables de `.env.example`, puis déployer.

## Développer
Voir `CLAUDE.md`.
