from calendar import monthrange
from datetime import date
from decimal import Decimal, InvalidOperation
from hashlib import sha256
import json

from django.db import transaction
from django.db.models import IntegerField, Max, Sum
from django.db.models.functions import Cast, Substr
from django.utils import timezone

from ..models import Enrollment, EnrollmentBillingProfile, FeePlan, Invoice, Notification, Payment, StudentLedgerEntry, Students, Tenant
from ..shamsi import CALENDAR_GREGORIAN, CALENDAR_SHAMSI, get_module_calendar, shamsi_month_length, to_gregorian, to_shamsi
from ..student_eligibility import active_enrollment_q, is_active_enrollment
from .notification_service import notify_admins, send_notification


def lock_billing_tenant(tenant_id):
    if tenant_id is None:
        raise ValueError("An institution is required for billing.")
    Tenant.objects.select_for_update().get(pk=tenant_id)


@transaction.atomic
def next_reference(prefix, tenant_id, model, field_name):
    lock_billing_tenant(tenant_id)
    base = f"{prefix}-{timezone.localdate():%Y%m}-{tenant_id}"
    last = model.objects.filter(**{f"{field_name}__startswith": f"{base}-"}).aggregate(
        sequence=Max(Cast(Substr(field_name, len(base) + 2), IntegerField()))
    )["sequence"] or 0
    return f"{base}-{last + 1:05d}"


def money(value):
    try:
        result = Decimal(str(value or 0))
        if not result.is_finite() or abs(result) > Decimal("99999999.99"):
            raise ValueError("Amount must be a finite number within the supported range.")
        return result.quantize(Decimal("0.01"))
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValueError("Amount must be a finite number within the supported range.") from exc


def billing_period_for_date(tenant, value=None, module="invoices"):
    value = value or timezone.localdate()
    calendar = get_module_calendar(tenant, module)
    if calendar == CALENDAR_SHAMSI:
        year, month, _ = to_shamsi(value)
    else:
        year, month = value.year, value.month
    return month, year, calendar


def validate_period(month, year, period_calendar=None):
    try:
        month, year = int(month), int(year)
    except (TypeError, ValueError) as exc:
        raise ValueError("A valid billing month and year are required.") from exc
    calendar = period_calendar or (CALENDAR_SHAMSI if 1200 <= year <= 1700 else CALENDAR_GREGORIAN)
    if calendar not in (CALENDAR_GREGORIAN, CALENDAR_SHAMSI) or not 1 <= month <= 12:
        raise ValueError("Invalid billing calendar or month.")
    if calendar == CALENDAR_SHAMSI and not 1200 <= year <= 1700:
        raise ValueError("Shamsi invoice year must be between 1200 and 1700.")
    if calendar == CALENDAR_GREGORIAN and not 2000 <= year <= 9998:
        raise ValueError("Gregorian invoice year must be between 2000 and 9998.")
    return month, year, calendar


def invoice_period(invoice):
    if invoice.period_start and invoice.period_end:
        return invoice.period_start, invoice.period_end
    month, year, calendar = validate_period(invoice.billing_month, invoice.billing_year, invoice.period_calendar or None)
    return period_start_date(month, year, calendar), period_end_date(month, year, calendar)


def ensure_no_overlapping_invoice(enrollment, month, year, start, end):
    previous = Invoice.objects.filter(tenant=enrollment.tenant, enrollment=enrollment).exclude(
        status=Invoice.Status.CANCELLED
    ).exclude(billing_month=month, billing_year=year)
    for invoice in previous:
        other_start, other_end = invoice_period(invoice)
        if other_start <= end and other_end >= start:
            raise ValueError(f"Invoice {invoice.invoice_number} already covers part of this billing period. Review its calendar and dates before generating another invoice.")


def ledger_balance(student):
    previous = StudentLedgerEntry.objects.filter(student=student).order_by("-transaction_date", "-created_at", "-id").first()
    return money(previous.balance if previous else 0)


