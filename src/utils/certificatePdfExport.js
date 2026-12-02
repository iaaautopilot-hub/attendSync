import jsPDF from 'jspdf';
import JSZip from 'jszip';

const PAGE_W = 297; // Landscape A4 width (mm)
const PAGE_H = 210; // Landscape A4 height (mm)

const imageCache = new Map();

/**
 * Loads an image from a URL or base64 data URI and returns an HTMLImageElement + dimensions.
 */
const loadImageAsset = async (src) => {
  if (!src) return null;
  if (imageCache.has(src)) return imageCache.get(src);

  const resolvedSrc = src.startsWith('data:') || src.startsWith('http')
    ? src
    : `${window.location.origin}${src.startsWith('/') ? src : `/${src}`}`;

  const img = await new Promise((resolve) => {
    const el = new Image();
    el.crossOrigin = 'Anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = resolvedSrc;
  });

  if (img) {
    imageCache.set(src, img);
  }
  return img;
};

/**
 * Detects jsPDF image format from source string.
 */
const detectFormat = (src = '') => {
  if (src.startsWith('data:image/jpeg') || src.startsWith('data:image/jpg') || src.toLowerCase().endsWith('.jpg') || src.toLowerCase().endsWith('.jpeg')) {
    return 'JPEG';
  }
  return 'PNG';
};

/**
 * Draws an image centered inside a bounding box while preserving aspect ratio.
 */
const drawImageContained = (doc, img, src, boxX, boxY, boxW, boxH) => {
  if (!img || !img.naturalWidth || !img.naturalHeight) return;
  const imgRatio = img.naturalWidth / img.naturalHeight;
  const boxRatio = boxW / boxH;

  let drawW = boxW;
  let drawH = boxH;
  if (imgRatio > boxRatio) {
    drawH = boxW / imgRatio;
  } else {
    drawW = boxH * imgRatio;
  }

  const x = boxX + (boxW - drawW) / 2;
  const y = boxY + (boxH - drawH) / 2;

  try {
    doc.addImage(img, detectFormat(src), x, y, drawW, drawH);
  } catch (err) {
    console.warn('Could not draw image in certificate PDF:', err);
  }
};

/**
 * Formats an ISO date string (YYYY-MM-DD) into a readable long date.
 * - style 'dmy': "2 December 2026"
 * - style 'mdy': "December 2, 2026"
 */
export const formatCertificateDate = (dateStr, style = 'dmy') => {
  if (!dateStr) return '-';
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return dateStr;
  const [y, m, d] = parts.map(Number);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return dateStr;

  const dateObj = new Date(y, m - 1, d);
  const monthName = dateObj.toLocaleString('en-US', { month: 'long' });
  if (style === 'mdy') {
    return `${monthName} ${d}, ${y}`;
  }
  return `${d} ${monthName} ${y}`;
};

/**
 * Draws the 3-column document control footer at the bottom of a landscape A4 page.
 */
const drawFooter = (doc, settings) => {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 15, 15);
  doc.text(settings.doc_code || 'IAA/FOP/F/026', 3.5, PAGE_H - 3.2, { align: 'left' });
  doc.text(settings.revision_text || 'REVISION 01/ JAN 2023', PAGE_W / 2, PAGE_H - 3.2, { align: 'center' });
  doc.text(settings.company_name || 'PT INDONESIA AIRASIA', PAGE_W - 3.5, PAGE_H - 3.2, { align: 'right' });
};

/**
 * Draws a signatory block (optional stamp + optional signature + name + rule + title).
 */
