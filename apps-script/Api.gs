/**
 * PETRA · API (CONTROLADOR expuesto a las vistas con google.script.run).
 *
 * Cada función hace solo tres cosas: valida la entrada, verifica el rol y
 * llama a un servicio. Siempre responde { ok: true, data } o
 * { ok: false, codigo, error }; los errores inesperados no filtran detalles.
 */

function doGet(e) {
  const p = (e && e.parameter) || {};
  const vistas = {
    cliente: ['ClientePortal', 'PETRA · Bloques ecológicos'],
    admin: ['AdminPortal', 'PETRA · ERP y MOM'],
    scada: ['PlantaSCADA', 'PETRA · Supervisión de planta']
  };
  const clave = vistas[p.portal] ? p.portal : (p.portal === 'planta' ? 'scada' : 'cliente');
  const t = HtmlService.createTemplateFromFile(vistas[clave][0]);
  t.config = JSON.stringify({
    url: propiedad_('PETRA_URL_APP'),
    portal: clave,
    pedido: String(p.pedido || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 20)
  }).replace(/</g, '\\u003c');
  return t.evaluate()
    .setTitle(vistas[clave][1])
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Misma API para las páginas publicadas fuera de Apps Script (Firebase
 * Hosting). Reciben { fn, args } por POST en texto plano (sin preflight CORS)
 * y solo pueden llamar a las funciones de esta lista.
 */
function doPost(e) {
  const permitidas = {
    catalogoAPI: catalogoAPI, cotizarAPI: cotizarAPI, crearPedidoAPI: crearPedidoAPI,
    confirmarPedidoAPI: confirmarPedidoAPI, rastrearPedidoAPI: rastrearPedidoAPI,
    loginAPI: loginAPI, sesionAPI: sesionAPI, tableroAPI: tableroAPI,
    confirmarPagoAPI: confirmarPagoAPI, emitirOTAPI: emitirOTAPI, facturarAPI: facturarAPI,
    despacharAPI: despacharAPI, cancelarPedidoAPI: cancelarPedidoAPI, crearCompraAPI: crearCompraAPI,
    recibirCompraAPI: recibirCompraAPI, registrarEnsayoAPI: registrarEnsayoAPI, plantaAPI: plantaAPI,
    iniciarOTAPI: iniciarOTAPI, registrarEtapaAPI: registrarEtapaAPI, reportarFallaAPI: reportarFallaAPI
  };
  let r;
  try {
    const texto = (e && e.postData && e.postData.contents) || '';
    if (texto.length > 20000) throw new Error('grande');
    const cuerpo = JSON.parse(texto || '{}');
    const fn = permitidas.hasOwnProperty(cuerpo.fn) ? permitidas[cuerpo.fn] : null;
    r = fn ? fn.apply(null, Array.isArray(cuerpo.args) ? cuerpo.args.slice(0, 6) : [])
           : { ok: false, codigo: 'NO_ENCONTRADO', error: 'Operación desconocida.' };
  } catch (err) {
    r = { ok: false, codigo: 'VALIDACION', error: 'La solicitud no es válida.' };
  }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

function responder_(fn) {
  try {
    asegurarEsquema_();
    const data = fn();
    return { ok: true, data: JSON.parse(JSON.stringify(data === undefined ? null : data)) };
  } catch (err) {
    const msg = String((err && err.message) || err);
    const m = msg.match(/^([A-Z_]+):\s*([\s\S]*)$/);
    if (!m) console.error((err && err.stack) || msg);
    return {
      ok: false,
      codigo: m ? m[1] : 'ERROR',
      error: m ? m[2] : 'Error inesperado del servidor. Revisa el registro de ejecuciones de Apps Script.'
    };
  }
}

/* ------------------------------------------------------------ validación -- */

const V = {
  texto: function (v, nombre, min, max) {
    const s = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.length < min || s.length > max) throw new Error('VALIDACION: ' + nombre + ' debe tener entre ' + min + ' y ' + max + ' caracteres.');
    return s;
  },
  opcional: function (v, nombre, max) {
    return v === undefined || v === null || String(v).trim() === '' ? '' : V.texto(v, nombre, 1, max);
  },
  email: function (v) {
    const s = V.texto(v, 'El correo', 5, 120).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new Error('VALIDACION: el correo no tiene un formato válido.');
    return s;
  },
  entero: function (v, nombre, min, max) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error('VALIDACION: ' + nombre + ' debe ser un entero entre ' + min + ' y ' + max + '.');
    return n;
  },
  numero: function (v, nombre, min, max) {
    const n = Number(v);
    if (!isFinite(n) || n < min || n > max) throw new Error('VALIDACION: ' + nombre + ' debe estar entre ' + min + ' y ' + max + '.');
    return Math.round(n * 100) / 100;
  },
  codigo: function (v) {
    const s = String(v || '').trim().toUpperCase();
    if (!/^[A-Z]{1,4}-[0-9A-Z-]{1,24}$/.test(s)) throw new Error('VALIDACION: el código "' + String(v).slice(0, 30) + '" no es válido.');
    return s;
  },
  unoDe: function (v, opciones, nombre) {
    if (opciones.indexOf(v) === -1) throw new Error('VALIDACION: ' + nombre + ' no es válido.');
    return v;
  }
};

