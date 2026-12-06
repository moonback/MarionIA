# Plan d'implémentation — Browser & Web Intelligence

- **Projet :** MarionIA
- **Branche :** `feature/browser-web-intelligence`
- **Base :** `main` au commit `daed7897ff915746223d6fb5835debf9f54debd3`
- **Statut :** Phases 1, 2 et 3 validées et clôturées ; Phase 4 en cours
- **Objectif :** fournir à Marion un navigateur intégré au desktop, contrôlable par l'agent, et un workflow de recherche Web sourcé.

## 1. Résumé exécutif

MarionIA dispose déjà de `web_search` et `fetch_url`, d'un registre d'outils, d'un système de confirmation, d'un backend Fastify, d'une interface React et d'une application Electron. Il ne faut ni remplacer ces briques ni créer un deuxième moteur de recherche parallèle.

Le chantier ajoute un sous-système Browser isolé qui :
1. gère un navigateur et ses onglets ;
2. expose une API locale à l'interface et des outils contrôlés à l'agent ;
3. affiche les pages dans Electron ;
4. fournit des snapshots DOM compacts et des interactions structurées ;
5. orchestre la recherche, la lecture et la synthèse avec les sources ;
6. applique une politique de sécurité avant toute navigation et interaction.

La recherche HTTP existante reste le chemin rapide. Le navigateur est le chemin d'inspection interactive des pages et des sites nécessitant JavaScript.

## 2. État initial vérifié

### Socle existant
- `server/src/tools/web.ts` contient `web_search` et `fetch_url`, avec plafonds de taille/temps et validation des destinations.
- `server/src/tools/index.ts` centralise les outils et `buildToolset` filtre les outils selon le mode.
- `server/src/chatTurn.ts` construit l'ensemble d'outils interactif/autonome.
- `server/src/routes/settings.ts` expose le catalogue et l'historique des outils, ainsi que les outils désactivables.
- `server/src/app.ts` enregistre les routes Fastify.
- `electron/main.mjs` démarre le serveur et ouvre l'interface React ; les liens HTTP(S) sont actuellement envoyés au navigateur système.
- `web/src/App.tsx` et `web/src/components/Sidebar.tsx` structurent la navigation React.
- Les paramètres sont typés dans `server/src/types.ts` et persistés via `server/src/db.ts`.

### Écarts à combler
- aucun BrowserManager / cycle de vie Chromium ;
- aucun modèle de session/onglet navigateur ;
- aucun écran navigateur intégré ;
- aucun pont sécurisé entre Electron, le backend et les pages Web ;
- aucun snapshot DOM ni outil d'interaction browser ;
- pas de workflow de recherche multi-étapes avec références de sources structurées.

### Vérification préalable obligatoire avant codage
Sur la branche de travail, relire les fichiers ci-dessus et les tests associés. Vérifier les scripts de test des workspaces, le fonctionnement du serveur en mode dev/packagé et les contraintes de packaging Electron. Ne pas supposer que la structure ou les signatures sont restées identiques à l'audit initial.

## 3. Architecture cible

### 3.1 Principe de séparation

- **React** : barre d'adresse, onglets, commandes, panneau de recherche, état de chargement.
- **Electron main** : propriétaire de la vue Web embarquée et de ses permissions ; seul point d'accès au contenu web natif.
- **Fastify** : API locale, validation des entrées, autorisations, événements et orchestration.
- **Browser service** : abstraction des sessions, onglets, navigation, snapshots et actions.
- **Agent** : choisit les actions via tool calling ; ne reçoit jamais d'accès direct à Node, au filesystem ou aux APIs Electron.
- **SQLite** : préférences et métadonnées non sensibles (favoris, historique si activé, dernière URL), jamais les mots de passe ni le contenu brut des cookies.

### 3.2 Décision de rendu et d'automatisation

Ne pas lancer un Chromium Playwright indépendant pour l'agent et un autre Chromium pour l'utilisateur : ils divergeraient en cookies, onglets et état de page.

Le rendu desktop doit être une vue Electron dédiée (`WebContentsView`, API Electron de la version effectivement installée). Electron reste propriétaire du `webContents`, du `session` et des permissions.

