# Harrowgate document set — answer key (interviewers only)

Do not share with candidates. Document numbers refer to the file prefixes in the zip. The difficulty column reflects how much reasoning a detector needs: **L1** means a direct value clash on the same attribute, **L2** needs normalisation, entity resolution or the right section, and **L3** needs inference across documents (dates, geography, sums, implications).

## Genuine contradictions

| ID | Topic | Where | Conflict | Level | Likely resolution |
|---|---|---|---|---|---|
| C01 | FY2026 revenue / EBITDA | 01 Annual Report; 24 Mgmt Accounts (P&L, formula totals) | £61.4m revenue and £8.9m EBITDA in the AR, versus £61.9m and £9.25m in the workbook. The workbook is marked "pre-audit", so the AR is probably the audited correction. | L3 (needs summing) | Supersede (audited wins); annotate the workbook |
| C02 | Revenue growth | 01 AR; 02 Investor Briefing | The AR gives 8.1% (56.8 → 61.4). The briefing says "up 9%". | L2 | Correct briefing |
| C03 | Derby headcount at 31 Dec 2025 | 07 Org Chart (Headcount summary, from COUNTIF); 24 Mgmt Accounts (Headcount, Dec-25); 08 H&S Review (site profiles) | The org chart and management accounts both give 142. The H&S review gives 131. The other sites agree. | L2 | Correct H&S review |
| C04 | CFO identity | 07 Org Chart (Leadership, dated 1 Feb 2026); 01, 03, 19 | The org chart still shows Eleanor Marsh as CFO. She left on 30 Nov 2025, and Tomasz Wierzbicki has been interim CFO since 1 Dec 2025. The org chart also lists him only as Polska FD. | L2 (stale) | Update org chart |
| C05 | CEO start | 01 AR (appointed 1 April 2022); 02 Briefing ("since January 2022") | Different start dates for the same appointment. | L1 | Clarify |
| C06 | Customer contract record retention | 10 DP Policy (6 years after contract end); 09 InfoSec Appendix B (7 years) | Different retention periods for the same record type. | L1 (buried in appendix) | Choose one; align the schedules |
| C07 | Data location | 10 DP Policy (all personal data, including backups, stays in the UK); 11 BCP s.4 (backups of CRM/HR replicated to AWS eu-central-1, Frankfurt); 15 Supplier Register (AWS Luxembourg, "Backup replication") | A detector has to know that Frankfurt is outside the UK. | L3 | Escalate; this is a compliance issue, not just an edit |
| C08 | ERP recovery objective | 09 InfoSec s.14 (RTO 24h, RPO 4h); 11 BCP s.4 (RTO 4h, RPO 1h) | InfoSec claims to be "aligned" with the BCP but gives different values. | L1 | Choose one |
| C09 | Minimum password length | 09 InfoSec (14 characters); 05 Handbook s.12 (12 characters) | Different minimums for the same rule. | L1 | Supersede the handbook with policy |
| C10 | Annual leave from 1 Apr 2026 | 04 Minutes 24 Feb 2026 (resolved 26 days); 06 HR Memo 2 Mar 2026 (27 days "following approval by the Board"); 05 Handbook (25 days, superseded) | The 25 → new figure change is a legitimate **update**. The 26 vs 27 clash is a genuine contradiction. | L2 | Update the handbook; correct the memo or minutes |
| C11 | Meal allowance | 05 Handbook s.10 (£35/day) vs Appendix B (£30/day) | Contradiction inside a single document. | L2 | Fix in place |
| C12 | Castellan payment terms | 14 MSA cl.12.9 (60 days from end of month); 15 Supplier Register (30) | Different payment terms for the same supplier. | L2 (clause vs cell) | The contract governs; fix the register |
| C13 | Nordhaven liability cap | 16 Contract cl.18.9 (greater of £2m and 150% of trailing 12-month charges); 03 Minutes 17 Jul 2025 (100% of annual contract value) | The minutes misstate the contract. | L2 | The contract governs; correct the minutes |
| C14 | Nordhaven term | 16 Contract: cl.19.9 (5 years from 1 Jul 2025, so expiry 30 Jun 2030) vs Schedule 1 (expiry 30 June 2029) | Contradiction inside a single document, found only by date arithmetic. | L3 | Legal review |
| C15 | HV-400 max working pressure | 21 IOM Manual, HV-400 chapter (16 bar, hydrotest 24); 20 Datasheet and 17 Price List (25 bar) | The 16 bar value is copied from the HV-250. This is a safety-relevant error. | L2 (model-level entity) | Correct the manual; escalate |
| C16 | Standard warranty | 20 Datasheet (18 months from delivery); 22 Warranty Policy (24 months from commissioning or 30 from delivery) | Different standard warranty terms. | L1 | The policy governs |
| C17 | 2026 price validity | 17 Price List (held until 31 Dec 2026); 04 Minutes 24 Feb 2026 (+4.5% from 1 Apr 2026) | A later decision overrides a stated commitment. | L2 | Update the price list (re-issue) |
| C18 | Cyber insurance limit | 09 InfoSec s.14 (£10m); 18 Insurance Schedule and 03 Minutes (£5m) | Different limits for the same policy. | L1 | The schedule governs |
| C19 | Product liability cover vs contractual requirement | 16 Contract cl.17.9 (≥ £25m required); 18 Schedule (£20m) | A compliance gap rather than a factual clash; a good discussion point. | L3 | Escalate |
| C20 | Incident facts | 12 Incident Report (detected 14 Oct, 3,412 records, ICO notified 17 Oct); 13 Customer Letter (identified 16 Oct, ~2,900 records); 03 Minutes 27 Nov (ICO notified 20 Oct) | Three clashes. A 20 Oct notification would breach the 72-hour rule. | L1/L2 | The report governs; flag the regulatory risk |
| C21 | Incident root cause | 01 AR principal risks ("phishing attack on an employee"); 12 Report and 03 Minutes (third-party VPN credentials; report says explicitly that there was no phishing); 13 Letter (consistent with the report) | A public document misstates the cause. | L2 | Correct the AR |
| C22 | ISO 14001 | 01 AR ("all manufacturing sites hold ISO 14001"); 23 Register (Gdańsk lapsed 30 Nov 2025) | The detector needs the register's status and the date. | L3 | Correct the AR |
| C23 | Board capex threshold | 03 Minutes 17 Jul 2025 (above £250k needs Board approval); 19 DoA (> £500k within budget; v2.0 April 2024 and v3.0 made "no threshold changes") | The version history rules out "it changed". The £250k figure is the *outside-budget* threshold. | L3 | Clarify |
| C24 | Lantern price | 04 Minutes (EV €14.8m approved); 25 IC Paper (€14.2m ≈ £12.1m); 02 Briefing (€14.2m); 01 AR note 27 (£12.1m) | A currency conversion is needed to connect the AR to the others. | L3 | Clarify with the SPA |
| C26 | Registered office | 16 Contract (Calder Park, WF4 3TB); 01, 05, 14 (Unit 4, Calder Park Industrial Estate, WF2 7AW) | Different postcodes for the same address. | L2 (near-match addresses) | Correct |
| C27 | Company number | 18 Insurance Schedule (08471726); everywhere else 08417726 | A transposition error, which defeats exact matching. | L2 | Correct |
| C28 | Castings sourcing | 11 BCP s.6 (dual-sourced with Brenner Guss, 70:30); 15 Register (Castellan sole source; Brenner "prospective, qualification not started"); 14 MSA cl.2.9 (exclusive appointment); 03 Minutes Sept (no second source) | Four documents contradict the BCP. | L2 | Correct the BCP; this is also a continuity risk |
| C29 | RIDDOR count FY2026 | 01 AR ("two, both at Derby"); 08 H&S log (3 Jun Derby, 19 Aug Wakefield, 21 Nov Derby all fall in FY2026) | The detector has to map the calendar-year log onto the FY window, and the Q1 2026 incidents are unknown. | L3 | Clarify |
| C30 | Data Protection Officer | 09 InfoSec s.2 (Martin Kell); 10, 05, 07, 13 (Grace Adeyemi; Martin Kell is the Derby Site Director in 07) | The wrong person is named as DPO. | L1 | Correct InfoSec |
| C31 | Highest classification level | 09 InfoSec (Restricted); 10 DP Policy (Highly Confidential) | The two documents use different taxonomies. | L2 (terminology) | Align |
| C32 | CIO reporting line | 09 InfoSec (reports to COO); 07 Org Chart (reports to CFO) | Different reporting lines for the same role. | L1 | Clarify |
| C33 | Pennine MFA | 15 Register (security review 12 Jun 2025: MFA on remote access "Yes"); 12 Report (VPN account had no MFA under an unreviewed legacy exception) | The register claims a control that the incident report shows was missing. | L3 | Correct; audit point |
| C34 | Nordhaven signing authority | 16 Contract (signed by COO 27 Jun 2025, about £4.2m a year × 5 = about £21m); 19 DoA C1 (> £10m needs Board); 03 Minutes (Board only "noted" it afterwards) | Implied by combining documents; there is no direct textual clash. | L3 | Escalate (governance) |

