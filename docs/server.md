# The online server

The shop program works alone on the shop's computer. The online server is the seller's side of it: one program, on the seller's own machine, that the shops talk to when they have internet. It is what makes HRI a subscription product and not only a program with codes typed by hand.

This page says what the server does, how to start it, what each setting means, and what is still missing. Addresses here are examples: `office.example.ma` for the seller's server, `shop.example.ma` for the shop program, `203.0.113.10` for the seller's own internet address.

## 1. What it does

| Job | How |
|---|---|
| Serves the back office | The back office's pages and its data are served only to the internet addresses listed in `HRI_ADMIN_IPS`. Any other address gets a plain 404, as if nothing were there. The first visit asks for the set-up code (`HRI_SETUP_CODE`) to create the seller's account; afterwards the seller signs in with a password. |
| Links each shop | The shop's owner types the client reference the seller gave (Réglages › Licence › Liaison avec le vendeur). The shop program then asks the server to be linked. The seller sees the request in the back office (Supervision) and accepts or refuses it. Nothing about a shop is accepted before that. |
| Gives and renews licence codes | Once a shop is linked, its first code is signed on the server and the shop program picks it up by itself. A renewal after a payment arrives the same way. The owner types nothing. |
| Takes payments | For a monthly or yearly client with automatic payment on, the server prepares a payment request when the paid period nears its end, and the shop shows "Payer maintenant". When the payment company confirms, the licence is renewed. See part 5 for what exists today. |
| Receives the day's figures | A linked shop, when the seller's watch is on for it, sends a few totals: sales and tickets of the day, credit given and collected, what customers owe, cash in the drawer, products low or out of stock, the time of the last sale. No ticket, no product name, no customer name. |
| Sends the reports by e-mail | After closing time the shop program hands the day's report (and the week's, month's, year's when due) to the server, which mails it to the address the owner chose. Needs `HRI_SMTP_URL`. |
| Sends the reports by WhatsApp | For a client the seller switched it on for, the same reports leave by WhatsApp from the seller's own WhatsApp Business account, with nobody tapping. Off for every client at first. See part 6. |
| Keeps the sealed backups | Each automatic backup is sent sealed with the owner's passphrase. The server stores it and the back office lists it. The server cannot open it. |
| Stops a licence | A licence stopped in the back office reaches the shop at its next visit, and the shop program goes to its limited mode. |

A shop without internet keeps selling. It talks to the server when the connection is back.

## 2. What you need

- A machine you control with **Node 22 or newer** (a small VPS is enough) and a web server in front for https (the `deploy/` folder has an nginx example).
- Your own internet address or addresses for `HRI_ADMIN_IPS`.
- A set-up code of your choice, at least 12 characters.
- An SMTP account if reports are to be mailed.
- A merchant account at a payment company if cards are to be charged (part 5).
- A WhatsApp Business account at Meta, with a sending number and an approved message template, if reports are to leave by WhatsApp (part 6).

## 3. Build and start

```
npm ci
npm run build:server        # gives dist-server/ : server.mjs and the back office's pages
```

Copy the whole `dist-server/` folder to the machine, its `node_modules` included (the database engine): nothing else is installed there. Then:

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
| `HRI_PAY`, `HRI_PAY_SECRET` | `none` (default), `sandbox` or `naps`. The secret, at least 16 characters, signs the payment confirmations. `naps` is accepted as the chosen company whose connection is not installed yet: the server starts, payments are recorded by hand, and the back office says so (part 5). |
| `HRI_WA_TOKEN`, `HRI_WA_PHONE_ID` | The permanent access token and the phone number id of the seller's WhatsApp Business account at Meta. Both are needed for reports by WhatsApp. Without them the server runs and WhatsApp stays off. |
| `HRI_WA_TEMPLATE` | The name of the approved message template. Default `hri_rapport`. |
| `HRI_WA_LANGS` | The languages the template was approved in, separated by commas, the first one being the fallback. Default `fr`. Write `en:en_US` when Meta's language code differs from HRI's. |
| `HRI_WA_API_VERSION` | The version of Meta's Graph API. Default `v26.0`. |
| `HRI_SMTP_URL`, `HRI_MAIL_FROM` | The SMTP account that mails the reports, as `smtps://user:password@host:465`, and the sender's address. Needs the mail library beside the program: `npm install nodemailer` next to `server.mjs`. |
| `HRI_RESTORE`, `HRI_RESTORE_PASSPHRASE` | Start once from a copy: a nightly copy, or the sealed safety copy the back office downloads (with its passphrase). Refused when a database is already there. |

**Where keys go.** The WhatsApp token, the payment company's keys, the SMTP password and the signing passphrase are typed only into the settings file on the seller's own server (the file the service reads at start, readable by its own user only). They are never written in this repository, never stored in the database, never shown by the back office, and never sent to a shop. The back office only says whether each one is set.

