# HRI: the whole system

12 December 2026 · the wider plan asked for after the first version. It adds to [the first concept](concept.md); where the two differ, this one wins.

## In one paragraph

HRI becomes the one system a Moroccan hri runs on: it sells at the till, buys from suppliers, keeps the stock, the credit book, the cheques, the bills and the salaries, and tells the owner every evening where the shop stands. It keeps working when the internet is down. You sell it to many shops with a licence code, for ever or by subscription, and you decide from your own back office which parts each shop gets.

Two things come before any feature: **it must be fast with no bugs, and it must be safe.** Section 9 says how.

Two readings were taken from your message. "The QR code that is on all products" is read as the barcode printed on retail products (EAN-13), which a scanner or a phone camera reads. "ATM" is read as the card payment terminal at the till (TPE). Say so if either is wrong.

## 1. What the old system has, and where it goes

The management menu of the old Windows system has 27 tiles of the same weight. Every one of them has a place in HRI, grouped by what the shopkeeper is doing.

| The shopkeeper is… | HRI screen | Old tiles it covers |
|---|---|---|
| Selling | **Caisse**, **Tickets** | Invoice list |
| Following customers | **Clients & crédit** | Customer, customer state, debt payment, customers in debt, customer sale details, customer details |
| Buying | **Achats & fournisseurs** | Supplier, purchase, supplier state, supplier debt payment, supplier sale details, invoices due |
| Keeping stock | **Stock** | Family, product, stock, warehouses, stock state, product stock tracking, transfer between warehouses, old stock state |
| Watching money | **Journées de caisse**, **Chèques**, **Charges** | Expenses, cheques, supplier cheques |
| Paying people | **Personnel & salaires** | (not in the old system) |
| Steering | **Tableau de bord**, **Rapports** | Profits, profits by customer |
| Setting up | **Équipe & accès**, **Réglages** | User list |

## 2. The parts (modules)

Each part can be switched on or off per client from your back office (section 8). "Built" means built and tested in this repository today.

### Sell

| Part | What it does | State |
|---|---|---|
| Till | Sale by touch, keyboard or scanner; packs and weight; three price levels; discounts; cash, card, cheque, transfer, credit; held tickets; ticket print; closing with a count and a Z report | Built, except held tickets |
| Tickets | Every ticket, reprint, cancel, take goods back | Built |
| Credit book | What each customer owes, limits, statement, payments oldest first, reminders | Built, except reminders |
| Quotes and delivery notes | Devis and bon de livraison for wholesale customers, turned into a sale in one step | Planned |
| Invoices | Facture with ICE and TVA for company customers, numbered without gaps | Planned |

### Buy

| Part | What it does | State |
|---|---|---|
| Suppliers | Supplier file, what the shop owes each one, statement | Built in part |
| Receptions | Goods received add stock and refresh the average cost | Built |
| Supplier invoices | The facture taken from the fournisseur: number, date, due date, paid or not; list of invoices due | Being built |
| Supplier payments | Cash from the till, cheque or transfer, set against the oldest invoice first; supplier cheques with their due dates | Being built |
| Order suggestions | What to reorder, from sales speed and the minimum stock | Planned |

### Stock

| Part | What it does | State |
|---|---|---|
| Quantities | Stock per stock room, alerts, value at cost | Built |
| Movements | Every entry and exit, with who and why | Built |
| Transfers | Between the shop floor and depots | Built |
| Inventory count | Count a shelf or a whole room, see the gaps, apply them | Rules built, screen planned |
| Product entry by barcode | Scan the barcode on the product: a known product opens, a new one starts a short form with the code filled in | Being built |
| Shared product list | A list of common Moroccan products (code, name in French and Arabic) that you keep in the back office, so a new shop does not type names | Planned |
| Expiry dates | Lots with a use-by date, alerts before they pass | Planned |
| Loss and breakage | Casse, périmé and theft written off with a reason | Built as a stock correction |
| Labels | Print a barcode and price label for products that have none | Planned |

