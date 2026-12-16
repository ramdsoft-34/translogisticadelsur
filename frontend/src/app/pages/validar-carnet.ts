import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { environment } from '../../environments/environment';
import { DiaPipe } from '../shared/formato';

// Página pública a la que lleva el QR del carnet: dice si es real y está vigente. Muestra solo la empresa del conductor.
@Component({
  selector: 'app-validar-carnet',
  imports: [DiaPipe],
  template: `
    <main>
      <div class="caja">
        @if (cargando()) { <p class="sutil">Consultando…</p> }
        @else if (d(); as c) {
          @if (c.empresa.logo) { <img class="logo" [src]="c.empresa.logo" [alt]="c.empresa.nombre" /> } @else { <p class="nombre-empresa">{{ c.empresa.nombre }}</p> }
          <div class="sello {{ c.estado }}" role="status"><strong>{{ titulos[c.estado][0] }}</strong><span>{{ titulos[c.estado][1] }}</span></div>
          <div class="persona">
            @if (c.estado === 'vigente') { <img [src]="foto" [alt]="'Foto de ' + c.nombre" /> }
            <div><h1>{{ c.nombre }}</h1><p>{{ c.cargo }}</p></div>
          </div>
          <dl><dt>Empresa</dt><dd>{{ c.empresa.nombre }}</dd><dt>Cédula</dt><dd>{{ c.cedula }}</dd>
            @if (c.licencia) { <dt>Licencia</dt><dd>{{ c.licencia }}</dd> }
            <dt>Carnet N.º</dt><dd>{{ c.numero }}</dd><dt>Vigente hasta</dt><dd>{{ c.vence | dia }}</dd></dl>
          <p class="nota">Compare la foto y el nombre con la persona que tiene el carnet.@if (c.empresa.telefono) { Si tiene dudas, llame a la empresa: <a [href]="'tel:' + c.empresa.telefono">{{ c.empresa.telefono }}</a>. }</p>
        } @else { <div class="sello anulado"><strong>Carnet no encontrado</strong><span>{{ error() }}</span></div> }
      </div>
    </main>`,
  styles: [`
    main { min-height: 100dvh; display: grid; place-items: center; padding: 24px 16px; background: var(--fondo); }
    .caja { width: min(440px, 100%); background: var(--gris-0); border: 1px solid var(--gris-2); border-radius: 18px; padding: 24px; }
    .logo { display: block; max-width: 220px; max-height: 72px; margin: 0 0 18px; background: #fff; border-radius: 8px; padding: 6px; } .nombre-empresa { margin: 0 0 18px; font-weight: 750; font-size: 18px; }
    .sello { display: grid; gap: 2px; padding: 14px 16px; border-radius: 12px; margin-bottom: 18px; } .sello strong { font-size: 17px; } .sello span { font-size: 13.5px; }
    .sello.vigente { background: #e3f5ea; color: #0f5a31; } .sello.vencido { background: #fff1d6; color: #7a4a00; } .sello.anulado { background: #fde6e4; color: #8c1d13; }
    .persona { display: flex; gap: 16px; align-items: center; margin-bottom: 18px; } .persona img { width: 120px; height: 160px; object-fit: cover; border-radius: 12px; flex: none; background: var(--gris-15); }
    h1 { margin: 0; font-size: 22px; line-height: 1.2; overflow-wrap: anywhere; } .persona p { margin: 4px 0 0; color: var(--gris-5); }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 8px 16px; margin: 0; font-size: 14.5px; } dt { color: var(--gris-5); } dd { margin: 0; font-weight: 600; }
    .nota { margin: 18px 0 0; font-size: 13px; color: var(--gris-5); }
  `],
})
export class ValidarCarnet {
  readonly titulos: Record<string, [string, string]> = { vigente: ['Carnet vigente', 'La empresa confirma que esta persona es su conductor.'], vencido: ['Carnet vencido', 'El carnet es real, pero ya pasó la fecha de vigencia.'], anulado: ['Carnet anulado', 'La empresa anuló este carnet. No es válido.'] };
  readonly d = signal<any>(null); readonly cargando = signal(true); readonly error = signal(''); readonly foto: string;
  constructor() {
    const url = `${environment.apiUrl}/publico/carnets/${encodeURIComponent(inject(ActivatedRoute).snapshot.paramMap.get('token') || '')}`;
    this.foto = `${url}/foto`;
    fetch(url).then(async r => { const j = await r.json().catch(() => ({})); if (r.ok) this.d.set(j); else this.error.set(j.error || 'Este código no corresponde a ningún carnet.'); })
      .catch(() => this.error.set('No se pudo consultar. Revise el internet e intente de nuevo.')).finally(() => this.cargando.set(false));
  }
}
