# Enterprise SaaS API

All new production-oriented endpoints live under `/api/v1/`.

## Cross-cutting behavior

- JWT/session authentication is required.
- Enterprise resources use HasRBACPermission; payroll uses action-specific PayrollPermission and service authorization.
- List endpoints use global page-number pagination.
- Query parameters supported by most resources:
  - `search`
  - `ordering`
  - resource-specific filters such as `status`, `student`, `course`, `month`, `year`
- OpenAPI schema is available at `/api/schema/`.

## Assessments

- `GET/POST /api/v1/assessments/`
- `GET/PATCH/DELETE /api/v1/assessments/{id}/`
- `POST /api/v1/assessments/{id}/publish/`
- `POST /api/v1/assessments/{id}/bulk-results/`
- `GET/POST /api/v1/assessment-results/`
- `POST /api/v1/assessment-results/bulk-upload/`

Grades and percentages are calculated in `enterprise_services.save_assessment_result`.

## Monthly Fees

- `GET/POST /api/v1/fee-plans/`
- `GET/POST /api/v1/invoices/`
- `POST /api/v1/invoices/generate-monthly/`
- `GET /api/v1/invoices/{id}/receipt/`
- `GET/POST /api/v1/payments/`
- `GET /api/v1/student-ledger/`

Payments support partial settlement and automatically update invoice status, balances, ledgers, receipts, and notifications.

## Stationery

- `GET/POST /api/v1/stationery-items/`
- `POST /api/v1/stationery-items/stock-in/`
- `POST /api/v1/stationery-items/stock-out/`
- `POST /api/v1/stationery-items/adjust/`
- `GET /api/v1/inventory-transactions/`
- `GET/POST /api/v1/stationery-purchases/`
- `GET /api/v1/stationery-purchases/{id}/receipt/`

Stock status is recalculated after each inventory mutation.

## Dashboards

- `GET /api/v1/dashboards/admin/`
- `GET /api/v1/dashboards/teacher/`
- `GET /api/v1/dashboards/student/`

## Reports

- `GET /api/v1/reports/attendance/`
- `GET /api/v1/reports/assessments/`
- `GET /api/v1/reports/fees/`
- `GET /api/v1/reports/revenue/`
- `GET /api/v1/reports/students/`
- `GET /api/v1/reports/teachers/`
- `GET /api/v1/reports/inventory/`
- `GET /api/v1/reports/stationery-sales/`

Use `?export=csv`, `?export=excel`, or `?export=pdf` for downloadable exports.

## Notifications

- `GET /api/v1/notifications/`
- `POST /api/v1/notifications/{id}/mark-read/`


## Salary & Payroll (collection-based accounting)

The integrated workspace is /admin/dashboard/payroll/overview. It includes salary profiles, monthly payroll, salary payments, advances, bonuses/deductions, tuition allocation review, reports and printable salary statements.

### Architecture and database changes

The existing Teachers, Staff, Classes.teachers, Enrollment, Invoice, Payment, StudentLedgerEntry, Expenses, tenant and RBAC records remain the source of truth. No duplicate people, classes, payments or transaction system is introduced.

New models: SalaryProfile, SalaryAgreement, TeacherClassSalaryAgreement, TuitionPaymentAllocation, TuitionPaymentAdjustment, PayrollRecord, PayrollContribution, SalaryAdvance, PayrollAdjustment, SalaryPayment and PayrollAuditEvent.

Models use Decimal fields, protected foreign keys, period uniqueness, amount/range constraints and indexes. Payment-to-invoice deletion uses PROTECT. New receipts preserve their collection currency; legacy currencies remain unknown until reviewed.

Migrations:
- 0039_collection_based_payroll: payroll tables, constraints, indexes and protected original receipts.
- 0040_payroll_permissions: payroll permissions; grants built-in system administrator roles while preserving custom roles.
- 0041_collection_currency_snapshot: currency snapshot on original receipts.
- 0042_payroll_total_constraints: validates cent-level totals consistently on SQLite and PostgreSQL.

Mutating services use atomic transactions and the same tenant row lock as fee collection. SQLite conflicts return HTTP 409; retry the same request identifier. PostgreSQL uses row locks. Cash operations require UUID idempotency identifiers and reject reuse with different details. Ordinary financial save/delete paths are guarded. Django admin exposes payroll history as read-only. Supported financial changes go through audited services.

