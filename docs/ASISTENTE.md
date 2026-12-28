# Asistente de ayuda

Funciona de dos formas y cambia sola de una a otra:

1. **Gemini** (`backend/src/services/asistenteIa.js`): entiende preguntas libres y recuerda la conversación.
2. **Motor local** (`frontend/src/app/core/asistente.service.ts`): sin costo ni internet externo. Responde siempre los saludos, el menú y las cifras («¿cómo vamos hoy?»), y todo lo demás cuando Gemini no está disponible.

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
| `ASISTENTE_MAX_DIA` | 400 | Tope propio de preguntas al día. |
| `ASISTENTE_TIMEOUT_MS` | 12000 | Espera máxima antes de pasar al motor local. |

## Qué recibe Gemini

- Guías que permite el rol (hasta 10 completas y el resto solo con título y ubicación).
- Totales de la empresa: cupo RNDC, manifiestos vencidos, remesas sin factura y viajes abiertos, según permisos.
- Los últimos 6 mensajes del usuario en las últimas 6 horas, desde la última limpieza.
- No recibe el nombre del usuario ni el de la empresa. Placas, documentos, teléfonos y correos se tapan antes de salir y se reponen en la respuesta. Un nombre de persona que alguien escriba en la pregunta **sí** sale.
- En el plan gratuito, Google puede usar el contenido para mejorar sus productos; en el de pago no.

## Seguridad

- La clave solo está en el servidor: no llega al navegador ni a la auditoría.
- El botón sugerido solo se acepta si su ruta estaba en la lista entregada, y lleva el texto de la guía.
- Ante una falla se deja de llamar a Gemini un rato: 5 min por cupo, 60 min por clave o petición inválida, 1 min por red o demora.

## Cambiar una guía

Se edita `frontend/src/app/core/data/asistente-conocimiento.ts` (siempre en «tú») y se corre `node scripts/guiaAsistente.mjs` desde `backend`. Una prueba avisa si la copia del servidor quedó atrás.