## 5. Payments, as they stand

The server has the whole path: the request with its amount and period, the page the owner is sent to, the confirmation that comes back signed, the renewal of the licence, the journal line. What it does not have yet is the connection to a real payment company. `HRI_PAY` takes three values:

- `none`: no online payment. The seller records payments by hand in the back office, and the code is still renewed and delivered by itself.
- `sandbox`: a stand-in used by the tests and for a trial. It charges nothing.
- `naps`: the company chosen for the shops' card payments. Its connection is not written, because NAPS publishes no developer instructions: they come as an integration kit with the merchant account. Until the connection file exists the server behaves as with `none`, and the back office's server card says that NAPS is chosen and its connection not installed yet.

**Writing the NAPS connection.** It is one file, `server/pay_naps.ts`, beside `server/pay.ts`, with the same four functions the sandbox has: start a payment (give the address of NAPS's page for one request), read NAPS's confirmation while refusing any call that does not prove it comes from NAPS, the answer NAPS expects back, and, for automatic renewal, debit a card saved at an earlier payment. What to ask NAPS for with the merchant account:

- the e-commerce integration kit and its test (sandbox) access;
- how a payment is started and which fields are signed, and with which key;
- the address and format of the server-to-server confirmation, and how its signature is checked;
- whether recurring payment (a saved card debited with nobody there) is included in the contract, and how the client's consent is taken on NAPS's page;
- the settlement delay to the seller's bank account, and the fees.

The merchant keys then go in the server's settings file, like every other key.

**Per client.** Two switches in each client's window of the back office (Supervision › Voir, or "Suivi et options" in the client's file) decide how that client pays:

| Switch | On | Off |
|---|---|---|
| Paiement par carte en ligne | The shop's "Payer maintenant" opens the payment company's page. | This client pays by hand only (cash, cheque, transfer). A request still shows in the shop, without a card page, and the seller marks it paid. Any saved card is forgotten. |
| Paiement automatique de l'abonnement | The request is prepared before the period ends and a saved card is debited by itself. | Nothing is prepared; the seller asks for the payment when they choose. Any saved card is forgotten. |

The same window lists the client's payments, lets the seller ask for one, mark one paid by hand, cancel one, and forget the saved card. All of it is journaled.

## 6. Reports by WhatsApp

Meta's WhatsApp Business Platform lets a business write first to a number only with a message template Meta approved. The server therefore sends one template with three blanks, from the seller's own account. Meta bills the seller for each message.

**What the seller prepares at Meta, once:**

1. A Meta Business account with WhatsApp Business Platform (Cloud API), and a phone number added to it as the sender. A number already used in the WhatsApp phone app has to be moved or replaced.
2. A permanent access token for a system user, allowed to send messages, and the sending number's phone number id.
3. A message template, category *Utility*, named `hri_rapport` (or another name, given in `HRI_WA_TEMPLATE`), with this body in each language wanted:

| Language | Body |
|---|---|
| French (`fr`) | `Bonjour, voici le rapport de {{1}}. {{2}} : {{3}}. Message automatique de HRI.` |
| Arabic (`ar`) | `مرحبا، هذا تقرير {{1}}. {{2}}: {{3}}. رسالة تلقائية من HRI.` |
| English (`en`) | `Hello, here is the report of {{1}}. {{2}}: {{3}}. Automatic message from HRI.` |

`{{1}}` is the shop's name, `{{2}}` the report's title with its dates, `{{3}}` the report's main figures on one line. Meta may ask for sample values when it reviews the template.

4. The token and the phone number id in the server's settings file (`HRI_WA_TOKEN`, `HRI_WA_PHONE_ID`), and the approved languages in `HRI_WA_LANGS`.

**Per client.** Reports by WhatsApp are off for every client until the seller switches them on in that client's window. The window shows the number used and where it comes from, in this order: a number the seller typed there, the number the shop's owner typed in the shop program (Rapports › Envoi), the phone in the client's file. Each kept report shows whether it left by e-mail and by WhatsApp, to which number, or why it was refused, with a button to send it again.

**What travels.** With the switch on, the shop program hands the server each fresh report that has something in it, once: the title, the text, and the one-line summary. The shop's link page tells the owner so. A report is sent once per client and channel, and at most eight WhatsApp messages a day leave for one client.

**Consent.** The owner must have agreed to receive these messages on that number; Meta requires it. Typing the number in the shop program, or asking the seller to send the reports there, is that agreement. Keep a trace of it.

## 6b. Several tills and a phone (the mailbox)

A shop with a main till can add annex tills and phones (Réglages › Caisses et téléphones). The devices never talk to each other directly: each one drops sealed letters in a mailbox on this server and picks up its own. Only shops linked to the server get the feature; the licence's number of tills sets how many devices (main till plus annexes and phones).

