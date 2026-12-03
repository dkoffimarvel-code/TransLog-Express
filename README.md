# TransLog Express — KODE ERP

ERP de transport et de logistique (TMS/FMS/WMS) pour **TransLog Express** : parc automobile et tournées,
CRM, ventes, entrepôt, logistique et expéditions, douane, tracking, achats et stock, comptabilité et finance, immobilisations,
maintenance des engins, RH, paie, notes de frais, contrôle de gestion, et une application mobile pour les conducteurs.

Toute l'interface est en français. L'application est un serveur Node.js adossé à une base **PostgreSQL**.

## Démarrage rapide

Prérequis : **Node.js 22.5 ou plus récent** et **PostgreSQL 14 ou plus récent** (testé en 16), avec le client
`pg_dump` sur le serveur pour les sauvegardes.

```bash
# 1. PostgreSQL : un serveur existant, ou celui fourni pour le poste de développement
docker compose up -d                      # PostgreSQL 16 sur localhost:5432 (postgres / postgres)

# 2. Application
npm install
cp .env.example .env                      # DATABASE_URL, PORT… (ou variables d'environnement)
npm start                                 # http://localhost:3000  (mobile : http://localhost:3000/mobile)
```

Au premier lancement, la base `translog` est créée si elle n'existe pas (le compte doit avoir le droit CREATEDB,
sinon créez-la d'abord), puis le jeu de démonstration se charge tout seul (environ 20 s).

| Commande | Effet |
|---|---|
| `npm start` | Démarre le serveur (port `PORT`, 3000 par défaut) |
| `npm run seed` | Réinitialise la base avec le jeu de démonstration (dates relatives au jour du chargement) |
| `npm test` | Lance les 93 tests automatisés, chacun sur une base PostgreSQL temporaire (environ 15 s, plus 20 s la première fois) |

## Comptes de démonstration