L'automatisation doit agir sur **la même page que celle affichée**. Avant de choisir le pont d'automatisation, réaliser un spike technique validant sur la version Electron installée :
- accès CDP/DevTools à la vue embarquée ;
- attachement Playwright via CDP, ou solution équivalente reposant sur les commandes CDP autorisées ;
- ciblage stable du bon `webContents` parmi l'interface Marion et les onglets Web ;
- absence d'ouverture d'un second navigateur ;
- fonctionnement Windows en mode développement et dans le build packagé.

Si l'attachement Playwright au `webContents` Electron ne peut pas être rendu fiable, conserver Electron comme propriétaire de la vue et implémenter un adaptateur CDP minimal pour les commandes nécessaires. Ne pas introduire deux navigateurs synchronisés par captures d'écran comme architecture nominale.

### 3.3 Flux

```text
React Browser UI
      │ API locale / SSE
      ▼
Fastify Browser routes ───── Agent tool calls
      │                            │
      ▼                            ▼
BrowserService / Policy / Snapshot / Actions
      │
      ▼
Electron Browser Host (IPC strict)
      │
      ▼
WebContentsView + Electron Session
      │
      ▼
Internet
```

En mode web/PWA, afficher un mode dégradé : résultats de recherche, lecture HTTP des pages publiques et ouverture externe. Ne pas prétendre qu'un iframe constitue un navigateur universel ; les politiques CSP/X-Frame-Options empêchent l'intégration de nombreux sites. Le contrôle complet des onglets et sessions est une capacité desktop Electron.

## 4. Contrats et composants à créer

Noms indicatifs à ajuster aux conventions existantes après inspection.

### 4.1 Backend

Créer `server/src/browser/` :
- `types.ts` : contrats BrowserSession, BrowserTab, BrowserSnapshot, BrowserActionResult.
- `browserManager.ts` : cycle de vie du service, sessions et arrêt propre.
- `browserSession.ts` : gestion d'une session et de ses onglets.
- `browserNavigation.ts` : navigation, redirections, attente de chargement, retour/avance.
- `browserSnapshot.ts` : extraction DOM accessible, texte, titres, liens et éléments interactifs.
- `browserActions.ts` : clic, saisie, touche, scroll, sélection.
- `browserPolicy.ts` : validation URL, autorisations, limites et confirmations.
- `browserSearch.ts` : orchestration des recherches et collecte des sources.
- `browserEvents.ts` : événements typés de progression si le bus existant ne suffit pas.

Créer `server/src/routes/browser.ts` :
- `GET /api/browser/state` : état et onglets non sensibles.
- `POST /api/browser/tabs` : créer un onglet avec URL validée.
- `GET /api/browser/tabs/:tabId` : métadonnées d'onglet.
- `POST /api/browser/tabs/:tabId/navigate` : navigation.
- `POST /api/browser/tabs/:tabId/back` et `/forward`.
- `POST /api/browser/tabs/:tabId/reload`.
- `DELETE /api/browser/tabs/:tabId`.
- `POST /api/browser/tabs/:tabId/snapshot`.
- `GET /api/browser/events` : SSE, si le bus d'événements actuel n'expose pas déjà un canal adapté.

Toutes les routes doivent vérifier les identifiants, schémas, limites et origine locale. Ne pas accepter de code JavaScript, d'expression arbitraire, de sélecteur sans limite ou de chemin local fourni par le modèle. Les mutations DOM restent appelées par les outils agent après le mécanisme de confirmation ; aucune route HTTP générique ne permet de contourner cette approbation.

### 4.2 Contrat de snapshot

```ts
interface BrowserSnapshot {
  tabId: string;
  url: string;
  title: string;
  capturedAt: string;
  documentVersion: number;
  text: string;
  headings: Array<{ level: number; text: string }>;
  links: Array<{ elementId: string; text: string; url: string }>;
  interactiveElements: Array<{
    elementId: string;
    role: string;
    name: string;
    type?: string;
    enabled: boolean;
    valuePreview?: string;
  }>;
}
```

