// Prueba de punta a punta del backend sobre una hoja simulada.
// Uso: node herramientas/test-flujo.js
const assert = require('assert');
const { Sheet, Spreadsheet, crearEntorno } = require('./gas-mock');

// Hoja con el formato de la versión anterior de la app, para probar la migración
function libroLegado() {
  return new Spreadsheet([
    new Sheet('Usuarios', [
      ['ID', 'Usuario', 'Password', 'Rol', 'Activo'],
      ['U-001', 'admin', 'Prueba-Gerencia-01', 'Gerencia', 'SI'],
      ['U-002', 'planta', 'Prueba-Operario-01', 'Operario', 'SI'],
      ['U-003', 'calidad', 'Prueba-Laboratorio-01', 'Laboratorio', 'SI']
    ]),
    new Sheet('Inventario', [
      ['Material', 'Stock_Kg', 'Costo_Por_Kg'],
      ['PET', 3830.15, 200], ['Escombro', 7802.1, 50], ['Cemento', 2000, 600], ['Pigmento', 100, 5000],
      ['Ladrillo estructural', 500, 1000], ['Ladrillo decorativo', 0, 1200], ['Adoquín ecológico', 0, 1500]
    ]),
    new Sheet('Pedidos', [
      ['ID', 'Cliente', 'Email', 'Producto', 'Cantidad', 'Estado', 'Costo_Produccion', 'Precio_Venta', 'Fecha'],
      ['ORD-551159', 'uwu', 'wuu', 'Ladrillo estructural', 1000, 'Aprobado - En Almacén', 450215, 1500000, '2026-09-27T02:35:51.159Z']
    ]),
    new Sheet('Procesos', [
      ['PedidoID', 'Etapa', 'Inicio', 'Fin', 'Operario', 'Variables_Control'],
      ['ORD-551159', 'MEMORIA:En Cola de Producción', '2026-09-27T02:35:51.701Z', '', 'Sistema', '']
    ]),
    new Sheet('MOM_QA', [['PedidoID', 'Prueba', 'Valor', 'Resultado', 'Operario', 'Fecha']])
  ]);
}

function ok(r, msg) {
  if (!r.ok) { console.error('FALLÓ', msg, r); process.exit(1); }
  return r.data;
}
function stock(ctx, cod) { return ctx.__api.Inventario.uno(cod); }

const libro = libroLegado();
let ctx = crearEntorno(libro);

// 1) Catálogo público → dispara la migración
const cat = ok(ctx.catalogoAPI(), 'catalogo');
assert.strictEqual(cat.productos.length, 3);
assert(!JSON.stringify(cat).match(/Disponible|Piezas_dia|Stock/), 'el catálogo público no debe mostrar inventario ni capacidad');
console.log('Hojas:', libro.getSheets().map(s => s.name).join(', '));
const inv = libro.getSheetByName('Inventario').data;
console.log('Inventario enc:', inv[0].join(' | '));
inv.slice(1).forEach(r => console.log('   ', r.join(' | ')));
const us = libro.getSheetByName('Usuarios').data;
assert(us.slice(1, 4).every(r => r[2] === ''), 'contraseñas en texto plano deberían quedar vacías');
const claveSup = us[4][2]; // el supervisor no existía: nace con una clave temporal al azar

// 2) Login
const bad = ctx.loginAPI('admin', 'xx');
assert(!bad.ok && bad.codigo === 'CREDENCIALES', 'login malo');
const admin = ok(ctx.loginAPI('admin', 'Prueba-Gerencia-01'), 'login admin');
const sup = ok(ctx.loginAPI('supervisor', claveSup), 'login supervisor');
const op = ok(ctx.loginAPI('planta', 'Prueba-Operario-01'), 'login planta');
const lab = ok(ctx.loginAPI('calidad', 'Prueba-Laboratorio-01'), 'login calidad');
console.log('Roles:', admin.usuario.rol, sup.usuario.rol, op.usuario.rol, lab.usuario.rol);

