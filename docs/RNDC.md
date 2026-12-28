# Integración con el RNDC

Este documento resume lo que se verificó en la documentación oficial del Ministerio de Transporte, cómo lo usa la plataforma, qué ya funciona con envíos reales en producción y qué solo se ha probado con el simulador.

## Fuentes oficiales consultadas

| Documento | Uso |
|---|---|
| **Guía uso del Web Service en el RNDC**, versión 4 (PLC, 22/06/2023) | Endpoints, WSDL, tipos de solicitud, consultas y ejemplos de remesa y manifiesto |
| **Manual RNDC Web-Service** v3.0 (2020-06-01) | Seguridad y usuarios (cap. 7), procesos paso a paso (cap. 8), consultas (cap. 9), anulaciones (cap. 10) y diccionario de datos (cap. 12) |
| Herramienta oficial `https://rndc.mintransporte.gov.co/wstest/` | Lista de procesos del web service. Requiere usuario y contraseña. |

## Protocolo verificado

- **Servicio:** SOAP 1.1 rpc/encoded.
  - Método: `AtenderMensajeRNDC`, con un parámetro `Request` de tipo string.
  - SOAPAction: `urn:BPMServicesIntf-IBPMServices#AtenderMensajeRNDC`.
- **Endpoints:**
  (guía del Web Service V5, 27/05/2026; todos terminan en `.mintransporte.gov.co:8080/soap/IBPMServices`)
  - Expedir remesas (3) y manifiestos (4): `rndcws2`. Respaldo sin conexión: `rndcws`.
  - Consultas (tipo distinto de 1): `plc`. Respaldo: `rndcws`. Las consultas que confirman un envío o un número libre van al revés: primero `rndcws`.
  - Lo demás (cumplidos, anulaciones, terceros, vehículos, facturas): `rndcws`. Respaldo: `rndcws2`.
  - Pruebas: `rndcpruebas`.
- **Mensaje:** XML en ISO-8859-1.
  - Estructura: `<root><acceso/><solicitud><tipo/><procesoid/></solicitud><variables/>…</root>`.
  - Si se acepta, responde `<ingresoid>`, que es el radicado.
  - Si hay error, responde `<ErrorMSG>`.
  - El manifiesto devuelve además `<seguridadqr>` y, a veces, `<observacionesqr>`.
- **Tipos de solicitud:**
  - 1: registrar.
  - 2: consultar maestros.
  - 3: consultar documentos. En este tipo, `<variables>` lleva la lista de campos a devolver, `<documento>` lleva los filtros y `<documentorango>` permite un rango de `FECHAING`.

## Requisitos de acceso (los gestiona cada empresa)

1. La empresa debe estar **habilitada por el Ministerio de Transporte** como empresa de transporte de carga.
2. El **representante legal** tiene el usuario principal en el RNDC. Desde ahí crea los **usuarios delegados** que usan el web service (manual, 7.1).
3. **Ambiente de pruebas:** el manual v3.0 (7.2) dice que se entra con los mismos usuarios de producción, pero con la clave `PruebasRNDC`. La guía v4 dice que se usan "los mismos usuarios y contraseñas". Hay que confirmar con el Ministerio cuál aplica hoy.
4. **Antes de expedir documentos** deben existir en el RNDC:
   - los terceros: conductor, titular, propietario, tenedor, remitente y destinatario;
   - los vehículos.

## Procesos implementados

