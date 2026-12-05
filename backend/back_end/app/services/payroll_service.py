"""Salary agreements, collection-based calculation, and immutable payroll snapshots."""
from datetime import date, timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from ..models import (
    Classes, ExpenseCategory, Expenses, Payment, PayrollAdjustment, PayrollContribution,
    PayrollRecord, SalaryAdvance, SalaryAgreement, SalaryPayment, SalaryProfile,
    TeacherClassSalaryAgreement, TuitionPaymentAdjustment, TuitionPaymentAllocation,
)
from .payroll_common import (
    ZERO, LOCKED, amount, audit, authorize, canonical, fail, fingerprint,
    lock_tenant, overlaps, period, require_reason,
)

POLICY = "collection_v1"
TOTAL_FIELDS = ("base_amount", "percentage_amount", "gross_amount", "bonus_amount",
                "deduction_amount", "recovery_amount", "correction_amount", "net_payable")


def _scope(actor, profile, permission):
    authorize(actor, profile.tenant_id, permission)
    lock_tenant(profile.tenant_id)
    # Lock the profile only: teacher and staff are nullable outer joins,
    # which PostgreSQL cannot include in an unrestricted FOR UPDATE lock.
    return SalaryProfile.objects.select_for_update(of=("self",)).select_related("teacher", "staff").get(pk=profile.pk, tenant_id=actor.tenant_id)


@transaction.atomic
def create_profile(*, actor, teacher=None, staff=None):
    authorize(actor, actor.tenant_id, "create_agreements")
    lock_tenant(actor.tenant_id)
    employee = teacher or staff
    if bool(teacher) == bool(staff) or not employee or employee.tenant_id != actor.tenant_id:
        fail("Select exactly one existing teacher or staff member in your institution.")
    lookup = {"teacher": teacher} if teacher else {"staff": staff}
    if SalaryProfile.objects.filter(**lookup).exists():
        fail("This employee already has a salary profile.")
    profile = SalaryProfile.objects.create(tenant_id=actor.tenant_id, created_by=actor, **lookup)
    audit(actor, profile, "profile_created", data={"employee": profile.employee_name})
    return profile


def _protect_periods(profile, start, end=None):
    if profile.payrolls.filter(status__in=LOCKED, period_end__gte=start, period_start__lte=end or date.max).exists():
        fail("This change overlaps a finalized payroll period. Use a future agreement or an explicit payroll correction.")


def _replace_prior(queryset, start, end):
    candidates = overlaps(queryset, start, end or date.max)
    old = list(candidates)
    for item in old:
        if item.effective_from >= start:
            fail("An agreement already covers these dates. Choose a later effective date or end the scheduled agreement explicitly.")
        queryset.filter(pk=item.pk).update(effective_to=start - timedelta(days=1))
    return [{"id": item.pk, "previous_end": item.effective_to, "new_end": start - timedelta(days=1)} for item in old]


@transaction.atomic
def configure_agreement(*, actor, profile, salary_type, effective_from, reason,
                        fixed_amount=0, currency="AFN", effective_to=None):
    permission = "update_agreements" if profile.agreements.exists() else "create_agreements"
    profile = _scope(actor, profile, permission)
    if salary_type not in SalaryAgreement.Type.values:
        fail("Choose fixed monthly or percentage compensation.")
    fixed = amount(fixed_amount)
    currency = currency.upper()
    if fixed < 0 or (salary_type == "percentage" and (fixed != ZERO or not profile.teacher_id)):
        fail("Only teachers may use percentage compensation, and it cannot include an automatic fixed salary.")
    if len(currency) != 3 or not currency.isalpha():
        fail("Use a three-letter salary currency.")
    if effective_to and effective_to < effective_from:
        fail("The agreement end date cannot precede its start date.")
    _protect_periods(profile, effective_from, effective_to)
    changed = _replace_prior(profile.agreements.all(), effective_from, effective_to)
    agreement = SalaryAgreement.objects.create(
        tenant_id=actor.tenant_id, created_by=actor, profile=profile, salary_type=salary_type,
        fixed_amount=fixed, currency=currency, effective_from=effective_from,
        effective_to=effective_to, reason=require_reason(reason),
    )
    audit(actor, profile, "salary_agreement_created", reason=reason,
          data={"agreement_id": agreement.pk, "closed_agreements": changed,
                "salary_type": salary_type, "amount": fixed, "effective_from": effective_from,
                "effective_to": effective_to, "currency": currency})
    return agreement


def _validate_class_share_total(queryset, share, effective_from, effective_to):
    others = list(overlaps(queryset, effective_from, effective_to or date.max))
    points = {effective_from} | {item.effective_from for item in others if item.effective_from >= effective_from}
    for point in points:
        if effective_to and point > effective_to:
            continue
        combined = sum((item.percentage for item in others if item.effective_from <= point and (not item.effective_to or item.effective_to >= point)), ZERO)
        if combined + share > 100:
            fail("The combined teacher shares for a class cannot exceed 100% on any effective date.")