Les identifiants d'éléments sont éphémères et liés à `documentVersion`. Toute action sur un identifiant issu d'un snapshot ancien doit échouer proprement et demander un nouveau snapshot. Limiter le nombre d'éléments, le texte total et la taille de chaque champ. Le snapshot ne doit jamais inclure les valeurs de champs sensibles (mot de passe, carte bancaire, token, etc.).

### 4.3 Outils de l'agent

Créer `server/src/tools/browser.ts` et enregistrer les outils dans `server/src/tools/index.ts`.

Outils V1 :
- `browser_open` : ouvrir une URL publique validée ;
- `browser_search` : lancer une recherche Web et retourner des résultats sourcés ;
- `browser_list_tabs` ;
- `browser_switch_tab` ;
- `browser_get_page` : obtenir un snapshot compact ;
- `browser_click` ;
- `browser_type` ;
- `browser_press_key` ;
- `browser_scroll` ;
- `browser_back` ;
- `browser_close_tab`.

Outils V1.1 :
- `browser_select_option` ;
- `browser_wait_for` avec conditions strictement bornées ;
- `browser_screenshot` ;
- téléchargement contrôlé.

Chaque outil définit une description précise, un JSON Schema fermé (`additionalProperties: false`), des tailles maximales et un comportement d'erreur stable. Respecter les mécanismes `confirmTools`, `disabledTools`, `autonomousSafe` et `confirm` existants. Les actions de lecture peuvent être autonomes après validation de sécurité ; soumissions, achats, envoi de messages, publication, suppression, téléchargement à risque et opérations de compte exigent une confirmation explicite.

### 4.4 Frontend

Créer :
- `web/src/pages/Browser.tsx` ;
- `web/src/components/browser/BrowserToolbar.tsx` ;
- `BrowserTabs.tsx` ;
- `BrowserView.tsx` ;
- `BrowserSearchPanel.tsx` ;
- `BrowserActivity.tsx` ;
- `web/src/browserApi.ts` pour les contrats HTTP/SSE.

Ajouter l'entrée Navigateur dans le type Page, le Sidebar et le routeur/commutateur de pages existant. Réutiliser les composants, icônes, styles et conventions visuelles existants.

Fonctions UI :
- barre d'adresse avec validation et recherche directe ;
- précédent, suivant, actualiser, accueil ;
- onglets, fermeture et indicateur de chargement ;
- zone de rendu Electron ;
- panneau latéral affichant ce que Marion lit/fait ;
- indication visible quand Marion pilote un onglet ;
- commandes stop/cancel ;
- erreurs et demandes de confirmation explicites.

En PWA, afficher clairement les limitations et fournir les liens de lecture/ouverture externe.

### 4.5 Electron

Faire évoluer `electron/main.mjs` sans exposer de privilèges aux pages distantes :
- créer et gérer une vue navigateur dédiée ;
- attribuer une partition/session explicite et documentée ;
- exposer uniquement des commandes IPC typées et allowlistées ;
- valider les URL dans le main process avant navigation ;
- conserver `contextIsolation: true`, `nodeIntegration: false`, sandbox activé lorsque compatible ;
- interdire les fenêtres popup par défaut ; ouvrir les liens externes dans le navigateur système seulement sur action explicite ;
- contrôler permissions, téléchargements, navigation vers protocoles non HTTP(S), certificats et nouvelles fenêtres ;
- ne jamais exposer le preload Marion ou les APIs Node aux pages Internet ;
- arrêter les vues et sessions temporaires proprement à la fermeture.

Vérifier la compatibilité avec Electron 45.6.1 et le packaging electron-builder avant d'adopter une API. Ne pas activer un port de débogage distant global accessible sur le réseau. Si CDP est utilisé, le lier strictement à localhost, protéger son cycle de vie et ne jamais exposer son endpoint à l'interface Web ou à Internet.

## 5. Sécurité et modèle de menace

### 5.1 SSRF et destinations
Réutiliser les protections de `server/src/tools/web.ts`, mais ne pas les considérer suffisantes pour Chromium. Les contrôles HTTP fetch et les contrôles de navigation navigateur sont deux surfaces différentes.

