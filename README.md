# Crilly Studio

Studio web de clipping vidéo : une longue vidéo devient des clips 9:16 sous-titrés.
Rien à installer : le cadrage et le rendu se font dans Chrome, Edge ou Brave sur ordinateur.
Uniquement pour tes contenus ou ceux que tu as le droit d'utiliser.

## Utiliser
1. Se connecter, puis importer un fichier vidéo (le plus rapide et le plus net, seule option pour Twitch et Kick)
   ou coller un lien YouTube public. Choisir le nombre de clips et leur durée (10 à 180 s).
2. **Lancer l'analyse** : transcription, repérage des moments, notation.
3. Ajuster un clip : début et fin, cadrage, sous-titres, mots à corriger ou à retirer.
4. **Générer le MP4**. Garder l'onglet ouvert pendant le rendu.

Avec un lien YouTube, l'aperçu est d'abord le lecteur recadré au centre. **Préparer les clips** les lit une fois
en plein écran pour les enregistrer (autoriser le partage de l'onglet courant avec le son) : cadrage, sous-titres et
export sont ensuite disponibles. Des sous-titres incrustés dans l'image de la vidéo ne peuvent pas être retirés.

## Limites de l'offre gratuite
- 1 Go de clips en ligne, 50 Mo par fichier ; rien n'est supprimé automatiquement.
- Quotas Gemini par minute et par jour : une analyse interrompue reprend où elle s'était arrêtée.
- Supabase met en pause un projet inactif pendant une semaine : le relancer depuis son tableau de bord.

## Mise en ligne
1. Supabase : appliquer `supabase/migrations/`, désactiver les inscriptions publiques, créer le compte à la main.
2. Vercel : variables de `.env.example`, puis déployer.

## Développer
Voir `CLAUDE.md`.
