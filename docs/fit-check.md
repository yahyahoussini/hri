# Does HRI fit how a Moroccan hri really works?

State on 12 December 2026, `main` after the third building round. Read from the code, the tests and the browser checks. The whole test suite (768 tests in 95 files) passes.

This page answers one question: did we understand the hri and its people, their pain points and their hard days, and did we give them something they can really use? It goes area by area. Each line puts a real need next to what the program does, with one of five marks.

| Mark | Meaning |
|---|---|
| **Matched** | Built and covered by automatic tests. This does not mean proven in a shop. |
| **Partly** | Built in part. The line says what is missing. |
| **Missing** | Not built. |
| **Assumed** | Built on a belief about hri practice that no shop has confirmed. |
| **Shop trial** | Only a real shop, with its own computer and devices, can tell. |

## Summary

87 points: **69 Matched · 7 Partly · 5 Missing · 2 Assumed · 4 Shop trial.**

The first pass, written before the second round closed most gaps, had 66 points: 36 Matched, 16 Partly, 9 Missing, 2 Assumed, 3 Shop trial. This version keeps every one of those points, updated. Two were split in two (the owner's phone view and the evening report; the three languages and the words cashiers use), and 19 points the first pass did not cover were added (marked "new").

What matters most:

1. **The counter now copes with a messy day.** A product with no code or not in the system sells as a "Divers" line. `12*` then a scan adds twelve. Loose goods sell by amount ("10 DH de lentilles"). The open ticket is never lost: not by going to another screen, not by a reload, not by a power cut.
2. **The credit book is complete.** The customer who pays gets a numbered receipt. Statements print or go by WhatsApp. Reminders are one tap in the customer's language. A collecting list sorts debtors by age. Effets (LCN) live next to cheques.
3. **The supplier side matches the paper.** Discounts, free goods ("144 + 12 gratuit"), credit notes, deposits on crates and bottles, expiry dates, and selling prices that follow a new cost.
4. **The biggest gap is structural: one computer per shop.** There is no second till on another computer and no live view on the owner's phone. Reports and backups leave the shop only when a person presses a button. All of this needs a server.
5. **Nothing has been tried on real equipment.** No real receipt printer, cash drawer, scanner or card terminal has ever been used with this program. Printing Arabic on the shop's own printer is the first thing to try.
6. **One Moroccan rule is still open.** A shop that is not subject to TVA now has its switch (added 23 December 2026, Réglages › Magasin), but the rate list still offers 7 % and 14 %. The shop's accountant should say what each shop needs.

---

## 1. The counter on a busy day

| Need or pain point | What the product does | Mark |
|---|---|---|
| 1. Open the till in the morning with a float | Open the till day with a float; one open day per till (tested). | Matched |
| 2. Scan without first clicking into a field | The scanner is read anywhere on the till screen (tested). | Matched |
| 3. Sell a product with no barcode, or one not in the system, while the customer waits | "Divers" button: name, price, quantity, no stock movement. An unknown scanned code offers: sell as Divers now, create the product on the spot (for people who manage the catalogue), or cancel. Divers lines show on the closing window and the Z report so the owner tidies up later. The owner can switch the right off. | Matched |
| 4. (new) Never lose a ticket halfway: another screen, a reload, a power cut | The open ticket (lines, prices, level, customer, discount, note) is saved on the computer and comes back. A ticket left from an earlier day shows as a banner: take it back or throw it away. | Matched |
| 5. Price level per customer (détail, demi-gros, gros) | The level comes from the customer (tested). | Matched |
| 6. Gros price for a walk-in who buys cartons | The ticket's level in one tap (Détail, Demi-gros, Gros), a level per line, and a price by quantity that drops by itself from the quantities written on the product. Choosing the customer late keeps prices edited by hand. | Matched |
| 7. Bargaining: change a line's price, and who may | Price edit needs a right; a caissier needs a manager's PIN; a journal line is written (tested). | Matched |
| 8. Round the total down | Ticket discount in DH; above 5 % (by default) needs a manager. | Matched |
| 9. Cartons and units on one ticket | Packs have their own lines and prices; stock moves in base units (tested). | Matched |
| 10. Fast quantities on a long grocer's ticket (15 to 40 lines) | `12*` (or `12x`, `12×`) then scan or tap adds 12. Digits then Enter set the selected line's quantity. Arrow keys move, Delete removes. | Matched |
| 11. Loose goods by weight and by amount ("10 DH of lentils") | The weight window takes kilos or an amount and works out the weight. | Matched |
| 12. (new) Labels printed by the shop's own scale | EAN-13 codes starting with 2 are read as a weight for products sold by weight, otherwise as a price. One layout only, no shop setting for it. Never tried on a real scale's label. | Shop trial |
| 13. Part cash, rest on the customer's account | What is not paid goes to credit (tested). | Matched |
| 14. Several customers at the counter at once | Hold a ticket (F3), take it back (F7), up to 30 per till (tested). | Matched |
| 15. Sell when the stock says zero | Allowed by default (tested). | Matched |
| 16. Goods brought back | Return (F8) with a manager right; a Divers line can be returned too (tested). | Matched |
| 17. Ticket and invoice numbers without gaps | Per-till lock; invoices numbered per year (tested). | Matched |
| 18. Card payment with the slip number | The slip reference is recorded by hand (tested). Nothing talks to the terminal. | Matched |
| 19. Speed with a catalogue of 3,000 products | Tiles show 48 at a time with "more"; after a sale only the products involved are read again. Tested in code with 3,000 products. Speed on a shop's old computer is not measured. | Shop trial |
| 20. (new) One mis-click empties a big ticket | "Vider" asks once ("Vider les n lignes ?") from 3 lines on. | Matched |

## 2. The credit book ("carnet")

| Need or pain point | What the product does | Mark |
|---|---|---|
| 21. Who owes what, and since when | Balance, limit bar and oldest debt per customer. | Matched |
| 22. Partial payments go to the oldest debt first | Tested. | Matched |
| 23. Old notebook debts brought in on day one | Opening balance per customer (tested). | Matched |
| 24. See the customer's debt before selling | The picker and the ticket header show what is owed, the limit and an over-limit badge. | Matched |
| 25. Going over the limit needs the owner | Stopped unless a manager approves (tested). | Matched |
| 26. Take a debt payment while selling | Not on the till screen. The person goes to Clients and comes back; the open ticket is kept. Cheque, effet, transfer and card payments work with no till day open; cash needs the drawer. | Partly |
| 27. A paper for the customer who pays his debt | "Reçu de règlement" with its own number (RC-000123), balance before and after, the tickets it paid. Receipt printer, browser print or WhatsApp; can be printed again from the history. | Matched |
| 28. A statement of account to print or send | This month, last month, 3 months, everything or two dates; running balance; A4 print, WhatsApp short text, CSV. | Matched |
| 29. Reminders to debtors | One tap prepares a gentle or firm WhatsApp message in the customer's language; the person presses send. "Relancé le … par …" shows in the list. | Matched |
| 30. The collecting round at month end | "À encaisser" tab: debtors by age (0–30, 31–60, 61–90, over 90 days), city filter, cheques and effets due within 7 days, a printable A4 list with "Encaissé" and "Visa" columns. | Matched |
| 31. A new customer at the counter | A caissier may add one, with no credit until a manager sets a limit (tested). | Matched |

## 3. Suppliers, deliveries and deposits

| Need or pain point | What the product does | Mark |
|---|---|---|
| 32. Pay the supplier's driver in cash or cheque at delivery | Paid amount and way of paying on the delivery (tested). | Matched |
| 33. Supplier invoices with due dates on the home screen | Late and due invoices listed (tested). | Matched |
| 34. Returns to the supplier and credit notes | Returns (tested). Credit note (avoir) applied now or kept; the Pay screen uses it against an invoice. A kept credit note is not used by itself at the next delivery. | Matched |
| 35. Discounts and free goods on the invoice | Line discount in %, free quantity ("144 + 12 gratuit"), VAT rate per line, invoice discount in % or DH, prices with or without tax. The screen shows the real unit cost and says whether it matches the paper invoice's total. | Matched |
| 36. Deposits on crates, bottles, pallets and gas bottles, both ways | "Consignes" tab with suppliers and customers, quick "rendu / reçu" entries, a printable slip. Not linked to stock or the till: a gas bottle sold at the till does not add a deposit by itself. | Partly |
| 37. Cheques and effets given to suppliers, by due date | Followed until the bank pays them (tested). | Matched |
| 38. What the shop already owes a supplier on day one | Opening supplier debt (tested). | Matched |
| 39. Selling prices follow a new purchase cost | When a cost goes above a selling price or under the chosen margin, the line shows suggestions that keep the old margin. Nothing changes unless a box is ticked. | Matched |

## 4. Stock, weights and expiry

| Need or pain point | What the product does | Mark |
|---|---|---|
| 40. Cartons broken into units | Stock is kept in base units. | Matched |
| 41. Damaged, expired or stolen goods | Loss with a reason. | Matched |
| 42. Expiry dates and alerts | An optional date per received line, kept as a lot. Stock › "Péremptions" lists lots expiring within 7 to 90 days, expired ones in red, with "Écoulé" and "Jeté". Sales do not draw from lots, so someone marks a lot "Écoulé" by hand. | Partly |
| 43. Shop floor and depot | Two stock places and transfers (tested). | Matched |
| 44. Counting the stock | Counts kept as drafts; the count list shows the product's own code; a second count cannot start over an open one (tested). | Matched |
| 45. Labels for goods with no barcode | The shop's own codes and label sheets. | Matched |

## 5. Money: till days, cheques and effets, cash limits

| Need or pain point | What the product does | Mark |
|---|---|---|
| 46. The owner takes cash out of the drawer | Cash out with a reason, manager right. | Matched |
| 47. Closing the day, with the difference | Blind count for the caissier (the expected amount shows after). The Z report has two blocks: the day's activity by way of paying, and the drawer (cash only), so the expected cash can be checked by hand. There is no note-by-note counting help, and cheques and card slips are not checked against the Z. | Matched |
| 48. Post-dated customer cheques | Bank, number, due date; due ones on the to-do list. | Matched |
| 49. A bounced cheque goes back into the debt | Tested. | Matched |
| 50. Effets (LCN) from customers | A choice in the payment window; the same life as a cheque; shown in Journées › Chèques. | Matched |
| 51. (new) Take a cheque with no till day open | Cheque, effet, transfer and card payments need no open drawer. | Matched |
| 52. Cash limits of the tax rules | A warning at 20,000 DH or more in cash on one sale, and when cash to one supplier passes 5,000 DH in a day or 50,000 DH in a month. It never blocks. | Matched |

## 6. Charges, bills and salaries

| Need or pain point | What the product does | Mark |
|---|---|---|
| 53. An expense paid from the drawer | A "Dépense" tab in the till's cash in/out window: category, amount, note. A caissier needs the manager's code, tied to the amount. The expense lands in Charges. | Matched |
| 54. (new) Recurring bills (rent, electricity, water) | Bills with their last payments. | Matched |
| 55. Workers paid in cash, advances | Advances, bonuses, deductions, absences, what is left to pay (tested). | Matched |
| 56. (new) Official payslips and social declarations | Not built. The staff part follows pay and advances only. | Missing |

## 7. Reports for the owner

| Need or pain point | What the product does | Mark |
|---|---|---|
| 57. (new) Day, week, month, year and any period, compared with before | Figures checked to the dirham against a day made by hand (tested). Margin, result and stock value only for people with that right. | Matched |
| 58. The owner, away from the shop, sees sales, debts and the drawer on his phone | Not built. Nothing leaves the shop's computer by itself. Needs a server. | Missing |
| 59. The evening report reaches the owner | The report is prepared on the shop's computer. It goes by WhatsApp or e-mail only when someone there presses the button. | Partly |

## 8. Three roles and trust

| Need or pain point | What the product does | Mark |
|---|---|---|
| 60. Owner, gérant, caissier; manager PIN; cancels visible | Rights checked inside the database; the owner switches rights on or off; approvals tied to one act (tested). | Matched |
| 61. (new) Staff do not see margins and salaries | A caissier's screens carry no cost; a gérant sees charges "hors salaires", without the salaries' total (tested). | Matched |
| 62. (new) Nobody quietly changes the record of a cancel or a price change | Each journal line is sealed with the one before. Équipe › Journal shows "Journal intact" or the first line touched. The end code is printed on the closing report (tested). | Matched |
| 63. (new) The owner forgot his PIN | "Code PIN oublié ?" with a new code from the seller (tested). | Matched |

## 9. Languages and reading level

| Need or pain point | What the product does | Mark |
|---|---|---|
| 64. French, Arabic (right to left) and English everywhere | Every text in three languages (tested). | Matched |
| 65. Words the cashiers really use (Darija, French shop words) | The Arabic is mostly formal (for example استخلاص for "Encaisser"). Nobody has checked with cashiers which words they read best. | Assumed |
| 66. Product names in Arabic | Optional Arabic name; without one the French name shows. Product families, place names and the till's name are the shop's own words and are not translated. | Partly |
| 67. (new) Papers in the customer's own language | Receipts, statements and reminders follow the language chosen in the customer's file. | Matched |
| 68. A new cashier learns without risk | Practice mode ("Mode entraînement") from the sign-in screen opens the demonstration shop, with a bar on every screen; nothing touches the real shop. F-keys are shown. | Matched |

## 10. No internet, power cuts, backups

| Need or pain point | What the product does | Mark |
|---|---|---|
| 69. Weak or no internet | The database is in the browser on the shop's computer; works offline after the first visit. | Matched |
| 70. A power cut loses nothing | A save says "done" only once it is in the browser's storage; a last copy is made when the page closes. Tested in code with a stand-in for the browser's storage (about 20 to 50 ms more per sale). Not tried by pulling a real plug. | Matched |
| 71. The clock goes wrong after a power cut (dead computer battery) | A plain screen shows both dates and "réglez la date de l'ordinateur"; a step back of one day or less never blocks. We believe this happens in shops; nobody has confirmed it. | Assumed |
| 72. Backups | One sealed file on demand; a daily copy into a folder (Chrome and Edge only); restore with the shop's name typed to confirm. | Matched |
| 73. (new) Backups leave the shop by themselves | Not built. A backup reaches the seller only when someone sends the file. | Missing |
| 74. Two tills at once | One database per computer, one tab. | Missing |

## 11. Devices

| Need or pain point | What the product does | Mark |
|---|---|---|
| 75. An old computer, a cheap receipt printer, a USB scanner | "Brancher mes appareils": printer, drawer, scanner and card terminal in four steps, each with a green tick; usual settings for common printers. Checked only with stand-ins; no printer model was tried. | Shop trial |
| 76. Arabic on the receipt | Arabic tickets are drawn as an image, right to left, so any ESC/POS printer should print them. Never printed on paper. | Shop trial |
| 77. (new) A printer fault must not hold up the till | Printing gives up after 12 s, the drawer after 4 s; the sale is saved; "Réessayer" or "Imprimer avec Windows"; reprint from Tickets (tested in code). | Matched |
| 78. (new) Scanner set to the wrong keyboard (AZERTY, Arabic digits) | Shifted characters and Arabic-Indic digits are read as the real digits, with advice (tested in code). | Matched |
| 79. (new) Someone with no technical help sets up the devices | Guided set-up with a test ticket, "Le tiroir s'est-il ouvert ?" and "Scannez n'importe quel produit" (tested in code). | Matched |

## 12. Licence and the seller's back office

| Need or pain point | What the product does | Mark |
|---|---|---|
| 80. The licence ends in the middle of a rush | A till day already open may finish (at most 12 hours) under a bar; a new day is refused. | Matched |
| 81. (new) Setting up a new shop in a few clicks | The seller's invitation link fills "Créer mon magasin"; the owner types only his name and PIN. "Envoyer mon code au vendeur" opens WhatsApp. An activation link applies the code after one confirmation. Tested in code; never done in a real browser. | Matched |
| 82. (new) The seller sees each morning what is due | Back office "Today": subscriptions ending, unpaid ones, trials ending, late payers, clients with no recent backup, each with its message ready. Tested in code; the back office has never been opened in a browser. | Matched |
| 83. (new) The seller knows a shop's state without visiting | Not built. Nothing reports back from the shop. Needs a server. | Missing |

## 13. Moroccan rules

| Need or pain point | What the product does | Mark |
|---|---|---|
| 84. ICE and IF on invoices | Seller's ICE, IF, RC, Patente and CNSS; the buyer's ICE; 15-digit check on ICE. | Matched |
| 85. (new) Invoice total written out in words | Amount in words in French (tested). | Matched |
| 86. TVA or no TVA | Rate per product and a default rate. Since 23 December 2026, a switch for a shop not subject to TVA: its tickets, quotes and invoices show none. The rate list still offers 7 % and 14 %, which recent finance laws are phasing out. The shop's accountant should confirm both points. | Partly |
| 87. Bon de livraison for a customer | Printable from a ticket (the same goods without prices, with two signature boxes). No test covers it; never seen on paper. | Partly |

Cash limits are under area 5 (point 52).

---

## Ease on a hard day

### Measured click counts

Measured by hand in a real browser on the demonstration address, on the build before the second round was published.

| Act | Clicks |
|---|---|
| Cash sale with change (three products, a 100 DH note) | 6 clicks |
| Sale partly on credit | 6 clicks plus typing the amount paid |
| A customer pays against his debt | 4 clicks plus typing the amount |
| A supplier delivery (two products) | 5 clicks plus 4 typings |
| An expense | 3 clicks plus typing the amount |
| Closing the till day | 2 clicks plus typing the counted cash (the count is blind: the expected amount shows after) |

The second round's shortcuts (`12*`, Divers, amount by weight, the till's Dépense tab) were not part of that measure.

