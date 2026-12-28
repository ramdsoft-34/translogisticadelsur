// Catálogos oficiales del RNDC usados por la plataforma.
// Fuentes: "Guía uso del Web Service en el RNDC" v4 (22/06/2023) y
// "Manual RNDC Web-Service" v3.0 (2020-06-01), Ministerio de Transporte.

// Endpoints oficiales (SOAP rpc/encoded, método AtenderMensajeRNDC).
// Guía del Web Service V5 (27/05/2026): el Ministerio reparte la carga en tres servidores de producción según el uso,
// y el ambiente de pruebas es otro (radicados mayores a 900.000.000; solo desde IP de Colombia).
const RNDC_URL = (servidor) => `http://${servidor}.mintransporte.gov.co:8080/soap/IBPMServices`;
export const ENDPOINTS = {
  PRODUCCION: {
    expedir: RNDC_URL('rndcws2'),      // remesas (3) y manifiestos (4)
    consultar: RNDC_URL('plc'),        // consultas (tipo 2 en adelante)
    general: RNDC_URL('rndcws'),       // todo lo demás: cumplidos, anulaciones, terceros, vehículos, facturas
  },
  PRUEBAS: RNDC_URL('rndcpruebas'),
};

// Servidores de producción para una petición, en orden: el que le corresponde y uno de respaldo si no hay conexión.
// `confirmar`: consulta que decide si un documento recién enviado quedó radicado o si un número está libre. Va primero
// al servidor general: si el de consultas tuviera retraso, un documento ya radicado parecería no existir y se repetiría.
export function urlsProduccion({ tipo = 1, proceso = 0, confirmar = false } = {}) {
  const { expedir, consultar, general } = ENDPOINTS.PRODUCCION;
  // Maestro RNA (tipo 6, proceso 48): el de consultas responde RNDC33 «no está permitida en esta URL»
  if (Number(tipo) === 6) return [general];
  if (Number(tipo) !== 1) return confirmar ? [general, consultar] : [consultar, general];
  return [3, 4].includes(Number(proceso)) ? [expedir, general] : [general, expedir];
}

export const SOAP_ACTION = '"urn:BPMServicesIntf-IBPMServices#AtenderMensajeRNDC"';
export const SOAP_NS = 'urn:BPMServicesIntf-IBPMServices';

// solicitud/tipo
export const TIPOS = { REGISTRAR: 1, CONSULTAR_MAESTRO: 2, CONSULTAR: 3 };

// solicitud/procesoid
export const PROCESOS = {
  1: 'Información de carga',
  2: 'Información de viaje',
  3: 'Remesa terrestre de carga',
  4: 'Manifiesto de carga',
  5: 'Cumplido de remesa',
  6: 'Cumplido de manifiesto',
  7: 'Anular información de carga',
  8: 'Anular información de viaje',
  9: 'Anular remesa',
  11: 'Tercero',
  12: 'Vehículo',
  28: 'Anular cumplido de remesa',
  29: 'Anular cumplido de manifiesto',
  32: 'Anular manifiesto',
  38: 'Corregir remesa',
  43: 'Remesas del manifiesto',
  45: 'Cumplido inicial de remesa',
  46: 'Novedad de monitoreo del manifiesto',
  54: 'Anular cumplido inicial de remesa',
  60: 'Monitoreo del manifiesto (llegada y salida)',
  68: 'Anular monitoreo del manifiesto',
};
// Monitoreo de flota: solo en el simulador hasta tener el certificado técnico y el usuario tipo 2 del RNDC (ver docs/RNDC.md)
export const SOLO_SIMULADOR = Object.freeze([46, 60, 68]);
export const NOVEDAD_MONITOREO = Object.freeze({
  1: 'El vehículo no apareció en las 24 horas siguientes a la cita', 2: 'La placa no está registrada en la empresa de monitoreo', 3: 'El vehículo está suspendido o desactivado en la empresa de monitoreo',
  4: 'El GPS del vehículo está funcionando mal', 5: 'No hay relación con la empresa de transporte', 6: 'No hay vías de acceso para llegar al punto',
});

