// Pruebas de seguridad del backend: intenta lo que haría un atacante.
// Uso: node herramientas/test-seguridad.js
const assert = require('assert');
const crypto = require('crypto');
const { crearEntorno } = require('./gas-mock');

const silencio = console.log;
let n = 0;
const paso = (texto) => silencio('  ok ' + (++n) + ' · ' + texto);
const b64 = s => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');

const ctx = crearEntorno(null);
const post = (fn, ...args) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ fn, args }) } }).getContent());

// Antes de instalar, un visitante no puede crear nada.
assert.strictEqual(post('catalogoAPI').ok && !!ctx.__props.get('PETRA_HOJA_ID'), false);
assert.strictEqual(post('instalarPETRA').codigo, 'NO_ENCONTRADO');
paso('sin instalar, la API pública no crea hojas ni usuarios');

console.log = () => {};
ctx.instalarPETRA();
console.log = silencio;
const hoja = () => ctx.__libro().getSheetByName('Usuarios').data;
const col = k => hoja()[0].indexOf(k);
const fila = u => hoja().find(r => r[col('Usuario')] === u);
const claves = {};
hoja().slice(1).forEach(r => { claves[r[col('Usuario')]] = r[col('Password')]; });

const otra = crearEntorno(null);
console.log = () => {}; otra.instalarPETRA(); console.log = silencio;
const claveOtra = otra.__libro().getSheetByName('Usuarios').data[1][col('Password')];
assert.strictEqual(new Set(Object.values(claves)).size, 4);
assert(Object.values(claves).every(c => /^petra(-[0-9a-f]{4}){4}$/.test(c)));
assert.notStrictEqual(claveOtra, claves.admin);
paso('cada instalación crea claves distintas y al azar');

for (const u of Object.keys(claves)) for (const c of [u, u + '1', u + '2026', 'petra', '']) {
  assert.strictEqual(post('loginAPI', u, c).ok, false);
}
for (const u of Object.keys(claves)) ctx.CacheService.getScriptCache().remove('login:' + u);
paso('no hay claves por defecto');

const ses = {};
for (const u of Object.keys(claves)) {
  const r = post('loginAPI', u, claves[u]);
  assert(r.ok, u + ' ' + JSON.stringify(r));
  ses[u] = r.data.token;
  assert.strictEqual(fila(u)[col('Password')], '');
  assert(/^v2:[0-9a-f]{64}$/.test(fila(u)[col('Hash')]));
}
assert(post('loginAPI', 'admin', claves.admin).ok);
paso('la clave temporal se borra de la hoja en el primer ingreso y queda como hash');

// Hash antiguo (SHA-256 sin pimienta) con una clave de ejemplo: coincide, pero no se acepta.
const hashViejo = (pw, sal) => {
  let d = crypto.createHash('sha256').update(sal + ':' + pw).digest();
  for (let i = 1; i < 150; i++) d = crypto.createHash('sha256').update(Buffer.concat([d, Buffer.from(sal)])).digest();
  return d.toString('hex');
};
const poner = (u, cambios) => ctx.__api.Db.actualizar('Usuarios', 'Usuario', u, cambios);
poner('planta', { Salt: 'sal', Hash: hashViejo('supervisor2026', 'sal') });
assert.strictEqual(post('loginAPI', 'planta', 'supervisor2026').codigo, 'CLAVE_DEBIL');
poner('planta', { Hash: hashViejo('Horno-de-PET-270', 'sal') });
assert(post('loginAPI', 'planta', 'Horno-de-PET-270').ok);
assert(/^v2:/.test(fila('planta')[col('Hash')]));
ses.planta = post('loginAPI', 'planta', 'Horno-de-PET-270').data.token;
paso('los hashes antiguos se actualizan y las claves débiles se rechazan');

// Sesiones
assert.strictEqual(post('tableroAPI', ses.admin.slice(0, -3) + 'abc').codigo, 'SIN_SESION');
const [carga, firma] = ses.planta.split('.');
const datos = JSON.parse(Buffer.from(carga, 'base64').toString());
assert.strictEqual(post('tableroAPI', b64(JSON.stringify({ ...datos, u: 'U-001' })) + '.' + firma).codigo, 'SIN_SESION');
for (const t of [undefined, null, '', '.', 'a.b', 'demo.admin', {}, [], 'x'.repeat(5000)]) {
  assert.strictEqual(post('tableroAPI', t).codigo, 'SIN_SESION');
}
paso('no se puede falsificar ni alterar un token de sesión');

const ahora = Date.now;
Date.now = () => ahora() + 9 * 3600 * 1000;
assert.strictEqual(post('tableroAPI', ses.admin).codigo, 'SESION_EXPIRADA');
Date.now = ahora;
paso('la sesión vence');