// token alterado
const falso = admin.token.slice(0, -3) + 'abc';
assert.strictEqual(ctx.tableroAPI(falso).codigo, 'SIN_SESION');
// operario no puede facturar
assert.strictEqual(ctx.facturarAPI(op.token, 'ORD-551159').codigo, 'NO_AUTORIZADO');
// laboratorio no ve finanzas
const tabLab = ok(ctx.tableroAPI(lab.token), 'tablero lab');
assert.strictEqual(tabLab.pedidos[0].Total, null);
const tabAdm = ok(ctx.tableroAPI(admin.token), 'tablero admin');
console.log('Pedido legado:', tabAdm.pedidos[0].ID, tabAdm.pedidos[0].Estado, tabAdm.pedidos[0].Total);

// 3) Validación e inyección
const inj = ctx.crearPedidoAPI({ producto: 'Ladrillo estructural', cantidad: 40, cliente: '=IMPORTXML("x")', email: 'a@b.co' });
const cli = libro.getSheetByName('Pedidos');
console.log('Cliente guardado:', inj.ok, cli.data[cli.data.length - 1][cli.data[0].indexOf('Cliente')]);
assert.strictEqual(ctx.crearPedidoAPI({ producto: 'Ladrillo decorativo', cantidad: 10, cliente: 'X S.A.S', email: 'a@b.co' }).codigo, 'VALIDACION', 'decorativo sin color');
assert.strictEqual(ctx.crearPedidoAPI({ producto: 'Ladrillo estructural', cantidad: -3, cliente: 'X', email: 'a@b.co' }).codigo, 'VALIDACION');
assert.strictEqual(ctx.crearPedidoAPI({ producto: 'Ladrillo', cantidad: 3, cliente: 'XX', email: 'a@b.co' }).codigo, 'VALIDACION');

// 4) Ruta A: hay producto terminado (estructural 40 und, PT = 500)
const cot = ok(ctx.cotizarAPI({ producto: 'Ladrillo estructural', cantidad: 40 }), 'cotizar');
console.log('Cotización 40 estructural:', cot.total, cot.entrega.tipo, cot.entrega.dias, 'días');
assert(!JSON.stringify(cot).match(/MP-|ptDisponible|faltantes|requerimiento/), 'la cotización pública no debe mostrar materias primas ni stock');
const a = ok(ctx.crearPedidoAPI({ producto: 'Ladrillo estructural', cantidad: 40, cliente: 'Constructora Valle', email: 'compras@valle.co', ciudad: 'Cali' }), 'crear A');
assert.strictEqual(ctx.confirmarPedidoAPI(a.pedido.ID, 'otro@x.co').codigo, 'NO_AUTORIZADO');
assert(!JSON.stringify(a).match(/Costo_Produccion|MP-/), 'crear pedido no debe devolver costos ni materias primas');
const ca = ok(ctx.confirmarPedidoAPI(a.pedido.ID, 'COMPRAS@valle.co'), 'confirmar A');
console.log('Ruta A:', ca.entrega.tipo, ca.pedido.Estado);
assert.strictEqual(ca.pedido.Estado, 'Listo para despacho');
assert(!JSON.stringify(ca).match(/Costo|MP-|decisiones|Disponible/), 'confirmar no debe exponer decisiones internas');
assert.strictEqual(stock(ctx, 'PT-EST').Reservado, 40);

