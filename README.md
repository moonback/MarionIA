# Marion

Agent IA personnel local (React + Fastify, Node 24). Tout tourne sur ta machine ; seules les requêtes au modèle partent vers OpenRouter.

Fonctionnalités prévues : voir [ROADMAP.md](ROADMAP.md).

> **Sécurité** : Marion écoute uniquement sur `127.0.0.1` et n'a **aucune authentification**. Ne l'expose jamais sur un réseau (pas de redirection de port, de tunnel ni de `0.0.0.0`) : quiconque l'atteindrait pourrait lire tes données et utiliser tes outils.
>
> Un contrôle des en-têtes `Host` et `Origin` (hôtes locaux uniquement) protège contre le DNS rebinding et le CSRF.

## Prérequis

- Node.js 24 (le serveur exécute le TypeScript directement).
- Un compte OpenRouter.

## Obtenir une clé OpenRouter

1. Crée un compte sur <https://openrouter.ai> et ajoute un peu de crédit.
2. Crée une clé dans « Keys ».
3. Copie `.env.example` en `.env` et renseigne `OPENROUTER_API_KEY=...`. La clé reste côté serveur et n'est jamais envoyée au navigateur.

Variables optionnelles : `MARION_PORT` (défaut 3737), `MARION_DATA_DIR` (défaut `./data`).

## Installation

```
npm i
```

## Développement

```
npm run dev
```

Serveur et interface (Vite) démarrent ensemble.

## Production

```
npm run build
npm start
```

Ouvre <http://127.0.0.1:3737>. Les journaux vont dans la console et dans `data/marion.log`.

## Démarrage automatique (Windows)

Après `npm run build` et la création de `.env`, dans PowerShell :

```
powershell -ExecutionPolicy Bypass -File C:\chemin\vers\MarionIA\scripts\install-startup.ps1
```

Cela crée la tâche planifiée `Marion` (à l'ouverture de session, cachée, relancée chaque minute en cas d'arrêt) et la lance. Pour la retirer :

```
powershell -ExecutionPolicy Bypass -File C:\chemin\vers\MarionIA\scripts\uninstall-startup.ps1
```

## Installer l'application (PWA)

Ouvre <http://127.0.0.1:3737> dans Edge ou Chrome, puis menu « Applications » > « Installer Marion » (Edge) ou l'icône d'installation dans la barre d'adresse (Chrome).

## Outils

- Fichiers (dossier `workspace/` uniquement) : `file_list`, `file_read`, `file_write`
- Web : `fetch_url`, `web_search`
- Mémoire : `remember`, `recall`, `forget`
- Tâches : `task_add`, `task_list`, `task_complete`
- Tâches planifiées : `schedule_job`, `cancel_job`, `list_jobs`
- Notifications : `notify`

## Garde-fous

- Plafond de coût journalier : 1 $ par défaut, modifiable dans les réglages.
- 12 appels au modèle maximum par exécution ; les 40 derniers messages seulement sont envoyés.
- En mode autonome (tâches planifiées), `file_write`, `schedule_job` et `cancel_job` sont interdits.
- Les outils fichiers n'accèdent qu'à `workspace/`.
- En conversation, Marion demande votre accord (Approuver / Refuser) avant `file_write`, `schedule_job`, `cancel_job` et `forget` ; la liste se règle dans « Réglages ». Fermer l'onglet ou cliquer sur Stop vaut refus.
- Écoute locale uniquement (voir l'avertissement en haut).

## Sauvegarde

Marion sauvegarde la base et l'espace de travail chaque jour dans `data/backups/` (les 7 dernières sauvegardes automatiques sont gardées, les manuelles jamais supprimées d'office). Dans **Réglages → Sauvegardes** : « Sauvegarder maintenant », « Restaurer » ou « Supprimer ». Une restauration remplace conversations, souvenirs, tâches, réglages et `workspace/`, après avoir sauvegardé l'état actuel (type « avant restauration ») pour pouvoir revenir en arrière.

Pour garder une copie hors de la machine, copie le dossier `data/backups/` ailleurs (disque externe, cloud).