@transaction.atomic
def configure_class_share(*, actor, profile, batch, percentage, effective_from, reason, effective_to=None):
    permission = "update_agreements" if profile.class_agreements.filter(batch=batch).exists() else "create_agreements"
    profile = _scope(actor, profile, permission)
    share = amount(percentage)
    if not profile.teacher_id or batch.tenant_id != actor.tenant_id:
        fail("Select a teacher and a class in your institution.")
    if share < 0 or share > 100:
        fail("Teacher percentages must be between 0 and 100.")
    if effective_to and effective_to < effective_from:
        fail("The class agreement end date cannot precede its start date.")
    _protect_periods(profile, effective_from, effective_to)
    changed = _replace_prior(profile.class_agreements.filter(batch=batch), effective_from, effective_to)
    _validate_class_share_total(
        TeacherClassSalaryAgreement.objects.filter(tenant_id=actor.tenant_id, batch=batch),
        share, effective_from, effective_to,
    )
    agreement = TeacherClassSalaryAgreement.objects.create(
        tenant_id=actor.tenant_id, created_by=actor, profile=profile, batch=batch,
        percentage=share, effective_from=effective_from, effective_to=effective_to,
        reason=require_reason(reason),
    )
    batch.teachers.add(profile.teacher)
    audit(actor, profile, "class_agreement_created", reason=reason,
          data={"agreement_id": agreement.pk, "batch_id": batch.pk, "percentage": share,
                "effective_from": effective_from, "effective_to": effective_to, "closed_agreements": changed})
    return agreement


@transaction.atomic
def update_class_share(*, actor, agreement, profile, batch, percentage, effective_from, reason, effective_to=None):
    profile = _scope(actor, profile, "update_agreements")
    agreement = TeacherClassSalaryAgreement.objects.select_for_update().get(pk=agreement.pk, tenant_id=actor.tenant_id)
    if agreement.profile_id != profile.pk or agreement.batch_id != batch.pk:
        fail("An existing class agreement must keep its teacher and class.")
    share = amount(percentage)
    if share < 0 or share > 100:
        fail("Teacher percentages must be between 0 and 100.")
    if effective_to and effective_to < effective_from:
        fail("The class agreement end date cannot precede its start date.")
    reason = require_reason(reason)
    _protect_periods(profile, agreement.effective_from, agreement.effective_to)
    _protect_periods(profile, effective_from, effective_to)
    others = TeacherClassSalaryAgreement.objects.filter(tenant_id=actor.tenant_id, batch=batch).exclude(pk=agreement.pk)
    if overlaps(others.filter(profile=profile), effective_from, effective_to or date.max).exists():
        fail("These dates overlap another percentage agreement for this teacher and class.")
    _validate_class_share_total(others, share, effective_from, effective_to)
    previous = {**_agreement_snapshot(agreement), "reason": agreement.reason}
    TeacherClassSalaryAgreement.objects.filter(pk=agreement.pk).update(
        percentage=share, effective_from=effective_from, effective_to=effective_to, reason=reason,
    )
    agreement.refresh_from_db()
    audit(actor, profile, "class_agreement_updated", reason=reason,
          data={"agreement_id": agreement.pk, "batch_id": batch.pk, "previous": previous,
                "current": {**_agreement_snapshot(agreement), "reason": reason}})
    return agreement


@transaction.atomic
def configure_class_shares(*, actor, profile, batches, percentage, effective_from, reason, effective_to=None):
    """Apply one share to the reviewed assignments in a single financial transaction."""
    profile = _scope(actor, profile, "view")
    if not profile.teacher_id:
        fail("Only teachers may have class percentages.")
    if not batches or len(batches) != len(set(batches)):
        fail("Select one or more distinct assigned classes.")
    assigned = list(profile.teacher.classes.filter(
        tenant_id=actor.tenant_id, pk__in=batches, is_active=True, is_archived=False,
    ).order_by("pk"))
    if len(assigned) != len(batches):
        fail("Some selected classes are no longer active or assigned to this teacher. Reopen the form to refresh the class list. No class percentages were changed.")
    reason = require_reason(reason)
    agreements = []
    for batch in assigned:
        # A same-date save corrects that version; a later date preserves its history.
        existing = profile.class_agreements.filter(batch=batch, effective_from=effective_from).first()
        values = dict(actor=actor, profile=profile, batch=batch, percentage=percentage,
                      effective_from=effective_from, effective_to=effective_to, reason=reason)
        try:
            agreement = (update_class_share(agreement=existing, **values) if existing
                         else configure_class_share(**values))
        except ValidationError as exc:
            detail = " ".join(str(item) for item in exc.detail) if isinstance(exc.detail, list) else str(exc.detail)
            raise ValidationError({"detail": f"{batch.name}: {detail} No class percentages were changed."}) from exc
        agreements.append(agreement)
    return agreements


@transaction.atomic
def close_agreement(*, actor, agreement, effective_to, reason):
    profile = _scope(actor, agreement.profile, "update_agreements")
    if effective_to < agreement.effective_from:
        fail("An agreement cannot end before it starts.")
    if agreement.effective_to and effective_to >= agreement.effective_to:
        fail("Use a new agreement to extend or change compensation.")
    _protect_periods(profile, effective_to + timedelta(days=1), agreement.effective_to)
    previous = agreement.effective_to
    type(agreement).objects.filter(pk=agreement.pk).update(effective_to=effective_to)
    audit(actor, profile, "agreement_closed", reason=require_reason(reason),
          data={"model": type(agreement).__name__, "id": agreement.pk, "old_end": previous, "new_end": effective_to})
    agreement.refresh_from_db()
    return agreement


@transaction.atomic
def set_profile_status(*, actor, profile, is_active, reason):
    profile = _scope(actor, profile, "update_agreements")
    if not is_active and profile.agreements.filter(Q(effective_to__isnull=True) | Q(effective_to__gte=timezone.localdate())).exists():
        fail("End the employee's active and scheduled salary agreements before deactivating the profile.")
    SalaryProfile.objects.filter(pk=profile.pk).update(is_active=is_active)
    audit(actor, profile, "profile_activated" if is_active else "profile_deactivated", reason=require_reason(reason))
    profile.refresh_from_db()
    return profile


