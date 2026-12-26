import { Paginador } from '../shared/paginador';
import { PaginaLocal } from '../shared/pagina-local';
import { input, Component, computed, inject, signal } from '@angular/core';
import { EnVivo } from '../core/en-vivo.service';
import { FormsModule } from '@angular/forms';
import { Api, mensajeError } from '../core/api.service';
import { Auth } from '../core/auth.service';
import { Avisos } from '../core/avisos.service';
import { P } from '../core/modelos';
import { Modal } from '../shared/modal';
import { Icono } from '../shared/icono';
import { SelectorMunicipio } from '../shared/municipio';
import { FORMATOS, isoDia } from '../shared/formato';
import { VisorAuditoria } from '../shared/auditoria';
import { ReglasEmpresa } from '../shared/reglas-empresa';
import { Autorizaciones } from '../shared/autorizaciones';
import { ConfigCorreo } from '../shared/config-correo';
import { ConfigWhatsapp } from '../shared/config-whatsapp';
import { LogoEmpresa } from '../shared/logo-empresa';
import { DisenoCarnet } from '../shared/diseno-carnet';
import { LogoPrincipal } from '../shared/logo-principal';
import { PdfSeguro } from '../shared/pdf-seguro';
import { SincronizarCumplidos } from '../shared/sincronizar-cumplidos';
import { Confirmar } from '../shared/confirmar';
import { filtrar } from '../shared/filtro';
import { RndcClave } from '../core/rndc-clave.service';

type Pestana = 'rndc' | 'reglas' | 'correo' | 'whatsapp' | 'logo-empresa' | 'logo' | 'carnets' | 'seguros' | 'rastreo' | 'usuarios' | 'autorizaciones' | 'importar' | 'auditoria';

