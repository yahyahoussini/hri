# HRI: the concept of the whole system

12 December 2026 · second version, written after your three messages of last night. It replaces the first plan and adds to [the first concept](concept.md). Where the two differ, this one wins. Prices are no longer in it: you set the price for each client.

## In one paragraph

HRI is the program a Moroccan hri runs on. It is installed on the shop's own computer and works with no internet, like the old Windows programs the shops know. Unlike them, it cannot lose its data, it tells the owner every evening where the shop stands, and it is yours to sell the way you want: for life or by subscription, part by part, each client at the price you agree with them. You run all your clients from a separate back office.

Two readings were taken from your messages. "The QR code that is on all products" is read as the barcode printed on retail products (EAN-13), which a scanner or a phone camera reads. "ATM" is read as the card payment terminal at the till (TPE). Say so if either is wrong.

---

## 1. The shop we are building for

A hri is not a supermarket and not a corner shop. It is a small wholesaler that also sells retail, and every choice below comes from how it really works.

**The people.** The patron buys, deals with suppliers and the bank, and decides who gets credit. He is at the counter in the morning and often away after that. A gérant, usually family, runs the shop when he is out. One or two caissiers take the money. Helpers load and deliver, are paid by the week or the month, and often take advances.

**The goods.** One to five thousand products. The same product is sold by the unit, by the pack, by the carton or by the sack, and loose goods by weight. There are three prices: détail, demi-gros and gros. Prices move whenever a supplier's price moves.

**The money.** Margins are thin, so the shop lives on volume. Money comes in as cash, card, cheque and transfer. A large part of sales is credit to épiceries, snacks and cafés, who pay by the week. The shop itself buys on credit from suppliers, with cheques and effets that fall due later. Cash leaves the drawer during the day to pay a truck, a bill, an advance.

**The day.** A rush in the morning, a truck to receive at noon, customers who come to pay their week, a cheque to take to the bank, and a count of the drawer at night. Before Ramadan and at the start of the month the volume doubles.

**The room.** An old Windows computer, a thermal printer, a scanner, a weak connection, and power cuts.

### What goes wrong in a hri

These are the losses the program must stop. Each one maps to a part of HRI.

| What goes wrong | What it costs | What HRI does |
|---|---|---|
| Credit is in a paper carnet | Forgotten debts, arguments, no limit | Credit book with limits, statement, oldest debt paid first |
| A cheque is forgotten in a drawer | Late deposit, bounced cheque never followed | Every cheque has a date and a state, and shows on the day it must move |
| Purchases are typed late or never | Stock and profit are wrong, so nobody trusts the program | Receiving goods is as fast as selling |
| A supplier invoice falls due unseen | Bounced cheque, angry supplier | Invoices due, by date, on the home screen |
| A ticket is cancelled after the cash is taken | Theft nobody sees | Roles, manager code, journal, and the evening report lists every cancel and discount |
| The owner is away | He learns the day's figures the next morning, or never | The day report reaches his phone after closing |
| The computer dies | Years of credit history gone | A backup every day, and a copy outside the shop if the client wants one |
| Advances to workers are kept in the head | Disputes at the end of the month | Each worker's pay, advances and what is left |

---

## 2. What the old programs do well, and where they hurt

The programs sold to hri shops today are Windows programs with a one-time price. They won for good reasons, and we keep every one of them.

| They do this well | HRI keeps it |
|---|---|
| Work with no internet | The database is on the shop's computer |
| Fast with a keyboard and a scanner | Every frequent step has a key |
| Paid once | A licence for life exists |
| Arabic on screen | Arabic, French and English, switch at any time |
| Print on any ticket printer | The same printers work |
| A technician installs it and trains the shop | Installs in half an hour, with a setup guide |

