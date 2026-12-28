import { textoLimite } from '../core/seguro';
import { Component, ElementRef, HostListener, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { EnVivo } from '../core/en-vivo.service';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { RndcClave } from '../core/rndc-clave.service';
import { Viaje } from '../core/modelos';
import { Moneda } from '../shared/moneda';
import { Paginador } from '../shared/paginador';
import { ListaServidor, conPausa } from '../shared/lista-servidor';
import { Modal } from '../shared/modal';
import { Icono } from '../shared/icono';
import { FORMATOS, diaTexto, hora12, hoyIso, isoDia, inicioMesIso, momentoViaje } from '../shared/formato';
import { ExpedirRndc } from '../shared/expedir-rndc';
import { Confirmar } from '../shared/confirmar';
import { MenuFila, OpcionMenu } from '../shared/menu-fila';
import { SelectorMunicipio } from '../shared/municipio';
import { BuscarTercero } from '../shared/buscar-tercero';
import { Auth } from '../core/auth.service';
import { P } from '../core/modelos';
import { leerArchivos } from '../shared/adjuntos';
import { RevisionRndcVista, RevisionRndc, CorreccionRndc } from '../shared/revision-rndc';
import { ErrorWhatsapp } from '../shared/error-whatsapp';
import { PdfLienzo, pdfEnLienzo } from '../shared/pdf-lienzo';
import { AsistenteAnulacion, TEXTO_TOPE } from '../shared/asistente-anulacion';
import { CorregirRemesa } from '../shared/corregir-remesa';
import { CruceFinanciero, DiferenciaRndc, textoDiferencias } from '../shared/cruce-financiero';

type Pestana = 'pendientes' | 'anulados' | 'manifestados' | 'cumplidos' | 'soporte' | 'correos' | 'historial';
type PestanaViajes = 'pendientes' | 'anulados' | 'manifestados' | 'cumplidos' | 'soporte';
interface SemaforoRndc { expedidos: number; pendientes: number; vencidos: number; porVencer: number; porcentaje: number; cupo: number; limite: number;
  nivel: NivelCupo; dias: number; plazo: number; facturas?: FacturasRndc }
type NivelCupo = 'verde' | 'amarillo' | 'rojo';
type FiltroFactura = '' | 'con' | 'sin' | 'vencida' | 'sinConsultar';
interface FacturasRndc { propias?: number; conPropias?: number; enCumplidos?: number; cumplidas: number; sinFactura: number; vencidas: number; recientes: number; porVencer: number; porcentaje: number; cupo: number; limite: number;
  nivel: NivelCupo; dias: number; plazo: number; consultado: string | null; error: string; actualizando: boolean; claveGuardada: boolean }
interface RemesaSinFactura { remesa: string; radicado: string; cliente: string; entrega: string; atraso: number; estado: 'vencida' | 'porVencer' | 'enPlazo' }
type PeriodoM = 'todos' | 'hoy' | 'ayer' | 'semana' | 'mes' | 'rango';
// Fecha (AAAA-MM-DD) de hace n días en Colombia
const diasAtras = (n: number) => { const d = new Date(`${hoyIso()}T12:00:00`); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
// Filtro de cada pestaña. Con remesa o manifiesto anulados el viaje sale de «Por enviar» y queda en «Anulados».
const FILTROS: Record<PestanaViajes, Record<string, string | number>> = {
  pendientes: { estado: 'registrado,remesa', anulados: 0, reportados: 1 }, anulados: { estado: 'registrado,remesa', anulados: 1 },
  manifestados: { estado: 'manifestado' }, cumplidos: { estado: 'cumplido' },
  soporte: { soporte: 1 },
};
const ESTADO_CORREO: Record<string, [string, string]> = {
  enviado: ['Enviado', 'ok'], error: ['Error', 'error'], pendiente: ['Pendiente', 'alerta'], enviando: ['Enviando', 'alerta'],
  por_aprobar: ['Por aprobar', 'alerta'], descartado: ['Descartado', ''],
};

@Component({
  selector: 'app-manifiestos',
  imports: [FormsModule, Modal, Icono, Moneda, Paginador, ExpedirRndc, SelectorMunicipio, BuscarTercero, Confirmar, MenuFila, OpcionMenu, RevisionRndcVista, ErrorWhatsapp, PdfLienzo, CruceFinanciero, AsistenteAnulacion, CorregirRemesa, ...FORMATOS],
  template: `
    <div class="pagina-cab">
      <div><h1>{{ titulo() }}</h1><p class="sutil">{{ descripcion() }}</p></div>
      <div class="acciones">
        @if (pestana() === 'pendientes' && seleccion().size) {
          <button (click)="enviarLote()" [disabled]="trabajando()"><app-icono nombre="enviar" />Enviar {{ seleccion().size }} seleccionado(s)</button>
        }
        @if (pestana() === 'manifestados' && seleccion().size) {
          <button type="button" class="peligro" (click)="abrirAnularLote()" [disabled]="trabajando()">Anular ({{ seleccion().size }})</button>
          <button type="button" class="primario" (click)="abrirCumplidoLote()" [disabled]="trabajando()">Cumplir ({{ seleccion().size }})</button>
          <button type="button" (click)="abrirCorreoManual()" [disabled]="trabajando()" title="Correo armado a mano con los manifiestos elegidos y archivos adjuntos">
            <app-icono nombre="correo" />Correo con estos manifiestos</button>
          @if (conCorreo()) {
            <button type="button" confirmar="Clic otra vez para descartar" (confirmado)="descartarCorreos([...seleccion()])" [disabled]="trabajando()">Descartar correos</button>
            <button type="button" confirmar="Clic otra vez para enviar" (confirmado)="aprobarCorreos([...seleccion()])" [disabled]="trabajando()">
              <app-icono nombre="correo" />Aprobar correos ({{ seleccion().size }})</button>
          }
          @if (whatsappActivo()) {
            <button type="button" confirmar="Clic otra vez para descartar" (confirmado)="descartarWhatsapp([...seleccion()])" [disabled]="trabajando()">Descartar WhatsApp</button>
            <button type="button" confirmar="Clic otra vez para enviar" (confirmado)="aprobarWhatsapp([...seleccion()])" [disabled]="trabajando()">
              <app-icono nombre="enviar" />Aprobar WhatsApp ({{ seleccion().size }})</button>
            <button type="button" confirmar="Clic otra vez para enviar" (confirmado)="enviarVariosCliente([...seleccion()])" [disabled]="trabajando()"
              title="Envía al WhatsApp del cliente los manifiestos elegidos, cada uno con su PDF (1 de N, 2 de N…)">
              <app-icono nombre="enviar" />Enviar al cliente ({{ seleccion().size }})</button>
          }
        }
        @if (pestana() === 'soporte' && seleccion().size) {
          <button type="button" (click)="abrirCorreoManual(true)" [disabled]="trabajando()" title="Correo con los soportes internos elegidos y archivos adjuntos">
            <app-icono nombre="correo" />Correo con {{ seleccion().size }} soporte(s)</button>
          <button type="button" confirmar="Clic otra vez para descartar" (confirmado)="descartarCorreos([...seleccion()])" [disabled]="trabajando()">Descartar correos</button>
          <button type="button" confirmar="Clic otra vez para enviar" (confirmado)="aprobarCorreos([...seleccion()])" [disabled]="trabajando()">
            <app-icono nombre="correo" />Aprobar correos ({{ seleccion().size }})</button>
          @if (whatsappActivo()) {
            <button type="button" confirmar="Clic otra vez para descartar" (confirmado)="descartarWhatsapp([...seleccion()])" [disabled]="trabajando()">Descartar WhatsApp</button>
            <button type="button" confirmar="Clic otra vez para enviar" (confirmado)="aprobarWhatsapp([...seleccion()])" [disabled]="trabajando()">
              <app-icono nombre="enviar" />Aprobar WhatsApp ({{ seleccion().size }})</button>
            <button type="button" confirmar="Clic otra vez para enviar" (confirmado)="enviarVariosCliente([...seleccion()])" [disabled]="trabajando()"
              title="Envía al WhatsApp del cliente los soportes elegidos, cada uno con su PDF (1 de N, 2 de N…)">
              <app-icono nombre="enviar" />Enviar al cliente ({{ seleccion().size }})</button>
          }
        }
        @if (puedeVerSemaforo && !vista()) {
          <div class="cupo-rndc">
            <button type="button" #botonCupo class="cupo-boton" (click)="alternarCupo()" [attr.aria-expanded]="cupoAbierto()" aria-controls="cupo-panel"
              [title]="nivelCupo() ? 'Límites del 20 % del RNDC: ' + nombreNivel[nivelCupo()!] : 'Límites del 20 % del RNDC'">
              <span class="cupo-punto {{ nivelCupo() }}" aria-hidden="true"></span>Cupo RNDC</button>
            @if (cupoAbierto()) {
              <section id="cupo-panel" class="cupo-panel" role="dialog" aria-label="Control RNDC, regla del 20 %">
                <header><h2>Control RNDC · Regla del 20 %</h2>
                  <button type="button" class="cupo-enlace" (click)="actualizarCupo()" [disabled]="cargandoCupo() || consultandoFacturas()">{{ cargandoCupo() || consultandoFacturas() ? 'Actualizando…' : 'Actualizar' }}</button></header>
                @if (semaforo(); as s) {
                  <div class="cupo-fila">
                    <div class="cupo-linea"><span>Vencidos (&gt; {{ s.plazo }} días hábiles)</span><strong>{{ s.porcentaje.toLocaleString('es-CO') }} %</strong></div>
                    <div class="cupo-barra {{ s.nivel }}" role="progressbar" aria-label="Uso del cupo de manifiestos vencidos" aria-valuemin="0" [attr.aria-valuemax]="s.limite"
                      [attr.aria-valuenow]="valorCupo()" [attr.aria-valuetext]="s.porcentaje + ' % de un límite del ' + s.limite + ' %. ' + nombreNivel[s.nivel]">
                      <span [style.width.%]="anchoSemaforo()"></span></div>
                    <p>{{ s.vencidos }} de {{ s.cupo }} cupos usados ({{ s.expedidos }} expedidos en {{ s.dias }} días)</p>
                    @if (s.nivel !== 'verde') { <p class="cupo-aviso {{ s.nivel }}">{{ nombreNivel[s.nivel] }}: el RNDC no deja expedir al pasar del {{ s.limite }} %.</p> }
                    @if (s.vencidos || s.porVencer || plazo()) {
                      <div class="cupo-filtros">
                        @if (s.vencidos || plazo() === 'vencidos') {
                          <button type="button" [class.activo]="plazo() === 'vencidos'" [attr.aria-pressed]="plazo() === 'vencidos'" (click)="verPlazo('vencidos')">Ver vencidos ({{ s.vencidos }})</button> }
                        @if (s.porVencer || plazo() === 'porVencer') {
                          <button type="button" [class.activo]="plazo() === 'porVencer'" [attr.aria-pressed]="plazo() === 'porVencer'" (click)="verPlazo('porVencer')"
                            title="Les quedan 1 o 2 días hábiles">Por vencer ({{ s.porVencer }})</button> }
                      </div>
                    }
                  </div>
                } @else { <p class="cupo-fila">{{ cargandoCupo() ? 'Consultando…' : 'No se pudo consultar. Pulse «Actualizar».' }}</p> }
                @if (semaforo()?.facturas; as x) {
                  <div class="cupo-fila cupo-info">
                    @if (x.consultado) {
                      <div class="cupo-linea"><span>Remesas sin factura (MAN025)</span><strong title="Estimado: el RNDC no publica su propio porcentaje">≈ {{ x.porcentaje.toLocaleString('es-CO') }} %</strong></div>
                      <div class="cupo-barra {{ x.nivel }}" role="progressbar" aria-label="Uso estimado del cupo de remesas sin factura" aria-valuemin="0" [attr.aria-valuemax]="x.limite"
                        [attr.aria-valuenow]="min(x.limite, x.porcentaje)" [attr.aria-valuetext]="'Estimado ' + x.porcentaje + ' % de un límite del ' + x.limite + ' %. ' + nombreNivel[x.nivel]">
                        <span [style.width.%]="min(100, x.porcentaje / x.limite * 100)"></span></div>
                      <p>{{ x.vencidas }} de {{ x.cupo }} cupos usados ({{ x.cumplidas }} cumplidas en {{ x.dias }} días)</p>
                      <p>{{ x.recientes }} de los últimos {{ x.dias }} días · {{ x.porVencer }} {{ x.porVencer === 1 ? 'vence' : 'vencen' }} pronto</p>
                      @if (x.nivel !== 'verde') { <p class="cupo-aviso {{ x.nivel }}">{{ x.porcentaje > x.limite ? 'Sobre el límite' : nombreNivel[x.nivel] }}: el RNDC puede frenar la expedición (MAN025).</p> }
                      @if (x.propias) { <p class="cupo-pie">No cuenta {{ x.propias }} {{ x.propias === 1 ? 'remesa propia' : 'remesas propias' }} de la empresa, que no {{ x.propias === 1 ? 'lleva' : 'llevan' }} factura (con ellas sería ≈ {{ x.conPropias?.toLocaleString('es-CO') }} %).</p> }
                      @if (x.sinFactura || facturaFiltro() === 'sin') {
                        <div class="cupo-filtros">
                          @if (x.enCumplidos || facturaFiltro() === 'sin') {
                            <button type="button" [class.activo]="facturaFiltro() === 'sin'" [attr.aria-pressed]="facturaFiltro() === 'sin'" (click)="verCumplidosSinFactura()">Ver en Cumplidos ({{ x.enCumplidos || 0 }})</button> }
                          @if (x.sinFactura) { <button type="button" (click)="verSinFactura()" title="Todas las remesas pendientes, también las expedidas fuera de la plataforma. Se puede descargar en Excel">Lista completa ({{ x.sinFactura }})</button> }
                        </div> }
                    } @else { <div class="cupo-linea"><span>Remesas sin factura (MAN025)</span><em>{{ x.actualizando ? 'Consultando el RNDC…' : 'Sin consultar' }}</em></div> }
                    @if (x.actualizando && x.consultado) { <p class="cupo-pie">Consultando el RNDC…</p> }
                    @else if (!x.claveGuardada) { <p class="cupo-pie">Guarde la contraseña del RNDC en Configuración para consultarlas.</p> }
                    @else if (x.error) { <p class="cupo-aviso rojo">La última consulta falló: {{ x.error }}</p> }
                    @if (x.consultado && !x.actualizando) { <p class="cupo-pie">Estimado con lo leído el {{ cuando(x.consultado) }}</p> }
                  </div>
                }
              </section>
            }
          </div>
        }
        @if (puedeCrear && !vista()) { <button class="primario" (click)="nuevoManifiesto()"><app-icono nombre="mas" />Nuevo manifiesto</button> }
      </div>
    </div>

    @if (ambiente() && ambiente() !== 'PRODUCCION') {
      <div class="mensaje alerta" style="margin-bottom:14px">
        Ambiente RNDC: <strong>{{ ambiente() === 'SIMULADO' ? 'simulador local' : 'pruebas del Ministerio' }}</strong>.
        Los documentos expedidos aquí no tienen validez legal. El administrador lo cambia en Configuración.
      </div>
    }

    @if (!vista() && seguros().length) {
      <section class="seguros" [class.vencidos]="segurosVencidos()" role="alert" aria-label="Seguros por anular">
        <strong>{{ seguros().length }} seguro(s) por anular</strong>{{ segurosVencidos() ? ' · ' + segurosVencidos() + ' con el plazo vencido' : '' }}
        <span class="sutil"> — el manifiesto se anula al día siguiente antes de las 9:00 a. m.</span>
        <ul>
          @for (x of seguros(); track x._id) {
            <li [class.vencido]="x.vencido"><strong>{{ x.manifiesto || 'Sin manifiesto' }}</strong> · {{ x.placa }} · {{ x.cliente }} · {{ x.destino }}
              — {{ x.vencido ? 'debía anularse antes de' : 'anular antes de' }} <strong>{{ textoLimite(x.limite) }}</strong>
              @if (puedeQuitarSeguro) { <button type="button" class="texto pequeno" confirmar="Clic otra vez para quitar la marca de seguro" (confirmado)="quitarSeguro(x)">Quitar marca</button> }</li>
          }
        </ul>
      </section>
    }

    @if (!vista()) {
    <div class="pestanas">
      <button [class.activa]="pestana() === 'pendientes'" (click)="ir('pendientes')">Por enviar</button>
      <button [class.activa]="pestana() === 'manifestados'" (click)="ir('manifestados')">Manifestados</button>
      <button [class.activa]="pestana() === 'cumplidos'" (click)="ir('cumplidos')">Cumplidos</button>
      <button [class.activa]="pestana() === 'anulados'" (click)="ir('anulados')" title="Viajes con la remesa o el manifiesto anulados en el RNDC">Anulados</button>
      <button [class.activa]="pestana() === 'soporte'" (click)="ir('soporte')" title="Viajes que no van al RNDC: soporte interno MC/RC">Soporte interno</button>
    </div>
    }
    <section class="barra" aria-label="Filtros">
      @if (pestana() !== 'correos' && pestana() !== 'historial') {
        <!-- Mismo diseño que Viajes: periodo, cliente, estado y búsqueda -->
        <div class="campo"><span class="etiqueta">Periodo</span>
          <div class="segmentos" role="group" aria-label="Periodo">
            @for (p of periodos; track p[0]) {
              <button type="button" [class.activo]="periodo() === p[0]" [attr.aria-pressed]="periodo() === p[0]" (click)="elegirPeriodo(p[0])">{{ p[1] }}</button>
            }
          </div></div>
        @if (periodo() === 'rango') {
          <div class="campo"><label for="m-desde">Desde</label><input id="m-desde" type="date" [(ngModel)]="filtro.desde" (change)="cargar()" /></div>
          <div class="campo"><label for="m-hasta">Hasta</label><input id="m-hasta" type="date" [(ngModel)]="filtro.hasta" (change)="cargar()" /></div>
        }
        <div class="campo"><label for="m-cli">Cliente</label>
          <select id="m-cli" [(ngModel)]="filtro.cliente" (change)="cargar()"><option value="">Todos</option>
            @for (c of clientesFiltro(); track c._id) { <option [value]="c._id">{{ c.nombre }}</option> }</select></div>
        <div class="campo"><label for="m-est">Estado</label>
          <select id="m-est" [ngModel]="estadoFiltro()" (ngModelChange)="estadoFiltro.set($event); cargar()" [disabled]="estadosPestana().length <= 1">
            @for (e of estadosPestana(); track e[0]) { <option [value]="e[0]">{{ e[1] }}</option> }</select></div>
        @if (pestana() === 'cumplidos' && puedeVerSemaforo) {
          <div class="campo"><label for="m-fac">Factura</label>
            <select id="m-fac" [ngModel]="facturaFiltro()" (ngModelChange)="facturaFiltro.set($event); cargar()">
              <option value="">Todas</option><option value="con">Con factura</option><option value="sin">Sin factura</option><option value="vencida">Sin factura, plazo vencido</option><option value="sinConsultar">Sin consultar</option></select></div>
        }
        <div class="campo crece"><label for="m-q">Buscar</label>
          <input id="m-q" type="search" placeholder="Placa, destino, remesa o manifiesto" [(ngModel)]="filtro.q" (keyup.enter)="cargar()" (search)="cargar()" /></div>
        @if (periodo() !== 'todos' || filtro.cliente || filtro.q || estadoFiltro() || plazo() || facturaFiltro()) { <button type="button" class="pequeno texto" (click)="limpiarFiltros()">Quitar filtros</button> }
      } @else {
        @if (pestana() === 'historial') {
          <div class="campo"><label for="m-res">Resultado</label>
            <select id="m-res" [ngModel]="resultadoHist()" (ngModelChange)="resultadoHist.set($event); cargar()">
              <option value="">Todos</option><option value="ok">Aceptados</option><option value="error">Rechazados</option></select></div>
        }
        <div class="campo crece"><label for="m-t">Buscar</label>
          <input id="m-t" type="search" [placeholder]="pestana() === 'correos' ? 'Manifiesto, destinatario, estado o error' : 'Referencia, proceso, usuario o mensaje'"
            [ngModel]="texto()" (ngModelChange)="texto.set($event); buscarTexto()" /></div>
      }
    </section>

    @if ((pestana() === 'manifestados' || pestana() === 'soporte') && porAprobar().length) {
      <div class="mensaje alerta pendientes-correo">
        <span><strong>{{ porAprobar().length }} viaje(s) con correos por aprobar.</strong>
          Los correos al cliente no salen solos: revíselos y apruébelos (un correo por cliente con sus manifiestos y la carta de salida de cada vehículo).</span>
        <button type="button" class="primario pequeno" confirmar="Clic otra vez para enviar" (confirmado)="aprobarCorreos(porAprobar())" [disabled]="trabajando()">
          <app-icono nombre="correo" [tam]="15" />Aprobar todos</button>
      </div>
    }
    @if (pestana() === 'soporte') {
      <div class="filtros soporte-filtros">
        <p class="sutil">Viajes que no van al RNDC. Cada uno lleva su soporte interno (MC/RC) con un código QR que cualquiera puede escanear para comprobar que es válido. Se cumplen, se anulan y se envían por correo y WhatsApp igual que los manifiestos.</p>
      </div>
    }
    @if (pestana() === 'anulados') {
      <p class="sutil" style="margin:-6px 0 12px">Viajes con la remesa o el manifiesto anulados. Si el manifiesto se anuló para reemplazarlo, expida aquí el nuevo.</p>
    }

    @if (pestana() === 'correos') {
      @if (pendientesCorreo() > 0) {
        <div class="mensaje info pendientes-correo">
          <span><strong>{{ pendientesCorreo() }} manifiesto(s) esperando para enviarse agrupados.</strong>
            Cada cliente recibe un solo correo con todos sus manifiestos, unos minutos después del último que se expida.</span>
          <button type="button" class="primario pequeno" (click)="enviarPendientes()" [disabled]="trabajando()"><app-icono nombre="enviar" [tam]="15" />Enviar ahora</button>
        </div>
      }
      <div class="filtros">
        <div class="segmentos">
          @for (e of [['', 'Todos'], ['por_aprobar', 'Por aprobar'], ['error', 'Con error'], ['enviado', 'Enviados'], ['pendiente', 'Pendientes'], ['descartado', 'Descartados']]; track e[0]) {
            <button type="button" [class.activo]="filtroCorreo() === e[0]" (click)="filtroCorreo.set(e[0]); cargar()">{{ e[1] }}</button>
          }
        </div>
      </div>
      <div class="tabla-caja"><table>
        <thead><tr><th>Fecha</th><th>Manifiesto</th><th>Documento</th><th>Destinatarios</th><th>Estado</th><th>Intentos</th><th></th></tr></thead>
        <tbody>@for (e of listaCorreos.items(); track e._id) {
          <tr><td data-etiqueta="Fecha"><app-fecha-hora [fecha]="e.createdAt" /></td><td data-etiqueta="Manifiesto">{{ e.documento }}</td>
            <td data-etiqueta="Documento">{{ e.tipo === 'salida' ? 'Carta de salida' : 'Manifiesto PDF' }}<br /><span class="sutil">{{ e.origen === 'manual' ? 'Manual' : 'Automático' }}{{ e.usuario?.nombre ? ' · ' + e.usuario.nombre : '' }}</span></td>
            <td class="destinos">
              @if (e.destinatarios.length + (e.cc?.length || 0) <= 2) { <span class="sutil">{{ listaDestinos(e) }}</span> }
              @else {
                <details><summary>{{ e.destinatarios.length }} destinatario(s){{ e.cc?.length ? ' + ' + e.cc.length + ' CC' : '' }}</summary>
                  <ul>@for (d of e.destinatarios; track d) { <li>{{ d }}</li> }@for (d of e.cc || []; track d) { <li>CC: {{ d }}</li> }</ul></details>
              }
            </td>
            <td><span class="chip" [class]="claseCorreo(e.estado)">{{ textoCorreo(e.estado) }}</span>
              @if (e.enviadoEn) { <br /><app-fecha-hora class="sutil" [fecha]="e.enviadoEn" accion="Enviado" /> }
              @if (e.error) { <div class="error-correo" [class.reintento]="e.estado === 'pendiente'">{{ e.error }}</div> }</td>
            <td class="num">{{ e.intentos }}</td>
            <td>@if (e.estado === 'error' || (e.estado === 'pendiente' && e.reintentarEn)) { <button class="pequeno" (click)="reintentar(e)" [disabled]="trabajando()">{{ e.estado === 'error' ? 'Reintentar' : 'Reintentar ya' }}</button> }</td></tr>
        } @empty { <tr><td colspan="7" class="vacio">{{ listaCorreos.cargando() ? 'Cargando…' : 'Sin correos registrados' }}</td></tr> }</tbody>
      </table>
      <app-paginador [total]="listaCorreos.total()" [pagina]="listaCorreos.pagina()" [porPagina]="listaCorreos.porPagina()" [cargando]="listaCorreos.cambiando()" unidad="correos" (cambio)="listaCorreos.ir($event)" /></div>
    } @else if (pestana() !== 'historial') {
      @if (pestana() === 'pendientes' && viajes().length) {
        <!-- Revisión automática de la página: reglas del RNDC, historial de la empresa y, para rechazos desconocidos, IA -->
        <div class="resumen-revision" role="status">
          @if (revisando() && !resumenRevision().total) { <span class="sutil">Revisando los viajes antes de enviar…</span> }
          @else if (resumenRevision().total) {
            <strong>Revisión antes de enviar:</strong>
            <span class="chip ok sin-punto">{{ resumenRevision().ok }} listo(s)</span>
            @if (resumenRevision().alerta) { <span class="chip alerta sin-punto">{{ resumenRevision().alerta }} por revisar</span> }
            @if (resumenRevision().error) { <span class="chip error sin-punto">{{ resumenRevision().error }} por corregir</span> }
            <span class="sutil">Nada se envía solo: revise cada viaje y presione «Expedir».</span>
          }
        </div>
      }
      <div class="tabla-caja">
        <table class="tabla-movil compacta">
          <thead><tr>
            @if (conSeleccion()) { <th><input type="checkbox" aria-label="Seleccionar todos" [checked]="todos()" (change)="alternarTodos()" /></th> }
            <th>N°</th><th>Fecha</th><th>Cliente / destino</th><th>Placa</th><th>Conductor</th><th class="num">Flete</th>
            <th>Remesa</th><th>Manifiesto</th>@if (conCorreo()) { <th>Envíos</th> }<th></th></tr></thead>
          <tbody>
            @for (v of viajes(); track v._id) {
              <tr>
                @if (conSeleccion()) { <td data-etiqueta="Elegir"><input type="checkbox" [attr.aria-label]="'Seleccionar viaje ' + v.numero" [checked]="seleccion().has(v._id)" (change)="alternar(v._id)" /></td> }
                <td data-etiqueta="N°">{{ v.numero }}</td><td data-etiqueta="Fecha">@let mo = momento(v, pestana()); <app-fecha-hora [fecha]="v.fecha" calendario [hora]="mo.hora" [accion]="mo.accion" /></td>
                <td data-etiqueta="Cliente"><div class="cliente-destino">{{ v.cliente?.nombre }}<br /><span class="sutil">{{ v.destino }}</span></div></td>
                <td data-etiqueta="Placa"><strong>{{ v.placa }}</strong>@if ($any(v).seguro?.marcado) { <br /><span class="chip sin-punto" [class.error]="v.manifiesto.estado !== 'anulado'" title="Seguro: anular el manifiesto al día siguiente antes de las 9:00 a. m.">Seguro</span> }</td><td data-etiqueta="Conductor">{{ v.conductorNombre }}</td><td data-etiqueta="Flete" class="num flete">{{ v.flete | pesos }}<small class="anticipo">Anticipo {{ (v.anticipo || 0) | pesos }}</small></td>
                @if (pestana() === 'soporte') {
                <td data-etiqueta="Remesa">@if ($any(v).soporteInterno?.rc) { {{ $any(v).soporteInterno.rc }}<br /><span class="chip ok sin-punto">interna</span> } @else { <span class="chip alerta sin-punto">sin soporte</span> }</td>
                <td data-etiqueta="Manifiesto">@if ($any(v).soporteInterno?.mc) { {{ $any(v).soporteInterno.mc }}<br /><span class="chip" [class]="chipSoporte($any(v))">{{ textoSoporte($any(v)) }}</span>
                  @if ($any(v).soporteInterno.estado === 'anulado' && $any(v).soporteInterno.anulado?.motivo) { <br /><span class="sutil" [title]="$any(v).soporteInterno.anulado.motivo">{{ $any(v).soporteInterno.anulado.motivo }}</span> }
                  @else { <br /><span class="sutil">Cód. {{ $any(v).soporteInterno.codigo }}</span> } }</td>
                } @else {
                <td data-etiqueta="Remesa">@if (v.remesa.numero) { {{ v.remesa.numero }}<br /><span class="chip" [class]="chip(v.remesa.estado)">{{ v.remesa.estado || 'sin enviar' }}</span> }</td>
                <td data-etiqueta="Manifiesto">@if (v.manifiesto.numero) {
                  @let enRndc = pestana() === 'cumplidos' || pestana() === 'manifestados';
                  <div class="linea-doc"><span>{{ v.manifiesto.numero }}</span>
                    @if (enRndc && v.consultaCumplido?.fecha) { <button type="button" class="chip-boton verificado" (click)="avisos.mostrar(tituloVerificado(v), 'info')" [title]="tituloVerificado(v)" [attr.aria-label]="tituloVerificado(v)"><app-icono nombre="escudo" [tam]="14" /></button> }</div>
                  <div class="etiquetas"><span class="chip" [class]="chip(v.manifiesto.estado)">{{ v.manifiesto.estado || 'sin enviar' }}</span>
                    @if (pestana() === 'cumplidos' && facturaDe(v); as fa) { <span class="chip sin-punto {{ claseFactura[fa.estado] }}" [title]="tituloFactura[fa.estado]">{{ fa.numero || textoFactura[fa.estado] }}</span> }
                    @if (enRndc && diferenciasDe(v); as d) { <button type="button" class="chip-boton" (click)="cruceViaje.set(v._id)" [title]="'No coincide con lo que se paga · ' + textoDiferencias(d)"><span class="chip alerta">Valores distintos</span></button> }
                    @if (pestana() === 'manifestados' && $any(v).cumplidoRemesa?.estado === 'aceptado') { <span class="chip alerta sin-punto" [title]="'Radicado ' + v.cumplidoRemesa.radicado + ': falta el cumplido del manifiesto'">Remesa ya cumplida</span> }
                  </div>
                  @if (v.manifiesto.radicado && v.manifiesto.estado === 'aceptado') { <div class="sutil radicados">Rad. {{ v.manifiesto.radicado }}</div> }
                  @if (pestana() === 'cumplidos' && $any(v).cumplidoManifiesto?.radicado) { <div class="sutil radicados">Cumplido rad. {{ v.cumplidoManifiesto.radicado }}{{ v.cumplidoManifiesto.origen === 'portal' ? ' · en el portal' : '' }}</div> }
                  @if (pestana() === 'anulados' && $any(v).manifiesto.estado === 'anulado' && $any(v).manifiesto.mensaje) { <div class="sutil">{{ $any(v).manifiesto.mensaje }}</div> }
                  @if (enRndc && v.consultaCumplido?.alerta; as al) { <div class="error-correo">{{ al }}</div> }
                }</td>
                }
                @if (conCorreo()) {
                  <td data-etiqueta="Correo">@if (resumenCorreo(v._id); as rc) { <button type="button" class="chip-boton" (click)="verCorreos(v)" [title]="rc.titulo"><span class="chip" [class]="rc.clase">{{ rc.texto }}</span></button> }
                    @if (whatsappDe(v._id); as w) {
                    @if (w.estado === 'error') { <button type="button" class="chip-boton" style="display:block;margin-top:4px" (click)="verErrorWhatsapp([w._id])" [title]="'Ver qué pasó y corregirlo: ' + (w.error || '')"><span class="chip error">WhatsApp: error · ver</span></button> }
                    @else if (w.estado === 'por_aprobar' && !conductorListo(v)) { <button type="button" class="chip-boton" style="display:block;margin-top:4px" (click)="abrirDatosWa(v, 'aprobar')" [title]="'Completar datos: no se puede enviar por WhatsApp: ' + faltaWhatsapp(v)"><span class="chip error">WhatsApp: {{ faltaCorta(v) }}</span></button> }
                    @else { <span class="chip" style="display:block;width:fit-content;margin-top:4px" [class]="claseWhatsapp(w.estado)" [title]="w.error || ('WhatsApp al conductor ' + (w.telefono || ''))">WhatsApp: {{ textoWhatsapp(w.estado) }}</span> } }
                    @else if (!whatsappClienteDe(v._id)) { <button type="button" class="pequeno texto" (click)="verCorreos(v)">Sin envío</button> }
                    @if (whatsappClienteDe(v._id); as wc) {
                      @if (wc.estado === 'error') { <button type="button" class="chip-boton" style="display:block;margin-top:4px" (click)="verErrorWhatsapp(wc.error)" [title]="'Ver qué pasó y corregirlo · ' + wc.titulo"><span class="chip error">Cliente: error · ver</span></button> }
                      @else { <span class="chip" style="display:block;width:fit-content;margin-top:4px" [class]="claseWhatsapp(wc.estado)" [title]="'WhatsApp al cliente · ' + wc.titulo">Cliente: {{ textoWhatsapp(wc.estado) }}</span> }
                    }</td>
                }
                <td class="celda-acciones">
                  <!-- Una sola línea: la acción principal de la pestaña y el resto dentro de la flecha. Manifestados y soporte: sus cuatro acciones en 2×2 -->
                  @let id = v._id;
                  @let ocup = filaOcupada(id);
                  <div class="acciones fila-compacta">
                    @switch (pestana()) {
                      @case ('anulados') {
                        <!-- Un manifiesto anulado ya no tiene PDF vigente: se ven sus datos -->
                        <button class="pequeno" (click)="ver(id)" title="Ver la remesa y el manifiesto por pestañas, sin enviar"><app-icono nombre="ojo" [tam]="15" />Ver</button>
                        <button class="pequeno primario" (click)="abrirExpedir(id)" [disabled]="ocup" title="Revisar los datos y volver a enviar al RNDC"><app-icono nombre="enviar" [tam]="15" />{{ v.manifiesto.estado === 'anulado' ? 'Expedir reemplazo' : 'Expedir de nuevo' }}</button>
                        @if (v.remesa.estado === 'aceptado' && v.manifiesto.estado !== 'aceptado') {
                          <app-menu-fila [etiqueta]="'Más acciones del viaje ' + v.numero" [ocupado]="ocup">
                            <section><button opcion class="critica" (click)="abrirAnular(v)" title="La remesa sigue vigente en el RNDC"><app-icono nombre="x" [tam]="16" />Anular remesa</button></section>
                          </app-menu-fila>
                        }
                      }
                      @case ('pendientes') {
                        <button class="pequeno primario" (click)="abrirExpedir(id)" [disabled]="ocup" [title]="mensajeError(v) ? 'El RNDC lo rechazó: corrija los datos y reenvíe' : 'Revisar y enviar al RNDC'">
                          <app-icono nombre="enviar" [tam]="15" />{{ mensajeError(v) ? 'Corregir' : 'Expedir' }}</button>
                        <app-menu-fila [etiqueta]="'Más acciones del viaje ' + v.numero">
                          <section><button opcion (click)="ver(id)" title="La remesa y el manifiesto por pestañas, sin enviar"><app-icono nombre="ojo" [tam]="16" />Ver datos</button></section>
                          <section>
                            @if (v.estado === 'remesa') { <button opcion class="critica" (click)="abrirAnular(v)" title="Anular la remesa aceptada"><app-icono nombre="x" [tam]="16" />Anular remesa</button> }
                          </section>
                        </app-menu-fila>
                      }
                      @case ('manifestados') {
                        <div class="cuatro con-ver">
                          <button class="pequeno ver" (click)="verPdf(v)" [attr.aria-label]="'Ver el manifiesto ' + v.manifiesto.numero + ' y su remesa'" title="Ver el manifiesto y la remesa"><app-icono nombre="ojo" [tam]="16" />Ver</button>
                          @let w = whatsappDe(id);
                          @let wc = whatsappClienteDe(id);
                          @if (!whatsappActivo()) {
                            <button class="pequeno" disabled title="El envío por WhatsApp no está activado (Configuración → WhatsApp)"><app-icono nombre="enviar" [tam]="14" />WhatsApp</button>
                          } @else if (!conductorListo(v)) {
                            <!-- Sin celular válido o sin autorización no se envía: se completa primero -->
                            <button class="pequeno por-atender" (click)="abrirDatosWa(v, porAprobarWhatsapp(id) ? 'aprobar' : 'enviar')" [disabled]="ocup" [title]="'Completar datos: no se puede enviar por WhatsApp: ' + faltaWhatsapp(v)"><app-icono nombre="alerta" [tam]="14" />Completar</button>
                          } @else if (porAprobarWhatsapp(id)) {
                            <button class="pequeno por-atender" confirmar="¿Aprobar? Otro clic" (confirmado)="aprobarWhatsapp([id])" [disabled]="ocup"
                              [title]="'Aprobar WhatsApp: envía el PDF del manifiesto al conductor' + (wc?.estado === 'por_aprobar' ? ' y a los números del cliente' : '')"><app-icono nombre="enviar" [tam]="14" />WhatsApp</button>
                          } @else {
                            <button class="pequeno" confirmar="¿Enviar? Otro clic" (confirmado)="enviarWhatsapp(v)" [disabled]="ocup" [title]="(w ? 'Reenviar' : 'Enviar') + ' el PDF del manifiesto al WhatsApp del conductor'"><app-icono nombre="enviar" [tam]="14" />WhatsApp</button>
                          }
                          @if (tienePorAprobar(id)) {
                            <button class="pequeno por-atender" confirmar="¿Aprobar? Otro clic" (confirmado)="aprobarCorreos([id])" [disabled]="ocup" title="Aprobar correo: envía al cliente el manifiesto y la carta de salida de este viaje"><app-icono nombre="correo" [tam]="14" />Correo</button>
                          } @else {
                            <button class="pequeno" confirmar="¿Enviar? Otro clic" (confirmado)="reenviarCorreo(v)" [disabled]="ocup" title="Reenviar al cliente por correo el manifiesto de este viaje"><app-icono nombre="correo" [tam]="14" />Correo</button>
                          }
                          <button class="pequeno primario" (click)="abrirCumplido(v)" title="Cumplir la remesa y el manifiesto"><app-icono nombre="check" [tam]="14" />Cumplir</button>
                          <button class="pequeno peligro" (click)="abrirAnular(v)" title="Anular o reversar en el RNDC"><app-icono nombre="x" [tam]="14" />Anular</button>
                        </div>
                        <app-menu-fila [etiqueta]="'Más acciones del manifiesto ' + v.manifiesto.numero" [ocupado]="verificandoRndc().has(id)">
                          <section data-titulo="Documentos">
                            @if (clienteWhatsapp(v); as c) {
                              <button opcion confirmar="¿Enviar? Otro clic" (confirmado)="enviarWhatsappCliente(v)" [disabled]="ocup" [title]="'Vuelve a enviar este manifiesto a los números activos del cliente · ' + c.titulo"><app-icono nombre="personas" [tam]="16" />WhatsApp al cliente</button>
                            }
                          </section>
                          <section data-titulo="RNDC y auditoría">
                            @if (puedeVerificarRndc) { <button opcion (click)="verificarRndc(v)" title="Consulta en el RNDC si este manifiesto ya está cumplido (no envía nada)"><app-icono nombre="buscar" [tam]="16" />Verificar en RNDC</button> }
                            @if (puedeVerCruce) { <button opcion (click)="cruceViaje.set(id)" title="Compara los valores del manifiesto con el pago al conductor"><app-icono nombre="dinero" [tam]="16" />Cruce de valores</button> }
                            @if (puedeVerificarRndc && v.remesa.estado === 'aceptado' && v.cumplidoRemesa.estado !== 'aceptado') {
                              <button opcion (click)="corregirViaje.set(v)" title="Cambia la cita de cargue, la de descargue o la sede de descargue sin anular"><app-icono nombre="editar" [tam]="16" />Corregir remesa</button>
                            }
                          </section>
                        </app-menu-fila>
                      }
                      @case ('soporte') {
                        @let si = $any(v).soporteInterno;
                        @if (!si?.mc) {
                          <button class="pequeno primario" (click)="verSoporte(v)" [disabled]="ocup" title="Numera el MC/RC y muestra el soporte"><app-icono nombre="documento" [tam]="15" />Generar soporte</button>
                        } @else if (si.estado === 'anulado') {
                          <button class="pequeno" (click)="verSoporte(v)" title="Ver el soporte anulado"><app-icono nombre="ojo" [tam]="15" />Ver PDF</button>
                          <app-menu-fila [etiqueta]="'Más acciones del soporte ' + si.mc" [ocupado]="ocup">
                            @if (puedeCrear) { <button opcion confirmar="¿MC/RC nuevo? Otro clic" (confirmado)="reemplazarSoporte(v)" title="Numera un MC/RC nuevo para este viaje"><app-icono nombre="documento" [tam]="16" />Generar nuevo soporte</button> }
                          </app-menu-fila>
                        } @else {
                          <div class="cuatro">
                            @if (puedeEnviar) {
                              @let w = whatsappDe(id);
                              @let wc = whatsappClienteDe(id);
                              @if (!whatsappActivo()) {
                                <button class="pequeno" disabled title="El envío por WhatsApp no está activado (Configuración → WhatsApp)"><app-icono nombre="enviar" [tam]="14" />WhatsApp</button>
                              } @else if (!conductorListo(v)) {
                                <!-- Sin celular válido o sin autorización no se envía: se completa primero -->
                                <button class="pequeno por-atender" (click)="abrirDatosWa(v, porAprobarWhatsapp(id) ? 'aprobar' : 'enviar')" [disabled]="ocup" [title]="'Completar datos: no se puede enviar por WhatsApp: ' + faltaWhatsapp(v)"><app-icono nombre="alerta" [tam]="14" />Completar</button>
                              } @else if (porAprobarWhatsapp(id)) {
                                <button class="pequeno por-atender" confirmar="¿Aprobar? Otro clic" (confirmado)="aprobarWhatsapp([id])" [disabled]="ocup"
                                  [title]="'Aprobar WhatsApp: envía el PDF del soporte al conductor' + (wc?.estado === 'por_aprobar' ? ' y a los números del cliente' : '')"><app-icono nombre="enviar" [tam]="14" />WhatsApp</button>
                              } @else {
                                <button class="pequeno" confirmar="¿Enviar? Otro clic" (confirmado)="enviarWhatsapp(v)" [disabled]="ocup" [title]="(w ? 'Reenviar' : 'Enviar') + ' el PDF del soporte al WhatsApp del conductor'"><app-icono nombre="enviar" [tam]="14" />WhatsApp</button>
                              }
                              @if (tienePorAprobar(id)) {
                                <button class="pequeno por-atender" confirmar="¿Aprobar? Otro clic" (confirmado)="aprobarCorreos([id])" [disabled]="ocup" title="Aprobar correo: envía al cliente el soporte y la carta de salida de este viaje"><app-icono nombre="correo" [tam]="14" />Correo</button>
                              } @else {
                                <button class="pequeno" (click)="correoSoporte(v)" [disabled]="ocup" title="Enviar el soporte por correo"><app-icono nombre="correo" [tam]="14" />Correo</button>
                              }
                            }
                            @if (si.estado !== 'cumplido' && puedeCrear) { <button class="pequeno primario" (click)="abrirCumplirSoporte(v)"><app-icono nombre="check" [tam]="14" />Cumplir</button> }
                            @else { <button class="pequeno" (click)="verSoporte(v)" title="Ver el soporte en pantalla"><app-icono nombre="ojo" [tam]="14" />Ver PDF</button> }
                            @if (puedeCrear) { <button class="pequeno peligro" (click)="abrirAnularSoporte(v, si.estado === 'cumplido')" [title]="si.estado === 'cumplido' ? 'Anular solo el cumplido' : 'Anular el soporte'"><app-icono nombre="x" [tam]="14" />Anular</button> }
                          </div>
                          <app-menu-fila [etiqueta]="'Más acciones del soporte ' + si.mc">
                            @if (si.estado !== 'cumplido' && puedeCrear) { <button opcion (click)="verSoporte(v)"><app-icono nombre="ojo" [tam]="16" />Ver PDF</button> }
                            @if (puedeEnviar && clienteWhatsapp(v, true); as c) {
                              <button opcion confirmar="¿Enviar? Otro clic" (confirmado)="enviarWhatsappCliente(v)" [disabled]="ocup" [title]="'Envía el PDF del soporte a los números de WhatsApp activos del cliente' + (c.titulo ? ' · ' + c.titulo : '')"><app-icono nombre="personas" [tam]="16" />WhatsApp al cliente</button>
                            }
                          </app-menu-fila>
                        }
                      }
                      @case ('cumplidos') {
                        <button class="pequeno" (click)="verPdf(v)" title="Ver el manifiesto y la remesa"><app-icono nombre="ojo" [tam]="15" />Ver PDF</button>
                        <app-menu-fila [etiqueta]="'Más acciones del manifiesto ' + v.manifiesto.numero" [ocupado]="verificandoRndc().has(id)">
                          <section data-titulo="RNDC y auditoría">
                            @if (puedeVerificarRndc) { <button opcion (click)="verificarRndc(v)" title="Consulta en el RNDC si este manifiesto ya está cumplido (no envía nada)"><app-icono nombre="buscar" [tam]="16" />Verificar en RNDC</button> }
                            @if (puedeVerCruce) { <button opcion (click)="cruceViaje.set(id)" title="Compara los valores del manifiesto, del cumplido y del pago al conductor"><app-icono nombre="dinero" [tam]="16" />Cruce de valores</button> }
                          </section>
                          <section><button opcion class="critica" (click)="abrirAnular(v)" title="Reversa solo el cumplido, o anula también el manifiesto y la remesa"><app-icono nombre="x" [tam]="16" />Reversar o anular</button></section>
                        </app-menu-fila>
                      }
                    }
                  </div>
                </td>
              </tr>
              @if (pestana() === 'pendientes' && revisiones()[v._id]; as rv) {
                <tr class="fila-revision"><td colspan="10" style="padding-top:0">
                  <app-revision-rndc [revision]="rv" [ocupado]="aplicando() === v._id" (aplicar)="aplicarCorreccion(v, $event)" /></td></tr>
              } @else if (mensajeError(v); as m) {
                <tr><td [attr.colspan]="pestana() === 'pendientes' ? 10 : 9" style="padding-top:0"><div class="mensaje error">Respuesta del RNDC · {{ m }}</div></td></tr>
              }
            } @empty {
              @if (cargando()) { @for (i of [1, 2, 3]; track i) { <tr><td colspan="10"><span class="esqueleto"></span></td></tr> } }
              @else { <tr><td colspan="10" class="vacio"><strong>Nada pendiente en esta lista</strong>{{ pestana() === 'pendientes' ? 'Aquí aparecen los viajes ya reportados por WhatsApp en el módulo de Viajes.' : 'Los viajes aparecen aquí según su estado en el RNDC.' }}</td></tr> }
            }
          </tbody>
        </table>
        <app-paginador [total]="total()" [pagina]="listaViajes.pagina()" [porPagina]="listaViajes.porPagina()" [cargando]="listaViajes.cambiando()" unidad="viajes" (cambio)="listaViajes.ir($event)" />
      </div>
    } @else {
      <div class="tabla-caja">
        <table>
          <thead><tr><th>Fecha</th><th>Proceso</th><th>Referencia</th><th>Usuario</th><th>Resultado</th><th>Ambiente</th></tr></thead>
          <tbody>
            @for (t of listaHist.items(); track t._id) {
              <tr><td><app-fecha-hora [fecha]="t.createdAt" /></td><td>{{ procesos()[t.proceso] || t.proceso }}{{ t.tipo !== 1 ? ' (consulta)' : '' }}</td>
                <td>{{ t.referencia }}</td><td>{{ t.usuario?.nombre }}</td>
                <td>@if (t.ok) { <span class="chip ok">Aceptado {{ t.radicado ? '· ' + t.radicado : '' }}</span> } @else { <span class="chip error" [title]="t.mensaje">Rechazado</span><div class="sutil">{{ t.mensaje }}</div> }</td>
                <td>{{ t.ambiente }}</td></tr>
            } @empty { <tr><td colspan="6" class="vacio">{{ listaHist.cargando() ? 'Cargando…' : 'Sin envíos registrados' }}</td></tr> }
          </tbody>
        </table>
        <app-paginador [total]="listaHist.total()" [pagina]="listaHist.pagina()" [porPagina]="listaHist.porPagina()" [cargando]="listaHist.cambiando()" unidad="envíos" (cambio)="listaHist.ir($event)" />
      </div>
    }

    <!-- Cumplido y anulación del soporte interno -->
    <app-cruce-financiero [viaje]="cruceViaje()" (cerrar)="cruceViaje.set(null)" (leido)="listaViajes.refrescar()" />

    <app-corregir-remesa [viaje]="corregirViaje()" (cerrar)="corregirViaje.set(null)" (cambiado)="actualizar()" (anular)="corregirViaje.set(null); asistenteViaje.set($event)" />
    <app-asistente-anulacion [viaje]="asistenteViaje()" [catalogos]="catalogos()" (cerrar)="asistenteViaje.set(null)" (cambio)="actualizar()" />

    <app-modal titulo="Remesas sin factura en el RNDC" [abierto]="!!sinFactura()" (cerrar)="sinFactura.set(null)" [ancho]="true">
      @if (sinFactura(); as filas) {
        <div class="sf-barra">
          <div class="segmentos" role="group" aria-label="Qué remesas mostrar">
            <button type="button" [class.activo]="!soloVencidas()" [attr.aria-pressed]="!soloVencidas()" (click)="soloVencidas.set(false)">Todas ({{ filas.length }})</button>
            <button type="button" [class.activo]="soloVencidas()" [attr.aria-pressed]="soloVencidas()" (click)="soloVencidas.set(true)">Vencidas ({{ totalVencidas() }})</button>
          </div>
          <p class="sutil">El atraso se cuenta en días hábiles, después de los 5 de plazo desde la entrega.@if (propiasSinFactura()) { No se incluyen {{ propiasSinFactura() }} de la propia empresa, que no llevan factura. }</p>
        </div>
        <div class="tabla-caja"><table class="tabla-movil">
          <thead><tr><th>Remesa</th><th>Cliente</th><th>Fecha de entrega</th><th class="num">Días de atraso</th><th>Estado</th></tr></thead>
          <tbody>
            @for (r of filasSinFactura(); track r.remesa) {
              <tr><td data-etiqueta="Remesa"><strong>{{ r.remesa }}</strong></td><td data-etiqueta="Cliente">{{ r.cliente }}</td><td data-etiqueta="Entrega">{{ fechaCorta(r.entrega) }}</td>
                <td data-etiqueta="Días de atraso" class="num">{{ r.atraso || '—' }}</td>
                <td data-etiqueta="Estado"><span class="chip" [class.error]="r.estado === 'vencida'" [class.alerta]="r.estado === 'porVencer'">{{ nombreEstadoSf[r.estado] }}</span></td></tr>
            } @empty { <tr><td colspan="5" class="vacio">No hay remesas para mostrar</td></tr> }
          </tbody></table></div>
      }
      <button pie type="button" (click)="copiarSinFactura()" [disabled]="!filasSinFactura().length">Copiar lista</button>
      <button pie type="button" class="primario" (click)="descargarSinFactura()" [disabled]="!filasSinFactura().length">Descargar Excel</button>
    </app-modal>

    <app-modal [titulo]="'Cumplir soporte interno ' + ($any(soporteCumplir()?.viaje)?.soporteInterno?.mc || '')" [abierto]="!!soporteCumplir()" (cerrar)="soporteCumplir.set(null)">
      @if (soporteCumplir(); as c) {
        <form id="form-cumplir-soporte" class="formulario" (ngSubmit)="cumplirSoporte()">
          <p class="sutil" style="grid-column:1/-1">Viaje N° {{ c.viaje.numero }} · {{ c.viaje.placa }} · {{ c.viaje.destino }}. El soporte queda como entregado (no va al RNDC).</p>
          <div class="campo"><label for="cs-lleg">Fecha de llegada</label><input id="cs-lleg" type="date" name="llegada" [(ngModel)]="c.llegada" required /></div>
          <div class="campo"><label for="cs-cant">Cantidad entregada (kg)</label><input id="cs-cant" type="number" min="0" name="cantidad" [(ngModel)]="c.cantidad" /></div>
          <div class="campo" style="grid-column:1/-1"><label for="cs-obs">Observaciones</label><input id="cs-obs" name="obs" maxlength="300" [(ngModel)]="c.observaciones" placeholder="Opcional" /></div>
        </form>
      }
      <ng-container pie><button type="button" (click)="soporteCumplir.set(null)">Cancelar</button>
        <button class="primario" type="submit" form="form-cumplir-soporte" [disabled]="trabajando()">Cumplir</button></ng-container>
    </app-modal>
    <app-modal [titulo]="(soporteAnular()?.soloCumplido ? 'Anular el cumplido del soporte ' : 'Anular soporte interno ') + ($any(soporteAnular()?.viaje)?.soporteInterno?.mc || '')" [abierto]="!!soporteAnular()" (cerrar)="soporteAnular.set(null)">
      @if (soporteAnular(); as a) {
        <form id="form-anular-soporte" class="formulario" style="grid-template-columns:1fr" (ngSubmit)="anularSoporte()">
          <p class="sutil">@if (a.soloCumplido) { El soporte vuelve a quedar por cumplir. } @else { El soporte queda anulado: su QR mostrará que ya no es válido. Después puede generar uno nuevo para el mismo viaje. }</p>
          <div class="campo"><label for="as-mot">Motivo</label><input id="as-mot" name="motivo" minlength="3" maxlength="300" required [(ngModel)]="a.motivo" placeholder="Ej.: placa equivocada, el viaje no se hizo…" /></div>
        </form>
      }
      <ng-container pie><button type="button" (click)="soporteAnular.set(null)">Cancelar</button>
        <button class="peligro" type="submit" form="form-anular-soporte" [disabled]="trabajando() || (soporteAnular()?.motivo || '').trim().length < 3">Anular</button></ng-container>
    </app-modal>

    <!-- Correo manual: manifiestos elegidos (sueltos o en un solo PDF) y adjuntos -->
    <app-modal [titulo]="correoManual()?.soportes ? 'Enviar soportes internos por correo' : 'Enviar manifiestos por correo'" [abierto]="!!correoManual()" (cerrar)="correoManual.set(null)">
      @if (correoManual(); as c) {
        <form id="form-correo-manual" class="formulario" style="grid-template-columns:1fr" (ngSubmit)="enviarCorreoManual()">
          <p class="sutil">{{ c.viajes.length }} {{ c.soportes ? 'soporte(s) interno(s)' : 'manifiesto(s)' }} elegido(s).</p>
          <div class="campo"><label for="cm-para">Para</label><input id="cm-para" name="para" [(ngModel)]="c.para" placeholder="correo@cliente.com, otro@cliente.com" required /></div>
          <div class="campo"><label for="cm-cc">Copia</label><input id="cm-cc" name="cc" [(ngModel)]="c.cc" /></div>
          <div class="campo"><label for="cm-as">Asunto</label><input id="cm-as" name="asunto" [(ngModel)]="c.asunto" /></div>
          <div class="campo"><label for="cm-tx">Mensaje</label><textarea id="cm-tx" name="texto" rows="4" [(ngModel)]="c.texto" placeholder="Opcional: si lo deja vacío va un saludo con la firma de la empresa"></textarea></div>
          @if (c.viajes.length > 1) { <label class="casilla"><input type="checkbox" name="unir" [(ngModel)]="c.unir" />Unir {{ c.soportes ? 'los soportes' : 'los manifiestos' }} en un solo PDF</label> }
          <div class="campo"><label for="cm-adj">Adjuntar archivos (opcional)</label><input id="cm-adj" type="file" multiple (change)="leerAdjuntosManual($event, c)" />
            @if (c.adjuntos.length) { <small>{{ c.adjuntos.length }} archivo(s) adjunto(s)</small> }</div>
        </form>
      }
      <ng-container pie><button type="button" (click)="correoManual.set(null)">Cancelar</button>
        <button class="primario" type="submit" form="form-correo-manual" [disabled]="trabajando() || !correoManual()?.para">Enviar</button></ng-container>
    </app-modal>

    <!-- Correos de un viaje -->
    <app-modal [titulo]="'Correos del viaje N° ' + (correosViaje()?.numero || '')" [abierto]="!!correosViaje()" (cerrar)="correosViaje.set(null)" [ancho]="true">
      <div class="tabla-caja" style="box-shadow:none"><table>
        <thead><tr><th>Fecha</th><th>Documento</th><th>Destinatarios</th><th>Estado</th><th></th></tr></thead>
        <tbody>@for (e of enviosViaje(); track e._id) {
          <tr><td><app-fecha-hora [fecha]="e.createdAt" /></td><td>{{ e.tipo === 'salida' ? 'Carta de salida' : 'Manifiesto PDF' }}</td>
            <td class="destinos">
              <details><summary>{{ e.destinatarios.length }} destinatario(s){{ e.cc?.length ? ' + ' + e.cc.length + ' CC' : '' }}</summary>
                <ul>@for (d of e.destinatarios; track d) { <li>{{ d }}</li> }@for (d of e.cc || []; track d) { <li>CC: {{ d }}</li> }</ul></details>
            </td>
            <td><span class="chip" [class]="claseCorreo(e.estado)">{{ textoCorreo(e.estado) }}</span> <span class="sutil">· {{ e.intentos }} intento(s)</span>
              @if (e.error) { <div class="error-correo" [class.reintento]="e.estado === 'pendiente'">{{ e.error }}</div> }</td>
            <td>@if (e.estado === 'error' || (e.estado === 'pendiente' && e.reintentarEn)) { <button class="pequeno" (click)="reintentar(e)" [disabled]="trabajando()">{{ e.estado === 'error' ? 'Reintentar' : 'Reintentar ya' }}</button> }</td></tr>
        } @empty { <tr><td colspan="5" class="vacio">Este viaje no tiene correos enviados. Revise que el cliente tenga destinatarios en Configuración → Correo.</td></tr> }</tbody>
      </table></div>
      <ng-container pie>
        <button type="button" (click)="correosViaje.set(null)">Cerrar</button>
        <button type="button" confirmar="Clic otra vez para enviar" (confirmado)="enviarDeNuevo(['manifiesto'])" [disabled]="trabajando()"
          title="Envía solo el PDF del manifiesto a los destinatarios del cliente"><app-icono nombre="enviar" [tam]="16" />Reenviar manifiesto</button>
        <button type="button" confirmar="Clic otra vez para enviar" (confirmado)="enviarDeNuevo(['salida'])" [disabled]="trabajando()"
          title="Envía solo la carta de salida a los destinatarios del cliente"><app-icono nombre="enviar" [tam]="16" />Reenviar carta de salida</button>
        <button type="button" class="primario" confirmar="Clic otra vez para enviar" (confirmado)="enviarDeNuevo()" [disabled]="trabajando()"><app-icono nombre="enviar" [tam]="16" />Reenviar ambos</button>
      </ng-container>
    </app-modal>

    <!-- Manifiesto y remesa sin registrar antes el viaje -->
    <app-modal titulo="Nuevo manifiesto y remesa" [abierto]="directoAbierto()" (cerrar)="directoAbierto.set(false)" [ancho]="true">
      @let d = directo();
      <p class="sutil" style="margin-top:0">Para cualquier vehículo y conductor, sin registrar antes el viaje. Al continuar podrá revisar todo y enviarlo al RNDC.</p>
      <form id="form-directo" class="secciones" (ngSubmit)="crearDirecto()">
        <fieldset><legend>Cliente y ruta</legend><div class="rejilla">
          <div class="campo"><label for="md-fecha">Fecha</label><input id="md-fecha" type="date" name="fecha" [(ngModel)]="d.fecha" required /></div>
          <div class="campo"><label for="md-cli">Cliente (remitente)</label>
            <select id="md-cli" name="cliente" [(ngModel)]="d.cliente" (ngModelChange)="d.tarifaRef = ''" required><option value="">Seleccione…</option>
              @for (c of clientes(); track c._id) { <option [value]="c._id">{{ c.nombre }}</option> }</select></div>
          <div class="campo"><label for="md-dest">Destino</label>
            <select id="md-dest" name="tarifa" [(ngModel)]="d.tarifaRef" (ngModelChange)="elegirTarifa($event)" [disabled]="!d.cliente"><option value="">Otro destino (escribir)</option>
              @for (t of tarifasDe(d.cliente); track t._id) { <option [value]="t._id">{{ t.destino }}</option> }</select></div>
          @if (!d.tarifaRef) {
            <div class="campo"><label for="md-dn">Nombre del destino</label><input id="md-dn" name="destino" [(ngModel)]="d.destino" required /></div>
            <app-municipio etiqueta="Municipio de destino" [(codigo)]="d.codDestino" />
          }
        </div></fieldset>
        <fieldset><legend>Vehículo y conductor</legend><div class="rejilla">
          <div class="campo"><label for="md-placa">Placa</label><input id="md-placa" name="placa" [(ngModel)]="d.placa" required maxlength="7" placeholder="ABC123" style="text-transform:uppercase" /></div>
          <app-buscar-tercero etiqueta="Conductor" rol="conductor" [(valor)]="d.conductor" />
          <div class="campo"><label for="md-rem">Remolque</label><input id="md-rem" name="remolque" [(ngModel)]="d.remolque" maxlength="7" placeholder="Opcional" style="text-transform:uppercase" /></div>
        </div></fieldset>
        <fieldset><legend>Carga y valores (COP)</legend><div class="rejilla">
          <div class="campo"><label for="md-peso">Cantidad cargada (kg)</label><input id="md-peso" type="number" min="0" name="peso" [(ngModel)]="d.pesoKg" /></div>
          <div class="campo"><label for="md-fl">Flete pactado</label><div class="moneda"><input id="md-fl" moneda name="flete" [(ngModel)]="d.flete" /></div></div>
          <div class="campo"><label for="md-an">Anticipo</label><div class="moneda"><input id="md-an" moneda name="anticipo" [(ngModel)]="d.anticipo" /></div></div>
        </div>
        <div class="campo" style="margin-top:14px"><label for="md-obs">Observaciones (van en el manifiesto)</label><input id="md-obs" name="obs" maxlength="200" [(ngModel)]="d.observaciones" /></div></fieldset>
      </form>
      <ng-container pie>
        <button type="button" (click)="directoAbierto.set(false)">Cancelar</button>
        <button class="primario" type="submit" form="form-directo" [disabled]="trabajando() || !d.cliente || !d.placa || !d.conductor">Continuar a revisión</button>
      </ng-container>
    </app-modal>

    <!-- Expedición: revisar, corregir y enviar -->
    <app-expedir-rndc [viajeId]="expedir()" [soloVer]="soloVer()" (cerrar)="cerrarExpedir()" (actualizado)="cargar()" />
    <!-- Errores de WhatsApp: qué pasó, cómo corregirlo y corrección ahí mismo -->
    <app-error-whatsapp [envios]="erroresWhatsapp()" (cerrar)="erroresWhatsapp.set([])" (corregido)="cargarCorreos(viajes())" />
    <!-- Datos del conductor que faltan para enviar por WhatsApp: celular válido y autorización -->
    <app-modal titulo="Completar datos para WhatsApp" [abierto]="!!datosWa()" (cerrar)="datosWa.set(null)">
      @if (datosWa(); as d) {
        <p>Para enviar {{ d.soporte ? 'el soporte' : 'el manifiesto' }} del viaje N° {{ d.numero }} por WhatsApp, el conductor debe tener un celular válido y haber autorizado recibir sus documentos por WhatsApp.</p>
        @if (!d.conductorId) {
          <div class="mensaje error">El viaje no tiene conductor. Elíjalo en «Expedir» o en Viajes y vuelva a intentarlo.</div>
        } @else {
          <dl class="datos-wa"><dt>Conductor</dt><dd>{{ d.nombre }}</dd></dl>
          <div class="campo"><label for="dw-cel">Celular del conductor (10 dígitos)</label>
            <input id="dw-cel" name="dwcel" inputmode="numeric" maxlength="13" [ngModel]="d.celular" (ngModelChange)="actualizarDatosWa({ celular: $event })" placeholder="3001234567" />
            @if (d.celular && !celularValidoWa(d.celular)) { <small class="error-correo">Debe ser un celular colombiano de 10 dígitos que empiece por 3.</small> }</div>
          @if (!d.autorizadoAntes) {
            <label class="casilla" style="margin-top:10px"><input type="checkbox" name="dwaut" [ngModel]="d.autorizo" (ngModelChange)="actualizarDatosWa({ autorizo: $event })" />
              El conductor me confirmó que acepta recibir sus documentos por WhatsApp</label>
          } @else { <p class="sutil">El conductor ya autorizó WhatsApp.</p> }
        }
      }
      <ng-container pie>
        <button type="button" (click)="datosWa.set(null)">Cancelar</button>
        @if (datosWa()?.conductorId) {
          <button type="button" [disabled]="trabajando() || !datosWaListos()" (click)="guardarDatosWa(false)">Guardar</button>
          <button type="button" class="primario" [disabled]="trabajando() || !datosWaListos()" (click)="guardarDatosWa(true)">Guardar y enviar</button>
        }
      </ng-container>
    </app-modal>

    <!-- Ver PDF del manifiesto o de la remesa -->
    <app-modal [titulo]="pdfVisto()?.titulo || ''" [abierto]="!!pdfVisto()" (cerrar)="cerrarPdf()" [ancho]="true">
      @if (pdfVisto(); as pv) {
        @if (pv.docs; as docs) {
          <div class="pestanas" role="tablist">
            @for (d of docs; track d.id) { <button type="button" role="tab" [class.activa]="pv.activa === d.id" [attr.aria-selected]="pv.activa === d.id" (click)="cambiarDoc(d.id)">{{ d.titulo }}</button> }
          </div>
        }
        @if (pv.cargando) { <div class="visor-pdf visor-cargando">Cargando…</div> }
        @else if (lienzoPdf && pv.url) { <app-pdf-lienzo [url]="pv.url" [nombre]="pdfNombre(pv)" /> }
        @else { <iframe class="visor-pdf" [src]="pv.seguro" [title]="pv.titulo"></iframe> }
      }
      <ng-container pie><button type="button" (click)="cerrarPdf()">Cerrar</button></ng-container>
    </app-modal>

    <!-- Cumplido -->
    <app-modal [titulo]="cumplirLote().length ? 'Cumplir ' + cumplirLote().length + ' viajes' : 'Cumplir viaje N° ' + (cumplirViaje()?.numero || '')" [abierto]="!!cumplirViaje()" (cerrar)="cerrarCumplido()" [ancho]="true">
      @if (cumplirLote().length) {
        <div class="mensaje info">Se cumplirán los viajes N° {{ numerosLote(cumplirLote()) }}. Cada remesa se cumple con su propia cantidad cargada.</div>
      }
      @if (cumplido(); as c) {
      <form id="form-cumplido" (ngSubmit)="cumplir()">
        @if (!cumplirLote().length && cumplirViaje(); as cv) {
          <div class="acciones" style="justify-content:flex-end;margin-bottom:8px"><button type="button" class="pequeno" (click)="verRemesa(cv, true)" title="Abre la remesa en otra pestaña: citas, tiempos pactados y horas para el cumplido">
            <app-icono nombre="ojo" [tam]="15" />Ver remesa {{ cv.remesa.numero }}</button></div>
        }
        @if (c.manifiesto.tipo === 'S') {
          <div class="mensaje info">Manifiesto suspendido: el RNDC pide que la remesa siga sin cumplir, así que solo se envía el cumplido del manifiesto.</div>
        } @else {
        <fieldset><legend>{{ cumplirLote().length ? 'Cumplido de las remesas' : 'Cumplido de la remesa ' + (cumplirViaje()?.remesa?.numero || '') }}</legend>
          <div class="formulario">
            <div class="campo"><label for="c-tipo">Tipo</label><select id="c-tipo" name="rtipo" [(ngModel)]="c.remesa.tipo"><option value="C">Cumplido normal</option><option value="S">Suspensión</option></select></div>
            @if (c.remesa.tipo === 'S') {
              <div class="campo"><label for="c-mot">Motivo de suspensión</label><select id="c-mot" name="rmot" [(ngModel)]="c.remesa.motivoSuspension">
                @for (m of entradas(catalogos()?.motivoSuspensionRemesa); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select></div>
            }
            @if (!cumplirLote().length) {
              <div class="campo"><label for="c-cant">Cantidad entregada (kg)</label><input id="c-cant" type="number" min="0" name="rcant" [(ngModel)]="c.remesa.cantidadEntregada" /></div>
            } @else {
              <label class="casilla ancho"><input type="checkbox" name="ufv" [(ngModel)]="c.usarFechaViaje" />Usar la fecha de cada viaje para el cargue y el descargue (solo se eligen las horas)</label>
            }
            <div class="tiempos ancho">
            @for (m of momentos; track m[0]) {
              <div class="campo"><label [for]="'c-' + m[0]">{{ m[1] }}</label>
                <div class="acciones" style="flex-wrap:nowrap">@if (!(cumplirLote().length && c.usarFechaViaje)) { <input [id]="'c-' + m[0]" type="date" [name]="m[0] + 'f'" [(ngModel)]="c.remesa[m[0]].fecha" required /> }
                <input type="time" [name]="m[0] + 'h'" [(ngModel)]="c.remesa[m[0]].hora" required [attr.aria-label]="'Hora ' + m[1]" /></div></div>
            }
            </div>
          </div>
          @if (propuesta(); as pr) { <p class="sutil">Tiempos propuestos {{ pr.conGps ? 'con el GPS de Sur Track' : 'según las citas y la ruta' }}: revíselos y corrija lo que no coincida.</p> }
        </fieldset>
        }
        <fieldset style="margin-top:14px"><legend>{{ cumplirLote().length ? 'Cumplido de los manifiestos' : 'Cumplido del manifiesto ' + (cumplirViaje()?.manifiesto?.numero || '') }}</legend>
          <div class="formulario">
            <div class="campo"><label for="m-tipo">Tipo</label><select id="m-tipo" name="mtipo" [(ngModel)]="c.manifiesto.tipo"><option value="C">Cumplido normal</option><option value="S">Suspensión</option></select></div>
            @if (c.manifiesto.tipo === 'S') {
              <div class="campo"><label for="m-mot">Motivo de la suspensión</label><select id="m-mot" name="mmot" [(ngModel)]="c.manifiesto.motivoSuspension" required><option value="">Elija…</option>
                @for (m of entradas(catalogos()?.motivoSuspensionManifiesto); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select></div>
              <div class="campo"><label for="m-con">Consecuencia</label><select id="m-con" name="mcon" [(ngModel)]="c.manifiesto.consecuencia" required><option value="">Elija…</option>
                @for (m of entradas(catalogos()?.consecuenciaSuspension); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select></div>
            }
            <div class="campo"><label for="m-ent">Entrega de documentos</label><input id="m-ent" type="date" name="ment" [(ngModel)]="c.manifiesto.fechaEntregaDocumentos" required /></div>
            <div class="campo"><label for="m-adc">Adicional por demora en el cargue</label><div class="moneda"><input id="m-adc" moneda name="madc" [(ngModel)]="c.manifiesto.adicionalCargue" /></div></div>
            <div class="campo"><label for="m-ads">Adicional por demora en el descargue</label><div class="moneda"><input id="m-ads" moneda name="mads" [(ngModel)]="c.manifiesto.adicionalDescargue" /></div></div>
            <div class="campo"><label for="m-add">Otro valor adicional al flete</label><div class="moneda"><input id="m-add" moneda name="madd" [(ngModel)]="c.manifiesto.adicionalFlete" /></div></div>
            @if (+c.manifiesto.adicionalFlete) {
              <div class="campo"><label for="m-mad">Motivo del valor adicional</label><select id="m-mad" name="mmad" [(ngModel)]="c.manifiesto.motivoAdicional" required><option value="">Elija…</option>
                @for (m of entradas(catalogos()?.motivoValorAdicional); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select></div>
            }
            <div class="campo"><label for="m-desc">Descuento al flete</label><div class="moneda"><input id="m-desc" moneda name="mdesc" [(ngModel)]="c.manifiesto.descuento" /></div></div>
            @if (+c.manifiesto.descuento) {
              <div class="campo"><label for="m-mde">Motivo del descuento</label><select id="m-mde" name="mmde" [(ngModel)]="c.manifiesto.motivoDescuento" required><option value="">Elija…</option>
                @for (m of entradas(catalogos()?.motivoDescuento); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select></div>
            }
            <div class="campo"><label for="m-sob">Sobreanticipo</label><div class="moneda"><input id="m-sob" moneda name="msob" [(ngModel)]="c.manifiesto.sobreanticipo" /></div></div>
            <div class="campo"><label for="m-fop">Retención FOPAT</label><output id="m-fop">{{ textoFopat(c.manifiesto) }}</output><small>La calcula el sistema: 0,1 % del valor a pagar.</small></div>
            <div class="campo ancho"><label for="m-obs">Observaciones</label><input id="m-obs" name="mobs" maxlength="200" [(ngModel)]="c.manifiesto.observaciones" /></div>
          </div>
        </fieldset>
      </form>
      }
      <ng-container pie>
        <button type="button" (click)="cerrarCumplido()">Cancelar</button>
        <button class="primario" type="submit" form="form-cumplido" [disabled]="trabajando()">{{ trabajando() ? 'Enviando…' : cumplirLote().length ? 'Cumplir ' + cumplirLote().length + ' viajes' : 'Enviar cumplidos' }}</button>
      </ng-container>
    </app-modal>

    <!-- Anulación -->
    <app-modal [titulo]="anularLote().length ? 'Anular ' + anularLote().length + ' viajes en el RNDC' : 'Anular en el RNDC'" [abierto]="!!anularViaje()" (cerrar)="cerrarAnular()">
      @if (anularLote().length) { <div class="mensaje info">Viajes N° {{ numerosLote(anularLote()) }}. Se usan el mismo motivo y las mismas observaciones para todos.</div> }
      @let a = anulacion();
      <form id="form-anular" class="formulario" style="grid-template-columns:1fr" (ngSubmit)="anular()">
        <div class="campo"><label for="a-doc">Documento</label>
          <select id="a-doc" name="doc" [(ngModel)]="a.documento" (ngModelChange)="a.motivo = ''">
            @for (d of documentosAnulables(); track d[0]) { <option [value]="d[0]">{{ d[1] }}</option> }
          </select></div>
        <div class="campo"><label for="a-mot">{{ a.documento === 'ambos' ? 'Motivo del manifiesto' : 'Motivo' }}</label>
          <select id="a-mot" name="mot" [(ngModel)]="a.motivo" required><option value="">Seleccione…</option>
            @for (m of motivos(a.documento); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select>
          @if (a.documento === 'ambos') {
            <label for="a-motr" class="sub">Motivo de la remesa</label>
            <select id="a-motr" name="motr" [(ngModel)]="a.motivoRemesa" required><option value="">Seleccione…</option>
              @for (m of motivos('remesa'); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select>
            <small>Se anula primero el manifiesto y luego la remesa, en el orden que exige el RNDC.</small>
          }
          @if ((a.documento === 'manifiesto' || a.documento === 'ambos') && catalogos()?.motivosReemplazo.includes(a.motivo)) {
            <small>Se marcará como reemplazo: al volver a enviar, el nuevo manifiesto conserva el número con un punto al final ({{ anularViaje()?.manifiesto?.numero }}.) e indica cuál reemplaza (manual RNDC 8.9.2).</small>
          }</div>
        <div class="campo"><label for="a-obs">Observaciones</label><textarea id="a-obs" name="obs" maxlength="200" [(ngModel)]="a.observaciones" required></textarea></div>
        <div class="mensaje alerta">La anulación queda registrada en el RNDC y no se puede deshacer. @if (a.documento !== 'remesa') { {{ textoTope }} }</div>
      </form>
      <ng-container pie>
        <button type="button" (click)="cerrarAnular()">Cancelar</button>
        <button class="peligro" type="submit" form="form-anular" [disabled]="trabajando() || !a.motivo || !a.observaciones || (a.documento === 'ambos' && !a.motivoRemesa)">{{ trabajando() ? 'Anulando…' : anularLote().length ? 'Anular ' + anularLote().length + ' viajes' : a.documento === 'ambos' ? 'Anular ambos' : 'Anular' }}</button>
      </ng-container>
    </app-modal>`,
  styles: [`
    .tiempos { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr)); gap: 14px 18px; }
    .tiempos .acciones { gap: 8px; } .tiempos input[type=date] { flex: 1 1 128px; min-width: 0; padding-inline: 10px; } .tiempos input[type=time] { flex: 0 0 130px; min-width: 0; padding-inline: 10px; }
    .seguros { margin: 0 0 14px; padding: 12px 14px; border: 1px solid var(--ambar-borde, #f5c46b); border-left-width: 4px; border-radius: 12px; background: var(--ambar-claro, #fff6e0); }
    .seguros.vencidos { border-color: var(--rojo, #d92d20); background: var(--rojo-claro, #fdecea); }
    .seguros ul { margin: 8px 0 0; padding-left: 18px; display: grid; gap: 4px; }
    .seguros li.vencido { color: var(--rojo-texto, #b42318); }

    .soporte-filtros { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; margin: -6px 0 12px; }
    .soporte-filtros p { margin: 0; flex: 1 1 380px; }
    td.celda-acciones { white-space: nowrap; }
    @media (min-width: 761px) {
      td.celda-acciones { width: 1%; }
      .compacta { font-size: 13px; }
      .compacta th, .compacta td { padding: 8px 5px; }
      .compacta th:first-child, .compacta td:first-child { padding-left: 10px; } .compacta th:last-child, .compacta td:last-child { padding-right: 8px; }
      .compacta .chip { font-size: 11.5px; padding: 1px 6px; } .compacta .chip::before { display: none; }
      .fila-compacta { gap: 4px; }
    }
    .fila-compacta { gap: 6px; justify-content: flex-end; }
    .cuatro { display: grid; grid-template-columns: repeat(2, max-content); gap: 4px; }
    .cuatro button { min-height: 28px; padding: 2px 6px; font-size: 12px; gap: 4px; justify-content: flex-start; }
    .cuatro.con-ver { grid-template-columns: repeat(3, max-content); }
    .cuatro .ver { grid-row: span 2; flex-direction: column; justify-content: center; gap: 2px; padding: 2px 8px; }
    .cuatro .por-atender { border-color: var(--primario-borde); background: color-mix(in srgb, var(--primario) 16%, var(--gris-0)); }
    .linea-doc { display: flex; align-items: center; gap: 6px; }
    .etiquetas { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
    .radicados { font-size: 12.5px; line-height: 1.35; margin-top: 2px; white-space: nowrap; }
    label.sub { margin-top: 10px; }
    .visor-cargando { display: grid; place-items: center; color: var(--gris-5); }
    .visor-pdf { width: 100%; height: 70vh; border: 1px solid var(--gris-2); border-radius: var(--radio); background: var(--gris-1); }
    .secciones { display: flex; flex-direction: column; gap: 14px; }
    .resumen-revision { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 10px; min-height: 24px; }
    .fila-revision td { border-top: 0; }
    .pendientes-correo { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; margin-bottom: 12px; }
    .destinos { max-width: 240px; font-size: 13px; }
    .destinos summary { color: var(--gris-7); }
    .destinos ul { margin: 6px 0 0; padding-left: 16px; font-size: 12.5px; color: var(--gris-5); word-break: break-all; }
    .error-correo { margin-top: 4px; font-size: 12.5px; color: var(--rojo-texto); max-width: 360px; }
    .error-correo.reintento { color: var(--gris-7); }
    .datos-wa { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 8px 0 12px; }
    .datos-wa dt { color: var(--gris-5); } .datos-wa dd { margin: 0; font-weight: 600; }
    .verificado { display: inline-flex; color: var(--verde, #1f8a4c); }
    .chip-boton { border: 0; background: none; padding: 0; min-height: 0; cursor: pointer; }
    .rejilla { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px 16px; align-items: start; }
    .rejilla .campo > label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    @media (max-width: 760px) {
      .fila-compacta { flex-wrap: nowrap !important; align-items: stretch; }
      .fila-compacta > button { flex: 1; min-height: 40px; }
      .cuatro, .cuatro.con-ver { flex: 1; grid-template-columns: 1fr 1fr; gap: 8px; } .cuatro .ver { grid-row: auto; grid-column: span 2; flex-direction: row; gap: 6px; } .cuatro button { min-height: 40px; justify-content: center; font-size: 13.5px; }
      .fila-compacta app-menu-fila { width: 44px; }
      .linea-doc, .etiquetas { justify-content: flex-end; } td[data-etiqueta="Correo"] .chip { margin-left: auto; }
    }
    @media (max-width: 760px) { .rejilla { grid-template-columns: 1fr; } }
  `],
})
export class Manifiestos {
  readonly momento = momentoViaje;   // hora exacta de la última acción del viaje, debajo de su fecha
  private sanitizer = inject(DomSanitizer);
  private api = inject(Api);
  readonly avisos = inject(Avisos);
  private clave = inject(RndcClave);
  readonly pestana = signal<Pestana>('pendientes');
  // Listas por páginas desde el servidor: viajes de la pestaña, envíos al RNDC y correos.
  // Los filtros se conservan al cambiar de página; al filtrar se vuelve a la primera.
  readonly listaViajes = new ListaServidor<Viaje>({
    pedir: (p) => this.api.get<any>('/viajes', { ...FILTROS[this.pestana() as PestanaViajes], ...this.filtrosViajes(), historico: 0, ...this.filtroSoporte(), extras: ['manifestados', 'cumplidos'].includes(this.pestana()) ? 1 : '', ...p }),
    items: (r) => r.viajes,
    alCargar: (r) => { this.cargarCorreos(r.viajes); if (this.pestana() === 'pendientes') this.revisar(r.viajes); },
    alError: (e) => this.avisos.error(e),
  });
  // Envíos al RNDC: el texto se busca en el servidor (referencia, mensaje, radicado, usuario o proceso)
  readonly listaHist = new ListaServidor<any>({
    pedir: (p) => this.api.get<any>('/rndc/transacciones', { ...p, q: this.texto().trim(), procesos: this.procesosQueCoinciden(),
      ok: this.resultadoHist() === 'ok' ? 1 : this.resultadoHist() === 'error' ? 0 : '' }),
    alError: (e) => this.avisos.error(e),
  });
  readonly listaCorreos = new ListaServidor<any>({
    pedir: (p) => this.api.get<any>('/correo/envios', { ...p, q: this.texto().trim(), estado: this.filtroCorreo() }),
    alError: (e) => this.avisos.error(e),
  });
  readonly viajes = this.listaViajes.items;
  readonly total = this.listaViajes.total;
  readonly cargando = this.listaViajes.cargando;
  readonly trabajando = signal(false);
  // Acción de una fila: solo se bloquean los botones de esa fila. Con varios viajes se bloquea además la barra.
  readonly filasOcupadas = signal<ReadonlySet<string>>(new Set());
  filaOcupada(id: string) { return this.filasOcupadas().has(id); }
  private async enFilas(ids: string[], fn: () => Promise<void>) {
    const varios = ids.length !== 1;
    this.filasOcupadas.update((x) => new Set([...x, ...ids]));
    if (varios) this.trabajando.set(true);
    try { await fn(); } finally {
      this.filasOcupadas.update((x) => { const n = new Set(x); for (const id of ids) n.delete(id); return n; });
      if (varios) this.trabajando.set(false);
    }
  }
  readonly seleccion = signal(new Set<string>());
  readonly todos = computed(() => this.viajes().length > 0 && this.seleccion().size === this.viajes().length);
  readonly catalogos = signal<any>(null);
  readonly procesos = computed(() => this.catalogos()?.procesos || {});
  readonly ambiente = signal('');
  readonly expedir = signal<string | null>(null);
  readonly soloVer = signal(false);
  ver(id: string) { this.soloVer.set(true); this.expedir.set(id); }
  // Al abrir se consultó la placa: la revisión de esa fila se actualiza con lo que respondió el RNA
  cerrarExpedir() {
    const v = this.viajes().find(x => x._id === this.expedir()); this.expedir.set(null);
    if (v && !this.soloVer() && this.pestana() === 'pendientes') this.revisar([v]);
  }
  abrirExpedir(id: string) { this.soloVer.set(false); this.expedir.set(id); }
  // Correos de documentos
  // Filtros: los de las listas de viajes van al servidor; los de Correos e Historial, sobre lo cargado
  filtro = { desde: '', hasta: '', cliente: '', q: '' };
  readonly texto = signal('');
  readonly resultadoHist = signal('');
  readonly clientesFiltro = signal<any[]>([]);
  // Códigos de proceso del RNDC cuyo nombre contiene lo escrito (p. ej. «manifiesto»), para buscarlos en el servidor
  private procesosQueCoinciden() {
    const t = this.texto().trim().toLocaleLowerCase('es');
    if (!t) return '';
    return Object.entries(this.procesos()).filter(([, n]) => String(n).toLocaleLowerCase('es').includes(t)).map(([c]) => c).join(',');
  }
  // Al escribir se espera a que se deje de teclear antes de buscar
  readonly buscarTexto = conPausa(() => this.cargar());
  private filtrosViajes() {
    const f: Record<string, string> = Object.fromEntries(Object.entries(this.filtro).filter(([, v]) => v));
    // El estado elegido afina el de la pestaña (p. ej. «Por enviar» → solo los que ya tienen remesa)
    const e = this.estadoFiltro();
    if (e && ['pendientes', 'anulados'].includes(this.pestana())) f['estado'] = e;
    if (this.plazo() && this.pestana() === 'manifestados') f['plazoRndc'] = this.plazo();
    if (this.facturaFiltro() && this.pestana() === 'cumplidos') f['factura'] = this.facturaFiltro();
    return f;
  }
  limpiarFiltros() { this.filtro = { desde: '', hasta: '', cliente: '', q: '' }; this.periodo.set('todos'); this.estadoFiltro.set(''); this.soporteEstado.set(''); this.plazo.set(''); this.facturaFiltro.set(''); this.cargar(); }

  // ── Periodo (como en Viajes). «Todos» es el inicial: lo pendiente de días anteriores no se esconde ──
  readonly periodos: [PeriodoM, string][] = [['todos', 'Todos'], ['hoy', 'Hoy'], ['ayer', 'Ayer'], ['semana', '7 días'], ['mes', 'Este mes'], ['rango', 'Rango']];
  readonly periodo = signal<PeriodoM>('todos');
  elegirPeriodo(p: PeriodoM) {
    this.periodo.set(p);
    const hoy = hoyIso();
    if (p === 'todos') this.filtro = { ...this.filtro, desde: '', hasta: '' };
    if (p === 'hoy') this.filtro = { ...this.filtro, desde: hoy, hasta: hoy };
    if (p === 'ayer') { const a = diasAtras(1); this.filtro = { ...this.filtro, desde: a, hasta: a }; }
    if (p === 'semana') this.filtro = { ...this.filtro, desde: diasAtras(6), hasta: hoy };
    if (p === 'mes') this.filtro = { ...this.filtro, desde: inicioMesIso(), hasta: hoy };
    if (p !== 'rango') this.cargar();
  }
  // ── Estado: opciones según la pestaña (el soporte interno usa su propio estado) ──
  readonly estadoFiltro = signal('');
  readonly estadosPestana = computed<[string, string][]>(() => ({
    pendientes: [['', 'Todos'], ['registrado', 'Sin remesa'], ['remesa', 'Remesa aceptada, falta manifiesto']],
    anulados: [['', 'Todos'], ['registrado', 'Sin remesa vigente'], ['remesa', 'Con remesa vigente']],
    soporte: this.estadosSoporte,
  } as Record<string, [string, string][]>)[this.pestana()] || [['', 'Todos']]);
  readonly enviosPorViaje = signal<Map<string, any[]>>(new Map());
  readonly filtroCorreo = signal('');
  readonly correosViaje = signal<Viaje | null>(null);
  readonly enviosViaje = computed(() => this.enviosPorViaje().get(this.correosViaje()?._id || '') || []);
  // Los soportes llevan los mismos correos que los manifiestos (documento y carta de salida)
  readonly conCorreo = computed(() => ['manifestados', 'cumplidos', 'soporte'].includes(this.pestana()));
  readonly pendientesCorreo = signal(0);
  // Manifiesto directo (sin registrar antes el viaje)
  private auth = inject(Auth);
  readonly puedeCrear = this.auth.tiene(P.VIAJES_REGISTRAR);
  // «Verificar en RNDC»: consulta si el manifiesto ya se cumplió en el portal. Solo quien opera el RNDC.
  readonly puedeVerificarRndc = this.auth.tiene(P.RNDC_OPERAR);
  readonly puedeEnviar = this.auth.tiene(P.RNDC_OPERAR) || this.auth.tiene(P.CONFIG_GESTIONAR);
  readonly verificandoRndc = signal<ReadonlySet<string>>(new Set());
  async verificarRndc(v: Viaje) {
    if (!this.puedeVerificarRndc || this.verificandoRndc().has(v._id)) return;
    const clave = await this.clave.obtener();
    if (!clave) return;
    this.verificandoRndc.update(x => new Set([...x, v._id]));
    try {
      const url = `/rndc/viajes/${v._id}/verificar-cumplido`;
      let r = await this.api.post<any>(url, { clave });
      // El RNDC está lento: la consulta sigue en el servidor y aquí se espera el resultado (hasta 5 minutos)
      for (let i = 0; r?.enCurso && i < 100; i++) { await new Promise(ok => setTimeout(ok, 3000)); r = await this.api.get<any>(`${url}/${r.trabajo}`); }
      if (r?.enCurso) { this.avisos.mostrar('El RNDC no terminó de responder. Vuelva a verificar en unos minutos.', 'error'); return; }
      const m = v.manifiesto.numero;
      if (r.consultaCumplido?.alerta) this.avisos.mostrar(r.consultaCumplido.alerta, 'error', 9000);
      else if (r.resultado === 'anulado') this.avisos.mostrar(`El manifiesto ${m} está anulado en el RNDC: pasó a «Anulados»`, 'info', 8000);
      else if (r.resultado === 'cumplido') this.avisos.ok(r.cambio ? `El manifiesto ${m} ya estaba cumplido en el RNDC: quedó cumplido aquí (radicado ${r.cumplidoManifiesto.radicado})` : `El manifiesto ${m} está cumplido en el RNDC`);
      else if (r.resultado === 'parcial') this.avisos.mostrar(`En el RNDC está cumplida la remesa, pero falta el cumplido del manifiesto ${m}`, 'info', 8000);
      else this.avisos.mostrar(`El manifiesto ${m} todavía no está cumplido en el RNDC`, 'info');
      if (r.cambio) this.actualizar();
      else this.viajes.update(l => l.map(x => x._id === v._id ? { ...x, consultaCumplido: r.consultaCumplido } : x));
    } catch (e: any) {
      this.revisarClave([e?.error?.error]);
      this.avisos.error(e);
    } finally { this.verificandoRndc.update(x => { const n = new Set(x); n.delete(v._id); return n; }); }
  }
  readonly directoAbierto = signal(false);
  readonly directo = signal<any>({});
  readonly clientes = signal<any[]>([]);
  readonly tarifas = signal<any[]>([]);
  readonly cumplirViaje = signal<Viaje | null>(null);
  readonly cumplido = signal<any>(null);
  readonly anularViaje = signal<Viaje | null>(null);
  readonly anulacion = signal<any>({ documento: 'manifiesto', motivo: '', observaciones: '' });
  readonly momentos: [string, string][] = [['llegadaCargue', 'Llegada al cargue'], ['entradaCargue', 'Entrada al cargue'], ['salidaCargue', 'Salida del cargue'],
    ['llegada', 'Llegada al descargue'], ['entrada', 'Entrada al descargue'], ['salida', 'Salida del descargue']];
  readonly propuesta = signal<{ tiempos: Record<string, { fecha: string; hora: string }>; conGps: boolean; fopatAplica: boolean; flete?: number } | null>(null);
  textoFopat(m: any) {
    if (this.cumplirLote().length) return 'La de cada viaje';
    const p = this.propuesta();
    if (!p) return 'Se calcula al enviar';
    if (!p.fopatAplica) return 'No aplica a este vehículo';
    if (p.flete === undefined) return 'Aplica: se calcula al enviar';
    const n = (x: any) => Math.round(Number(x) || 0);
    const valor = p.flete + n(m.adicionalCargue) + n(m.adicionalDescargue) + n(m.adicionalFlete) - n(m.descuento);
    return `$ ${Math.round(Math.max(0, valor) * 0.001).toLocaleString('es-CO')}`;
  }

  // Cambios de otros usuarios: la pantalla se actualiza sola
  // (se queda en la página que se está viendo)
  private enVivo = inject(EnVivo).al(['viajes', 'rndc', 'correo', 'whatsapp', 'maestros'], () => this.actualizar());

  // Vista fija desde el menú (Soporte interno, Envíos al RNDC, Correos); vacía = Manifiestos con sus pestañas
  readonly vista = input<'' | 'soporte' | 'historial' | 'correos'>('');
  private static readonly VISTAS: Record<string, [string, string]> = {
    '': ['Manifiestos', 'Expida las remesas y los manifiestos, cumpla y anule. Si el RNDC rechaza algo, corríjalo y reenvíe. Los viajes sin manifiesto están en la pestaña «Soporte interno».'],
    soporte: ['Soporte interno', 'Viajes que no van al RNDC. Cada uno lleva su soporte interno (MC/RC) con un código QR que cualquiera puede escanear para comprobar que es válido.'],
    historial: ['Envíos al RNDC', 'Todo lo que la plataforma ha enviado al RNDC y lo que respondió: útil para revisar rechazos y radicados.'],
    correos: ['Correos de manifiestos', 'Envío de manifiestos y cartas de salida a los clientes: por aprobar, enviados y con error.'],
  };
  readonly titulo = computed(() => Manifiestos.VISTAS[this.vista() || ''][0]);
  readonly descripcion = computed(() => Manifiestos.VISTAS[this.vista() || ''][1]);

  // Pestaña inicial por la dirección (?abrir=soporte)
  readonly abrir = input<string>('');
  // Desde el asistente (?mostrar=vencidos | porVencer | sinFactura | cupo). Se quita de la dirección para poder pedirlo otra vez
  readonly mostrar = input<string>('');
  private router = inject(Router);
  ngOnInit() {
    if (this.vista()) this.pestana.set(this.vista() as Pestana);
    else if (['pendientes', 'manifestados', 'cumplidos', 'anulados', 'soporte'].includes(this.abrir())) this.pestana.set(this.abrir() as Pestana);
    if (!['vencidos', 'porVencer'].includes(this.mostrar())) this.cargar();   // esas dos cargan su propia lista
  }

  private atenderMostrar(ver: string) {
    if (ver === 'vencidos' || ver === 'porVencer') { this.plazo.set(''); this.verPlazo(ver); }
    else if (ver === 'sinFactura') this.verSinFactura();
    else if (ver === 'cupo' && !this.cupoAbierto()) this.alternarCupo();
    this.router.navigate([], { queryParams: { mostrar: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  constructor() {
    effect(() => { const cual = this.mostrar(); if (cual && !this.vista()) untracked(() => this.atenderMostrar(cual)); });
    this.api.get<any[]>('/maestros/clientes').then(c => this.clientesFiltro.set(c)).catch(() => {});
    this.api.get('/rndc/catalogos').then(c => this.catalogos.set(c)).catch(() => {});
    this.api.get<any>('/rndc/config').then(c => this.ambiente.set(c.ambiente)).catch(() => {});
    this.api.get<any>('/whatsapp/estado').then(c => this.whatsappActivo.set(!!c.activo)).catch(() => {});
  }

  ir(p: Pestana) {
    this.pestana.set(p); this.seleccion.set(new Set()); this.texto.set(''); this.buscarTexto.cancelar(); this.estadoFiltro.set(''); this.soporteEstado.set(''); this.plazo.set(''); this.facturaFiltro.set('');
    this.listaViajes.limpiar(); this.listaHist.limpiar(); this.listaCorreos.limpiar();
    this.cargar();
  }

  // ── Semáforo del RNDC: manifiestos sin cumplir frente al límite del 20 % ──
  readonly puedeVerSemaforo = this.auth.tiene(P.RNDC_OPERAR) || this.auth.tiene(P.RNDC_CONSULTAR);
  readonly semaforo = signal<SemaforoRndc | null>(null);
  readonly plazo = signal<'' | 'vencidos' | 'porVencer'>('');
  readonly nombreNivel = { verde: 'Normal', amarillo: 'Precaución', rojo: 'Riesgo de bloqueo' };
  readonly anchoSemaforo = computed(() => { const s = this.semaforo(); return s ? Math.min(100, (s.porcentaje / s.limite) * 100) : 0; });
  readonly valorCupo = computed(() => { const s = this.semaforo(); return s ? Math.min(s.limite, s.porcentaje) : 0; });
  readonly cargandoCupo = signal(false);
  async cargarSemaforo(avisar = false) {
    if (!this.puedeVerSemaforo || this.vista()) return;
    this.cargandoCupo.set(true);
    try { this.semaforo.set(await this.api.get<SemaforoRndc>('/rndc/alertas')); } catch (e) { if (avisar) this.avisos.error(e); } finally { this.cargandoCupo.set(false); }
  }
  // Remesas cumplidas sin factura en el RNDC (MAN025): estimado con la consulta diaria o la del botón «Actualizar»
  readonly min = Math.min;
  readonly nivelCupo = computed<NivelCupo | undefined>(() => {
    const s = this.semaforo(); const f = s?.facturas?.consultado ? s.facturas.nivel : undefined;
    return (['rojo', 'amarillo', 'verde'] as const).find(n => s?.nivel === n || f === n);
  });
  cuando = (f: string) => new Date(f).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
  readonly consultandoFacturas = signal(false);
  async actualizarCupo() {
    if (this.consultandoFacturas()) return;
    this.consultandoFacturas.set(true);
    try {
      if (this.semaforo()?.facturas?.claveGuardada) await this.api.post('/rndc/facturas-remesa/actualizar', {});
      // El servidor consulta en segundo plano: se pregunta por el avance hasta que termine (máximo 4 minutos)
      for (let i = 0; i < 80 && !this.destruida; i += 1) {
        await this.cargarSemaforo(!i);
        if (!this.semaforo()?.facturas?.actualizando) break;
        await new Promise(r => setTimeout(r, 3000));
      }
    } catch (e) { this.avisos.error(e); } finally { this.consultandoFacturas.set(false); }
  }
  private destruida = false;
  ngOnDestroy() { this.destruida = true; }
  readonly sinFactura = signal<RemesaSinFactura[] | null>(null);
  readonly propiasSinFactura = signal(0);
  readonly soloVencidas = signal(false);
  readonly nombreEstadoSf = { vencida: 'Vencida', porVencer: 'Vence pronto', enPlazo: 'En plazo' };
  readonly totalVencidas = computed(() => (this.sinFactura() || []).filter(r => r.estado === 'vencida').length);
  readonly filasSinFactura = computed(() => (this.sinFactura() || []).filter(r => !this.soloVencidas() || r.estado === 'vencida'));
  fechaCorta = (f: string) => f.split('-').reverse().join('/');
  async verSinFactura() {
    try { const { filas, propias } = await this.api.get<{ filas: RemesaSinFactura[]; propias?: number }>('/rndc/facturas-remesa'); this.propiasSinFactura.set(propias || 0); this.soloVencidas.set(false); this.cupoAbierto.set(false); this.sinFactura.set(filas); }
    catch (e) { this.avisos.error(e); }
  }
  // Separado por tabulaciones: se pega como tabla en Excel o en un correo
  async copiarSinFactura() {
    const filas = this.filasSinFactura();
    const texto = [['Remesa', 'Cliente', 'Fecha de entrega', 'Días hábiles de atraso', 'Estado'], ...filas.map(r => [r.remesa, r.cliente, this.fechaCorta(r.entrega), r.atraso, this.nombreEstadoSf[r.estado]])]
      .map(f => f.join('\t')).join('\n');
    try { await navigator.clipboard.writeText(texto); this.avisos.ok(`Lista copiada: ${filas.length} remesa(s)`); } catch { this.avisos.mostrar('No se pudo copiar: use «Descargar Excel»', 'error'); }
  }
  descargarSinFactura() {
    this.api.descargar('/rndc/facturas-remesa', { formato: 'xlsx', solo: this.soloVencidas() ? 'vencidas' : 'todas' }, 'remesas_sin_factura.xlsx').catch(e => this.avisos.error(e));
  }
  // Panel flotante del botón «Cupo RNDC»: se cierra con otro clic, afuera o con Escape
  readonly cupoAbierto = signal(false);
  private readonly botonCupo = viewChild<ElementRef<HTMLButtonElement>>('botonCupo');
  alternarCupo() { this.cupoAbierto.update(x => !x); if (this.cupoAbierto()) this.cargarSemaforo(); }
  @HostListener('document:mousedown', ['$event']) alPulsarFuera(e: Event) {
    if (this.cupoAbierto() && !(e.target as Element)?.closest?.('.cupo-rndc')) this.cupoAbierto.set(false);
  }
  @HostListener('document:keydown.escape') alEscape() {
    if (this.cupoAbierto()) { this.cupoAbierto.set(false); this.botonCupo()?.nativeElement.focus(); }
  }
  // Deja en «Manifestados» solo los vencidos o por vencer (otro clic lo quita). Limpia los demás filtros para no esconder ninguno.
  verPlazo(p: 'vencidos' | 'porVencer') {
    const nuevo = this.plazo() === p ? '' : p;
    this.cupoAbierto.set(false);
    this.filtro = { desde: '', hasta: '', cliente: '', q: '' }; this.periodo.set('todos');
    this.pestana.set('manifestados'); this.seleccion.set(new Set()); this.estadoFiltro.set(''); this.soporteEstado.set('');
    this.plazo.set(nuevo); this.facturaFiltro.set(''); this.listaViajes.limpiar(); this.cargar();
  }
  // Factura de la remesa en «Cumplidos» (la lee el servidor del RNDC una vez al día)
  readonly facturaFiltro = signal<FiltroFactura>('');
  readonly textoFactura = { con: 'Con factura', sin: 'Sin factura', vencida: 'Sin factura', sinConsultar: 'Factura sin leer', propia: 'No lleva factura' };
  readonly claseFactura = { con: 'ok', sin: 'alerta', vencida: 'error', sinConsultar: '', propia: '' };
  readonly tituloFactura = { con: 'Factura registrada en el RNDC para esta remesa', sin: 'La remesa todavía no tiene factura en el RNDC',
    vencida: 'Sin factura y ya pasaron los 5 días hábiles: cuenta para el MAN025', sinConsultar: 'La factura de esta remesa aún no se ha leído del RNDC', propia: 'Remesa de la propia empresa: no se factura' };
  facturaDe(v: Viaje) { return ((v as any).facturaRndc || null) as { estado: 'con' | 'sin' | 'vencida' | 'sinConsultar' | 'propia'; numero: string } | null; }
  // Segunda barra del «Cupo RNDC»: abre «Cumplidos» con las que no tienen factura (otro clic la quita)
  verCumplidosSinFactura() {
    const nuevo: FiltroFactura = this.facturaFiltro() === 'sin' ? '' : 'sin';
    this.cupoAbierto.set(false);
    this.filtro = { desde: '', hasta: '', cliente: '', q: '' }; this.periodo.set('todos');
    this.pestana.set('cumplidos'); this.seleccion.set(new Set()); this.estadoFiltro.set(''); this.soporteEstado.set(''); this.plazo.set('');
    this.facturaFiltro.set(nuevo); this.listaViajes.limpiar(); this.cargar();
  }
  // Cruce de valores entre el manifiesto, el cumplido y el pago al conductor
  readonly puedeVerCruce = this.auth.tiene(P.LIQUIDACION_VER);
  readonly cruceViaje = signal<string | null>(null);
  readonly textoDiferencias = textoDiferencias;
  diferenciasDe(v: Viaje) { return ((v as any).diferenciasRndc || null) as DiferenciaRndc[] | null; }

  // Seguros por anular (alerta arriba de las pestañas)
  readonly seguros = signal<any[]>([]);
  readonly segurosVencidos = computed(() => this.seguros().filter(x => x.vencido).length);
  readonly puedeQuitarSeguro = this.auth.tiene(P.VIAJES_REGISTRAR);
  textoLimite = textoLimite;
  cargarSeguros() { this.api.get<any[]>('/viajes/seguros').then(x => this.seguros.set(x)).catch(() => {}); }
  async quitarSeguro(x: any) {
    try { await this.api.post(`/viajes/${x._id}/seguro`, { marcado: false }); this.avisos.ok(`El viaje ${x.numero} ya no está marcado como seguro`); this.cargarSeguros(); }
    catch (e) { this.avisos.error(e); }
  }

  // Lista de la pestaña actual
  private listaActual() {
    return this.pestana() === 'historial' ? this.listaHist : this.pestana() === 'correos' ? this.listaCorreos : this.listaViajes;
  }
  // Filtros nuevos: primera página
  cargar() { return this.traer(false); }
  // Datos que cambiaron (manifestar, cumplir, anular, otros usuarios): la misma página al día
  actualizar() { return this.traer(true); }
  private traer(mismaPagina: boolean) {
    this.cargarSeguros(); this.cargarSemaforo();
    if (this.pestana() === 'correos') this.contarPendientesCorreo();
    const l = this.listaActual();
    return mismaPagina ? l.refrescar() : l.recargar();
  }
  // Manifiestos esperando el envío agrupado: solo se pide el total (antes se traían hasta 1.000 para contarlos)
  private contarPendientesCorreo() {
    this.api.get<any>('/correo/envios', { estado: 'pendiente', tipo: 'manifiesto', pagina: 1, limite: 5 })
      .then(r => this.pendientesCorreo.set(r.total || 0)).catch(() => {});
  }

  async nuevoManifiesto() {
    this.directo.set({ fecha: hoyIso(), cliente: '', tarifaRef: '', destino: '', codDestino: '', placa: '', conductor: '', remolque: '',
      pesoKg: null, flete: null, anticipo: null, observaciones: '' });
    this.directoAbierto.set(true);
    if (!this.clientes().length) {
      try {
        const [c, t] = await Promise.all([this.api.get<any[]>('/maestros/clientes'), this.api.get<any[]>('/maestros/tarifas')]);
        this.clientes.set(c.filter(x => x.activo !== false)); this.tarifas.set(t.filter(x => x.activo !== false));
      } catch (e) { this.avisos.error(e); }
    }
  }
  tarifasDe(cliente: string) { return this.tarifas().filter(t => (t.cliente?._id || t.cliente) === cliente); }
  elegirTarifa(id: string) {
    const t = this.tarifas().find(x => x._id === id);
    if (t) this.directo.update(d => ({ ...d, destino: t.destino, codDestino: t.codMunicipio, flete: t.fleteConductor, anticipo: t.anticipoHabitual, pesoKg: t.pesoKg || d.pesoKg }));
  }

  // Crea el registro del despacho (origen «manifiesto») y abre la revisión para enviarlo al RNDC.
  async crearDirecto() {
    const d = this.directo();
    const cuerpo: any = { fecha: d.fecha, cliente: d.cliente, tarifaRef: d.tarifaRef || null, destino: d.destino, codDestino: d.codDestino || '',
      placa: String(d.placa).toUpperCase().replace(/[\s-]/g, ''), remolque: String(d.remolque || '').toUpperCase(), conductor: d.conductor,
      observaciones: d.observaciones || '', origen: 'manifiesto', requiereManifiesto: true };
    for (const k of ['pesoKg', 'flete', 'anticipo']) if (d[k] !== null && d[k] !== '') cuerpo[k] = Number(d[k]);
    this.trabajando.set(true);
    try {
      const v = await this.api.post<any>('/viajes', cuerpo);
      this.directoAbierto.set(false);
      this.avisos.ok(`Despacho N° ${v.numero} creado: revise y envíe al RNDC`);
      this.ir('pendientes');
      this.expedir.set(v._id);
    } catch (e) { this.avisos.error(e); } finally { this.trabajando.set(false); }
  }

  // ── Correos de documentos ──
  textoCorreo(e: string) { return ESTADO_CORREO[e]?.[0] || e; }
  claseCorreo(e: string) { return ESTADO_CORREO[e]?.[1] || ''; }

  async cargarCorreos(lista: Viaje[]) {
    if (!lista.length) return;
    // En Soporte interno solo hay WhatsApp (los correos de soportes son manuales)
    if (this.pestana() !== 'soporte') {
    if (!this.conCorreo()) return;
    try {
      const envios = await this.api.get<any[]>('/correo/envios', { viajes: lista.map(v => v._id).join(','), limite: 1000 });
      const m = new Map<string, any[]>();
      for (const e of envios) m.set(e.viaje, [...(m.get(e.viaje) || []), e]);
      this.enviosPorViaje.set(m);
    } catch { /* sin permiso para ver correos */ }
    }
    try {
      const envios = await this.api.get<any[]>('/whatsapp/envios', { viajes: lista.map(v => v._id).join(','), limite: 1000 });
      // Vienen del más reciente al más antiguo: el último al conductor y el último a cada número del cliente
      const m = new Map<string, any>(); const mc = new Map<string, any[]>();
      for (const e of envios) {
        if (e.para === 'cliente') {
          const l = mc.get(e.viaje) || [];
          if (!l.some(x => x.telefono === e.telefono)) l.push(e);
          mc.set(e.viaje, l);
        } else if (!m.has(e.viaje)) m.set(e.viaje, e);
      }
      this.whatsappPorViaje.set(m); this.whatsappClientePorViaje.set(mc);
    } catch { /* sin permiso */ }
  }

  // ── Manifiesto al conductor por WhatsApp Business ──
  readonly whatsappActivo = signal(false);
  private whatsappPorViaje = signal<Map<string, any>>(new Map());
  whatsappDe(viajeId: string) { const w = this.whatsappPorViaje().get(viajeId); return w && w.estado !== 'descartado' ? w : null; }
  // Manifiesto a los números de WhatsApp del cliente: un resumen por viaje (el peor estado manda)
  private whatsappClientePorViaje = signal<Map<string, any[]>>(new Map());
  whatsappClienteDe(viajeId: string) {
    const l = (this.whatsappClientePorViaje().get(viajeId) || []).filter(e => e.estado !== 'descartado');
    if (!l.length) return null;
    const orden = ['error', 'por_aprobar', 'pendiente', 'enviando', 'enviado', 'entregado', 'leido'];
    const peor = [...l].sort((a, b) => orden.indexOf(a.estado) - orden.indexOf(b.estado))[0];
    return { estado: peor.estado, envios: l, error: l.filter(e => e.estado === 'error').map(e => e._id),
      titulo: l.map(e => `${e.destinatario || 'Cliente'} ${e.telefono}: ${this.textoWhatsapp(e.estado)}`).join(' · ') };
  }
  porAprobarWhatsapp(viajeId: string) { return this.whatsappDe(viajeId)?.estado === 'por_aprobar' || this.whatsappClienteDe(viajeId)?.estado === 'por_aprobar'; }
  // ── Datos del conductor para WhatsApp: sin celular válido o sin autorización no se habilita el envío ──
  celularValidoWa(c: string) { return /^(57)?3\d{9}$/.test(String(c || '').replace(/\D/g, '')); }
  conductorListo(v: Viaje) { const c: any = v.conductor; return !!c && this.celularValidoWa(c.celular) && !!c.whatsappAutorizado; }
  faltaWhatsapp(v: Viaje) {
    const c: any = v.conductor;
    if (!c) return 'el viaje no tiene conductor';
    return [!this.celularValidoWa(c.celular) ? 'celular válido' : '', !c.whatsappAutorizado ? 'autorización del conductor' : ''].filter(Boolean).join(' y ') + ' (faltan)';
  }
  // En la columna Envíos: no está «por aprobar», primero hay que completar el dato
  faltaCorta(v: Viaje) { const c: any = v.conductor; return !c ? 'sin conductor' : !this.celularValidoWa(c.celular) ? (c.celular ? 'celular no válido' : 'sin celular') : 'sin autorización'; }
  readonly datosWa = signal<{ viaje: Viaje; numero: number; soporte: boolean; conductorId: string; nombre: string; celular: string; autorizadoAntes: boolean; autorizo: boolean; accion: 'aprobar' | 'enviar' } | null>(null);
  abrirDatosWa(v: Viaje, accion: 'aprobar' | 'enviar') {
    const c: any = v.conductor;
    this.datosWa.set({ viaje: v, numero: v.numero, soporte: this.pestana() === 'soporte', conductorId: c?._id || '', nombre: v.conductorNombre || '',
      celular: String(c?.celular || '').replace(/\D/g, '').slice(-10), autorizadoAntes: !!c?.whatsappAutorizado, autorizo: false, accion });
  }
  actualizarDatosWa(x: Partial<{ celular: string; autorizo: boolean }>) { this.datosWa.update((d) => (d ? { ...d, ...x } : d)); }
  datosWaListos() { const d = this.datosWa(); return !!d && this.celularValidoWa(d.celular) && (d.autorizadoAntes || d.autorizo); }
  async guardarDatosWa(enviar: boolean) {
    const d = this.datosWa();
    if (!d || !this.datosWaListos()) return;
    this.trabajando.set(true);
    try {
      const r = await this.api.post<any>(`/whatsapp/viajes/${d.viaje._id}/conductor`, { celular: d.celular, ...(d.autorizo ? { autorizado: true } : {}) });
      // El viaje en pantalla queda con los datos nuevos (también los otros viajes del mismo conductor)
      for (const v of this.viajes()) if ((v.conductor as any)?._id === r.conductor._id) Object.assign(v.conductor as any, { celular: r.conductor.celular, whatsappAutorizado: r.conductor.whatsappAutorizado });
      this.datosWa.set(null);
      this.avisos.ok('Datos del conductor guardados');
    } catch (e) { this.avisos.error(e); this.trabajando.set(false); return; }
    this.trabajando.set(false);
    if (enviar) await (d.accion === 'aprobar' ? this.aprobarWhatsapp([d.viaje._id]) : this.enviarWhatsapp(d.viaje));
  }
  enviarVariosCliente(viajes: string[]) {
    return this.tareaWhatsapp(async () => {
      const r = await this.api.post<any>('/whatsapp/enviar-cliente', { viajes });
      const fallos = r.envios.filter((x: any) => x.estado === 'error');
      const ya = r.omitidos.filter((x: any) => x.yaEnviado).length; const sinNumeros = r.omitidos.length - ya;
      const notas = [ya ? `${ya} ya se habían enviado (no se repiten)` : '', sinNumeros ? `${sinNumeros} sin números activos del cliente` : ''].filter(Boolean).join(' · ');
      if (!r.envios.length) this.avisos.mostrar(notas || 'Los viajes elegidos no tienen números de WhatsApp activos del cliente', 'info', 7000);
      else if (fallos.length) { this.avisos.mostrar(`${fallos.length} de ${r.envios.length} con error`, 'error'); this.verErrorWhatsapp([fallos[0]._id]); }
      else this.avisos.mostrar(`${r.envios.length} ${this.pestana() === 'soporte' ? 'soporte' : 'manifiesto'}(s) enviados al WhatsApp del cliente${notas ? ` · ${notas}` : ''}`, notas ? 'info' : 'ok', notas ? 7000 : 4500);
    }, viajes);
  }
  enviarWhatsappCliente(v: Viaje) {
    return this.tareaWhatsapp(async () => {
      const r = await this.api.post<any[]>(`/whatsapp/viajes/${v._id}/enviar-cliente`, {});
      const fallos = r.filter(x => x.estado === 'error');
      if (fallos.length) this.verErrorWhatsapp([fallos[0]._id]);
      else this.avisos.ok(`${this.pestana() === 'soporte' ? 'Soporte' : 'Manifiesto'} enviado a ${r.length} número(s) del cliente`);
    }, [v._id]);
  }
  textoWhatsapp(e: string) { return ({ por_aprobar: 'por aprobar', pendiente: 'enviando', enviando: 'enviando', enviado: 'enviado', entregado: 'entregado', leido: 'leído', error: 'error' } as Record<string, string>)[e] || e; }
  claseWhatsapp(e: string) { return ({ por_aprobar: 'alerta', error: 'error', enviado: 'ok', entregado: 'ok', leido: 'ok' } as Record<string, string>)[e] || ''; }
  private async tareaWhatsapp(fn: () => Promise<void>, ids: string[] = []) {
    await this.enFilas(ids, async () => {
      try { await fn(); if (ids.length !== 1) this.seleccion.set(new Set()); await this.cargarCorreos(this.viajes()); }
      catch (e) { this.avisos.error(e); }
    });
  }
  // Envíos con error que se muestran en la ventana de corrección (uno por uno)
  readonly erroresWhatsapp = signal<string[]>([]);
  verErrorWhatsapp(ids: string[]) { this.erroresWhatsapp.set(ids.filter(Boolean)); }
  aprobarWhatsapp(viajes: string[]) {
    // Solo salen los viajes con el conductor completo (celular válido y autorización); los incompletos se saltan
    // sin enviarse y sin error, y quedan por aprobar para completarlos con «Completar»
    const incompletos = this.viajes().filter((v) => viajes.includes(v._id) && this.whatsappDe(v._id)?.estado === 'por_aprobar' && !this.conductorListo(v));
    const saltados = new Set(incompletos.map((v) => v._id));
    const listos = viajes.filter((id) => !saltados.has(id));
    const textoSaltados = incompletos.length ? `${incompletos.length} sin enviar porque al conductor le faltan datos (N° ${incompletos.map((v) => v.numero).join(', ')}): use «Completar»` : '';
    if (!listos.length) { this.avisos.mostrar(textoSaltados || 'Los viajes elegidos no tienen WhatsApp por aprobar', 'info'); return Promise.resolve(); }
    return this.tareaWhatsapp(async () => {
      const r = await this.api.post<any>('/whatsapp/aprobar', { viajes: listos });
      const saltadosSrv = (r.omitidos || []).filter((x: any) => !saltados.has(x.viaje));
      const avisoSaltados = [textoSaltados, saltadosSrv.length ? `${saltadosSrv.length} más sin enviar por datos incompletos del conductor (N° ${saltadosSrv.map((x: any) => x.numero).join(', ')})` : ''].filter(Boolean).join(' · ');
      const fallos = r.resultados.filter((x: any) => x.estado === 'error');
      const aConductor = r.resultados.filter((x: any) => x.para !== 'cliente').length;
      const aCliente = r.resultados.filter((x: any) => x.para === 'cliente');
      const partes = [aConductor ? `${aConductor} a conductores` : '',
        aCliente.length ? `${aCliente.reduce((s: number, x: any) => s + (x.enviados || 0), 0)} manifiesto(s) a ${aCliente.length} número(s) del cliente` : ''].filter(Boolean).join(' y ');
      const cola = avisoSaltados ? ` · ${avisoSaltados}` : '';
      if (!r.aprobados) this.avisos.mostrar(avisoSaltados || 'Los viajes elegidos no tienen WhatsApp por aprobar', 'info', 9000);
      else if (fallos.length) {
        this.avisos.mostrar(`${fallos.length} envío(s) con error de ${r.resultados.length}${cola}`, 'error', 9000);
        this.verErrorWhatsapp(fallos.map((x: any) => x.id));
      } else this.avisos.mostrar(`WhatsApp enviado: ${partes}${cola}`, avisoSaltados ? 'info' : 'ok', avisoSaltados ? 9000 : 4500);
    }, listos);
  }
  descartarWhatsapp(viajes: string[]) {
    return this.tareaWhatsapp(async () => {
      const r = await this.api.post<any>('/whatsapp/descartar', { viajes });
      this.avisos.ok(`${r.descartados} WhatsApp descartados; no se enviarán`);
    }, viajes);
  }
  enviarWhatsapp(v: Viaje) {
    return this.tareaWhatsapp(async () => {
      const r = await this.api.post<any>(`/whatsapp/viajes/${v._id}/enviar`, {});
      if (r?.estado === 'error') this.verErrorWhatsapp([r._id]);
      else this.avisos.ok(this.pestana() === 'soporte' ? 'Soporte interno enviado por WhatsApp' : 'Manifiesto enviado por WhatsApp');
    }, [v._id]);
  }

  // Estado más reciente de cada documento enviado del viaje
  resumenCorreo(viajeId: string) {
    const l = this.enviosPorViaje().get(viajeId);
    if (!l?.length) return null;
    const ultimo = new Map<string, any>();
    for (const e of l) if (!ultimo.has(e.tipo)) ultimo.set(e.tipo, e);
    const estados = [...ultimo.values()];
    const error = estados.some(e => e.estado === 'error');
    const todos = estados.every(e => e.estado === 'enviado');
    const aprobar = estados.some(e => e.estado === 'por_aprobar');
    const descartado = estados.every(e => e.estado === 'descartado');
    return { texto: error ? 'Error' : aprobar ? 'Por aprobar' : todos ? 'Enviado' : descartado ? 'Descartado' : 'Pendiente',
      clase: error ? 'error' : todos ? 'ok' : descartado ? '' : 'alerta',
      titulo: estados.map(e => `${e.tipo === 'salida' ? 'Carta de salida' : 'Manifiesto'}: ${this.textoCorreo(e.estado)}`).join(' · ') };
  }

  tituloVerificado(v: Viaje) { const f = v.consultaCumplido?.fecha; return f ? `Verificado en RNDC: ${diaTexto(f, false)} ${hora12(f)}` : ''; }
  verCorreos(v: Viaje) { this.correosViaje.set(v); }

  // ── Aprobación de correos: nada sale al cliente sin confirmación ──
  readonly conSeleccion = computed(() => ['pendientes', 'manifestados', 'soporte'].includes(this.pestana()));
  /** WhatsApp al cliente desde el menú: lo ya enviado se puede repetir; en soporte interno también la primera vez. */
  clienteWhatsapp(v: Viaje, primeraVez = false): { titulo: string } | null {
    if (!this.whatsappActivo() || (this.porAprobarWhatsapp(v._id) && this.conductorListo(v))) return null;
    const wc = this.whatsappClienteDe(v._id);
    if (!wc) return primeraVez ? { titulo: '' } : null;
    return wc.estado === 'error' || (wc.estado === 'por_aprobar' && !primeraVez) ? null : { titulo: wc.titulo || '' };
  }
  tienePorAprobar(viajeId: string) { return (this.enviosPorViaje().get(viajeId) || []).some(e => e.estado === 'por_aprobar'); }
  readonly porAprobar = computed(() => this.viajes().filter(v => (this.enviosPorViaje().get(v._id) || []).some(e => e.estado === 'por_aprobar')).map(v => v._id));
  // ── Correo manual ──
  readonly correoManual = signal<any>(null);
  abrirCorreoManual(soportes = false, ids = [...this.seleccion()]) {
    const elegidos = this.viajes().filter(v => ids.includes(v._id));
    if (soportes && elegidos.some(v => !(v as any).soporteInterno?.mc)) { this.avisos.mostrar('Genere primero el soporte de los viajes elegidos', 'error'); return; }
    const cli = elegidos[0]?.cliente as any;
    const para = (cli?.envios?.destinatarios || cli?.correos || []).join(', ');
    const cc = (cli?.envios?.cc || []).join(', ');
    const asunto = soportes ? `Soporte interno ${elegidos.map(v => (v as any).soporteInterno?.mc).filter(Boolean).join(', ')} - ${cli?.nombre || ''}`.trim() : '';
    this.correoManual.set({ viajes: ids, soportes, para, cc, asunto, texto: '', unir: true, adjuntos: [] });
  }
  correoSoporte(v: Viaje) { this.abrirCorreoManual(true, [v._id]); }
  async leerAdjuntosManual(ev: Event, c: any) { c.adjuntos = await leerArchivos(ev, this.avisos); }
  async enviarCorreoManual() {
    const c = this.correoManual(); const lista = (t: string) => String(t || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
    this.trabajando.set(true);
    try {
      const r = await this.api.post<any>('/correo/manual', { para: lista(c.para), cc: lista(c.cc), asunto: c.asunto, texto: c.texto, ...(c.soportes ? { soportes: c.viajes } : { viajes: c.viajes }), unir: c.unir, adjuntos: c.adjuntos });
      if (r.estado === 'enviado') { this.avisos.ok(`Correo enviado: ${r.adjuntos?.length || 0} archivo(s)`); this.correoManual.set(null); }
      else this.avisos.mostrar(`No se envió: ${r.error}`, 'error');
    } catch (e) { this.avisos.error(e); } finally { this.trabajando.set(false); }
  }

  async aprobarCorreos(viajes: string[]) {
    if (!viajes.length) return;
    await this.enFilas(viajes, async () => { try {
      const r = await this.api.post<any>('/correo/aprobar', { viajes });
      const fallos = r.resultados.filter((x: any) => x.estado === 'error');
      if (!r.aprobados) this.avisos.mostrar('Los viajes elegidos no tienen correos por aprobar', 'info');
      else if (fallos.length) this.avisos.mostrar(`Se aprobaron ${r.aprobados} correo(s), pero ${fallos.length} falló: ${fallos[0].error}`, 'error');
      else this.avisos.ok(`${r.aprobados} correo(s) aprobados y enviados`);
      if (viajes.length > 1) this.seleccion.set(new Set());
      await this.cargarCorreos(this.viajes());
    } catch (e) { this.avisos.error(e); } });
  }
  async descartarCorreos(viajes: string[]) {
    this.trabajando.set(true);
    try {
      const r = await this.api.post<any>('/correo/descartar', { viajes });
      this.avisos.ok(`${r.descartados} correo(s) descartados; no se enviarán`);
      this.seleccion.set(new Set());
      await this.cargarCorreos(this.viajes());
    } catch (e) { this.avisos.error(e); } finally { this.trabajando.set(false); }
  }
  listaDestinos(e: any) { return [...e.destinatarios, ...(e.cc || []).map((x: string) => `CC: ${x}`)].join(', '); }

  async reintentar(e: any) {
    this.trabajando.set(true);
    try {
      const r = await this.api.post<any>(`/correo/envios/${e._id}/reintentar`, {});
      if (r?.estado === 'enviado') this.avisos.ok('Correo enviado'); else this.avisos.mostrar(`No se pudo enviar: ${r?.error || 'error desconocido'}`, 'error');
      this.actualizar();
    } catch (x) { this.avisos.error(x); } finally { this.trabajando.set(false); }
  }

  async enviarPendientes() {
    this.trabajando.set(true);
    try {
      const r = await this.api.post<any[]>('/correo/pendientes/enviar', {});
      const fallos = r.filter(x => x.estado !== 'enviado');
      if (!r.length) this.avisos.mostrar('No había manifiestos pendientes', 'info');
      else if (!fallos.length) this.avisos.ok(`${r.length} correo(s) enviados con ${r.reduce((a, x) => a + x.cantidad, 0)} manifiesto(s)`);
      else this.avisos.mostrar(`No se pudo enviar: ${fallos[0].error}`, 'error');
      this.actualizar();
    } catch (x) { this.avisos.error(x); } finally { this.trabajando.set(false); }
  }

  // Botón «Correo» de la fila: vuelve a enviar al cliente lo que tenga configurado (manifiesto y carta de salida)
  async reenviarCorreo(v: Viaje) {
    await this.enFilas([v._id], async () => { try {
      const r = await this.api.post<any[]>(`/correo/viajes/${v._id}/enviar`, {});
      const fallos = r.filter(x => x.estado !== 'enviado');
      if (!fallos.length) this.avisos.ok(`Viaje ${v.numero}: ${r.length} correo(s) enviados al cliente`); else this.avisos.mostrar(`No se pudo enviar: ${fallos[0].error}`, 'error');
      await this.cargarCorreos(this.viajes());
    } catch (x) { this.avisos.error(x); } });
  }

  async enviarDeNuevo(tipos?: ('manifiesto' | 'salida')[]) {
    const v = this.correosViaje();
    if (!v) return;
    this.trabajando.set(true);
    try {
      const r = await this.api.post<any[]>(`/correo/viajes/${v._id}/enviar`, tipos ? { tipos } : {});
      const fallos = r.filter(x => x.estado !== 'enviado');
      const que = tipos?.length === 1 ? (tipos[0] === 'salida' ? 'Carta de salida enviada' : 'Manifiesto enviado') : `${r.length} correo(s) enviados`;
      if (!fallos.length) this.avisos.ok(que); else this.avisos.mostrar(`No se pudo enviar: ${fallos[0].error}`, 'error');
      await this.cargarCorreos(this.viajes());
    } catch (x) { this.avisos.error(x); } finally { this.trabajando.set(false); }
  }

  entradas(o: Record<string, string> | undefined) { return Object.entries(o || {}); }
  chip(e: string) { return ({ aceptado: 'ok', rechazado: 'error', anulado: 'alerta' } as Record<string, string>)[e] || ''; }
  // ── Revisión antes de enviar (pestaña «Por enviar») ──
  readonly revisiones = signal<Record<string, RevisionRndc>>({});
  readonly revisando = signal(false);
  readonly aplicando = signal<string | null>(null);
  private turnoRevision = 0;
  readonly resumenRevision = computed(() => {
    const r = this.revisiones(); const ids = this.viajes().map(v => v._id).filter(id => r[id]);
    const n = (k: string) => ids.filter(id => r[id].nivel === k).length;
    return { total: ids.length, ok: n('ok'), alerta: n('alerta'), error: n('error') };
  });
  private async revisar(viajes: Viaje[], intento = 0) {
    const ids = viajes.map(v => v._id);
    if (!ids.length) return;
    const turno = intento ? this.turnoRevision : ++this.turnoRevision;
    if (!intento) this.revisando.set(true);
    try {
      const r = await this.api.post<{ resultados: RevisionRndc[] }>('/rndc/revision', { viajes: ids });
      if (turno !== this.turnoRevision || this.pestana() !== 'pendientes') return;
      this.revisiones.update(m => ({ ...m, ...Object.fromEntries(r.resultados.map(x => [x.viaje, x])) }));
      // La IA responde en segundo plano: se pregunta otra vez solo por los que siguen pendientes
      const pendientes = viajes.filter(v => r.resultados.find(x => x.viaje === v._id)?.ia?.estado === 'pendiente');
      if (pendientes.length && intento < 15) setTimeout(() => this.revisar(pendientes, intento + 1), 8000);
      // Pasados unos dos minutos sin respuesta, se dice que la IA no respondió (no se queda «revisando»)
      else if (pendientes.length) this.revisiones.update(m => ({ ...m, ...Object.fromEntries(pendientes.map(v => [v._id, { ...m[v._id], ia: { estado: 'no_disponible' as const, motivo: 'no_responde' } }])) }));
    } catch { /* la revisión es una ayuda: si falla, la lista sigue igual */ }
    finally { if (!intento && turno === this.turnoRevision) this.revisando.set(false); }
  }
  async aplicarCorreccion(v: Viaje, c: CorreccionRndc) {
    this.aplicando.set(v._id);
    try {
      const r = await this.api.post<RevisionRndc>(`/rndc/viajes/${v._id}/aplicar-correccion`, { documento: c.documento, variable: c.variable, valor: c.valor });
      this.revisiones.update(m => ({ ...m, [v._id]: r }));
      this.avisos.ok(`Viaje N° ${v.numero}: corrección aplicada. Revise y presione «${this.mensajeError(v) ? 'Corregir y reenviar' : 'Expedir'}».`);
    } catch (e) { this.avisos.error(e); } finally { this.aplicando.set(null); }
  }
  mensajeError(v: Viaje) {
    if (v.manifiesto?.estado === 'rechazado') return `Manifiesto rechazado: ${v.manifiesto.mensaje}`;
    if (v.remesa?.estado === 'rechazado') return `Remesa rechazada: ${v.remesa.mensaje}`;
    return '';
  }
  alternar(id: string) { this.seleccion.update(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  alternarTodos() { this.seleccion.set(this.todos() ? new Set() : new Set(this.viajes().map(v => v._id))); }

  // Ejecuta una operación que requiere la contraseña del RNDC.
  private async conClave<T>(fn: (clave: string) => Promise<T>): Promise<T | null> {
    const clave = await this.clave.obtener();
    if (!clave) return null;
    this.trabajando.set(true);
    try {
      return await fn(clave);
    } catch (e) {
      this.avisos.error(e);
      return null;
    } finally {
      this.trabajando.set(false);
    }
  }

  private revisarClave(mensajes: string[]) {
    if (mensajes.some(m => /contrase|clave|password|autentic|usuario (no |inv|o |y )/i.test(m || ''))) this.clave.olvidar();
  }

  async enviarLote() {
    const ids = [...this.seleccion()];
    const r = await this.conClave(c => this.api.post<any[]>('/rndc/despachar-lote', { clave: c, viajes: ids }));
    if (!r) return;
    this.revisarClave(r.map(x => x.error || x.remesa?.mensaje || x.manifiesto?.mensaje));
    // El motivo de cada viaje no enviado se muestra aquí: si el envío se frenó antes de llegar
    // al RNDC (verificación, datos que faltan) no queda guardado en el viaje y la lista no lo tendría.
    const numeros = new Map(this.viajes().map(v => [v._id, v.numero]));
    const detalle = (x: any) => Array.isArray(x.detalles) && x.detalles.length
      ? ': ' + x.detalles.map((d: any) => typeof d === 'string' ? d : d?.mensaje || d?.detalle || JSON.stringify(d)).join('; ') : '';
    this.mostrarResultadoLote('Envío al RNDC', r.map(x => {
      const ok = x.manifiesto?.estado === 'aceptado';
      const mensaje = ok ? '' : x.error ? x.error + detalle(x)
        : x.remesa?.estado === 'rechazado' ? `Remesa rechazada: ${x.remesa.mensaje || 'sin motivo'}`
        : x.manifiesto?.mensaje ? `Manifiesto rechazado: ${x.manifiesto.mensaje}` : 'No se envió';
      return { viaje: x.viaje, numero: numeros.get(x.viaje) ?? '', ok, mensaje };
    }));
    this.actualizar();
  }

  // Ver el PDF del manifiesto en pantalla (sin descargarlo). En el celular se dibuja página por página (pdf.js),
  // porque el navegador del celular no muestra un PDF dentro de la página.
  readonly lienzoPdf = pdfEnLienzo();
  pdfNombre(pv: { titulo: string; docs?: { id: string; titulo: string }[]; activa?: string }) {
    return (pv.docs?.find(d => d.id === pv.activa)?.titulo || pv.titulo).replace(/[^\w\- ]+/g, '').trim() + '.pdf';
  }
  readonly pdfVisto = signal<{ titulo: string; url: string; seguro: SafeResourceUrl | null;
    // Ver PDF de un viaje: pestañas Manifiesto y Remesa (cada PDF se pide la primera vez que se abre)
    docs?: { id: string; titulo: string; ruta: string }[]; activa?: string; cargando?: boolean } | null>(null);
  private pdfsViaje = new Map<string, string>();
  // ── Soporte interno: estado, cumplido, anulación y reemplazo ──
  readonly estadosSoporte: [string, string][] = [['', 'Todos'], ['vigente', 'Por cumplir'], ['cumplido', 'Cumplidos'], ['anulado', 'Anulados']];
  readonly soporteEstado = signal('');
  private filtroSoporte() {
    if (this.pestana() !== 'soporte') return { rndc: 1 };
    const e = this.estadoFiltro() || this.soporteEstado();
    return e ? { soporteEstado: e } : {};
  }
  chipSoporte(v: any) { return ({ cumplido: 'ok', anulado: 'error' } as Record<string, string>)[v.soporteInterno?.estado] || 'alerta'; }
  textoSoporte(v: any) { return ({ cumplido: 'cumplido', anulado: 'anulado' } as Record<string, string>)[v.soporteInterno?.estado] || 'por cumplir'; }
  readonly soporteCumplir = signal<{ viaje: Viaje; llegada: string; cantidad: number | null; observaciones: string } | null>(null);
  readonly soporteAnular = signal<{ viaje: Viaje; motivo: string; soloCumplido: boolean } | null>(null);
  abrirCumplirSoporte(v: Viaje) { this.soporteCumplir.set({ viaje: v, llegada: hoyIso(), cantidad: (v as any).pesoKg ?? null, observaciones: '' }); }
  abrirAnularSoporte(v: Viaje, soloCumplido: boolean) { this.soporteAnular.set({ viaje: v, motivo: '', soloCumplido }); }
  async cumplirSoporte() {
    const c = this.soporteCumplir(); if (!c) return;
    this.trabajando.set(true);
    try {
      const s = await this.api.post<any>(`/gestion/soportes/viajes/${c.viaje._id}/cumplir`, { llegada: c.llegada, cantidad: c.cantidad, observaciones: c.observaciones });
      this.avisos.ok(`Soporte ${s.mc} cumplido`); this.soporteCumplir.set(null); this.actualizar();
    } catch (e) { this.avisos.error(e); } finally { this.trabajando.set(false); }
  }
  async anularSoporte() {
    const a = this.soporteAnular(); if (!a) return;
    this.trabajando.set(true);
    try {
      const s = await this.api.post<any>(`/gestion/soportes/viajes/${a.viaje._id}/anular`, { motivo: a.motivo, soloCumplido: a.soloCumplido });
      this.avisos.ok(a.soloCumplido ? `Cumplido del soporte ${s.mc} anulado` : `Soporte ${s.mc} anulado`); this.soporteAnular.set(null); this.actualizar();
    } catch (e) { this.avisos.error(e); } finally { this.trabajando.set(false); }
  }
  async reemplazarSoporte(v: Viaje) {
    await this.enFilas([v._id], async () => { try {
      const s = await this.api.post<any>(`/gestion/soportes/viajes/${v._id}`, { reemplazar: true });
      this.avisos.ok(`Nuevo soporte ${s.mc} / ${s.rc}`); this.actualizar();
    } catch (e) { this.avisos.error(e); } });
  }

  // Soporte interno MC/RC: se numera si aún no lo tiene y se muestra en pantalla
  async verSoporte(v: Viaje) {
    await this.enFilas([v._id], async () => { try {
      const s = await this.api.post<any>(`/gestion/soportes/viajes/${v._id}`, {});
      const blob = await this.api.archivo(`/gestion/soportes/viajes/${v._id}/pdf`);
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      this.cerrarPdf();
      this.pdfVisto.set({ titulo: `Soporte interno ${s.mc} / ${s.rc}`, url, seguro: this.sanitizer.bypassSecurityTrustResourceUrl(url) });
      if (!(v as any).soporteInterno?.mc) this.actualizar();
    } catch (e) { this.avisos.error(e); } });
  }

  // «Ver PDF»: el manifiesto y, en otra pestaña del visor, la remesa (si el RNDC la aceptó)
  async verPdf(v: Viaje) {
    const docs = [{ id: 'manifiesto', titulo: `Manifiesto ${v.manifiesto.numero}`, ruta: `/reportes/manifiesto/${v._id}` }];
    if (v.remesa?.numero && (v.remesa.estado === 'aceptado' || v.estado === 'cumplido')) docs.push({ id: 'remesa', titulo: `Remesa ${v.remesa.numero}`, ruta: `/reportes/remesa/${v._id}` });
    this.cerrarPdf();
    this.pdfVisto.set({ titulo: `Viaje ${v.numero}`, url: '', seguro: null, docs, activa: '' });
    await this.cambiarDoc('manifiesto');
  }
  async cambiarDoc(id: string) {
    const pv = this.pdfVisto();
    const d = pv?.docs?.find(x => x.id === id);
    if (!pv || !d) return;
    this.pdfVisto.set({ ...pv, activa: id, cargando: !this.pdfsViaje.has(id) });
    try {
      let url = this.pdfsViaje.get(id);
      if (!url) {
        const blob = await this.api.archivo(d.ruta);
        url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        this.pdfsViaje.set(id, url);
      }
      if (this.pdfVisto()?.activa !== id) return;
      this.pdfVisto.update(p => p && { ...p, url: url!, seguro: this.sanitizer.bypassSecurityTrustResourceUrl(url!), cargando: false });
    } catch (e) { this.pdfVisto.update(p => p && { ...p, cargando: false }); this.avisos.error(e); }
  }
  // Remesa con el formato del RNDC y el recuadro «Para el cumplido» (soporte interno, no se envía).
  // Desde el cumplido se abre en otra pestaña para no cerrar el formulario.
  async verRemesa(v: Viaje, otraPestana = false) {
    const ventana = otraPestana ? window.open('', '_blank') : null;
    try {
      const blob = await this.api.archivo(`/reportes/remesa/${v._id}`);
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      if (ventana) { ventana.location.href = url; return; }
      this.cerrarPdf();
      this.pdfVisto.set({ titulo: `Remesa ${v.remesa.numero}`, url, seguro: this.sanitizer.bypassSecurityTrustResourceUrl(url) });
    } catch (e) { ventana?.close(); this.avisos.error(e); }
  }
  cerrarPdf() {
    const p = this.pdfVisto();
    if (p?.url && !this.pdfsViaje.size) URL.revokeObjectURL(p.url);
    for (const u of this.pdfsViaje.values()) URL.revokeObjectURL(u);
    this.pdfsViaje.clear();
    this.pdfVisto.set(null);
  }

  async abrirCumplido(v: Viaje, lote = false) {
    const dia = isoDia(v.fecha); const vacio = () => ({ fecha: dia, hora: '' });
    this.propuesta.set(null);
    this.cumplido.set({
      remesa: { tipo: 'C', motivoSuspension: 'A', cantidadEntregada: v.pesoKg,
        llegadaCargue: vacio(), entradaCargue: vacio(), salidaCargue: vacio(), llegada: vacio(), entrada: vacio(), salida: vacio() },
      manifiesto: { tipo: 'C', motivoSuspension: '', consecuencia: '', fechaEntregaDocumentos: hoyIso(), adicionalCargue: null, adicionalDescargue: null,
        adicionalFlete: null, motivoAdicional: '', descuento: null, motivoDescuento: '', sobreanticipo: null, observaciones: '' },
    });
    this.cumplirViaje.set(v);
    if (lote) return;
    // Propuesta del servidor: solo llena las horas que nadie haya escrito todavía. Si falla, se escriben a mano.
    const p = await this.api.get<any>(`/rndc/viajes/${v._id}/propuesta-cumplido`).catch(() => null);
    if (!p || this.cumplirViaje()?._id !== v._id || this.cumplirLote().length) return;
    this.cumplido.update(c => ({ ...c, remesa: { ...c.remesa, ...Object.fromEntries(Object.entries<any>(p.tiempos).filter(([k, x]) => x?.hora && !c.remesa[k]?.hora)) } }));
    this.propuesta.set(p);
  }

  // ── Cumplido y anulación de varios viajes a la vez ──
  readonly cumplirLote = signal<Viaje[]>([]);
  readonly anularLote = signal<Viaje[]>([]);
  numerosLote(l: Viaje[]) { return l.map(v => v.numero).join(', '); }
  private seleccionados() { return this.viajes().filter(v => this.seleccion().has(v._id)); }
  abrirCumplidoLote() {
    const l = this.seleccionados();
    if (!l.length) return;
    this.abrirCumplido(l[0], true);
    this.cumplido.update(c => ({ ...c, usarFechaViaje: true }));
    this.cumplirLote.set(l);
  }
  abrirAnularLote() {
    const l = this.seleccionados();
    if (!l.length) return;
    this.anularLote.set(l);
    this.abrirAnular(l[0]);
  }
  cerrarCumplido() { this.cumplirViaje.set(null); this.cumplirLote.set([]); }
  cerrarAnular() { this.anularViaje.set(null); this.anularLote.set([]); }
  // Sin aviso de «X de Y aceptados»: el resultado de cada viaje se ve en su fila (y el motivo si el RNDC lo rechazó)
  private mostrarResultadoLote(_titulo: string, r: any[]) {
    const fallos = r.filter(x => !x.ok);
    if (fallos.some(x => /contrase|clave|password|autentic|usuario (no |inv|o |y )/i.test(x.mensaje || ''))) this.clave.olvidar();
    this.seleccion.set(new Set());
  }

  async cumplir() {
    const v = this.cumplirViaje();
    if (!v) return;
    const c = this.cumplido();
    const limpio = (o: any) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== null && x !== ''));
    if (this.cumplirLote().length) {
      const ids = this.cumplirLote().map(x => x._id);
      const r = await this.conClave(cl => this.api.post<any[]>('/rndc/cumplir-lote', { clave: cl, viajes: ids, usarFechaViaje: !!c.usarFechaViaje,
        remesa: limpio({ ...c.remesa, cantidadEntregada: null }), manifiesto: limpio(c.manifiesto) }));
      if (!r) return;
      this.cerrarCumplido();
      this.mostrarResultadoLote('Cumplidos', r);
      this.actualizar();
      return;
    }
    const r = await this.conClave(cl => this.api.post<any>(`/rndc/viajes/${v._id}/cumplir`, { clave: cl, remesa: limpio(c.remesa), manifiesto: limpio(c.manifiesto) }));
    if (!r) return;
    if (r.cumplidoManifiesto?.estado === 'aceptado') { this.avisos.ok(`Viaje ${v.numero} cumplido en el RNDC`); this.cumplirViaje.set(null); }
    else this.avisos.mostrar(r.cumplidoManifiesto?.mensaje || r.cumplidoRemesa?.mensaje || 'El RNDC rechazó el cumplido', 'error');
    this.actualizar();
  }

  documentosAnulables(): [string, string][] {
    const v = this.anularViaje();
    if (!v) return [];
    if (this.anularLote().length) return [['manifiesto', 'Solo los manifiestos'], ['ambos', 'Manifiestos y remesas']];
    return [['remesa', `Remesa ${v.remesa.numero}`]];
  }

  motivos(doc: string): [string, string][] {
    const c = this.catalogos();
    if (!c) return [];
    return Object.entries(doc === 'manifiesto' || doc === 'ambos' ? c.motivoAnulacionManifiesto : doc === 'remesa' ? c.motivoAnulacionRemesa : c.motivoAnulacionCumplido);
  }

  // Manifestados y cumplidos: asistente en el orden del RNDC. Una remesa suelta y los lotes siguen en la ventana de siempre
  readonly asistenteViaje = signal<Viaje | null>(null);
  readonly corregirViaje = signal<Viaje | null>(null);
  readonly textoTope = TEXTO_TOPE;
  abrirAnular(v: Viaje) {
    if (!this.anularLote().length && ['manifestado', 'cumplido'].includes(v.estado)) { this.asistenteViaje.set(v); return; }
    this.anularViaje.set(v);
    this.anulacion.set({ documento: this.documentosAnulables()[0]?.[0] || 'manifiesto', motivo: '', motivoRemesa: '', observaciones: '' });
  }

  async anular() {
    const v = this.anularViaje();
    if (!v) return;
    if (this.anularLote().length) {
      const ids = this.anularLote().map(x => x._id);
      const r = await this.conClave(c => this.api.post<any[]>('/rndc/anular-lote', { clave: c, viajes: ids, ...this.anulacion() }));
      if (!r) return;
      this.cerrarAnular();
      this.mostrarResultadoLote('Anulaciones', r);
      this.actualizar();
      return;
    }
    const r = await this.conClave(c => this.api.post<any>(`/rndc/viajes/${v._id}/anular`, { clave: c, ...this.anulacion() }));
    if (!r) return;
    if (r.ok) { this.avisos.ok(`Anulación aceptada (radicado ${r.radicado})`); this.anularViaje.set(null); }
    else if (r.manifiesto?.ok) { this.anularViaje.set(null); this.avisos.mostrar(r.mensaje, 'error'); }
    else { this.revisarClave([r.mensaje]); this.avisos.mostrar(`El RNDC rechazó la anulación: ${r.mensaje}`, 'error'); }
    this.actualizar();
  }
}
