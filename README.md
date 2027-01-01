# EPS CRM, version 2

One app with one login. Each person sees only the pages for their role. It uses the same Supabase project and table names as version 1.

## Try it without touching real data

Run `npm start` (needs Node 20 or later) and open http://localhost:4173/?demo. On the live site, add `?demo` to the address. Practice mode uses made-up data and never contacts the database.

## Going live

Pick a quiet hour. Steps 2 to 4 should be done together.

1. **Back up.** In Supabase, open **Database > Backups**.
   - On a paid plan, check that the list shows a backup from today or yesterday.
   - The free plan makes **no** backups. Use the Supabase command line tool: `supabase db dump --db-url "YOUR CONNECTION STRING" -f backup.sql`, and again with `--data-only -f backup-data.sql`. The connection string is under **Connect** at the top of the project. If you have nobody who can do this, take the Pro plan for the month of the change: it makes a backup every day.
2. **Check there is an admin.** In Supabase, open **Table Editor > user_profiles**. Double-click a cell in the `role` column to change it. In that table, at least one row must have the role `admin`. Roles are `telecaller`, `field_exec`, `orders`, `collections`, `accounts` and `admin`. `accounts@epsworldwide.in` is always Accounts.
3. **Run the database scripts** in Supabase > SQL Editor:
   - `supabase/01_upgrade.sql` adds what is new. It deletes nothing.
   - `supabase/02_security.sql` sets who can see what. It saves your old rules first and refuses to run if there is no admin. At the end it lists logins that have no role: give each one a role in the CRM under Logins and roles.
   - `supabase/03_walk_in_xpresion.sql` makes new orders walk-in only and adds the Xpresion fields. If you ever run `01_upgrade.sql` again, run this one again after it.
   - `supabase/04_billing_check.sql` switches on the billing check.
   - `supabase/05_safe_records.sql` stops double saves and silent changes, and adds refunds. It adds the refunds table.
   - `supabase/06_daily_work.sql` makes the lists fast, and adds meeting results, payment promises and reasons for voided receipts.
   - `supabase/07_corrections.sql` adds courier handover, corrections of a wrong status, part refunds, call-back times and moving leads between people.
   - `supabase/08_controls.sql` keeps incentive figures honest, keeps every part payment of a salary, stops doubles in the registers and narrows who can read leads and calls. 
   - `supabase/09_hardening.sql` refuses impossible dates, keeps two people's payroll changes apart, gives order and receipt numbers at the moment of saving, limits guessing on the tracking page and makes the activity log strict.
   - `supabase/10_handover.sql` refuses our own numbers as a courier AWB and lets a wrong handover be undone for 15 minutes.
   - `supabase/11_joining_and_cheques.sql` adds a joining day and a last day for payroll staff, the day a cheque bounced, and names in the payroll lines of the audit log.
   - `supabase/12_ended_contracts.sql` asks before a walk-in order is booked for a client whose contract ended in the last 90 days.
   - `supabase/13_second_thoughts.sql` keeps figures right when they are corrected later: advances, leave in saved months, payments saved without an order, delivered orders of the old CRM, and cash of days already counted. **If you ever run an earlier script again, run every later one again after it.**
   - **Coming from version 2.12 or 2.13:** run 12 and 13. **From 2.11:** run 11 to 13. **From 2.10:** run 10 to 13. **From 2.9:** run 09 to 13. **From 2.8:** run 08 to 13. **From 2.7:** run 07 to 13. **From 2.6:** run 05 to 13. **From 2.5:** run 03 and 05 to 13. **From 2.4 or earlier 2.x:** run 02 to 13, in that order.
   - Replace the files right after running 13, and ask everyone to reload the page. Then remove and add again any bill saved in the billing check, because 2.4 could leave out surcharges.
   - If something goes wrong, `supabase/99_undo_security.sql` puts the old access rules back and switches off the new order rules, so version 1 works again. To return to version 2, run 01 to 13 again.
4. **Deploy.** Replace the files in the GitHub repository with these and push. Vercel needs no build settings. Old page links go to the new home page.
5. **In Supabase > Authentication,** turn off public sign-ups, and add your site address under URL Configuration so password and invite links work.
6. **Set up email, or invites and “Forgot password” will not reach your staff.** Supabase's own email service only sends to members of your Supabase team, and only 2 messages an hour. In **Authentication > Emails > SMTP settings**, switch on custom SMTP and fill in the host, port, user name and password of the service that sends EPS's email (Google Workspace, Zoho Mail, Microsoft 365 or a service such as Resend). Then use **Logins and roles > Invite someone** with an address of your own to check that it arrives.
   - Until this is done, add a person in Supabase under **Authentication > Users > Add user** with a password you give them. They then appear in the CRM under Logins and roles, waiting for a role. They can change the password from the menu under their name.

