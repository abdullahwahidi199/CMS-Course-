import { BRAND } from "../../brand.js";
import { formatSubscriptionPrice, getSubscriptionStatus, statusLabel } from "./subscriptionUtils.js";

export function buildSubscriptionBill({ tenant, subscription, companyLogo, productLogo, issuedAt = new Date() }) {
  const escapeHtml = (value) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  const now = issuedAt;
  const today = now.toLocaleDateString();
  const compactDate = now.toISOString().slice(0, 10).replace(/-/g, "");
  const agreementNumber = `AGR-${compactDate}-${String(tenant?.id || "000").padStart(4, "0")}`;
  const status = statusLabel(getSubscriptionStatus(subscription.subscription_expiry));
  const price = formatSubscriptionPrice(subscription.subscription_price);
  const numericPrice = Number(subscription.subscription_price || 0);
  const totalPaid = Number.isNaN(numericPrice) ? "0.00" : formatSubscriptionPrice(numericPrice);
  const expiryLabel = subscription.subscription_expiry || "No expiry set";
  const companyName = "AsanLink";
  const companyEmail = "asanlinktect@gmail.com";
  const companyPhone = "+98765682380";
  const companyWebsite = "www.asanlink.com";

  return `
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Subscription Agreement & Payment Receipt - ${escapeHtml(tenant?.name || "")}</title>
    <style>
      @page { size: A4 portrait; margin: 14mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: #e5e7eb;
        color: #111827;
        font-family: "Segoe UI", Arial, sans-serif;
        font-size: 12px;
        line-height: 1.45;
      }
      .actions {
        display: flex;
        justify-content: center;
        gap: 10px;
        padding: 14px;
      }
      .actions button {
        border: 1px solid #0f766e;
        background: #0f766e;
        color: white;
        border-radius: 4px;
        cursor: pointer;
        font: inherit;
        font-weight: 700;
        padding: 9px 16px;
      }
      .page {
        width: 210mm;
        min-height: 297mm;
        margin: 0 auto 18px;
        background: white;
        padding: 16mm;
        border: 1px solid #d1d5db;
        box-shadow: 0 18px 45px rgba(15, 23, 42, 0.14);
      }
      .topbar {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 20px;
        border-bottom: 3px solid #0f766e;
        padding-bottom: 16px;
      }
      .brand {
        display: flex;
        gap: 10px;
        align-items: center;
      }
      .logo {
        display: block;
        width: 56px;
        height: 56px;
        object-fit: contain;
        flex-shrink: 0;
      }
      .company { margin: 0; font-size: 21px; font-weight: 800; color: #0f172a; }
      .slogan { margin-top: 2px; color: #475569; font-size: 12px; }
      .product-logo { display: block; width: 142px; height: auto; margin: 0 0 10px auto; object-fit: contain; }
      .document-title {
        margin-top: 13px;
        color: #0f766e;
        font-size: 17px;
        font-weight: 800;
        text-transform: uppercase;
      }
      .meta {
        min-width: 220px;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        overflow: hidden;
      }
      .meta div {
        display: grid;
        grid-template-columns: 112px 1fr;
        border-bottom: 1px solid #e2e8f0;
      }
      .meta div:last-child { border-bottom: 0; }
      .meta span { padding: 7px 9px; }
      .meta span:first-child { background: #f8fafc; color: #475569; font-weight: 700; }
      .meta span:last-child { color: #111827; font-weight: 700; }
      .section {
        margin-top: 16px;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        overflow: hidden;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .section-title {
        background: #f1f5f9;
        border-bottom: 1px solid #cbd5e1;
        color: #0f172a;
        font-size: 12px;
        font-weight: 800;
        letter-spacing: 0.04em;
        padding: 9px 12px;
        text-transform: uppercase;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .item {
        min-height: 44px;
        padding: 10px 12px;
        border-right: 1px solid #e2e8f0;
        border-bottom: 1px solid #e2e8f0;
      }
      .item:nth-child(2n) { border-right: 0; }
      .item:nth-last-child(-n + 2) { border-bottom: 0; }
      .label { color: #64748b; display: block; font-size: 10px; font-weight: 800; text-transform: uppercase; }
      .value { color: #111827; display: block; font-weight: 700; margin-top: 3px; word-break: break-word; }
      table {
        width: 100%;
        border-collapse: collapse;
      }
      th, td {
        border-bottom: 1px solid #e2e8f0;
        padding: 9px 11px;
        text-align: left;
        vertical-align: top;
      }
      tr { break-inside: avoid; page-break-inside: avoid; }
      th {
        width: 34%;
        background: #fbfdff;
        color: #475569;
        font-size: 10px;
        font-weight: 800;
        text-transform: uppercase;
      }
      td { color: #111827; font-weight: 650; }
      tr:last-child th, tr:last-child td { border-bottom: 0; }
      .terms {
        padding: 13px 14px;
        color: #334155;
        text-align: justify;
      }
      .terms p { margin: 0 0 9px; }
      .terms p:last-child { margin-bottom: 0; }
      .payment {
        display: grid;
        grid-template-columns: 1.1fr 0.9fr;
        gap: 16px;
        margin-top: 16px;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .summary-box {
        border: 2px solid #0f766e;
        border-radius: 6px;
        overflow: hidden;
      }
      .summary-box .section-title { background: #ecfdf5; color: #0f766e; }
      .summary-line {
        display: flex;
        justify-content: space-between;
        gap: 16px;
        padding: 8px 12px;
        border-bottom: 1px solid #d1fae5;
      }
      .summary-line:last-child { border-bottom: 0; }
      .summary-line.total {
        background: #0f766e;
        color: white;
        font-size: 19px;
        font-weight: 900;
        padding: 12px;
      }
      .period-card {
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        padding: 13px;
        background: #f8fafc;
      }
      .period-card strong { display: block; color: #0f172a; font-size: 13px; margin-bottom: 8px; }
      .signature-wrap {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 14px;
        margin-top: 18px;
        align-items: end;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .signature {
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        padding: 12px;
        min-height: 150px;
      }
      .signature h3 {
        margin: 0 0 12px;
        color: #0f172a;
        font-size: 12px;
        text-transform: uppercase;
      }
      .sig-line {
        display: flex;
        gap: 8px;
        align-items: end;
        margin-top: 13px;
      }
      .sig-line span:first-child { min-width: 62px; color: #475569; font-weight: 700; }
      .sig-line span:last-child { flex: 1; border-bottom: 1px solid #94a3b8; height: 16px; }
      .footer {
        margin-top: 18px;
        border-top: 1px solid #cbd5e1;
        padding-top: 10px;
        color: #475569;
        font-size: 10.5px;
        text-align: center;
      }
      .footer p { margin: 3px 0; }
      .footer a { color: inherit; text-decoration: none; }
      @media screen and (max-width: 820px) {
        .page { width: 100%; min-height: auto; padding: 18px; }
        .topbar, .payment, .signature-wrap, .grid { grid-template-columns: 1fr; }
        .item, .item:nth-child(2n), .item:nth-last-child(-n + 2) { border-right: 0; border-bottom: 1px solid #e2e8f0; }
      }
      @media print {
        body { background: white; }
        .actions { display: none; }
        .page {
          width: auto;
          min-height: auto;
          margin: 0;
          padding: 0;
          border: 0;
          box-shadow: none;
        }
        .section, .payment, .signature-wrap, tr { break-inside: avoid; page-break-inside: avoid; }
        thead { display: table-header-group; }
        tfoot { display: table-footer-group; }
        * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      }
    </style>
  </head>
  <body>
    <div class="actions">
      <button type="button" onclick="window.print()">Print / Save PDF</button>
    </div>

    <main class="page">
      <header class="topbar">
        <div>
          <div class="brand">
            <img class="logo" src="${escapeHtml(companyLogo)}" alt="${escapeHtml(companyName)} logo" width="56" height="56" />
            <div>
              <p class="company">${escapeHtml(companyName)}</p>
              <div class="slogan">Seamless Connectivity</div>
            </div>
          </div>
          <div class="document-title">Software Subscription Agreement & Payment Receipt</div>
        </div>
        <div class="document-meta">
          <img class="product-logo" src="${escapeHtml(productLogo)}" alt="${escapeHtml(BRAND.name)}" width="142" height="32" />
          <div class="meta">
            <div><span>Agreement No.</span><span>${escapeHtml(agreementNumber)}</span></div>
            <div><span>Invoice Date</span><span>${escapeHtml(today)}</span></div>
          </div>
        </div>
      </header>

      <section class="section">
        <div class="section-title">Customer Information</div>
        <div class="grid">
          <div class="item"><span class="label">Institution Name</span><span class="value">${escapeHtml(tenant?.name || "-")}</span></div>
          <div class="item"><span class="label">Phone</span><span class="value">${escapeHtml(tenant?.phone || "-")}</span></div>
          <div class="item"><span class="label">Email</span><span class="value">${escapeHtml(tenant?.email || "-")}</span></div>
          <div class="item"><span class="label">Address</span><span class="value">${escapeHtml(tenant?.address || "-")}</span></div>
        </div>
      </section>

      <section class="section">
        <div class="section-title">Subscription Information</div>
        <table>
          <tbody>
            <tr><th>Subscription Status</th><td>${escapeHtml(status)}</td></tr>
            <tr><th>Expiry Date</th><td>${escapeHtml(expiryLabel)}</td></tr>
          </tbody>
        </table>
      </section>

      <div class="payment">
        <section class="summary-box">
          <div class="section-title">Payment Summary</div>
          <div class="summary-line"><span>Subscription Price</span><strong>${escapeHtml(price)}</strong></div>
          <div class="summary-line total"><span>Total Paid</span><span>${escapeHtml(totalPaid)}</span></div>
        </section>
        <aside class="period-card">
          <strong>Subscription Period</strong>
          <p>${subscription.subscription_expiry ? `Valid until ${escapeHtml(expiryLabel)}. Renew before expiry to avoid interruption.` : "No expiry date is recorded for this subscription."}</p>
        </aside>
      </div>

      <section class="section">
        <div class="section-title">Agreement / Terms</div>
        <div class="terms">
          <p>The subscription includes software access, updates, security fixes, and technical support under ${escapeHtml(companyName)} policies. Access may pause after expiry until renewal.</p>
          <p>Use the service lawfully; copying, resale, redistribution, reverse engineering, or transfer requires written permission. This agreement and receipt take effect when signed by both parties.</p>
        </div>
      </section>

      <section class="signature-wrap">
        <div class="signature">
          <h3>Software Provider</h3>
          <div class="sig-line"><span>Name:</span><span></span></div>
          <div class="sig-line"><span>Signature:</span><span></span></div>
          <div class="sig-line"><span>Date:</span><span></span></div>
        </div>
        <div class="signature">
          <h3>Customer / Institution Representative</h3>
          <div class="sig-line"><span>Name:</span><span></span></div>
          <div class="sig-line"><span>Signature:</span><span></span></div>
          <div class="sig-line"><span>Date:</span><span></span></div>
        </div>
      </section>

      <footer class="footer">
        <p>Thank you for choosing ${escapeHtml(companyName)}.</p>
        <p><a href="mailto:${escapeHtml(companyEmail)}">${escapeHtml(companyEmail)}</a> | <a href="https://${escapeHtml(companyWebsite)}">${escapeHtml(companyWebsite)}</a> | <a href="tel:${escapeHtml(companyPhone)}">${escapeHtml(companyPhone)}</a></p>
      </footer>
    </main>
    <script>
      window.addEventListener("load", () => window.print(), { once: true });
    </script>
  </body>
</html>
`;
}
