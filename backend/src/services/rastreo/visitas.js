// Llegada y salida de un sitio según el recorrido del GPS (función pura).
//
//  - Llega cuando entra al radio y se queda al menos 5 minutos (pasar por el frente no cuenta).
//  - Sale cuando se aleja más allá de 1,3 veces el radio y no vuelve en 15 minutos (maniobras o una vuelta corta no cuentan).
//  - Lo que el GPS no vio se dice: no se inventa la hora.
import { metros } from './analisis.js';

const MIN = 60000;
export const REGLAS_VISITA = { minutosMinimos: 5, holgura: 1.3, regresoMin: 15, huecoMin: 10 };

// centro: { lat, lng, radio }. despuesDe: solo visitas que terminan después de ese momento (el descargue va después del cargue).
// activo: el rastreo sigue. Devuelve null o { llegada, salida, minutos, dentro, avisos }
export function detectarVisita(puntos, centro, { activo = false, despuesDe = null } = {}) {
  const R = REGLAS_VISITA; const radio = Number(centro?.radio) || 250;
  if (!Number.isFinite(centro?.lat) || !Number.isFinite(centro?.lng)) return null;
  const t = (p) => new Date(p.hora).getTime();
  const pts = (puntos || []).filter(p => Number.isFinite(p?.lat) && Number.isFinite(p?.lng) && p.hora && (!despuesDe || t(p) >= new Date(despuesDe).getTime())).sort((a, b) => t(a) - t(b));
  const visitas = []; let v = null;
  pts.forEach((p, i) => {
    const d = metros(p, centro);
    if (v ? d <= radio * R.holgura : d <= radio) {
      if (!v) { v = { a: i, b: i, fuera: null }; visitas.push(v); } else { v.b = i; v.fuera = null; }
    } else if (v) {
      if (v.fuera === null) v.fuera = i;
      if (t(p) - t(pts[v.b]) > R.regresoMin * MIN) v = null;
    }
  });
  const elegida = visitas.find(x => t(pts[x.fuera ?? x.b]) - t(pts[x.a]) >= R.minutosMinimos * MIN);
  if (!elegida) return null;
  const { a, b, fuera } = elegida; const avisos = [];
  if (a === 0) avisos.push('El rastreo empezó con el vehículo ya en el sitio: la hora real de llegada pudo ser antes. Confírmela.');
  else if (t(pts[a]) - t(pts[a - 1]) > R.huecoMin * MIN) avisos.push(`Antes de llegar el GPS estuvo ${Math.round((t(pts[a]) - t(pts[a - 1])) / MIN)} minutos sin señal: revise la hora de llegada.`);
  let salida = null; let dentro = false;
  if (fuera !== null) {
    salida = new Date(t(pts[fuera]));
    const hueco = Math.round((t(pts[fuera]) - t(pts[b])) / MIN);
    if (hueco > R.huecoMin) avisos.push(`Al salir el GPS estuvo ${hueco} minutos sin señal: revise la hora de salida.`);
  } else if (activo) { dentro = true; avisos.push('El vehículo sigue en el sitio: todavía no hay hora de salida.'); }
  else avisos.push('El rastreo terminó con el vehículo en el sitio: escriba la hora de salida.');
  return { llegada: new Date(t(pts[a])), salida, minutos: Math.round((t(pts[fuera ?? b]) - t(pts[a])) / MIN), dentro, avisos };
}

// Sitios donde el vehículo se quedó al menos [minutos] (también si estuvo totalmente quieto), para ayudar a ubicar las sedes en el mapa
export function permanencias(puntos, { radio = 150, minutos = 10 } = {}) {
  const pts = (puntos || []).filter(p => Number.isFinite(p?.lat) && Number.isFinite(p?.lng) && p.hora).map(p => ({ ...p, t: new Date(p.hora).getTime() })).sort((a, b) => a.t - b.t);
  const mitad = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const salida = []; let i = 0;
  while (i < pts.length) {
    let j = i; while (j + 1 < pts.length && metros(pts[i], pts[j + 1]) <= radio) j++;
    if (pts[j].t - pts[i].t < minutos * MIN) { i++; continue; }
    const grupo = pts.slice(i, j + 1);
    salida.push({ lat: mitad(grupo.map(p => p.lat)), lng: mitad(grupo.map(p => p.lng)), desde: pts[i].hora, hasta: pts[j].hora, minutos: Math.round((pts[j].t - pts[i].t) / MIN) });
    i = j + 1;
  }
  return salida;
}