| Proceso | ID | Dónde se usa en la plataforma |
|---|---|---|
| Tercero | 11 | Conductores y terceros → «RNDC». Solo se envía si los datos cambiaron, porque el RNDC responde DUPLICADO a lo idéntico (manual 8.1). |
| Vehículo | 12 | Vehículos → «RNDC», con la misma regla de cambios. |
| Remesa terrestre de carga | 3 | Manifiestos → «Enviar». Expide la remesa y luego el manifiesto. |
| Manifiesto de carga | 4 | Incluye el bloque `REMESASMAN` (proceso 43) y, en un reemplazo, `MANNROMANIFIESTOTRANSBORDO` (manual 8.9.2). |
| Cumplido de remesa | 5 | Manifiestos → «Cumplir». |
| Cumplido de manifiesto | 6 | Manifiestos → «Cumplir». |
| Placa en el RNA (consulta tipo 6) | 48 | Manifiestos → «Expedir»: validación previa. Solo lectura. |
| Anular remesa | 9 | Por enviar → «Anular remesa». El RNDC solo lo permite dentro de la primera hora y si la remesa no tiene manifiesto vigente. |
| Anular manifiesto | 32 | Manifestados → «Anular». Los motivos R, T, G, C y V quedan marcados como reemplazo. |
| Anular cumplido de remesa | 28 | Manifestados y Cumplidos → asistente de anulación. |
| Anular cumplido de manifiesto | 29 | Manifestados y Cumplidos → asistente de anulación. |
| Corregir remesa | 38 | Manifestados → «Corregir remesa». Cita de cargue, cita de descargue y sede de descargue del mismo municipio. |
| Consultas tipo 2 y 3 | 11, 12, 3, 4, 5, 6 | Consultas RNDC. Permite filtros y rango de fechas. |

**Validación previa al envío.** Las variables se validan contra el **diccionario de datos oficial** (`backend/src/services/rndc/diccionario.js`, generado del capítulo 12): obligatorios, tamaño máximo, formato numérico y fechas `dd/mm/aaaa`. Si falta algo, la plataforma no envía nada y muestra la lista de faltantes.

**Ajustes al diccionario.** Se hicieron estos ajustes, cada uno con su fuente:

- `CODMUNICIPIODESTMANIFIESTO` se usa como `CODMUNICIPIODESTINOMANIFIESTO`, que es el nombre de los ejemplos del manual y de la guía.
- El segundo conductor (`CODIDCONDUCTOR2` y `NUMIDCONDUCTOR2`) se trata como opcional.
- `NUMMANIFIESTOCARGA` del proceso 6 se trata como alfanumérico de 15 caracteres, igual que en el proceso 4.
- Se agregaron las variables de los ejemplos que el diccionario v3.0 no lista:
  - `CODMUNICIPIOPAGOSALDO`, `RETENCIONFUENTEMANIFIESTO` y `CODSEDEPROPIETARIO`;
  - las del propietario de la carga en la remesa.

**Valores por empresa.** Se configuran en Configuración → «Conexión RNDC y valores»: póliza, mercancía, tiempos pactados, responsables de pago, FOPAT, etc. Las variables adicionales que el RNDC exija a una empresa en particular se agregan en «Variables adicionales», sin tocar código.

**Código QR del manifiesto PDF.** Sigue el manual 8.6.6:

- Datos en este orden: MEC, Fecha, Placa, Remolque (solo si hay), Config, Orig, Dest, Mercancia, Conductor, Empresa, Obs (solo si el RNDC las entregó) y Seguro.
- Separados por CR+LF y sin tildes.

## Validación previa a expedir

`services/rndc/rna.js`. Antes de enviar la remesa y el manifiesto se revisan la placa (proceso 48, tipo 6), el conductor, el titular, el propietario y el tenedor.
La consulta se guarda 12 horas en `vehiculo.rna`; «Reconsultar RNA ahora» la repite. Un dato vencido nunca bloquea. El control está en el servidor, así que también vale para el envío por lotes.

- **Bloquea:** matrícula cancelada, inmovilizada, chatarrizada, por hurto o pérdida total; placa que no está en el RNA; propietario o tenedor que falta, no está creado o está incompleto cuando el vehículo aún debe registrarse.
- **Avisa:** configuración o PBV distintos; SOAT o RTM que vencen en los 15 días siguientes al descargue; servicio o modalidad que no son de carga pública; SOAT vencido en el RUNT con uno vigente registrado en el vehículo;
  propietario o tenedor sin confirmar pero con datos completos, o con el vehículo ya registrado; cualquier novedad del remolque.
