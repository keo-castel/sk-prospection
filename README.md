# SK Automation : Le QG

Le QG : l'assistant de prospection B2B de SK Automation, inspiré de sm-agency-assistant. Il trouve des entreprises du **BTP**, de l'**immobilier** et des **PME de services**, analyse leur site, repère ce qui leur manque (site web, CRM, automatisations), écrit un message personnalisé et **l'envoie tout seul**, avec les relances.

## Le parcours

1. **Chasse** : tu choisis des secteurs (maçons, électriciens, plombiers, agences immobilières, syndics, experts-comptables, garages…), des zones (département, code postal ou ville) et une taille d'entreprise. L'outil interroge l'**annuaire officiel des entreprises** (gratuit, sans clé), qui donne les entreprises actives, leur SIREN, leur adresse, leur effectif et leur dirigeant. Une chasse automatique peut tourner chaque matin.
2. **Analyse** : pour chaque entreprise, l'outil cherche son site officiel (Tavily, ou l'IA, en écartant les annuaires) et l'audite. Il regarde le mobile, le HTTPS, l'âge du site, la présence d'un formulaire, d'une demande de devis, d'une prise de rendez-vous, d'une estimation en ligne (immobilier), des outils déjà en place (HubSpot, Brevo, Hektor…) et des avis. Il récupère aussi les e-mails et les téléphones publiés, plus le SIREN des mentions légales pour confirmer qu'il s'agit du bon site.
3. **Besoins et score** : les règles (`server/rules.js`) déduisent les besoins (pas de site, site non mobile, pas de devis en ligne, pas d'outil de suivi client…), l'offre à proposer et un score de 0 à 100.
4. **Message** : l'IA écrit un e-mail court (80 à 130 mots, vouvoiement), qui cite un détail vrai lu sur le site, formule le constat avec prudence (« je n'ai pas trouvé » et jamais « vous n'avez pas ») et propose 15 minutes d'échange. La salutation, la signature et la phrase de désinscription sont ajoutées par le code, donc jamais oubliées. Sans IA, des modèles fixes prennent le relais.
5. **Validateur** : vouvoiement, longueur, champ oublié (`[Prénom]`), mots qui font tomber en spam, un lien au plus, signature, désinscription, affirmation invérifiable, chiffre douteux, détail retrouvé sur le site, liste d'opposition. Un message parfait est **approuvé automatiquement**. Au moindre doute, il passe dans « À valider ».
6. **Autopilote** : il envoie les messages approuvés depuis ta boîte mail (meilleurs scores d'abord) aux heures de bureau, avec 3 à 8 minutes entre deux envois. Il relance à J+4 et J+10 dans le même fil (« Re: »), puis s'arrête. Il lit la boîte de réception : une réponse arrête les relances, un « stop » ajoute l'adresse à la liste d'opposition, une adresse invalide est marquée.
7. **Suivi et closing** : statuts (répondu, RDV, devis, signé), suggestion de réponse par l'IA, export CSV, script de découverte et réponses aux objections.

## Gestion : devis, contrats, factures

- **Clients** créés en un clic depuis un prospect intéressé (SIREN, adresse, dirigeant déjà connus).
- **Devis** avec ton catalogue (lignes « une fois » et « par mois », acompte), envoyés par un **lien privé** : le client lit le devis et le contrat de prestation, coche « bon pour accord » et signe au doigt ou à la souris, sans compte.
- À la signature : **contrat** figé et signé, **facture d'acompte** préparée, prospect passé en « Signé ».
- **Factures** à la norme d'une micro-entreprise (EI, SIRET, mention « TVA non applicable » avec l'article en vigueur à la date de la facture, échéance, pénalités, indemnité de 40 €), numérotation continue, solde à la livraison, **abonnements facturés seuls le 1er du mois**, suivi des paiements et des retards. Sans SIRET, l'émission des factures est bloquée (devis et contrats indiquent « SIRET en cours d'attribution »).
- Impression ou PDF depuis le navigateur. Modèles à faire relire une fois par un juriste ou ton expert-comptable.

## Marché (Malik) et supervision (Inès)

