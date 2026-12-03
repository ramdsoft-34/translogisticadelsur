// Relación de pago a conductores con el mismo formato de la relación de cobro (encabezado de la empresa, un bloque
// por conductor y placa, total general y firmas), pero con lo que se le paga al conductor:
// N° · Nombre · Placa · Fecha · Planilla · Manifiesto · Destino · Flete · [Auxiliar] · Retefuente · [FOPAT] · Anticipo · Saldo
// (Auxiliar y FOPAT solo salen si algún viaje los tiene). Saldo = flete + auxiliar sin pagar − retefuente − FOPAT − anticipo;
// los préstamos descontados en la liquidación van en una fila del bloque del conductor.
import ExcelJS from 'exceljs';
import { txt, fmtFecha } from '../../utils/texto.js';
import { imagenDeDataUrl } from './manifiesto.js';
import { nuevoPdf, pdfABuffer, numerarPaginas, marcarLibro } from './comun.js';
import { color, nitDe, razon, extension } from './relacionCobro.js';

const BASE = [['N°', 5, 0.45], ['Nombre', 24, 2], ['Placa', 9, 0.8], ['Fecha', 11, 0.95], ['Planilla', 11, 0.9], ['Manifiesto', 15, 1.25], ['Destino', 24, 2]];
const DINERO = [['flete', 'Flete'], ['auxiliar', 'Auxiliar'], ['retefuente', 'Retefuente'], ['fopat', 'FOPAT'], ['anticipo', 'Anticipo'], ['saldo', 'Saldo']];

// Columnas de dinero que salen en este documento (auxiliar y FOPAT solo si hay)
function columnasDinero(totales) {
  return DINERO.filter(([k]) => !['auxiliar', 'fopat'].includes(k) || Math.round(totales[k] || 0) !== 0);
}
const franja = (g) => `${txt(g.conductor).toUpperCase()}  ·  PLACA ${g.placa}  ·  ${g.filas.length} viaje(s)`;
const subtitulo = ({ cliente, desde, hasta, totales }) => `${cliente ? `Empresa: ${txt(cliente.nombre).toUpperCase()}` : 'Todas las empresas'} · ${totales.viajes} viajes · ${totales.conductores} conductor(es)`
  + ` · Del ${fmtFecha(desde)} al ${fmtFecha(hasta)} · Generada el ${fmtFecha(new Date())}`;
export const tituloPago = ({ cliente, desde, hasta }) => `Relación de pagos a conductores${cliente ? ` ${txt(cliente.nombre)}` : ''} del ${fmtFecha(desde)} al ${fmtFecha(hasta)}`;