@Component({
  selector: 'app-configuracion',
  imports: [FormsModule, Modal, Icono, SelectorMunicipio, VisorAuditoria, ConfigCorreo, ConfigWhatsapp, LogoEmpresa, LogoPrincipal, DisenoCarnet, PdfSeguro, ReglasEmpresa, Autorizaciones, Confirmar, SincronizarCumplidos, ...FORMATOS, Paginador],
  template: `
    <div class="pagina-cab"><div><h1>Configuración</h1><p class="sutil">{{ auth.usuario()?.empresa?.nombre }}</p></div></div>
    <div class="pestanas">
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'rndc'" (click)="ir('rndc')">Conexión RNDC y valores</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'reglas'" (click)="ir('reglas')">Reglas</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'correo'" (click)="ir('correo')">Correo</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'whatsapp'" (click)="ir('whatsapp')">WhatsApp</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'logo-empresa'" (click)="ir('logo-empresa')">Logo de la empresa</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'carnets'" (click)="ir('carnets')">Personalización de carnets</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'logo'" (click)="ir('logo')">Soporte interno</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'seguros'" (click)="ir('seguros')" title="Encabezado del soporte interno de los viajes marcados como seguro">Seguros</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'rastreo'" (click)="ir('rastreo')">Rastreo GPS</button> }
      @if (auth.tiene(P.USUARIOS_GESTIONAR)) { <button [class.activa]="pestana() === 'usuarios'" (click)="ir('usuarios')">Usuarios</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'autorizaciones'" (click)="ir('autorizaciones')">Autorizaciones</button> }
      @if (auth.tiene(P.CONFIG_GESTIONAR)) { <button [class.activa]="pestana() === 'importar'" (click)="ir('importar')">Importar plantilla Excel</button> }
      @if (auth.tiene(P.AUDITORIA_VER)) { <button [class.activa]="pestana() === 'auditoria'" (click)="ir('auditoria')">Auditoría</button> }
    </div>

    @switch (pestana()) {
      @case ('rndc') {
        @if (cfg(); as c) {
          <form (ngSubmit)="guardarConfig()" (input)="sinGuardar.set(true)" (change)="sinGuardar.set(true)">
            <!-- Barra fija: ambiente vigente y aviso de cambios sin guardar -->
            <div class="barra-guardar" [class.pendiente]="sinGuardar()">
              <span>Ambiente vigente: <strong>{{ nombreAmbiente(ambienteGuardado()) }}</strong>
                @if (sinGuardar()) { · <strong>Hay cambios sin guardar</strong> }</span>
              <button class="primario" type="submit" [disabled]="guardando() || !sinGuardar()">{{ guardando() ? 'Guardando…' : 'Guardar configuración' }}</button>
            </div>
            <div class="tarjeta">
              <h2>Conexión</h2>
              <div class="formulario">
                <div class="campo"><label for="amb">Ambiente</label>
                  <select id="amb" name="amb" [(ngModel)]="c.ambiente">
                    <option value="SIMULADO">Simulador local (sin validez legal)</option>
                    <option value="PRUEBAS" [disabled]="!c.ambientesHabilitados?.PRUEBAS">Pruebas del Ministerio{{ c.ambientesHabilitados?.PRUEBAS ? '' : ' (deshabilitado en el servidor)' }}</option>
                    <option value="PRODUCCION" [disabled]="!c.ambientesHabilitados?.PRODUCCION">Producción{{ c.ambientesHabilitados?.PRODUCCION ? '' : ' (deshabilitado en el servidor)' }}</option>
                  </select></div>
                @if (c.ambiente === 'PRODUCCION' && ambienteGuardado() !== 'PRODUCCION') {
                  <div class="ancho mensaje alerta">
                    <strong>Va a activar el RNDC de PRODUCCIÓN:</strong> los documentos que se envíen serán reales ante el Ministerio de Transporte.
                    Próxima remesa <strong>{{ c.consecutivoRemesa }}</strong> · próximo manifiesto <strong>{{ c.consecutivoManifiesto }}</strong>.
                    <label class="casilla" style="margin-top:6px"><input type="checkbox" name="confProd" [(ngModel)]="confirmoProduccion" />Confirmo que esos números siguen al último expedido en el RNDC (incluido el Excel)</label>
                  </div>
                }
                <div class="campo"><label for="usu">Usuario web service RNDC</label><input id="usu" name="usu" [(ngModel)]="c.usuario" autocomplete="off" />
                  <small>Lo asigna el Ministerio de Transporte.</small></div>
                <div class="campo ancho clave-guardada">
                  <span class="etiqueta">Contraseña del RNDC</span>
                  @if (claveRndc.estado(); as e) {
                    <div class="estado-clave" [class.ok]="e.guardada" [class.error]="e.invalida">
                      <app-icono [nombre]="e.guardada ? 'candado' : 'alerta'" [tam]="18" />
                      <div class="crece">
                        @if (e.guardada) {
                          <strong>Guardada y cifrada en el servidor</strong>
                          <small>Usuario {{ e.usuarioRndc }} · guardada por {{ e.guardadaPor }} el {{ e.guardadaEn | fechaHora }}{{ e.usos ? ' · usada ' + e.usos + ' vez(es)' : '' }}.
                            Los envíos al RNDC ya no la piden. Nadie puede verla: solo el servidor la usa al enviar.</small>
                        } @else if (e.invalida) {
                          <strong>El RNDC rechazó la contraseña guardada</strong>
                          <small>Se dejó de usar el {{ e.invalidaEn | fechaHora }} para no bloquear el usuario. Guarde la nueva contraseña.</small>
                        } @else if (!e.disponible) {
                          <strong>No se puede guardar todavía</strong><small>El servidor no tiene configurada la llave de cifrado de la contraseña del RNDC.</small>
                        } @else {
                          <strong>No está guardada</strong><small>Se pide al enviar al RNDC. Guárdela para no escribirla cada vez.</small>
                        }
                      </div>
                      @if (e.disponible) {
                        <button type="button" class="pequeno" [class.primario]="!e.guardada" (click)="abrirGuardarClave()">{{ e.guardada ? 'Cambiar' : 'Guardar contraseña' }}</button>
                      }
                      @if (e.guardada || e.invalida) {
                        <button type="button" class="pequeno peligro" confirmar="Clic otra vez para quitarla" (confirmado)="quitarClaveRndc()">Quitar</button>
                      }
                    </div>
                  }
                </div>
                <div class="campo"><label for="sr">Próximo consecutivo de remesa</label>
                  <input id="sr" name="sr" maxlength="15" [ngModel]="c.consecutivoRemesa" (ngModelChange)="c.consecutivoRemesa = limpiarConsecutivo($event)"
                    placeholder="R1" style="text-transform:uppercase" autocomplete="off" />
                  <small>Solo letras y números; debe terminar en número.</small></div>
                <div class="campo"><label for="sm">Próximo consecutivo de manifiesto</label>
                  <input id="sm" name="sm" maxlength="15" [ngModel]="c.consecutivoManifiesto" (ngModelChange)="c.consecutivoManifiesto = limpiarConsecutivo($event)"
                    placeholder="M1" style="text-transform:uppercase" autocomplete="off" />
                  <small>Solo letras y números; debe terminar en número.</small></div>
                @if (consecutivoCambiado(c)) {
                  <div class="campo ancho"><label for="mcon">Motivo del cambio de consecutivo <span class="obligatorio">*</span></label>
                    <input id="mcon" name="mcon" maxlength="300" [(ngModel)]="motivoConsecutivo" placeholder="Por qué cambia la numeración" autocomplete="off" />
                    <small>Queda en la auditoría con su usuario. Saltar números debe estar justificado.</small></div>
                }
                <div class="campo"><label for="mr">Marca de reemplazo de remesa</label>
                  <input id="mr" name="mr" maxlength="3" [(ngModel)]="c.marcaReemplazoRemesa" placeholder="A" style="text-transform:uppercase" autocomplete="off" />
                  <small>Al expedir de nuevo una remesa anulada: R100 → R100{{ c.marcaReemplazoRemesa || 'A' }}.</small></div>
                <div class="campo"><label for="mm">Marca de reemplazo de manifiesto</label>
                  <input id="mm" name="mm" maxlength="3" [(ngModel)]="c.marcaReemplazoManifiesto" placeholder="." style="text-transform:uppercase" autocomplete="off" />
                  <small>Al expedir de nuevo un manifiesto anulado: M100 → M100{{ c.marcaReemplazoManifiesto || '.' }}. Se usa siempre, aunque un intento anterior haya sido rechazado.</small></div>
                <div class="ancho mensaje info">Cada remesa y manifiesto nuevo toma el <strong>siguiente de este consecutivo</strong>, y el RNDC solo confirma que esté libre.
                  Los números mayores que existan en el RNDC no adelantan la numeración. Si el siguiente ya está usado, el envío se detiene y queda en la auditoría:
                  para seguir, escriba aquí el número y el motivo. Esa es la autorización del salto.</div>
                <div class="ancho verificar-consec">
                  <button type="button" (click)="verificarConsecutivos()" [disabled]="verificandoConsec()" title="Consulta en el RNDC las remesas y manifiestos radicados en los últimos 20 días">
                    <app-icono nombre="enviar" [tam]="15" />{{ verificandoConsec() ? 'Consultando el RNDC…' : 'Verificar consecutivos con el RNDC' }}</button>
                  @if (consec(); as k) {
                    <div class="tabla-caja" style="box-shadow:none;margin-top:10px"><table>
                      <thead><tr><th>Documento</th><th>Último radicado en el RNDC (oficial)</th><th>Siguiente en la plataforma</th><th></th></tr></thead>
                      <tbody>@for (d of [['remesa', 'Remesa'], ['manifiesto', 'Manifiesto']]; track d[0]) {
                        @let x = k[d[0]];
                        <tr><td>{{ d[1] }}</td><td><strong>{{ x.ultimoRndc || 'No encontrado' }}</strong>
                          @if (x.mensaje) { <div class="sutil" style="color:var(--rojo-texto)">El RNDC respondió: {{ x.mensaje }}</div> }</td><td>{{ x.siguientePlataforma }}</td>
                          <td>@if (x.adelante) {
                                <span class="chip alerta sin-punto" title="La numeración no salta: sigue en orden y se detiene si llega a un número ya usado">Hay números más adelante</span>
                              } @else if (x.ultimoRndc) { <span class="chip ok sin-punto">Correcto</span> }</td></tr>
                      }</tbody></table></div>
                    <small class="sutil">Consultado en el RNDC: documentos radicados del {{ k.desde }} al {{ k.hasta }} y verificación número por número del siguiente
                      ({{ k.remesa.consultasPorNumero + k.manifiesto.consultasPorNumero }} consultas).</small>
                  }
                </div>
              </div>
            </div>
            <div class="tarjeta">
              <h2>Viaje y pagos</h2>
              <div class="formulario">
                <app-municipio etiqueta="Municipio de origen habitual" [(codigo)]="c.codOrigen" />
                <app-municipio etiqueta="Municipio de pago del saldo" [(codigo)]="c.codMunicipioPagoSaldo" />
                <div class="campo"><label for="ps">Fecha de pago del saldo</label><select id="ps" name="ps" [(ngModel)]="c.pagoSaldo"><option value="fin_de_mes">Último día del mes</option><option value="dias">Días después del viaje</option></select></div>
                @if (c.pagoSaldo === 'dias') { <div class="campo"><label for="dps">Días</label><input id="dps" type="number" name="dps" [(ngModel)]="c.diasPagoSaldo" /></div> }
                <div class="campo"><label for="rf">Retención en la fuente (%)</label><input id="rf" type="number" step="0.1" name="rf" [(ngModel)]="c.retefuentePct" /></div>
                <div class="campo"><label for="ri">Retención ICA (por mil)</label><input id="ri" type="number" step="0.1" name="ri" [(ngModel)]="c.reteIca" /></div>
                <div class="campo"><label for="rc">Cargue pagado por</label><select id="rc" name="rc" [(ngModel)]="c.responsablePagoCargue">@for (r of responsables; track r[0]) { <option [value]="r[0]">{{ r[1] }}</option> }</select></div>
                <div class="campo"><label for="rd">Descargue pagado por</label><select id="rd" name="rd" [(ngModel)]="c.responsablePagoDescargue">@for (r of responsables; track r[0]) { <option [value]="r[0]">{{ r[1] }}</option> }</select></div>
                <div class="campo"><label for="op">Tipo de manifiesto por defecto</label><select id="op" name="op" [(ngModel)]="c.operacion"><option value="G">General</option><option value="W">Viaje vacío</option><option value="D">Varios viajes en el día</option><option value="I">Viaje de ida y regreso</option><option value="M">Viaje multiparada</option><option value="U">Viaje municipal o urbano</option></select></div>
                <div class="campo"><label for="nm">NIT empresa de monitoreo de flota</label><input id="nm" name="nm" [(ngModel)]="c.nitMonitoreoFlota" /></div>
                <label class="casilla"><input type="checkbox" name="ae" [(ngModel)]="c.aceptacionElectronica" />Aceptación electrónica del titular y conductor</label>
                <label class="casilla"><input type="checkbox" name="fo" [(ngModel)]="c.aplicarFopat" />Aplicar retención FOPAT (0,1 % si el PBV supera 10.500 kg)</label>
              </div>
            </div>
            <div class="tarjeta">
              <h2>Mercancía, póliza y tiempos de la remesa</h2>
              <div class="formulario">
                <div class="campo ancho"><label for="rs">Razón social registrada en el RNDC</label><input id="rs" name="rs" maxlength="120" [(ngModel)]="c.razonSocial" placeholder="Ej. COOPERATIVA DE TRANSPORTES ESPANA" />
                  <small>Tal como aparece en los manifiestos que imprime el RNDC; va en el encabezado del PDF.</small></div>
                <div class="campo"><label for="mc">Código de producto (RNDC)</label><input id="mc" name="mc" maxlength="6" [(ngModel)]="c.mercancia.codigo" /></div>
                <div class="campo"><label for="md">Descripción corta</label><input id="md" name="md" maxlength="60" [(ngModel)]="c.mercancia.descripcion" /></div>
                <div class="campo"><label for="nc">Naturaleza de la carga</label><select id="nc" name="nc" [(ngModel)]="c.naturalezaCarga">@for (n of naturaleza(); track n[0]) { <option [value]="n[0]">{{ n[1] }}</option> }</select></div>
                <div class="campo"><label for="te">Código tipo de empaque</label><input id="te" name="te" maxlength="2" [(ngModel)]="c.tipoEmpaque" /></div>
                <div class="campo"><label for="un">Unidad de medida</label><select id="un" name="un" [(ngModel)]="c.unidadMedida"><option value="1">Kilogramos</option><option value="2">Galones</option></select></div>
                <div class="campo"><label for="pn">N° póliza de la mercancía</label><input id="pn" name="pn" [(ngModel)]="c.poliza.numero" /></div>
                <div class="campo"><label for="pv">Vence</label><input id="pv" type="date" name="pv" [(ngModel)]="c.poliza.vence" /></div>
                <div class="campo"><label for="pa">NIT aseguradora</label><input id="pa" name="pa" [(ngModel)]="c.poliza.aseguradoraNit" /></div>
                <div class="campo"><label for="pd">Dueño de la póliza</label><select id="pd" name="pd" [(ngModel)]="c.poliza.dueno"><option value="E">Empresa de transporte</option><option value="G">Generador de carga</option><option value="N">Sin póliza</option></select></div>
                <div class="campo"><label for="hc">Hora cita de cargue</label><input id="hc" type="time" name="hc" [(ngModel)]="c.horaCitaCargue" /></div>
                <div class="campo"><label for="hd">Hora cita de descargue</label><input id="hd" type="time" name="hd" [(ngModel)]="c.horaCitaDescargue" /></div>
                <div class="campo"><label for="pc">Horas pactadas de cargue</label><input id="pc" type="number" min="0" name="pc" [(ngModel)]="c.horasPactoCargue" /></div>
                <div class="campo"><label for="pdd">Horas pactadas de descargue</label><input id="pdd" type="number" min="0" name="pdd" [(ngModel)]="c.horasPactoDescargue" /></div>
              </div>
            </div>
            <div class="tarjeta">
              <details><summary><strong>Variables adicionales del RNDC (avanzado)</strong></summary>
                <p class="sutil">Para variables que el RNDC exija a su empresa y no estén en el formulario. Reemplazan el valor calculado si tienen el mismo nombre.
                  Marcadores: {{ '{' }}NIT{{ '}' }}, {{ '{' }}PLACA{{ '}' }}, {{ '{' }}FECHA{{ '}' }}, {{ '{' }}CED{{ '}' }}, {{ '{' }}NIT_CLIENTE{{ '}' }}, {{ '{' }}FLETE{{ '}' }}…</p>
                @for (x of c.extras; track $index) {
                  <div class="acciones" style="margin-bottom:6px;flex-wrap:nowrap">
                    <select [name]="'ep' + $index" [(ngModel)]="x.proceso" style="max-width:170px" aria-label="Proceso"><option [ngValue]="3">Remesa (3)</option><option [ngValue]="4">Manifiesto (4)</option><option [ngValue]="5">Cumplido remesa (5)</option><option [ngValue]="6">Cumplido manifiesto (6)</option><option [ngValue]="11">Tercero (11)</option><option [ngValue]="12">Vehículo (12)</option></select>
                    <input [name]="'ev' + $index" [(ngModel)]="x.variable" placeholder="VARIABLE" aria-label="Variable" />
                    <input [name]="'ex' + $index" [(ngModel)]="x.valor" placeholder="Valor" aria-label="Valor" />
                    <button type="button" class="texto" (click)="c.extras.splice($index, 1)" aria-label="Quitar"><app-icono nombre="x" /></button>
                  </div>
                }
                <button type="button" class="pequeno" (click)="c.extras.push({ proceso: 4, variable: '', valor: '' })"><app-icono nombre="mas" [tam]="15" />Agregar variable</button>
              </details>
            </div>
            <div style="margin-top:16px"><button class="primario" type="submit" [disabled]="guardando() || !sinGuardar()">Guardar configuración</button></div>
          </form>
          <app-sincronizar-cumplidos />
        }
      }
      @case ('correo') { <app-config-correo /> }
      @case ('whatsapp') { <app-config-whatsapp /> }
      @case ('reglas') { <app-reglas-empresa /> }
      @case ('autorizaciones') { <app-autorizaciones /> }
      @case ('usuarios') {
        <div class="acciones" style="margin-bottom:12px"><div class="filtro-rapido"><input type="search" placeholder="Buscar nombre, correo o rol" aria-label="Buscar nombre, correo o rol" [value]="qUsu()" (input)="qUsu.set($any($event.target).value)" /></div>
          <select aria-label="Filtrar por rol" [value]="rolUsu()" (change)="rolUsu.set($any($event.target).value)"><option value="">Todos los roles</option>
            @for (r of roles(); track r.clave) { <option [value]="r.clave">{{ r.nombre }}</option> }</select>
          <button class="primario" (click)="nuevoUsuario()" style="margin-left:auto"><app-icono nombre="mas" />Nuevo usuario</button></div>
        <div class="tabla-caja"><table>
          <thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Último acceso</th><th>Estado</th><th></th></tr></thead>
          <tbody>@for (u of pagUsuarios.items(); track u._id) {
            <tr><td>{{ u.nombre }}</td><td>{{ u.email }}</td><td>{{ rolNombre(u.rol) }}</td><td>{{ u.ultimoAcceso | fechaHora }}</td>
              <td><span class="chip" [class.ok]="u.activo">{{ u.activo ? 'Activo' : 'Inactivo' }}</span></td>
              <td><button class="pequeno" (click)="editarUsuario(u)">Editar</button></td></tr>
          }</tbody></table>
          <app-paginador [total]="pagUsuarios.total()" [pagina]="pagUsuarios.pagina()" [porPagina]="pagUsuarios.porPagina()" unidad="usuarios" (cambio)="pagUsuarios.ir($event)" /></div>
        <div class="tarjeta" style="margin-top:16px"><h3>¿Qué puede hacer cada rol?</h3><ul class="sutil" style="margin:0;padding-left:18px">
          <li><strong>Administrador:</strong> todo lo de la empresa, usuarios y configuración. Hay uno solo por empresa.</li>
          <li><strong>Reportero de viajes:</strong> registra viajes y consulta conductores, vehículos y clientes.</li>
          <li><strong>Responsable de manifiestos:</strong> expide, cumple y anula en el RNDC; mantiene conductores y vehículos.</li>
          <li><strong>Contabilidad:</strong> tarifas, liquidación de fletes, reportes y consultas al RNDC.</li>
          <li><strong>Consulta:</strong> solo lectura de viajes, maestros, liquidaciones y reportes.</li></ul></div>
      }
      @case ('importar') {
        <div class="tarjeta" style="max-width:820px">
          <h2>Importar la plantilla de viajes (Excel)</h2>
          <p class="sutil">Carga en <strong>{{ auth.usuario()?.empresa?.nombre }}</strong> la información de la plantilla
            <em>PLANTILLA_DE_VIAJES_FORMULARIO.xlsm</em>: clientes y correos, destinos y tarifas, conductores, titulares, vehículos,
            sedes de destinatarios del RNDC, la bitácora de viajes (con sus remesas y manifiestos expedidos) y la configuración RNDC.</p>
          <ul class="sutil">
            <li>Todo queda solo en esta empresa. No se borra ni se sobrescribe nada; puede importarse varias veces.</li>
            <li>La configuración RNDC solo se toma si la empresa aún no la tiene, y el ambiente sigue en <strong>simulador</strong>.</li>
            <li>Los viajes sin manifiesto registrado en la plantilla quedan como <strong>históricos</strong> y no aparecen en «Manifiestos RNDC».</li>
            <li>Las macros del archivo no se ejecutan.</li>
          </ul>
          <div class="acciones" style="margin-top:12px">
            <input type="file" accept=".xlsx,.xlsm" (change)="elegirPlantilla($event)" aria-label="Plantilla de Excel" />
            <button class="primario" confirmar="Clic otra vez para importar" (confirmado)="importarPlantilla()" [disabled]="!archivoPlantilla() || importando()">{{ importando() ? 'Importando…' : 'Importar' }}</button>
          </div>
          @if (resultadoPlantilla(); as r) {
            <div class="mensaje ok" style="margin-top:14px">
              Clientes: {{ r.clientes?.nuevos }} nuevos · Destinos y tarifas: {{ r.tarifas?.nuevas }} · Terceros: {{ r.terceros?.nuevos }} ·
              Vehículos: {{ r.vehiculos?.nuevos }} · Viajes: {{ r.viajes?.nuevos }} ({{ r.viajes?.conManifiestoRndc }} con manifiesto RNDC, {{ r.viajes?.historicos }} históricos)<br />
              Configuración RNDC: {{ r.configuracion }}
            </div>
            @if (r.avisos?.length) { <div class="mensaje alerta" style="margin-top:8px"><strong>Para revisar:</strong><ul>@for (a of r.avisos; track a) { <li>{{ a }}</li> }</ul></div> }
          }
        </div>
      }
      @case ('auditoria') {
        <app-auditoria />
      }
      @case ('logo-empresa') { <app-logo-principal /> }
      @case ('carnets') { <app-diseno-carnet /> }
      @case ('logo') { <app-logo-empresa /> }
      @case ('seguros') { <app-pdf-seguro /> }
      @case ('rastreo') {
        <div class="tarjeta">
          <h2>Rastreo GPS con Sur Track</h2>
          @if (rastreoConf(); as rc) {
            @if (!rc.configuradoServidor) { <div class="mensaje alerta" style="margin-bottom:14px">El servidor aún no tiene la conexión con Sur Track configurada.</div> }
            <label class="casilla"><input type="checkbox" [(ngModel)]="rc.surTrack" />Rastrear viajes con la app Sur Track</label>
            <div class="formulario" style="margin-top:16px">
              <div class="campo"><label for="ra-vel">Velocidad máxima (km/h)</label><input id="ra-vel" type="number" min="20" max="150" [(ngModel)]="rc.velocidadMaxima" />
                <small>Por encima se marca alerta de exceso de velocidad.</small></div>
              <div class="campo"><label for="ra-sen">Minutos sin señal</label><input id="ra-sen" type="number" min="2" max="240" [(ngModel)]="rc.minutosSinSenal" />
                <small>Sin posición nueva por más tiempo, el viaje pasa a «Sin señal».</small></div>
            </div>
            <div class="acciones" style="margin-top:18px; justify-content:flex-end"><button class="primario" (click)="guardarRastreo()">Guardar</button></div>
          } @else { <span class="esqueleto"></span> }
        </div>
      }
    }

    <app-modal [titulo]="usuarioForm()._id ? 'Editar usuario' : 'Nuevo usuario'" [abierto]="abiertoUsuario()" (cerrar)="abiertoUsuario.set(false)">
      @let u = usuarioForm();
      <form id="form-usuario" class="formulario" style="grid-template-columns:1fr" (ngSubmit)="guardarUsuario()">
        <div class="campo"><label for="un2">Nombre</label><input id="un2" name="nombre" [(ngModel)]="u.nombre" required /></div>
        <div class="campo"><label for="ue">Correo</label><input id="ue" type="email" name="email" [(ngModel)]="u.email" [disabled]="!!u._id" required /></div>
        <div class="campo"><label for="ur">Rol</label>
          @if (u.rol === 'admin') { <select id="ur" name="rol" disabled><option>Administrador</option></select>
            <small>La empresa tiene un único Administrador; lo gestiona el SuperAdmin.</small>
          } @else { <select id="ur" name="rol" [(ngModel)]="u.rol">@for (r of roles(); track r.clave) { @if (r.asignable) { <option [value]="r.clave">{{ r.nombre }}</option> } }</select> }</div>
        <div class="campo"><label for="up">{{ u._id ? 'Nueva contraseña (opcional)' : 'Contraseña inicial' }}</label><input id="up" type="password" name="password" [(ngModel)]="u.password" autocomplete="new-password" [required]="!u._id" />
          <small>Mínimo 8 caracteres con letras y números. El usuario deberá cambiarla al ingresar.</small></div>
        @if (u._id) { <label class="casilla"><input type="checkbox" name="activo" [(ngModel)]="u.activo" />Activo</label> }
      </form>
      <ng-container pie><button type="button" (click)="abiertoUsuario.set(false)">Cancelar</button>
        <button class="primario" type="submit" form="form-usuario">Guardar</button></ng-container>
    </app-modal>

    <!-- Guardar la contraseña del RNDC: exige la contraseña del administrador y se comprueba en el RNDC -->
    <app-modal titulo="Guardar la contraseña del RNDC" [abierto]="!!guardarClave()" (cerrar)="guardarClave.set(null)">
      @if (guardarClave(); as g) {
        <form id="form-guardar-clave-rndc" class="formulario" style="grid-template-columns:1fr" (ngSubmit)="guardarClaveRndc()" autocomplete="off">
          <div class="mensaje info">Se guarda <strong>cifrada</strong> (AES-256-GCM con una llave exclusiva que no está en la base de datos) y nunca se vuelve a mostrar.
            Antes de guardarla se comprueba en el RNDC. Si el RNDC la rechaza, se deja de usar y se vuelve a pedir.</div>
          @if (errorClave(); as err) { <div class="mensaje error" role="alert">{{ err }}</div> }
          <!-- Usuario de la plataforma (oculto): así el navegador sabe a qué cuenta pertenece la contraseña de la plataforma -->
          <input type="email" name="usuario-plataforma" autocomplete="username" [value]="auth.usuario()?.email || ''" hidden readonly />
          <div class="campo"><label for="gc-rndc">1. Contraseña del usuario <strong>{{ cfg()?.usuario || '' }}</strong> en el RNDC (Ministerio de Transporte)</label>
            <div class="con-ojo">
              <!-- No es una contraseña de esta plataforma: el navegador no debe autocompletarla -->
              <input id="gc-rndc" name="rndc-ws" [type]="verRndc() ? 'text' : 'password'" autocomplete="off" data-lpignore="true" data-1p-ignore spellcheck="false"
                required maxlength="100" [(ngModel)]="g.clave" (ngModelChange)="errorClave.set('')" />
              <button type="button" class="ojo" (click)="verRndc.set(!verRndc())" [attr.aria-label]="verRndc() ? 'Ocultar' : 'Mostrar lo escrito'"><app-icono nombre="ojo" [tam]="17" /></button>
            </div></div>
          <div class="campo"><label for="gc-mia">2. Su contraseña de la plataforma (la misma con la que ingresó, {{ auth.usuario()?.email }})</label>
            <div class="con-ojo">
              <input id="gc-mia" name="mia" [type]="verMia() ? 'text' : 'password'" autocomplete="current-password" required maxlength="100" [(ngModel)]="g.miClave" (ngModelChange)="errorClave.set('')" />
              <button type="button" class="ojo" (click)="verMia.set(!verMia())" [attr.aria-label]="verMia() ? 'Ocultar' : 'Mostrar lo escrito'"><app-icono nombre="ojo" [tam]="17" /></button>
            </div>
            <small>Si el navegador la llenó solo, revise con el ojo que sea la correcta.</small></div>
          @if (auth.usuario()?.dobleFactor) {
            <div class="campo"><label for="gc-cod">Código de doble factor</label>
              <input id="gc-cod" name="cod" inputmode="numeric" maxlength="6" autocomplete="one-time-code" [(ngModel)]="g.codigo" /></div>
          }
        </form>
      }
      <ng-container pie><button type="button" (click)="guardarClave.set(null)">Cancelar</button>
        <button class="primario" type="submit" form="form-guardar-clave-rndc" [disabled]="trabajandoClave() || !guardarClave()?.clave || !guardarClave()?.miClave">
          {{ trabajandoClave() ? 'Comprobando en el RNDC…' : 'Comprobar y guardar' }}</button></ng-container>
    </app-modal>`,
  styles: [`.con-ojo { position: relative; } .con-ojo input { padding-right: 44px; }
    .con-ojo .ojo { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); min-height: 0; width: 34px; height: 34px; padding: 0; border: 0; background: transparent; box-shadow: none; color: var(--gris-5); }
    .clave-guardada .estado-clave { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-radius: var(--radio-l); border: 1px solid var(--gris-2); background: var(--gris-1); }
    .estado-clave .crece { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; } .estado-clave small { color: var(--gris-5); }
    .estado-clave.ok { border-color: var(--verde); background: var(--verde-claro, #e8f7ee); } .estado-clave.ok app-icono { color: var(--verde); }
    .estado-clave.error { border-color: var(--rojo); background: var(--rojo-claro); } .estado-clave.error app-icono { color: var(--rojo); }
    .barra-guardar { position: sticky; top: calc(var(--alto-barra, 0px) + 4px); z-index: 4; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;
      background: var(--gris-0); border: 1px solid var(--gris-2); border-radius: var(--radio); padding: 10px 14px; margin-bottom: 16px; box-shadow: var(--sombra); }
    .barra-guardar.pendiente { background: var(--primario-claro); border-color: var(--primario-borde); }`],
})
export class Configuracion {
  // El asistente puede abrir otra pestaña estando ya en esta página
  ngOnChanges() { if (this.lista && this.tab()) this.ir(this.tab() as Pestana); }
  private lista = false;
  private api = inject(Api);
  readonly auth = inject(Auth);
  private avisos = inject(Avisos);
  private clave = inject(RndcClave);
  readonly claveRndc = this.clave;
  // Guardar la contraseña del RNDC (cifrada en el servidor)
  readonly guardarClave = signal<{ clave: string; miClave: string; codigo: string } | null>(null);
  readonly trabajandoClave = signal(false);
  readonly errorClave = signal('');
  readonly verRndc = signal(false); readonly verMia = signal(false);
  abrirGuardarClave() { this.errorClave.set(''); this.verRndc.set(false); this.verMia.set(false); this.guardarClave.set({ clave: '', miClave: '', codigo: '' }); }
  async guardarClaveRndc() {
    const g = this.guardarClave(); if (!g) return;
    this.trabajandoClave.set(true);
    try {
      const e = await this.api.post<any>('/rndc/clave-guardada', g);
      this.clave.olvidar(); this.clave.estado.set(e); await this.clave.cargarEstado(true);
      this.guardarClave.set(null); this.avisos.ok('Contraseña del RNDC comprobada y guardada');
    } catch (e) { this.errorClave.set(await mensajeError(e)); } finally { this.trabajandoClave.set(false); }
  }
  async quitarClaveRndc() {
    try { await this.api.delete('/rndc/clave-guardada'); this.clave.olvidar(); await this.clave.cargarEstado(true); this.avisos.ok('Contraseña del RNDC quitada'); }
    catch (e) { this.avisos.error(e); }
  }
  readonly P = P;
  readonly pestana = signal<Pestana>(this.auth.tiene(P.CONFIG_GESTIONAR) ? 'rndc' : 'usuarios');
  readonly cfg = signal<any>(null);
  readonly naturaleza = signal<[string, string][]>([]);
  readonly usuarios = signal<any[]>([]);
  readonly qUsu = signal('');
  readonly rolUsu = signal('');
  readonly usuariosVisibles = computed(() => filtrar(this.usuarios().filter(u => !this.rolUsu() || u.rol === this.rolUsu())
    .map(u => ({ ...u, _rol: this.rolNombre(u.rol) })), this.qUsu()));
  readonly pagUsuarios = new PaginaLocal<any>(() => this.usuariosVisibles(), { reiniciarCon: () => [this.qUsu(), this.rolUsu()].join('|') });
  readonly roles = signal<{ clave: string; nombre: string; asignable?: boolean }[]>([]);
  readonly archivoPlantilla = signal<File | null>(null);
  readonly resultadoPlantilla = signal<any>(null);
  readonly importando = signal(false);
  readonly guardando = signal(false);
  readonly sinGuardar = signal(false);
  readonly ambienteGuardado = signal('');
  readonly abiertoUsuario = signal(false);
  readonly usuarioForm = signal<any>({});
  readonly responsables: [string, string][] = [['E', 'Empresa de transporte'], ['R', 'Remitente'], ['D', 'Destinatario']];

