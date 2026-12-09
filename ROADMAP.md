# Roadmap de Marion

Marion est un agent IA personnel **local** (React + Fastify, Node 24, SQLite, OpenRouter). Cette roadmap liste **84 fonctionnalités** : les 51 premières, 31 ajouts (52 à 82), puis les fonctionnalités 83 et 84 ajoutées dans les sections 13 et 14.

**Avancement : 32 / 84 livrées** (marquées ✅ dans les tableaux). Dernières livraisons : **45** budgets mensuels global et par modèle, **67** mémoire par persona.

Les principes restent ceux du projet : tout tourne en local, écoute sur `127.0.0.1` uniquement, coût maîtrisé, aucune donnée envoyée ailleurs qu'au modèle choisi.

## Légende

| Priorité | Sens | Effort | Sens |
|---|---|---|---|
| **P0** | Indispensable, à faire d'abord | **S** | Moins d'une journée |
| **P1** | Forte valeur | **M** | 1 à 3 jours |
| **P2** | Confort / bonus | **L** | Plus de 3 jours |

## Déjà en place

Conversations en streaming, choix du modèle, coloration du code, copie et export, thème clair / sombre, images jointes, dictée et lecture vocale, outils (fichiers, web, mémoire, tâches, tâches planifiées, notifications), objectifs autonomes, suivi de consommation avec plafond journalier, réglages, PWA, démarrage automatique sous Windows.

---

## 1. Conversations et chat

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 1 | ✅ Recherche plein texte | Chercher dans toutes les conversations (SQLite FTS5), avec surlignage des résultats. | P0 | M |
| 2 | ✅ Épingler et archiver | Épingler les conversations importantes en haut, archiver les anciennes sans les supprimer. | P1 | S |
| 3 | ✅ Dossiers et étiquettes | Ranger les conversations par projet ou par étiquette colorée. | P2 | M |
| 4 | ✅ Modifier et relancer | Éditer un message envoyé et régénérer la réponse à partir de ce point. | P0 | M |
| 5 | ✅ Régénérer une réponse | Bouton « Régénérer », avec navigation entre les variantes (1/3, 2/3…). | P1 | M |
| 6 | ✅ Branches de conversation | Créer une branche depuis n'importe quel message pour explorer une autre piste (bouton « Brancher » : nouvelle conversation avec l'historique jusqu'à cet échange, l'originale reste intacte). | P2 | L |
| 7 | ✅ Copier et exporter | Copier un message en Markdown ; exporter une conversation en Markdown ou JSON (PDF : à venir). | P0 | S |
| 8 | ✅ Coloration syntaxique | Coloration des blocs de code, bouton « Copier » et nom du langage. | P0 | S |
| 9 | Rendu LaTeX et Mermaid | Formules mathématiques (KaTeX) et diagrammes Mermaid dans les réponses. | P2 | M |
| 10 | ✅ Prompts favoris | Bibliothèque de prompts réutilisables, insérables via `/` dans le composer. | P1 | M |
| 11 | ✅ Personas | Profils (ton, consignes système, modèle, outils autorisés) choisis par conversation. | P1 | M |
| 12 | ✅ Titre et résumé automatiques | Résumé court de chaque conversation, visible au survol dans la barre latérale. | P2 | S |

## 2. Fichiers et documents

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 13 | ✅ Glisser-déposer de fichiers | Déposer PDF, DOCX, TXT, CSV dans le composer ; le texte est extrait et joint. | P0 | M |
| 14 | ✅ Base de connaissances (RAG) | Indexer un dossier local (embeddings + SQLite) et citer les sources dans les réponses (outil `knowledge_search`, index incrémental, recherche par mots-clés et par le sens). | P1 | L |
| 15 | ✅ Explorateur du workspace | Page pour parcourir, prévisualiser, renommer et supprimer les fichiers de `workspace/`. | P1 | M |
| 16 | ✅ Éditeur intégré | Ouvrir un fichier du workspace dans un éditeur avec diff des modifications proposées par Marion (outil `file_propose`, propositions à appliquer ou refuser, diff ligne à ligne). | P2 | L |
| 17 | Analyse de tableurs | Lire CSV / XLSX, calculer des statistiques et générer des graphiques. | P2 | M |
| 18 | ✅ Génération de documents | Créer des fichiers Markdown, DOCX ou PDF à partir d'une demande. | P2 | M |