The app also opens before step 3, so a preview will work. A Vercel preview uses the **live** database, though. Until step 3 is done, receipts, tracking, the pipeline, documents and settings stay off, and the access rules are not enforced.

### On the first day

- **Collections:** open Outstanding. Unpaid orders from the old CRM are listed at the top. Press **Still owed** or **Already paid** for each one.
- **Accounts:** open Payroll staff. “Advance still to take back” now goes down by itself when a month is saved, so check that each person's figure is what they still owe today.
- **Admin:** confirm the incentive rule. A telecaller's “Target met” is now the average of calls and meetings booked, each counted up to 100%, so a very high number of calls no longer makes up for missing meetings. Reports and Incentives use the same figure.
- **Admin:** open Settings. Fill in **Phone for customers** (it is shown on the tracking page) and check **Usual delivery days**. The days there now are our guess, not your couriers' promise. They decide when a parcel is called late.
- **Admin:** open Client registration and press **Upload corporate list**. Use Xpresion's customer list (Excel or CSV). Without it, the CRM only knows the corporate clients that were registered here, and the others can be booked as walk-ins.
- **Admin:** check **Employees** for two people with the same email, and **Vehicles** for the same registration twice. New doubles are refused, but ones already there stay until you remove them.
- **Counter:** print one label on each kind of paper you use, and choose it under **Paper**. The CRM remembers the choice on that computer.

### Online payments and email invites

Add the values from `.env.example` in Vercel, then redeploy. The secret key is under Supabase > Project Settings > API keys.

In Razorpay, use **test keys first**. Add a webhook to `https://YOUR-SITE/api/razorpay-webhook` for the event `payment.captured`, with the same secret as `RAZORPAY_WEBHOOK_SECRET`. Without these values, orders are saved as unpaid and staff record payments by hand.

## Walk-in orders and Xpresion

New orders in the CRM are for walk-in clients only. Corporate shipments are booked in Xpresion.

- If the phone, GST number or firm name matches a client registration, or a contract that has not ended, the order is stopped. The database enforces this too. It can only know corporate clients that are in the CRM.
- Orders made before `03_walk_in_xpresion.sql` are left alone and are never sent.

**Until the link is on:** staff book the order in Xpresion with the CRM order number as Reference No., then press **Add Xpresion AWB** on the order. **Copy for Xpresion** lists the values in the order of the AWB Entry screen, each with a copy button. An admin can correct a mistyped number until the invoice is attached. The dashboard counts orders still missing from Xpresion.