  // Cambios de otros usuarios: la pantalla se actualiza sola
  private enVivo = inject(EnVivo).al(['usuarios', 'rndc', 'correo'], () => this.refrescarConfig(), 600, false);

  // Pestaña inicial desde el enlace (p. ej. Importar datos → ?tab=importar)
  readonly tab = input<Pestana | ''>('');
  ngOnInit() { this.lista = true; this.clave.cargarEstado(true); const t = this.tab(); this.ir(t && ['rndc', 'reglas', 'correo', 'whatsapp', 'logo-empresa', 'logo', 'carnets', 'seguros', 'rastreo', 'usuarios', 'autorizaciones', 'importar', 'auditoria'].includes(t) ? t as Pestana : this.pestana()); }

  constructor() {
    this.api.get<any>('/rndc/catalogos').then(c => this.naturaleza.set(Object.entries(c.naturaleza))).catch(() => {});
  }

  refrescarConfig() { if (this.pestana() === 'usuarios') this.ir('usuarios'); }

  // Rastreo GPS (antes en Monitoreo): activar Sur Track y sus alertas
  readonly rastreoConf = signal<any>(null);
  async guardarRastreo() {
    const rc = this.rastreoConf();
    try {
      await this.api.put('/rastreo/configuracion', { surTrack: !!rc.surTrack, velocidadMaxima: Number(rc.velocidadMaxima), minutosSinSenal: Number(rc.minutosSinSenal) });
      this.avisos.ok('Configuración del rastreo guardada');
    } catch (e) { this.avisos.error(e); }
  }