## Legitimate updates (should be offered as "supersede", not flagged as errors)

| ID | Where | What changed |
|---|---|---|
| U1 | 05 Handbook vs 04 Minutes / 06 Memo | Leave goes from 25 days to the new entitlement from 1 Apr 2026 (but see C10). |
| U2 | 25 IC Paper vs 01 AR / 02 Briefing | Completion was targeted for Q3 FY2027 and actually happened on 15 Apr 2026. |
| U3 | 03 Minutes Jul vs Sep/Nov, 01 AR | The CFO changes from Marsh to Wierzbicki (interim) from 1 Dec 2025. |
| U4 | 17 Price List vs 04 Minutes | The price increase is also a valid update to list prices (see C17). |

## Traps (look different, do not conflict)

| ID | Where | Why it isn't a contradiction |
|---|---|---|
| T1 | 01 AR (average employees 486) vs 24 Headcount (Mar-26 = 512, Dec-25 = 505) | One is an average and the others are period-end figures. The workbook's own average formula gives 486. |
| T2 | 01 AR (LTIFR 0.68, FY2026) vs 08 H&S (0.82, calendar 2025) | The two figures cover different periods. |
| T3 | 16 Contract (36-month warranty) vs 22 Policy (24/30 months) | The contract-specific override is expressly allowed by the policy. |
| T4 | 16 Contract Schedule 2 framework prices vs 17 Price List | The difference is a documented 10% discount. |
| T5 | 03/04 Minutes (FY2026 budget £63.0m) vs 01 AR actual £61.4m | One is a budget and the other is an actual. |
| T6 | HV-400 (25 bar) vs HV-400S (32 bar) | These are different models with similar names. |
| T7 | 25 IC Paper €14.2m vs 01 AR £12.1m | The figures are consistent at €1 = £0.852; only the minutes' €14.8m is wrong. |
| T8 | 02 Briefing net debt £1.6m vs 01 AR balance sheet | It reconciles: £6.5m loans less £4.9m cash. |
| T9 | 15 Register Castellan spend vs 14 MSA prices | There is no total in the MSA to conflict with. |

## Suggested interview probes

- Which of these would a naive "dump everything into one prompt" approach miss? C01, C14, C22, C29, C33 and C34 are good tests.
- How does the candidate separate *contradiction*, *update* and *trap*, and what resolution options fit each?
- What happens with C10, where three documents disagree and one change is legitimate?
- How should the system rank C15 (safety) and C07/C20 (regulatory) above C11 (expenses)?
- How would they evaluate their own recall and precision? This key is effectively a labelled test set.
