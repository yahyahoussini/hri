# Security: what protects what

This page says what each protection in HRI does, read from the code, and what is not protected. File names point to where each rule lives. [hardening.md](hardening.md) goes deeper into the locks against getting round the licence, one by one.

## The short version

What exists:

- **Signed licence codes, checked offline.** Only the seller's private key makes a code; the shop holds public keys only and checks the signature with no internet (section 5).
- **Several independent checks.** The database refuses writes the licence does not allow; the licence values are set again from the signed code at every start; a second, separately written signature reader is asked before each sale (section 13).
- **Self-repair.** At every start the critical database functions and the journal's trigger are compared with the shipped SQL and put back if changed, with a journal line. The check runs again every 5 minutes and at each till-day opening (section 13).
- **A hard-to-read production build** for the licence and guard code, with no source maps, console output or test hooks (section 13).
- **A sealed, hash-chained journal.** Each line is sealed with the one before; the end code is printed on the closing report (section 4).
- **Browser safety rules.** A content-security policy in each page, and server headers in `deploy/` (section 10).
- **Roles checked inside the database**, not in the screens (section 1).
- **PIN sign-in** with a slow hash and a lock-out; manager approvals tied to one act (sections 2 and 3).
- **Sealed backups** with a passphrase (section 8).

What they do not do: none of this stops a person who has full control of the shop's computer, enough skill and enough time. The shop's data sits unencrypted in the browser's storage, and the program runs on that computer. The locks make getting round the licence slow, visible and undone by each update; they are not a lock that cannot be picked. Section 12 says plainly what such a person could still do, and section 14 what would raise the bar.

## 1. Roles and rights

**Where:** `supabase/migrations/20261212000200_access.sql` (`hri.require`, `hri.role_allows`, `hri.authorize`), and every API function in `supabase/migrations/`.

- Three roles: owner, gérant, caissier. A table of rights gives each role its defaults. The owner can switch rights on or off for gérants and caissiers of their shop. Rights of the owner's own kind (roles, the rights table, shop settings, ownership) stay with the owner.
- Every API function calls `hri.require` (or `hri.authorize`) before it does anything. It checks that the caller is an active member of that shop, that their role holds the right, that the part (module) is on in the licence, and, for a write, that the licence is not suspended, ended or a finished trial.
- The screens only decide what to show. A screen that showed a button by mistake would still be refused by the database.
- On Supabase (`20261212000900_security.sql`): row-level security is on for every table of schema `hri`, with no policy, so direct table reads return nothing; the app's roles have no right on schema `hri`; functions in `public` can be called by signed-in users only.
- Reports follow the same rule (`20261212000790_steerfix.sql`). Margin, cost, result and the value of the stock need the right `reports.profit`. Salary amounts need the owner role or `staff.manage`; others see the charges "hors salaires". A kept report is cut down when it is read, by whoever reads it, not by whoever kept it.
- The till's product list carries the purchase cost only for people with the right to see costs (`cost.view`, `20261212000810_tillfix.sql`). A caissier's list holds no cost at all.
- On the shop's computer the same SQL runs in the embedded Postgres. Calls run as the `authenticated` role with the signed-in person's id in the request claims (`src/lib/pgrpc.ts`). The installed program's own functions (schema `hri_local`, `db/local_100_shop.sql`) are closed to that role and are called by the program itself.

**Limit in local mode.** On the shop's computer, the "signed-in person" is a value the page itself sets after a correct PIN. The database trusts it. A person who can run code in that page (the browser's developer tools) can act as anyone. The rights stop staff using the screens; they do not stop someone who takes the program apart.

## 2. PINs and lock-out

**Where:** `hri_local.sign_in` in `db/local_100_shop.sql`, `public.request_approval` and `hri.pin_hash` in `supabase/migrations/20261212000770_secfix.sql`.

- Each person has a PIN of 4 to 6 digits.
- A PIN is never stored as typed. It is hashed slowly: SHA-256 of a random per-person salt and the PIN, then 200,000 more rounds of SHA-256. The salt carries a version marker and the number of rounds (`v2$200000$…`). PINs stored the older way (one round) are upgraded when the migration runs, and any PIN written later is kept at today's cost.
- Five wrong PINs in a row lock that person's PIN for 15 minutes. The lock is written to the journal. The count is the same for signing in and for approving.
- The screen locks itself after a number of idle minutes set by the owner (default 30, 0 means never, at most 480), and asks for a PIN again.

