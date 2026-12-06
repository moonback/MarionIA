# Marion

Agent IA personnel local (React + Fastify, Node 24). Tout tourne sur ta machine ; les requêtes de chat passent par OpenRouter et les sessions vocales par Gemini Live.

Fonctionnalités prévues : voir [ROADMAP.md](ROADMAP.md).

> **Sécurité** : Marion écoute uniquement sur `127.0.0.1` et n'a **aucune authentification**. Ne l'expose jamais sur un réseau (pas de redirection de port, de tunnel ni de `0.0.0.0`) : quiconque l'atteindrait pourrait lire tes données et utiliser tes outils.
>
> Un contrôle des en-têtes `Host` et `Origin` (hôtes locaux uniquement) protège contre le DNS rebinding et le CSRF.

## Prérequis

- Node.js 24 (le serveur exécute le TypeScript directement).
- Un compte OpenRouter.
- Une clé Google AI Studio pour le mode conversation vocale (facultative).

## Obtenir une clé OpenRouter

1. Crée un compte sur <https://openrouter.ai> et ajoute un peu de crédit.
2. Crée une clé dans « Keys ».
3. Copie `.env.example` en `.env` et renseigne `OPENROUTER_API_KEY=...`. La clé reste côté serveur et n'est jamais envoyée au navigateur.
4. Pour la conversation vocale, renseigne aussi `GEMINI_API_KEY=...` avec une clé Google AI Studio. Cette clé reste côté serveur ; Marion ne l'exige pas au démarrage.

