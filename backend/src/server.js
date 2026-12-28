import { env, validarEnv } from './config/env.js';
import { conectar } from './db.js';
import { crearApp } from './app.js';
import { iniciarAgrupador } from './services/correo.js';
import { iniciarProgramadorBodega } from './services/bodega.js';
import { iniciarCarnets } from './services/carnets/carnets.js';
import { retirarIndicesViejos } from './services/indices.js';
import { sincronizarNombresGuardados } from './services/sincronizarMaestros.js';
import { completarHorasAnulacion } from './services/rndc/horasAnulacion.js';
import { Empresa } from './models/index.js';
import { iniciarEnvioAutomatico } from './services/gestion/rndcFactura.js';
import { iniciarSincronizacion } from './services/rndc/sincronizacion.js';
import { iniciarFacturasRemesa } from './services/rndc/facturasRemesa.js';

validarEnv();
await conectar();
const app = crearApp();
iniciarAgrupador();   // envía los manifiestos pendientes agrupados por cliente
iniciarProgramadorBodega();   // solicitud automática de cargues a los jefes de bodega
iniciarCarnets();   // datos que envían los conductores desde la app y carnets por entregar
retirarIndicesViejos().catch(() => {});   // en segundo plano: no retrasa el arranque
// Nombres de conductor guardados en viajes, préstamos y liquidaciones: iguales al registro actual (en segundo plano)
(async () => {
  for (const e of await Empresa.find().select('_id').lean()) {
    const n = await sincronizarNombresGuardados(e._id);
    if (n) console.log(`Nombres de conductor actualizados (${e._id}): ${n}`);
    const h = await completarHorasAnulacion(e._id);
    if (h) console.log(`Hora de anulación completada (${e._id}): ${h}`);
  }
})().catch((e) => console.warn('[nombres]', e.message));
iniciarEnvioAutomatico();   // registra en el RNDC las facturas electrónicas pendientes (empresas que lo activaron)
iniciarFacturasRemesa();     // una vez al día: qué remesas cumplidas siguen sin factura en el RNDC (MAN025)
iniciarSincronizacion();     // trae del RNDC los cumplidos hechos en el portal (empresas que lo activaron)
app.listen(env.port, env.host, () => {
  console.log(`API Translogística del Sur en http://${env.host}:${env.port}/api`);
  console.log(`RNDC: producción ${env.rndc.permitirProduccion ? 'HABILITADA' : 'deshabilitada'}, pruebas ${env.rndc.permitirPruebas ? 'habilitadas' : 'deshabilitadas'}`);
});