// 5) Ruta B: producción (adoquín 100 rojo; PT adoquín = 0, MP alcanza)
const b = ok(ctx.crearPedidoAPI({ producto: 'Adoquín ecológico', color: 'Rojo', cantidad: 100, cliente: 'Alcaldía', email: 'obras@municipio.example' }), 'crear B');
const cb = ok(ctx.confirmarPedidoAPI(b.pedido.ID, 'obras@municipio.example'), 'confirmar B');
console.log('Ruta B:', cb.entrega.tipo, cb.pedido.Estado, cb.pedido.Entrega_Estimada);
assert.strictEqual(ctx.__api.Pedidos.uno(b.pedido.ID).Estado, 'En planeación');
assert.strictEqual(cb.pedido.Estado, 'Confirmado · en programación');
const petAntes = stock(ctx, 'MP-PET');
console.log('PET tras reservar B:', petAntes);
const ot = ok(ctx.emitirOTAPI(sup.token, b.pedido.ID), 'emitir OT');
console.log('OT:', ot.ID, ot.PET_kg, ot.Escombro_kg, ot.Cemento_kg, ot.Pigmento_kg);
assert.strictEqual(ctx.emitirOTAPI(lab.token, b.pedido.ID).codigo, 'NO_AUTORIZADO');
const planta = ok(ctx.plantaAPI(op.token), 'planta');
assert(planta.ordenes.some(o => o.ID === ot.ID));
ok(ctx.iniciarOTAPI(op.token, ot.ID), 'iniciar');
assert.strictEqual(ctx.iniciarOTAPI(op.token, ot.ID).codigo, 'CONFLICTO');
const L = {
  dosificacion: { pet: ot.PET_kg, escombro: ot.Escombro_kg, cemento: ot.Cemento_kg, pigmento: ot.Pigmento_kg },
  fundicion: { temperatura: 271.4, rpm: 42, minutos: 30 },
  mezclado: { temperatura: 262, minutos: 12 },
  moldeado: { presion: 115, pesoPieza: 2350, temperaturaMolde: 150 },
  curado: { temperatura: 180.5, minutos: 120, enfriamiento: 'aire' },
  desmolde: { largo: 200.4, ancho: 99.8, alto: 60.2 },
  almacen: { piezas: 100 }
};
// fundido incorrecto primero → ajustar temperatura
const r1 = ok(ctx.registrarEtapaAPI(op.token, ot.ID, 'dosificacion', L.dosificacion), 'dosif');
assert(r1.conforme);
const rf = ok(ctx.registrarEtapaAPI(op.token, ot.ID, 'fundicion', { temperatura: 252, rpm: 40, minutos: 30 }), 'fund baja');
console.log('Fundición a 252 °C →', rf.conforme, rf.accion);
assert(!rf.conforme);
let lote = null;
for (const e of ['fundicion', 'mezclado', 'moldeado', 'curado', 'desmolde', 'almacen']) {
  const r = ok(ctx.registrarEtapaAPI(op.token, ot.ID, e, L[e]), e);
  assert(r.conforme, e + ' no conforme ' + JSON.stringify(r));
  if (r.lote) lote = r.lote;
}
console.log('Lote:', lote, 'PET después de dosificar:', stock(ctx, 'MP-PET'));
// ensayo que no cumple → retrituración (y la entrega vencida se recalcula)
const vencida = new Date(2020, 0, 1);
ctx.__api.Pedidos.cambiar(b.pedido.ID, { Entrega_Estimada: vencida });
const e1 = ok(ctx.registrarEnsayoAPI(lab.token, lote, { compresion: 6.1, absorcion: 16, dimensionesOk: true }), 'ensayo malo');
console.log('Ensayo malo → cumple:', e1.cumple, 'estado pedido:', ctx.__api.Pedidos.uno(b.pedido.ID).Estado, 'PET:', stock(ctx, 'MP-PET'));
assert(!e1.cumple);
assert(Date.parse(ctx.__api.Pedidos.uno(b.pedido.ID).Entrega_Estimada) > Date.now(), 'lote rechazado: la entrega debe recalcularse');
const ot2 = ok(ctx.emitirOTAPI(sup.token, b.pedido.ID), 'emitir OT2');
ok(ctx.iniciarOTAPI(op.token, ot2.ID), 'iniciar 2');
let lote2;
for (const e of ['dosificacion', 'fundicion', 'mezclado', 'moldeado', 'curado', 'desmolde', 'almacen']) {
  const r = ok(ctx.registrarEtapaAPI(op.token, ot2.ID, e, L[e]), e);
  if (r.lote) lote2 = r.lote;
}
const e2 = ok(ctx.registrarEnsayoAPI(lab.token, lote2, { compresion: 11.2, absorcion: 9.4, dimensionesOk: true }), 'ensayo bueno');
console.log('Ensayo bueno → cumple:', e2.cumple, '· PT-ADO:', stock(ctx, 'PT-ADO'));
assert(e2.cumple);
ok(ctx.facturarAPI(admin.token, b.pedido.ID), 'facturar B');
ok(ctx.despacharAPI(sup.token, b.pedido.ID), 'despachar B');
console.log('PT-ADO después de despachar:', stock(ctx, 'PT-ADO'));