const drawSignatoryBlock = (doc, {
  centerX,
  nameY,
  name,
  title,
  signatureImg,
  signatureSrc,
  showSignature,
  stampImg,
  stampSrc,
  showStamp
}) => {
  // Stamp positioned slightly left behind signature (matching official AirAsia layout)
  if (showStamp && stampImg) {
    drawImageContained(doc, stampImg, stampSrc, centerX - 38, nameY - 20, 38, 16);
  }

  // Signature centered over the name line
  if (showSignature && signatureImg) {
    drawImageContained(doc, signatureImg, signatureSrc, centerX - 24, nameY - 29, 48, 34);
  }

  // Signatory Name
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11.8);
  doc.setTextColor(20, 20, 20);
  doc.text(name || '', centerX, nameY, { align: 'center' });

  // Horizontal divider line
  const lineHalfW = Math.max(30, Math.min(44, (doc.getTextWidth(name || '') / 2) + 4));
  doc.setDrawColor(35, 35, 35);
  doc.setLineWidth(0.35);
  doc.line(centerX - lineHalfW, nameY + 2.8, centerX + lineHalfW, nameY + 2.8);

  // Signatory Title
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11.5);
  doc.setTextColor(25, 25, 25);
  doc.text(title || '', centerX, nameY + 8.5, { align: 'center' });
};

/**
 * Draws decorative geometric red & black chevrons on the edges for Certificate of Appreciation.
 */
const drawAppreciationDecorations = (doc) => {
  const aaRed = [235, 32, 39];
  const aaBlack = [12, 12, 12];

  // Top-left large red diamond/chevron
  doc.setFillColor(...aaRed);
  doc.triangle(0, 24, 38, 69, 0, 114, 'F');
  // Top-left black outline accent
  doc.setDrawColor(...aaBlack);
  doc.setLineWidth(1.6);
  doc.line(0, 12, 32, 48);
  doc.line(32, 48, 0, 88);

  // Bottom-left black filled chevron + red outline
  doc.setFillColor(...aaBlack);
  doc.triangle(0, 152, 15, 171, 0, 190, 'F');
  doc.setDrawColor(...aaRed);
  doc.setLineWidth(1.4);
  doc.line(0, 136, 26, 169);
  doc.line(26, 169, 0, 202);

  // Top-right black filled chevron + red outline
  doc.setFillColor(...aaBlack);
  doc.triangle(PAGE_W, 34, PAGE_W - 19, 57, PAGE_W, 80, 'F');
  doc.setDrawColor(...aaRed);
  doc.setLineWidth(1.4);
  doc.line(PAGE_W, 20, PAGE_W - 31, 57);
  doc.line(PAGE_W - 31, 57, PAGE_W, 94);

  // Bottom-right red filled chevron + black outline
  doc.setFillColor(...aaRed);
  doc.triangle(PAGE_W, 124, PAGE_W - 26, 156, PAGE_W, 188, 'F');
  doc.setDrawColor(...aaBlack);
  doc.setLineWidth(1.5);
  doc.line(PAGE_W, 144, PAGE_W - 30, 178);
  doc.line(PAGE_W - 30, 178, PAGE_W - 8, PAGE_H);
};

/**
 * Renders 2 pages (Front + Syllabus) for Certificate of Training (IAA/FOP/F/026).
 */