### What was done for speed

- The scanner comes first: a scan works anywhere on the till screen, with no field to click.
- Big tiles for products without a code, 48 at a time, by family.
- The ticket is never lost, so an interruption costs nothing.
- Quantities without the mouse: `12*` then scan, digits then Enter, arrow keys, Delete.
- The last line added is selected, so a quantity typed next goes to it.
- Change shown at once, with note chips for the amount received.
- Printer and drawer give up quickly (12 s and 4 s) and never hold the sale.
- Holding a ticket (F3) and taking it back (F7) for the next customer.

### What could still slow a cashier

- A debt payment still means leaving the till for Clients and coming back.
- Every price change and every discount above the ceiling needs a manager's PIN when a caissier sells. If the owner is out, the counter waits. The owner can switch these rights on for caissiers.
- A carton with no code of its own needs a search by name.
- No note-by-note help for counting the drawer at closing.
- A slow old computer with a big catalogue has not been measured.
- Prices inside edit boxes still show a dot ("5.5") while the rest of the program uses a comma.

---

## Seen in a real browser

Today's final pass, on the published program at the demonstration address (12 December):

- A full pass of about 165 actions went through every screen as owner, gérant and caissier, in French, in Arabic and at phone size. The browser's safety rules broke no page, and nothing took longer than a second.
- Seen working: a Divers line, `12*` quantities, a price level per line, the ticket kept after leaving the till, the question before emptying a ticket, a till expense, a payment receipt, a statement, reminders, the collection round, an effet, a delivery with a discount, free cartons and its real cost, expiry lots, consignes, a Z report that adds up (300 + 1 033,50 = 1 333,50), the same low-stock count on every screen, the gérant seeing charges without salaries, "Journal intact", Arabic from right to left.
- A cash sale of three products took 6 clicks.
- The pass found faults. A third round fixed them: a typed unknown code now opens the same choice window as a scan; the till fits the window, with the total and "Encaisser" always in view; the supplier total is the same on every screen; customer payments are written in the journal; the report bar says whose day it is.
- Seen again on the last build: the line "Factures à payer 11 738,60 + Ancien carnet 4 200,00 − Avoirs et avances 350,00 = Dû aux fournisseurs 15 588,60", the same figure as the report; the journal with customer payments, reasons in the chosen language, newest first; the stock alert that shows 1 on the shelf and 61 with the store room; Arabic prices with their space; a typed unknown code; a cash sale of six lines, paid with 200 DH, change 105,50 DH, stock lowered at once.
- The update of the program was seen too: after a new version went online, the browser kept the version it had stored and showed "Une nouvelle version du programme est prête"; one tap on "Recharger" switched to it.
- At 1366 × 850 with the report bar showing, three ticket lines are visible at once; the rest scrolls inside the ticket.
- Not reached in the browser: making an avoir, the manager's code pad, practice mode, and everything in the list below.