function validarPedido_(d, soloCotizar) {
  d = d || {};
  const producto = V.unoDe(String(d.producto || ''), Recetas.todas().map(function (r) { return r.Producto; }), 'El producto');
  const color = Recetas.de(producto).Pigmento_pct > 0 ? V.unoDe(String(d.color || ''), Object.keys(PIGMENTOS), 'El color') : '';
  const cantidad = V.entero(d.cantidad, 'La cantidad', 1, 50000);
  if (soloCotizar) return { producto: producto, color: color, cantidad: cantidad };
  const nit = V.opcional(d.nit, 'El NIT', 15);
  if (nit && !/^[0-9.\-]{5,15}$/.test(nit)) throw new Error('VALIDACION: el NIT solo admite números, puntos y guion.');
  return {
    producto: producto, color: color, cantidad: cantidad, nit: nit,
    cliente: V.texto(d.cliente, 'La razón social', 2, 80),
    email: V.email(d.email),
    telefono: V.opcional(d.telefono, 'El teléfono', 20),
    ciudad: V.opcional(d.ciudad, 'La ciudad', 40)
  };
}

/** Freno simple para las APIs públicas: máximo de llamadas por ventana fija de tiempo. */
function limitar_(clave, max, segundos) {
  const c = CacheService.getScriptCache();
  const k = 'rl:' + clave + ':' + Math.floor(Date.now() / (segundos * 1000));
  const n = Number(c.get(k) || 0);
  if (n >= max) throw new Error('OCUPADO: demasiadas solicitudes seguidas; intenta en unos minutos.');
  c.put(k, String(n + 1), segundos);
}

/* --------------------------------------------------- portal del cliente -- */

/** Catálogo público: sin niveles de inventario ni capacidad, solo si hay para despacho inmediato. */
function catalogoAPI() {
  return responder_(function () {
    const inv = Inventario.todos();
    const publicos = ['Producto', 'Codigo', 'PET_pct', 'Escombro_pct', 'Escombro_tipo', 'Tamiz_mm', 'Cemento_pct', 'Pigmento_pct',
                      'Masa_g', 'Precio_Unitario', 'Uso', 'Norma', 'Resistencia_min_MPa', 'Absorcion_max_pct', 'Molde', 'Dimensiones'];
    return {
      productos: Recetas.todas().map(function (r) {
        const o = {};
        publicos.forEach(function (k) { o[k] = r[k]; });
        const pt = inv.find(function (m) { return m.Codigo === r.Codigo; });
        o.EnInventario = !!pt && pt.Disponible > 0;
        return o;
      }),
      iva: PETRA.IVA
    };
  });
}

function cotizarAPI(datos) {
  return responder_(function () {
    limitar_('cotizar', 600, 600);
    const d = validarPedido_(datos, true);
    return Pedidos.cotizarPublico(d.producto, d.color, d.cantidad);
  });
}

function crearPedidoAPI(datos) {
  return responder_(function () {
    limitar_('pedidos', 40, 600);
    return Pedidos.crearPublico(validarPedido_(datos, false));
  });
}

