# Marion

Agent IA personnel local (React + Fastify, Node 24). Tout tourne sur ta machine ; les requêtes de chat passent par OpenRouter et les sessions vocales par Gemini Live.

Fonctionnalités prévues : voir [ROADMAP.md](ROADMAP.md).

> **Sécurité** : Marion écoute uniquement sur `127.0.0.1` et n'a **aucune authentification**. Ne l'expose jamais sur un réseau (pas de redirection de port, de tunnel ni de `0.0.0.0`) : quiconque l'atteindrait pourrait lire tes données et utiliser tes outils.
>
> Un contrôle des en-têtes `Host` et `Origin` (hôtes locaux uniquement) protège contre le DNS rebinding et le CSRF.

## Prérequis

- Node.js 24 (le serveur exécute le TypeScript directement).
- Un compte OpenRouter.\n- Une clé Google AI Studio pour le mode conversation vocale (facultative).

## Obtenir une clé OpenRouter

1. Crée un compte sur <https://openrouter.ai> et ajoute un peu de crédit.
2. Crée une clé dans « Keys ».
3. Copie `.env.example` en `.env` et renseigne `OPENROUTER_API_KEY=...`. La clé reste côté serveur et n'est jamais envoyée au navigateur.\n4. Pour la conversation vocale, renseigne aussi `GEMINI_API_KEY=...` avec une clé Google AI Studio. Cette clé reste côté serveur ; Marion ne l'exige pas au démarrage.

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
- Mémoire : `remember`, `recall`, `forget` (`recall` cherche par mots-clés et par le sens, avec le modèle d'embeddings choisi dans Réglages ; vide = mots-clés seulement)
- Tâches : `task_add`, `task_list`, `task_complete`
- Tâches planifiées : `schedule_job`, `cancel_job`, `list_jobs` (une fois, intervalle, chaque jour ou chaque semaine ; la page « Planifiées » propose des routines prêtes : briefing du matin, revue de la semaine, rappel de tâches)
- Notifications : `notify`
- Plan : `update_plan` (le plan des tâches en plusieurs étapes, coché au fil de l'exécution au-dessus du champ de saisie)

### Serveurs MCP

Pour ajouter des outils sans coder, branchez des serveurs [MCP](https://modelcontextprotocol.io) dans **Réglages → Serveurs MCP** : un nom, une commande (`npx`, `uvx`, `node`…), les arguments (un par ligne) et, si besoin, des variables `NOM=valeur`. Exemple, l'accès à un dossier :

- Commande : `npx`
- Arguments : `-y`, `@modelcontextprotocol/server-filesystem`, `C:\Users\moi\Documents`

Après « Enregistrer », Marion lance le serveur et affiche son état (connecté et nombre d'outils, ou l'erreur). Ses outils s'appellent `mcp__<serveur>__<outil>`. Seul le transport stdio est pris en charge (pas les serveurs HTTP distants), et seulement les outils (pas les ressources ni les prompts).

## Garde-fous

- Plafond de coût journalier : 1 $ par défaut, modifiable dans les réglages.
- 12 appels au modèle maximum par exécution ; les 40 derniers messages seulement sont envoyés.
- En mode autonome (tâches planifiées), `file_write`, `schedule_job` et `cancel_job` sont interdits.
- Les outils fichiers n'accèdent qu'à `workspace/`.
- En conversation, Marion demande votre accord (Approuver / Refuser) avant `file_write`, `schedule_job`, `cancel_job` et `forget` ; la liste se règle dans « Réglages ». Fermer l'onglet ou cliquer sur Stop vaut refus.
- Outils MCP : ce sont des programmes tiers lancés sur votre machine, n'ajoutez que des serveurs de confiance. Ils demandent votre accord avant chaque appel (case « Demander avant chaque utilisation » cochée par défaut), ne sont jamais proposés aux tâches planifiées et ne reçoivent pas la clé OpenRouter. Stop n'interrompt pas un appel MCP déjà lancé ; sans réponse, il échoue au bout de 60 s.
- Écoute locale uniquement (voir l'avertissement en haut).

## Sauvegarde

Marion sauvegarde la base et l'espace de travail chaque jour dans `data/backups/` (les 7 dernières sauvegardes automatiques sont gardées, les manuelles jamais supprimées d'office). Dans **Réglages → Sauvegardes** : « Sauvegarder maintenant », « Restaurer » ou « Supprimer ». Une restauration remplace conversations, souvenirs, tâches, réglages et `workspace/`, après avoir sauvegardé l'état actuel (type « avant restauration ») pour pouvoir revenir en arrière.

Pour garder une copie hors de la machine, copie le dossier `data/backups/` ailleurs (disque externe, cloud).
