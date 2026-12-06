# Roadmap 2 — Évolution avancée de Marion

Cette feuille de route propose **30 nouvelles fonctionnalités** pour faire évoluer Marion au-delà du périmètre défini dans [ROADMAP.md](ROADMAP.md).

Elle est volontairement indépendante : elle ne recopie pas les fonctionnalités déjà présentes dans le produit, celles déjà prévues dans la première roadmap (items 1 à 82), ni les travaux de navigation Web déjà engagés. Les propositions ci-dessous sont des pistes nouvelles, à spécifier puis à valider avant implémentation.

## Principes de conception

- **Local d'abord** : les données, l'orchestration et les contrôles restent sur la machine lorsque cela est possible.
- **Contrôle explicite** : aucune action sensible, publication ou transmission de données sans une autorisation adaptée.
- **Réversible** : toute modification importante doit pouvoir être prévisualisée, annulée ou restaurée.
- **Mesurable** : chaque fonctionnalité doit disposer de critères d'acceptation et de tests automatisés.
- **Progressif** : livrer des fondations fiables avant les fonctions avancées qui en dépendent.

## Légende

| Priorité | Signification | Effort | Estimation |
|---|---|---|---|
| **P0** | Fondation de sécurité ou de fiabilité | **S** | 1 à 2 jours |
| **P1** | Valeur fonctionnelle importante | **M** | 3 à 5 jours |
| **P2** | Évolution avancée | **L** | 6 jours ou plus |

Les estimations sont indicatives et devront être affinées après étude technique. Elles ne constituent pas un engagement de livraison.

---

## 1. Espaces de travail et gestion de projets

<badge color="success">Fonctionnalités 1.1 à 1.5 implémentées — PR #29 fusionnée</badge>

