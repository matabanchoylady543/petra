/**
 * PETRA · Instalación y migración de la base de datos.
 *
 * instalarPETRA()     → ejecútala una vez desde el editor: crea la hoja de
 *                        cálculo (o usa la de PETRA_HOJA_ID) y los usuarios.
 * cargarDatosDemo()   → opcional: agrega pedidos de ejemplo repartidos en 14
 *                        días, pasando por los mismos servicios que la app.
 *
 * Nada aquí borra hojas, filas ni columnas. Solo agrega lo que falta, renombra
 * encabezados de la versión anterior, migra contraseñas a hash y da formato.
 *
 * Ojo: Apps Script deja llamar desde el navegador (google.script.run) a toda
 * función global cuyo nombre no termine en "_". Por eso estas dos son
 * inofensivas si alguien las llama: instalarPETRA() no hace nada si el esquema
 * ya está al día, y cargarDatosDemo() solo corre con la hoja sin pedidos.
 * Para forzar la migración otra vez, borra la propiedad PETRA_ESQUEMA en
 * Configuración del proyecto → Propiedades de la secuencia de comandos.
 */

function instalarPETRA() {
  conBloqueo_(function () {
    if (propiedad_('PETRA_HOJA_ID')) return;
    const libro = SpreadsheetApp.create('PETRA · Base de datos');
    PropertiesService.getScriptProperties().setProperty('PETRA_HOJA_ID', libro.getId());
  });
  const migro = asegurarEsquema_();
  Logger.log('Hoja de cálculo: ' + Db.libro().getUrl());
  Logger.log('Las claves temporales de los usuarios nuevos están en la hoja "Usuarios", columna Password.');
  Logger.log(migro ? 'PETRA instalado. Esquema v' + PETRA.ESQUEMA_VERSION + ' listo.' : 'El esquema v' + PETRA.ESQUEMA_VERSION + ' ya estaba al día.');
}

function asegurarEsquema_() {
  const props = PropertiesService.getScriptProperties();
  if (Number(props.getProperty('PETRA_ESQUEMA') || 0) >= PETRA.ESQUEMA_VERSION) return false;
  conBloqueo_(function () {
    if (Number(props.getProperty('PETRA_ESQUEMA') || 0) >= PETRA.ESQUEMA_VERSION) return;
    migrar_();
    props.setProperty('PETRA_ESQUEMA', String(PETRA.ESQUEMA_VERSION));
  });
  return true;
}

function migrar_() {
  const libro = Db.libro();
  Object.keys(ESQUEMA).forEach(function (nombre) {
    const esquema = ESQUEMA[nombre];
    let h = libro.getSheetByName(nombre);
    if (!h) h = libro.insertSheet(nombre);
    if (h.getLastColumn() === 0) {
      h.getRange(1, 1, 1, esquema.length).setValues([esquema]);
      Db.olvidar(nombre);
      return;
    }
    const enc = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim(); });
    const ren = RENOMBRES[nombre] || {};
    enc.forEach(function (k, i) {
      if (ren[k] && enc.indexOf(ren[k]) === -1) {
        h.getRange(1, i + 1).setValue(ren[k]);
        enc[i] = ren[k];
      }
    });
    const faltan = esquema.filter(function (k) { return enc.indexOf(k) === -1; });
    if (faltan.length) h.getRange(1, h.getLastColumn() + 1, 1, faltan.length).setValues([faltan]);
    Db.olvidar(nombre);
  });
  migrarInventario_();
  migrarRecetas_();
  migrarUsuarios_();
  migrarPedidos_();
  darFormatoHojas_();
}