### Money

| Part | What it does | State |
|---|---|---|
| Till days | Opening float, cash in and out, expected cash, count, gap, Z number | Built |
| Cheques | Received and given, due dates, deposited, cleared, bounced | Received built, given being built |
| Charges | Expenses by kind, and the bills that come back: electricity, water, rent, internet, taxes; what is due this month | Being built |
| Treasury view | Cash in the tills, cheques to come, what is owed to the shop and by the shop | Planned |

### People

| Part | What it does | State |
|---|---|---|
| Access | Owner, gérant, caissier; rights table; manager PIN at the till; journal | Built |
| Staff and salaries | Each worker, their monthly pay, advances taken, what is left to pay, pay day | Being built |
| PIN sign-in | Each cashier enters with a short PIN on the shared till | Planned with the offline part |

### Steer

| Part | What it does | State |
|---|---|---|
| Dashboard | Today and the week at a glance | Built |
| Reports | Day, week, month and year: sales, profit, purchases, charges, salaries, result, credit, stock | Being built |
| Sending | The day report after closing time, the week report, the month report and the year report, sent to the owner and kept in the system | Report archive being built; automatic sending needs the server (section 10) |

## 3. Made for a real hri

What changes compared with a generic point of sale:

- **Three ways to work the till.** Touch for a cashier standing up, scanner for packaged goods, keyboard for the fast ones. No step needs the mouse.
- **Wholesale and retail in the same sale.** Détail, demi-gros and gros prices, by carton, sack or unit, by weight for loose goods.
- **Credit is the heart.** The credit book counts alone, knows each limit, and a payment always clears the oldest debt first.
- **Cheques have dates.** A cheque is followed until it clears; a bounced cheque puts the debt back.
- **The owner is often away.** The evening report comes to their phone, and nothing sensitive happens without a trace in the journal.
- **Arabic first on the counter**, French for the papers, English available.
- **Slow or no internet is normal.** See section 5.

## 4. Two licences

| | Licence for ever | Subscription |
|---|---|---|
| Payment | Once | Each month or year |
| Where the data lives | On the shop's own computer | On the shop's computer and in the cloud |
| Internet | Needed once to activate, then never | Needed from time to time; the shop keeps selling without it |
| Backup outside the shop | An option the client can ask for | Included |
| Several tills, owner's phone | One main till | Yes |
| Stops working when | Never (updates and backup can be a yearly option) | The subscription ends, after a grace period |

**The licence code.** You create it in the back office for one client. It carries the client, the kind of licence, the end date if any, the number of tills and the parts that client paid for. It is signed, so a code cannot be invented or changed. The shop types it once. With internet the system checks now and then that the licence is still good and picks up changes you made (a part switched on, a renewal); without internet a for-ever licence keeps working and a subscription keeps working for a set number of days.

## 5. Working without internet

The till keeps the whole shop's database on its own computer. Selling, credit, stock, reports and printing all work with no connection, at full speed, because nothing waits for a network.

When the connection is there, the system does four things in the background: it sends a backup if the client has that option, sends the reports that are waiting, checks the licence, and picks up updates.

A backup can also be saved to a USB key at any time, and restored on a new computer.

## 6. Devices

| Device | How HRI talks to it | State |
|---|---|---|
| Barcode scanner (USB or Bluetooth) | It types the code like a keyboard; nothing to install | Works at the till today |
| Phone camera as a scanner | The camera reads the barcode | Planned |
| Receipt printer, 80 or 58 mm | The system's print window today; direct printing (ESC/POS) so a ticket leaves in one press | Print window built, direct printing planned |
| Cash drawer | Opens through the receipt printer when a cash sale is done | Planned with direct printing |
| Card terminal (TPE) | The cashier takes the card on the terminal and HRI records the payment and its slip number. A terminal driven by the till needs the bank's or CMI's own programme, which they give to approved partners | Recording built; direct link depends on the bank |
| Scale | Labels printed by the scale carry the weight in the barcode; HRI reads them | Planned |
| Label printer | Price and barcode labels | Planned |
| Customer display | A second screen showing the total | Planned |

