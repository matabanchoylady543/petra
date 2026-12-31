/**
 * PETRA · Autenticación y autorización.
 *
 * - Contraseñas: SHA-256 con sal por usuario e iteraciones, y encima un HMAC
 *   con una clave ("pimienta") que vive en PropertiesService. Quien robe una
 *   copia de la hoja no puede probar contraseñas sin esa clave.
 * - Alta y cambio de clave: se escribe en la columna Password de la hoja; en el
 *   siguiente ingreso se convierte en hash y la celda queda vacía.
 * - Sesión: token firmado con HMAC-SHA256 y con expiración. En cada llamada se
 *   vuelve a mirar al usuario: si se desactiva, cambia de rol o cambia de
 *   clave, las sesiones abiertas dejan de servir.
 * - Intentos: 5 fallos seguidos bloquean el usuario 10 minutos.
 */
const Auth = (function () {
  const ITERACIONES = 150;
  const CLAVE_MIN = 10;
  // Claves de ejemplo de versiones anteriores: no se aceptan aunque sigan en la hoja.
  const CLAVE_DE_EJEMPLO = /^(admin|supervisor|calidad|planta|gerencia|laboratorio|operario|petra)[\W_]*\d*$/i;

  function hex_(bytes) {
    return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  }

  function hash(password, salt) {
    const sal = Utilities.newBlob(salt).getBytes();
    let d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + password, Utilities.Charset.UTF_8);
    for (let i = 1; i < ITERACIONES; i++) {
      d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, d.concat(sal));
    }
    return hex_(d);
  }

  function nuevaSal() {
    return Utilities.getUuid().replace(/-/g, '');
  }

  /** Clave aleatoria guardada en PropertiesService; se crea la primera vez. */
  function secreto_(nombre) {
    const p = PropertiesService.getScriptProperties();
    let s = p.getProperty(nombre);
    if (!s) {
      s = Utilities.getUuid() + Utilities.getUuid();
      p.setProperty(nombre, s);
    }
    return s;
  }

  /** Lo que se guarda en la columna Hash. */
  function proteger(password, sal) {
    return 'v2:' + hex_(Utilities.computeHmacSha256Signature(hash(password, sal), secreto_('PETRA_PIMIENTA')));
  }

  /** Clave temporal con 64 bits al azar, para los usuarios nuevos. */
  function claveTemporal() {
    const h = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid(), Utilities.Charset.UTF_8));
    return 'petra-' + h.slice(0, 16).match(/.{4}/g).join('-');
  }

  /** Huella de la clave vigente: viaja en el token y lo invalida si la clave cambia. */
  function sello_(u) {
    return hex_(Utilities.computeHmacSha256Signature('sello:' + u.ID + ':' + u.Hash, secreto_('PETRA_TOKEN_SECRET'))).slice(0, 16);
  }

  function activo_(u) {
    return !!u && String(u.Activo).trim().toUpperCase() === 'SI';
  }

  function firma_(payload) {
    return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, secreto_('PETRA_TOKEN_SECRET')));
  }

  /** Comparación en tiempo constante. */
  function iguales(a, b) {
    a = String(a); b = String(b);
    if (a.length !== b.length) return false;
    let r = 0;
    for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return r === 0;
  }

  function emitir(u) {
    const datos = { u: u.ID, s: sello_(u), exp: Date.now() + PETRA.TOKEN_HORAS * 3600 * 1000 };
    const payload = Utilities.base64EncodeWebSafe(Utilities.newBlob(JSON.stringify(datos)).getBytes());
    return payload + '.' + firma_(payload);
  }

  function verificar(token) {
    if (typeof token !== 'string' || token.length > 2048 || token.indexOf('.') < 1) {
      throw new Error('SIN_SESION: inicia sesión para continuar.');
    }
    const partes = token.split('.');
    if (!iguales(partes[1], firma_(partes[0]))) throw new Error('SIN_SESION: la sesión no es válida.');
    const datos = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(partes[0])).getDataAsString());
    if (!datos.exp || Date.now() > datos.exp) throw new Error('SESION_EXPIRADA: la sesión expiró; vuelve a ingresar.');
    // El rol sale de la hoja, no del token: un cambio de permisos rige de inmediato.
    const u = Db.buscar('Usuarios', 'ID', datos.u);
    if (!activo_(u) || !iguales(datos.s, sello_(u)) || String(u.Password || '') !== '') {
      throw new Error('SIN_SESION: la sesión ya no es válida; vuelve a ingresar.');
    }
    return { id: u.ID, nombre: u.Nombre || u.Usuario, rol: u.Rol };
  }

  function login(usuario, password) {
    usuario = String(usuario || '').trim().slice(0, 40);
    password = String(password || '').slice(0, 128);
    if (!usuario || !password) throw new Error('VALIDACION: escribe usuario y contraseña.');

    const cache = CacheService.getScriptCache();
    const clave = 'login:' + usuario.toLowerCase();
    const fallos = Number(cache.get(clave) || 0);
    if (fallos >= 5) throw new Error('BLOQUEADO: demasiados intentos fallidos. Espera 10 minutos.');

    const u = Db.leer('Usuarios').find(function (x) {
      return String(x.Usuario).trim().toLowerCase() === usuario.toLowerCase();
    });

    let ok = false, guardar = false;
    if (activo_(u)) {
      const enHoja = u.Password === undefined || u.Password === null ? '' : String(u.Password);
      if (enHoja !== '') {
        // Usuario nuevo o cambio de clave: la celda manda y se vacía al ingresar.
        ok = guardar = iguales(password, enHoja);
      } else if (u.Hash && u.Salt) {
        const v2 = /^v2:/.test(String(u.Hash));
        ok = iguales(v2 ? proteger(password, String(u.Salt)) : hash(password, String(u.Salt)), String(u.Hash));
        guardar = ok && !v2;
      }
    } else {
      proteger(password, 'tiempo-constante');
    }

    if (!ok) {
      cache.put(clave, String(fallos + 1), 600);
      throw new Error('CREDENCIALES: usuario o contraseña incorrectos.');
    }
    cache.remove(clave);
    if (password.length < CLAVE_MIN || CLAVE_DE_EJEMPLO.test(password)) {
      throw new Error('CLAVE_DEBIL: esta clave ya no se acepta. Pide a quien administra la hoja una de al menos ' + CLAVE_MIN + ' caracteres.');
    }
    const cambios = { Ultimo_Acceso: new Date() };
    if (guardar) {
      cambios.Salt = nuevaSal();
      cambios.Hash = proteger(password, cambios.Salt);
      cambios.Password = '';
    }
    return {
      token: emitir(Db.actualizar('Usuarios', 'ID', u.ID, cambios)),
      usuario: { id: u.ID, nombre: u.Nombre || u.Usuario, usuario: u.Usuario, rol: u.Rol }
    };
  }

  return { proteger: proteger, nuevaSal: nuevaSal, claveTemporal: claveTemporal, login: login, verificar: verificar, iguales: iguales };
})();

/**
 * Verifica el token y el rol. Gerencia puede todo; los demás roles solo lo que
 * aparece en `roles` (lista vacía = solo Gerencia). Se llama al inicio de cada
 * API protegida (OWASP A01: control de acceso en el servidor, no en la vista).
 */
function requireRole(token, roles) {
  const s = Auth.verificar(token);
  if (s.rol !== ROLES.GERENCIA && (roles || []).indexOf(s.rol) === -1) {
    throw new Error('NO_AUTORIZADO: el rol ' + s.rol + ' no puede realizar esta acción.');
  }
  return s;
}
