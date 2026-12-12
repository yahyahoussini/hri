# Security: what protects what

This page says what each protection in HRI does, read from the code, and what is not protected. File names point to where each rule lives.

## The short version

- Inside the shop, roles, rights, PINs, manager approvals and the journal keep honest staff to their own job and make sensitive steps visible.
- Licence codes cannot be made or changed without the seller's private key.
- Sealed backups and the back office's key box resist anyone who does not know the passphrase.
- None of this stops a person who has full control of the shop's computer and some technical skill. The shop's data sits unencrypted in the browser's storage, and the program runs on that computer. The licence system holds back casual copying; it is not a lock that cannot be picked.

## 1. Roles and rights

**Where:** `supabase/migrations/20261212000200_access.sql` (`hri.require`, `hri.role_allows`, `hri.authorize`), and every API function in `supabase/migrations/`.

- Three roles: owner, gérant, caissier. A table of rights gives each role its defaults. The owner can switch rights on or off for gérants and caissiers of their shop. Rights of the owner's own kind (roles, the rights table, shop settings, ownership) stay with the owner.
- Every API function calls `hri.require` (or `hri.authorize`) before it does anything. It checks that the caller is an active member of that shop, that their role holds the right, that the part (module) is on in the licence, and, for a write, that the licence is not suspended, ended or a finished trial.
- The screens only decide what to show. A screen that showed a button by mistake would still be refused by the database.
- On Supabase (`20261212000900_security.sql`): row-level security is on for every table of schema `hri`, with no policy, so direct table reads return nothing; the app's roles have no right on schema `hri`; functions in `public` can be called by signed-in users only.
- On the shop's computer the same SQL runs in the embedded Postgres. Calls run as the `authenticated` role with the signed-in person's id in the request claims (`src/lib/pgrpc.ts`). The installed program's own functions (schema `hri_local`, `db/local_100_shop.sql`) are closed to that role and are called by the program itself.

**Limit in local mode.** On the shop's computer, the "signed-in person" is a value the page itself sets after a correct PIN. The database trusts it. A person who can run code in that page (the browser's developer tools) can act as anyone. The rights stop staff using the screens; they do not stop someone who takes the program apart.

## 2. PINs and lock-out

**Where:** `hri_local.sign_in` in `db/local_100_shop.sql`, `public.request_approval` in `supabase/migrations/20261212000300_api_org_team.sql`, `hri.pin_hash` in `20261212000200_access.sql`.

- Each person has a PIN of 4 to 6 digits.
- A PIN is stored as SHA-256 of a random per-person salt and the PIN, in one round. It is never stored as typed.
- Five wrong PINs in a row lock that person's PIN for 15 minutes. The lock is written to the journal. The count is the same for signing in and for approving.
- The screen locks itself after a number of idle minutes set by the owner (default 30, 0 means never, at most 480), and asks for a PIN again.

**Limit.** A 4-to-6-digit PIN hashed in one round of SHA-256 is found in well under a second by anyone who has a copy of the database. The lock-out protects against guessing at the screen, not against someone holding the data.

## 3. Manager approval by PIN

**Where:** `public.request_approval` and `hri.consume_approval`, `hri.authorize`.

- When a caissier needs a right their role lacks (a discount above the ceiling, a price change, going over a credit limit, cancelling a ticket, taking goods back), the call is refused with the list of rights needed.
- A gérant or the owner types their PIN on the caissier's screen. A correct PIN creates a one-time approval for those rights only, for that caissier only, valid 5 minutes.
- The approval is used once. When used, the database checks again that the approver is still active and still holds each right. It records who approved what, and for which step, in the journal.
- Wrong PINs count toward the same five-try lock as above.

## 4. The journal

**Where:** `hri.audit` and table `hri.audit_log` (schema), read by one API function (owner only by default).

- Sensitive steps write a line: approvals, PIN locks and resets, cancels, licence applied, suspended or restored, a backup restored, and more.
- No API function changes or deletes a journal line.

**Limit.** On the shop's computer, someone who edits the database directly (developer tools, or a copied browser profile) can change anything, the journal included.

## 5. Licence codes

**Where:** `src/lib/licence.ts`, `src/lib/local/licenceCode.ts`, `src/lib/local/shop.ts`.

A code is `HRI1.<licence as JSON, base64url>.<signature>`. The signature is ECDSA P-256 with SHA-256 over `HRI1.<payload>`, made with the browser's WebCrypto. The licence holds: its id, the client's name, the kind (trial, lifetime, monthly, yearly), the day issued, the last paid day (none for lifetime), days of grace (0 to 60), number of tills, the parts, the computer's code (or none) and, for lifetime, the end of service.

The shop program holds only public keys, from `hri-config.json`. It can check a code; it cannot make one.

**What a shop cannot do:**

