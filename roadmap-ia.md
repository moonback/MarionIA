# Roadmap IA — 20 fonctionnalités et automatisations pour Marion

Chaque fonctionnalité indique ce qu'elle apporte, les modules existants où elle se branche, un effort estimé (S = quelques jours, M = une à deux semaines, L = plus de deux semaines) et les garde-fous à respecter.

Règles communes à toutes les entrées :
- Toute action qui écrit à l'extérieur (envoi, publication, paiement, suppression, modification de fichier) passe par la confirmation existante (`confirmTools`, approbations).
- Chaque appel au modèle est comptabilisé dans le budget (`budget.ts`) et journalisé (`activity.ts`).
- Les contenus externes (web, MCP, fichiers) restent des données, jamais des instructions.

---

## Assistant et conversation

### 1. Briefing quotidien automatique
- **Ce que ça fait** : chaque matin, une tâche planifiée rassemble les tâches du jour et en retard, les notifications non lues, les souvenirs récents et l'état du budget, puis crée une conversation « Briefing du jour ».
- **Pourquoi** : Marion prend l'initiative sans qu'on lui demande.
- **Où ça se branche** : `scheduler.ts`, `tools/jobs.ts`, `routes/dashboard.ts`, notifications.
- **Effort** : S.
- **Garde-fous** : lecture seule ; l'heure et la désactivation se règlent dans les tâches planifiées.