**Switching the link on** (needs BusiSoft's API document):

1. In `api/_xpresion.js`, change `toRequest()`, `fromResponse()` and `fetchInvoice()` to match their document. The versions there now are placeholders.
2. Test against BusiSoft's test account.
3. Add `XPRESION_API_URL`, `XPRESION_API_KEY` and `XPRESION_WALKIN_CODE` (the customer code for walk-in clients) in Vercel, and `XPRESION_INVOICE_URL` for invoices, then redeploy.

New walk-in orders are then booked in Xpresion as they are created, and the label prints the Xpresion AWB. If Xpresion does not answer clearly, the order is marked **Check in Xpresion** and is not sent again until someone has looked there. This prevents double bookings.

Every order is sent with vendor `EPS_WORLDWIDE`. The service is `SURFACE`, `TRAIN`, `EXPRESS_DOX` or `EXPRESS_PARCEL`, chosen from “Sent by” and the service type. Later changes or cancellations in the CRM are not sent; make them in Xpresion too.

### Invoices

Xpresion makes the invoice for walk-in orders. The CRM no longer does. It keeps a private copy of the PDF and shows **Download invoice** under the customer's name in Walk-in orders and Outstanding, and on the order. Orders, Collections and Admin see it.

- **Link on:** the CRM looks for new finalised invoices when either list is opened.
- **Link off:** staff download the PDF from Xpresion and press **Add invoice PDF** on the order.
- **One invoice per walk-in client.** In Xpresion's Invoice Generation, fill in **AWB No.** If all walk-in clients share one customer code and you bill by date only, Xpresion can put several people on one invoice. The CRM refuses to show an invoice that covers more than one customer.
- **The number series belongs to Xpresion.** GST needs invoice numbers to run in order, so the CRM never makes, changes or reuses one. Corporate invoices use the same series, so the walk-in invoices seen in the CRM will not be next to each other. That is normal.
- **Never delete an issued invoice in Xpresion**, even for a cancelled order. Its number must stay on record. Ask accounts how to cancel it.
- An order with an invoice cannot be deleted from the CRM, only cancelled. An invoice that came from Xpresion cannot be edited. One typed in by hand can be corrected by an admin.
- The same number is accepted again in a new financial year (from 1 April).
- If the invoice total differs from the order amount, the order says so.
- Orders made before `03_walk_in_xpresion.sql` keep the invoice the CRM made for them.

## How the daily work goes

- **Every dashboard** starts with what needs that person. The bell and the menu numbers use the same list, and each line opens exactly those records.
- **Calling:** press 1 to 4 for the result, or click it. After **Connected**, 1 to 3 answer “Interested?”. The call just saved stands at the top of the page, where **Undo** takes it back. A lead with a wrong number leaves the calling list until someone edits its phone number, or opens the lead and says the number is right. After **Interested: No**, no follow-up is set, and the lead can be closed as lost at once. Follow-up dates skip Sundays.
- **Meetings:** the result is met, client not there, or moved. Only “met” counts as held, and only from the day of the meeting. “What should the telecaller do next” becomes that telecaller's follow-up. The telecaller who booked it, or an admin, can give a meeting to someone else under **Move or edit**.
- **New order:** type the phone number first. A returning customer's details and last receivers appear. Enter moves to the next box; Ctrl and Enter saves. Take the payment on the same form.
- **Courier handover:** when a courier comes, choose them once. Then scan the EPS label, scan the courier's AWB, and go on with the next parcel. An EPS label is never taken as a courier AWB. Or type the numbers down the list. All are saved together and marked as picked up. A sheet for their signature can be printed. The same AWB on two orders is questioned. After saving, the list is shown once more and **Undo this handover** puts it back and keeps the numbers on the page.
- **Several shipments at once:** tick them in Walk-in orders and press **Update shipments** or **Print labels**. Parcels that are already further along are left as they are.
- **Labels** print four on an A4 page, one on an A4 page, or on a label printer of 100 × 150 mm.
- **Call back later** can have a time. The lead comes up when that time arrives, and a message appears wherever the telecaller is in the CRM.
- **Leads that change hands** take their follow-ups and reminders with them. When someone's access is removed, the CRM asks who gets their leads or coming meetings. If that is skipped, it stays under **Needs attention** and on Logins and roles. An admin can also tick leads and press **Change owner**.
- **Outstanding** is by customer. One reminder lists all their orders, and one payment is shared out, oldest order first. Note what they promised, and the CRM shows it if they do not pay.
- **Receipts** has a day count: what should be in the cash drawer, by person, and the totals for UPI, cheques and the rest.
- **One cheque for several orders** is cleared, bounced or voided in one step.
- **Payroll** has a short **Pay** tab for paying. It says **Draft** until everyone in the month is saved, and warns if leave was not brought forward from last month. **Record payment** adds a full or part payment for one person, **Mark as paid** pays the rest for everyone shown. Every payment is kept with its day and method, and is on the payslip.
- **Billing check:** tick several shipments to mark them together. The admin dashboard shows the profit of the last month that was checked.
- **Three numbers on a parcel:** the *EPS tracking number* is the CRM's own, the *Xpresion AWB* is on the label, and the *courier AWB* is the one on the courier's bill. Xpresion calls that last one the forwarding number.

## Putting mistakes right

| Mistake | What to do |
|---|---|
| Wrong shipment status, just now | Press **Undo** in the message, or on the order within 15 minutes |
| Wrong status, noticed later | An admin opens the order and presses **Correct status**, with a reason. The tracking page changes too |
| “Wrong number” pressed by mistake | Open the lead and press **The number is right, put it back** |
| Meeting booked for the wrong person | Open it, **Move or edit**, and choose who will go |
| Payment promise noted for the wrong customer | Press **Undo** in the message |
| Incentive marked paid, or vendor approved, by mistake | An admin presses **Set back to unpaid**, or opens the vendor and presses **Take approval back** |
| Wrong receipt, same day | Whoever made it voids it, with a reason. Counter staff find theirs on their dashboard |
| Wrong receipt, later | An admin voids it |
| Customer charged too much, or a damaged parcel | Collections or an admin presses **Give money back** on the paid order, or under Refunds. The order's amount goes down by the same sum. If Xpresion has already made the invoice, ask accounts about a credit note |
| Reminder noted but not sent | Press **Undo** in the message |
| Wrong business card or registration | Open it and correct it. A registration can be corrected until it is approved |

## Rules the database keeps

These hold whatever a screen does:

- **A form is saved once.** If the connection drops, pressing the button again gives back the first record.
- **Two people on one order:** changes to different details are both kept. If both change the same detail, the second person is told and nothing is overwritten. A cancelled order stays cancelled.
- **Receipts and refunds cannot be edited.** Void them and make new ones. A receipt above the balance needs a clear “Save anyway”.
- **Screen lock:** without a key or click the CRM asks for the password again: after 10 minutes for Orders, Collections and Accounts, 15 for Admin, 30 for Telecallers and 60 for Field executives. **I am someone else** changes the person. **Lock this screen** is in the menu under your name. It keeps colleagues from working under the wrong name; it is not a protection against a technical person at an unlocked computer.
- **Half-filled forms** (new order, lead, business card, client registration) are kept in that browser tab for 12 hours, until they are saved, thrown away or the person logs out.
- **Tracking page:** after 10 wrong tries for one shipment, or 40 from one place, tracking waits for an hour.
- **Order and receipt numbers** are given at the moment of saving, so a save that fails leaves no gap. Deleting a saved order still does.
- **Joining and leaving:** a person is paid from “Joined on” to “Last day”. Someone who left stays in the payroll of their last month. A person without a joining day counts as always having been here, so fill it in for anyone who joined in a month you still have to pay.
- **Half days:** as in the old payroll sheet, one half day takes off a day and a half of pay. If it should be half a day, an admin fills in “A half day costs half a day, from” in Settings, Company details. Months before that month keep their figures. Ask Accounts first, because it changes salaries.
- **Advances:** never more is taken back than the salary can bear. The rest stays on the person for the next month. No more can be taken back than the person owes, so a new advance is added under Payroll staff first.
- **Bounced cheques:** the customer goes to the top of Outstanding with a red tag until they pay or promise again.
- **Two people on one payroll:** both changes are kept. If both changed the same thing, the CRM asks whose stays.
- **Calling:** a click on “Not reachable” or “Wrong number” saves at once. With the keys 1 to 4, press Enter to save, so a stray key never counts as a call.
- **Parcels do not go backwards,** except through Undo or Correct status.
- **Delivered and returned are final,** except through Undo or Correct status. The wrong step stays in the history, marked as taken back.
- **Calls and meetings** cannot be back-dated, and a meeting cannot be marked as held before its day. A meeting can be added up to 2 days after it took place, and is then marked as added late; only an admin can add an older one. Cancelled meetings do not count. Incentives depend on all this.
- **Voiding a receipt** needs a reason, and after the same day only an admin can do it. Admins see every voided receipt.
- **Lowering an order's amount needs a reason.** The audit log keeps both figures.
- **Old CRM invoices** cannot be changed or deleted, and keep the company details they were issued with.
- **Payslips** keep the salary and the leave of their month. A new leave balance under Payroll staff counts from the next month that is saved. After a raise, press **Use ₹…** on a month if the new salary applies to it.
- **One login, one incentive:** two employee records with the same email are counted once. The same email or vehicle cannot be added twice.
- **Employees, vendors, contracts and vehicles:** changes by two admins are both kept, and the same detail is never overwritten unseen.
- **Payments without an order:** if that customer owes money, the CRM asks whether the payment is for it. Money kept without an order is shown on the customer under Outstanding, and can be put on an order there.
- **Cash** older than 7 days can only be added by an admin, because that day is already counted. Bank payments can be added later.
- **Delivered orders of the old CRM** do not say whether they were paid. They are listed under Outstanding, to be marked as already paid or still owed.
- **Refunds** can be dated up to 7 days back; an older one needs an admin. Cancelling a paid order puts the money on the Refunds page until it is paid back, or recorded as “Not refunded” with a reason.
- **Walk-in or corporate:** an exact match is blocked, and only an admin can allow it, with a reason. A close match, such as “Lotus Garment”, asks first.

## Billing check

For Admin and Accounts. It compares what the courier partners charged EPS with what EPS billed its clients, one AWB at a time. Run `supabase/04_billing_check.sql` once to switch it on.

Each month:

1. **Add courier bill:** the Excel or CSV sheet that comes with each partner's bill. A PDF will not work; ask them for the sheet.
   - Every sheet in the file is read. Each one shows its AWB count and amount, and can be left out.
   - All charge columns are added up (freight, fuel surcharge, ODA and so on). Check the ticks under **Charges to add up**.
   - A charge made on the whole bill, such as one fuel surcharge line, is shared over all its AWBs.
   - **Type the total before GST from the printed bill.** If it differs from the file, the CRM says by how much, and the month keeps a warning.
2. **Add client billing:** exported from Xpresion with one row per AWB. It must include the **forwarding number**, which is the courier's own AWB. That is how the two sides are matched. Use amounts before GST. A courier partner column helps when two couriers use the same number.
   - **A newer file for the same month:** if half or more of an older file's AWBs are in it, the CRM offers to replace the old file. Choose that for a fresh export or a complete bill, and keep both only when it really is a second bill.
3. Work through **Still to sort out**. Open a row to see why it is there, then press **Mark as done** and say what was done. It comes back if a new problem appears, or if you marked it as billed and the next client billing does not have it. Work left from earlier months is shown at the top.

| Shown as | Meaning |
|---|---|
| Not billed to client | The courier charged for it, and it is not in any client billing |
| Billed below cost | The client was billed less than all courier charges together |
| Courier charged twice | Same courier, AWB, amount, weight and date on two bills |
| Charged again, check why | Same AWB again, but something differs. It may be a weight correction or a return, so it is not counted as a claim |
| Client billed twice | The same shipment on two invoices |
| Client billed for less weight | The courier charged a higher weight |
| Client billed for more weight | At least 1 kg and 20% more than the courier charged for |
| Unusually high margin | Above the limit set at the top of the page, 60% to start with |
| Listed twice, check | The same row twice on one bill. It may be a repeat or separate pieces. It is left out of the difference until it is marked as done |
| Check the match | The match is not certain. It is left out of the difference. An invoice date is not used for this, only the day the parcel was sent |
| Client billing not added yet | Nothing can be said until that month's client billing is in |

The columns you choose are remembered for each courier, and so is whether weights are in kilograms or grams. Walk-in orders that already have an Xpresion invoice in the CRM count as billed, even if the export leaves them out.

Each shipment's cost is counted once, in the month it was first charged. The page looks back four months. It also lists invoice numbers missing from the client billing; check in Xpresion whether they were cancelled.

**“No problem found” does not mean the rate is right.** Neither side is checked against the agreed rate contracts yet.

## Check these before relying on them

- **GST number.** Version 1 printed `27AAFCE0777JIZE`, which fails the official check digit. Version 2 prints `27AAFCE0777J1ZE`, which passes. Compare it with the certificate.
- **IGST.** An order for a customer in another state is billed as IGST. Ask your accountant to confirm this rule and the 18% rate for each service.
- **Incentives.** They now come from real calls and meetings. A field executive is judged on meetings held only; version 1 also gave them full marks for calls they are not asked to make.
- **Payroll.** The formulas are unchanged. “Bring leave forward” only acts when pressed; the page warns when it is needed.

## Who sees what

| Role | Pages |
|---|---|
| Telecaller | Calling, all leads, follow-ups, meetings, own calls and the history of own and free leads, email templates, progress |
| Field executive | Own meetings, business cards, activity log, client registration, and only the leads they visit or brought in |
| Orders | New walk-in order, courier handover, orders, labels, shipment updates, Xpresion AWB and invoice PDFs |
| Collections | Outstanding, receipts, refunds, walk-in invoices |
| Accounts | Payroll, payslips, receipts, refunds, walk-in invoices, billing check, client registration |
| Admin | Everything except payroll |

Payroll is kept to the Accounts login, as before. Employee salaries under Employees are visible to admins. If the two differ for a person, Accounts sees the name, not the amount.

## What is where

- `public/` is the website. `js/views/` has one file per area, `js/calc.js` the payroll, GST and incentive sums, and `js/config.js` the company details.
- `api/` has the payment, invite and Xpresion functions that run on Vercel.
- `supabase/` has the database scripts.
- `tests/` has the checks. `npm test` runs the calculations, including 30 billing rules. The others need a local Postgres and PostgREST; `gateway.mjs` shows the setup.