export const TIPOS_ID = {
  C: 'Cédula de ciudadanía', N: 'NIT', P: 'Pasaporte', E: 'Cédula de extranjería', T: 'Tarjeta de identidad', U: 'NUIP',
};
// Solo pueden ser conductores: cédula de ciudadanía, cédula de extranjería o NUIP (manual 8.1).
export const TIPOS_ID_CONDUCTOR = ['C', 'E', 'U'];

export const NATURALEZA_CARGA = {
  1: 'Carga normal', 2: 'Carga peligrosa', 3: 'Carga extradimensionada', 4: 'Carga extrapesada',
  5: 'Desechos peligrosos', 6: 'Semovientes', 7: 'Refrigerada',
};

export const TIPO_CUMPLIDO_REMESA = { C: 'Cumplido normal', S: 'Suspensión' };
export const MOTIVO_SUSPENSION_REMESA = { A: 'Accidente', V: 'Varada', S: 'Siniestro', D: 'Cambio de destino', O: 'Otros' };
export const TIPO_CUMPLIDO_MANIFIESTO = { C: 'Cumplido normal', S: 'Suspensión' };
// Códigos del manual del Web Service v3.0 (proceso 6); la consecuencia D, de «Mejoras al RNDC» (abril de 2019)
export const MOTIVO_SUSPENSION_MANIFIESTO = { A: 'Accidente', V: 'Varada', S: 'Siniestro' };
export const CONSECUENCIA_SUSPENSION = { C: 'Cambio de conductor', V: 'Cambio de cabezote', R: 'Cambio de remolque o semirremolque', T: 'Cambio total del vehículo',
  D: 'Cambio de destino, ruta o valores pactados', F: 'Fin del viaje o pérdida total de la carga' };
export const MOTIVO_VALOR_ADICIONAL = { R: 'Variación en la ruta', C: 'Variación en la cantidad de carga', O: 'Otro' };
export const MOTIVO_DESCUENTO = { F: 'Faltante', D: 'Deterioro de la carga', C: 'Variación en la cantidad de carga (merma)', V: 'Viaje incompleto por suspensión' };

export const MOTIVO_ANULACION_REMESA = { D: 'Error de digitación', S: 'Cancelación del servicio' };
export const MOTIVO_ANULACION_MANIFIESTO = {
  D: 'Error de digitación', S: 'Cancelación del servicio', R: 'Cambio en las remesas', T: 'Cambio de tarifa o valores',
  G: 'Cambio de destino por el generador', C: 'Cambio de conductor', V: 'Cambio de vehículo',
};
// Motivos que el RNDC acepta como "reemplazo de manifiesto" (no cuentan en el tope mensual de anulaciones).
export const MOTIVOS_REEMPLAZO = ['R', 'T', 'G', 'C', 'V'];
export const MOTIVO_ANULACION_CUMPLIDO = { D: 'Error de digitación', O: 'Otros' };
// Tope de manifiestos anulados según los expedidos en el mes del manifiesto (Resolución 20263040016075 de 2026, tabla 2)
export const topeAnulaciones = (expedidos) => (expedidos > 2000 ? 10 : expedidos >= 500 ? 20 : 30);

// Corregir remesa (38). Guía de monitoreo de flota, num. 7.2. El cambio de generador queda por fuera: la guía lo trae con dos códigos (4 y 5).
export const CAMBIO_REMESA = { citaCargue: '1', citaDescargue: '2', sedeDescargue: '3' };
export const MOTIVO_CAMBIO_CITA = { 1: 'Incumplimiento del generador de carga', 2: 'Incumplimiento del titular del manifiesto' };

export const RESPONSABLE_PAGO = { E: 'Empresa de transporte', R: 'Remitente', D: 'Destinatario' };