## 3. Outils et intégrations

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 19 | ✅ Client MCP | Brancher des serveurs MCP (Model Context Protocol) pour ajouter des outils sans coder. | P0 | L |
| 20 | Exécution de code en bac à sable | Exécuter du JavaScript ou Python isolé (sans réseau, limité au workspace). | P1 | L |
| 21 | Agenda | Lire et créer des événements via un fichier ICS local ou CalDAV. | P2 | M |
| 22 | E-mail (lecture seule) | Résumer la boîte de réception via IMAP ; tout envoi demande une confirmation. | P2 | L |
| 23 | Flux RSS | Suivre des flux et recevoir un résumé quotidien. | P2 | M |
| 24 | Météo et actualités | Outils simples pour la météo locale et les titres du jour. | P2 | S |
| 25 | Presse-papiers | Lire ou écrire le presse-papiers sur demande explicite. | P2 | S |
| 26 | Captures d'écran | Joindre une capture de l'écran ou d'une fenêtre pour poser une question dessus. | P2 | M |
| 27 | Webhooks entrants | Déclencher un objectif depuis un script local (`curl` sur `127.0.0.1`). | P2 | S |
| 28 | ✅ Gestion des outils | Page pour activer / désactiver chaque outil et voir son historique d'appels. | P1 | S |
| 51 | ✅ Telegram | Discuter avec Marion depuis Telegram (long polling, sans port ouvert) : appairage par code, approbations par boutons, plafond de coût, notifications et résultats des tâches planifiées, outil `telegram_send`, photos, documents et messages vocaux. | P1 | M |

## 4. Mémoire et autonomie

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 29 | ✅ Mémoire sémantique | Recherche par sens (embeddings) en plus de la recherche par mots. | P1 | M |
| 30 | ✅ Extraction automatique | Proposer de mémoriser les faits importants en fin de conversation (avec validation). | P1 | M |
| 31 | ✅ Plans multi-étapes visibles | Afficher le plan de l'agent, cocher les étapes au fil de l'exécution. | P1 | M |
| 32 | ✅ Validation humaine | Mode « demander avant d'agir » pour les outils sensibles, avec boutons Approuver / Refuser. | P0 | M |
| 33 | Reprise après erreur | Relancer une exécution autonome interrompue depuis la dernière étape réussie. | P2 | M |
| 34 | ✅ Routines quotidiennes | Modèles prêts à l'emploi : briefing du matin, revue de la semaine, rappel de tâches. | P1 | S |

## 5. Voix et multimodal

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 35 | ✅ Mode conversation vocale | Conversation mains libres avec Gemini Live : sessions éphémères, streaming audio, transcription, appels d’outils, sélection du modèle Gemini 3.8 / Gemini 4 Live, choix de la voix et réglages VAD. Fonctionnement vocal réel et barge-in validés manuellement. Tests backend (151/151), frontend (35/35) et build de production réussis. | P1 | M |
| 36 | ✅ Choix de la voix | Choisir la voix, la vitesse et la langue de lecture. Réglages dans la section « Lecture » (voix du navigateur, vitesse 0,5×–2×, langue), enregistrés sur l'appareil. | P2 | S |
| 37 | ✅ Génération d'images | Créer des images via un modèle compatible OpenRouter (réglage « Génération d'images »), affichées dans le chat. Outil `generate_image`, fichiers dans `images/`, coût compté. Hors conversations Telegram. | P2 | M |

## 6. Interface et expérience

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 38 | ✅ Thème clair / sombre / auto | Bascule de thème qui suit le système par défaut. | P0 | S |
| 39 | Palette de commandes | `Ctrl+K` pour tout faire au clavier : naviguer, créer, chercher, changer de modèle. | P1 | M |
| 40 | Raccourcis clavier | Nouvelle conversation, conversation suivante / précédente, arrêter la génération… | P1 | S |
| 41 | Couleur d'accent personnalisable | Choisir sa couleur d'accent et la densité de l'interface. | P2 | S |
| 42 | ✅ Tableau de bord d'accueil | Page d'accueil : tâches du jour, prochaines exécutions, dépense du jour, suggestions. | P1 | M |
| 43 | Internationalisation | Interface en français et en anglais, langue détectée automatiquement. | P2 | M |
| 44 | Accessibilité renforcée | Audit WCAG 2.2, navigation clavier complète, annonces lecteur d'écran du streaming. | P1 | M |