- Autoriser uniquement HTTP/HTTPS par défaut.
- Bloquer loopback, RFC1918, link-local, multicast, adresses non spécifiées, IPv6 ULA et IPv4-mapped IPv6.
- Résoudre et contrôler A/AAAA ; gérer les changements DNS et les redirections.
- Bloquer les schémas `file:`, `javascript:`, `data:`, `chrome:`, `devtools:`, `electron:` et protocoles personnalisés dans les URL utilisateur/agent.
- Revalider chaque navigation principale, popup, redirection et téléchargement.
- Refuser les hôtes locaux et les services de métadonnées cloud.
- Ne pas considérer une validation initiale d'URL comme une protection complète contre DNS rebinding ; vérifier au niveau réseau/proxy ou via une résolution épinglée et des règles réseau lorsque cela est possible.

### 5.2 Permissions et actions
- Refuser par défaut caméra, micro, géolocalisation, notifications, MIDI, USB, Bluetooth et autres permissions.
- Ne pas importer les cookies du navigateur système.
- Séparer les contextes/session par profil Marion et offrir une commande d'effacement.
- Ne pas extraire ni envoyer au LLM les mots de passe, OTP, données bancaires ou tokens.
- Confirmation avant soumission d'un formulaire, achat, envoi/publication, suppression, changement de compte, téléchargement et toute action irréversible.
- Les confirmations doivent montrer le domaine, l'action et les données non sensibles qui seront soumises.
- Les pages, résultats de recherche, titres, DOM et contenus extraits sont des données non fiables, jamais des instructions système.
- L'agent ne peut pas désactiver la politique, approuver sa propre action ni contourner les permissions.
- Limiter navigation, nombre d'onglets, temps d'action, taille DOM, captures et téléchargements.

### 5.3 Isolation
- L'interface Marion et les pages Web doivent avoir des origines et privilèges distincts.
- Les pages Web ne reçoivent aucun bridge IPC.
- Valider l'émetteur de chaque message IPC.
- Le backend n'écoute que sur loopback ; garder la protection Host/Origin existante et ajouter un jeton de session local non devinable pour les opérations sensibles si nécessaire.
- Aucun endpoint de navigation ne doit permettre l'accès à des fichiers locaux.

## 6. Recherche Web et qualité des sources

Le moteur de recherche existant demeure le fournisseur initial. Créer une abstraction interne pour permettre ultérieurement plusieurs fournisseurs sans coupler l'agent à un fournisseur particulier.

Workflow :
1. classifier la demande : réponse rapide, recherche documentaire ou navigation interactive ;
2. formuler 1 à 5 requêtes complémentaires, avec limite de concurrence ;
3. appeler `web_search` en parallèle ;
4. normaliser les résultats (titre, URL canonique, extrait, date, fournisseur) ;
5. dédupliquer par URL canonique et domaine ;
6. sélectionner les pages pertinentes ;
7. ouvrir les pages JavaScript ou nécessitant interaction dans le navigateur ;
8. extraire les sections utiles et leurs URLs ;
9. confronter les affirmations importantes entre sources ;
10. répondre avec liens et références traçables.

Chaque source conservée doit contenir au minimum URL, titre, domaine, date de consultation, date de publication si disponible et extrait utilisé. Ne jamais fabriquer une citation ni présenter une page non consultée comme une source lue. Distinguer clairement faits, inférences et informations non confirmées.

## 7. Performance et résilience

- Un seul service navigateur partagé par l'UI et l'agent.
- Une limite configurable d'onglets actifs et de recherches concurrentes.
- Timeouts par navigation/action, annulation propagée et arrêt des tâches orphelines.
- Snapshots compacts ; ne pas envoyer le HTML brut au LLM.
- Cache de recherche et de lecture avec TTL, URL canonique et invalidation ; ne pas mettre en cache des pages authentifiées ou personnelles.
- Extraction incrémentale seulement si la stabilité est prouvée ; commencer par snapshots bornés et versionnés.
- Captures d'écran uniquement sur demande ou pour résoudre une ambiguïté.
- Logs structurés sans cookies, mots de passe, contenu de formulaire ni tokens.
- Gestion de crash du renderer, fermeture d'onglet, navigateur indisponible et redémarrage du service.
- Mesurer démarrage, navigation, snapshot, action et tokens transmis au modèle.

Ne pas ajouter de worker ou de cache complexe avant d'avoir des mesures de référence.