- **Pide confirmar papeles:** SOAT o RTM vencidos en el RNA para la fecha de descargue (la RTM no se exige a vehículos de menos de 2 años). El RNDC tarda días en ver las renovaciones,
  así que no bloquea: la casilla «vigentes en el RUNT» habilita el envío y queda en la auditoría (`papelesConfirmados`). El lote salta esos viajes. «Por enviar» lo avisa con el último dato guardado, aunque tenga más de 12 horas.
- **Casillas guardadas:** «Guardar cambios» deja lo confirmado en `viaje.confirmacionRna` (auditoría `rndc_confirmar_papeles`). Vale para la misma placa y las mismas fechas vencidas del RNA; si cambian, se vuelve a pedir.
  Al cambiar la placa se borra. «Por enviar» muestra «Confirmado RUNT · Listo para enviar» y el lote sí envía esos viajes.
- **Pide confirmación:** omisiones en la matrícula inicial (MAN078). La casilla queda en la auditoría. El lote salta esas placas.
- **Si el RNDC no responde** se puede continuar; queda en la auditoría.
- Si el vehículo no tiene PBV se completa con el del RNA (de él depende la FOPAT). Uno escrito nunca se cambia.

Respuestas reales (28/12/2026): solo contesta `rndcws` (`plc` da RNDC33) y no lleva el NIT de la empresa. Matrícula normal = `.`. Las omisiones llegan como `IRREGULAR` con `FECHABLOQUEO`.
Una placa inexistente también trae `.`, pero sin clase, marca ni servicio. Una respuesta vacía es «sin respuesta», no «no existe».

## Cumplir desde la plataforma

Fuentes: guía «Cumplido de remesa y manifiesto» (junio de 2026), manual del Web Service v3.0 (códigos CRE y CMA) y 602 remesas y 729 manifiestos cumplidos de Cooespatrans consultados el 26/12/2026.

- **Remesa (5):** llegada, entrada y salida del cargue y del descargue. Las dos entradas son obligatorias. El formulario las propone (`GET /viajes/:id/propuesta-cumplido`: GPS, tarifa o citas) y una persona las revisa.
- **Manifiesto (6):** `RETENCIONFOPAT` es el 0,1 % del nuevo valor a pagar (flete + adicionales − descuento). Aplica si el manifiesto se aceptó con FOPAT; si no, va en 0.
- **Motivos obligatorios:** valor adicional (R, C, O), descuento (F, D, C, V) y suspensión (motivo A, V, S; consecuencia C, V, R, T, D, F).
- **Manifiesto suspendido:** se envía solo el proceso 6; el RNDC exige que sus remesas sigan sin cumplir (CMA190).
- **Revisión previa** (`validarCumplido.js`): se revisan los dos documentos antes de enviar el primero. No se bloquea por cantidades (CRE240, CRE243) ni por CRE260, porque el RNDC aceptó cumplidos reales así.
- **Sin probar con un envío real:** el primer cumplido, la suspensión y los valores adicionales enviados desde la plataforma.

## Semáforo de manifiestos sin cumplir

En **Manifiestos**, botón «Cupo RNDC» que abre un panel (permisos `rndc.operar` o `rndc.consultar`). `GET /api/rndc/alertas`, en `services/alertasRndc.js`.

- **Regla del RNDC** (Resolución 20263040016075 de 2026): no deja expedir manifiestos si los pendientes de cumplir con más de 5 días hábiles
  superan el 20 % de los expedidos en los últimos 30 días calendario.
- El plazo se cuenta desde la **expedición**. El RNDC lo cuenta desde la entrega (salida del descargue o cita), así que el semáforo avisa antes.
- Días hábiles de lunes a viernes, sin festivos de Colombia (`utils/festivos.js`). Colores: verde < 12 %, amarillo desde 12 %, rojo desde 17 %.
- «Vencidos» y «Por vencer» (días 4 y 5) filtran la lista con `GET /api/viajes?plazoRndc=vencidos|porVencer`, con las mismas condiciones del conteo.
- Cuenta solo los manifiestos que están en la plataforma.
- **No es el error MAN025.** Ese mide las remesas **ya cumplidas** sin el flete de la factura electrónica registrado en el RNDC (proceso 86),
  también con tope del 20 %. El semáforo no lo anticipa.

