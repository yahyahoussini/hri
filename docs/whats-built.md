# What is built

State on 13 December 2026 (`main`, after the pictures on products), read from the code and the tests. Four parts: how the tests run; each screen and what it does now; what is built and tested in code only; what is not built.

For the question "does this fit a real hri?", read [fit-check.md](fit-check.md).

## How the tests run

`npx vitest run` runs every test file in `tests/`: **934 tests in 110 files, all passing.** `npx tsc --noEmit` is clean. `npm run build` and `npm run build:backoffice` both succeed.

Database tests run the real migration files on an embedded Postgres (PGlite) in memory. Screen tests open the screens in jsdom: no real browser, no stylesheet, no printer, no device. Device tests use stand-ins for WebUSB, Web Serial and the print window. So the tests check behaviour and rules, not looks or hardware.

No test is marked as a known fault (`it.fails`).

## 1. The shop program, screen by screen

| Screen | What it does now | Main test files |
|---|---|---|
| Sign-in | One tile per person, PIN of 4 to 6 digits, lock-out after five wrong PINs. "Code PIN oublié ?" for the owner (needs a new code from the seller). A locked or PIN-less person sees why at once. "Mode entraînement" opens the demonstration shop with a bar on every screen, apart from the real shop. | `local_ui`, `local_practice_ui`, `security_pin` |
| First start | "Créer mon magasin": shop name, city, phone, ICE, language, owner's name and PIN. An invitation link (`#invite=…`) from the seller fills it in, with the seller's contact, the client reference and the device choices. | `local_setup`, `local_setup_ui`, `local_welcome_ui` |
| Tableau de bord | Today's figures, what is late (invoices, cheques, customers over the limit, low stock with one count shared with Stock), reports to send. Profit and stock value only for those with the right. | `shop_ui`, `ui_screens` |
| Caisse (till) | Scan anywhere; tiles 48 at a time by family; packs and units; three prices (détail, demi-gros, gros): the level from the customer's card, the ticket's level in one tap, a price per line (the line in hand shows three keys, التقسيط, نصف الجملة and الجملة, each with the article's price; one tap sets that line only, a price the product does not have cannot be taken, and the article scanned again counts on the same line), and a price by quantity that drops by itself from the quantities written on the product, counted over the whole ticket and never raising a price; `12*` quantities and keyboard moves; weight or amount for loose goods, scale labels starting with 2; "Divers" lines; unknown code: sell as Divers, create the product, or cancel; hold and take back; returns; discount with a ceiling; price changes with a right or a manager's PIN; part cash, rest on credit; credit limit; cash, card (slip number), cheque, effet, transfer; cash warning at 20,000 DH; the open ticket kept through other screens, reloads and power cuts; "Vider" asks from 3 lines on; cash in/out and "Dépense" tab; printer status in the header. Invoice (numbered per year, amount in words, ICE, IF, RC, Patente, CNSS) and bon de livraison from a ticket. | `till_ui`, `till_fix_ui`, `till_ticket`, `till_db`, `till2_db`, `till2_ui`, `till2_big_ui`, `till2_scale`, `levels_db`, `levels_ui`, `line_levels_ui`, `sales`, `invoice_words` |
| Tickets | Past tickets, reprint, cancel with a right. | `till_db`, `ui_screens` |
| Journées (till days) | Open with a float, blind closing count, Z report in two blocks (the day's activity by way of paying; the drawer, cash only, adding up to the expected cash), Divers lines and the journal's end code on it. Chèques: cheques and effets received and given, in hand, deposited, paid, bounced back into the debt. A day still open when the licence or trial ends may finish (at most 12 hours). | `till_db`, `cash_stock`, `licence_overtime`, `licence_overtime_ui` |
| Clients (credit book) | Balance, limit, oldest debt; payments to the oldest ticket first; opening balances; "Reçu de règlement" (RC-000123) to print or send; statement for any period (A4, WhatsApp text, CSV); gentle or firm WhatsApp reminders in the customer's language; "À encaisser" tab with debts by age, city filter, cheques and effets due within 7 days and a printable collecting list. | `credit`, `credit2`, `credit2_text`, `credit2_ui`, `money_fix_ui` |
| Stock | Quantities in the shop and the depot, transfers, losses, counts kept as drafts, the shop's own codes and labels, import and export of the catalogue as a spreadsheet (with the three prices and the quantities from which the demi-gros and gros prices apply; an empty cell keeps what the product has, 0 takes a step away), bulk price change, movements, "Péremptions" (lots expiring within 7 to 90 days, "Écoulé", "Jeté"). | `stock_db`, `stock_ui`, `stock_fix`, `stock_fix_ui`, `import_steps_db`, `import_steps_ui`, `barcode`, `buy2_lots_ui` |
| Photos des produits | A picture on a product, from the product form: a photo (the device's own camera on a phone or tablet, the computer's camera on a PC), a chosen image, or one pasted or dropped. Made small in the browser (320 px on its long side, usually 10 to 20 KB) and kept beside the database on the shop's computer, so the till and the daily copy stay light. Shown on the till's tiles (one switch hides them on that device), in the product list (with "Sans photo" to find those left), in the stock quantities and on the count sheet. Not on tickets, invoices or labels. A shop with no pictures sees the screens as before. The backup file and the folder copies carry the pictures, sealed with the rest; the copy sent to the seller's server stays data only. | `pictures`, `pictures_ui`, `local_ui` |
| Achats (purchases) | Suppliers and what is owed; deliveries with document number, due date, line discount, free quantity, VAT rate, invoice discount, TTC/HT switch, real unit cost and a check against the paper total; price suggestions when a cost moves; returns; credit notes (avoirs); paying invoices; cheques and effets given; "Consignes" with suppliers and customers; cash warning to one supplier above 5,000 DH a day or 50,000 DH a month. | `buy`, `buy_ui`, `buy_fix_ui`, `buy2`, `buy2_ui` |
| Charges | Expenses by category, recurring bills with their last payments; salaries hidden from those who may not see them (no total either). | `money`, `charges_ui`, `money_fix_ui` |
| Personnel | Staff, pay, advances, bonuses, deductions, absences, what is left to pay. | `staff`, `staff_ui` |
| Rapports | Day, week, month, year and any period, compared with the period before; by hour and by day; the sales by price level (détail, demi-gros, gros) with each level's share, and its margin for those who may see the profit, shown once something was sold above the détail level; the report as text and spreadsheet; kept reports with the journal's end code; send by WhatsApp or e-mail when a person presses. | `reports`, `reports_text`, `reports_ui`, `levels_report_db`, `levels_report_ui` |
| Équipe | People, rights per role (the owner switches them), and the journal with "Journal intact" or the first line touched. | `access`, `harden_journal`, `harden_journal_ui` |
| Réglages | Magasin (identity for invoices, VAT default), Appareils ("Brancher mes appareils": printer, drawer, scanner, card terminal, with usual settings for common printers), Rapports, Licence (computer code, "Envoyer mon code au vendeur", activation link `#code=…` with "Activer cette licence ?"), Sauvegarde (sealed backup, folder copies, restore, safety copies). | `devices_wizard_ui`, `devices_status_ui`, `local_ui`, `licence_ui_demo` |

Across the whole program: every text in French, Arabic and English with count forms; every screen opened as each role in each language; phone layouts (`app_contract`, `ui_screens`, `kit_tabs`, `words_forms`, `money_texts`, `error_text`, `demo_seed`, `words_demo_today`).

## 2. Rules and protections, tested in code

| Area | What the tests check | Test files |
|---|---|---|
| Access and rights | Shops closed to each other, the three roles, rights switched by the owner, every API function checks the caller first; a caissier never receives cost, margin, profit or salary figures | `access`, `security_api` |
| Manager approval | One act, its ticket or till, its amount, once, within 5 minutes | `secfix_db`, `secfix_ui`, `security_pin` |
| Licences | Only the seller's key makes a code; any change breaks it; another computer, an older or expired code refused; licence values set again from the code at every start; clock set back; stop list | `licence`, `parts`, `licence_values`, `security_licence`, `shared_tools` |
| Hardening | Independent locks each tampered with while the others hold; self-repair of the critical database functions; a second signature reader; the production build without source maps, console or test hooks; the obfuscated build still signs, reads and guards | `harden_guard`, `harden_build`, `harden_obfuscate`, `harden_journal` |
| Power cuts | A change says "done" only once in the browser's storage (with a stand-in for that storage) | `local_durable`, `local_engine` |
| Backups | The sealed box, the label bound to the data, round limits, the file format, restore; the products' pictures in their own sealed box, which can be neither swapped with the data nor passed off as it, and whose loss never blocks the data from coming back | `security_backup`, `local_driver`, `pictures` |
| Injection | No HTML, script or SQL built from text; CSV cells kept as text; WhatsApp and e-mail links; the service worker | `security_injection`, `local_sw` |
| Devices (bytes and flow) | ESC/POS bytes, Arabic tickets drawn as images, the drawer pulse, timeouts, reconnect, the scanner on a busy computer and with keyboard mix-ups | `devices`, `devices_print`, `devices_arabic`, `devices_fakes`, `devices_live_ui`, `devices_scanner`, `devices_scanner_layout` |
| Back office | Accounts and roles, contracts, payments and receipts, codes the shop accepts, stop list, backups with consent, journal, export, the three-step new client, activation, the "Today" list, 500 clients | `bo_platform`, `bo_licence`, `bo_ui`, `bo_contract`, `bo_auto`, `bo_auto_ui`, `bo_scale`, `security_backoffice` |

## 3. Built, but proven in code only

- **Receipt printers.** ESC/POS over WebUSB or Web Serial, 80 and 58 mm, or the system's print dialog. No real printer has printed a ticket from this code. The usual settings for Epson, Xprinter and Star models are factory values, not checked on hardware.
- **Cash drawers.** Opened by a pulse through the printer. Never tried.
- **Barcode scanners and scale labels.** Read as fast keyboard input. Never tried with a real scanner or a real scale's label.
- **Card terminals.** Only the slip reference is typed. Nothing talks to the terminal.
- **The online server.** A real shop program and the real server are run against each other in the tests: the link asked and accepted, the first code delivered, the day's totals, a payment through the stand-in and its renewal, a report mailed, a sealed backup stored, a licence stopped. It has never run on a real server with a domain and a certificate, with a real mail account or a real payment company. See [server.md](server.md).
- **Reports by WhatsApp from the server, per client.** The seller switches it on for one client in the back office, chooses the number, sees each report's state and sends it again. The shop program hands the fresh reports to the server, which sends an approved template through Meta's WhatsApp Cloud API. Tested against a stand-in for Meta's service only: the real thing needs the seller's WhatsApp Business account, its token and an approved template (`server_per_client`, `server_link`, `bo_remote_ui`).
- **How each client pays, set per client.** Card payment allowed or by hand only, automatic renewal, the saved card forgotten, each from the client's window in the back office. Tested through the stand-in payment company (`server_per_client`, `bo_remote_ui`).
- **Product pictures.** The screens are tested in jsdom with a stand-in for the step that shrinks an image (there is no canvas there), and the pack that carries the pictures in a backup is tested byte by byte. Shrinking a real photo, the camera on a real phone, tablet or PC, and the browser's storage holding thousands of pictures have not been tried. The computer's camera opens only where the web server allows it (`camera=(self)` in `deploy/`); elsewhere "Prendre une photo" says to choose an image instead.
- **Printed layouts.** Tickets, receipts, statements, invoices, the collecting list and the Z report have not been checked on paper, nor Arabic on a thermal printer.
- **Power cuts on a real disk.** Measured with a stand-in for the browser's storage: about 20 to 50 ms more per sale. Each sale rewrites about 17 MB in the engine's storage. Real disk time on an old computer is not measured.
- **The browser's storage over months.** Size, speed, and whether a browser clears it, are not known. The program asks the browser to keep its storage.
- **Creating a shop and restoring a backup in a real browser.** Tested in code and jsdom only.
- **The offline start after a cold boot.** The service worker's file list is tested; a start with no internet after the computer was switched off has not been tried.
- **The back office in a real browser.** Only screen tests. It stays private by the owner's decision.
- **The `cloud` mode** against a real Supabase project. The code path exists and has never run against one.
- **Browser limits.** WebUSB, Web Serial and the folder picker exist only in Chrome and Edge (and browsers built on them). Elsewhere, printing goes through the print dialog, with no drawer and no folder backups.

The live demonstration was opened in a real browser on 12 December and starts correctly under the content-security policy. An earlier build was checked screen by screen in a browser the same day; most faults it found are fixed (see [fit-check.md](fit-check.md)).

## 4. Not built

- **Several computers sharing one shop's data.** One database per computer, one browser tab at a time.
- **A live view on the owner's phone.**
- **The connection to NAPS, the payment company chosen.** The online server ([server.md](server.md)) has the whole payment path, the per-client switches and a stand-in that charges nothing. NAPS publishes no developer instructions; the connection is one file to write from the integration kit that comes with the seller's merchant account. Until then `HRI_PAY=naps` shows as chosen and payments are recorded by hand.
- **Product pictures in the copy sent to the seller's server.** That copy is data only. The pictures travel in the backup file and in the folder copies made on the shop's computer.
- **A desktop installer** (Windows), and code signing.
- **A TVA switch** for shops not subject to TVA.
- **Camera scanning** of barcodes.
- **Official payslips, social declarations and accounting exports.**
- **A direct link to a card terminal.**
- **Lots drawn by sales.** Expiry lots are marked "Écoulé" by hand.
- **The back office on several computers.** Its data lives in one browser, by choice.