  async ir(p: Pestana) {
    this.pestana.set(p);
    try {
      if (p === 'rastreo') {
        const e = await this.api.get<any>('/rastreo/estado');
        this.rastreoConf.set({ surTrack: !!e.surTrack, velocidadMaxima: e.velocidadMaxima ?? 80, minutosSinSenal: e.minutosSinSenal ?? 10, configuradoServidor: e.configuradoServidor !== false });
      }
      if (p === 'rndc') {
        const c = await this.api.get<any>('/rndc/config');
        this.ambienteGuardado.set(c.ambiente);
        this.sinGuardar.set(false);
        this.consecutivosGuardados = { remesa: c.consecutivoRemesa, manifiesto: c.consecutivoManifiesto };
        this.motivoConsecutivo = '';
        this.cfg.set({ ...c, mercancia: c.mercancia || {}, poliza: { ...(c.poliza || {}), vence: isoDia(c.poliza?.vence) }, extras: c.extras || [] });
      }
      if (p === 'usuarios') {
        const [u, r] = await Promise.all([this.api.get<any[]>('/usuarios'), this.api.get<any[]>('/usuarios/roles')]);
        this.usuarios.set(u); this.roles.set(r);
      }
    } catch (e) { this.avisos.error(e); }
  }

  confirmoProduccion = false;