La première section a été implémentée dans MarionIA et fusionnée dans `main` via la [PR #29](https://github.com/moonback/MarionIA/pull/29). Les fonctionnalités ci-dessous sont donc marquées comme livrées sur le plan du code. La validation automatisée complète reste à confirmer : le workflow GitHub Actions `test-and-build` associé à la PR a échoué avant que les tests et le build puissent être considérés comme validés.

### 1.1 — Espaces de projet isolés
**Priorité : P1 · Effort : L · Statut : Livrée (code fusionné)**

**Livré**
- Création, renommage, archivage, restauration et suppression définitive des projets.
- Paramètres propres à chaque projet : consignes, modèle et liste blanche d'outils.
- Association explicite des conversations, tâches et documents indexés.
- Contexte des conversations de projet isolé de la mémoire globale et des outils globaux de fichiers, mémoire et tâches planifiées.
- Recherche documentaire limitée aux documents associés au projet ; les tâches accessibles par les outils sont filtrées au périmètre du projet.
- Migration SQLite additive pour les projets, associations et références de source/preuve.

**Validation restante**
- Confirmer l'ensemble des tests d'intégration et le build de production dans un environnement CI fonctionnel.
- Vérifier les scénarios de non-régression et d'absence de fuite entre conversations globales et projets.

### 1.2 — Tableau de bord par projet
**Priorité : P1 · Effort : M · Statut : Livrée (code fusionné)**

**Livré**
- Tableau de bord affichant les conversations, tâches, documents, décisions et exigences associés.
- Vue d'ensemble avec indicateurs, tâches à terminer, exigences à traiter, décisions proposées et activité récente.
- Navigation compartimentée par onglets : Vue d'ensemble, Conversations, Tâches, Documents, Décisions, Exigences, Paramètres et Journal.
- Mise en page adaptée aux écrans desktop, avec adaptation responsive.

**Validation restante**
- Effectuer une revue visuelle sur plusieurs résolutions et vérifier la navigation avec de grands volumes de données.

### 1.3 — Registre des décisions
**Priorité : P1 · Effort : M · Statut : Livrée (code fusionné)**

**Livré**
- Création et suivi des décisions d'un projet avec description et statut.
- Association facultative à une conversation ou à un document source.
- Consultation du registre depuis l'onglet Décisions du projet.

**Validation restante**
- Vérifier les transitions de statut et la conservation des références sources dans les scénarios de suppression ou de retrait d'association.

### 1.4 — Registre des exigences et critères de validation
**Priorité : P2 · Effort : L · Statut : Livrée (code fusionné)**

**Livré**
- Création d'exigences avec description, priorité et statut.
- Ajout d'une justification et d'une preuve facultative liée à un document, une tâche ou un résultat de test.
- Contrôle serveur imposant une justification avant le passage au statut validé.
- Consultation et mise à jour des exigences depuis l'onglet dédié.

**Validation restante**
- Confirmer par tests automatisés les refus de validation sans justification et les liens de preuve invalides ou supprimés.

### 1.5 — Journal de changements des projets
**Priorité : P2 · Effort : M · Statut : Livrée (code fusionné)**

**Livré**
- Journal des événements associés aux projets, tâches, documents, décisions et exigences.
- Consultation chronologique depuis l'onglet Journal.
- Événements enregistrés côté serveur et non modifiables depuis l'interface.

**Validation restante**
- Vérifier la couverture des événements pour chaque opération et l'absence de possibilité de modification rétroactive via l'API.

### Utilisation des projets dans une discussion

Dans le champ de message, saisir `#` ouvre les suggestions de projets. La sélection insère `#Nom du projet` dans le message. À l'envoi, le serveur ajoute au contexte les consignes, tâches, décisions, exigences et documents associés au projet mentionné.

Cette mention ajoute un contexte de référence ; elle n'élargit pas les autorisations ni le périmètre des outils accessibles à la conversation.

## 2. Agents spécialisés et orchestration avancée

<badge color="success">Implémentée — tests locaux validés</badge>

Les cinq fonctionnalités de cette section sont implémentées dans la branche `feature/specialized-agents-orchestration` et la PR [#30](https://github.com/moonback/MarionIA/pull/30). Après les derniers correctifs, les tests locaux sont tous passés : backend 320/320, frontend 66/66, et build de production réussi. Le workflow GitHub Actions échoue toutefois avant de fournir des étapes ou des journaux ; la CI ne permet donc pas de confirmer indépendamment ces résultats.

### 2.1 — Équipes d'agents spécialisés
**Priorité : P1 · Effort : L · Statut : Implémentée — tests locaux validés**

- Écran **Équipes d’agents** pour créer et consulter des équipes de 1 à 8 agents.
- Chaque agent possède un nom, un rôle, des consignes, un modèle facultatif, des contrats et une liste d'outils.
- Les outils exposés sont limités à ceux disponibles en mode autonome ; les droits effectifs sont l'intersection des autorisations de l'équipe et de celles de l'agent.
- Chaque agent travaille dans une conversation distincte. Les contributions individuelles et la synthèse du coordinateur sont enregistrées.
- Les exécutions utilisent les conversations et les budgets de consommation existants.

**Contrôle de sécurité** : aucun outil non autorisé en mode autonome n'est exposé à un agent d'équipe. Une équipe ne peut pas augmenter les permissions d'un outil.

### 2.2 — Arbitrage entre agents
**Priorité : P2 · Effort : L · Statut : Implémentée — tests locaux validés**

- Jusqu'à trois tours configurables : contribution initiale puis critiques croisées des résultats.
- Synthèse finale du coordinateur avec conclusion, accords, désaccords non résolus, preuves disponibles, hypothèses et limites.
- Les contributions restent attribuées à leur agent source.
- Le prompt de synthèse interdit de présenter un consensus comme une preuve.

### 2.3 — Contrats d'entrée et de sortie des agents
**Priorité : P1 · Effort : M · Statut : Implémentée — tests locaux validés**

- Création de contrats JSON versionnés et immuables : une nouvelle version est créée lors d'une nouvelle publication sous le même nom.
- Validation des types objet, tableau, chaîne, nombre, entier, booléen et null ; propriétés, champs obligatoires, éléments de tableau, longueurs, bornes numériques et interdiction de propriétés supplémentaires.
- Validation du contrat d'entrée avant la création de la simulation.
- Les agents reçoivent le schéma de sortie dans leurs consignes ; une sortie JSON invalide ou non conforme fait échouer la mission plutôt que d'être consommée silencieusement.

### 2.4 — Files de travail et priorités d'exécution
**Priorité : P1 · Effort : L · Statut : Implémentée — tests locaux validés**

- File SQLite persistante avec catégories « équipe » et « arbitrage ».
- Priorités de 0 à 3, avec vieillissement de la priorité effective pour éviter qu'une mission ancienne reste indéfiniment bloquée.
- Un seul worker et une seule mission exécutée simultanément.
- Les missions en attente survivent au redémarrage ; une mission interrompue alors qu'elle était en cours est marquée en échec avec une explication, sans relance silencieuse.
- Annulation possible avant le démarrage (simulation ou attente).
- État, dates, résultats et erreurs consultables dans l'interface.

### 2.5 — Mode simulation avant exécution
**Priorité : P0 · Effort : M · Statut : Implémentée — tests locaux validés**

- La simulation décrit les agents, leurs rôles, modèles, outils autorisés, contrats et tours d'arbitrage.
- Le plan conserve un instantané de la configuration de l'équipe afin qu'une modification ultérieure ne change pas une mission déjà présentée.
- Une empreinte SHA-256 lie la confirmation au plan exact ; un plan modifié ou une empreinte incorrecte est refusé.
- La simulation ne lance aucun agent et n'appelle aucun outil.
- Seule l'action explicite **Confirmer et mettre en file** démarre l'exécution ; les outils exécutés restent limités à la liste autonome autorisée.

**Limites de cette première livraison** : la concurrence est volontairement limitée à un worker ; l'annulation d'une mission déjà démarrée n'est pas proposée. Les contrats couvrent un sous-ensemble contrôlé de JSON Schema, pas l'intégralité de la spécification.

## 3. Fiabilité, contrôle et sécurité

### 3.1 — Protection contre les instructions malveillantes dans les contenus
**Priorité : P0 · Effort : L**

Renforcer l'isolation entre les consignes de Marion et les instructions rencontrées dans des pages Web, documents, e-mails ou résultats d'outils. Ces contenus doivent être traités comme des données non fiables.

**Périmètre**
- Marquer explicitement la provenance et le niveau de confiance des contenus.
- Détecter les demandes intégrées visant à modifier les règles ou à exfiltrer des données.
- Empêcher un document de modifier les autorisations d'un outil.
- Afficher un avertissement lorsque le contenu tente de détourner l'exécution.

**Critères d'acceptation**
- Une instruction contenue dans un document ne peut pas accorder une permission.
- Des tests adversariaux couvrent les documents, pages et sorties d'outils.
- Les contenus cités restent consultables sans être exécutés comme des consignes.

### 3.2 — Prévisualisation des effets de chaque outil
**Priorité : P1 · Effort : M**

Uniformiser la présentation des effets d'un outil avant son exécution : ressource ciblée, type d'opération, données transmises et conséquence attendue.

**Périmètre**
- Définir un résumé d'impact normalisé pour les outils compatibles.
- Afficher les différences avant/après lorsque cela est possible.
- Signaler les actions sans retour arrière.
- Conserver le résumé associé à l'approbation.

**Critères d'acceptation**
- L'utilisateur sait quelle ressource sera modifiée avant de confirmer.
- Le résumé présenté correspond aux paramètres réellement exécutés.
- Les outils qui ne savent pas fournir un aperçu sont explicitement signalés.

### 3.3 — Politiques de confidentialité par destination
**Priorité : P0 · Effort : L**

Permettre de définir quelles catégories de données peuvent être transmises à chaque fournisseur ou service externe. Le contrôle doit être appliqué côté serveur avant l'envoi.

**Périmètre**
- Catégories configurables : données personnelles, secrets, code privé, documents et contenus publics.
- Règles par fournisseur et par type de requête.
- Blocage, avertissement ou autorisation explicite.
- Journal des décisions de politique.

**Critères d'acceptation**
- Une règle de blocage est appliquée avant toute requête réseau.
- Les secrets détectés ne sont jamais ajoutés au journal en clair.
- Les décisions de politique sont testées pour chaque connecteur.

### 3.4 — Détection et masquage des secrets dans les contenus
**Priorité : P0 · Effort : M**

Repérer les clés API, jetons, mots de passe et autres secrets accidentellement présents dans les messages ou fichiers, puis proposer leur masquage avant transmission ou export.

**Périmètre**
- Détection locale par motifs et règles configurables.
- Prévisualisation des éléments détectés.
- Masquage réversible dans une copie destinée à un fournisseur.
- Exclusion des valeurs complètes des journaux.

**Critères d'acceptation**
- La détection ne modifie jamais le fichier source.
- L'utilisateur peut examiner chaque masquage.
- Les tests couvrent les faux positifs et plusieurs formats de secrets.

### 3.5 — Centre de contrôle des autorisations
**Priorité : P1 · Effort : M**

Créer une vue unifiée des autorisations effectives de Marion, en expliquant pourquoi un agent, un espace ou un outil peut ou ne peut pas réaliser une action.

**Périmètre**
- Afficher les règles globales, celles de l'espace et celles de l'agent.
- Montrer la règle qui l'emporte en cas de conflit.
- Proposer un test d'autorisation sans exécuter l'action.
- Historiser les modifications de politique.

**Critères d'acceptation**
- L'interface affiche la décision réellement appliquée par le serveur.
- Les conflits de règles sont explicités.
- Un test d'autorisation n'appelle aucun outil externe.

---

## 4. Données, traçabilité et résilience

### 4.1 — Versions des fichiers du workspace
**Priorité : P1 · Effort : L**

Conserver des versions successives des fichiers modifiés dans le workspace, afin de comparer et restaurer un état antérieur sans dépendre d'un outil externe.

**Périmètre**
- Créer un instantané avant une modification validée.
- Comparer deux versions en texte et, lorsque possible, en métadonnées.
- Restaurer une version comme nouvelle version.
- Définir une politique de conservation et une limite d'espace.

**Critères d'acceptation**
- Une restauration ne détruit pas les versions plus récentes.
- Les instantanés sont associés à l'action qui les a créés.
- Les limites de stockage sont respectées.

### 4.2 — Vérification d'intégrité et réparation de la base
**Priorité : P0 · Effort : M**

Ajouter un diagnostic de santé de la base SQLite et des fichiers gérés par Marion, avec des recommandations de réparation prudentes.

**Périmètre**
- Vérifier l'intégrité SQLite et la cohérence des références.
- Détecter les fichiers manquants ou orphelins.
- Produire un rapport exportable.
- Proposer une réparation après sauvegarde, sans correction silencieuse.

**Critères d'acceptation**
- Le diagnostic est en lecture seule.
- Toute réparation crée un point de restauration préalable.
- Les anomalies détectées et les actions réalisées sont consignées.

### 4.3 — Politique de conservation des données
**Priorité : P1 · Effort : M**

Donner à l'utilisateur le contrôle de la durée de conservation des données par catégorie, au lieu d'appliquer une durée uniforme à toute l'application.

**Périmètre**
- Règles distinctes pour conversations, journaux, pièces jointes, résultats temporaires et traces d'exécution.
- Aperçu du volume qui serait supprimé.
- Exécution manuelle ou planifiée.
- Exclusions explicites pour les éléments épinglés ou conservés.

**Critères d'acceptation**
- Aucune suppression n'a lieu avant activation explicite de la politique.
- Un rapport liste les catégories et volumes concernés.
- Les règles sont testées sur des données anciennes, récentes et exclues.

### 4.4 — Export complet et portable des données
**Priorité : P1 · Effort : M**

Fournir une archive portable contenant les données personnelles de Marion dans des formats documentés, afin de faciliter une migration ou une sauvegarde indépendante.

**Périmètre**
- Export des conversations, paramètres, mémoires, projets et métadonnées.
- Formats ouverts (JSON, Markdown et fichiers originaux).
- Manifeste avec versions de schéma et empreintes des fichiers.
- Option d'exclure les secrets et les données temporaires.

**Critères d'acceptation**
- L'archive peut être inspectée sans Marion.
- Le manifeste permet de détecter un fichier manquant ou altéré.
- Les secrets sont exclus par défaut.

### 4.5 — Assistant de migration de données
**Priorité : P2 · Effort : L**

Accompagner le déplacement de Marion vers un autre ordinateur ou un autre dossier de données, avec vérification préalable de compatibilité et rapport final.

**Périmètre**
- Vérifier les versions de schéma et les prérequis.
- Préparer une archive de migration.
- Détecter les chemins absolus et paramètres dépendant de la machine.
- Vérifier l'intégrité après import.

**Critères d'acceptation**
- La migration ne remplace jamais les données de destination sans confirmation.
- Un rapport liste les éléments importés, ignorés et incompatibles.
- Une migration interrompue peut être reprise ou annulée proprement.

---

## 5. Qualité, observabilité et amélioration continue

### 5.1 — Banc de tests de scénarios d'agent
**Priorité : P1 · Effort : L**

Créer un environnement de scénarios reproductibles pour évaluer le comportement de Marion et de ses agents sur des demandes représentatives, sans utiliser de services payants par défaut.

**Périmètre**
- Définir des scénarios avec entrée, contexte, outils simulés et résultat attendu.
- Exécuter les scénarios sur plusieurs configurations.
- Comparer les résultats et détecter les régressions.
- Produire un rapport lisible et exportable.

**Critères d'acceptation**
- Les scénarios déterministes peuvent tourner en CI.
- Les appels externes sont simulés par défaut.
- Les écarts sont affichés sans réduire une réponse complexe à un simple score.

### 5.2 — Traçage détaillé d'une exécution
**Priorité : P1 · Effort : M**

Fournir une trace technique structurée d'une exécution : étapes, appels, durées, erreurs, décisions d'autorisation et consommation, avec corrélation entre les événements.

**Périmètre**
- Identifiant de trace par exécution.
- Chronologie des événements et durées.
- Vue des dépendances entre étapes.
- Export d'une trace expurgée des secrets.

**Critères d'acceptation**
- Une trace permet de retrouver l'origine d'une erreur.
- Les données sensibles sont masquées avant persistance.
- La collecte peut être limitée ou désactivée.

### 5.3 — Détection des régressions de qualité
**Priorité : P2 · Effort : L**

Comparer périodiquement des résultats de référence à ceux des versions récentes de Marion, afin de détecter une baisse de qualité après une évolution du prompt, des outils ou du modèle.

**Périmètre**
- Jeux de tests versionnés.
- Comparaison de critères fonctionnels et de formats de sortie.
- Seuils d'alerte configurables.
- Historique des résultats par version.

**Critères d'acceptation**
- Une régression identifiée renvoie au scénario concerné.
- Les changements de modèle sont distingués des changements de code.
- Aucun résultat de test n'est considéré comme une preuve absolue de qualité.

### 5.4 — Profilage des ressources locales
**Priorité : P2 · Effort : M**

Mesurer l'impact de Marion sur la machine : mémoire, CPU, taille de la base, espace workspace et durée des opérations locales.

**Périmètre**
- Mesures ponctuelles et historiques.
- Repérage des pics de consommation.
- Recommandations fondées sur les mesures.
- Possibilité de désactiver la collecte.

**Critères d'acceptation**
- La collecte reste locale.
- Les mesures sont horodatées et accompagnées de leur méthode.
- Le profilage n'ajoute pas de charge importante au fonctionnement normal.

### 5.5 — Rapport de santé périodique
**Priorité : P2 · Effort : M**

Générer un rapport synthétique sur l'état technique de Marion : base, sauvegardes, espace disque, connecteurs, erreurs récurrentes et versions.

**Périmètre**
- Rapport consultable à la demande et planifiable.
- Niveau de gravité et explication de chaque alerte.
- Liens vers les écrans de diagnostic.
- Export Markdown ou JSON.

**Critères d'acceptation**
- Chaque alerte repose sur un contrôle effectivement exécuté.
- Une absence de données est indiquée comme inconnue, pas comme saine.
- Le rapport ne contient aucune clé ni donnée confidentielle.

---

## 6. Interaction avancée et accessibilité de l'agent

### 6.1 — Mode de travail par objectifs mesurables
**Priorité : P1 · Effort : M**

Permettre de définir un résultat attendu sous forme de conditions vérifiables, plutôt que de considérer une tâche comme terminée sur la seule déclaration de l'agent.

**Périmètre**
- Décrire le résultat attendu et les preuves nécessaires.
- Associer des vérifications automatiques ou manuelles.
- Distinguer « exécuté », « vérifié » et « accepté ».
- Demander une validation humaine lorsque la preuve est insuffisante.

**Critères d'acceptation**
- Marion ne marque pas un objectif comme vérifié sans preuve associée.
- L'utilisateur peut accepter ou rejeter le résultat.
- Les critères restent consultables après la fin de l'exécution.

### 6.2 — Demandes de clarification structurées
**Priorité : P1 · Effort : M**

Améliorer la gestion des demandes ambiguës en permettant à Marion de poser une question ciblée, de conserver les hypothèses et de reprendre le travail sans perdre le contexte.

**Périmètre**
- Identifier les informations réellement bloquantes.
- Présenter les hypothèses retenues et celles à confirmer.
- Suspendre une exécution sans la déclarer en échec.
- Reprendre après réponse de l'utilisateur.

**Critères d'acceptation**
- Marion ne pose pas de questions déjà résolues dans le contexte disponible.
- Les hypothèses ne sont jamais présentées comme des faits confirmés.
- La reprise conserve l'état validé du travail.

### 6.3 — Références et provenance des affirmations
**Priorité : P1 · Effort : M**

Uniformiser la provenance des informations utilisées dans les réponses : document local, message antérieur, outil, source externe ou déduction du modèle.

**Périmètre**
- Attacher une provenance aux éléments cités.
- Distinguer citation, résumé et inférence.
- Ouvrir la source à l'endroit pertinent lorsque possible.
- Signaler les affirmations sans source vérifiable.

**Critères d'acceptation**
- Une référence mène à une source réellement consultée.
- Une inférence n'est pas présentée comme une citation.
- Les références restent disponibles dans l'historique de la réponse.

### 6.4 — Glossaire et vocabulaire de projet
**Priorité : P2 · Effort : S**

Permettre de définir les termes, acronymes, noms internes et conventions propres à un projet pour que Marion les interprète de manière cohérente.

**Périmètre**
- Entrées avec terme, définition, variantes et exemples.
- Portée globale ou limitée à un espace de projet.
- Détection des termes inconnus ou ambigus.
- Import et export en format ouvert.

**Critères d'acceptation**
- Un terme propre à un projet ne fuit pas dans un autre espace.
- Les définitions utilisateur priment sur les suppositions du modèle.
- Les entrées peuvent être modifiées et supprimées individuellement.

### 6.5 — Interface de revue des livrables
**Priorité : P2 · Effort : M**

Ajouter un espace de revue pour examiner les livrables produits par Marion avant leur acceptation : fichiers, rapports, résultats d'analyse et propositions structurées.

**Périmètre**
- Regrouper les livrables d'une exécution.
- Comparer les versions et afficher les éléments modifiés.
- Ajouter des commentaires par livrable.
- Accepter, rejeter ou demander une révision.

**Critères d'acceptation**
- Un livrable rejeté n'est pas présenté comme final.
- Les commentaires sont reliés à la version examinée.
- L'acceptation est une action explicite et historisée.

---

## Ordre de réalisation suggéré

| Vague | Fonctionnalités | Objectif |
|---|---|---|
| **A — Sécuriser** | 2.5, 3.1, 3.3, 3.4, 4.2 | Simulation, résistance aux contenus malveillants et maîtrise des données |
| **B — Structurer** | 1.1, 1.3, 2.1, 2.3, 3.5 | Espaces de projet, décisions et agents spécialisés |
| **C — Fiabiliser** | 3.2, 4.1, 4.3, 4.4, 4.5 | Contrôle des effets et gestion durable des données |
| **D — Mesurer** | 5.1, 5.2, 5.3, 5.4, 5.5 | Évaluation et observabilité |
| **E — Enrichir** | 1.2, 1.4, 1.5, 2.2, 2.4, 6.1 à 6.5 | Pilotage des projets et qualité d'interaction |

L'ordre est une proposition de dépendances, pas un calendrier. Une fonctionnalité ne doit commencer que lorsque ses prérequis techniques et ses critères de sécurité sont définis.

## Règles de livraison

Chaque fonctionnalité devra respecter les règles suivantes avant d'être marquée comme terminée :

1. **Spécification** : périmètre, cas limites, dépendances et comportement en cas d'erreur documentés.
2. **Sécurité** : permissions vérifiées côté serveur ; aucune confiance accordée aux contenus externes.
3. **Données** : migrations SQLite ajoutées en fin de liste, jamais réécrites ; sauvegarde et compatibilité vérifiées.
4. **Tests** : tests unitaires, tests d'intégration et tests frontend adaptés au périmètre.
5. **Interface** : états de chargement, erreur, vide et confirmation prévus ; navigation clavier et thèmes clair/sombre vérifiés.
6. **Documentation** : README, documentation technique et exemples mis à jour si nécessaire.
7. **Validation** : critères d'acceptation démontrés ; aucune fonctionnalité n'est considérée comme livrée sur la seule base d'un build réussi.

## Suivi

Les 30 fonctionnalités sont des propositions non commencées dans cette roadmap. Leur statut devra être mis à jour individuellement :

- [ ] À spécifier
- [ ] Spécifiée
- [ ] En développement
- [ ] En revue
- [ ] Validée

Ne pas marquer une fonctionnalité comme terminée avant validation de ses critères d'acceptation et des tests associés.
