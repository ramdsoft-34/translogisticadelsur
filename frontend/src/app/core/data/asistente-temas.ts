// Temas del asistente: cuando la persona escribe solo «manifiesto» o «tengo un problema con el carro», se le pregunta qué necesita
// y se le ofrecen estas guías (ids de asistente-conocimiento.ts), siempre filtradas por sus permisos.
export interface TemaAsistente {
  id: string;
  nombre: string;       // cómo se dice en la frase: «Sobre …, ¿qué necesitas hacer?»
  palabras: string[];   // en singular; el plural y las tildes se reconocen solos
  guias: string[];
}

export const TEMAS: TemaAsistente[] = [
  { id: 'viaje', nombre: 'los viajes', palabras: ['viaje', 'despacho', 'programación', 'programar', 'despachar'],
    guias: ['viaje-registrar', 'viaje-editar', 'viajes-varios', 'programacion-placa', 'viajes-whatsapp', 'viajes-exportar', 'viaje-seguro', 'soporte-interno', 'relacion-cobro'] },
  { id: 'manifiesto', nombre: 'los manifiestos', palabras: ['manifiesto', 'manifestar', 'planilla de viaje'],
    guias: ['manifiesto-expedir', 'manifiesto-cumplir', 'manifiesto-anular', 'manifiesto-rechazado', 'manifiesto-nuevo', 'manifiesto-enviar', 'manifiesto-verificar'] },
  { id: 'remesa', nombre: 'las remesas', palabras: ['remesa', 'vpl', 'guía'], guias: ['manifiesto-expedir', 'manifiesto-cumplir', 'manifiesto-anular', 'remesas-generar', 'remesas-imprimir', 'manifiesto-rechazado'] },
  { id: 'cumplido', nombre: 'los cumplidos', palabras: ['cumplido', 'cumplir', 'cumplimiento'], guias: ['manifiesto-cumplir', 'manifiesto-verificar', 'config-sincronizar', 'manifiesto-anular'] },
  { id: 'anular', nombre: 'anular o devolver', palabras: ['anular', 'anulación', 'anulado', 'devolver', 'devolución', 'reversar', 'reversión'], guias: ['manifiesto-anular', 'viaje-editar', 'viaje-seguro', 'factura'] },
  { id: 'rndc', nombre: 'el RNDC', palabras: ['rndc', 'ministerio', 'mintransporte'],
    guias: ['manifiesto-expedir', 'manifiesto-rechazado', 'manifiesto-verificar', 'consultas-rndc', 'rndc-envios', 'config-rndc', 'config-sincronizar', 'piloto-gps'] },
  { id: 'vehiculo', nombre: 'los vehículos', palabras: ['vehículo', 'carro', 'camión', 'mula', 'tractomula', 'tractocamión', 'furgón', 'turbo', 'sencillo', 'placa', 'remolque', 'tráiler', 'flota'],
    guias: ['vehiculo-crear', 'vehiculo-buscar', 'historicos-activar', 'documentos-vencidos', 'monitoreo', 'programacion-placa', 'sst-flota', 'sst-preoperacional'] },
  { id: 'papeles', nombre: 'los papeles del vehículo y del conductor', palabras: ['papel', 'papeles', 'documento', 'soat', 'tecnomecánica', 'tecnicomecánica', 'técnico mecánica', 'rtm', 'licencia', 'pase', 'vencimiento'],
    guias: ['documentos-vencidos', 'vehiculo-crear', 'tercero-editar', 'manifiesto-expedir', 'revision-datos'] },
  { id: 'conductor', nombre: 'los conductores', palabras: ['conductor', 'chofer', 'motorista', 'camionero', 'tercero', 'propietario', 'tenedor', 'titular'],
    guias: ['tercero-crear', 'tercero-editar', 'historicos-buscar', 'historicos-activar', 'pago-conductor', 'prestamo', 'app-conductor', 'avisos-app', 'carnets', 'terceros-repetidos'] },
  { id: 'cliente', nombre: 'los clientes', palabras: ['cliente', 'remitente', 'generador', 'destinatario'], guias: ['cliente-crear', 'tarifas', 'liquidacion-cliente', 'factura', 'cobro', 'cartera', 'relacion-cobro', 'fletes-exportar'] },
  { id: 'flete', nombre: 'los fletes y las tarifas', palabras: ['flete', 'tarifa', 'precio', 'anticipo', 'destino'], guias: ['tarifas', 'viaje-editar', 'pago-conductor', 'liquidacion-cliente', 'fletes-exportar'] },
  { id: 'factura', nombre: 'la facturación', palabras: ['factura', 'facturación', 'facturar', 'facturado'], guias: ['factura', 'liquidacion-cliente', 'cobro', 'cartera', 'compra', 'impuestos'] },
  { id: 'pago', nombre: 'los pagos', palabras: ['pago', 'pagar', 'plata', 'dinero', 'billete', 'saldo', 'consignar', 'consignación', 'quincena'],
    guias: ['pago-conductor', 'relacion-pago', 'prestamo', 'cobro', 'gasto', 'nomina', 'compra'] },
  { id: 'liquidar', nombre: 'las liquidaciones', palabras: ['liquidar', 'liquidación'], guias: ['pago-conductor', 'liquidacion-cliente', 'relacion-pago', 'nomina'] },
  { id: 'contabilidad', nombre: 'la contabilidad', palabras: ['contabilidad', 'contable', 'cuentas', 'banco'], guias: ['factura', 'cobro', 'cartera', 'compra', 'gasto', 'conciliacion', 'informes-contables', 'impuestos', 'nomina', 'cierre-mes'] },
  { id: 'gps', nombre: 'el rastreo GPS', palabras: ['gps', 'rastreo', 'monitoreo', 'mapa', 'ubicación', 'sur track', 'surtrack', 'satelital'], guias: ['monitoreo', 'piloto-gps', 'app-conductor', 'config-rastreo'] },
  { id: 'app', nombre: 'la app de los conductores', palabras: ['app', 'aplicación', 'celular'], guias: ['app-conductor', 'avisos-app', 'monitoreo', 'admin-app'] },
  { id: 'whatsapp', nombre: 'WhatsApp', palabras: ['whatsapp', 'wasap', 'watsap', 'wpp', 'mensaje'], guias: ['viajes-whatsapp', 'manifiesto-enviar', 'mensajes-whatsapp', 'avisos-app', 'config-whatsapp', 'admin-whatsapp'] },
  { id: 'correo', nombre: 'los correos', palabras: ['correo', 'email', 'mail'], guias: ['manifiesto-enviar', 'correos-enviados', 'config-correo'] },
  { id: 'excel', nombre: 'los archivos de Excel', palabras: ['excel', 'reporte', 'informe', 'exportar', 'importar', 'plantilla'], guias: ['viajes-exportar', 'fletes-exportar', 'importar', 'relacion-pago', 'informes-contables', 'viajes-whatsapp'] },
  { id: 'sst', nombre: 'SG-SST y PESV', palabras: ['sst', 'pesv', 'seguridad vial'],
    guias: ['sst-tablero', 'sst-preoperacional', 'sst-flota', 'sst-colaboradores', 'sst-capacitaciones', 'sst-formatos', 'sst-planes', 'sst-planillas'] },
  { id: 'cuenta', nombre: 'tu cuenta y los usuarios', palabras: ['cuenta', 'usuario', 'permiso', 'contraseña', 'clave', 'perfil'], guias: ['mi-clave', 'usuarios', 'app-conductor', 'buscar-pagina', 'auditoria'] },
  { id: 'configuracion', nombre: 'la configuración', palabras: ['configuración', 'configurar', 'ajuste'],
    guias: ['config-rndc', 'config-sincronizar', 'config-correo', 'config-whatsapp', 'config-logo', 'config-rastreo', 'usuarios', 'auditoria'] },
  { id: 'empresas', nombre: 'las empresas', palabras: ['empresa'], guias: ['admin-empresas', 'admin-whatsapp', 'admin-app', 'admin-auditoria', 'cliente-crear', 'config-logo'] },
  { id: 'maestros', nombre: 'los conductores y vehículos', palabras: ['maestros', 'históricos', 'histórico', 'inactivo'],
    guias: ['historicos-buscar', 'historicos-activar', 'vehiculo-buscar', 'tercero-crear', 'vehiculo-crear', 'terceros-repetidos', 'carnets', 'documentos-vencidos'] },
];

// Áreas de «¿qué puedes hacer?»: cada una abre su tema. Solo salen las que tienen alguna guía permitida.
export const AREAS: { titulo: string; tema: string; icono: string }[] = [
  { titulo: 'Viajes y programación', tema: 'viaje', icono: 'camion' },
  { titulo: 'Manifiestos y RNDC', tema: 'manifiesto', icono: 'documento' },
  { titulo: 'Cumplidos', tema: 'cumplido', icono: 'check' },
  { titulo: 'Conductores y vehículos, activos e históricos', tema: 'maestros', icono: 'personas' },
  { titulo: 'Facturación a clientes', tema: 'factura', icono: 'recibo' },
  { titulo: 'Pagos a conductores', tema: 'pago', icono: 'dinero' },
  { titulo: 'Contabilidad', tema: 'contabilidad', icono: 'libro' },
  { titulo: 'Rastreo GPS', tema: 'gps', icono: 'ubicacion' },
  { titulo: 'SG-SST y PESV', tema: 'sst', icono: 'escudo' },
  { titulo: 'Empresas', tema: 'empresas', icono: 'edificio' },
  { titulo: 'Cuenta y usuarios', tema: 'cuenta', icono: 'usuario' },
];