function confirmarPedidoAPI(pedidoId, email) {
  return responder_(function () {
    const id = V.codigo(pedidoId);
    limitar_('correo:' + id, 10, 600); // evita probar correos hasta acertar
    const p = Pedidos.uno(id);
    if (!Auth.iguales(V.email(email), String(p.Email).trim().toLowerCase())) {
      throw new Error('NO_AUTORIZADO: el correo no coincide con el del pedido.');
    }
    return Pedidos.confirmarPublico(p.ID, 'Portal B2B');
  });
}

function rastrearPedidoAPI(pedidoId, email) {
  return responder_(function () {
    limitar_('rastreo', 300, 600);
    const id = V.codigo(pedidoId);
    if (email) limitar_('correo:' + id, 10, 600);
    return Pedidos.rastrear(id, email ? String(email).slice(0, 120) : '');
  });
}

/* ------------------------------------------------------------- sesiones -- */

function loginAPI(usuario, password) {
  return responder_(function () { return Auth.login(usuario, password); });
}

function sesionAPI(token) {
  return responder_(function () { return Auth.verificar(token); });
}

/* ---------------------------------------------------------- ERP y MOM ---- */

function sinFinanzas_(p) {
  const o = Object.assign({}, p);
  ['Precio_Unitario', 'Precio_Venta', 'IVA', 'Total', 'Costo_Produccion'].forEach(function (k) { o[k] = null; });
  return o;
}

/** Laboratorio y Operación no necesitan los datos de contacto del cliente. */
function sinContacto_(p) {
  return Object.assign({}, p, { NIT: '', Email: '', Telefono: '' });
}

/** Costos de compra y de inventario: solo para Gerencia. */
function sinCostos_(x) {
  const o = Object.assign({}, x);
  ['Costo_Unitario', 'Total'].forEach(function (k) { if (k in o) o[k] = null; });
  return o;
}

/** La bitácora guarda el total del pedido: solo Gerencia lo ve. */
function sinTotales_(e) {
  return Object.assign({}, e, { Variables_Control: String(e.Variables_Control || '').replace(/( · )?total \$[\d.,]+/gi, '') });
}

function tableroAPI(token) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.SUPERVISOR, ROLES.LABORATORIO, ROLES.OPERARIO]);
    const gerencia = s.rol === ROLES.GERENCIA;
    return {
      usuario: s,
      pedidos: gerencia ? Pedidos.todos()
        : Pedidos.todos().map(sinFinanzas_).map(s.rol === ROLES.SUPERVISOR ? function (p) { return p; } : sinContacto_),
      inventario: gerencia ? Inventario.todos() : Inventario.todos().map(sinCostos_),
      recetas: Recetas.todas(),
      compras: gerencia ? Compras.todas() : Compras.todas().map(sinCostos_),
      ordenes: Produccion.todas(),
      lotes: Calidad.lotes(),
      calidad: Calidad.registros().slice(-500),
      procesos: gerencia ? Db.leer('Procesos').slice(-800) : Db.leer('Procesos').slice(-800).map(sinTotales_),
      parametros: { proceso: PROCESO, criteriosMP: CRITERIOS_MP, etapas: ETAPAS, iva: PETRA.IVA, petKgDia: PETRA.PET_KG_DIA },
      generado: new Date().toISOString()
    };
  });
}

function confirmarPagoAPI(token, pedidoId) {
  return responder_(function () {
    const s = requireRole(token, []);
    return Pedidos.confirmar(V.codigo(pedidoId), s.nombre);
  });
}

function emitirOTAPI(token, pedidoId) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.SUPERVISOR]);
    return Produccion.emitir(V.codigo(pedidoId), s.nombre);
  });
}

function facturarAPI(token, pedidoId) {
  return responder_(function () {
    const s = requireRole(token, []);
    return Pedidos.facturar(V.codigo(pedidoId), s.nombre);
  });
}

function despacharAPI(token, pedidoId) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.SUPERVISOR]);
    const p = Pedidos.despachar(V.codigo(pedidoId), s.nombre);
    return s.rol === ROLES.GERENCIA ? p : sinFinanzas_(p);
  });
}