Variables optionnelles : `TELEGRAM_BOT_TOKEN` (voir [Telegram](#telegram)), `MARION_PORT` (défaut 3737), `MARION_DATA_DIR` (défaut `./data`).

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

## Application de bureau (Electron)

Lancer Marion dans une fenêtre Electron depuis le dépôt (utilise le `.env` et le dossier `data/` du dépôt) :

```bash
npm run electron
```

Construire l'installeur Windows :

```bash
npm run dist
```

L'installeur est écrit dans `release/Marion Setup <version>.exe` (et l'app non installée dans `release/win-unpacked/`). Une fois installée, Marion range son `.env`, `data/` et `workspace/` dans `%APPDATA%\Marion` : au premier lancement, crée `%APPDATA%\Marion\.env` avec `OPENROUTER_API_KEY=...` (une fenêtre te l'indique si la clé manque). La variable `MARION_ROOT` permet de pointer ailleurs.

Le port (3737 par défaut) doit être libre : si `npm run dev` ou `npm start` tourne déjà, l'app se ferme sans message. L'installeur n'est pas signé, Windows SmartScreen affichera donc un avertissement.

## Conversation vocale

Dans une conversation, clique sur **Conversation vocale** pour parler à Marion en continu. Le microphone est converti en PCM mono 16 kHz ; Gemini Live renvoie de l'audio PCM 24 kHz. La détection automatique des tours permet les interruptions (barge-in), et les transcriptions des deux côtés sont enregistrées dans l'historique.

Le backend demande à Google un jeton Live éphémère à usage unique, limité à `gemini-3.8-live` et à la configuration de la session. Le navigateur reçoit ce jeton temporaire, jamais `GEMINI_API_KEY`, puis se connecte directement à Google pour réduire la latence. Le jeton permet de démarrer une session pendant une minute et reste valable au maximum 30 minutes. Une nouvelle session nécessite de relancer le mode vocal.

Les outils intégrés autorisés par la persona sont disponibles, à l'exception de ceux qui demandent une approbation. Les serveurs MCP et les outils soumis à confirmation sont exclus du mode vocal tant qu'une validation explicite n'est pas disponible dans cette interface. La facturation Gemini est indépendante du plafond OpenRouter et apparaît sur le compte Google.

## Telegram

Discute avec Marion depuis ton téléphone. Marion **va chercher** tes messages chez Telegram (long polling) : aucun port n'est ouvert, aucun webhook ni tunnel, le serveur reste sur `127.0.0.1`. Seule connexion ajoutée : HTTPS sortant vers `api.telegram.org`.

1. Dans Telegram, écris à **@BotFather** : `/newbot`, choisis un nom et un identifiant, copie le jeton. Conseillé : `/setjoingroups` → *Disable* (Marion ignore de toute façon les groupes).
2. Ajoute `TELEGRAM_BOT_TOKEN=...` dans `.env` et redémarre Marion. Le jeton reste côté serveur et n'est jamais écrit dans les journaux.
3. **Réglages → Telegram → Appairer un téléphone** : un code à usage unique s'affiche (valable 10 minutes, 5 essais). Envoie `/start <code>` au bot.

Seules les discussions privées appairées sont servies ; tout autre message est ignoré sans réponse. Chaque discussion est liée à une conversation Marion, visible aussi dans l'interface (icône d'avion en papier), avec les mêmes outils, personas, mémoire et garde-fous.

Commandes : `/nouveau` (nouvelle conversation), `/stop` (interrompre la réponse en cours), `/cout` (dépense du jour), `/aide`.

- Les outils sensibles (`file_write`, `document_create`, `schedule_job`, `cancel_job`, `forget`, et la liste des Réglages) demandent ton accord par des boutons **Approuver / Refuser**. Sans réponse en 10 minutes, ou après `/stop`, l'action est refusée.
- Le plafond de coût journalier est vérifié avant chaque message Telegram : une fois atteint, Marion répond sans appeler le modèle.
- Un seul message traité à la fois par discussion.
- **Photos** : jusqu'à 4 par message (albums regroupés), 5 Mo chacune, si le modèle de la conversation lit les images.
- **Documents** : PDF, DOCX et fichiers texte (CSV, Markdown, code…) jusqu'à 10 Mo ; le texte est extrait sur ton PC et joint au message, comme dans l'interface.
- **Messages vocaux** (2 minutes maximum) : choisis dans **Réglages → Telegram** un modèle OpenRouter qui accepte l'audio au format OGG. Marion affiche la transcription puis répond. La transcription est facturée et comptée dans le plafond. Champ vide = messages vocaux désactivés.
- **Notifications** : les notifications de Marion (résultats des tâches planifiées, outil `notify`, plafond atteint) sont envoyées aux discussions dont la case « Recevoir les notifications » est cochée, 20 par minute au plus. Sous le résultat d'une tâche planifiée, **Continuer ici** reprend cette conversation depuis Telegram.
- Les messages transitent par les serveurs de Telegram, sans chiffrement de bout en bout.
- Erreur « Conflit (409) » dans Réglages : une autre instance de Marion utilise le même bot, ou un webhook est configuré sur ce bot.

## Outils

- Documents : `document_create` écrit un Markdown, un DOCX ou un PDF dans `workspace/` à partir d'un texte en Markdown (titres, listes, paragraphes ; gras et italique retirés). Il demande ton accord, comme `file_write`.
- Fichiers (dossier `workspace/` uniquement) : `file_list`, `file_read`, `file_write`, `file_propose`. `file_propose` ne modifie rien : il dépose une proposition de changement, que tu compares et appliques ou refuses dans l'**éditeur** (onglet Fichiers → aperçu → « Modifier », avec le diff par rapport à la version enregistrée).
- Web : `fetch_url`, `web_search`
- Mémoire : `remember`, `recall`, `forget` (`recall` cherche par mots-clés et par le sens, avec le modèle d'embeddings choisi dans Réglages ; vide = mots-clés seulement)
- Base de connaissances : `knowledge_search` (voir ci-dessous)
- Tâches : `task_add`, `task_list`, `task_complete`
- Tâches planifiées : `schedule_job`, `cancel_job`, `list_jobs` (une fois, intervalle, chaque jour ou chaque semaine ; la page « Planifiées » propose des routines prêtes : briefing du matin, revue de la semaine, rappel de tâches)
- Notifications : `notify`, `telegram_send` (message sur Telegram, disponible quand le bot est actif ; utile dans les routines : « envoie-moi le briefing sur Telegram »)
- Plan : `update_plan` (le plan des tâches en plusieurs étapes, coché au fil de l'exécution au-dessus du champ de saisie)

### Base de connaissances (RAG)

Le plus simple : le bouton **livre** à côté de « Conversation vocale » ouvre la fenêtre d'ajout. Choisissez des fichiers ou un dossier entier (ou glissez-les) : ils sont copiés dans le dossier de la base puis indexés. Sans dossier configuré, ils vont dans `workspace/connaissances/` (inclus dans les sauvegardes) ; un fichier du même nom n'est jamais remplacé (`a (2).md`).

Pour indexer un dossier existant sans le copier : **Réglages → Base de connaissances**, indiquez son chemin complet, enregistrez, puis cliquez sur « Indexer maintenant ». Les documents ajoutés par la fenêtre iront alors dans ce dossier. Marion découpe les documents en passages (textes, Markdown, CSV, code, PDF, Word ; les dossiers cachés et `node_modules` sont ignorés, 10 Mo max par fichier, 5 000 passages en tout) et les indexe dans SQLite, par mots-clés et par le sens avec le modèle d'embeddings de **Modèles et coûts** (obligatoire ici).

En conversation, l'outil `knowledge_search` retrouve les passages utiles ; Marion cite ses sources sous la forme `[1] dossier/fichier.md`. Chaque recherche met d'abord l'index à jour (seuls les fichiers nouveaux ou modifiés sont relus). Changer de dossier efface l'index précédent ; changer de modèle d'embeddings ré-indexe les passages.

À savoir : les passages sont envoyés au modèle d'embeddings (OpenRouter) pour être indexés, et ce coût n'est pas compté dans le suivi de consommation. Le modèle ne peut pas lire d'autres fichiers par cet outil : il ne reçoit que des passages, jamais un chemin à ouvrir.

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
- Telegram : seules les discussions appairées sont servies, le plafond de coût est vérifié avant chaque message et les actions sensibles passent par des boutons d'approbation.
- En conversation, Marion demande votre accord (Approuver / Refuser) avant `file_write`, `schedule_job`, `cancel_job` et `forget` ; la liste se règle dans « Réglages ». Fermer l'onglet ou cliquer sur Stop vaut refus.
- Outils MCP : ce sont des programmes tiers lancés sur votre machine, n'ajoutez que des serveurs de confiance. Ils demandent votre accord avant chaque appel (case « Demander avant chaque utilisation » cochée par défaut), ne sont jamais proposés aux tâches planifiées et ne reçoivent pas la clé OpenRouter. Stop n'interrompt pas un appel MCP déjà lancé ; sans réponse, il échoue au bout de 60 s.
- Écoute locale uniquement (voir l'avertissement en haut).

## Sauvegarde

**Réglages → Données → Effacer toutes les conversations** supprime définitivement toutes les conversations (archivées et Telegram comprises). La mémoire, les tâches, la base de connaissances et l'historique des tâches planifiées sont conservés ; faites une sauvegarde avant si vous voulez pouvoir revenir en arrière.

Marion sauvegarde la base et l'espace de travail chaque jour dans `data/backups/` (les 7 dernières sauvegardes automatiques sont gardées, les manuelles jamais supprimées d'office). Dans **Réglages → Sauvegardes** : « Sauvegarder maintenant », « Restaurer » ou « Supprimer ». Une restauration remplace conversations, souvenirs, tâches, réglages et `workspace/`, après avoir sauvegardé l'état actuel (type « avant restauration ») pour pouvoir revenir en arrière.

Pour garder une copie hors de la machine, copie le dossier `data/backups/` ailleurs (disque externe, cloud).
