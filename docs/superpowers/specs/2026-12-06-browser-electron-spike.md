# ADR — Spike Electron Browser Host / CDP

- Date: 2026-12-06
- Branch: `feature/browser-web-intelligence`
- Status: **décision technique provisoire — validation runtime requise**
- Scope: Phase 0 du chantier Browser & Web Intelligence

## Contexte

MarionIA utilise Electron `^45.6.1`. Le processus principal démarre Fastify puis affiche l'interface React dans une `BrowserWindow`. Les liens HTTP(S) sont actuellement délégués au navigateur système. Il faut ajouter un navigateur visible et pilotable par Marion sans dupliquer l'état du navigateur.

## Constat documentaire

1. Electron fournit `WebContentsView`, une vue native créée et positionnée par le processus principal. Elle expose son `webContents`, qui permet de charger et contrôler la page. Une vue peut être intégrée à la fenêtre principale et chaque onglet peut posséder son propre WebContents.
2. Chaque `webContents` expose un objet `debugger` permettant d'attacher le débogueur et d'envoyer des commandes CDP avec `debugger.sendCommand(method, params)`.
3. Playwright `connectOverCDP` attend un endpoint CDP Chromium (HTTP/WebSocket) au niveau navigateur. L'API `webContents.debugger` d'Electron est une interface CDP attachée à un WebContents, pas à elle seule un endpoint navigateur standard.
4. Le protocole CDP expose les commandes nécessaires au premier périmètre : `Page`, `Runtime`, `DOM`, `Accessibility` (selon disponibilité/version Chromium). Le processus principal peut donc cibler directement le WebContents affiché, sans ouvrir un deuxième navigateur.
5. Electron précise que `WebContentsView` n'est pas un élément DOM : son placement doit être synchronisé par le processus principal avec les dimensions de l'interface. Cela impose une API de layout explicite entre React et le main process.

## Décision proposée

**V1 : Electron WebContentsView + adaptateur CDP natif Electron**, sans Playwright attaché au navigateur.

- Le processus Electron main crée et détient chaque `WebContentsView`.
- Chaque vue est créée avec une partition dédiée et des options de sécurité explicites.
- Le Browser Host associe un `tabId` Marion à un `webContents.id` interne ; l'ID Electron n'est jamais choisi par le modèle.
- Le service envoie des commandes via `webContents.debugger.sendCommand` après vérification que l'onglet est vivant et autorisé.
- L'adaptateur encapsule les commandes CDP strictement nécessaires : navigation et événements, lecture DOM, extraction de texte, éléments accessibles, clic/saisie/scroll et capture à la demande.
- Les commandes CDP génériques ne sont jamais exposées à l'API Fastify ni aux outils LLM.
- Les actions DOM seront construites sur des IDs éphémères de snapshot et revalidées au moment de l'action.
- Les événements CDP inattendus, détachements et crashs sont remontés au BrowserManager.
- Pas de port de débogage distant global, pas d'endpoint CDP sur le réseau, pas de preload privilégié dans les pages distantes.

### Pourquoi ne pas choisir Playwright dans le premier spike ?

Playwright est excellent pour les navigateurs qu'il lance ou auxquels il se connecte via son endpoint CDP. Pour cette architecture, Electron doit conserver le contrôle direct de chaque WebContentsView et de sa session. Ouvrir un navigateur Playwright distinct briserait l'exigence de session partagée. Exposer un port de débogage global pour rendre Playwright connectable ajoute une surface d'attaque et complique l'association des targets.

Playwright pourra rester utilisé pour les tests E2E et les tests d'acceptation sur l'application, mais pas comme propriétaire du navigateur V1.

## Prototype runtime à exécuter avant de déclarer Phase 0 terminée

Ce document est un audit documentaire du dépôt et des API publiques. Le harness de test a été ajouté au dépôt, mais aucun binaire Electron n'a été exécuté dans cet environnement. Les points suivants restent donc **non validés** et bloquent la clôture de Phase 0 :

- [x] Ajouter un harness isolé créant deux `WebContentsView` dans une fenêtre Electron de test (`electron/spikes/browser-cdp/`).\n- [ ] Exécuter le harness et valider le comportement runtime (voir [runbook](./2026-12-06-browser-electron-spike-runbook.md)).
- [ ] Charger une page HTTPS de test dans cette vue.
- [ ] Attacher `view.webContents.debugger` (version CDP compatible) et envoyer `Runtime.evaluate`.
- [ ] Lire un titre/URL/texte DOM et vérifier qu'ils correspondent à la page réellement visible.
- [ ] Exécuter un clic et une saisie sur un formulaire local de test, vérifier le changement visuel dans la même vue.
- [ ] Créer deux vues/onglets et vérifier l'isolation des cibles et la cohérence de l'état.
- [ ] Tester navigation, redirection, popup refusée, fermeture et détachement debugger.
- [ ] Vérifier que les commandes CDP ne sont pas interrompues par DevTools utilisateur (un seul client debugger peut être attaché selon l'état Electron).
- [ ] Exécuter les mêmes tests dans le build Windows packagé.
- [ ] Vérifier les permissions et la partition persistante/non persistante choisie.

### Critères de réussite

Le spike est accepté uniquement si :
1. le contenu visible et le contenu interrogé sont le même WebContents ;
2. navigation, lecture et interaction fonctionnent sur cette cible ;
3. aucun second processus Chromium ni synchronisation de cookies n'est nécessaire ;
4. les onglets peuvent être adressés indépendamment ;
5. le fonctionnement est reproductible en build packagé.

Si `webContents.debugger` se révèle insuffisant ou trop conflictuel avec DevTools, deuxième choix : un Browser Host CDP local explicitement restreint, lié uniquement à loopback et protégé par un secret aléatoire éphémère, avec allowlist de targets et fermeture automatique. Ce repli ne doit pas exposer un port configurable publiquement.

## Références techniques

- Electron — WebContentsView : https://www.electronjs.org/docs/latest/api/web-contents-view
- Electron — WebContents et debugger : https://www.electronjs.org/docs/latest/api/web-contents
- Electron — Debugger : https://www.electronjs.org/docs/latest/api/debugger
- Electron — Session : https://www.electronjs.org/docs/latest/api/session
- Playwright — connectOverCDP : https://playwright.dev/docs/api/class-browsertype

## Conclusion

L'architecture est techniquement plausible et la meilleure voie V1 est **WebContentsView + CDP via l'API debugger de chaque WebContents**. L'attachement Playwright direct n'est pas retenu comme dépendance runtime. La décision reste provisoire jusqu'à l'exécution du prototype sur les environnements de développement et Windows packagé.