const renderTrainingCertificatePages = (doc, item, settings, assets, isFirstPage) => {
  if (!isFirstPage) {
    doc.addPage('a4', 'landscape');
  }

  // ==================== PAGE 1: FRONT ====================
  if (assets.pilotFrontBg) {
    doc.addImage(assets.pilotFrontBg, 'JPEG', 0, 0, PAGE_W, PAGE_H);
  }

  // Participant Name
  const recipientName = String(item.participantName || '').trim();
  let nameFontSize = 30;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(nameFontSize);
  while (doc.getTextWidth(recipientName) > 215 && nameFontSize > 16) {
    nameFontSize -= 2;
    doc.setFontSize(nameFontSize);
  }
  doc.setTextColor(12, 12, 12);
  doc.text(recipientName, PAGE_W / 2, 98, { align: 'center' });

  // Rule below name
  doc.setDrawColor(50, 50, 50);
  doc.setLineWidth(0.45);
  doc.line(38, 105, PAGE_W - 38, 105);

  // Certificate No
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 15, 15);
  doc.text(`Certificate No: ${item.certificateNo || '-'}`, PAGE_W / 2, 112, { align: 'center' });

  // Completion text
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(14.5);
  doc.setTextColor(20, 20, 20);
  doc.text('Has successfully completed', PAGE_W / 2, 126.5, { align: 'center' });

  // Type of Training + Status (Italic)
  const trainingLine = [item.trainingTitle, item.trainingStatus].filter(Boolean).join(' ').trim();
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(14.5);
  const trainingLines = doc.splitTextToSize(trainingLine || '-', 220);
  doc.text(trainingLines, PAGE_W / 2, 134.8, { align: 'center' });

  const extraOffset = Math.max(0, (trainingLines.length - 1) * 6.2);

  // Duration & Date Passed
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(14.5);
  const durVal = item.durationHours !== undefined && item.durationHours !== '' ? item.durationHours : 0;
  doc.text(`Conducted with total of ${durVal} hours`, PAGE_W / 2, 143.5 + extraOffset, { align: 'center' });
  doc.text(`Date Passed, ${formatCertificateDate(item.datePassed, 'dmy')}`, PAGE_W / 2, 152 + extraOffset, { align: 'center' });

  // Primary Signatory (Director of Flight Operations)
  drawSignatoryBlock(doc, {
    centerX: PAGE_W / 2,
    nameY: 187,
    name: settings.primary_signatory_name,
    title: settings.primary_signatory_title,
    signatureImg: assets.primarySigImg,
    signatureSrc: assets.primarySigSrc,
    showSignature: settings.show_primary_signature !== false,
    stampImg: assets.primaryStampImg,
    stampSrc: assets.primaryStampSrc,
    showStamp: settings.show_primary_stamp !== false
  });

  drawFooter(doc, settings);

  // ==================== PAGE 2: SYLLABUS ====================
  doc.addPage('a4', 'landscape');

  if (assets.pilotSyllabusBg) {
    doc.addImage(assets.pilotSyllabusBg, 'JPEG', 0, 0, PAGE_W, PAGE_H);
  }

  // Syllabus Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(12, 12, 12);
  const syllabusHeading = `Syllabus ${item.trainingTitle || ''}`.trim();
  const headingLines = doc.splitTextToSize(syllabusHeading, 210);
  doc.text(headingLines, PAGE_W / 2, 52.5, { align: 'center' });

  // Syllabus Table Geometry
  const tableX = 31;
  const tableW = PAGE_W - 62; // 235mm
  const headerY = 61;
  const headerH = 11;
  const bodyY = headerY + headerH;
  const bodyH = 64;
  const totalY = bodyY + bodyH;
  const totalH = 11;
  const evalY = totalY + totalH;
  const evalH = 11;

  // Header Row: "Subject"
  doc.setFillColor(242, 242, 242);
  doc.setDrawColor(195, 195, 195);
  doc.setLineWidth(0.35);
  doc.rect(tableX, headerY, tableW, headerH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 15, 15);
  doc.text('Subject', PAGE_W / 2, headerY + 7.5, { align: 'center' });

  // Body Box: Syllabus content
  doc.setFillColor(255, 255, 255);
  doc.rect(tableX, bodyY, tableW, bodyH, 'FD');

  const rawSyllabus = (item.syllabusContent || '').trim() || item.trainingTitle || '-';
  let bodyFontSize = 11;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(bodyFontSize);
  let syllabusLines = doc.splitTextToSize(rawSyllabus, tableW - 10);

  // Auto-shrink slightly if syllabus has many lines
  while (syllabusLines.length * (bodyFontSize * 0.45) > (bodyH - 8) && bodyFontSize > 7.5) {
    bodyFontSize -= 0.5;
    doc.setFontSize(bodyFontSize);
    syllabusLines = doc.splitTextToSize(rawSyllabus, tableW - 10);
  }
  doc.setTextColor(25, 25, 25);
  doc.text(syllabusLines, tableX + 5, bodyY + 7.5);

  // Total Hour Row
  doc.setFillColor(255, 255, 255);
  doc.rect(tableX, totalY, tableW, totalH, 'FD');
  const totalLabel = 'Total Hour: ';
  const totalVal = `${durVal} hours`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  const wLabel = doc.getTextWidth(totalLabel);
  doc.setFont('helvetica', 'normal');
  const wVal = doc.getTextWidth(totalVal);
  const totalStartX = (PAGE_W - (wLabel + wVal)) / 2;

  doc.setFont('helvetica', 'bold');
  doc.text(totalLabel, totalStartX, totalY + 7.5);
  doc.setFont('helvetica', 'normal');
  doc.text(totalVal, totalStartX + wLabel, totalY + 7.5);

  // Evaluation Status Row: "Evaluation Status: Pass/Failed" with strikethrough
  doc.setFillColor(255, 255, 255);
  doc.rect(tableX, evalY, tableW, evalH, 'FD');
  const evalPrefix = 'Evaluation Status: ';
  const passText = 'Pass';
  const slashText = '/';
  const failText = 'Failed';

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  const wPrefix = doc.getTextWidth(evalPrefix);
  doc.setFont('helvetica', 'normal');
  const wPass = doc.getTextWidth(passText);
  const wSlash = doc.getTextWidth(slashText);
  const wFail = doc.getTextWidth(failText);

  const evalStartX = (PAGE_W - (wPrefix + wPass + wSlash + wFail)) / 2;
  const evalBaselineY = evalY + 7.5;

  doc.setFont('helvetica', 'bold');
  doc.text(evalPrefix, evalStartX, evalBaselineY);

  doc.setFont('helvetica', 'normal');
  const passX = evalStartX + wPrefix;
  const slashX = passX + wPass;
  const failX = slashX + wSlash;

  doc.text(passText, passX, evalBaselineY);
  doc.text(slashText, slashX, evalBaselineY);
  doc.text(failText, failX, evalBaselineY);

  // Strike through the non-applicable status
  doc.setDrawColor(20, 20, 20);
  doc.setLineWidth(0.45);
  const strikeY = evalBaselineY - 1.3;
  if ((item.evaluationStatus || 'Pass').toLowerCase() === 'failed') {
    doc.line(passX - 0.5, strikeY, passX + wPass + 0.5, strikeY);
  } else {
    doc.line(failX - 0.5, strikeY, failX + wFail + 0.5, strikeY);
  }

  drawFooter(doc, settings);
};

