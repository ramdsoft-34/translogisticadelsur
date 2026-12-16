// Motor de los carnets: diseño de la empresa + datos del conductor → imágenes (JPG) y PDF.
// La vista previa, la descarga y la app salen de aquí: por eso siempre se ven iguales.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderAsync } from '@resvg/resvg-js';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { LETRAS, contraste, mezclar, sobre } from './dibujo.js';
import { CAMPOS, PLANTILLAS, dibujarCara } from './plantillas.js';

sharp.cache(false); sharp.concurrency(1);          // el servidor es pequeño: no acumular memoria
const FOTO_EJEMPLO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets/carnets/foto-ejemplo.jpg');
let ejemplo; export const fotoEjemplo = () => (ejemplo ||= fs.readFileSync(FOTO_EJEMPLO));

// ── Diseño ──
export const MENSAJE = 'Este carnet es personal e intransferible. Si lo encuentra, por favor comuníquese con {empresa}: {telefono}.';
export function disenoBase(plantilla = 'clasico') {
  const p = PLANTILLAS[plantilla];
  const col = (k) => p.colores[k]?.[1] || '';
  return {
    plantilla, letra: p.letra,
    colores: { principal: col('principal'), secundario: col('secundario'), acento: col('acento'), fondo: col('fondo'), texto: col('texto') },
    logo: { estilo: 'auto', posicion: plantilla === 'clasico' ? 'centro' : 'izq', tam: 1 },
    foto: { blancoNegro: !!p.fotoGris, forma: 'redonda', lado: plantilla === 'cartel' ? 'der' : 'izq' }, alineacion: 'izq',
    frente: [...p.frente], reverso: [...p.reverso],
    textos: { titulo: 'Carnet de conductor', mensaje: MENSAJE, frase: '¿Es quien dice ser?', ayudaQr: plantilla === 'cartel' ? 'Escanee el código y compare la foto.' : 'Escanee para validar el carnet' },
    qr: true, vigenciaMeses: 12,
  };
}
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color no válido').transform((s) => s.toLowerCase());
const colorOpcional = z.union([z.literal(''), color]);
const campos = z.array(z.enum(Object.keys(CAMPOS))).max(12).refine((a) => new Set(a).size === a.length, 'Hay un dato repetido');
const linea = (max) => z.string().trim().max(max).transform((s) => s.replace(/[\u0000-\u001f]+/g, ' '));
const formaDiseno = z.object({
  plantilla: z.enum(Object.keys(PLANTILLAS)),
  letra: z.enum(Object.keys(LETRAS)),
  colores: z.object({ principal: color, secundario: colorOpcional, acento: colorOpcional, fondo: colorOpcional, texto: colorOpcional }),
  logo: z.object({ estilo: z.enum(['auto', 'color', 'blanco', 'placa']), posicion: z.enum(['izq', 'centro', 'der']), tam: z.number().min(.6).max(1.2) }),
  foto: z.object({ blancoNegro: z.boolean(), forma: z.enum(['redonda', 'cuadrada']), lado: z.enum(['izq', 'der']) }),
  alineacion: z.enum(['izq', 'centro']),
  frente: campos, reverso: campos,
  textos: z.object({ titulo: linea(40), mensaje: linea(220), frase: linea(40), ayudaQr: linea(60) }),
  qr: z.boolean(), vigenciaMeses: z.number().int().min(1).max(60),
});
export const disenoSchema = formaDiseno.superRefine((d, ctx) => {
  const p = PLANTILLAS[d.plantilla];
  for (const cara of ['frente', 'reverso']) if (d[cara].length > p.max[cara]) ctx.addIssue({ code: 'custom', path: [cara], message: `En el ${cara} de esta plantilla caben ${p.max[cara]} datos` });
});
// Diseño guardado + lo que falte (por si una versión nueva agrega opciones)
export function completarDiseno(d) {
  const b = disenoBase(PLANTILLAS[d?.plantilla] ? d.plantilla : 'clasico'); if (!d) return b;
  return { ...b, ...d, colores: { ...b.colores, ...d.colores }, logo: { ...b.logo, ...d.logo }, foto: { ...b.foto, ...d.foto }, textos: { ...b.textos, ...d.textos } };
}
// Lo que hay que tener del conductor para el diseño elegido
export function pideDiseno(d) {
  const s = new Set([...d.frente, ...d.reverso].map((k) => CAMPOS[k].pide).filter(Boolean));
  if (d.plantilla === 'cartel') s.add('licenciaCategoria');
  return [...s];
}
export const catalogo = () => ({
  plantillas: Object.entries(PLANTILLAS).map(([id, p]) => ({ id, nombre: p.nombre, idea: p.idea, vertical: p.tam[1] > p.tam[0], colores: Object.entries(p.colores).map(([k, [nombre, valor]]) => ({ k, nombre, valor })),
    max: p.max, textos: p.textos, opciones: p.opciones, base: disenoBase(id) })),
  campos: Object.entries(CAMPOS).map(([id, c]) => ({ id, nombre: c.nombre, sale: c.opcional || '' })), letras: Object.keys(LETRAS),
});