**What the slow hash buys.** A copy of the database no longer gives up all PINs at once. Each guess costs about a fifth of a second, for each person.

**What it does not buy.** A 4-digit PIN is still only 10,000 guesses: at a fifth of a second each, someone holding a copy of the database tries them all in about half an hour on one computer, less on a fast one. PINs are a convenience lock between the people of one shop. The real protection of a shop's computer is its own session (the system's user account and its password) and its disk. The lock-out protects against guessing at the screen, not against someone holding the data.

**A forgotten owner PIN.** The sign-in screen has "Code PIN oublié ?". It needs a **new** licence code from the seller, checked like any code (`hri_local.apply_licence` in `db/local_110_keys.sql`). The code in use, an older code, or any code the shop has already had is refused: the shop keeps a fingerprint of every code it has had. The reset is written to the journal.

## 3. Manager approval by PIN

**Where:** `public.request_approval` and `hri.consume_approval`, `hri.authorize`.

- When a caissier needs a right their role lacks (a discount above the ceiling, a price change, going over a credit limit, cancelling a ticket, taking goods back), the call is refused with the list of rights needed.
- The window tells the manager what they approve: the act, its ticket or till, and the amount.
- A gérant or the owner types their PIN on the caissier's screen. A correct PIN creates a one-time approval for those rights only, for that caissier only, valid 5 minutes, tied to that one act (`hri.approval_scope`, `hri.approval_covers` in `20261212000770_secfix.sql`): the act, its target (till or ticket), and the figures allowed (amount, credit, discount, customer).
- It is refused for another act, another ticket or till, a larger amount, a second use, or after it expires.
- **Limit:** a return is tied to its ticket, not to the refund amount. An approval for a return on one ticket covers any return on that ticket within the 5 minutes, once.
- The approval is used once. When used, the database checks again that the approver is still active and still holds each right. It records who approved what, and for which step, in the journal.
- Wrong PINs count toward the same five-try lock as above.

## 4. The journal

**Where:** `hri.audit` and table `hri.audit_log` (schema), read by one API function (owner only by default).

- Sensitive steps write a line: approvals, PIN locks and resets, cancels, licence applied, suspended or restored, a backup restored, a repair of the program's checks, and more.
- No API function changes or deletes a journal line.
- **Sealed chain** (`supabase/migrations/20261212000860_seal.sql`). Each line carries the SHA-256 of the line before it (in the same shop) and of its own content. The database sets the seal on every new line, whoever writes it. Équipe › Journal shows "Journal intact" with the code of its end, or the first line touched. The end code is printed on each closing report and kept with each report.

**Limit.** On the shop's computer, someone who edits the database directly (developer tools, or a copied browser profile) can change anything, the journal included. A changed line shows as "modifié". Someone who also recomputes every seal after it gets a chain that checks on screen, but whose end code no longer matches the codes on the paper reports of the days before.

## 5. Licence codes

**Where:** `src/lib/licence.ts`, `src/lib/local/licenceCode.ts`, `src/lib/local/shop.ts`.

A code is `HRI1.<licence as JSON, base64url>.<signature>`. The signature is ECDSA P-256 with SHA-256 over `HRI1.<payload>`, made with the browser's WebCrypto. The licence holds: its id, the client's name, the kind (trial, lifetime, monthly, yearly), the day issued, the last paid day (none for lifetime), days of grace (0 to 60), number of tills, the parts, the computer's code (or none) and, for lifetime, the end of service.

The shop program holds only public keys. It can check a code; it cannot make one. It takes them from, in order (`src/lib/config.ts`, `src/lib/local/shop.ts`):

1. the keys built into the page (`<meta name="hri-licence-keys">` in `index.html`); when it holds a key, nothing else is trusted;
2. the keys pinned in the shop's own database the first time it met a settings file with keys; a restore keeps the installation's own keys;
3. the keys of the fetched `hri-config.json`;
4. the demonstration key, only as section 6 says.

The copy of the settings kept in the browser gives no keys. With no key, no code can be applied, and Réglages › Licence says to contact the seller. Because of the pinning, a changed `hri-config.json` on the server cannot swap the keys of a shop already set up, and neither can a backup file.

**What a shop cannot do:**

