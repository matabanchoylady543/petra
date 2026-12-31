// Simulador mínimo de Google Apps Script (SpreadsheetApp, LockService, Utilities...)
// para probar los servicios de PETRA en Node sin tocar la hoja real.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function toSigned(buf) { return Array.from(buf).map(b => (b > 127 ? b - 256 : b)); }
function toBuf(arr) { return Buffer.from(arr.map(b => b & 0xff)); }

class Range {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr: nr || 1, nc: nc || 1 }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) {
        const v = (this.sheet.data[this.r - 1 + i] || [])[this.c - 1 + j];
        row.push(v === undefined ? '' : v);
      }
      out.push(row);
    }
    return out;
  }
  setValues(m) {
    if (m.length !== this.nr || m[0].length !== this.nc) throw new Error(`setValues dims ${m.length}x${m[0].length} vs ${this.nr}x${this.nc}`);
    m.forEach((row, i) => row.forEach((v, j) => this.sheet.set(this.r + i, this.c + j, v)));
    return this;
  }
  setValue(v) { this.sheet.set(this.r, this.c, v); this.sheet.calls++; return this; }
  getValue() { return this.getValues()[0][0]; }
}
// chainable no-ops
['setNumberFormat', 'setFontWeight', 'setFontColor', 'setBackground', 'setVerticalAlignment', 'setWrap',
 'setFontFamily', 'setDataValidation'].forEach(k => { Range.prototype[k] = function () { return this; }; });
Range.prototype.applyRowBanding = function () {
  this.sheet.bandings.push(1);
  const b = {}; ['setHeaderRowColor', 'setFirstRowColor', 'setSecondRowColor'].forEach(k => b[k] = () => b); return b;
};

class Sheet {
  constructor(name, data) { this.name = name; this.data = data || []; this.bandings = []; this.rules = []; this.calls = 0; }
  set(r, c, v) {
    while (this.data.length < r) this.data.push([]);
    const row = this.data[r - 1];
    while (row.length < c) row.push('');
    // Como Sheets: el apóstrofo inicial fuerza texto; sin él, un "=" sería una fórmula.
    if (typeof v === 'string' && v.startsWith("'")) v = v.slice(1);
    else if (typeof v === 'string' && v.startsWith('=')) v = '#FORMULA!';
    row[c - 1] = v;
  }
  getName() { return this.name; }
  getLastRow() { let n = 0; this.data.forEach((row, i) => { if (row.some(x => x !== '' && x !== null && x !== undefined)) n = i + 1; }); return n; }
  getLastColumn() { let n = 0; this.data.forEach(row => { row.forEach((x, j) => { if (x !== '' && x !== null && x !== undefined) n = Math.max(n, j + 1); }); }); return n; }
  getMaxRows() { return Math.max(1000, this.data.length); }
  getDataRange() { return new Range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr, nc); }
  appendRow(row) { const r = this.getLastRow() + 1; row.forEach((v, j) => this.set(r, j + 1, v)); this.calls++; return this; }
  setFrozenRows() {} setTabColor() {} setRowHeight() {} autoResizeColumns() {} setColumnWidth() {}
  getColumnWidth() { return 120; }
  getBandings() { return this.bandings; }
  getConditionalFormatRules() { return this.rules; }
  setConditionalFormatRules(r) { this.rules = r; }
  hideColumns() {}
}

class Spreadsheet {
  constructor(sheets) { this.sheets = sheets; }
  getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets; }
  getId() { return 'mock'; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/mock'; }
  setActiveSheet(s) { this.active = s; return s; }
  moveActiveSheet(i) { const s = this.active; this.sheets.splice(this.sheets.indexOf(s), 1); this.sheets.splice(i - 1, 0, s); }
}

function builder() { const b = {}; const self = new Proxy(b, { get: (t, k) => (k === 'build' ? () => ({}) : () => self) }); return self; }

function crearEntorno(libro) {
  const props = new Map();
  if (libro) props.set('PETRA_HOJA_ID', 'mock');
  const cache = new Map();
  const ctx = {
    console, JSON, Math, Date, Number, String, Object, Array, RegExp, Error, isFinite, isNaN, parseFloat, parseInt,
    SpreadsheetApp: {
      openById: () => libro,
      create: () => (libro = new Spreadsheet([])),
      flush: () => {},
      BandingTheme: { LIGHT_GREY: 'LIGHT_GREY' },
      newConditionalFormatRule: builder,
      newDataValidation: builder
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (props.has(k) ? props.get(k) : null), setProperty: (k, v) => props.set(k, String(v)), deleteProperty: k => props.delete(k)
    }) },
    CacheService: { getScriptCache: () => ({ get: k => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, value, charset) => toSigned(crypto.createHash('sha256').update(typeof value === 'string' ? Buffer.from(value, 'utf8') : toBuf(value)).digest()),
      computeHmacSha256Signature: (value, key) => toSigned(crypto.createHmac('sha256', key).update(value).digest()),
      base64EncodeWebSafe: v => (typeof v === 'string' ? Buffer.from(v, 'utf8') : toBuf(v)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64DecodeWebSafe: s => toSigned(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: v => ({ getBytes: () => (typeof v === 'string' ? toSigned(Buffer.from(v, 'utf8')) : v), getDataAsString: () => toBuf(v).toString('utf8') }),
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, tz, fmt) => {
        const p = n => String(n).padStart(2, '0');
        return fmt.replace('yyyy', d.getFullYear()).replace('yy', String(d.getFullYear()).slice(2)).replace('MM', p(d.getMonth() + 1)).replace('dd', p(d.getDate()));
      }
    },
    Logger: { log: (...a) => console.log('[Logger]', ...a) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ t, setMimeType() { return this; }, getContent() { return this.t; } }) },
    HtmlService: {}
  };
  ctx.__props = props;
  ctx.__libro = () => libro;
  vm.createContext(ctx);
  const dir = path.join(__dirname, '..', 'apps-script');
  const orden = ['Config.gs', 'Db.gs', 'Auth.gs', 'Inventario.gs', 'Pedidos.gs', 'Compras.gs', 'Produccion.gs', 'Calidad.gs', 'Api.gs', 'Setup.gs'];
  const todos = fs.readdirSync(dir).filter(f => f.endsWith('.gs'));
  todos.forEach(f => { if (!orden.includes(f)) orden.push(f); });
  const code = orden.map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n;\n');
  vm.runInContext(code + '\n;globalThis.__api = { Db, Pedidos, Compras, Produccion, Calidad, Inventario, Recetas, Auth, ESTADO, ETAPAS };', ctx, { filename: 'petra.gs' });
  return ctx;
}

module.exports = { Sheet, Spreadsheet, crearEntorno };