  async guardarConfig() {
    const c = this.cfg();
    const campos = ['ambiente', 'usuario', 'razonSocial', 'codOrigen', 'poliza', 'mercancia', 'naturalezaCarga', 'tipoEmpaque',
      'unidadMedida', 'operacion', 'retefuentePct', 'reteIca', 'responsablePagoCargue', 'responsablePagoDescargue', 'horaCitaCargue',
      'horaCitaDescargue', 'horasPactoCargue', 'horasPactoDescargue', 'aceptacionElectronica', 'pagoSaldo', 'diasPagoSaldo',
      'codMunicipioPagoSaldo', 'nitMonitoreoFlota', 'aplicarFopat', 'extras', 'consecutivoRemesa', 'consecutivoManifiesto', 'marcaReemplazoRemesa', 'marcaReemplazoManifiesto'];
    const cuerpo: any = Object.fromEntries(campos.map(k => [k, c[k]]));
    cuerpo.poliza = { ...c.poliza, vence: c.poliza.vence || null };
    cuerpo.extras = (c.extras || []).filter((x: any) => x.variable);
    for (const k of ['consecutivoRemesa', 'consecutivoManifiesto']) {
      if (!/^[A-Z0-9]*[0-9]$/.test(cuerpo[k] || '')) { this.avisos.mostrar('Los consecutivos solo llevan letras y números y deben terminar en número', 'error'); return; }
    }
    if (c.ambiente === 'PRODUCCION' && this.ambienteGuardado() !== 'PRODUCCION' && !this.confirmoProduccion) {
      this.avisos.mostrar('Marque la confirmación de producción que aparece debajo del ambiente', 'error'); return;
    }
    if (this.consecutivoCambiado(c)) {
      if (this.motivoConsecutivo.trim().length < 10) { this.avisos.mostrar('Escriba el motivo del cambio de consecutivo (mínimo 10 caracteres)', 'error'); return; }
      cuerpo.motivoConsecutivo = this.motivoConsecutivo.trim();
    }
    this.guardando.set(true);
    try {
      const r = await this.api.put<any>('/rndc/config', cuerpo);
      this.avisos.ok(`Configuración guardada. Ambiente: ${this.nombreAmbiente(c.ambiente)}`);
      if (Object.values(r.verificacion || {}).includes('libre')) this.avisos.ok('El número está libre en el RNDC: la numeración sigue desde ahí');
      if (Object.values(r.verificacion || {}).includes('sin_verificar')) this.avisos.mostrar('No se pudo verificar el número en el RNDC ahora. Se confirmará antes de usarlo al expedir.', 'info', 9000);
      await this.auth.refrescar();
      this.ir('rndc');
    } catch (e) { this.avisos.error(e); } finally { this.guardando.set(false); }
  }