def _on(agreements, day):
    found = [item for item in agreements if item.effective_from <= day and (item.effective_to is None or item.effective_to >= day)]
    if len(found) > 1:
        fail("Overlapping historical salary agreements require reconciliation.")
    return found[0] if found else None


def _agreement_snapshot(agreement):
    result = {"id": agreement.pk, "effective_from": agreement.effective_from, "effective_to": agreement.effective_to}
    if isinstance(agreement, SalaryAgreement):
        result.update(salary_type=agreement.salary_type, fixed_amount=agreement.fixed_amount, currency=agreement.currency)
    else:
        result.update(batch_id=agreement.batch_id, percentage=agreement.percentage)
    return canonical(result)


def _collection_line(profile, allocation, agreements, shares, *, adjustment=None):
    day = allocation.collection_date
    original = None
    if adjustment:
        original = PayrollContribution.objects.filter(
            payroll__profile=profile, payroll__status__in=["approved", "partially_paid", "paid"],
            allocation=allocation, payment_adjustment__isnull=True,
        ).select_related("agreement", "class_agreement").first()
    primary = original.agreement if original else _on(agreements, day)
    if not primary or primary.salary_type != "percentage":
        return None
    share = original.class_agreement if original else _on([item for item in shares if item.batch_id == allocation.batch_id], day)
    if not share:
        # Explicitly ended class agreements establish that no share is earned after departure.
        if not any(item.batch_id == allocation.batch_id for item in shares):
            fail(f"Configure a class percentage for {allocation.source_snapshot.get('batch_name', allocation.batch_id)} before calculating payroll.")
        return None
    if primary.currency != allocation.currency:
        fail(f"Receipt {allocation.payment.receipt_number} is in {allocation.currency}; the salary agreement is in {primary.currency}. Currency conversion must be explicit.")
    rate = original.percentage if original else share.percentage
    eligible = allocation.tuition_amount
    earnings = amount(eligible * rate / Decimal("100"))
    if adjustment:
        prior = allocation.adjustments.filter(
            Q(adjustment_date__lt=adjustment.adjustment_date) |
            Q(adjustment_date=adjustment.adjustment_date, pk__lt=adjustment.pk)
        ).aggregate(total=Sum("tuition_amount"))["total"] or ZERO
        eligible = -adjustment.tuition_amount
        # Cumulative rounding returns exactly the original share on a full refund.
        earnings = -(amount((prior + adjustment.tuition_amount) * rate / Decimal("100")) - amount(prior * rate / Decimal("100")))
    snapshot = {
        **allocation.source_snapshot, "allocation_id": allocation.pk,
        "agreement": original.snapshot.get("agreement") if original else _agreement_snapshot(primary),
        "class_agreement": original.snapshot.get("class_agreement") if original else _agreement_snapshot(share),
        "percentage": rate, "eligible_amount": eligible, "earnings": earnings,
        "transaction_date": adjustment.adjustment_date if adjustment else day,
        "kind": adjustment.kind if adjustment else "collection",
        "payment_adjustment_id": adjustment.pk if adjustment else None,
        "adjustment_reason": adjustment.reason if adjustment else "",
        "original_payroll_id": original.payroll_id if original else None,
    }
    return {
        "allocation_id": allocation.pk, "payment_adjustment_id": adjustment.pk if adjustment else None,
        "agreement_id": primary.pk, "class_agreement_id": share.pk,
        "collection_date": day, "transaction_date": adjustment.adjustment_date if adjustment else day,
        "eligible_amount": eligible, "percentage": rate, "earnings": earnings,
        "snapshot": canonical(snapshot),
    }


