import { Turno } from '../core/turno';
import { Paginador } from '../shared/paginador';
import { PaginaLocal } from '../shared/pagina-local';
import { ListaServidor, conPausa } from '../shared/lista-servidor';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { EnVivo } from '../core/en-vivo.service';
import { FormsModule } from '@angular/forms';
import { Api } from '../core/api.service';
import { Auth } from '../core/auth.service';
import { Avisos } from '../core/avisos.service';
import { P } from '../core/modelos';
import { Icono } from '../shared/icono';
import { MenuAcciones } from '../shared/menu-acciones';
import { Modal } from '../shared/modal';
import { Moneda } from '../shared/moneda';
import { FORMATOS, hoyIso, inicioMesIso } from '../shared/formato';
import { Confirmar } from '../shared/confirmar';
import { filtrar } from '../shared/filtro';
// Contabilidad de la empresa (partida doble; apoyo administrativo que debe revisar un contador).
// Los asientos de liquidaciones, préstamos, abonos, compras, egresos y nómina se hacen solos desde su documento.
import { CierreMes } from './gestion-varios';
import { ProveedoresCont, ComprasCont, ConciliacionCont, RetencionesCont } from './contabilidad-compras';
import { TributarioCont, OBLIGACIONES } from './contabilidad-tributario';
import { NominaCont } from './contabilidad-nomina';
import { RentabilidadCont } from './contabilidad-rentabilidad';

type Pestana = 'resumen' | 'facturas' | 'cartera' | 'compras' | 'egresos' | 'pagos' | 'proveedores' | 'conciliacion' | 'nomina' | 'tributario'
  | 'diario' | 'informes' | 'rentabilidad' | 'parametros' | 'plan' | 'saldos' | 'cierre';
type Tono = 'ambar' | 'verde' | 'rojo' | 'pizarra' | 'cobre' | 'oliva' | 'vino' | 'tinta';
interface Modulo { id: string; texto: string; icono: string; tono: Tono; descripcion: string; items: [Pestana, string][] }

// Los módulos de la contabilidad, en el orden del trabajo diario: lo que entra, lo que sale, el banco,
// la gente, los impuestos, los libros y, al final, lo que se configura una vez.
const MODULOS: Modulo[] = [
  { id: 'panel', texto: 'Panel', icono: 'grafica', tono: 'ambar', descripcion: 'Cómo va la empresa en el periodo y qué está pendiente',
    items: [['resumen', 'Resumen']] },
  { id: 'ventas', texto: 'Ventas y cartera', icono: 'recibo', tono: 'verde', descripcion: 'Facturas a los clientes, cobros, notas y cartera',
    items: [['facturas', 'Facturas y cobros'], ['cartera', 'Cartera']] },
  { id: 'compras', texto: 'Compras y pagos', icono: 'billetera', tono: 'cobre', descripcion: 'Facturas de proveedores, egresos y pagos a conductores',
    items: [['compras', 'Compras'], ['egresos', 'Comprobantes de egreso'], ['pagos', 'Pagos a conductores'], ['proveedores', 'Proveedores']] },
  { id: 'bancos', texto: 'Bancos', icono: 'banco', tono: 'pizarra', descripcion: 'Extracto contra libros, mes a mes',
    items: [['conciliacion', 'Conciliación bancaria']] },
  { id: 'nomina', texto: 'Nómina y activos', icono: 'personas', tono: 'oliva', descripcion: 'Empleados, nómina, aportes y activos fijos',
    items: [['nomina', 'Nómina y activos fijos']] },
  { id: 'impuestos', texto: 'Impuestos', icono: 'porcentaje', tono: 'vino', descripcion: 'Retenciones, ICA, exógena, certificados y factura electrónica',
    items: [['tributario', 'Tributario']] },
  { id: 'libros', texto: 'Libros e informes', icono: 'libro', tono: 'tinta', descripcion: 'Libro diario, estados financieros, mayor, auxiliares y rentabilidad',
    items: [['diario', 'Libro diario'], ['informes', 'Estados e informes'], ['rentabilidad', 'Rentabilidad']] },
  { id: 'config', texto: 'Configuración', icono: 'ajustes', tono: 'pizarra', descripcion: 'Parámetros, plan de cuentas, saldos iniciales y cierres',
    items: [['parametros', 'Parámetros y retenciones'], ['plan', 'Plan de cuentas'], ['saldos', 'Saldos iniciales'], ['cierre', 'Cierres']] },
];
// Encabezado de cada sección: qué es y qué se hace ahí
const SECCIONES: Record<Pestana, string> = {
  resumen: 'Cifras del periodo escogido y lo que está pendiente de cobrar, pagar o declarar.',
  facturas: 'Facturas a los clientes con sus viajes, retenciones, notas crédito o débito y cobros.',
  cartera: 'Lo que deben los clientes: saldo por factura y por antigüedad.',
  compras: 'Causación de las facturas de proveedores (con el XML de la DIAN) y sus retenciones.',
  egresos: 'Pagos a proveedores con su comprobante de egreso y el 4x1000.',
  pagos: 'Liquidaciones de conductores pendientes de pago. Se liquidan en «Pago a conductores».',
  proveedores: 'Datos fiscales de cada proveedor: deciden las retenciones que se le practican.',
  conciliacion: 'Extracto del banco contra los libros: lo que falta en cada lado y la diferencia.',
  nomina: 'Empleados, liquidación de la nómina, aportes, provisiones y activos fijos con su depreciación.',
  tributario: 'Retención en la fuente (350), ICA, vencimientos, exógena, certificados y factura electrónica.',
  diario: 'Todos los asientos del periodo. Los de documentos se anulan desde su documento.',
  informes: 'Estados financieros, libros y cuentas por cobrar y pagar. Todos se descargan en Excel.',
  rentabilidad: 'Ingresos y costos por viaje, vehículo, cliente o ruta.',
  parametros: 'Modelo de ingresos, tipo de sociedad y tabla de retenciones de la empresa.',
  plan: 'Plan único de cuentas de la empresa.',
  saldos: 'Saldos de la contabilidad anterior a la fecha de corte, pegados desde Excel.',
  cierre: 'Cierre de cada mes (bloquea los registros) y cierre contable del año.',
};
const INFORMES: { grupo: string; items: [string, string][] }[] = [
  { grupo: 'Estados financieros', items: [['balance', 'Balance general'], ['resultados', 'Estado de resultados']] },
  { grupo: 'Libros', items: [['mayor', 'Libro mayor'], ['auxiliar', 'Auxiliar por cuenta'], ['diario', 'Libro diario']] },
  { grupo: 'Cobrar y pagar', items: [['cxc', 'Cuentas por cobrar'], ['cartera', 'Cartera por edades'], ['cxp', 'Por pagar a conductores'], ['cxpProv', 'Por pagar a proveedores']] },
  { grupo: 'Impuestos', items: [['retenciones', 'Retenciones']] },
];
// Orígenes de asiento que se pueden anular desde el libro diario (los de documentos se anulan desde su documento)
const ANULABLES = ['MAN', 'GAS', 'COB', 'PAG', 'SI', 'IMP', 'NPA'];
const NOMBRE_ORIGEN: Record<string, string> = { FAC: 'Factura', COB: 'Cobro', PAG: 'Pago', GAS: 'Gasto', MAN: 'Manual', LIQ: 'Liquidación', PRE: 'Préstamo', ABO: 'Abono',
  CMP: 'Compra', EGR: 'Egreso', SI: 'Saldo inicial', IMP: 'Impuestos', NOM: 'Nómina', DEP: 'Depreciación', CIE: 'Cierre', NC: 'Nota crédito', ND: 'Nota débito', NPA: 'Pago de nómina' };
// Valor de una celda pegada de Excel: «1.234.567», «1234567,00» o «$ 1.234.567» → 1234567
const aNumero = (v: string | undefined) => { const t = String(v || '').replace(/[$\s]/g, '').replace(/,\d{1,2}$/, '').replace(/[.,]/g, ''); return Number(t) || 0; };
const dosDig = (n: number) => String(n).padStart(2, '0');
const isoDe = (d: Date) => `${d.getFullYear()}-${dosDig(d.getMonth() + 1)}-${dosDig(d.getDate())}`;
const lineaVacia = () => ({ cuenta: '', debito: null as number | null, credito: null as number | null });

