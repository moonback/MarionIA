# Audit applicatif MarionIA — 7 décembre 2026

## Périmètre et méthode

Audit statique du dépôt `moonback/MarionIA`, branche de référence `main` au commit `32944d9c85318fd62e92da0249425f91172b64e5`. Le travail est isolé sur `feature/sidebar-conversations-audit`.

Architecture observée : application locale React 19 / TypeScript 7, API Fastify 5, SQLite via `node:sqlite`, et shell Electron. Le dépôt contient aussi les tests Vitest backend et frontend, les workflows GitHub Actions, la documentation et les scripts de packaging.

Cet audit est fondé sur la lecture des points d'entrée, des modules conversations/DB/routes, de la sidebar, de l'application React, des API frontend, des flux SSE, du README et des roadmaps. Les tests et le build ne sont pas déclarés exécutés dans cet audit statique.

## Synthèse

MarionIA possède déjà un périmètre fonctionnel riche : conversations en streaming, outils, mémoire, RAG, personas, projets, équipes d'agents, tâches planifiées, Telegram, Gemini Live, coûts, sauvegardes, navigateur Electron et plusieurs espaces de travail.

Les fondations de persistance des conversations sont cohérentes : identifiant stable, dates de création/mise à jour, canal, persona, projet, épinglage, archivage, dossier, étiquette et résumé. La recherche combine les titres et les messages via SQLite FTS5, avec normalisation des accents et extraits surlignés.