export async function relacionPagoExcel({ empresa, cliente, desde, hasta, grupos, totales }) {
  const din = columnasDinero(totales);
  const cols = [...BASE.map(([t]) => t), ...din.map(([, t]) => t)];
  const N = cols.length; const D = BASE.length;                 // índice (0) de la primera columna de dinero
  const L = (i) => String.fromCharCode(65 + i);
  const prim = color(empresa?.membrete?.colorPrimario, '0D1117'); const sec = color(empresa?.membrete?.colorSecundario, 'F6B80F');
  const wb = new ExcelJS.Workbook(); wb.creator = razon(empresa);
  const ws = wb.addWorksheet('PAGOS', { pageSetup: { paperSize: 1, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:6' } });
  [...BASE.map(([, w]) => w), ...din.map(() => 13)].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const borde = { style: 'thin', color: { argb: 'FFC9CED6' } }; const bordes = { top: borde, left: borde, bottom: borde, right: borde };
  const relleno = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${argb}` } });
  const membrete = imagenDeDataUrl(empresa?.membrete?.encabezado); const logo = imagenDeDataUrl(empresa?.logo);
  for (let r = 1; r <= 3; r++) ws.getRow(r).height = 20;
  if (membrete) ws.addImage(wb.addImage({ buffer: membrete, extension: extension(membrete) }), { tl: { col: 0, row: 0 }, br: { col: N, row: 3 }, editAs: 'oneCell' });
  else {
    if (logo) ws.addImage(wb.addImage({ buffer: logo, extension: extension(logo) }), { tl: { col: 0, row: 0 }, br: { col: 2, row: 3 }, editAs: 'oneCell' });
    [[razon(empresa), { bold: true, size: 14 }], [`NIT ${nitDe(empresa)}`, { size: 10 }], [txt(empresa?.membrete?.textoPie), { italic: true, size: 9, color: { argb: 'FF555555' } }]]
      .forEach(([t, font], i) => { ws.mergeCells(i + 1, 3, i + 1, N); Object.assign(ws.getCell(i + 1, 3), { value: t, font, alignment: { horizontal: 'center', vertical: 'middle' } }); });
  }
  ws.getRow(4).height = 4;
  for (let c = 1; c <= N; c++) ws.getCell(4, c).fill = relleno(c <= N - 2 ? prim : sec);
  ws.mergeCells(5, 1, 5, N);
  Object.assign(ws.getCell(5, 1), { value: tituloPago({ cliente, desde, hasta }), font: { bold: true, size: 12 }, alignment: { horizontal: 'center', vertical: 'middle', wrapText: true } });
  ws.getRow(5).height = 30;
  ws.mergeCells(6, 1, 6, N);
  Object.assign(ws.getCell(6, 1), { value: subtitulo({ cliente, desde, hasta, totales }), font: { size: 9, color: { argb: 'FF555555' } }, alignment: { horizontal: 'center' } });
  const dinero = (c) => { c.numFmt = '"$" #,##0'; };
  let r = 8; const filasSaldo = [];
  for (const g of grupos) {
    const h = ws.getRow(r);
    cols.forEach((t, i) => Object.assign(h.getCell(i + 1), { value: t, font: { bold: true, size: 9 }, fill: relleno('F1F3F6'), border: bordes, alignment: { horizontal: 'center' } }));
    r++; const primera = r;
    for (const f of g.filas) {
      const fila = ws.getRow(r);
      [f.n, f.conductor, f.placa, new Date(f.fecha), f.planilla || '', f.manifiesto, f.destino].forEach((v, i) => {
        const c = fila.getCell(i + 1); c.value = v; c.border = bordes;
        if (i === 3) c.numFmt = 'dd/mm/yyyy';
        if (i === 0 || i === 2) c.alignment = { horizontal: 'center' };
      });
      din.forEach(([k], j) => { const c = fila.getCell(D + j + 1); c.value = f[k]; c.border = bordes; dinero(c); });
      r++;
    }
    if (g.prestamos) {
      ws.mergeCells(r, 1, r, N - 1);
      Object.assign(ws.getCell(r, 1), { value: 'Préstamos descontados en la liquidación', font: { italic: true, size: 9 }, alignment: { horizontal: 'right' } });
      const c = ws.getCell(r, N); c.value = -g.prestamos; dinero(c); c.font = { italic: true };
      r++;
    }
    // Franja del conductor con sus subtotales
    ws.mergeCells(r, 1, r, D);
    Object.assign(ws.getCell(r, 1), { value: franja(g), font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: relleno(prim) });
    din.forEach(([k], j) => {
      const col = L(D + j);
      const c = ws.getCell(r, D + j + 1);
      c.value = { formula: `SUM(${col}${primera}:${col}${r - 1})`, result: g.totales[k] };
      Object.assign(c, { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: relleno(prim) }); dinero(c);
    });
    filasSaldo.push(r);
    r++;
  }
  // Total general: suma de las franjas de cada conductor
  ws.mergeCells(r, 1, r, D);
  Object.assign(ws.getCell(r, 1), { value: 'TOTAL GENERAL', font: { bold: true, size: 11, color: { argb: 'FFFFFFFF' } }, fill: relleno(prim), alignment: { horizontal: 'right' } });
  din.forEach(([k], j) => {
    const col = L(D + j); const c = ws.getCell(r, D + j + 1);
    c.value = filasSaldo.length ? { formula: filasSaldo.map(x => `${col}${x}`).join('+'), result: totales[k] } : 0;
    Object.assign(c, { font: { bold: true, size: 11, color: { argb: 'FFFFFFFF' } }, fill: relleno(prim) }); dinero(c);
  });
  r += 2;
  ws.mergeCells(r, 1, r, N);
  Object.assign(ws.getCell(r, 1), { value: 'Saldo = flete + auxiliar sin pagar − retefuente − FOPAT − anticipo (− préstamos descontados en la liquidación).', font: { size: 8, italic: true, color: { argb: 'FF555555' } } });
  r += 3;
  ws.getCell(r, 2).value = '_______________________________';
  Object.assign(ws.getCell(r + 1, 2), { value: `Elaboró: ${razon(empresa)}`, font: { size: 9 } });
  ws.views = [{ state: 'frozen', ySplit: 7 }];
  marcarLibro(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function relacionPagoPdf({ empresa, cliente, desde, hasta, grupos, totales }) {
  const din = columnasDinero(totales);
  const cols = [...BASE.map(([t]) => t), ...din.map(([, t]) => t)];
  const D = BASE.length;
  const prim = `#${color(empresa?.membrete?.colorPrimario, '0D1117')}`; const sec = `#${color(empresa?.membrete?.colorSecundario, 'F6B80F')}`;
  const titulo = tituloPago({ cliente, desde, hasta });
  const doc = nuevoPdf(titulo, 'landscape');
  const x0 = doc.page.margins.left; const ancho = doc.page.width - x0 - doc.page.margins.right;
  const pesos = [...BASE.map(([, , p]) => p), ...din.map(() => 1.05)];
  const suma = pesos.reduce((a, b) => a + b, 0); const anchos = pesos.map(p => (p / suma) * ancho);
  const membrete = imagenDeDataUrl(empresa?.membrete?.encabezado); const logo = imagenDeDataUrl(empresa?.logo);
  const encabezado = () => {
    let y = doc.page.margins.top;
    if (membrete) { doc.image(membrete, x0, y, { fit: [ancho, 60], align: 'center' }); y += 64; }
    else {
      if (logo) doc.image(logo, x0, y, { fit: [90, 46] });
      doc.fillColor('#111').font('Helvetica-Bold').fontSize(13).text(razon(empresa), x0 + 100, y + 2, { width: ancho - 200, align: 'center' });
      doc.font('Helvetica').fontSize(9).fillColor('#333').text(`NIT ${nitDe(empresa)}`, x0 + 100, doc.y + 1, { width: ancho - 200, align: 'center' });
      y += 50;
    }
    doc.rect(x0, y, ancho * 0.82, 3).fill(prim); doc.rect(x0 + ancho * 0.82, y, ancho * 0.18, 3).fill(sec);
    return y + 8;
  };
  let y = encabezado();
  doc.fillColor('#111').font('Helvetica-Bold').fontSize(11).text(titulo, x0, y, { width: ancho, align: 'center' });
  doc.font('Helvetica').fontSize(8).fillColor('#555').text(subtitulo({ cliente, desde, hasta, totales }), x0, doc.y + 2, { width: ancho, align: 'center' });
  y = doc.y + 8;
  const ALTO = 14; const limite = () => doc.page.height - doc.page.margins.bottom - 24;
  const nueva = () => { doc.addPage(); y = encabezado(); };
  const m = (n) => `$ ${Math.round(n || 0).toLocaleString('es-CO')}`;
  const celdas = (vals, { negrita = false, fondo = null, colorTexto = '#111' } = {}) => {
    if (y + ALTO > limite()) nueva();
    if (fondo) doc.rect(x0, y, ancho, ALTO).fill(fondo);
    doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.2).fillColor(colorTexto);
    let x = x0;
    vals.forEach((v, i) => { doc.text(String(v ?? ''), x + 3, y + 3.5, { width: anchos[i] - 6, height: ALTO - 3, ellipsis: true, lineBreak: false, align: i >= D ? 'right' : [0, 2].includes(i) ? 'center' : 'left' }); x += anchos[i]; });
    if (!fondo || fondo === '#F1F3F6') doc.moveTo(x0, y + ALTO).lineTo(x0 + ancho, y + ALTO).lineWidth(0.4).strokeColor('#C9CED6').stroke();
    y += ALTO;
  };
  // Fila con un texto a lo ancho de las columnas de datos y los valores en las de dinero
  const franjaFila = (texto, valores, { fondo, colorTexto = '#fff', tam = 7.5 }) => {
    if (y + ALTO > limite()) nueva();
    doc.rect(x0, y, ancho, ALTO).fill(fondo);
    const xd = x0 + anchos.slice(0, D).reduce((a, b) => a + b, 0);
    doc.font('Helvetica-Bold').fontSize(tam).fillColor(colorTexto).text(texto, x0 + 4, y + 3.5, { width: xd - x0 - 8, lineBreak: false, ellipsis: true });
    valores.forEach((v, j) => { if (v === null) return; const xx = xd + anchos.slice(D, D + j).reduce((a, b) => a + b, 0);
      doc.text(m(v), xx + 3, y + 3.5, { width: anchos[D + j] - 6, align: 'right', lineBreak: false }); });
    y += ALTO;
  };
  for (const g of grupos) {
    if (y + ALTO * 3 > limite()) nueva();
    celdas(cols, { negrita: true, fondo: '#F1F3F6' });
    for (const f of g.filas) celdas([f.n, f.conductor, f.placa, fmtFecha(f.fecha), f.planilla || '', f.manifiesto, f.destino, ...din.map(([k]) => m(f[k]))]);
    if (g.prestamos) franjaFila('Préstamos descontados en la liquidación', din.map(([k]) => (k === 'saldo' ? -g.prestamos : null)), { fondo: '#FFF6DD', colorTexto: '#333', tam: 7.2 });
    franjaFila(franja(g), din.map(([k]) => g.totales[k]), { fondo: prim });
  }
  if (y + ALTO * 4 > limite()) nueva();
  franjaFila('TOTAL GENERAL', din.map(([k]) => totales[k]), { fondo: prim, tam: 8 });
  y += 6;
  doc.font('Helvetica-Oblique').fontSize(7).fillColor('#555').text('Saldo = flete + auxiliar sin pagar - retefuente - FOPAT - anticipo (- préstamos descontados en la liquidación).', x0, y, { width: ancho });
  y = doc.y + 34;
  if (y + 30 > limite()) { nueva(); y += 30; }
  doc.lineWidth(0.6).strokeColor('#333').moveTo(x0 + 20, y).lineTo(x0 + 240, y).stroke();
  doc.font('Helvetica').fontSize(8).fillColor('#333').text(`Elaboró: ${razon(empresa)}`, x0 + 20, y + 4, { width: 220 });
  numerarPaginas(doc);
  return pdfABuffer(doc, { marca: 'pie' });
}
