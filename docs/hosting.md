# Hosting HRI

This guide is for someone who hosts static web sites but did not write HRI. It covers the two programs, the first client, backups, and what still needs a server.

Both programs are plain static files: an `index.html`, scripts, styles, fonts and the database engine's `.wasm` and `.data` files. They need no server code, no database server and no build on the host. Any static host works (nginx, Apache, Netlify, Cloudflare Pages, an object store with a CDN), as long as it serves HTTPS.

Two addresses are used below:

- **your shop address**: where the shop program lives, for example a sub-domain of your own site. Every shop opens this address. The examples use `shop.example.ma`.
- **your back-office address**: where your back office lives. Only you open it, from your own computer (see "Keep the back office to yourself" in part (b)). The examples use `office.example.ma`.

The examples use `203.0.113.10` for your own IP address. Replace the names and the address with yours.

Ready-made web-server settings for both programs are in `deploy/`:

| File | For |
|---|---|
| `deploy/nginx.conf` | nginx: two `server` blocks (shop program, back office) and a redirect from plain http |
| `deploy/apache.htaccess` | Apache 2.4 with `mod_headers`: rename it `.htaccess` and put it next to `index.html`; each part applies on its own host name |
| `deploy/Caddyfile` | Caddy, which gets and renews the https certificates by itself |