// ── Imágenes que entran ──
export async function normalizarFoto(datos) {
  try {
    const img = sharp(datos, { limitInputPixels: 60e6, failOn: 'error' }); const m = await img.metadata();
    if (!['jpeg', 'png', 'webp', 'heif'].includes(m.format)) throw new Error('formato');
    if (Math.min(m.width, m.height) < 240) { const e = new Error('La foto es muy pequeña: use una de al menos 240 píxeles de ancho'); e.status = 400; throw e; }
    // rotate(): endereza según la cámara; al volver a guardar se pierden ubicación y demás datos ocultos de la foto
    return await img.rotate().resize({ width: 1200, height: 1600, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
  } catch (e) { if (e.status) throw e; const n = new Error('No se pudo leer la foto: use una imagen JPG o PNG'); n.status = 400; throw n; }
}
export const miniatura = (b) => sharp(b).resize({ width: 360, height: 480, fit: 'cover', position: 'top' }).jpeg({ quality: 78 }).toBuffer();
const dataUrl = (b, tipo) => `data:image/${tipo};base64,${b.toString('base64')}`;
const deDataUrl = (s) => Buffer.from(String(s).split(',')[1] || '', 'base64');
export async function prepararLogo(url) {
  if (!url) return null;
  const { data, info } = await sharp(deDataUrl(url), { limitInputPixels: 40e6 }).ensureAlpha().trim({ threshold: 12 }).resize({ width: 900, height: 500, fit: 'inside', withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height; let claros = 0; let sr = 0; let sg = 0; let sb = 0; let peso = 0;
  const b = Buffer.alloc(n * 4, 255); const cubos = new Map();
  for (let i = 0; i < n; i++) {
    const p = i * 4; const a = data[p + 3]; if (a < 128) claros += 1;
    if (a >= 200) {
      const [r, g, z2] = [data[p], data[p + 1], data[p + 2]]; const mx = Math.max(r, g, z2); const mn = Math.min(r, g, z2);
      if (mn < 235) { sr += r; sg += g; sb += z2; peso += 1; const k = `${r >> 5},${g >> 5},${z2 >> 5}`; const c = cubos.get(k) || [0, 0, 0, 0, 0]; c[0] += 1; c[1] += r; c[2] += g; c[3] += z2; c[4] += (mx - mn) / (mx || 1); cubos.set(k, c); }
    }
  }
  const transparente = claros / n > .04;
  for (let i = 0; i < n; i++) { const p = i * 4; b[p + 3] = transparente ? data[p + 3] : Math.min(255, Math.round((255 - Math.min(data[p], data[p + 1], data[p + 2])) * 1.4)); }
  const raw = { raw: { width: info.width, height: info.height, channels: 4 } }; const hex = (r, g, z2) => `#${[r, g, z2].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  // Colores del logo, del más usado al menos usado, sin repetir parecidos: sirven para proponer los del carnet
  const colores = [];
  for (const c of [...cubos.values()].filter((x) => x[0] > n * .004).sort((x, y) => y[0] * (.35 + y[4] / y[0]) - x[0] * (.35 + x[4] / x[0]))) {
    const v = [c[1] / c[0], c[2] / c[0], c[3] / c[0]]; if (colores.every((o) => Math.hypot(o[0] - v[0], o[1] - v[1], o[2] - v[2]) > 70)) colores.push(v); if (colores.length === 4) break;
  }
  return { w: info.width, h: info.height, transparente, medio: peso ? hex(sr / peso, sg / peso, sb / peso) : '#808080', colores: colores.map((v) => hex(...v)),
    color: dataUrl(await sharp(data, raw).png().toBuffer(), 'png'), blanco: dataUrl(await sharp(b, raw).png().toBuffer(), 'png') };
}
// Diseño con los colores del logo
export function conColoresDelLogo(d, colores) {
  if (!colores?.length) return d; const [a, b = a, c = b] = colores; const x = structuredClone(d);
  if (d.plantilla === 'nocturno') x.colores = { ...x.colores, principal: mezclar(a, '#05080b', .74), secundario: a, acento: b };
  else x.colores = { ...x.colores, principal: a, secundario: d.plantilla === 'cartel' ? a : '', acento: b === a ? mezclar(a, '#ffffff', .4) : b === x.colores.fondo ? c : b };
  return x;
}
function elegirLogo(L, estilo) {
  if (!L) return undefined;
  return (fondo) => {
    const b = { w: L.w, h: L.h };
    if (estilo === 'color') return { ...b, src: L.color };
    if (estilo === 'blanco') return { ...b, src: L.blanco };
    if (estilo === 'placa') return { ...b, src: L.color, placa: true };
    if (!L.transparente) return { ...b, src: L.color, placa: contraste('#ffffff', fondo) > 1.15 };
    if (contraste(L.medio, fondo) >= 3) return { ...b, src: L.color };
    return contraste('#ffffff', fondo) >= 3 ? { ...b, src: L.blanco } : { ...b, src: L.color, placa: true };
  };
}

// ── Datos listos para dibujar ──
// Fecha sin hora (vencimiento de la licencia): se guarda en UTC y se imprime tal cual, sin correrse un día
export const diaCorto = (f) => (f ? new Date(f).toISOString().slice(0, 10).split('-').reverse().join('/') : '');
export const fechaCorta = (f) => (f ? new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(f)) : '');
// «JOSÉ DE LA CRUZ» → «José de la Cruz»
export const titulo = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es').replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase('es')).replace(/ (De|Del|La|Las|Los|Y) /g, (m) => m.toLowerCase());
const puntos = (s) => (/^\d+$/.test(s) ? Number(s).toLocaleString('es-CO') : s);
// «9017879341» o «901787934-1» → «901.787.934-1»
const nitBonito = (s) => { const m = /^(\d{6,9})-?(\d)?$/.exec(String(s || '').replace(/[\s.]/g, '')); return m ? `${Number(m[1]).toLocaleString('es-CO')}${m[2] ? `-${m[2]}` : ''}` : String(s || ''); };
const tel = (s) => { const n = String(s || '').replace(/\D/g, '').replace(/^57(?=3\d{9}$)/, ''); return n.length === 10 ? `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}` : String(s || '').trim(); };
const plano = (s) => String(s || '').normalize('NFD').replace(/[^A-Za-z ]/g, '').toUpperCase().trim().replace(/ +/g, '<');
export const EJEMPLO = { nombres: 'Carlos Andrés', apellidos: 'Benavides Ortega', cedula: '1085234567', licenciaCategoria: 'C2', licenciaVence: '2028-04-18T12:00:00Z', rh: 'O+', cargo: 'Conductor', numero: '0001',
  expedicion: new Date(), eps: 'Emssanar', arl: 'Positiva', telefono: '3104567890', placa: 'ABC123', cliente: { nombre: 'Alimentos del Valle', nit: '900123456-7' }, licenciaNumero: '1085234567', nacimiento: '1988-03-21', direccion: 'Calle 18 # 24-35', correo: 'carlos@correo.com', afp: 'Porvenir', ingreso: '2021-02-01', emergencia: { nombre: 'María Ortega', telefono: '3187654321' }, qr: 'https://ejemplo.com/c/0000000000000000' };
export function sumarMeses(f, m) { const d = new Date(f); const dia = d.getUTCDate(); d.setUTCMonth(d.getUTCMonth() + m); if (d.getUTCDate() !== dia) d.setUTCDate(0); return d; }

export function prepararDatos(diseno, x, empresa, logo, foto) {
  const vigencia = x.vence || sumarMeses(x.expedicion || new Date(), diseno.vigenciaMeses);
  const valor = {
    cedula: puntos(x.cedula), licencia: x.licenciaCategoria, licenciaVence: diaCorto(x.licenciaVence), rh: x.rh, cargo: x.cargo, numero: x.numero, expedicion: fechaCorta(x.expedicion), vigencia: fechaCorta(vigencia),
    eps: x.eps, arl: x.arl, telefono: tel(x.telefono), placa: x.placa, telefonoEmpresa: tel(empresa.telefono), emergencia: [x.emergencia?.nombre, tel(x.emergencia?.telefono)].filter(Boolean).join(', '),
    empresaCliente: x.cliente?.nombre, nitCliente: nitBonito(x.cliente?.nit), licenciaNumero: x.licenciaNumero, nacimiento: diaCorto(x.nacimiento), direccion: x.direccion, correo: x.correo, afp: x.afp, ingreso: diaCorto(x.ingreso),
    transportadora: empresa.nombre, nitEmpresa: empresa.nit,
  };
  // Un dato que esta persona no tiene no deja un hueco en el carnet
  const lista = (ks) => ks.filter((k) => valor[k]).map((k) => ({ k, et: CAMPOS[k].corto || CAMPOS[k].nombre, v: String(valor[k]), anc: CAMPOS[k].anc }));
  const c = { ...disenoBase(diseno.plantilla).colores, ...Object.fromEntries(Object.entries(diseno.colores).filter(([, v]) => v)) };
  if (c.texto && c.fondo && contraste(c.texto, c.fondo) < 3) c.texto = sobre(c.fondo);       // el texto siempre se tiene que poder leer
  if (!c.secundario) c.secundario = c.principal;
  const t = diseno.textos; const pone = (s) => String(s || '').replaceAll('{empresa}', empresa.nombre).replace(/:?\s*\{telefono\}/g, (m) => (empresa.telefono ? m.replace('{telefono}', tel(empresa.telefono).replace(/ /g, '\u00a0')) : ''));
  const mrz = [`CARNET<${plano(empresa.nombre)}<${x.numero}`, `${String(x.cedula).replace(/\W/g, '')}<${String(x.licenciaCategoria || '').replace(/\W/g, '')}<<${fechaCorta(vigencia).split('/').reverse().join('')}`, `${plano(x.apellidos)}<<${plano(x.nombres)}`].map((l) => l.slice(0, 44).padEnd(44, '<'));
  return { diseno, c, letra: diseno.letra, empresa, nombres: x.nombres, apellidos: x.apellidos || x.nombres, cargo: x.cargo, numero: x.numero, vigencia: valor.vigencia, licenciaCategoria: x.licenciaCategoria,
    frente: lista(diseno.frente), reverso: lista(diseno.reverso), textos: { titulo: t.titulo, frase: t.frase, ayudaQr: t.ayudaQr }, mensaje: pone(t.mensaje), mrz, qr: diseno.qr ? x.qr : '',
    foto: dataUrl(foto, 'jpeg'), logo: elegirLogo(logo, diseno.logo.estilo) };
}

// ── Salida ──
async function dibujar(svg, escala) {
  const r = await renderAsync(svg, { fitTo: { mode: 'zoom', value: escala }, font: { loadSystemFonts: false }, logLevel: 'off' });
  return sharp(r.pixels, { raw: { width: r.width, height: r.height, channels: 4 } }).flatten({ background: '#ffffff' }).jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: escala > 1 }).toBuffer();
}
// escala 2 = 508 puntos por pulgada (impresión); 1 = vista previa
export async function dibujarCarnet(datos, escala = 2) {
  const frente = await dibujar(dibujarCara(datos, 'frente'), escala); const reverso = await dibujar(dibujarCara(datos, 'reverso'), escala);
  return { frente, reverso };
}
const MM = 72 / 25.4;
// PDF de tamaño real (una cara por página), listo para impresora de tarjetas
export async function armarPdf(carnets, titulo2 = 'Carnet') {
  const doc = await PDFDocument.create(); doc.setTitle(titulo2); doc.setProducer(''); doc.setCreator('');
  for (const c of carnets) for (const cara of [c.frente, c.reverso]) {
    const img = await doc.embedJpg(cara); const v = img.height > img.width; const [w, h] = v ? [54 * MM, 85.6 * MM] : [85.6 * MM, 54 * MM];
    doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  return Buffer.from(await doc.save());
}
// PDF en hojas carta para imprimir y recortar: frente y reverso uno al lado del otro, para doblar por la mitad
export async function armarHoja(carnets) {
  const doc = await PDFDocument.create(); doc.setTitle('Carnets para recortar'); doc.setProducer(''); doc.setCreator('');
  let pag; let i = 0; let previo = null;
  for (const c of carnets) {
    const f = await doc.embedJpg(c.frente); const r = await doc.embedJpg(c.reverso); const v = f.height > f.width;
    const [w, h] = v ? [54 * MM, 85.6 * MM] : [85.6 * MM, 54 * MM]; const porPag = v ? 3 : 4; const cols = v ? [612 / 2 - w, 612 / 2] : [612 / 2 - w, 612 / 2];
    if (!pag || previo !== v || i >= porPag) { pag = doc.addPage([612, 792]); i = 0; previo = v; }
    const sep = 12; const y = 792 - 40 - (i + 1) * h - i * sep;
    pag.drawImage(f, { x: cols[0], y, width: w, height: h }); pag.drawImage(r, { x: cols[1], y, width: w, height: h });
    i += 1;
  }
  return Buffer.from(await doc.save());
}
