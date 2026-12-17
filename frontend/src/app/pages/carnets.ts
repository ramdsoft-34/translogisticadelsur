import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Api } from '../core/api.service';
import { Auth } from '../core/auth.service';
import { Avisos } from '../core/avisos.service';
import { EnVivo } from '../core/en-vivo.service';
import { P } from '../core/modelos';
import { Confirmar } from '../shared/confirmar';
import { DiaPipe, FechaHoraPipe } from '../shared/formato';
import { Icono } from '../shared/icono';
import { ListaBuscable, OpcionBuscable } from '../shared/lista-buscable';
import { ListaServidor, conPausa } from '../shared/lista-servidor';
import { Modal } from '../shared/modal';
import { Paginador } from '../shared/paginador';
import { DecidirCambioCarnet, PedirDatosCarnet, Solicitud, SolicitudesCarnet } from '../shared/solicitudes-carnet';

interface Fila {
  id: string; nombre: string; cedula: string; placa: string; cliente: string; numero: string; estado: string; app: string; faltan: string[]; conFoto: boolean; version: number;
  vigenciaPropia: Vigencia | null; expedido: string | null; vence: string | null; vencido: boolean; desactualizado: boolean; solicitadoEn: string | null; recibidoEn: string | null; propuesta: boolean; solicitud: string;
}
interface Vigencia { tipo: 'meses' | 'fecha'; meses: number | null; hasta: string | null }
interface Trabajo { id: string; tipo: string; total: number; hechos: number; generados: number; pedidos: number; sinApp: number; errores: { id: string; error: string }[]; fin: string | null }
interface Lista { items: Fila[]; total: number; resumen: Record<string, number>; conApp: boolean; trabajo: Trabajo | null; vigencia: Vigencia & { propias: number } }

const ESTADOS: Record<string, [string, string]> = {
  incompleto: ['Información incompleta', 'alerta'], sin_foto: ['Fotografía pendiente', 'alerta'], por_generar: ['Pendiente de generar', 'info'],
  generado: ['Carnet generado', 'ok'], en_app: ['Disponible en SurTrack', 'ok'], anulado: ['Anulado', 'error'],
};
const APP: Record<string, string> = { activo: 'Con la app', invitado: 'Invitado, sin activar', bloqueado: 'Cuenta bloqueada', inactivo: 'Cuenta inactiva', sin_cuenta: 'No registrado en la app', desconocido: 'Sin información' };
const FILTROS: [string, string][] = [
  ['', 'Todos'], ['sin', 'Sin carnet'], ['con', 'Con carnet'], ['incompleto', 'Información incompleta'], ['sin_foto', 'Fotografía pendiente'], ['por_generar', 'Pendientes de generar'],
  ['en_app', 'Disponibles en SurTrack'], ['generado', 'Generados, sin llegar a la app'], ['permiso', 'Piden cambiar sus datos'], ['solicitado', 'Esperando al conductor'], ['propuesta', 'Cambios por revisar'], ['desactualizado', 'Con datos viejos'], ['sin_cliente', 'Sin empresa asignada'], ['vigencia_propia', 'Con vigencia propia'], ['vencido', 'Vencidos'], ['anulado', 'Anulados'],
];

