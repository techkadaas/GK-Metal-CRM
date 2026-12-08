import XLSX from 'xlsx-js-style';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import { formatDate, formatINR, formatInvoiceNumber } from './formatters';

function escapeHtml(val) {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFilename(str) {
  return String(str || 'Client')
    .replace(/[\/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * Matches server/src/controllers/customerController.js customer-invoice association rules
 */
export function isInvoiceForCustomer(inv, cust) {
  if (!inv || !cust) return false;
  const invBuyerName = (inv.buyerSnapshot?.companyName || '').trim().toLowerCase();
  const custName = (cust.companyName || '').trim().toLowerCase();
  const invGstin = (inv.buyerSnapshot?.gstin || '').trim().toUpperCase();
  const custGstin = (cust.gstin || '').trim().toUpperCase();

  if (invBuyerName && custName && invBuyerName === custName) return true;

  if (invGstin && custGstin && invGstin === custGstin && invGstin !== 'UNREGISTERED' && invGstin !== '-') {
    return true;
  }

  const invCustId = typeof inv.customer === 'object' ? (inv.customer?._id || inv.customer?.customerId) : inv.customer;
  const matchesId = (cust._id && invCustId === cust._id) || (cust.customerId && invCustId === cust.customerId);
  if (matchesId) {
    if (invBuyerName && custName && invBuyerName !== custName) {
      return false;
    }
    return true;
  }

  return false;
}

export function getInvoicePendingBalance(inv) {
  if (!inv || inv.status === 'Cancelled') return 0;
  if (inv.balanceDue !== undefined && inv.balanceDue !== null) {
    const bal = Number(inv.balanceDue);
    return isNaN(bal) ? 0 : Math.max(0, bal);
  }
  const grand = Number(inv.grandTotal) || 0;
  const paid = Number(inv.paidAmount) || 0;
  return Math.max(0, grand - paid);
}

export function getInvoiceTestedDatesText(item) {
  if (!item) return '';
  if (Array.isArray(item.testedDates) && item.testedDates.length > 0) {
    return item.testedDates.filter(Boolean).join(', ');
  }
  return item.testedDate || item.testedOn || '';
}

export function getInvoiceBillPaymentStatus(inv) {
  if (!inv) return 'Pending';
  if (inv.status === 'Cancelled') return 'Cancelled';
  const pending = getInvoicePendingBalance(inv);
  const paid = Number(inv.paidAmount) || 0;
  if (pending <= 0) return 'Paid';
  if (paid > 0) return 'Partially Paid';
  return 'Pending';
}

export function computeClientStatementSummary(invoices = []) {
  let totalInvoiceAmount = 0;
  let amountPaid = 0;
  let amountPending = 0;
  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;
  let totalTax = 0;
  let activeCount = 0;

  invoices.forEach((inv) => {
    if (inv.status === 'Cancelled') return;
    activeCount += 1;
    totalInvoiceAmount += Number(inv.grandTotal) || 0;
    amountPaid += Number(inv.paidAmount) || 0;
    amountPending += getInvoicePendingBalance(inv);
    taxableTotal += Number(inv.taxableTotal ?? inv.subtotal) || 0;
    cgstTotal += Number(inv.cgstAmount) || 0;
    sgstTotal += Number(inv.sgstAmount) || 0;
    igstTotal += Number(inv.igstAmount) || 0;
    totalTax += Number(inv.totalTax) || ((Number(inv.cgstAmount) || 0) + (Number(inv.sgstAmount) || 0) + (Number(inv.igstAmount) || 0));
  });

  return {
    totalInvoicesCount: invoices.length,
    activeInvoicesCount: activeCount,
    totalInvoiceAmount,
    amountPaid,
    amountPending,
    taxableTotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    totalTax
  };
}

function formatAddress(addr = {}) {
  return [addr.street, addr.city, addr.state, addr.pincode].filter(Boolean).join(', ');
}

function getDisplayRangeDates(startDate, endDate, invoices = []) {
  let resolvedStart = startDate ? formatDate(startDate) : '';
  let resolvedEnd = endDate ? formatDate(endDate) : '';

  if ((!resolvedStart || !resolvedEnd) && Array.isArray(invoices) && invoices.length > 0) {
    const timestamps = invoices
      .map(inv => new Date(inv.invoiceDate || inv.createdAt || 0).getTime())
      .filter(t => !isNaN(t) && t > 0);
    if (timestamps.length > 0) {
      const minDate = new Date(Math.min(...timestamps));
      const maxDate = new Date(Math.max(...timestamps));
      if (!resolvedStart) resolvedStart = formatDate(minDate.toISOString());
      if (!resolvedEnd) resolvedEnd = formatDate(maxDate.toISOString());
    }
  }

  return {
    startDateLabel: resolvedStart || '—',
    endDateLabel: resolvedEnd || '—'
  };
}

function summarizeItemsForExcel(items = []) {
  if (!Array.isArray(items) || items.length === 0) return '—';
  return items
    .map((it, i) => {
      const qtyRate = `${it.quantity || 1} ${it.per || 'No.'} × ₹${Number(it.rate || 0).toFixed(2)} = ₹${Number(it.taxableAmount ?? ((it.quantity || 1) * (it.rate || 0))).toFixed(2)}`;
      const dayPart = it.dayType || it.visitType ? ` (${it.dayType || it.visitType})` : '';
      const notePart = it.notes || it.remarks ? `\n   Note: ${it.notes || it.remarks}` : '';
      return `${i + 1}. ${it.description || 'Service'}${dayPart}\n   ${qtyRate}${notePart}`;
    })
    .join('\n');
}

function summarizeTestedDatesForExcel(items = []) {
  if (!Array.isArray(items) || items.length === 0) return '—';
  const dates = items.map(getInvoiceTestedDatesText).filter(Boolean);
  return dates.length > 0 ? dates.join('\n') : '—';
}

function estimateWrappedLines(text, maxCharsPerLine) {
  if (!text || text === '—') return 1;
  return String(text)
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / maxCharsPerLine)), 0);
}

const THIN_BORDER = {
  top: { style: 'thin', color: { rgb: 'CBD5E1' } },
  bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
  left: { style: 'thin', color: { rgb: 'CBD5E1' } },
  right: { style: 'thin', color: { rgb: 'CBD5E1' } }
};

function makeCell(v, s = {}, extra = {}) {
  return {
    v,
    t: typeof v === 'number' ? 'n' : 's',
    s,
    ...extra
  };
}

/**
 * Generates and downloads a neatly styled, spacious Excel (.xlsx) workbook with:
 * - Start Date & End Date of selected range
 * - Total Invoice Count, Amount Paid, Amount Pending cards above the columns
 * - Only: Invoice Number, Date, Services & Line Items, Tested On Dates, Payment Status, Paid, Balance
 * - No total row below the columns
 */
export function exportClientStatementToExcel({ customer, invoices, summary, periodLabel, startDate, endDate, settings }) {
  const companyName = settings?.companyName || 'GK Metal Testing Lab';
  const clientName = customer?.companyName || 'Client';
  const { startDateLabel, endDateLabel } = getDisplayRangeDates(startDate, endDate, invoices);

  const wsData = [];
  const rowHeights = [];

  // Row 0 (Excel Row 1): Title Banner
  const titleStyle = {
    font: { name: 'Calibri', sz: 14, bold: true, color: { rgb: 'FFFFFF' } },
    fill: { fgColor: { rgb: '0F172A' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BORDER
  };
  wsData.push([
    makeCell(`${companyName.toUpperCase()} — CLIENT STATEMENT`, titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle)
  ]);
  rowHeights.push({ hpt: 32 });

  // Row 1 (Excel Row 2): Client & Date Range Strip
  const metaStyle = {
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: '1E293B' } },
    fill: { fgColor: { rgb: 'F1F5F9' } },
    alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
    border: THIN_BORDER
  };
  const metaCenterStyle = {
    ...metaStyle,
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true }
  };
  wsData.push([
    makeCell(`Client: ${clientName}${customer?.customerId ? ` (${customer.customerId})` : ''}`, metaStyle),
    makeCell('', metaStyle),
    makeCell(customer?.gstin ? `GSTIN: ${customer.gstin}` : 'GSTIN: Unregistered', metaStyle),
    makeCell(`Start Date: ${startDateLabel}`, metaCenterStyle),
    makeCell(`End Date: ${endDateLabel}`, metaCenterStyle),
    makeCell(`Period: ${periodLabel || 'All Time'}`, metaCenterStyle),
    makeCell('', metaCenterStyle)
  ]);
  rowHeights.push({ hpt: 26 });

  // Row 2 (Excel Row 3): Spacer
  wsData.push(['', '', '', '', '', '', '']);
  rowHeights.push({ hpt: 10 });

  // Row 3 (Excel Row 4): Summary Card Labels
  const cardLabelBase = {
    font: { name: 'Calibri', sz: 9, bold: true },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BORDER
  };
  const countLabelStyle = { ...cardLabelBase, font: { ...cardLabelBase.font, color: { rgb: '0369A1' } }, fill: { fgColor: { rgb: 'E0F2FE' } } };
  const paidLabelStyle = { ...cardLabelBase, font: { ...cardLabelBase.font, color: { rgb: '047857' } }, fill: { fgColor: { rgb: 'D1FAE5' } } };
  const pendLabelStyle = { ...cardLabelBase, font: { ...cardLabelBase.font, color: { rgb: 'B45309' } }, fill: { fgColor: { rgb: 'FEF3C7' } } };

  wsData.push([
    makeCell('TOTAL INVOICE COUNT', countLabelStyle),
    makeCell('', countLabelStyle),
    makeCell('AMOUNT PAID', paidLabelStyle),
    makeCell('', paidLabelStyle),
    makeCell('AMOUNT PENDING', pendLabelStyle),
    makeCell('', pendLabelStyle),
    makeCell('', pendLabelStyle)
  ]);
  rowHeights.push({ hpt: 22 });

  // Row 4 (Excel Row 5): Summary Card Values
  const cardValBase = {
    font: { name: 'Calibri', sz: 13, bold: true },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BORDER
  };
  const countValStyle = { ...cardValBase, font: { ...cardValBase.font, color: { rgb: '0C4A6E' } }, fill: { fgColor: { rgb: 'F0F9FF' } } };
  const paidValStyle = { ...cardValBase, font: { ...cardValBase.font, color: { rgb: '064E3B' } }, fill: { fgColor: { rgb: 'ECFDF5' } }, numFmt: '"₹"#,##0.00' };
  const pendValStyle = { ...cardValBase, font: { ...cardValBase.font, color: { rgb: '78350F' } }, fill: { fgColor: { rgb: 'FFFBEB' } }, numFmt: '"₹"#,##0.00' };

  wsData.push([
    makeCell(summary.totalInvoicesCount, countValStyle),
    makeCell('', countValStyle),
    makeCell(Number(summary.amountPaid.toFixed(2)), paidValStyle),
    makeCell('', paidValStyle),
    makeCell(Number(summary.amountPending.toFixed(2)), pendValStyle),
    makeCell('', pendValStyle),
    makeCell('', pendValStyle)
  ]);
  rowHeights.push({ hpt: 28 });

  // Row 5 (Excel Row 6): Spacer
  wsData.push(['', '', '', '', '', '', '']);
  rowHeights.push({ hpt: 12 });

  // Row 6 (Excel Row 7): Table Headers
  const thBase = {
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
    fill: { fgColor: { rgb: '0F172A' } },
    border: THIN_BORDER
  };
  wsData.push([
    makeCell('Invoice Number', { ...thBase, alignment: { horizontal: 'left', vertical: 'center' } }),
    makeCell('Date', { ...thBase, alignment: { horizontal: 'center', vertical: 'center' } }),
    makeCell('Services & Line Items', { ...thBase, alignment: { horizontal: 'left', vertical: 'center' } }),
    makeCell('Tested On Dates', { ...thBase, alignment: { horizontal: 'center', vertical: 'center' } }),
    makeCell('Payment Status', { ...thBase, alignment: { horizontal: 'center', vertical: 'center' } }),
    makeCell('Paid', { ...thBase, alignment: { horizontal: 'right', vertical: 'center' } }),
    makeCell('Balance', { ...thBase, alignment: { horizontal: 'right', vertical: 'center' } })
  ]);
  rowHeights.push({ hpt: 28 });

  // Invoice Data Rows (NO total row below)
  invoices.forEach((inv, idx) => {
    const balance = getInvoicePendingBalance(inv);
    const paid = Number(inv.paidAmount) || 0;
    const payStatus = getInvoiceBillPaymentStatus(inv);
    const itemsText = summarizeItemsForExcel(inv.items);
    const testedText = summarizeTestedDatesForExcel(inv.items);
    const rowBg = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';

    let statusColors = { font: 'B45309', bg: 'FFFBEB' };
    if (payStatus === 'Paid') statusColors = { font: '047857', bg: 'ECFDF5' };
    else if (payStatus === 'Partially Paid') statusColors = { font: '0369A1', bg: 'F0F9FF' };
    else if (payStatus === 'Cancelled') statusColors = { font: 'BE123C', bg: 'FFF1F2' };

    wsData.push([
      makeCell(formatInvoiceNumber(inv.invoiceNumber), {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: '0F172A' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
        border: THIN_BORDER
      }),
      makeCell(formatDate(inv.invoiceDate || inv.createdAt), {
        font: { name: 'Calibri', sz: 10, color: { rgb: '334155' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: THIN_BORDER
      }),
      makeCell(itemsText, {
        font: { name: 'Calibri', sz: 10, color: { rgb: '0F172A' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
        border: THIN_BORDER
      }),
      makeCell(testedText, {
        font: { name: 'Calibri', sz: 10, color: { rgb: '0369A1' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        border: THIN_BORDER
      }),
      makeCell(payStatus, {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: statusColors.font } },
        fill: { fgColor: { rgb: statusColors.bg } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: THIN_BORDER
      }),
      makeCell(Number(paid.toFixed(2)), {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: '047857' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'right', vertical: 'center' },
        numFmt: '"₹"#,##0.00',
        border: THIN_BORDER
      }),
      makeCell(Number(balance.toFixed(2)), {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: balance > 0 ? 'B45309' : '047857' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'right', vertical: 'center' },
        numFmt: '"₹"#,##0.00',
        border: THIN_BORDER
      })
    ]);

    const itemLines = estimateWrappedLines(itemsText, 50);
    const dateLines = estimateWrappedLines(testedText, 24);
    const maxLines = Math.max(1, itemLines, dateLines);
    rowHeights.push({ hpt: Math.max(30, maxLines * 16 + 12) });
  });

  const ws = XLSX.utils.aoa_to_sheet(wsData);
  ws['!cols'] = [
    { wch: 24 }, // Invoice Number
    { wch: 16 }, // Date
    { wch: 56 }, // Services & Line Items
    { wch: 26 }, // Tested On Dates
    { wch: 18 }, // Payment Status
    { wch: 18 }, // Paid
    { wch: 18 }  // Balance
  ];
  ws['!rows'] = rowHeights;
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } }, // Title Banner
    { s: { r: 1, c: 0 }, e: { r: 1, c: 1 } }, // Client Info
    { s: { r: 1, c: 5 }, e: { r: 1, c: 6 } }, // Period
    { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } }, // Card 1 Label
    { s: { r: 4, c: 0 }, e: { r: 4, c: 1 } }, // Card 1 Value
    { s: { r: 3, c: 2 }, e: { r: 3, c: 3 } }, // Card 2 Label
    { s: { r: 4, c: 2 }, e: { r: 4, c: 3 } }, // Card 2 Value
    { s: { r: 3, c: 4 }, e: { r: 3, c: 6 } }, // Card 3 Label
    { s: { r: 4, c: 4 }, e: { r: 4, c: 6 } }  // Card 3 Value
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Client Statement');

  const safeClient = sanitizeFilename(clientName);
  const safePeriod = sanitizeFilename(periodLabel || 'All_Time');
  XLSX.writeFile(wb, `Statement_${safeClient}_${safePeriod}.xlsx`);
}