function migrarInventario_() {
  const alias = [
    [/^pet$/i, 'MP-PET', 'PET'],
    [/^escombro$/i, 'MP-ESC-CER', 'Escombro cerámico'],
    [/escombro.*cer/i, 'MP-ESC-CER'],
    [/escombro.*concreto/i, 'MP-ESC-CON'],
    [/^cemento$/i, 'MP-CEM'],
    [/^pigmento$/i, 'MP-PIG-R', 'Pigmento óxido de hierro rojo'],
    [/pigmento.*rojo/i, 'MP-PIG-R'],
    [/pigmento.*negro/i, 'MP-PIG-N'],
    [/estructural/i, 'PT-EST'],
    [/decorativo/i, 'PT-DEC'],
    [/adoqu/i, 'PT-ADO']
  ];
  const filas = Db.leer('Inventario');
  const usados = filas.map(function (f) { return f.Codigo; }).filter(Boolean);
  filas.forEach(function (f) {
    if (f.Codigo) return;
    const a = alias.find(function (x) { return x[0].test(String(f.Material).trim()); });
    if (!a || usados.indexOf(a[1]) > -1) return;
    const base = MATERIALES_BASE.find(function (m) { return m.Codigo === a[1]; });
    Db.actualizar('Inventario', 'Material', f.Material, {
      Codigo: base.Codigo, Material: a[2] || f.Material, Tipo: base.Tipo, Unidad: base.Unidad,
      Reservado: num_(f.Reservado), Minimo: f.Minimo === '' || f.Minimo === undefined ? base.Minimo : f.Minimo,
      Costo_Unitario: num_(f.Costo_Unitario) || base.Costo_Unitario, Actualizado: ahora_()
    });
    usados.push(base.Codigo);
  });
  const nuevos = MATERIALES_BASE.filter(function (m) { return usados.indexOf(m.Codigo) === -1; })
    .map(function (m) { return Object.assign({ Reservado: 0, Actualizado: ahora_() }, m); });
  Db.insertarVarios('Inventario', nuevos);
}

function migrarRecetas_() {
  if (Db.leer('Recetas').length) return;
  Db.insertarVarios('Recetas', RECETAS_BASE);
  Recetas.olvidar();
}

function migrarUsuarios_() {
  const nombres = {
    Gerencia: 'Gerencia general', Supervisor: 'Supervisión de producción',
    Laboratorio: 'Laboratorio de calidad', Operario: 'Operación de línea'
  };
  const usuarios = Db.leer('Usuarios');
  usuarios.forEach(function (u) {
    const cambios = {};
    if (!u.Nombre) cambios.Nombre = nombres[u.Rol] || u.Usuario;
    if (u.Password !== '' && u.Password !== undefined && !u.Hash) {
      const sal = Auth.nuevaSal();
      cambios.Salt = sal;
      cambios.Hash = Auth.proteger(String(u.Password), sal);
      cambios.Password = '';
    }
    if (Object.keys(cambios).length) Db.actualizar('Usuarios', 'ID', u.ID, cambios);
  });
  const existe = function (nombre) {
    return usuarios.some(function (u) { return String(u.Usuario).toLowerCase() === nombre; });
  };
  // Cada instalación nace con claves distintas y al azar: no hay clave por defecto que adivinar.
  const semilla = [['admin', ROLES.GERENCIA], ['supervisor', ROLES.SUPERVISOR],
                   ['calidad', ROLES.LABORATORIO], ['planta', ROLES.OPERARIO]];
  semilla.forEach(function (s) {
    if (existe(s[0])) return;
    Db.insertar('Usuarios', {
      ID: Db.siguienteId('Usuarios', 'ID', 'U-', 3, 1), Usuario: s[0], Password: Auth.claveTemporal(), Rol: s[1], Activo: 'SI',
      Nombre: nombres[s[1]], Salt: '', Hash: '', Ultimo_Acceso: ''
    });
  });
}

function migrarPedidos_() {
  Db.leer('Pedidos').forEach(function (p) {
    const cambios = {};
    if (ESTADOS_LEGADO[p.Estado]) cambios.Estado = ESTADOS_LEGADO[p.Estado];
    const venta = num_(p.Precio_Venta), cant = num_(p.Cantidad);
    if (!num_(p.Total) && venta) {
      cambios.IVA = redondear_(venta * PETRA.IVA, 0);
      cambios.Total = venta + cambios.IVA;
    }
    if (!num_(p.Precio_Unitario) && venta && cant) cambios.Precio_Unitario = redondear_(venta / cant, 0);
    if (Object.keys(cambios).length) Db.actualizar('Pedidos', 'ID', p.ID, cambios);
  });
}

