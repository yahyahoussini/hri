# HRI (الهري)

HRI is a shop-management program for Moroccan wholesale and retail grocers (the *hri*) and similar shops: till and tickets, the customer credit book, purchases and supplier invoices, stock, till days and cheques, charges and recurring bills, staff and salaries, and day, week, month and year reports. Three access levels (propriétaire, gérant, caissier). French, Arabic (right to left) and English.

**Live demonstration** (a made-up shop, nothing is kept): https://yahyahoussini.github.io/hri/

## Two programs

| Program | Who uses it | Source | Build | Output |
|---|---|---|---|---|
| The shop program | The shop: owner, gérant, caissiers | `src/` | `npm run build` | `dist/` |
| The back office | The seller of HRI, alone, on the seller's own computer | `backoffice/`, `platform/migrations/` | `npm run build:backoffice` | `dist-backoffice/` |

Both are static web pages. Each keeps its data in the browser of the computer it runs on, in an embedded Postgres database (PGlite, stored in IndexedDB). The seller hosts both. The back office stays private: never at a public address, reachable only from the seller's own IP address.

### The shop program

- Installs from the browser (Chrome or Edge) and runs on the shop's own computer with no internet after the first visit.
- Licence codes (trial, lifetime, monthly, yearly) are signed by the seller and checked on the shop's computer with no internet.
- Sealed backup files, PIN sign-in, rights checked inside the database, a sealed journal.
- Or installs on Windows from a setup file, with no browser and no internet at all ([docs/desktop.md](docs/desktop.md)).
- Devices: an ESC/POS receipt printer (USB, serial, a printer installed in Windows, or the system's print dialog), a cash drawer on that printer, a barcode scanner that types like a keyboard or the camera of the phone, tablet or computer, and the card terminal's slip number. None has yet been tried on real hardware.

### The back office

Creates clients in three steps and sends them an invitation link, signs licence codes and sends an activation link, switches parts on or off per client, follows payments and what is due each day, and reads clients' backups with their recorded agreement.

## Try it

You need Node 22 or newer.

```bash
npm install
npm run dev               # the shop program
npm run dev:backoffice    # the back office (port 5174)
npx vitest run            # the automatic tests: 1,209 tests in 139 files
npm run typecheck
npm run build             # the shop program, into dist/
npm run build:backoffice  # the back office, into dist-backoffice/
```

`npm run dev` starts in `local` mode and trusts no licence key: the trial runs. To see the demonstration shop, open it from the welcome screen, or set `"mode": "demo"` in `public/hri-config.json`. To build for real shops with your key inside: `HRI_LICENCE_KEYS="<your public key>" npm run build`.

## The demonstration shop

Everything in it is made up: "Hri Al Baraka" in Casablanca, with a dépôt, two suppliers, customers on credit and a week of sales.

| Person | Role | PIN |
|---|---|---|
| Hassan El Amrani | Propriétaire | 1111 |
| Salma Bennani | Gérant | 2222 |
| Youssef Idrissi | Caissier | none |
| Khadija Alaoui | Caissier | none |

## Documents

| Document | What it says |
|---|---|
| [docs/fit-check.md](docs/fit-check.md) | Does HRI fit how a Moroccan hri really works? Point by point, with what is still open and a first-week checklist. |
| [docs/whats-built.md](docs/whats-built.md) | Each screen, what the tests cover, what is proven in code only, what is not built. |
| [docs/hosting.md](docs/hosting.md) | Hosting both programs, the web-server files in `deploy/`, the licence key, the first client. |
| [docs/desktop.md](docs/desktop.md) | HRI installed on Windows: making the setup file, giving it to a shop, printing through Windows. |
| [docs/super-admin.md](docs/super-admin.md) | One back office shared with the seller’s other programs: what it asks of HRI. |
| [docs/server.md](docs/server.md) | The seller's online server: shops linked to it, codes renewed by themselves, payments, the day's totals, mailed reports, sealed backups. |
| [docs/market-study.md](docs/market-study.md) | The shop programs already sold in Morocco, where each was read, what HRI does the same way and what it changed because of them. |
| [docs/security.md](docs/security.md) | What protects what, and what is not protected. |
| [docs/hardening.md](docs/hardening.md) | The locks against getting round the licence, one by one. |
| [docs/system-plan.md](docs/system-plan.md) | The plan of the whole system. |
| [docs/concept.md](docs/concept.md) | The first concept. |

## State of the build

All 1,209 tests pass; the type check is clean; the three builds succeed (shop program, back office, online server). Not built: the connection to the card-payment company (NAPS) on the server. The Windows installer is not signed. The online server has only run on the build machine. Never tried: real printers, drawers, scanners, phone cameras and card terminals; the Windows version on a shop's computer. Details in [docs/whats-built.md](docs/whats-built.md) and [docs/fit-check.md](docs/fit-check.md).

## Layout of the repository

| Path | What it holds |
|---|---|
| `src/` | The shop program (React, TypeScript, Tailwind). `src/lib/api.ts` is its only way to the data. |
| `src/lib/local/` | The shop program on the shop's computer: database engine, PIN sign-in, licence, clock, backups, service worker. |
| `src/lib/guard/` | The licence locks: self-repair and the second signature reader. |
| `src/lib/devices/` | Printer, drawer and ticket layout. |
| `public/` | `hri-config.json`, `sw.js`, the web app manifest and icons. |
| `supabase/migrations/` | The shared database: tables in schema `hri`, API functions in `public`. |
| `db/` | Files for the embedded database only (schema `hri_local`). |
| `backoffice/`, `platform/migrations/` | The back office and its database. |
| `build/` | Build steps: hygiene checks and the hard-to-read licence code. |
| `desktop/` | The Windows version: the window, the installer, the script that packs them. |
| `deploy/` | Web-server settings for nginx, Apache and Caddy. |
| `tests/` | The automatic tests (Vitest). |
| `docs/` | The documents above. |
