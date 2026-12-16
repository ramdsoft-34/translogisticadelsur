// Las cuatro plantillas de carnet (frente y reverso). 10 unidades = 1 mm: tarjeta estándar de 85,6 x 54 mm.
// Ninguna plantilla trae nombres, colores ni logos fijos: todo sale del diseño que guarda cada empresa.
import { ancho, caja, contraste, imagen, legible, lineas, mezclar, parrafo, qr, sobre, texto } from './dibujo.js';

// Datos que se pueden mostrar. `pide`: lo que hay que tener del conductor para poder ponerlo.
// `anc`: ocupa toda la fila.
export const CAMPOS = {
  cedula: { nombre: 'Cédula' },
  licencia: { nombre: 'Licencia (categoría)', corto: 'Licencia', pide: 'licenciaCategoria' },
  licenciaVence: { nombre: 'Licencia vence', pide: 'licenciaVence' },
  rh: { nombre: 'Grupo sanguíneo y RH', corto: 'Grupo y RH', pide: 'rh' },
  cargo: { nombre: 'Cargo' },
  numero: { nombre: 'Carnet N.º' },
  expedicion: { nombre: 'Expedido' },
  vigencia: { nombre: 'Vigente hasta' },
  eps: { nombre: 'EPS', pide: 'eps' },
  arl: { nombre: 'ARL', pide: 'arl' },
  telefono: { nombre: 'Celular', pide: 'telefono' },
  placa: { nombre: 'Placa', pide: 'placa' },
  emergencia: { nombre: 'En emergencia llamar a', pide: 'emergencia', anc: true },
  empresaCliente: { nombre: 'Empresa donde trabaja', corto: 'Empresa', pide: 'cliente' },
  nitCliente: { nombre: 'NIT de la empresa donde trabaja', corto: 'NIT', pide: 'cliente' },
  // Lo que sigue sale solo si el conductor lo tiene registrado: no impide hacer el carnet
  licenciaNumero: { nombre: 'Licencia N.º', opcional: 'Conductores y terceros' },
  nacimiento: { nombre: 'Fecha de nacimiento', corto: 'Nacimiento', opcional: 'Conductores y terceros' },
  direccion: { nombre: 'Dirección', opcional: 'Conductores y terceros' },
  correo: { nombre: 'Correo', opcional: 'Conductores y terceros' },
  afp: { nombre: 'Fondo de pensiones', corto: 'Pensión', opcional: 'SG-SST' },
  ingreso: { nombre: 'Fecha de ingreso', corto: 'Ingreso', opcional: 'SG-SST' },
  transportadora: { nombre: 'Transportadora' },
  nitEmpresa: { nombre: 'NIT de la transportadora', corto: 'NIT transportadora' },
  telefonoEmpresa: { nombre: 'Teléfono de la transportadora', corto: 'Teléfono' },
};