Each one sets the security headers a page cannot set for itself (no framing, HSTS, `nosniff`, `Referrer-Policy: no-referrer`, a Permissions-Policy that gives USB and serial ports, and the camera for a product's photo, to the shop program only), the cache rules of part (a) step 4, the WebAssembly file type, `noindex` for the back office, and a commented rule that lets only one IP address reach the back office.

## Before you start

- Node 22 or newer on the computer that builds.
- `npm install` once in the repository.
- Both builds run the type check first. A build that fails the type check writes nothing.

## Why HTTPS is required

The shop program will not work properly over plain HTTP:

- The service worker, which lets the program start with no internet, is registered only on a secure page (`src/lib/local/sw.ts` checks `window.isSecureContext`).
- Licence codes, sealed backups and the back office's key box use the browser's WebCrypto (`crypto.subtle`), which browsers give only to secure pages. Without it a licence code cannot be checked.
- WebUSB, Web Serial (printers, cash drawer) and the folder picker (automatic backups) are also given only to secure pages.
- The browser's request to keep the shop's storage from being cleared (`navigator.storage.persist`) is also for secure pages.

`http://localhost` counts as secure, which is why `npm run dev` works without it. The `deploy/` files send plain http to https.

## Keep the two programs on separate addresses

Put the shop program and the back office on two different origins (two different host names), not in two folders of one site.

- The shop program's service worker takes charge of every page under its folder. A back office placed in a sub-folder of the shop program would be answered by the shop program's worker.
- Each program keeps its data in its browser's storage, which is shared by everything on one origin. Separate origins keep the back office's data and signing-key box away from any page of the shop program.

---

## (a) The shop program

### 1. Build

```bash
HRI_LICENCE_KEYS="<your public key>" npm run build
```

This writes `dist/`. The build also fills two marks in `dist/sw.js`: an id for this build, and the list of files to keep for working offline (see `vite.config.ts`).

**`HRI_HARDEN`.** Every production build (both programs) carries no source maps, no console output and no test hooks. The shop program's build also makes its licence and guard code hard to read (see [hardening.md](hardening.md), lock 5). That last step is on by default; `HRI_HARDEN=0 npm run build` switches it off and gives readable licence code, for debugging only. Never upload such a build to your shop address. The back office's build does not use this switch.

**Your public key goes into the shop build in one of three ways**, from the safest:

1. `HRI_LICENCE_KEYS` at build time, as above;
2. or the line `<meta name="hri-licence-keys" content="…">` pasted by hand into `dist/index.html` after the build;
3. or the `licencePublicKeys` field of `hri-config.json` (step 2), which a shop pins the first time it reads it.

The details follow.

`HRI_LICENCE_KEYS` puts your public keys inside the page itself: the build writes them into the line `<meta name="hri-licence-keys" content="…">` of `dist/index.html`. Separate several keys with commas (spaces also work; the page keeps them comma-separated). The build stops with an error if the variable holds something that is not a public key. Without the variable the line stays empty, as it is in the repository's `index.html`.

The back office gives you this line ready to use: "The line for index.html", with a Copy button, on its first start and on its Safety page. It lists your key and every key you used before. You can paste it by hand into the `<head>` of `dist/index.html` instead of using the variable, replacing the empty line. Do it again after every build.

This is the recommended way. Keys inside the page come with the program's own files, so a stray, missing or changed `hri-config.json` cannot change them.

#### Where the shop program takes its trusted keys from

In this order (`src/lib/config.ts`, `src/lib/local/shop.ts`):

1. **The keys built into the page** (the meta line above). When it holds a key, nothing else is trusted.
2. **The keys pinned in the shop's own database.** The first time a shop whose page holds no key starts with a settings file that names keys, it keeps those keys in its database for good. From then on no settings file changes them. A restored backup never brings keys in: the installation keeps its own.
3. **The keys of `hri-config.json`** fetched at this start (`licencePublicKeys`).
4. **The public demonstration key**, only in `demo` mode, or when 1 to 3 give nothing and the fetched file says `"demoKey": true`.

A missing or blocked settings file never gives the demonstration key. The copy of the settings the browser keeps for starts with no internet never gives keys. With no key at all, no code can be applied: Réglages › Licence says to contact the seller, and the trial goes on.

### 2. Fill `hri-config.json`

`dist/hri-config.json` is a copy of `public/hri-config.json`. The program reads it at every start (`src/lib/config.ts`). Replace it with the one your back office makes (see part (b), step 3). It looks like this:

```json
{
  "mode": "local",
  "licencePublicKeys": ["<your public key, as the back office gives it>"],
  "trialDays": 14,
  "seller": { "name": "<your name or company>", "phone": "<phone>", "whatsapp": "<WhatsApp number>", "email": "<e-mail>" }
}
```

| Field | What it does |
|---|---|
| `mode` | `local` for real shops. `demo` shows the made-up shop. `cloud` is described in part (e). Anything else counts as `local`. |
| `licencePublicKeys` | The public keys whose codes the program accepts, when the page itself holds none. Several are allowed. A shop pins them the first time it reads them (see above). If the list is empty or missing and the page holds no key, no code can be applied. |
| `trialDays` | Length of the trial given at a shop's first start. Whole number from 1 to 90; anything else gives 14. |
| `seller` | Your contact details, shown on Réglages › Licence (phone, WhatsApp link, e-mail). Empty fields are not shown. |

Optional fields the program also reads:

| Field | What it does |
|---|---|
| `supabaseUrl`, `supabaseAnonKey` | For `cloud` mode only. |
| `server` | The `https://` address of the seller's online server ([server.md](server.md)). With it, a linked shop gets its licence codes, sends its day's totals, reports and sealed backups, and can pay online. Leave it out for a shop that works with typed codes only. |
| `backupUrl` | An `https://` address of your own where sealed automatic backups are also sent (part (e)). Not needed with `server`, which receives them. |
| `demoKey` | `true` lets the program trust the public demonstration key when no other key is found. Default `false`. Never set it for real shops. |

If the file cannot be fetched (no internet), the program uses the copy it remembered at its last start for the seller's contact and the like, never for keys (the shop's pinned keys serve then). If the file is missing on the server or is not valid JSON, the program uses the defaults: `local` mode and no key from the file. A shop that already pinned its keys, or whose page holds keys, is not affected. A new shop that starts then gets no key until the file is right. Check the file after each upload.

**If you ever replace your signing key**, ship a new build whose meta line lists the new key and every old one. The back office's line and its `hri-config.json` already list every key it ever used, so copy them again after the change. A new settings file alone is not enough: shops that pinned their keys take no new key from it. At every start and after a restore, a shop checks its saved code again against the keys it trusts. A code that no longer checks puts the shop back on its trial (never more than 90 days from the shop's creation) until it gets a new code.

