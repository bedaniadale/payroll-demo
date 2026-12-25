# HR and payroll system demo

A working HR and payroll system for Northwind Solutions, a made-up company in the Philippines. It turns clock-ins into payslips twice a month: HR fixes missing hours, compares pay with the last run, approves it and releases payslips that each employee can open.

![The pay run screen, with a missing time-out being fixed](screenshots/01-main-1440.png)

Open it and start clicking. There is no sign-up and no server. Sample data is made in your browser, follows today's date, and stays there under `localStorage` keys that start with `demo-payroll-`. **Reset demo**, top right, puts everything back. All people, addresses, ID numbers and bank details are samples.

## What to try

The demo opens as Maria Santos (HR) on the current pay run.

1. **Check hours.** Fix Miguel Aquino's missing time-out. The effect on pay shows before you save.
2. **Review pay.** Everyone beside the last run, biggest change first, with the reason.
3. **Approve.** Blocked until every missing time-out is fixed.
4. **Release payslips.** Then switch to Miguel, top right, and open the new payslip.

Managers (Antonio, Grace, Ramon) open on their team's requests. Employees open on their latest payslip.

## Run it yourself

Needs Node 18 or newer. Built with React, TypeScript and Vite.

```bash
npm install
npm run dev          # http://localhost:5184
npm run check        # tests the pay rules, totals and export files
npm run build        # type check, then a static site in dist/
```

`dist/` works at a site root, in a sub-folder or in an iframe. On Vercel the Vite preset needs no extra settings.

## Pay rules

- Cut-offs are the 1st to 15th, paid at month end, and the 16th to month end, paid on the 15th.
- Monthly staff hired during a cut-off are paid for their workdays from the day they started.
- When pay day is a weekend or holiday, pay arrives on the last bank day before it. A run still open after its pay day pays on the next bank day.
- A run can be started early to check hours, but it can only be approved once the cut-off has ended.
- A monthly salary (261-day factor) already pays regular holidays and special days that fall on workdays, so working one adds only the premium: 100% and 30%. Daily staff get the full 200% and 130%.
- A holiday worked on a rest day pays 260% (regular) or 150% (special) to everyone, because rest days are outside the 261 days a salary covers.
- Daily staff are paid 100% for a regular holiday they did not work, on its own payslip line, if they were present or on paid leave the working day before.
- Night differential is 10% of the rate that applies to each night hour, including overtime, rest days and holidays. Overtime that was not approved earns none.
- `npm run check:pay` checks all of the above.
- Overtime is paid for hours that were both approved and worked.
- Anyone without a bank account is left out of the bank transfer file and listed as needing cash or a cheque before approval and at release. Bank file, cash and cheque always add up to the total take-home pay. A released run keeps the accounts it was paid into.
- Leave and overtime go to the manager, then HR.
- Correcting hours or changing pay updates any open run and withdraws its approval if money changes. Released runs are locked.
- SSS, PhilHealth, Pag-IBIG and withholding tax are in `src/domain/statutory.ts`. Check them against each agency's current circulars before any real use.

Known limits: final pay for people who leave is not covered; a shift that crosses midnight is paid at the rate of the day it started; clocks do not record the unpaid break, so it is taken to be in the middle of the shift when night hours are counted. Company, government ID and bank numbers in the demo are samples.

## Simulated

- Releasing payslips shows them in the app. No email is sent.
- The bank transfer file is a plain CSV, not a specific bank's format. Account numbers are digits only, so import the column as text in Excel: opened directly, Excel drops leading zeros.
- Device files are read for real; the sample file is generated.

## Where things are

| Folder | Holds |
| --- | --- |
| `src/domain/` | Attendance, payroll, statutory, approvals and pay-run review rules |
| `src/store/` | App state and browser storage |
| `src/pages/`, `src/components/` | Screens and shared parts |
| `src/pdf/` | Payslip and payroll register |
| `src/lib/seed.ts` | Demo data, relative to today |

Photo and font credits are in `CREDITS.md`.
