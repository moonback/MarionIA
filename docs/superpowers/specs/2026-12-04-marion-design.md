# Marion — agent IA personnel autonome et permanent (spec)

Date : 2026-12-04. Carte blanche donnée par l'utilisatrice ; décisions prises ici, à valider à la relecture du plan.

## But

Une app React locale où « Marion » est un agent IA personnel qui :
1. discute (streaming, markdown, images en entrée) avec n'importe quel modèle OpenRouter capable d'utiliser des outils ;
2. agit via des outils (recherche web, lecture de pages, mémoire, tâches, fichiers, planification, notifications) ;
3. se souvient de l'utilisatrice d'une session à l'autre (mémoire long terme, injectée automatiquement) ;
4. travaille seule en arrière-plan (jobs planifiés et « objectifs » lancés depuis l'UI), même navigateur fermé ;
5. tourne en permanence sur le PC Windows (démarrage auto à la connexion, redémarrage si crash).

## Architecture

- **Serveur** `server/` : Node 24 (TypeScript exécuté nativement par type stripping), Fastify 5, SQLite via `node:sqlite` (FTS5 vérifié disponible), `fetch` natif vers `https://openrouter.ai/api/v1`. Écoute **uniquement sur `127.0.0.1:3737`**. Possède la clé API (`.env`), la boucle d'agent, le planificateur, la base.
- **Web** `web/` : React 19 + Vite + TypeScript. En dev, proxy Vite vers le serveur ; en prod, le serveur sert `web/dist`. PWA installable (manifest).
- **Permanence** : le planificateur est une table `jobs` (`next_run_at`) lue toutes les 30 s ; rien en mémoire seulement. Script PowerShell qui crée une tâche planifiée Windows au logon avec redémarrage automatique.

## Fonctionnalités

| Domaine | Détail |
|---|---|
| Chat | Conversations multiples, streaming SSE, arrêt, markdown + code, titres auto, renommer/supprimer, images jointes (modèles vision) |
| Modèles | Liste OpenRouter filtrée sur `supported_parameters` contenant `"tools"`, recherche, prix affichés ; défaut `anthropic/claude-sonnet-5.5`, modèle utilitaire `anthropic/claude-haiku-5.5` |
| Outils agent | `web_search`, `fetch_url`, `remember`, `recall`, `forget`, `task_add`, `task_list`, `task_complete`, `file_list`, `file_read`, `file_write`, `schedule_job`, `list_jobs`, `cancel_job`, `notify` |
| Mémoire | Table + index FTS5 ; les 5 souvenirs les plus pertinents pour le message courant sont injectés dans le prompt système |
| Autonomie | Jobs `once` / `interval` (minutes) / `daily` (HH:MM) ; « objectif » = job `once` immédiat ; résultat enregistré comme conversation + notification |
| Garde-fous | Plafond de 12 étapes par exécution ; plafond de coût journalier (défaut 1 $) qui bloque les exécutions autonomes ; exécutions autonomes sans `file_write`, `schedule_job`, `cancel_job` ; `fetch_url` refuse localhost / IP privées ; fichiers confinés à `workspace/` |
| Coûts | Chaque appel enregistre tokens + `usage.cost` ; tableau de bord par jour et par modèle |
| Notifications | Flux SSE `/api/events` + API Notification du navigateur |
| Voix | Dictée (SpeechRecognition `fr-FR`) et lecture des réponses (speechSynthesis) |
| Réglages | Persona / prompt système, modèle par défaut, modèle utilitaire, température, plafond de coût |
| Pages | Chat, Mémoire, Tâches, Jobs (créer, activer, lancer maintenant, historique), Coûts, Réglages |

## Non-objectifs

Multi-utilisateur, accès distant / authentification (localhost seul), suppression de fichiers par l'agent, exécution de code arbitraire, embeddings vectoriels (FTS5 suffit), app mobile native.

## Règles

- Une erreur d'outil revient au modèle comme résultat d'outil ; elle ne fait jamais planter la boucle.
- Les deltas `tool_calls` streamés sont accumulés par `index` avant exécution.
- Job manqué pendant que le serveur était éteint : exécuté **une seule fois** au démarrage, puis prochaine échéance recalculée depuis maintenant.
- Interface en français.
