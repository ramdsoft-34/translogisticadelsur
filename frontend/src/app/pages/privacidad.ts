import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Api } from '../core/api.service';

// Política de tratamiento de datos personales (Ley 1581 de 2012 y Decreto 1377 de 2013).
// Es un texto base de la plataforma: cada empresa debe revisarlo con su asesor legal.
@Component({
  selector: 'app-privacidad',
  template: `
    <article class="documento" [class.publica]="publica">
      <h1>Política de privacidad y tratamiento de datos</h1>
      <p class="sutil">Aplica a la información registrada en Translogística del Sur por {{ empresa()?.nombre || 'cada empresa usuaria' }}.</p>

      <h2>1. Responsable del tratamiento</h2>
      @if (empresa(); as e) {
        <p>El responsable de los datos registrados en esta cuenta es <strong>{{ e.nombre }}</strong>, NIT {{ e.nit }}{{ e.dv ? '-' + e.dv : '' }}{{ e.ciudad ? ', ' + e.ciudad : '' }}.{{ contacto(e) }}</p>
      } @else {
        <p>Cada empresa de transporte usuaria de la plataforma es responsable de los datos que registra. La plataforma actúa como encargada del tratamiento.</p>
      }

      <h2>2. Datos que se tratan</h2>
      <ul>
        <li>Usuarios de la plataforma: nombre, correo, rol y registros de acceso (fecha, hora y dirección IP).</li>
        <li>Conductores, titulares, propietarios y tenedores: identificación, nombres, teléfono, dirección, licencia de conducción y, si se registra, cuenta bancaria para pagos.</li>
        <li>Vehículos: placa, características, SOAT y revisión técnico-mecánica.</li>
        <li>Operación: viajes, fletes, anticipos, remesas, manifiestos y cumplidos.</li>
        <li>Contabilidad y nómina, si la empresa las usa: proveedores, empleados, salarios, aportes y pagos.</li>
        <li>Asistente de ayuda: las preguntas que escribe el personal de oficina y las respuestas que recibe.</li>
        <li>Mensajes de WhatsApp enviados al conductor: número de celular, manifiesto adjunto y estado de entrega (enviado, entregado, leído o fallido).</li>
      </ul>

      <h2>3. Finalidades</h2>
      <ul>
        <li>Registrar y gestionar los despachos de carga de la empresa.</li>
        <li>Reportar la información exigida al Registro Nacional de Despachos de Carga (RNDC) del Ministerio de Transporte.</li>
        <li>Liquidar fletes, pagos a conductores y facturación a clientes.</li>
        <li>Controlar el acceso, mantener la trazabilidad de las operaciones y atender auditorías.</li>
        <li>Enviar al conductor, por WhatsApp, el manifiesto de carga de su viaje, solo si autorizó recibirlo.</li>
      </ul>

      <h2>WhatsApp Business</h2>
      <p>Las empresas que lo activan envían el manifiesto de carga al celular del conductor mediante la API de WhatsApp Business de Meta Platforms.
        Solo se envían documentos de la operación a conductores que autorizaron recibirlos; no se envía publicidad.
        Para el envío se comparten con Meta el número de celular, el nombre del conductor y los datos del manifiesto, que Meta trata según sus propias condiciones.
        Los avisos de entrega que devuelve Meta se guardan únicamente para mostrar a la empresa si el mensaje llegó.
        El conductor puede pedir en cualquier momento a su empresa que deje de enviarle mensajes, y la empresa retira la autorización en la plataforma.</p>

      <h2 id="asistente">Asistente de ayuda</h2>
      <p>El asistente responde dudas sobre el uso de la plataforma. Algunas respuestas las escribe una inteligencia artificial (Gemini, de Google) y pueden tener errores.
        Antes de enviar una pregunta a ese servicio, la plataforma reemplaza por marcas los correos, las placas y los números que reconoce; aun así, no se deben escribir contraseñas ni datos personales que no hagan falta.
        El asistente también puede consultar viajes, documentos, vehículos y conductores de la empresa, siempre con los permisos de quien pregunta. Esa consulta la hace la plataforma: a la inteligencia artificial solo le llega un resumen,
        en el que los nombres de personas y clientes, los documentos, los teléfonos y las placas van reemplazados por marcas. Ningún documento se envía desde el asistente sin que la persona lo confirme en pantalla.
        La conversación queda guardada en el registro de la empresa. En la aplicación Sur Track se puede reportar una respuesta equivocada o inapropiada.</p>

      <h2 id="app-sur-track">Aplicación móvil Sur Track</h2>
      <p>Sur Track es la aplicación para celular que usan los conductores y el personal de oficina de las empresas de transporte. La cuenta la crea la empresa; en la aplicación no se registran cuentas nuevas.</p>
      <p><strong>Ubicación.</strong> Mientras el conductor tiene un viaje en curso, Sur Track recopila su ubicación precisa y la envía a la empresa,
        <strong>incluso cuando la aplicación está cerrada o no se está usando</strong>, para seguir el recorrido del viaje y registrar dónde se hizo cada entrega.
        Durante el recorrido el celular muestra una notificación fija. Al finalizar el viaje, el registro se detiene. El permiso se puede retirar en los ajustes del celular.</p>
      <p>Según las funciones que use cada persona, la aplicación también trata estos datos:</p>
      <ul>
        <li>Cuenta y contacto: nombre, cédula, correo, teléfono, dirección y licencia de conducción.</li>
        <li>Carnet del conductor: foto, grupo sanguíneo y RH, EPS, ARL y contacto de emergencia (nombre y teléfono). El grupo sanguíneo y los demás datos de salud son sensibles: el conductor decide si los entrega y autoriza su uso al enviarlos.</li>
        <li>Entregas: fotos, observaciones, valor recibido, ubicación y datos del cliente que recibe la carga.</li>
        <li>Documentos y firma: planilla de seguridad social en PDF, inspección preoperacional y firma del conductor, con la fecha y la dirección IP desde la que se firmó.</li>
        <li>Seguridad y salud en el trabajo: reportes de incidentes o condiciones inseguras, que pueden indicar si hubo lesionados.</li>
        <li>Pagos: anticipos, liquidaciones y pagos de los viajes, que el conductor consulta en la aplicación.</li>
        <li>Celular: modelo, versión de Android, versión de la aplicación e identificadores de la instalación, para mantener la sesión y enviar notificaciones.</li>
      </ul>
      <p>Estos datos los recibe la empresa de transporte a la que está vinculada la persona. No se venden ni se usan para publicidad.
        Las notificaciones se entregan con Firebase Cloud Messaging y los mapas se muestran con Google Maps, servicios de Google que tratan datos técnicos del celular según sus propias condiciones.
        La comunicación entre la aplicación y el servidor viaja cifrada.</p>
      <p>Para corregir los datos, o pedir que se eliminen la cuenta y los datos de la aplicación, la persona lo solicita a su empresa de transporte,
        o al contacto del desarrollador publicado en la ficha de Sur Track en Google Play. Se conserva solo lo que la ley obligue a guardar.</p>

      <h2>4. Derechos de los titulares</h2>
      <p>De acuerdo con la Ley 1581 de 2012, los titulares pueden conocer, actualizar y rectificar sus datos, solicitar prueba de la autorización,
        ser informados sobre el uso de sus datos, revocar la autorización o pedir su supresión cuando no exista un deber legal o contractual de conservarlos,
        y presentar quejas ante la Superintendencia de Industria y Comercio. Las solicitudes se dirigen al responsable indicado en el punto 1.</p>

      <h2>5. Seguridad de la información</h2>
      <ul>
        <li>Cada empresa solo accede a sus propios datos; los permisos dependen del rol de cada usuario.</li>
        <li>Las contraseñas se guardan cifradas de forma irreversible; la contraseña del RNDC, si la empresa decide guardarla, queda cifrada en el servidor y ninguna persona puede verla.</li>
        <li>En la plataforma web las sesiones se cierran por inactividad; en la aplicación móvil siguen abiertas hasta que la persona cierra la sesión.</li>
        <li>Tras varios intentos fallidos la cuenta se bloquea temporalmente.</li>
        <li>Las acciones quedan en un registro de auditoría protegido contra alteraciones.</li>
      </ul>

      <h2>6. Conservación</h2>
      <p>Los datos se conservan mientras sean necesarios para las finalidades descritas y para cumplir las obligaciones legales de la empresa de transporte
        (contables, tributarias y de reporte al Ministerio de Transporte).</p>

      <p class="nota">Este es un texto base de la plataforma. Cada empresa debe revisarlo y ajustarlo con su asesor legal antes de adoptarlo como su política oficial.</p>
    </article>`,
  styles: [`
    .documento { max-width: 760px; background: var(--gris-0); border: 1px solid var(--gris-2); border-radius: var(--radio-l); padding: 28px 32px; }
    h1 { margin-bottom: 6px; }
    h2 { margin: 26px 0 8px; font-size: 16px; }
    p, li { color: var(--gris-7); line-height: 1.65; }
    ul { padding-left: 20px; margin: 0; display: grid; gap: 4px; }
    .nota { margin-top: 28px; padding: 12px 14px; border-radius: var(--radio); background: var(--gris-1); font-size: 13px; }
    .documento.publica { margin: 32px auto; }
    @media (max-width: 640px) { .documento { padding: 20px; } .documento.publica { margin: 16px; } }
  `],
})
export class Privacidad {
  private api = inject(Api);
  readonly empresa = signal<any>(null);
  contacto(e: any) { const c = [e.correo, e.telefono].filter(Boolean).join(' · '); return c ? ` Contacto: ${c}.` : ''; }
  // En la ruta pública (la que se registra en Meta) no hay sesión: se muestra el texto general
  readonly publica = !!inject(ActivatedRoute).snapshot.data['publica'];
  constructor() { if (!this.publica) this.api.get<any>('/auth/mi-cuenta').then(d => this.empresa.set(d.empresa)).catch(() => {}); }
}