| Identifiant | Mot de passe | Profil |
|---|---|---|
| admin | admin1234 | Administrateur |
| direction | direction123 | Direction (lecture de tous les modules, validation des grosses commandes) |
| exploitation | exploitation123 | Exploitant / dispatch |
| atelier | atelier123 | Chef d'atelier |
| achats | achats123 | Acheteur / magasinier |
| compta | compta123 | Comptable |
| rh | rh123 | RH & paie |
| controle | controle123 | Contrôleur de gestion |
| conducteur | conducteur123 | Conducteur : application mobile uniquement |
| employe | employe123 | Salarié en libre-service (ses congés, ses notes de frais) |
| commercial | commercial123 | Commercial : CRM et ventes (lecture sur la flotte, l'entrepôt et la logistique) |
| logisticien | logisticien123 | Responsable logistique : entrepôt, expéditions, douane, tracking, facturation logistique |
| declarant | declarant123 | Déclarant en douane : déclarations, contrôles, facturation des honoraires et débours |

Le jeu de démonstration contient 5 dépôts et 1 atelier, 245 véhicules, 242 conducteurs, 320 salariés,
25 clients (dont 6 issus du CRM), 22 fournisseurs et 9 centres de coût. L'historique part du 1er janvier : tournées, pleins,
maintenance, paie, factures, amortissements des exercices antérieurs, budgets, etc. S'y ajoutent 36 pistes,
opportunités et devis, 2 entrepôts (Lyon, Marseille) avec 3 mois de réceptions, préparations et expéditions,
et 5 transporteurs, ainsi que 28 déclarations en douane et des expéditions internationales en cours.

## Variables d'environnement

| Variable | Rôle | Défaut |
|---|---|---|
| `PORT` | Port HTTP | `3000` |
| `DATABASE_URL` | Connexion PostgreSQL | `postgresql://postgres:postgres@localhost:5432/translog` |
| `TEST_DATABASE_URL` | Serveur PostgreSQL utilisé par `npm test` (bases temporaires `translog_test_*`) | `DATABASE_URL` |
| `KODE_DATA_DIR` | Dossier des sauvegardes et de la clé de chiffrement | `./data` |
| `KODE_PG_DUMP` | Chemin de `pg_dump` s'il n'est pas dans le PATH | `pg_dump` |
| `KODE_SECRET_KEY` | Clé de chiffrement AES-256 des IBAN et n° de sécurité sociale (32 octets en hexadécimal ou en base64) | générée dans `data/secret.key` |
| `KODE_BACKUP_KEEP` | Nombre de sauvegardes conservées | `14` |
| `KODE_NO_DEMO` | Base vierge (compte `admin` seul) au lieu du jeu de démonstration | non défini |
| `KODE_LIVE_MS` | Intervalle d'envoi de la carte temps réel (flux SSE), en millisecondes | `5000` |
| `KODE_ADMIN_PASSWORD` | Mot de passe du compte admin initial avec `KODE_NO_DEMO` | `admin1234` |
| `NODE_ENV=production` | Masque le rappel des comptes de démonstration sur l'écran de connexion | |

Le serveur SMTP, les seuils (validation des commandes, tolérance du contrôle à 3 voies, barèmes de frais,
alerte budgétaire), la valorisation du stock (CMUP ou FIFO), le jeton des boîtiers télématiques et
l'identité visuelle se règlent dans **Paramétrage › Société & préférences**. Sans SMTP, les e-mails sont
conservés dans la boîte d'envoi avec le statut « simulé ».

> **Important :** sauvegardez `KODE_SECRET_KEY` (ou `data/secret.key`). Sans cette clé, les IBAN et
> n° de sécurité sociale chiffrés ne peuvent plus être lus.

## Sauvegarde et restauration

- Une sauvegarde est faite à chaud chaque jour, et à la demande depuis **Paramétrage › Sauvegardes**. Elle utilise
  `pg_dump` (instantané cohérent, sans interruption, format compressé `.dump`). Les fichiers sont rangés dans
  `data/backups/`, avec une rotation sur 14 fichiers, et se téléchargent depuis l'écran.
- Pour restaurer sur une nouvelle base :
  ```bash
  createdb translog_restauree
  pg_restore --no-owner -d postgresql://postgres:postgres@localhost:5432/translog_restauree translog-AAAA-MM-JJ...dump
  DATABASE_URL=postgresql://postgres:postgres@localhost:5432/translog_restauree npm start
  ```
  La clé de chiffrement (`KODE_SECRET_KEY` ou `data/secret.key`) doit être la même.

## CRM, ventes, entrepôt et logistique

Quatre applications complètent le transport et la gestion. Elles sont reliées aux modules existants : clients,
ordres de transport, tournées, facturation et comptabilité.

- **CRM.** Pistes avec score automatique (/100) et cycle Nouveau → Contacté → Qualifié → Converti/Perdu.
  - La conversion crée le client, son contact principal et une opportunité.
  - Les opportunités suivent l'étape Découverte → Proposition → Négociation → Gagnée/Perdue. La probabilité et le
    montant pondéré se calculent selon l'étape. Elles se gèrent en liste ou en kanban.
  - Activités (appels, rendez-vous, relances) avec « Mes activités à faire » et alertes de retard.
  - Contacts par client.
  - Tableau de bord « Pipeline commercial » : entonnoir, prévision pondérée, taux de transformation,
    signatures attendues, origine des pistes.
- **Ventes.**
  - Catalogue des prestations : transport, affrètement, entreposage, préparation, manutention.
  - Devis : lignes valorisées depuis le catalogue, remises, totaux HT/TVA/TTC. Le devis est envoyé par e-mail et
    passe l'opportunité en négociation. Quand le client l'accepte, la commande est créée et l'opportunité est gagnée.
  - Commandes : à la confirmation, une commande qui contient du transport crée l'**ordre de transport** pour
    l'exploitation. La livraison de cet ordre, par la tournée ou l'application mobile, met la commande à jour.
  - La facturation crée la facture client en brouillon. Elle suit ensuite le circuit comptable habituel :
    émission, écriture VT, relances.
- **Entrepôt (WMS).** Entrepôts et emplacements par zone : quai, stockage, chambre froide, préparation,
  expédition, quarantaine. Les articles sont gérés par client déposant et le stock par emplacement et par lot,
  avec un journal des mouvements.
  - Réceptions : sur avis d'expédition, avec **rangement dirigé**. Les produits frais et surgelés vont en
    chambre froide. Un emplacement qui contient déjà l'article et a de la place est choisi en premier.
  - La marchandise avariée part en quarantaine. Les écarts sont signalés au client par e-mail.
  - Préparations : contrôle de disponibilité et allocation **premier entré, premier sorti**, en tenant compte
    des réservations en cours. La quarantaine n'est jamais prélevée.
  - Validation de la préparation (poids, colis), puis expédition.
  - Transferts internes et ajustements d'inventaire tracés.
  - Tableau de bord : occupation, flux, stock par déposant, articles sous le seuil.
- **Logistique.** Expéditions confiées soit à la **flotte TransLog**, soit à un **affréteur ou une messagerie**.
  - Flotte : un ordre de transport est créé, puis synchronisé à la livraison.
  - Affréteur ou messagerie : coût d'achat, n° de suivi et e-mail au transporteur.
  - Suivi des étapes, incidents, preuve de réception, marge par expédition, ponctualité par transporteur.
  - **Facturation logistique mensuelle** par client :
    - entreposage calculé au jour le jour en palettes × jours ;
    - palettes reçues ;
    - commandes et lignes préparées ;
    - expéditions livrées.

    Les tarifs viennent du catalogue. Les factures sont créées en brouillon, sans double facturation.

## Douane et tracking

- **Douane.**
  - Nomenclature combinée (codes NC à 8 chiffres) : taux de droit, TVA à l'import, marchandises soumises à
    document (certificat sanitaire, DAE, fiche ADR…).
  - Déclarations d'export (régime 10), d'import (40, 42) et de transit (T1, T2), avec articles, origine
    et origine préférentielle (EUR.1).
  - Calcul à l'import : valeur en douane CIF (fret et assurance répartis au prorata), droits par article
    (nuls sous préférence), TVA sur valeur + droits.
  - Dépôt contrôlé : EORI du client, facture commerciale, pays, documents exigés, pas d'export vers un pays
    de l'UE. Le dépôt attribue un **MRN** et un **circuit** : vert (mainlevée immédiate), orange (contrôle
    documentaire), rouge (visite physique). Le ciblage tient compte de la valeur, des marchandises sous
    document et du premier dédouanement d'un client.
  - Contrôle conforme → mainlevée ; non conforme → rejet, rectification puis nouveau dépôt.
  - Une expédition vers un pays hors UE est marquée « dédouanement requis » : son départ (flotte,
    affrètement, prise en charge) est **bloqué tant que la mainlevée n'est pas accordée**. La déclaration
    se crée depuis l'expédition ; la livraison apure l'export ou le transit.
  - Facturation : honoraires soumis à TVA, droits et TVA import refacturés en **débours hors TVA**
    (compte 4672), sans gonfler le chiffre d'affaires.
  - Tableau de bord : départs bloqués, déclarations en contrôle, délai moyen de mainlevée, circuits, droits
    et taxes du mois, à facturer.