## Corregir la remesa (proceso 38)

`services/rndc/correccionRemesa.js`. Fuente: guía de monitoreo de flota del Ministerio (19/11/2025, num. 7.2). Permiso `rndc.operar`.

| Código | Cambio | Condiciones |
|---|---|---|
| 1 | Cita de cargue | A más de 1 hora de ahora. Pide quién incumplió: generador (los tiempos cuentan desde la cita original) o titular (desde la nueva). |
| 2 | Cita de descargue | Igual, y máximo a 24 horas. |
| 3 | Sede de descargue | Sede registrada en el mismo municipio. |

- La remesa debe estar en un manifiesto vigente, sin cumplido y sin factura. Antes de enviar se consulta la remesa en el RNDC; sin respuesta no se envía.
- El viaje cambia solo si el RNDC acepta. Los cambios quedan en `viaje.correccionesRemesa` y mandan sobre lo enviado al expedir (PDF, propuesta del cumplido).
- Cantidad, peso, unidad, naturaleza, producto, sede de cargue u otro municipio no se pueden corregir: la ventana lo explica y abre el asistente de anulación.
- El cambio de generador queda por fuera: la guía lo trae con el código 4 en la lista y el 5 en el ejemplo. Se hace en el portal.

## Anulación guiada (29 → 28 → 32 → 9)

`services/rndc/anulacion.js`. Orden de la Resolución 20263040016075 de 2026, num. 6.1. Tres alcances: reversar solo el cumplido, anular hasta el manifiesto y anular todo.

- Primero consulta los cuatro documentos en el RNDC y muestra los pasos. Solo se envían los que siguen vigentes. Sin respuesta no se anula nada.
- Con factura electrónica registrada se bloquea: primero se anula la factura (proceso 96, en el portal).
- Cada paso aceptado se guarda de una vez. Si uno falla, se detiene; «Continuar» consulta otra vez y sigue con lo que falta.
- Si la respuesta es dudosa (conexión cortada o error interno), se confirma con una consulta: un documento anulado deja de aparecer al consultarlo por su número.
- La anulación suelta y por lote respetan el mismo orden y el bloqueo por factura.
- **Reverso protegido:** `viaje.cumplidoAnulado` guarda el radicado reversado. La verificación y la tarea automática ignoran ese cumplido y los anteriores; uno nuevo sí se detecta.
- **Tope mensual** (tabla 2 de la resolución): 30 % hasta 499 manifiestos del mes, 20 % de 500 a 2.000 y 10 % con más de 2.000. Los reemplazos no cuentan. Es un aviso, no un bloqueo.
- Los plazos del manual v3.0 (90 días para el cumplido del manifiesto y 60 para el de la remesa) también son solo aviso.

## Cumplidos y anulaciones hechos en el portal

`services/rndc/sincronizacion.js` consulta los procesos 5 y 6 (cumplidos) y 9 y 32 (anulaciones) y anota en el viaje lo que se registró por fuera de la plataforma. Nunca registra ni anula nada en el RNDC.

- **Botón «Verificar en RNDC»** (Manifiestos; permiso `rndc.operar`): consulta por número y guarda la fecha y la hora de la verificación.
- **Tarea automática** (Configuración → Conexión RNDC; interruptor por empresa, apagado de fábrica): cada 4 horas, desde la última vez con un día de más. La de las 2:00 a. m. repasa la semana. Usa la contraseña guardada; si el RNDC la rechaza, se detiene y avisa. Sin respuesta del Ministerio, reintenta en 30 minutos.
- **Primera carga:** recorre por semanas las fechas de los manifiestos abiertos y muestra un informe. No cambia los viajes hasta confirmar «Guardar en la plataforma».

