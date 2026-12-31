/**
 * PETRA · Servicio de pedidos (nivel 4, ERP).
 *
 * Sigue el diagrama de flujo: el pedido nunca se bloquea por falta de
 * inventario. Al confirmarse pregunta en orden:
 *   ¿hay producto terminado? → despacho desde inventario
 *   ¿hay materia prima?      → planeación de producción
 *   si no                    → orden de compra y espera de materia prima
 */
const Pedidos = (function () {
  const DIAS_PROVEEDOR = 3;

  function normalizar(p) {
    if (!p) return p;
    p.Estado = ESTADOS_LEGADO[p.Estado] || p.Estado;
    p.Cantidad = num_(p.Cantidad);
    ['Precio_Unitario', 'Precio_Venta', 'IVA', 'Total', 'Costo_Produccion'].forEach(function (k) { p[k] = num_(p[k]); });
    if (!p.Total && p.Precio_Venta) {
      p.IVA = redondear_(p.Precio_Venta * PETRA.IVA, 0);
      p.Total = p.Precio_Venta + p.IVA;
    }
    if (!p.Precio_Unitario && p.Cantidad) p.Precio_Unitario = redondear_(p.Precio_Venta / p.Cantidad, 0);
    if (!p.Color) {
      // Pedidos de la versión anterior no guardaban color: se asume rojo.
      try { if (Recetas.de(p.Producto).Pigmento_pct > 0) p.Color = 'Rojo'; } catch (e) { /* producto fuera de catálogo */ }
    }
    return p;
  }

  function todos() { return Db.leer('Pedidos').map(normalizar); }

  function uno(id) {
    const p = normalizar(Db.buscar('Pedidos', 'ID', id));
    if (!p) throw new Error('NO_ENCONTRADO: no existe el pedido ' + id + '.');
    return p;
  }

  function exigirEstado_(p, estados) {
    if (estados.indexOf(p.Estado) === -1) {
      throw new Error('CONFLICTO: el pedido ' + p.ID + ' está en "' + p.Estado + '" y no admite esta acción.');
    }
  }

  function cambiar_(id, cambios) {
    cambios.Actualizado = ahora_();
    return normalizar(Db.actualizar('Pedidos', 'ID', id, cambios));
  }

  function sumarDias_(dias) {
    const d = ahora_();
    d.setDate(d.getDate() + Math.max(1, Math.ceil(dias)));
    d.setHours(17, 0, 0, 0);
    return d;
  }

  /** Días de fundición según la capacidad de PET de la línea. */
  function diasProduccion_(req) {
    return Math.max(1, Math.ceil((req.porCodigo['MP-PET'] || 0) / PETRA.PET_KG_DIA));
  }

  /** Entrega si la fabricación arranca hoy: fundición + ensayos + despacho. */
  function entregaDesdeHoy_(req) {
    return sumarDias_(diasProduccion_(req) + PETRA.DIAS_ENSAYO + PETRA.DIAS_DESPACHO);
  }

  /** Evalúa la ruta sin escribir nada. Sirve para cotizar y para confirmar. */
  function evaluar(producto, color, cantidad) {
    const receta = Recetas.de(producto);
    const req = Recetas.requerimiento(producto, color, cantidad);
    const pt = Inventario.uno(receta.Codigo);
    const hayPT = pt.Disponible >= cantidad;
    const falta = hayPT ? [] : Inventario.faltantes(req.porCodigo);
    const ruta = hayPT ? 'inventario' : (falta.length ? 'compra' : 'produccion');
    const dias = ruta === 'inventario' ? PETRA.DIAS_DESPACHO
      : diasProduccion_(req) + PETRA.DIAS_ENSAYO + PETRA.DIAS_DESPACHO + (ruta === 'compra' ? DIAS_PROVEEDOR : 0);
    return {
      ruta: ruta, ptDisponible: pt.Disponible, requerimiento: req, faltantes: falta,
      diasEstimados: dias, diasProduccion: ruta === 'inventario' ? 0 : diasProduccion_(req),
      entregaEstimada: sumarDias_(dias).toISOString()
    };
  }

  function cotizar(producto, color, cantidad) {
    const r = Recetas.de(producto);
    const subtotal = r.Precio_Unitario * cantidad;
    const iva = redondear_(subtotal * PETRA.IVA, 0);
    return {
      producto: producto, color: color, cantidad: cantidad, precioUnitario: r.Precio_Unitario,
      subtotal: subtotal, iva: iva, total: subtotal + iva, evaluacion: evaluar(producto, color, cantidad)
    };
  }

  function crear(d) {
    return conBloqueo_(function () {
      const r = Recetas.de(d.producto);
      const color = r.Pigmento_pct > 0 ? d.color : '';
      const req = Recetas.requerimiento(d.producto, color, d.cantidad);
      const cot = cotizar(d.producto, color, d.cantidad);
      const id = Db.siguienteId('Pedidos', 'ID', 'PED-', 4, 1001);
      const pedido = Db.insertar('Pedidos', {
        ID: id, Fecha: ahora_(), Cliente: d.cliente, NIT: d.nit, Email: d.email, Telefono: d.telefono,
        Ciudad: d.ciudad, Producto: d.producto, Color: color, Cantidad: d.cantidad,
        Precio_Unitario: r.Precio_Unitario, Precio_Venta: cot.subtotal, IVA: cot.iva, Total: cot.total,
        Costo_Produccion: Inventario.costoMP(req.porCodigo), Estado: ESTADO.POR_CONFIRMAR, Ruta: '',
        Entrega_Estimada: '', OT: '', Lote: '', Factura: '', Actualizado: ahora_()
      });
      bitacora_(id, 'Pedido recibido', {
        nivel: 'ERP', operario: 'Portal B2B', resultado: 'OK',
        variables: d.producto + (color ? ' ' + color.toLowerCase() : '') + ' × ' + d.cantidad + ' und'
      });
      return { pedido: normalizar(pedido), cotizacion: cot };
    });
  }

  /**
   * Confirmación del pedido (pago del anticipo, simulado). Aquí se toma la
   * decisión del diagrama y se reserva: nada se descuenta antes del pago.
   */
  function confirmar(id, actor) {
    return conBloqueo_(function () {
      const p = uno(id);
      exigirEstado_(p, [ESTADO.POR_CONFIRMAR]);
      const ev = evaluar(p.Producto, p.Color, p.Cantidad);
      const receta = Recetas.de(p.Producto);
      const quien = actor || 'Portal B2B';
      const decisiones = [];
      bitacora_(id, 'Pago del anticipo confirmado', { nivel: 'ERP', operario: quien, resultado: 'OK', variables: 'Total $' + p.Total });

      const reqPT = {}; reqPT[receta.Codigo] = p.Cantidad;
      const sinPT = 'Disponible ' + ev.ptDisponible + ' und · requerido ' + p.Cantidad + ' und';
      decisiones.push({ pregunta: '¿Hay suficiente producto terminado?', respuesta: ev.ruta === 'inventario' ? 'Sí' : 'No', detalle: sinPT });
      bitacora_(id, '¿Hay suficiente producto terminado?', { nivel: 'ERP', resultado: ev.ruta === 'inventario' ? 'Sí' : 'No', variables: sinPT });

      let estado, ruta, compras = [];
      if (ev.ruta === 'inventario') {
        Inventario.reservar(reqPT);
        estado = ESTADO.LISTO; ruta = 'Despacho desde inventario';
        bitacora_(id, 'Producto terminado reservado', { nivel: 'ERP', resultado: 'OK', variables: p.Cantidad + ' und de ' + receta.Codigo });
      } else {
        bitacora_(id, 'Validar cantidad de materia prima', { nivel: 'ERP', resultado: 'OK' });
        const detalleMP = ev.requerimiento.lineas.map(function (l) { return l.codigo + ' ' + l.kg + ' kg'; }).join(' · ');
        decisiones.push({ pregunta: '¿Hay suficiente materia prima?', respuesta: ev.ruta === 'produccion' ? 'Sí' : 'No', detalle: detalleMP });
        bitacora_(id, '¿Hay suficiente materia prima?', { nivel: 'MOM', resultado: ev.ruta === 'produccion' ? 'Sí' : 'No', variables: detalleMP });
        if (ev.ruta === 'produccion') {
          Inventario.reservar(ev.requerimiento.porCodigo);
          estado = ESTADO.EN_PLANEACION; ruta = 'Producción';
          bitacora_(id, 'Materia prima reservada · planeación de producción', { nivel: 'ERP', resultado: 'OK', variables: detalleMP });
        } else {
          compras = Compras.paraFaltantes(id, ev.faltantes);
          estado = ESTADO.ESPERANDO_MP; ruta = 'Compra de MP y producción';
          bitacora_(id, 'Compras de materia prima', {
            nivel: 'ERP', resultado: 'Solicitada',
            variables: compras.length
              ? compras.map(function (c) { return c.ID + ' ' + c.Material + ' ' + c.Cantidad + ' ' + c.Unidad; }).join(' · ')
              : 'Cubierto por órdenes de compra que ya vienen en camino'
          });
        }
      }
      const actualizado = cambiar_(id, { Estado: estado, Ruta: ruta, Entrega_Estimada: new Date(ev.entregaEstimada) });
      return { pedido: actualizado, ruta: ev.ruta, decisiones: decisiones, compras: compras, entregaEstimada: ev.entregaEstimada };
    });
  }

  /** Tras recibir materia prima: los pedidos en espera avanzan en orden de llegada. */
  function reevaluarEsperandoMP() {
    const liberados = [];
    todos().filter(function (p) { return p.Estado === ESTADO.ESPERANDO_MP; })
      .sort(function (a, b) { return String(a.Fecha).localeCompare(String(b.Fecha)); })
      .forEach(function (p) {
        const req = Recetas.requerimiento(p.Producto, p.Color, p.Cantidad);
        if (Inventario.faltantes(req.porCodigo).length) return;
        Inventario.reservar(req.porCodigo);
        cambiar_(p.ID, { Estado: ESTADO.EN_PLANEACION, Entrega_Estimada: entregaDesdeHoy_(req) });
        bitacora_(p.ID, '¿Hay suficiente materia prima?', { nivel: 'MOM', resultado: 'Sí', variables: 'Materia prima recibida y apta' });
        bitacora_(p.ID, 'Materia prima reservada · planeación de producción', { nivel: 'ERP', resultado: 'OK' });
        liberados.push(p.ID);
      });
    return liberados;
  }

  /** Una falla en planta o un lote rechazado devuelven el pedido a planeación: la entrega se recalcula. */
  function volverAPlaneacion(id, cambios) {
    const p = uno(id);
    const req = Recetas.requerimiento(p.Producto, p.Color, p.Cantidad);
    return cambiar_(id, Object.assign({ Estado: ESTADO.EN_PLANEACION, Entrega_Estimada: entregaDesdeHoy_(req) }, cambios));
  }

  function facturar(id, actor) {
    return conBloqueo_(function () {
      const p = uno(id);
      exigirEstado_(p, [ESTADO.LISTO]);
      const factura = Db.siguienteId('Pedidos', 'Factura', 'FE-', 5, 1);
      bitacora_(id, 'Facturación y orden de despacho', { nivel: 'ERP', operario: actor, resultado: 'OK', variables: factura + ' · total $' + p.Total });
      return cambiar_(id, { Estado: ESTADO.FACTURADO, Factura: factura });
    });
  }

  function despachar(id, actor) {
    return conBloqueo_(function () {
      const p = uno(id);
      exigirEstado_(p, [ESTADO.FACTURADO]);
      const receta = Recetas.de(p.Producto);
      const reqPT = {}; reqPT[receta.Codigo] = p.Cantidad;
      Inventario.consumir(reqPT);
      const pesoKg = redondear_(receta.Masa_g * p.Cantidad / 1000, 0);
      bitacora_(id, 'Cargue y despacho', { nivel: 'Planta', operario: actor, resultado: 'OK', variables: p.Cantidad + ' und · ≈' + pesoKg + ' kg en camión' });
      return cambiar_(id, { Estado: ESTADO.DESPACHADO });
    });
  }

  function cancelar(id, motivo, actor) {
    return conBloqueo_(function () {
      const p = uno(id);
      exigirEstado_(p, [ESTADO.POR_CONFIRMAR, ESTADO.ESPERANDO_MP, ESTADO.EN_PLANEACION, ESTADO.LISTO]);
      if (p.Estado === ESTADO.EN_PLANEACION) Inventario.liberar(Recetas.requerimiento(p.Producto, p.Color, p.Cantidad).porCodigo);
      if (p.Estado === ESTADO.LISTO) {
        const r = {}; r[Recetas.de(p.Producto).Codigo] = p.Cantidad;
        Inventario.liberar(r);
      }
      bitacora_(id, 'Pedido cancelado', { nivel: 'ERP', operario: actor, resultado: 'Cancelado', variables: motivo || '' });
      return cambiar_(id, { Estado: ESTADO.CANCELADO });
    });
  }

  /* ------------------------------------------------------ vista del cliente --
     Lo que sale hacia el portal B2B pasa por aquí: sin costos, sin niveles de
     inventario, sin códigos internos (OT, materias primas) ni variables de
     proceso. El cliente ve el estado de su pedido y del lote, nada más. */

  const ESTADO_CLIENTE = {
    'Por confirmar': 'Pendiente de confirmación',
    'Esperando materia prima': 'Confirmado · en programación',
    'En planeación': 'Confirmado · en programación',
    'En producción': 'En fabricación',
    'En ensayos NTC': 'En control de calidad',
    'Listo para despacho': 'Listo para despacho',
    'Facturado': 'Preparando despacho',
    'Despachado': 'Despachado',
    'Cancelado': 'Cancelado'
  };
  /** Hito del seguimiento: 0 recibido · 1 confirmado · 2 fabricación · 3 calidad · 4 listo · 5 despachado. */
  const PASO_CLIENTE = {
    'Por confirmar': 0, 'Esperando materia prima': 1, 'En planeación': 1, 'En producción': 2,
    'En ensayos NTC': 3, 'Listo para despacho': 4, 'Facturado': 4, 'Despachado': 5, 'Cancelado': 0
  };
  const HISTORIAL_CLIENTE = [
    [/^Pedido recibido$/, 'Pedido recibido', 'Recibimos tu pedido en el portal.'],
    [/^Pago del anticipo confirmado$/, 'Pedido confirmado', 'Confirmaste el anticipo; empezamos a preparar tu pedido.'],
    [/^Producto terminado reservado$/, 'Producto separado para ti', 'Tomamos producto terminado que ya pasó los ensayos de calidad.'],
    [/^Orden de trabajo y receta$/, 'Fabricación programada', 'Tu pedido quedó programado en la línea.'],
    [/^Cargar receta e iniciar equipos$/, 'Inició la fabricación', ''],
    [/^Registro de lote para pruebas$/, 'En control de calidad', 'El lote se ensaya con la NTC 4024 antes de liberarse.'],
    [/^Liberar lote/, 'Calidad aprobada', 'El lote cumplió los ensayos y quedó reservado para tu pedido.'],
    [/^Retrituración/, 'Se repite la fabricación', 'Hubo un ajuste en planta o en calidad; tu pedido se vuelve a fabricar.'],
    [/^Facturación y orden de despacho$/, 'Factura emitida', ''],
    [/^Cargue y despacho$/, 'Despachado', 'Tu pedido salió de planta.'],
    [/^Pedido cancelado$/, 'Pedido cancelado', '']
  ];

  function entregaPublica_(ev) {
    return { tipo: ev.ruta === 'inventario' ? 'inmediata' : 'fabricacion', fecha: ev.entregaEstimada, dias: ev.diasEstimados };
  }

  function pedidoPublico_(p, propio) {
    return {
      ID: p.ID, Fecha: p.Fecha, Producto: p.Producto, Color: p.Color, Cantidad: p.Cantidad,
      Estado: ESTADO_CLIENTE[p.Estado] || p.Estado, Paso: PASO_CLIENTE[p.Estado] || 0, Cancelado: p.Estado === ESTADO.CANCELADO,
      Entrega_Estimada: p.Entrega_Estimada,
      Cliente: propio ? p.Cliente : '', Ciudad: propio ? p.Ciudad : '', Total: propio ? p.Total : null, Factura: propio ? p.Factura : ''
    };
  }

  function cotizarPublico(producto, color, cantidad) {
    const c = cotizar(producto, color, cantidad);
    return { producto: producto, color: color, cantidad: cantidad, precioUnitario: c.precioUnitario,
             subtotal: c.subtotal, iva: c.iva, total: c.total, entrega: entregaPublica_(c.evaluacion) };
  }

  function crearPublico(d) {
    const r = crear(d);
    return { pedido: pedidoPublico_(r.pedido, true), cotizacion: cotizarPublico(r.pedido.Producto, r.pedido.Color, r.pedido.Cantidad) };
  }

  function confirmarPublico(id, actor) {
    const r = confirmar(id, actor);
    return { pedido: pedidoPublico_(r.pedido, true), entrega: { tipo: r.ruta === 'inventario' ? 'inmediata' : 'fabricacion', fecha: r.entregaEstimada } };
  }

  /** Seguimiento del cliente. Los datos de la empresa solo se muestran con el correo correcto. */
  function rastrear(id, email) {
    const p = uno(id);
    const propio = !!email && String(p.Email).trim().toLowerCase() === String(email).trim().toLowerCase();
    const historial = [];
    Db.leer('Procesos').filter(function (e) { return e.PedidoID === id; }).forEach(function (e) {
      const h = HISTORIAL_CLIENTE.find(function (x) { return x[0].test(String(e.Etapa)); });
      if (h) historial.push({ titulo: h[1], detalle: h[2], fecha: e.Inicio });
    });
    let fabricacion = null;
    if (p.Estado === ESTADO.EN_PRODUCCION && p.OT) {
      const ot = Db.buscar('Ordenes', 'ID', p.OT);
      const i = ot ? ETAPAS.findIndex(function (e) { return e.nombre === ot.Etapa; }) : -1;
      fabricacion = i > -1 ? { etapa: ETAPAS[i].nombre, paso: i + 1, total: ETAPAS.length } : { etapa: 'Programado en la línea', paso: 0, total: ETAPAS.length };
    }
    let calidad = null;
    if (p.Lote) {
      const lote = Db.buscar('Lotes', 'Lote', p.Lote);
      if (lote) calidad = { estado: lote.Estado === 'Liberado' ? 'Aprobado' : lote.Estado === 'Rechazado' ? 'Se repite' : 'En ensayo', norma: 'NTC 4024' };
    }
    return { pedido: pedidoPublico_(p, propio), historial: historial, fabricacion: fabricacion, calidad: calidad, verificado: propio };
  }

  return { todos: todos, uno: uno, cotizar: cotizar, evaluar: evaluar, crear: crear, confirmar: confirmar,
           reevaluarEsperandoMP: reevaluarEsperandoMP, volverAPlaneacion: volverAPlaneacion, facturar: facturar, despachar: despachar,
           cancelar: cancelar, rastrear: rastrear, cambiar: cambiar_, exigirEstado: exigirEstado_,
           cotizarPublico: cotizarPublico, crearPublico: crearPublico, confirmarPublico: confirmarPublico };
})();
