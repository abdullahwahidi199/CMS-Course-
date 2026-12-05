"""Classify existing payments and append refunds to the existing student ledger."""
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from ..models import (
    Enrollment, Invoice, Payment, StudentLedgerEntry, TuitionPaymentAllocation,
    TuitionPaymentAdjustment,
)
from .billing_service import write_ledger_entry
from .payroll_common import ZERO, amount, authorize, canonical, fail, lock_tenant, require_reason


def payment_currency(payment):
    # A current billing profile cannot establish the currency of a legacy receipt.
    # New receipts snapshot currency at collection. Unknown legacy currencies need review.
    return payment.currency.upper() if payment.currency else None


def allocation_enrollment(payment, enrollment=None):
    invoice = payment.invoice
    if invoice.tenant_id != payment.tenant_id:
        fail("The original receipt and invoice belong to different institutions.")
    original = payment.enrollment or invoice.enrollment
    enrollment = enrollment or original
    if not enrollment:
        fail("Select and verify the original class enrollment before allocating this receipt.")
    if enrollment.tenant_id != payment.tenant_id or enrollment.student_id != invoice.student_id:
        fail("The allocation must use an enrollment of this student in this institution.")
    if original and original.pk != enrollment.pk:
        fail("The allocation cannot replace the payment's original enrollment.")
    if invoice.batch_id and invoice.batch_id != enrollment.batch_id:
        fail("The enrollment does not match the receipt's original class.")
    if invoice.course_id and invoice.course_id != enrollment.course_id:
        fail("The enrollment does not match the receipt's original course.")
    if payment.student_id and payment.student_id != enrollment.student_id:
        fail("The receipt's student and enrollment do not match.")
    if enrollment.student.tenant_id != payment.tenant_id or enrollment.course.tenant_id != payment.tenant_id:
        fail("The enrollment contains records from another institution.")
    if enrollment.batch.tenant_id != payment.tenant_id:
        fail("The class does not belong to this institution.")
    return enrollment


def _allocate(payment, *, actor, tuition_amount, currency, reason, enrollment=None, method="manual", legacy_tuition_override=False):
    enrollment = allocation_enrollment(payment, enrollment)
    tuition = amount(tuition_amount)
    collected = amount(payment.amount_paid)
    if not currency or len(currency) != 3 or not currency.isalpha():
        fail("A three-letter collection currency is required.")
    currency = currency.upper()
    known_currency = payment_currency(payment)
    if known_currency and known_currency != currency:
        fail("The allocation currency must match the original enrollment billing currency.")
    if tuition < 0 or tuition > collected:
        fail("Eligible tuition must be between zero and the actual amount collected.")
    previous = TuitionPaymentAllocation.objects.filter(payment=payment).first()
    if previous:
        if (previous.enrollment_id, previous.tuition_amount, previous.currency) != (enrollment.pk, tuition, currency):
            fail("This receipt already has an immutable allocation. Use an explicit financial adjustment.")
        return previous
    invoice = payment.invoice
    assigned = TuitionPaymentAllocation.objects.filter(payment__invoice=invoice).aggregate(total=Sum("tuition_amount"))["total"] or ZERO
    refunded = TuitionPaymentAdjustment.objects.filter(allocation__payment__invoice=invoice).aggregate(total=Sum("tuition_amount"))["total"] or ZERO
    tuition_cap = amount(invoice.monthly_fee)
    if legacy_tuition_override:
        if method != "manual" or tuition_cap != ZERO:
            fail("Legacy tuition review is available only when the original invoice has no recorded tuition split.")
        tuition_cap = amount(invoice.amount)
    if assigned - refunded + tuition > tuition_cap:
        fail("Allocated tuition exceeds the original invoice's tuition charge. Review the fee components.")
    if payment.payment_date > timezone.localdate():
        fail("A future-dated receipt cannot generate collection earnings.")
    return TuitionPaymentAllocation.objects.create(
        tenant_id=payment.tenant_id, created_by=actor, payment=payment, enrollment=enrollment,
        batch=enrollment.batch, collection_date=payment.payment_date, tuition_amount=tuition,
        other_amount=collected - tuition, currency=currency, allocation_method=method,
        reason=require_reason(reason),
        source_snapshot=canonical({
            "payment_id": payment.pk, "receipt_number": payment.receipt_number,
            "collection_date": payment.payment_date, "collected_amount": collected,
            "invoice_id": invoice.pk, "invoice_number": invoice.invoice_number,
            "academic_month": invoice.billing_month, "academic_year": invoice.billing_year,
            "academic_calendar": invoice.period_calendar,
            "academic_period_start": invoice.period_start, "academic_period_end": invoice.period_end,
            "invoice_tuition_charge": invoice.monthly_fee, "invoice_charges": invoice.amount,
            "legacy_tuition_override": legacy_tuition_override,
            "tuition_cap_basis": "Reviewed legacy invoice principal" if legacy_tuition_override else "Recorded invoice tuition",
            "invoice_discount": invoice.discount, "invoice_late_fee": invoice.late_fee,
            "student_id": enrollment.student_id, "student_name": enrollment.student.name,
            "enrollment_id": enrollment.pk, "batch_id": enrollment.batch_id,
            "batch_name": enrollment.batch.name, "currency": currency,
            "discount_policy": "Cash collected is already net of discounts; no second discount deduction.",
        }),
    )


@transaction.atomic
def allocate_collection(*, payment, actor, tuition_amount, currency, reason, enrollment=None, legacy_tuition_override=False):
    authorize(actor, payment.tenant_id, "allocate_collections")
    lock_tenant(payment.tenant_id)
    payment = Payment.objects.select_for_update().select_related("invoice", "enrollment").get(pk=payment.pk, tenant_id=actor.tenant_id)
    return _allocate(payment, actor=actor, tuition_amount=tuition_amount, currency=currency,
                     reason=reason, enrollment=enrollment, legacy_tuition_override=legacy_tuition_override)


