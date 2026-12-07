# Prompts système de Marion

Chaque fichier est chargé au démarrage par `server/src/prompts.ts` et envoyé tel quel au modèle : pas de titre Markdown ni de commentaire dans les fichiers.

- `persona.md` : persona par défaut.
- `voice-instructions.md` : consignes vocales, un paragraphe par consigne (séparés par une ligne vide).
- `knowledge.md` : bloc ajouté quand une base de connaissances est configurée.
- `web-safety.md` : règle pour le contenu Web.
- `coordinator.md` : synthèse des équipes d’agents.
- `tools/base.md` : règles générales d’usage des outils, un paragraphe par règle.
- `tools/*.md` : règles ajoutées seulement si les outils correspondants sont exposés (`voice-channel.md` : canal vocal).