@Component({
  selector: 'app-carnets',
  imports: [FormsModule, RouterLink, Modal, Icono, ListaBuscable, Paginador, Confirmar, DiaPipe, FechaHoraPipe, SolicitudesCarnet, PedirDatosCarnet, DecidirCambioCarnet],
  template: `
    <div class="pagina-cab">
      <div><h1>Carnets de conductores</h1>
        <p>Genere el carnet de cada conductor, vea a quién le falta información y pídasela por la app. El carnet queda disponible en SurTrack.</p></div>
      @if (auth.tiene(P.CONFIG_GESTIONAR)) {
        <div class="acciones"><button type="button" (click)="abrirVigencia('todos')"><app-icono nombre="reloj" [tam]="16" />Vigencia</button><a class="boton" routerLink="/configuracion" [queryParams]="{ tab: 'carnets' }"><app-icono nombre="ajustes" [tam]="16" />Personalizar diseño</a></div>
      }
    </div>

    <div class="pestanas" role="tablist">
      <button type="button" role="tab" [attr.aria-selected]="vistaPagina() === 'conductores'" [class.activa]="vistaPagina() === 'conductores'" (click)="vistaPagina.set('conductores')">Conductores</button>
      <button type="button" role="tab" [attr.aria-selected]="vistaPagina() === 'solicitudes'" [class.activa]="vistaPagina() === 'solicitudes'" (click)="vistaPagina.set('solicitudes')">Solicitudes@if (porResolver()) { <span class="chip alerta">{{ porResolver() }} por resolver</span> }</button>
    </div>

    @if (vistaPagina() === 'solicitudes') { <app-solicitudes-carnet (abrir)="abrir($event)" (cambio)="contarSolicitudes()" /> } @else {
    <div class="barra">
      <div class="campo crece"><label for="cq">Buscar</label>
        <input id="cq" type="search" placeholder="Nombre, cédula, placa, empresa o número de carnet" [ngModel]="q()" (ngModelChange)="q.set($event); buscar()" autocomplete="off" /></div>
      <div class="campo"><label for="cg">Conductores</label>
        <select id="cg" [ngModel]="grupo()" (ngModelChange)="grupo.set($event); filtrar()">
          <option value="recientes">Con viajes recientes</option><option value="app">Registrados en SurTrack</option><option value="sin_app">No registrados en SurTrack</option><option value="todos">Todos</option>
        </select></div>
      <div class="campo"><label for="ce">Estado</label>
        <select id="ce" [ngModel]="estado()" (ngModelChange)="estado.set($event); filtrar()">
          @for (f of filtros; track f[0]) { <option [value]="f[0]">{{ f[1] }}{{ cuenta(f[0]) }}</option> }
        </select></div>
    </div>

    @if (resumen(); as r) {
      <div class="resumen" role="group" aria-label="Resumen">
        <button type="button" [class.activo]="estado() === 'con'" (click)="marcar('con')"><strong>{{ r['con'] }}</strong>Con carnet</button>
        <button type="button" [class.activo]="estado() === 'sin'" (click)="marcar('sin')"><strong>{{ r['sin'] }}</strong>Sin carnet</button>
        <button type="button" [class.activo]="estado() === 'por_generar'" (click)="marcar('por_generar')"><strong>{{ r['por_generar'] }}</strong>Listos para generar</button>
        <button type="button" [class.activo]="estado() === 'solicitado'" (click)="marcar('solicitado')"><strong>{{ r['solicitado'] }}</strong>Esperando al conductor</button>
        <button type="button" [class.activo]="grupo() === 'sin_app'" (click)="verSinApp()"><strong>{{ r['sin_app'] }}</strong>Sin la app</button>
      </div>
    }
    @if (resumen()?.['propuesta'] && estado() !== 'propuesta') {
      <div class="mensaje alerta aviso">{{ resumen()!['propuesta'] }} {{ resumen()!['propuesta'] === 1 ? 'conductor envió' : 'conductores enviaron' }} datos distintos a los que hay.
        <button type="button" class="texto" (click)="marcar('propuesta')">Revisarlos</button></div>
    }
    @if (resumen()?.['desactualizado'] && estado() !== 'desactualizado') {
      <div class="mensaje info aviso">{{ resumen()!['desactualizado'] }} {{ resumen()!['desactualizado'] === 1 ? 'carnet tiene' : 'carnets tienen' }} datos que cambiaron después de generarlo.
        <button type="button" class="texto" (click)="marcar('desactualizado')">Verlos para regenerar</button></div>
    }
    @if (!conApp()) { <div class="mensaje alerta aviso">Por ahora no hay conexión con SurTrack. Los carnets se pueden generar igual y llegan a la app cuando vuelva.</div> }

    @if (trabajo(); as t) {
      @if (!t.fin) {
        <div class="mensaje marca aviso" role="status">{{ t.tipo === 'diseno' ? 'Actualizando los carnets con el diseño nuevo' : t.tipo === 'vigencia' ? 'Cambiando la vigencia' : 'Generando carnets' }}: {{ t.hechos }} de {{ t.total }}
          <progress [value]="t.hechos" [max]="t.total"></progress></div>
      } @else if (verFin() === t.id) {
        <div class="mensaje aviso" [class.ok]="!t.errores.length" [class.alerta]="t.errores.length" role="status">
          @if (t.tipo === 'vigencia') { Vigencia cambiada{{ t.total ? (t.generados === 1 ? ' a 1 conductor' : ' a ' + t.generados + ' conductores') : '. Vale para los carnets que genere desde ahora' }}. }
          @else { {{ t.generados }} {{ t.generados === 1 ? 'carnet generado' : 'carnets generados' }}. }
          @if (t.pedidos) { A {{ t.pedidos }} {{ t.pedidos === 1 ? 'conductor se le pidió' : 'conductores se les pidieron' }} los datos por la app. }
          @if (t.sinApp) { {{ t.sinApp }} sin datos completos y sin la app: hay que llenarlos aquí. }
          @if (t.errores.length) { {{ t.errores.length }} no se {{ t.errores.length === 1 ? 'pudo' : 'pudieron' }} {{ t.tipo === 'vigencia' ? 'cambiar' : 'generar' }}: {{ t.errores[0].error }}. }
          <button type="button" class="texto" (click)="verFin.set('')">Cerrar</button></div>
      }
    }

    @if (elegidos().size) {
      <div class="seleccion" role="region" aria-label="Conductores elegidos">
        <span><strong>{{ elegidos().size }}</strong> {{ elegidos().size === 1 ? 'elegido' : 'elegidos' }}</span>
        @if (lista.total() > lista.items().length && elegidos().size < lista.total() && elegidos().size < 500) { <button type="button" class="texto" (click)="elegirTodos()">Elegir {{ lista.total() > 500 ? 'los primeros 500' : 'los ' + lista.total() }}</button> }
        <button type="button" class="texto" (click)="elegidos.set(nada)">Quitar selección</button>
        <span class="empuja"></span>
        <button type="button" (click)="pedir([...elegidos()])" [disabled]="ocupado() || !conApp()"><app-icono nombre="enviar" [tam]="16" />Pedir información</button>
        <button type="button" (click)="abrirEmpresa()" [disabled]="ocupado()"><app-icono nombre="edificio" [tam]="16" />Empresa</button>
        <button type="button" (click)="abrirVigencia('elegidos')" [disabled]="ocupado() || (trabajo() && !trabajo()!.fin)"><app-icono nombre="reloj" [tam]="16" />Vigencia</button>
        <button type="button" (click)="descargarVarios('tarjeta')" [disabled]="ocupado() || elegidos().size > 100" [title]="elegidos().size > 100 ? 'Hasta 100 a la vez' : ''"><app-icono nombre="descargar" [tam]="16" />PDF tarjeta</button>
        <button type="button" (click)="descargarVarios('hoja')" [disabled]="ocupado() || elegidos().size > 100" [title]="elegidos().size > 100 ? 'Hasta 100 a la vez' : 'Varios por hoja carta, para recortar'"><app-icono nombre="imprimir" [tam]="16" />Hoja carta</button>
        <button type="button" class="primario" (click)="generar([...elegidos()])" [disabled]="ocupado() || (trabajo() && !trabajo()!.fin)">Generar carnets</button>
      </div>
    }

    <div class="tabla-caja">
      <table>
        <thead><tr>
          <th class="marca"><input type="checkbox" [checked]="paginaElegida()" (change)="elegirPagina()" aria-label="Elegir todos los de esta página" /></th>
          <th>Conductor</th><th>Empresa</th><th>Estado</th><th>SurTrack</th><th>Le falta</th><th>Vigente hasta</th><th></th>
        </tr></thead>
        <tbody>
          @if (lista.cargando() && !lista.items().length) {
            @for (n of [1, 2, 3, 4, 5, 6]; track n) { <tr><td colspan="8"><span class="esqueleto"></span></td></tr> }
          }
          @for (f of lista.items(); track f.id) {
            <tr class="seleccionable" (click)="abrir(f.id)">
              <td class="marca" (click)="$event.stopPropagation()"><input type="checkbox" [checked]="elegidos().has(f.id)" (change)="elegir(f.id)" [attr.aria-label]="'Elegir a ' + f.nombre" /></td>
              <td><span class="celda-doble"><strong>{{ f.nombre }}</strong><small>C.C. {{ f.cedula }}{{ f.placa ? ' · ' + f.placa : '' }}</small></span></td>
              <td>{{ f.cliente }}@if (!f.cliente) { <span class="sutil">Sin asignar</span> }</td>
              <td><span class="chip {{ tono(f) }}">{{ textoEstado(f) }}</span>
                @if (f.desactualizado && f.estado !== 'anulado') { <small class="nota">Datos viejos</small> }
                @if (f.solicitud === 'pendiente') { <small class="nota">Pide cambiar datos</small> }
                @if (f.solicitud === 'abierta') { <small class="propia">Esperando su respuesta</small> }
                @if (f.propuesta) { <small class="nota">Cambios por revisar</small> }</td>
              <td>{{ app[f.app] || f.app }}</td>
              <td>@if (f.faltan.length) { <span class="falta" [title]="f.faltan.join(', ')">{{ resumenFalta(f.faltan) }}</span> @if (f.solicitadoEn && !f.version) { <small class="nota">Pedido {{ f.solicitadoEn | fechaHora }}</small> } } @else { <span class="sutil">Nada</span> }</td>
              <td>{{ f.vence | dia }}@if (f.vigenciaPropia; as v) { <small class="propia">{{ v.tipo === 'fecha' ? 'Fecha propia' : 'Propia: ' + textoVigencia(v) }}</small> }</td>
              <td class="celda-acciones" (click)="$event.stopPropagation()"><div class="acciones">
                @if (f.version) { <button type="button" class="pequeno" (click)="abrir(f.id)">Ver</button> }
                @else if (!f.faltan.length) { <button type="button" class="pequeno primario" (click)="generar([f.id])" [disabled]="ocupado()">Generar</button> }
                @else { <button type="button" class="pequeno" (click)="abrir(f.id)">Completar</button> }
              </div></td>
            </tr>
          } @empty {
            @if (!lista.cargando()) { <tr><td colspan="8"><div class="vacio"><strong>{{ error() || 'No hay conductores con ese filtro' }}</strong>
              @if (error()) { <button type="button" (click)="lista.recargar()">Reintentar</button> } @else if (grupo() !== 'todos' || estado() || q()) { <button type="button" class="texto" (click)="limpiar()">Ver todos los conductores</button> }</div></td></tr> }
          }
        </tbody>
      </table>
      <app-paginador [total]="lista.total()" [pagina]="lista.pagina()" [porPagina]="lista.porPagina()" [cargando]="lista.cambiando()" unidad="conductores" (cambio)="lista.ir($event)" />
    </div>
    }

    <app-modal [titulo]="d()?.nombre || 'Conductor'" [abierto]="!!abierto()" [ancho]="true" (cerrar)="cerrar()">
      @if (d(); as c) {
        <div class="detalle">
          <section class="lado" aria-label="Carnet">
            @if (c.version) {
              <div class="caras" [class.horizontal]="!c.vertical">
                @if (frente()) { <figure><img [src]="frente()" alt="Frente del carnet" /><figcaption>Frente</figcaption></figure> }
                @if (reverso()) { <figure><img [src]="reverso()" alt="Reverso del carnet" /><figcaption>Reverso</figcaption></figure> }
              </div>
              <p class="sutil">Carnet N.º {{ c.numero }} · Expedido {{ c.expedido | dia }} por {{ c.generadoPor }} · Vigente hasta {{ c.vence | dia }}</p>
              <div class="acciones">
                <button type="button" (click)="bajar('pdf')"><app-icono nombre="descargar" [tam]="16" />PDF</button>
                <button type="button" (click)="bajar('frente')">Imagen del frente</button>
                <button type="button" (click)="bajar('reverso')">Imagen del reverso</button>
              </div>
            } @else {
              <div class="sin-carnet"><strong>Todavía no tiene carnet</strong><span>{{ c.faltan.length ? 'Falta: ' + c.faltan.join(', ') + '.' : 'Ya está todo: puede generarlo.' }}</span></div>
            }
            <div class="vigencia"><span class="sutil">Vigencia {{ c.vigenciaPropia ? 'propia' : 'de la empresa' }}: {{ textoVigencia(c.vigenciaPropia || c.vigenciaGeneral) }}</span><button type="button" class="texto" (click)="abrirVigencia('uno')" [disabled]="ocupado()">Cambiar vigencia</button></div>
            <div class="estado-app"><span class="chip {{ tono(c) }}">{{ textoEstado(c) }}</span><span class="sutil">{{ app[c.app] || c.app }}</span></div>
            @if (c.anulado) { <div class="mensaje error">Anulado por {{ c.anulado.por }} el {{ c.anulado.en | fechaHora }} · Motivo: {{ c.anulado.motivo }}</div> }
            @if (c.desactualizado && !c.anulado) { <div class="mensaje alerta">Hay datos que cambiaron después de generar el carnet. Regenérelo para que los muestre.</div> }
            @for (s of activas(); track s.id) {
              <div class="mensaje" [class.alerta]="s.estado === 'pendiente'" [class.info]="s.estado === 'abierta'">
                <strong>{{ s.estado === 'pendiente' ? 'Pide permiso para cambiar' : 'Esperando al conductor' }}: {{ s.nombres.join(', ') }}{{ s.pregunta ? (s.nombres.length ? ' y ' : '') + '«' + s.pregunta + '»' : '' }}</strong>
                @if (s.motivo) { <div>{{ s.motivo }}</div> }
                <div class="acciones">@if (s.estado === 'pendiente') { <button type="button" class="pequeno primario" (click)="decidiendo.set(s)">Revisar</button> } @else { <button type="button" class="pequeno" confirmar="Clic otra vez para cerrarla" (confirmado)="cerrarSolicitud(s)" [disabled]="ocupado()">Cerrar solicitud</button> }</div></div>
            }
            @if (c.propuestas; as p) {
              <div class="mensaje marca"><strong>El conductor envió datos distintos</strong>
                <ul>@if (p.telefono) { <li>Celular: {{ c.datos.telefono }} → <strong>{{ p.telefono }}</strong></li> }
                  @if (p.licenciaCategoria) { <li>Licencia: {{ c.datos.licenciaCategoria }} → <strong>{{ p.licenciaCategoria }}</strong></li> }
                  @if (p.licenciaVence) { <li>Licencia vence: {{ c.datos.licenciaVence }} → <strong>{{ p.licenciaVence }}</strong></li> }</ul>
                <div class="acciones"><button type="button" class="pequeno primario" (click)="propuesta(true)" [disabled]="ocupado()">Usar los nuevos</button><button type="button" class="pequeno" (click)="propuesta(false)" [disabled]="ocupado()">Dejar los que hay</button></div></div>
            }
            @if (c.historial.length) {
              <details><summary>Historial</summary><ol>@for (h of c.historial; track $index) { <li>{{ h.que }}<small>{{ h.en | fechaHora }} · {{ h.por }}</small></li> }</ol></details>
            }
          </section>

          <form class="datos" (ngSubmit)="guardar()" id="datosCarnet">
            <div class="foto">
              <div class="retrato">@if (foto()) { <img [src]="foto()" alt="Foto del conductor" /> } @else { <app-icono nombre="usuario" [tam]="44" /> }</div>
              <div><h3>Foto</h3>
                <p class="sutil">{{ c.foto ? (c.foto.origen === 'app' ? 'La envió el conductor el ' : 'Subida el ') + fecha(c.foto.fecha) : 'De frente, sin gorra ni gafas oscuras y con fondo claro.' }}</p>
                <label class="boton" [class.inactivo]="ocupado()"><app-icono nombre="subir" [tam]="16" />{{ c.foto ? 'Cambiar foto' : 'Subir foto' }}<input type="file" accept="image/jpeg,image/png,image/webp" (change)="subirFoto($event)" hidden [disabled]="ocupado()" /></label>
                @if (c.foto && c.app === 'activo') { <button type="button" class="texto" (click)="pedirFoto()">Pedirle otra foto</button> }</div>
            </div>
            <h3>Empresa donde trabaja</h3>
            <div class="campo" [class.falta]="falta('cliente')"><label for="f-emp">Cliente</label>
              <app-lista-buscable idCampo="f-emp" [opciones]="opcionesEmpresa()" [valor]="form.cliente" (cambio)="form.cliente = $event" placeholder="Busque por nombre o NIT" /></div>
            @if (c.clienteSugerido && !form.cliente) {
              <p class="sutil sugerida">{{ c.clienteSugerido.viajes }} de sus {{ c.clienteSugerido.total }} viajes recientes son de {{ c.clienteSugerido.nombre }}. <button type="button" class="texto" (click)="form.cliente = c.clienteSugerido.id">Usar {{ c.clienteSugerido.nombre }}</button></p>
            }
            <h3>Datos del carnet</h3>
            @if (c.version && c.app === 'activo') { <p class="sutil">El conductor no puede cambiar estos datos en la app. Para que actualice alguno, use «Pedir información».</p> }
            <p class="sutil">El nombre, la cédula y la placa se cambian en <a [routerLink]="['/conductores']" [queryParams]="{ q: c.cedula }">Conductores y terceros</a>. Un campo vacío no borra lo que ya estaba.</p>
            <div class="formulario">
              <div class="campo" [class.falta]="falta('rh')"><label for="f-rh">Grupo sanguíneo y RH</label><select id="f-rh" name="rh" [(ngModel)]="form.rh"><option value="">Sin dato</option>@for (r of c.rhs; track r) { <option [value]="r">{{ r }}</option> }</select></div>
              <div class="campo"><label for="f-cargo">Cargo</label><input id="f-cargo" name="cargo" maxlength="40" [(ngModel)]="form.cargo" /></div>
              <div class="campo" [class.falta]="falta('licenciaCategoria')"><label for="f-lic">Categoría de la licencia</label><select id="f-lic" name="lic" [(ngModel)]="form.licenciaCategoria"><option value="">Sin dato</option>@for (k of c.categorias; track k) { <option [value]="k">{{ k }}</option> }</select></div>
              <div class="campo" [class.falta]="falta('licenciaVence')"><label for="f-ven">Licencia vence</label><input id="f-ven" name="ven" type="date" [(ngModel)]="form.licenciaVence" /></div>
              <div class="campo" [class.falta]="falta('eps')"><label for="f-eps">EPS</label><input id="f-eps" name="eps" maxlength="60" [(ngModel)]="form.eps" /></div>
              <div class="campo" [class.falta]="falta('arl')"><label for="f-arl">ARL</label><input id="f-arl" name="arl" maxlength="60" [(ngModel)]="form.arl" /></div>
              <div class="campo" [class.falta]="falta('telefono')"><label for="f-tel">Celular del conductor</label><input id="f-tel" name="tel" inputmode="tel" maxlength="15" [(ngModel)]="form.telefono" /></div>
            </div>
            <h3>En caso de emergencia</h3>
            <div class="formulario">
              <div class="campo" [class.falta]="falta('emergencia')"><label for="f-en">Nombre</label><input id="f-en" name="en" maxlength="80" [(ngModel)]="form.emergencia.nombre" /></div>
              <div class="campo"><label for="f-ep">Parentesco</label><input id="f-ep" name="ep" maxlength="40" [(ngModel)]="form.emergencia.parentesco" /></div>
              <div class="campo" [class.falta]="falta('emergencia')"><label for="f-et">Teléfono</label><input id="f-et" name="et" inputmode="tel" maxlength="15" [(ngModel)]="form.emergencia.telefono" /></div>
            </div>
            @if (c.version) {
              <div class="anular">
                @if (c.anulado) { <button type="button" (click)="reactivar()" [disabled]="ocupado()">Reactivar carnet</button> }
                @else if (anulando()) {
                  <div class="campo"><label for="f-mot">Motivo de la anulación</label><input id="f-mot" name="mot" maxlength="300" [(ngModel)]="motivo" placeholder="Ej.: ya no trabaja en la empresa" /></div>
                  <div class="acciones"><button type="button" class="peligro" confirmar="Clic otra vez para anular" (confirmado)="anular()" [disabled]="ocupado() || motivo.trim().length < 5">Anular</button><button type="button" (click)="anulando.set(false)">Cancelar</button></div>
                } @else { <button type="button" class="texto" (click)="anulando.set(true); motivo = ''">Anular este carnet</button> }
              </div>
            }
          </form>
        </div>
      } @else { <p class="sutil">Cargando…</p> }
      <div pie class="acciones">
        @if (d(); as c) {
          <button type="button" (click)="cerrar()">Cerrar</button>
          @if (c.app === 'activo') { <button type="button" (click)="pedir([c.id], c.nombre)" [disabled]="ocupado()"><app-icono nombre="enviar" [tam]="16" />Pedir información</button> }
          <button type="submit" form="datosCarnet" [disabled]="ocupado()">Guardar datos</button>
          @if (!c.anulado) { <button type="button" class="primario" (click)="generarDetalle()" [disabled]="ocupado()">{{ ocupado() ? 'Un momento…' : c.version ? 'Regenerar carnet' : 'Generar carnet' }}</button> }
        }
      </div>
    </app-modal>

    <app-pedir-datos-carnet [conductores]="pidiendo()" [para]="pidiendoA()" [permiteFaltantes]="pidiendoFaltantes()" [inicial]="pidiendoInicial()" (cerrar)="pidiendo.set([])" (hecho)="pedido()" />
    <app-decidir-cambio-carnet [solicitud]="decidiendo()" [nombre]="d()?.nombre || ''" (cerrar)="decidiendo.set(null)" (hecho)="decidiendo.set(null); trasSolicitud()" />

    <app-modal [titulo]="'Empresa de ' + (elegidos().size === 1 ? '1 conductor' : elegidos().size + ' conductores')" [abierto]="eligiendoEmpresa()" (cerrar)="eligiendoEmpresa.set(false)">
      @if (eligiendoEmpresa()) {
        <form id="formEmpresa" class="form-vigencia" (ngSubmit)="asignarEmpresa()">
          <div class="opciones" role="radiogroup" aria-labelledby="te"><h3 id="te">¿Para qué empresa trabajan?</h3>
            <label class="opcion"><input type="radio" name="et" value="una" [(ngModel)]="emp.modo" /><span><strong>La misma para todos</strong><small>Reemplaza la que tengan puesta.</small></span></label>
            @if (emp.modo === 'una') { <div class="detalle-opcion buscar-empresa"><div class="campo"><label for="e-emp">Cliente</label><app-lista-buscable idCampo="e-emp" [opciones]="opcionesEmpresa()" [valor]="emp.cliente" (cambio)="emp.cliente = $event" placeholder="Busque por nombre o NIT" /></div></div> }
            <label class="opcion"><input type="radio" name="et" value="sugerido" [(ngModel)]="emp.modo" /><span><strong>La de sus viajes recientes</strong><small>A cada uno se le pone la empresa de la mayoría de sus viajes de los últimos 90 días. No cambia a quien ya tiene una, y deja sin asignar a quien trabaja para varias.</small></span></label>
          </div>
          <div class="mensaje info">Para que la empresa salga en los carnets ya hechos hay que regenerarlos.</div>
        </form>
      }
      <div pie class="acciones"><button type="button" (click)="eligiendoEmpresa.set(false)">Cancelar</button>
        <button type="submit" form="formEmpresa" class="primario" [disabled]="ocupado() || (emp.modo === 'una' && !emp.cliente)">{{ ocupado() ? 'Un momento…' : 'Asignar' }}</button></div>
    </app-modal>

    <app-modal [titulo]="tituloVigencia()" [abierto]="!!vig()" (cerrar)="vig.set('')">
      @if (vig(); as para) {
        <form id="formVigencia" class="form-vigencia" (ngSubmit)="guardarVigencia()">
          <div class="opciones" role="radiogroup" aria-labelledby="tv"><h3 id="tv">¿Hasta cuándo vale el carnet?</h3>
            <label class="opcion"><input type="radio" name="vt" value="meses" [(ngModel)]="v.tipo" /><span><strong>Un tiempo desde que se expide</strong><small>Cada carnet vence según su propia fecha de expedición.</small></span></label>
            @if (v.tipo === 'meses') {
              <div class="detalle-opcion"><div class="campo"><label for="vm">Meses</label><input id="vm" name="vm" type="number" min="1" max="120" step="1" [(ngModel)]="v.meses" /></div>
                <div class="rapidas">@for (m of [6, 12, 24, 36]; track m) { <button type="button" class="pequeno" [class.activo]="v.meses === m" (click)="v.meses = m">{{ m === 6 ? '6 meses' : m === 12 ? '1 año' : m / 12 + ' años' }}</button> }</div></div>
            }
            <label class="opcion"><input type="radio" name="vt" value="fecha" [(ngModel)]="v.tipo" /><span><strong>Hasta una fecha fija</strong><small>Vale hasta el final de ese día.</small></span></label>
            @if (v.tipo === 'fecha') { <div class="detalle-opcion"><div class="campo"><label for="vh">Último día</label><input id="vh" name="vh" type="date" [min]="hoy" [(ngModel)]="v.hasta" /></div></div> }
            @if (para !== 'todos' && general(); as g) {
              <label class="opcion"><input type="radio" name="vt" value="general" [(ngModel)]="v.tipo" /><span><strong>La de la empresa</strong><small>Hoy es {{ textoVigencia(g) }}. Si esa cambia, también cambia aquí.</small></span></label>
            }
          </div>
          @if (para === 'todos' && propias()) {
            <label class="casilla"><input type="checkbox" name="vr" [(ngModel)]="v.respetar" />No tocar a {{ propias() === 1 ? 'el conductor que tiene' : 'los ' + propias() + ' conductores que tienen' }} una vigencia propia</label>
          }
          <div class="mensaje info">{{ para === 'todos' ? 'Vale para los carnets nuevos y para los que ya están hechos.' : 'Solo cambia para ' + (para === 'uno' ? 'este conductor' : cuantos() === 1 ? 'el conductor elegido' : 'los ' + cuantos() + ' conductores elegidos') + ' y se conserva al regenerar el carnet.' }}
            Los carnets hechos conservan el número y la fecha de expedición, y se actualizan en SurTrack. Si ya los imprimió, hay que imprimirlos de nuevo.</div>
        </form>
      }
      <div pie class="acciones"><button type="button" (click)="vig.set('')">Cancelar</button>
        <button type="submit" form="formVigencia" class="primario" [disabled]="ocupado()">{{ ocupado() ? 'Un momento…' : 'Guardar vigencia' }}</button></div>
    </app-modal>`,
  styles: [`
    .resumen { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); margin: 0 0 14px; border: 1px solid var(--gris-2); border-radius: var(--radio-l); background: var(--gris-0); overflow: hidden; }
    .resumen button { display: flex; flex-direction: column; align-items: flex-start; gap: 0; padding: 12px 16px; border: 0; border-radius: 0; box-shadow: none; background: none; font-size: 13px; font-weight: 500; color: var(--gris-5); text-align: left; min-height: 0; }
    .resumen button + button { border-left: 1px solid var(--gris-2); }
    .resumen strong { font-size: 22px; color: var(--gris-8); font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
    .resumen button:hover { background: var(--gris-1); } .resumen button.activo { background: var(--primario-claro); }
    .aviso { margin-bottom: 12px; } .aviso .texto { min-height: 0; padding: 0 4px; }
    progress { width: 160px; height: 8px; margin-left: 10px; vertical-align: middle; appearance: none; border: 0; border-radius: 4px; overflow: hidden; background: var(--gris-2); }
    progress::-webkit-progress-bar { background: var(--gris-2); } progress::-webkit-progress-value { background: var(--primario-borde); transition: width .3s; } progress::-moz-progress-bar { background: var(--primario-borde); }
    .seleccion { position: sticky; top: 0; z-index: 5; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; margin-bottom: 12px; background: var(--gris-0); border: 1px solid var(--primario-borde); border-radius: var(--radio-l); }
    .empuja { flex: 1; }
    th.marca, td.marca { width: 44px; } tbody tr { cursor: pointer; }
    .nota { display: block; font-size: 12px; color: var(--ambar-texto); margin-top: 3px; } td .nota { white-space: nowrap; }
    .propia { display: block; font-size: 12px; color: var(--gris-5); margin-top: 3px; white-space: nowrap; }
    .vigencia { display: flex; align-items: center; gap: 4px 10px; flex-wrap: wrap; } .vigencia .texto { min-height: 0; padding: 0 4px; }
    .form-vigencia { display: grid; gap: 18px; } .opciones { display: grid; gap: 14px; } .opciones h3 { margin: 0; font-size: 16px; }
    .opcion { display: flex; gap: 12px; align-items: flex-start; cursor: pointer; } .opcion input { margin: 3px 0 0; flex: none; } .opcion small { display: block; color: var(--gris-5); font-weight: 500; margin-top: 2px; }
    .detalle-opcion { display: flex; flex-wrap: wrap; align-items: end; gap: 12px; padding-left: 30px; } .detalle-opcion .campo { width: 190px; } .rapidas { display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 5px; } .rapidas .activo { border-color: var(--primario-borde); background: var(--primario-claro); }
    .sugerida { margin: 8px 0 0 !important; } .sugerida .texto { min-height: 0; padding: 0 2px; } .detalle-opcion.buscar-empresa .campo { width: min(420px, 100%); }
    span.falta { display: inline-block; max-width: 240px; }
    .detalle { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 32px; align-items: start; }
    .lado { display: grid; gap: 12px; justify-items: start; }
    .caras { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; width: 100%; } .caras.horizontal { grid-template-columns: 1fr; }
    figure { margin: 0; } figure img { width: 100%; display: block; border-radius: 12px; border: 1px solid var(--gris-2); } figcaption { font-size: 12px; color: var(--gris-5); margin-top: 4px; }
    .sin-carnet { width: 100%; display: grid; gap: 6px; place-content: center; text-align: center; min-height: 220px; padding: 24px; border: 1px dashed var(--gris-3); border-radius: 14px; color: var(--gris-5); } .sin-carnet strong { color: var(--gris-8); }
    .estado-app { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .lado .mensaje { width: 100%; } .lado .mensaje .acciones { margin-top: 10px; }
    details { width: 100%; font-size: 13px; } summary { cursor: pointer; font-weight: 600; } details ol { margin: 8px 0 0; padding-left: 18px; display: grid; gap: 6px; } details small { display: block; color: var(--gris-5); }
    .datos h3 { margin: 20px 0 6px; font-size: 15px; } .datos .sutil { margin: 0 0 12px; font-size: 13px; }
    .foto { display: flex; gap: 18px; align-items: center; } .foto h3 { margin: 0 0 4px; } .foto .sutil { margin-bottom: 10px; max-width: 40ch; }
    .retrato { width: 108px; height: 144px; flex: none; border-radius: 12px; overflow: hidden; background: var(--gris-15); display: grid; place-items: center; color: var(--gris-4); } .retrato img { width: 100%; height: 100%; object-fit: cover; }
    label.boton { cursor: pointer; } label.boton.inactivo { opacity: .5; pointer-events: none; }
    .anular { margin-top: 24px; padding-top: 14px; border-top: 1px solid var(--gris-2); display: grid; gap: 10px; justify-items: start; } .anular .campo { width: 100%; }
    @media (max-width: 900px) { .detalle { grid-template-columns: 1fr; } }
    @media (max-width: 700px) { .resumen { grid-template-columns: 1fr 1fr; } .resumen button + button { border-left: 0; } .resumen button { border-bottom: 1px solid var(--gris-2); } }
  `],
})
export class Carnets implements OnDestroy {
  private api = inject(Api); private avisos = inject(Avisos); readonly auth = inject(Auth); readonly P = P;
  readonly filtros = FILTROS; readonly app = APP; readonly nada = new Set<string>();
  readonly q = signal(''); readonly grupo = signal('recientes'); readonly estado = signal('');
  readonly resumen = signal<Record<string, number> | null>(null); readonly conApp = signal(true); readonly trabajo = signal<Trabajo | null>(null); readonly verFin = signal('');
  readonly error = signal(''); readonly ocupado = signal(false); readonly elegidos = signal<Set<string>>(new Set());
  readonly abierto = signal(''); readonly d = signal<any>(null); readonly frente = signal(''); readonly reverso = signal(''); readonly foto = signal('');
  readonly general = signal<Vigencia | null>(null); readonly propias = signal(0); readonly vig = signal<'' | 'todos' | 'elegidos' | 'uno'>(''); readonly hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  v: { tipo: 'meses' | 'fecha' | 'general'; meses: number | null; hasta: string; respetar: boolean } = { tipo: 'meses', meses: 12, hasta: '', respetar: true };
  readonly cuantos = computed(() => this.vig() === 'uno' ? 1 : this.elegidos().size);
  readonly tituloVigencia = computed(() => this.vig() === 'elegidos' ? `Vigencia de ${this.cuantos() === 1 ? '1 conductor' : this.cuantos() + ' conductores'}` : this.vig() === 'uno' ? `Vigencia de ${this.d()?.nombre || 'este conductor'}` : 'Vigencia para toda la empresa');
  readonly clientes = signal<{ id: string; nombre: string; nit: string }[]>([]); readonly eligiendoEmpresa = signal(false); emp: { modo: 'una' | 'sugerido'; cliente: string } = { modo: 'una', cliente: '' };
  readonly opcionesEmpresa = computed<OpcionBuscable[]>(() => [{ valor: '', texto: 'Sin empresa' }, ...this.clientes().map(k => ({ valor: k.id, texto: k.nit ? `${k.nombre} · NIT ${k.nit}` : k.nombre }))]);
  readonly anulando = signal(false); motivo = '';
  readonly vistaPagina = signal<'conductores' | 'solicitudes'>(inject(ActivatedRoute).snapshot.queryParamMap.get('ver') === 'solicitudes' ? 'solicitudes' : 'conductores');
  readonly porResolver = signal(0); readonly decidiendo = signal<Solicitud | null>(null); readonly pidiendo = signal<string[]>([]); readonly pidiendoA = signal(''); readonly pidiendoFaltantes = signal(false);
  readonly pidiendoInicial = signal<{ campos: string[]; mensaje: string } | null>(null);
  readonly activas = computed<Solicitud[]>(() => (this.d()?.solicitudes || []).filter((x: Solicitud) => x.estado === 'pendiente' || x.estado === 'abierta'));
  form = this.vacio();
  private imagenes = ''; private sinGuardar = '';