### Calculation methodology

1. Resolve the selected Gregorian or Shamsi payroll month's inclusive date boundaries.
2. Select receipts using Payment.payment_date / allocation.collection_date. Invoice month, due date, expected tuition, enrollment counts and outstanding balances never determine teacher earnings.
3. Resolve the primary agreement and individual class percentage effective on each collection date. Explicit class-agreement end dates govern entitlement after departure; removing a current class assignment does not erase its financial history.
4. Multiply actual eligible tuition collected by the class share using Decimal. Round each collection to two decimals with ROUND_HALF_UP. Cash already reflects discounts; invoice discounts are not subtracted a second time.
5. Refunds/reversals/cancellations append an adjustment linked to the existing student ledger. The original receipt, allocation and collection date remain unchanged. Reverse the original teacher percentage in the actual adjustment month. Cumulative rounding ensures partial refunds reverse exactly the original earning when fully refunded.
6. Fixed salary uses calendar-day proration for agreements covering part of a month. Fixed and percentage primary compensation are not automatically combined. A refund of an earlier percentage earning may still apply after switching to fixed salary.
7. Add approved bonuses and corrections; subtract approved deductions and advance recoveries. Store all agreements, receipt inputs, class breakdowns, adjustments and rounding rules in a reproducible snapshot.

At 40%, January tuition paid January 15 earns January salary; the same tuition paid February 5 earns February salary. Two 500 AFN collections in January and February earn 200 AFN in each month. An unpaid invoice earns zero. A later 500 AFN refund reverses 200 AFN in the refund month while approved original payroll remains unchanged.

Negative net salary remains an employee debit. It is never silently clamped to zero or paid out. Future recovery requires a separately approved deduction. Cancelled original payroll has no remaining earning to reverse; excluded refund adjustments are retained in calculation metadata. Cancellation cannot orphan a finalized refund recovery.

### Agreements, class percentages and payroll approvals

Create a profile linked to exactly one existing teacher or staff member. Configure a primary fixed or percentage agreement with effective dates and currency. Percentage teachers receive independently configured class agreements. Adding a class reuses the existing teacher-class assignment. Multiple teachers are supported; their combined effective class shares cannot exceed 100%.

A new agreement versions the history and closes the previous applicable date range. Finalized payroll periods block backdated agreement changes. End active/scheduled primary agreements before deactivating a salary profile. Historical agreements and payroll records remain protected.

Workflow: Draft -> Pending Review -> Approved -> Partially Paid -> Paid.
Unpaid Draft/Pending/Approved payroll may be explicitly cancelled with a reason, subject to linked-record checks. Zero-payable approval marks payroll Paid without creating a cash payment.

Generation returns existing records unchanged. Recalculation requires Draft status and a reason, increments the revision, and records the entire previous snapshot. Pending Review must return to Draft before recalculation. Approval checks the input fingerprint and rejects collections or adjustments changed since generation.

For late-entered collections or backdated financial adjustments affecting finalized payroll, use Check source changes and request a correction into a later open period. The correction links the source payroll and source snapshot and needs separate approval. Source changes invalidate a pending correction until it is cancelled and recreated. Approved/Paid payroll totals and original payments are never overwritten. Discretionary allowances or agreed deductions use separately approved adjustments in an open period.

### Allocations, currencies and integration limitations

New tuition-only receipts are automatically allocated only when original enrollment, class and collection currency are known. Mixed tuition/registration/material/exam/late-fee receipts and legacy receipts require an explicitly reviewed tuition allocation. The fee collection form exposes the actual collection date explicitly. For legacy invoices with no recorded tuition split, an explicit reviewed override is available, capped by original invoice principal and actual cash and preserved with its reason in the allocation snapshot. The original payment is never re-dated or reassigned. Unresolved relevant receipts block percentage payroll and identify the receipts needing review.

Allocation validates original student/enrollment/class/tenant, actual cash and the invoice tuition cap. Allocation history is permanent. Original receipt and allocation currencies are frozen; changing the current billing profile cannot restate historical earnings. Payroll rejects mixed currencies and performs no implicit conversion.