function buildRowHtml(inv, idx) {
  const balance = getInvoicePendingBalance(inv);
  const paid = Number(inv.paidAmount) || 0;
  const payStatus = getInvoiceBillPaymentStatus(inv);
  const isCancelled = inv.status === 'Cancelled';

  const itemsHtml = (inv.items || []).map((it, i) => {
    const day = it.dayType || it.visitType;
    const notes = it.notes || it.remarks;
    return `
      <div style="margin-bottom: 5px; ${i > 0 ? 'padding-top: 4px; border-top: 1px dashed #e2e8f0;' : ''}">
        <div style="font-weight: 700; color: #0f172a; line-height: 1.35;">${escapeHtml(it.description || 'Testing Service')}</div>
        <div style="font-size: 9.5px; color: #475569; line-height: 1.35;">
          Qty: ${escapeHtml(it.quantity || 1)} ${escapeHtml(it.per || 'No.')} × ${escapeHtml(formatINR(it.rate || 0))} = <strong>${escapeHtml(formatINR(it.taxableAmount ?? ((it.quantity || 1) * (it.rate || 0))))}</strong>
          ${day ? ` • ${escapeHtml(day)}` : ''}
        </div>
        ${notes ? `<div style="font-size: 9.5px; color: #475569; font-style: italic; line-height: 1.35;">${escapeHtml(notes)}</div>` : ''}
      </div>
    `;
  }).join('') || '<span style="color:#94a3b8;">—</span>';

  const testedDatesList = (inv.items || [])
    .map(getInvoiceTestedDatesText)
    .filter(Boolean);
  const testedDatesHtml = testedDatesList.length > 0
    ? testedDatesList.map(d => `<div style="line-height: 1.4;">${escapeHtml(d)}</div>`).join('')
    : '<span style="color:#94a3b8;">—</span>';

  let statusColor = '#b45309';
  let statusBg = '#fffbeb';
  let statusBorder = '#fde68a';
  if (payStatus === 'Paid') {
    statusColor = '#047857';
    statusBg = '#ecfdf5';
    statusBorder = '#a7f3d0';
  } else if (payStatus === 'Partially Paid') {
    statusColor = '#0369a1';
    statusBg = '#f0f9ff';
    statusBorder = '#bae6fd';
  } else if (payStatus === 'Cancelled') {
    statusColor = '#be123c';
    statusBg = '#fff1f2';
    statusBorder = '#fecdd3';
  }

  return `
    <tr style="border-bottom: 1px solid #cbd5e1; background: ${idx % 2 === 1 ? '#f8fafc' : '#ffffff'}; ${isCancelled ? 'opacity: 0.65;' : ''}">
      <td style="padding: 10px 8px; vertical-align: middle; font-weight: 700; color: #0f172a; line-height: 1.35;">
        ${escapeHtml(formatInvoiceNumber(inv.invoiceNumber))}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; color: #334155; white-space: nowrap; line-height: 1.35;">
        ${escapeHtml(formatDate(inv.invoiceDate || inv.createdAt))}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; font-size: 10px;">
        ${itemsHtml}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; font-size: 10px; color: #0369a1;">
        ${testedDatesHtml}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; text-align: center; font-size: 10.5px; font-weight: 700; color: ${statusColor}; white-space: nowrap; line-height: 1.35;">
        ${escapeHtml(payStatus)}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; text-align: right; font-weight: 700; color: #047857; white-space: nowrap; line-height: 1.35;">
        ${escapeHtml(formatINR(paid))}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; text-align: right; font-weight: 700; color: ${balance > 0 ? '#b45309' : '#047857'}; white-space: nowrap; line-height: 1.35;">
        ${escapeHtml(formatINR(balance))}
      </td>
    </tr>
  `;
}

