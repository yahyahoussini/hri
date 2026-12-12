# The online server

The shop program works alone on the shop's computer. The online server is the seller's side of it: one program, on the seller's own machine, that the shops talk to when they have internet. It is what makes HRI a subscription product and not only a program with codes typed by hand.

This page says what the server does, how to start it, what each setting means, and what is still missing. Addresses here are examples: `office.example.ma` for the seller's server, `shop.example.ma` for the shop program, `203.0.113.10` for the seller's own internet address.

## 1. What it does

| Job | How |
|---|---|
| Serves the back office | The back office's pages and its data are served only to the internet addresses listed in `HRI_ADMIN_IPS`. Any other address gets a plain 404, as if nothing were there. The first visit asks for the set-up code (`HRI_SETUP_CODE`) to create the seller's account; afterwards the seller signs in with a password. |
| Links each shop | The shop's owner types the client reference the seller gave (Réglages › Licence › Lien avec le vendeur). The shop program then asks the server to be linked. The seller sees the request in the back office (Supervision) and accepts or refuses it. Nothing about a shop is accepted before that. |
| Gives and renews licence codes | Once a shop is linked, its first code is signed on the server and the shop program picks it up by itself. A renewal after a payment arrives the same way. The owner types nothing. |
| Takes payments | For a monthly or yearly client with automatic payment on, the server prepares a payment request when the paid period nears its end, and the shop shows "Payer maintenant". When the payment company confirms, the licence is renewed. See part 5 for what exists today. |
| Receives the day's figures | A linked shop, when the seller's watch is on for it, sends a few totals: sales and tickets of the day, credit given and collected, what customers owe, cash in the drawer, products low or out of stock, the time of the last sale. No ticket, no product name, no customer name. |
| Sends the reports by e-mail | After closing time the shop program hands the day's report (and the week's, month's, year's when due) to the server, which mails it to the address the owner chose. Needs `HRI_SMTP_URL`. |
| Keeps the sealed backups | Each automatic backup is sent sealed with the owner's passphrase. The server stores it and the back office lists it. The server cannot open it. |
| Stops a licence | A licence stopped in the back office reaches the shop at its next visit, and the shop program goes to its limited mode. |

A shop without internet keeps selling. It talks to the server when the connection is back.

## 2. What you need

- A machine you control with **Node 22 or newer** (a small VPS is enough) and a web server in front for https (the `deploy/` folder has an nginx example).
- Your own internet address or addresses for `HRI_ADMIN_IPS`.
- A set-up code of your choice, at least 12 characters.
- An SMTP account if reports are to be mailed.
- A merchant account at a payment company if cards are to be charged (part 5).

## 3. Build and start

```
npm ci
npm run build:server        # gives dist-server/ : server.mjs and the back office's pages
```

Copy `dist-server/` to the machine, then:

```
TZ=Africa/Casablanca \
HRI_PUBLIC_URL=https://office.example.ma \
HRI_ADMIN_IPS=203.0.113.10 \
HRI_SETUP_CODE='a long phrase only you know' \
HRI_TRUST_PROXY=1 \
node server.mjs
```

It listens on `127.0.0.1:8787`. Put nginx (or another web server) in front with a certificate, and pass the visitor's address on in `X-Forwarded-For`.

The shop program learns where the server is from its `hri-config.json`:

```json
{ "mode": "local", "server": "https://office.example.ma" }
```

## 4. Settings

All are environment variables, read once at start.

| Variable | Meaning |
|---|---|
| `HRI_PUBLIC_URL` | The server's own https address, as the shops and the payment company see it. Required. |
| `HRI_ADMIN_IPS` | The addresses allowed to open the back office, separated by commas. Required: the server refuses to start with an empty list. |
| `HRI_SETUP_CODE` | Asked once, to create the seller's account. At least 12 characters. |
| `HRI_PORT`, `HRI_HOST` | Where it listens. Default `8787` on `127.0.0.1`. |
| `HRI_TRUST_PROXY` | `1` when a web server in front passes the visitor's address in `X-Forwarded-For`. Leave it out when the server is reached directly. |
| `HRI_DATA_DIR` | Where the database and the nightly copies are kept. Default `data/` beside the program. |
| `HRI_KEEP_COPIES` | How many nightly copies of the database are kept. Default 14. |
| `HRI_PUBLIC_DIR` | Where the back office's pages are. Default `public/` beside the program. |
| `HRI_SIGNING_PASSPHRASE` | The passphrase of the licence signing key, so the server can sign codes with nobody there. Without it, codes wait until the seller opens the back office and types the passphrase. |
| `HRI_PAY`, `HRI_PAY_SECRET` | `none` (default) or `sandbox`. The secret, at least 16 characters, signs the payment confirmations. |
| `HRI_SMTP_URL`, `HRI_MAIL_FROM` | The SMTP account that mails the reports, as `smtps://user:password@host:465`, and the sender's address. Needs the mail library beside the program: `npm install nodemailer` next to `server.mjs`. |
| `HRI_RESTORE`, `HRI_RESTORE_PASSPHRASE` | Start once from a copy: a nightly copy, or the sealed safety copy the back office downloads (with its passphrase). Refused when a database is already there. |

## 5. Payments, as they stand

The server has the whole path: the request with its amount and period, the page the owner is sent to, the confirmation that comes back signed, the renewal of the licence, the journal line. What it does not have is a real payment company. Two adapters exist:

- `none`: no online payment. The seller records payments by hand in the back office, and the code is still renewed and delivered by itself.
- `sandbox`: a stand-in used by the tests and for a trial. It charges nothing.

A real adapter (for a Moroccan card processor, for example) is one file beside `server/pay.ts` with two functions: start a payment, and read the company's confirmation while refusing any call that does not prove it comes from the company. It needs the seller's merchant account. A third, optional function debits a card saved at an earlier payment; debiting each month with nobody there needs that company's recurring-payment product and the client's consent on its page.

## 6. What the server holds, and what it does not

- For each linked shop: the day's totals listed in part 1, the reports handed over for mailing, the sealed backups, the licence and its payments.
- Never: tickets, product or customer names, PINs, the backup passphrase.
- The link between a shop and the server is a secret made on the shop's computer. The server keeps only its fingerprint. The seller can cut a link at any time; the shop then asks again, and the seller decides again.
- The back office answers only the listed addresses, only over the cookie made at sign-in, and only requests that come from its own pages.

## 7. Limits to know

- It has run on a developer's machine only, never yet on a real server with a real domain and certificate.
- A shop's figures and reports travel while the shop program is open. A closed computer sends nothing.
- Reports by WhatsApp still need a tap in the shop program. Only e-mail is sent by the server.
- The seller sees totals and reports, not each ticket. Looking inside a shop's data means opening one of its backups with the owner's passphrase.
- The shop's link secret is kept in the browser's own store on the shop's computer. Someone with that computer and enough skill could copy it. The seller can cut the link and the shop must ask again.
- The nightly copies of the server's database are not sealed. Protect the machine and its disk.
- Signed-in sessions are kept in memory: restarting the server signs the seller out.

## 8. Where the code is

`server/` (the program), `platform/migrations/0007_server.sql` (its tables and rules), `src/lib/local/serverLink.ts` and `db/local_130_server.sql` (the shop's side), `backoffice/src/screens/Watch.tsx` (Supervision). Tests: `tests/server_sql.test.ts`, `tests/server_app.test.ts`, `tests/server_link.test.ts`, `tests/bo_remote_ui.test.tsx`.
