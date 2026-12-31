/**
 * PETRA · Acceso a datos (MODELO).
 *
 * Única puerta a Google Sheets. Los servicios nunca tocan SpreadsheetApp
 * directamente: leen y escriben objetos { Columna: valor } por nombre de
 * encabezado, así el orden de las columnas en la hoja no importa.
 *
 * Lectura: getValues() + normalización. Las fechas salen como texto ISO y los
 * números como número. (getDisplayValues() devolvía "3830,15" con la coma
 * decimal de la configuración regional y parseFloat lo truncaba a 3830.)
 */
const Db = (function () {
  let libro_ = null;
  const cache_ = {};

  function libro() {
    if (libro_) return libro_;
    const id = propiedad_('PETRA_HOJA_ID');
    if (!id) throw new Error('CONFIG: PETRA aún no está instalada. Ejecuta instalarPETRA() desde el editor de Apps Script.');
    return (libro_ = SpreadsheetApp.openById(id));
  }

  function hoja(nombre) {
    const h = libro().getSheetByName(nombre);
    if (!h) throw new Error('CONFIG: falta la hoja "' + nombre + '". Ejecuta instalarPETRA() una vez.');
    return h;
  }

  function normalizar_(v) {
    if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.toISOString();
    return v;
  }

  function tabla_(nombre) {
    if (cache_[nombre]) return cache_[nombre];
    const h = hoja(nombre);
    const valores = h.getDataRange().getValues();
    const enc = (valores[0] || []).map(function (x) { return String(x).trim(); });
    const filas = [];
    for (let i = 1; i < valores.length; i++) {
      const fila = valores[i];
      if (fila.every(function (c) { return c === '' || c === null; })) continue;
      const o = { _fila: i + 1 };
      enc.forEach(function (k, j) { if (k) o[k] = normalizar_(fila[j]); });
      filas.push(o);
    }
    cache_[nombre] = { hoja: h, enc: enc, filas: filas };
    return cache_[nombre];
  }

  /** Protege contra inyección de fórmulas: un texto que empieza con = + - @ se guarda como texto. */
  function celda_(v) {
    if (v === undefined || v === null) return '';
    if (v instanceof Date || typeof v === 'number' || typeof v === 'boolean') return v;
    const s = String(v);
    return /^[=+\-@]/.test(s) ? "'" + s : s;
  }

  function copia_(f) {
    const o = {};
    for (const k in f) if (k !== '_fila') o[k] = f[k];
    return o;
  }

  /** Lo que queda en caché luce igual a lo que devolvería una lectura nueva. */
  function comoLeido_(obj, fila) {
    const o = { _fila: fila };
    for (const k in obj) o[k] = normalizar_(obj[k] === undefined || obj[k] === null ? '' : obj[k]);
    return o;
  }

  return {
    libro: libro,
    hoja: hoja,

    leer: function (nombre) {
      return tabla_(nombre).filas.map(copia_);
    },

    buscar: function (nombre, campo, valor) {
      const f = tabla_(nombre).filas.find(function (x) { return String(x[campo]) === String(valor); });
      return f ? copia_(f) : null;
    },

    insertar: function (nombre, obj) {
      const t = tabla_(nombre);
      t.hoja.appendRow(t.enc.map(function (k) { return celda_(obj[k]); }));
      const guardado = comoLeido_(obj, t.hoja.getLastRow());
      t.filas.push(guardado);
      return copia_(guardado);
    },

    insertarVarios: function (nombre, objs) {
      if (!objs.length) return;
      const t = tabla_(nombre);
      const inicio = t.hoja.getLastRow() + 1;
      const matriz = objs.map(function (o) { return t.enc.map(function (k) { return celda_(o[k]); }); });
      t.hoja.getRange(inicio, 1, matriz.length, t.enc.length).setValues(matriz);
      objs.forEach(function (o, i) { t.filas.push(comoLeido_(o, inicio + i)); });
    },

    /** Escribe solo las celdas que cambian. */
    actualizar: function (nombre, campo, valor, cambios) {
      const t = tabla_(nombre);
      const f = t.filas.find(function (x) { return String(x[campo]) === String(valor); });
      if (!f) throw new Error('NO_ENCONTRADO: ' + nombre + ' sin ' + campo + ' = ' + valor);
      Object.keys(cambios).forEach(function (k) {
        const col = t.enc.indexOf(k);
        if (col === -1) return;
        t.hoja.getRange(f._fila, col + 1).setValue(celda_(cambios[k]));
        f[k] = normalizar_(cambios[k]);
      });
      return copia_(f);
    },

    /** Siguiente consecutivo: PED-1001, OT-0001, OC-0001... */
    siguienteId: function (nombre, campo, prefijo, digitos, inicio) {
      let max = (inicio || 1) - 1;
      const re = new RegExp('^' + prefijo + '(\\d+)$');
      tabla_(nombre).filas.forEach(function (f) {
        const m = String(f[campo] || '').match(re);
        if (m) max = Math.max(max, Number(m[1]));
      });
      return prefijo + String(max + 1).padStart(digitos, '0');
    },

    olvidar: function (nombre) { delete cache_[nombre]; }
  };
})();

/** Número tolerante: acepta 3830.15, "3830,15" y "3.830,15". */
function num_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  let s = String(v === undefined || v === null ? '' : v).replace(/[^\d,.\-]/g, '');
  if (!s) return 0;
  if (s.indexOf(',') > -1 && s.indexOf('.') > -1) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.indexOf(',') > -1) s = s.replace(',', '.');
  const n = parseFloat(s);
  return isFinite(n) ? n : 0;
}

function redondear_(n, dec) {
  const f = Math.pow(10, dec === undefined ? 2 : dec);
  return Math.round(n * f) / f;
}

/**
 * Ejecuta fn con el bloqueo global del script. Toda operación que mueva
 * inventario o cambie el estado de un pedido pasa por aquí.
 */
function conBloqueo_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('OCUPADO: el sistema está atendiendo otra operación. Intenta de nuevo.');
  try {
    return fn();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

/**
 * Reloj de la aplicación. Solo cargarDatosDemo() lo mueve al pasado para que
 * los datos de ejemplo queden repartidos en varios días.
 */
let RELOJ_ = null;
function ahora_() {
  return RELOJ_ ? new Date(RELOJ_.getTime()) : new Date();
}

/** Registro en la bitácora (hoja Procesos): toda etapa y decisión queda trazada. */
function bitacora_(pedidoId, etapa, datos) {
  datos = datos || {};
  const t = ahora_();
  Db.insertar('Procesos', {
    PedidoID: pedidoId || '',
    Etapa: etapa,
    Inicio: datos.inicio || t,
    Fin: datos.fin === undefined ? t : datos.fin,
    Operario: datos.operario || 'Sistema',
    Variables_Control: datos.variables || '',
    OT: datos.ot || '',
    Nivel: datos.nivel || 'ERP',
    Resultado: datos.resultado || ''
  });
}
