// Recupera la licencia de los terceros con las respuestas del RNDC ya guardadas (sin volver a consultar) y quita el
// «0» que quedó como celular o teléfono. Antes, un registro del RNDC sin licencia (o uno antiguo de la misma cédula,
// que el RNDC devuelve junto con el actual) borraba la licencia guardada.
// Solo toca licencia, celular «0» y teléfono «0»; nombres, dirección y demás datos no cambian.
// Además informa qué trajo realmente el RNDC (cuántas respuestas traen licencia).
// Uso: node scripts/reaplicarConsultasTerceros.js "<empresa>" [--aplicar]
import { conectar, desconectar } from '../src/db.js';
import { Empresa, Tercero, TransaccionRndc } from '../src/models/index.js';
import { escaparRegex, txt } from '../src/utils/texto.js';
import { interpretarConsulta } from '../src/services/rndc/xml.js';
import { licenciaRndc, licenciaQueQueda } from '../src/services/rndc/operaciones.js';

const [nombre] = process.argv.slice(2);
const aplicar = process.argv.includes('--aplicar');
const dia = (f) => (f ? new Date(f).toISOString().slice(0, 10) : '—');
await conectar();
try {
  const [empresa] = await Empresa.find({ nombre: new RegExp(escaparRegex(nombre || ''), 'i') }).lean();
  if (!empresa) throw new Error('Empresa no encontrada');
  const trans = await TransaccionRndc.find({ empresa: empresa._id, referencia: 'Consulta tercero', ok: true })
    .sort({ createdAt: -1 }).select('solicitud respuesta createdAt').lean();
  const vistos = new Set();
  const res = { consultas: trans.length, documentos: 0, respuestasConLicencia: 0, respuestasSinLicencia: 0, conVariosRegistros: 0,
    licenciasRecuperadas: 0, ceros: 0, ejemplos: [] };
  for (const t of trans) {
    const tipoId = (t.solicitud.match(/<CODTIPOIDTERCERO>'?([A-Z])'?<\/CODTIPOIDTERCERO>/i) || [])[1]?.toUpperCase();
    const numId = (t.solicitud.match(/<NUMIDTERCERO>'?([0-9A-Za-z]+)'?<\/NUMIDTERCERO>/i) || [])[1];
    if (!tipoId || !numId || vistos.has(`${tipoId}|${numId}`)) continue;
    vistos.add(`${tipoId}|${numId}`); res.documentos += 1;
    const docs = interpretarConsulta(t.respuesta).documentos || [];
    if (docs.length > 1) res.conVariosRegistros += 1;
    const licencias = docs.map(licenciaRndc).filter(Boolean);
    if (licencias.length) res.respuestasConLicencia += 1; else res.respuestasSinLicencia += 1;
    if (tipoId === 'N') continue;
    for (const ter of await Tercero.find({ empresa: empresa._id, tipoId: { $ne: 'N' }, numId }).lean()) {
      const set = {};
      let lic = ter.licencia;
      for (const l of licencias) { const q = licenciaQueQueda(lic, l); if (q) lic = q; }
      const igual = (a, b) => txt(a?.numero) === txt(b?.numero) && txt(a?.categoria) === txt(b?.categoria) && dia(a?.vence) === dia(b?.vence);
      if (!igual(lic, ter.licencia)) { set.licencia = lic; res.licenciasRecuperadas += 1; }
      for (const k of ['celular', 'telefono']) if (txt(ter[k]) && !/[1-9]/.test(ter[k])) { set[k] = ''; res.ceros += 1; }
      if (!Object.keys(set).length) continue;
      if (set.licencia && res.ejemplos.length < 10) {
        res.ejemplos.push(`${ter.tipoId} ${ter.numId}: licencia ${txt(ter.licencia?.numero) || '—'} (${dia(ter.licencia?.vence)}) → ${lic.categoria} ${lic.numero} (${dia(lic.vence)})`);
      }
      if (aplicar) {
        const roles = set.licencia && !(ter.roles || []).includes('conductor') ? { roles: [...(ter.roles || []), 'conductor'] } : {};
        await Tercero.updateOne({ empresa: empresa._id, _id: ter._id }, { $set: { ...set, ...roles } });
      }
    }
  }
  console.log(JSON.stringify({ empresa: empresa.nombre, aplicado: aplicar, ...res }, null, 1));
} finally {
  await desconectar();
}