// Un dato: la etiqueta pequeña y el valor grande debajo
function dato(x, y, c, w, { letra, color, e = 18, v = 25, al = 'izq', op = .75, colorValor }) {
  const px = al === 'centro' ? x + w / 2 : al === 'der' ? x + w : x; const o = { letra, gruesa: true, color: colorValor || color, max: w, al, min: 12 };
  const et = texto(px, y + e * .95, c.et, { letra, tam: e, color, max: w, al, opacidad: op, min: 12 });
  // Un valor muy largo va en dos renglones más pequeños, en vez de quedar ilegible
  if (ancho(c.v, { letra, gruesa: true, tam: v * .72 }) > w) {
    const t = v * .6; const ls = lineas(c.v, { letra, gruesa: true, tam: t }, w);
    if (ls.length > 1) return et + [ls[0], ls.slice(1).join(' ')].map((l, i) => texto(px, y + e * 1.15 + t * (.82 + i * 1.02), l, { ...o, tam: t })).join('');
  }
  return et + texto(px, y + e * 1.15 + v * .98, c.v, { ...o, tam: v });
}
// Datos dentro de un espacio: se busca la letra más grande con la que caben todos, en dos o tres columnas.
// Un valor largo toma las columnas que necesite. `abajo`: se apoya en el borde inferior.
function bloque(x, y, w, h, campos, o) {
  if (!campos.length) return { s: '', k: 1, alto: 0 };
  const { columnas = [2, 3], sepX = 20, sepY = 18, e = 18, v = 25, abajo = false } = o;
  const probar = (k, cols) => {
    const cw = (w - sepX * (cols - 1)) / cols; const celdas = []; let f = 0; let col = 0;
    for (const c of campos) {
      const pide = Math.max(ancho(c.v, { letra: o.letra, gruesa: true, tam: v * k }), ancho(c.et, { letra: o.letra, tam: e * k }) * .9);
      const n = c.anc ? cols : Math.min(cols, Math.max(1, Math.ceil((pide + sepX) / (cw + sepX) - .02)));
      if (col + n > cols) { f += 1; col = 0; }
      celdas.push({ c, f, col, n }); col += n;
    }
    // Centrado: un dato solo en su fila va en la mitad
    if (o.al === 'centro') for (const d of celdas) if (celdas.filter((z) => z.f === d.f).length === 1) { d.col = 0; d.n = cols; }
    const paso = ((e + v) * 1.15 + sepY) * k;
    return { k, cw, celdas, paso, alto: (f + 1) * paso - sepY * k };
  };
  let r;
  for (let k = 1; k > .5 && !r; k -= .03) for (const cols of columnas) { const q = probar(k, cols); if (q.alto <= h) { r = q; break; } }
  r ||= probar(.5, columnas.at(-1));
  const y0 = abajo ? y + h - r.alto : y;
  return { k: r.k, alto: r.alto, s: r.celdas.map((d) => dato(x + d.col * (r.cw + sepX), y0 + d.f * r.paso, d.c, d.n * r.cw + (d.n - 1) * sepX, { ...o, e: e * r.k, v: v * r.k })).join('') };
}
const rejilla = (x, y, w, h, campos, o) => bloque(x, y, w, h, campos, o).s;
// Datos del frente apoyados abajo. Si son muchos, piden más alto (hasta `sube`) y lo de encima se corre esa distancia.
function pie(x, y, w, h, sube, campos, o) {
  const pide = campos.map((c) => Math.max(ancho(c.et, { letra: o.letra, tam: o.e }), ancho(c.v, { letra: o.letra, gruesa: true, tam: o.v })));
  if (campos.length <= 4 && !campos.some((c) => c.anc) && pide.reduce((a, b) => a + b, 0) + 22 * (campos.length - 1) <= w) {
    const alto = campos.length ? (o.e + o.v) * 1.15 : 0; return { s: fila(x, y + h - alto, w, campos, o), alto };
  }
  let r;
  for (let d = 0; d <= sube; d += 20) { r = bloque(x, y - d, w, h + d, campos, { ...o, abajo: true }); if (r.k >= .74) break; }
  return r;
}
// Datos en una sola fila: cada uno toma el ancho que necesita
function fila(x, y, w, campos, o) {
  if (!campos.length) return '';
  const { e = 18, v = 25, sep = 22 } = o;
  const pide = campos.map((c) => Math.max(ancho(c.et, { letra: o.letra, tam: e }), ancho(c.v, { letra: o.letra, gruesa: true, tam: v })) + 1);
  const libre = w - sep * (campos.length - 1); const total = pide.reduce((a, b) => a + b, 0);
  const f = total > libre ? libre / total : 1; const extra = total > libre ? 0 : (libre - total) / Math.max(1, campos.length - 1);
  let px = x;
  return campos.map((c, i) => {
    const cw = pide[i] * f; const ultimo = i === campos.length - 1 && campos.length > 1;
    const s = dato(ultimo && total <= libre ? x + w - cw : px, y, c, cw, o); px += cw + sep + extra; return s;
  }).join('');
}

// Logo dentro de su espacio: posición y tamaño los decide la empresa
function logo(d, x, y, w, h, sobreColor, pos) {
  const L = d.logo?.(sobreColor); if (!L) {
    return texto(pos === 'centro' ? x + w / 2 : pos === 'der' ? x + w : x, y + h * .6, d.empresa.nombre, { letra: d.letra, gruesa: true, tam: 30, color: sobre(sobreColor), max: w, al: pos });
  }
  const k = d.diseno.logo.tam; const r = Math.min((w * k) / L.w, (h * k) / L.h); const iw = L.w * r; const ih = L.h * r;
  const m = L.placa ? 10 : 0; const cabeW = iw + m * 2;
  const px = pos === 'centro' ? x + (w - cabeW) / 2 : pos === 'der' ? x + w - cabeW : x; const py = y + (h - ih) / 2 - m;
  return (L.placa ? caja(px, py, cabeW, ih + m * 2, '#ffffff', 12) : '') + imagen(L.src, px + m, py + m, iw, ih);
}
// Foto: si la empresa la quiere en blanco y negro se le quita el color
const foto = (d, x, y, w, h, o = {}) => {
  const s = imagen(d.foto, x, y, w, h, { cubrir: true, al: 'xMidYMin', ...o });
  return d.diseno.foto.blancoNegro || o.gris ? `<g filter="url(#gris)">${s}</g>` : s;
};
const lado = (pos) => ({ izq: 'izq', der: 'der', centro: 'centro' }[pos] || 'izq');