### 2. Extraction de tâches depuis une conversation
- **Ce que ça fait** : après un échange, Marion repère les engagements et les échéances (« je t'envoie le rapport vendredi ») et propose de les créer comme tâches.
- **Pourquoi** : les décisions prises en discussion ne se perdent plus.
- **Où ça se branche** : `chatTurn.ts` (après le tour, comme le titre et le résumé), `tools/tasks.ts`, `MemorySuggestions.tsx` (même modèle de suggestion).
- **Effort** : S.
- **Garde-fous** : aucune tâche créée sans clic de l'utilisatrice.

### 3. Recherche sémantique dans l'historique des conversations
- **Ce que ça fait** : en plus de la recherche par mots-clés, retrouve une conversation par le sens (« la discussion sur le budget vacances »).
- **Pourquoi** : la recherche actuelle échoue dès que la formulation change.
- **Où ça se branche** : `conversations.ts` (`searchConversations`), `knowledge.ts` et `memory_vectors` (même modèle d'embedding, `embeddingModel`).
- **Effort** : M.
- **Garde-fous** : les vecteurs se recalculent quand le modèle d'embedding change, comme pour la base de connaissances.

### 4. Reformulation et traduction en un clic
- **Ce que ça fait** : sous chaque réponse, des actions « plus court », « plus formel », « traduire en anglais » produisent une variante sans toucher à la conversation d'origine.
- **Pourquoi** : rédiger un message prêt à envoyer sans relancer une demande complète.
- **Où ça se branche** : `MessageItem.tsx`, `variants.ts` (affichage de variante), modèle utilitaire.
- **Effort** : S.
- **Statut** : livré — actions « plus court », « plus formel », « traduire en anglais » et « plus clair » disponibles sous les réponses ; la variante reste hors de l'historique d'origine.

### 5. Mode « brainstorm en panel de personas »
- **Ce que ça fait** : pour une question, plusieurs personas (ex. juridique, marketing, technique) répondent chacun, puis une synthèse est produite.
- **Pourquoi** : confronter des points de vue sans créer une équipe complète.
- **Où ça se branche** : `personas.ts`, `agentOrchestration.ts` (coordinateur et synthèse déjà présents), `runs.ts` côté web pour suivre les réponses en parallèle.
- **Effort** : M.
- **Garde-fous** : la synthèse indique les désaccords et ne présente jamais un consensus comme une preuve (règle du coordinateur).

---

## Mémoire et connaissance

### 6. Consolidation automatique de la mémoire
- **Ce que ça fait** : une tâche hebdomadaire repère les souvenirs en double ou contradictoires et propose une fusion ou une correction.
- **Pourquoi** : la mémoire reste fiable à mesure qu'elle grossit.
- **Où ça se branche** : `tools/memory.ts`, `routes/memories.ts`, `scheduler.ts`.
- **Effort** : M.
- **Garde-fous** : aucune suppression sans validation ; l'ancien souvenir reste récupérable.

### 7. Contrôle de qualité de la base de connaissances
- **Ce que ça fait** : signale les documents en doublon, obsolètes (date, mots-clés) ou vides, et propose de les exclure de l'index.
- **Pourquoi** : des réponses appuyées sur de vieux documents sont source d'erreurs.
- **Où ça se branche** : `knowledge.ts` (indexation, `kb_files`), `knowledgeRefs.ts`.
- **Effort** : M.

### 8. Journal de décisions de projet alimenté automatiquement
- **Ce que ça fait** : quand une conversation rattachée à un projet aboutit à une décision, Marion propose de l'ajouter aux décisions du projet.
- **Pourquoi** : le suivi de projet se remplit sans effort.
- **Où ça se branche** : `projects.ts` (`project_decisions`), `chatTurn.ts`.
- **Effort** : S.

### 9. Objectifs suivis avec bilan hebdomadaire
- **Ce que ça fait** : pour un projet, les exigences (`project_requirements`) ont une progression ; un bilan hebdomadaire résume ce qui avance, ce qui bloque et ce qui est en retard.
- **Pourquoi** : garder le cap sur les objectifs sans tout relire.
- **Où ça se branche** : `projects.ts`, `scheduler.ts`, notifications.
- **Effort** : M.

---

## Automatisation et veille

### 10. Veille thématique qui ne notifie que les changements
- **Ce que ça fait** : une tâche planifiée suit des sujets via la recherche web, garde un résumé de référence et n'avertit que lorsqu'il change de façon notable.
- **Pourquoi** : une veille utile sans bruit.
- **Où ça se branche** : `tools/web.ts` (`web_research`), `scheduler.ts`, `diff.ts` pour comparer les versions.
- **Effort** : M.
- **Garde-fous** : les pages lues sont des données non fiables (règle de sécurité web).

### 11. Surveillance de page ou de prix
- **Ce que ça fait** : surveille une URL précise (`fetch_url`) et notifie quand un élément choisi change.
- **Pourquoi** : suivre un prix, une disponibilité ou une mise à jour sans rester devant l'écran.
- **Où ça se branche** : `tools/web.ts`, `scheduler.ts`, `diff.ts`.
- **Effort** : S.
- **Garde-fous** : respecter les limites de fréquence du site ; pas de contournement de bot-détection.

### 12. Déclencheurs par événement
- **Ce que ça fait** : en plus de l'horaire, une tâche peut se lancer quand un fichier apparaît dans le dossier de connaissances, quand un message Telegram contient un mot-clé, ou quand une tâche est terminée.
- **Pourquoi** : des automatisations réactives, pas seulement programmées.
- **Où ça se branche** : `scheduler.ts` (nouveau type de déclencheur), `telegram/bridge.ts`, `knowledge.ts` (surveillance de dossier), `events.ts`.
- **Effort** : M.
- **Garde-fous** : limiter le nombre d'exécutions par heure et respecter le plafond de coût.

### 13. Planificateur de semaine
- **Ce que ça fait** : propose un planning de la semaine à partir des tâches, de leurs échéances et des créneaux libres déclarés.
- **Pourquoi** : transformer une liste de tâches en emploi du temps réaliste.
- **Où ça se branche** : `tools/tasks.ts`, `routes/dashboard.ts`, `scheduler.ts`.
- **Effort** : M.
- **Garde-fous** : le planning est proposé, jamais imposé ; aucune modification de tâche sans accord.

### 14. Connecteurs e-mail et agenda via MCP
- **Ce que ça fait** : modèles de configuration prêts à l'emploi pour des serveurs MCP de messagerie et d'agenda, avec lecture, puis brouillons de réponse.
- **Pourquoi** : Marion agit sur les outils de travail réels.
- **Où ça se branche** : `mcp.ts`, réglages MCP (`McpServers.tsx`).
- **Effort** : M.
- **Garde-fous** : envoi d'e-mail toujours soumis à confirmation ; brouillons seulement par défaut.

---

## Voix et entrée

### 15. Résumé de réunion à partir d'un enregistrement
- **Ce que ça fait** : à partir d'un fichier audio, Marion transcrit, produit un compte rendu structuré (décisions, actions, questions ouvertes) et propose les tâches associées.
- **Pourquoi** : les réunions deviennent des actions suivies.
- **Où ça se branche** : transcription déjà présente dans `telegram/bridge.ts` (à extraire en service partagé), `documents.ts`, `tools/tasks.ts`.
- **Effort** : M.
- **Garde-fous** : informer les participants ; ne pas conserver l'audio plus longtemps que nécessaire.

### 16. Résumé vocal des notifications
- **Ce que ça fait** : en mode vocal, Marion lit les notifications non lues et propose de les traiter.
- **Pourquoi** : gérer les notifications les mains libres.
- **Où ça se branche** : `routes/voice.ts`, `useLiveVoice.ts`, notifications.
- **Effort** : S.

---

## Pilotage, coûts et qualité

### 17. Conseil de modèle par tâche
- **Ce que ça fait** : choisit automatiquement un modèle léger pour les titres, résumés et classements, et un modèle plus puissant pour le raisonnement ; l'utilisatrice voit le choix et peut le changer.
- **Pourquoi** : réduire les coûts sans perdre en qualité là où elle compte.
- **Où ça se branche** : `agent.ts`, `chatTurn.ts`, réglages `defaultModel` et `utilityModel`, `budget.ts`.
- **Effort** : S.

### 18. Rapport de consommation IA
- **Ce que ça fait** : chaque semaine, un résumé des dépenses par modèle et par fonctionnalité, avec une suggestion concrète si un plafond risque d'être dépassé.
- **Pourquoi** : éviter les mauvaises surprises de facturation.
- **Où ça se branche** : `routes/usage.ts`, `budget.ts`, `scheduler.ts`.
- **Effort** : S.

### 19. Retour sur les réponses et amélioration continue
- **Ce que ça fait** : pouce haut ou bas sur chaque réponse ; Marion regroupe les retours négatifs et propose des ajustements de persona ou de règles, à valider.
- **Pourquoi** : améliorer Marion à partir de l'usage réel.
- **Où ça se branche** : `MessageItem.tsx`, nouvelle table de retours dans `db.ts`, `prompts/` (règles versionnées).
- **Effort** : M.
- **Garde-fous** : aucune modification automatique des prompts ; chaque proposition est validée.

### 20. Journal d'activité intelligent et alertes
- **Ce que ça fait** : résume chaque jour les actions de Marion et signale les anomalies : outil qui échoue à répétition, dépassement de budget, tâche planifiée qui ne tourne plus.
- **Pourquoi** : détecter les problèmes avant qu'ils gênent.
- **Où ça se branche** : `activity.ts`, `scheduler.ts`, `budget.ts`, notifications.
- **Effort** : S.

---

## Ordre de réalisation suggéré

1. **Immédiat (effort S, forte valeur)** : 1 (briefing), 2 (extraction de tâches), 17 (conseil de modèle), 20 (journal et alertes).
2. **Ensuite** : 11 (surveillance de page), 16 (résumé vocal des notifications), 18 (rapport de consommation), 4 (reformulation).
3. **Socle commun à construire** : 12 (déclencheurs par événement) et 10 (veille) réutilisent le même planificateur ; le faire une fois.
4. **Plus tard** : 3 (recherche sémantique), 6 (consolidation mémoire), 14 (connecteurs MCP), 15 (réunions), 5 (panel de personas).