function createPageShell({ isFirstPage, customer, summary, startDateLabel, endDateLabel, periodLabel, settings }) {
  const companyName = settings?.companyName || 'GK Metal Testing Lab';
  const companyAddr = formatAddress(settings?.address);
  const clientAddr = formatAddress(customer?.billingAddress);

  const wrapper = document.createElement('div');
  wrapper.style.width = '1060px';
  wrapper.style.padding = '22px 26px';
  wrapper.style.boxSizing = 'border-box';
  wrapper.style.background = '#ffffff';
  wrapper.style.color = '#0f172a';
  wrapper.style.fontFamily = "'Segoe UI', Arial, sans-serif";
  wrapper.style.fontSize = '11px';
  wrapper.style.display = 'flex';
  wrapper.style.flexDirection = 'column';
  wrapper.style.justifyContent = 'space-between';

  const topHtml = isFirstPage
    ? `
      <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px;">
        <div>
          <div style="font-size: 18px; font-weight: 800; color: #0f172a; letter-spacing: 0.4px; line-height: 1.25;">${escapeHtml(companyName)}</div>
          ${companyAddr ? `<div style="font-size: 10px; color: #475569; margin-top: 2px; line-height: 1.3;">${escapeHtml(companyAddr)}</div>` : ''}
          <div style="font-size: 10px; color: #475569; margin-top: 2px; line-height: 1.3;">
            ${settings?.gstin ? `GSTIN: <strong>${escapeHtml(settings.gstin)}</strong>` : ''}
            ${settings?.email ? ` • Email: ${escapeHtml(settings.email)}` : ''}
            ${settings?.phone ? ` • Ph: ${escapeHtml(settings.phone)}` : ''}
          </div>
        </div>
        <div style="text-align: right;">
          <div style="font-size: 15px; font-weight: 800; color: #0369a1; text-transform: uppercase; line-height: 1.25;">Client Statement</div>
          <div style="font-size: 10.5px; font-weight: 700; color: #0f172a; margin-top: 3px; line-height: 1.3;">
            Start Date: ${escapeHtml(startDateLabel)} &nbsp;|&nbsp; End Date: ${escapeHtml(endDateLabel)}
          </div>
          <div style="font-size: 9.5px; color: #64748b; margin-top: 2px; line-height: 1.3;">
            Period: ${escapeHtml(periodLabel || 'All Time')} • Generated: ${escapeHtml(formatDate(new Date().toISOString()))}
          </div>
        </div>
      </div>

      <div style="display: grid; grid-template-columns: 1.5fr 1fr 1fr 1fr; gap: 10px; margin-bottom: 14px;">
        <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px;">
          <div style="font-size: 9px; font-weight: 700; text-transform: uppercase; color: #64748b; letter-spacing: 0.5px;">Client</div>
          <div style="font-size: 12.5px; font-weight: 800; color: #0f172a; margin-top: 3px; line-height: 1.25;">${escapeHtml(customer?.companyName || '—')}</div>
          <div style="font-size: 9.5px; color: #475569; margin-top: 2px; line-height: 1.3;">
            ${customer?.customerId ? `ID: ${escapeHtml(customer.customerId)}` : ''}
            ${customer?.gstin ? ` • GSTIN: ${escapeHtml(customer.gstin)}` : ''}
          </div>
          ${clientAddr ? `<div style="font-size: 9.5px; color: #64748b; margin-top: 2px; line-height: 1.3;">${escapeHtml(clientAddr)}</div>` : ''}
        </div>

        <div style="background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; justify-content: center;">
          <div style="font-size: 9.5px; font-weight: 700; text-transform: uppercase; color: #0369a1;">Total Invoice Count</div>
          <div style="font-size: 18px; font-weight: 800; color: #0c4a6e; margin-top: 3px; line-height: 1.2;">${summary.totalInvoicesCount}</div>
          <div style="font-size: 9.5px; font-weight: 600; color: #0284c7; margin-top: 2px;">${escapeHtml(startDateLabel)} → ${escapeHtml(endDateLabel)}</div>
        </div>

        <div style="background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; justify-content: center;">
          <div style="font-size: 9.5px; font-weight: 700; text-transform: uppercase; color: #047857;">Amount Paid</div>
          <div style="font-size: 16px; font-weight: 800; color: #064e3b; margin-top: 3px; line-height: 1.2;">${escapeHtml(formatINR(summary.amountPaid))}</div>
          <div style="font-size: 9.5px; font-weight: 600; color: #059669; margin-top: 2px;">Selected Period</div>
        </div>

        <div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; justify-content: center;">
          <div style="font-size: 9.5px; font-weight: 700; text-transform: uppercase; color: #b45309;">Amount Pending</div>
          <div style="font-size: 16px; font-weight: 800; color: #78350f; margin-top: 3px; line-height: 1.2;">${escapeHtml(formatINR(summary.amountPending))}</div>
          <div style="font-size: 9.5px; font-weight: 600; color: #d97706; margin-top: 2px;">Selected Period</div>
        </div>
      </div>
    `
    : `
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1.5px solid #0f172a; padding-bottom: 6px; margin-bottom: 10px;">
        <div style="font-size: 12px; font-weight: 800; color: #0f172a;">${escapeHtml(companyName)} — ${escapeHtml(customer?.companyName || '')}</div>
        <div style="font-size: 10px; color: #475569;">Start Date: ${escapeHtml(startDateLabel)} | End Date: ${escapeHtml(endDateLabel)} • Continued</div>
      </div>
    `;

  wrapper.innerHTML = `
    <div class="pdf-body">
      ${topHtml}
      <table style="width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1;">
        <thead>
          <tr style="background: #0f172a; color: #ffffff; font-size: 10px; text-transform: uppercase;">
            <th style="padding: 10px 8px; text-align: left; vertical-align: middle; line-height: 1.25; width: 140px;">Invoice Number</th>
            <th style="padding: 10px 8px; text-align: left; vertical-align: middle; line-height: 1.25; width: 95px;">Date</th>
            <th style="padding: 10px 8px; text-align: left; vertical-align: middle; line-height: 1.25;">Services &amp; Line Items</th>
            <th style="padding: 10px 8px; text-align: left; vertical-align: middle; line-height: 1.25; width: 145px;">Tested On Dates</th>
            <th style="padding: 10px 8px; text-align: center; vertical-align: middle; line-height: 1.25; width: 110px;">Payment Status</th>
            <th style="padding: 10px 8px; text-align: right; vertical-align: middle; line-height: 1.25; width: 105px;">Paid</th>
            <th style="padding: 10px 8px; text-align: right; vertical-align: middle; line-height: 1.25; width: 105px;">Balance</th>
          </tr>
        </thead>
        <tbody class="pdf-tbody"></tbody>
      </table>
    </div>
    <div class="pdf-footer" style="margin-top: 10px; padding-top: 6px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 9px; color: #64748b;">
      <span>Computer Generated Client Statement • ${escapeHtml(companyName)}</span>
      <span class="pdf-page-num"></span>
    </div>
  `;

  return wrapper;
}