@transaction.atomic
def write_ledger_entry(*, tenant, student, transaction_type, description, debit=0, credit=0, invoice=None, payment=None, reference_number="", user=None):
    lock_billing_tenant(tenant.pk)
    Students.objects.select_for_update().get(pk=student.pk, tenant=tenant)
    debit = money(debit)
    credit = money(credit)
    balance = ledger_balance(student) + debit - credit
    return StudentLedgerEntry.objects.create(
        tenant=tenant,
        student=student,
        invoice=invoice,
        payment=payment,
        transaction_date=timezone.localdate(),
        transaction_type=transaction_type,
        description=description,
        debit=debit,
        credit=credit,
        balance=balance,
        reference_number=reference_number,
        created_by=user,
    )


def resolve_fee_plan(enrollment):
    if enrollment.batch_id:
        batch_plan = FeePlan.objects.filter(
            tenant=enrollment.tenant,
            batch=enrollment.batch,
            is_active=True,
        ).order_by("-created_at").first()
        if batch_plan:
            return batch_plan

    if not enrollment.course_id:
        return None

    batch_plan = FeePlan.objects.filter(
        tenant=enrollment.tenant,
        course=enrollment.course,
        batch=enrollment.batch,
        is_active=True,
    ).order_by("-created_at").first()
    if batch_plan:
        return batch_plan
    return FeePlan.objects.filter(
        tenant=enrollment.tenant,
        course=enrollment.course,
        batch__isnull=True,
        is_active=True,
    ).order_by("-created_at").first()


def profile_values_from_plan(plan):
    return {
        "fee_plan": plan,
        "fee_plan_name": str(plan),
        "monthly_fee": money(plan.monthly_fee),
        "registration_fee": money(plan.registration_fee),
        "material_fee": money(plan.material_fee),
        "exam_fee": money(plan.exam_fee),
        "discount_allowed": money(plan.discount_allowed),
        "currency": plan.currency,
        "billing_cycle": plan.billing_cycle,
        "due_day": plan.due_day,
        "late_fee_amount": money(plan.late_fee_amount),
        "grace_period_days": plan.grace_period_days,
    }


def sync_billing_profile_to_current_plan(profile):
    plan = resolve_fee_plan(profile.enrollment)
    if not plan:
        return profile, False

    values = profile_values_from_plan(plan)
    changed = False
    for field, value in values.items():
        current = getattr(profile, field)
        if field == "fee_plan":
            if current_id := getattr(current, "id", None):
                if current_id == value.id:
                    continue
            elif not value:
                continue
        elif current == value:
            continue
        setattr(profile, field, value)
        changed = True

    if changed:
        profile.save(update_fields=[*values.keys(), "updated_at"])
    return profile, changed


@transaction.atomic
def get_or_create_billing_profile(enrollment, user=None):
    lock_billing_tenant(enrollment.tenant_id)
    Enrollment.objects.select_for_update().get(pk=enrollment.pk, tenant_id=enrollment.tenant_id)
    profile = EnrollmentBillingProfile.objects.filter(enrollment=enrollment).select_related("fee_plan").first()
    if profile:
        profile, _ = sync_billing_profile_to_current_plan(profile)
        return profile
    plan = resolve_fee_plan(enrollment)
    if not plan:
        return None
    return EnrollmentBillingProfile.objects.create(
        tenant=enrollment.tenant, enrollment=enrollment, **profile_values_from_plan(plan),
        billing_start_date=enrollment.enrollment_date or timezone.localdate(), created_by=user,
    )


def discount_for(profile, base_amount):
    if not profile or profile.discount_type == EnrollmentBillingProfile.DiscountType.NONE:
        return Decimal("0.00")
    amount = money(profile.discount_amount)
    if profile.discount_type == EnrollmentBillingProfile.DiscountType.PERCENTAGE:
        amount = (base_amount * amount / Decimal("100")).quantize(Decimal("0.01"))
    allowed = money(profile.discount_allowed)
    return min(amount, allowed) if allowed > 0 else amount


