// Mensajes de validación en español para toda la plataforma (los que un esquema ya trae escritos no cambian).
import { z } from 'zod';

const n = (v, uno, varios) => `${v} ${Number(v) === 1 ? uno : varios}`;
const TIPOS = { string: 'texto', number: 'un número', boolean: 'sí o no', date: 'una fecha', array: 'una lista', object: 'un grupo de datos', integer: 'un número entero' };

z.setErrorMap((i, ctx) => {
  const C = z.ZodIssueCode;
  const m = () => {
    switch (i.code) {
      case C.invalid_type: return i.received === 'undefined' || i.received === 'null' ? 'falta este dato' : `debe ser ${TIPOS[i.expected] || 'otro tipo de dato'}`;
      case C.too_small:
        if (i.type === 'string') return i.minimum <= 1 ? 'falta este dato' : `debe tener ${i.exact ? '' : 'mínimo '}${n(i.minimum, 'carácter', 'caracteres')}`;
        if (i.type === 'array') return `debe tener ${i.exact ? '' : 'mínimo '}${n(i.minimum, 'elemento', 'elementos')}`;
        return i.type === 'date' ? 'la fecha es muy antigua' : `debe ser ${i.inclusive ? 'mínimo' : 'mayor que'} ${i.minimum}`;
      case C.too_big:
        if (i.type === 'string') return `debe tener ${i.exact ? '' : 'máximo '}${n(i.maximum, 'carácter', 'caracteres')}`;
        if (i.type === 'array') return `debe tener ${i.exact ? '' : 'máximo '}${n(i.maximum, 'elemento', 'elementos')}`;
        return i.type === 'date' ? 'la fecha es muy lejana' : `debe ser ${i.inclusive ? 'máximo' : 'menor que'} ${i.maximum}`;
      case C.invalid_string: return { email: 'el correo no es válido', url: 'el enlace no es válido', datetime: 'la fecha no es válida', date: 'la fecha no es válida' }[i.validation] || 'el formato no es válido';
      case C.invalid_enum_value: case C.invalid_literal: case C.invalid_union: case C.invalid_union_discriminator: return 'la opción no es válida';
      case C.invalid_date: return 'la fecha no es válida';
      case C.unrecognized_keys: return 'tiene datos que no se esperaban';
      case C.not_multiple_of: return 'el número tiene demasiados decimales';
      case C.not_finite: return 'el número no es válido';
      case C.custom: return 'no es válido';
      default: return ctx.defaultError;
    }
  };
  return { message: m() };
});

// Nombre del campo como lo ve la persona
const CAMPOS = { nombre: 'Nombre', nombres: 'Nombres', apellidos: 'Apellidos', razonSocial: 'Razón social', numeroId: 'Número de documento', cedula: 'Cédula', nit: 'NIT', dv: 'DV',
  email: 'Correo', correo: 'Correo', password: 'Contraseña', clave: 'Contraseña', nueva: 'Contraseña nueva', actual: 'Contraseña actual', codigo: 'Código', telefono: 'Teléfono', celular: 'Celular',
  direccion: 'Dirección', municipio: 'Municipio', codMunicipio: 'Municipio', tipoId: 'Tipo de documento', ciudad: 'Ciudad', sede: 'Sede', sedes: 'Sedes', placa: 'Placa', conductor: 'Conductor', cliente: 'Cliente', fecha: 'Fecha', origen: 'Origen', destino: 'Destino',
  peso: 'Peso', cantidad: 'Cantidad', valor: 'Valor', flete: 'Flete', anticipo: 'Anticipo', motivo: 'Motivo', licenciaVence: 'Vencimiento de la licencia', licenciaCategoria: 'Categoría de la licencia',
  rh: 'RH', eps: 'EPS', arl: 'ARL', cargo: 'Cargo', emergencia: 'Emergencia', rol: 'Rol', titulo: 'Título', texto: 'Texto' };
// «sedes.0.nombre» → «Sedes 1, Nombre»
export const campoVisible = (ruta) => ruta.reduce((l, p) => {
  if (typeof p === 'number') l[l.length ? l.length - 1 : 0] = `${l.at(-1) || 'Fila'} ${p + 1}`;
  else l.push(CAMPOS[p] || p.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()));
  return l;
}, []).join(', ') || 'Dato';
