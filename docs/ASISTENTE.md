# Asistente de ayuda

Funciona de dos formas y cambia sola de una a otra:

1. **Gemini** (`backend/src/services/asistenteIa.js`): entiende preguntas libres, recuerda la conversación y consulta la operación real con las herramientas del servidor.
2. **Motor local** (`frontend/src/app/core/asistente.service.ts`): sin costo ni internet externo. Responde siempre los saludos, el menú y las cifras («¿cómo vamos hoy?»), y todo lo demás cuando Gemini no está disponible.

Entre los dos está el **motor directo** (`backend/src/services/asistenteDirecto.js`): resuelve sin modelo las consultas claras (viaje, placa, manifiesto, conductor y fecha, estado). Responde si Gemini falla o se acaba el cupo, y también si Gemini contestó sin consultar algo que era evidente.

## Activar Gemini

En `backend/.env` (local) o `/var/www/translogisticadelsur/backend/.env` (producción):

```
GEMINI_API_KEY=
ASISTENTE_GEMINI=true
```

Después se reinicia el backend: `pm2 reload tls-api --update-env`. La clave es la misma que usa la revisión de rechazos del RNDC, y el cupo de Google es por proyecto: lo comparten. Con `ASISTENTE_GEMINI=false`, o sin clave, solo responde el motor local.

| Variable | Valor inicial | Para qué |
|---|---|---|
| `ASISTENTE_MODELO` | `gemini-3.5-flash-lite` | Modelo (Google retiró `gemini-2.5-flash` y lo dirige a este). |
| `ASISTENTE_MAX_DIA` | 400 | Tope propio de llamadas a Gemini al día. Una pregunta de «cómo se hace» gasta 1; una consulta de datos, 2 o 3. |
| `ASISTENTE_TIMEOUT_MS` | 12000 | Espera máxima antes de pasar al motor local. |

## Qué recibe Gemini

- Guías que permite el rol (hasta 10 completas y el resto solo con título y ubicación).
- Totales de la empresa: cupo RNDC, manifiestos vencidos, remesas sin factura y viajes abiertos, según permisos.
- Los últimos 6 mensajes del usuario en las últimas 6 horas, desde la última limpieza.
- No recibe el nombre del usuario ni el de la empresa. Placas, documentos, teléfonos y correos se tapan antes de salir y se reponen en la respuesta. Los nombres de personas y clientes que salen de la base también se tapan, y los de conductores registrados que alguien escriba con dos palabras o más («rober araujo»). Un nombre suelto que alguien escriba **sí** sale.
- En el plan gratuito, Google puede usar el contenido para mejorar sus productos; en el de pago no.

## Herramientas

Están en `backend/src/services/asistenteHerramientas.js`. El modelo solo pide; las corre el servidor con los permisos y la empresa de la sesión. La página recibe la tarjeta con los datos completos y el modelo solo un resumen con marcas.

| Herramienta | Permiso | Qué hace |
|---|---|---|
| `buscar_operaciones` | `viajes.ver` | Viajes por número, manifiesto, remesa, radicado, placa, conductor, cliente, destino, fecha o estado. |
| `obtener_documentos_viaje` | `viajes.ver` | Botones con el PDF del manifiesto, la remesa o el soporte interno. |
| `consultar_vehiculo_gps` | `viajes.ver` y `maestros.ver` | Ficha, SOAT, técnico-mecánica, última posición y viaje en curso. |
| `buscar_tercero_conductor` | `maestros.ver` | Estado, celular, licencia, últimos viajes y datos que faltan. |
| `resumen_operativo` | `viajes.ver` | Pendientes. El cupo pide permiso del RNDC; las liquidaciones, el de liquidación. |
| `preparar_envio_rndc`, `preparar_reenvio`, `preparar_aprobacion` | `rndc.operar` | Dejan un envío listo para confirmar. **No envían.** |

## Envíos con confirmación

1. «Preparar» revisa cada viaje con las validaciones de Manifiestos y guarda una `AccionAsistente` pendiente.
2. La tarjeta muestra los datos, las advertencias y los botones **Confirmar y enviar ahora** y **Cancelar**.
3. Solo el botón llama a `POST /asistente/accion/:id/confirmar`. El modelo no tiene cómo hacerlo.

La acción es de un solo uso, vence a los 10 minutos y solo la confirma la persona a la que se le propuso. Si el viaje cambió desde que se preparó, no se envía. Al RNDC se envía con la contraseña guardada de la empresa; sin ella, se envía desde Manifiestos. Los soportes internos no van al RNDC: se aprueban y salen por WhatsApp y correo. En la auditoría queda `asistente_confirmar`, y el envío mismo lleva `origen: Asistente`.

La app SurTrack muestra las mismas tarjetas y confirmaciones desde la 3.10.0. Las versiones anteriores no mandan `tarjetas: true`: reciben las respuestas en texto y no se les ofrecen las herramientas de envío.

## Seguridad

- La clave solo está en el servidor: no llega al navegador ni a la auditoría.
- El botón sugerido solo se acepta si su ruta estaba en la lista entregada, y lleva el texto de la guía.
- Ante una falla se deja de llamar a Gemini un rato: 5 min por cupo, 60 min por clave o petición inválida, 1 min por red o demora.

## Cambiar una guía

Se edita `frontend/src/app/core/data/asistente-conocimiento.ts` (siempre en «tú») y se corre `node scripts/guiaAsistente.mjs` desde `backend`. Una prueba avisa si la copia del servidor quedó atrás.