  // Mayúsculas y solo letras o números (sin espacios, guiones ni símbolos)
  readonly consec = signal<any>(null);
  readonly verificandoConsec = signal(false);
  async verificarConsecutivos() {
    const c = await this.clave.obtener();
    if (!c) return;
    this.verificandoConsec.set(true);
    try {
      const k = await this.api.post<any>('/rndc/consecutivos/verificar', { clave: c });
      this.consec.set(k);
      if (k.remesa.adelante || k.manifiesto.adelante) this.avisos.mostrar('En el RNDC hay números más adelante del consecutivo. La numeración no salta: sigue en orden y pedirá autorización si llega a uno de ellos.', 'info', 9000);
      else this.avisos.ok('Los consecutivos siguen al último número radicado en el RNDC');
    } catch (e: any) {
      if (/contrase|clave|password|autentic|usuario (no |inv|o |y )/i.test(e?.error?.error || '')) this.clave.olvidar();
      this.avisos.error(e);
    } finally { this.verificandoConsec.set(false); }
  }
  private consecutivosGuardados = { remesa: '', manifiesto: '' };
  motivoConsecutivo = '';
  consecutivoCambiado(c: any) { return c.consecutivoRemesa !== this.consecutivosGuardados.remesa || c.consecutivoManifiesto !== this.consecutivosGuardados.manifiesto; }