  readonly lista = new ListaServidor<Fila, Lista>({
    porPagina: 25,
    pedir: (p) => this.api.get<Lista>('/carnets', { ...this.filtro(), pagina: p.pagina, limite: p.limite }),
    alCargar: (r) => {
      this.error.set(''); this.resumen.set(r.resumen); this.conApp.set(r.conApp); this.general.set(r.vigencia); this.propias.set(r.vigencia.propias);
      const antes = this.trabajo();
      if (antes && !antes.fin && r.trabajo?.id === antes.id && r.trabajo.fin) this.verFin.set(r.trabajo.id);
      this.trabajo.set(r.trabajo);
    },
    alError: (e) => { this.error.set('No se pudo cargar la lista'); this.avisos.error(e); },
  });
  readonly buscar = conPausa(() => this.filtrar());
  readonly paginaElegida = computed(() => this.lista.items().length > 0 && this.lista.items().every(f => this.elegidos().has(f.id)));

  constructor() {
    this.lista.recargar().then(() => this.api.post<{ nuevos: number }>('/carnets/sincronizar').then(r => { if (r.nuevos) this.lista.refrescar(); }).catch(() => {}));
    this.traerClientes(); this.contarSolicitudes();
    inject(EnVivo).al(['carnets'], () => { if (this.ocupado()) return; this.lista.refrescar(); this.contarSolicitudes(); if (this.abierto()) this.refrescarDetalle(); });
  }
  ngOnDestroy() { this.buscar.cancelar(); this.soltar(); }