Reglas:

- Solo se marca con radicado del RNDC y el mismo número. El viaje pasa a «cumplido» solo con el cumplido del manifiesto; con el de la remesa queda parcial.
- No se reemplaza un cumplido aceptado ni se toca un viaje que se está enviando. Un número de manifiesto repetido en dos viajes no se decide solo.
- Una anulación se anota con su radicado y solo si el RNDC ya no devuelve el documento como vigente. El viaje pasa a «Anulados», igual que al anular desde la plataforma, aunque aquí estuviera cumplido (`rndc_anulacion_detectada`). La consulta de cumplidos por fechas puede traer el de un manifiesto anulado: la anulación le gana.
- Si el RNDC no devuelve el manifiesto ni su anulación, queda una alerta para revisar en el portal; el estado no cambia.
- Cada cambio queda en la auditoría (`rndc_cumplido_detectado`) con radicado, fecha y origen (`plataforma` o `portal`).

**Prioridad de la cola** (`limitador.js`): lo que pide una persona pasa antes que los trabajos de fondo (esta tarea y las actualizaciones masivas).

## Seguridad

- **Contraseña del usuario web service:** se pide en cada operación (o se recuerda solo en memoria mientras la pestaña está abierta). **Nunca se guarda**, ni en la base de datos ni en el navegador.
- **Registro de envíos:** cada envío queda en `TransaccionRndc` con la solicitud (contraseña reemplazada por `*****`), la respuesta, el radicado, el usuario y la duración.
- **Ambientes:** cada empresa elige SIMULADO, PRUEBAS o PRODUCCIÓN. El servidor bloquea los ambientes oficiales salvo que se habiliten con `RNDC_PERMITIR_PRUEBAS=true` y `RNDC_PERMITIR_PRODUCCION=true`. Así se evitan envíos reales desde equipos de desarrollo.
- **Doble envío:** un bloqueo por viaje evita que dos usuarios despachen el mismo viaje al mismo tiempo.

## Simulador local

`npm run simulador` (en `backend/`) levanta `tools/rndcSimulador.js` en el puerto 4010.

- **Qué reproduce:** el protocolo SOAP oficial, las validaciones de obligatorios del diccionario, DUPLICADO, el orden remesa → manifiesto → cumplidos y las anulaciones.
- **Para qué sirve:** las pruebas automáticas y la demostración.
- **Lo que no es:** **No es el RNDC.** Todas sus respuestas de error empiezan con «SIMULADOR:» y los documentos que "acepta" no tienen validez.

## Estado de la integración

La integración se usa en **producción** con el RNDC del Ministerio (ambiente PRODUCCIÓN, documentos con
radicado real). Hay que distinguir lo que ya funciona con envíos reales de lo que solo se ha probado
con el simulador local:

### Verificado con envíos reales al RNDC (producción)

| Proceso | ID | Evidencia |
|---|---|---|
| Tercero | 11 | Conductores y titulares registrados y actualizados con radicado del RNDC. |
| Vehículo | 12 | Vehículos registrados y actualizados con radicado del RNDC. |
| Remesa terrestre de carga | 3 | Remesas aceptadas con radicado. |
| Manifiesto de carga | 4 | Manifiestos aceptados con radicado, código QR y PDF. |
| Anular remesa | 9 | Anulaciones aceptadas. |
| Anular manifiesto | 32 | Anulaciones aceptadas y reemplazo con el número anulado + marca («M10063716.»). |
| Consultas tipo 3 | 3, 4 | Se usan para confirmar números libres y documentos ya radicados. |

Los rechazos del RNDC quedan en Manifiestos → Historial (`TransaccionRndc`), con la regla que explica cada error
(`services/rndc/conocimiento.js`).

### Solo probado con el simulador (sin envíos reales todavía)

