import { Component, Pipe, PipeTransform, computed, input } from '@angular/core';

const fmt = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });

@Pipe({ name: 'pesos' })
export class PesosPipe implements PipeTransform {
  transform(v: number | null | undefined) { return v === null || v === undefined ? '' : `$ ${fmt.format(v)}`; }
}

@Pipe({ name: 'miles' })
export class MilesPipe implements PipeTransform {
  transform(v: number | null | undefined) { return v === null || v === undefined ? '' : fmt.format(v); }
}

// Fechas guardadas como medianoche UTC (día calendario): se muestran sin desfase.
@Pipe({ name: 'dia' })
export class DiaPipe implements PipeTransform {
  transform(v: string | Date | null | undefined) {
    if (!v) return '';
    const f = new Date(v);
    return `${String(f.getUTCDate()).padStart(2, '0')}/${String(f.getUTCMonth() + 1).padStart(2, '0')}/${f.getUTCFullYear()}`;
  }
}

@Pipe({ name: 'fechaHora' })
export class FechaHoraPipe implements PipeTransform {
  transform(v: string | Date | null | undefined) {
    if (!v) return '';
    return new Date(v).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
  }
}

export const isoDia = (v: string | Date | null | undefined) => (v ? new Date(v).toISOString().slice(0, 10) : '');

export function hoyIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function inicioMesIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

// Hora en formato de 12 horas: 3:45 PM, 9:17 AM (hora de Colombia, la del equipo)
export function hora12(v: string | Date | null | undefined) {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// Día dd/mm/aaaa: el del calendario (guardado a medianoche UTC) o el local de un momento exacto
export function diaTexto(v: string | Date | null | undefined, calendario: boolean) {
  if (!v) return '';
  const f = new Date(v);
  if (isNaN(f.getTime())) return '';
  const [d, m, a] = calendario ? [f.getUTCDate(), f.getUTCMonth() + 1, f.getUTCFullYear()] : [f.getDate(), f.getMonth() + 1, f.getFullYear()];
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${a}`;
}

@Pipe({ name: 'hora' })
export class HoraPipe implements PipeTransform {
  transform(v: string | Date | null | undefined) { return hora12(v); }
}

// Momento exacto de lo último que pasó con el viaje (lo que se muestra como hora debajo de su fecha)
export interface Momento { hora: string | Date | null; accion: string }
export function momentoViaje(v: any, vista = ''): Momento {
  if (!v) return { hora: null, accion: '' };
  const m = v.manifiesto || {}, r = v.remesa || {}, cm = v.cumplidoManifiesto || {}, s = v.soporteInterno || {};
  if (vista === 'soporte' || (!m.numero && s.mc)) {
    if (s.estado === 'anulado') return { hora: s.anulado?.fecha || v.updatedAt, accion: 'Soporte interno anulado' };
    if (s.estado === 'cumplido') return { hora: s.cumplido?.fecha || v.updatedAt, accion: 'Soporte interno cumplido' };
    if (s.mc) return { hora: s.fecha || v.createdAt, accion: 'Soporte interno expedido' };
  }
  if (m.estado === 'anulado') return { hora: m.anuladoEn || v.updatedAt, accion: 'Manifiesto anulado' };
  if (cm.estado === 'aceptado') return { hora: cm.fecha, accion: 'Manifiesto cumplido en el RNDC' };
  if (m.estado === 'aceptado') return { hora: m.fecha, accion: 'Manifiesto aceptado por el RNDC' };
  if (m.estado === 'rechazado') return { hora: m.fecha, accion: 'Manifiesto rechazado por el RNDC' };
  if (v.estado === 'anulado') return { hora: r.anuladoEn || v.updatedAt, accion: 'Viaje anulado' };
  if (r.estado === 'aceptado') return { hora: r.fecha, accion: 'Remesa aceptada por el RNDC' };
  return { hora: v.createdAt, accion: 'Viaje registrado' };
}

// Fecha con la hora exacta debajo, igual en toda la plataforma.
//  <app-fecha-hora [fecha]="v.fecha" calendario [hora]="..." accion="Manifiesto aceptado" />
//  <app-fecha-hora [fecha]="e.createdAt" />   (un momento exacto: la hora sale de la misma fecha)
@Component({
  selector: 'app-fecha-hora',
  template: `<span class="fecha-hora" [title]="titulo()"><span>{{ dia() }}</span>@if (horaTxt()) { <small>{{ horaTxt() }}</small> }</span>`,
  styles: [`:host { display: inline-block; }
    .fecha-hora { display: inline-flex; flex-direction: column; line-height: 1.25; white-space: nowrap; }
    .fecha-hora small { font-size: 0.82em; color: var(--gris-5); font-variant-numeric: tabular-nums; margin-top: 1px; }`],
})
export class FechaHora {
  fecha = input<string | Date | null | undefined>(null);
  hora = input<string | Date | null | undefined>(undefined);
  calendario = input(false, { transform: (v: boolean | string) => v !== false });
  accion = input('');
  dia = computed(() => diaTexto(this.fecha(), this.calendario()));
  horaTxt = computed(() => hora12(this.hora() === undefined ? this.fecha() : this.hora()));
  titulo = computed(() => this.horaTxt() ? `${this.accion() ? this.accion() + ': ' : ''}${diaTexto(this.hora() === undefined ? this.fecha() : this.hora(), false)} ${this.horaTxt()}` : '');
}

export const FORMATOS = [PesosPipe, MilesPipe, DiaPipe, FechaHoraPipe, HoraPipe, FechaHora];