def calculate(profile, start, end, *, record=None):
    """Pure read calculation. Invoice academic dates never select eligible receipts."""
    agreements = list(profile.agreements.all().order_by("effective_from", "id"))
    shares = list(profile.class_agreements.all().order_by("effective_from", "id"))
    relevant = [item for item in agreements if item.effective_from <= end and (not item.effective_to or item.effective_to >= start)]
    currencies = {item.currency for item in relevant}
    base = ZERO
    segments = []
    for agreement in relevant:
        if agreement.salary_type != "fixed":
            continue
        first, last = max(start, agreement.effective_from), min(end, agreement.effective_to or end)
        days = (last - first).days + 1
        prorated = amount(agreement.fixed_amount * Decimal(days) / Decimal((end - start).days + 1))
        base += prorated
        segments.append({**_agreement_snapshot(agreement), "from": str(first), "to": str(last), "days": days, "earnings": str(prorated)})
    lines = []
    batches = {item.batch_id for item in shares}
    if profile.teacher_id:
        batches.update(profile.teacher.classes.filter(tenant_id=profile.tenant_id).values_list("id", flat=True))
    if profile.teacher_id and any(item.salary_type == "percentage" for item in relevant):
        unresolved = Payment.objects.filter(
            tenant_id=profile.tenant_id, payment_date__range=(start, end), tuition_allocation__isnull=True,
        ).filter(Q(invoice__batch_id__in=batches) | Q(enrollment__batch_id__in=batches) |
                 Q(invoice__batch__isnull=True, enrollment__isnull=True, invoice__enrollment__isnull=True))
        receipts = list(unresolved.values_list("receipt_number", flat=True)[:20])
        if receipts:
            fail({"unallocated_collections": receipts, "detail": "Review these receipt allocations before generating percentage payroll."})
        allocations = TuitionPaymentAllocation.objects.filter(
            tenant_id=profile.tenant_id, collection_date__range=(start, end), batch_id__in=batches,
        ).select_related("payment")
        for allocation in allocations.order_by("collection_date", "id"):
            line = _collection_line(profile, allocation, agreements, shares)
            if line:
                lines.append(line)
                currencies.add(allocation.currency)
    # A later refund applies even when the employee is now on a fixed agreement or inactive.
    refunds = TuitionPaymentAdjustment.objects.filter(
        tenant_id=profile.tenant_id, adjustment_date__range=(start, end), allocation__batch_id__in=batches,
    ).select_related("allocation__payment").order_by("adjustment_date", "id")
    excluded_refunds = []
    for adjustment in refunds:
        cancelled = profile.payrolls.filter(status="cancelled", period_start__lte=adjustment.allocation.collection_date, period_end__gte=adjustment.allocation.collection_date).first()
        if cancelled:
            excluded_refunds.append({"payment_adjustment_id": adjustment.pk, "source_payroll_id": cancelled.pk, "reason": "Original payroll period was explicitly cancelled; no teacher earning remains to reverse."})
            continue
        if adjustment.tuition_amount == 0:
            continue
        line = _collection_line(profile, adjustment.allocation, agreements, shares, adjustment=adjustment)
        if line:
            lines.append(line)
            currencies.add(adjustment.allocation.currency)
    additions = list(profile.adjustments.filter(
        status="approved", adjustment_date__range=(start, end),
    ).order_by("adjustment_date", "id"))
    currencies.update(item.currency for item in additions)
    if len(currencies) > 1:
        fail("A payroll cannot mix currencies. Configure matching agreements and collections; no implicit conversion is performed.")
    currency = next(iter(currencies), record.currency if record else "AFN")
    totals = {name: ZERO for name in TOTAL_FIELDS}
    totals["base_amount"] = amount(base)
    totals["percentage_amount"] = amount(sum((line["earnings"] for line in lines), ZERO))
    totals["gross_amount"] = totals["base_amount"] + totals["percentage_amount"]
    adjustment_rows = []
    for item in additions:
        if item.payroll_id and (not record or item.payroll_id != record.pk):
            fail("An adjustment is already assigned to a different payroll period.")
        field = {"bonus": "bonus_amount", "deduction": "deduction_amount", "recovery": "recovery_amount", "correction": "correction_amount"}[item.kind]
        totals[field] += item.amount
        adjustment_rows.append({"id": item.pk, "kind": item.kind, "amount": str(item.amount),
                                "reason": item.reason, "advance_id": item.advance_id,
                                "source_payroll_id": item.source_payroll_id, "date": str(item.adjustment_date)})
    before_recovery = totals["gross_amount"] + totals["bonus_amount"] - totals["deduction_amount"] + totals["correction_amount"]
    if totals["recovery_amount"] > max(before_recovery, ZERO):
        fail("Advance recovery exceeds available salary. Reduce the scheduled recovery before generating payroll.")
    totals["net_payable"] = amount(before_recovery - totals["recovery_amount"])
    class_groups = {}
    for line in lines:
        details = line["snapshot"]
        key = (details["batch_id"], str(line["percentage"]), line["class_agreement_id"])
        group = class_groups.setdefault(key, {
            "batch_id": details["batch_id"], "class_name": details["batch_name"],
            "percentage": str(line["percentage"]), "class_agreement_id": line["class_agreement_id"],
            "collected_tuition": ZERO, "refunded_tuition": ZERO, "eligible_revenue": ZERO,
            "earnings": ZERO, "students": set(),
        })
        if line["payment_adjustment_id"]:
            group["refunded_tuition"] -= line["eligible_amount"]
        else:
            group["collected_tuition"] += line["eligible_amount"]
        group["eligible_revenue"] += line["eligible_amount"]
        group["earnings"] += line["earnings"]
        group["students"].add(details["student_id"])
    breakdown = []
    for group in class_groups.values():
        group["contributing_students"] = len(group.pop("students"))
        breakdown.append(canonical(group))
    inputs = canonical({
        "policy": POLICY, "period_start": start, "period_end": end, "currency": currency,
        "rounding": "ROUND_HALF_UP, 2 decimals per collection; cumulative rounding for refunds",
        "fixed_policy": "Calendar-day proration for agreements effective for part of the payroll period",
        "percentage_policy": "Actual net tuition collected; collection date is authoritative, independent of invoice academic period",
        "agreements": [_agreement_snapshot(item) for item in relevant],
        "fixed_segments": segments, "contributions": lines, "class_breakdown": breakdown,
        "excluded_refund_adjustments": excluded_refunds,
        "adjustments": adjustment_rows, "totals": totals,
    })
    return {"totals": totals, "currency": currency, "snapshot": inputs,
            "fingerprint": fingerprint(inputs), "lines": lines,
            "adjustment_ids": [item.pk for item in additions]}


@transaction.atomic
def preview_payroll(*, actor, profile, month, year, period_calendar):
    authorize(actor, profile.tenant_id, "view")
    _, _, _, start, end = period(month, year, period_calendar)
    current = profile.payrolls.filter(period_start=start).first()
    calculation = calculate(profile, start, end, record=current)
    if current:
        paid = sum((item.amount for item in current.payments.all()), ZERO)
        calculation["payroll"] = {
            "id": current.pk, "status": current.status, "paid_amount": paid,
            "outstanding_amount": max(current.net_payable - paid, ZERO),
            "additional_earnings": additional_collection_earnings(current, calculation=calculation),
        }
    return canonical(calculation)


def _write_calculation(record, calculation, actor):
    record.contributions.all().delete()  # Draft-only; previous complete inputs are retained in audit events.
    PayrollContribution.objects.bulk_create([
        PayrollContribution(tenant_id=record.tenant_id, created_by=actor, payroll=record, **line)
        for line in calculation["lines"]
    ])
    PayrollAdjustment.objects.filter(pk__in=calculation["adjustment_ids"]).update(payroll=record)
    PayrollRecord.objects.filter(pk=record.pk).update(
        **calculation["totals"], currency=calculation["currency"],
        calculation_snapshot=calculation["snapshot"], input_fingerprint=calculation["fingerprint"],
        revision=record.revision,
    )
    record.refresh_from_db()
    return record