poner('calidad', { Activo: 'NO' });
assert.strictEqual(post('tableroAPI', ses.calidad).codigo, 'SIN_SESION');
poner('calidad', { Activo: 'SI', Rol: 'Operario' });
assert.strictEqual(post('registrarEnsayoAPI', ses.calidad, 'L-1', {}).codigo, 'NO_AUTORIZADO');
poner('calidad', { Rol: 'Laboratorio' });
poner('supervisor', { Password: 'Nueva-clave-segura-7' });
assert.strictEqual(post('tableroAPI', ses.supervisor).codigo, 'SIN_SESION');
const viejo = ses.supervisor;
ses.supervisor = post('loginAPI', 'supervisor', 'Nueva-clave-segura-7').data.token;
assert.strictEqual(post('tableroAPI', viejo).codigo, 'SIN_SESION');
assert(post('tableroAPI', ses.supervisor).ok);
paso('desactivar, cambiar de rol o cambiar la clave corta las sesiones abiertas');

// Roles
const pedido = post('crearPedidoAPI', { producto: 'Ladrillo estructural', cantidad: 40, cliente: 'Cliente Uno', nit: '900000009-9', email: 'uno@cliente.example', telefono: '6020000000' }).data.pedido;
const SOLO = {
  confirmarPagoAPI: [pedido.ID], facturarAPI: [pedido.ID], cancelarPedidoAPI: [pedido.ID, 'x']
};
for (const u of ['supervisor', 'calidad', 'planta']) for (const f of Object.keys(SOLO)) {
  assert.strictEqual(post(f, ses[u], ...SOLO[f]).codigo, 'NO_AUTORIZADO', u + ' ' + f);
}
for (const u of ['calidad', 'planta']) for (const f of ['emitirOTAPI', 'despacharAPI', 'crearCompraAPI', 'recibirCompraAPI']) {
  assert.strictEqual(post(f, ses[u], pedido.ID).codigo, 'NO_AUTORIZADO', u + ' ' + f);
}
for (const f of ['plantaAPI', 'iniciarOTAPI', 'registrarEtapaAPI', 'reportarFallaAPI']) {
  assert.strictEqual(post(f, ses.calidad, 'OT-0001').codigo, 'NO_AUTORIZADO', f);
}
paso('cada rol solo hace lo suyo');

assert(post('confirmarPagoAPI', ses.admin, pedido.ID).ok);
assert(post('facturarAPI', ses.admin, pedido.ID).ok);
const tab = u => JSON.stringify(post('tableroAPI', ses[u]).data);
assert(/uno@cliente\.example/.test(tab('supervisor')) && /900000009-9/.test(tab('admin')));
for (const u of ['supervisor', 'calidad', 'planta']) {
  const d = post('tableroAPI', ses[u]).data;
  assert(d.pedidos.every(p => p.Total === null && p.Costo_Produccion === null));
  assert(d.inventario.every(m => m.Costo_Unitario === null) && d.compras.every(c => c.Total === null));
  assert(!/total \$/i.test(tab(u)), u + ' ve totales en la bitácora');
}
for (const u of ['calidad', 'planta']) assert(!/uno@cliente\.example|900000009-9|6020000000/.test(tab(u)), u + ' ve datos del cliente');
assert.strictEqual(post('despacharAPI', ses.supervisor, pedido.ID).data.Total, null);
paso('precios, costos y datos de contacto solo llegan a quien los necesita');

// Portal público
const p2 = post('crearPedidoAPI', { producto: 'Ladrillo estructural', cantidad: 5, cliente: '=IMPORTXML("http://x")', email: 'dos@cliente.example' }).data.pedido;
const crudo = ctx.__libro().getSheetByName('Pedidos');
assert(crudo.data.some(r => r.includes('=IMPORTXML("http://x")')), 'una fórmula escrita por un cliente debe quedar como texto');
const sin = JSON.stringify(post('rastrearPedidoAPI', p2.ID));
assert(!/dos@cliente|IMPORTXML/.test(sin));
let codigos = [];
for (let i = 0; i < 12; i++) codigos.push(post('confirmarPedidoAPI', p2.ID, 'intento' + i + '@x.example').codigo);
assert.strictEqual(codigos[0], 'NO_AUTORIZADO');
assert.strictEqual(codigos[11], 'OCUPADO');
paso('no se puede adivinar el correo de un pedido probando muchos');

codigos = [];
for (let i = 0; i < 6; i++) codigos.push(post('loginAPI', 'admin', 'mala' + i).codigo);
assert.strictEqual(codigos[5], 'BLOQUEADO');
assert.strictEqual(post('loginAPI', 'admin', claves.admin).codigo, 'BLOQUEADO');
paso('cinco intentos fallidos bloquean el ingreso');

// Superficie expuesta
for (const f of ['instalarPETRA', 'cargarDatosDemo', 'requireRole', 'propiedad_', 'doGet', 'constructor', '__proto__', 'toString']) {
  assert.strictEqual(post(f).codigo, 'NO_ENCONTRADO', f);
}
const expuestas = Object.keys(ctx).filter(k => typeof ctx[k] === 'function' && !k.endsWith('_') && !k.startsWith('__') && !(k in globalThis) && !/API$/.test(k)).sort();
assert.deepStrictEqual(expuestas, ['cargarDatosDemo', 'doGet', 'doPost', 'instalarPETRA', 'requireRole']);
paso('solo está expuesto lo que debe estarlo');

console.log('\nSEGURIDAD OK · ' + n + ' grupos de pruebas');