// 6) Falla de equipo durante la producción
const f = ok(ctx.crearPedidoAPI({ producto: 'Ladrillo decorativo', color: 'Negro', cantidad: 30, cliente: 'Ferretería', email: 'f@f.co' }), 'crear F');
ok(ctx.confirmarPedidoAPI(f.pedido.ID, 'f@f.co'), 'confirmar F');
const otf = ok(ctx.emitirOTAPI(sup.token, f.pedido.ID), 'emitir F');
ok(ctx.iniciarOTAPI(op.token, otf.ID), 'iniciar F');
ok(ctx.registrarEtapaAPI(op.token, otf.ID, 'dosificacion', { pet: otf.PET_kg, escombro: otf.Escombro_kg, cemento: otf.Cemento_kg, pigmento: otf.Pigmento_kg }), 'dosif F');
const petF = stock(ctx, 'MP-PET');
ctx.__api.Pedidos.cambiar(f.pedido.ID, { Entrega_Estimada: vencida });
ok(ctx.reportarFallaAPI(op.token, otf.ID, 'fundicion', 'Falla térmica: 248 °C'), 'falla');
console.log('Tras falla: pedido', ctx.__api.Pedidos.uno(f.pedido.ID).Estado, '· PET', petF.Stock, '→', stock(ctx, 'MP-PET').Stock);
assert.strictEqual(ctx.__api.Pedidos.uno(f.pedido.ID).Estado, 'En planeación');
assert(Date.parse(ctx.__api.Pedidos.uno(f.pedido.ID).Entrega_Estimada) > Date.now(), 'falla: la entrega debe recalcularse');

// 7) Ruta C: falta materia prima → compra
const c = ok(ctx.crearPedidoAPI({ producto: 'Ladrillo estructural', cantidad: 5000, cliente: 'Andes Vivienda', email: 'x@andes.co' }), 'crear C');
ok(ctx.confirmarPedidoAPI(c.pedido.ID, 'x@andes.co'), 'confirmar C');
const cc = { compras: ctx.__api.Compras.todas().filter(o => o.Pedido === c.pedido.ID) };
console.log('Ruta C:', ctx.__api.Pedidos.uno(c.pedido.ID).Estado, cc.compras.map(o => o.ID + ' ' + o.Material + ' ' + o.Cantidad).join(', '));
assert.strictEqual(ctx.__api.Pedidos.uno(c.pedido.ID).Estado, 'Esperando materia prima');
// segundo pedido grande: no debe duplicar lo que ya viene en camino de más
const d2 = ok(ctx.crearPedidoAPI({ producto: 'Ladrillo estructural', cantidad: 200, cliente: 'Otra', email: 'o@o.co' }), 'crear D');
const cd = ok(ctx.confirmarPedidoAPI(d2.pedido.ID, 'o@o.co'), 'confirmar D');
console.log('Pedido D:', cd.entrega.tipo, cd.pedido.Estado);
// recepción no apta → reemplazo
const oc1 = cc.compras[0];
const rNo = ok(ctx.recibirCompraAPI(sup.token, oc1.ID, { tipoCorrecto: true, humedad: 0.3, impurezas: 9, observaciones: 'Trae PVC' }), 'recibir no apta');
console.log('Recepción no apta:', rNo.apta, 'reemplazo', rNo.reemplazo && rNo.reemplazo.ID);
const abiertas = ctx.__api.Compras.todas().filter(o => o.Estado === 'Solicitada');
for (const o of abiertas) {
  const r = ok(ctx.recibirCompraAPI(sup.token, o.ID, { tipoCorrecto: true, humedad: 0.3, impurezas: 1 }), 'recibir ' + o.ID);
  console.log('  recibida', o.ID, o.Material, o.Cantidad, '→ liberados', r.pedidosLiberados.join(','));
}
console.log('Estado C:', ctx.__api.Pedidos.uno(c.pedido.ID).Estado, '· D:', ctx.__api.Pedidos.uno(d2.pedido.ID).Estado);