## 7. Coûts, données et sécurité

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 45 | ✅ Budgets par modèle et par mois | Plafonds mensuels, alertes à 50 / 80 / 100 % et estimation avant envoi. | P1 | S |
| 46 | Routage intelligent des modèles | Modèle économique pour les tâches simples, modèle puissant pour les tâches complexes. | P2 | M |
| 47 | Modèles locaux | Utiliser Ollama ou LM Studio en plus d'OpenRouter, pour un mode 100 % hors ligne. | P1 | M |
| 48 | ✅ Sauvegarde et restauration | Sauvegarde planifiée de `data/` et `workspace/`, restauration en un clic depuis les réglages. | P0 | M |
| 49 | Chiffrement de la base | Chiffrer `marion.db` au repos, déverrouillage par phrase de passe au démarrage. | P2 | L |
| 50 | Journal d'audit | Historique consultable de chaque appel d'outil (qui, quoi, quand, résultat). | P1 | S |

## 8. Conversations et productivité (ajouts)

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 52 | Recherche dans une conversation | `Ctrl+F` dans le fil ouvert, avec navigation entre les occurrences. | P1 | S |
| 53 | Messages épinglés | Épingler un message précis d'une conversation pour le retrouver vite. | P2 | S |
| 54 | Dupliquer une conversation | Copier une conversation, avec ou sans son historique. | P2 | S |
| 55 | Mode lecture | Affichage épuré pour relire une longue conversation, avec sommaire des questions posées. | P2 | S |
| 56 | Brouillons persistants | Le texte non envoyé est conservé par conversation, même après rechargement. | P1 | S |
| 57 | Corbeille des conversations | Conversations supprimées récupérables pendant 30 jours. | P1 | S |
| 58 | Export PDF | Exporter une conversation en PDF (format annoncé « à venir » dans la section 1). | P2 | M |

## 9. Outils et intégrations (ajouts)

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 59 | Recherche web avec sources | Outil de recherche web qui cite les pages consultées, avec leurs liens. | P1 | M |
| 60 | Export vers Obsidian | Écrire une note Markdown dans un dossier de coffre Obsidian choisi. | P2 | S |
| 61 | Traduction | Traduire un texte ou un fichier du workspace sans quitter la conversation. | P2 | S |
| 62 | Calculatrice et conversions | Outil de calcul et d'unités sûr (sans exécution de code arbitraire). | P1 | S |
| 63 | Résumé de vidéo | Résumer une vidéo YouTube à partir de sa transcription, lorsqu'elle existe. | P2 | M |
| 64 | Génération de QR codes | Créer un QR code à partir d'un texte ou d'un lien, enregistré dans `images/`. | P2 | S |
| 65 | Icône de zone de notification | Accès rapide depuis la barre des tâches Windows : ouvrir Marion, lancer ou arrêter une tâche. | P2 | M |
| 66 | Raccourci global | Raccourci système (par exemple `Ctrl+Alt+M`) pour ouvrir Marion ou démarrer la dictée. | P1 | S |

## 10. Mémoire et autonomie (ajouts)

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 67 | ✅ Mémoire par persona | Chaque persona a sa propre mémoire, avec possibilité de partager des souvenirs. | P2 | M |
| 68 | Souvenirs temporaires | Donner une date d'expiration à un souvenir, qui disparaît ensuite. | P2 | S |
| 69 | Évaluation des réponses | Pouce haut / bas sur chaque réponse, pour comparer les modèles et les personas. | P1 | S |
| 70 | Budget par objectif | Plafond de tokens et de coût propre à chaque objectif autonome. | P1 | S |
| 71 | Notification de fin d'objectif | Notification système avec résumé quand un objectif autonome se termine ou échoue. | P1 | S |
| 72 | Workflows réutilisables | Enregistrer une suite d'étapes validées et la relancer en un clic. | P2 | L |

