# HRI (الهري)

HRI is a shop system for Moroccan wholesale grocers (the *hri*) and similar shops: a till, a credit book, stock, purchases, charges, staff, reports and backups. It speaks French, Arabic (right to left) and English.

This repository holds two separate programs:

| Program | Who uses it | Source | Built with | Output |
|---|---|---|---|---|
| The shop program | The shop: owner, gérant, caissiers | `src/` | `npm run build` | `dist/` |
| The back office | The seller of HRI, alone, on the seller's own computer | `backoffice/`, `platform/migrations/` | `npm run build:backoffice` | `dist-backoffice/` |

Both are static web pages. Neither needs a server of its own: each keeps its data in the browser of the computer it runs on, in an embedded Postgres database (PGlite, stored in IndexedDB).

## The shop program

- Runs in the shop's browser. The database lives on the shop's computer.
- Works without internet after the first visit. A service worker (`public/sw.js`) keeps the program's files. Chrome and Edge can install it as an app.
- Parts: till (always on), credit, stock, purchases, charges, staff, reports, backup. The licence says which parts are on.
- Réglages has five tabs: Magasin, Appareils, Rapports (the closing time and where reports go; shown when the shop has the reports part), Licence and Sauvegarde. The team screen has the people, their rights and the journal.
- Three roles: propriétaire (owner), gérant (manager), caissier (cashier). The owner can switch most rights of the other two on or off. Rights are checked inside the database functions, not in the screens.
- Each person signs in with a PIN, kept as a slow hash. Five wrong PINs lock that PIN for 15 minutes. An owner who forgot their PIN presses "Code PIN oublié ?" and types a new code from the seller. When a caissier needs a manager's right, a manager types their PIN on the caissier's screen; that approval is good for that one act, its ticket or till and its amount, once.
- Licence codes are signed by the seller (ECDSA P-256) and checked on the shop's computer with no internet (`src/lib/licence.ts`). Kinds: trial, lifetime, monthly, yearly. A code can be tied to one computer's code. Monthly and yearly codes carry days of grace.
- The shop trusts the seller's public keys built into `index.html` (the line `<meta name="hri-licence-keys">`, filled by `HRI_LICENCE_KEYS` at build time), else the keys it pinned in its own database the first time it met them, else those of `hri-config.json`. The shop's dates, parts and number of tills always follow the signed code in use, checked again at every start and after a restore.
- The seller can stop a licence by publishing a signed list, `hri-licences.txt`, next to the program. The shop reads it when it has internet.
- A backup is one `.hribak` file, sealed with a passphrase when the person gives one (`src/lib/backupFile.ts`, `src/lib/strongbox.ts`).
- Devices (`src/lib/devices/`): an ESC/POS receipt printer over WebUSB or Web Serial (or the system's print dialog), a cash drawer plugged into that printer, a barcode scanner that types like a keyboard, and the bank's card terminal, recorded by its slip reference.

### Its three modes

The mode comes from `hri-config.json`, the settings file next to `index.html` (read by `src/lib/config.ts`). A missing or broken file gives the defaults, so the program always starts.

| Mode | What it does |
|---|---|
| `local` (default) | A real shop on this computer. The first start asks for the shop's name and the owner's PIN, and a trial begins. |
| `demo` | The made-up demonstration shop, built in memory at each start. Nothing is kept. |
| `cloud` | The same screens against a Supabase project, with e-mail and password sign-in. Needs `supabaseUrl` and `supabaseAnonKey` (or the build variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`). Without both, the program falls back to `local`. Not yet tried against a real Supabase project. |

In `local` mode the welcome screen can also open the demonstration shop beside the real one.

## The back office

The seller's own program, separate from the shop program, for the seller alone. Its pages: Today, Clients (with each client's file), Licences, Money, Backups, Analytics, Access, Journal and Safety. It holds clients, contracts with a price the seller sets freely for each client, licence codes, the list of stopped licences, money due and paid, clients' backups (opened read-only or handed back, only with the client's recorded agreement), analytics, accounts (roles owner, sales, support; only the owner signs codes), and a sealed export of everything. It keeps its data in its own browser, on one computer, like the shop program: the server only hands out its files. The private signing key is kept in a box sealed with a passphrase. It gives "The line for index.html" that the shop program needs. [docs/hosting.md](docs/hosting.md) shows how to let only the seller's own IP address reach it.

## Try it

You need Node 22 or newer.

```bash
npm install
npm run dev               # the shop program
npm run dev:backoffice    # the back office (port 5174)
npx vitest run            # the automatic tests (also: npm test)
npm run typecheck
npm run build             # the shop program, into dist/
npm run build:backoffice  # the back office, into dist-backoffice/
```

`npm run dev` starts in `local` mode with the repository's `public/hri-config.json`, which names no key, and an `index.html` whose key line is empty. The program then trusts no key: the trial runs, and Réglages › Licence says that no code can be applied and to contact the seller. To try codes made with the public demonstration key, add `"demoKey": true` to that file. To see the demonstration shop at once, set `"mode": "demo"`, or open it from the welcome screen.

To build the shop program for real shops with your key inside: `HRI_LICENCE_KEYS="<your public key>" npm run build` (several keys separated by commas).

The service worker is registered only in a built program, not under `npm run dev`.

To host the two programs for real shops, read [docs/hosting.md](docs/hosting.md).

## The demonstration shop

Everything in it is made up.

- The shop: "Hri Al Baraka", Casablanca, with a dépôt, five product families, two suppliers ("Grossiste Central Derb Omar", "Distribution Atlas") and a week of sales.
- Customers on credit, among them "Épicerie Al Amal", "Supérette Anfa", "Café Atlas", "Hanout Si Brahim", "Snack Bab Marrakech" and "Mme Naïma (voisine)".
- The people:

| Person | Role | PIN |
|---|---|---|
| Hassan El Amrani | Propriétaire | 1111 |
| Salma Bennani | Gérant | 2222 |
| Youssef Idrissi | Caissier | none |
| Khadija Alaoui | Caissier | none |
| Mehdi Tazi | Caissier, invited, not yet joined | none |

The back office can load ten made-up client shops ("Load examples", on the Safety page). Their codes are signed with the public demonstration key, so they open no shop program that trusts a real seller's key.

## Layout of the repository

| Path | What it holds |
|---|---|
| `src/` | The shop program (React, TypeScript, Tailwind). `src/lib/api.ts` is its only way to the data. |
| `src/lib/local/` | The shop program on the shop's computer: database engine and upgrades, PIN sign-in, licence, clock, stop list, backups, service worker registration. |
| `src/lib/devices/` | Printer, drawer and ticket layout. |
| `public/` | `hri-config.json`, `sw.js`, the web app manifest and icons. Copied as they are into `dist/`. |
| `supabase/migrations/` | The shared database: tables in schema `hri`, API functions in `public`. Runs on Supabase and in the embedded Postgres. |
| `db/` | Files for the embedded database only: a stand-in for Supabase's sign-in tables, and the local functions (schema `hri_local`). Never run on Supabase. |
| `backoffice/` | The back office's screens and code. |
| `platform/migrations/` | The back office's database (schema `platform`, API functions `bo_*`). |
| `tests/` | The automatic tests (Vitest). |
| `docs/` | The plan, the first concept, hosting, security and what is built. |
| `design/` | Early screen mockups. |

## State of the build

The parts listed above are built, and most of their rules are covered by automatic tests. No test is marked as a known fault. Devices, months of use of browser storage, printed layouts, the create-shop and restore flows and the back office in a real browser, and the `cloud` mode have not been proven in real conditions. Not built: reports sent with nobody at the computer, backups that reach the seller by themselves, several computers sharing one database, and a desktop installer. Details: [docs/whats-built.md](docs/whats-built.md). What protects what, and what is not protected: [docs/security.md](docs/security.md).

Other documents: [docs/system-plan.md](docs/system-plan.md) (the plan of the whole system) and [docs/concept.md](docs/concept.md) (the first concept).