- **Tracking.**
  - Chaque expédition reçoit un **code de suivi public** aléatoire (TL + 8 caractères). La page
    `/suivi?code=…`, sans compte, montre les étapes, l'arrivée estimée, la distance restante du véhicule
    pour la flotte, l'état douanier et l'historique. Elle ne publie ni prix, ni adresse complète, ni nom de
    destinataire, et limite les recherches à 30 par minute et par adresse IP.
  - **API transporteurs** : `POST /api/tracking/events` avec l'en-tête `X-Carrier-Token`. Chaque
    transporteur a son jeton (stocké sous forme d'empreinte, affiché une seule fois, révocable) et ne voit
    que ses expéditions. Statuts PICKED_UP, IN_TRANSIT, HUB, OUT_FOR_DELIVERY, DELIVERED, EXCEPTION ;
    lots de 500 événements, doublons ignorés, rejets motivés.
  - Les tournées de la flotte et l'application mobile alimentent le même suivi (planification, départ,
    livraison, échec).
  - **Notifications client** par e-mail aux étapes clés (prise en charge, en livraison, livrée, incident,
    dédouanée), une seule fois par étape, désactivables par client.
  - **Tour de contrôle** : expéditions en cours, retards, silences de plus de 24 h, incidents, douane en
    attente, origine des événements ; alertes associées.