## 11. Interface, sécurité et qualité (ajouts)

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 73 | Consultation hors ligne | Mise en cache de l'historique pour le lire sans connexion dans la PWA. | P2 | M |
| 74 | Coûts par persona et par outil | Tableau de bord qui ventile la dépense par persona, par outil et par modèle. | P1 | S |
| 75 | Mises à jour de l'application | Vérifier et installer les nouvelles versions de Marion depuis les releases GitHub. | P1 | M |
| 76 | Clés API chiffrées | Stocker les clés (OpenRouter, Gemini, Telegram) avec le chiffrement du système (Windows DPAPI via `safeStorage`) plutôt qu'en clair. | P0 | S |
| 77 | Verrouillage par code | Verrouiller l'interface après une période d'inactivité, avec code à 4 à 6 chiffres. | P2 | S |
| 78 | Tests de bout en bout | Scénarios Playwright sur le parcours principal : créer une conversation, envoyer, exporter. | P1 | M |
| 79 | Mise en page mobile | Interface adaptée aux petits écrans, barre latérale repliable. | P1 | M |
| 80 | Mode concentration | Masquer la barre latérale et les notifications pour se concentrer sur la conversation. | P2 | S |
| 81 | Performances locales | Mesurer le délai avant le premier jeton et le temps des outils, affichés dans les réglages. | P2 | S |

---

## Phases

### Phase 1 — Fondations (P0) — 9 / 9 ✅ terminée
Les essentiels qui rendent Marion fiable au quotidien :
**1** recherche, **4** modifier et relancer, **7** export, **8** coloration du code, **13** glisser-déposer, **19** client MCP, **32** validation humaine, **38** thème clair / sombre, **48** sauvegarde.

### Phase 2 — Productivité (P1, effort S / M) — 14 / 19
**2, 5, 10, 11, 15, 28, 29, 30, 31, 34, 35, 39, 40, 42, 44, 45, 47, 50, 51**.
Reste : **39** palette de commandes, **40** raccourcis clavier, **44** accessibilité renforcée, **47** modèles locaux, **50** journal d'audit.

### Phase 3 — Puissance (P1, effort L) — 1 / 2
**14** base de connaissances ✅, **20** exécution de code.

### Phase 4 — Confort et extensions (P2) — 7 / 21
**3, 6, 9, 12, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 33, 36, 37, 41, 43, 46, 49**.

### Phase 5 — Ajouts (sections 8 à 12, items 52 à 82) — 1 / 31
- **P0 (à faire en premier)** : **76** clés API chiffrées.
- **P1** : **52, 56, 57, 59, 62, 66, 69, 70, 71, 74, 75, 78, 79, 82 (en cours)**.
- **P2** : **53, 54, 55, 58, 60, 61, 63, 64, 65, 67 ✅, 68, 72, 73, 77, 80, 81**.

## Critères de « terminé »

Chaque fonctionnalité est livrée avec :
- des tests (Vitest côté web et côté serveur) ;
- le respect des garde-fous existants (workspace isolé, plafond de coût, écoute locale) ;
- une mise à jour du `README.md` si elle ajoute un outil, une variable ou un réglage ;
- une interface accessible au clavier et lisible en thème clair comme sombre.


## 12. Navigation et intelligence Web (ajout)

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 82 | En cours — Navigateur intégré et recherche approfondie | Navigateur Electron isolé pilotable par Marion, outils de navigation dans les conversations Desktop, reprise d'un onglet depuis le message d'origine dans un panneau latéral, recherche multi-requêtes avec déduplication, corroboration et consultation des sources. Restent à livrer : progression et annulation propagée, workflow commun chat/voix, ouverture contrôlée des sources sélectionnées et durcissement sécurité/performance. | P1 | L |

## 13. Telegram et pilotage mobile

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 83 | En cours — Menu Telegram interactif | Tableau de bord par boutons inline : nouvelle conversation, reprise des conversations récentes, état de la session, dépenses, interruption et aide. Enregistrement des commandes natives Telegram ; actions réservées à la discussion privée appairée. | P1 | M |

## 14. Auto-amélioration