### 3. Upload

Upload the **contents** of `dist/` to your shop address, so that `index.html`, `sw.js`, `hri-config.json` and `manifest.webmanifest` sit at its top. The program uses relative paths, so it also works in a sub-folder.

Check the host's file types:

- `.wasm` should be served as `application/wasm`.
- `.webmanifest` as `application/manifest+json`.
- `.data` (the database engine's file) as `application/octet-stream`.

### 4. Caching rules on the web server

Three files must always be fetched fresh: `hri-config.json`, `hri-licences.txt` and `sw.js`. `index.html` and `manifest.webmanifest` should be too.

- The program already fetches `hri-config.json` and `hri-licences.txt` with `cache: 'no-store'`, and the service worker never keeps them. But a CDN or proxy between the shop and your server can still hand out an old copy. A stopped licence would then stay running, and new settings would not arrive.
- `sw.js` decides when shops get a new version. If it is cached for long, updates reach the shops late.
- The files under `assets/` carry a fingerprint in their names. They can be cached for a long time.

nginx, Apache and Caddy: the files in `deploy/` already carry these rules (`no-store` for `index.html`, `sw.js`, `hri-config.json` and `hri-licences.txt`; a year for `assets/`), together with the security headers. Copy the shop program's part, replace `shop.example.ma` and the folder with yours, and add your certificate lines (nginx) where the file shows them commented. If your host serves `.webmanifest` with a wrong type, add `application/manifest+json` for it.

Netlify or Cloudflare Pages (a file named `_headers` at the top of what you upload; put it in `public/` so every build carries it):

```
/sw.js
  Cache-Control: no-cache, no-store, must-revalidate
/hri-config.json
  Cache-Control: no-cache, no-store, must-revalidate
/hri-licences.txt
  Cache-Control: no-cache, no-store, must-revalidate
/index.html
  Cache-Control: no-cache
/manifest.webmanifest
  Cache-Control: no-cache
/assets/*
  Cache-Control: public, max-age=31536000, immutable
```

Adjust the paths if the program lives in a sub-folder. On such hosts, also add to the same file the security headers that `deploy/nginx.conf` sets for the shop program (Content-Security-Policy with `frame-ancestors 'none'`, Strict-Transport-Security, X-Content-Type-Options, Referrer-Policy, Permissions-Policy).

The content-security policy travels inside each `index.html` as a meta tag, so it applies on any host. The `deploy/` files repeat it as a header and add `frame-ancestors 'none'`, which only a header can carry. The shop program's policy lets it connect to any https address, because cloud mode and `backupUrl` come from `hri-config.json`; you may narrow `connect-src` to those exact addresses.

### 5. How an update reaches the shops

1. You build and upload a new `dist/`. Build with `HRI_LICENCE_KEYS` set (or paste the meta line again): a build without it has an empty line. Keep your own `hri-config.json` and `hri-licences.txt`: a fresh build carries the empty `hri-config.json` of the repository.
2. A shop's browser looks for a new `sw.js` when the program is opened, and every 6 hours while it stays open (`src/lib/local/sw.ts`), when it has internet.
3. The new version downloads in the background. The open program keeps the version it started with.
4. A bar appears at the top of every screen: a new version is ready, with a button to reload. Nothing changes until someone presses it.
5. On that press the new version takes over and the page reloads.

A shop with no internet keeps its version until it has internet again.

### 6. What happens to the shop's data on an update

The data stays in the shop's browser. Uploading a new version does not touch it. On the first start of a new version (`src/lib/local/engine.ts`, `src/lib/local/shop.ts`):

- The database records which schema files it has had. Only the new ones are applied, in order. The program's own local functions are applied again when their text changed.
- Before applying them to a database that already has data, the program keeps a safety copy of the whole database beside it, in the browser's storage, outside the database. Only the copy from the latest upgrade is kept (and one from before the latest restore). The owner can download either as a backup file from Réglages › Sauvegarde › Copies de sécurité.
- All new files are applied in one transaction. If one fails, nothing changes, and the program shows a screen with a button that saves the untouched data as a backup file.
- If the database was written by a **newer** program than the one now served, the program refuses to open it and offers the same rescue button. So never put an older build back on your shop address after shops have opened a newer one.

The program also asks the browser once to keep its storage from being cleared automatically (`navigator.storage.persist`). Browsers may still clear it, or a person may. That is what backups are for (part (d)).

Only one tab per browser can hold the shop's database. A second tab shows a message instead of opening it.

---

## (b) The back office

### 1. Build and upload

```bash
npm run build:backoffice
```

Upload the **contents** of `dist-backoffice/` to your back-office address, over HTTPS. Apply the same file types for `.wasm` and `.data` as above.

The back office has no service worker. It needs its address to be reachable to open. Its data lives in the browser that opens it (IndexedDB), not on your server. **Use one computer and one browser profile for it.** Another browser, or another computer, starts an empty back office.

The page asks search engines not to index it (`noindex`). Keep it to yourself as the next section says.

### 2. First start

The first time the address is opened, the back office asks for three things, in this order:

1. **Your account**: your name, e-mail and a sign-in passphrase of at least 10 characters. You are its owner, with every right.
2. **The signing key**. Three ways:
   - *Make my key* (the one to use). Choose a signing passphrase of at least 10 characters. It can differ from the sign-in passphrase. It is asked each time you sign codes; once typed, the key stays open for 5 minutes.
   - *Import my copy*: a sealed key file made earlier on another computer.
   - *Try with the demonstration key*: public on purpose, only to look around. Codes made with it work only in a shop program that trusts the demonstration key. Never use it for a real client.
3. **What the shops need to trust your codes**: "The line for index.html", with a Copy button (see part (a), step 1), and the `hri-config.json` to download. It holds your public key, the trial length and the seller details from your settings. Both list every key this back office has used.

Then go to the **Safety** page and download the **sealed copy of the key** (`hri-cle-de-signature.json`). Keep it on a USB stick and on another computer. It opens only with the signing passphrase. If the browser's data is lost and you have no copy, you can never again make a code that shops already set up will accept.

Also on the Safety page: **export** the whole back office (clients, contracts, codes, payments, backups received, journal, the sealed key) as one sealed `.hribo` file, with a passphrase of your choice. Do this regularly and keep the file outside this computer. The same page restores such a file.

### 3. The line for index.html and `hri-config.json`

Copy the line or download the file from the first start or later from the Safety page. Put the line in the shop program's `index.html` (part (a), step 1). Upload the file to your shop address, replacing the one from the build (part (a), step 2). Download the file again whenever you change your contact details or the trial length. After a change of key, ship a new build with the new line (see "If you ever replace your signing key" in part (a), step 2).

Signing codes and fetching the sealed signing key need the right `licences.sign`, which only the owner account has. A sales account still sees the licences.

### 4. Keep the back office to yourself

The back office is for you alone, on your own computer. Its data never sits on the server: it is in the browser of that computer. The server only hands out the program's files. So the first locks are your sign-in passphrase and the sealed signing key. An IP rule at the web server is a second lock: nobody else even gets the page.

- **Its own address.** Keep it on its own host name, apart from the shop program (see "Keep the two programs on separate addresses" above).
- **No link to it anywhere public**: not on your web site, not in a shop's settings, not in a message to a client.
- **Never at a public address.** Do not put it on a free static host or any service that serves it to everyone.
- **Only your IP address.** Let the web server answer only your connection. Each file in `deploy/` has this rule ready, commented out, with the example address `203.0.113.10`: remove the `#` and put your own fixed address in its place.

nginx, in the `server` block of your back-office address (as in `deploy/nginx.conf`):

```nginx
allow 203.0.113.10;
deny  all;
```

Apache (in the back-office part of `deploy/apache.htaccess`, Apache 2.4):

```apache
<RequireAll>
  Require ip 203.0.113.10
</RequireAll>
```

Caddy (in the `office.example.ma` block of `deploy/Caddyfile`):

```caddy
@others not remote_ip 203.0.113.10
respond @others 403
```

Then check from another connection (a phone on mobile data, for example) that the address answers "forbidden".

If a firewall service sits in front of your host (Cloudflare-style), a rule there can do the same: block every request to your back-office address whose IP address is not yours. Behind such a service your web server sees the service's addresses, not yours, so put the rule in the service, or have the server read the visitor's real address first.

**When your IP address changes.** Many home and mobile connections change their address from time to time. Then the back office answers you with "forbidden" too. Three ways:

- ask your internet provider for a fixed address;
- connect through a VPN with a fixed exit address, and allow that address;
- or update the rule each time it changes (your current address is shown by any "what is my IP" page).

Nothing is lost when you are locked out: the data is in your browser, not on the server. Fix the rule and open the address again.

### 5. Stopping a licence

1. In the back office, stop the licence (Licences page).
2. On the Licences page, sign the list of stopped licences (the signing passphrase is asked) and download it. It is always named `hri-licences.txt`.
3. Upload it to your shop address, next to `index.html`, replacing the previous one.

Each shop reads the list when it has internet: at start and about once a day while it stays open. A shop whose licence is on the list is suspended: the database functions refuse every write (sales, payments, stock), while reading still works. When a later list no longer names it, it works again. The list carries a number that only grows; a shop refuses a list older than the last one it saw.

A shop that never goes online never sees the list. The list cannot reach it.

---

## (c) The first client, from A to Z

The quick way, with links (the back office asks once, at its first start, for your shop address so it can build them):

1. **You create the client** in the back office: Clients (or Today) › "Nouveau client", in three steps: who (shop name, phone / WhatsApp, city, language), what (the offer and its price), devices (printer 58 or 80 mm, connection, drawer, scanner, card terminal). "Créer le client" makes the client's file, the contract and a reference, and shows the invitation in the client's language with a link to your shop address ending in `#invite=…`. Send it by WhatsApp or e-mail, or copy it.
2. **The shop opens the link** in Chrome or Edge on the computer it will use, with internet for this first visit. "Créer mon magasin" is already filled in (shop name, city, phone, ICE, language); the owner types only his name and PIN (4 to 6 digits). The trial starts. The program can now be installed as an app from the browser's menu.
3. **The shop sends you its computer's code**: "Envoyer mon code au vendeur" on Réglages › Licence opens WhatsApp (else e-mail, else copy) with a line `HRI-REQ:<reference>:<computer code>`.
4. **You sign**: Today (or the client's file) › "Activer", paste the shop's whole message; the client is found by the reference. Type the signing passphrase if asked, then "Signer et envoyer". Send the activation link (ending in `#code=…`) or the code by WhatsApp, e-mail or copy.
5. **The shop opens the link**: "Activer cette licence ?" shows what the code carries; one press applies it. It is checked on the spot, with no internet. The dates, parts and number of tills follow at once.

By hand, the same steps work without links: the shop types its details on the first start; Réglages › Licence shows the computer's code (eight letters and digits, like `ABCD-2345`); you make the code from the client's file; the shop pastes it into Réglages › Licence (spaces and line breaks added by WhatsApp or e-mail are removed, and pasting your whole message takes only the code).

This flow is tested in code. Creating a shop from scratch has not yet been done in a real browser, and the back office has never been opened in one: try it once yourself before the first real client.

A code is refused if: it was not signed by a key the shop trusts (part (a), step 1); it was made for another computer; it is older than the code in use; or its paid days and grace are all past.

To renew: record the payment in the back office, make a new code, send it. The shop types it in the same box.

If the owner forgets their PIN: on the sign-in screen, the owner presses "Code PIN oublié ?". It asks for a **new** code from you and a new PIN. Make the client a fresh code and send it. The code in use, an older code, or any code this shop has already had is refused.

---

## (d) Backups

### What the shop should do

On Réglages › Sauvegarde (owner only):

- **Back up now** makes one `.hribak` file of the whole shop. With a passphrase (at least 8 characters, typed twice) the data is sealed; only a label (shop name, date, a few counts) stays readable. Without one, anyone with the file can read it. Keep copies off the computer: a USB stick, the owner's phone.
- **Automatic backups** (only when the licence has the *backup* part, and only in Chrome or Edge): the owner chooses a folder once. A copy is written there when a till day is closed, and once a day while the program is open. The newest 14 are kept. After the browser restarts it may ask the owner again to allow writing in the folder. A folder on the same disk does not protect against a dead disk; choose a USB drive or a synchronised folder.
- **Restore** replaces everything on this computer with a backup file. The person must type the shop's name to confirm. The data in place is kept aside first and put back if the file cannot be used. The computer keeps its own trusted keys, and the licence code in the restored data is checked again: a code that does not check puts the shop back on its trial, and a code made for another computer leaves the shop read-only until it gets a code for this one.

A bar on every screen warns when no backup has been made for 3 days.

### What the back office keeps

The back office keeps the backup files that you import yourself (Backups page, or the client's file). Files arrive only by hand: the shop sends you its file and you import it. You can set how many are kept per client. You can hand a file back to a client, or open one read-only to see that shop's figures. Both need the client's agreement recorded in their file, and each one writes a line in the journal. A sealed file needs the shop's passphrase.

---

## (e) What needs a server

The online server is built: see [server.md](server.md) for what it does, how to start it and its limits. The table below says, for each wish, what works without it and what the server adds.

| Wanted | What exists | What is missing |
|---|---|---|
| Reports sent with nobody at the computer | Reports are made and kept in the shop program. Réglages › Rapports chooses which are sent; a person sends them with one press, as an e-mail or WhatsApp message prepared on their own device. | With the online server and an SMTP account, the reports are mailed by themselves after closing time. WhatsApp still needs a press. |
| Backups arriving at the seller by themselves | The shop program can send each automatic backup, sealed, by HTTP `PUT` to `<backupUrl>/<licence id>/<file name>`, with headers `x-hri-licence` and `x-hri-device`, when `backupUrl` is set and a backup passphrase is saved. It never sends an unsealed file. | The online server receives the sealed backups of linked shops and the back office lists them. `backupUrl` is only for a store of your own. |
| Several tills on several computers sharing one database | In `local` mode each computer has its own database; the licence's number of tills is recorded but two computers do not share data. The `cloud` mode runs the same screens against Supabase: `supabase/migrations/` creates the schema `hri`, row-level security with no policies, and API functions in `public` that check the caller's shop and rights; sign-in is by e-mail and password. Sales carry an id made on the device, so a retried sale is saved once. | The `cloud` mode has not been run against a real Supabase project. It has no PIN sign-in on a shared till, no queue for working offline, no licence or backup screens of its own (Réglages › Licence says the licence is managed online, but nothing in the back office talks to Supabase), and no sync between a local database and the cloud. |
| Licences activated or renewed online | Codes are typed by hand; the stopped list is a static file. | With the online server, a linked shop receives its first code and each renewal by itself, and a stopped licence reaches it at its next visit. Real card payments still need a payment company's adapter. |
| A desktop installer | The program installs as an app from Chrome or Edge, or with the Windows version ([desktop.md](desktop.md)). | The seller's own code-signing certificate, so that Windows does not warn at install. |

To try the `cloud` mode on a Supabase project kept for HRI alone: run the files of `supabase/migrations/` in order (never the files of `db/`), then put `"mode": "cloud"`, `"supabaseUrl"` and `"supabaseAnonKey"` in `hri-config.json`. The last migration takes every right away from the `anon` role on functions in `public`, so use a project that holds nothing else.