What had been seen before this pass:

- An earlier build was checked in a real browser on 12 December (the demonstration address, before the second round was published). It found 16 faults: 11 were fixed, 3 partly, 1 stayed open and 1 was not re-tested. The joining pass then fixed more of them (see "Still open" for what is left). The click counts above come from that check.
- Today the live demonstration was opened in a real browser and starts correctly under the new content-security policy.
- The second round's features (Divers, `12*`, payment receipts, statements, reminders, consignes, expiry, device set-up, invitation and activation links) are tested in code, and most were then seen in the pass above.

Never tried on real equipment or in real conditions:

- a receipt printer, from any maker, in French or in Arabic;
- a cash drawer;
- a barcode scanner, and a scale's printed labels;
- a card terminal (nothing connects to it; only the slip number is typed);
- a power cut on a real computer;
- the browser's storage over weeks and months of sales;
- creating a shop from scratch ("Créer mon magasin") in a real browser;
- the program starting with no internet after the computer was switched off;
- the back office in any browser (it stays private by the owner's decision);
- the cloud mode against a real database server.

---

## Still open

Not built, or needs a server or the owner's own accounts:

- **One computer per shop.** No second till on another computer.
- **No live phone view for the owner.**
- **No unattended report sending.** A person presses the button.
- **Backups do not arrive by themselves** at the seller.
- **The Windows version is not signed** (added 23 December 2026, [desktop.md](desktop.md)): Windows warns at install until the owner buys a certificate.
- **Own signing key.** The owner makes his own key in the back office and builds the shop program with it.
- **E-mail and WhatsApp accounts** for sending are the owner's to create.
- **Real devices never tried** (see the list above).
- **The back office never seen in a browser.**
- **Old TVA rates** (7 % and 14 %) still listed.
- **No official payslips** or social declarations.

Small known rough edges:

- Prices inside edit boxes show a dot ("5.5").
- Product families, place names and the till's name are the shop's own words and are not translated.
- The demonstration shop shows a yearly loss: one week of sales against three months of bills.
- A kept supplier credit note is not used by itself at the next delivery.
- Sales do not draw from expiry lots; a lot is marked "Écoulé" by hand.
- Consignes are not linked to stock or the till.
- Date boxes follow the browser's own language, not the program's.
- Negative sums are written with a plain hyphen on some screens.
- The person who closes the till sees the salaries line of the Z report, whatever the role.
- On a phone, the floating total bar passes over the product tiles while scrolling.

---

## First week in a real shop

A checklist for the seller. Note what you see; do not fix on the spot.

### Day 1

- [ ] Set up the shop from the invitation link on the shop's own computer, in Chrome or Edge. Time it.
- [ ] Plug in the printer, drawer and scanner with "Brancher mes appareils". Note the printer's make and model.
- [ ] Print a test ticket in Arabic and in French on the shop's own printer. Is the Arabic readable? Is it fast enough?
- [ ] Open the drawer from the program. Did it open?
- [ ] Scan thirty real products. Note every code the program does not know, and what the cashier did.
- [ ] Time ten real sales, from the first scan to the change given.
- [ ] Make one backup with a passphrase and copy it off the computer.

### Days 2 and 3

- [ ] Time a long grocer's ticket (20 lines or more) at a busy hour. Note held and abandoned tickets.
- [ ] Count how many Divers lines were sold, and whether the owner tidied them up.
- [ ] Watch one customer pay a debt. Did he want the receipt? On paper or on WhatsApp?
- [ ] Enter one real supplier delivery from its paper invoice. Did the total match? Were there crates, discounts or free cartons?
- [ ] Note which Arabic or French words the cashiers misread or ask about.
- [ ] Note how often a caissier waits for the manager's PIN.
- [ ] Close a day and compare the counted drawer with the Z report. Is the difference explained?

### Day 7

- [ ] Ask the owner which report he opened this week, and what he still asks by phone.
- [ ] Ask whether the evening report was actually sent, when it depends on someone pressing.
- [ ] Look at the speed with the shop's real catalogue: a scan, a sale, the stock screen.
- [ ] Restore one backup on a spare browser profile or computer, and check the figures.
- [ ] Check the computer's date and time are right, and whether the clock screen ever appeared.
- [ ] Check Équipe › Journal shows "Journal intact".
- [ ] Write down the three things the owner would change first.