## Géolocalisation temps réel

- **Engins.** Chaque engin peut recevoir une balise GPS (champ « Balise GPS ») et un rayon autorisé autour de
  son site (400 m par défaut). À chaque position reçue, l'ERP calcule la distance au site et l'état :
  en mouvement, à l'arrêt, **hors site** ou **sans signal** (aucune position depuis 30 minutes).
  - Alertes de géolocalisation (au plus une par type toutes les 10 minutes) : sortie du site (vol, prêt non
    déclaré), utilisation hors horaires (avant 6 h ou après 20 h), vitesse excessive (plus de 20 km/h).
  - La fiche engin montre la position, la distance au site, les minutes d'utilisation du jour et ses
    alertes. Menu Maintenance des engins → Géolocalisation : carte des engins, engins hors site, alertes.
  - Les boîtiers envoient leurs positions sur la même API que les véhicules,
    `POST /api/telematics/ingest` avec l'en-tête `X-Telematics-Token`, en désignant l'engin par
    `equipment_id`, `equipment_ref` ou `box` (numéro de balise) :
    `{"positions":[{"box":"BAL-0003","lat":45.72,"lng":4.83,"speed":6,"ts":"2026-12-03T10:00:00Z"}]}`.
- **Expéditions.** La position d'une expédition suit en direct :
  - le GPS du véhicule de la tournée en cours, pour la flotte ;
  - les coordonnées `lat` / `lng` facultatives envoyées par le transporteur sur `POST /api/tracking/events`
    (coordonnées invalides refusées). Elles sont aussi enregistrées sur l'événement de suivi.
  La position est effacée à la livraison.
- **Carte temps réel** (Tracking → Pilotage) : véhicules, engins et expéditions sur une seule carte, avec
  couches activables, indicateurs, liste filtrable (alertes en tête), fiche de détail et **trajet des
  dernières heures**. La carte se met à jour en continu par un flux Server-Sent Events
  (`GET /api/tracking/live`, toutes les 5 secondes), avec repli automatique sur un rafraîchissement
  périodique. Le flux se ferme quand on quitte l'écran.
- **Droits.** La carte est ouverte aux rôles ayant un droit sur le tracking, la flotte ou les engins. Chacun
  ne voit que ses couches : véhicules (flotte ou tracking), engins (engins ou tracking), expéditions
  (tracking ou logistique). Le nom du conducteur n'apparaît qu'avec le droit flotte.
- **Page publique.** Pendant le transport, `/suivi` affiche une **position approximative** (arrondie à
  environ 1 km) si elle date de moins de 6 heures, jamais l'adresse précise du véhicule.
- **Démonstration.** Le simulateur GPS fait circuler les véhicules et les engins équipés autour de leur site
  aux heures ouvrées. Le jeu de démonstration contient un engin hors site, une balise muette et une
  expédition flotte suivie en direct.
- La carte utilise Leaflet et les fonds OpenStreetMap, chargés depuis Internet. Sans accès Internet,
  l'écran reste utilisable avec la liste et les fiches.

## Ergonomie de l'interface (inspirée d'Axelor)

L'interface web reprend les principes d'ergonomie d'un ERP de type Axelor : un menu latéral unique,
des vues ouvertes en onglets et des barres d'outils identiques sur tous les écrans.