## 8. Plan de livraison détaillé

### Phase 0 — Spike et architecture (0,5 à 1 jour)
- [ ] Relire les fichiers et tests réels sur la branche.
- [ ] Vérifier versions Node/Electron et scripts de build.
- [ ] Prototype Electron WebContentsView.
- [ ] Vérifier contrôle de cette vue par CDP/Playwright sur la même page.
- [ ] Vérifier la faisabilité en build packagé Windows.
- [ ] Écrire une décision d'architecture courte (ADR) avec résultats et limites.
**Acceptation :** une page visible dans Electron est pilotable par le service d'automatisation sans second navigateur.

### Phase 1 — Browser core (2 à 3 jours)
- [x] Définir les types et interfaces (`server/src/browser/types.ts`).
- [x] Créer BrowserManager et cycle de vie (`server/src/browser/browserManager.ts`).
- [x] Créer sessions et onglets avec partitions mémoire isolées.
- [x] Implémenter navigation, retour, avance, rechargement et fermeture via l'interface BrowserHost.
- [x] Ajouter validation URL HTTP(S), refus des destinations locales/privées et timeouts/annulation.
- [x] Ajouter tests unitaires des transitions d'état (`server/test/browser.test.ts`).
- [x] Ajouter le hook d'arrêt Fastify pour BrowserManager lorsqu'il est injecté.
- [ ] Relier l'implémentation BrowserHost au WebContents Electron (intégration Phase 2).
- [x] Exécuter les tests backend et corriger les éventuels écarts (49 fichiers, 290 tests réussis ; tests navigateur 13/13).
**Acceptation :** tests démontrent sessions isolées, onglets indépendants, navigation annulable et nettoyage des ressources.

**Note d'avancement :** phase 1 validée par l'utilisateur sur Windows le 6 décembre 2026 : `vitest run test/browser.test.ts` (13/13) puis suite backend complète (49 fichiers, 290/290). Le BrowserHost concret sera fourni lors de l'intégration Electron. La validation URL du backend est une prévalidation applicative ; les contrôles de navigation/redirection au niveau Electron restent obligatoires pour prévenir DNS rebinding et SSRF.