def period_start_date(month, year, period_calendar=None):
    if period_calendar == CALENDAR_SHAMSI:
        return to_gregorian(year, month, 1)
    return date(year, month, 1)


def period_end_date(month, year, period_calendar=None):
    if period_calendar == CALENDAR_SHAMSI:
        return to_gregorian(year, month, shamsi_month_length(year, month))
    return date(year, month, monthrange(year, month)[1])


def due_date_for(profile, month, year, due_date=None, period_calendar=None):
    if due_date:
        return due_date
    if period_calendar == CALENDAR_SHAMSI:
        day = min(int(profile.due_day or 5), shamsi_month_length(year, month))
        return to_gregorian(year, month, day)
    day = min(int(profile.due_day or 5), monthrange(year, month)[1])
    return date(year, month, day)


def previous_balance_for(enrollment, month, year):
    return (
        Invoice.objects.filter(enrollment=enrollment)
        .exclude(status__in=[Invoice.Status.PAID, Invoice.Status.CANCELLED])
        .exclude(billing_month=month, billing_year=year)
        .aggregate(total=Sum("balance"))["total"]
        or Decimal("0.00")
    )


def invoice_totals(profile, month, year, period_calendar=None, due_date=None, existing_invoice=None):
    monthly_fee = money(profile.monthly_fee)
    one_time = Decimal("0.00")
    has_prior_invoice = (
        Invoice.objects.filter(enrollment=profile.enrollment)
        .exclude(status=Invoice.Status.CANCELLED)
        .exclude(billing_month=month, billing_year=year)
        .exists()
    )
    if not has_prior_invoice:
        one_time = money(profile.registration_fee)
    base = monthly_fee + one_time + money(profile.material_fee) + money(profile.exam_fee)
    discount = discount_for(profile, base)
    if existing_invoice:
        approved = StudentLedgerEntry.objects.filter(
            invoice=existing_invoice,
            transaction_type__in=[StudentLedgerEntry.TransactionType.DISCOUNT_APPLIED, StudentLedgerEntry.TransactionType.SCHOLARSHIP_APPLIED],
        ).aggregate(total=Sum("credit"))["total"] or Decimal("0.00")
        discount += approved
    discount = min(max(discount, Decimal("0.00")), base)
    previous = Decimal("0.00")
    today = timezone.localdate()
    late_fee = Decimal("0.00")
    planned_due = due_date_for(profile, month, year, due_date=due_date, period_calendar=period_calendar)
    if today > planned_due and (today - planned_due).days > int(profile.grace_period_days or 0):
        late_fee = money(profile.late_fee_amount)
    total = money(base - discount + late_fee)
    return {
        "monthly_fee": monthly_fee,
        "amount": base,
        "discount": discount,
        "previous_balance": previous,
        "late_fee": late_fee,
        "total_amount": total,
        "final_amount": total,
        "balance": total,
    }


def should_skip_invoice_for_cycle(profile, month, year):
    if profile.billing_cycle != FeePlan.BillingCycle.BATCH:
        return False
    return (
        Invoice.objects.filter(enrollment=profile.enrollment)
        .exclude(billing_month=month, billing_year=year)
        .exclude(status=Invoice.Status.CANCELLED)
        .exists()
    )