@transaction.atomic
def generate_payroll(*, actor, month, year, period_calendar, profile_ids=None, category=None, currency=None):
    authorize(actor, actor.tenant_id, "generate")
    lock_tenant(actor.tenant_id)
    month, year, calendar, start, end = period(month, year, period_calendar)
    queryset = SalaryProfile.objects.filter(tenant_id=actor.tenant_id).select_related("teacher", "staff")
    if profile_ids:
        queryset = queryset.filter(pk__in=profile_ids)
        if queryset.count() != len(set(profile_ids)):
            fail("One or more selected salary profiles do not belong to this institution.")
    if category:
        queryset = queryset.filter(teacher__isnull=(category == "staff"))
    created, existing = [], []
    for profile in queryset.order_by("pk"):
        previous = profile.payrolls.filter(period_start__lte=end, period_end__gte=start).first()
        if previous:
            if previous.period_start != start or previous.period_end != end or previous.period_calendar != calendar:
                fail("This payroll overlaps another calendar period. Review existing payroll before changing calendars.")
            if not currency or previous.currency == currency.upper():
                existing.append(previous)
            continue
        has_agreement = overlaps(profile.agreements.all(), start, end).exists()
        has_refund = TuitionPaymentAdjustment.objects.filter(
            tenant_id=actor.tenant_id, adjustment_date__range=(start, end),
            allocation__batch__salary_agreements__profile=profile,
        ).exists()
        has_adjustment = profile.adjustments.filter(status="approved", adjustment_date__range=(start, end)).exists()
        if not ((profile.is_active and has_agreement) or has_refund or has_adjustment):
            continue
        calculation = calculate(profile, start, end)
        if currency and calculation["currency"] != currency.upper():
            continue
        record = PayrollRecord.objects.create(
            tenant_id=actor.tenant_id, created_by=actor, profile=profile, month=month, year=year,
            period_calendar=calendar, period_start=start, period_end=end, currency=calculation["currency"],
            **calculation["totals"], input_fingerprint=calculation["fingerprint"],
            employee_snapshot={"name": profile.employee_name, "category": profile.category,
                               "position": profile.position, "department": profile.department,
                               "teacher_id": profile.teacher_id, "staff_id": profile.staff_id},
            calculation_snapshot=calculation["snapshot"],
        )
        _write_calculation(record, calculation, actor)
        audit(actor, profile, "generated", payroll=record, data={"revision": 1, "fingerprint": record.input_fingerprint})
        created.append(record)
    return created, existing


@transaction.atomic
def recalculate_payroll(*, actor, record, reason):
    _scope(actor, record.profile, "generate")
    record = PayrollRecord.objects.select_for_update().get(pk=record.pk, tenant_id=actor.tenant_id)
    if record.status != "draft":
        fail("Only Draft payroll can be recalculated. Finalized payroll requires an explicit correction.")
    calculation = calculate(record.profile, record.period_start, record.period_end, record=record)
    audit(actor, record.profile, "recalculated", payroll=record, reason=require_reason(reason),
          data={"previous_revision": record.revision, "previous_snapshot": record.calculation_snapshot,
                "new_fingerprint": calculation["fingerprint"]})
    record.revision += 1
    return _write_calculation(record, calculation, actor)


@transaction.atomic
def transition_payroll(*, actor, record, action, reason=""):
    permission = {"submit": "review", "return_to_draft": "review", "approve": "approve", "cancel": "correct"}.get(action)
    if not permission:
        fail("Invalid payroll action.")
    _scope(actor, record.profile, permission)
    record = PayrollRecord.objects.select_for_update().get(pk=record.pk, tenant_id=actor.tenant_id)
    previous = record.status
    fields = {}
    if action == "submit" and previous == "draft":
        target = "pending_review"
    elif action == "return_to_draft" and previous == "pending_review":
        target = "draft"
        require_reason(reason)
    elif action == "approve" and previous == "pending_review":
        current = calculate(record.profile, record.period_start, record.period_end, record=record)
        if current["fingerprint"] != record.input_fingerprint:
            fail("Collections or adjustments changed after generation. Return to Draft and explicitly recalculate before approval.")
        target = "paid" if record.net_payable == 0 else "approved"
        fields = {"approved_by": actor, "approved_at": timezone.now()}
    elif action == "cancel" and previous in ("draft", "pending_review", "approved"):
        require_reason(reason)
        allocations = record.contributions.filter(payment_adjustment__isnull=True).values_list("allocation_id", flat=True)
        if PayrollContribution.objects.filter(allocation_id__in=allocations, payment_adjustment__isnull=False,
                                               payroll__status__in=["approved", "partially_paid", "paid"]).exists():
            fail("This payroll has finalized refund adjustments in another period. Use an explicit correction.")
        if record.payments.exists() or record.corrections.exclude(status="cancelled").exists():
            fail("Payroll with payments or linked corrections cannot be cancelled.")
        target = "cancelled"
    else:
        fail(f"Cannot {action.replace('_', ' ')} payroll in status {previous}.")
    PayrollRecord.objects.filter(pk=record.pk).update(status=target, **fields)
    audit(actor, record.profile, action, payroll=record, reason=reason,
          data={"from": previous, "to": target, "fingerprint": record.input_fingerprint})
    record.refresh_from_db()
    return record


