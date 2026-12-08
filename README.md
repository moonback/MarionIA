<div align="center">

<img src="web/public/banniere.png" alt="Logo de Marion" />


**Ton assistante IA personnelle, qui tourne entièrement sur ta machine.**

Conversations, mémoire, tâches planifiées, documents, base de connaissances, voix et Telegram, dans une seule application locale.

[![Node.js](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)](https://fastify.dev)
[![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)

[Démarrer](#démarrage-rapide) · [Fonctionnalités](#fonctionnalités) · [Captures](#captures-décran) · [Configuration](#configuration) · [Sécurité](#sécurité) · [Feuille de route](ROADMAP.md) · [Roadmap avancée](roadmap-2.md) · [Roadmap IA](roadmap-ia.md)

</div>

---

## Pourquoi Marion

Marion est un agent IA **local** : ton historique, ta mémoire, tes fichiers et tes clés restent sur ton ordinateur. Seules les requêtes nécessaires partent vers le modèle que tu choisis (OpenRouter, ou Gemini pour la voix).

- **Privé par conception** : le serveur écoute uniquement sur `127.0.0.1`, sans authentification, et ne sort jamais de ton poste sans raison.
- **Maîtrise des coûts** : plafond de dépense journalier, budgets mensuels (global et par modèle) avec alertes à 50 / 80 / 100 %, estimation du coût avant envoi, suivi par modèle, et vérification avant chaque appel.
- **Contrôle des actions** : tu définis pour chaque outil s'il doit demander ton accord, être accepté automatiquement ou être interdit.
- **Extensible** : serveurs MCP, outils intégrés, personas et prompts favoris.

## Fonctionnalités

| Domaine | Ce que tu peux faire |
|---|---|
| **Conversations** | Streaming, modifier et relancer un message, régénérer avec des variantes, reformuler une réponse en un clic (plus court, plus formel, plus clair), la traduire en anglais, brancher une conversation, épingler, archiver, rechercher en plein texte, exporter en Markdown ou JSON. |
| **Organisation** | Ranger par **dossier** et par **étiquette colorée** ; titre et **résumé automatiques** affichés au survol dans la barre latérale. |
| **Équipes d’agents** | Créer manuellement des équipes de 1 à 8 agents ou décrire un objectif en langage naturel pour obtenir une proposition d’équipe générée par l’IA, modifiable avant enregistrement ; définir rôles, consignes, modèles, outils et contrats JSON versionnés ; simuler puis confirmer les missions ; confronter des personas et suivre les exécutions dans une file persistante priorisée. |
| **Espaces de projet** | Créer un projet manuellement ou décrire son objectif en langage naturel pour obtenir une configuration initiale générée par l’IA (nom, description, consignes, modèle et outils autorisés), modifiable avant enregistrement ; renommer, archiver et supprimer des projets ; regrouper conversations, tâches et documents ; suivre décisions, exigences et historique. Les espaces disposent d'un contexte isolé et d'une navigation par onglets. Dans le champ de message, `#Nom du projet` ajoute le contexte du projet à la discussion. |
| **Saisie** | Glisser-déposer de PDF, DOCX, TXT et CSV ; prompts favoris avec `/` ; documents de la base de connaissances avec `@` ; génération d'image avec le bouton ✨ (description, style, couleurs, ambiance et format facultatifs) ou en tapant `image=<description>`. |
| **Documents** | Marion crée des fichiers **Markdown, DOCX ou PDF** (PDF mis en page : titre, filets, pieds de page). Ouverture et téléchargement directement dans le fil. |
| **Fichiers** | Explorateur du `workspace/` : parcourir, prévisualiser, renommer, supprimer. **Éditeur intégré** avec diff : Marion propose des modifications, tu les compares et les appliques ou les refuses. |
| **Mémoire** | Souvenirs recherchés par mots-clés **et par le sens** (embeddings) ; Marion propose de mémoriser les faits importants, tu valides. Chaque souvenir est **partagé** ou **propre à une persona** : une persona ne voit que les souvenirs partagés et les siens. |
| **Base de connaissances** | Indexation d'un dossier local (texte, Markdown, code, PDF, Word, CSV), recherche hybride, réponses avec sources citées `[1]`. |
| **Tâches** | Liste de tâches, plan multi-étapes visible pendant l'exécution, routines quotidiennes prêtes à l'emploi. |
| **Planification** | Tâches planifiées (une fois, intervalle, chaque jour, chaque semaine) avec notifications et résultat dans une conversation. |
| **Accueil** | Tableau de bord : tâches du jour, prochaines exécutions, dépense du jour, suggestions. |
| **Voix** | Conversation vocale en continu avec Gemini Live (interruptions, transcription des deux côtés). |
| **Telegram** | Discuter depuis ton téléphone : appairage par code, approbations par boutons, photos, documents et messages vocaux. Aucun port ouvert. |
| **Outils** | Recherche web simple et approfondie (`web_search`, `web_research`), lecture de pages, navigateur intégré Electron pilotable par Marion, génération d'images, notifications et serveurs **MCP**. Page de gestion, historique des appels et politique d'autorisation configurable par outil. |
| **Personnalisation** | Personas (ton, consignes, modèle, outils autorisés, mémoire propre), thème clair / sombre / automatique, lecture vocale réglable. |
| **Coûts** | Plafond journalier, budgets mensuels global et par modèle (alertes à 50 / 80 / 100 %), estimation avant envoi, consommation par jour et par modèle, sauvegardes planifiées et restauration en un clic. |
| **Plateformes** | Navigateur, application installable (PWA), application de bureau Electron, démarrage automatique sous Windows. |

## Captures d'écran

<table>
  <tr>
    <td align="center"><img src="screenshots/conversation-desktop.png" alt="Conversation" width="100%"/><br/><sub><b>Conversation</b></sub></td>
    <td align="center"><img src="screenshots/accueil-desktop.png" alt="Accueil" width="100%"/><br/><sub><b>Accueil</b></sub></td>
    <td align="center"><img src="screenshots/projets-desktop.png" alt="Projets" width="100%"/><br/><sub><b>Projets</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="screenshots/equipes-d-agents-desktop.png" alt="Équipes d’agents" width="100%"/><br/><sub><b>Équipes d’agents</b></sub></td>
    <td align="center"><img src="screenshots/navigateur-desktop.png" alt="Navigateur" width="100%"/><br/><sub><b>Navigateur</b></sub></td>
    <td align="center"><img src="screenshots/memoire-desktop.png" alt="Mémoire" width="100%"/><br/><sub><b>Mémoire</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="screenshots/prompts-desktop.png" alt="Prompts" width="100%"/><br/><sub><b>Prompts</b></sub></td>
    <td align="center"><img src="screenshots/personas-desktop.png" alt="Personas" width="100%"/><br/><sub><b>Personas</b></sub></td>
    <td align="center"><img src="screenshots/fichiers-desktop.png" alt="Fichiers" width="100%"/><br/><sub><b>Fichiers</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="screenshots/outils-desktop.png" alt="Outils" width="100%"/><br/><sub><b>Outils</b></sub></td>
    <td align="center"><img src="screenshots/taches-desktop.png" alt="Tâches" width="100%"/><br/><sub><b>Tâches</b></sub></td>
    <td align="center"><img src="screenshots/taches-planifiees-desktop.png" alt="Tâches planifiées" width="100%"/><br/><sub><b>Tâches planifiées</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="screenshots/activite-desktop.png" alt="Activité" width="100%"/><br/><sub><b>Activité</b></sub></td>
    <td align="center"><img src="screenshots/consommation-desktop.png" alt="Consommation" width="100%"/><br/><sub><b>Consommation</b></sub></td>
    <td align="center"><img src="screenshots/reglages-desktop.png" alt="Réglages" width="100%"/><br/><sub><b>Réglages</b></sub></td>
  </tr>
</table>

<sub>Captures générées avec `npm run screenshots` (viewport 1440 × 1000).</sub>

## Architecture

```mermaid
flowchart LR
  UI["Interface React<br/>web/"] -- "HTTP · SSE<br/>127.0.0.1" --> API["Serveur Fastify<br/>server/"]
  EL["Application Electron<br/>electron/"] --> API
  API --> DB[("SQLite<br/>data/marion.db")]
  API --> FILES["workspace/ · images/ · documents/"]
  API --> OR["OpenRouter<br/>chat · embeddings · images"]
  API --> MCP["Serveurs MCP<br/>stdio"]
  API --> TG["Telegram<br/>long polling"]
  UI -. "jeton éphémère" .-> GL["Gemini Live<br/>voix"]
```

Le serveur et l'interface sont séparés, mais l'interface est servie par le serveur. Les clés API ne quittent jamais le serveur : le navigateur ne reçoit qu'un jeton temporaire pour la voix.

## Démarrage rapide

**Prérequis** : Node.js 24 et un compte [OpenRouter](https://openrouter.ai).

```bash
npm install
cp .env.example .env        # puis renseigne OPENROUTER_API_KEY
npm run dev                 # serveur + interface en développement
```

Ouvre **<http://127.0.0.1:3737>**.

Pour une exécution de production :

```bash
npm run build
npm start
```

Les journaux vont dans la console et dans `data/marion.log`.

## Configuration

Les variables sont lues dans `.env`, à la racine du dépôt.

| Variable | Obligatoire | Défaut | Rôle |
|---|:---:|---|---|
| `OPENROUTER_API_KEY` | oui | — | Clé OpenRouter (chat, embeddings, génération d'images). |
| `GEMINI_API_KEY` | non | — | Clé Google AI Studio, pour la conversation vocale. |
| `TELEGRAM_BOT_TOKEN` | non | — | Jeton du bot Telegram ([voir ci-dessous](#telegram)). |
| `MARION_PORT` | non | `3737` | Port d'écoute local. |
| `MARION_DATA_DIR` | non | `./data` | Dossier de la base, des sauvegardes et des journaux. |

Les réglages courants (modèles, plafonds de coût journalier et mensuels, personas, autorisations des outils, base de connaissances, serveurs MCP, Telegram) se modifient dans **Réglages**.

> Les clés ne sont jamais écrites dans les journaux et ne sont jamais envoyées au navigateur.

## Applications

### Navigateur et PWA

Ouvre <http://127.0.0.1:3737> dans Edge ou Chrome, puis installe l'application : menu « Applications » › « Installer Marion » (Edge), ou icône d'installation dans la barre d'adresse (Chrome).

### Application de bureau (Electron)

```bash
npm run electron            # lance la fenêtre de bureau depuis le dépôt
npm run dist                # construit l'installeur Windows dans release/
```

Une fois installée, Marion range son `.env`, `data/` et `workspace/` dans `%APPDATA%\Marion`. Au premier lancement, crée `%APPDATA%\Marion\.env` avec `OPENROUTER_API_KEY=...` ; une fenêtre te l'indique si la clé manque. La variable `MARION_ROOT` permet de choisir un autre dossier.

> Le port doit être libre : si `npm run dev` ou `npm start` tourne déjà, l'application se ferme sans message. L'installeur n'est pas signé : Windows SmartScreen affichera un avertissement.

### Démarrage automatique (Windows)

Après `npm run build` et la création de `.env`, dans PowerShell :

```powershell
powershell -ExecutionPolicy Bypass -File C:\chemin\vers\MarionIA\scripts\install-startup.ps1
```

Cela crée la tâche planifiée `Marion` : lancement à l'ouverture de session, sans fenêtre, relancé chaque minute en cas d'arrêt. Pour la retirer :

```powershell
powershell -ExecutionPolicy Bypass -File C:\chemin\vers\MarionIA\scripts\uninstall-startup.ps1
```

## Fonctionnalités détaillées

<details>
<summary><strong>Espaces de projet</strong></summary>

Les espaces de projet regroupent le travail lié à un objectif dans un périmètre dédié.

- **Gestion** : créer, renommer, archiver, restaurer ou supprimer un projet.
- **Tableau de bord** : vue d'ensemble avec indicateurs et activité récente ; navigation par onglets entre conversations, tâches, documents, décisions, exigences, paramètres et journal des changements.
- **Création assistée par IA** : dans la fenêtre de création, décris le projet en langage naturel. Marion propose un nom, une description, des consignes, un modèle et les outils nécessaires à partir des catalogues disponibles. La proposition est préremplie dans le formulaire et reste entièrement modifiable ; rien n’est enregistré sans validation explicite. La génération n’ajoute pas automatiquement de tâches, décisions, exigences ou documents.
- **Consignes et configuration** : définir ou modifier les instructions du projet, le modèle et la liste des outils autorisés.
- **Ressources liées** : associer explicitement des conversations, des tâches et des documents indexés au projet.
- **Décisions et exigences** : consigner les décisions avec leur source ; suivre les exigences par priorité, statut, justification et preuve.
- **Historique** : consulter le journal des changements du projet.
- **Mention dans une discussion** : saisir `#` dans le champ de message, choisir un projet dans les suggestions, puis envoyer. Marion reçoit les consignes, tâches, décisions, exigences et documents associés comme contexte de référence.
- **Isolation** : les conversations de projet n'utilisent pas la mémoire globale ni les outils globaux de fichiers et de tâches planifiées. La recherche documentaire et les outils de tâches restent limités aux ressources du projet.

</details>

<details>
<summary><strong>Équipes d’agents et orchestration</strong></summary>

- **Espace organisé en onglets** : la vue d’ensemble présente les équipes, agents et missions ; les onglets Équipes, Brainstorm, Missions et Contrats JSON séparent la configuration, la confrontation de personas, l’exécution et les formats d’échange.
- **Création assistée par IA** : dans l’onglet Équipes, décris en langage naturel le travail attendu. MarionIA génère une proposition structurée de 2 à 8 agents complémentaires (coordinateur et spécialistes), avec responsabilités, consignes et outils issus du catalogue réellement disponible en mode autonome. La proposition est affichée en aperçu et peut être écartée ou reprise dans le formulaire pour être modifiée ; elle n’est jamais enregistrée automatiquement. L’enregistrement reste une action explicite.
- **Équipes spécialisées** : composer jusqu’à huit agents avec un rôle, des consignes, un modèle facultatif et des outils autorisés. Les outils proposés aux équipes sont limités aux outils disponibles en mode autonome ; les droits effectifs sont l’intersection des autorisations de l’équipe et de l’agent.
- **Contrats JSON** : créer des contrats d’entrée et de sortie versionnés. Les schémas validés couvrent les types simples, objets, tableaux, champs requis et contraintes de base. Les sorties qui ne respectent pas leur contrat sont refusées.
- **Arbitrage** : demander jusqu’à trois tours de contributions et de critiques croisées. La synthèse distingue les accords, les désaccords, les preuves et les limites ; le consensus ne constitue pas une preuve.
- **Simulation** : prévisualiser les agents, modèles, outils et étapes avant exécution. Le plan et la configuration de l’équipe sont figés et signés par empreinte ; seule une confirmation explicite permet de placer la mission dans la file.
- **File de travail** : exécutions persistées, catégories équipe/arbitrage, priorités avec vieillissement pour éviter la famine, concurrence limitée à une mission à la fois et annulation des missions en attente.
- **Historique** : chaque agent travaille dans une conversation distincte ; les résultats et la synthèse du coordinateur sont consultables depuis l’écran Équipes d’agents.
- **Limites actuelles** : un seul worker exécute les missions à la fois ; une mission déjà démarrée ne peut pas être annulée. Les contrats JSON prennent en charge un sous-ensemble documenté de JSON Schema, pas la spécification complète.
- **Validation** : les tests locaux backend (320/320), frontend (66/66) et le build de production ont réussi après les derniers correctifs. Le workflow GitHub Actions reste indisponible pour confirmer ces résultats, car le job échoue sans étapes ni journaux.

</details>

<details>
<summary><strong>Documents et fichiers</strong></summary>

- **Créer un document** : `document_create` écrit un Markdown, un DOCX ou un PDF dans `workspace/`. Il demande ton accord, comme `file_write`. Le Markdown pris en charge : titres (`#`, `##`, `###`), listes (`-`) et paragraphes ; le gras et l'italique sont retirés.
- **Éditer un fichier** : onglet **Fichiers** → aperçu → **Modifier**. L'éditeur affiche le diff par rapport à la version enregistrée et enregistre dans le fichier d'origine (fins de ligne CRLF conservées).
- **Propositions de Marion** : `file_propose` ne modifie rien ; il dépose une proposition qui apparaît avec un badge. Tu la compares, puis tu l'appliques ou la refuses.
- **Explorateur** : parcourir, prévisualiser, renommer et supprimer les fichiers de `workspace/`.

</details>

<details>
<summary><strong>Base de connaissances (RAG)</strong></summary>

Deux façons d'alimenter la base :

1. Le bouton **livre** du chat ouvre la fenêtre d'ajout : les fichiers sont copiés dans le dossier de la base (`workspace/connaissances/` par défaut), sans jamais remplacer un fichier de même nom.
2. **Réglages → Base de connaissances** : indique le chemin d'un dossier existant, enregistre, puis « Indexer maintenant ».

Marion découpe les documents en passages et les indexe dans SQLite, par mots-clés **et** par le sens (modèle d'embeddings choisi dans **Modèles et coûts**). En conversation, `knowledge_search` retrouve les passages utiles et Marion cite ses sources (`[1] dossier/fichier.md`). Tape `@` dans le composer pour citer directement un document : son texte est joint à la demande, sans être stocké dans l'historique.

Limites : 10 Mo par fichier, 5 000 passages au total ; les dossiers cachés et `node_modules` sont ignorés. Les passages sont envoyés au modèle d'embeddings pour être indexés, et ce coût n'apparaît pas dans le suivi de consommation.

</details>

<details>
<summary><strong>Voix (Gemini Live)</strong></summary>

Dans une conversation, **Conversation vocale** permet de parler à Marion en continu. Le micro est converti en PCM mono 16 kHz ; l'audio de retour arrive en PCM 24 kHz. La détection automatique des tours permet les interruptions, et les transcriptions des deux côtés sont enregistrées dans l'historique.

Le serveur demande à Google un **jeton éphémère**, à usage unique et limité au modèle et à la configuration de la session : le navigateur ne reçoit jamais `GEMINI_API_KEY`. Le jeton sert à démarrer une session dans la minute et reste valable 30 minutes au plus ; relance le mode vocal pour en ouvrir une nouvelle.

Les outils autorisés par la persona sont disponibles en vocal, sauf ceux qui demandent une approbation, ainsi que les serveurs MCP et les outils soumis à confirmation. La facturation Gemini est indépendante du plafond OpenRouter.

</details>

<details>
<summary><strong>Telegram</strong></summary>

Discute avec Marion depuis ton téléphone. Marion **va chercher** tes messages chez Telegram (long polling) : aucun port n'est ouvert, aucun webhook ni tunnel. La seule connexion ajoutée est un HTTPS sortant vers `api.telegram.org`.

1. Dans Telegram, écris à **@BotFather** : `/newbot`, choisis un nom et un identifiant, puis copie le jeton. Conseillé : `/setjoingroups` → *Disable*.
2. Ajoute `TELEGRAM_BOT_TOKEN=...` dans `.env` et redémarre Marion.
3. **Réglages → Telegram → Appairer un téléphone** : un code à usage unique s'affiche (valable 10 minutes, 5 essais). Envoie `/start <code>` au bot.

Seules les discussions privées appairées sont servies ; tout autre message est ignoré. Chaque discussion est liée à une conversation visible dans l'interface (icône d'avion en papier), avec les mêmes outils, personas, mémoire et garde-fous.

| Commande | Effet |
|---|---|
| `/menu` | Ouvre le tableau de bord interactif |
| `/nouveau` | Nouvelle conversation |
| `/stop` | Interrompt la réponse en cours |
| `/cout` | Dépense du jour |
| `/aide` | Aide et commandes |

Le menu interactif est également proposé après l’appairage et via le bouton de menu Telegram. Il permet de créer une conversation, reprendre une conversation récente, consulter l’état de la session et les dépenses du jour, interrompre une exécution et afficher l’aide. Les boutons sont réservés à la discussion privée appairée.

- **Photos** : jusqu'à 4 par message, 5 Mo chacune, si le modèle lit les images.
- **Documents** : PDF, DOCX et fichiers texte jusqu'à 10 Mo ; le texte est extrait sur ton PC.
- **Messages vocaux** (2 minutes max) : choisis dans **Réglages → Telegram** un modèle OpenRouter qui accepte l'audio OGG. Champ vide = désactivé.
- **Notifications** : envoyées aux discussions dont la case « Recevoir les notifications » est cochée, 20 par minute au plus.
- Les messages transitent par les serveurs de Telegram, sans chiffrement de bout en bout.
- Erreur « Conflit (409) » : une autre instance de Marion utilise le même bot, ou un webhook est configuré.

</details>

<details>
<summary><strong>Outils intégrés</strong></summary>

| Famille | Outils |
|---|---|
| Documents | `document_create` |
| Fichiers (`workspace/`) | `file_list`, `file_read`, `file_write`, `file_propose` |
| Web | `web_search`, `web_research` (recherches multi-requêtes et sources consultées), `fetch_url` |
| Navigateur (Electron) | `browser_open`, `browser_search`, `browser_list_tabs`, `browser_switch_tab`, `browser_get_page`, `browser_click`, `browser_type`, `browser_press_key`, `browser_scroll`, `browser_back`, `browser_close_tab` |
| Mémoire | `remember`, `recall` (mots-clés et sens), `forget` — limités aux souvenirs partagés et à ceux de la persona de la conversation |
| Base de connaissances | `knowledge_search` |
| Tâches | `task_add`, `task_list`, `task_update`, `task_complete` — chaque ajout, modification ou fin de tâche apparaît en clair dans la conversation |
| Planification | `schedule_job`, `list_jobs`, `update_job` (renommer, changer la consigne ou l'horaire, mettre en pause / reprendre), `cancel_job` — chaque planification, modification ou annulation apparaît en clair dans la conversation, avec la prochaine exécution |
| Notifications | `notify`, `telegram_send` |
| Plan | `update_plan` |
| Images | `generate_image` (modèle choisi dans **Réglages → Génération d'images**) ; depuis le composer, `image=<description>` génère l'image directement, sans passer par le modèle de chat, et l'affiche dans la conversation |

La page **Outils** permet d'activer ou de désactiver chaque outil et d'en voir l'historique d'appels. Le comportement d'autorisation se règle dans **Réglages → Outils et intégrations**. Pour des idées de demandes, vois les [23 exemples de tâches](docs/exemples-de-taches.md).

</details>

<details>
<summary><strong>Serveurs MCP</strong></summary>

Ajoute des outils sans coder en branchant des serveurs [MCP](https://modelcontextprotocol.io) dans **Réglages → Serveurs MCP** : un nom, une commande (`npx`, `uvx`, `node`…), les arguments (un par ligne) et, si besoin, des variables `NOM=valeur`.

Exemple, un accès en lecture à un dossier :

- Commande : `npx`
- Arguments : `-y`, `@modelcontextprotocol/server-filesystem`, `C:\Users\moi\Documents`

Après « Enregistrer », Marion lance le serveur et affiche son état. Ses outils s'appellent `mcp__<serveur>__<outil>`. Seul le transport **stdio** est pris en charge, et seulement les outils. Les outils MCP apparaissent dans la liste des autorisations, comme les outils intégrés.

</details>

## Sécurité

> **Marion n'a aucune authentification.** Elle écoute uniquement sur `127.0.0.1`. Ne l'expose jamais sur un réseau : ni redirection de port, ni tunnel, ni `0.0.0.0`. Quiconque l'atteindrait pourrait lire tes données et utiliser tes outils.

Protections en place :

- **Contrôle des en-têtes** `Host` et `Origin` (hôtes locaux uniquement), contre le DNS rebinding et le CSRF.
- **Confinement** : les outils fichiers n'accèdent qu'à `workspace/` ; les chemins qui sortent du dossier sont refusés.
- **Autorisations par outil** : dans **Réglages → Outils et intégrations**, chaque outil intégré ou MCP peut être configuré sur l'un des trois modes :
  - **Toujours demander (`ask`)** : une confirmation explicite est requise avant chaque exécution.
  - **Accepter automatiquement (`auto`)** : l'outil s'exécute sans demander de confirmation, y compris si une confirmation était auparavant obligatoire.
  - **Interdire (`deny`)** : l'exécution de l'outil est bloquée côté serveur.
  Les réglages sont persistés. En l'absence de règle explicite, Marion conserve le comportement historique de l'outil et les anciens réglages de confirmation.
- **Autonomie** : les tâches planifiées restent limitées aux outils marqués sûrs pour un usage sans surveillance (`autonomousSafe`). Autoriser automatiquement un outil dans une conversation ne le rend pas automatiquement disponible aux tâches planifiées.
- **Plafond de coût** : 1 $ par jour par défaut, vérifié avant chaque appel, Telegram compris. **Budgets mensuels** (facultatifs, 0 = aucun) : un plafond sur le total du mois et un par modèle ; à 100 %, les requêtes concernées sont refusées jusqu’au mois suivant.
- **Limites de boucle** : 12 appels au modèle au maximum par exécution ; les 40 derniers messages seulement sont envoyés.
- **Serveurs MCP** : ce sont des programmes tiers lancés sur ta machine. N'ajoute que des serveurs de confiance. Leurs outils suivent la politique d'autorisation définie individuellement et ne sont jamais proposés aux tâches planifiées par défaut.

## Données et sauvegardes

- Tout est dans `data/` : base SQLite (`marion.db`), journal, sauvegardes. L'espace de travail vit dans `workspace/`.
- Marion sauvegarde la base et `workspace/` chaque jour dans `data/backups/` (les 7 dernières sauvegardes automatiques sont gardées ; les manuelles ne sont jamais supprimées d'office).
- **Réglages → Sauvegardes** : sauvegarder maintenant, restaurer, supprimer. Une restauration remplace conversations, souvenirs, tâches, réglages et `workspace/`, après avoir sauvegardé l'état actuel pour pouvoir revenir en arrière.
- **Réglages → Données → Effacer toutes les conversations** supprime définitivement les conversations (archivées et Telegram comprises). La mémoire, les tâches et la base de connaissances sont conservées.
- Pour garder une copie hors de la machine, copie `data/backups/` ailleurs (disque externe, cloud).

## Développement

### Scripts

| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur (rechargement automatique) et interface Vite |
| `npm run build` | Vérification TypeScript et build de production de l'interface |
| `npm start` | Lance le serveur de production sur `127.0.0.1` |
| `npm test` | Tests du serveur et de l'interface (Vitest) |
| `npm run electron` | Application de bureau depuis le dépôt |
| `npm run dist` | Installeur Windows (`release/`) |
| `npm run screenshots` | Captures de toutes les pages (Playwright, voir `scripts/capture-screenshots.mjs`) |

### Structure du dépôt

```
server/      Fastify + SQLite : routes, agent, outils, Telegram, voix, MCP, tests
web/         React + Vite : pages, composants, styles, tests
electron/    Fenêtre de bureau et installeur
scripts/     Démarrage Windows, captures d'écran
data/        Base, sauvegardes, journal (ignoré par git)
workspace/   Fichiers de Marion (ignoré par git)
docs/        Plans et spécifications de conception
```

### Conventions

- Les migrations de base sont **ajoutées en fin de liste** (`server/src/db.ts`) et jamais modifiées.
- Chaque fonctionnalité livrée s'accompagne de tests (Vitest) et, à chaque fusion dans `main`, `README.md` et `roadmap-ia.md` sont mis à jour pour refléter les fonctionnalités et leur statut réels.
- Les feuilles de route sont [ROADMAP.md](ROADMAP.md) et [roadmap-2.md](roadmap-2.md) : chaque item est numéroté, priorisé et son statut doit refléter la livraison réelle.

## Limites connues

- Le navigateur intégré et ses outils de pilotage sont réservés à l'application de bureau Electron ; la PWA ne fournit pas le contrôle du navigateur.
- Les conversations Telegram n'ont pas encore de résumé automatique.
- La conversation vocale ne propose pas les outils soumis à approbation.

## Licence

Projet personnel, non publié sous licence pour l'instant.