def update_unpaid_invoice_totals(invoice, totals, due_date, user=None):
    if invoice.status in [Invoice.Status.CANCELLED, Invoice.Status.PAID] or money(invoice.paid_amount) > 0:
        return False

    old_final = money(invoice.final_amount)
    new_final = money(totals["final_amount"])
    changed = (
        old_final != new_final
        or money(invoice.balance) != money(totals["balance"])
        or money(invoice.monthly_fee) != money(totals["monthly_fee"])
        or money(invoice.amount) != money(totals["amount"])
        or money(invoice.discount) != money(totals["discount"])
        or money(invoice.late_fee) != money(totals["late_fee"])
        or money(invoice.previous_balance) != money(totals["previous_balance"])
        or invoice.due_date != due_date
    )
    if not changed:
        return False

    invoice.monthly_fee = totals["monthly_fee"]
    invoice.amount = totals["amount"]
    invoice.discount = totals["discount"]
    invoice.previous_balance = totals["previous_balance"]
    invoice.late_fee = totals["late_fee"]
    invoice.total_amount = totals["total_amount"]
    invoice.final_amount = totals["final_amount"]
    invoice.balance = totals["balance"]
    invoice.due_date = due_date
    invoice.status = Invoice.Status.PENDING if invoice.balance > 0 else Invoice.Status.PAID
    invoice.save(update_fields=[
        "monthly_fee",
        "amount",
        "discount",
        "previous_balance",
        "late_fee",
        "total_amount",
        "final_amount",
        "balance",
        "due_date",
        "status",
        "updated_at",
    ])

    difference = new_final - old_final
    if difference > 0:
        write_ledger_entry(
            tenant=invoice.tenant,
            student=invoice.student,
            invoice=invoice,
            transaction_type=StudentLedgerEntry.TransactionType.INVOICE_UPDATED,
            description=f"Invoice {invoice.invoice_number} updated",
            debit=difference,
            reference_number=invoice.invoice_number,
            user=user,
        )
    elif difference < 0:
        write_ledger_entry(
            tenant=invoice.tenant,
            student=invoice.student,
            invoice=invoice,
            transaction_type=StudentLedgerEntry.TransactionType.INVOICE_UPDATED,
            description=f"Invoice {invoice.invoice_number} updated",
            credit=abs(difference),
            reference_number=invoice.invoice_number,
            user=user,
        )
    return True