@Component({
  selector: 'app-contabilidad',
  imports: [FormsModule, Icono, MenuAcciones, Modal, Moneda, Confirmar, CierreMes, ProveedoresCont, ComprasCont, ConciliacionCont, RetencionesCont, TributarioCont, NominaCont, RentabilidadCont, ...FORMATOS, Paginador],
  template: `
    <div class="pagina-cab"><div><h1>Contabilidad</h1>
      <p class="sutil">Partida doble de {{ parametros().tipoSociedad === 'COOPERATIVA' ? 'la cooperativa' : 'la empresa' }}:
        @if (parametros().modeloIngresos === 'terceros') { modelo de <strong>ingresos para terceros</strong> (2815 + comisión 4145). } @else { modelo de <strong>ingreso bruto</strong>. }
        Información de apoyo; debe revisarla un contador.</p></div>
      @if (puedeGestionar) {
        <div class="acciones">
          <app-menu-acciones texto="Registrar">
            <button (click)="ir('compras')"><app-icono nombre="recibo" />Compra de proveedor<small>Causar una factura (con el XML de la DIAN) y sus retenciones</small></button>
            <button (click)="ir('egresos')"><app-icono nombre="billetera" />Comprobante de egreso<small>Pagar a un proveedor con PDF, correo o WhatsApp</small></button>
            <button (click)="abrir('gasto')"><app-icono nombre="dinero" />Gasto<small>Un pago de la empresa con su soporte</small></button>
            <button (click)="abrir('manual')"><app-icono nombre="editar" />Comprobante contable<small>Asiento de varias líneas escrito a mano</small></button>
          </app-menu-acciones>
          <button class="primario" (click)="abrir('factura')"><app-icono nombre="documento" />Facturar a un cliente</button>
        </div>
      }
    </div>

    <!-- Módulos -->
    <nav class="modulos" aria-label="Módulos de contabilidad">
      @for (m of modulos; track m.id) {
        <button type="button" class="modulo" [attr.data-tono]="m.tono" [class.activo]="modulo().id === m.id" [attr.aria-current]="modulo().id === m.id ? 'page' : null"
          (click)="ir(m.items[0][0])" [title]="m.descripcion">
          <span class="mod-icono"><app-icono [nombre]="m.icono" [tam]="18" /></span>
          <span class="mod-texto">{{ m.texto }}</span>
          @if (insignia(m.id); as n) { <span class="insignia" [class.urgente]="urgente(m.id)">{{ n }}</span> }
        </button>
      }
    </nav>

    <!-- Encabezado de la sección -->
    <section class="seccion-cab" [attr.data-tono]="modulo().tono">
      <div class="seccion-titulo">
        <span class="seccion-icono"><app-icono [nombre]="modulo().icono" [tam]="22" /></span>
        <div><h2>{{ modulo().texto }}@if (modulo().items.length > 1) { <span class="miga">/ {{ nombrePestana() }}</span> }</h2>
          <p>{{ descripcion() }}</p></div>
      </div>
      @if (conPeriodo()) {
        <div class="periodo">
          <div class="segmentos" role="group" aria-label="Periodo rápido">
            @for (r of rapidos; track r[0]) { <button type="button" [class.activo]="rapido() === r[0]" (click)="periodoRapido(r[0])">{{ r[1] }}</button> }
          </div>
          <div class="fechas">
            <label class="sr" for="c-d">Desde</label><input id="c-d" type="date" [(ngModel)]="desde" (change)="rapido.set(''); cargar()" />
            <span aria-hidden="true">→</span>
            <label class="sr" for="c-h">Hasta</label><input id="c-h" type="date" [(ngModel)]="hasta" (change)="rapido.set(''); cargar()" />
          </div>
        </div>
      }
    </section>
    @if (modulo().items.length > 1) {
      <div class="pestanas">
        @for (t of modulo().items; track t[0]) { <button [class.activa]="pestana() === t[0]" (click)="ir(t[0])">{{ t[1] }}</button> }
      </div>
    }

    @switch (pestana()) {
      @case ('resumen') {
        @if (resumen(); as r) {
          <div class="tablero">
            <article class="resultado">
              <div class="res-cab"><span>{{ parametros().tipoSociedad === 'COOPERATIVA' ? 'Excedente' : 'Utilidad' }} del periodo</span>
                <small>{{ desde | dia }} – {{ hasta | dia }}</small></div>
              <strong class="res-cifra" [class.negativo]="r.excedente < 0">{{ r.excedente | pesos }}</strong>
              <div class="res-barra" role="img" [attr.aria-label]="'Costos ' + pct(r.costos, r.ingresos) + '%, gastos ' + pct(r.gastos, r.ingresos) + '% de los ingresos'">
                <span class="costos" [style.width.%]="pct(r.costos, r.ingresos)"></span><span class="gastos" [style.width.%]="pct(r.gastos, r.ingresos)"></span>
              </div>
              <dl class="res-datos">
                <div><dt><i class="punto ingresos"></i>Ingresos</dt><dd>{{ r.ingresos | pesos }}</dd></div>
                <div><dt><i class="punto costos"></i>Costos</dt><dd>{{ r.costos | pesos }}</dd></div>
                <div><dt><i class="punto gastos"></i>Gastos</dt><dd>{{ r.gastos | pesos }}</dd></div>
                <div><dt>Margen</dt><dd>{{ margen(r) }}</dd></div>
              </dl>
            </article>

            <div class="saldos-vivos">
              <button type="button" class="kpi" data-tono="verde" (click)="ir('cartera')">
                <span class="kpi-icono"><app-icono nombre="recibo" [tam]="18" /></span>
                <span class="kpi-txt"><span>Por cobrar a clientes</span><strong>{{ r.porCobrar | pesos }}</strong><small>{{ r.facturasPendientes }} factura(s) pendientes</small></span></button>
              <button type="button" class="kpi" data-tono="rojo" (click)="ir('cartera')">
                <span class="kpi-icono"><app-icono nombre="alerta" [tam]="18" /></span>
                <span class="kpi-txt"><span>Cartera vencida (+30 días)</span><strong [class.negativo]="r.carteraVencida > 0">{{ r.carteraVencida | pesos }}</strong>
                  <small>{{ r.porCobrar ? pct(r.carteraVencida, r.porCobrar) + ' % de lo que se debe' : 'Sin cartera pendiente' }}</small></span></button>
              <button type="button" class="kpi" data-tono="cobre" (click)="ir('pagos')">
                <span class="kpi-icono"><app-icono nombre="camion" [tam]="18" /></span>
                <span class="kpi-txt"><span>Por pagar a conductores</span><strong>{{ r.porPagar | pesos }}</strong><small>{{ r.liquidacionesPendientes }} liquidación(es)</small></span></button>
              <button type="button" class="kpi" data-tono="pizarra" (click)="ir('compras')">
                <span class="kpi-icono"><app-icono nombre="billetera" [tam]="18" /></span>
                <span class="kpi-txt"><span>Por pagar a proveedores</span><strong>{{ r.porPagarProveedores | pesos }}</strong><small>{{ r.comprasPendientes }} compra(s) por pagar</small></span></button>
            </div>

            <article class="tarjeta movimiento">
              <h3>Movimiento del periodo</h3>
              @for (x of movimiento(); track x.t) {
                <div class="mov"><div class="mov-cab"><span>{{ x.t }}</span><strong>{{ x.v | pesos }}</strong></div>
                  <div class="mov-barra"><span [attr.data-tono]="x.tono" [style.width.%]="x.ancho"></span></div>
                  @if (x.nota) { <small>{{ x.nota }}</small> }</div>
              }
            </article>

            <article class="tarjeta pendientes">
              <h3>Pendientes y alertas</h3>
              <ul>
                @for (v of proximosVenc(); track $index) {
                  <li [class.rojo]="v.estado === 'VENCIDO'"><app-icono nombre="calendario" [tam]="16" />
                    <span><strong>{{ v.estado === 'VENCIDO' ? 'Vencido' : 'Vence pronto' }}:</strong> {{ nombreObligacion(v.obligacion) }} {{ v.periodo }} · {{ v.fecha | dia }}</span>
                    <button class="texto pequeno" (click)="ir('tributario')">Ver</button></li>
                }
                @if (r.carteraVencida > 0) {
                  <li class="rojo"><app-icono nombre="alerta" [tam]="16" /><span>Cartera de más de 30 días por {{ r.carteraVencida | pesos }}</span>
                    <button class="texto pequeno" (click)="ir('cartera')">Ver</button></li>
                }
                @if (r.facturasPendientes) {
                  <li><app-icono nombre="recibo" [tam]="16" /><span>{{ r.facturasPendientes }} factura(s) por cobrar</span>
                    <button class="texto pequeno" (click)="ir('facturas')">Ver</button></li>
                }
                @if (r.liquidacionesPendientes) {
                  <li><app-icono nombre="camion" [tam]="16" /><span>{{ r.liquidacionesPendientes }} liquidación(es) de conductores por pagar</span>
                    <button class="texto pequeno" (click)="ir('pagos')">Ver</button></li>
                }
                @if (r.comprasPendientes) {
                  <li><app-icono nombre="billetera" [tam]="16" /><span>{{ r.comprasPendientes }} compra(s) de proveedores por pagar</span>
                    <button class="texto pequeno" (click)="ir('egresos')">Pagar</button></li>
                }
                @if (!proximosVenc().length && !r.carteraVencida && !r.facturasPendientes && !r.liquidacionesPendientes && !r.comprasPendientes) {
                  <li class="verde"><app-icono nombre="check" [tam]="16" /><span>Todo al día: no hay nada pendiente.</span></li>
                }
              </ul>
            </article>

            @if (puedeGestionar) {
              <article class="tarjeta accesos">
                <h3>Accesos rápidos</h3>
                <div class="rejilla-accesos">
                  @for (a of accesos; track a.t) {
                    <button type="button" class="acceso" [attr.data-tono]="a.tono" (click)="accion(a.id)">
                      <span class="kpi-icono"><app-icono [nombre]="a.icono" [tam]="18" /></span><span>{{ a.t }}</span></button>
                  }
                </div>
              </article>
            }
          </div>
        } @else {
          <div class="tablero cargando" aria-busy="true"><div class="hueso alto"></div><div class="hueso"></div><div class="hueso"></div><div class="hueso"></div></div>
        }
      }

      @case ('facturas') {
        <div class="barra-sec">
          <div class="buscar"><app-icono nombre="buscar" [tam]="16" /><label class="sr" for="c-qf">Buscar facturas</label>
            <input id="c-qf" type="search" placeholder="Número, cliente, estado u observación" [ngModel]="q()" (ngModelChange)="q.set($event); buscarFacturas()" /></div>
          @if (puedeGestionar) { <button class="primario" (click)="abrir('factura')"><app-icono nombre="mas" />Facturar a un cliente</button> }
        </div>
        <div class="tabla-caja"><table class="tabla-movil">
          <thead><tr><th>Factura</th><th>Fecha</th><th>Cliente</th><th>Periodo</th><th class="num">Total</th><th class="num">Retenciones</th><th class="num">Neto</th><th class="num">Cobrado</th><th>Estado</th><th></th></tr></thead>
          <tbody>@for (f of listaFact.items(); track f._id) {
            <tr><td data-etiqueta="Factura"><strong>{{ f.numero }}</strong></td><td data-etiqueta="Fecha">{{ f.fecha | dia }}</td><td data-etiqueta="Cliente">{{ f.cliente?.nombre }}</td>
              <td data-etiqueta="Periodo">{{ f.desde | dia }} – {{ f.hasta | dia }} <small class="sutil">({{ f.viajes }} viajes)</small></td><td data-etiqueta="Total" class="num">{{ f.total | pesos }}
                @if (f.modeloIngresos === 'terceros') { <small class="sutil" style="display:block">Terceros {{ f.terceros | pesos }} · propio {{ f.propio | pesos }}</small> }</td>
              <td data-etiqueta="Retenciones" class="num">{{ f.retefuente + f.ica | pesos }}</td><td data-etiqueta="Neto" class="num"><strong>{{ f.neto | pesos }}</strong></td>
              <td data-etiqueta="Cobrado" class="num">{{ f.cobrado | pesos }}
                @for (n of f.notas || []; track n.numero) { <small class="sutil" style="display:block" [class.anulada]="n.estado === 'ANULADA'">{{ n.numero }} {{ n.neto | pesos }}
                  @if (puedeGestionar && n.estado !== 'ANULADA') { <button class="texto pequeno" confirmar="Clic otra vez para anular la nota" (confirmado)="anularNota(f, n)">anular</button> }</small> }</td>
              <td data-etiqueta="Estado"><span class="chip" [class.ok]="f.estado === 'COBRADA'" [class.alerta]="f.estado === 'PENDIENTE'" [class.error]="f.estado === 'ANULADA'">{{ f.estado }}</span></td>
              <td class="celda-acciones"><div class="acciones" style="justify-content:flex-end">@if (puedeGestionar && f.estado === 'PENDIENTE') {
                <button class="pequeno primario" (click)="abrir('cobro', { factura: f.numero, valor: saldo(f) })">Registrar cobro</button>
                <button class="pequeno" (click)="abrir('nota', { factura: f.numero, tipoNota: 'CREDITO', motivo: '' })">Nota</button>
                @if (!f.cobrado && !notasVigentes(f)) { <button class="pequeno peligro" confirmar="Clic otra vez para anular" (confirmado)="anularFactura(f)">Anular</button> }
              }</div></td></tr>
          } @empty { <tr><td colspan="10" class="vacio">{{ listaFact.cargando() ? 'Cargando…' : 'Sin facturas. Use «Facturar a un cliente» para crear la primera.' }}</td></tr> }</tbody></table>
          <app-paginador [total]="listaFact.total()" [pagina]="listaFact.pagina()" [porPagina]="listaFact.porPagina()" [cargando]="listaFact.cambiando()" unidad="facturas" (cambio)="listaFact.ir($event)" /></div>
      }

      @case ('cartera') {
        <div class="barra-sec">
          <div class="segmentos" role="group" aria-label="Vista de cartera">
            <button type="button" [class.activo]="tipoInforme() === 'cartera'" (click)="tipoInforme.set('cartera'); cargar()">Por edades</button>
            <button type="button" [class.activo]="tipoInforme() === 'cxc'" (click)="tipoInforme.set('cxc'); cargar()">Por factura</button>
          </div>
          <div class="buscar"><app-icono nombre="buscar" [tam]="16" /><label class="sr" for="c-qc">Buscar en la cartera</label>
            <input id="c-qc" type="search" placeholder="Cliente o factura" [ngModel]="q()" (ngModelChange)="q.set($event)" /></div>
          <button (click)="excelInforme()"><app-icono nombre="descargar" />Excel</button>
        </div>
        @if (informe(); as inf) {
          <div class="tabla-caja"><table>
            <thead><tr>@for (c of inf.columnas; track c) { <th>{{ c }}</th> }</tr></thead>
            <tbody>@for (f of filasInforme(); track $index) {
              <tr [class.total]="!f[0] && !f[1]">@for (v of f; track $index) { <td [class.num]="esNumero(v)">{{ esNumero(v) ? (v | pesos) : (esFecha(v) ? (v | dia) : v) }}</td> }</tr>
            } @empty { <tr><td [attr.colspan]="inf.columnas.length" class="vacio">Ningún cliente debe nada</td></tr> }</tbody></table></div>
        }
      }

      @case ('pagos') {
        <div class="barra-sec">
          <div class="buscar"><app-icono nombre="buscar" [tam]="16" /><label class="sr" for="c-qp">Buscar liquidaciones</label>
            <input id="c-qp" type="search" placeholder="Liquidación, conductor o placa" [ngModel]="q()" (ngModelChange)="q.set($event)" /></div>
        </div>
        <div class="tabla-caja"><table class="tabla-movil">
          <thead><tr><th>Liquidación</th><th>Fecha</th><th>Conductor</th><th>Placa</th><th class="num">Neto</th><th class="num">Pagado</th><th class="num">Saldo</th><th></th></tr></thead>
          <tbody>@for (l of pagPagos.items(); track l.numero) {
            <tr><td data-etiqueta="Liquidación"><strong>{{ l.numero }}</strong>@if (l.sinCumplir?.length) { <br /><span class="chip alerta" [title]="l.sinCumplir.join('\n')">{{ l.sinCumplir.length }} sin cumplir en el RNDC</span> }</td><td data-etiqueta="Fecha">{{ l.fecha | dia }}</td><td data-etiqueta="Conductor">{{ l.conductor }}</td><td data-etiqueta="Placa">{{ l.placa }}</td>
              <td data-etiqueta="Neto" class="num">{{ l.neto | pesos }}</td><td data-etiqueta="Pagado" class="num">{{ l.pagado | pesos }}</td><td data-etiqueta="Saldo" class="num"><strong>{{ l.saldo | pesos }}</strong></td>
              <td>@if (puedeGestionar) { <button class="pequeno primario" (click)="abrir('pago', { liquidacion: l.numero, valor: l.saldo, sinCumplir: l.sinCumplir || [], motivo: '' })">Registrar pago</button> }</td></tr>
          } @empty { <tr><td colspan="8" class="vacio">No hay pagos pendientes a conductores</td></tr> }</tbody></table>
          <app-paginador [total]="pagPagos.total()" [pagina]="pagPagos.pagina()" [porPagina]="pagPagos.porPagina()" unidad="liquidaciones" (cambio)="pagPagos.ir($event)" /></div>
      }

      @case ('diario') {
        <div class="barra-sec">
          <div class="buscar"><app-icono nombre="buscar" [tam]="16" /><label class="sr" for="c-qd">Buscar asientos</label>
            <input id="c-qd" type="search" placeholder="Número, documento, tercero, cuenta o concepto" [ngModel]="q()" (ngModelChange)="q.set($event)" /></div>
          @if (puedeGestionar) { <button (click)="abrir('manual')"><app-icono nombre="mas" />Comprobante contable</button> }
        </div>
        <div class="tabla-caja"><table class="tabla-movil diario">
          <thead><tr><th>Asiento</th><th>Fecha</th><th>Origen</th><th>Documento</th><th>Concepto</th><th>Cuenta</th><th class="num">Débito</th><th class="num">Crédito</th><th></th></tr></thead>
          <tbody>@for (a of pagDiario.items(); track a._id) {
            @for (l of a.lineas; track $index; let i = $index) {
              <tr [class.anulado]="a.estado === 'ANULADO'" [class.primera]="i === 0">
                <td data-etiqueta="Asiento">@if (i === 0) { <strong>{{ a.numero }}</strong> @if (a.estado === 'ANULADO') { <span class="chip error">ANULADO</span> } }</td>
                <td data-etiqueta="Fecha">{{ i === 0 ? (a.fecha | dia) : '' }}</td>
                <td data-etiqueta="Origen">@if (i === 0) { <span class="origen">{{ nombreOrigen(a.origen) }}</span> }</td>
                <td data-etiqueta="Documento">{{ i === 0 ? a.documento : '' }}</td><td data-etiqueta="Concepto">{{ i === 0 ? a.concepto : '' }}@if (i === 0 && a.tercero) { <small class="sutil" style="display:block">{{ a.tercero }}</small> }</td>
                <td data-etiqueta="Cuenta"><span class="cta">{{ l.cuenta }}</span> {{ l.nombre }}</td>
                <td data-etiqueta="Débito" class="num">{{ l.debito ? (l.debito | pesos) : '' }}</td><td data-etiqueta="Crédito" class="num">{{ l.credito ? (l.credito | pesos) : '' }}</td>
                <td>@if (i === 0 && puedeGestionar && a.estado === 'ACTIVO' && anulables.includes(a.origen)) {
                  <button class="pequeno peligro" confirmar="Clic otra vez para anular" (confirmado)="anularAsiento(a)">Anular</button> }</td>
              </tr>
            }
          } @empty { <tr><td colspan="9" class="vacio">Sin asientos en el periodo</td></tr> }</tbody></table>
          <app-paginador [total]="pagDiario.total()" [pagina]="pagDiario.pagina()" [porPagina]="pagDiario.porPagina()" unidad="asientos" (cambio)="pagDiario.ir($event)" /></div>
      }

      @case ('informes') {
        <div class="informes">
          <aside class="lista-informes" aria-label="Informes">
            @for (g of informes; track g.grupo) {
              <p class="grupo">{{ g.grupo }}</p>
              @for (i of g.items; track i[0]) {
                <button type="button" [class.activo]="tipoInforme() === i[0]" (click)="tipoInforme.set(i[0]); cargar()">{{ i[1] }}</button>
              }
            }
          </aside>
          <div class="informe-cuerpo">
            <div class="barra-sec">
              @if (tipoInforme() === 'auxiliar') {
                <div class="campo"><label for="c-cta">Cuenta</label><select id="c-cta" [(ngModel)]="cuentaAux" (change)="cargar()">
                  @for (c of cuentas(); track c.codigo) { <option [value]="c.codigo">{{ c.codigo }} {{ c.nombre }}</option> }</select></div>
                <div class="campo"><label for="c-ter">NIT / cédula</label><input id="c-ter" inputmode="numeric" [(ngModel)]="terceroAux" (change)="cargar()" placeholder="Todos los terceros" /></div>
              }
              @if (tipoInforme() === 'mayor') {
                <div class="campo"><label for="c-niv">Nivel</label><select id="c-niv" [(ngModel)]="nivelMayor" (change)="cargar()">
                  <option value="1">Clase</option><option value="2">Grupo</option><option value="4">Cuenta</option><option value="6">Subcuenta</option></select></div>
              }
              <div class="buscar"><app-icono nombre="buscar" [tam]="16" /><label class="sr" for="c-qi">Filtrar el informe</label>
                <input id="c-qi" type="search" placeholder="Filtrar filas" [ngModel]="q()" (ngModelChange)="q.set($event)" /></div>
              <button (click)="excelInforme()" [disabled]="!informe()"><app-icono nombre="descargar" />Excel</button>
            </div>
            @if (informe(); as inf) {
              <h3 class="titulo-informe">{{ inf.titulo }}</h3>
              <div class="tabla-caja"><table>
                <thead><tr>@for (c of inf.columnas; track c) { <th>{{ c }}</th> }</tr></thead>
                <tbody>@for (f of filasInforme(); track $index) {
                  <tr [class.total]="!f[0] && !f[1]">@for (v of f; track $index) { <td [class.num]="esNumero(v)">{{ esNumero(v) ? (v | pesos) : (esFecha(v) ? (v | dia) : v) }}</td> }</tr>
                } @empty { <tr><td [attr.colspan]="inf.columnas.length" class="vacio">Sin datos en el periodo</td></tr> }</tbody></table></div>
            } @else { <div class="hueso alto"></div> }
          </div>
        </div>
      }

      @case ('plan') {
        <div class="barra-sec">
          <div class="segmentos" role="group" aria-label="Clase de cuenta">
            @for (c of clases; track c[0]) { <button type="button" [class.activo]="clase() === c[0]" (click)="clase.set(c[0])">{{ c[1] }}</button> }
          </div>
          <div class="buscar"><app-icono nombre="buscar" [tam]="16" /><label class="sr" for="c-qk">Buscar cuentas</label>
            <input id="c-qk" type="search" placeholder="Código o nombre" [ngModel]="q()" (ngModelChange)="q.set($event)" /></div>
          @if (puedeGestionar) { <button (click)="abrir('cuenta')"><app-icono nombre="mas" />Agregar cuenta</button> }
        </div>
        <div class="tabla-caja"><table class="tabla-movil">
          <thead><tr><th>Código</th><th>Cuenta</th><th>Tipo</th><th>Naturaleza</th></tr></thead>
          <tbody>@for (c of pagCuentas.items(); track c._id) {
            <tr [class.nivel-1]="c.codigo.length === 1" [class.nivel-2]="c.codigo.length === 2" [class.nivel-4]="c.codigo.length === 4">
              <td data-etiqueta="Código"><span class="cta">{{ c.codigo }}</span></td><td data-etiqueta="Cuenta">{{ c.nombre }}</td><td data-etiqueta="Tipo">{{ c.tipo }}</td>
              <td data-etiqueta="Naturaleza">{{ c.naturaleza === 'D' ? 'Débito' : 'Crédito' }}</td></tr>
          } @empty { <tr><td colspan="4" class="vacio">Ninguna cuenta coincide</td></tr> }</tbody></table>
          <app-paginador [total]="pagCuentas.total()" [pagina]="pagCuentas.pagina()" [porPagina]="pagCuentas.porPagina()" unidad="cuentas" (cambio)="pagCuentas.ir($event)" /></div>
      }

      @case ('saldos') {
        <ol class="pasos">
          <li><strong>Prepare en Excel</strong> las columnas <em>Cuenta · NIT/cédula · Nombre del tercero · Documento · Débito · Crédito</em>, una fila por cuenta, tercero y documento.</li>
          <li><strong>Copie y pegue</strong> las filas abajo y revise que cada cuenta exista y que débitos y créditos sumen igual.</li>
          <li><strong>Registre:</strong> se crea un asiento por tercero y documento; la cuenta puente 3910 queda en cero.</li>
        </ol>
        <div class="formulario" style="grid-template-columns:200px 1fr;align-items:start">
          <div class="campo"><label for="si-f">Fecha de corte</label><input id="si-f" type="date" [(ngModel)]="saldosFecha" /></div>
          <div class="campo"><label for="si-t">Filas pegadas desde Excel</label><textarea id="si-t" rows="6" [ngModel]="saldosTexto()" (ngModelChange)="saldosTexto.set($event)"
            placeholder="1110&#9;&#9;&#9;&#9;5000000&#9;0"></textarea></div>
        </div>
        @if (saldosFilas().length) {
          <div class="tabla-caja" style="margin-top:10px"><table class="tabla-movil">
            <thead><tr><th>Cuenta</th><th>Nombre</th><th>NIT / cédula</th><th>Tercero</th><th>Documento</th><th class="num">Débito</th><th class="num">Crédito</th></tr></thead>
            <tbody>@for (f of saldosFilas(); track $index) {
              <tr><td data-etiqueta="Cuenta">{{ f.cuenta }}</td><td data-etiqueta="Nombre" [class.negativo]="!nombreCuenta(f.cuenta)">{{ nombreCuenta(f.cuenta) || 'No existe en el plan de cuentas' }}</td>
                <td data-etiqueta="NIT">{{ f.terceroDoc }}</td><td data-etiqueta="Tercero">{{ f.tercero }}</td><td data-etiqueta="Documento">{{ f.documento }}</td>
                <td data-etiqueta="Débito" class="num">{{ f.debito ? (f.debito | pesos) : '' }}</td><td data-etiqueta="Crédito" class="num">{{ f.credito ? (f.credito | pesos) : '' }}</td></tr>
            }
            <tr class="total"><td></td><td>Sumas</td><td></td><td></td><td></td><td class="num">{{ saldosTotales().d | pesos }}</td><td class="num">{{ saldosTotales().c | pesos }}</td></tr></tbody></table></div>
          <div class="acciones" style="margin-top:10px">
            @if (saldosTotales().d !== saldosTotales().c) { <span class="chip error">Diferencia {{ saldosTotales().d - saldosTotales().c | pesos }}</span> }
            @if (saldosSinCuenta()) { <span class="chip error">{{ saldosSinCuenta() }} fila(s) con cuentas que no existen</span> }
            @if (puedeGestionar) { <button class="primario" [disabled]="trabajando() || saldosTotales().d !== saldosTotales().c || saldosSinCuenta() > 0" (click)="registrarSaldos()">Registrar saldos iniciales</button> }
          </div>
        }
      }

      @case ('parametros') {
        <div class="parametros">
          <article class="tarjeta">
            <h3>Modelo contable</h3>
            <div class="opciones-modelo" role="radiogroup" aria-label="Modelo de ingresos">
              <label class="opcion" [class.activa]="parametros().modeloIngresos === 'bruto'">
                <input type="radio" name="modelo" value="bruto" [disabled]="!puedeGestionar" [ngModel]="parametros().modeloIngresos" (ngModelChange)="parametros.set({ ...parametros(), modeloIngresos: $event })" />
                <strong>Ingreso bruto</strong><small>Todo lo facturado es ingreso (4135) y el flete del conductor es costo (6155).</small></label>
              <label class="opcion" [class.activa]="parametros().modeloIngresos === 'terceros'">
                <input type="radio" name="modelo" value="terceros" [disabled]="!puedeGestionar" [ngModel]="parametros().modeloIngresos" (ngModelChange)="parametros.set({ ...parametros(), modeloIngresos: $event })" />
                <strong>Ingresos para terceros</strong><small>Flete y auxiliar del conductor al pasivo 2815; solo la comisión es ingreso propio (4145). Art. 102-2 del Estatuto Tributario.</small></label>
            </div>
            <p class="sutil">El cambio aplica a las facturas y liquidaciones nuevas; confírmelo con el contador.</p>
            <div class="campo" style="max-width:320px"><label for="pa-s">Tipo de sociedad</label>
              <select id="pa-s" [ngModel]="parametros().tipoSociedad" (ngModelChange)="parametros.set({ ...parametros(), tipoSociedad: $event })" [disabled]="!puedeGestionar">
                <option value="SAS">S.A.S.</option><option value="LTDA">Limitada</option><option value="SA">Sociedad anónima</option><option value="COOPERATIVA">Cooperativa</option><option value="OTRA">Otra</option></select></div>
            @if (puedeGestionar) { <div class="acciones" style="margin-top:12px"><button class="primario" [disabled]="trabajando()" (click)="guardarParametros()">Guardar parámetros</button></div> }
          </article>
          <article class="tarjeta"><h3>Retenciones</h3><app-cont-retenciones /></article>
        </div>
      }

      @case ('cierre') {
        <div class="cierres">
          <article class="tarjeta"><h3><app-icono nombre="calendario" [tam]="18" />Cierre de mes</h3><app-cierre-mes [embebido]="true" /></article>
          <article class="tarjeta"><h3><app-icono nombre="candado" [tam]="18" />Cierre del año</h3><app-cont-nomina vista="cierre" /></article>
        </div>
      }
      @case ('proveedores') { <app-cont-proveedores /> }
      @case ('compras') { <app-cont-compras vista="compras" /> }
      @case ('egresos') { <app-cont-compras vista="egresos" /> }
      @case ('conciliacion') { <app-cont-conciliacion /> }
      @case ('tributario') { <app-cont-tributario /> }
      @case ('nomina') { <app-cont-nomina /> }
      @case ('rentabilidad') { <app-cont-rentabilidad /> }
    }

    <app-modal [titulo]="tituloForm()" [abierto]="!!form()" (cerrar)="form.set(null)" [ancho]="form()?.tipo === 'manual' || form()?.tipo === 'factura'">
      @if (form(); as fm) {
        <form id="form-cont" class="formulario" style="grid-template-columns:1fr" (ngSubmit)="guardar()">
          @switch (fm.tipo) {
            @case ('factura') {
              <div class="campo"><label for="ff-c">Cliente</label><select id="ff-c" name="c" [(ngModel)]="fm.cliente" (change)="revisarCruces(); viajesFactura.set([])" required><option value="">Seleccione…</option>
                @for (c of clientes(); track c._id) { <option [value]="c._id">{{ c.nombre }}</option> }</select></div>
              <div class="dos">
                <div class="campo"><label for="ff-d">Desde</label><input id="ff-d" type="date" name="d" [(ngModel)]="fm.desde" (change)="revisarCruces(); viajesFactura.set([])" required /></div>
                <div class="campo"><label for="ff-h">Hasta</label><input id="ff-h" type="date" name="h" [(ngModel)]="fm.hasta" (change)="revisarCruces(); viajesFactura.set([])" required /></div>
              </div>
              @if (cruces().length) {
                <div class="mensaje alerta"><strong>El periodo se cruza con otras facturas de este cliente:</strong>
                  <ul>@for (x of cruces(); track x.numero) { <li>{{ x.numero }}: {{ x.desde | dia }} a {{ x.hasta | dia }} ({{ x.neto | pesos }})</li> }</ul>
                  <label class="casilla"><input type="checkbox" name="pc" [(ngModel)]="fm.permitirCruce" />Facturar de todos modos</label></div>
              }
              <div class="acciones"><button type="button" class="pequeno" (click)="cargarViajesFactura()" [disabled]="!fm.cliente">Escoger los viajes uno a uno</button>
                @if (viajesFactura().length) { <span class="sutil">{{ seleccionados().length }} de {{ viajesFactura().length }} viajes · {{ totalSeleccion().cobro | pesos }}</span> }</div>
              @if (viajesFactura().length) {
                <div class="tabla-caja" style="max-height:260px;overflow:auto"><table>
                  <thead><tr><th><input type="checkbox" aria-label="Todos" [checked]="seleccionados().length === viajesFactura().length" (change)="marcarTodos($any($event.target).checked)" /></th>
                    <th>N°</th><th>Fecha</th><th>Placa</th><th>Destino</th><th class="num">Cobro</th><th class="num">Terceros</th><th class="num">Propio</th></tr></thead>
                  <tbody>@for (v of viajesFactura(); track v._id) {
                    <tr><td><input type="checkbox" [attr.aria-label]="'Viaje ' + v.numero" [checked]="marcados().has(v._id)" (change)="marcar(v._id, $any($event.target).checked)" /></td>
                      <td>{{ v.numero }}</td><td>{{ v.fecha | dia }}</td><td>{{ v.placa }}</td><td>{{ v.destino }}</td>
                      <td class="num">{{ v.cobro | pesos }}</td><td class="num">{{ v.terceros | pesos }}</td><td class="num">{{ v.propio | pesos }}</td></tr>
                  }</tbody></table></div>
                <p class="sutil">Total escogido {{ totalSeleccion().cobro | pesos }}@if (modeloViajes() === 'terceros') { · para terceros {{ totalSeleccion().terceros | pesos }} · comisión propia {{ totalSeleccion().propio | pesos }} }.</p>
              }
              <div class="dos">
                <div class="campo"><label for="ff-r">% Retefuente</label><input id="ff-r" type="number" step="0.01" min="0" max="20" name="r" [(ngModel)]="fm.retefuentePct" /><small>1 = lo normal; aplica a todos los viajes.</small></div>
                <div class="campo"><label for="ff-i">% ReteICA (opcional)</label><input id="ff-i" type="number" step="0.001" min="0" max="5" name="i" [(ngModel)]="fm.icaPct" /></div>
              </div>
              <p class="sutil">Suma la tarifa y el auxiliar de los viajes del cliente en el rango (o de los escogidos), según su política de auxiliar. No entran los viajes con «[NO FACTURAR]» ni los ya facturados. Sin IVA.</p>
            }
            @case ('nota') {
              <div class="campo"><label for="fn-t">Tipo de nota ({{ fm.factura }})</label><select id="fn-t" name="t" [(ngModel)]="fm.tipoNota">
                <option value="CREDITO">Nota crédito (descuento, devolución, error en más)</option><option value="DEBITO">Nota débito (cobro adicional, error en menos)</option></select></div>
              <div class="campo"><label for="fn-v">Valor (antes de retenciones)</label><div class="moneda"><input id="fn-v" moneda name="v" [(ngModel)]="fm.valor" required /></div></div>
              <div class="campo"><label for="fn-m">Motivo</label><input id="fn-m" name="m" [(ngModel)]="fm.motivo" required /></div>
              <div class="campo"><label for="fn-f">Fecha</label><input id="fn-f" type="date" name="f" [(ngModel)]="fm.fecha" /></div>
              <div class="campo"><label for="fn-c">CUDE (cuando la DIAN la valide)</label><input id="fn-c" name="c" [(ngModel)]="fm.cude" /></div>
              <p class="sutil">La nota toma el asiento de la factura en proporción (ingreso, terceros y retenciones) y ajusta el saldo por cobrar.</p>
            }
            @case ('cobro') {
              <div class="campo"><label for="fc-v">Valor cobrado ({{ fm.factura }})</label><div class="moneda"><input id="fc-v" moneda name="v" [(ngModel)]="fm.valor" required /></div></div>
              <div class="campo"><label for="fc-f">Fecha</label><input id="fc-f" type="date" name="f" [(ngModel)]="fm.fecha" /></div>
              <div class="campo"><label for="fc-k">Recibe en</label><select id="fc-k" name="k" [(ngModel)]="fm.cuenta"><option value="1110">1110 Bancos</option><option value="1105">1105 Caja</option></select></div>
            }
            @case ('pago') {
              @if (fm.sinCumplir?.length) {
                <div class="mensaje alerta" role="alert" style="grid-column:1/-1"><strong>Hay {{ fm.sinCumplir.length === 1 ? 'un viaje' : fm.sinCumplir.length + ' viajes' }} sin cumplir en el RNDC</strong>
                  <ul style="margin:6px 0 0;padding-left:18px">@for (x of fm.sinCumplir; track x) { <li>{{ x }}</li> }</ul>
                  <p style="margin:8px 0 0">{{ esAdmin ? 'Cúmplalos primero, o autorice el pago con el motivo: queda registrado en la auditoría con su usuario.' : 'El saldo se puede pagar cuando estén cumplidos. Solo el administrador puede autorizar una excepción.' }}</p></div>
                @if (esAdmin) {
                  <div class="campo" style="grid-column:1/-1"><label for="fp-m">Motivo de la autorización</label><textarea id="fp-m" name="motivo" rows="2" minlength="10" maxlength="300" required [(ngModel)]="fm.motivo" placeholder="Por qué se paga antes de cumplir (mínimo 10 caracteres)"></textarea></div>
                }
              }
              <div class="campo"><label for="fp-v">Valor pagado ({{ fm.liquidacion }})</label><div class="moneda"><input id="fp-v" moneda name="v" [(ngModel)]="fm.valor" required /></div></div>
              <div class="campo"><label for="fp-f">Fecha</label><input id="fp-f" type="date" name="f" [(ngModel)]="fm.fecha" /></div>
              <div class="campo"><label for="fp-k">Paga desde</label><select id="fp-k" name="k" [(ngModel)]="fm.cuenta"><option value="1110">1110 Bancos</option><option value="1105">1105 Caja</option></select></div>
            }
            @case ('gasto') {
              <div class="dos">
                <div class="campo"><label for="fg-f">Fecha</label><input id="fg-f" type="date" name="f" [(ngModel)]="fm.fecha" required /></div>
                <div class="campo"><label for="fg-v">Valor</label><div class="moneda"><input id="fg-v" moneda name="v" [(ngModel)]="fm.valor" required /></div></div>
              </div>
              <div class="campo"><label for="fg-c">Cuenta del gasto</label><select id="fg-c" name="c" [(ngModel)]="fm.cuenta" required>
                @for (c of cuentasGasto(); track c.codigo) { <option [value]="c.codigo">{{ c.codigo }} {{ c.nombre }}</option> }</select></div>
              <div class="campo"><label for="fg-x">Concepto</label><input id="fg-x" name="x" [(ngModel)]="fm.concepto" required minlength="3" /></div>
              <div class="dos">
                <div class="campo"><label for="fg-t">Proveedor / tercero</label><input id="fg-t" name="t" [(ngModel)]="fm.tercero" /></div>
                <div class="campo"><label for="fg-pl">Vehículo (placa, opcional)</label><input id="fg-pl" name="pl" [(ngModel)]="fm.placa" maxlength="7" style="text-transform:uppercase" placeholder="Para la rentabilidad" /></div>
              </div>
              <div class="campo"><label for="fg-p">Pagado con</label><select id="fg-p" name="p" [(ngModel)]="fm.formaPago"><option value="1110">1110 Bancos</option><option value="1105">1105 Caja</option><option value="2335">2335 Por pagar</option></select></div>
            }
            @case ('manual') {
              <div class="tres">
                <div class="campo"><label for="fm-f">Fecha</label><input id="fm-f" type="date" name="f" [(ngModel)]="fm.fecha" required /></div>
                <div class="campo"><label for="fm-doc">Documento (opcional)</label><input id="fm-doc" name="doc" [(ngModel)]="fm.documento" maxlength="40" /></div>
                <div class="campo"><label for="fm-cc">Centro de costo (opcional)</label><input id="fm-cc" name="cc" [(ngModel)]="fm.centroCosto" maxlength="40" /></div>
              </div>
              <div class="campo"><label for="fm-x">Concepto</label><input id="fm-x" name="x" [(ngModel)]="fm.concepto" required minlength="3" maxlength="200" /></div>
              <div class="dos">
                <div class="campo"><label for="fm-td">NIT / cédula del tercero (opcional)</label><input id="fm-td" name="td" inputmode="numeric" [(ngModel)]="fm.terceroDoc" maxlength="20" /></div>
                <div class="campo"><label for="fm-tn">Nombre del tercero</label><input id="fm-tn" name="tn" [(ngModel)]="fm.tercero" maxlength="120" /></div>
              </div>
              <datalist id="cuentas-lista">@for (c of cuentas(); track c.codigo) { <option [value]="c.codigo">{{ c.nombre }}</option> }</datalist>
              <div class="tabla-caja"><table class="lineas">
                <thead><tr><th>Cuenta</th><th class="num">Débito</th><th class="num">Crédito</th><th></th></tr></thead>
                <tbody>@for (l of lineasManual(); track $index; let i = $index) {
                  <tr><td><input [attr.aria-label]="'Cuenta de la línea ' + (i + 1)" list="cuentas-lista" [name]="'lc' + i" [(ngModel)]="l.cuenta" (ngModelChange)="tocarLineas()" placeholder="Código" inputmode="numeric" />
                      <small class="sutil" [class.negativo]="l.cuenta && !nombreCuenta(l.cuenta)">{{ l.cuenta ? (nombreCuenta(l.cuenta) || 'No existe') : '' }}</small></td>
                    <td><div class="moneda"><input moneda [attr.aria-label]="'Débito de la línea ' + (i + 1)" [name]="'ld' + i" [(ngModel)]="l.debito" (ngModelChange)="tocarLineas()" /></div></td>
                    <td><div class="moneda"><input moneda [attr.aria-label]="'Crédito de la línea ' + (i + 1)" [name]="'lr' + i" [(ngModel)]="l.credito" (ngModelChange)="tocarLineas()" /></div></td>
                    <td>@if (lineasManual().length > 2) { <button type="button" class="pequeno texto" [attr.aria-label]="'Quitar la línea ' + (i + 1)" (click)="quitarLinea(i)"><app-icono nombre="x" [tam]="14" /></button> }</td></tr>
                }
                <tr class="total"><td>Sumas</td><td class="num">{{ sumasManual().d | pesos }}</td><td class="num">{{ sumasManual().c | pesos }}</td><td></td></tr></tbody></table></div>
              <div class="acciones">
                <button type="button" class="pequeno" (click)="agregarLinea()"><app-icono nombre="mas" [tam]="14" />Agregar línea</button>
                @if (sumasManual().d !== sumasManual().c) { <span class="chip error">Diferencia {{ sumasManual().d - sumasManual().c | pesos }}</span> }
                @else if (sumasManual().d > 0) { <span class="chip ok">Cuadra</span> }
              </div>
            }
            @case ('cuenta') {
              <div class="campo"><label for="fk-c">Código</label><input id="fk-c" name="c" [(ngModel)]="fm.codigo" required pattern="[0-9]{4,10}" inputmode="numeric" /><small>De 4 a 10 dígitos, dentro de una cuenta que ya exista.</small></div>
              <div class="campo"><label for="fk-n">Nombre</label><input id="fk-n" name="n" [(ngModel)]="fm.nombre" required /></div>
              <div class="dos">
                <div class="campo"><label for="fk-t">Tipo</label><select id="fk-t" name="t" [(ngModel)]="fm.tipoCuenta">@for (t of ['ACTIVO', 'PASIVO', 'PATRIMONIO', 'INGRESO', 'GASTO', 'COSTO']; track t) { <option [value]="t">{{ t }}</option> }</select></div>
                <div class="campo"><label for="fk-z">Naturaleza</label><select id="fk-z" name="z" [(ngModel)]="fm.naturaleza"><option value="D">Débito</option><option value="C">Crédito</option></select></div>
              </div>
            }
          }
        </form>
      }
      <ng-container pie><button type="button" (click)="form.set(null)">Cancelar</button>
        <button class="primario" type="submit" form="form-cont" [disabled]="trabajando() || (form()?.tipo === 'manual' && !manualValido()) || pagoBloqueado()">{{ form()?.sinCumplir?.length && esAdmin ? 'Autorizar y pagar' : 'Guardar' }}</button></ng-container>
    </app-modal>`,
  styles: [`
    :host { --t: var(--primario-borde); --t-fondo: var(--primario-claro); --t-texto: var(--primario-texto); }
    [data-tono='ambar'] { --t: #dca300; --t-fondo: #fff6dc; --t-texto: #8a5a00; }
    [data-tono='verde'] { --t: var(--verde); --t-fondo: var(--verde-claro); --t-texto: var(--verde-texto); }
    [data-tono='rojo'] { --t: var(--rojo); --t-fondo: var(--rojo-claro); --t-texto: var(--rojo-texto); }
    [data-tono='cobre'] { --t: #b8560a; --t-fondo: #fff1e2; --t-texto: #7a3407; }
    [data-tono='pizarra'] { --t: #5a6474; --t-fondo: #eef1f5; --t-texto: #2a313c; }
    [data-tono='oliva'] { --t: #5f7a1f; --t-fondo: #f1f6e4; --t-texto: #3d5012; }
    [data-tono='vino'] { --t: #9b2c5a; --t-fondo: #fbe9f0; --t-texto: #6b1a3c; }
    [data-tono='tinta'] { --t: #222936; --t-fondo: #e9ecf1; --t-texto: #161b24; }
    :host-context([data-tema='oscuro']) [data-tono] { --t-fondo: color-mix(in srgb, var(--t) 22%, transparent); --t-texto: color-mix(in srgb, var(--t) 45%, white); }

    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .negativo { color: var(--rojo); }
    tr.anulado td { color: var(--gris-5); text-decoration: line-through; } small.anulada { text-decoration: line-through; }
    tr.total td { font-weight: 700; background: var(--gris-1); }

    /* Módulos */
    .modulos { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 8px; margin-bottom: 16px; }
    .modulo { position: relative; display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: 8px; padding: 12px 12px 11px; min-height: 0;
      border: 1px solid var(--gris-2); border-radius: var(--radio-l); background: var(--gris-0); color: var(--gris-6); text-align: left; font-weight: 600;
      transition: border-color .18s, box-shadow .18s, transform .18s; }
    .modulo:hover:not(.activo) { border-color: var(--gris-3); transform: translateY(-1px); box-shadow: var(--sombra-2); }
    .modulo:active { transform: translateY(0); }
    .modulo.activo { border-color: var(--t); box-shadow: inset 0 -3px 0 var(--t), var(--sombra); color: var(--gris-8); }
    .mod-icono, .kpi-icono, .seccion-icono { display: inline-grid; place-items: center; border-radius: 10px; background: var(--t-fondo); color: var(--t-texto); flex: none; }
    .mod-icono { width: 34px; height: 34px; }
    .mod-texto { font-size: 13px; line-height: 1.25; }
    .insignia { position: absolute; top: 10px; right: 10px; min-width: 22px; height: 22px; padding: 0 7px; border-radius: 11px; background: var(--gris-15); color: var(--gris-7);
      font-size: 11.5px; font-weight: 700; display: inline-grid; place-items: center; font-variant-numeric: tabular-nums; }
    .insignia.urgente { background: var(--rojo); color: #fff; }

    /* Encabezado de sección */
    .seccion-cab { display: flex; align-items: center; justify-content: space-between; gap: 12px 24px; flex-wrap: wrap; padding: 14px 16px; margin-bottom: 12px;
      border-radius: var(--radio-l); background: linear-gradient(100deg, var(--t-fondo), transparent 70%); border: 1px solid var(--gris-2); }
    .seccion-titulo { display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1 1 360px; }
    .seccion-icono { width: 44px; height: 44px; border-radius: 12px; background: var(--gris-0); box-shadow: var(--sombra); }
    .seccion-titulo h2 { margin: 0; font-size: 18px; } .seccion-titulo p { margin: 2px 0 0; color: var(--gris-5); font-size: 13.5px; }
    .miga { color: var(--gris-5); font-weight: 600; margin-left: 6px; }
    .periodo { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .fechas { display: flex; align-items: center; gap: 6px; color: var(--gris-5); }
    .fechas input { width: 148px; }

    /* Barra de cada sección */
    .barra-sec { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
    .buscar { position: relative; flex: 1 1 260px; max-width: 460px; }
    .buscar app-icono { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: var(--gris-4); pointer-events: none; }
    .buscar input { width: 100%; padding-left: 34px; }

    /* Panel */
    .tablero { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 14px; }
    .resultado { grid-row: span 1; padding: 20px 22px; border-radius: var(--radio-l); background: var(--tinta); color: var(--tinta-texto); position: relative; overflow: hidden; }
    .resultado::after { content: ''; position: absolute; right: -60px; top: -60px; width: 220px; height: 220px; border-radius: 50%; background: radial-gradient(circle, rgba(246,184,15,.28), transparent 65%); }
    .res-cab { display: flex; justify-content: space-between; gap: 8px; color: var(--tinta-tenue); font-size: 13px; }
    .res-cifra { display: block; font-size: clamp(28px, 3.4vw, 40px); margin: 6px 0 14px; color: var(--amarillo); font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
    .res-cifra.negativo { color: #ff8a80; }
    .res-barra { display: flex; height: 10px; border-radius: 5px; background: rgba(255,255,255,.14); overflow: hidden; }
    .res-barra span { display: block; height: 100%; transition: width .5s cubic-bezier(.16,1,.3,1); }
    .res-barra .costos, .punto.costos { background: #f39c4a; } .res-barra .gastos, .punto.gastos { background: #e8607a; } .punto.ingresos { background: var(--amarillo); }
    .res-datos { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 16px 0 0; }
    .res-datos dt { font-size: 12px; color: var(--tinta-tenue); display: flex; align-items: center; gap: 6px; } .res-datos dd { margin: 2px 0 0; font-weight: 700; font-variant-numeric: tabular-nums; }
    .punto { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
    .saldos-vivos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .kpi { display: flex; align-items: flex-start; justify-content: flex-start; gap: 12px; padding: 14px; min-height: 0; text-align: left; border: 1px solid var(--gris-2); border-radius: var(--radio-l);
      background: var(--gris-0); color: inherit; font-weight: 400; transition: border-color .18s, transform .18s, box-shadow .18s; }
    .kpi:hover { border-color: var(--t); transform: translateY(-1px); box-shadow: var(--sombra-2); }
    .kpi-icono { width: 36px; height: 36px; }
    .kpi-txt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .kpi, .acceso, .modulo { white-space: normal; }
    .kpi-txt > span { font-size: 12.5px; color: var(--gris-5); } .kpi-txt strong { font-size: 20px; font-variant-numeric: tabular-nums; } .kpi-txt small { color: var(--gris-5); }
    .tarjeta { padding: 16px 18px; border: 1px solid var(--gris-2); border-radius: var(--radio-l); background: var(--gris-0); }
    .tarjeta h3 { margin: 0 0 12px; font-size: 14.5px; display: flex; align-items: center; gap: 8px; }
    .mov + .mov { margin-top: 12px; }
    .mov-cab { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; } .mov-cab strong { font-variant-numeric: tabular-nums; }
    .mov-barra { height: 8px; border-radius: 4px; background: var(--gris-15); margin-top: 5px; overflow: hidden; }
    .mov-barra span { display: block; height: 100%; border-radius: 4px; background: var(--t); transition: width .5s cubic-bezier(.16,1,.3,1); }
    .mov small { color: var(--gris-5); font-size: 12px; }
    .pendientes ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .pendientes li { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: var(--radio-s); background: var(--gris-1); font-size: 13.5px; }
    .pendientes li span { flex: 1; } .pendientes li.rojo { background: var(--rojo-claro); color: var(--rojo-texto); } .pendientes li.verde { background: var(--verde-claro); color: var(--verde-texto); }
    .accesos { grid-column: 1 / -1; }
    .rejilla-accesos { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px; }
    .acceso { display: flex; align-items: center; justify-content: flex-start; gap: 10px; padding: 10px 12px; min-height: 0; border: 1px solid var(--gris-2); border-radius: var(--radio); background: var(--gris-0);
      color: var(--gris-7); text-align: left; transition: border-color .18s, background .18s; }
    .acceso:hover { border-color: var(--t); background: var(--t-fondo); }
    .acceso:active, .kpi:active { transform: scale(.99); }
    .hueso { height: 120px; border-radius: var(--radio-l); background: linear-gradient(90deg, var(--gris-15), var(--gris-1), var(--gris-15)); background-size: 200% 100%; animation: brillo 1.4s infinite linear; }
    .hueso.alto { height: 220px; }
    @keyframes brillo { to { background-position: -200% 0; } }

    /* Libro diario */
    table.diario tr.primera td { border-top: 2px solid var(--gris-2); }
    table.diario td:first-child, table.diario td:nth-child(2) { white-space: nowrap; }
    .origen { display: inline-block; padding: 2px 8px; border-radius: 6px; background: var(--gris-15); font-size: 12px; font-weight: 600; color: var(--gris-6); }
    .cta { font-variant-numeric: tabular-nums; font-weight: 700; color: var(--gris-7); }

    /* Informes */
    .informes { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 16px; align-items: start; }
    .lista-informes { display: flex; flex-direction: column; gap: 2px; padding: 8px; border: 1px solid var(--gris-2); border-radius: var(--radio-l); background: var(--gris-0); position: sticky; top: 76px; }
    .lista-informes .grupo { margin: 8px 8px 4px; font-size: 11.5px; font-weight: 700; color: var(--gris-4); text-transform: uppercase; letter-spacing: .04em; }
    .lista-informes .grupo:first-child { margin-top: 2px; }
    .lista-informes button { border: 0; background: none; text-align: left; justify-content: flex-start; padding: 8px 10px; min-height: 0; border-radius: 8px; color: var(--gris-6); font-weight: 600; font-size: 13.5px; }
    .lista-informes button:hover { background: var(--gris-15); color: var(--gris-8); }
    .lista-informes button.activo { background: var(--primario-claro); color: var(--primario-texto); box-shadow: inset 3px 0 0 var(--primario-borde); }
    .titulo-informe { margin: 0 0 10px; font-size: 16px; }

    /* Plan de cuentas */
    tr.nivel-1 td { font-weight: 800; background: var(--gris-1); } tr.nivel-2 td { font-weight: 700; } tr.nivel-4 td:nth-child(2) { font-weight: 600; }

    /* Saldos iniciales */
    .pasos { margin: 0 0 14px; padding: 0; list-style: none; counter-reset: paso; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
    .pasos li { counter-increment: paso; padding: 12px 14px 12px 48px; position: relative; border: 1px solid var(--gris-2); border-radius: var(--radio); background: var(--gris-0); font-size: 13.5px; }
    .pasos li::before { content: counter(paso); position: absolute; left: 14px; top: 12px; width: 24px; height: 24px; border-radius: 50%; background: var(--primario); color: var(--sobre-primario);
      font-weight: 800; font-size: 13px; display: grid; place-items: center; }

    /* Parámetros y cierres */
    .parametros, .cierres { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
    .opciones-modelo { display: grid; gap: 8px; margin-bottom: 8px; }
    .opcion { display: grid; grid-template-columns: auto 1fr; column-gap: 10px; padding: 12px; border: 1px solid var(--gris-2); border-radius: var(--radio); cursor: pointer; }
    .opcion input { grid-row: span 2; margin-top: 3px; } .opcion small { color: var(--gris-5); }
    .opcion.activa { border-color: var(--primario-borde); background: var(--primario-claro); }

    /* Formularios */
    .dos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .tres { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
    table.lineas td { vertical-align: top; } table.lineas input { width: 100%; } table.lineas td:first-child { min-width: 180px; }

    @media (max-width: 1280px) { .modulos { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    @media (max-width: 980px) {
      .tablero, .parametros, .cierres, .informes { grid-template-columns: minmax(0, 1fr); }
      .lista-informes { position: static; flex-direction: row; flex-wrap: wrap; } .lista-informes .grupo { display: none; }
      .pasos { grid-template-columns: 1fr; }
    }
    @media (max-width: 640px) {
      .modulos { display: flex; overflow-x: auto; scrollbar-width: none; margin-inline: -4px; padding: 2px 4px 6px; }
      .modulo { flex: 0 0 132px; }
      .dos, .tres, .res-datos { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .saldos-vivos { grid-template-columns: minmax(0, 1fr); }
      .kpi { padding: 12px; } .kpi-txt strong { font-size: 17px; } .res-cab { flex-direction: column; }
      .fechas input { width: 132px; }
    }
    @media (prefers-reduced-motion: reduce) { .modulo, .kpi, .acceso, .res-barra span, .mov-barra span { transition: none; } .hueso { animation: none; } }
  `],
})
export class Contabilidad {
  private api = inject(Api);
  private auth = inject(Auth);
  private avisos = inject(Avisos);
  private router = inject(Router);
  readonly puedeGestionar = this.auth.tiene(P.CONTABILIDAD_GESTIONAR);
  // Pagar con manifiestos sin cumplir en el RNDC: solo el administrador (el servidor también lo exige)
  readonly esAdmin = this.auth.usuario()?.rol === 'admin';
  pagoBloqueado() { const f = this.form(); return f?.tipo === 'pago' && !!f.sinCumplir?.length && (!this.esAdmin || String(f.motivo || '').trim().length < 10); }
  readonly anulables = ANULABLES;
  readonly modulos = MODULOS;
  readonly informes = INFORMES;
  readonly rapidos: [string, string][] = [['mes', 'Este mes'], ['anterior', 'Mes anterior'], ['anio', 'Este año']];
  readonly clases: [string, string][] = [['', 'Todas'], ['1', 'Activo'], ['2', 'Pasivo'], ['3', 'Patrimonio'], ['4', 'Ingresos'], ['5', 'Gastos'], ['6', 'Costos']];
  readonly accesos = [
    { id: 'factura', t: 'Facturar a un cliente', icono: 'documento', tono: 'verde' },
    { id: 'facturas', t: 'Registrar un cobro', icono: 'recibo', tono: 'verde' },
    { id: 'compras', t: 'Causar una compra', icono: 'billetera', tono: 'cobre' },
    { id: 'egresos', t: 'Pagar a un proveedor', icono: 'enviar', tono: 'cobre' },
    { id: 'gasto', t: 'Registrar un gasto', icono: 'dinero', tono: 'ambar' },
    { id: 'manual', t: 'Comprobante contable', icono: 'editar', tono: 'tinta' },
    { id: 'conciliacion', t: 'Conciliar el banco', icono: 'banco', tono: 'pizarra' },
    { id: 'nomina', t: 'Liquidar la nómina', icono: 'personas', tono: 'oliva' },
  ];
  readonly pestana = signal<Pestana>('resumen');
  readonly modulo = computed(() => MODULOS.find(m => m.items.some(i => i[0] === this.pestana())) || MODULOS[0]);
  readonly nombrePestana = computed(() => this.modulo().items.find(i => i[0] === this.pestana())?.[1] || '');
  readonly descripcion = computed(() => SECCIONES[this.pestana()]);
  readonly resumen = signal<any>(null);
  readonly vencimientos = signal<any[]>([]);
  readonly proximosVenc = computed(() => this.vencimientos().filter(v => v.estado === 'VENCIDO' || v.estado === 'PRÓXIMO').slice(0, 4));
  readonly cruces = signal<any[]>([]);
  private retefuenteFactura = 1;
  readonly trabajando = signal(false);
  desde = inicioMesIso(); hasta = hoyIso();
  readonly rapido = signal('mes');
  readonly q = signal('');
  readonly clase = signal('');
  readonly asientos = signal<any[]>([]);
  readonly cuentas = signal<any[]>([]);
  readonly clientes = signal<any[]>([]);
  readonly informe = signal<any>(null);
  readonly tipoInforme = signal('balance');
  readonly form = signal<any>(null);
  readonly asientosVisibles = computed(() => filtrar<any>(this.asientos(), this.q()));
  readonly cuentasVisibles = computed(() => filtrar<any>(this.cuentas().filter(c => !this.clase() || String(c.codigo).startsWith(this.clase())), this.q()));
  readonly cuentasGasto = computed(() => this.cuentas().filter(c => /^5/.test(c.codigo)));
  readonly filasInforme = computed(() => filtrar<any>(this.informe()?.filas || [], this.q()));
  // Libro diario, cuentas por pagar y plan de cuentas: páginas en pantalla (al buscar se vuelve a la primera)
  readonly pagDiario = new PaginaLocal(() => this.asientosVisibles(), { reiniciarCon: () => this.q() });
  readonly pagCuentas = new PaginaLocal(() => this.cuentasVisibles(), { reiniciarCon: () => this.q() + this.clase() });
  readonly pagPagos = new PaginaLocal<any>(() => filtrar<any>(this.informe()?.datos || [], this.q()), { reiniciarCon: () => this.q() });
  // Facturas por páginas desde el servidor; la búsqueda se hace allá
  readonly listaFact = new ListaServidor<any>({
    pedir: (p) => this.api.get<any>('/gestion/contabilidad/facturas', { buscar: this.q().trim(), ...p }),
    alError: (e) => this.avisos.error(e),
    porPagina: 25,
  });
  readonly buscarFacturas = conPausa(() => { if (this.pestana() === 'facturas') this.listaFact.recargar(); });
  // Parámetros contables, auxiliar y libro mayor
  readonly parametros = signal<{ modeloIngresos: string; tipoSociedad: string }>({ modeloIngresos: 'bruto', tipoSociedad: 'SAS' });
  cuentaAux = '1305'; terceroAux = ''; nivelMayor = '4';
  // Facturar escogiendo viajes
  readonly viajesFactura = signal<any[]>([]);
  readonly marcados = signal<Set<string>>(new Set());
  readonly modeloViajes = signal('bruto');
  readonly seleccionados = computed(() => this.viajesFactura().filter(v => this.marcados().has(v._id)));
  readonly totalSeleccion = computed(() => this.seleccionados().reduce((a, v) => ({ cobro: a.cobro + v.cobro, terceros: a.terceros + v.terceros, propio: a.propio + v.propio }), { cobro: 0, terceros: 0, propio: 0 }));
  // Comprobante contable de varias líneas
  readonly lineasManual = signal([lineaVacia(), lineaVacia()]);
  readonly sumasManual = computed(() => this.lineasManual().reduce((a, l) => ({ d: a.d + (Number(l.debito) || 0), c: a.c + (Number(l.credito) || 0) }), { d: 0, c: 0 }));
  readonly manualValido = computed(() => {
    const ls = this.lineasManual().filter(l => l.cuenta || l.debito || l.credito);
    const s = this.sumasManual();
    return ls.length >= 2 && s.d > 0 && s.d === s.c && ls.every(l => this.nombreCuenta(l.cuenta) && !((Number(l.debito) || 0) > 0 && (Number(l.credito) || 0) > 0));
  });
  // Saldos iniciales pegados desde Excel (tabuladores)
  saldosFecha = `${new Date().getFullYear() - 1}-12-31`;
  readonly saldosTexto = signal('');
  readonly saldosFilas = computed(() => this.saldosTexto().split(/\r?\n/).map(l => l.split('\t')).filter(c => /^\d{4,10}$/.test((c[0] || '').trim()))
    .map(c => ({ cuenta: c[0].trim(), terceroDoc: (c[1] || '').replace(/\D/g, ''), tercero: (c[2] || '').trim(), documento: (c[3] || '').trim(), debito: aNumero(c[4]), credito: aNumero(c[5]) })));
  readonly saldosTotales = computed(() => this.saldosFilas().reduce((a, f) => ({ d: a.d + f.debito, c: a.c + f.credito }), { d: 0, c: 0 }));
  readonly saldosSinCuenta = computed(() => this.saldosFilas().filter(f => !this.nombreCuenta(f.cuenta)).length);
  // Barras del movimiento del periodo (proporcionales a la cifra mayor)
  readonly movimiento = computed(() => {
    const r = this.resumen(); if (!r) return [];
    const xs = [{ t: 'Facturado', v: r.facturado, tono: 'verde', nota: `${r.facturas} factura(s)` }, { t: 'Cobrado', v: r.cobrado, tono: 'verde', nota: '' },
      { t: 'Pagado a conductores', v: r.pagadoConductores, tono: 'cobre', nota: '' }, { t: 'Gastos', v: r.gastos, tono: 'vino', nota: '' }];
    const max = Math.max(1, ...xs.map(x => x.v || 0));
    return xs.map(x => ({ ...x, ancho: Math.round(((x.v || 0) * 100) / max) }));
  });