def advance_balances(advance):
    applied = advance.recoveries.filter(status="approved", payroll__status__in=["approved", "partially_paid", "paid"]).aggregate(total=Sum("amount"))["total"] or ZERO
    reserved = advance.recoveries.filter(status="approved").exclude(payroll__status__in=["approved", "partially_paid", "paid", "cancelled"]).aggregate(total=Sum("amount"))["total"] or ZERO
    remaining = advance.amount - applied
    return {"recovered": applied, "outstanding": remaining, "reserved": reserved,
            "available_to_schedule": remaining - reserved,
            "status": "recovered" if remaining == ZERO else ("partially_recovered" if applied > ZERO else "outstanding")}


def _expense(actor, *, title, cash, currency, day, method, reference, subcategory):
    category, _ = ExpenseCategory.objects.get_or_create(tenant_id=actor.tenant_id, name="Salary & Payroll")
    # Existing expenses are the sole source for cash outflows. Recovery creates no expense.
    return Expenses.objects.create(
        tenant_id=actor.tenant_id, created_by=actor, approved_by=actor, approval_date=timezone.now(),
        name=title[:200], title=title[:200], category=category, subcategory=subcategory,
        amount=cash, currency=currency, date=day, expense_date=day, payment_date=day,
        description=f"{method}; reference: {reference or '-'}",
        notes="Payroll-linked cash disbursement. Advance recovery is non-cash.",
    )


def _cash_input(cash, day, method):
    cash = amount(cash)
    if cash <= 0 or cash > Decimal("99999999.99"):
        fail("A positive cash amount within the existing expense system's limit is required.")
    if day > timezone.localdate():
        fail("A cash disbursement cannot be future-dated.")
    if method not in Payment.Method.values:
        fail("Choose an existing payment method.")
    return cash


def _collection_earnings_changes(record, calculation=None):
    if record.status not in ("approved", "partially_paid", "paid") or not record.profile.teacher_id:
        fail("Additional collection earnings require an approved teacher payroll.")
    calculation = calculation or calculate(record.profile, record.period_start, record.period_end, record=record)
    if calculation["currency"] != record.currency:
        fail("Review the currency discrepancy before adding new earnings.")
    stored = record.calculation_snapshot
    key = lambda line: (line["allocation_id"], line.get("payment_adjustment_id"))
    existing = {key(line): line for line in stored.get("contributions", [])}
    current = {key(line): line for line in calculation["lines"]}
    financial_fields = ("agreement_id", "class_agreement_id", "collection_date", "transaction_date",
                        "eligible_amount", "percentage", "earnings")
    for identity, line in existing.items():
        if identity not in current or canonical({name: line[name] for name in financial_fields}) != canonical(
                {name: current[identity][name] for name in financial_fields}):
            fail("Existing payroll inputs changed. Use Check source changes before recording an additional payment.")
    unchanged = ("base_amount", "bonus_amount", "deduction_amount", "recovery_amount", "correction_amount")
    if any(calculation["totals"][name] != getattr(record, name) for name in unchanged):
        fail("Salary or adjustment amounts changed. Use Check source changes before adding collection earnings.")
    lines = [line for line in calculation["lines"] if key(line) not in existing]
    earnings = amount(sum((line["earnings"] for line in lines), ZERO))
    if calculation["totals"]["net_payable"] - record.net_payable != earnings:
        fail("The new receipts do not reconcile with this payroll. Review source changes.")
    if earnings < ZERO:
        fail("Refunds reduced this payroll. Use Check source changes to review the amount to recover.")
    if earnings > ZERO and record.corrections.exclude(status="cancelled").exists():
        fail("A correction already covers changes to this payroll. Complete or cancel it before adding these earnings.")
    paid = sum((item.amount for item in record.payments.all()), ZERO)
    return {"calculation": calculation, "lines": lines, "amount": earnings,
            "payable_amount": max(calculation["totals"]["net_payable"] - paid, ZERO),
            "fingerprint": fingerprint({"payroll": record.pk, "revision": record.revision,
                                        "inputs": calculation["fingerprint"], "paid": paid})}


def additional_collection_earnings(record, *, calculation=None):
    paid = sum((item.amount for item in record.payments.all()), ZERO)
    result = {"amount": ZERO, "payable_amount": max(record.net_payable - paid, ZERO),
              "receipt_count": 0, "rows": [], "fingerprint": "", "error": None}
    if (record.status not in ("approved", "partially_paid", "paid") or not record.profile.teacher_id
            or not any(item.get("salary_type") == "percentage"
                       for item in record.calculation_snapshot.get("agreements", []))):
        return canonical(result)
    try:
        changes = _collection_earnings_changes(record, calculation)
    except ValidationError as failure:
        result["error"] = failure.detail
        return canonical(result)
    if changes["amount"] > ZERO:
        result.update({name: changes[name] for name in ("amount", "payable_amount", "fingerprint")})
        result["receipt_count"] = sum(not line["payment_adjustment_id"] for line in changes["lines"])
        result["rows"] = [{**line["snapshot"], "eligible_amount": line["eligible_amount"],
                           "percentage": line["percentage"], "earnings": line["earnings"]}
                          for line in changes["lines"]]
    return canonical(result)


