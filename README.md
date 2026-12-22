# Crilly Studio

Studio local de clipping vidéo : une longue vidéo (fichier ou lien YouTube / Twitch / Kick) devient des
clips 9:16 sous-titrés. Tout le traitement vidéo tourne sur CPU ; seule l'API Google Gemini est utilisée
dans le cloud (transcription et choix des extraits).

## Installation

Prérequis :

| Outil | Windows | macOS | Linux |
|---|---|---|---|
| Python 3.10+ | `winget install Python.Python.3.12` | `brew install python` | paquet `python3-venv` |
| FFmpeg (avec libass) | `winget install Gyan.FFmpeg` | `brew install ffmpeg-full` ou build avec libass | `apt install ffmpeg` |
| Deno (liens YouTube) | `winget install DenoLand.Deno` | `brew install deno` | [deno.com](https://deno.com) |

Puis :

```bash
git clone https://github.com/udemyjm/crilly-studio
cd crilly-studio
./start.sh          # Windows : double-clic sur start.bat
```

Le studio s'ouvre sur http://127.0.0.1:8000. Clique sur « Clé Gemini » et colle une clé créée sur
[aistudio.google.com/apikey](https://aistudio.google.com/apikey) (ou copie `.env.example` en `.env`).

## Utilisation

1. Colle un lien ou dépose un fichier, choisis le cadrage, le nombre de clips et la langue.
2. Dans le studio, choisis un clip (triés par score viral).
3. Ajuste début / fin, corrige les mots, choisis le style et la position des sous-titres.
4. « Générer l'aperçu rapide » (540×960), puis « Exporter en MP4 HD » (1080×1920).

Cadrages : **Face Track** (suit le visage), **Gaming Split** (facecam en haut 35 %, gameplay en bas 65 % ;
la zone facecam est proposée automatiquement et se redessine à la souris), **Centre**.

## Architecture

```
app/
  main.py            API REST + SSE (progression)
  jobs.py            projets (temp/<id>/) et files de travail
  models.py, config.py
  services/
    ingestor.py      upload / yt-dlp / extraction MP3 16 kHz
    transcriber.py   gemini-3.5-transcribe, repli en JSON structuré
    analyzer.py      deux passes (texte puis écoute) → 3 à 10 extraits de 20 à 65 s
    reframer.py      détection et suivi de visage (YuNet, 4 images/s)
    subtitler.py     sous-titres ASS (4 styles + aucun) et SRT
    renderer.py      FFmpeg : cadrage, silences, sous-titres, -14 LUFS
static/              interface (HTML / CSS / JS, sans build)
models/, fonts/      modèle de visage et polices embarqués
tests/               tests avec un faux serveur Gemini
```

## Comment les clips sont choisis

1. `gemini-3.8-flash` lit toute la transcription, où les pics de volume (calculés en local) sont signalés,
   et propose le double de candidats.
2. Il écoute l'audio de chaque candidat et note l'accroche (35 %), la chute (25 %), l'autonomie (20 %) et
   l'intensité (20 %), puis ajuste les coupes.

Chaque vidéo consomme 2 requêtes d'analyse. Si le modèle est indisponible ou le quota épuisé, l'app passe
à `gemini-3.5-flash-lite` et le signale sous la liste des clips. Un abonnement Google AI Plus n'ajoute pas
de crédits API : c'est le quota de la clé (AI Studio) qui compte.

## Choix techniques

- **YuNet** : détecteur de visages d'OpenCV Zoo, exécuté hors ligne. `mediapipe` a été écarté car il envoie
  des statistiques d'usage à Google.
- **Silences** : `silenceremove` seul désynchroniserait l'image et le son. Les silences sont détectés
  (`silencedetect`), puis image et son sont coupés ensemble, sans jamais couper un mot.
- **Audio long** : la transcription est découpée en tranches de 20 min (limite de l'API : 30 min avec
  horodatages par mot). Les tranches réussies sont mises en cache : « Relancer » ne les refait pas.
- Les fichiers envoyés à Gemini sont supprimés juste après la transcription.

## En cas d'erreur

L'interface affiche l'étape, la cause probable, quoi faire, et un « Détail technique » à copier (la clé API
est masquée). Tout est aussi enregistré dans `crilly.log`, à la racine du projet.

## Limites

- L'analyse demande une piste audio avec de la parole.
- Les VOD privées ou réservées aux abonnés ne sont pas téléchargeables. Si un site casse, mets yt-dlp à
  jour : `pip install -U "yt-dlp[default,curl-cffi]"`.
- Le serveur n'écoute que sur ta machine et n'a pas d'authentification : ne l'expose pas sur Internet.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest
```
