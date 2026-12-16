// Piezas para dibujar los carnets en SVG. Los textos se convierten en trazos con la letra elegida, así el carnet
// se ve exactamente igual en la web, en el PDF, en la imagen y en la app, sin depender de letras instaladas.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fontkit from 'fontkit';
import QRCode from 'qrcode';

const CARPETA = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fuentes');

// Letras que cada empresa puede elegir: normal y gruesa
export const LETRAS = {
  'Barlow Condensed': ['BarlowCondensed-500', 'BarlowCondensed-700'],
  'IBM Plex Sans': ['IBMPlexSans-500', 'IBMPlexSans-700'],
  Archivo: ['Archivo-500', 'Archivo-800'],
  Outfit: ['Outfit-500', 'Outfit-700'],
  Montserrat: ['Montserrat-500', 'Montserrat-700'],
  Saira: ['Saira-500', 'Saira-800'],
  Sora: ['Sora-500', 'Sora-700'],
  'Space Grotesk': ['SpaceGrotesk-500', 'SpaceGrotesk-700'],
  'Roboto Slab': ['RobotoSlab-500', 'RobotoSlab-700'],
};
const MONO = 'IBMPlexMono-500';

const abiertas = new Map();
function fuente(archivo) {
  if (!abiertas.has(archivo)) abiertas.set(archivo, fontkit.openSync(path.join(CARPETA, `${archivo}.ttf`)));
  return abiertas.get(archivo);
}
const archivoDe = (letra, gruesa) => (letra === 'mono' ? MONO : (LETRAS[letra] || LETRAS.Outfit)[gruesa ? 1 : 0]);

const n = (v) => Math.round(v * 100) / 100;
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Ancho de un texto al tamaño dado (con espacio extra entre letras, si lleva)
export function ancho(t, { letra, gruesa = false, tam, esp = 0 }) {
  const f = fuente(archivoDe(letra, gruesa));
  const c = f.layout(String(t));
  return (c.advanceWidth * tam) / f.unitsPerEm + esp * Math.max(0, c.glyphs.length - 1);
}

