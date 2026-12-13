# Hardening: what makes HRI hard to copy, change or get round

This page goes with [security.md](security.md), which lists every protection (signed licence codes, keys built into the page, licence values set again from the code at every start, slow PIN hashes, approvals tied to one act, sealed backups) and sums up these locks in its sections 13 and 14. This page explains the locks against getting round the licence one by one, and says plainly what they can and cannot do. How to set up the web server rules of lock 7 is in [hosting.md](hosting.md).

## The plain truth first

The shop program runs in the browser, on a computer the shop owns. Its code, its database and the browser's storage are all on that computer. **Nothing that runs there can be made impossible to change.** A person with full control of the computer, enough skill and enough time can, in the end, change anything the program does on it.

So the aim is not a lock that cannot be picked. It is:

1. **Several independent locks.** Getting round one is not enough: each lock is written separately, and the others notice or undo what was done to one.
2. **Slow and laborious.** Getting round all of them at once takes reading obfuscated code, changing it in several places, changing the database in several places, and doing it again after every update.
3. **Traces.** What the locks notice goes into the journal, whose lines are chained, and whose end code is printed every evening.
4. **Never at the honest shop's expense.** Speed and no bugs come first. Every check below runs in the background or reads a cached answer; none of them makes a sale wait.

The one place where cheating can really be stopped is the seller's own side: the private signing key never leaves the seller, so nobody else can make a code. What the shop does with the code it was given is what the locks below make costly.

## The locks

### 1. The database refuses what the licence does not allow

**Where:** `hri.require` and `hri.licence_state` (`supabase/migrations/20261212000200_access.sql`).

Every write goes through `hri.require(org, right, true)`, which refuses when the licence is suspended, the trial is over or the licence has ended, and when the part (module) is off. The screens cannot get round it: a button shown by mistake is still refused by the database.

**What it stops:** using the program past its dates, or using a part that was not bought, from the screens.
**What remains:** someone who opens the browser's developer tools can run SQL as the database's owner and rewrite these two functions. Locks 3 and 4 are there for that.

### 2. The licence values follow the signed code at every start

**Where:** `hri_local.settle_licence` (`db/local_110_keys.sql`), called by `LocalShop.verifyLicence` (`src/lib/local/shop.ts`).

At every start, and after a restore, the stored code is checked against the trusted keys and the shop's dates, parts and number of tills are set again from it. Values changed by hand in the database do not survive a restart.

**What it stops:** editing the licence values in the database, or bringing them in with an edited backup.
**What remains:** someone who also changes `settle_licence` itself, or the program's first reader of codes.

### 3. Self-healing rules

**Where:** `src/lib/guard/heal.ts`.