@transaction.atomic
def generate_invoice_for_profile(*, profile, month, year, user=None, due_date=None, period_calendar=None):
    lock_billing_tenant(profile.tenant_id)
    profile = EnrollmentBillingProfile.objects.select_for_update(of=("self",)).select_related("enrollment__student__user", "enrollment__course", "enrollment__batch", "fee_plan").get(pk=profile.pk)
    if not is_active_enrollment(profile.enrollment):
        return None, False
    if profile.billing_status != EnrollmentBillingProfile.Status.ACTIVE:
        return None, False
    month, year, period_calendar = validate_period(month, year, period_calendar)
    profile, _ = sync_billing_profile_to_current_plan(profile)
    period_start = period_start_date(month, year, period_calendar)
    period_end = period_end_date(month, year, period_calendar)
    if profile.billing_start_date and profile.billing_start_date > period_end:
        return None, False
    if profile.billing_end_date and profile.billing_end_date < period_start:
        return None, False
    if should_skip_invoice_for_cycle(profile, month, year):
        return None, False

    enrollment = profile.enrollment
    ensure_no_overlapping_invoice(enrollment, month, year, period_start, period_end)
    existing = Invoice.objects.filter(tenant=enrollment.tenant, enrollment=enrollment, billing_month=month, billing_year=year).first()
    if existing and (existing.status in [Invoice.Status.PAID, Invoice.Status.CANCELLED] or existing.paid_amount > 0):
        return existing, False
    invoice_due_date = existing.due_date if existing and due_date is None else due_date_for(profile, month, year, due_date, period_calendar=period_calendar)
    totals = invoice_totals(profile, month, year, period_calendar=period_calendar, due_date=invoice_due_date, existing_invoice=existing)
    invoice, created = Invoice.objects.get_or_create(
        tenant=enrollment.tenant,
        enrollment=enrollment,
        billing_month=month,
        billing_year=year,
        defaults={
            "invoice_number": next_reference("INV", enrollment.tenant_id, Invoice, "invoice_number"),
            "student": enrollment.student,
            "course": enrollment.course,
            "batch": enrollment.batch,
            "month": month,
            "year": year,
            "period_calendar": period_calendar,
            "period_start": period_start,
            "period_end": period_end,
            "status": Invoice.Status.PAID if totals["balance"] == 0 else Invoice.Status.PENDING,
            "due_date": invoice_due_date,
            "created_by": user,
            **totals,
        },
    )
    if not created:
        updated = update_unpaid_invoice_totals(invoice, totals, invoice_due_date, user=user)
        return invoice, updated
    if created:
        write_ledger_entry(
            tenant=invoice.tenant,
            student=invoice.student,
            invoice=invoice,
            transaction_type=StudentLedgerEntry.TransactionType.INVOICE_GENERATED,
            description=f"{invoice.course.name if invoice.course_id else 'Course'} invoice {month:02d}/{year}",
            debit=invoice.final_amount - totals["late_fee"],
            reference_number=invoice.invoice_number,
            user=user,
        )
        if totals["late_fee"] > 0:
            write_ledger_entry(
                tenant=invoice.tenant,
                student=invoice.student,
                invoice=invoice,
                transaction_type=StudentLedgerEntry.TransactionType.LATE_FEE_ADDED,
                description=f"Late fee added to {invoice.invoice_number}",
                debit=totals["late_fee"],
                reference_number=invoice.invoice_number,
                user=user,
            )
        recipients = [invoice.student.user] if invoice.student_id and invoice.student.user_id else []
        send_notification(
            tenant=invoice.tenant,
            recipients=recipients,
            notification_type=Notification.NotificationType.FEE_DUE,
            title="New fee invoice",
            message=f"Invoice {invoice.invoice_number} is due on {invoice.due_date} with balance {invoice.balance}.",
            metadata={"invoice_id": invoice.id},
            created_by=user,
            dedupe_key=f"student-invoice:{invoice.id}:generated",
        )
        notify_admins(
            tenant=invoice.tenant,
            notification_type=Notification.NotificationType.FEE_DUE,
            title="Invoice generated",
            message=f"{invoice.student.name} has invoice {invoice.invoice_number} for {invoice.balance}.",
            metadata={"invoice_id": invoice.id},
            created_by=user,
            dedupe_key=f"admin-invoice:{invoice.id}:generated",
        )
    return invoice, created

@transaction.atomic
def generate_monthly_invoices(*, tenant, month, year, due_date=None, user=None, course=None, batch=None, student=None, enrollment=None, period_calendar=None):
    def value_id(value):
        return getattr(value, "pk", value)

    lock_billing_tenant(tenant.pk)
    if month is None or year is None:
        default_month, default_year, default_calendar = billing_period_for_date(tenant)
        month = default_month if month is None else month
        year = default_year if year is None else year
        period_calendar = period_calendar or default_calendar
    month, year, period_calendar = validate_period(month, year, period_calendar)
    filters = {"tenant": tenant}
    if course:
        filters["course_id"] = value_id(course)
    if batch:
        filters["batch_id"] = value_id(batch)
    if student:
        filters["student_id"] = value_id(student)
    if enrollment:
        filters["id"] = value_id(enrollment)

    enrollments = Enrollment.objects.filter(active_enrollment_q(), **filters).select_related(
        "billing_profile__fee_plan", "student", "student__user", "course", "batch"
    )

    created_invoices = []
    for enrollment in enrollments:
        billing = get_or_create_billing_profile(enrollment, user=user)
        if not billing:
            continue

        invoice_month = month
        invoice_year = year

        invoice, created = generate_invoice_for_profile(
            profile=billing,
            month=invoice_month,
            year=invoice_year,
            due_date=due_date,
            period_calendar=period_calendar,
            user=user,
        )
        if created:
            created_invoices.append(invoice)

    return created_invoices
