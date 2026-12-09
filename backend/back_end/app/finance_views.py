import csv

from django.http import HttpResponse
from rest_framework import viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from .rbac import can
from .services.finance_reporting import FINANCE_PERMISSIONS, finance_report


class FinanceReportPermission(BasePermission):
    message = 'Finance reports require access to reports, fees, expenses, and stationery.'

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated or not user.is_active or user.is_deactivated or not user.tenant_id:
            return False
        required = list(FINANCE_PERMISSIONS)
        if request.query_params.get('export'):
            required.append('reports.export')
        return all(can(user, permission) for permission in required)


class FinanceReportViewSet(viewsets.ViewSet):
    permission_classes = [FinanceReportPermission]

    def list(self, request):
        export = request.query_params.get('export')
        if export and export != 'csv':
            raise ValidationError({'export': 'Choose CSV export.'})
        report = finance_report(request.user.tenant, request.query_params)
        if not export:
            return Response(report)
        response = HttpResponse(content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = 'attachment; filename="finance-report.csv"'
        writer = csv.writer(response)
        writer.writerow(['Section', 'Description', 'Income', 'Spending', 'Net', 'Currency'])
        currency = report['currency']
        summary = report['summary']
        period = report['period']
        writer.writerow(['Period', f"{period['start_date'] or 'All time'} to {period['end_date']}", '', '', '', currency])
        writer.writerow(['Summary', 'Period result', summary['income'], summary['spending'], summary['net'], currency])
        for key, label in [('fee_collections', 'Fee collections'), ('stationery_collections', 'Paid stationery sales'), ('refunds', 'Refunds and reversals')]:
            writer.writerow(['Income', label, summary[key], '', '', currency])
        for category in report['expense_categories']:
            # Spreadsheet applications must treat user-entered category names as text.
            label = category['name']
            if label.lstrip().startswith(('=', '+', '-', '@')):
                label = "'" + label
            writer.writerow(['Expense category', label, '', category['amount'], '', currency])
        for row in report['trend']:
            writer.writerow(['Trend', row['label'], row['income'], row['spending'], row['net'], currency])
        writer.writerow(['Notes', 'Currencies are separate. Expenses include payroll and advances once, including archived records. Payment date is used when present, otherwise expense date.'])
        writer.writerow(['Coverage', f"Unassigned-currency transactions: {report['coverage']['unassigned_transactions']}. Partial stationery sales excluded: {report['coverage']['partial_sales']}."])
        return response