- **Malik** calcule les besoins réels de tes prospects par secteur (à partir des sites analysés) et, une fois par mois, étudie les prix pratiqués en France (recherche web + Claude). Il raisonne en valeur (ce que l'outil rapporte au client) et ne descend jamais sous la médiane du marché. Le positionnement (« marché » ou « premium », +30 % minimum) se choisit dans l'onglet Marché.
- **Inès** est le relais entre vous et les agents. À chaque ronde (toutes les heures), elle :
  - relit les messages « à valider » : elle approuve ceux qui sont sans risque, corrige les petites erreurs et vous pose la question pour le reste ;
  - classe les réponses claires des prospects (STOP, « pas intéressé ») et vous signale celles qui demandent un humain ;
  - surveille la gestion (devis sans réponse depuis 5 jours, acomptes à envoyer, factures en retard).
  Ses questions arrivent dans l'onglet **Inès**, et par e-mail quand c'est urgent. Ce qu'elle a le droit de faire seule se règle dans ce même onglet.
- Le QG s'ouvre sur **la tour SK** : chaque page a sa place dans une pièce, chez l'agent qui s'en occupe (clic sur quelqu'un, ou « Annuaire » pour aller droit à une page). La **version simple**, avec les menus, reste à un clic et prend le relais toute seule si l'appareil est trop lent ou si la tour plante.
- Le **Bureau** montre toute l'équipe sur un plan (ou en 3D) : chaque action réelle de l'outil fait bouger quelqu'un.

## Projets (Karim) : le développement avec Claude Code

Chaque devis signé devient un projet (onglet **Projets**). Karim écrit le cahier des charges à partir du devis, de l'audit du site et des appels retranscrits par Mei : ce que le client a demandé et accepté à l'appel fait foi. Ensuite, Le QG déclenche une session Claude Code qui construit la solution. Cette session tourne sur ton abonnement Claude, pas sur des crédits API.

Pour brancher Karim, une seule fois :

1. Sur GitHub, crée un dépôt privé `sk-clients`. Karim y range un dossier par client et ouvre une pull request par projet.
2. Sur claude.ai/code, crée une **tâche planifiée** avec ce dépôt. Colle la consigne donnée par Le QG (onglet Projets → « Copier la consigne de la tâche »).
3. Dans la tâche, ajoute un **déclencheur API** et génère le jeton. Il ne s'affiche qu'une fois.
4. Dans Le QG, onglet Projets → Branchement, colle l'adresse du déclencheur (`https://api.anthropic.com/v1/claude_code/routines/trig_…/fire`) et le jeton. Tu peux aussi les mettre dans Netlify (`KARIM_FIRE_URL`, `KARIM_FIRE_TOKEN`). Le jeton n'est jamais réaffiché.

Ensuite, « Lancer Karim » (ou Inès, si tu l'y autorises dans ses réglages et que l'acompte est payé). En fin de session, Karim prévient Le QG. Inès te propose alors de livrer (facture de solde en brouillon + abonnement démarré) ou de renvoyer des corrections.

## Appels, comptes, chiffres et communication

- **Hugo, brief avant appel** (onglet **Appels**). Pour chaque prospect en rendez-vous, il prépare une fiche à lire en 2 minutes : objectif, ce qu'on a vu, chiffres, offre adaptée, accroche, questions, objections, conclusion.
- **Mei, retranscription d'appel** (onglet **Appels**). Fais tes rendez-vous sur Google Meet avec la transcription activée et annonce-le au client. Il faut un compte Google Workspace qui propose la transcription.
  - Après l'appel, colle le document « Transcription » de ton Drive (ou dépose le fichier texte, ou un enregistrement audio court, 4 Mo max, transcrit par Gemini).
  - Mei en tire les besoins, les décisions, l'accord exact du client avec sa phrase, les consignes pour le développement et ce qu'il faut faire confirmer.
  - Tout cela part dans le cahier des charges de Karim.
- **Samir, chiffre d'affaires** (onglet **Comptes**). Il lit le dernier CA publié dans l'annuaire officiel des entreprises (gratuit, sans clé). Il en déduit le palier d'offre :
  - Essentiel ;
  - Croissance, +15 % ;
  - Performance, +35 % ;
  - Sur mesure, +60 %.

  Les prix ne descendent jamais sous ceux du catalogue. Il donne aussi un budget repère, autour de 1,5 % du CA.
- **Awa, analyse de compte** (onglet **Comptes**). Choisis un client ou un prospect, ou tape le nom d'une entreprise hors base (par exemple un restaurant repéré sur Instagram) avec ses liens. Awa rassemble tout ce qu'on sait, fait une recherche web si l'IA le permet, puis donne :
  - les pistes classées, avec leur prix ;
  - le premier pas ;
  - un message d'approche.

  Elle peut préparer le devis en brouillon.