@transaction.atomic
def include_collection_earnings(*, actor, record, expected_fingerprint, payment_date=None):
    _scope(actor, record.profile, "approve")
    record = PayrollRecord.objects.select_for_update().select_related("profile").get(pk=record.pk, tenant_id=actor.tenant_id)
    changes = _collection_earnings_changes(record)
    if changes["amount"] <= ZERO:
        fail("There are no new collection earnings to add. Refresh this payroll to see the latest balance.")
    if not expected_fingerprint or changes["fingerprint"] != expected_fingerprint:
        fail("Collections or payments changed after this review. Refresh the payroll and review the latest amount.")
    if payment_date and any(line["transaction_date"] > payment_date for line in changes["lines"]):
        fail("The salary payment date cannot be earlier than the newly included collection or refund dates.")
    calculation = changes["calculation"]
    previous_snapshot = record.calculation_snapshot
    snapshot = canonical(calculation["snapshot"])
    snapshot["contributions"] = previous_snapshot.get("contributions", []) + canonical(changes["lines"])
    snapshot["additional_collection_batches"] = previous_snapshot.get("additional_collection_batches", []) + [{
        "revision": record.revision + 1, "approved_by": actor.pk, "approved_at": timezone.now().isoformat(),
        "amount": str(changes["amount"]), "receipt_count": sum(not line["payment_adjustment_id"] for line in changes["lines"]),
    }]
    PayrollContribution.objects.bulk_create([
        PayrollContribution(tenant_id=actor.tenant_id, created_by=actor, payroll=record, **line)
        for line in changes["lines"]
    ])
    paid = sum((item.amount for item in record.payments.all()), ZERO)
    PayrollRecord.objects.filter(pk=record.pk).update(
        **calculation["totals"], calculation_snapshot=snapshot,
        input_fingerprint=calculation["fingerprint"], revision=record.revision + 1,
        status="paid" if paid >= calculation["totals"]["net_payable"] else ("partially_paid" if paid > ZERO else "approved"),
    )
    audit(actor, record.profile, "additional_earnings_approved", payroll=record,
          reason="New tuition collections after payroll approval.",
          data={"amount": changes["amount"], "previous_revision": record.revision,
                "previous_snapshot": previous_snapshot, "new_fingerprint": calculation["fingerprint"],
                "allocation_ids": [line["allocation_id"] for line in changes["lines"]]})
    record.refresh_from_db()
    return record


@transaction.atomic
def record_salary_payment(*, actor, record, amount_paid, payment_date, payment_method,
                          idempotency_key, reference_number="", notes="", include_new_collections=False, expected_fingerprint=""):
    _scope(actor, record.profile, "pay")
    record = PayrollRecord.objects.select_for_update().get(pk=record.pk, tenant_id=actor.tenant_id)
    cash = _cash_input(amount_paid, payment_date, payment_method)
    previous = SalaryPayment.objects.filter(idempotency_key=idempotency_key).first()
    if previous:
        if (previous.tenant_id, previous.payroll_id, previous.amount, previous.payment_date,
            previous.payment_method, previous.reference_number, previous.notes) != (
                actor.tenant_id, record.pk, cash, payment_date, payment_method, reference_number, notes):
            fail("This request identifier was used for different salary payment details.")
        return previous
    if include_new_collections:
        record = include_collection_earnings(actor=actor, record=record,
                                            expected_fingerprint=expected_fingerprint, payment_date=payment_date)
    if record.status not in ("approved", "partially_paid"):
        fail("Salary payments require Approved or Partially Paid payroll.")
    paid = record.payments.aggregate(total=Sum("amount"))["total"] or ZERO
    if cash > record.net_payable - paid:
        fail("The payment exceeds the outstanding salary.")
    if payment_date < record.period_start:
        fail("Payments before the payroll period must be recorded as salary advances.")
    expense = _expense(actor, title=f"Salary: {record.employee_snapshot['name']} ({record.month}/{record.year})",
                       cash=cash, currency=record.currency, day=payment_date, method=payment_method,
                       reference=reference_number, subcategory="salary_payment")
    payment = SalaryPayment.objects.create(
        tenant_id=actor.tenant_id, created_by=actor, payroll=record, amount=cash,
        payment_date=payment_date, payment_method=payment_method, idempotency_key=idempotency_key,
        reference_number=reference_number, notes=notes, expense=expense,
    )
    target = "paid" if paid + cash == record.net_payable else "partially_paid"
    PayrollRecord.objects.filter(pk=record.pk).update(status=target)
    audit(actor, record.profile, "salary_paid", payroll=record,
          data={"payment_id": payment.pk, "amount": cash, "payment_date": payment_date, "expense_id": expense.pk, "status": target})
    return payment


@transaction.atomic
def issue_advance(*, actor, profile, amount_paid, advance_date, payment_method, reason,
                  idempotency_key, currency="AFN", reference_number=""):
    profile = _scope(actor, profile, "manage_advances")
    cash = _cash_input(amount_paid, advance_date, payment_method)
    reason = require_reason(reason)
    currency = currency.upper()
    if len(currency) != 3 or not currency.isalpha():
        fail("Use a three-letter advance currency.")
    previous = SalaryAdvance.objects.filter(idempotency_key=idempotency_key).first()
    if previous:
        if (previous.tenant_id, previous.profile_id, previous.amount, previous.advance_date,
            previous.payment_method, previous.currency, previous.reason, previous.reference_number) != (
                actor.tenant_id, profile.pk, cash, advance_date, payment_method, currency, reason, reference_number):
            fail("This request identifier was used for different advance details.")
        return previous
    expense = _expense(actor, title=f"Salary advance: {profile.employee_name}", cash=cash, currency=currency,
                       day=advance_date, method=payment_method, reference=reference_number, subcategory="salary_advance")
    advance = SalaryAdvance.objects.create(
        tenant_id=actor.tenant_id, created_by=actor, profile=profile, amount=cash, currency=currency,
        advance_date=advance_date, payment_method=payment_method, reason=reason,
        reference_number=reference_number, idempotency_key=idempotency_key, expense=expense,
    )
    audit(actor, profile, "advance_issued", reason=reason, data={"advance_id": advance.pk, "amount": cash, "expense_id": expense.pk})
    return advance