function cancelarPedidoAPI(token, pedidoId, motivo) {
  return responder_(function () {
    const s = requireRole(token, []);
    return Pedidos.cancelar(V.codigo(pedidoId), V.opcional(motivo, 'El motivo', 160), s.nombre);
  });
}

function crearCompraAPI(token, codigo, cantidad, proveedor) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.SUPERVISOR]);
    const mp = Inventario.uno(V.codigo(codigo));
    if (mp.Tipo !== 'MP') throw new Error('VALIDACION: solo se compran materias primas.');
    return Compras.crear(mp.Codigo, V.numero(cantidad, 'La cantidad', 1, 100000), V.opcional(proveedor, 'El proveedor', 80), s.nombre);
  });
}

function recibirCompraAPI(token, compraId, inspeccion) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.SUPERVISOR]);
    const i = inspeccion || {};
    return Compras.recibir(V.codigo(compraId), {
      tipoCorrecto: i.tipoCorrecto === true,
      humedad: V.numero(i.humedad, 'La humedad', 0, 100),
      impurezas: V.numero(i.impurezas, 'Las impurezas', 0, 100),
      observaciones: V.opcional(i.observaciones, 'Las observaciones', 200)
    }, s.nombre);
  });
}

function registrarEnsayoAPI(token, loteId, datos) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.LABORATORIO]);
    const d = datos || {};
    return Calidad.registrarEnsayo(V.codigo(loteId), {
      compresion: V.numero(d.compresion, 'La resistencia a compresión', 0, 150),
      absorcion: V.numero(d.absorcion, 'La absorción', 0, 60),
      dimensionesOk: d.dimensionesOk === true
    }, s.nombre);
  });
}

/* --------------------------------------------------------- planta (SCADA) -- */

const CAMPOS_ETAPA = {
  dosificacion: ['pet', 'escombro', 'cemento', 'pigmento'],
  fundicion: ['temperatura', 'rpm', 'minutos'],
  mezclado: ['temperatura', 'minutos'],
  moldeado: ['presion', 'pesoPieza', 'temperaturaMolde'],
  curado: ['temperatura', 'minutos'],
  desmolde: ['largo', 'ancho', 'alto'],
  almacen: ['piezas']
};

function plantaAPI(token) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.OPERARIO, ROLES.SUPERVISOR]);
    const ordenes = Produccion.todas();
    return {
      usuario: s,
      ordenes: ordenes.filter(function (o) { return o.Estado === 'Emitida' || o.Estado === 'En proceso'; }),
      recientes: ordenes.filter(function (o) { return o.Estado === 'Terminada' || o.Estado === 'Abortada'; }).slice(-6),
      inventario: Inventario.todos().filter(function (m) { return m.Tipo === 'MP'; }).map(sinCostos_),
      recetas: Recetas.todas(),
      eventos: Db.leer('Procesos').filter(function (e) { return e.Nivel === 'Planta'; }).slice(-60),
      parametros: { proceso: PROCESO, etapas: ETAPAS }
    };
  });
}

function iniciarOTAPI(token, otId) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.OPERARIO, ROLES.SUPERVISOR]);
    return Produccion.iniciar(V.codigo(otId), s.nombre);
  });
}

function registrarEtapaAPI(token, otId, etapa, lecturas) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.OPERARIO, ROLES.SUPERVISOR]);
    const campos = CAMPOS_ETAPA[etapa];
    if (!campos) throw new Error('VALIDACION: etapa desconocida.');
    const x = lecturas || {};
    const limpias = {};
    campos.forEach(function (c) { limpias[c] = V.numero(x[c] === undefined ? 0 : x[c], 'La lectura ' + c, 0, 10000); });
    if (etapa === 'curado') limpias.enfriamiento = x.enfriamiento === 'aire' ? 'aire' : 'otro';
    return Produccion.registrarEtapa(V.codigo(otId), etapa, limpias, s.nombre);
  });
}

function reportarFallaAPI(token, otId, etapa, motivo) {
  return responder_(function () {
    const s = requireRole(token, [ROLES.OPERARIO, ROLES.SUPERVISOR]);
    return Produccion.reportarFalla(V.codigo(otId), String(etapa || ''), V.texto(motivo, 'El motivo', 3, 140), s.nombre);
  });
}
