// SIMULADOR LOCAL DEL RNDC — solo para desarrollo y pruebas.
// NO es el RNDC ni reemplaza sus validaciones. Reproduce el protocolo oficial
// (SOAP AtenderMensajeRNDC, respuesta en <return> con <ingresoid>, <ErrorMSG> o
// <documento>) para probar la plataforma sin enviar datos al Ministerio.
// Valida las variables obligatorias del diccionario de datos del manual v3.0,
// consecutivos repetidos (DUPLICADO) y el orden básico de los procesos.
// Todos los mensajes de error empiezan con "SIMULADOR:".
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DICCIONARIO } from '../src/services/rndc/diccionario.js';
import { responderMonitoreo } from '../src/services/rndc/simuladorGps.js';

const desescapar = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const entre = (t, tag) => { const m = String(t).match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i')); return m ? m[1].trim() : ''; };

export function crearSimulador() {
  let radicado = 1000;
  const estado = { remesas: new Map(), manifiestos: new Map(), maestros: new Map(), cumplidos: new Set(), datosCumplido: new Map(), anulados: new Set(), datosAnulacion: new Map(), exigeFopat: new Set(), monitoreo: [], rna: new Map(), facturas: new Set(), fallas: new Map(), log: [] };
  const ok = (extra = '') => `<?xml version="1.0" encoding="ISO-8859-1" ?><root><ingresoid>${++radicado}</ingresoid>${extra}</root>`;
  const error = (m) => `<?xml version="1.0" encoding="ISO-8859-1" ?><root><ErrorMSG>SIMULADOR: ${esc(m)}</ErrorMSG></root>`;

  // Cumplido con los datos que devuelven las consultas 5 y 6. Las pruebas lo usan para simular los hechos en el portal.
  function cumplir(k, datos = {}) {
    estado.cumplidos.add(k);
    const [, nit, numero] = k.split('|');
    const c = new Date(Date.now() - 5 * 3600000).toISOString();   // hora de Colombia
    estado.datosCumplido.set(k, { NUMNITEMPRESATRANSPORTE: nit, ingresoid: datos.ingresoid || ++radicado,
      fechaing: `${c.slice(8, 10)}/${c.slice(5, 7)}/${c.slice(0, 4)} ${c.slice(11, 19)}`,
      ...(k.startsWith('CR') ? { CONSECUTIVOREMESA: numero, TIPOCUMPLIDOREMESA: 'C' } : { NUMMANIFIESTOCARGA: numero, TIPOCUMPLIDOMANIFIESTO: 'C', ESTADO: 'AC' }), ...datos });
  }
  const vigentes = (prefijo) => [...estado.cumplidos].filter(k => k.startsWith(prefijo)).map(k => { if (!estado.datosCumplido.has(k)) cumplir(k); return estado.datosCumplido.get(k); });
  // Anulación con los datos que devuelven las consultas 9 y 32 (k: «R|nit|número» o «M|nit|número»)
  function anular(k, datos = {}) {
    estado.anulados.add(k);
    const [tipo, nit, numero] = k.split('|');
    const c = new Date(Date.now() - 5 * 3600000).toISOString();
    estado.datosAnulacion.set(k, { NUMNITEMPRESATRANSPORTE: nit, ingresoid: ++radicado, fechaing: `${c.slice(8, 10)}/${c.slice(5, 7)}/${c.slice(0, 4)} ${c.slice(11, 19)}`,
      ...(tipo === 'R' ? { CONSECUTIVOREMESA: numero, MOTIVOANULACIONREMESA: 'D' } : { NUMMANIFIESTOCARGA: numero, MOTIVOANULACIONMANIFIESTO: 'D' }), ...datos });
  }
  const anulaciones = (prefijo) => [...estado.anulados].filter(k => k.startsWith(prefijo)).map(k => { if (!estado.datosAnulacion.has(k)) anular(k); return estado.datosAnulacion.get(k); });
  // Fecha de ingreso (cualquiera de los formatos) → aaaa/mm/dd, para el filtro documentorango
  const diaIngreso = (f) => { const t = String(f || ''); const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(t); return m ? `${m[3]}/${m[2]}/${m[1]}` : t.slice(0, 10).replace(/-/g, '/'); };

  function variables(xml) {
    const bloque = entre(xml, 'variables').replace(/<REMESASMAN[\s\S]*<\/REMESASMAN>/i, '');
    const v = {};
    for (const m of bloque.matchAll(/<([A-Z0-9_]+)>([\s\S]*?)<\/\1>/g)) v[m[1]] = m[2].trim();
    return v;
  }

  // Para pruebas: estado.fallas.set(proceso, { rechazo: 'mensaje' }) no registra; { dudoso: 'mensaje' } registra pero responde con error
  function registrar(proceso, xml) {
    const f = estado.fallas.get(proceso);
    if (f?.rechazo) return error(f.rechazo);
    const r = radicar(proceso, xml);
    return f?.dudoso && r.includes('<ingresoid>') ? error(f.dudoso) : r;
  }
  function radicar(proceso, xml) {
    const v = variables(xml);
    // Como el RNDC real: la licencia solo se pide si el tercero la reporta (conductores)
    const faltan = Object.entries(DICCIONARIO[proceso] || {}).filter(([n, [, , req]]) => req === 'S' && !v[n])
      .filter(([n]) => !(proceso === 11 && /LICENCIA/.test(n) && !v.NUMLICENCIACONDUCCION)).map(([n]) => n);
    if (faltan.length) return error(`Faltan variables obligatorias: ${faltan.join(', ')}`);
    const nit = v.NUMNITEMPRESATRANSPORTE;
    switch (proceso) {
      case 11: case 12: {
        const clave = proceso === 11 ? `T|${nit}|${v.CODTIPOIDTERCERO}|${v.NUMIDTERCERO}|${v.CODSEDETERCERO || ''}` : `V|${nit}|${v.NUMPLACA}`;
        const previo = estado.maestros.get(clave);
        if (previo && JSON.stringify(previo) === JSON.stringify(v)) return error('DUPLICADO: el registro no tiene cambios');
        estado.maestros.set(clave, v);
        return ok();
      }
      case 3: {
        const k = `${nit}|${v.CONSECUTIVOREMESA}`;
        if (estado.remesas.has(k) || estado.anulados.has(`R|${k}`)) return error(`DUPLICADO: la remesa ${v.CONSECUTIVOREMESA} ya existe`);
        estado.remesas.set(k, { ...v, ingresoid: radicado + 1, fechaing: new Date().toISOString() });
        return ok();
      }
      case 4: {
        const k = `${nit}|${v.NUMMANIFIESTOCARGA}`;
        if (estado.manifiestos.has(k) || estado.anulados.has(`M|${k}`)) return error(`DUPLICADO: el manifiesto ${v.NUMMANIFIESTOCARGA} ya existe`);
        const remesas = [...xml.matchAll(/<CONSECUTIVOREMESA>([\s\S]*?)<\/CONSECUTIVOREMESA>/g)].map(m => m[1].trim());
        if (!remesas.length) return error('El manifiesto no trae remesas (REMESASMAN)');
        // Para pruebas: placas a las que el RNDC les exige la FOPAT
        if (estado.exigeFopat.has(v.NUMPLACA) && !Number(v.RETENCIONFOPAT)) return error('Error MAN276: La Empresa de Transporte debe diligenciar el dato de RETENCIONFOPAT sin decimales y redondeado al peso mas proximo.');
        const sinRemesa = remesas.filter(r => !estado.remesas.has(`${nit}|${r}`));
        if (sinRemesa.length) return error(`Remesas no registradas: ${sinRemesa.join(', ')}`);
        estado.manifiestos.set(k, { ...v, remesas, ingresoid: radicado + 1, fechaing: new Date().toISOString() });
        const seguridad = crypto.randomBytes(21).toString('base64'); // 28 caracteres, como el código real
        return ok(`<seguridadqr>${seguridad}</seguridadqr>`);
      }
      case 5: {
        if (!estado.remesas.has(`${nit}|${v.CONSECUTIVOREMESA}`)) return error('La remesa no existe');
        if (!estado.manifiestos.has(`${nit}|${v.NUMMANIFIESTOCARGA}`)) return error('El manifiesto no existe');
        if (!v.FECHAENTRADACARGUE || !v.HORAENTRADACARGUEREMESA) return error('Error CRE120: No reporto la hora de entrada al Cargue');
        cumplir(`CR|${nit}|${v.CONSECUTIVOREMESA}`, { ...v, ingresoid: radicado + 1 });
        return ok();
      }
      case 6: {
        const m = estado.manifiestos.get(`${nit}|${v.NUMMANIFIESTOCARGA}`);
        if (!m) return error('El manifiesto no existe');
        const pendientes = m.remesas.filter(r => !estado.cumplidos.has(`CR|${nit}|${r}`));
        if (v.TIPOCUMPLIDOMANIFIESTO === 'S') { if (pendientes.length < m.remesas.length) return error('Error CMA190: Todas las remesas del manifiesto suspendido deben estar sin cumplir.'); }
        else if (pendientes.length) return error(`Primero cumpla las remesas: ${pendientes.join(', ')}`);
        cumplir(`CM|${nit}|${v.NUMMANIFIESTOCARGA}`, { ...v, ingresoid: radicado + 1 });
        return ok();
      }
      case 9: {
        const k = `${nit}|${v.CONSECUTIVOREMESA}`;
        // Igual que el RNDC real cuando la remesa ya se anuló (p. ej. en el portal)
        if (estado.anulados.has(`R|${k}`)) return error('DUPLICADO:3375837 Error ANR010: La Remesa Terrestre de Carga que reportó ya se encuentra anulada');
        if (!estado.remesas.has(k)) return error('La remesa no existe');
        for (const m of estado.manifiestos.values()) if (m.remesas.includes(v.CONSECUTIVOREMESA)) return error('La remesa está en un manifiesto vigente');
        estado.remesas.delete(k); anular(`R|${k}`, { ...v, ingresoid: radicado + 1 });
        return ok();
      }
      case 32: {
        const k = `${nit}|${v.NUMMANIFIESTOCARGA}`;
        if (!estado.manifiestos.has(k)) return error('El manifiesto no existe');
        if (estado.cumplidos.has(`CM|${k}`) || estado.manifiestos.get(k).remesas.some(x => estado.cumplidos.has(`CR|${nit}|${x}`))) return error('Error ANM030: El Manifiesto de Carga registrado no puede ser anulado debido a que ya fue cumplido o porque alguna de las Remesas Terrestres de Carga asociadas ya fue cumplida.');
        estado.manifiestos.delete(k); anular(`M|${k}`, { ...v, ingresoid: radicado + 1 });
        return ok();
      }
      case 86: {
        // Factura electrónica de transporte: el AttachedDocument validado por la DIAN en base64, una factura por mensaje
        if (!nit || !v.ARCHIVOBASE64) return error('Faltan variables obligatorias: NUMNITEMPRESATRANSPORTE, ARCHIVOBASE64');
        const xml = desescapar(Buffer.from(v.ARCHIVOBASE64, 'base64').toString('utf8'));
        if (!/<(?:\w+:)?AttachedDocument[\s>]/.test(xml)) return error('El archivo no es un AttachedDocument');
        const cufe = (xml.match(/<(?:\w+:)?UUID[^>]*>([0-9a-f]{96})</i) || [])[1];
        if (!cufe) return error('No se encontró el CUFE de la factura');
        if (estado.facturas.has(`${nit}|${cufe}`)) return error('La factura electrónica ya fue registrada');
        estado.facturas.add(`${nit}|${cufe}`);
        return ok();
      }
      // Reglas de la Resolución 20263040016075 de 2026 (6.1.2 y 6.1.3): ni facturada ni con el manifiesto cumplido
      case 28: {
        const k = `CR|${nit}|${v.CONSECUTIVOREMESA}`;
        if (!estado.cumplidos.has(k)) return error('Error ACR070: El Consecutivo de Remesa no ha sido Cumplido');
        if (/\d/.test(estado.datosCumplido.get(k)?.FACTURAELECTRONICA || '')) return error('La remesa está facturada');
        for (const [km, m] of estado.manifiestos) if (m.remesas.includes(v.CONSECUTIVOREMESA) && estado.cumplidos.has(`CM|${km}`)) return error('El manifiesto de la remesa está cumplido');
        estado.cumplidos.delete(k); return ok();
      }
      case 29: {
        const k = `CM|${nit}|${v.NUMMANIFIESTOCARGA}`;
        if (!estado.cumplidos.has(k)) return error('Error ACM070: El Manifiesto de Carga no ha sido Cumplido');
        estado.cumplidos.delete(k); return ok();
      }
      // Corregir remesa: códigos 1 (cita de cargue), 2 (cita de descargue) y 3 (sede de descargue) de la guía de monitoreo de flota
      case 38: {
        const k = `${nit}|${v.CONSECUTIVOREMESA}`; const x = estado.remesas.get(k);
        if (!x) return error('La remesa no existe');
        if (estado.cumplidos.has(`CR|${k}`)) return error('La remesa ya está cumplida');
        if (![...estado.manifiestos.values()].some(m => m.remesas.includes(v.CONSECUTIVOREMESA))) return error('La remesa debe pertenecer a un manifiesto de carga');
        if (['1', '2'].includes(v.CODIGOCAMBIO)) {
          const lado = v.CODIGOCAMBIO === '1' ? 'CARGUE' : 'DESCARGUE'; const f = v[`FECHACITAPACTADA${lado}NUEVO`]; const h = v[`HORACITAPACTADA${lado}NUEVO`];
          if (!f || !h || !['1', '2'].includes(v.MOTIVOCAMBIO)) return error('Faltan la cita nueva o el motivo del cambio');
          const falta = new Date(`${f.split('/').reverse().join('-')}T${h}:00-05:00`) - Date.now();
          if (falta <= 3600000) return error('La nueva cita debe ser futura y mayor a 1 hora');
          if (lado === 'DESCARGUE' && falta > 86400000) return error('La nueva cita de descargue debe ser máximo a 24 horas');
          x[`FECHACITAPACTADA${lado}`] = f; x[lado === 'CARGUE' ? 'HORACITAPACTADACARGUE' : 'HORACITAPACTADADESCARGUEREMESA'] = h;
        } else if (v.CODIGOCAMBIO === '3') {
          if (!v.CODTIPOIDDESTINATARIONUEVO || !v.NUMIDDESTINATARIONUEVO || !v.CODSEDEDESTINATARIONUEVO) return error('Faltan los datos de la sede nueva');
          Object.assign(x, { CODTIPOIDDESTINATARIO: v.CODTIPOIDDESTINATARIONUEVO, NUMIDDESTINATARIO: v.NUMIDDESTINATARIONUEVO, CODSEDEDESTINATARIO: v.CODSEDEDESTINATARIONUEVO });
        } else return error('Código de cambio no válido');
        return ok();
      }
      // Monitoreo de flota: las mismas reglas del piloto GPS de la plataforma
      case 46: case 60: case 68: {
        const m = [...estado.manifiestos.values()].find(x => String(x.ingresoid) === v.INGRESOIDMANIFIESTO);
        const remesa = m && [...estado.remesas.values()].find(x => x.NUMNITEMPRESATRANSPORTE === m.NUMNITEMPRESATRANSPORTE && m.remesas.includes(x.CONSECUTIVOREMESA));
        const cita = (f, h) => (f && h ? new Date(`${f.split('/').reverse().join('-')}T${h}:00-05:00`) : null);
        const r = responderMonitoreo(proceso, v, { registros: estado.monitoreo, manifiesto: m ? { placa: m.NUMPLACA, tipo: m.CODOPERACIONTRANSPORTE,
          citas: { 1: cita(remesa?.FECHACITAPACTADACARGUE, remesa?.HORACITAPACTADACARGUE), 2: cita(remesa?.FECHACITAPACTADADESCARGUE, remesa?.HORACITAPACTADADESCARGUEREMESA) } } : null });
        if (r.error) return error(r.error);
        if (r.anula) r.anula.anulado = true; else estado.monitoreo.push({ proceso, variables: v, radicado: String(radicado + 1) });
        return ok();
      }
      default: return error(`Proceso ${proceso} no implementado en el simulador`);
    }
  }

  function consultar(proceso, xml) {
    const filtros = {};
    for (const m of entre(xml, 'documento').matchAll(/<([A-Z0-9_]+)>'?([\s\S]*?)'?<\/\1>/g)) filtros[m[1]] = m[2];
    const campos = desescapar(entre(xml, 'variables')).split(',').map(s => s.trim()).filter(Boolean);
    const maestros = (pref) => [...estado.maestros.entries()].filter(([k]) => k.startsWith(pref)).map(([, x]) => ({ ...x, MUNICIPIORNDC: x.CODMUNICIPIORNDC }));
    const fuente = proceso === 3 ? [...estado.remesas.values()].map(x => ({ ...x, ESTADO: estado.cumplidos.has(`CR|${x.NUMNITEMPRESATRANSPORTE}|${x.CONSECUTIVOREMESA}`) ? 'CE' : 'AC' })) : proceso === 4 ? [...estado.manifiestos.values()]
      : proceso === 11 ? maestros('T|') : proceso === 12 ? maestros('V|')
      : proceso === 5 ? vigentes('CR|') : proceso === 6 ? vigentes('CM|') : proceso === 9 ? anulaciones('R|') : proceso === 32 ? anulaciones('M|') : [];
    const rango = entre(xml, 'documentorango'); const ini = entre(rango, 'iniFECHAING').replace(/'/g, ''); const fin = entre(rango, 'finFECHAING').replace(/'/g, '');
    const docs = fuente.filter(d => Object.entries(filtros).every(([k, val]) => k === 'NUMNITEMPRESATRANSPORTE' ? d.NUMNITEMPRESATRANSPORTE === val : String(d[k] ?? d[k.toLowerCase()] ?? '') === val))
      .filter(d => !ini || ![4, 5, 6, 9, 32].includes(proceso) || (proceso === 4 && !d.fechaing) || (diaIngreso(d.fechaing) >= ini && diaIngreso(d.fechaing) < fin));   // el RNDC real no incluye el día final
    // Como el RNDC real cuando la consulta no trae nada
    if (!docs.length && [5, 6, 9, 32].includes(proceso)) return error('Error RNDC11: Documento no encontrado');
    const cuerpo = docs.map(d => `<documento>${campos.map(c => `<${c.toLowerCase()}>${esc(d[c] ?? d[c.toLowerCase()] ?? '')}</${c.toLowerCase()}>`).join('')}</documento>`).join('');
    return `<?xml version="1.0" encoding="ISO-8859-1" ?><root>${cuerpo}</root>`;
  }

  // Maestro RNA (tipo 6, proceso 48). Las pruebas fijan cada placa en estado.rna: { ...campos }, 'no_existe', 'vacio' o 'error'.
  // Una placa sin configurar responde como un camión normal. Los campos y valores son los del RNDC real.
  const diaRna = (dias) => { const t = new Date(Date.now() + dias * 86400000).toISOString(); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`; };
  function consultarRna(xml) {
    const placa = (entre(xml, 'documento').match(/<PLACA>'?([^<']*)'?<\/PLACA>/) || [])[1] || '';
    if (/<NUMNITEMPRESATRANSPORTE>/.test(entre(xml, 'documento'))) return error('ORA-00904: "NUMNITEMPRESATRANSPORTE": invalid identifier');
    const caso = estado.rna.get(placa);
    if (caso === 'error') return error('Error interno del servidor');
    if (caso === 'vacio') return '<?xml version="1.0" encoding="ISO-8859-1" ?><root></root>';
    const d = caso === 'no_existe' ? { PLACA: placa, ESTADOMATRICULA: '.', CODCONFIGURACION: '54', NUMERO_EJES: '0' }
      : { PLACA: placa, ESTADOMATRICULA: '.', FECHABLOQUEO: '.', FECHADESBLOQUEO: '.', CODCONFIGURACION: '50', PBV: '', FECHAVENCE_SOAT: diaRna(300), FECHAVENCE_RTM: diaRna(300),
        CLASE: 'CAMION', SERVICIO: 'Público', MODALIDAD: 'CARGA', NUMERO_EJES: '2', CAPACIDAD_CARGA: '8000', FECHA_MATRICULA: '16/04/2010', ...(caso || {}) };
    const campos = desescapar(entre(xml, 'variables')).split(',').map(s => s.trim()).filter(Boolean);
    return `<?xml version="1.0" encoding="ISO-8859-1" ?><root><documento>${campos.map(c => `<${c.toLowerCase()}>${esc(d[c] ?? '')}</${c.toLowerCase()}>`).join('')}</documento></root>`;
  }

  function atender(interno) {
    const usuario = entre(interno, 'username'); const clave = entre(interno, 'password');
    if (!usuario || !clave) return error('Usuario o contraseña vacíos');
    if (clave === 'clave-incorrecta') return error('Usuario o contraseña no válidos');
    // Para pruebas: consulta normal, pero el registro se rechaza
    if (clave === 'rechaza-registros' && Number(entre(interno, 'tipo')) === 1) return error('Usuario o contraseña no válidos para registrar');
    const tipo = Number(entre(interno, 'tipo')); const proceso = Number(entre(interno, 'procesoid'));
    estado.log.push({ tipo, proceso, fecha: new Date() });
    if (tipo === 1) return registrar(proceso, interno);
    if (tipo === 2 || tipo === 3) return consultar(proceso, interno);
    if (tipo === 6 && proceso === 48) return consultarRna(interno);
    return error(`Tipo ${tipo} no soportado`);
  }

  const servidor = http.createServer((req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('Simulador RNDC local (no es el RNDC)'); }
    let cuerpo = '';
    req.on('data', c => { cuerpo += c; if (cuerpo.length > 2e6) req.destroy(); });
    req.on('end', () => {
      const m = cuerpo.match(/<Request[^>]*>([\s\S]*?)<\/Request>/i);
      let interno = m ? m[1] : '';
      interno = interno.startsWith('<![CDATA[') ? interno.slice(9, -3) : desescapar(interno);
      const respuesta = interno ? atender(interno) : error('Sobre SOAP sin Request');
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      res.end('<?xml version="1.0" encoding="utf-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/">' +
        '<SOAP-ENV:Body><NS1:AtenderMensajeRNDCResponse xmlns:NS1="urn:BPMServicesIntf-IBPMServices">' +
        `<return xsi:type="xsd:string">${esc(respuesta)}</return></NS1:AtenderMensajeRNDCResponse></SOAP-ENV:Body></SOAP-ENV:Envelope>`);
    });
  });
  return { servidor, estado, cumplir, anular };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const puerto = Number(process.env.RNDC_SIMULADOR_PUERTO) || 4010;
  crearSimulador().servidor.listen(puerto, '127.0.0.1', () => {
    console.log(`Simulador RNDC (solo pruebas) en http://127.0.0.1:${puerto}/soap/IBPMServices`);
  });
}