| Where they hurt | What HRI does instead |
|---|---|
| A menu of 27 tiles with the same weight | Six groups, and a home screen that says what to do today |
| Data on one disk, backup by hand on a USB key | Automatic backup, and a copy outside the shop on request |
| Licence tied to one machine, technician needed to move it | You move a licence from your back office in one click |
| Cracked copies everywhere | Signed licence codes, and a service that copies do not get |
| One shared password | Owner, gérant and caissier, each with a short code |
| Reports are lists to print | The report arrives alone, on the phone, and is kept |
| The owner must be in the shop to know anything | The evening report, and later the shop on his phone |
| No updates | The program updates itself |
| Purchases are slow to enter | Scan, quantity, cost, done; the last prices are remembered |
| Nothing warns | Alerts for cheques, invoices, bills, salaries, limits and empty shelves |

---

## 3. Why a pure web SaaS fails in a hri

A program that lives only in the browser and only in the cloud loses a hri on day one: the internet drops during the rush, a monthly fee feels like rent, an old computer is slow in a browser, and many owners do not want their figures outside the shop.

So HRI is **local first**. The shop's computer holds everything and decides everything. The internet is a helper that is used when it is there: to copy the data outside the shop, to send the reports, to check the licence and to fetch updates. This is the model you named with SolidWorks: you install it, it runs on your machine, and a licence says what you may use and until when.

It also gives you a sentence to sell with: *your figures stay in your shop, and a copy leaves only if you ask for it.*

---

## 4. The product in one picture

| Piece | Who uses it | Where it runs |
|---|---|---|
| **HRI Caisse** | The shop: caissier, gérant, patron | Installed on the shop's computer. First as an installable app that opens from the desktop and works offline, then as a Windows installer |
| **The evening report** | The patron, on his phone | An e-mail or a WhatsApp message with the day, week, month and year reports |
| **HRI Back office** | You and the people you name | A separate application with its own sign-in. The shops never see it |
| **The HRI server** | Nobody directly | A small service in the middle: it keeps the licences, receives the backups, sends the reports and feeds your back office |

A shop with a licence for life and no options never needs the server after the first activation. Everything else is service you can sell on top.

---

## 5. Six promises

Everything we build must serve one of these. A feature that serves none of them waits.

**1. Faster than the notebook.** A sale in three seconds: scan or tap, pay, next. Receiving a truck is as fast as selling. Nothing waits for a network, because the data is on the machine.

**2. The figures stay true.** Stock, customer debt, supplier debt and drawer cash are ledgers: no balance changes without a line saying who, when and why. If the figures stay true, the shop keeps using the program. This is the promise the old programs break first.

**3. The patron knows without being there.** The home screen says what must be done today. The evening report says what happened. The journal says who did it.

**4. Nothing can be lost.** A backup every day on the computer, a backup on a USB key in one press, and an encrypted copy outside the shop for clients who take that option. A new computer is back at work in ten minutes.

**5. Installed in half an hour, learned in an hour.** A setup guide asks six questions. Products come in by scanning their barcode, from a shared list of common Moroccan products, or from an Excel file. The till has big buttons and Arabic first.

**6. Bought the way the client wants.** For life, by the month or by the year. Only the parts he needs. At the price you agreed with him.

---

## 6. How it looks

The look stays the one you chose: deep blue on white, a dotted ground, rounded cards, large type, right-to-left in Arabic.

### One home per role

| Who opens it | What they see first |
|---|---|
| Caissier | The till, and nothing else to learn |
| Gérant | **Aujourd'hui**: the things to do today, then the day's figures |
| Patron | The same, plus the result of the month and what is owed both ways |

### À faire aujourd'hui

The first card on the home screen is a short list built by the program. Each line opens the right screen.

- 2 cheques to deposit today
- A supplier invoice of 12 400 DH falls due on Thursday
- The electricity bill is due in 3 days
- Salaries of November: 3 workers not paid yet
- Café Atlas is over its credit limit
- 4 products are out of stock
- Last backup: 6 days ago

### Six groups instead of 27 tiles

| Group | Screens | What the old system called them |
|---|---|---|
| **Vendre** | Caisse · Tickets · Clients & crédit | Invoice list, customer, customer state, debt payment, customers in debt, customer details |
| **Acheter** | Achats & fournisseurs | Supplier, purchase, supplier state, supplier debt payment, invoices due |
| **Stock** | Stock & produits | Family, product, stock, warehouses, stock state, stock tracking, transfers |
| **Argent** | Journées & chèques · Charges | Expenses, cheques, supplier cheques |
| **Équipe** | Personnel & salaires · Accès | User list |
| **Pilotage** | Tableau de bord · Rapports | Profits, profits by customer |