// 8) Rastreo
const t1 = ok(ctx.rastrearPedidoAPI(b.pedido.ID), 'rastreo sin correo');
assert.strictEqual(t1.pedido.Cliente, '');
const t2 = ok(ctx.rastrearPedidoAPI(b.pedido.ID, 'obras@municipio.example'), 'rastreo con correo');
console.log('Rastreo B:', t2.pedido.Estado, t2.pedido.Cliente, t2.historial.length, 'hitos', JSON.stringify(t2.calidad));
t2.historial.forEach(e => console.log('   ', e.titulo, '|', e.detalle));
assert(!JSON.stringify(t2).match(/MP-|OT-|°C|bar|kg|Variables|Operario/), 'el rastreo no debe mostrar datos internos de planta');
const t3 = ctx.rastrearPedidoAPI('PED-9999');
assert.strictEqual(t3.codigo, 'NO_ENCONTRADO');

// 8b) API por POST (páginas publicadas en Firebase)
const post = (fn, args) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ fn, args }) } }).getContent());
assert.strictEqual(post('catalogoAPI', []).ok, true, 'doPost catálogo');
assert.strictEqual(post('rastrearPedidoAPI', [b.pedido.ID]).data.pedido.ID, b.pedido.ID, 'doPost rastreo');
assert.strictEqual(post('cargarDatosDemo', []).codigo, 'NO_ENCONTRADO', 'doPost no debe exponer funciones de mantenimiento');
assert.strictEqual(post('bitacora_', ['x', 'y']).codigo, 'NO_ENCONTRADO', 'doPost no debe exponer funciones internas');
assert.strictEqual(post('constructor', []).codigo, 'NO_ENCONTRADO', 'doPost no debe aceptar propiedades heredadas');
assert.strictEqual(JSON.parse(ctx.doPost({ postData: { contents: '{mal json' } }).getContent()).codigo, 'VALIDACION');
assert.strictEqual(post('tableroAPI', ['token-falso']).codigo, 'SIN_SESION', 'doPost respeta la sesión');
console.log('doPost OK');

// 9) Consistencia de inventario (nada negativo)
ctx.__api.Inventario.todos().forEach(m => {
  assert(m.Stock >= 0 && m.Reservado >= 0, 'negativo ' + m.Codigo);
  console.log('   ', m.Codigo.padEnd(11), 'stock', String(m.Stock).padStart(9), 'reservado', String(m.Reservado).padStart(9), 'disp', m.Disponible);
});

// 10) Datos demo sobre libro nuevo y sobre el migrado
const ctx2 = crearEntorno(null); // sin hoja: instalarPETRA() la crea
ctx2.instalarPETRA();
ctx2.cargarDatosDemo();
const pedidos2 = ctx2.__api.Pedidos.todos();
console.log('Demo (libro nuevo):', pedidos2.length, 'pedidos');
pedidos2.forEach(p => console.log('   ', p.ID, p.Fecha.slice(0, 10), p.Producto.padEnd(21), String(p.Cantidad).padStart(5), p.Estado, '·', p.Ruta));
console.log('   OT:', ctx2.__api.Produccion.todas().map(o => o.ID + ':' + o.Estado).join(' '));
console.log('   Lotes:', ctx2.__api.Calidad.lotes().map(l => l.Lote + ':' + l.Estado).join(' '));
console.log('   Compras:', ctx2.__api.Compras.todas().map(o => o.ID + ':' + o.Material + ':' + o.Estado).join(' | '));
ctx2.__api.Inventario.todos().forEach(m => assert(m.Stock >= 0 && m.Reservado >= 0 && m.Disponible >= 0, 'demo negativo ' + m.Codigo + ' ' + JSON.stringify(m)));
const antes = ctx.__api.Pedidos.todos().length;
assert.strictEqual(ctx.cargarDatosDemo(), false, 'no debe duplicar ejemplos si ya hay pedidos');
assert.strictEqual(ctx.__api.Pedidos.todos().length, antes);
assert.strictEqual(ctx2.cargarDatosDemo(), false, 'segunda carga debe ser no-op');
// Funciones globales expuestas a google.script.run (sin "_" al final): solo API, doGet y utilidades inofensivas.
const expuestas = Object.keys(ctx).filter(k => typeof ctx[k] === 'function' && !k.endsWith('_') && !k.startsWith('__') && !(k in globalThis));
console.log('Expuestas a google.script.run:', expuestas.join(', '));
console.log('\nTODO OK');
