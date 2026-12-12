# HRI (الهري)

Point of sale, stock and customer credit for Moroccan shops: hanouts, attars, wholesalers, hardware stores and parapharmacies. French, Arabic (right to left) and English.

HRI is the first app of a planned suite of SaaS products built for Morocco.

## Status

First working version (December 2026). The database, the business rules, the three access levels and seven screens are built and tested. It runs today as a demo shop inside the browser, and that demo is online. It has not been connected to a real Supabase project yet. See "What is not done yet" below.

## Try it

The demo is online: https://yahyahoussini.github.io/hri/

It is public, so anyone with the link can open it. It shows only a made-up shop ("Hri Al Baraka", Casablanca) with a week of sales. The shop runs inside your own browser: nothing you type leaves your device, and a reload starts the demo afresh.

To run it on your own machine instead, you need Node 22 or newer:

```bash
npm install
npm run dev
```

Then open the address it prints.

Choose who to enter as:

| Role | Demo person | PIN for approvals |
|---|---|---|
| Propriétaire (owner) | Hassan El Amrani | 1111 |
| Gérant (manager) | Salma Bennani | 2222 |
| Caissier (cashier) | Youssef Idrissi | none |

All names, shops and figures in the demo are made up.

## The three access levels

| | Propriétaire | Gérant | Caissier |
|---|---|---|---|
| Sell at the till, take debt payments | yes | yes | yes |
| Open and close their own till | yes | yes | yes |
| See stock and prices | yes | yes | yes |
| Discount above the ceiling, change a price, go over a credit limit | yes | yes | needs a manager's PIN |
| Cancel a ticket, take goods back | yes | yes | needs a manager's PIN |
| Products, prices, stock corrections, deliveries, suppliers | yes | yes | no |
| Credit limits, price levels, till days, cheques, expenses | yes | yes | no |
| Dashboard | yes | yes | no |
| Add, pause and reset cashiers | yes | yes | no |
| Profit figures, journal of sensitive actions | yes | no | no |
| Roles, rights table, shop settings, ownership | yes | no | no |

These are the defaults. The owner can switch any right on or off for gérants or caissiers of their shop from "Équipe & accès", except the last line, which always stays with the owner.

The rules are enforced in the database, not in the screens: a screen only decides what to show. When a caissier needs a manager, the manager types their PIN on the caissier's screen; five wrong PINs in a row lock that PIN for 15 minutes, and every approval is written to the journal.

## What is built

| Screen | What it does |
|---|---|
| Caisse (till) | Products by family, search and barcode, packs (carton, sac), sale by weight, three price levels (détail, demi-gros, gros) set by the customer, discount, cash / card / cheque / transfer, part on credit, ticket, cash in and out, closing with a count and a Z report |
| Tickets | Every ticket, reprint, cancel, take goods back |
| Clients & crédit | The credit book: what each customer owes, their limit, statement, payments (oldest ticket first), corrections |
| Stock | Quantities per stock room, corrections, transfers, products and prices, deliveries from suppliers, what is owed to suppliers, movements |
| Journées & chèques | Past till days with their gaps, cheques to deposit, clear or mark as bounced, expenses |
| Équipe & accès | Members, invitations, roles, rights table, journal, shop settings |
| Tableau de bord | Sales today and over the week, credit outstanding, how people paid, top products, debtors, stock alerts, profit (owner) |

## How it is made

- `supabase/migrations/`: the database. 39 tables in a private schema and 59 API functions; every function checks the caller's shop and rights before doing anything. The same SQL runs on Supabase and on the Postgres embedded in the demo.
- `db/local_auth_shim.sql`: stands in for Supabase's sign-in tables in the demo and the tests.
- `src/`: the app (React, TypeScript, Tailwind). `src/lib/api.ts` is its only way to the data.
- `tests/`: the checks, see below.
- `docs/concept.md`: the first product concept.
- `docs/system-plan.md`: the wider plan (12 December): every part of the system, the two licences, offline work, devices, reports and the back office.
- `design/screens/`: the first screen mockups (older green look; the app follows the brandhub.ma look instead).

## Checks

```bash
npm test          # all checks
npm run typecheck
npm run build
```

- Business rules and access levels (`access`, `sales`, `credit`, `cash_stock`): run against a real Postgres with the real migrations.
- The demo shop's books agree (`demo_seed`).
- Every text exists in French, Arabic and English, and every call from a screen names a real function with its real parameters (`app_contract`).
- The screens themselves are opened and clicked as the owner, the gérant and the caissier, in the three languages (`ui_screens`): every screen and tab opens, a sale goes through, a caissier is stopped until a manager's PIN, and a right switched on by the owner reaches the caissier.

The screen checks run without a real browser and load no stylesheet, so they do not check how the screens look. They do refuse two ground colours on one element, the one fault of that kind met so far.

### Seen in a real browser

On the online demo, in French unless said otherwise:

- As the owner, in a desktop-size window: the start screen, the dashboard, the till with a cash sale and its ticket, the tickets, the customers and one customer's account, the stock quantities, the till days, the team and the rights table.
- As the gérant: every screen and tab open to that role, the team and till screens in English, the till in Arabic, and the till and the till days in a phone-size window in Arabic.
- As the caissier: a discount above the limit, approved with the gérant's code.

Two rounds of faults showed and were fixed. The first had five; the largest was the blue figure card coming out white with white text. The second had eleven smaller ones, among them a panel title that said "today" over seven days of figures, a pack size printed twice, the paper-book debt missing from "oldest unpaid", odd hours on the demo's past days, the minus sign landing behind the figure in Arabic, and a "More" button on the phone that hid where it led.

Not yet seen in a real browser: the owner's journal and shop-settings tabs, and a printed ticket.

## What is not done yet

- Most of the app has been looked at in a real browser (see "Seen in a real browser" above). Printing still needs a human eye, and so does a real phone.
- Not connected to a real Supabase project. The code path exists (`src/lib/cloud.ts`) and is untested.
- No offline mode yet. Sales carry an id made on the device, so a retry is never saved twice; the queue that holds sales while the connection is down is not built.
- Cashiers join by e-mail invitation. A quick PIN sign-in on a shared till is not built.
- No screen for a full inventory count yet (the database function exists).
- Invoices with TVA, WhatsApp reminders, subscriptions and billing are later phases of the concept.

## Updating the online demo

The online demo is the built app, served by GitHub Pages from the `gh-pages` branch. To update it: run `npm run build`, replace the contents of the `gh-pages` branch with the contents of `dist/`, keep the empty `.nojekyll` file there (one built file starts with `__`, which Pages would otherwise skip), and push. GitHub publishes it within a minute or two.

## Going live with Supabase

1. Create a Supabase project and keep it for HRI alone (the migrations lock down the `public` schema).
2. Run the files of `supabase/migrations/` in order. Do not run `db/local_auth_shim.sql` there.
3. Put the project's URL and anon key in `.env.local`:

   ```
   VITE_SUPABASE_URL=...
   VITE_SUPABASE_ANON_KEY=...
   ```

4. `npm run build` and host the `dist/` folder.

Without those two values the app starts the demo shop.