/**
 * Generates and downloads a multi-page A4 Landscape PDF statement with:
 * - Start Date & End Date of selected range
 * - Total Invoice Count, Amount Paid, Amount Pending above the table
 * - Only: Invoice Number, Date, Services & Line Items, Tested On Dates, Payment Status, Paid, Balance
 * - No total row below the columns
 */
export async function exportClientStatementToPDF({ customer, invoices, summary, periodLabel, startDate, endDate, settings }) {
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '0';
  host.style.zIndex = '-99999';
  host.style.background = '#ffffff';
  document.body.appendChild(host);

  try {
    const pages = [];
    const MAX_PAGE_HEIGHT = 740;
    const { startDateLabel, endDateLabel } = getDisplayRangeDates(startDate, endDate, invoices);

    let currentPage = createPageShell({
      isFirstPage: true,
      customer,
      summary,
      startDateLabel,
      endDateLabel,
      periodLabel,
      settings
    });
    host.appendChild(currentPage);
    let currentTbody = currentPage.querySelector('.pdf-tbody');

    if (invoices.length === 0) {
      const emptyTr = document.createElement('tr');
      emptyTr.innerHTML = `<td colspan="7" style="padding: 24px; text-align: center; color: #64748b;">No invoices found for the selected period.</td>`;
      currentTbody.appendChild(emptyTr);
    } else {
      for (let i = 0; i < invoices.length; i++) {
        const tempTable = document.createElement('tbody');
        tempTable.innerHTML = buildRowHtml(invoices[i], i);
        const rowEl = tempTable.firstElementChild;
        currentTbody.appendChild(rowEl);

        if (currentPage.scrollHeight > MAX_PAGE_HEIGHT && currentTbody.children.length > 1) {
          currentTbody.removeChild(rowEl);
          pages.push(currentPage);

          currentPage = createPageShell({
            isFirstPage: false,
            customer,
            summary,
            startDateLabel,
            endDateLabel,
            periodLabel,
            settings
          });
          host.appendChild(currentPage);
          currentTbody = currentPage.querySelector('.pdf-tbody');
          currentTbody.appendChild(rowEl);
        }
      }
    }

    pages.push(currentPage);

    const pdf = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
      compress: true
    });

    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();

    for (let pIdx = 0; pIdx < pages.length; pIdx++) {
      const pageEl = pages[pIdx];
      pageEl.style.minHeight = '748px';
      const pageNumEl = pageEl.querySelector('.pdf-page-num');
      if (pageNumEl) {
        pageNumEl.textContent = `Page ${pIdx + 1} of ${pages.length}`;
      }

      const canvas = await html2canvas(pageEl, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        logging: false,
        backgroundColor: '#ffffff',
        width: 1060,
        windowWidth: 1060
      });

      if (pIdx > 0) pdf.addPage('a4', 'landscape');
      const imgData = canvas.toDataURL('image/png');
      const renderHeight = Math.min(pageHeight, (canvas.height * pageWidth) / canvas.width);
      pdf.addImage(imgData, 'PNG', 0, 0, pageWidth, renderHeight, undefined, 'FAST');
    }

    const safeClient = sanitizeFilename(customer?.companyName || 'Client');
    const safePeriod = sanitizeFilename(periodLabel || 'All_Time');
    pdf.save(`Statement_${safeClient}_${safePeriod}.pdf`);
  } finally {
    if (document.body.contains(host)) {
      document.body.removeChild(host);
    }
  }
}

