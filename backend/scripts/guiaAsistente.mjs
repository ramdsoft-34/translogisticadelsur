// La guía del asistente se escribe una sola vez en el frontend (asistente-conocimiento.ts). Este script saca la copia que
// lee el servidor para Gemini. Correrlo después de cambiar la guía: node scripts/guiaAsistente.mjs
// Una prueba (asistenteIa.test.js) avisa si quedó desactualizada.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FRONT = new URL('../../frontend/', import.meta.url);
export const DESTINO = fileURLToPath(new URL('../src/data/asistente-guia.json', import.meta.url));

export async function armarGuia() {
  const ts = createRequire(new URL('package.json', FRONT))('typescript');
  const js = (ruta) => ts.transpileModule(readFileSync(new URL(ruta, FRONT), 'utf8'), { compilerOptions: { module: 'ESNext', target: 'ES2022' } }).outputText;
  const url = (codigo) => `data:text/javascript;base64,${Buffer.from(codigo).toString('base64')}`;
  const codigo = js('src/app/core/data/asistente-conocimiento.ts').replace("'../modelos'", `'${url(js('src/app/core/modelos.ts'))}'`);
  const { CONOCIMIENTO } = await import(url(codigo));
  const guia = CONOCIMIENTO.map((e) => ({ id: e.id, modulo: e.modulo, titulo: e.titulo, ubicacion: e.ubicacion, pasos: e.pasos, nota: e.nota || '',
    ruta: e.routerLink + (e.queryParams ? `?${new URLSearchParams(e.queryParams)}` : ''), boton: e.textoBoton, permisos: e.permisoRequerido, preguntas: e.preguntas }));
  return `[\n${guia.map((g) => JSON.stringify(g)).join(',\n')}\n]\n`;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { writeFileSync(DESTINO, await armarGuia()); console.log('Guía del servidor actualizada'); }