| Proceso | ID | Qué falta |
|---|---|---|
| Cumplido de remesa | 5 | Primer cumplido real. Revisar el mensaje del RNDC si lo rechaza. |
| Cumplido de manifiesto | 6 | Ídem. |
| Anular cumplido de remesa | 28 | Primera anulación real de un cumplido. |
| Anular cumplido de manifiesto | 29 | Ídem. |
| Corregir remesa | 38 | Primera corrección real. Los nombres de las variables salen de la guía de monitoreo de flota: el RNDC no deja comprobarlos con consultas. |
| Ambiente de PRUEBAS del Ministerio | — | No se ha usado: la operación pasó directo a producción. Hay que confirmar con el Ministerio qué clave aplica (ver «Requisitos de acceso»). |

El simulador (`tools/rndcSimulador.js`) **no es el RNDC**: que algo pase en el simulador o en las pruebas automáticas
no prueba que el Ministerio lo acepte. Cuando un proceso de esta segunda tabla se use por primera vez en producción,
revise el resultado en el Historial y pase la fila a la primera tabla.

## No implementado (y por qué)

- **Información de carga (1), información de viaje (2) y cumplido inicial (45):** son opcionales en el flujo del manual. La plantilla de Excel tampoco los usaba.
- **Procesos municipales (79, 81 y 83):** descartados el 28/12/2026 por decisión de la empresa. El manifiesto tipo «U» cumple con la Resolución 20263040016075 de 2026.
- **GPS/monitoreo (46, 60 y 68):** solo piloto en el simulador; ver «Piloto de monitoreo GPS».
- **Firma electrónica del manifiesto (8.6.7):** según el manual, se hace en el portal del RNDC y no por web service.

## Remesa como soporte interno para el cumplido (fase 7B)

En **Manifiestos**, el número de la remesa (aceptada o cumplida) abre su PDF con el formato que imprime el RNDC
(`GET /api/reportes/remesa/:id`, permiso de ver viajes). En la ventana de cumplido, **Ver remesa** la abre en otra pestaña
para consultarla sin cerrar el formulario. Es un soporte interno: no se envía por correo ni se adjunta a nada.

- El formato (cajas, líneas y rótulos) sale de `backend/src/assets/remesa-rndc.json`, generado con
  `python backend/tools/plantillaRemesa.py <remesa_del_RNDC.pdf> backend/src/assets/remesa-rndc.json`.
- Los datos son las variables de la remesa que el RNDC aceptó (proceso 3) y los maestros (remitente, destinatario y propietario por sede).
- Debajo va el recuadro **Para el cumplido**: viaje (manifiesto, placa, conductor, kilos), horas propuestas de cargue y descargue
  y de dónde salen (GPS de Sur Track, tarifa o citas), quién reporta cada punto (empresa de monitoreo o la empresa),
  plazo del cumplido del manifiesto y alertas de la revisión. Si la remesa ya se cumplió, muestra lo que se envió al RNDC.
- Las coordenadas de las sedes no están en la plataforma: la casilla sale vacía.
- En producción la 7B se subió sin la fase 7: las horas propuestas del recuadro usan el GPS de Sur Track y las citas y tiempos
  de la empresa (Configuración del RNDC), porque los tiempos por destino llegan con la fase 7.

## Remesas sin factura (estimado del MAN025)

- **Regla:** el RNDC frena la expedición si las remesas cumplidas con más de 5 días hábiles desde la entrega y sin factura superan el 20 % de las cumplidas en 30 días.
- **Fuente:** consulta tipo 3 del proceso 5, campo `FACTURAELECTRONICA` (`FV123` = registrada; `.` o `NO` = sin factura). El proceso 86 responde RNDC53: exige un usuario de facturación.
- **Cuándo:** una vez al día (5 a. m., empresas con la verificación automática encendida) y con «Actualizar». Lee un año, o desde la pendiente más antigua conocida.
- **Dónde:** colección `facturaremesarndcs` (`services/rndc/facturasRemesa.js`). Nada se borra: lo que el RNDC deja de devolver queda `vigente: false`.
- **Es un estimado:** se cuentan también las pendientes de meses anteriores. La norma no lo aclara y el RNDC no entrega su porcentaje.
- **Remesas propias:** si el generador es la misma empresa (su NIT), no lleva factura: no entra en el porcentaje, la lista ni el Excel. El panel dice cuántas son y cuánto daría con ellas, porque el RNDC no aclara si las cuenta.
- **Lista:** «Ver sin factura» en el panel «Cupo RNDC» (`GET /rndc/facturas-remesa`, con `formato=xlsx` para Excel).