/**
 * Renders 1 page for Certificate of Appreciation (IAA/FOP/O/024).
 */
const renderAppreciationCertificatePage = (doc, item, settings, assets, isFirstPage) => {
  if (!isFirstPage) {
    doc.addPage('a4', 'landscape');
  }

  // Crisp white background + red/black geometric chevrons
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, PAGE_W, PAGE_H, 'F');
  drawAppreciationDecorations(doc);

  // Top Dual Logos (AirAsia Indonesia + Allstars)
  if (assets.aaLogo) {
    drawImageContained(doc, assets.aaLogo, assets.aaLogoSrc, 104, 10, 40, 40);
  }
  if (assets.allstarsLogo) {
    drawImageContained(doc, assets.allstarsLogo, assets.allstarsLogoSrc, 151, 15, 49, 30);
  }

  // Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(26);
  doc.setTextColor(12, 12, 12);
  doc.text('CERTIFICATE OF APPRECIATION', PAGE_W / 2, 66, { align: 'center' });

  // Subtitle
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(15.5);
  doc.setTextColor(25, 25, 25);
  doc.text('This certificate is proudly awarded to', PAGE_W / 2, 84, { align: 'center' });

  // Recipient Name
  const recipientName = String(item.participantName || '').trim();
  let nameFontSize = 28;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(nameFontSize);
  while (doc.getTextWidth(recipientName) > 215 && nameFontSize > 16) {
    nameFontSize -= 2;
    doc.setFontSize(nameFontSize);
  }
  doc.setTextColor(12, 12, 12);
  doc.text(recipientName, PAGE_W / 2, 108, { align: 'center' });

  // Horizontal line below name
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.45);
  doc.line(38, 114.5, PAGE_W - 38, 114.5);

  // Citation Text
  const citation = (item.citationText || '').trim() ||
    `For outstanding dedication, performance, and valuable contribution to ${item.trainingTitle || 'Flight Operations Training'}.`;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(14.5);
  doc.setTextColor(20, 20, 20);
  const citationLines = doc.splitTextToSize(citation, 208);
  doc.text(citationLines, PAGE_W / 2, 124, { align: 'center', lineHeightFactor: 1.3 });

  // Given Date
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12.2);
  doc.setTextColor(25, 25, 25);
  doc.text(`Given this ${formatCertificateDate(item.datePassed, 'mdy')}`, PAGE_W / 2, 156, { align: 'center' });

  // Optional Certificate No (subtle above footer if present)
  if (item.certificateNo) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(110, 110, 110);
    doc.text(`Certificate No: ${item.certificateNo}`, PAGE_W / 2, 163, { align: 'center' });
  }

  // Left Signatory (Secondary — e.g. Chief Pilot Operations)
  if (settings.secondary_signatory_name) {
    drawSignatoryBlock(doc, {
      centerX: 73,
      nameY: 189,
      name: settings.secondary_signatory_name,
      title: settings.secondary_signatory_title,
      signatureImg: assets.secondarySigImg,
      signatureSrc: assets.secondarySigSrc,
      showSignature: settings.show_secondary_signature !== false,
      stampImg: assets.secondaryStampImg,
      stampSrc: assets.secondaryStampSrc,
      showStamp: settings.show_secondary_stamp !== false
    });
  }

  // Right Signatory (Primary — e.g. Director of Flight Operations)
  drawSignatoryBlock(doc, {
    centerX: 222,
    nameY: 189,
    name: settings.primary_signatory_name,
    title: settings.primary_signatory_title,
    signatureImg: assets.primarySigImg,
    signatureSrc: assets.primarySigSrc,
    showSignature: settings.show_primary_signature !== false,
    stampImg: assets.primaryStampImg,
    stampSrc: assets.primaryStampSrc,
    showStamp: settings.show_primary_stamp !== false
  });

  drawFooter(doc, settings);
};

