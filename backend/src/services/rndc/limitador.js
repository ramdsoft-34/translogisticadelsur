// Limitador de peticiones al web service del RNDC (ambientes oficiales).
// Todas las peticiones del servidor pasan por una cola: como máximo
// RNDC_MAX_CONCURRENTES a la vez (1 por defecto) y al menos RNDC_PAUSA_MS
// entre el inicio de una y la siguiente. Así ninguna empresa ni proceso masivo
// satura el servicio del Ministerio. El simulador local no se limita.
//
// Prioridad: lo que pide una persona (expedir, cumplir, consultar) pasa siempre antes que los trabajos de fondo
// (sincronización de cumplidos, actualizaciones masivas), que corren dentro de `conPrioridadBaja`.
import { AsyncLocalStorage } from 'node:async_hooks';
import { env } from '../../config/env.js';

const contexto = new AsyncLocalStorage();
export const conPrioridadBaja = (fn) => contexto.run({ baja: true }, fn);
export const esPrioridadBaja = () => !!contexto.getStore()?.baja;

const cola = [];          // peticiones de las personas
const colaBaja = [];      // trabajos de fondo: solo avanzan cuando no hay nadie esperando
let activas = 0;
let ultimoInicio = 0;
let temporizador = null;

function siguiente() {
  if (activas >= env.rndc.maxConcurrentes || !(cola.length || colaBaja.length) || temporizador) return;
  const espera = Math.max(0, ultimoInicio + env.rndc.pausaMs - Date.now());
  if (espera > 0) { temporizador = setTimeout(() => { temporizador = null; siguiente(); }, espera); return; }
  const { tarea, resolver, rechazar } = (cola.shift() || colaBaja.shift());
  activas += 1;
  ultimoInicio = Date.now();
  Promise.resolve().then(tarea).then(resolver, rechazar).finally(() => { activas -= 1; siguiente(); });
  siguiente();
}

// Ejecuta `tarea` respetando el límite. Devuelve su resultado.
export function enCola(tarea) {
  const destino = esPrioridadBaja() ? colaBaja : cola;
  return new Promise((resolver, rechazar) => { destino.push({ tarea, resolver, rechazar }); siguiente(); });
}

export const estadoLimitador = () => ({ enCola: cola.length, enColaBaja: colaBaja.length, activas, maxConcurrentes: env.rndc.maxConcurrentes, pausaMs: env.rndc.pausaMs });