/**
 * Generates and downloads an Excel (.xlsx) workbook for Company Statement / All Invoices
 */
export function exportCompanyStatementToExcel({
  title = 'COMPANY STATEMENT',
  filterLabel = 'All Customers',
  filenamePrefix = 'Company_Statement',
  invoices,
  summary,
  periodLabel,
  startDate,
  endDate,
  settings
}) {
  const companyName = settings?.companyName || 'GK Metal Testing Lab';
  const { startDateLabel, endDateLabel } = getDisplayRangeDates(startDate, endDate, invoices);

  const wsData = [];
  const rowHeights = [];

  // Row 0: Title Banner (8 columns A-H)
  const titleStyle = {
    font: { name: 'Calibri', sz: 14, bold: true, color: { rgb: 'FFFFFF' } },
    fill: { fgColor: { rgb: '0F172A' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BORDER
  };
  wsData.push([
    makeCell(`${companyName.toUpperCase()} — ${title}`, titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle),
    makeCell('', titleStyle)
  ]);
  rowHeights.push({ hpt: 32 });

  // Row 1: Filter Scope & Date Range Strip
  const metaStyle = {
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: '1E293B' } },
    fill: { fgColor: { rgb: 'F1F5F9' } },
    alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
    border: THIN_BORDER
  };
  const metaCenterStyle = {
    ...metaStyle,
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true }
  };
  wsData.push([
    makeCell(`Scope: ${filterLabel}`, metaStyle),
    makeCell('', metaStyle),
    makeCell('', metaStyle),
    makeCell(`Start Date: ${startDateLabel}`, metaCenterStyle),
    makeCell(`End Date: ${endDateLabel}`, metaCenterStyle),
    makeCell(`Period: ${periodLabel || 'All Time'}`, metaCenterStyle),
    makeCell('', metaCenterStyle),
    makeCell('', metaCenterStyle)
  ]);
  rowHeights.push({ hpt: 26 });

  // Row 2: Spacer
  wsData.push(['', '', '', '', '', '', '', '']);
  rowHeights.push({ hpt: 10 });

  // Row 3: Summary Card Labels
  const cardLabelBase = {
    font: { name: 'Calibri', sz: 9, bold: true },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BORDER
  };
  const countLabelStyle = { ...cardLabelBase, font: { ...cardLabelBase.font, color: { rgb: '0369A1' } }, fill: { fgColor: { rgb: 'E0F2FE' } } };
  const paidLabelStyle = { ...cardLabelBase, font: { ...cardLabelBase.font, color: { rgb: '047857' } }, fill: { fgColor: { rgb: 'D1FAE5' } } };
  const pendLabelStyle = { ...cardLabelBase, font: { ...cardLabelBase.font, color: { rgb: 'B45309' } }, fill: { fgColor: { rgb: 'FEF3C7' } } };

  wsData.push([
    makeCell('TOTAL INVOICE COUNT', countLabelStyle),
    makeCell('', countLabelStyle),
    makeCell('AMOUNT PAID', paidLabelStyle),
    makeCell('', paidLabelStyle),
    makeCell('', paidLabelStyle),
    makeCell('AMOUNT PENDING', pendLabelStyle),
    makeCell('', pendLabelStyle),
    makeCell('', pendLabelStyle)
  ]);
  rowHeights.push({ hpt: 22 });

  // Row 4: Summary Card Values
  const cardValBase = {
    font: { name: 'Calibri', sz: 13, bold: true },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BORDER
  };
  const countValStyle = { ...cardValBase, font: { ...cardValBase.font, color: { rgb: '0C4A6E' } }, fill: { fgColor: { rgb: 'F0F9FF' } } };
  const paidValStyle = { ...cardValBase, font: { ...cardValBase.font, color: { rgb: '064E3B' } }, fill: { fgColor: { rgb: 'ECFDF5' } }, numFmt: '"₹"#,##0.00' };
  const pendValStyle = { ...cardValBase, font: { ...cardValBase.font, color: { rgb: '78350F' } }, fill: { fgColor: { rgb: 'FFFBEB' } }, numFmt: '"₹"#,##0.00' };

  wsData.push([
    makeCell(summary.totalInvoicesCount, countValStyle),
    makeCell('', countValStyle),
    makeCell(Number(summary.amountPaid.toFixed(2)), paidValStyle),
    makeCell('', paidValStyle),
    makeCell('', paidValStyle),
    makeCell(Number(summary.amountPending.toFixed(2)), pendValStyle),
    makeCell('', pendValStyle),
    makeCell('', pendValStyle)
  ]);
  rowHeights.push({ hpt: 28 });

  // Row 5: Spacer
  wsData.push(['', '', '', '', '', '', '', '']);
  rowHeights.push({ hpt: 12 });

  // Row 6: Table Headers
  const thBase = {
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
    fill: { fgColor: { rgb: '0F172A' } },
    border: THIN_BORDER
  };
  wsData.push([
    makeCell('Invoice Number', { ...thBase, alignment: { horizontal: 'left', vertical: 'center' } }),
    makeCell('Date', { ...thBase, alignment: { horizontal: 'center', vertical: 'center' } }),
    makeCell('Customer Name', { ...thBase, alignment: { horizontal: 'left', vertical: 'center' } }),
    makeCell('Services & Line Items', { ...thBase, alignment: { horizontal: 'left', vertical: 'center' } }),
    makeCell('Tested On Dates', { ...thBase, alignment: { horizontal: 'center', vertical: 'center' } }),
    makeCell('Payment Status', { ...thBase, alignment: { horizontal: 'center', vertical: 'center' } }),
    makeCell('Paid', { ...thBase, alignment: { horizontal: 'right', vertical: 'center' } }),
    makeCell('Balance', { ...thBase, alignment: { horizontal: 'right', vertical: 'center' } })
  ]);
  rowHeights.push({ hpt: 28 });

  // Data rows (no total row below)
  invoices.forEach((inv, idx) => {
    const balance = getInvoicePendingBalance(inv);
    const paid = Number(inv.paidAmount) || 0;
    const payStatus = getInvoiceBillPaymentStatus(inv);
    const itemsText = summarizeItemsForExcel(inv.items);
    const testedText = summarizeTestedDatesForExcel(inv.items);
    const custName = inv.buyerSnapshot?.companyName || inv.customer?.companyName || '—';
    const rowBg = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';

    let statusColors = { font: 'B45309', bg: 'FFFBEB' };
    if (payStatus === 'Paid') statusColors = { font: '047857', bg: 'ECFDF5' };
    else if (payStatus === 'Partially Paid') statusColors = { font: '0369A1', bg: 'F0F9FF' };
    else if (payStatus === 'Cancelled') statusColors = { font: 'BE123C', bg: 'FFF1F2' };

    wsData.push([
      makeCell(formatInvoiceNumber(inv.invoiceNumber), {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: '0F172A' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
        border: THIN_BORDER
      }),
      makeCell(formatDate(inv.invoiceDate || inv.createdAt), {
        font: { name: 'Calibri', sz: 10, color: { rgb: '334155' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: THIN_BORDER
      }),
      makeCell(custName, {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: '1E293B' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
        border: THIN_BORDER
      }),
      makeCell(itemsText, {
        font: { name: 'Calibri', sz: 10, color: { rgb: '0F172A' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
        border: THIN_BORDER
      }),
      makeCell(testedText, {
        font: { name: 'Calibri', sz: 10, color: { rgb: '0369A1' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        border: THIN_BORDER
      }),
      makeCell(payStatus, {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: statusColors.font } },
        fill: { fgColor: { rgb: statusColors.bg } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: THIN_BORDER
      }),
      makeCell(Number(paid.toFixed(2)), {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: '047857' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'right', vertical: 'center' },
        numFmt: '"₹"#,##0.00',
        border: THIN_BORDER
      }),
      makeCell(Number(balance.toFixed(2)), {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: balance > 0 ? 'B45309' : '047857' } },
        fill: { fgColor: { rgb: rowBg } },
        alignment: { horizontal: 'right', vertical: 'center' },
        numFmt: '"₹"#,##0.00',
        border: THIN_BORDER
      })
    ]);

    const custLines = estimateWrappedLines(custName, 26);
    const itemLines = estimateWrappedLines(itemsText, 46);
    const dateLines = estimateWrappedLines(testedText, 22);
    const maxLines = Math.max(1, custLines, itemLines, dateLines);
    rowHeights.push({ hpt: Math.max(30, maxLines * 16 + 12) });
  });

  const ws = XLSX.utils.aoa_to_sheet(wsData);
  ws['!cols'] = [
    { wch: 22 }, // Invoice Number
    { wch: 15 }, // Date
    { wch: 30 }, // Customer Name
    { wch: 52 }, // Services & Line Items
    { wch: 24 }, // Tested On Dates
    { wch: 17 }, // Payment Status
    { wch: 17 }, // Paid
    { wch: 17 }  // Balance
  ];
  ws['!rows'] = rowHeights;
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } }, // Title Banner
    { s: { r: 1, c: 0 }, e: { r: 1, c: 2 } }, // Scope
    { s: { r: 1, c: 5 }, e: { r: 1, c: 7 } }, // Period
    { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } }, // Card 1 Label
    { s: { r: 4, c: 0 }, e: { r: 4, c: 1 } }, // Card 1 Value
    { s: { r: 3, c: 2 }, e: { r: 3, c: 4 } }, // Card 2 Label
    { s: { r: 4, c: 2 }, e: { r: 4, c: 4 } }, // Card 2 Value
    { s: { r: 3, c: 5 }, e: { r: 3, c: 7 } }, // Card 3 Label
    { s: { r: 4, c: 5 }, e: { r: 4, c: 7 } }  // Card 3 Value
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Company Statement');

  const safePeriod = sanitizeFilename(periodLabel || 'All_Time');
  XLSX.writeFile(wb, `${sanitizeFilename(filenamePrefix)}_${safePeriod}.xlsx`);
}

