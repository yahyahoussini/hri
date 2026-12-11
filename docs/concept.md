# HRI (الهري): product concept

11 December 2026 · concept for approval, nothing of the product is built yet

## In short

HRI is a point of sale, stock and customer credit app for Moroccan shops. It is Arabic first, with French and English. It keeps everything the Windows app in the screenshots does and adds what that app cannot do: it runs in the cloud and keeps selling without internet, the owner follows the shop from a phone, and customer credit is reminded by WhatsApp.

- Screens to click through: [HRI app screens](https://claude.ai/artifact/UK5m7YUawsjuGb9XdGoajg)
- Repository: [yahyahoussini/hri](https://github.com/yahyahoussini/hri)

Assumptions made here, each one easy to change:

- The name is HRI, written الهري in Arabic (the storehouse).
- The first customers are attar and grocery shops and the wholesalers who supply them, like the shop in the BAITY screenshots.
- Every figure on the screens is sample data.

## 1. Vision

The shop's notebook, till and storeroom in one app that speaks the shopkeeper's language.

HRI makes three promises:

1. **Sell fast, even without internet.** A sale is three taps on a touch screen, and the till never waits for the network.
2. **Never lose a dirham of credit.** The credit book (الكريدي) counts by itself, knows each customer's limit and reminds politely on WhatsApp.
3. **Know your stock and your profit every evening.** Closing the day takes one minute and the report arrives on the owner's phone.

Why this market: the press counts close to 250,000 hanouts in Morocco, and a 2026 retail study relayed by Consonews expects traditional trade to still hold 55 to 60 % of food sales in 2030. Cash stays dominant (449.8 billion DH in circulation at end June 2025), and the neighbourhood grocer's credit is a real social safety net. Software that treats credit, cheques and Darija as first-class has room.

## 2. Who it is for

| Segment | What they need most |
|---|---|
| Hanout, épicerie, attar | Fast sale, credit book, selling by weight, low price |
| Wholesaler and semi-wholesaler | Price lists (détail, gros), cheques and effets, supplier debts, several warehouses |
| Hardware and droguerie | Thousands of references, barcode, invoices with ICE for companies |
| Parapharmacy and cosmetics | Barcode, expiry dates, loyalty |

Pharmacies proper are left out at first: they are regulated and already use dedicated software. This is a judgment, not a checked fact.

**Personas**

- **Si Ahmed, the owner (مول المحل).** Has two shops, is not always behind the counter. Wants today's sales, the credit total and alerts on his phone.
- **Khadija, the cashier.** Sells all day on a touch till. Needs big buttons, Arabic labels and no blocking when the internet drops.
- **Youssef, the stock keeper.** Receives goods, moves them between the storeroom and the shop, counts stock.
- **The accountant (fiduciaire).** Works in French. Wants clean exports of sales, purchases and VAT.

**Pains with the current tool, as the screenshots show them**

- It runs on one Windows till. The owner sees nothing when he is away.
- Screens are dense, with many buttons of the same weight and mixed Arabic and French.
- Reports are print-outs with a pie chart. Nothing warns about late credit, low stock or a cheque due tomorrow.
- Credit exists as a payment type, but there is no limit, no aging and no reminder.

## 3. Modules: everything kept, plus what is new

| Module | Kept from the old app | Added in HRI |
|---|---|---|
| Till (الكاسة) | Tickets, families and product tiles, +1 and −1, quantity, change price, change warehouse, change price list, discount, free quantity, return, hold and held list, cancel, payment by cash, credit or cheque, ticket note | Works offline, barcode by scanner or phone camera, weight items in kg and g, card payment type, WhatsApp receipt, best sellers row, Arabic / French / English switch |
| Products | Families, products, prices | Price lists (détail, gros), barcodes, units, VAT rate per product, expiry dates, import from Excel |
| Stock | Warehouses, stock status, product stock tracking, transfers, old stock status | Low-stock alerts, suggested transfers, inventory count by phone, stock value |
| Customers and credit | Customers, customer status, debt payment, debtors, customer sales details, cheques | Credit limit, debt aging, oldest ticket paid first, WhatsApp reminders with consent, customer statement |
| Suppliers and purchases | Suppliers, purchases, supplier status, supplier debt payment, purchase details, supplier cheques | Due dates, purchase suggestions from low stock, cost price history |
| Money | Expenses, invoice list, invoices to pay, profits, profits by customer | Closing the day with a Z report, cheque and effet calendar, invoices with ICE and VAT, export for the accountant |
| Management | User list | Roles and permissions, several shops and tills, audit log, owner phone app, dashboard |

## 4. Built for Morocco

| Topic | What HRI does | What was checked |
|---|---|---|
| Credit book (الكريدي) | Credit is a payment type on the till. Each customer has a limit, an aging view and a statement. Payments settle the oldest ticket first. | Grocer credit is widespread; among households indebted to a grocer in HCP's Covid-era data, 20 % could not repay ([Médias24](https://medias24.com/2025/11/24/lepicier-du-quartier-un-amortisseur-social-1582811/)) |
| Cheques and effets (LCN) | A register of cheques and effets received and issued, with due date, bank and status (received, deposited, paid, unpaid), and a reminder 3 days before. | 30.1 million cheques in 2024, 972,000 payment incidents; law 71-24 softened cheque penalties in early 2026 ([Médias24](https://medias24.com/2025/08/06/explosion-du-cash-declin-du-cheque-le-grand-ecart-des-paiements-au-maroc/), [Le Matin](https://lematin.ma/nation/cheques-en-bois-la-loi-portant-assouplissements-entre-en-vigueur/327911)) |
| Invoices | Invoices carry the seller's ICE, IF, RC and professional tax number, the buyer's ICE for companies, an unbroken sequence number, and totals before tax, VAT by rate and with tax. Till receipts stay simple. | Mentions of article 145 of the tax code; 100 DH fine per missing ICE is cited ([Clicpaie](https://clicpaie.ma/blogs/modele-facture-maroc/), [La Vie éco](https://lavieeco.com/economie/factures-ice-mentions-obligatoires-et-sanctions)) |
| VAT (TVA) | A VAT rate on each product, and a mode without VAT for shops that do not charge it. | Since 1 January 2026 there are two rates, 20 % and 10 %, plus exemptions ([Upsilon Consulting](https://upsilon-consulting.com/reforme-tva-maroc-2024-2026/)). Another page still listed 7 %, so the accountant should confirm product rates |
| E-invoicing (DGI) | The invoice model is built so it can export the structured format later. Nothing is promised before the decree. | The tax director said in April 2026 that the platform is ready, starts with large companies, business to business first, with a free web tool for small firms. The decree with the calendar was not found published ([Médias24](https://medias24.com/2026/04/18/la-facturation-electronique-expliquee-par-younes-idrissi-kaitouni-directeur-des-impots-1661379/), [Le360](https://fr.le360.ma/economie/facturation-electronique-le-detail-du-calendrier-de-mise-en-place_2EQSNG2DTVB6PGBBHQ6OCFT6CY/)) |
| Cash rules | A warning when a sale to a company reaches 20,000 DH in cash, and when cash paid to one supplier passes 5,000 DH a day or 50,000 DH a month. | Limits of articles 11, 106 and 193 of the tax code ([Upsilon Consulting](https://www.upsilon-consulting.com/compensation-creances-paiement-especes-limites-fiscales-maroc/)) |
| Supplier payment terms | Supplier invoices show their due date, 60 days by default and 120 at most. | Law 69-21 applies to firms above 2 million DH of turnover since January 2025 ([Médias24](https://medias24.com/2024/12/27/loi-sur-les-delais-de-paiement-quelle-dates-retenir-pour-eviter-les-penalites/)) |
| Cards and terminals | Card is a payment type recorded on the ticket; the terminal stays separate at first. Integration with acquirers comes later. | Card acquiring opened to competition on 1 May 2025; the interchange cap drops to 0.50 % in October 2026, 0.15 % for proximity merchants ([Le360](https://fr.le360.ma/economie/comment-la-fin-du-monopole-du-cmi-propulse-le-paiement-electronique-au-maroc_KMCBQKJKOJCZJMATG5GT5WJQRI/), [Le360](https://fr.le360.ma/economie/paiements-electroniques-bank-al-maghrib-abaisse-les-frais-dinterchange-a-050-des-octobre-2026_Z26STUW3PBHCZKE6MSB7NRKCRE/)) |
| WhatsApp | First version: the receipt or reminder opens in WhatsApp ready to send, at no cost. Later: automatic reminders through the WhatsApp Business Platform, only to customers who agreed. | A third-party rate page lists about 2 US cents per utility message for Morocco ([Invent](https://www.useinvent.com/whatsapp-pricing/morocco)); treat it as indicative |
| Personal data | Customer phone numbers are stored with their consent for messages; the service is declared to the CNDP before launch. | Law 09-08 requires prior notification, consent for electronic marketing and control of transfers abroad ([CMS](https://cms.law/en/int/expert-guides/cms-expert-guide-to-data-protection-and-cyber-security-laws/morocco)) |
| Language and numbers | Arabic interface with the shopkeeper's words (كريدي، كاش، سدّ النهار), French and English one tap away, Western digits, amounts like 1 250,00 DH. | Product choice |
| Weight and bulk | Products sold by kg or gram, a quarter kilo per tap or the weight from a scale; sugar loaves, tea and spices as in the screenshots. | Product choice |
| Ramadan and souk day | The dashboard compares days of the week, so the souk day stands out, and opening hours and stock alerts can be shifted for Ramadan evenings. | Product choice |

## 5. Information architecture

Five areas sit in the top bar, in the same order in the three languages:

1. **الكاسة · Caisse.** Ticket, products, payment, held tickets, returns.
2. **لوحة القيادة · Tableau de bord.** Sales, margin, credit, cheques due, things to handle today.
3. **الكريدي · Crédit clients.** Debtors, aging, payments, reminders, statements.
4. **المخزون · Stock.** Status by warehouse, transfers, inventory count, purchases to prepare.
5. **الإدارة · Gestion.** Everything else, grouped by the old app's colors: products and sales, stock, customers, suppliers, management and money.

The owner's phone app has three tabs: today, credit and scanner.

## 6. Key flows

**Sale.** Tap products or scan a barcode. The ticket adds up. Choose cash, credit, cheque or card. Confirm. Print or send the receipt on WhatsApp. Works the same offline; the ticket syncs later.

**Credit sale.** Choose the customer, tap كريدي. HRI shows the new debt against the limit and warns if it is passed; the cashier needs the owner's permission to go over. The ticket joins the customer's ledger.

**Debt collection.** Open الكريدي. Late customers come first. Record a payment of any amount in cash, cheque or transfer; it settles the oldest tickets first and the customer gets a receipt. Send a WhatsApp reminder in one tap.

**Purchase.** Start from the low-stock list or from a supplier. Enter quantities and cost prices, or scan the delivery. Stock rises, the supplier's balance and due date update, and a cheque given to the supplier lands in the cheque calendar.

**Stock transfer.** Pick the source and destination. HRI suggests what is short in the shop and available in the storeroom. Confirm; both stocks change and a transfer slip is saved.

**Inventory count.** Start a count for one warehouse. Scan and type quantities on a phone, offline if needed, while sales continue. Review the differences, then validate; the adjustments are logged with who and when.

**Closing the day.** HRI shows the day's sales by payment type and what should be in the drawer. The cashier types the counted cash. The difference is recorded, the Z report is saved and sent to the owner, and the next day starts with a fresh drawer.

## 7. Data model overview

- **Account and places:** organization, shop, warehouse, till, user, role.
- **Catalogue:** family, product, unit, barcode, price list, price, VAT rate.
- **People:** customer (with limit and consent), supplier.
- **Sales:** ticket, ticket line, payment, return, cash session (opening, closing, Z report).
- **Credit and paper:** customer ledger entry, supplier ledger entry, cheque or effet (received or issued, due date, status).
- **Purchases:** purchase, purchase line, supplier payment, expense.
- **Stock:** stock movement (in, out, transfer, adjustment), inventory count, count line.
- **Documents:** invoice with its number sequence and VAT lines.
- **Trust:** audit log, sync operation.

Two rules shape it. Stock and debts are never edited directly: every change is a movement or a ledger entry, so balances can always be explained and offline tills merge cleanly. Each till numbers its own tickets, so two tills never produce the same number.

## 8. Design system and screens

The look is a deep souk green for the brand and for confirming, saffron for credit, ink for totals, red only for what is late, blue for cheques and terracotta for suppliers. The old app's color code is kept, so current users find their way. One type family, Alexandria, serves Arabic and Latin. Layouts are right to left first and mirror for French and English. Touch targets are at least 44 px, larger on the till.

The canvas holds seven screens:

1. **Point of sale.** Add products, change quantities, switch payment type, confirm, and switch the language live.
2. **Owner dashboard** (in French). Switch the period and hover the bars.
3. **Customer credit.** Record a payment and send a reminder.
4. **Stock and warehouses.** Status, transfer and inventory count tabs.
5. **Admin hub.** Every old menu entry in its color group, plus closing the day and roles.
6. **Owner phone app.** Today, credit and scanner tabs.
7. **Design system.** Colors, type, components and the receipt.

Your account also holds a design system named omramaroc. It belongs to another product, so HRI has its own look; say so if you would rather share one look across the suite.

## 9. Pricing (proposal, DH per month before VAT)

| Plan | Price | For | Includes |
|---|---|---|---|
| Hanout | 99 | One small shop | 1 till, owner phone app, sales, credit book, basic stock, WhatsApp receipts |
| Commerce | 199 | A shop with staff | 2 tills, roles, purchases and suppliers, cheques and effets, invoices with ICE and VAT, reports |
| Grossiste | 349 per shop | Wholesalers and several shops | Several warehouses and shops, price lists, accountant export, priority support |

Extras: 79 for each additional till; automatic WhatsApp reminders sold in packs once that feature exists. Two months free on a yearly plan and a 30-day free trial. Importing products, customers and debts from the old app is free.

The reference point is Inyad's retail offer, listed from 149 to 549 DH per till per month ([Inyad](https://inyad.com/fr/prix/pos-retail)). These prices are a proposal to test with real shops, not a checked market price.

## 10. Go-to-market in Morocco

1. **Start narrow.** One city, attars and grocers plus the wholesalers who supply them, until 20 shops use it daily.
2. **Move people off the old app.** Offer a free import of products, customers and open debts, and keep the color code and wording they know.
3. **Sell through people they trust.** Wholesalers who want their clients organised, till and printer resellers, and accountants.
4. **Onboard in Darija.** Short videos, WhatsApp support, a visit for the first shops.
5. **Let credit sell it.** The reminder a customer receives carries the shop's name and shows other shopkeepers what HRI does.
6. **Refer a friend.** One free month for each shop brought in.

Chari is the well-funded neighbour in this space: it supplies grocers and obtained a payment licence ([Le Matin](https://lematin.ma/economie/chari-leve-12-m-et-obtient-la-licence-de-paiement-de-bank-al-maghrib/307728/amp)). HRI is shop management, so Chari is a possible partner as much as a rival.

## 11. Recommended tech stack

- **App:** one installable web app (PWA) in React and TypeScript, for Windows touch tills, Android tablets and phones. Tailwind CSS with right-to-left support through logical properties.
- **Offline first:** a local database in the browser, with an outbox that syncs when the network returns.
- **Back end:** PostgreSQL with one schema for all shops and row-level security per organization, authentication and storage from Supabase, and server functions for sync, reports and messages.
- **Hardware:** barcode scanners that type like a keyboard, the phone camera, and 58 or 80 mm thermal printers through the browser, with a small print helper for older Windows tills.
- **Languages:** message files for Arabic, French and English from day one.
- **Later:** a wrapped phone app for Bluetooth printers, WhatsApp Business Platform, card terminal and e-invoicing connectors.

Hosting location is an open point because of law 09-08: choose it together with the CNDP declaration.

## 12. MVP scope and roadmap

**MVP: one shop can run its day on HRI.**

- Till with families, products, weight items, discount, hold, return, cash, credit, cheque and card.
- Offline sales with sync.
- Customers, credit limit, debt payment, WhatsApp receipt and reminder by share.
- Products, one warehouse, stock movements, low-stock alerts.
- Closing the day and a simple dashboard.
- Arabic, French and English.

**Phases, in order**

1. **Foundation.** Accounts, shops, roles, catalogue, the design system in code.
2. **MVP.** The list above, tested in 3 to 5 real shops.
3. **Back office.** Purchases and suppliers, cheque and effet calendar, invoices with ICE and VAT, accountant export, import from the old app.
4. **Scale.** Several warehouses and shops, transfers, phone inventory count, owner phone app, price lists.
5. **Connections.** Automatic WhatsApp reminders, card terminals, e-invoicing when the decree sets the rules, then the next app of the suite on the same accounts and billing.

## 13. What could not be verified, and risks

- The e-invoicing decree and its official calendar were not found; dates come from the press.
- Product-level VAT rates, the 0.25 % stamp duty on cash payments in 2026 and the auto-entrepreneur thresholds need the accountant's confirmation.
- Who makes the old app (OVIPOS, BAITY) and what it costs could not be found, and the Karny credit-book app was not checked.
- Whether a certified cash register will become mandatory was not researched.
- WhatsApp message prices come from a third-party page.
- Risks: shopkeepers used to paying once for software may resist a subscription; offline sync must be flawless; credit reminders must stay polite to protect the shop's relationships.

## Sources

- [Médias24, cash and cheques in Morocco, 6 August 2025](https://medias24.com/2025/08/06/explosion-du-cash-declin-du-cheque-le-grand-ecart-des-paiements-au-maroc/)
- [Médias24, the neighbourhood grocer, 24 November 2025](https://medias24.com/2025/11/24/lepicier-du-quartier-un-amortisseur-social-1582811/)
- [Consonews, retail modernisation and hanouts](https://consonews.ma/news/food-boissons/retail-au-maroc-la-modernisation-progresse-les-hanouts-resistent?amp=1)
- [Upsilon Consulting, VAT reform 2024 to 2026](https://upsilon-consulting.com/reforme-tva-maroc-2024-2026/)
- [Upsilon Consulting, cash payment limits](https://www.upsilon-consulting.com/compensation-creances-paiement-especes-limites-fiscales-maroc/)
- [Upsilon Consulting, professional income tax regimes](https://upsilon-consulting.com/ir-professionnel-maroc/)
- [Clicpaie, invoice model and mandatory mentions](https://clicpaie.ma/blogs/modele-facture-maroc/)
- [La Vie éco, ICE and invoice penalties](https://lavieeco.com/economie/factures-ice-mentions-obligatoires-et-sanctions)
- [Médias24, e-invoicing explained by the tax director, 18 April 2026](https://medias24.com/2026/04/18/la-facturation-electronique-expliquee-par-younes-idrissi-kaitouni-directeur-des-impots-1661379/)
- [Challenge, e-invoicing without cost for small firms](https://www.challenge.ma/facturation-electronique-une-transition-sans-cout-pour-les-tpme-319928/)
- [Le360, e-invoicing calendar](https://fr.le360.ma/economie/facturation-electronique-le-detail-du-calendrier-de-mise-en-place_2EQSNG2DTVB6PGBBHQ6OCFT6CY/)
- [Médias24, payment terms law dates](https://medias24.com/2024/12/27/loi-sur-les-delais-de-paiement-quelle-dates-retenir-pour-eviter-les-penalites/)
- [Le Matin, cheque law 71-24 in force](https://lematin.ma/nation/cheques-en-bois-la-loi-portant-assouplissements-entre-en-vigueur/327911)
- [Le360, end of the CMI monopoly](https://fr.le360.ma/economie/comment-la-fin-du-monopole-du-cmi-propulse-le-paiement-electronique-au-maroc_KMCBQKJKOJCZJMATG5GT5WJQRI/)
- [Boursenews, opening of the acquiring market](https://boursenews.ma/article/marches/conseil-concurrence-point-liberalisation-du-marche-de-l-aquisition)
- [Le360, interchange cap at 0.50 % from October 2026](https://fr.le360.ma/economie/paiements-electroniques-bank-al-maghrib-abaisse-les-frais-dinterchange-a-050-des-octobre-2026_Z26STUW3PBHCZKE6MSB7NRKCRE/)
- [Inyad, retail POS prices](https://inyad.com/fr/prix/pos-retail)
- [Le Matin, Chari funding and payment licence](https://lematin.ma/economie/chari-leve-12-m-et-obtient-la-licence-de-paiement-de-bank-al-maghrib/307728/amp)
- [Invent, WhatsApp pricing for Morocco](https://www.useinvent.com/whatsapp-pricing/morocco)
- [CMS, data protection law in Morocco](https://cms.law/en/int/expert-guides/cms-expert-guide-to-data-protection-and-cyber-security-laws/morocco)