// Líneas de seguridad del Oficial
function guilloche(w, h, a, b, espejo) {
  let s = '';
  for (let k = 0; k < 26; k++) {
    let p = '';
    for (let x = -10; x <= w + 10; x += 8) {
      const y = h * .5 + Math.sin(x / 95 + k * .24) * (h * .2) + Math.sin(x / 41 - k * .13) * 34 + (k - 13) * 17;
      p += `${p ? 'L' : 'M'}${espejo ? w - x : x} ${y.toFixed(1)}`;
    }
    s += `<path d="${p}" fill="none" stroke="${k % 2 ? a : b}" stroke-width="1.2"/>`;
  }
  return `<g opacity=".2">${s}</g>`;
}

export const PLANTILLAS = {
  nocturno: {
    nombre: 'Nocturno', idea: 'La foto ocupa toda la parte de arriba, como un afiche.', tam: [540, 856], letra: 'Barlow Condensed',
    colores: { principal: ['Fondo', '#10171e'], secundario: ['Brillo detrás de la foto', '#24566b'], acento: ['Detalles', '#39c0df'] },
    frente: ['empresaCliente', 'cedula', 'licencia', 'rh'], reverso: ['eps', 'arl', 'licenciaVence', 'vigencia', 'emergencia'], max: { frente: 9, reverso: 10 },
    textos: [], opciones: ['posLogo', 'alineacion'],
    cara1: (d) => {
      const c = d.c; const t1 = sobre(c.principal); const ac = legible(c.acento, c.principal, 4.5); const al = d.diseno.alineacion === 'centro' ? 'centro' : 'izq'; const x = al === 'centro' ? 270 : 34;
      const p = pie(34, 738, 472, 86, 170, d.frente, { letra: d.letra, color: t1, e: 22, v: 36, sepY: 20, al, columnas: [3, 2] }); const s = 722 - (824 - p.alto);      // s: cuánto sube el nombre
      const z = s > 0 ? Math.max(.74, 1 - s / 420) : 1; const ya = 684 - s; const yn = ya - 82 * z; const vela = Math.max(0, s - 118 * (1 - z)) * .62;      // con más datos el nombre se achica, para no tapar la cara
      return `<defs><radialGradient id="luz" cx=".6" cy=".25" r=".75"><stop offset="0" stop-color="${c.secundario}"/><stop offset=".9" stop-color="${c.principal}"/></radialGradient>
        <linearGradient id="baja" x1="0" y1="0" x2="0" y2="1"><stop offset="${s > 60 ? .72 : .6}" stop-color="${c.principal}" stop-opacity="0"/><stop offset=".96" stop-color="${c.principal}"/></linearGradient>
        <linearGradient id="sube" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.principal}" stop-opacity=".78"/><stop offset="1" stop-color="${c.principal}" stop-opacity="0"/></linearGradient></defs>
        ${caja(0, 0, 540, 856, 'url(#luz)')}${foto(d, 0, 0, 540, 640)}${caja(0, 0, 540, 190, 'url(#sube)')}${caja(0, -vela, 540, 642, 'url(#baja)')}${caja(0, 628 - vela, 540, 400, c.principal)}
        ${logo(d, 34, 34, 472, 90, c.principal, lado(d.diseno.logo.posicion))}
        ${caja(al === 'centro' ? 238 : 34, yn - 66 * z, 64, 8, ac)}
        ${texto(x, yn, d.nombres, { letra: d.letra, tam: 52 * z, color: t1, max: 472, al, min: 24 })}
        ${texto(x, ya, d.apellidos.toLocaleUpperCase('es'), { letra: d.letra, gruesa: true, tam: 88 * z, color: t1, max: 472, al, min: 34 })}
        ${p.s}`;
    },
    cara2: (d) => {
      const c = d.c; const t1 = sobre(c.principal); const y = d.qr ? 396 : 190;
      return `${caja(0, 0, 540, 856, c.principal)}${d.qr ? caja(34, 34, 472, 330, '#ffffff', 20) + qr(d.qr, 125, 54, 290, { margen: 10 }) : logo(d, 34, 50, 472, 100, c.principal, 'centro')}
        ${rejilla(34, y, 472, 724 - y, d.reverso, { letra: d.letra, color: t1, e: 22, v: 33, sepY: 24 })}
        ${parrafo(34, 740, 472, 84, d.mensaje, { letra: d.letra, tam: 23, color: t1, opacidad: .88, interlinea: 1.25, abajo: true })}`;
    },
  },

  oficial: {
    nombre: 'Oficial', idea: 'Como un documento de identidad: líneas de seguridad y todos los datos en el frente.', tam: [856, 540], letra: 'IBM Plex Sans',
    colores: { principal: ['Encabezado', '#2b5f75'], acento: ['Líneas de seguridad', '#b9822b'], fondo: ['Fondo', '#eef3f3'], texto: ['Texto', '#1c2329'] },
    frente: ['cedula', 'rh', 'licencia', 'licenciaVence', 'empresaCliente', 'vigencia'], reverso: ['eps', 'arl', 'cargo', 'telefonoEmpresa', 'emergencia'], max: { frente: 10, reverso: 10 },
    textos: ['titulo'], opciones: ['posLogoLados', 'ladoFoto'],
    cara1: (d) => {
      const c = d.c; const der = d.diseno.foto.lado === 'der'; const fx = der ? 590 : 30; const tx = der ? 30 : 296; const gx = der ? 396 : 672;
      const s1 = sobre(c.principal); const logoDer = d.diseno.logo.posicion === 'der';
      const tit = logoDer ? [30, 'izq'] : [826, 'der'];
      return `${caja(0, 0, 856, 540, c.fondo)}${guilloche(856, 540, c.principal, c.acento)}${caja(0, 0, 856, 92, c.principal)}
        ${logo(d, logoDer ? 596 : 30, 10, 230, 72, c.principal, logoDer ? 'der' : 'izq')}
        ${texto(tit[0], 42, d.textos.titulo, { letra: d.letra, gruesa: true, tam: 28, color: s1, al: tit[1], max: 540 })}
        ${texto(tit[0], 70, `${d.empresa.nombre}${d.empresa.nit ? `, NIT ${d.empresa.nit}` : ''}`, { letra: d.letra, tam: 19, color: s1, al: tit[1], max: 540, opacidad: .88, min: 12 })}
        ${caja(fx, 122, 236, 300, mezclar('#ffffff', c.principal, .22))}${foto(d, fx, 122, 236, 300)}<rect x="${fx + 1.5}" y="123.5" width="233" height="297" fill="none" stroke="${c.principal}" stroke-width="3"/>
        ${dato(fx, 440, { et: 'Carnet N.º', v: d.numero }, 236, { letra: d.letra, color: c.texto, v: 30, al: 'centro' })}
        <g opacity=".26" style="mix-blend-mode:multiply">${foto(d, gx, 326, 150, 184, { gris: true })}</g>
        ${dato(tx, 118, { et: 'Apellidos', v: d.apellidos }, 530, { letra: d.letra, color: c.texto, v: 38 })}
        ${dato(tx, 194, { et: 'Nombres', v: d.nombres }, 530, { letra: d.letra, color: c.texto, v: 33 })}
        ${rejilla(tx, 276, der ? 356 : 400, 246, d.frente, { letra: d.letra, color: c.texto, sepY: 20 })}`;
    },
    cara2: (d) => {
      const c = d.c; const x = d.qr ? 296 : 30; const w = d.qr ? 530 : 796;
      return `${caja(0, 0, 856, 540, c.fondo)}${guilloche(856, 540, c.principal, c.acento, true)}
        ${d.qr ? qr(d.qr, 30, 30, 236) + `<rect x="31.5" y="31.5" width="233" height="233" fill="none" stroke="${c.principal}" stroke-width="3"/>` : ''}
        ${rejilla(x, 28, w, 246, d.reverso, { letra: d.letra, color: c.texto })}
        ${parrafo(30, 296, 796, 80, d.mensaje, { letra: d.letra, tam: 20, color: c.texto })}
        ${caja(0, 392, 856, 148, '#ffffff')}${caja(0, 392, 856, 3, c.principal)}
        ${d.mrz.map((l, i) => texto(30, 440 + i * 38, l, { letra: 'mono', tam: 29.4, color: '#1c2329', max: 796 })).join('')}`;
    },
  },

  cartel: {
    nombre: 'Cartel', idea: 'Letra grande y un solo color fuerte. La foto va en blanco y negro para que todas se vean parejas.', tam: [540, 856], letra: 'Archivo',
    colores: { principal: ['Bloque de la foto', '#e2401f'], secundario: ['Reverso', '#e2401f'], fondo: ['Fondo', '#f3f4f4'], texto: ['Texto', '#141414'] },
    frente: ['empresaCliente', 'cedula', 'rh'], reverso: ['eps', 'arl', 'licenciaVence', 'vigencia', 'emergencia'], max: { frente: 9, reverso: 10 },
    textos: ['frase', 'ayudaQr'], opciones: ['ladoFoto'], fotoGris: true,
    cara1: (d) => {
      const c = d.c; const izq = d.diseno.foto.lado === 'izq'; const s1 = sobre(c.principal); const al = izq ? 'der' : 'izq'; const bx = izq ? 508 : 32;
      const L = { letra: d.letra, gruesa: true }; const tam = 86; const max = 480;
      const ps = d.apellidos.split(' '); const ap = ps.length > 1 ? [ps.slice(0, Math.ceil(ps.length / 2)).join(' '), ps.slice(Math.ceil(ps.length / 2)).join(' ')] : ps;
      let t = tam; while (t > 30 && ap.some((l) => ancho(l, { ...L, tam: t, esp: -t * .04 }) > max)) t -= 1;
      const p = pie(32, 772, 476, 56, 170, d.frente, { letra: d.letra, color: c.texto, e: 18, v: 27, sepY: 16, columnas: [3, 2] }); const s = Math.max(0, 772 - (828 - p.alto)); const hf = 500 - s;
      return `${caja(0, 0, 540, 856, c.fondo)}${caja(0, 0, 540, hf, c.principal)}${foto(d, izq ? 0 : 178, 0, 362, hf)}
        ${logo(d, izq ? 374 : 24, 28, 134, 84, c.principal, izq ? 'der' : 'izq')}
        ${d.licenciaCategoria ? texto(bx, 400 - s, 'Licencia', { letra: d.letra, tam: 20, color: s1, al }) + texto(bx, 468 - s, d.licenciaCategoria, { ...L, tam: 76, color: s1, max: 134, esp: -3, al }) : ''}
        ${texto(30, 562 - s, d.nombres, { letra: d.letra, tam: 40, color: c.texto, max, esp: -.5, min: 20 })}
        ${ap.map((l, i) => texto(28, 576 - s + t * .8 + i * t * .96, l, { ...L, tam: t, color: c.texto, esp: -t * .04 })).join('')}
        ${p.s}`;
    },
    cara2: (d) => {
      const c = d.c; const f = c.secundario; const s1 = sobre(f); const L = { letra: d.letra, gruesa: true, esp: -3 };
      let t = 76; while (t > 30 && (lineas(d.textos.frase, { ...L, tam: t }, 476).length * t * .96 > 170 || d.textos.frase.split(/\s+/).some((p) => ancho(p, { ...L, tam: t }) > 476))) t -= 1;
      const ls = lineas(d.textos.frase, { ...L, tam: t }, 476); const y0 = 114 - (ls.length * t * .96) / 2 + t * .8;
      return `${caja(0, 0, 540, 856, f)}${ls.map((l, i) => texto(32, y0 + i * t * .96, l, { ...L, tam: t, color: s1 })).join('')}
        ${d.qr ? qr(d.qr, 32, 226, 250) + parrafo(306, 226, 202, 250, d.textos.ayudaQr, { letra: d.letra, gruesa: true, tam: 25, color: s1, interlinea: 1.25 }) : logo(d, 32, 260, 476, 170, f, 'centro')}
        ${rejilla(32, 500, 476, 240, d.reverso, { letra: d.letra, color: s1, op: .95 })}
        ${parrafo(32, 750, 476, 80, d.mensaje, { letra: d.letra, tam: 18, color: s1, interlinea: 1.3, abajo: true })}`;
    },
  },

  clasico: {
    nombre: 'Clásico', idea: 'El carnet corporativo de siempre, bien hecho: todo centrado y curvas suaves.', tam: [540, 856], letra: 'Outfit',
    colores: { principal: ['Curvas y apellidos', '#1c4f9c'], acento: ['Borde de la curva', '#f0a02f'], fondo: ['Fondo', '#ffffff'], texto: ['Texto', '#1b2636'] },
    frente: ['cedula', 'numero', 'licencia', 'rh', 'empresaCliente'], reverso: ['eps', 'arl', 'licenciaVence', 'expedicion', 'emergencia'], max: { frente: 9, reverso: 10 },
    textos: ['ayudaQr'], opciones: ['posLogo', 'formaFoto'],
    cara1: (d) => {
      const c = d.c; const cuadrada = d.diseno.foto.forma === 'cuadrada'; const s1 = sobre(c.principal); const o = { letra: d.letra, al: 'centro' };
      const ap = contraste(c.principal, c.fondo) >= 3 ? c.principal : legible(c.principal, c.fondo, 4.5);
      const marco = cuadrada ? `<rect x="152" y="142" width="236" height="282" rx="26" fill="${c.fondo}"/>${caja(162, 152, 216, 262, mezclar('#ffffff', c.principal, .18), 18)}${foto(d, 162, 152, 216, 262, { r: 18 })}`
        : `<circle cx="270" cy="284" r="132" fill="${c.fondo}"/><circle cx="270" cy="284" r="122" fill="${mezclar('#ffffff', c.principal, .18)}"/>${foto(d, 148, 162, 244, 244, { redonda: true, al: 'xMidYMin' })}`;
      const pos = d.diseno.logo.posicion;
      const p = pie(50, 628, 440, 118, 84, d.frente, { letra: d.letra, color: c.texto, al: 'centro', e: 18, v: 25, sepY: 14 }); const s = Math.max(0, 612 - (746 - p.alto)); const z = 1 - s / 264;      // la foto se achica lo que pidan los datos
      return `${caja(0, 0, 540, 856, c.fondo)}<path d="M0 0H540V262C420 372 180 372 0 262Z" fill="${c.acento}"/><path d="M0 0H540V240C420 352 170 350 0 240Z" fill="${c.principal}"/><path d="M0 856V792C170 748 370 748 540 792V856Z" fill="${c.principal}"/>
        ${logo(d, 34, 28, 472, 98, c.principal, lado(pos))}<g transform="translate(${270 * (1 - z)} ${152 * (1 - z)}) scale(${z})">${marco}</g>
        ${texto(270, 470 - s, d.nombres, { ...o, tam: 38, color: c.texto, max: 480, min: 20 })}${texto(270, 526 - s, d.apellidos, { ...o, gruesa: true, tam: 50, color: ap, max: 480, min: 24 })}
        ${texto(270, 570 - s, d.cargo, { ...o, tam: 26, color: c.texto, max: 480 })}
        ${p.s}
        ${texto(270, 828, `Vigente hasta ${d.vigencia}`, { ...o, tam: 21, color: s1, max: 480 })}`;
    },
    cara2: (d) => {
      const c = d.c; const s1 = sobre(c.principal);
      return `${caja(0, 0, 540, 856, c.fondo)}<path d="M0 0H540V66C370 112 170 112 0 66Z" fill="${c.principal}"/><path d="M0 856V700C170 640 370 640 540 700V856Z" fill="${c.acento}"/><path d="M0 856V716C170 656 370 656 540 716V856Z" fill="${c.principal}"/>
        ${d.qr ? `<rect x="147" y="122" width="246" height="246" rx="24" fill="#fff" stroke="${c.principal}" stroke-width="4"/>${qr(d.qr, 155, 130, 230, { r: 18 })}${texto(270, 402, d.textos.ayudaQr, { letra: d.letra, tam: 21, color: c.texto, al: 'centro', max: 480 })}` : logo(d, 80, 160, 380, 170, c.fondo, 'centro')}
        ${rejilla(50, 424, 440, 222, d.reverso, { letra: d.letra, color: c.texto, al: 'centro', sepY: 14 })}
        ${parrafo(60, 716, 420, 116, d.mensaje, { letra: d.letra, tam: 20, color: s1, al: 'centro' })}`;
    },
  },
};

// SVG completo de una cara
export function dibujarCara(d, cara) {
  const p = PLANTILLAS[d.diseno.plantilla]; const [w, h] = p.tam;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><filter id="gris"><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncR type="linear" slope="1.1" intercept="-.04"/><feFuncG type="linear" slope="1.1" intercept="-.04"/><feFuncB type="linear" slope="1.1" intercept="-.04"/></feComponentTransfer></filter></defs>${cara === 'reverso' ? p.cara2(d) : p.cara1(d)}</svg>`;
}
