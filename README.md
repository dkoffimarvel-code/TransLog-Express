# TransLog Express — KODE ERP

ERP de transport et de logistique (TMS/FMS) pour **TransLog Express** : parc automobile et tournées,
achats et stock, comptabilité et finance, immobilisations, maintenance des engins, RH, paie, notes de
frais, contrôle de gestion, et une application mobile pour les conducteurs.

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

Le jeu de démonstration contient 5 dépôts et 1 atelier, 245 véhicules, 242 conducteurs, 320 salariés,
19 clients, 22 fournisseurs et 9 centres de coût. L'historique part du 1er janvier : tournées, pleins,
maintenance, paie, factures, amortissements des exercices antérieurs, budgets, etc.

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
  schema.js         modèle de données déclaratif (≈ 60 objets : champs, listes, filtres, onglets, kanban)
  engine.js         moteur générique : listes, recherche, filtres, regroupements, fiches, actions, droits, historique
  rights.js         matrice des droits par profil et droits particuliers
  menu.js           menus par application
  auth.js           sessions (cookie HttpOnly 12 h), verrouillage après 10 échecs, jetons d'API
  core.js           paramètres, numérotation, chiffrement, audit, fil d'activité, e-mails
  modules/          règles métier : fleet, purchase, accounting, assets, hr (RH, paie, frais), control, admin, mobile
  services/         grand livre et stock (ledger), rendu CSV/XLSX/PDF, simulateur GPS
  lib/              accès PostgreSQL, géographie (distances, optimisation 2-opt), générateurs PDF et XLSX
public/             interface web (SPA sans framework) et application mobile PWA (public/mobile)
scripts/seed.js     jeu de démonstration déterministe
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
| Exigences techniques (§14) | R-TEC-01 à 13 | Connexion et verrouillage, droits, masquage, audit, API et jetons, télématique, import/export, sauvegardes, performance, champs personnalisés, thèmes, non-régression | `01-securite`, `06-mobile-donnees`, `07-non-regression` |

Les cartes utilisent les fonds OpenStreetMap, ce qui demande un accès à Internet. Sans réseau, les positions
s'affichent sous forme de liste.

## Limites connues

- Les taux de cotisations et le format DSN sont fournis à titre de démonstration. Leur validation réglementaire
  revient à l'expert paie, comme le prévoit le cahier.
- La connexion aux boîtiers réels passe par l'API d'ingestion. Un simulateur déplace les véhicules en
  circulation toutes les 5 s (désactivable dans les paramètres).