- Make a code, or change one field of a code (a later date, another part, more tills). Any change breaks the signature.
- Use a code made for another computer's code.
- Go back to an older code once a newer one was applied (a code issued earlier than the one in use is refused).
- Apply a code whose paid days and grace are all past.
- Stretch a subscription by setting the clock back. The program remembers the latest instant it has seen (in the database and in the browser's local storage). If the clock is more than one day behind it, every write is refused until the clock is right. A new code from the seller resets that mark.
- Bring back a stopped licence by serving an older stop list (see section 7).

**The licence values follow the code.** At each start, and after a restore, the program checks the saved code again against the trusted keys and hands what it carries to `hri_local.settle_licence` (`db/local_110_keys.sql`). The shop's dates, parts and number of tills are set again from that code, so values changed by hand in the database, or brought in by an edited backup, do not hold. With no good code the shop falls back to its trial, never longer than 90 days from the shop's creation, and Réglages › Licence says the licence could not be verified. A good code made for another computer (a backup restored elsewhere) puts the shop in read-only until it gets a code for this computer.

**What a shop could do:**

- Copy the whole browser profile to another computer. The computer's code is kept in that profile, so the copy carries it and the licence works there too.
- Use a code made with no computer's code on any number of computers.
- Stay offline, or block the stop list, so a stopped licence is never seen as stopped. Dates still end a monthly or yearly licence.
- With technical skill, edit the database or the program in its own browser to remove the checks.

The seller can see none of this from the back office: nothing reports back to it.

## 6. The demonstration key

**Where:** `src/lib/licenceDemoKey.ts`.

- Its private half is printed in that file, in the repository, on purpose. Anyone can sign a code with it.
- It exists for the demonstration shop, the tests and a first try-out of the back office.
- The shop program trusts it only in `demo` mode, or when no key is built into the page, none is pinned, none is in the fetched `hri-config.json`, and that file says `"demoKey": true` (default false). A missing or blocked settings file never gives it. When it is trusted, Réglages › Licence shows a warning.
- A real seller must make their own key in the back office (first start, or the Safety page), keep the sealed copy, and put its public half in the page's meta line (recommended) or in `hri-config.json`. Never set `"demoKey": true` for real shops: anyone could then give any shop any licence.

## 7. The list of stopped licences

**Where:** `signStatusList`, `readStatusList` in `src/lib/licence.ts`; `checkStopList` in `src/lib/local/shop.ts`.

- The list is signed by the same key, in the same way (`HRI1S.<list>.<signature>`), and served as `hri-licences.txt` next to the shop program.
- The shop fetches it at start and about once a day while open, when it has internet. A list that does not check is ignored.
- Each list has a serial number. A list with a lower serial than the last one seen is refused, so an old list cannot be replayed to lift a stop.
- A licence on the list is suspended: writes are refused, reading works. A later list that no longer names it lifts the stop. Only a stop that came from a list is lifted this way.
- Limit: no internet, no list. See section 5.

## 8. Sealed backups

**Where:** `src/lib/strongbox.ts`, `src/lib/backupFile.ts`.

- A backup file (`.hribak`) holds the whole shop database (a gzip archive of the database's data folder).
- With a passphrase (at least 8 characters), the archive is sealed: PBKDF2 with SHA-256, **310,000 iterations**, a random 16-byte salt, giving a 256-bit AES-GCM key; a random 12-byte IV. AES-GCM also detects a file that was changed. A wrong passphrase and a changed file give the same refusal.
- A file that asks for fewer than 1,000 or more than 5,000,000 rounds is refused, so a made-up file cannot make the program hang or open a weak box.
- A readable label stays outside the seal: the shop's name and city, its internal id, the date, the program version, the computer's code, the licence id, the schema files, and a few counts (sales, products, customers). The label is bound to the sealed data (AES-GCM additional data): a label changed afterwards, or the binding taken away, breaks the seal. Files made before this binding still open.
- Without a passphrase the file is not sealed. Anyone with the file can read the whole shop.
- For automatic backups, the passphrase is saved in the browser's storage on the shop's computer, unencrypted, so the program can seal each copy. Anyone with access to that browser profile can read it.
- The program never sends an unsealed file to `backupUrl` or to the seller's online server (see [server.md](server.md)). The server stores the sealed file and cannot open it.

## 9. The back office

**Where:** `backoffice/src/lib/pass.ts`, `backoffice/src/lib/signing.ts`, `backoffice/src/lib/store.ts`, `platform/migrations/0002_core.sql`, `platform/migrations/0005_fixes.sql`.

The back office is for the seller alone, on one computer. Its data is in that computer's browser, never on the server; the server only hands out its files. [hosting.md](hosting.md) ("Keep the back office to yourself") shows how to let only the seller's own IP address reach it. That rule is a second lock; the first ones are below.

**Sign-in.**

- Each account has a passphrase of at least 10 characters. Only a hash is kept: PBKDF2 with SHA-256, at least **310,000 iterations**, random 16-byte salt. A passphrase saved earlier with fewer rounds still signs in, and is saved again at 310,000 rounds at that sign-in.
- Five wrong passphrases lock the account for 15 minutes, written to the journal. The owner can lift a lock.
- The signed-in account lives only in the page's memory. A reload asks again. The back office locks itself after the idle minutes set in its settings (1 to 240, default 15).
- Roles: owner (every right), sales (clients, contracts, payments, seeing licences, money, analytics, the list of backups), support (clients, receiving and opening backups). Signing a code and fetching the sealed signing key need the right `licences.sign`, which only the owner has. Each `bo_*` function checks the account's right, and every change writes a journal line.

**The signing key.**

- Made in the browser (ECDSA P-256). The private half is sealed at once in a box (same method as section 8: PBKDF2-SHA-256, 310,000 iterations, AES-GCM) with a signing passphrase of at least 10 characters. Only the box is stored.
- Typing the signing passphrase opens the key in the page's memory for 5 minutes, then it is forgotten. Locking the back office forgets it at once.
- The sealed copy (`hri-cle-de-signature.json`) opens only with the signing passphrase. On import, the back office checks that the key inside matches the public key the file names.
- Replacing the key does not delete the old one from the database; it is marked inactive. The back office keeps the history of its public keys (not the demonstration key). "The line for index.html" and the `hri-config.json` it makes list every one, so codes signed before the change keep working in shops that get the new build.

**Clients' backups.** A backup is opened read-only, or handed back as a file, only when the client's agreement is recorded in their file. Each one writes a journal line. A sealed backup also needs the shop's passphrase.

**The export.** The whole back office is exported as one file sealed with a passphrase (same method, 310,000 iterations). A restore opens the file into a new database first, and replaces the current one only when that works.

**Limit.** The back office's database lives unencrypted in the browser that runs it. Rights are checked inside that database, and the "signed-in account" is an id the page passes to each function. Someone with access to that computer's browser profile and its developer tools can read clients, contracts, money, the journal and every unsealed client backup stored there, without a passphrase. The signing key stays protected by its signing passphrase. Team accounts only make sense on that same computer, since the data is not shared anywhere.

**Spreadsheet files.** Every CSV file the two programs write (`csvLine` in `src/lib/barcode.ts`, `backoffice/src/lib/share.ts`) puts an apostrophe before a text cell that starts with `=`, `+`, `-` or `@`, so a spreadsheet shows it as text and never runs it as a formula. Plain numbers are left as they are.

## 10. The hosting

- Both programs must be served over HTTPS (see [hosting.md](hosting.md)).
- Whoever controls your shop address controls what every shop runs at its next update, including the keys built into the page. A changed `hri-config.json` alone cannot change the keys of a shop that already pinned them, but a new build can. Protect the hosting account as you protect the signing key.
- **Content-security policy.** Each `index.html` carries one as a meta tag: only the program's own scripts run (no inline script, no eval; `'wasm-unsafe-eval'` lets the database engine start), fonts and images are the program's own (plus `data:` and `blob:` images for receipts). The shop program may connect to any https address, because cloud mode and the outside backup take their address from `hri-config.json`; the web server can narrow that. The back office connects only to its own files.
- **Server headers** (`deploy/nginx.conf`, `deploy/apache.htaccess`, `deploy/Caddyfile`): no framing (`frame-ancestors 'none'`), HSTS, `nosniff`, `Referrer-Policy: no-referrer`, a Permissions-Policy that lets only the shop program use USB and serial ports and the camera (for a product's photo), cache rules, `noindex` for the back office and a commented rule for one IP address. See [hosting.md](hosting.md).
- The back office should be reachable only from the seller's own IP address. That rule lives at the web server, not in the code.

## 11. The cloud mode

`src/lib/cloud.ts` sends the same API calls to a Supabase project, signed in by e-mail and password through Supabase. The database rules of sections 1 to 4 apply there, with the locks of `20261212000900_security.sql`. This mode has not been run against a real Supabase project.

## 12. What is not protected

- **Full access to the shop's computer.** The shop's database is kept unencrypted in the browser's storage (IndexedDB). Anyone who can use that browser profile, or copy it, can read or copy the whole shop: customers, debts, sales, staff pay. With some skill they can also change it.
- **A determined person with that computer** could still:
  - copy the whole browser profile to another computer; the copy carries the computer's code, so the licence works there too;
  - use a code made for "any computer" on many computers;
  - stay offline, or block the stop list, so a stopped licence is never seen as stopped (dates still end a monthly or yearly licence);
  - rewrite the journal's whole chain, which hides a change on screen but not from the end codes already printed;
  - with days of work, take the program apart and rewrite it so it skips every check, and do it again after each update.
  Each of these is detailed, with what notices it, in [hardening.md](hardening.md).
- **The browser's storage can be cleared**: by a person, by a cleaning tool, by a browser reset, or by the browser itself under some conditions. The program asks the browser to keep its storage, but cannot force it. A shop with no recent backup can lose everything. Hence the backup warnings.
- **PINs against someone holding the data** (section 2). Slower to find than before, still found.
- **A return approved by a manager** is tied to its ticket, not to the refund amount (section 3).
- **Licences against a determined copier** (section 5).
- **No code signing.** The program is a web page installed from the browser, or the Windows version ([desktop.md](desktop.md)), which carries no signature. Nothing proves to the shop which build it runs, beyond HTTPS and your hosting.
- **The back office's computer** (section 9). Losing that browser's data without an export and a sealed key copy loses all clients and the ability to make codes for existing shops. The IP rule at the web server keeps strangers from the page; it does nothing for someone at that computer.
- **Known faults.** No test in `tests/` is marked as a known fault (`it.fails`) today.

## 13. The hardening locks

**Where:** `src/lib/guard/*`, `build/obfuscate.ts`, `build/hygiene.ts`, `vite.config.ts`, `supabase/migrations/20261212000860_seal.sql`. Each lock is explained in [hardening.md](hardening.md); in short:

1. **The database gate.** Every write goes through `hri.require`, which refuses it when the licence is suspended, ended or a finished trial, or when the part is off.
2. **Values from the code.** At every start and after a restore, the shop's dates, parts and number of tills are set again from the signed code.
3. **Self-repair.** At every start the critical database functions (the gate, the licence functions, the sign-in helpers, the journal's functions) and the trigger that seals the journal are compared with the shipped SQL. One that was changed, dropped or doubled is put back, in one transaction, with a journal line "Contrôles du programme remis en état". Every 5 minutes and at each till-day opening, a fingerprint is compared again; a difference triggers the same repair. About 0.1 s at start, about 7 ms per re-check.
4. **A second signature reader.** Written apart from the first, with its own SHA-256 and its own ECDSA P-256 check in plain JavaScript, without the browser's cryptography. Its verdict is worked out at start, every 5 minutes, at each till-day opening and when a code is applied, and kept. Each sale reads that kept verdict; when the shop's licence values claim more than the code gives, the sale is refused with a plain sentence and a journal line.
5. **A hard-to-read build.** Production builds carry no source map, no console output, no `debugger` and no test hooks, and hand nothing to `window`; the build fails if any comes back. The licence and guard modules go through javascript-obfuscator with conservative options (names renamed, texts encoded). `HRI_HARDEN=0` gives a readable build for debugging. Size: +0.4 % to +0.7 %.
6. **The sealed journal** (section 4).

Each lock was tampered with in tests and the others held. None makes a sale wait.

## 14. What would raise the bar further

- **Key checks on a server.** Shops that check in now and then (licence number, computer code, journal end code) let a server notice one licence on two computers, or a rewritten journal. Short-lived codes renewed online make a copied profile stop after days, not months. This needs internet at the shop, so it would come as an option, with grace for days offline.
- **A signed desktop program.** A signed installer proves to the shop which build it runs, and makes the program harder to change on disk than a web page in a browser profile.
- **A copy of the journal's seals off the computer**, which makes a rewritten chain visible at once.
- **Codes for one computer only, and short subscriptions.** Already possible today: a monthly code means a shop that cheats loses at most a month.