## Contabilidad y RNDC

- **Pago del saldo:** `POST /gestion/contabilidad/pagos` responde 422 si la liquidación tiene manifiestos sin cumplir (`services/gestion/controlPago.js`).
  Solo el rol administrador puede pagar con `autorizar.motivo` (10 caracteres o más); queda en la auditoría como `autorizar_pago_sin_cumplir`.
  Al liquidar solo se avisa. Los viajes con soporte interno y los históricos no van al RNDC y no se revisan.
- **FOPAT:** un vehículo marcado «aplica FOPAT» la descuenta aunque no tenga PBV, igual que en el manifiesto (`pbvParaFopat`). Las liquidaciones ya hechas no cambian.
- **Factura en Cumplidos:** etiqueta con el número, «Sin factura» o «Factura sin leer». Filtro `GET /viajes?factura=con|sin|vencida|sinConsultar`. El panel «Cupo RNDC» abre la lista filtrada.
- **Cruce de valores:** `GET /viajes/:id/cruce` (permiso de ver liquidaciones) compara manifiesto, cumplido y pago al conductor. Solo informa.
  - Los valores salen de consultas tipo 3 de los procesos 4 y 6 (campos y rango de 30 días comprobados en producción el 28/12/2026) y se guardan en `viaje.valoresRndc` (`services/rndc/valoresRndc.js`).
  - La verificación automática lee los que falten; «Leer del RNDC» (`POST /rndc/viajes/:id/valores`) trae los de un viaje. Un documento reexpedido se vuelve a leer.
  - La FOPAT se compara con la del cumplido, que es la definitiva. El auxiliar y los préstamos no entran: no se reportan al RNDC.

## Tipo «U» y aceptación del cumplido

- **Tipo «U» entre municipios distintos:** no se deja enviar, ni elegir en «Expedir», en los destinos del cliente o como tipo por defecto (`problemaTipoUrbano` en `documentos.js`). Se comparan los 5 primeros dígitos DIVIPOLA. Con «General» la plataforma pone «U» sola si es el mismo municipio.
- **Cumplido aceptado por el titular:** el plazo para aceptarlo o rechazarlo termina al final del día siguiente al radicado. Después, el asistente de anulación avisa que el RNDC puede no dejar anularlo. Solo avisa: no bloquea.

## Piloto de monitoreo GPS

Monitoreo → «Tiempos RNDC» (permiso de operar el RNDC). **No envía nada al RNDC.**

- **Llegada y salida:** `services/rastreo/visitas.js` las busca en el recorrido de Sur Track, dentro del radio de la sede. Cuenta una visita desde 5 minutos. Si el GPS no vio la llegada o la salida, lo dice.
- **Ubicación de las sedes:** la marca una persona en el mapa y queda en `ubicacionsedes`. La plataforma no tenía coordenadas.
- **Mensajes:** `services/rndc/pilotoGps.js` arma los procesos 60, 46 y 68 según la guía del 19/11/2025 y los responde `simuladorGps.js` dentro del mismo programa, sin red. Quedan en `pilotogps`, aparte del historial del RNDC; el viaje no cambia.
- **Candado:** `cliente.js` rechaza los procesos 46, 60 y 68 en los ambientes PRODUCCION y PRUEBAS (`SOLO_SIMULADOR`).
- **Para activarlo faltan:** el certificado técnico y el usuario tipo 2 (monitoreo) en el portal del RNDC, su clave guardada aparte de la de la empresa, quitar el candado y hacer un primer envío real vigilado. El tamaño de las variables no está en la guía: es supuesto.
