# What is built

State on 12 December 2026, read from the code and the test run. Three lists: built and covered by automatic tests; built but not proven in real conditions; not built.

## How the tests run

`npx vitest run` runs 38 test files with **360 tests**; all 360 pass. Database tests run the real migration files on an embedded Postgres (PGlite) in memory. Screen tests open the screens in jsdom: no real browser, no stylesheet, no printer, no device. So they check behaviour and rules, not looks or hardware.

## 1. Built and covered by automatic tests

| Area | What the tests check | Test files | Tests |
|---|---|---|---|
| Access and rights | Shops closed to each other, the three roles, rights switched by the owner, refusals | `access` | 39 |
| Till and selling | Price levels, totals, stock taken, ticket numbers, credit limits, manager approval, tickets on hold, card slip reference, till days with blind count and Z number, ids made on the device (a retried sale is saved once), the till screen | `sales`, `till_db`, `cash_stock`, `ids`, `till_ui` | 52 |
| Credit book | Payments go to the oldest ticket first, cheques, corrections | `credit` | 9 |
| Stock and products | Barcodes and check digits, the shop's own codes, label bars, losses, counts kept as drafts, the stock screens | `stock_db`, `stock_ui`, `barcode` | 23 |
| Purchases | Suppliers, deliveries with document and due date, what the shop owes | `buy`, `buy_ui` | 12 |
| Charges | Expenses, bills, the charges screens | `money`, `charges_ui` | 15 |
| Staff | Advances, bonuses, deductions, absences, what is left to pay | `staff`, `staff_ui` | 15 |
| Reports | Figures of a period checked to the dirham against a day made by hand, the report as text and spreadsheet, the send links, amounts written out in French | `reports`, `reports_text`, `reports_ui`, `invoice_words` | 34 |
| Licences and parts | Only the seller's key makes a code, any change breaks it, device, older and expired codes refused, parts on and off, the stop list, the backup file format, the scanner reader | `licence`, `parts`, `shared_tools`, `licence_ui_demo` | 34 |
| The program on the shop's computer | First start, people and PINs, lock-out, licence applied, clock set back, stop list, backups and restore, safety copies, schema upgrades applied once and rolled back on failure, refusal of newer data, the files the service worker keeps, welcome and settings screens | `local_driver`, `local_engine`, `local_sw`, `local_ui`, `local_welcome_ui` | 46 |
| Devices (the bytes only) | ESC/POS bytes sent to a printer, the drawer pulse, choices kept per computer, clear errors when a device is missing | `devices` | 12 |
| Back office | Accounts and roles, contracts and renewals, payments, codes the shop program accepts, stop list, backups, consent, journal, export, its screens, its texts in three languages | `bo_platform`, `bo_licence`, `bo_ui`, `bo_contract` | 48 |
| Whole program | Every text in French, Arabic and English; every screen call names a real function with real parameters; every screen opened as each role in each language; the demonstration shop's books agree | `app_contract`, `ui_screens`, `shop_ui`, `demo_seed` | 21 |

## 2. Built, but not proven on real hardware or in real conditions

- **Receipt printers.** ESC/POS over WebUSB or Web Serial, 80 and 58 mm paper. The bytes are tested; no real printer has printed a ticket from this code.
- **Cash drawers.** Opened by a pulse through the printer. Not tried on a real drawer.
- **Barcode scanners.** Read as fast keyboard input. Tested with simulated keys, not with a real scanner.
- **Card terminals.** Only the slip reference is recorded by hand. Nothing talks to the terminal.
- **Printed layouts.** Tickets, reports and invoices have not been checked on paper, nor in Arabic on a thermal printer.
- **Browser storage over months.** The shop's database lives in IndexedDB. Its size over a year of sales, its speed, and whether a browser clears it, are not known. The program asks the browser to keep its storage; browsers can still clear it.
- **Automatic backups into a folder.** Built; the browser may ask again for permission after a restart. Not tried over weeks.
- **Updates in the field.** The new-version bar and schema upgrades are tested in code; not yet seen across real shops.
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
- **A screen for the owner who forgot their PIN.** The local program can set a new owner PIN with a valid licence code, but no screen offers it.
- **The back office on several computers.** Its data lives in one browser; team accounts work only on that computer.
