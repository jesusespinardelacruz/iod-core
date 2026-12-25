import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DEFAULT_PDF_LOGO_PATH = resolve(ROOT, 'public/assets/iod-mng-black.png');
const LEGACY_DEFAULT_ISSUER_NAMES = new Set(['hortelano digital']);
const LEGACY_DEFAULT_LOCALITIES = new Set(['almonaster la real']);

const COLORS = Object.freeze({
  graphite: '#202124',
  charcoal: '#303236',
  offWhite: '#F7F6F3',
  white: '#FFFFFF',
  softGrey: '#E3E2DE',
  mutedGrey: '#5E6166',
  terracotta: '#C17154',
  deepTerracotta: '#A65339'
});

let cachedDefaultLogoBuffer = null;

const PAGE_MARGIN = 48;
const FOOTER_RESERVE = 46;

function text(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function multilineText(value) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function formatMoney(cents) {
  const numeric = (Number(cents) || 0) / 100;
  return `${numeric.toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} €`;
}

function formatDate(value) {
  if (!value) return '—';
  const raw = String(value).slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('es-ES');
}

function formatAddress(entity) {
  if (!entity) return [];
  const lines = [];
  if (text(entity.address)) lines.push(text(entity.address));
  const cityParts = [
    text(entity.postalCode),
    text(entity.localityName || entity.city)
  ].filter(Boolean).join(' ');
  const location = [cityParts, text(entity.province)].filter(Boolean).join(' · ');
  if (location) lines.push(location);
  if (text(entity.country)) lines.push(text(entity.country));
  return lines;
}

export function safeQuotePdfFilename(quoteNumber) {
  const base = text(quoteNumber)
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'sin-numero';
  return `IOD-CORE-Presupuesto-${base}.pdf`;
}

function stripLegacyDefault(value, legacySet) {
  const normalized = text(value);
  return legacySet.has(normalized.toLowerCase()) ? '' : normalized;
}

async function loadLogoBuffer(issuerLogoBuffer = null, logoPath = null) {
  if (Buffer.isBuffer(issuerLogoBuffer) && issuerLogoBuffer.length > 0) return issuerLogoBuffer;
  if (logoPath) {
    try {
      return await readFile(logoPath);
    } catch {
      return null;
    }
  }
  if (cachedDefaultLogoBuffer) return cachedDefaultLogoBuffer;
  try {
    cachedDefaultLogoBuffer = await readFile(DEFAULT_PDF_LOGO_PATH);
    return cachedDefaultLogoBuffer;
  } catch {
    return null;
  }
}

export async function generateQuotePdfBuffer({
  quote,
  quoteVersion,
  quoteLines = [],
  project = null,
  client = null,
  issuerProfile = null,
  logoPath = null
} = {}) {
  if (!quote || !quoteVersion) {
    const error = new Error('No hay datos suficientes para generar el PDF del presupuesto.');
    error.statusCode = 400;
    throw error;
  }

  // Merge optional Fase 3 issuer profile / snapshot without inventing missing fields.
  const hasCustomIssuerProfile = Boolean(issuerProfile && typeof issuerProfile === 'object');
  const storedIssuer = quoteVersion.issuerSnapshot || {};
  const isV2Snapshot = Number(storedIssuer.snapshotVersion) === 2;
  const rawCompanyName = hasCustomIssuerProfile
    ? text(issuerProfile.companyName || issuerProfile.tradeName)
    : (isV2Snapshot
        ? text(storedIssuer.companyName || storedIssuer.tradeName)
        : stripLegacyDefault(storedIssuer.companyName || storedIssuer.tradeName || storedIssuer.legalName, LEGACY_DEFAULT_ISSUER_NAMES));
  const rawLegalName = hasCustomIssuerProfile
    ? text(issuerProfile.legalName)
    : (isV2Snapshot
        ? text(storedIssuer.legalName)
        : stripLegacyDefault(storedIssuer.legalName, LEGACY_DEFAULT_ISSUER_NAMES));
  const rawLocality = hasCustomIssuerProfile
    ? text(issuerProfile.localityName || issuerProfile.city)
    : (isV2Snapshot
        ? text(storedIssuer.localityName || storedIssuer.city)
        : stripLegacyDefault(storedIssuer.localityName || storedIssuer.city, LEGACY_DEFAULT_LOCALITIES));
  const issuer = {
    companyName: rawCompanyName,
    legalName: rawLegalName,
    personalName: text(hasCustomIssuerProfile ? issuerProfile.personalName : storedIssuer.personalName),
    taxId: text(hasCustomIssuerProfile ? issuerProfile.taxId : storedIssuer.taxId),
    address: text(hasCustomIssuerProfile ? issuerProfile.address : storedIssuer.address),
    postalCode: text(hasCustomIssuerProfile ? issuerProfile.postalCode : storedIssuer.postalCode),
    localityName: rawLocality,
    province: text(hasCustomIssuerProfile ? issuerProfile.province : storedIssuer.province),
    country: text(hasCustomIssuerProfile ? issuerProfile.country : storedIssuer.country),
    email: text(hasCustomIssuerProfile ? issuerProfile.email : storedIssuer.email),
    phone: text(hasCustomIssuerProfile ? issuerProfile.phone : storedIssuer.phone),
    website: text(hasCustomIssuerProfile ? issuerProfile.website : storedIssuer.website)
  };
  const issuerAuthor = issuer.companyName || issuer.legalName || issuer.personalName || '';
  const hasAnyIssuerIdentity = Boolean(
    issuer.companyName || issuer.legalName || issuer.personalName || issuer.taxId
    || issuer.address || issuer.postalCode || issuer.localityName || issuer.province
    || issuer.country || issuer.email || issuer.phone || issuer.website
    || (hasCustomIssuerProfile && (issuerProfile.logoBuffer || issuerProfile.logoPath))
  );
  const useCustomLogoOnly = hasCustomIssuerProfile || isV2Snapshot || hasAnyIssuerIdentity;
  const logoBuffer = useCustomLogoOnly
    ? (Buffer.isBuffer(issuerProfile?.logoBuffer) && issuerProfile.logoBuffer.length > 0
        ? issuerProfile.logoBuffer
        : (logoPath ? await loadLogoBuffer(null, logoPath) : null))
    : await loadLogoBuffer(null, null);
  const sortedLines = [...quoteLines].sort(
    (left, right) => (Number(left.sortOrder) || 0) - (Number(right.sortOrder) || 0)
  );

  return new Promise((resolvePdf, rejectPdf) => {
    const chunks = [];
    const doc = new PDFDocument({
      size: 'A4',
      margin: PAGE_MARGIN,
      bufferPages: true,
      info: {
        Title: `Presupuesto ${text(quote.number) || ''} v${Number(quoteVersion.version) || 1}`.trim(),
        ...(issuerAuthor ? { Author: issuerAuthor } : {}),
        Subject: 'Presupuesto comercial',
        Creator: 'IOD CORE — Management Platform'
      }
    });

    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolvePdf(Buffer.concat(chunks)));
    doc.on('error', rejectPdf);

    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const contentWidth = pageWidth - PAGE_MARGIN * 2;
    const contentBottom = pageHeight - PAGE_MARGIN - FOOTER_RESERVE;

    // Column geometry for concept table
    const colConceptWidth = Math.round(contentWidth * 0.56);
    const colQtyWidth = Math.round(contentWidth * 0.10);
    const colUnitWidth = Math.round(contentWidth * 0.17);
    const colTotalWidth = contentWidth - colConceptWidth - colQtyWidth - colUnitWidth;

    const colConceptX = PAGE_MARGIN;
    const colQtyX = colConceptX + colConceptWidth;
    const colUnitX = colQtyX + colQtyWidth;
    const colTotalX = colUnitX + colUnitWidth;

    const drawAccentBar = () => {
      doc.save();
      doc.rect(0, 0, pageWidth, 6).fill(COLORS.terracotta);
      doc.restore();
    };

    const drawTableHeader = (y) => {
      const headerHeight = 26;
      doc.save();
      doc.rect(PAGE_MARGIN, y, contentWidth, headerHeight).fill(COLORS.charcoal);
      doc.fillColor(COLORS.offWhite).font('Helvetica-Bold').fontSize(8.5);
      doc.text('CONCEPTO', colConceptX + 10, y + 8, { width: colConceptWidth - 16 });
      doc.text('CANT.', colQtyX, y + 8, { width: colQtyWidth - 8, align: 'right' });
      doc.text('PRECIO UD.', colUnitX, y + 8, { width: colUnitWidth - 8, align: 'right' });
      doc.text('SUBTOTAL', colTotalX, y + 8, { width: colTotalWidth - 10, align: 'right' });
      doc.restore();
      return y + headerHeight;
    };

    const startContinuationPage = () => {
      doc.addPage();
      drawAccentBar();
      const y = PAGE_MARGIN;
      doc.save();
      doc.fillColor(COLORS.mutedGrey).font('Helvetica').fontSize(8);
      doc.text(
        `Presupuesto ${text(quote.number)} · v${Number(quoteVersion.version) || 1} (continuación)`,
        PAGE_MARGIN,
        y,
        { width: contentWidth, align: 'right' }
      );
      doc.restore();
      return y + 18;
    };

    // Page 1 header
    drawAccentBar();
    let y = PAGE_MARGIN;

    const issuerLeftWidth = Math.round(contentWidth * 0.56);
    const metaBoxWidth = contentWidth - issuerLeftWidth - 20;
    const metaBoxX = PAGE_MARGIN + issuerLeftWidth + 20;

    let issuerY = y;
    let issuerTextX = PAGE_MARGIN;
    let issuerTextWidth = issuerLeftWidth;
    let logoBottomY = y;

    const issuerTitle = issuer.legalName || issuer.companyName || issuer.personalName;
    const issuerLines = [
      issuer.companyName && issuer.companyName.toLowerCase() !== issuerTitle.toLowerCase() ? issuer.companyName : '',
      issuer.personalName && issuer.personalName.toLowerCase() !== issuerTitle.toLowerCase() ? issuer.personalName : '',
      issuer.taxId ? `NIF/CIF: ${issuer.taxId}` : '',
      ...formatAddress(issuer),
      [issuer.email, issuer.phone].filter(Boolean).join(' · '),
      issuer.website
    ].filter(Boolean);

    if (logoBuffer) {
      try {
        if (!useCustomLogoOnly && !issuerTitle) {
          // Legacy visual header logo (iod-mng-black.png) sized cleanly while preserving aspect ratio.
          const logoFit = issuerLines.length ? 82 : 104;
          const logoOffsetY = issuerLines.length ? y - 8 : y - 14;
          doc.image(logoBuffer, PAGE_MARGIN, logoOffsetY, { fit: [logoFit, logoFit] });
          logoBottomY = logoOffsetY + logoFit - 12;
          if (issuerLines.length) {
            issuerTextX = PAGE_MARGIN + logoFit + 12;
            issuerTextWidth = issuerLeftWidth - logoFit - 12;
          }
        } else {
          // Configured corporate logo: supports square, horizontal, and vertical ratios safely.
          const maxLogoW = 92;
          const maxLogoH = 54;
          doc.image(logoBuffer, PAGE_MARGIN, issuerY, { fit: [maxLogoW, maxLogoH] });
          logoBottomY = issuerY + maxLogoH + 4;
          issuerTextX = PAGE_MARGIN + maxLogoW + 14;
          issuerTextWidth = issuerLeftWidth - maxLogoW - 14;
        }
      } catch {
        // Ignore invalid/unreadable logo without failing PDF generation.
      }
    }

    if (issuerTitle) {
      doc.fillColor(COLORS.graphite).font('Helvetica-Bold').fontSize(15);
      doc.text(issuerTitle, issuerTextX, issuerY, { width: issuerTextWidth });
      issuerY = doc.y + 2;
    }

    if (issuerLines.length) {
      doc.fillColor(COLORS.mutedGrey).font('Helvetica').fontSize(8.5);
      for (const line of issuerLines) {
        doc.text(line, issuerTextX, issuerY, { width: issuerTextWidth });
        issuerY = doc.y + 1;
      }
    }

    issuerY = Math.max(issuerY, logoBottomY);

    // Quote metadata box (sin mostrar el estado comercial)
    const metaRows = [
      ['Referencia', text(quote.number) || 'Sin número'],
      ['Versión', `v${Number(quoteVersion.version) || 1}`],
      ['Fecha', formatDate(quoteVersion.issueDate || quoteVersion.createdAt)],
      ...(quoteVersion.validUntil ? [['Válido hasta', formatDate(quoteVersion.validUntil)]] : [])
    ];

    const metaPadding = 12;
    const metaRowHeight = 14;
    const metaBoxHeight = metaPadding * 2 + 18 + metaRows.length * metaRowHeight;

    doc.save();
    doc.roundedRect(metaBoxX, y, metaBoxWidth, metaBoxHeight, 4).fillAndStroke(COLORS.offWhite, COLORS.softGrey);
    doc.rect(metaBoxX, y, metaBoxWidth, 3).fill(COLORS.terracotta);
    doc.fillColor(COLORS.graphite).font('Helvetica-Bold').fontSize(10.5);
    doc.text('PRESUPUESTO', metaBoxX + metaPadding, y + 10, { width: metaBoxWidth - metaPadding * 2 });
    let metaY = y + 28;
    for (const [label, value] of metaRows) {
      doc.fillColor(COLORS.mutedGrey).font('Helvetica').fontSize(8);
      doc.text(label, metaBoxX + metaPadding, metaY, { width: 78 });
      doc.fillColor(COLORS.graphite).font('Helvetica-Bold').fontSize(8.5);
      doc.text(value, metaBoxX + metaPadding + 78, metaY, {
        width: metaBoxWidth - metaPadding * 2 - 78,
        align: 'right'
      });
      metaY += metaRowHeight;
    }
    doc.restore();

    y = Math.max(issuerY, y + metaBoxHeight) + 20;

    // Horizontal divider
    doc.save();
    doc.moveTo(PAGE_MARGIN, y).lineTo(pageWidth - PAGE_MARGIN, y).lineWidth(0.75).stroke(COLORS.softGrey);
    doc.restore();
    y += 16;

    // Client & optional project section
    const clientSnap = quoteVersion.clientSnapshot || {};
    const clientDisplayName = text(clientSnap.name) || text(client?.name) || 'Cliente';
    const clientDetails = [
      text(clientSnap.taxId) ? `NIF/CIF: ${text(clientSnap.taxId)}` : '',
      text(clientSnap.contact) ? `Contacto: ${text(clientSnap.contact)}` : '',
      ...formatAddress(clientSnap),
      [text(clientSnap.email), text(clientSnap.phone)].filter(Boolean).join(' · ')
    ].filter(Boolean);

    const clientColumnWidth = project ? Math.round(contentWidth * 0.62) : contentWidth;

    doc.fillColor(COLORS.deepTerracotta).font('Helvetica-Bold').fontSize(7.5);
    doc.text('CLIENTE', PAGE_MARGIN, y, { width: clientColumnWidth });
    let clientY = y + 12;
    doc.fillColor(COLORS.graphite).font('Helvetica-Bold').fontSize(11);
    doc.text(clientDisplayName, PAGE_MARGIN, clientY, { width: clientColumnWidth });
    clientY = doc.y + 2;

    if (clientDetails.length) {
      doc.fillColor(COLORS.mutedGrey).font('Helvetica').fontSize(8.5);
      for (const line of clientDetails) {
        doc.text(line, PAGE_MARGIN, clientY, { width: clientColumnWidth });
        clientY = doc.y + 1;
      }
    }

    let projectBottomY = clientY;
    if (project && text(project.name)) {
      const projX = PAGE_MARGIN + clientColumnWidth + 20;
      const projWidth = contentWidth - clientColumnWidth - 20;
      doc.fillColor(COLORS.deepTerracotta).font('Helvetica-Bold').fontSize(7.5);
      doc.text('PROYECTO RELACIONADO', projX, y, { width: projWidth });
      doc.fillColor(COLORS.graphite).font('Helvetica-Bold').fontSize(10);
      doc.text(text(project.name), projX, y + 12, { width: projWidth });
      projectBottomY = doc.y + 2;
      if (text(project.status)) {
        doc.fillColor(COLORS.mutedGrey).font('Helvetica').fontSize(8.5);
        doc.text(`Estado: ${text(project.status)}`, projX, projectBottomY, { width: projWidth });
        projectBottomY = doc.y + 1;
      }
    }

    y = Math.max(clientY, projectBottomY) + 20;

    // Concepts table
    y = drawTableHeader(y);

    if (!sortedLines.length) {
      doc.save();
      doc.rect(PAGE_MARGIN, y, contentWidth, 32).stroke(COLORS.softGrey);
      doc.fillColor(COLORS.mutedGrey).font('Helvetica-Oblique').fontSize(9);
      doc.text('Este presupuesto no contiene conceptos registrados.', PAGE_MARGIN + 10, y + 11, {
        width: contentWidth - 20
      });
      doc.restore();
      y += 32;
    } else {
      for (let index = 0; index < sortedLines.length; index += 1) {
        const line = sortedLines[index];
        const title = text(line.name) || 'Concepto sin nombre';
        const description = multilineText(line.description);
        const periodLabel = text(line.billingPeriod) ? `Periodicidad: ${text(line.billingPeriod)}` : '';
        const quantity = Math.max(1, Number(line.quantity) || 1);
        const unitPrice = Number(line.agreedUnitPriceCents) || 0;
        const lineTotal = Number.isFinite(Number(line.lineTotalCents))
          ? Number(line.lineTotalCents)
          : quantity * unitPrice;

        doc.font('Helvetica-Bold').fontSize(9);
        const titleHeight = doc.heightOfString(title, { width: colConceptWidth - 18 });

        let descHeight = 0;
        const extraDesc = [description, periodLabel].filter(Boolean).join('\n');
        if (extraDesc) {
          doc.font('Helvetica').fontSize(8);
          descHeight = doc.heightOfString(extraDesc, { width: colConceptWidth - 18 }) + 3;
        }

        const rowHeight = Math.max(28, 16 + titleHeight + descHeight);

        if (y + rowHeight > contentBottom) {
          y = startContinuationPage();
          y = drawTableHeader(y);
        }

        doc.save();
        if (index % 2 === 1) {
          doc.rect(PAGE_MARGIN, y, contentWidth, rowHeight).fill('#FAF9F6');
        }
        doc.moveTo(PAGE_MARGIN, y + rowHeight)
          .lineTo(pageWidth - PAGE_MARGIN, y + rowHeight)
          .lineWidth(0.5)
          .stroke(COLORS.softGrey);

        doc.fillColor(COLORS.graphite).font('Helvetica-Bold').fontSize(9);
        doc.text(title, colConceptX + 10, y + 8, { width: colConceptWidth - 18 });

        if (extraDesc) {
          doc.fillColor(COLORS.mutedGrey).font('Helvetica').fontSize(8);
          doc.text(extraDesc, colConceptX + 10, y + 8 + titleHeight + 2, { width: colConceptWidth - 18 });
        }

        doc.fillColor(COLORS.graphite).font('Helvetica').fontSize(9);
        doc.text(String(quantity), colQtyX, y + 8, { width: colQtyWidth - 8, align: 'right' });
        doc.text(formatMoney(unitPrice), colUnitX, y + 8, { width: colUnitWidth - 8, align: 'right' });
        doc.font('Helvetica-Bold').fontSize(9);
        doc.text(formatMoney(lineTotal), colTotalX, y + 8, { width: colTotalWidth - 10, align: 'right' });
        doc.restore();

        y += rowHeight;
      }
    }

    // Totals block
    const totalsRows = [
      ['Base imponible', formatMoney(quoteVersion.baseCents)]
    ];
    if (quoteVersion.vatEnabled) {
      totalsRows.push([`IVA (${Number(quoteVersion.vatRate) || 0} %)`, formatMoney(quoteVersion.vatCents)]);
    }
    if (quoteVersion.withholdingEnabled) {
      totalsRows.push([`IRPF (${Number(quoteVersion.withholdingRate) || 0} %)`, `-${formatMoney(quoteVersion.withholdingCents)}`]);
    }

    const totalsBoxWidth = 230;
    const totalsBoxX = pageWidth - PAGE_MARGIN - totalsBoxWidth;
    const totalsBlockHeight = 20 + totalsRows.length * 18 + 38;

    y += 18;
    if (y + totalsBlockHeight > contentBottom) {
      y = startContinuationPage();
    }

    doc.save();
    let totY = y;
    for (const [label, value] of totalsRows) {
      doc.fillColor(COLORS.mutedGrey).font('Helvetica').fontSize(9);
      doc.text(label, totalsBoxX + 10, totY, { width: 120 });
      doc.fillColor(COLORS.graphite).font('Helvetica-Bold').fontSize(9);
      doc.text(value, totalsBoxX + 125, totY, { width: totalsBoxWidth - 135, align: 'right' });
      totY += 18;
    }

    totY += 4;
    doc.roundedRect(totalsBoxX, totY, totalsBoxWidth, 34, 4).fill(COLORS.charcoal);
    doc.rect(totalsBoxX, totY, totalsBoxWidth, 2.5).fill(COLORS.terracotta);
    doc.fillColor(COLORS.offWhite).font('Helvetica-Bold').fontSize(10);
    doc.text('TOTAL', totalsBoxX + 12, totY + 11, { width: 80 });
    doc.fontSize(12);
    doc.text(formatMoney(quoteVersion.totalCents), totalsBoxX + 86, totY + 10, {
      width: totalsBoxWidth - 98,
      align: 'right'
    });
    doc.restore();

    y = totY + 52;

    // Optional notes & commercial conditions
    const infoSections = [];
    if (multilineText(quoteVersion.notes)) {
      infoSections.push({ title: 'OBSERVACIONES', body: multilineText(quoteVersion.notes) });
    }
    const paymentLines = [
      multilineText(quoteVersion.paymentTerms),
      text(quoteVersion.paymentMethod) ? `Método de pago: ${text(quoteVersion.paymentMethod)}` : '',
      text(quoteVersion.ibanSnapshot) ? `IBAN: ${text(quoteVersion.ibanSnapshot)}` : ''
    ].filter(Boolean);
    if (paymentLines.length) {
      infoSections.push({ title: 'CONDICIONES COMERCIALES Y PAGO', body: paymentLines.join('\n') });
    }

    for (const section of infoSections) {
      doc.font('Helvetica').fontSize(8.5);
      const bodyHeight = doc.heightOfString(section.body, { width: contentWidth - 20 });
      const blockHeight = 26 + bodyHeight + 12;

      if (y + blockHeight > contentBottom) {
        y = startContinuationPage();
      }

      doc.save();
      doc.roundedRect(PAGE_MARGIN, y, contentWidth, blockHeight, 4)
        .fillAndStroke(COLORS.offWhite, COLORS.softGrey);
      doc.fillColor(COLORS.deepTerracotta).font('Helvetica-Bold').fontSize(7.5);
      doc.text(section.title, PAGE_MARGIN + 10, y + 9, { width: contentWidth - 20 });
      doc.fillColor(COLORS.graphite).font('Helvetica').fontSize(8.5);
      doc.text(section.body, PAGE_MARGIN + 10, y + 22, { width: contentWidth - 20 });
      doc.restore();

      y += blockHeight + 12;
    }

    // Stamp footers on all pages
    const pageRange = doc.bufferedPageRange();
    const totalPages = pageRange.count;
    for (let i = 0; i < totalPages; i += 1) {
      doc.switchToPage(pageRange.start + i);
      const footerLineY = pageHeight - PAGE_MARGIN - 20;
      doc.save();
      doc.moveTo(PAGE_MARGIN, footerLineY)
        .lineTo(pageWidth - PAGE_MARGIN, footerLineY)
        .lineWidth(0.5)
        .stroke(COLORS.softGrey);
      doc.fillColor(COLORS.mutedGrey).font('Helvetica').fontSize(7.5);
      doc.text(
        'IOD CORE — Management Platform',
        PAGE_MARGIN,
        footerLineY + 7,
        { width: contentWidth * 0.65, lineBreak: false }
      );
      doc.text(
        `Página ${i + 1} de ${totalPages}`,
        PAGE_MARGIN + contentWidth * 0.65,
        footerLineY + 7,
        { width: contentWidth * 0.35, align: 'right', lineBreak: false }
      );
      doc.restore();
    }

    doc.end();
  });
}
