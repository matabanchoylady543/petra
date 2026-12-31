// Revisa la sintaxis del JavaScript de las vistas. Uso: node herramientas/checkjs.js apps-script/*.html
const fs = require('fs');
for (const f of process.argv.slice(2)) {
  const h = fs.readFileSync(f, 'utf8');
  const bloques = [...h.matchAll(/<script(?![^>]*src)(?![^>]*application\/json)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  bloques.forEach((b, i) => { try { new Function(b); console.log(f.split(/[\/]/).pop(), 'bloque', i, 'OK', b.length); } catch (e) { console.log(f.split(/[\/]/).pop(), 'bloque', i, 'ERROR', e.message); process.exitCode = 1; } });
}