@transaction.atomic
def record_payment(*, invoice, amount_paid, payment_method, received_by, notes="", reference_number="", discount_amount=0, discount_notes="", idempotency_key=None, payment_date=None):
    lock_billing_tenant(invoice.tenant_id)
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if not received_by or received_by.tenant_id != invoice.tenant_id:
        raise ValueError("Invoice does not belong to your institution.")
    amount = money(amount_paid)
    discount = money(discount_amount)
    collection_date = payment_date or timezone.localdate()
    if collection_date > timezone.localdate():
        raise ValueError("Payment collection date cannot be in the future.")
    fingerprint = payment_fingerprint(invoice=invoice, amount_paid=amount, discount_amount=discount, payment_method=payment_method, notes=notes, reference_number=reference_number, discount_notes=discount_notes, payment_date=payment_date)
    if idempotency_key:
        previous = Payment.objects.filter(idempotency_key=idempotency_key).first()
        if previous:
            if previous.tenant_id != invoice.tenant_id or previous.request_fingerprint != fingerprint:
                raise ValueError("This payment request identifier has already been used for different payment details.")
            return previous
    if payment_method not in Payment.Method.values:
        raise ValueError("Invalid payment method.")
    if amount <= 0:
        raise ValueError("Payment amount must be greater than zero.")
    if discount < 0:
        raise ValueError("Discount cannot be negative.")
    if invoice.status == Invoice.Status.CANCELLED:
        raise ValueError("Payments cannot be recorded against a cancelled invoice.")
    if discount > money(invoice.balance):
        raise ValueError("Discount cannot be greater than the invoice balance.")
    if discount > 0:
        invoice.discount = money(invoice.discount) + discount
        invoice.final_amount = money(invoice.final_amount) - discount
        invoice.total_amount = invoice.final_amount
        invoice.balance = money(invoice.balance) - discount
        invoice.status = Invoice.Status.PAID if invoice.balance <= 0 else invoice.status
        invoice.save(update_fields=["discount", "final_amount", "total_amount", "balance", "status", "updated_at"])
        write_ledger_entry(
            tenant=invoice.tenant,
            student=invoice.student,
            invoice=invoice,
            transaction_type=StudentLedgerEntry.TransactionType.DISCOUNT_APPLIED,
            description=discount_notes or f"Discount applied to {invoice.invoice_number}",
            credit=discount,
            reference_number=invoice.invoice_number,
            user=received_by,
        )
    if amount > money(invoice.balance):
        raise ValueError("Payment amount cannot be greater than the invoice balance.")

    billing_profile = getattr(invoice.enrollment, "billing_profile", None) if invoice.enrollment_id else None
    collection_currency = billing_profile.currency.upper() if billing_profile else ""
    payment = Payment.objects.create(
        tenant=invoice.tenant,
        currency=collection_currency,
        invoice=invoice,
        student=invoice.student,
        enrollment=invoice.enrollment,
        payment_date=collection_date,
        amount=amount,
        amount_paid=amount,
        payment_method=payment_method,
        reference_number=reference_number,
        idempotency_key=idempotency_key,
        request_fingerprint=fingerprint,
        created_by=received_by,
        receipt_number=next_reference("PAY", invoice.tenant_id, Payment, "receipt_number"),
        notes=notes,
        received_by=received_by,
    )

    from .payroll_collections import auto_allocate_collection
    auto_allocate_collection(payment, received_by)

    invoice.paid_amount += amount
    invoice.balance = invoice.final_amount - invoice.paid_amount

    if invoice.balance <= 0:
        invoice.status = Invoice.Status.PAID
    elif invoice.paid_amount > 0:
        invoice.status = Invoice.Status.PARTIAL

    invoice.save(update_fields=["paid_amount", "balance", "status", "updated_at"])
    write_ledger_entry(
        tenant=invoice.tenant,
        student=invoice.student,
        invoice=invoice,
        payment=payment,
        transaction_type=StudentLedgerEntry.TransactionType.PAYMENT_RECEIVED if invoice.status == Invoice.Status.PAID else StudentLedgerEntry.TransactionType.PARTIAL_PAYMENT,
        description=f"Payment received for {invoice.invoice_number}",
        credit=amount,
        reference_number=payment.receipt_number,
        user=received_by,
    )
    recipients = [invoice.student.user] if invoice.student_id and invoice.student.user_id else []
    send_notification(
        tenant=invoice.tenant,
        recipients=recipients,
        notification_type=Notification.NotificationType.PAYMENT_RECEIVED,
        title="Payment received",
        message=f"Payment {payment.receipt_number} for {amount} was recorded.",
        metadata={"payment_id": payment.id, "invoice_id": invoice.id},
        created_by=received_by,
        dedupe_key=f"payment:{payment.id}:student",
    )
    notify_admins(
        tenant=invoice.tenant,
        notification_type=Notification.NotificationType.PAYMENT_RECEIVED,
        title="Payment received",
        message=f"{invoice.student.name} paid {amount} for {invoice.invoice_number}.",
        metadata={"payment_id": payment.id, "invoice_id": invoice.id},
        created_by=received_by,
        dedupe_key=f"payment:{payment.id}:admin",
    )
    return payment