A part the client did not buy does not appear at all. A shop that took only the till sees a program with three screens.

### The till

The scan field always has the cursor. The ticket is on one side, the products by family on the other, the total and the pay button are the biggest things on screen. Keys for the fast cashiers: search, quantity, hold the ticket, pay, exact cash. A discount above the cashier's limit asks for the manager's code on the spot.

### The evening report, as the patron reads it

> **Hri Al Baraka · Friday 12 December**
> Sales 18 450 DH in 212 tickets · profit 1 320 DH
> Cash 11 200 · card 1 850 · cheques 2 400 · credit 3 000
> Credit collected 4 100 DH · customers owe 86 300 DH
> Purchases 9 800 DH · charges 350 DH
> Drawer: 20 DH short · 3 tickets cancelled · 5 discounts
> Tomorrow: 1 cheque to deposit, 1 supplier invoice due

---

## 7. The parts, and what each client can have

Each part is a switch per client in your back office. The till is always there.

| Part | What it gives the shop |
|---|---|
| **Caisse** (always) | Till, tickets, returns, till days with count and Z, products and prices, owner and cashier codes, journal |
| **Crédit** | Credit book, limits, statements, payments, customer cheques with their dates |
| **Stock** | Quantities per stock room, movements, transfers, inventory count, alerts, value at cost |
| **Achats** | Suppliers, goods received, supplier invoices with due dates, supplier payments, cheques and effets given |
| **Charges** | Expenses by kind, the bills that come back (rent, electricity, water, internet, taxes), what is due |
| **Personnel** | Workers, monthly pay, advances, bonuses and deductions, what is left to pay |
| **Rapports** | Day, week, month and year reports, kept and sent |
| **Sauvegarde** | The encrypted copy outside the shop, restored on request |

Later parts, each a new switch: quotes, delivery notes and invoices with ICE and TVA; several tills and several shops; expiry dates; price labels; order suggestions.

---

## 8. The licence, like the big desktop programs

### Four kinds

| Kind | The client pays | The program works |
|---|---|---|
| **Trial** | Nothing | 14 days, every part on |
| **For life** | Once | For ever, on the version he bought. A yearly service (updates, the copy outside the shop, the evening report on the phone) can be sold on top |
| **Monthly** | Each month | While he pays, with everything in his parts included |
| **Yearly** | Each year | The same, paid once a year |

The price of each is not in the program. You type the price you agreed with that client in your back office, and the back office follows what he paid and what is due.

### The life of a licence

1. **Install.** The shop installs HRI and the trial starts.
2. **Create.** In the back office you create the licence for that client: kind, end date, number of tills, parts.
3. **Activate.** With internet, the shop types a short key and the program fetches its licence. Without internet, the shop reads you its device code and you send back the licence as a file or a long code by WhatsApp.
4. **Live.** When the internet is there, the program checks its licence, picks up what you changed (a part switched on, a renewal) and tells your back office it is alive.
5. **Renew.** You record the payment, the end date moves, the shop follows at its next check or with a new code.
6. **Move.** A new computer: you release the old device in the back office and the licence activates on the new one.
7. **End.** A subscription that is not renewed warns for some days, then works for a grace period, then becomes read only.

### When a licence ends, the shop is never locked out of its data

A program that takes a shop's credit book hostage destroys trust in one day, and word travels fast between shopkeepers. So an ended licence can still open, read, print and export everything. It cannot sell or record. The client pays, and everything is back at once.

### How copying is held back

- A licence is signed. A code cannot be invented or changed, and the key that signs never leaves you.
- A licence names its device. The same key on a second computer shows in your back office.
- The clock is watched. Setting the date back does not extend a subscription.
- And the real lock is the service: updates, the copy outside the shop and the evening report only reach real clients.

No protection of an installed program is perfect, and we should not pretend otherwise. This level stops the casual copy, which is the one that costs you clients.

---