  // Cambios de otros usuarios: la pantalla se actualiza sola
  private enVivo = inject(EnVivo).al(['gestion', 'liquidaciones'], () => { this.cargar(); this.cargarInsignias(); });

  // Sección desde la ruta: /contabilidad?tab=facturas o /cierre-mes (data.tab = 'cierre')
  readonly tab = input<string>('');
  private sincronizarTab = effect(() => {
    const t = this.tab() as Pestana;
    if (t && t in SECCIONES) untracked(() => { if (t !== this.pestana()) { this.pestana.set(t); this.preparar(t); this.cargar(); } });
  });

  constructor() {
    this.api.get<any[]>('/gestion/contabilidad/cuentas').then(c => this.cuentas.set(c)).catch(() => {});
    this.api.get<any[]>('/maestros/clientes').then(c => this.clientes.set(c)).catch(() => {});
    this.api.get<any>('/gestion/reglas').then(r => { this.retefuenteFactura = r.reglas.retefuenteFacturaPct; }).catch(() => {});
    this.api.get<any>('/gestion/contabilidad/parametros').then(p => this.parametros.set(p)).catch(() => {});
    this.cargarInsignias();
  }
  ngOnInit() { if (!this.tab()) this.cargar(); }

  // Insignias de los módulos (lo pendiente) y vencimientos tributarios: no dependen de la sección abierta
  private async cargarInsignias() {
    try { const r = await this.api.get<any>('/gestion/contabilidad/resumen', { desde: this.desde, hasta: this.hasta }); if (!this.resumen() || this.pestana() !== 'resumen') this.resumen.set(r); } catch { /* sin permiso o sin red */ }
    try { this.vencimientos.set(await this.api.get<any[]>('/gestion/tributario/vencimientos')); } catch { this.vencimientos.set([]); }
  }
  insignia(id: string): number {
    const r = this.resumen(); if (!r) return 0;
    if (id === 'ventas') return r.facturasPendientes || 0;
    if (id === 'compras') return (r.comprasPendientes || 0) + (r.liquidacionesPendientes || 0);
    if (id === 'impuestos') return this.proximosVenc().length;
    return 0;
  }
  urgente(id: string) {
    if (id === 'impuestos') return this.vencimientos().some(v => v.estado === 'VENCIDO');
    if (id === 'ventas') return (this.resumen()?.carteraVencida || 0) > 0;
    return false;
  }
  nombreObligacion(o: string) { return OBLIGACIONES.find(x => x[0] === o)?.[1] || o; }
  nombreOrigen(o: string) { return NOMBRE_ORIGEN[o] || o; }
  margen(r: any) { return r.ingresos ? `${(Math.round((r.excedente * 1000) / r.ingresos) / 10).toString().replace('.', ',')} %` : '—'; }
  pct(parte: number, total: number) { return total > 0 ? Math.max(0, Math.min(100, Math.round(((parte || 0) * 100) / total))) : 0; }