The existing project has tenants but no branch model: isolation is by tenant, including tenant-bound super administrators. Staff position uses Staff.role; the staff schema has no department. Existing invoices do not preserve every fee-component allocation, which is why mixed/legacy receipts require review.

### Advances and salary payments

Issuing an advance creates an immutable cash disbursement linked to one existing Expenses entry. Recovery is a separate pending adjustment. Approved recoveries reserve available advance balance to prevent double scheduling. Recovery becomes applied when its payroll is approved. Outstanding, reserved and available balances and recovery history are displayed separately. Recovery cannot exceed either the advance balance or available salary.

Salary payments are separate from earned salary and require Approved/Partially Paid payroll. Partial payments are supported. Payments cannot exceed outstanding salary; retrying the same request cannot create a second disbursement.

The existing expense book records cash disbursed: an advance and a later net salary payment each appear once with separate subcategories. Recovery is non-cash and creates no expense. Payroll reports show earned compensation from snapshots. Cash expense totals and earned-payroll totals are different reporting bases and should not be added together.

Refunds reopen student invoice balance and append a debit to the existing student ledger. Original receipts remain immutable gross transactions. Existing financial totals and revenue reports subtract refunds using actual adjustment dates, including refund-only months.

### API endpoint inventory

All paths below are relative to /api/v1/. Lists use page-number pagination. Reports return complete selected datasets. Payroll date payloads use Gregorian ISO dates; period_calendar selects month boundaries.

| Resource | Methods and actions |
|---|---|
| salary-profiles/ | GET list, POST create; GET {id}/; GET workspace-options/; GET {id}/history/; POST {id}/set-status/ |
| salary-agreements/ | GET list, POST new version; GET {id}/; POST {id}/close/ |
| teacher-class-salaries/ | GET list, POST class-specific version; POST bulk/ to apply one share to reviewed assigned classes; GET {id}/; PATCH {id}/ to edit an unfinalized agreement; POST {id}/close/ |
| payroll/ | GET list; GET {id}/; GET overview/; POST generate/; POST preview/ |
| payroll/{id}/ actions | POST recalculate/, submit/, return-to-draft/, approve/, cancel/, pay/, include-collections/, correct/; GET reconcile/, receipt/ |

POST teacher-class-salaries/bulk/ accepts profile, a nonempty distinct list of batches IDs, percentage, effective_from, optional nullable effective_to, and reason. Every batch must be an active, unarchived assignment of that teacher in the current institution. A matching start date updates that agreement; a later start date creates a version and closes the earlier overlapping version. All classes save atomically with the existing per-class audit, permissions, finalized-period protection, and combined-share validation. An error on any class rolls back the entire operation. The response contains count and agreements. Newly assigned classes are configured separately.

New tuition collections within an already approved payroll period appear as additional_earnings in list/detail responses and in payroll preview. The additional earnings review shows new receipts, net teacher shares after refunds, prior payments and the remaining payable. POST pay/ with include_new_collections=true and the reviewed expected_fingerprint atomically approves the additional receipt earnings and records a full or partial payment. Both payroll.approve and payroll.pay are required. Approvers without cash payment permission can use include-collections/ with expected_fingerprint, then cashiers can use the ordinary pay/ endpoint.

This explicit append workflow keeps previous contribution rows and salary payments unchanged, retains the previous approved snapshot in the audit history, and increments the payroll revision. It rejects stale reviews, duplicate cash requests, changed historical inputs, and amounts already scheduled through corrections. Refunds are included before calculating the new amount due. Collection dates still select the payroll month; later-month receipts belong to the later payroll. No database migration is required.
| salary-advances/ | GET list, POST issue; GET {id}/ |
| payroll-adjustments/ | GET list, POST bonus/deduction/recovery; GET {id}/; POST {id}/approve/, {id}/cancel/ |
| salary-payments/ | GET list; GET {id}/ |
| payroll-collections/ | GET list; GET {id}/; POST {id}/allocate/, {id}/adjust/ |
| payroll-reports/ | GET snapshots/summaries; export=csv&dataset=... for a protected CSV export |
| Existing payments/{id}/reverse/ | POST traceable refund/reversal/cancellation; requires fees.refund |

