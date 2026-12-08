# Feedback 4 — 2026-12-07 (8 screenshots + WhatsApp message)

Source: `C:\Users\Ahmed\OneDrive\Desktop\Nour Eldien-2026-12-08` (copied to `feedback/feedback-4/`).

## Client message (summary)
The general manager wants the **2nd floor (2F)** spots treated as **visitor parking rented by the day**
(companies book 1–3 days for guests / delegations; outside clients book the lobby + ~10 spots for events).
Only 2F changes; the other floors stay annual. Plus the notes written on the screenshots.

## Tasks

| # | Screen | Request | Decision |
|---|--------|---------|----------|
| 1 | Contract (2F) | New contract type «عقد مواقف الدور الثاني» — daily | `Floor.dailyRental` (true for 2F). Contract `billing = DAILY`, value = daily rate × days × spots. Annual contracts can't take 2F spots, daily contracts take only 2F spots. |
| 2 | Contract (2F) | «+ عميل داخلي» / «+ عميل خارجي» | Tenant `isExternal`. External client form: title «عميل خارجي», short name optional, no office units. Picker lists both. |
| 3 | Contract (2F) | Remove Ejar number + Ejar PDF | Not asked / not required on daily contracts. |
| 4 | Contract (2F) | «عدد الأيام» computed from start/end | Inclusive count (start = end → 1 day), shown next to dates and in the summary. |
| 5 | Contract (2F) | Spot kind: «موقف مدفوع» / «موقف غير مدفوع» | Daily contracts offer PAID / FREE only, with these labels. |
| 6 | Contract | «القيمة» + VAT after it | Setting `vatPercent` (15). Summary: value, VAT, total incl. VAT. Stored on the contract (`vatAmount`), shown on contract page / print. |
| 7 | Settings | «مواقف الدور الثاني (يومي)» price = 200 | `pricing.DAILY` (per spot per day), default 200. |
| 8 | Daily contracts | (implied) | No minimum spots, no 60/30/7-day reminders, no "expiring" colour, no renewal. |
| 9 | Permissions | «+ إضافة معتمد» — chain of approvers | `approverIds[]` per permission (ordered). Request goes approver 1 → 2 → …, runs after the last one. Any rejection stops it. |
| 10 | Approvals | «تفاصيل الطلب» | Details dialog: requester, time, approval chain progress, and the request's content (tenant, dates, spots, amounts, notes …). |
| 11 | Reports | Merge «Excel (عربي)» / «Excel (إنجليزي)» into one | One «تصدير» dialog: format (Excel / PDF), language, include financial data or not. |
| 12 | Portal | «إدارة المستودعات والمشتريات» | Renamed (AR + EN). |
| 13 | Login | Header: «المنصة الرئيسية — مركز زهران للأعمال · جدة» | Platform / building / city texts updated everywhere. |
| 14 | Login | Hero: «المنصة الرئيسية» + «مركز زهران للأعمال», remove «بدءاً بإدارة المواقف» | Done. |
| 15 | Login | «نسيت كلمة المرور» → reset link by e-mail | `PasswordResetToken` (sha256, 30 min, single use). Page `/reset-password`. Always answers OK (no account probing). Needs SMTP in production. |
| 16 | Login | First login with the password the admin set → must change it | `User.mustChangePassword` (set on create / admin reset). App redirects to `/change-password`; API refuses other calls until changed. |
| 17 | Login | Password rules: 8+, lower, upper, number + special | Enforced on create, admin reset, change and reset; live checklist in the forms. |