def auto_allocate_collection(payment, actor):
    """Only tuition-only invoices with a known original enrollment/currency are safe."""
    if TuitionPaymentAllocation.objects.filter(payment=payment).exists():
        return
    invoice = payment.invoice
    currency = payment_currency(payment)
    if not currency or not (payment.enrollment_id or invoice.enrollment_id):
        return
    if (amount(invoice.amount) != amount(invoice.monthly_fee)
            or amount(invoice.late_fee) != ZERO or amount(invoice.previous_balance) != ZERO):
        return
    try:
        enrollment = allocation_enrollment(payment)
    except Exception as exc:
        from rest_framework.exceptions import ValidationError
        if isinstance(exc, ValidationError):
            return
        raise
    _allocate(payment, actor=actor, tuition_amount=payment.amount_paid, currency=currency,
              reason="Tuition-only invoice; original enrollment and actual cash collection verified.",
              enrollment=enrollment, method="automatic")


@transaction.atomic
def adjust_collection(*, payment, actor, kind, amount_paid, tuition_amount, adjustment_date,
                      reason, idempotency_key, reference_number=""):
    authorize(actor, payment.tenant_id, "fees.refund")
    lock_tenant(payment.tenant_id)
    payment = Payment.objects.select_for_update().select_related("invoice").get(pk=payment.pk, tenant_id=actor.tenant_id)
    cash, tuition = amount(amount_paid), amount(tuition_amount)
    reason = require_reason(reason)
    if kind not in TuitionPaymentAdjustment.Kind.values:
        fail("Choose refund, reversal or cancellation.")
    try:
        allocation = payment.tuition_allocation
    except TuitionPaymentAllocation.DoesNotExist:
        fail("Review the payment's tuition allocation before recording a refund or reversal.")
    previous = TuitionPaymentAdjustment.objects.filter(idempotency_key=idempotency_key).first()
    if previous:
        expected = (allocation.pk, kind, cash, tuition, adjustment_date, reason, reference_number)
        actual = (previous.allocation_id, previous.kind, previous.amount, previous.tuition_amount,
                  previous.adjustment_date, previous.reason, previous.reference_number)
        if previous.tenant_id != actor.tenant_id or expected != actual:
            fail("This request identifier was already used for different adjustment details.")
        return previous
    if adjustment_date < allocation.collection_date or adjustment_date > timezone.localdate():
        fail("The adjustment date must be on or after collection and cannot be in the future.")
    totals = allocation.adjustments.aggregate(cash=Sum("amount"), tuition=Sum("tuition_amount"))
    used_cash, used_tuition = totals["cash"] or ZERO, totals["tuition"] or ZERO
    if cash <= 0 or tuition < 0 or tuition > cash:
        fail("Refund amount must be positive; its tuition component must be between zero and the refund.")
    if cash + used_cash > amount(payment.amount_paid) or tuition + used_tuition > allocation.tuition_amount:
        fail("The adjustment exceeds the unrefunded payment or tuition amount.")
    used_other = used_cash - used_tuition
    if cash - tuition + used_other > allocation.other_amount:
        fail("The adjustment exceeds the unrefunded non-tuition component.")
    invoice = Invoice.objects.select_for_update().get(pk=payment.invoice_id)
    if invoice.paid_amount < cash:
        fail("The invoice's cash balance is inconsistent. Reconcile its payment history first.")
    entry = write_ledger_entry(
        tenant=payment.tenant, student=invoice.student, invoice=invoice, payment=payment,
        transaction_type=StudentLedgerEntry.TransactionType.REFUND,
        description=f"{kind.title()} of {payment.receipt_number}: {reason}"[:255],
        debit=cash, reference_number=reference_number or payment.receipt_number, user=actor,
    )
    # The student debt reopens. The original receipt and collection date never change.
    invoice.paid_amount = amount(invoice.paid_amount) - cash
    invoice.balance = amount(invoice.final_amount) - invoice.paid_amount
    invoice.status = Invoice.Status.PARTIAL if invoice.paid_amount > 0 else Invoice.Status.PENDING
    invoice.save(update_fields=["paid_amount", "balance", "status", "updated_at"])
    adjustment = TuitionPaymentAdjustment.objects.create(
        tenant_id=actor.tenant_id, created_by=actor, allocation=allocation, kind=kind,
        amount=cash, tuition_amount=tuition, adjustment_date=adjustment_date, reason=reason,
        idempotency_key=idempotency_key, reference_number=reference_number, ledger_entry=entry,
    )
    return adjustment


def collection_cash_total(*, tenant, start=None, end=None, payments=None):
    """Net cash by actual receipt/adjustment dates, preserving original receipts."""
    payments = payments if payments is not None else Payment.objects.filter(tenant=tenant)
    payments = payments.filter(tenant=tenant)
    refunds = TuitionPaymentAdjustment.objects.filter(tenant=tenant, allocation__payment__in=payments)
    receipts = payments
    if start:
        receipts = receipts.filter(payment_date__gte=start)
        refunds = refunds.filter(adjustment_date__gte=start)
    if end:
        receipts = receipts.filter(payment_date__lte=end)
        refunds = refunds.filter(adjustment_date__lte=end)
    gross = receipts.aggregate(total=Sum("amount_paid"))["total"] or ZERO
    reversed_cash = refunds.aggregate(total=Sum("amount"))["total"] or ZERO
    return gross - reversed_cash