## 9. Where the data lives, and who may see it

| | Where | Who can read it |
|---|---|---|
| The shop's database | On the shop's computer | The shop's people, each by their role |
| Daily backup | On the shop's computer, and a USB key when they press the button | The shop |
| Copy outside the shop (option) | On the HRI server, encrypted | The shop, and you under the rule below |
| Licence and health | On the HRI server | You |

**What your back office always sees** for every client: licence, parts, device, program version, last time alive, last backup, and counters (tickets and sales per day). This is what the analytics are built from.

**What your back office sees only with the client's agreement:** his records themselves (customers, debts, sales). You asked to see all the data of your clients clearly, and the back office can open a client's latest copy and read it, without changing anything. I advise three rules, as your partner:

1. The contract the client signs says in plain words that you can read his data to help him, and his file in the back office records the date he agreed.
2. Every opening of a client's data is written in the back office journal with who and why.
3. Before you sell widely, ask a lawyer what Moroccan law 09-08 on personal data and the CNDP require of you, because these databases hold the names and debts of people.

A shop that trusts you with its figures stays for years. A shop that learns you looked without telling it leaves and tells the others.

---

## 10. Devices

| Device | How HRI talks to it |
|---|---|
| Barcode scanner (USB or Bluetooth) | It types the code like a keyboard. Nothing to install |
| Phone or tablet camera | Reads the barcode where the browser allows it |
| Receipt printer, 80 or 58 mm | Through the system's printer today. Direct printing (ESC/POS) so the ticket leaves in one press |
| Cash drawer | Opens through the receipt printer on a cash sale |
| Card terminal (TPE) | The cashier takes the card on the terminal and HRI records the payment with its slip number. A terminal driven by the till needs the bank's or the CMI's own kit, which they give to approved partners |
| Scale | Labels printed by the scale carry the weight in the barcode, and HRI reads them |
| Label printer | Price and barcode labels for products that have none |
| Second screen | Shows the total to the customer |

The Windows installer will need Windows 10 or later. Shops still on Windows 7 will need a newer machine, and a small one is enough.

---

## 11. Reports that arrive alone

| Report | When it is made | What is in it |
|---|---|---|
| Day | At the shop's closing time, or when the last till closes | Sales, how people paid, credit given and collected, purchases, charges, drawer gap, profit, cancels and discounts, what is due tomorrow |
| Week | Monday morning | The week against the one before, best sellers, biggest debtors, products to reorder |
| Month | The 1st | Sales, purchases, charges, salaries, result of the month, what customers owe and what is owed to suppliers |
| Year | 1 January | The twelve months side by side, kept for good |

Each report is frozen when it is made, kept in the program and can be printed or shared in one press. Sending it alone to the patron's e-mail or WhatsApp passes through the HRI server, so it needs the accounts listed in section 15.

---

## 12. Your back office

A separate application, with its own sign-in and its own journal.

**It opens on your own "to do today":** licences ending in the next 14 days, trials ending, clients silent for a week, backups that failed, payments late, clients on an old version.

| Section | What you do there |
|---|---|
| Clients | Every shop: who, where, licence, parts, device, version, last time alive |
| Client file | Contract (kind, price, period), parts, devices, payments, backups, notes, journal |
| Licences | Create, renew, change the parts, suspend, move to another computer, end |
| Money | The price agreed with each client, what he paid, what is due and when |
| Backups | Each client's copies with date and size. Open one to read it, give one back to the client |
| Analytics | Active shops, income per month and per year, sales passing through HRI, parts most used, clients going quiet |
| Access | Your own team: who may see what. For example a support person who sees health but not money |
| Journal | Every action in the back office, with who and when |
| Product list | The shared list of common products that every new shop starts from |

Later, if you sell through local installers: each reseller gets a sign-in that shows only his own clients.

---

## 13. Speed, no bugs, security

**Speed**

- The till reads the computer's own database. A scanned product shows at once, and a sale is saved in well under a second.
- Every frequent step has a key.
- Long lists load a page at a time, and reports are computed in the database.

**No bugs**