def _ensure_open_target(profile, day):
    if profile.payrolls.filter(period_start__lte=day, period_end__gte=day, status__in=LOCKED).exists():
        fail("The target payroll period is finalized. Select an open future period.")


@transaction.atomic
def create_adjustment(*, actor, profile, kind, amount_paid, currency, adjustment_date, reason, advance=None):
    profile = _scope(actor, profile, "manage_advances" if kind == "recovery" else "manage_adjustments")
    if kind not in ("bonus", "deduction", "recovery"):
        fail("Use the explicit correction endpoint for changes to finalized payroll.")
    cash = amount(amount_paid)
    if cash <= 0:
        fail("The adjustment amount must be positive.")
    _ensure_open_target(profile, adjustment_date)
    currency = currency.upper()
    if len(currency) != 3 or not currency.isalpha():
        fail("Use a three-letter adjustment currency.")
    if kind == "recovery":
        if not advance or advance.profile_id != profile.pk or advance.tenant_id != actor.tenant_id or advance.currency != currency:
            fail("Select this employee's advance in the same currency.")
        if adjustment_date < advance.advance_date or cash > advance_balances(advance)["available_to_schedule"]:
            fail("Recovery exceeds the available advance balance or precedes the advance.")
    elif advance:
        fail("Only advance recoveries may reference an advance.")
    adjustment = PayrollAdjustment.objects.create(
        tenant_id=actor.tenant_id, created_by=actor, profile=profile, kind=kind, amount=cash,
        currency=currency, adjustment_date=adjustment_date, reason=require_reason(reason), advance=advance,
    )
    audit(actor, profile, "adjustment_created", reason=reason, data={"adjustment_id": adjustment.pk, "kind": kind, "amount": cash})
    return adjustment


@transaction.atomic
def transition_adjustment(*, actor, adjustment, action, reason=""):
    cancellation_permission = "correct" if adjustment.kind == "correction" else ("manage_advances" if adjustment.kind == "recovery" else "manage_adjustments")
    _scope(actor, adjustment.profile, "approve" if action == "approve" else cancellation_permission)
    adjustment = PayrollAdjustment.objects.select_for_update().get(pk=adjustment.pk, tenant_id=actor.tenant_id)
    if adjustment.payroll_id and adjustment.payroll.is_locked:
        fail("Adjustments included in finalized payroll cannot change. Use a correction.")
    _ensure_open_target(adjustment.profile, adjustment.adjustment_date)
    if action == "approve" and adjustment.status == "pending":
        if adjustment.kind == "correction":
            source = adjustment.source_payroll
            live = calculate(source.profile, source.period_start, source.period_end, record=source)
            approved = source.corrections.filter(status="approved").aggregate(total=Sum("amount"))["total"] or ZERO
            expected = amount(live["totals"]["net_payable"] - source.net_payable - approved)
            if live["currency"] != adjustment.currency or expected != adjustment.amount:
                fail("Source records changed after this correction was requested. Cancel it and request a reconciled correction before approval.")
        if adjustment.advance_id and adjustment.amount > advance_balances(adjustment.advance)["available_to_schedule"]:
            fail("Recovery exceeds the available advance balance.")
        fields = {"status": "approved", "approved_by": actor, "approved_at": timezone.now()}
    elif action == "cancel" and adjustment.status in ("pending", "approved"):
        require_reason(reason)
        fields = {"status": "cancelled"}
    else:
        fail("Invalid adjustment status transition.")
    PayrollAdjustment.objects.filter(pk=adjustment.pk).update(**fields)
    audit(actor, adjustment.profile, f"adjustment_{action}", reason=reason, data={"adjustment_id": adjustment.pk})
    adjustment.refresh_from_db()
    return adjustment


def reconciliation(record):
    current = calculate(record.profile, record.period_start, record.period_end, record=record)
    accounted = record.corrections.exclude(status="cancelled").aggregate(total=Sum("amount"))["total"] or ZERO
    delta = amount(current["totals"]["net_payable"] - record.net_payable - accounted)
    return {"current": current, "previous_net": record.net_payable, "corrections_recorded": accounted, "unadjusted_difference": delta}


@transaction.atomic
def create_correction(*, actor, record, adjustment_date, reason):
    _scope(actor, record.profile, "correct")
    record = PayrollRecord.objects.select_for_update().get(pk=record.pk, tenant_id=actor.tenant_id)
    if record.status not in ("approved", "partially_paid", "paid"):
        fail("Corrections are available only for finalized payroll. Draft payroll has an explicit recalculation workflow.")
    if adjustment_date <= record.period_end:
        fail("A correction must target a later open payroll period.")
    _ensure_open_target(record.profile, adjustment_date)
    result = reconciliation(record)
    if result["unadjusted_difference"] == ZERO:
        fail("There is no unadjusted difference in this payroll's source records.")
    current = result["current"]
    if current["currency"] != record.currency:
        fail("Correct the currency discrepancy before requesting a financial adjustment.")
    correction = PayrollAdjustment.objects.create(
        tenant_id=actor.tenant_id, created_by=actor, profile=record.profile, kind="correction",
        amount=result["unadjusted_difference"], currency=record.currency,
        adjustment_date=adjustment_date, reason=require_reason(reason), source_payroll=record,
        source_fingerprint=fingerprint({"inputs": current["fingerprint"], "accounted": result["corrections_recorded"]}),
        correction_snapshot=canonical(result),
    )
    audit(actor, record.profile, "correction_requested", payroll=record, reason=reason,
          data={"adjustment_id": correction.pk, "amount": correction.amount, "target_date": adjustment_date,
                "source_snapshot": current["snapshot"]})
    return correction