- Make a code, or change one field of a code (a later date, another part, more tills). Any change breaks the signature.
- Use a code made for another computer's code.
- Go back to an older code once a newer one was applied (a code issued earlier than the one in use is refused).
- Apply a code whose paid days and grace are all past.
- Stretch a subscription by setting the clock back. The program remembers the latest instant it has seen (in the database and in the browser's local storage). If the clock is more than one day behind it, every write is refused until the clock is right. A new code from the seller resets that mark.
- Bring back a stopped licence by serving an older stop list (see section 7).

At each start, and after a restore, the program checks the saved code again against the trusted keys and against this computer's code. A code that no longer checks, or a backup restored on another computer, puts the shop in read-only until it gets a fitting code.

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
- When `hri-config.json` names no key, the shop program trusts only this key and says so in a warning on Réglages › Licence. As soon as the file names at least one key, the demonstration key is no longer trusted.
- A real seller must make their own key in the back office (first start, or the Safety page), keep the sealed copy, and put its public half in `hri-config.json`. Hosting the shop program with no key in that file lets anyone give any shop any licence.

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
- A readable label stays outside the seal: the shop's name and city, its internal id, the date, the program version, the computer's code, the licence id, the schema files, and a few counts (sales, products, customers).
- Without a passphrase the file is not sealed. Anyone with the file can read the whole shop.
- For automatic backups, the passphrase is saved in the browser's storage on the shop's computer, unencrypted, so the program can seal each copy. Anyone with access to that browser profile can read it.
- The program never sends an unsealed file to `backupUrl` (see [hosting.md](hosting.md), part (e)).

## 9. The back office

**Where:** `backoffice/src/lib/pass.ts`, `backoffice/src/lib/signing.ts`, `backoffice/src/lib/store.ts`, `platform/migrations/0002_core.sql`.

**Sign-in.**

- Each account has a passphrase of at least 10 characters. Only a hash is kept: PBKDF2 with SHA-256, **210,000 iterations**, random 16-byte salt.
- Five wrong passphrases lock the account for 15 minutes, written to the journal. The owner can lift a lock.
- The signed-in account lives only in the page's memory. A reload asks again. The back office locks itself after the idle minutes set in its settings (1 to 240, default 15).
- Roles: owner (every right), sales (clients, contracts, payments, licences, money, analytics, reading backups), support (clients, receiving and opening backups). Each `bo_*` function checks the account's right, and every change writes a journal line.

**The signing key.**

- Made in the browser (ECDSA P-256). The private half is sealed at once in a box (same method as section 8: PBKDF2-SHA-256, 310,000 iterations, AES-GCM) with a signing passphrase of at least 10 characters. Only the box is stored.
- Typing the signing passphrase opens the key in the page's memory for 5 minutes, then it is forgotten. Locking the back office forgets it at once.
- The sealed copy (`hri-cle-de-signature.json`) opens only with the signing passphrase. On import, the back office checks that the key inside matches the public key the file names.
- Replacing the key does not delete the old one from the database; it is marked inactive.

**Clients' backups.** A backup is opened read-only only when the client's agreement is recorded in their file, and each opening is written in the journal. A sealed backup also needs the shop's passphrase.

**The export.** The whole back office is exported as one file sealed with a passphrase (same method, 310,000 iterations). A restore opens the file into a new database first, and replaces the current one only when that works.

**Limit.** The back office's database lives unencrypted in the browser that runs it. Rights are checked inside that database, and the "signed-in account" is an id the page passes to each function. Someone with access to that computer's browser profile and its developer tools can read clients, contracts, money, the journal and every unsealed client backup stored there, without a passphrase. The signing key stays protected by its signing passphrase. Team accounts only make sense on that same computer, since the data is not shared anywhere.

## 10. The hosting

- Both programs must be served over HTTPS (see [hosting.md](hosting.md)).
- Whoever controls your shop address controls what every shop runs at its next update, and which keys it trusts (`hri-config.json`). Protect the hosting account as you protect the signing key.
- No Content-Security-Policy is set by the programs. You may add one at the web server.

## 11. The cloud mode

`src/lib/cloud.ts` sends the same API calls to a Supabase project, signed in by e-mail and password through Supabase. The database rules of sections 1 to 4 apply there, with the locks of `20261212000900_security.sql`. This mode has not been run against a real Supabase project.

## 12. What is not protected

- **Full access to the shop's computer.** The shop's database is kept unencrypted in the browser's storage (IndexedDB). Anyone who can use that browser profile, or copy it, can read or copy the whole shop: customers, debts, sales, staff pay. With some skill they can also change it.
- **The browser's storage can be cleared**: by a person, by a cleaning tool, by a browser reset, or by the browser itself under some conditions. The program asks the browser to keep its storage, but cannot force it. A shop with no recent backup can lose everything. Hence the backup warnings.
- **PINs against someone holding the data** (section 2).
- **Licences against a determined copier** (section 5).
- **No code signing and no desktop installer.** The program is a web page installed from the browser. Nothing proves to the shop which build it runs, beyond HTTPS and your hosting.
- **The back office's computer** (section 9). Losing that browser's data without an export and a sealed key copy loses all clients and the ability to make codes for existing shops.