- **Zoé, communication** (onglet **Com**). Chaque semaine, elle propose des posts LinkedIn, Instagram et Facebook tirés du vrai travail de l'équipe : constats des audits, projets livrés (anonymes), prix du marché. Tu relis, tu copies et tu publies toi-même : Zoé ne publie rien seule.

## Appeler, visiter, confirmer

- **À appeler** (Prospection). La liste du jour est triée : demandes laissées sur notre site, rappels promis, aperçus ouverts, puis le reste. Sur téléphone, un écran par entreprise : bouton Appeler, script au prénom de la personne qui appelle, réponses aux objections, compte rendu en un geste. Sans réseau, le compte rendu attend et repart tout seul.
- **Rendez-vous.** « RDV pris » demande la date, le lieu et propose de **confirmer par e-mail**. La confirmation part cinq minutes plus tard (le temps d'annuler une erreur) avec l'événement d'agenda, puis un rappel la veille ouvrée, week-end compris. Un RDV annulé après confirmation : le QG propose de prévenir la personne.
- **À visiter.** Les entreprises proches, ville par ville, avec l'itinéraire, surtout celles qu'on ne joint ni par e-mail ni par téléphone. Celles qui refusent la prospection au registre national n'y figurent pas.
- **Demandes du site.** Le formulaire de skautomation.fr crée ou complète la fiche, prévient l'équipe tout de suite et envoie un accusé de réception. Pour le brancher : une notification « HTTP POST request » du formulaire dans Netlify vers `https://<le QG>/hooks/demande-site`, avec la même clé secrète (JWS) que la variable `DEMANDE_SECRET` du QG. Sans cette variable, l'adresse refuse tout.
- **Résultats.** Ce qui marche vraiment, par secteur, message, type d'adresse et moyen de contact. Une différence n'est annoncée que si le hasard ne l'explique pas.
- **Qui reçoit quoi.** Réglages → Alertes : la liste d'appels du matin à la personne qui appelle, le bilan du lundi et les alertes à l'équipe. Une alerte qui n'a pas pu partir est refaite au passage suivant.

Fonctions planifiées : `tick` (toutes les 5 minutes en semaine : envois, réponses, relances, entretien du matin) et `weekend` (tous les quarts d'heure le samedi et le dimanche : alertes en attente et rendez-vous seulement, aucune prospection).

## Le bon canal pour chaque entreprise

| Canal | Pour qui | Automatique ? |
|---|---|---|
| **E-mail** | Toute entreprise dont une adresse est publiée (la grande majorité des PME, agences, artisans avec site) | Oui, de bout en bout |
| **SMS** (Brevo, optionnel) | Artisans sans e-mail mais avec un portable affiché | Oui, si activé dans Réglages |
| **LinkedIn** | Dirigeants de PME et d'agences immobilières, en plus de l'e-mail | Semi-automatique : l'outil trouve le profil et rédige la note, tu cliques |
| **Appel** | Entreprises avec seulement un fixe | Script d'appel prêt, compte rendu en un clic |

**Pourquoi pas de robot LinkedIn :** les conditions de LinkedIn interdisent l'automatisation, et un compte détecté est restreint, parfois définitivement. Ton profil est un outil de vente trop précieux pour ça. L'onglet LinkedIn prépare tout : profil du dirigeant, note d'invitation de 300 caractères, puis message de suivi une fois connecté. « Inviter » copie la note et ouvre le profil. Compte environ 1 minute pour 15 invitations par jour.

## Mettre en ligne (Netlify + Supabase)

L'outil tourne alors sans ordinateur allumé : interface et API sur Netlify, base de données et connexion sur Supabase.
Une tâche planifiée réveille l'autopilote toutes les 5 minutes : envois, relances, lecture des réponses, chasse du jour.
Les chasses s'exécutent en arrière-plan (fonction Netlify de 15 minutes, relancée tant qu'il reste des entreprises à analyser).
Les offres gratuites de Netlify et de Supabase suffisent. Pour rester léger : la tâche planifiée ne tourne que les jours ouvrés en journée, elle ne réveille le worker que s'il y a du travail, et les changements de documentation ou de tests ne redéploient pas le site. Regroupe les mises à jour du code, et suis l'usage du mois dans le tableau de bord Netlify.

### 1. Supabase (5 minutes)

1. Crée un projet gratuit sur https://supabase.com (région Europe, par ex. Paris ou Francfort).
2. **SQL Editor → New query** : colle tout le fichier `supabase/schema.sql`, puis **Run**.
3. **Authentication → URL Configuration** : mets l'adresse Netlify du site (par ex. `https://sk-prospection.netlify.app`) dans **Site URL** et dans **Redirect URLs**.
4. **Authentication → Sign In / Providers → Email** : garde **Confirm email** activé et mets **Minimum password length** à 12. Une fois les comptes de l'équipe créés, désactive **Allow new users to sign up**.
5. **Project Settings → API** : note la **Project URL**, la clé **anon public** et la clé **service_role** (secrète).

### 2. Netlify (5 minutes)

1. https://app.netlify.com → **Add new project → Import an existing project → GitHub** → `keo-castel/sk-prospection`. Les réglages de build sont lus dans `netlify.toml`.
2. **Project configuration → Environment variables**, ajoute :

| Variable | Valeur |
|---|---|
| `SUPABASE_URL` et `VITE_SUPABASE_URL` | Project URL de Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | clé service_role (secrète) |
| `VITE_SUPABASE_ANON_KEY` | clé anon public |
| `ALLOWED_EMAILS` | ton adresse (et celles de ton équipe), séparées par des virgules |
| `AI_PROVIDER`, `ANTHROPIC_API_KEY` | l'IA (voir plus bas) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `IMAP_HOST` | la boîte mail |
| `SK_SMTP_USER`, `SK_SMTP_PASS` (facultatif) | la boîte de l'entreprise pendant un changement d'adresse : nouvelles conversations, la boîte de départ finit les siennes |
| `TAVILY_API_KEY` | recherche des sites et des profils LinkedIn |
| `DEMANDE_SECRET` (facultatif) | clé partagée avec le formulaire de notre site (voir « Demandes du site ») |
| `HUNTER_API_KEY`, `ZEROBOUNCE_API_KEY` (facultatif) | vérification gratuite des adresses douteuses |

3. **Deploys → Trigger deploy**. Ouvre le site, **Créer le compte** avec une adresse de `ALLOWED_EMAILS`, confirme l'e-mail, connecte-toi.

La connexion est obligatoire et seules les adresses de `ALLOWED_EMAILS` voient les données. La base n'est lisible que par les fonctions Netlify (clé service_role) : la clé publique du site ne donne accès à aucune table.

À chaque `git push` sur `main`, Netlify redéploie tout seul.

## Sur ton PC (sans Netlify)

### Installation (une fois)

Il faut [Node.js](https://nodejs.org) 20 ou plus. Sans variables Supabase, les données restent dans `data/db.json` sur ton ordinateur et l'autopilote tourne tant que l'outil est lancé.

```bash
git clone <url-du-dépôt> sk-prospection
cd sk-prospection
npm install
cp .env.example .env
```

Sous Windows : `Copy-Item .env.example .env`, et `npm.cmd` à la place de `npm` si PowerShell refuse `npm`.

Remplis ensuite `.env` (le fichier est commenté) :

1. **L'IA** : `AI_PROVIDER=claude` et `ANTHROPIC_API_KEY` (clé créée sur https://platform.claude.com, dans l'organisation qui porte les crédits). Variante gratuite : `AI_PROVIDER=gemini` et `GEMINI_API_KEY`.
2. **La boîte d'envoi** : `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` et, conseillé, `IMAP_HOST` pour lire les réponses. Avec Google Workspace, crée un **mot de passe d'application** (https://myaccount.google.com/apppasswords) : le mot de passe normal est refusé.
3. **La recherche** (conseillée, gratuite) : `TAVILY_API_KEY` sur https://tavily.com. Elle retrouve les sites et les profils LinkedIn des dirigeants.
4. **Les SMS** (optionnel, payant) : `BREVO_API_KEY`.

Vérifie tout (aucune clé n'est affichée) :

```bash
npm run check
```

### Lancer

```bash
npm start
```

Puis ouvre http://localhost:3002. Sous Windows, double-clic sur `Lancer.bat`. En développement, `npm run dev` ouvre http://localhost:5174.

```bash
npm test
```

lance les tests : règles, lecture de site, et un parcours complet avec un annuaire, un site et une boîte mail simulés.

Premier lancement conseillé :
1. **Réglages** : ton nom dans la signature (obligatoire), tes prix.
2. **Autopilote** : « Tester la boîte ».
3. **Chasse** : une première chasse de 10 à 20 entreprises, pour relire ce que l'outil produit.
4. **Réglages** : coche « Mode test » si tu veux d'abord recevoir les e-mails dans ta propre boîte.
5. **Autopilote** : « Démarrer ».

## Délivrabilité : à lire avant d'envoyer

- **Boîte dédiée conseillée** : un domaine proche du tien (par ex. `sk-automation.co` si ton site est sur `.fr`) avec SPF, DKIM et DMARC configurés. Si ce domaine est un jour mal noté, ta boîte principale reste intacte.
- **Montée en charge** : 10 e-mails le premier jour, puis +5 par jour d'envoi, jusqu'au plafond réglé (40 par défaut). Ne dépasse pas 50 à 80 par jour et par boîte.
- **Texte brut**, un lien au plus, pas de pièce jointe : comme un e-mail écrit à la main.
- **Pause automatique** si plus de 15 % des derniers e-mails reviennent en erreur (adresses invalides).
- Un seul contact par entreprise (même domaine), jamais deux fois la même adresse.

## RGPD et prospection B2B

En France, la prospection par e-mail d'un professionnel est permise sans consentement préalable si le message concerne son activité professionnelle, que l'expéditeur est identifié et que le destinataire peut s'opposer simplement (règles de la CNIL). L'outil applique :
- message en lien direct avec le métier de l'entreprise ;
- expéditeur identifié (nom, société) ;
- phrase « répondez simplement stop » et en-tête `List-Unsubscribe` dans chaque e-mail ;
- liste d'opposition, alimentée seule par les réponses « stop » et respectée avant chaque envoi ;
- données issues de sources publiques (annuaire officiel, site de l'entreprise), conservées en local dans `data/` (exclu du dépôt git).

Pour les SMS, Brevo ajoute la mention STOP officielle et n'envoie ni la nuit ni le dimanche.

## Coût de l'IA (crédits Claude)

Chaque tâche utilise le modèle le moins cher qui la fait bien (`server/ai/routage.js`, visible dans Réglages) :

| Niveau | Modèle (prix par million de jetons, entrée / sortie) | Tâches |
|---|---|---|
| Rapide | Haiku 5.5 (0,10 $ / 0,50 $) | relecture de chaque message par Inès |
| Standard | Sonnet 5.5 (2 $ / 10 $) | recherche du site (effort faible), premier message, brief d'appel, étude de marché, posts |
| Expert | Opus 5.5 (4 $ / 20 $) | réponse à un prospect, analyse d'appel et cahier des charges (effort élevé), analyse de compte |

La prospection (des centaines d'appels par mois) passe ainsi sur Haiku et Sonnet. Opus reste sur les tâches rares où une erreur coûte cher (l'accord du client, ce que Karim va construire). Les entreprises sans aucun contact ne consomment pas d'IA. Sans Tavily, chaque recherche de site par Claude ajoute une recherche web facturée (10 $ les 1 000) : Tavily (gratuit) est plus économique. Pour changer un niveau entier : `CLAUDE_MODEL_RAPIDE`, `CLAUDE_MODEL_STANDARD`, `CLAUDE_MODEL_EXPERT`.

## Fichiers

```
server/sectors.js     secteurs (codes NAF), tranches d'effectif, offres
server/sirene.js      annuaire officiel des entreprises
server/site.js        lecture et audit d'un site, coordonnées
server/reseau.js      lecture d'une adresse inconnue : taille, durée, réseau interne interdit
server/html.js        analyse bornée d'une page inconnue
partage/liens.js      adresses affichables en lien (écran et serveur)
server/websearch.js   recherche du site officiel et du profil LinkedIn (Tavily)
server/rules.js       besoins, score, messages types, validateur, relances, SMS, LinkedIn, script d'appel
server/ai/            IA (Claude, Gemini, Ollama) et prompts
server/pipeline.js    chaîne complète d'une entreprise + chasse
server/autopilot.js   envois, relances, lecture des réponses, chasse quotidienne (par tours)
server/api.js         toutes les routes /api (utilisées en ligne et en local)
server/db.js          accès aux données : Supabase (store/supabase.js) ou fichier local (store/memory.js)
server/mailer.js      SMTP et IMAP
server/sms.js         SMS Brevo
server/index.js       serveur local (Lancer.bat, npm start)
netlify/functions/    api (routes de l'équipe), public (liens sans compte), worker (arrière-plan, 15 min), tick (toutes les 5 min)
supabase/schema.sql   tables et fonctions de la base en ligne
client/               interface (React), connexion Supabase en ligne
data/db.json          la base en mode local (jamais dans git)
```