// Texto en una línea: (x, y) es la línea base. Si no cabe en `max`, se encoge (y en el último caso se corta con «…»).
export function texto(x, y, t, { letra, gruesa = false, tam, color, max = 0, min = 14, al = 'izq', esp = 0, opacidad = 1 }) {
  let s = String(t ?? '').trim();
  if (!s) return '';
  let tm = tam; const o = () => ({ letra, gruesa, tam: tm, esp: (esp * tm) / tam });
  if (max) {
    while (ancho(s, o()) > max && tm > min) tm = Math.max(min, tm - .5);
    while (ancho(s, o()) > max && s.length > 2) s = `${s.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
  }
  const f = fuente(archivoDe(letra, gruesa)); const k = tm / f.unitsPerEm; const e = o().esp;
  const w = ancho(s, o());
  let px = al === 'centro' ? x - w / 2 : al === 'der' ? x - w : x;
  const c = f.layout(s); let d = '';
  c.glyphs.forEach((g, i) => {
    const p = c.positions[i]; const ox = px + p.xOffset * k; const oy = y - p.yOffset * k;
    for (const m of g.path.commands) {
      const a = m.args;
      if (m.command === 'closePath') { d += 'Z'; continue; }
      const letraCmd = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C' }[m.command];
      const pts = []; for (let j = 0; j < a.length; j += 2) pts.push(n(ox + a[j] * k), n(oy - a[j + 1] * k));
      d += letraCmd + pts.join(' ');
    }
    px += p.xAdvance * k + e;
  });
  return `<path d="${d}" fill="${color}"${opacidad < 1 ? ` opacity="${opacidad}"` : ''}/>`;
}

// Reparte un texto en líneas según el ancho
export function lineas(t, o, max) {
  const sale = [];
  for (const parrafo of String(t ?? '').split('\n')) {
    let l = '';
    for (const p of parrafo.trim().split(/[ \t\r]+/)) {
      const prueba = l ? `${l} ${p}` : p;
      if (l && ancho(prueba.replace(/ /g, ' '), o) > max) { sale.push(l); l = p; } else l = prueba;
    }
    if (l) sale.push(l);
  }
  return sale;
}

// Párrafo dentro de una caja: se encoge hasta que quepa. `abajo`: se apoya en el borde inferior de la caja.
export function parrafo(x, y, w, h, t, { interlinea = 1.35, abajo = false, al = 'izq', min = 14, ...o }) {
  if (!String(t ?? '').trim()) return '';
  let tm = o.tam; let ls = lineas(t, o, w);
  while (ls.length * tm * interlinea > h && tm > min) { tm -= .5; ls = lineas(t, { ...o, tam: tm }, w); }
  const cabe = Math.max(1, Math.floor(h / (tm * interlinea)));
  if (ls.length > cabe) { ls = ls.slice(0, cabe); ls[cabe - 1] += '…'; }
  const alto = ls.length * tm * interlinea; const y0 = (abajo ? y + h - alto : y) + tm;
  const px = al === 'centro' ? x + w / 2 : al === 'der' ? x + w : x;
  return ls.map((l, i) => texto(px, y0 + i * tm * interlinea, l.replace(/ /g, ' '), { ...o, tam: tm, al, max: w })).join('');
}

export const caja = (x, y, w, h, color, r = 0, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"${r ? ` rx="${r}"` : ''} ${extra}/>`;

// Imagen dentro de un recuadro. cubrir: llena el recuadro y recorta lo que sobre; si no, cabe completa.
let serie = 0;
export function imagen(src, x, y, w, h, { cubrir = false, al = 'xMidYMid', r = 0, redonda = false, opacidad = 1 } = {}) {
  if (!src) return '';
  const img = `<image href="${src}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="${al} ${cubrir ? 'slice' : 'meet'}"${opacidad < 1 ? ` opacity="${opacidad}"` : ''}`;
  if (!cubrir && !r && !redonda) return `${img}/>`;
  serie = (serie + 1) % 1e6; const id = `r${serie}`;
  const forma = redonda ? `<circle cx="${x + w / 2}" cy="${y + h / 2}" r="${Math.min(w, h) / 2}"/>` : `<rect x="${x}" y="${y}" width="${w}" height="${h}"${r ? ` rx="${r}"` : ''}/>`;
  return `<clipPath id="${id}">${forma}</clipPath><g clip-path="url(#${id})">${img}/></g>`;
}

export function qr(dato, x, y, lado, { r = 0, margen = 14 } = {}) {
  const m = QRCode.create(dato, { errorCorrectionLevel: 'M' }).modules; const p = (lado - margen * 2) / m.size;
  let d = '';
  for (let f = 0; f < m.size; f++) {
    let i = 0;
    while (i < m.size) {
      if (!m.get(f, i)) { i += 1; continue; }
      let j = i; while (j < m.size && m.get(f, j)) j += 1;
      d += `M${n(x + margen + i * p)} ${n(y + margen + f * p)}h${n((j - i) * p)}v${n(p + .05)}h${n(-(j - i) * p)}z`;
      i = j;
    }
  }
  return `${caja(x, y, lado, lado, '#ffffff', r)}<path d="${d}" fill="#000000"/>`;
}

// ── Colores ──
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (v) => `#${v.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;
const luz = (h) => { const v = rgb(h).map((c) => c / 255).map((c) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
export const contraste = (a, b) => { const [x, y] = [luz(a), luz(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
export const esOscuro = (h) => contraste('#ffffff', h) >= contraste('#15171a', h);
export const sobre = (h) => (esOscuro(h) ? '#ffffff' : '#15171a');      // color de texto que se lee encima
export const mezclar = (a, b, p) => { const x = rgb(a); const y = rgb(b); return hex(x.map((c, i) => c * (1 - p) + y[i] * p)); };
// Aclara u oscurece un color hasta que se lea sobre el fondo
export function legible(c, fondo, min = 4.5) {
  const meta = sobre(fondo); let h = c;
  for (let i = 0; i < 24 && contraste(h, fondo) < min; i++) h = mezclar(h, meta, .12);
  return h;
}