At every start the program compares the database functions that hold locks 1 and 2 (and the journal's) with the SQL it ships: `hri.require`, `hri.licence_state`, `hri.has_module`, `hri.role_allows`, `hri.apply_licence`, `hri.fail`, the sign-in helpers, the journal functions, and the installed program's own licence functions (`hri_local.apply_licence`, `hri_local.settle_licence`, `hri_local.set_stopped`, `hri_local.get`, `hri_local.put`). A function that was changed, dropped, or given a second version with other arguments is put back as shipped, in one transaction; the trigger that seals the journal is put back too. The journal gets a line "Contrôles du programme remis en état" naming what was repaired, and the licence is then settled again with the repaired functions.

Between starts, every five minutes and at each opening of a till day, a fingerprint of those functions is compared with the one taken at start (one small query); a difference triggers the same repair.

It costs about 0.1 s at start (measured: 90 to 160 ms) and about 7 ms for a re-check. When nothing differs, nothing is written.

**What it stops:** changing the SQL locks and keeping the change. The change lasts at most until the next check.
**What remains:** someone who also changes the program's own code so that it no longer repairs. That code is made hard to read (lock 5) and lock 4 still holds.

### 4. A second reading of the licence, that the selling path asks

**Where:** `src/lib/guard/second.ts`, `p256.ts`, `sha256.ts`, `index.ts`.

A second check of the licence signature, written apart from the first (`src/lib/licence.ts`) and sharing none of its code: its own base64 decoding, its own SHA-256 and its own ECDSA P-256 check in plain JavaScript, **without the browser's cryptography at all**. A page whose cryptography was tampered with to answer "yes" to every signature still gets an honest answer here.

Its verdict compares what the stored code really gives with the shop's licence values in the database (kind, licence number, number of tills, computer, dates). It is worked out at start, every five minutes, at each opening of a till day, and when a new code is applied, then kept. The selling path (`create_sale`) only reads that kept answer, which costs nothing (10,000 reads take well under 50 ms). When the values claim more than the code gives:

- the sale is refused with a plain sentence: "Vente refusée : la licence de ce poste ne correspond pas à son code. Contactez votre vendeur." (and in Arabic and English);
- the journal gets a line for the mismatch and for each refused sale.

A shop on its trial with no code is cleared to sell, as before. A shop whose code was signed with a key no longer trusted falls back to its trial (lock 2), and is cleared to sell on its trial.

**What it stops:** patching one verifier. Making the first reader accept a forged code gets the forged code saved and the licence values raised, but selling is refused. Removing the second reader leaves locks 1, 2 and 3 in place.
**What remains:** someone who changes both readers, the selling check, the self-healing and the SQL, together, in obfuscated code, and does it again after each update of the program.

### 5. A build that is hard to read

**Where:** `build/obfuscate.ts`, `build/hygiene.ts`, `vite.config.ts`.

Every production build:

- carries no source map, no `console` output, no `debugger` statement, and none of the hooks that tests and development use to hand settings in;
- hands neither the database nor the session to the page's global object (the build fails if a file would);
- puts the licence and guard modules (`src/lib/licence.ts`, `src/lib/guard/*`, `src/lib/local/shop.ts`, `src/lib/local/licenceCode.ts`, `src/lib/config.ts`) through javascript-obfuscator with conservative options: local names renamed, texts moved into an encoded table. Nothing that changes how the code runs: no control-flow flattening, no dead code, no self-defending code, no debugger traps. Those can freeze a browser or break with the next browser version.

It is on by default; `HRI_HARDEN=0 npm run build` gives a readable build for debugging. Tests prove the transformed code still signs and reads codes, refuses another computer, an expired code and a changed code, opens a shop, activates it and guards it.

**Size.** All the shop program's script files: 2,402,275 bytes without, 2,411,608 bytes with (+0.4 %); the main file compressed for the network: 525 kB without, 531 kB with. With the guard module started by the program, as it is on `main`: 2,414,195 bytes without, 2,431,047 bytes with (+0.7 %).

**What it stops:** reading the licence code's logic in a minute and changing one line.
**What remains:** obfuscated code can still be read, slowly. This lock buys time, not secrecy.

### 6. A journal that shows tampering

**Where:** `supabase/migrations/20261212000860_seal.sql`; Équipe › Journal.

Each line of the journal of sensitive actions carries a seal: the SHA-256 of the seal of the line before it (in the same shop) and of the line's own content (who, what, on what, the details, the exact instant). The database sets it on every new line, whoever writes it; a seal given by the writer is ignored. The lines written before this round got their seals in the migration.

`hri.audit_check(shop)` checks the whole chain in one pass (about 5 to 15 ms for a few hundred lines) and says where it breaks. Équipe › Journal shows "Journal intact" with the code of its end, or "Journal modifié" with the first line touched and its date.

`hri.audit_last_code(shop)` gives the chain's end as a short code (`XXXX-XXXX`). Printed on each day's closing report, it anchors the chain: someone who changes an old line and then recomputes every seal after it gets a chain that checks, but whose end code no longer matches the codes on the paper reports of the days before.

A sale is not slowed: a sale takes about 5 ms in the test database with or without the sealing; writing one journal line takes 1 to 2 ms.

**What it stops:** quietly changing, removing or adding a journal line (a cancel, a price change, a PIN reset).
**What remains:** recomputing the whole chain after a change hides it from the screen, not from the codes already printed or sent.

### 7. Browser safety rules

**Where:** `index.html`, `backoffice/index.html`, `deploy/`.

Each page carries a Content-Security-Policy: only the program's own scripts run (no inline script, no eval; `'wasm-unsafe-eval'` lets the database engine's WebAssembly start), fonts are the program's own files, images may be the program's own, `data:` or `blob:` (receipts). The shop program may connect to any https address because cloud mode and the outside backup read their address from `hri-config.json` at run time; the web server can narrow that. The back office connects to nothing but its own files.

