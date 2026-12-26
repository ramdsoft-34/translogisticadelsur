import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

export type Params = Record<string, string | number | boolean | null | undefined>;

// Acceso a la API con promesas y mensajes de error legibles.
@Injectable({ providedIn: 'root' })
export class Api {
  private http = inject(HttpClient);
  readonly base = environment.apiUrl;

  private params(p?: Params): HttpParams {
    let hp = new HttpParams();
    for (const [k, v] of Object.entries(p || {})) if (v !== undefined && v !== null && v !== '') hp = hp.set(k, String(v));
    return hp;
  }

  get<T>(url: string, params?: Params) {
    return firstValueFrom(this.http.get<T>(this.base + url, { params: this.params(params) }));
  }
  post<T>(url: string, body: unknown = {}) {
    return firstValueFrom(this.http.post<T>(this.base + url, body));
  }
  put<T>(url: string, body: unknown = {}) {
    return firstValueFrom(this.http.put<T>(this.base + url, body));
  }
  patch<T>(url: string, body: unknown = {}) {
    return firstValueFrom(this.http.patch<T>(this.base + url, body));
  }
  delete<T>(url: string) {
    return firstValueFrom(this.http.delete<T>(this.base + url));
  }

  // Envía un archivo como cuerpo binario (importaciones de Excel).
  subir<T>(url: string, archivo: File, params?: Params) {
    return firstValueFrom(this.http.post<T>(this.base + url, archivo, {
      params: this.params(params),
      headers: { 'Content-Type': 'application/octet-stream', 'X-Nombre-Archivo': encodeURIComponent(archivo.name).slice(0, 120) },
    }));
  }

  // Como subir(), con cabeceras extra (p. ej. una descripción).
  subirConCabeceras<T>(url: string, archivo: File, cabeceras: Record<string, string>) {
    return firstValueFrom(this.http.post<T>(this.base + url, archivo, {
      headers: { 'Content-Type': 'application/octet-stream', 'X-Nombre-Archivo': encodeURIComponent(archivo.name).slice(0, 120), ...cabeceras },
    }));
  }

  // Trae un archivo (p. ej. un PDF) para verlo en pantalla sin descargarlo.
  async archivo(url: string, params?: Params): Promise<Blob> {
    return firstValueFrom(this.http.get(this.base + url, { params: this.params(params), responseType: 'blob' }));
  }

  // Como archivo()/archivoPost(), con los datos del documento guardado (versión y fecha) si el servidor los envía
  async archivoConInfo(url: string, params?: Params, cuerpo?: unknown): Promise<{ blob: Blob; version: number | null; guardado: string | null }> {
    const r = cuerpo !== undefined
      ? await firstValueFrom(this.http.post(this.base + url, cuerpo, { observe: 'response', responseType: 'blob' }))
      : await firstValueFrom(this.http.get(this.base + url, { params: this.params(params), observe: 'response', responseType: 'blob' }));
    const v = Number(r.headers.get('X-Documento-Version'));
    return { blob: r.body as Blob, version: v > 0 ? v : null, guardado: r.headers.get('X-Documento-Guardado') };
  }

  async archivoPost(url: string, cuerpo: unknown): Promise<Blob> {
    return firstValueFrom(this.http.post(this.base + url, cuerpo, { responseType: 'blob' }));
  }

  // Descarga un archivo (PDF/Excel) respetando el nombre que envía el servidor.
  async descargar(url: string, params?: Params, nombrePorDefecto = 'archivo') {
    const r = await firstValueFrom(this.http.get(this.base + url, { params: this.params(params), observe: 'response', responseType: 'blob' }));
    const disp = r.headers.get('Content-Disposition') || '';
    const nombre = /filename="?([^"]+)"?/.exec(disp)?.[1] || nombrePorDefecto;
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(r.body as Blob);
    enlace.download = nombre;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 2000);
  }
}

// Texto de error para mostrar al usuario.
export async function mensajeError(e: unknown): Promise<string> {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 0) return 'No hay conexión con el servidor. Revise el internet y vuelva a intentar.';
    // El servidor web cortó la espera (502/503/504): casi siempre porque el RNDC estaba lento. El trabajo pudo terminar igual.
    if ([502, 503, 504].includes(e.status)) {
      return /\/rndc\//.test(e.url || '')
        ? 'El RNDC está respondiendo lento y la espera se cortó. Lo que alcanzó a hacerse quedó guardado: espere un minuto y vuelva a intentar (antes de reenviar, la plataforma revisa que no se duplique).'
        : 'El servidor tardó demasiado en responder. Espere un momento y vuelva a intentar.';
    }
    let cuerpo: any = e.error;
    if (cuerpo instanceof Blob) {
      try { cuerpo = JSON.parse(await cuerpo.text()); } catch { cuerpo = null; }
    }
    const det = Array.isArray(cuerpo?.detalles) ? `: ${cuerpo.detalles.join('; ')}` : '';
    return (cuerpo?.error || e.message) + det;
  }
  return e instanceof Error ? e.message : String(e);
}
