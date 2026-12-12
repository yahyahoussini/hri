# What is built

State on 12 December 2026, read from the code and the tests. Three lists: built and covered by automatic tests; built but not proven in real conditions; not built.

## How the tests run

`npx vitest run` runs every test file in `tests/`. Database tests run the real migration files on an embedded Postgres (PGlite) in memory. Screen tests open the screens in jsdom: no real browser, no stylesheet, no printer, no device. So they check behaviour and rules, not looks or hardware.

No test is marked as a known fault (`it.fails`). The faults the security tests once recorded (the demonstration key trusted when the settings file was missing, keys taken from the browser's storage, licence values that did not follow the signed code) are fixed, and their tests now pass as ordinary tests.

## 1. Built and covered by automatic tests

| Area | What the tests check | Test files |
|---|---|---|
| Access and rights | Shops closed to each other, the three roles, rights switched by the owner, refusals; every API function checks the caller first; a caissier never receives cost, margin, profit or salary figures | `access`, `security_api` |
| Till and selling | Price levels, totals, stock taken, ticket numbers, credit limits, tickets on hold, card slip reference, till days with blind count and Z number, ids made on the device (a retried sale is saved once), the ticket with cash received and change, purchase cost only for those who may see costs, the till screen and its phone layout (total and "Encaisser" kept at the bottom) | `sales`, `till_db`, `cash_stock`, `ids`, `till_ui`, `till_fix_ui`, `till_ticket` |
| Manager approval | An approval tied to one act, its ticket or till and its amount; refused for another act, a larger amount, a second use or after it expires; the window says what is approved | `secfix_db`, `secfix_ui`, `security_pin` |
| Credit book | Payments go to the oldest ticket first, cheques, corrections | `credit`, `money_fix_ui` |
| Stock and products | Barcodes and check digits, the shop's own codes, label bars, losses, transfers, counts kept as drafts, one open count over the same products, the selling place low while the depot holds stock, import (a pack's barcode refused), the stock screens, on a phone | `stock_db`, `stock_ui`, `stock_fix`, `stock_fix_ui`, `barcode` |
| Purchases | Suppliers, deliveries with document and due date, what the shop owes | `buy`, `buy_ui`, `buy_fix_ui` |
| Charges | Expenses, bills, the charges screens | `money`, `charges_ui`, `money_fix_ui` |
| Staff | Advances, bonuses, deductions, absences, what is left to pay | `staff`, `staff_ui`, `money_fix_ui` |
| Reports | Figures of a period checked to the dirham against a day made by hand, the report as text and spreadsheet, the send links, amounts written out in French; margin, cost, result and stock value only with `reports.profit`; salaries only for the owner or `staff.manage` | `reports`, `reports_text`, `reports_ui`, `invoice_words`, `security_api` |
| Licences and parts | Only the seller's key makes a code, any change breaks it, device, older and expired codes refused, parts on and off, the stop list, the clock; trusted keys from the page, then pinned, then the settings file, never the demonstration key by default nor from the browser's storage; licence values follow the signed code at every start and after a restore, back to the trial (at most 90 days) with no good code; the owner's PIN reset refused with a code the shop already had | `licence`, `parts`, `shared_tools`, `licence_ui_demo`, `security_licence`, `licence_values` |
| PINs | The slow hash with its version marker, older hashes upgraded, the lock-out, who may set or clear whose PIN | `security_pin`, `secfix_db` |
| Backups | The sealed box, the label bound to the sealed data, rounds outside 1,000 to 5,000,000 refused, passphrases of at least 8 characters, the backup file format | `security_backup`, `shared_tools` |
| Injection | No HTML, script or SQL built from text; CSV cells that start with `=`, `+`, `-` or `@` kept as text; WhatsApp and e-mail links; the service worker | `security_injection` |
| The program on the shop's computer | First start, people and PINs, lock-out, licence applied, clock set back, stop list, backups and restore, safety copies, schema upgrades applied once and rolled back on failure, refusal of newer data, the files the service worker keeps, welcome and settings screens | `local_driver`, `local_engine`, `local_sw`, `local_ui`, `local_welcome_ui` |
| Devices (the bytes only) | ESC/POS bytes sent to a printer, the drawer pulse, choices kept per computer, clear errors when a device is missing, the scanner reader on a busy computer | `devices`, `devices_scanner` |
| Back office | Accounts and roles, contracts and renewals, payments, codes the shop program accepts, stop list, backups, consent, journal, export, its screens, its texts in three languages; a client's backup opened or handed back only with recorded agreement and a journal line; signing and the sealed key for the owner only; passphrases at 310,000 rounds and older ones upgraded; the key history behind the line for index.html | `bo_platform`, `bo_licence`, `bo_ui`, `bo_contract`, `security_backoffice` |
| Whole program | Every text in French, Arabic and English, count forms in the texts; every screen call names a real function with real parameters; every screen opened as each role in each language; tabs and screens on a phone; error texts; the demonstration shop's books agree, today's tickets included | `app_contract`, `ui_screens`, `shop_ui`, `kit_tabs`, `error_text`, `words_forms`, `money_texts`, `demo_seed`, `words_demo_today` |