- Every money rule lives in one place, the database, and each one has a test.
- A sale sent twice is saved once.
- Each new part is opened and clicked by tests as each role, then looked at in a real browser, before it is published.
- An update never touches the data without a backup first.

**Security**

- Three access levels with a rights table. Sensitive steps ask for a manager's code, and five wrong codes lock it.
- The journal cannot be edited from the program.
- Licence codes are signed.
- Backups are encrypted before they leave the computer.
- On the server, each shop's data is closed to every other shop at the level of the database.
- The back office is a separate application, and the shops' program holds no way into it.

---

## 14. How we win shops

You asked me to think as a partner, so here is what I would do beyond the program.

1. **Start with three pilot shops** that you can visit. One week each. Watch the cashier, not the patron. What slows the cashier down is what we fix first.
2. **Move their data in for them.** The first objection is "my products and my credit book are in the old program". An import from Excel, and a first setup done by you, removes it.
3. **Sell the evening report.** It is the one thing no old program does, and the patron feels it on the first night.
4. **Sell the backup with a story.** Every shopkeeper knows someone who lost everything with a dead disk.
5. **Let the for-life client grow into service.** He buys once because that is what he knows, then takes the yearly service when he sees the report and the copy outside the shop work.
6. **Work with the technicians who already install the old programs.** They have the shops' trust. A reseller access in the back office, later, turns them from rivals into sellers.
7. **Support by WhatsApp**, with a button in the program that sends you the problem with the client's name and version.

## 15. What only you can open

These are accounts in your name, so they are yours to create. Everything is written so that each one plugs in with a setting, and the demo runs without them.

- **The server** (a Supabase project): licences, copies outside the shop, reports, back office.
- **E-mail sending** for the reports.
- **A WhatsApp Business provider**, if reports and reminders must arrive by WhatsApp without anyone pressing a button.
- **The signing key** of the licences: made once, kept by you, never in the repository. The demo uses a demo key that is marked as such.
- **A code-signing certificate** for the Windows installer, so Windows does not warn at install.
- **A card payment partner**, if the terminal must be driven by the till.

## 16. What I would leave out for now

Saying no keeps the program fast and the promise clear.

- Full accounting and tax returns. HRI gives the accountant clean exports instead.
- Payslips and CNSS declarations. The staff part follows pay and advances, nothing legal.
- An online shop.
- Loyalty points.

## 17. Where the build stands

State on 12 December 2026. The full lists are in [whats-built.md](whats-built.md).

| Part | State |
|---|---|
| Shop program: till, tickets, credit book, stock, purchases, charges, staff, reports, team and rights, parts that switch per client | Built, covered by automatic tests |
| Installed mode: database on the shop's computer, works offline, PIN sign-in (slow hash, owner PIN reset with a new code), upgrades with a safety copy, backups sealed with a passphrase (label bound to the sealed data) | Built and tested in code. Create-shop, restore and the offline start after a cold boot not yet tried in a real browser |
| Licence codes (trial, lifetime, monthly, yearly), computer's code, grace, clock guard, signed list of stopped licences; trusted keys built into the page or pinned in the shop's database; licence values that follow the signed code | Built and tested |
| Rights on figures: margin, cost and stock value with `reports.profit`, salaries with the owner role or `staff.manage`, costs at the till only for those who may see them; manager approvals tied to one act | Built and tested |
| Back office: clients, contracts, codes, stopped list, money, backups read-only (with the client's agreement), analytics, access, journal, sealed export, key history and the line for index.html; only the owner signs | Built and tested by screen tests, not yet in a real browser. Runs in one browser on the seller's own computer; a web-server rule keeps it to the seller's own IP address |
| Receipt printer, cash drawer, scanner, card slip reference | Built. Not yet tried on real devices |
| Cloud mode on Supabase | Code exists. Never run against a real project |
| Reports sent by themselves, backups arriving at the seller by themselves, several computers on one database, licence server | Not built. They need a server |
| Windows installer, camera scanner | Built 23 December 2026, not tried on a shop's machine |
| Direct card-terminal link, payslips and accounting exports | Not built |

How to host the two programs is in [hosting.md](hosting.md); what protects what is in [security.md](security.md).
