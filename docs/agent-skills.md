# Utiliser les Agent Skills dans MarionIA

MarionIA détecte les dossiers Agent Skills dans `workspace/skills/`.

## Installer un skill

Trois méthodes sont disponibles :

1. **Création manuelle dans MarionIA** : ouvre la page **Skills**, choisis **Créer un Skill manuellement**, puis renseigne le nom technique, la description et les instructions. MarionIA génère le `SKILL.md` et installe le dossier dans `workspace/skills/`.
2. **Import GitHub** : colle l’URL d’un dossier `https://github.com/owner/repo/tree/branche/chemin/du-skill` dans le champ d’import. L’import vérifie le `SKILL.md`, limite la taille et le nombre de fichiers, et refuse les liens symboliques. L’import ZIP applique également des limites de taille décompressée, vérifie les checksums et refuse les chemins dangereux, les liens symboliques et les archives ZIP chiffrées.
3. **Import ZIP local** : sélectionne une archive `.zip` dans la page **Skills**. Le ZIP doit contenir `SKILL.md` à sa racine, sans dossier parent ; les ressources peuvent rester dans leurs sous-dossiers.
4. **Installation locale** : copie le dossier complet du skill dans ce répertoire, en conservant sa structure :

```text
workspace/
  skills/
    review-code/
      SKILL.md
      references/
        checklist.md
      scripts/
        analyse.py
```

Le nom du dossier doit correspondre au champ `name` du frontmatter. Le fichier `SKILL.md` doit commencer par un frontmatter YAML avec `name` et `description`.

Exemple :

```yaml
---
name: review-code
description: Analyse un dépôt et propose des améliorations de code.
---

# Revue de code

Lis les fichiers pertinents, identifie les problèmes et propose un plan de correction.
```

Ouvre ensuite la page **Skills** de MarionIA pour actualiser le catalogue, consulter les instructions et activer/désactiver un skill.

## Fonctionnement

- Le modèle reçoit uniquement les noms et descriptions des skills actifs.
- Il appelle `activate_skill` pour charger le contenu de `SKILL.md`.
- Les fichiers complémentaires sont lus à la demande via `list_skill_files` et `read_skill_file`.
- Les skills désactivés ne sont ni proposés au modèle ni activables.
- `disable-model-invocation: true` empêche l'activation automatique par l'agent, mais le Skill reste accessible par invocation explicite `/nom-du-skill` si `user-invocable` n'est pas `false`.

## Compatibilité et sécurité

Le parseur prend en charge les champs courants du format Agent Skills, les scalaires YAML, les listes, les maps imbriquées simples et les blocs multilignes. L'invocation `/nom-du-skill` accepte les arguments et développe `$ARGUMENTS`, `$ARGUMENTS[N]` et `$N` (indexation à partir de zéro pour `$ARGUMENTS[N]`). Les champs `argument-hint` et `paths` sont conservés et signalés dans l'interface, mais l'autocomplétion et le filtrage automatique par chemin ne sont pas encore actifs. Les extensions Claude Code `context: fork`, `agent`, `hooks` et `background` ne sont pas exécutées.

L’éditeur avancé permet également de modifier `license`, `compatibility`, `allowed-tools`, `argument-hint`, `paths`, `user-invocable` et `disable-model-invocation`, sans écraser les autres métadonnées présentes dans le frontmatter. Le bouton **Valider le Skill** vérifie le manifeste installé ; l’activation d’un Skill passe également par cette validation.

Depuis la page **Skills**, tu peux aussi modifier la description et les instructions de `SKILL.md`, parcourir les sous-dossiers de ressources, créer ou modifier des fichiers texte et supprimer les fichiers de ressource. L’éditeur refuse les chemins hors du Skill, les fichiers cachés, les liens symboliques, les fichiers binaires et les fichiers de plus de 200 Ko. `SKILL.md` se modifie uniquement dans l’éditeur principal. Les scripts sont affichés comme fichiers mais ne sont jamais exécutés. Le contenu des skills est traité comme une donnée non fiable et ne peut pas contourner les permissions, confirmations ou règles de MarionIA. Les ressources lues doivent être des fichiers texte UTF-8 de 200 Ko maximum ; les fichiers binaires et les liens symboliques sont refusés. `list_skill_files` masque les liens symboliques et le marqueur interne `.disabled`, et limite chaque dossier à 500 entrées. Les chemins sont validés segment par segment et restent confinés au dossier du skill.
