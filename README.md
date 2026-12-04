# DocuHero — plateforme d’intelligence documentaire

DocuHero importe vos documents, les analyse, les corrige, vérifie leur cohérence, les restructure, les résume et produit des rapports sourcés. Le service central `documentIntelligenceService` reste le point d’entrée de chaque tâche ; à l’intérieur, un orchestrateur unique répartit le travail entre quatre agents spécialisés (Analyse, Recherche, Correction, Vérification) selon des pipelines fixes, et rien n’est renvoyé sans passer par la Vérification. Aucune proposition n’est appliquée sans votre validation, et l’original importé reste intact. L’interface est entièrement en français, dans l’univers 3D DocuHero (pile holographique et scanner laser, frappe de Mjölnir, papier 3D articulé, parchemin vivant, éveil du savoir, GROT).

## Démarrage rapide

Prérequis : **Node.js ≥ 22.13** (SQLite intégré à Node, testé sur 22.23), une **clé API Groq** (https://console.groq.com/keys) et un démon **ClamAV** (`clamd`) joignable en local : sans lui, chaque fichier importé reste bloqué en attente d’analyse (voir « Antivirus »).

```bash
cd docagent
npm install
cp .env.example .env
```

Renseignez ensuite `GROQ_API_KEY=gsk_...`, `AUTH_SECRET` (`openssl rand -hex 32`) et `CLAMD_HOST` dans `.env`. Les clés restent côté serveur et ne sont jamais envoyées au navigateur. La base SQLite est créée et migrée automatiquement au premier démarrage (`npm run db:migrate -w server` pour le faire à la main, avec sauvegarde).

Développement (API sur :8787, Vite sur :5173 avec proxy) :

```bash
npm run dev
```

Production (un seul processus sert l’API et l’interface compilée) :

```bash
npm run build
npm start
```

Ouvrez ensuite http://localhost:8787.

Contrôle qualité :

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run check
npm run test:live
```

`npm run check` enchaîne vérification des types, lint (oxlint), tests et compilation. `npm test` lance 177 tests serveur (dont 2 réservés à un vrai démon ClamAV, activés par `CLAMD_TEST_PORT`) et 86 tests web sans réseau ; `npm run test:live` rejoue les scénarios réels contre Groq (clé requise).

Au premier démarrage, le serveur télécharge une fois, en arrière-plan, le modèle d’embeddings multilingue quantifié `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (environ 120 Mo ; français, anglais, arabe ; dans `server/.cache`). Le serveur répond immédiatement ; les indexations attendent la fin du chargement. Sans internet, il bascule automatiquement sur l’embedder par hachage intégré (`/api/health` indique lequel est actif).

## Configuration (`.env`)

| Variable | Défaut | Rôle |
|---|---|---|
| `GROQ_API_KEY` | — | Obligatoire pour les tâches d’intelligence, les rapports, GROT et l’interprétation vocale de secours. |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Modèle principal (voir https://console.groq.com/docs/models) |
| `GROQ_FAST_MODEL` | `openai/gpt-oss-20b` | Étapes rapides : synthèse hiérarchique, notes de rapport, commandes vocales |
| `LLM_BASE_URL` | URL Groq compatible OpenAI | Tout point d’accès compatible OpenAI fonctionne |
| `LLM_TIMEOUT_MS` | `60000` | Délai maximal d’une requête LLM |
| `LLM_CONCURRENCY` | `2` | Appels LLM parallèles maximum |
| `LLM_TOKENS_PER_MINUTE` | `8000` | Budget de jetons par minute appliqué par le serveur avant d’appeler Groq (palier gratuit de `gpt-oss-120b`). Dès la première réponse, la limite réelle annoncée par Groq (`x-ratelimit-limit-tokens`) la remplace automatiquement. |
| `EMBEDDINGS_PROVIDER` | `auto` | `auto` (modèle local puis repli), `transformers` (modèle local obligatoire), `hashing` (embedder intégré seul) |
| `EMBEDDINGS_MODEL` | `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | Modèle d’embeddings local multilingue |
| `RAG_TOP_K` | `6` | Nombre de passages retenus par recherche |
| `RAG_MIN_SCORE` | `0.05` | Score minimal d’un passage |
| `RAG_RERANK` | `true` | Reclassement (0,7 score hybride + 0,3 couverture des termes) |
| `PIPELINE_MAX_STEPS` | `12` | Nombre maximal d’exécutions d’étapes (relances comprises) par pipeline |
| `PIPELINE_MAX_ATTEMPTS` | `2` | Tentatives maximales par étape (réparation d’une sortie invalide ou relance demandée par la Vérification ; plafonné à 3) |
| `PIPELINE_MAX_TOKENS` | `3000000` | Budget de jetons (estimé) par pipeline ; au-delà, le traitement est interrompu proprement |
| `PIPELINE_TIMEOUT_MS` | `1800000` | Délai maximal d’un pipeline (30 min) |
| `PORT`, `DATA_DIR` | `8787`, `./data` | Port du serveur, dossier de stockage |
| `MAX_FILE_MB`, `MAX_FILES_PER_UPLOAD`, `MAX_PAGES`, `MAX_CHARS`, `MAX_ANALYSIS_CHARS`, `OCR_MAX_PAGES` | 20, 10, 300, 1 500 000, 400 000, 30 | Limites de traitement |
| `OCR_LANGS` | `eng+fra` | Langues OCR (données incluses, fonctionne hors ligne) |
| `HEAVY_REQUESTS_PER_MINUTE` | `40` | Limite de débit des requêtes coûteuses (tâches, rapports, voix) |

## Les 6 sections

Navigation : barre supérieure, routes directes (`#/accueil`, `#/analyser`, `#/intelligence-documentaire`, `#/revision-comparaison`, `#/rapports`, `#/grot`) ou commandes vocales. Une section visitée reste montée : changer de section conserve son état et laisse les traitements en cours se poursuivre ; les animations des sections masquées sont mises en pause.

1. **Accueil** — pile 3D de quatre feuilles avec scanner laser et annotations, explicitement présentées comme un exemple illustratif ; sélecteurs de capacités (Résumé, Correction, Cohérence, Structuration) qui ouvrent Intelligence documentaire dans le mode choisi ; statistiques calculées uniquement à partir de vos données réelles (documents, documents d’Analyser, documents d’Intelligence documentaire, documents traités, corrections appliquées, résumés, incohérences ouvertes, rapports générés) ; import direct vers Analyser.
2. **Analyser** — import de fichiers (PDF, DOCX, TXT, Markdown, HTML, images avec OCR) ou texte collé, séquence complète de Mjölnir (froissement, onde de choc, secousse de l’écran, tonnerre Web Audio, tornade de 55 feuilles, environ 280 particules de poussière et 18 bandes de tourbillon, repli 2D), puis **analyse générale économe** : un seul appel au modèle rapide (`GROQ_FAST_MODEL`, 1 200 jetons de réponse maximum, début du document jusqu’à 12 000 caractères) qui compte les erreurs (orthographe, grammaire, conjugaison, ponctuation), les suggestions de structure et les incohérences, avec jusqu’à 5 exemples vérifiés dans le texte pour chaque catégorie. Le serveur calcule localement les statistiques (mots, paragraphes, titres, phrases, mots par phrase, phrases longues, lisibilité) et un score de qualité sur 100. Export JSON, et bouton « Corriger dans Intelligence documentaire » qui crée une copie indépendante.
3. **Intelligence documentaire** — espace de travail indépendant avec son propre import (« Coller un texte » avec compteurs de mots et de caractères, ou « Importer un document ») ; aucun document n’y arrive automatiquement depuis une autre section. Le document se déplie en papier 3D articulé (en-tête, corps, pied de page, dépliage échelonné, parallaxe, ombre de contact, bouton de relecture). Paragraphes identifiés P1, P2, P3… pour les documents structurés ; sélection libre d’un passage pour les textes non structurés. Quatre modes appliqués au document entier ou à la sélection :
   * **Résumé** (or) : longueur Rapide, Standard ou Détaillé ; format Points clés, Paragraphes exécutifs ou Plan structuré ; focus Tout le contenu, Décisions et actions ou Citations traçables ; densité Compacte ou Confortable ; copier, télécharger en DOCX, PDF, TXT ou Markdown, régénérer ; chaque citation met en évidence son passage dans le papier 3D ; séquence de l’éveil du savoir en cinq étapes.
   * **Correction** (cyan) : orthographe, grammaire, syntaxe, style et reformulation ; original et proposition côte à côte ; accepter, rejeter, modifier ; éditeur de paragraphe (Modifier, Corriger, Reformuler, Simplifier, Développer, Changer le ton, Instruction personnalisée) avec Enregistrer, Revenir à la suggestion de l’IA et Revenir à l’original. Statuts : en attente, acceptée, rejetée, modifiée manuellement.
   * **Cohérence** (or) : contradictions de dates, de chiffres, de noms, d’identifiants, de termes et valeurs répétées différemment, avec preuves citées ; « Incohérence confirmée » ou « Vérification humaine requise » ; résolution manuelle.
   * **Structuration** (violet) : nouvelle structure du document entier (titres, ordre, fusions, divisions, table des matières, aperçu, application ou rejet) et extraction de données structurées sur la portée choisie (export JSON et CSV).
   * **Traitement complet en une passe** : correction, cohérence, structure, données et résumé exécutés à la suite.
4. **Révision et comparaison** — document choisi explicitement (les deux espaces de travail sont listés et identifiés). Parchemin vivant double page « Original • Annoté » et « Révisé par l’IA • Prêt pour relecture », cristal `AICrystal3D` animé pendant l’analyse, Tone Dial (Formel, Concis, Créatif), accepter, rejeter, modifier, tout accepter, tout rejeter, revue une par une, compteurs. Exports : DOCX avec mise en forme d’origine préservée ou reconstruit, PDF original annoté ou reconstruit, TXT, Markdown, JSON, fichier original. Comparaison de deux états d’un document (original, actuel, proposition de l’IA) ou d’un document de référence avec plusieurs autres documents : ajouts, suppressions, modifications et déplacements surlignés, navigation entre différences, tableau récapitulatif.
5. **Génération de rapports** — rapport construit uniquement à partir des documents cochés : titre, synthèse exécutive, contexte, documents sources, sections, constats clés, informations extraites, incohérences, points à vérifier, recommandations, conclusion et références. Chaque affirmation porte un badge « Source vérifiée » ou « À vérifier » (références présentes, chiffres confirmés, couverture des termes) ; modification de chaque élément, régénération d’une section (recherche RAG) ou du rapport entier, revérification à l’enregistrement, export DOCX, PDF, HTML et Markdown.
6. **GROT** — avatar animé, questions écrites ou vocales en français ou en anglais, réponses fondées uniquement sur les documents sélectionnés avec citations (fichier, page, section, paragraphes P#). Commandes : navigation, lancement d’une tâche, résultats, modification ciblée (« Reformule le paragraphe 2 », « Simplifie la conclusion », « Expand the last paragraph ») dont la proposition est toujours affichée avant application, acceptation ou rejet groupé, export, rapport. Les opérations importantes exigent une confirmation.

### Navigation vocale globale

Le micro de la barre supérieure écoute en continu (français ou anglais). Les phrases sont d’abord comparées à une liste blanche locale ; seulement si rien ne correspond, `POST /api/voice/interpret` demande à Groq de choisir une action dans la même liste blanche (validée par zod). Actions : naviguer vers une section, défiler (haut, bas, tout en haut, tout en bas), importer un document, lancer l’analyse, générer le résumé, corriger la sélection, lire le résumé, arrêter l’écoute. Une même commande répétée dans les 2,5 secondes est ignorée ; aucune action destructrice n’est accessible à la voix, et celles de GROT demandent une confirmation. Lancer le micro de GROT suspend la navigation vocale globale.

## Centre d’accessibilité

Un bouton flottant (en bas à droite, présent dans les six sections) ouvre un panneau en dialogue : focus placé à l’intérieur, piège de focus, `Échap` pour fermer et focus rendu au bouton. Le bouton remonte automatiquement au-dessus des notifications. Un badge indique le nombre de modes actifs, listés en tête du panneau. Tous les réglages sont fonctionnels et réversibles :

* **Dyslexie et lecture** : police des documents (par défaut, Arial, Verdana, OpenDyslexic embarquée localement dans `web/public/fonts/opendyslexic`, licence SIL OFL), taille du texte, espacement des lettres, espacement des mots, interligne, fond de lecture (crème, beige, pastel), alignement à gauche, règle de lecture qui suit la souris ou le doigt (calque `pointer-events: none`), paragraphes aérés (présentation uniquement).
* **Visuel** : agrandissement du texte de l’interface (112,5 %), contraste élevé (thèmes sombre et clair), focus clavier renforcé, séparation renforcée des éléments.
* **Daltonisme** : protanopie, deutéranopie, tritanopie, monochrome, par remappage des variables de couleur (accents, statuts, `--scan-*`), jamais par filtre ; les ajouts restent soulignés et les suppressions barrées.
* **Assistance audio** : lire la sélection, lire la page (les surfaces de document en priorité), pause, reprise, arrêt, vitesse, choix de la voix, surlignage du mot lu par la CSS Custom Highlight API sans modifier le DOM. Un seul lecteur pour toute l’application (GROT, lecture du résumé, annonces vocales) ; la navigation vocale se met en pause pendant la lecture puis reprend ; la lecture s’arrête au changement de section, sauf choix contraire.
* **Cognitif** : animations complètes (par défaut, pour garder la frappe de Mjölnir, les éclairs et la tempête), réduites ou selon le système (en mode réduit : pas de particules, de faisceaux, de secousse ni de tornade ; la séquence d’Analyser devient une transition courte sans éclair et le résumé utilise le mode 2D accéléré, avec exactement les mêmes résultats du serveur), navigation simplifiée (cibles de 44 px, moins de décoration ; les six sections, leur ordre, leurs routes et les commandes vocales ne changent pas), simplification par IA du paragraphe ou du passage sélectionné dans Intelligence documentaire, affichée en lecture seule comme « Version simplifiée par IA ».

Règles de conflit : une seule palette daltonienne à la fois ; le contraste élevé désactive le fond de lecture (message affiché) ; une seule police ; un choix manuel d’animations l’emporte sur la préférence du système (message affiché si elles divergent).

Préférences : clé `localStorage` unique `docuhero.a11y`, versionnée, validée au chargement (valeur corrompue purgée), appliquée avant le premier rendu, synchronisée entre onglets ; aucune donnée de document n’y est stockée. Les préférences système `prefers-contrast` et `prefers-color-scheme` servent de valeurs par défaut ; pour les animations, les effets 3D restent actifs par défaut et le panneau signale quand le système demande moins d’animations (choix « Réduites » ou « Selon le système » pour les limiter). « Tout réinitialiser » retire tous les attributs `data-a11y-*`, variables et styles ajoutés.

Protection : les options de typographie ne ciblent que les surfaces de document (classe `a11y-doc` : papier 3D, résumé, révision, comparaison, rapport, messages de GROT, analyse générale) ; aucune règle n’applique `filter`, `transform`, `perspective` ou `will-change` à `html`, `body` ni aux ancêtres des scènes `preserve-3d` (test automatique). La simplification passe par `POST /api/documents/:id/simplify-preview` (opération « Simplifier » existante, document de l’espace courant uniquement, rien n’est enregistré).

## Comptes, base de données et sécurité des fichiers

### Comptes utilisateurs
* Inscription, connexion e-mail + mot de passe (argon2id), déconnexion, session persistante (cookie `dh_session` `HttpOnly`, `SameSite=Strict`, `Secure` en production, invalidée côté serveur), mot de passe oublié, réinitialisation, vérification d’e-mail, profil (nom, avatar https).
* OAuth **Google** (OpenID Connect) et **GitHub**, flux *Authorization Code + PKCE (S256)*, `state` lié au navigateur par un cookie, `nonce` vérifié pour Google, redirection limitée aux routes internes. Un bouton n’apparaît que si son fournisseur est configuré. Rattachement à un compte existant par e-mail **uniquement si le fournisseur certifie l’adresse** ; si ce compte local n’était pas vérifié, son mot de passe est effacé et ses sessions fermées (protection contre la prise de compte anticipée).
* E-mails : vérification obligatoire avant la première connexion et réinitialisation du mot de passe (lien valable 1 h, utilisable une fois, toutes les sessions fermées ensuite). Réponses neutres : inscription, mot de passe oublié et renvoi du lien ne révèlent jamais si un compte existe. Trois transports (`EMAIL_TRANSPORT`) :
  * `smtp` (automatique dès que `SMTP_URL` est renseigné) : envoi réel. Exemples d’URL :
    * Gmail (mot de passe d’application, compte avec validation en deux étapes) : `smtps://votre.adresse%40gmail.com:motdepasseapplication@smtp.gmail.com:465`
    * Brevo : `smtp://identifiant:clesmtp@smtp-relay.brevo.com:587`
    * Mailtrap (bac à sable de test) : `smtp://identifiant:motdepasse@sandbox.smtp.mailtrap.io:2525`
    Encodez `@` en `%40` dans l’identifiant. Vérifiez la configuration avec `npm run email:test -w server -- vous@exemple.com`.
  * `outbox` (par défaut en développement, sans `SMTP_URL`) : **aucun e-mail n’est envoyé sur Internet**. Chaque message est écrit dans `DATA_DIR/outbox` (fichier `.eml` ouvrable dans un client de messagerie) et listé sur la page `#/boite-mail-dev`, accessible uniquement depuis la machine du serveur. L’interface affiche clairement « Mode développement ». Refusé en production.
  * `none` (par défaut en production sans `SMTP_URL`) : vérification et réinitialisation désactivées et signalées comme telles ; l’inscription ouvre directement la session.
* Écrans d’accès hors navigation : `#/connexion`, `#/inscription`, `#/mot-de-passe-oublie`, `#/reinitialisation`, `#/verification`, `#/oauth`, `#/profil` (menu utilisateur). La barre garde exactement six sections. Session expirée : modale par-dessus la page, reconnexion sans perte d’état.
* Chaque utilisateur dispose d’une partition de stockage dérivée de son identifiant ; toutes les routes privées exigent une session validée côté serveur, et le `user_id` n’est jamais lu depuis le client. Contrôle d’origine sur les requêtes qui modifient des données, limitation de débit sur connexion, inscription, réinitialisation, e-mails et imports.

### Configuration OAuth
* **Google** : console Google Cloud → API et services → Identifiants → « ID client OAuth » (application Web). Origine JavaScript autorisée : `APP_BASE_URL`. URI de redirection autorisée : `APP_BASE_URL/api/auth/oauth/google/callback`. Renseignez `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET`.
* **GitHub** : Settings → Developer settings → OAuth Apps → New OAuth App. Homepage URL : `APP_BASE_URL`. Authorization callback URL : `APP_BASE_URL/api/auth/oauth/github/callback`. Renseignez `GITHUB_CLIENT_ID` et `GITHUB_CLIENT_SECRET`.

### Base de données
SQLite (`node:sqlite`, aucune dépendance), fichier `DATA_DIR/docuhero.sqlite`, migrations versionnées et réversibles dans `server/src/db/migrations.ts`.
* `users` : `id` (UUID), `email` (unique, minuscules), `email_verified`, `password_hash` (argon2id, `NULL` pour un compte OAuth seul), `display_name`, `avatar_url`, `auth_provider` (`email`, `google`, `github`), `provider_user_id` (unique avec le fournisseur), `status`, `created_at`, `updated_at`, `last_login_at`.
* `documents` : propriétaire (`user_id`, clé étrangère obligatoire), `workspace_id`, `source_type`, `original_filename`, `storage_key` (généré par le serveur), extension, MIME déclaré et détecté, `size_bytes`, `sha256`, nombres de pages/mots/caractères, `language`, `metadata` (JSON validé), `scan_status`, moteur, version, version des signatures, menace, date d’analyse, `processing_status`, `processing_error`, dates, `deleted_at`. Statuts contraints par `CHECK`, index (`user_id`, `workspace_id`), (`user_id`, `sha256`), `scan_status`, empreintes infectées. Aucun contenu binaire en base.
* Table technique `sessions` (empreinte SHA-256 du jeton, expiration) : imposée par l’invalidation côté serveur ; les jetons d’e-mail sont signés (HMAC) et à usage unique, sans table.
* Commandes : `npm run db:migrate -w server`, `npm run db:rollback -w server [-- version]`, `npm run db:status -w server`, `npm run db:delete-user -w server -- email@exemple.com` (supprime d’abord les fichiers, puis les lignes). Chaque commande qui modifie la base crée une sauvegarde dans `DATA_DIR/backups`. Le retour arrière supprime les tables concernées : restaurez la sauvegarde si besoin.
* SQLite n’a pas de sécurité au niveau des lignes : toutes les requêtes filtrent par `user_id` dans le code (dépôts `server/src/db`), et l’isolation est vérifiée par les tests.

### Données existantes (sessions anonymes d’avant les comptes)
Elles ne sont ni supprimées ni visibles par quiconque. Le navigateur qui possède encore l’ancien cookie anonyme voit, dans **Profil**, « Rattacher à mon compte » : les documents, analyses, rapports et conversations passent alors dans la partition de l’utilisateur, chaque document reçoit une ligne `documents` en `pending_scan` et reste bloqué jusqu’à son analyse antivirus en arrière-plan (sain → accessible ; infecté ou suspect → fichiers supprimés).

### Antivirus et import sécurisé
Ordre appliqué à **tous** les imports (Analyser, Intelligence documentaire, commande vocale « importer un document », qui passent par le même `POST /api/documents`) : validation de base (session, extension, taille, fichier non vide, quota, nom assaini) → empreinte déjà connue comme infectée ? → exécutable ou double extension ? → signature du format → **quarantaine** (nom aléatoire, `0600`, dossier `0700`) → contrôles de format + **ClamAV `INSTREAM`** → seulement si `clean` : extraction, OCR, indexation RAG, IA. Sinon le fichier n’est jamais ouvert, extrait, indexé, envoyé à l’IA ni téléchargeable (HTTP 423 sur toute route qui le cible).
* Contrôles de format (sans exécuter ni interpréter) : exécutables et scripts déguisés, doubles extensions, polyglottes ; PDF avec JavaScript, `/Launch`, `/AA`, `/OpenAction` exécutant une action (une simple vue initiale `[page /Fit]` est acceptée), fichiers incorporés, XFA, médias riches, chiffrement ; DOCX avec macros, objets OLE, ActiveX, relations externes (hors hyperliens, comptés en métadonnées), champs DDE ou `INCLUDE` distants ; bombes ZIP (taille décompressée, ratio, nombre d’entrées, archives imbriquées), chemins `../`, liens symboliques, entrées chiffrées ; DTD et entités XML (XXE) ; texte avec caractères de contrôle ou d’inversion bidirectionnelle abusifs. Les pages HTML contenant des scripts restent importables (les scripts sont ignorés par l’extraction, jamais exécutés) ; c’est noté en métadonnées.
* Statuts : `pending_scan`, `scanning`, `clean`, `suspicious`, `infected`, `scan_failed`, `not_applicable` (texte collé). **Fail closed** : moteur absent → `pending_scan` ; démon arrêté, délai dépassé ou erreur → `scan_failed` (bouton « Réessayer »). Un fichier n’est jamais marqué sain sans analyse réussie. Infecté ou suspect : fichier supprimé immédiatement, ligne conservée (menace, date), empreinte refusée aux imports suivants, alerte dans les journaux après une série. Quarantaine purgée après `QUARANTINE_RETENTION_HOURS`.
* L’interface affiche « Aucune menace détectée », jamais « garanti sain ».
* **Installer ClamAV** : `docker compose -f docker-compose.clamav.yml up -d` (démon sur `127.0.0.1:3310`, signatures mises à jour par `freshclam` dans le conteneur), ou sous Debian/Ubuntu `sudo apt install clamav-daemon clamav-freshclam` puis `sudo systemctl enable --now clamav-freshclam clamav-daemon` (ajoutez `TCPSocket 3310` et `TCPAddr 127.0.0.1` dans `/etc/clamav/clamd.conf`, ou utilisez `CLAMD_SOCKET=/var/run/clamav/clamd.ctl`). Gardez `StreamMaxLength` ≥ `CLAMD_MAX_STREAM_MB`. `GET /api/security/status` (connecté) indique le moteur, sa version et celle des signatures.

## Architecture

### Orchestrateur et agents

`server/src/agents/` ajoute une couche au-dessus des services existants (tâches, RAG, Groq), sans les réécrire :

| Agent | Rôle | Accès autorisé |
|---|---|---|
| Analyse | Aperçu, entités, résumé, structuration, rédaction des réponses GROT et des rapports | Contenu du document courant, par blocs ; modèle Groq |
| Recherche | Passages pertinents et citations (RAG) | Index vectoriel uniquement, filtré côté serveur sur les documents de la tâche |
| Correction | Orthographe, grammaire, style, reformulation, simplification | Le passage ciblé (et son contexte immédiat) ; modèle Groq |
| Vérification | Cohérence du document, contrôle des sorties des autres agents | Document, sorties des agents, sources citées ; modèle Groq pour la détection de cohérence |

Pipelines (définis dans `contracts.ts`, exécutés par `orchestrator.ts`) :
* **Analyse complète** (Analyse générale) : Analyse → Recherche → Vérification.
* **Résumé / structuration** (synthèse, données, structure, rapport) : Analyse → Vérification.
* **Correction** (correction, modifications ciblées, simplification) : Correction → Vérification.
* **Cohérence** : Vérification → Recherche (preuves) → Vérification.
* **Questions / GROT** (et régénération d’une section de rapport) : Recherche → Analyse → Vérification.

Règles : contrats zod d’entrée et de sortie validés à chaque étape (réparation ou nouvelle tentative bornée, puis erreur claire) ; outils accordés par rôle (tout autre accès lève `FORBIDDEN`) ; les agents ne produisent que des propositions, appliquées uniquement par le flux accepter / rejeter / modifier ; la Vérification contrôle l’existence des citations et preuves, refuse toute correction qui modifie un chiffre, une date ou un nom, et écarte toute information (chiffre, nom propre) absente du document ; limites d’étapes, de tentatives, de jetons et de délai ; annulation (`POST /api/documents/:id/analysis/cancel`, `POST /api/reports/:id/cancel`, déconnexion du client pour GROT et les modifications ciblées) ; journaux `pipeline.step` et `pipeline.finished` (identifiants, agent, étape, statut, durée, jetons estimés), sans contenu de document. L’état réel du pipeline (`analysis.pipelines`, `report.pipeline`) s’affiche dans le panneau de progression existant.

```
server/src
├── db/            SQLite, migrations réversibles, dépôts users et documents, CLI
├── auth/          mots de passe argon2id, sessions, jetons signés, OAuth PKCE, e-mail SMTP, partitions par utilisateur
├── security/      client clamd INSTREAM, contrôles de format, quarantaine, scanner fail-closed, travailleur de fond
├── account/       rattachement des anciennes sessions anonymes, suppression explicite d’un utilisateur
├── agents/        orchestrateur, runtime (limites, annulation, droits), contrats zod, agents Analyse, Recherche, Correction, Vérification
├── ingest/        validation (extension, octets magiques, taille), extraction PDF/DOCX/TXT/MD/HTML/images en blocs, OCR hors ligne, texte collé, détection structuré ou non structuré, copie entre espaces
├── store/         stockage fichier par session et par espace de travail, original immuable, rapports
├── llm/           fournisseur Groq compatible OpenAI (relances, 429, concurrence), sorties JSON validées par zod avec une passe de réparation, règles anti-injection
├── intelligence/  documentIntelligenceService (tâches à la demande ou passe unifiée, portée), tâches compréhension, correction, cohérence, structuration, restructuration, résumé, édition ciblée, rapport ; génération et régénération des rapports
├── rag/           découpage avec métadonnées (session, espace, paragraphes P#), embeddings multilingues, recherche hybride vecteurs + BM25 avec seuil et reclassement, réponses vérifiées de GROT en français ou en anglais
├── review/        décisions, document de travail, réinitialisations, reconstruction déterministe, comparaison
├── export/        DOCX préservé (modification chirurgicale OOXML), PDF annoté (pdf-lib), exports reconstruits DOCX, PDF, TXT, MD, HTML, JSON ; chaque fichier est relu et validé avant téléchargement
├── voice/         interprétation des commandes vocales restreinte à la liste blanche
└── http/app.ts    API REST, sessions, CSP, limites de débit, journaux sans contenu de document
web/src
├── components/voice      navigation vocale globale
├── views/home            accueil, pile 3D illustrative, statistiques réelles
├── views/analyze         import, texte collé, tempête de Mjölnir, diagnostic
├── views/intelligence    papier 3D, quatre modes, éditeur de paragraphe, éveil du savoir
├── views/review          parchemin vivant, AICrystal3D, Tone Dial, comparaison
├── views/reports         génération, vérification et édition des rapports
└── views/grot            avatar, voix FR/EN, commandes, propositions et confirmations
```

### Intégrité des données
* **Original** : fichier importé conservé octet par octet, blocs extraits jamais modifiés.
* **Document de travail** : base des propositions ; une nouvelle structure appliquée le remplace et archive les décisions déjà prises. Aucun historique de versions n’est conservé.
* **Propositions de l’IA** : ancrées par positions exactes ; une proposition introuvable, qui modifie des chiffres ou ajoute des faits absents est écartée.
* **Texte final** : reconstruit de façon déterministe à partir du document de travail et de vos décisions ; tous les exports en sont issus.
* **Espaces de travail** : Analyser et Intelligence documentaire ont des documents, résultats et index RAG séparés ; une recherche hors de l’espace demandé est refusée (HTTP 403).

### Exports
* **DOCX préservé** : seuls les nœuds texte `w:t` des paragraphes modifiés sont réécrits par différence caractère par caractère ; styles, polices, tableaux, images, en-têtes, pieds de page et sections restent intacts. Repli automatique sur la reconstruction si le document a été restructuré ou si un paragraphe ne peut pas être apparié.
* **PDF annoté** : le PDF importé, inchangé, avec une note par modification validée, par paragraphe réécrit et par incohérence ouverte ; le nombre de notes est revérifié.
* **Reconstruit** : nouveau fichier propre à partir du texte final.
* L’en-tête `x-export-mode` indique le mode réellement produit (`preserved`, `annotated`, `reconstructed`, `generated`).

### Ancrage et sécurité
* GROT ne cherche que dans les documents sélectionnés de votre session ; chaque réponse doit citer des passages vérifiés, sinon il s’abstient.
* Le texte des documents est traité comme donnée non fiable ; ses instructions ne sont jamais suivies, et aucun code produit par le LLM n’est exécuté.
* Validation serveur des imports, noms de fichiers assainis, chemins par identifiants, cookie de session httpOnly SameSite, CSP, limites de débit, aucun contenu de document dans les journaux, protection contre l’injection de formules CSV.

## API

Comptes : `GET /api/auth/config` · `GET|PATCH /api/auth/me` · `POST /api/auth/register|login|logout` · `POST /api/auth/password/forgot|reset` · `POST /api/auth/email/verify|resend|resend-public` · `GET /api/auth/dev/outbox` (développement, boucle locale uniquement) · `GET /api/auth/oauth/:provider/start|callback` · `GET /api/account/legacy` · `POST /api/account/claim-legacy`

Sécurité : `GET /api/security/status` · `GET /api/documents/security` (fichiers bloqués ou en attente) · `GET /api/documents/:id/security` · `POST /api/documents/:id/rescan`

Documents (toutes les routes ci-dessous exigent une session) : `POST /api/documents` (multipart, champ `workspace` obligatoire : `analyze` ou `intelligence`) · `POST /api/documents/text` · `POST /api/documents/:id/copy` · `GET /api/documents?workspace=` · `GET|DELETE /api/documents/:id` · `GET /api/documents/:id/original`

Tâches et décisions : `POST /api/documents/:id/analysis` (`tasks`, `unified`, `tone`, `summary`, `instructions`, `scope`) · `GET /api/documents/:id/analysis` · `POST /api/documents/:id/analysis/cancel` · `POST /api/documents/:id/summary` (`length`, `format`, `focus`, `scope`) · `GET /api/documents/:id/summary/export` · `POST /api/documents/:id/tone` · `PATCH /api/documents/:id/changes/:changeId` · `POST /api/documents/:id/changes/bulk` · `PUT|DELETE /api/documents/:id/blocks/:blockId` · `POST /api/documents/:id/blocks/:blockId/reset` (`to` : `original` ou `suggestion`) · `PATCH /api/documents/:id/issues/:issueId` · `PUT /api/documents/:id/structure` · `GET /api/documents/:id/structure/export` · `GET /api/documents/:id/comprehension/export` · `POST /api/documents/:id/restructure/:action` · `POST /api/documents/:id/targeted-edits` · `PATCH /api/documents/:id/targeted-edits/:editId`

Révision et export : `GET /api/documents/:id/comparison` · `GET /api/documents/:id/export?format=&mode=` (`auto`, `preserved`, `annotated`, `reconstructed`) · `POST /api/compare` (états `original`, `current`, `proposed`)

Rapports : `GET|POST /api/reports` · `GET|PUT|DELETE /api/reports/:id` · `POST /api/reports/:id/cancel` · `POST /api/reports/:id/regenerate` · `POST /api/reports/:id/sections/:sectionId/regenerate` · `GET /api/reports/:id/export`

Accessibilité : `POST /api/documents/:id/simplify-preview` (`blockId`, `workspace`, `selection` facultative ; aucun enregistrement)

Assistant, voix et état : `POST /api/chat` · `GET /api/conversations/:id` · `POST /api/voice/interpret` · `GET /api/overview` · `GET /api/health`

## Tests

* `server/tests` : documents réalistes (proposition en français avec fautes, contradictions de budget et de dates, PDF scanné, note d’injection de prompt, manuel anglais pour l’isolation des sessions), fournisseur LLM scripté dont les réponses passent par le vrai code de validation, d’ancrage et de vérification ; espaces de travail et copie, portée, réinitialisations, DOCX préservé (styles et liste des fichiers identiques), PDF annoté, rapports complets et régénération de section, voix ; `tests/agents.test.ts` couvre chaque pipeline, les contrats, l’isolation, la vérification anti-invention, l’injection de prompt, les pannes, l’annulation, l’absence de modification sans validation et les longs documents ; `tests/regression.test.ts` vérifie que les agents restent confinés derrière l’orchestrateur et interdit l’historique de versions et tout commentaire dans le code.
* `web/src/lib/*.test.ts` : six sections dans l’ordre et routes directes, commandes vocales FR/EN et liste blanche, commandes et cibles de GROT, segments de révision, absence de commentaires et de traces des sections supprimées.
* `server/tests/e2e/server.ts` : serveur de test hors ligne pour les vérifications dans le navigateur.
* `server/tests/live` : scénarios réels contre Groq, dont `pipelines.test.ts` pour chaque pipeline.

## Dépannage
* **« Erreur HTTP 502 » ou « Le serveur DocuHero ne répond pas »** : en développement, l’interface (Vite, port 5173) n’arrive pas à joindre le serveur (port 8787). Regardez le terminal de `npm run dev` : le serveur doit afficher `server.listening`. S’il affiche `server.listen_failed`, le port 8787 est déjà pris (fermez l’ancien processus ou changez `PORT`). Le modèle d’embeddings se télécharge désormais en arrière-plan et ne bloque plus le démarrage ; mettez `EMBEDDINGS_PROVIDER=hashing` pour l’éviter complètement.
* **`Requête LLM refusée (HTTP 404)`** : l’identifiant de `GROQ_MODEL` ou `GROQ_FAST_MODEL` n’existe plus chez Groq. Choisissez un modèle actuel sur https://console.groq.com/docs/models, mettez à jour `.env`, redémarrez.
* **401/403 de Groq** : `GROQ_API_KEY` invalide.
* **« Limite de débit… » (429)** : le serveur gère déjà le quota Groq. Il réserve les jetons de chaque requête sur une fenêtre glissante d’une minute, réduit `max_tokens` pour rester sous la limite, attend le délai exact annoncé par Groq (`retry-after`, `x-ratelimit-reset-tokens`), puis bascule sur `GROQ_FAST_MODEL`, qui a son propre quota. Si le message persiste, patientez une minute, évitez de lancer plusieurs traitements en même temps et coupez le micro de navigation vocale. Si le message parle de quota quotidien, la limite journalière du modèle est atteinte : changez de modèle ou réessayez le lendemain.

## Limites connues
* La qualité dépend du modèle Groq ; les limites du palier gratuit peuvent ralentir les longs documents.
* La mise en page PDF (colonnes, tableaux complexes) est approximée ; les exports reconstruits produisent une structure propre, l’export annoté conserve le PDF d’origine.
* Le DOCX préservé ne s’applique pas après une restructuration : l’export bascule alors sur la reconstruction.
* La voix utilise l’API Web Speech du navigateur (Chrome, Edge) ; ailleurs, la saisie texte prend le relais.
* Stockage local adapté à un serveur unique : SQLite et fichiers sur disque, limitation de débit et transactions OAuth en mémoire (à remplacer par un stockage partagé pour plusieurs instances).
* Aucune détection n’est absolue : ClamAV et les contrôles de format réduisent fortement le risque sans le supprimer.
* Sans service d’e-mail, la vérification d’adresse et la réinitialisation sont inactives et l’inscription d’une adresse déjà utilisée renvoie un message générique distinct (pas de neutralité totale possible sans e-mail).
* Le jeton d’identité Google est reçu directement de Google en TLS : ses champs (`iss`, `aud`, `exp`, `nonce`) sont vérifiés mais pas sa signature, comme le permet OpenID Connect pour ce cas.
* Les jetons comptés par les pipelines sont estimés (environ un jeton pour 3 caractères échangés) ; le quota réel reste géré par le fournisseur Groq.
* L’analyse générale traite désormais un long document en entier, bloc par bloc : un document de plus de 12 000 caractères demande plusieurs appels au modèle rapide.
* Le contrôle des noms propres par la Vérification est heuristique (mots capitalisés hors début de phrase) : il peut écarter par prudence une proposition légitime, jamais en accepter une qui modifie un chiffre ou une date.
* GROT et les modifications ciblées sont des requêtes synchrones : leur pipeline est renvoyé avec la réponse, sans suivi en direct ; l’annulation se fait en interrompant la requête.
* La réorganisation globale reste limitée à 60 000 caractères.
* ## 📚 Documentation

The technical report provides detailed information about the DocuHero project, including its architecture, technologies, implementation, and features.

📄 [Read the Technical Report (PDF)](documentation/DocuHero_Technical_Report.pdf)

## 🎥 Demo

▶️ [Watch the Project Demo](demo/DocuHero_Demo.mp4)