function buildCompanyRowHtml(inv, idx) {
  const balance = getInvoicePendingBalance(inv);
  const paid = Number(inv.paidAmount) || 0;
  const payStatus = getInvoiceBillPaymentStatus(inv);
  const custName = inv.buyerSnapshot?.companyName || inv.customer?.companyName || '—';
  const isCancelled = inv.status === 'Cancelled';

  const itemsHtml = (inv.items || []).map((it, i) => {
    const day = it.dayType || it.visitType;
    const notes = it.notes || it.remarks;
    return `
      <div style="margin-bottom: 5px; ${i > 0 ? 'padding-top: 4px; border-top: 1px dashed #e2e8f0;' : ''}">
        <div style="font-weight: 700; color: #0f172a; line-height: 1.35;">${escapeHtml(it.description || 'Testing Service')}</div>
        <div style="font-size: 9.5px; color: #475569; line-height: 1.35;">
          Qty: ${escapeHtml(it.quantity || 1)} ${escapeHtml(it.per || 'No.')} × ${escapeHtml(formatINR(it.rate || 0))} = <strong>${escapeHtml(formatINR(it.taxableAmount ?? ((it.quantity || 1) * (it.rate || 0))))}</strong>
          ${day ? ` • ${escapeHtml(day)}` : ''}
        </div>
        ${notes ? `<div style="font-size: 9.5px; color: #475569; font-style: italic; line-height: 1.35;">${escapeHtml(notes)}</div>` : ''}
      </div>
    `;
  }).join('') || '<span style="color:#94a3b8;">—</span>';

  const testedDatesList = (inv.items || []).map(getInvoiceTestedDatesText).filter(Boolean);
  const testedDatesHtml = testedDatesList.length > 0
    ? testedDatesList.map(d => `<div style="line-height: 1.4;">${escapeHtml(d)}</div>`).join('')
    : '<span style="color:#94a3b8;">—</span>';

  let statusColor = '#b45309';
  if (payStatus === 'Paid') statusColor = '#047857';
  else if (payStatus === 'Partially Paid') statusColor = '#0369a1';
  else if (payStatus === 'Cancelled') statusColor = '#be123c';

  return `
    <tr style="border-bottom: 1px solid #cbd5e1; background: ${idx % 2 === 1 ? '#f8fafc' : '#ffffff'}; ${isCancelled ? 'opacity: 0.65;' : ''}">
      <td style="padding: 10px 8px; vertical-align: middle; font-weight: 700; color: #0f172a; line-height: 1.35;">
        ${escapeHtml(formatInvoiceNumber(inv.invoiceNumber))}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; color: #334155; white-space: nowrap; line-height: 1.35;">
        ${escapeHtml(formatDate(inv.invoiceDate || inv.createdAt))}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; font-weight: 600; color: #1e293b; font-size: 10px; line-height: 1.35;">
        ${escapeHtml(custName)}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; font-size: 10px;">
        ${itemsHtml}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; font-size: 10px; color: #0369a1;">
        ${testedDatesHtml}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; text-align: center; font-size: 10.5px; font-weight: 700; color: ${statusColor}; white-space: nowrap; line-height: 1.35;">
        ${escapeHtml(payStatus)}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; text-align: right; font-weight: 700; color: #047857; white-space: nowrap; line-height: 1.35;">
        ${escapeHtml(formatINR(paid))}
      </td>
      <td style="padding: 10px 8px; vertical-align: middle; text-align: right; font-weight: 700; color: ${balance > 0 ? '#b45309' : '#047857'}; white-space: nowrap; line-height: 1.35;">
        ${escapeHtml(formatINR(balance))}
      </td>
    </tr>
  `;
}