| Élément | Fonctionnement |
|---|---|
| Menu latéral | Toutes les applications du profil en arborescence (application › rubrique › écran). Zone « Rechercher un menu… » en tête (Alt+M) ; le bouton ☰ réduit le menu aux icônes ; sur téléphone, il s'ouvre par-dessus l'écran. |
| Favoris | L'étoile ☆ à côté du titre de chaque vue l'ajoute à la rubrique « Favoris » du menu. |
| Onglets de vues | Chaque écran ouvert garde son onglet et sa position (liste, filtres, fiche). Fermeture par ×, clic molette, Alt+W ou « Tout fermer ». Alt+1…9 passe d'un onglet à l'autre. |
| Vue liste | Barre d'outils : ＋ Nouveau, ✎ Ouvrir, 🗑 Supprimer (sélection multiple par cases à cocher), ⟳ Actualiser, Exporter (Excel, CSV, PDF, impression, import). À droite : recherche, panneau « Filtres » (filtres prédéfinis, filtre personnalisé, regroupement), pagination et bascule liste / kanban. |
| Fiche | Formulaire directement modifiable : pas de mode « Modifier », le bouton 💾 Enregistrer (Ctrl+S) s'active dès la première saisie et un avertissement protège les modifications non enregistrées. Champs regroupés en panneaux (Informations générales, Montants, Notes, Champs personnalisés) avec un panneau « Synthèse » à droite pour les montants calculés. Boutons métier et barre de statut en étapes sous la barre d'outils ; ‹ › pour passer à l'enregistrement précédent ou suivant de la liste (Alt+Page préc./suiv.) ; ⚙ Outils pour imprimer ou dupliquer ; 📎 pour aller au fil d'activité. |
| Raccourcis | Bouton « ? » de la barre du haut ou F1 : Ctrl+K recherche globale, Alt+N nouveau, Ctrl+S enregistrer, Alt+R actualiser, Alt+L retour à la liste. |

Correspondance avec le guide de formation : la « barre d'applications » du haut et le bouton « Plus ▾ »
sont remplacés par le menu latéral ; « Plus d'actions » d'une fiche devient « ⚙ Outils » ; le bouton
« Modifier » disparaît puisque la fiche est modifiable directement. La recherche globale, la cloche des
alertes, le menu du compte, les filtres, le regroupement, l'export, les boutons d'action, la barre de
statut, les onglets de fiche et le fil d'activité sont conservés.

## Architecture

```
server/
  index.js          démarrage, jeu de démo au 1er lancement, tâches planifiées (rapports, sauvegarde, simulateur GPS)
  app.js            API REST, écrans spécifiques, exports, impressions PDF
  schema.js         modèle de données déclaratif (≈ 90 objets : champs, listes, filtres, onglets, kanban)
  engine.js         moteur générique : listes, recherche, filtres, regroupements, fiches, actions, droits, historique
  rights.js         matrice des droits par profil et droits particuliers
  menu.js           menus par application
  auth.js           sessions (cookie HttpOnly 12 h), verrouillage après 10 échecs, jetons d'API
  core.js           paramètres, numérotation, chiffrement, audit, fil d'activité, e-mails
  modules/          règles métier : fleet, purchase, accounting, assets, hr (RH, paie, frais), control, admin, mobile,
                    commerce (CRM et ventes), logistics (entrepôt, expéditions, facturation logistique),
                    customs (douane), tracking (suivi public, API transporteurs, notifications)
  services/         grand livre et stock (ledger), rendu CSV/XLSX/PDF, simulateur GPS
  lib/              accès PostgreSQL, géographie (distances, optimisation 2-opt), générateurs PDF et XLSX
public/             interface web (SPA sans framework) et application mobile PWA (public/mobile)
scripts/seed.js     jeu de démonstration déterministe (seed-commerce.js : CRM, ventes, entrepôt, logistique ; seed-customs.js : douane, tracking)
test/               tests node:test (une instance isolée par fichier)
```

