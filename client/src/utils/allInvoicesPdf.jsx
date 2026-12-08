import React from 'react';
import { createRoot } from 'react-dom/client';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import InvoiceDocument from '../components/invoice/InvoiceDocument';

function sanitizeFilename(str) {
  return String(str || 'All_Time')
    .replace(/[\/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function waitForImages(container) {
  const images = Array.from(container.getElementsByTagName('img'));
  return Promise.all(
    images.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        img.onload = resolve;
        img.onerror = resolve;
      });
    })
  );
}

function nextRenderTick() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      setTimeout(resolve, 60);
    });
  });
}

/**
 * Renders every invoice using the original <InvoiceDocument /> layout into a single multi-page PDF.
 * One page per original invoice (196.79mm x 270.33mm), matching InvoiceDetailPage PDF output.
 */
export async function exportAllOriginalInvoicesToPDF({ invoices = [], periodLabel = 'All_Time', onProgress }) {
  if (!Array.isArray(invoices) || invoices.length === 0) {
    throw new Error('No invoices found for the selected period');
  }

  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '0';
  host.style.width = '760px';
  host.style.minWidth = '760px';
  host.style.maxWidth = '760px';
  host.style.zIndex = '-99999';
  host.style.background = '#ffffff';
  document.body.appendChild(host);

  const root = createRoot(host);

  try {
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [196.79, 270.33],
      compress: true
    });

    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();

    for (let i = 0; i < invoices.length; i++) {
      if (onProgress) onProgress(i + 1, invoices.length);

      root.render(
        <InvoiceDocument
          invoice={invoices[i]}
          id={`bulk-invoice-doc-${i}`}
          isPrintMode={false}
        />
      );

      await nextRenderTick();
      await waitForImages(host);

      const docElement = host.firstElementChild;
      if (!docElement) continue;

      const canvas = await html2canvas(docElement, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        logging: false,
        backgroundColor: '#ffffff',
        width: 760,
        windowWidth: 760
      });

      if (i > 0) {
        pdf.addPage([196.79, 270.33], 'portrait');
      }

      const imgData = canvas.toDataURL('image/png');
      const proportionalHeight = (canvas.height * pageWidth) / canvas.width;

      if (proportionalHeight <= pageHeight) {
        pdf.addImage(imgData, 'PNG', 0, 0, pageWidth, proportionalHeight, undefined, 'FAST');
      } else {
        const scaledWidth = (canvas.width * pageHeight) / canvas.height;
        const xOffset = Math.max(0, (pageWidth - scaledWidth) / 2);
        pdf.addImage(imgData, 'PNG', xOffset, 0, scaledWidth, pageHeight, undefined, 'FAST');
      }
    }

    const safePeriod = sanitizeFilename(periodLabel || 'All_Time');
    pdf.save(`All_Original_Invoices_${safePeriod}.pdf`);
  } finally {
    root.unmount();
    if (document.body.contains(host)) {
      document.body.removeChild(host);
    }
  }
}