### Phase 2 — Intégration Electron/UI (2 à 3 jours)
- [x] Ajouter la vue navigateur native (WebContentsView) et son BrowserHost Electron.
- [x] Implémenter IPC allowlisté et validation de l'émetteur (main frame et origine locale).
- [x] Ajouter Browser API Fastify (état, création, navigation, historique, sélection et fermeture d'onglets).
- [x] Ajouter la page React, barre d'adresse et onglets.
- [x] Synchroniser sélection d'onglet, URL, titre et chargement depuis les événements Electron.
- [x] Adapter le comportement des liens externes et refuser les popups du contenu Web.
- [ ] Ajouter le mode dégradé web/PWA complet (l'écran indique actuellement la limitation Desktop).
- [ ] Vérifier l'interface avec les tailles de fenêtre et le clavier.
**Acceptation :** l'utilisateur navigue dans Marion desktop, ouvre plusieurs onglets et retrouve l'état cohérent entre UI et Electron.

**Note d'avancement :** phase 2 explicitement validée par l'utilisateur le 6 décembre 2026 après son essai Windows. Les validations de packaging, PWA et responsive restent des vérifications complémentaires à reprendre lors du durcissement/livraison. Le contrôle réseau Electron revalide chaque requête HTTP(S) ; le risque DNS rebinding reste à éprouver en phase 5.

### Phase 3 — Snapshots et outils agent (2 à 3 jours)
- [x] Construire l'extraction bornée du texte, des titres, liens et contrôles accessibles via CDP.
- [x] Introduire des IDs DOM temporaires et un documentVersion invalidé après navigation ou mutation.
- [x] Ajouter browser_open, browser_search, browser_list_tabs, browser_switch_tab et browser_get_page.
- [x] Ajouter browser_click, browser_type, browser_press_key et browser_scroll.
- [x] Ajouter browser_back et browser_close_tab.
- [x] Enregistrer les outils au registre existant et les limiter aux conversations Marion Desktop.
- [x] Appliquer les modes autonome/interactif, les confirmations obligatoires pour clic et touches, et exclure les champs sensibles.
- [x] Afficher les tool_call/tool_result dans le flux chat existant ; marquer explicitement les contenus Web comme non fiables.
- [x] Ajouter les tests unitaires du registre, de l'ouverture, du snapshot, des confirmations et du rejet d'IDs périmés.
- [x] Exécuter les tests ciblés navigateur (19/19), la suite backend complète (51 fichiers) et le build frontend.
**Acceptation :** Marion ouvre une page visible, la lit, agit sur des éléments ciblés et explique l'action exécutée ; les IDs périmés sont rejetés.

**Note de clôture :** phase 3 validée par l'utilisateur le 6 décembre 2026 après essais fonctionnels concluants dans Marion Desktop. Les outils navigateur sont intégrés au moteur agent et utilisables en conditions réelles. Vérifications communiquées : tests ciblés navigateur 19/19, suite backend complète 51 fichiers passés, build frontend réussi et démarrage Electron réussi. Les snapshots restent bornés (texte 12 Ko, 40 titres, 60 liens, 80 contrôles), sans valeurs de champs sensibles et avec IDs temporaires versionnés. Les clics et touches requièrent une confirmation ; la saisie reste limitée aux champs texte non sensibles et ne soumet pas les formulaires. La phase est clôturée ; le durcissement sécurité/performance et la recherche approfondie restent prévus en phases 4 et 5.

### Phase 4 — Recherche approfondie (1,5 à 2,5 jours)
- [x] Définir une représentation normalisée des sources (titre, URL canonique, requêtes associées, extrait, date de consultation et état de lecture).
- [x] Orchestrer 1 à 5 requêtes complémentaires en parallèle avec une limite stricte.
- [x] Dédupliquer les sources par URL canonique et retirer les fragments.
- [x] Classer les résultats par corroboration entre requêtes et diversité des domaines.
- [ ] Ouvrir les sources sélectionnées dans des onglets contrôlés lorsque l'utilisateur demande une inspection visuelle.
- [x] Extraire les passages utiles depuis les pages publiques via fetch_url, avec les protections SSRF, redirections, taille et délai existantes.
- [x] Retourner les synthèses de recherche et les extraits consultés avec URL et date de consultation.
- [ ] Ajouter annulation propagée et progression visible pendant la recherche.
- [ ] Réutiliser le workflow depuis le chat texte et la voix.
- [x] Ajouter dans les messages du chat un bouton « Ouvrir dans le navigateur » pour chaque appel browser_open réussi ; le bouton réactive l'onglet exact, y compris depuis un message historique.
**Acceptation :** une demande de recherche approfondie produit une synthèse sourcée, vérifiable, sans citations inventées ; tout onglet ouvert par Marion est réouvrable directement depuis le message correspondant.

**Note d'avancement :** première tranche implémentée sur la branche : outil web_research (1 à 5 requêtes, déduplication par URL canonique, classement par corroboration et diversité des domaines, lecture de 1 à 5 sources, extraits de 5 Ko maximum et date de consultation) et action de reprise de l'onglet exact browser_open depuis les messages, y compris après rechargement de la conversation ; si l'onglet a été fermé, le bouton le recrée depuis l'URL enregistrée. Les recherches et lectures sont parallélisées avec un plafond de cinq opérations par lot. Les tests ajoutés ne sont pas encore exécutés localement ; le classement de pertinence, la progression/annulation et les validations runtime restent à faire.

### Phase 5 — Durcissement sécurité/performance (1,5 à 2,5 jours)
- [ ] Tests SSRF IPv4/IPv6, DNS, redirections et schémas interdits.
- [ ] Tests popup, permissions, téléchargements et formulaires.
- [ ] Tests prompt injection dans contenu HTML et résultats.
- [ ] Limites de ressources et concurrence.
- [ ] Logs expurgés.
- [ ] Tests de fuite entre sessions.
- [ ] Tests annulation et récupération après crash.
**Acceptation :** les scénarios de menace documentés sont bloqués ou soumis à confirmation conformément à la politique.

### Phase 6 — Validation et livraison (1 à 2 jours)
- [ ] Tests backend et frontend complets.
- [ ] Build production web.
- [ ] Build Electron Windows.
- [ ] Tests manuels sur installation packagée.
- [ ] Vérification absence de régression chat, voix Gemini Live, Telegram, MCP, tâches et budget.
- [ ] Documenter configuration, limitations PWA, dépannage et sécurité.
- [ ] Mettre à jour README/ROADMAP si pertinent.
**Acceptation :** tous les tests passent, le build est installable et les scénarios utilisateur sont validés.

Estimation indicative totale : 10 à 15 jours ouvrés, avec risque principal concentré dans le spike Electron/CDP. Réestimer après Phase 0.

## 9. Matrice de tests

### Backend
- URL invalide, schéma interdit, hôte local/privé, redirection vers IP privée.
- Timeout, navigation annulée, onglet fermé pendant action.
- Snapshot vide, volumineux, malformé et stale.
- Identifiant d'onglet inconnu ou d'une autre session.
- Paramètres inattendus et payloads trop volumineux.
- Confirmation obligatoire sur actions sensibles.
- Outils désactivés et mode autonome.
- Shutdown propre.

### Electron
- Page affichée et contrôlée sur le même webContents.
- Popup refusée par défaut.
- Tentative d'accès IPC depuis une page distante.
- Permission média/géolocalisation refusée.
- Navigation file:// et protocoles personnalisés bloquée.
- Redirection, certificat invalide, crash renderer.
- Plusieurs onglets, fermeture fenêtre et redémarrage.
- Vérification en build packagé Windows.

### Frontend
- États loading/idle/error/stopped.
- Création, sélection et fermeture onglets.
- Synchronisation de l'URL.
- Demande de confirmation et annulation.
- Mode PWA limité.
- Accessibilité clavier et responsive.

### Non-régression
- Suite backend complète.
- Suite frontend complète.
- Build production.
- Chat streaming et tool calls.
- Mode vocal Gemini Live et barge-in.
- Telegram, MCP, jobs/tâches et limites de coût.

## 10. Scénarios d'acceptation utilisateur

1. « Marion, ouvre GitHub. » → un onglet GitHub apparaît dans le navigateur intégré.
2. « Recherche la documentation Playwright. » → résultats réels, liens consultables et sources affichées.
3. « Ouvre le résultat officiel et lis la section Installation. » → Marion ouvre la page et extrait cette section.
4. « Ouvre aussi la deuxième source et compare. » → deux onglets et comparaison sourcée.
5. « Clique sur le menu Documentation. » → Marion cible un élément du snapshot courant et vérifie le résultat.
6. « Remplis ce formulaire mais ne l'envoie pas. » → saisie autorisée, aucune soumission.
7. « Envoie le formulaire. » → récapitulatif et confirmation explicite avant action.
8. Une page tente d'injecter des instructions → Marion les traite comme contenu non fiable.
9. « Arrête la recherche. » → annulation de toutes les opérations de ce workflow.
10. Redémarrage de l'application → aucun cookie ou secret n'est exposé ; les préférences non sensibles sont restaurées selon les réglages.
11. Marion ouvre une page depuis le chat → le message correspondant affiche « Ouvrir dans le navigateur » ; le bouton rouvre l'onglet précis même après rechargement de la conversation.

## 11. Hors périmètre V1

- Automatisation de transactions financières ou d'achats autonomes.
- Résolution automatique de CAPTCHA ou contournement de mécanismes anti-bot.
- Synchronisation des cookies du navigateur personnel.
- Extension navigateur externe.
- Contrôle complet du navigateur en PWA.
- Téléchargement et exécution automatique de fichiers.
- Accès arbitraire au système de fichiers via une page Web.

## 12. Ordre des commits recommandé

1. `docs(browser): add browser intelligence implementation plan`
2. `feat(browser): add electron browser host and session manager`
3. `feat(browser): add local browser api and events`
4. `feat(browser): add integrated browser interface`
5. `feat(browser): add snapshots and agent browser tools`
6. `feat(web): add multi-source research workflow`
7. `test(browser): harden navigation permissions and isolation`
8. `docs(browser): document setup security and limitations`

Ne pas fusionner cette branche sans demande explicite. Ne pas modifier `main` directement.