function createCompanyPageShell({ isFirstPage, title, filterLabel, summary, startDateLabel, endDateLabel, periodLabel, settings }) {
  const companyName = settings?.companyName || 'GK Metal Testing Lab';
  const companyAddr = formatAddress(settings?.address);

  const wrapper = document.createElement('div');
  wrapper.style.width = '1060px';
  wrapper.style.padding = '22px 26px';
  wrapper.style.boxSizing = 'border-box';
  wrapper.style.background = '#ffffff';
  wrapper.style.color = '#0f172a';
  wrapper.style.fontFamily = "'Segoe UI', Arial, sans-serif";
  wrapper.style.fontSize = '11px';
  wrapper.style.display = 'flex';
  wrapper.style.flexDirection = 'column';
  wrapper.style.justifyContent = 'space-between';

  const topHtml = isFirstPage
    ? `
      <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px;">
        <div>
          <div style="font-size: 18px; font-weight: 800; color: #0f172a; letter-spacing: 0.4px; line-height: 1.25;">${escapeHtml(companyName)}</div>
          ${companyAddr ? `<div style="font-size: 10px; color: #475569; margin-top: 2px; line-height: 1.3;">${escapeHtml(companyAddr)}</div>` : ''}
          <div style="font-size: 10px; color: #475569; margin-top: 2px; line-height: 1.3;">
            ${settings?.gstin ? `GSTIN: <strong>${escapeHtml(settings.gstin)}</strong>` : ''}
            ${settings?.email ? ` • Email: ${escapeHtml(settings.email)}` : ''}
            ${settings?.phone ? ` • Ph: ${escapeHtml(settings.phone)}` : ''}
          </div>
        </div>
        <div style="text-align: right;">
          <div style="font-size: 15px; font-weight: 800; color: #0369a1; text-transform: uppercase; line-height: 1.25;">${escapeHtml(title)}</div>
          <div style="font-size: 10.5px; font-weight: 700; color: #0f172a; margin-top: 3px; line-height: 1.3;">
            Start Date: ${escapeHtml(startDateLabel)} &nbsp;|&nbsp; End Date: ${escapeHtml(endDateLabel)}
          </div>
          <div style="font-size: 9.5px; color: #64748b; margin-top: 2px; line-height: 1.3;">
            Scope: ${escapeHtml(filterLabel)} • Period: ${escapeHtml(periodLabel || 'All Time')}
          </div>
        </div>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; margin-bottom: 14px;">
        <div style="background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 10px 14px; display: flex; flex-direction: column; justify-content: center;">
          <div style="font-size: 9.5px; font-weight: 700; text-transform: uppercase; color: #0369a1;">Total Invoice Count</div>
          <div style="font-size: 18px; font-weight: 800; color: #0c4a6e; margin-top: 3px; line-height: 1.2;">${summary.totalInvoicesCount}</div>
          <div style="font-size: 9.5px; font-weight: 600; color: #0284c7; margin-top: 2px;">${escapeHtml(startDateLabel)} → ${escapeHtml(endDateLabel)}</div>
        </div>

        <div style="background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 10px 14px; display: flex; flex-direction: column; justify-content: center;">
          <div style="font-size: 9.5px; font-weight: 700; text-transform: uppercase; color: #047857;">Amount Paid</div>
          <div style="font-size: 16px; font-weight: 800; color: #064e3b; margin-top: 3px; line-height: 1.2;">${escapeHtml(formatINR(summary.amountPaid))}</div>
          <div style="font-size: 9.5px; font-weight: 600; color: #059669; margin-top: 2px;">Selected Period</div>
        </div>

        <div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 10px 14px; display: flex; flex-direction: column; justify-content: center;">
          <div style="font-size: 9.5px; font-weight: 700; text-transform: uppercase; color: #b45309;">Amount Pending</div>
          <div style="font-size: 16px; font-weight: 800; color: #78350f; margin-top: 3px; line-height: 1.2;">${escapeHtml(formatINR(summary.amountPending))}</div>
          <div style="font-size: 9.5px; font-weight: 600; color: #d97706; margin-top: 2px;">Selected Period</div>
        </div>
      </div>
    `
    : `
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1.5px solid #0f172a; padding-bottom: 6px; margin-bottom: 10px;">
        <div style="font-size: 12px; font-weight: 800; color: #0f172a;">${escapeHtml(companyName)} — ${escapeHtml(title)}</div>
        <div style="font-size: 10px; color: #475569;">Start Date: ${escapeHtml(startDateLabel)} | End Date: ${escapeHtml(endDateLabel)} • Continued</div>
      </div>
    `;

  wrapper.innerHTML = `
    <div class="pdf-body">
      ${topHtml}
      <table style="width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1;">
        <thead>
          <tr style="background: #0f172a; color: #ffffff; font-size: 10px; text-transform: uppercase;">
            <th style="padding: 10px 8px; text-align: left; vertical-align: middle; line-height: 1.25; width: 125px;">Invoice Number</th>
            <th style="padding: 10px 8px; text-align: left; vertical-align: middle; line-height: 1.25; width: 88px;">Date</th>
            <th style="padding: 10px 8px; text-align: left; vertical-align: middle; line-height: 1.25; width: 170px;">Customer Name</th>
            <th style="padding: 10px 8px; text-align: left; vertical-align: middle; line-height: 1.25;">Services &amp; Line Items</th>
            <th style="padding: 10px 8px; text-align: left; vertical-align: middle; line-height: 1.25; width: 125px;">Tested On Dates</th>
            <th style="padding: 10px 8px; text-align: center; vertical-align: middle; line-height: 1.25; width: 95px;">Payment Status</th>
            <th style="padding: 10px 8px; text-align: right; vertical-align: middle; line-height: 1.25; width: 95px;">Paid</th>
            <th style="padding: 10px 8px; text-align: right; vertical-align: middle; line-height: 1.25; width: 95px;">Balance</th>
          </tr>
        </thead>
        <tbody class="pdf-tbody"></tbody>
      </table>
    </div>
    <div class="pdf-footer" style="margin-top: 10px; padding-top: 6px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 9px; color: #64748b;">
      <span>Computer Generated ${escapeHtml(title)} • ${escapeHtml(companyName)}</span>
      <span class="pdf-page-num"></span>
    </div>
  `;

  return wrapper;
}