  limpiarConsecutivo(v: string) { return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15); }

  nombreAmbiente(a: string) { return ({ SIMULADO: 'simulador local', PRUEBAS: 'pruebas del Ministerio', PRODUCCION: 'PRODUCCIÓN' } as Record<string, string>)[a] || a; }

  elegirPlantilla(ev: Event) { this.archivoPlantilla.set((ev.target as HTMLInputElement).files?.[0] || null); this.resultadoPlantilla.set(null); }

  async importarPlantilla() {
    const f = this.archivoPlantilla();
    if (!f) return;
    this.importando.set(true);
    try {
      this.resultadoPlantilla.set(await this.api.subir('/importaciones/plantilla-viajes', f));
      this.avisos.ok('Plantilla importada');
    } catch (e) { this.avisos.error(e); } finally { this.importando.set(false); }
  }

  rolNombre(r: string) { return this.roles().find(x => x.clave === r)?.nombre || r; }
  detalle(d: any) { const s = JSON.stringify(d || {}); return s === '{}' ? '' : s.slice(0, 160); }

  nuevoUsuario() { this.usuarioForm.set({ nombre: '', email: '', rol: 'reportero', password: '' }); this.abiertoUsuario.set(true); }
  editarUsuario(u: any) { this.usuarioForm.set({ ...u, password: '' }); this.abiertoUsuario.set(true); }

  async guardarUsuario() {
    const u = this.usuarioForm();
    try {
      if (u._id) {
        const cuerpo: any = { nombre: u.nombre, rol: u.rol, activo: u.activo };
        if (u.password) cuerpo.password = u.password;
        await this.api.put(`/usuarios/${u._id}`, cuerpo);
      } else await this.api.post('/usuarios', { nombre: u.nombre, email: u.email, rol: u.rol, password: u.password });
      this.avisos.ok('Usuario guardado'); this.abiertoUsuario.set(false); this.ir('usuarios');
    } catch (e) { this.avisos.error(e); }
  }
}