## 2. Built, but not proven on real hardware or in real conditions

- **Receipt printers.** ESC/POS over WebUSB or Web Serial, 80 and 58 mm paper. The bytes are tested; no real printer has printed a ticket from this code.
- **Cash drawers.** Opened by a pulse through the printer. Not tried on a real drawer.
- **Barcode scanners.** Read as fast keyboard input. Tested with simulated keys, not with a real scanner.
- **Card terminals.** Only the slip reference is recorded by hand. Nothing talks to the terminal.
- **Printed layouts.** Tickets, reports and invoices have not been checked on paper, nor in Arabic on a thermal printer.
- **A real shop's browser storage over months.** The shop's database lives in IndexedDB. Its size over a year of sales, its speed, and whether a browser clears it, are not known. The program asks the browser to keep its storage; browsers can still clear it.
- **Creating a shop and restoring a backup in a real browser.** Both flows are tested in code and in jsdom, not yet in Chrome or Edge on a shop's computer.
- **The offline start after a cold boot.** The service worker's file list is tested; starting the program with no internet after the computer was switched off has not been tried on a real computer.
- **Automatic backups into a folder.** Built; the browser may ask again for permission after a restart. Not tried over weeks.
- **Updates in the field.** The new-version bar and schema upgrades are tested in code; not yet seen across real shops.
- **The back office in a real browser.** It has only been exercised by screen tests (jsdom). The IP rule in [hosting.md](hosting.md) is set up at the web server, not in the code.
- **The `cloud` mode** against a real Supabase project. The code path (`src/lib/cloud.ts`) exists and has never run against one.
- **Browser limits.** WebUSB, Web Serial and the folder picker exist only in Chrome and Edge (and browsers built on them). In Firefox and Safari: printing goes through the system's print dialog, there is no direct printing and no drawer, and no automatic backup into a folder. Installing as an app works in Chrome and Edge; other browsers differ.
- **Phones and tablets.** The screens adapt to small windows. Not proven in daily use on a phone.

## 3. Not built

- **Unattended sending** of reports by e-mail or WhatsApp. Today a person presses a button that prepares the message on their own device.
- **Automatic backup upload.** The shop program can `PUT` a sealed backup to a `backupUrl`, but nothing receives it. Backups reach the back office only when someone imports a file by hand.
- **A desktop installer** (Windows), and code signing.
- **Several computers sharing one shop's data.** Each computer in `local` mode has its own database; one browser tab at a time can open it. No sync between computers, and no sync between a local database and the cloud.
- **Camera scanning** of barcodes.
- **Official payslips, social declarations and accounting exports.** The staff part follows pay and advances only.
- **A direct link to a card terminal.**
- **A licence server**: online activation, renewal and "last seen alive" reports to the back office.
- **The back office on several computers.** Its data lives in one browser on the seller's own computer, by choice; team accounts work only on that computer.
