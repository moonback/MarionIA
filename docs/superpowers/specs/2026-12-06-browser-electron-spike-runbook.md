# Runbook — exécuter le spike Browser CDP Electron

Branche : `feature/browser-web-intelligence`

Ce prototype est volontairement isolé de l'application Marion : il ne modifie ni `electron/main.mjs`, ni Fastify, ni React. Il utilise deux `WebContentsView` et un serveur HTTP local de fixture pour vérifier le contrôle CDP sur les pages réellement affichées.

## Prérequis

- Node.js compatible avec les dépendances du dépôt (Electron 45 requiert Node.js 22.12+ pour ses outils).
- Dépendances du dépôt installées : `npm ci`.
- Exécution sur le poste Windows cible pour valider le comportement Windows.

## Lancement depuis la racine du dépôt

```bash
npx electron electron/spikes/browser-cdp
```

Le prototype ouvre une fenêtre avec deux vues WebContentsView indépendantes. Les commandes de test sont dans le menu **Browser spike**.

## Scénario de validation

1. **Lecture CDP** — au démarrage, le terminal doit afficher pour TAB-A et TAB-B le titre, l'URL et le marqueur DOM. Vérifier que les marqueurs correspondent au contenu visible.
2. **Cible indépendante** — utiliser Alt+1 puis Alt+2. Chaque vue doit afficher son propre marqueur.
3. **Interaction DOM** — dans le menu, choisir *Run CDP DOM read + type + click*. Le log doit contenir `typed-by-cdp` et `submitted:typed-by-cdp`. Le résultat doit aussi être visible dans la vue active.
4. **Navigation et redirection** — choisir *Test redirect*. L'URL finale doit être `/form?redirected=1` et le log `did-navigate` doit le confirmer.
5. **Popup** — choisir *Test popup denial*. Le log doit indiquer `popup denied`; aucune fenêtre popup ne doit apparaître.
6. **Détachement** — choisir *Detach active debugger*, puis *Reattach active debugger*. Les logs doivent confirmer le détachement. Rejouer l'interaction DOM après réattachement.
7. **DevTools** — ouvrir DevTools pour la vue active, puis vérifier si l'attachement debugger et les commandes CDP restent utilisables. Noter précisément le comportement et les messages d'erreur.
8. **Fermeture** — fermer la fenêtre et vérifier que le processus Electron et le serveur local se terminent sans processus résiduel.

## Test du build Windows packagé

Le harness n'est pas ajouté à la configuration de packaging de production. Il faut donc exécuter séparément le harness installé dans un environnement Electron Windows équivalent, ou créer un paquet de test temporaire qui embarque ce dossier. Ne pas considérer `npm run dist` du produit comme une validation de ce harness.

Consigner : version Windows, version Electron/Chromium, résultat de chaque étape, logs de console et éventuelles erreurs debugger/DevTools.

## Critères d'acceptation Phase 0

- [ ] La page visible et le document lu via CDP sont le même WebContents.
- [ ] Le clic et la saisie modifient la page visible.
- [ ] Les deux vues sont adressables indépendamment.
- [ ] Navigation/redirection et refus de popup sont confirmés.
- [ ] Le cycle attach/detach fonctionne et les erreurs sont maîtrisées.
- [ ] Le comportement avec DevTools est documenté.
- [ ] Le test est reproduit sur Windows packagé.

Aucune Phase 1 (BrowserManager de production) ne doit être déclarée commencée avant validation de ces critères ou décision explicite de déroger au blocage.
