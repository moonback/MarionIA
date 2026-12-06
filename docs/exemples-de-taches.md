# 23 exemples de tâches à demander à Marion

Copie une phrase dans la conversation, puis adapte-la. Chaque exemple indique ce que Marion fait et les outils qu'elle utilise. Les actions marquées 🔒 attendent ton accord (boutons **Approuver / Refuser**).

## Organisation au quotidien

<!-- 1. **« Ajoute à ma liste : appeler le garage avant vendredi. »**
   Marion crée la tâche avec son échéance (`task_add`). Elle apparaît dans la page **Tâches**.

2. **« Qu'est-ce qu'il me reste à faire cette semaine ? Classe par urgence. »**
   Elle lit tes tâches ouvertes (`task_list`) et te les présente triées par échéance.

3. **« J'ai appelé le garage, tu peux cocher la tâche. »**
   Elle retrouve la tâche et la marque comme faite (`task_complete`). -->

4. **« Chaque matin à 8 h, fais-moi un briefing : mes tâches du jour et les titres de l'actualité. »** 🔒
   Elle crée une tâche planifiée (`schedule_job`), qui tourne seule chaque jour et t'envoie le résultat en notification.

5. **« Quelles tâches planifiées sont actives ? Arrête celle du dimanche. »** 🔒
   Elle liste les exécutions programmées (`list_jobs`) puis annule celle que tu désignes (`cancel_job`).

## Mémoire

6. **« Retiens que je suis végétarienne et que je travaille à Lyon le mardi. »**
   Elle enregistre ces faits durables (`remember`) pour les réutiliser dans les prochaines conversations.

7. **« Qu'est-ce que tu sais de mes projets en cours ? »**
   Elle cherche dans sa mémoire par mots-clés et par le sens (`recall`). Avec une persona, elle ne voit que les souvenirs partagés et ceux de cette persona.

8. **« Oublie ce que je t'ai dit sur mon ancien travail. »** 🔒
   Elle retrouve le souvenir et le supprime (`forget`).

## Recherche et veille

9. **« Cherche les horaires d'ouverture de la médiathèque de mon quartier et donne-moi la source. »**
   Elle fait une recherche web (`web_search`), lit la page utile (`fetch_url`) et cite le lien.

10. **« Résume cet article en 5 points : https://exemple.fr/article »**
    Elle récupère la page (`fetch_url`) et en fait un résumé court.

11. **« Compare trois aspirateurs sans fil autour de 200 € : autonomie, poids, avis. »**
    Elle croise plusieurs recherches web et te rend un tableau comparatif.

## Documents et fichiers

12. **« Lis le fichier notes-reunion.txt du workspace et sors-en les décisions et les actions. »**
    Elle lit le fichier (`file_read`) et structure son contenu.

13. **« Rédige une lettre de résiliation pour mon abonnement de salle de sport, au format Word. »** 🔒
    Elle génère un document DOCX dans le workspace (`document_create`).

14. **« Fais-moi un PDF d'une page qui récapitule le budget de nos vacances. »** 🔒
    Même outil, au format PDF (`document_create`).

15. **« Corrige les fautes du fichier lettre.md et propose-moi les modifications. »**
    Elle prépare une proposition (`file_propose`) que tu relis dans l'éditeur, avec un diff ligne à ligne, avant de l'appliquer ou de la refuser.

16. **« Dans ma base de connaissances, que dit mon contrat de location sur le préavis ? »**
    Elle cherche dans les documents de ton dossier indexé (`knowledge_search`) et cite le passage. Tu peux aussi viser un document précis avec `@chemin/du/fichier`.

## Projets en plusieurs étapes

17. **« Organise un week-end à Annecy pour deux : trajet en train, hébergement et trois activités. Montre-moi ton plan. »**
    Elle affiche son plan (`update_plan`), coche les étapes au fil des recherches, puis te livre une proposition complète.

18. **« Prépare ma semaine de repas végétariens et la liste de courses correspondante, puis enregistre la liste dans un fichier. »** 🔒
    Elle s'appuie sur ta mémoire (tu es végétarienne), rédige les menus et écrit la liste dans le workspace (`file_write`).

## Images et notifications

19. **« Crée une illustration douce d'un chat qui lit près d'une fenêtre, style aquarelle. »**
    Elle génère l'image (`generate_image`) et l'affiche dans la conversation. Il faut d'abord choisir un modèle dans **Réglages → Génération d'images**.

20. **« Quand tu as fini la comparaison, envoie-moi le résumé sur Telegram. »**
    Elle t'envoie le message (`telegram_send`), ou une notification dans l'application (`notify`) si Telegram n'est pas configuré.

## Navigateur intégré

21. **« Fais une recherche approfondie sur les dernières évolutions de TypeScript : compare plusieurs sources et résume les changements importants. »**
    Elle lance plusieurs recherches complémentaires (outil `web_research`), déduplique les résultats, consulte les pages retenues (`fetch_url`) et prépare une synthèse avec les sources et leurs dates de consultation.

22. **« Ouvre https://example.com dans ton navigateur et examine la page. »**
    Elle ouvre un onglet dans le navigateur intégré (`browser_open`), puis peut lire son contenu (`browser_get_page`) et ses liens. Le résultat affiche le bouton **Ouvrir dans le navigateur** pour reprendre cet onglet depuis la conversation.

23. **« Ouvre cette page dans le navigateur pour que je puisse la consulter pendant que nous continuons à discuter. »**
    Le bouton **Ouvrir dans le navigateur** affiche l’onglet dans un panneau latéral à droite du chat. La conversation reste ouverte et utilisable ; le panneau peut être fermé avec le bouton ×. Les interactions qui modifient une page (clic ou saisie) restent soumises aux confirmations prévues.

---

## Bon à savoir

- **Coûts** : sous le champ de message, Marion affiche une estimation avant l'envoi. Les plafonds journalier et mensuels se règlent dans **Réglages → Modèles et coûts**.
- **Personas** : choisis une persona (par exemple « Coach sportif » ou « Assistante administrative ») pour changer le ton, le modèle, les outils autorisés et la mémoire utilisée.
- **Prompts favoris** : enregistre tes demandes fréquentes dans la page **Prompts**, puis tape `/` dans le champ de message pour les insérer.
