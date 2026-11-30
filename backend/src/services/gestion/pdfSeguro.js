// Encabezado del soporte interno de los viajes marcados como «seguro» (Configuración → Seguros).
// La empresa decide el título, los logos, los datos de la empresa, las etiquetas y los avisos;
// cada soporte interno de un viaje con seguro sale con ese diseño.
import { txt } from '../../utils/texto.js';
import { ajusteLogo } from '../reportes/manifiesto.js';

export const LOGOS_SEGURO = ['ministerio', 'soporte', 'propio', 'nombre'];
export const MAX_LINEAS_AVISO = 7;   // caben en el recuadro de arriba a la derecha
export const MAX_LINEAS_NOTA = 3;    // caben al pie, a la izquierda de las firmas

// Valores mientras la empresa no lo configure (los mismos del soporte con seguro de antes)
export const SEGURO_POR_DEFECTO = {
  logos: 'soporte',
  titulo: 'SOPORTE INTERNO DE CARGA',
  empresa: '', nit: '', direccion: '', telefono: '', ciudad: '',
  etiquetaFecha: 'FECHA HORA RADICACION',
  etiquetaNumero: 'Soporte',
  etiquetaCodigo: 'Código',
  avisoSuperior: 'Soporte interno de la empresa · no radicado en el RNDC',
  notaInferior: 'Verifique su validez escaneando el código QR.',
};
const TEXTOS = ['titulo', 'empresa', 'nit', 'direccion', 'telefono', 'ciudad', 'etiquetaFecha', 'etiquetaNumero', 'etiquetaCodigo', 'avisoSuperior', 'notaInferior'];

const lineas = (s, max) => String(s ?? '').replace(/\r/g, '').split('\n').map(l => l.trim()).slice(0, max).join('\n').trim();

// Configuración guardada (o la por defecto) con los textos limpios
export function configSeguro(guardada) {
  const g = guardada || {};
  const base = g.configurado ? g : SEGURO_POR_DEFECTO;
  const c = { logos: LOGOS_SEGURO.includes(g.logos) ? g.logos : SEGURO_POR_DEFECTO.logos, configurado: !!g.configurado };
  for (const k of TEXTOS) c[k] = txt(base[k] ?? '');
  c.avisoSuperior = lineas(base.avisoSuperior, MAX_LINEAS_AVISO);
  c.notaInferior = lineas(base.notaInferior, MAX_LINEAS_NOTA);
  c.logoAjuste = ajusteLogo(g.logoAjuste);
  return c;
}

// Datos de la empresa que van en el encabezado si la configuración los deja vacíos
export function datosEmpresa(empresa) {
  return {
    empresa: txt(empresa?.rndc?.razonSocial) || txt(empresa?.nombre).toUpperCase(),
    nit: `${txt(empresa?.nit)}${txt(empresa?.dv)}`,
    direccion: txt(empresa?.direccion), telefono: txt(empresa?.telefono), ciudad: 'PASTO NARINO',
  };
}

// Aplica el encabezado configurado a los datos del soporte interno (los que usa manifiestoPdf).
// logos: «ministerio» = los del Ministerio y la Superintendencia; «soporte» = el logo del soporte interno;
// «propio» = el logo subido para seguros; «nombre» = solo el nombre de la empresa.
export function aplicarEncabezadoSeguro(d, config, empresa, logos = {}) {
  const c = configSeguro(config);
  const e = datosEmpresa(empresa);
  d.encabezado = { titulo: c.titulo, etiquetaFecha: c.etiquetaFecha, etiquetaNumero: c.etiquetaNumero, etiquetaCodigo: c.etiquetaCodigo,
    avisoSuperior: c.avisoSuperior, notaInferior: c.notaInferior, logosMinisterio: c.logos === 'ministerio' };
  d.empresa = c.empresa || e.empresa; d.empNit = c.nit || e.nit; d.empDir = c.direccion || e.direccion;
  d.empTel = c.telefono || e.telefono; d.empCiudad = c.ciudad || e.ciudad;
  if (c.logos === 'propio') { d.logoEmpresa = logos.propio || ''; d.logoAjuste = c.logoAjuste; }
  else if (c.logos === 'soporte') { d.logoEmpresa = logos.soporte || ''; d.logoAjuste = logos.ajusteSoporte; }
  else d.logoEmpresa = '';
  return d;
}