Le principal manque visible dans la navigation n'est pas l'absence de fonctionnalités de gestion, mais leur faible lisibilité : la liste présente essentiellement le titre, alors que le modèle possède davantage de métadonnées utiles. L'état opérationnel d'une conversation (génération, attente d'approbation, erreur, terminée, activité distante/non lue) n'est pas un champ persistant ni un état partagé exposé à la sidebar.

## Architecture et flux

- `web/src/App.tsx` porte la navigation, la sélection de conversation, le chargement de la liste, les notifications, l'état Telegram et la session vocale globale.
- `web/src/components/Sidebar.tsx` porte la navigation, la recherche, les archives, le classement, le renommage, l'épinglage et la suppression.
- `web/src/api.ts` centralise les appels HTTP du client.
- `server/src/routes/conversations.ts` expose liste, recherche, création, détail, variantes, branchement, mise à jour et suppression.
- `server/src/conversations.ts` contient les opérations SQL et la recherche FTS5.
- `server/src/db.ts` utilise des migrations append-only et active WAL ainsi que les clés étrangères.
- `server/src/events.ts` et `web/src/hooks/useEvents.ts` assurent les événements SSE. À ce jour, l'événement conversationnel partagé est principalement `conversation_updated`, destiné au rechargement après une modification externe (ex. Telegram).
- `web/src/components/ChatView.tsx` garde localement `busy` pendant le streaming ; cet état n'est donc pas directement disponible dans la sidebar.

## Points solides

1. **Séparation des responsabilités** : UI React, API Fastify, persistance SQLite et intégration Electron sont distinctes.
2. **Historique** : messages persistés, variantes de réponse et branchement d'une conversation sans altérer l'originale.
3. **Recherche** : index FTS5 alimenté par triggers, suppression cohérente à la suppression d'un message, prise en compte des archives et des accents.
4. **Organisation** : épinglage, archivage, dossiers et étiquettes déjà présents côté API, DB et UI.
5. **Événements** : SSE avec reconnexion native et rafraîchissement après reconnexion.
6. **Couverture de tests** : suites backend et frontend nombreuses, avec tests dédiés aux migrations, à la recherche, aux routes, aux flux, à la voix et aux fonctionnalités métier.
7. **Documentation** : README détaillé, roadmap fonctionnelle et notes de conception.

## Lacunes et risques à traiter

### Sidebar et navigation

- La liste de conversations affiche surtout le titre ; la date de dernière activité, le résumé et le canal ne sont pas suffisamment exploitables visuellement.
- Les conversations sont séparées entre épinglées, récentes et dossiers, mais sans regroupement temporel lisible (aujourd'hui, hier, 7 derniers jours, plus anciennes).
- La recherche avancée est dans une palette séparée ; les filtres rapides (toutes, épinglées, Telegram, par projet, archivées) ne sont pas visibles en permanence.
- La navigation des espaces est en partie reléguée dans un menu de pied de sidebar, ce qui réduit la découvrabilité.
- L'état réduit de la sidebar et plusieurs préférences UI sont locaux au composant ; vérifier la cohérence de persistance et le comportement responsive.
- Les exécutions autonomes sont actuellement masquées dans le code de la sidebar alors qu'une prop `jobConvs` est fournie.
- Les actions destructives sont confirmées, mais la suppression est immédiate et définitive. La corbeille 30 jours de la roadmap n'est pas implémentée dans les routes et le schéma observés.

### Suivi d'état des conversations

- `Conversation` contient `updatedAt`, mais pas de statut opérationnel.
- `ChatView` possède `busy` localement. Le backend ne diffuse pas d'événements explicites de démarrage/fin/erreur de génération à destination de la sidebar.
- Les événements SSE ne constituent pas encore un flux de présence/activité complet par conversation.
- Il faut distinguer les états réellement observables (génération, attente d'approbation, erreur, session vocale active, dernier message distant) des états déduits ou persistés. Ne pas afficher un statut « terminé » ou « non lu » sans source fiable.

### Données et cohérence

- Les changements de titre et de classement ne mettent pas nécessairement à jour `updated_at`; cette colonne ne doit donc pas être considérée comme preuve universelle d'une activité utilisateur récente sans vérifier tous les chemins d'écriture.
- Le listing de conversations est trié par épinglage puis `updated_at`; les conversations archivées sont chargées à la demande.
- La recherche inclut les conversations archivées et les titres, mais la palette n'expose pas de filtres/catégories.
- Les suppressions de conversations entraînent la cascade des messages et variantes ; ajouter une corbeille nécessite une migration et une politique de purge explicite, pas seulement une modification visuelle.

### Qualité, sécurité et livraison

- La documentation affirme que l'application est locale et écoute sur loopback ; toute évolution doit conserver cette frontière et ne pas introduire d'écoute réseau externe.
- Les clés API doivent rester côté serveur ; les changements UI ne doivent jamais exposer les secrets.
- Les opérations de conversation doivent continuer à utiliser les validations de routes et les transactions SQLite existantes.
- La suite complète et le build doivent être exécutés après les changements. Les résultats précédemment validés sur la fonctionnalité vocale constituent une référence historique, pas une preuve du HEAD courant.

## Direction proposée pour la sidebar

1. En-tête clair avec marque, action nouvelle conversation, recherche et réduction.
2. Navigation principale mieux hiérarchisée, sans cacher les espaces les plus utilisés dans un menu générique.
3. Barre de filtres rapides : toutes, épinglées, Telegram et éventuellement conversations de projet.
4. Liste organisée par épinglées, aujourd'hui, hier, 7 derniers jours, plus anciennes et dossiers.
5. Ligne de conversation enrichie : titre, extrait/résumé, dernière activité formatée, canal et étiquette ; états opérationnels uniquement si leur source est fiable.
6. Menu d'actions cohérent : renommer, déplacer/classer, épingler, archiver, dupliquer/brancher si disponible, supprimer ou restaurer.
7. Vue archives dédiée et recherche qui conserve le contexte de navigation.
8. Responsive, navigation clavier, focus visible, libellés accessibles, thèmes clair/sombre et prise en charge des longues listes.

## Plan d'exécution proposé

- **P0 — Cartographier et préserver** : confirmer le contrat des routes, les champs du modèle et les comportements existants ; ne pas casser les raccourcis, menus, archives, recherche ou classement.
- **P1 — Refonte visuelle et ergonomique** : hiérarchie, filtres, regroupements temporels, informations de contexte, navigation mobile et état vide/chargement/erreur.
- **P1 — Suivi opérationnel** : ajouter des événements SSE explicites de génération et d'approbation si le besoin est confirmé ; agréger l'état dans App et le transmettre à la sidebar. Ne pas persister un état transitoire qui peut être reconstruit.
- **P2 — Cycle de vie complet** : corbeille et restauration 30 jours, uniquement avec migration, routes, purge et tests dédiés si retenu.
- **Validation** : tests ciblés frontend/backend, tests de routes et migrations, tests responsive/accessibilité, puis `npm test` et `npm run build`.

## Hors périmètre de cet audit

Aucune modification de `main`, aucune fusion, aucun changement de secrets ou de configuration utilisateur. Les changements de code doivent rester sur `feature/sidebar-conversations-audit`.