/* ------------------------------------------------------------------ formato -- */

function darFormatoHojas_() {
  const libro = Db.libro();
  const colores = {
    Pedidos: '#C67139', Compras: '#C67139', Inventario: '#C9902F', Recetas: '#7A8A5E', Ordenes: '#7A8A5E',
    Lotes: '#7A8A5E', MOM_QA: '#7A8A5E', Procesos: '#8A8178', Usuarios: '#4A433B'
  };
  const orden = ['Pedidos', 'Compras', 'Inventario', 'Recetas', 'Ordenes', 'Lotes', 'MOM_QA', 'Procesos', 'Usuarios'];
  orden.forEach(function (nombre, i) {
    const h = libro.getSheetByName(nombre);
    if (!h) return;
    const n = h.getLastColumn();
    const enc = h.getRange(1, 1, 1, n).getValues()[0].map(String);
    h.setFrozenRows(1);
    h.setTabColor(colores[nombre]);
    h.getRange(1, 1, 1, n).setFontWeight('bold').setFontColor('#FFFFFF').setBackground('#2B2620')
      .setVerticalAlignment('middle').setWrap(false);
    h.setRowHeight(1, 30);
    if (!h.getBandings().length) {
      h.getRange(1, 1, h.getMaxRows(), n).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false)
        .setHeaderRowColor('#2B2620').setFirstRowColor('#FFFFFF').setSecondRowColor('#FBF7F1');
    }
    enc.forEach(function (k, j) {
      const col = h.getRange(2, j + 1, Math.max(1, h.getMaxRows() - 1), 1);
      if (/^(Fecha|Inicio|Fin|Actualizado|Recibido|Liberado|Ultimo_Acceso|Entrega_Estimada)$/.test(k)) col.setNumberFormat('yyyy-mm-dd hh:mm');
      else if (/Precio|IVA|Total|Costo/.test(k)) col.setNumberFormat('"$"#,##0');
      else if (/_kg$|^Stock$|^Reservado$|^Minimo$/.test(k)) col.setNumberFormat('#,##0.##');
      else if (/^Cantidad$/.test(k)) col.setNumberFormat('#,##0.##');
      else if (/_pct$/.test(k)) col.setNumberFormat('0.##" %"');
      else if (/MPa/.test(k)) col.setNumberFormat('0.0');
    });
    h.autoResizeColumns(1, n);
    enc.forEach(function (k, j) {
      const w = h.getColumnWidth(j + 1);
      if (w < 90) h.setColumnWidth(j + 1, 90);
      else if (w > 360) h.setColumnWidth(j + 1, 360);
    });
    libro.setActiveSheet(h);
    libro.moveActiveSheet(i + 1);
  });

  const pedidos = libro.getSheetByName('Pedidos');
  const encP = pedidos.getRange(1, 1, 1, pedidos.getLastColumn()).getValues()[0].map(String);
  const colEstado = encP.indexOf('Estado') + 1;
  if (colEstado && !pedidos.getConditionalFormatRules().length) {
    const rango = pedidos.getRange(2, colEstado, pedidos.getMaxRows() - 1, 1);
    const reglas = [
      [ESTADO.POR_CONFIRMAR, '#EFEAE3', '#5C5248'], [ESTADO.ESPERANDO_MP, '#FBEFD9', '#8A5A12'],
      [ESTADO.EN_PLANEACION, '#E6EEF4', '#3F5F7A'], [ESTADO.EN_PRODUCCION, '#F8E6D8', '#9A4E1F'],
      [ESTADO.EN_ENSAYOS, '#F3E7EF', '#7A3E62'], [ESTADO.LISTO, '#E9EFDF', '#4A5A34'],
      [ESTADO.FACTURADO, '#E0F0EE', '#2F6B66'], [ESTADO.DESPACHADO, '#ECE7E0', '#2B2620'],
      [ESTADO.CANCELADO, '#FBE9E7', '#9F2A20']
    ].map(function (r) {
      return SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(r[0]).setBackground(r[1]).setFontColor(r[2]).setRanges([rango]).build();
    });
    pedidos.setConditionalFormatRules(reglas);
  }

  const usuarios = libro.getSheetByName('Usuarios');
  const encU = usuarios.getRange(1, 1, 1, usuarios.getLastColumn()).getValues()[0].map(String);
  const filasU = Math.max(1, usuarios.getMaxRows() - 1);
  const colRol = encU.indexOf('Rol') + 1, colActivo = encU.indexOf('Activo') + 1;
  if (colRol) usuarios.getRange(2, colRol, filasU, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(Object.keys(ROLES).map(function (k) { return ROLES[k]; }), true).build());
  if (colActivo) usuarios.getRange(2, colActivo, filasU, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(['SI', 'NO'], true).build());
  ['Salt', 'Hash'].forEach(function (k) {
    const c = encU.indexOf(k) + 1;
    if (c) usuarios.getRange(1, c, usuarios.getMaxRows(), 1).setFontColor('#8A8178').setFontFamily('Roboto Mono');
  });
  libro.setActiveSheet(libro.getSheetByName('Pedidos'));
}