Filters include month, year, period_calendar, profile, employee category and currency where applicable. Payroll also filters status. Collections select actual collection dates and support unallocated=true. Advances show current balances; salary payment history selects actual disbursement dates.

Report datasets: payroll, class_earnings, fixed_salaries, percentage_salaries, outstanding, payments, advances, adjustments, categories and trend. Summaries are grouped by currency. Reporting never generates or recalculates payroll. Printable HTML statements include center branding, class/fixed earnings, adjustments and payment history. Print / Save PDF uses browser printing to preserve Unicode names and multi-page content.

Permissions enforced in backend endpoints and services:
payroll.view, payroll.create_agreements, payroll.update_agreements, payroll.generate, payroll.review, payroll.approve, payroll.pay, payroll.manage_advances, payroll.manage_adjustments, payroll.allocate_collections, payroll.correct, payroll.reports, payroll.export and payroll.print.
Teachers/students receive no payroll access by default. Refunds use the existing fees.refund permission.

### Migration and setup

From the repository root:

    Set-Location backend/back_end
    python manage.py migrate
    python manage.py check
    python manage.py test app.test_payroll app.test_billing_regressions --noinput
    Set-Location ../../frontend/front_end
    npm test
    npm run build

Reload the session after migration to hydrate the new administrator permissions. Grant custom payroll roles explicitly through Roles & Permissions. No new dependencies or environment variables are needed.

Migrations were exercised on isolated databases. The working db.sqlite3 and pre-existing settings changes were preserved.

Validation: 62 payroll tests and 27 existing billing regression tests passed in the focused payroll/billing suite. Frontend tests: 97 passed, including 17 payroll workflow tests. Targeted frontend lint and production build passed. Full Django suite: 268 tests, with two existing JWT refresh subtest errors. Existing refresh rotation calls OutstandingToken.objects while token_blacklist is absent from the existing configuration; payroll did not change that configuration.

Coverage includes the 27,500 AFN three-class Ahmad example alongside a 10,000 AFN fixed teacher and an 8,000 AFN receptionist, collection-date boundaries, partial/unpaid/discounted tuition, refunds, historical rates, rounding, versioned agreements, advances, recoveries, partial salary payments, duplicate requests, approval/cancellation/correction rules, tenant isolation and permissions.

### Created backend files

Paths relative to backend/back_end/:
- app/payroll_models.py
- app/payroll_permissions.py
- app/payroll_serializers.py
- app/payroll_views.py
- app/services/payroll_common.py
- app/services/payroll_collections.py
- app/services/payroll_service.py
- app/services/payroll_reporting.py
- app/templates/app/salary_receipt.html
- app/test_payroll.py
- app/migrations/0039_collection_based_payroll.py
- app/migrations/0040_payroll_permissions.py
- app/migrations/0041_collection_currency_snapshot.py
- app/migrations/0042_payroll_total_constraints.py

### Modified backend files

- app/models.py, app/admin.py, app/signals.py, app/rbac.py
- app/serializers.py, app/views.py
- app/services/billing_service.py
- app/enterprise_permissions.py, app/enterprise_serializers.py
- app/enterprise_services.py, app/enterprise_views.py, app/enterprise_urls.py
- app/enterprise_schema.py, app/ENTERPRISE_API.md

### Created frontend files

Under frontend/front_end/src/components/payroll/:
- PayrollPage.jsx, PayrollOverview.jsx, PayrollDetails.jsx
- PayrollForm.jsx, PayrollUI.jsx
- payrollForms.js, payrollApi.js, payrollUtils.js, payrollUtils.test.js

### Modified frontend files

Paths relative to frontend/front_end/:
- src/App.jsx
- src/routes/appRoutes.js
- src/components/navigation/navigationConfig.js
- src/components/shared/DataTable.jsx

- src/components/enterprise/BillingPage.jsx (explicit actual collection date)

Browser verification passed on an isolated database: desktop overview, independent 40%/50%/35% class shares, submission, approval, a 10,000 AFN partial payment against 27,500 AFN, remaining 17,500 AFN, salary agreement history and a 390px mobile layout. No runtime exceptions or failed API requests. Temporary browser fixtures and database were removed after verification.