/**
 * Preloads all required image assets for a given template & dynamic settings.
 */
const preloadTemplateAssets = async (templateType, settings) => {
  const primarySigSrc = settings.primary_signature_data || '/templates/default-sig-director.png';
  const primaryStampSrc = settings.primary_stamp_data || '/templates/default-stamp.png';
  const secondarySigSrc = settings.secondary_signature_data || '/templates/default-sig-chief-pilot.png';
  const secondaryStampSrc = settings.secondary_stamp_data || '/templates/default-stamp.png';

  const [
    primarySigImg,
    primaryStampImg,
    secondarySigImg,
    secondaryStampImg,
    pilotFrontBg,
    pilotSyllabusBg,
    aaLogo,
    allstarsLogo
  ] = await Promise.all([
    settings.show_primary_signature !== false ? loadImageAsset(primarySigSrc) : null,
    settings.show_primary_stamp !== false ? loadImageAsset(primaryStampSrc) : null,
    templateType === 'appreciation' && settings.show_secondary_signature !== false ? loadImageAsset(secondarySigSrc) : null,
    templateType === 'appreciation' && settings.show_secondary_stamp !== false ? loadImageAsset(secondaryStampSrc) : null,
    templateType === 'training' ? loadImageAsset('/templates/pilot-front-bg.jpg') : null,
    templateType === 'training' ? loadImageAsset('/templates/pilot-syllabus-bg.jpg') : null,
    templateType === 'appreciation' ? loadImageAsset('/templates/airasia-indonesia-logo.png') : null,
    templateType === 'appreciation' ? loadImageAsset('/templates/allstars-logo.png') : null
  ]);

  return {
    primarySigImg,
    primarySigSrc,
    primaryStampImg,
    primaryStampSrc,
    secondarySigImg,
    secondarySigSrc,
    secondaryStampImg,
    secondaryStampSrc,
    pilotFrontBg,
    pilotSyllabusBg,
    aaLogo,
    aaLogoSrc: '/templates/airasia-indonesia-logo.png',
    allstarsLogo,
    allstarsLogoSrc: '/templates/allstars-logo.png'
  };
};

