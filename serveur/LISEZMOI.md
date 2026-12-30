# Le QG sur notre propre serveur (OVH)

Le même QG que sur Netlify, sur un petit serveur loué au mois : pas de crédits, donc pas de pause. Les données restent dans Supabase ; le serveur ne garde que les clés. Tant que ce dossier ne sert pas, rien ne change pour Netlify.

## Quel serveur

OVH, **VPS-1** (2 cœurs, 4 Go de mémoire, 40 Go), système **Ubuntu 24.04**, centre de données en France. Rien d'autre à cocher.

## Installation (une fois, environ 10 minutes)

1. **Adresse.** Dans l'espace client OVH, zone DNS de `skautomation.fr` : une ligne `A`, nom `qg`, qui vise l'adresse IPv4 du serveur.
2. **Connexion** au serveur depuis un ordinateur (OVH envoie l'adresse et le mot de passe par e-mail) : `ssh ubuntu@ADRESSE`.
3. **Installation** :

   ```bash
   curl -fsSLo installer.sh https://raw.githubusercontent.com/keo-castel/sk-prospection/main/serveur/installer.sh && sudo bash installer.sh
   ```

   Elle pose des questions (adresse, clés). Ce qui est secret ne s'affiche pas. Avoir sous la main : Supabase (Project URL, clé publique, clé secrète), l'IA (Anthropic), Tavily, Hunter, ZeroBounce, et les deux boîtes mail. Netlify ne laisse pas relire les clés secrètes : les reprendre chez chaque fournisseur, ou en créer de nouvelles.
4. **Supabase › Authentication › URL Configuration** : ajouter `https://qg.skautomation.fr`.
5. **Essai** : se connecter sur la nouvelle adresse, ouvrir quelques pages. Les tâches planifiées (chasse, envois, relève du courrier) sont encore arrêtées.
6. **Bascule** : éteindre le site Netlify du QG, puis `sudo qg taches oui`. Dans cet ordre, pour ne pas avoir deux QG au travail.
7. **Changer l'adresse du QG** aux deux endroits qui l'appellent : `QG_URL` dans `clients/sk-automation/wrangler.jsonc` (dépôt sk-clients, avec la même clé `DEMANDE_SECRET`), et `.github/workflows/veille-qg.yml` ici.

## Tous les jours

Rien à faire. Une modification arrivée sur `main` est en service en 5 à 10 minutes ; si elle ne marche pas, l'ancienne version reste (ou revient en une vingtaine de secondes). Les mises à jour de sécurité du système s'installent seules, avec un redémarrage vers 3 h UTC si besoin.

| Commande | Effet |
|---|---|
| `sudo qg etat` | Tout va bien ? |
| `sudo qg journal` | Ce qui s'est passé récemment |
| `sudo qg cle ANTHROPIC_API_KEY` | Changer une clé (rien ne s'affiche) |
| `sudo qg taches oui` / `non` | Marche ou arrêt des tâches planifiées |
| `sudo qg maj` | Chercher une mise à jour tout de suite |

## Comment c'est fait

- `index.mjs` sert les pages et appelle les fonctions de `netlify/functions/`, avec leurs horaires et leurs limites. Il n'écoute que la machine ; Caddy est devant et s'occupe du https.
- `tache.mjs` : le travail long, dans un programme à part, 15 minutes au plus. Il va au bout même pendant une mise à jour.
- `mettre-a-jour.sh` : toutes les 5 minutes. Installe, construit, essaie sans aucune clé, puis met en service.
- Deux comptes : `qg` a les clés et ne peut pas modifier le code ; `qgmaj` installe le code et ne voit pas les clés.
- Pas de journal des visites : les adresses des devis sont des liens privés.
- Le dépôt est public : la mise à jour n'a besoin d'aucune clé GitHub. S'il devient privé, il en faudra une.

## Vérifié, et pas vérifié

- **Vérifié** : installation complète sur une machine Ubuntu 24.04 d'essai, redémarrage, https (certificat d'essai), droits des deux comptes, limites, mises à jour bonnes et mauvaises, `server/serveur.test.js`.
- **Pas vérifié** : un vrai serveur OVH, le vrai certificat https, le dépôt officiel de Caddy (l'essai a pris la version d'Ubuntu), et le QG branché sur la vraie base.