Quelques principes :

- **PostgreSQL.** Les tables sont créées et complétées automatiquement au démarrage à partir de `schema.js`.
  Les règles métier restent écrites de façon séquentielle : `server/lib/db.js` transmet chaque requête à un fil
  d'exécution dédié qui détient la connexion, si bien qu'une opération métier et ses écritures comptables
  s'exécutent dans une seule transaction.
- **Un moteur générique piloté par le schéma.** Chaque objet décrit dans `schema.js` dispose automatiquement
  de sa liste (recherche, filtres prédéfinis et personnalisés, regroupement avec totaux, tri, kanban, exports
  Excel/CSV/PDF, import CSV), de sa fiche (barre de statut, actions, onglets, lignes modifiables, fil d'activité
  avec notes et pièces jointes, impression PDF) et de sa route d'API.
- **Comptabilité intégrée.** Chaque événement métier génère son écriture équilibrée dans les journaux VT, AC, BQ,
  PA, OD et IM, ainsi que ses lignes analytiques par centre de coût. C'est le cas d'une facture, d'un règlement,
  d'une réception, d'une sortie de stock, d'une intervention, de la paie, d'une note de frais, d'une dotation
  ou d'une cession. Balance, grand livre, états financiers, TVA (CA3) et FEC sont calculés à partir de ces écritures.
- **Droits.** Chaque profil a un accès en lecture ou en écriture par module, plus des droits particuliers
  (données sensibles, validations, planification). Les salariés n'accèdent qu'à leurs propres données en
  libre-service. Le conducteur n'utilise que l'application mobile.
- **Traçabilité.** Le journal d'audit enregistre l'utilisateur, la date, l'adresse IP, l'action, l'objet et le
  détail des modifications, y compris les connexions et les exports sensibles (FEC, DSN).

## Application mobile conducteur

Ouvrir `/mobile` sur le téléphone, puis l'ajouter à l'écran d'accueil (PWA « KODE Conducteur »). Elle propose :
les missions du jour, le démarrage de la tournée, la navigation vers chaque point, la livraison avec nom du
réceptionnaire, signature tracée à l'écran et photo, l'échec avec motif, la fin de tournée, les pleins, les notes de frais,
les incidents avec photo, la messagerie avec l'exploitation et le profil (scores, documents).

Hors connexion, chaque action est mise en file d'attente sur le téléphone. Un bandeau
« n action(s) en attente de synchronisation » reste affiché jusqu'au retour du réseau, puis tout est synchronisé
automatiquement. La synchronisation est idempotente : une action rejouée n'est jamais enregistrée deux fois.

## API & intégrations

- API REST : `/api/m/<objet>` (GET liste, POST création), `/api/m/<objet>/<id>` (GET, PUT, DELETE),
  `/api/m/<objet>/<id>/action/<action>`. Spécification OpenAPI : `/api/openapi.json`.
- Authentification : session web, ou en-tête `Authorization: Bearer <jeton>`. Le jeton se génère depuis la fiche
  utilisateur et l'API applique les droits de cet utilisateur.
- Boîtiers télématiques : `POST /api/telematics/ingest` avec l'en-tête `X-Telematics-Token`.
  Corps attendu : `{"device":"GPS-10001","lat":45.76,"lng":4.84,"speed":72}` ou un tableau de positions.
  L'API détecte les survitesses, les sorties de zone, les entrées en zone interdite, les freinages brusques et les ralentis.
- Exports réglementaires : `/api/accounting/fec?year=AAAA` et `/api/payroll/dsn?period=AAAA-MM`.

## Matrice de conformité (cahier de recette)

Les deux cahiers à jour sont dans `docs/` : `Cahier-de-formation-KODE-ERP.docx` (parcours pas à pas par profil, 13 modules, et en annexe A la référence de toutes les saisies : chaque formulaire et chaque champ)
et `Cahier-de-recette-KODE-ERP.docx` (162 cas numérotés, lots R-FLT à R-TEC, plus R-IHM, R-CRM, R-VTE, R-WMS, R-LOG, R-DOU, R-TRK et R-GEO).