const sanitizeFilename = (str = '') => {
  return String(str).replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'Certificate';
};

/**
 * Creates a jsPDF document for one or more certificate items.
 */
const createCertificatesDoc = async (items, templateType, settings) => {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const assets = await preloadTemplateAssets(templateType, settings);

  items.forEach((item, index) => {
    const isFirst = index === 0;
    if (templateType === 'appreciation') {
      renderAppreciationCertificatePage(doc, item, settings, assets, isFirst);
    } else {
      renderTrainingCertificatePages(doc, item, settings, assets, isFirst);
    }
  });

  return doc;
};

/**
 * Generates an in-memory Blob URL for live previewing a single certificate in an iframe/modal.
 */
export const buildCertificatePreviewUrl = async (item, templateType, settings) => {
  const doc = await createCertificatesDoc([item], templateType, settings);
  const blob = doc.output('blob');
  return URL.createObjectURL(blob);
};

/**
 * Downloads a single participant's certificate as a PDF file.
 */
export const downloadSingleCertificatePdf = async (item, templateType, settings) => {
  const doc = await createCertificatesDoc([item], templateType, settings);
  const prefix = templateType === 'appreciation' ? 'Certificate_Appreciation' : 'Certificate_Training';
  const safeName = sanitizeFilename(item.participantName);
  const safeNo = sanitizeFilename(item.certificateNo || '');
  doc.save(`${prefix}_${safeName}${safeNo ? `_${safeNo}` : ''}.pdf`);
};

/**
 * Downloads all selected participants' certificates in a single combined multi-page PDF.
 */
export const downloadCombinedCertificatesPdf = async (items, templateType, settings, eventName = 'Training') => {
  if (!items || items.length === 0) return;
  const doc = await createCertificatesDoc(items, templateType, settings);
  const prefix = templateType === 'appreciation' ? 'Certificates_Appreciation' : 'Certificates_Training';
  const safeEvent = sanitizeFilename(eventName);
  doc.save(`${prefix}_${safeEvent}_Bulk_${items.length}.pdf`);
};

/**
 * Downloads individual PDF files for each selected participant bundled inside a single ZIP archive.
 */
export const downloadCertificatesZip = async (items, templateType, settings, eventName = 'Training') => {
  if (!items || items.length === 0) return;
  const zip = new JSZip();
  const assets = await preloadTemplateAssets(templateType, settings);
  const prefix = templateType === 'appreciation' ? 'Certificate_Appreciation' : 'Certificate_Training';

  for (const item of items) {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    if (templateType === 'appreciation') {
      renderAppreciationCertificatePage(doc, item, settings, assets, true);
    } else {
      renderTrainingCertificatePages(doc, item, settings, assets, true);
    }
    const arrayBuffer = doc.output('arraybuffer');
    const safeName = sanitizeFilename(item.participantName);
    const safeNo = sanitizeFilename(item.certificateNo || '');
    zip.file(`${prefix}_${safeName}${safeNo ? `_${safeNo}` : ''}.pdf`, arrayBuffer);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${prefix}_${sanitizeFilename(eventName)}_Individual_${items.length}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};