/* ------------------------------------------------------------ datos demo -- */

/**
 * Agrega pedidos de ejemplo que recorren todo el flujo (compras, OT, etapas,
 * ensayos, facturación y despacho) con fechas de los últimos 14 días. Usa los
 * mismos servicios que la app, así el inventario y la trazabilidad cuadran.
 */
function cargarDatosDemo() {
  asegurarEsquema_();
  if (Db.leer('Pedidos').some(function (p) { return /^PED-/.test(String(p.ID)); })) {
    Logger.log('La hoja ya tiene pedidos PED-: no se cargan ejemplos para no duplicarlos.');
    return false;
  }
  const clientes = [
    ['Constructora Guadual', '900000001-1', 'compras@guadual.example', 'Cali'],
    ['Ferretería El Tornillo', '900000002-2', 'pedidos@tornillo.example', 'Palmira'],
    ['Obras Públicas Municipales', '900000003-3', 'obras@municipio.example', 'Yumbo'],
    ['Vivienda Ladera S.A.S.', '900000004-4', 'suministros@ladera.example', 'Jamundí'],
    ['Urbanismo Pacífico', '900000005-5', 'logistica@urbanismo.example', 'Buenaventura'],
    ['Taller de Arquitectura Sur', '900000006-6', 'estudio@taller.example', 'Cali']
  ];
  const plan = [
    // [díasAtrás, cliente, producto, color, cantidad, hastaDónde]
    [14, 0, 'Ladrillo estructural', '', 60, 'despachado'],
    [13, 2, 'Adoquín ecológico', 'Rojo', 150, 'despachado'],
    [11, 1, 'Ladrillo decorativo', 'Negro', 80, 'despachado'],
    [10, 3, 'Ladrillo decorativo', 'Rojo', 90, 'rechazo'],
    [8, 4, 'Adoquín ecológico', 'Negro', 120, 'facturado'],
    [7, 5, 'Ladrillo decorativo', 'Rojo', 70, 'listo'],
    [5, 0, 'Ladrillo estructural', '', 400, 'listo'],
    [4, 2, 'Adoquín ecológico', 'Rojo', 300, 'ensayos'],
    [2, 1, 'Ladrillo decorativo', 'Rojo', 60, 'ot'],
    [1, 5, 'Adoquín ecológico', 'Rojo', 100, 'planeacion'],
    [1, 3, 'Ladrillo estructural', '', 4000, 'confirmado'],
    [0, 4, 'Adoquín ecológico', 'Negro', 90, 'creado']
  ];
  const actor = 'Datos de ejemplo';
  const hace = function (dias, horas) {
    const d = new Date();
    d.setDate(d.getDate() - dias);
    d.setHours(7 + (horas || 0), (horas || 0) * 7 % 60, 0, 0);
    return d;
  };
  try {
    plan.forEach(function (p, n) {
      let h = 0;
      const paso = function () { RELOJ_ = hace(p[0], h); h = Math.min(h + 1, 11); };
      const c = clientes[p[1]];
      paso();
      const nuevo = Pedidos.crear({ producto: p[2], color: p[3], cantidad: p[4], cliente: c[0], nit: c[1], email: c[2], telefono: '', ciudad: c[3] });
      const id = nuevo.pedido.ID;
      if (p[5] === 'creado') return;
      paso();
      let conf = Pedidos.confirmar(id, 'Portal B2B');
      if (p[5] === 'confirmado') return;
      if (conf.ruta === 'compra') {
        conf.compras.forEach(function (oc) {
          paso();
          Compras.recibir(oc.ID, { tipoCorrecto: true, humedad: 0.4, impurezas: 1.2, observaciones: 'Recepción conforme' }, actor);
        });
      }
      if (Pedidos.uno(id).Estado === ESTADO.EN_PLANEACION) {
        if (p[5] === 'planeacion') return;
        paso();
        const ot = Produccion.emitir(id, 'Supervisión de producción');
        if (p[5] === 'ot') return;
        demoCorrerOT_(ot.ID, paso, n);
        if (p[5] === 'ensayos') return;
        paso();
        const lote = Produccion.uno(ot.ID).Lote;
        const falla = p[5] === 'rechazo';
        const receta = Recetas.de(p[2]);
        Calidad.registrarEnsayo(lote, {
          compresion: falla ? redondear_(receta.Resistencia_min_MPa - 1.6, 1) : redondear_(receta.Resistencia_min_MPa + 2 + (n % 4) * 0.7, 1),
          absorcion: falla ? 13.1 : redondear_(receta.Absorcion_max_pct - 3.2 - (n % 3) * 0.6, 1),
          dimensionesOk: true
        }, 'Laboratorio de calidad');
        if (falla) {
          paso();
          const ot2 = Produccion.emitir(id, 'Supervisión de producción');
          demoCorrerOT_(ot2.ID, paso, n + 1);
          paso();
          Calidad.registrarEnsayo(Produccion.uno(ot2.ID).Lote, {
            compresion: redondear_(receta.Resistencia_min_MPa + 1.8, 1), absorcion: redondear_(receta.Absorcion_max_pct - 2.4, 1), dimensionesOk: true
          }, 'Laboratorio de calidad');
        }
      }
      if (p[5] === 'listo' || p[5] === 'rechazo') return;
      paso();
      Pedidos.facturar(id, 'Gerencia general');
      if (p[5] === 'facturado') return;
      paso();
      Pedidos.despachar(id, 'Supervisión de producción');
    });
  } finally {
    RELOJ_ = null;
  }
  Logger.log('Datos de ejemplo cargados.');
  return true;
}

function demoCorrerOT_(otId, paso, n) {
  const ot = Produccion.iniciar(otId, 'Operación de línea');
  const receta = Recetas.de(ot.Producto);
  const nom = /Adoqu/.test(ot.Producto) ? [200, 100, 60] : [262, 125, 55];
  const lecturas = {
    dosificacion: { pet: ot.PET_kg * 1.004, escombro: ot.Escombro_kg * 0.997, cemento: ot.Cemento_kg, pigmento: ot.Pigmento_kg },
    fundicion: { temperatura: 268 + (n % 5), rpm: 42, minutos: 35 },
    mezclado: { temperatura: 262, minutos: 12 },
    moldeado: { presion: 112 + (n % 6), pesoPieza: Math.round(receta.Masa_g * 0.93), temperaturaMolde: 150 },
    curado: { temperatura: 180, minutos: 120, enfriamiento: 'aire' },
    desmolde: { largo: nom[0] + 0.6, ancho: nom[1] - 0.4, alto: nom[2] + 0.3 },
    almacen: { piezas: ot.Cantidad }
  };
  ETAPAS.forEach(function (e) {
    paso();
    Produccion.registrarEtapa(otId, e.id, lecturas[e.id], 'Operación de línea');
  });
}