The build warns of a direct `eval` in the database engine. It sits in the engine's loader for add-on modules, and only runs for an add-on that carries JavaScript snippets. None of the modules the engine ships carries one (a test reads every module in the engine's data file), and HRI loads no add-on, so the policy refuses eval without breaking anything.

`deploy/` holds three web-server snippets with what a page cannot set itself: `frame-ancestors 'none'` (no framing), HSTS, `nosniff`, `Referrer-Policy: no-referrer`, a Permissions-Policy that lets the shop program (and only it) use USB and serial ports for the printer and the cash drawer, and the computer's camera for a product's photo (the browser still asks the person each time it is first used; the back office gets no camera); never cache `index.html`, `sw.js`, `hri-config.json` and `hri-licences.txt`, a year for the fingerprinted files; for the back office `noindex` and a commented rule for a single IP address (`203.0.113.10`, to replace). The names `shop.example.ma` and `office.example.ma` are examples.

The policy needs a browser from 2022 or later (one that knows `'wasm-unsafe-eval'`); the program already needs one that recent.

## What a determined person with the shop's own computer can still do

| What they do | What it takes | What notices |
|---|---|---|
| Edit the licence values in the database | Developer tools, one SQL line | Undone at the next start or within 5 minutes (locks 2, 3); journal line |
| Rewrite the SQL gate | SQL skills | Put back at the next start or within 5 minutes (lock 3); journal line |
| Make the first code reader accept anything | Change obfuscated code or the browser's cryptography | Selling refused (lock 4); journal lines |
| Change journal lines | SQL skills | Journal shows "modifié" (lock 6) |
| Rewrite the whole journal chain | SQL skills and the seal formula | The end codes on earlier closing reports no longer match |
| Copy the whole browser profile to another computer | Copy files | Nothing on the computer; the copy carries the computer's code. See below |
| Use a code made for "any computer" on many computers | Nothing | Nothing. Make codes for one computer |
| Take apart and rewrite the program so it skips every check | Days of work, again after each update | Nothing on the computer |

The last line is the honest limit: with enough skill and time, a shop can run a program it rewrote. What the locks achieve is that this is a project, not a trick, and that each update of HRI undoes it.

## What the seller can do outside the program

- **In the contract.** Say that the licence is for one shop and one computer (the computer's code is printed on the licence), that copying, reverse engineering or changing the program ends the licence and support, and that the journal's end codes on the closing reports are evidence of the shop's records. Keep a copy of the codes you issue (the back office does).
- **Make codes for one computer.** A code with a computer's code only works there; a code for "any computer" works everywhere.
- **Subscriptions that need a fresh code.** A monthly or yearly licence ends by its dates whatever the shop does to its stop list; the shop needs a new code from you to go on. Short periods (monthly) mean a shop that cheats loses at most a month, and each renewal is a moment to check the shop's journal code and computer code.
- **Updates.** Each update of the program brings the shipped SQL and new obfuscated code, which undo changes made by hand.
- **The stop list.** `hri-licences.txt`, read whenever the shop has internet, stops a licence you name.

## What a server would add later

None of this needs a server today. A server the shops talk to would add:

- **Check-ins.** The shop sends its licence number, computer code and journal end code now and then; the server notices two computers using one licence, or a journal whose chain was rewritten.
- **Codes that expire quickly.** Short-lived codes renewed automatically while the shop has internet, so a copied profile stops working after days, not months.
- **A copy of the journal's seals off the computer**, which makes rewriting the chain visible at once.
- **Updates pushed** rather than waiting for the next visit.

Each of these needs internet at the shop and changes the promise "works with no internet": they would come as options, with grace for days without a connection.