@transaction.atomic
def waive_invoice_balance(*, invoice, user, notes=""):
    lock_billing_tenant(invoice.tenant_id)
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if invoice.status in [Invoice.Status.PAID, Invoice.Status.CANCELLED] or invoice.balance <= 0:
        return invoice
    waived = invoice.balance
    invoice.discount = money(invoice.discount) + waived
    invoice.final_amount = money(invoice.final_amount) - waived
    invoice.total_amount = invoice.final_amount
    invoice.balance = Decimal("0.00")
    invoice.status = Invoice.Status.PAID
    invoice.save(update_fields=["discount", "final_amount", "total_amount", "balance", "status", "updated_at"])
    write_ledger_entry(
        tenant=invoice.tenant,
        student=invoice.student,
        invoice=invoice,
        transaction_type=StudentLedgerEntry.TransactionType.DISCOUNT_APPLIED,
        description=notes or f"Balance waived for {invoice.invoice_number}",
        credit=waived,
        reference_number=invoice.invoice_number,
        user=user,
    )
    return invoice


@transaction.atomic
def cancel_invoice(*, invoice, user, notes=""):
    lock_billing_tenant(invoice.tenant_id)
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if invoice.paid_amount > 0:
        raise ValueError("Paid invoices cannot be cancelled. Use an adjustment or refund workflow.")
    if invoice.status == Invoice.Status.CANCELLED:
        return invoice
    cancelled_balance = money(invoice.balance)
    invoice.status = Invoice.Status.CANCELLED
    invoice.balance = Decimal("0.00")
    invoice.save(update_fields=["status", "balance", "updated_at"])
    if cancelled_balance > 0:
        write_ledger_entry(
            tenant=invoice.tenant,
            student=invoice.student,
            invoice=invoice,
            transaction_type=StudentLedgerEntry.TransactionType.INVOICE_CANCELLED,
            description=notes or f"Invoice {invoice.invoice_number} cancelled",
            credit=cancelled_balance,
            reference_number=invoice.invoice_number,
            user=user,
        )
    return invoice


@transaction.atomic
def apply_invoice_discount(*, invoice, amount, user, notes="", transaction_type=StudentLedgerEntry.TransactionType.DISCOUNT_APPLIED):
    lock_billing_tenant(invoice.tenant_id)
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if invoice.status == Invoice.Status.CANCELLED:
        raise ValueError("Discounts cannot be applied to a cancelled invoice.")
    amount = money(amount)
    if amount < 0:
        raise ValueError("Discount cannot be negative.")
    amount = min(amount, money(invoice.balance))
    if amount <= 0:
        return invoice
    invoice.discount = money(invoice.discount) + amount
    invoice.final_amount = money(invoice.final_amount) - amount
    invoice.total_amount = invoice.final_amount
    invoice.balance = money(invoice.balance) - amount
    invoice.status = Invoice.Status.PAID if invoice.balance <= 0 else invoice.status
    invoice.save(update_fields=["discount", "final_amount", "total_amount", "balance", "status", "updated_at"])
    write_ledger_entry(
        tenant=invoice.tenant,
        student=invoice.student,
        invoice=invoice,
        transaction_type=transaction_type,
        description=notes or f"Adjustment applied to {invoice.invoice_number}",
        credit=amount,
        reference_number=invoice.invoice_number,
        user=user,
    )
    return invoice