  private filtro() { return { q: this.q().trim(), grupo: this.grupo(), estado: this.estado() }; }
  private async traerClientes() { try { this.clientes.set(await this.api.get('/carnets/clientes')); } catch { /* se vuelve a pedir al abrir */ } }
  private vacio() { return { cliente: '', rh: '', cargo: '', licenciaCategoria: '', licenciaVence: '', eps: '', arl: '', telefono: '', emergencia: { nombre: '', parentesco: '', telefono: '' } }; }
  filtrar() { this.elegidos.set(new Set()); this.lista.recargar(); }
  marcar(e: string) { this.estado.set(this.estado() === e ? '' : e); this.filtrar(); }
  verSinApp() { this.grupo.set(this.grupo() === 'sin_app' ? 'recientes' : 'sin_app'); this.filtrar(); }
  limpiar() { this.q.set(''); this.grupo.set('todos'); this.estado.set(''); this.filtrar(); }
  cuenta(k: string) { const r = this.resumen(); return r ? ` (${k ? r[k] ?? 0 : r['total']})` : ''; }
  textoEstado(f: Fila) { return f.vencido && f.estado !== 'anulado' ? 'Vencido' : ESTADOS[f.estado]?.[0] || f.estado; }
  tono(f: Fila) { return f.vencido ? 'error' : ESTADOS[f.estado]?.[1] || 'info'; }
  resumenFalta(l: string[]) { return l.length <= 2 ? l.join(' y ') : `${l.length} datos${l.includes('foto') ? ', con la foto' : ''}`; }
  fecha(v: string) { return new Date(v).toLocaleDateString('es-CO'); }
  falta(k: string) { if (k === 'cliente') return !!this.d()?.pide.includes(k) && !this.form.cliente; const c = this.d(); if (!c?.pide.includes(k)) return false; return k === 'emergencia' ? !(c.datos.emergencia.nombre && c.datos.emergencia.telefono) : !c.datos[k]; }