/**
 * Generates and downloads a multi-page A4 Landscape PDF for Company Statement / All Invoices
 */
export async function exportCompanyStatementToPDF({
  title = 'Company Statement',
  filterLabel = 'All Customers',
  filenamePrefix = 'Company_Statement',
  invoices,
  summary,
  periodLabel,
  startDate,
  endDate,
  settings
}) {
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '0';
  host.style.zIndex = '-99999';
  host.style.background = '#ffffff';
  document.body.appendChild(host);

  try {
    const pages = [];
    const MAX_PAGE_HEIGHT = 740;
    const { startDateLabel, endDateLabel } = getDisplayRangeDates(startDate, endDate, invoices);

    let currentPage = createCompanyPageShell({
      isFirstPage: true,
      title,
      filterLabel,
      summary,
      startDateLabel,
      endDateLabel,
      periodLabel,
      settings
    });
    host.appendChild(currentPage);
    let currentTbody = currentPage.querySelector('.pdf-tbody');

    if (invoices.length === 0) {
      const emptyTr = document.createElement('tr');
      emptyTr.innerHTML = `<td colspan="8" style="padding: 24px; text-align: center; color: #64748b;">No invoices found for the selected period.</td>`;
      currentTbody.appendChild(emptyTr);
    } else {
      for (let i = 0; i < invoices.length; i++) {
        const tempTable = document.createElement('tbody');
        tempTable.innerHTML = buildCompanyRowHtml(invoices[i], i);
        const rowEl = tempTable.firstElementChild;
        currentTbody.appendChild(rowEl);

        if (currentPage.scrollHeight > MAX_PAGE_HEIGHT && currentTbody.children.length > 1) {
          currentTbody.removeChild(rowEl);
          pages.push(currentPage);

          currentPage = createCompanyPageShell({
            isFirstPage: false,
            title,
            filterLabel,
            summary,
            startDateLabel,
            endDateLabel,
            periodLabel,
            settings
          });
          host.appendChild(currentPage);
          currentTbody = currentPage.querySelector('.pdf-tbody');
          currentTbody.appendChild(rowEl);
        }
      }
    }

    pages.push(currentPage);

    const pdf = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
      compress: true
    });

    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();

    for (let pIdx = 0; pIdx < pages.length; pIdx++) {
      const pageEl = pages[pIdx];
      pageEl.style.minHeight = '748px';
      const pageNumEl = pageEl.querySelector('.pdf-page-num');
      if (pageNumEl) {
        pageNumEl.textContent = `Page ${pIdx + 1} of ${pages.length}`;
      }

      const canvas = await html2canvas(pageEl, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        logging: false,
        backgroundColor: '#ffffff',
        width: 1060,
        windowWidth: 1060
      });

      if (pIdx > 0) pdf.addPage('a4', 'landscape');
      const imgData = canvas.toDataURL('image/png');
      const renderHeight = Math.min(pageHeight, (canvas.height * pageWidth) / canvas.width);
      pdf.addImage(imgData, 'PNG', 0, 0, pageWidth, renderHeight, undefined, 'FAST');
    }

    const safePeriod = sanitizeFilename(periodLabel || 'All_Time');
    pdf.save(`${sanitizeFilename(filenamePrefix)}_${safePeriod}.pdf`);
  } finally {
    if (document.body.contains(host)) {
      document.body.removeChild(host);
    }
  }
}