| # | Fonctionnalité | Description | Prio | Effort |
|---|---|---|---|---|
| 84 | En cours — Auto-amélioration récursive et évolution autonome | Boucle autonome d’observation, diagnostic, expérimentation isolée, évaluation, adoption contrôlée, rollback et apprentissage récursif. Autonomie FULL sans validation humaine ordinaire ; contrôles automatiques, budgets, sandbox, audit et kill switch invariants. | P1 | L |

**État d’implémentation de la fonctionnalité 84**

- 84.1 — Fondations persistantes : schéma SQLite, cycles, transitions, budgets et journal d’audit immuable.
- 84.2 — Observabilité : agrégation des erreurs, durées, usages, coûts et résultats d’orchestration, sans lecture des contenus privés.
- 84.3 — Diagnostic : comparaison de fenêtres temporelles, détection à seuils explicites et création d’objectifs mesurables. Tests ajoutés, exécution encore à effectuer.
- 84.4 — Planification orchestrée : génération de plans structurés à partir des objectifs mesurables et des rôles d’une équipe existante ; aucun outil n’est exposé et aucune exécution n’est déclenchée. Les critères sont recollés côté serveur aux métriques de l’objectif et les coûts sont imputés au budget du cycle.
- Tests ajoutés pour le plan structuré, les sorties invalides, les critères falsifiés, le budget et l’absence d’exécution d’agents. Exécution encore à effectuer.
- 84.5 — Contrat du laboratoire et refus sûr : limites de ressources plafonnées, validation des entrées, contrat de capacités du fournisseur OS et exécuteur fail-closed. Aucun runtime OS n’étant configuré/vérifié, aucune exécution de code n’est autorisée à ce stade. Tests ajoutés, exécution encore à effectuer.
- 84.6 — Évaluation comparative déterministe : validation des mesures, seuils issus du plan serveur, tailles minimales d’échantillons, contrôle de non-régression, résultat immuable et audit. Aucun appel LLM ni adoption automatique. Tests ajoutés, exécution encore à effectuer.
- 84.7 — Gestion des candidats et rollback : seuls les candidats évalués positivement sont proposés ; les artefacts sont validés et limités ; le code ne peut pas être adopté automatiquement ; adoption limitée à un espace de staging SQLite isolé (`improvement_settings`) avec snapshot et rollback transactionnel. Aucun réglage runtime n’est modifié. Tests ajoutés, exécution encore à effectuer.
- 84.8 — Contrôle durable de l’ordonnanceur : pause par défaut, budgets globaux journalier et mensuel, claim atomique d’un cycle, kill switch à verrouillage et reset explicite qui laisse l’ordonnanceur en pause. Le tick est une primitive appelée explicitement par l’hôte ; aucun timer ni exécuteur récursif n’est encore branché. Tests ajoutés, exécution encore à effectuer.
- 84.9 — Interface de supervision : page dédiée, budgets, cycles, expériences, candidats, déploiements, métriques, audit, pause/reprise et kill switch. Création de cycle, réservation manuelle et rollback exposés dans l’interface. La page indique explicitement que le tick ne lance pas encore le pipeline et que le staging ne modifie pas le runtime.
- 84.10 — Worker hôte de diagnostic : démarrage/arrêt avec le serveur, tick périodique uniquement lorsque l’ordonnanceur est explicitement activé, diagnostic agrégé sur 24 h, clôture si aucun signal n’est détecté et mise en pause si des objectifs apparaissent. Les cycles interrompus au redémarrage sont suspendus sans reprise automatique. Aucun LLM, outil, code ou déploiement n’est exécuté par ce worker. Tests ajoutés, exécution encore à effectuer.
- 84.11 — Planification des objectifs depuis l’interface : exposition des équipes existantes dans l’overview, sélection d’une équipe, génération d’un plan structuré et aperçu des étapes/risques. Les plans sont enregistrés en expériences en attente, sans exécution d’agents ni d’outils. Une protection empêche les plans pendants en doublon pour un même objectif ; test ajouté. La planification vérifie aussi l’état de l’ordonnanceur, les budgets globaux et le kill switch avant tout appel modèle.
- 84.12 — Cohérence du cycle expérimental : la comptabilisation des coûts et l’évaluation acceptent désormais un cycle diagnostique suspendu ; staging non-code soumis aux mêmes contrôles pause/kill switch/budgets ; migration append-only avec index unique partiel garantissant une seule expérience queued/running par objectif (les doublons historiques sont conservés en `rejected`). Tests ajoutés pour ces invariants.
- 84.13 — Liaison immuable candidat/évaluation : un artefact doit être proposé et figé avant son évaluation ; migration SQLite append-only ajoute `candidate_sha256`, indexe l’unicité du candidat proposé et interdit la modification ou la suppression de l’artefact après évaluation. L’évaluateur enregistre le hash de l’artefact effectivement associé ; le staging recalcule et compare ce hash avant toute adoption. Tests ajoutés pour l’absence de candidat, l’immutabilité et la détection d’une altération. Limite explicite : les snapshots de mesures restent fournis à l’évaluateur et ne sont donc pas encore des preuves issues d’un benchmark de confiance.
- 84.14 — Frontière de benchmark côté hôte : nouvelle table `improvement_benchmark_runs` pour conserver suite, empreinte SHA-256 du dataset, fournisseur, snapshots et hash du candidat ; fournisseur injectable uniquement par l’hôte (`AppDeps`), jamais depuis HTTP. Route de lancement non-code fail-closed, revalidation du kill switch et de l’empreinte du candidat après exécution, évaluation limitée aux preuves persistées correspondant au hash du candidat. Les snapshots arbitraires transmis à l’évaluateur ne sont plus acceptés. Le kill switch bloque également proposition de candidat, benchmark, évaluation et staging. Provenance des benchmarks exposée dans l’overview et le tableau de bord. Aucun fournisseur concret n’est installé par défaut : l’exécution reste bloquée tant que l’hôte n’en configure pas un.
- 84.15 — Premier runner hôte opérationnel pour les candidats `prompt` : suite fixe versionnée `marion-prompt-following-v1` de 20 cas (sorties exactes, calculs, langue et traitement d’une instruction citée non fiable). Baseline = persona active au lancement ; candidat = `payload.content` ou `payload.prompt`. Les deux passent par le même modèle configuré, température 0, sans outils. Le serveur calcule `quality.exact_match_rate` et `quality.error_rate` (20 échantillons), au lieu de recevoir des métriques calculées par le fournisseur. Persistance immuable du hash dataset, modèle, hash baseline et hash candidat ; coûts et tokens enregistrés par appel, kill switch et budgets revérifiés entre appels, surcoût réel reporté dans la dépense du cycle même s’il dépasse le plafond, exécutions concurrentes du même benchmark empêchées. Le runner est installé au démarrage de MarionIA. Le tableau de bord permet de figer un candidat prompt depuis un plan en attente, lancer le benchmark puis l’évaluation ; l’expérience passe à `completed` après benchmark réussi. Limite : suite étroite de suivi d’instructions, pas une mesure générale de qualité ; seuls ces deux indicateurs sont supportés et les résultats des modèles distants ne sont pas strictement reproductibles bit à bit.
- 84.16 — Premier benchmark déterministe des stratégies d’orchestration : fournisseur hôte `marion-host-strategy-replay-v1`, suite fixe versionnée `marion-orchestration-policy-replay-v1` (12 scénarios simples, standards et complexes), baseline liée aux limites actuelles (8 membres, 3 tours d’arbitrage, 12 étapes/agent), candidat strictement limité à `maxMembers` (1–8), `maxArbitrationRounds` (1–3) et `maxStepsPerAgent` (1–12). Le serveur calcule le taux de réussite des scénarios, une mesure de capacité consommée (unités abstraites, non monétaires) et la couverture de validation du schéma des scénarios, qui reste obligatoire et non configurable. Le planificateur impose trois critères serveur (réussite 100 %, capacité au plus égale à la baseline 104 unités/scénario, validation du dataset 100 %) ; l’UI permet de figer un candidat stratégie, lancer le replay et l’évaluer depuis un plan en attente. Aucun appel LLM dans le runner, outil, agent, fichier ou changement runtime ; fournisseur composé installé par l’hôte, HTTP ne choisit pas le fournisseur. **Limite majeure :** il s’agit d’un replay déterministe du contrat de stratégie, pas encore d’une exécution du véritable moteur d’orchestration. Les unités de capacité sont un proxy, pas une mesure de latence, de coût réel ou de consommation en production. L’intégration réelle d’une stratégie candidate dans un replay du moteur, puis la mesure de scénarios métier réels, reste à faire.
- 84.17 — Replay du constructeur réel de plans d’orchestration : extraction de `buildOrchestrationPlan`, désormais partagé par la simulation utilisateur et le benchmark. Les 12 scénarios appellent ce même constructeur avec des équipes synthétiques de huit membres ; le candidat borne réellement le snapshot d’équipe, les tours d’arbitrage et le nombre maximal d’étapes inscrit dans le plan. L’exécution confirmée consomme aussi la limite d’étapes enregistrée dans le plan, plafonnée à 12 côté hôte. Le replay valide le contrat du plan via le validateur JSON Schema déjà utilisé par l’orchestration et calcule les unités de capacité depuis le plan produit. Aucun agent, modèle, outil, conversation ou effet externe n’est lancé. **Limite :** il s’agit d’un replay réel du chemin de planification et du contrat d’exécution, pas d’une exécution des agents ni d’une mesure de latence/coût réel ; les scénarios métier restent synthétiques. Tests ajoutés, exécution et build à confirmer.
- 84.18 — Extension métier du replay de stratégies : suite versionnée de 18 scénarios dans six domaines (support, revue de code, recherche, planification, analyse de données et documentation), avec tâches, priorités et rôles requis propres à chaque scénario. Les équipes synthétiques sont ordonnées par rôle attendu ; le score de réussite vérifie désormais la présence de tous les rôles requis dans le snapshot réellement produit, en plus des tours et étapes nécessaires. La validation du schéma reste mesurée séparément. Échantillon minimal porté à 18 pour les trois critères. Aucun agent, modèle, outil ou effet externe n’est exécuté ; les unités de capacité restent un proxy déterministe. Tests ajoutés, exécution et build à confirmer.
- 84.19 — Robustesse du replay de stratégies à l’ordre des scénarios : nouvelle suite versionnée `marion-orchestration-policy-replay-v2`. Chaque baseline et candidat sont rejoués dans trois permutations fixes (rotations et ordre inversé) en plus de l’ordre canonique ; le runner calcule `orchestration.order_stability_rate` et le planificateur exige une stabilité de 100 % sur les trois permutations. Les critères existants de réussite métier, capacité proxy et validation de contrat restent inchangés. Cette vérification détecte une éventuelle dépendance à l’ordre de parcours, mais les répétitions réutilisent les mêmes scénarios et le même constructeur déterministe : elles ne constituent ni des échantillons statistiques indépendants, ni une estimation de variance ou un intervalle de confiance. Aucun modèle, agent, outil ou runtime live n’est exécuté. Tests ajoutés, exécution et build à confirmer.
- 84.20 — Premier benchmark métier de configuration, limité au réglage `temperature` (0–2) : suite fixe versionnée `marion-temperature-quality-v1` de 12 tâches courtes, exécutée avec le même modèle et les mêmes entrées sur la température de référence puis la température candidate (24 appels au total). Le runner calcule `temperature.exact_match_rate` et `temperature.error_rate` côté serveur ; les critères hôte imposent respectivement au moins 80 % de correspondances exactes et au plus 20 % d’erreurs, avec 12 observations pour chaque mesure et contrôle de non-régression par l’évaluateur. L’interface permet de saisir la température candidate, de figer le candidat, puis de lancer le benchmark et l’évaluation via la chaîne de preuves immuables. Kill switch, budgets de cycle/journaliers/mensuels, journal d’usage et audit des dépassements sont contrôlés au fil des appels. Le modèle, les outils, les permissions et les autres réglages ne peuvent pas être modifiés par ce runner ; le staging reste isolé dans `improvement_settings` et ne change pas la configuration live. Les résultats restent sensibles à la variabilité du modèle distant et ne constituent pas une mesure générale de qualité. Tests ajoutés, exécution et build à confirmer.
- Reste à faire : benchmark métier des autres réglages avec contrats dédiés, véritables répétitions statistiques indépendantes sur des exécutions stochastiques contrôlées, isolation plus forte des expériences de prompts, runtime OS isolé audité pour le code, adoption réelle des réglages validés, reprise explicite des cycles suspendus et récursivité après déploiement validé.