@transaction.atomic
def cancel_future_invoices(enrollment, *, as_of, user=None):
    lock_billing_tenant(enrollment.tenant_id)
    for invoice in Invoice.objects.filter(enrollment=enrollment, paid_amount=0).exclude(status__in=[Invoice.Status.PAID, Invoice.Status.CANCELLED]):
        start, _ = invoice_period(invoice)
        if start > as_of:
            cancel_invoice(invoice=invoice, user=user, notes="Future billing stopped when the enrollment closed.")



def payment_fingerprint(*, invoice, amount_paid, payment_method, discount_amount=0, notes="", reference_number="", discount_notes="", payment_date=None):
    payload = [invoice.pk, str(money(amount_paid)), str(money(discount_amount)), payment_method, notes, reference_number, discount_notes]
    if payment_date is not None:
        payload.append(str(payment_date))
    return sha256(json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode()).hexdigest()


@transaction.atomic
def create_manual_invoice(*, tenant, enrollment, month, year, amount, user, due_date, discount=0, previous_balance=0, late_fee=0):
    lock_billing_tenant(tenant.pk)
    enrollment = Enrollment.objects.select_for_update().get(pk=enrollment.pk, tenant=tenant)
    if not is_active_enrollment(enrollment):
        raise ValueError("Invoices can only be created for an active student enrollment.")
    month, year, calendar = validate_period(month, year, get_module_calendar(tenant, "invoices"))
    start, end = period_start_date(month, year, calendar), period_end_date(month, year, calendar)
    if Invoice.objects.filter(tenant=tenant, enrollment=enrollment, billing_month=month, billing_year=year).exists():
        raise ValueError("An invoice already exists for this enrollment and billing period.")
    ensure_no_overlapping_invoice(enrollment, month, year, start, end)
    profile = get_or_create_billing_profile(enrollment, user=user)
    if profile and should_skip_invoice_for_cycle(profile, month, year):
        raise ValueError("This one-time enrollment fee has already been invoiced.")
    amount, discount, previous_balance, late_fee = map(money, (amount, discount, previous_balance, late_fee))
    if min(amount, discount, previous_balance, late_fee) < 0 or discount > amount + late_fee:
        raise ValueError("Invoice amounts must be non-negative and the discount cannot exceed the charges.")
    if previous_balance:
        raise ValueError("Previous balances remain on their original invoices and cannot be billed a second time.")
    final = money(amount - discount + late_fee)
    invoice = Invoice.objects.create(
        tenant=tenant, enrollment=enrollment, student=enrollment.student, course=enrollment.course, batch=enrollment.batch,
        month=month, year=year, billing_month=month, billing_year=year, period_calendar=calendar, period_start=start, period_end=end,
        amount=amount, monthly_fee=amount, discount=discount, previous_balance=0, late_fee=late_fee, total_amount=final, final_amount=final, balance=final,
        due_date=due_date, status=Invoice.Status.PAID if final == 0 else Invoice.Status.PENDING,
        invoice_number=next_reference("INV", tenant.pk, Invoice, "invoice_number"), created_by=user,
    )
    write_ledger_entry(tenant=tenant, student=enrollment.student, invoice=invoice, transaction_type=StudentLedgerEntry.TransactionType.INVOICE_GENERATED, description=f"Manual invoice {invoice.invoice_number}", debit=final, reference_number=invoice.invoice_number, user=user)
    return invoice