  elegir(id: string) { this.elegidos.update(s => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }); }
  elegirPagina() { const todos = this.paginaElegida(); this.elegidos.update(s => { const n = new Set(s); for (const f of this.lista.items()) if (todos) n.delete(f.id); else n.add(f.id); return n; }); }
  async elegirTodos() { try { const r = await this.api.get<{ ids: string[] }>('/carnets', { ...this.filtro(), soloIds: 1 }); this.elegidos.set(new Set(r.ids)); } catch (e) { this.avisos.error(e); } }

  private async hacer<T>(fn: () => Promise<T>): Promise<T | undefined> {
    if (this.ocupado()) return undefined;
    this.ocupado.set(true);
    try { return await fn(); } catch (e) { this.avisos.error(e); return undefined; } finally { this.ocupado.set(false); this.lista.refrescar(); }
  }
  generar(ids: string[]) {
    return this.hacer(async () => {
      const r = await this.api.post<{ detalle?: any; trabajo?: Trabajo }>('/carnets/generar', { conductores: ids });
      this.elegidos.set(new Set());
      if (r.trabajo) { this.trabajo.set(r.trabajo); return; }
      this.avisos.ok(`Carnet N.º ${r.detalle.numero} generado`); this.abierto.set(r.detalle.id); this.poner(r.detalle);
    });
  }
  // Primero guarda lo escrito: si se generara sin guardar, el carnet saldría con los datos anteriores
  generarDetalle() {
    return this.hacer(async () => {
      const id = this.abierto();
      if (this.cambios()) this.poner((await this.api.put<any>(`/carnets/${id}`, this.limpio())));
      try { const r = await this.api.post<any>('/carnets/generar', { conductores: [id] }); this.poner(r.detalle); this.avisos.ok(`Carnet N.º ${r.detalle.numero} generado`); }
      catch (e) { await this.refrescarDetalle(); throw e; }
    });
  }
  // ── Pedir información y resolver lo que piden los conductores ──
  async contarSolicitudes() { try { this.porResolver.set((await this.api.get<any>('/carnets/solicitudes', { limite: 1 })).resumen.resolver); } catch { /* la siguiente actualización lo trae */ } }
  // «Lo que le falte» solo se ofrece si a alguno le falta algo
  pedir(ids: string[], nombre = '') {
    this.pidiendoInicial.set(null); this.pidiendoA.set(nombre);
    this.pidiendoFaltantes.set(nombre ? this.d()?.faltan.length > 0 : this.lista.items().some(f => ids.includes(f.id) && f.faltan.length > 0) || ids.length > this.lista.items().length); this.pidiendo.set(ids);
  }
  pedirFoto() { const c = this.d(); this.pidiendoInicial.set({ campos: ['foto'], mensaje: 'La foto debe ser de frente, sin gorra ni gafas, y con una pared clara detrás.' }); this.pidiendoA.set(c.nombre); this.pidiendoFaltantes.set(false); this.pidiendo.set([c.id]); }
  pedido() { this.pidiendo.set([]); this.elegidos.set(new Set()); this.trasSolicitud(); }
  trasSolicitud() { this.lista.refrescar(); this.contarSolicitudes(); if (this.abierto()) this.refrescarDetalle(); }
  cerrarSolicitud(s: Solicitud) { this.hacer(async () => { await this.api.post(`/carnets/solicitudes/${s.id}/cancelar`); this.avisos.ok('Solicitud cerrada'); await this.refrescarDetalle(); }); }
  descargarVarios(modo: 'tarjeta' | 'hoja') {
    return this.hacer(async () => this.guardarBlob(await this.api.archivoPost('/carnets/descargar', { conductores: [...this.elegidos()], modo }), modo === 'hoja' ? 'Carnets-para-recortar.pdf' : 'Carnets.pdf'));
  }
  private guardarBlob(b: Blob, nombre: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = nombre; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

  // ── Empresa para la que trabajan ──
  abrirEmpresa() { this.emp = { modo: 'una', cliente: '' }; this.traerClientes(); this.eligiendoEmpresa.set(true); }
  asignarEmpresa() {
    this.hacer(async () => {
      const r = await this.api.post<{ asignados: number; iguales: number; sinSugerencia: number }>('/carnets/cliente', { conductores: [...this.elegidos()], cliente: this.emp.modo === 'sugerido' ? 'sugerido' : this.emp.cliente });
      this.eligiendoEmpresa.set(false);
      const l = [`Empresa asignada a ${r.asignados} ${r.asignados === 1 ? 'conductor' : 'conductores'}`, r.iguales && `${r.iguales} ya ${r.iguales === 1 ? 'la tenía' : 'la tenían'}`, r.sinSugerencia && `${r.sinSugerencia} sin una empresa clara en sus viajes`].filter(Boolean);
      this.avisos.mostrar(`${l.join('. ')}.`, r.asignados ? 'ok' : 'info', 8000);
    });
  }

  // ── Vigencia: toda la empresa, los elegidos o uno ──
  textoVigencia(v: Vigencia | null) { return !v ? '' : v.tipo === 'fecha' ? `hasta el ${v.hasta!.split('-').reverse().join('/')}` : v.meses === 1 ? '1 mes' : v.meses! % 12 ? `${v.meses} meses` : v.meses === 12 ? '1 año' : `${v.meses! / 12} años`; }
  abrirVigencia(para: 'todos' | 'elegidos' | 'uno') {
    const elegido = para === 'elegidos' && this.elegidos().size === 1 ? this.lista.items().find(f => this.elegidos().has(f.id))?.vigenciaPropia : null;
    const propia: Vigencia | null = para === 'uno' ? this.d()?.vigenciaPropia : elegido || null; const base = propia || this.general();
    const una = para === 'uno' || (para === 'elegidos' && this.elegidos().size === 1);
    this.v = { tipo: una && !propia ? 'general' : base?.tipo || 'meses', meses: base?.meses || 12, hasta: base?.hasta || '', respetar: true }; this.vig.set(para);
  }
  guardarVigencia() {
    const { tipo, meses, hasta, respetar } = this.v; const para = this.vig();
    if (tipo === 'meses' && !(Number.isInteger(meses) && meses! >= 1 && meses! <= 120)) { this.avisos.mostrar('Escriba los meses, entre 1 y 120', 'error'); return; }
    if (tipo === 'fecha' && !(hasta >= this.hoy)) { this.avisos.mostrar('Elija una fecha de hoy en adelante', 'error'); return; }
    const vigencia = tipo === 'meses' ? { tipo, meses } : tipo === 'fecha' ? { tipo, hasta } : { tipo };
    this.hacer(async () => {
      const r = para === 'todos' ? await this.api.post<any>('/carnets/vigencia/general', { vigencia, respetar })
        : await this.api.post<any>('/carnets/vigencia', { conductores: para === 'uno' ? [this.abierto()] : [...this.elegidos()], vigencia });
      this.vig.set('');
      if (para === 'elegidos') this.elegidos.set(new Set());
      if (r.trabajo) { this.trabajo.set(r.trabajo); return; }
      if (para === 'uno') this.poner(r.detalle, this.cambios());
      this.avisos.ok(r.detalle.version ? `Vigencia guardada: vale hasta el ${r.detalle.vence.split('-').reverse().join('/')}` : 'Vigencia guardada');
    });
  }

  // ── Ventana del conductor ──
  async abrir(id: string) {
    this.soltar(); this.d.set(null); this.abierto.set(id); this.anulando.set(false); this.traerClientes();
    try { const d = await this.api.get<any>(`/carnets/${id}`); if (this.abierto() === id) this.poner(d); } catch (e) { this.avisos.error(e); this.cerrar(); }
  }
  cerrar() { this.abierto.set(''); this.d.set(null); this.soltar(); }
  private async refrescarDetalle() { const id = this.abierto(); try { const d = await this.api.get<any>(`/carnets/${id}`); if (this.abierto() === id) this.poner(d, this.cambios()); } catch { /* la siguiente actualización lo trae */ } }
  private poner(d: any, conservar = false) {
    this.d.set(d);
    if (!conservar) { const x = d.datos; this.form = { cliente: d.clienteId, rh: x.rh, cargo: x.cargo, licenciaCategoria: x.licenciaCategoria, licenciaVence: x.licenciaVence, eps: x.eps, arl: x.arl, telefono: x.telefono, emergencia: { ...x.emergencia } }; this.sinGuardar = JSON.stringify(this.form); }
    const clave = `${d.id}:${d.version}:${d.foto?.fecha || ''}`;
    if (clave !== this.imagenes) { this.imagenes = clave; this.traerImagenes(d, clave); }
  }
  private cambios() { return JSON.stringify(this.form) !== this.sinGuardar; }
  // Solo se envía lo escrito y distinto
  private limpio() { const antes = JSON.parse(this.sinGuardar || '{}'); const s: any = {}; for (const [k, v] of Object.entries(this.form)) if (JSON.stringify(v) !== JSON.stringify(antes[k])) s[k] = v; return s; }
  private async traerImagenes(d: any, clave: string) {
    const una = async (ruta: string, s: typeof this.foto) => {
      try { const b = await this.api.archivo(`/carnets/${d.id}/${ruta}`); if (this.imagenes !== clave) return; if (s()) URL.revokeObjectURL(s()); s.set(URL.createObjectURL(b)); } catch { s.set(''); }
    };
    await Promise.all([d.version ? una('archivo/frente', this.frente) : null, d.version ? una('archivo/reverso', this.reverso) : null, d.foto ? una('foto', this.foto) : null]);
  }
  private soltar() { this.imagenes = ''; for (const s of [this.frente, this.reverso, this.foto]) { if (s()) URL.revokeObjectURL(s()); s.set(''); } }
  guardar() {
    if (!this.cambios()) { this.avisos.mostrar('No hay cambios por guardar'); return; }
    this.hacer(async () => { this.poner(await this.api.put<any>(`/carnets/${this.abierto()}`, this.limpio())); this.avisos.ok('Datos guardados'); });
  }
  subirFoto(ev: Event) {
    const e = ev.target as HTMLInputElement; const a = e.files?.[0]; e.value = ''; if (!a) return;
    this.hacer(async () => { const b = await this.reducir(a); const escrito = this.cambios(); this.poner(await this.api.put<any>(`/carnets/${this.abierto()}/foto`, b), escrito); this.avisos.ok('Foto guardada'); });
  }
  // Las fotos de celular pesan mucho: se reducen antes de subirlas. Si el navegador no puede, va la original.
  private async reducir(a: File): Promise<Blob> {
    try {
      const i = await createImageBitmap(a, { imageOrientation: 'from-image' }); const k = Math.min(1, 1600 / Math.max(i.width, i.height));
      if (k === 1 && a.size < 900_000) return a;
      const c = document.createElement('canvas'); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k); c.getContext('2d')!.drawImage(i, 0, 0, c.width, c.height);
      return await new Promise<Blob>((ok) => c.toBlob(b => ok(b || a), 'image/jpeg', .9));
    } catch { return a; }
  }
  bajar(cual: string) { this.api.descargar(`/carnets/${this.abierto()}/archivo/${cual}`, { descargar: 1 }, 'Carnet').catch(e => this.avisos.error(e)); }
  propuesta(aceptar: boolean) { this.hacer(async () => { this.poner(await this.api.post<any>(`/carnets/${this.abierto()}/propuesta`, { aceptar })); this.avisos.ok(aceptar ? 'Datos actualizados' : 'Se dejaron los datos que había'); }); }
  anular() { this.hacer(async () => { this.poner(await this.api.post<any>(`/carnets/${this.abierto()}/anular`, { motivo: this.motivo })); this.anulando.set(false); this.avisos.ok('Carnet anulado'); }); }
  reactivar() { this.hacer(async () => { this.poner(await this.api.post<any>(`/carnets/${this.abierto()}/reactivar`)); this.avisos.ok('Carnet reactivado'); }); }
}