| Lot du cahier | Cas | Où le vérifier | Tests automatisés |
|---|---|---|---|
| Parc automobile (§5.1–5.8) | R-FLT-01 à 23 | Parc automobile : tableau de bord, carte temps réel, véhicules, OT, plans d'entretien, pleins, télématique, temps de conduite, audit, planning, planification automatique, messagerie, classement, coûts/km, rapports programmés | `02-flotte`, `07-non-regression` |
| Application mobile (§5.9) | R-MOB-01 à 06 | `/mobile` : missions, preuve de livraison, échec, hors connexion, plein, incident | `06-mobile-donnees` |
| Achats & stock (§6) | R-ACH-01 à 10 | Demandes, commandes (seuils 5 000 € / 25 000 €), réceptions partielles, sorties, inventaires, réapprovisionnement, mouvements | `03-achats` |
| Comptabilité & finance (§7) | R-CPT-01 à 11 | Facturation des tournées, factures, règlements, balance âgée et relances, contrôle à 3 voies, rapprochement bancaire, TVA, grand livre, états financiers, FEC | `04-finance` |
| Immobilisations (§8) | R-IMM-01 à 05 | Registre, plans linéaire et dégressif, clôture annuelle sans doublon, cession | `04-finance` |
| Engins (§9) | R-ENG-01 à 03 | Parc d'engins, échéances VGP, interventions et coûts | `02-flotte`, `07-non-regression` |
| RH (§10) | R-RH-01 à 06 | Dossiers (données sensibles chiffrées et masquées), congés, présences, formation, recrutement, organigramme | `01-securite`, `05-rh-paie` |
| Paie (§11) | R-PAI-01 à 06 | Préparation, bulletins, validation (journal PA, échéances), paiement, DSN, masse salariale et simulation | `05-rh-paie` |
| Notes de frais (§12) | R-NDF-01 à 03 | Saisie, barèmes, validation, remboursement en paie ou par virement, suivi par centre de coût | `05-rh-paie`, `06-mobile-donnees` |
| Contrôle de gestion (§13) | R-CDG-01 à 05 | Suivi budgétaire, clés de répartition, rentabilité par client, contrat ou tournée, écritures analytiques | `04-finance` |
| Interfaces (§13 bis) | R-INT-01 à 09 | Flux OT → stock → DA → commande → réception → facture → compta → analytique ; tournées → facturation → VT ; paie → PA ; frais → paie | tous les fichiers |
| CRM & ventes (extension) | — | Pistes, conversion, opportunités, devis → commande → ordre de transport → facture, pipeline | `08-crm-ventes` |
| Entrepôt & logistique (extension) | — | Réception et rangement dirigé, quarantaine, préparation FIFO, expéditions flotte/affrètement, facturation logistique | `09-entrepot-logistique` |
| Douane & tracking (extension) | — | Droits et TVA import, dépôt et circuits, blocage des départs, débours, API transporteurs, notifications, page publique | `10-douane-tracking` |
| Exigences techniques (§14) | R-TEC-01 à 13 | Connexion et verrouillage, droits, masquage, audit, API et jetons, télématique, import/export, sauvegardes, performance, champs personnalisés, thèmes, non-régression | `01-securite`, `06-mobile-donnees`, `07-non-regression` |

Les cartes utilisent les fonds OpenStreetMap, ce qui demande un accès à Internet. Sans réseau, les positions
s'affichent sous forme de liste.

## Limites connues

- Les taux de cotisations et le format DSN sont fournis à titre de démonstration. Leur validation réglementaire
  revient à l'expert paie, comme le prévoit le cahier.
- La connexion aux boîtiers réels passe par l'API d'ingestion. Un simulateur déplace les véhicules en
  circulation toutes les 5 s (désactivable dans les paramètres).