## 7. Reports that arrive alone

| Report | When | What is in it |
|---|---|---|
| Day | After the shop's closing time, or when the last till closes | Sales, how people paid, credit given and collected, expenses, cash gap, profit, alerts |
| Week | Monday morning | The week against the one before, best sellers, debtors, stock to reorder |
| Month | The 1st | Sales, purchases, charges, salaries, result of the month, supplier and customer debts |
| Year | 1 January | The twelve months side by side, kept for good |

Each report is kept in the system and can be printed or shared. Sending goes by e-mail first; WhatsApp needs a WhatsApp Business provider, which is an account to open.

## 8. Your back office

A separate application, only for you and the people you name. The shops never see it.

| Section | What you do there |
|---|---|
| Clients | Every shop: who, where, which licence, which parts, last time seen, version |
| Licences | Create a code, renew, suspend, move to another computer, end |
| Parts per client | Switch each part on or off for one client; the shop follows at its next check |
| Backups | Each client's backups with date and size; open one to read it, give one back to the client |
| Client data | Read a client's figures and records from their latest backup or their cloud space, without changing anything |
| Analytics | Active shops, sales volume passing through HRI, parts most used, clients going quiet, renewals coming |
| Access | Your own team: who may see what in the back office; every action written to a journal |
| Money | What each client paid and owes you, renewals due |
| Support | Notes per client, a message shown in the shop's system |
| Shared product list | The common product list every new shop starts from |

## 9. Speed, no bugs, security

**Speed**

- The till reads from the computer's own database: a product appears as the code is scanned, a sale is saved in well under a second.
- Every frequent step has a key: search, quantity, pay, cash exact, print.
- Lists load a page at a time; reports are computed in the database.

**No bugs**

- Every money rule lives in one place, the database, and is tested: today 97 automatic checks, and more with each part.
- Stock, customer debt, supplier debt and till cash are ledgers: a balance never changes without a line that says why.
- A sale sent twice is saved once.
- Each new part is opened and clicked by tests as each role before it is published, then looked at in a real browser.

**Security**

- Three access levels with a rights table; sensitive steps need a manager's PIN; five wrong PINs lock it.
- Each shop's data is closed to every other shop, at the level of the database.
- The journal keeps who did what and cannot be edited from the app.
- Licence codes are signed; the key that signs them never leaves your back office.
- Backups travel and rest encrypted.
- The back office is a separate application with its own sign-in and its own journal.

## 10. What only you can open

These are accounts in your name, so they are yours to create. The code is written so that each one plugs in with a setting, and the demo runs without them.

- **The server** (a Supabase project): holds the back office, the licences, the cloud copies and the backups.
- **E-mail sending** for the reports.
- **A WhatsApp Business provider**, if reports and reminders should go by WhatsApp.
- **The signing key** of the licences: made once, kept by you.
- **A card payment partner**, if the terminal must be driven by the till.

## 11. Order of work

| Step | What | State |
|---|---|---|
| 1 | Till, tickets, credit book, stock, till days, team, dashboard | Built, online as a demo |
| 2 | Parts that can be switched per client | Being built |
| 3 | Purchases, supplier invoices and payments, supplier cheques | Being built |
| 4 | Charges and bills, staff and salaries | Being built |
| 5 | Reports for day, week, month and year, with their archive | Being built |
| 6 | Product entry by barcode | Being built |
| 7 | Offline computer mode with PIN sign-in and backups | Next |
| 8 | Licence codes | Next |
| 9 | Direct printing, cash drawer, camera scanner | Next |
| 10 | The back office | After the shop system, as you asked |
| 11 | Server pieces: cloud copies, automatic sending, licence checks | When the server exists |
| Later | Inventory count screen, quotes and invoices with TVA, expiry dates, labels, order suggestions, shared product list |