  ir(p: Pestana) {
    if (p !== this.pestana()) {
      this.pestana.set(p); this.preparar(p); this.cargar();
    }
    // La sección queda en la dirección: se puede recargar, compartir o volver atrás
    this.router.navigate([], { queryParams: { tab: p === 'resumen' ? null : p }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  // Al cambiar de sección: limpia la búsqueda y el informe y deja el tipo de informe que corresponde
  private preparar(p: Pestana) {
    this.q.set(''); this.informe.set(null);
    if (p === 'facturas') this.listaFact.limpiar();
    if (p === 'cartera' && !['cartera', 'cxc'].includes(this.tipoInforme())) this.tipoInforme.set('cartera');
    if (p === 'informes' && ['cartera', 'cxc'].includes(this.tipoInforme())) this.tipoInforme.set('balance');
  }
  accion(id: string) { if (['factura', 'gasto', 'manual'].includes(id)) this.abrir(id); else this.ir(id as Pestana); }
  periodoRapido(cual: string) {
    const h = new Date();
    if (cual === 'mes') { this.desde = inicioMesIso(); this.hasta = hoyIso(); }
    if (cual === 'anterior') { this.desde = isoDe(new Date(h.getFullYear(), h.getMonth() - 1, 1)); this.hasta = isoDe(new Date(h.getFullYear(), h.getMonth(), 0)); }
    if (cual === 'anio') { this.desde = `${h.getFullYear()}-01-01`; this.hasta = hoyIso(); }
    this.rapido.set(cual); this.cargar();
  }
  private turno = new Turno();
  // Las secciones de compras, bancos, nómina, impuestos, rentabilidad y configuración tienen sus propios filtros
  conPeriodo() { return ['resumen', 'diario', 'informes', 'cartera'].includes(this.pestana()); }
  async cargar() {
    const vigente = this.turno.tomar();
    const per = { desde: this.desde, hasta: this.hasta };
    const traer = async (destino: { set(v: any): void }, url: string, params?: any) => { const r = await this.api.get(url, params); if (vigente()) destino.set(r); };
    try {
      const p = this.pestana();
      if (p === 'resumen') await traer(this.resumen, '/gestion/contabilidad/resumen', per);
      if (p === 'diario') await traer(this.asientos, '/gestion/contabilidad/asientos', per);
      if (p === 'facturas') await this.listaFact.refrescar();
      if (p === 'pagos') await traer(this.informe, '/gestion/contabilidad/informes/cxp');
      if (p === 'informes' || p === 'cartera') await traer(this.informe, `/gestion/contabilidad/informes/${this.tipoInforme()}`, { ...per, ...this.filtrosInforme() });
      if (p === 'plan') await traer(this.cuentas, '/gestion/contabilidad/cuentas');
    } catch (e) { if (vigente()) this.avisos.error(e); }
  }
  private filtrosInforme(): Record<string, string> {
    if (this.tipoInforme() === 'auxiliar') return { cuenta: this.cuentaAux, ...(this.terceroAux ? { tercero: this.terceroAux } : {}) };
    if (this.tipoInforme() === 'mayor') return { nivel: this.nivelMayor };
    return {};
  }
  nombreCuenta(c: string) { return this.cuentas().find(x => x.codigo === String(c || '').trim())?.nombre || ''; }
  esNumero(v: unknown) { return typeof v === 'number'; }
  esFecha(v: unknown) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v); }
  async excelInforme() {
    try { await this.api.descargar(`/gestion/contabilidad/informes/${this.tipoInforme()}`, { desde: this.desde, hasta: this.hasta, ...this.filtrosInforme(), formato: 'xlsx' }, `${this.tipoInforme()}.xlsx`); }
    catch (e) { this.avisos.error(e); }
  }
  tituloForm() {
    return ({ factura: 'Facturar a un cliente', cobro: 'Registrar cobro', nota: 'Nota crédito o débito', pago: 'Registrar pago al conductor', gasto: 'Registrar gasto', manual: 'Comprobante contable', cuenta: 'Agregar cuenta' } as Record<string, string>)[this.form()?.tipo] || '';
  }
  abrir(tipo: string, extra: any = {}) {
    this.cruces.set([]); this.viajesFactura.set([]); this.marcados.set(new Set());
    if (tipo === 'manual') this.lineasManual.set([lineaVacia(), lineaVacia()]);
    this.form.set({ tipo, fecha: hoyIso(), desde: this.desde, hasta: this.hasta, retefuentePct: this.retefuenteFactura, icaPct: 0, permitirCruce: false, cuenta: tipo === 'gasto' ? '5195' : '1110',
      formaPago: '1110', valor: null, concepto: '', tercero: '', terceroDoc: '', documento: '', centroCosto: '', cliente: '', tipoCuenta: 'GASTO', naturaleza: 'D', ...extra });
  }
  // Líneas del comprobante: las señales cambian al editar para que las sumas se recalculen
  tocarLineas() { this.lineasManual.set([...this.lineasManual()]); }
  agregarLinea() { this.lineasManual.set([...this.lineasManual(), lineaVacia()]); }
  quitarLinea(i: number) { this.lineasManual.set(this.lineasManual().filter((_, k) => k !== i)); }
  async guardar() {
    const f = this.form();
    if (f.tipo === 'manual' && !this.manualValido()) { this.avisos.error('Revise el comprobante: cada línea con una cuenta del plan y débitos iguales a créditos'); return; }
    const rutas: Record<string, [string, any]> = {
      factura: ['/gestion/contabilidad/facturas', { cliente: f.cliente, desde: f.desde, hasta: f.hasta, retefuentePct: f.retefuentePct, icaPct: f.icaPct, permitirCruce: !!f.permitirCruce,
        ...(this.viajesFactura().length ? { viajes: this.seleccionados().map(v => v._id) } : {}) }],
      cobro: ['/gestion/contabilidad/cobros', { factura: f.factura, valor: f.valor, fecha: f.fecha, cuenta: f.cuenta }],
      nota: [`/gestion/contabilidad/facturas/${f.factura}/notas`, { tipo: f.tipoNota, valor: f.valor, motivo: f.motivo, fecha: f.fecha, cude: f.cude || '' }],
      pago: ['/gestion/contabilidad/pagos', { liquidacion: f.liquidacion, valor: f.valor, fecha: f.fecha, cuenta: f.cuenta,
        ...(f.sinCumplir?.length && this.esAdmin ? { autorizar: { motivo: String(f.motivo || '').trim() } } : {}) }],
      gasto: ['/gestion/contabilidad/gastos', { fecha: f.fecha, cuenta: f.cuenta, concepto: f.concepto, valor: f.valor, tercero: f.tercero, formaPago: f.formaPago, placa: String(f.placa || '').trim().toUpperCase() }],
      manual: ['/gestion/contabilidad/asientos', { fecha: f.fecha, concepto: f.concepto, centroCosto: f.centroCosto, documento: f.documento, terceroDoc: f.terceroDoc, tercero: f.tercero,
        lineas: this.lineasManual().filter(l => l.cuenta).map(l => ({ cuenta: String(l.cuenta).trim(), debito: Number(l.debito) || 0, credito: Number(l.credito) || 0 })) }],
      cuenta: ['/gestion/contabilidad/cuentas', { codigo: f.codigo, nombre: f.nombre, tipo: f.tipoCuenta, naturaleza: f.naturaleza }],
    };
    const [ruta, cuerpo] = rutas[f.tipo];
    if (f.tipo === 'factura' && this.viajesFactura().length && !this.seleccionados().length) { this.avisos.error('Escoja al menos un viaje'); return; }
    this.trabajando.set(true);
    try {
      const r = await this.api.post<any>(ruta, cuerpo);
      this.avisos.ok(f.tipo === 'factura' && r?.numero ? `Factura ${r.numero} creada` : f.tipo === 'manual' && r?.numero ? `Comprobante ${r.numero} registrado` : 'Registrado');
      this.form.set(null);
      if (f.tipo === 'cuenta') this.cuentas.set(await this.api.get('/gestion/contabilidad/cuentas'));
      this.cargar(); this.cargarInsignias();
    } catch (e) { this.avisos.error(e); } finally { this.trabajando.set(false); }
  }
  // Aviso antes de facturar: otras facturas del cliente con fechas que se cruzan
  async revisarCruces() {
    const f = this.form();
    if (!f?.cliente || !f.desde || !f.hasta) { this.cruces.set([]); return; }
    try { this.cruces.set(await this.api.get('/gestion/contabilidad/facturas/cruces', { cliente: f.cliente, desde: f.desde, hasta: f.hasta })); } catch { this.cruces.set([]); }
  }
  // Facturar escogiendo viajes: lista de viajes por facturar del cliente en el rango
  async cargarViajesFactura() {
    const f = this.form(); if (!f?.cliente || !f.desde || !f.hasta) return;
    try {
      const r = await this.api.get<any>('/gestion/contabilidad/facturas/viajes', { cliente: f.cliente, desde: f.desde, hasta: f.hasta });
      this.viajesFactura.set(r.filas); this.modeloViajes.set(r.modelo); this.marcados.set(new Set(r.filas.map((v: any) => v._id)));
      if (!r.filas.length) this.avisos.error('No hay viajes por facturar de ese cliente en el rango');
    } catch (e) { this.avisos.error(e); }
  }
  marcar(id: string, si: boolean) { const m = new Set(this.marcados()); if (si) m.add(id); else m.delete(id); this.marcados.set(m); }
  marcarTodos(si: boolean) { this.marcados.set(new Set(si ? this.viajesFactura().map(v => v._id) : [])); }
  async guardarParametros() {
    this.trabajando.set(true);
    const { modeloIngresos, tipoSociedad } = this.parametros();
    try { this.parametros.set(await this.api.put<any>('/gestion/contabilidad/parametros', { modeloIngresos, tipoSociedad })); this.avisos.ok('Parámetros guardados'); }
    catch (e) { this.avisos.error(e); } finally { this.trabajando.set(false); }
  }
  async registrarSaldos() {
    this.trabajando.set(true);
    try {
      const r = await this.api.post<any>('/gestion/contabilidad/saldos-iniciales', { fecha: this.saldosFecha, filas: this.saldosFilas() });
      this.avisos.ok(`Saldos iniciales registrados en ${r.asientos.length} asiento(s)`); this.saldosTexto.set('');
    } catch (e) { this.avisos.error(e); } finally { this.trabajando.set(false); }
  }
  async anularAsiento(a: any) { try { await this.api.post(`/gestion/contabilidad/asientos/${a.numero}/anular`, {}); this.avisos.ok(`Asiento ${a.numero} anulado`); this.cargar(); } catch (e) { this.avisos.error(e); } }
  saldo(f: any) { return f.neto + (f.ajusteNeto || 0) - f.cobrado; }
  notasVigentes(f: any) { return (f.notas || []).filter((n: any) => n.estado !== 'ANULADA').length; }
  async anularNota(f: any, n: any) { try { await this.api.post(`/gestion/contabilidad/facturas/${f.numero}/notas/${n.numero}/anular`, {}); this.avisos.ok(`Nota ${n.numero} anulada`); this.cargar(); this.cargarInsignias(); } catch (e) { this.avisos.error(e); } }
  async anularFactura(f: any) { try { await this.api.post(`/gestion/contabilidad/facturas/${f.numero}/anular`, {}); this.avisos.ok(`Factura ${f.numero} anulada`); this.cargar(); this.cargarInsignias(); } catch (e) { this.avisos.error(e); } }
}