**Pairing.** The main till asks the server for a code (`/shop/v1/pair/open`). The code is ten digits: the first four name a slot on the server, the last six are a secret the server never receives. The two devices run a password exchange (SPAKE2) through the slot (`pair/join`, `pair/hello`, `pair/state`, `pair/answer`, `pair/result`) and end with a 256-bit key that only they know. Someone who learns the code afterwards, or the server itself, cannot work out that key from what passed through. A code lasts ten minutes and serves one device; a wrong secret ends it. The device makes its own mailbox secret; the server keeps only its fingerprint. Honest limit: a server that wanted to cheat while a code is open could pretend to be the device and try one guess at the six secret digits (one chance in a million); a wrong guess ends the code and the main till shows it.

**What the server sees.** Which shop, which device, when, and how big each letter is. Each letter is sealed with AES-GCM under that device's key; the server cannot read products, prices, customers, sales or people. Product pictures never travel. A letter is deleted as soon as the device that took it says so (`mail/ack`), and in any case after 7 days; unused codes are deleted after their 10 minutes.

**Routes.** `pair/*` above; `mesh/devices` and `mesh/remove` (the main till lists its devices and cuts one off; a removed device is refused at once); `mail/send`, `mail/take`, `mail/ack`. All take the same `Authorization: Bearer` secret as the other `/shop/v1/` routes: the shop's link secret for the main till, the device's own secret for a device.

**"Ma boutique" on the owner's phone.** The owner's live view of the day (sales, tills, credit, stock, cancelled tickets and price changes) travels the same way: the main till works the figures out as the person signed in on the phone and leaves them in that phone's mailbox, sealed with the phone's key; the phone, in a sealed letter of its own, says who is signed in there and when "Actualiser" is pressed. Both letters carry a `replace` mark (`live`, `ask`), so the server keeps only the newest of each and a box never fills with old figures. The server sees only sealed bytes, a few kilobytes every few minutes, and the mark: it knows such a letter passed, never what it says nor who is signed in. Nothing changed on the server for it. A removed phone is refused at once and gets nothing more.

**Limits.** A letter is at most 8 MB, a mailbox at most 64 MB (`maxLetterBytes`, `maxBoxBytes` in the settings); past it the server answers 413 or 507. Per address: 20 code openings, 10 code tries and 300 mailbox calls a minute (429 past that).

## 7. What the server holds, and what it does not

- For each linked shop: the day's totals listed in part 1, the reports handed over for mailing or for WhatsApp, the number they go to, the sealed backups, the licence and its payments.
- Never: tickets, product or customer names, PINs, the backup passphrase. The letters between a shop's tills and phones are sealed with keys the server never holds, and deleted once delivered or after 7 days (part 6b).
- The link between a shop and the server is a secret made on the shop's computer. The server keeps only its fingerprint. The seller can cut a link at any time; the shop then asks again, and the seller decides again.
- The back office answers only the listed addresses, only over the cookie made at sign-in, and only requests that come from its own pages.

## 8. Limits to know

- It has run on a developer's machine only, never yet on a real server with a real domain and certificate.
- A shop's figures and reports travel while the shop program is open. A closed computer sends nothing.
- Reports by WhatsApp from the server have been tested against a stand-in for Meta's service, never against Meta itself: that needs the seller's account, token and approved template. Without them, WhatsApp still works by a tap in the shop program.
- The NAPS connection is not written (part 5). Card payments have only run through the sandbox.
- The seller sees totals and reports, not each ticket. Looking inside a shop's data means opening one of its backups with the owner's passphrase.
- The shop's link secret is kept in the browser's own store on the shop's computer. Someone with that computer and enough skill could copy it. The seller can cut the link and the shop must ask again.
- The nightly copies of the server's database are not sealed. Protect the machine and its disk.
- Signed-in sessions are kept in memory: restarting the server signs the seller out.

## 9. Where the code is

`server/` (the program; `server/whatsapp.ts` is the WhatsApp sender, `server/pay.ts` the payment adapters), `platform/migrations/0007_server.sql`, `0008_per_client.sql` and `20261213000100_mailbox.sql` (its tables and rules), `src/lib/local/serverLink.ts` and `db/local_130_server.sql` (the shop's side), `backoffice/src/screens/Watch.tsx` (Supervision). Tests: `tests/server_sql.test.ts`, `tests/server_app.test.ts`, `tests/server_link.test.ts`, `tests/server_per_client.test.ts`, `tests/bo_remote_ui.test.tsx`, `tests/tills_server.test.ts`. The tills' side: `src/lib/pairing.ts`, `src/lib/local/tills.ts`, `db/local_140_tills.sql`.
