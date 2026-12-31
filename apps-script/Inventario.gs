/**
 * PETRA · Servicio de recetas e inventario (CONTROLADOR de negocio).
 *
 * Inventario usa dos cantidades: Stock (físico) y Reservado (comprometido con
 * pedidos u órdenes). Disponible = Stock − Reservado. Las funciones que
 * escriben deben llamarse dentro de conBloqueo_().
 */
const Recetas = (function () {
  let cache_ = null;

  function valida_(r) {
    const suma = num_(r.PET_pct) + num_(r.Escombro_pct) + num_(r.Cemento_pct) + num_(r.Pigmento_pct);
    return r.Producto && num_(r.Masa_g) > 0 && num_(r.Precio_Unitario) > 0 && Math.abs(suma - 100) < 0.6;
  }

  function todas() {
    if (cache_) return cache_;
    let filas = [];
    try { filas = Db.leer('Recetas'); } catch (e) { filas = []; }
    cache_ = RECETAS_BASE.map(function (base) {
      const f = filas.find(function (x) { return String(x.Producto).trim() === base.Producto; });
      const r = f && valida_(f) ? f : base;
      return {
        Producto: base.Producto,
        Codigo: r.Codigo || base.Codigo,
        PET_pct: num_(r.PET_pct), Escombro_pct: num_(r.Escombro_pct), Cemento_pct: num_(r.Cemento_pct),
        Pigmento_pct: num_(r.Pigmento_pct), Escombro_tipo: String(r.Escombro_tipo || base.Escombro_tipo),
        Tamiz_mm: num_(r.Tamiz_mm), Masa_g: num_(r.Masa_g), Precio_Unitario: num_(r.Precio_Unitario),
        Uso: r.Uso || base.Uso, Norma: r.Norma || base.Norma,
        Resistencia_min_MPa: num_(r.Resistencia_min_MPa) || base.Resistencia_min_MPa,
        Absorcion_max_pct: num_(r.Absorcion_max_pct) || base.Absorcion_max_pct,
        Molde: r.Molde || base.Molde, Dimensiones: r.Dimensiones || base.Dimensiones,
        Piezas_dia: piezasDia_(num_(r.Masa_g), num_(r.PET_pct))
      };
    });
    return cache_;
  }

  function piezasDia_(masa, petPct) {
    const petPorPieza = masa * petPct / 100;
    return petPorPieza > 0 ? Math.floor(PETRA.PET_KG_DIA * 1000 / petPorPieza) : 0;
  }

  function de(producto) {
    const r = todas().find(function (x) { return x.Producto === producto; });
    if (!r) throw new Error('VALIDACION: el producto "' + producto + '" no existe en el catálogo.');
    return r;
  }

  /** kg de cada materia prima para producir `cantidad` piezas. */
  function requerimiento(producto, color, cantidad) {
    const r = de(producto);
    const masaKg = r.Masa_g * cantidad / 1000;
    const esc = /concreto/i.test(r.Escombro_tipo) ? 'MP-ESC-CON' : 'MP-ESC-CER';
    const lineas = [
      { codigo: 'MP-PET', rol: 'PET (pegante)', pct: r.PET_pct },
      { codigo: esc, rol: 'Escombro ' + r.Escombro_tipo.toLowerCase() + ' ≤ ' + r.Tamiz_mm + ' mm', pct: r.Escombro_pct },
      { codigo: 'MP-CEM', rol: 'Cemento (relleno)', pct: r.Cemento_pct }
    ];
    if (r.Pigmento_pct > 0) {
      const cod = PIGMENTOS[color];
      if (!cod) throw new Error('VALIDACION: elige el color del pigmento (Rojo o Negro).');
      lineas.push({ codigo: cod, rol: 'Pigmento óxido de hierro ' + color.toLowerCase(), pct: r.Pigmento_pct });
    }
    const porCodigo = {};
    lineas.forEach(function (l) {
      l.kg = redondear_(masaKg * l.pct / 100, 2);
      porCodigo[l.codigo] = l.kg;
    });
    return { lineas: lineas, porCodigo: porCodigo, masaKg: redondear_(masaKg, 2) };
  }

  function olvidar() { cache_ = null; }

  return { todas: todas, de: de, requerimiento: requerimiento, olvidar: olvidar };
})();

const Inventario = (function () {
  function fila_(f) {
    const stock = num_(f.Stock), res = num_(f.Reservado);
    return {
      Codigo: f.Codigo, Material: f.Material, Tipo: f.Tipo, Unidad: f.Unidad,
      Stock: redondear_(stock, 2), Reservado: redondear_(res, 2), Disponible: redondear_(stock - res, 2),
      Minimo: num_(f.Minimo), Costo_Unitario: num_(f.Costo_Unitario), Actualizado: f.Actualizado || ''
    };
  }

  function todos() {
    return Db.leer('Inventario').filter(function (f) { return f.Codigo; }).map(fila_);
  }

  function uno(codigo) {
    const f = Db.buscar('Inventario', 'Codigo', codigo);
    if (!f) throw new Error('CONFIG: el material ' + codigo + ' no está en la hoja Inventario.');
    return fila_(f);
  }

  function escribir_(codigo, stock, reservado) {
    Db.actualizar('Inventario', 'Codigo', codigo, {
      Stock: redondear_(Math.max(0, stock), 2),
      Reservado: redondear_(Math.max(0, reservado), 2),
      Actualizado: ahora_()
    });
  }

  /** Lista de materiales cuyo disponible no alcanza. */
  function faltantes(porCodigo) {
    return Object.keys(porCodigo).map(function (c) {
      const m = uno(c);
      return { codigo: c, material: m.Material, unidad: m.Unidad, requerido: porCodigo[c],
               disponible: m.Disponible, faltante: redondear_(porCodigo[c] - m.Disponible, 2) };
    }).filter(function (x) { return x.faltante > 0; });
  }

  function reservar(porCodigo) {
    const falta = faltantes(porCodigo);
    if (falta.length) throw new Error('CONFLICTO: no hay disponible suficiente de ' + falta.map(function (f) { return f.material; }).join(', ') + '.');
    Object.keys(porCodigo).forEach(function (c) {
      const m = uno(c);
      escribir_(c, m.Stock, m.Reservado + porCodigo[c]);
    });
  }

  function liberar(porCodigo) {
    Object.keys(porCodigo).forEach(function (c) {
      const m = uno(c);
      escribir_(c, m.Stock, m.Reservado - porCodigo[c]);
    });
  }

  /** Salida física de lo que estaba reservado (dosificación o despacho). */
  function consumir(porCodigo) {
    Object.keys(porCodigo).forEach(function (c) {
      const m = uno(c);
      escribir_(c, m.Stock - porCodigo[c], m.Reservado - porCodigo[c]);
    });
  }

  function ingresar(codigo, cantidad, reservarTambien) {
    const m = uno(codigo);
    escribir_(codigo, m.Stock + cantidad, m.Reservado + (reservarTambien ? cantidad : 0));
  }

  function costoMP(porCodigo) {
    return redondear_(Object.keys(porCodigo).reduce(function (s, c) {
      return s + porCodigo[c] * uno(c).Costo_Unitario;
    }, 0), 0);
  }

  return { todos: todos, uno: uno, faltantes: faltantes, reservar: reservar, liberar: liberar,
           consumir: consumir, ingresar: ingresar, costoMP: costoMP };
})();
