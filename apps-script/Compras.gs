/**
 * PETRA · Servicio de compras y recepción de materia prima.
 *
 * Las órdenes de compra nacen solas cuando un pedido no tiene materia prima.
 * El faltante se calcula en neto: suma la demanda de otros pedidos en espera
 * y descuenta lo que ya viene en camino, para no pedir de más ni de menos.
 */
const Compras = (function () {
  const ABIERTA = 'Solicitada';

  function normalizar(c) {
    c.Cantidad = num_(c.Cantidad);
    c.Costo_Unitario = num_(c.Costo_Unitario);
    c.Total = num_(c.Total);
    return c;
  }

  function todas() { return Db.leer('Compras').map(normalizar); }

  function uno(id) {
    const c = Db.buscar('Compras', 'ID', id);
    if (!c) throw new Error('NO_ENCONTRADO: no existe la orden de compra ' + id + '.');
    return normalizar(c);
  }

  /** Redondea al lote del proveedor con 10 % de margen. */
  function loteCompra_(codigo, faltante) {
    const paso = /PIG/.test(codigo) ? 5 : 50;
    return Math.ceil(faltante * 1.1 / paso) * paso;
  }

  function crear_(codigo, cantidad, pedido, proveedor, actor) {
    const m = Inventario.uno(codigo);
    const id = Db.siguienteId('Compras', 'ID', 'OC-', 4, 1);
    const oc = Db.insertar('Compras', {
      ID: id, Fecha: ahora_(), Codigo: codigo, Material: m.Material, Cantidad: cantidad, Unidad: m.Unidad,
      Proveedor: proveedor || PROVEEDORES[codigo] || 'Proveedor por asignar', Costo_Unitario: m.Costo_Unitario,
      Total: redondear_(cantidad * m.Costo_Unitario, 0), Estado: ABIERTA, Pedido: pedido || '',
      Recibido: '', Apta: '', Observaciones: ''
    });
    bitacora_(pedido || '', 'Orden de compra ' + id, {
      nivel: 'ERP', operario: actor || 'Sistema', resultado: ABIERTA, variables: m.Material + ' ' + cantidad + ' ' + m.Unidad
    });
    return normalizar(oc);
  }

  function paraFaltantes(pedidoId, faltantes) {
    const enCamino = {};
    todas().filter(function (c) { return c.Estado === ABIERTA; })
      .forEach(function (c) { enCamino[c.Codigo] = (enCamino[c.Codigo] || 0) + c.Cantidad; });
    const demanda = {};
    Pedidos.todos().filter(function (p) { return p.Estado === ESTADO.ESPERANDO_MP && p.ID !== pedidoId; })
      .forEach(function (p) {
        const r = Recetas.requerimiento(p.Producto, p.Color, p.Cantidad).porCodigo;
        Object.keys(r).forEach(function (c) { demanda[c] = (demanda[c] || 0) + r[c]; });
      });
    const creadas = [];
    faltantes.forEach(function (f) {
      const neto = f.faltante + (demanda[f.codigo] || 0) - (enCamino[f.codigo] || 0);
      if (neto > 0) creadas.push(crear_(f.codigo, loteCompra_(f.codigo, neto), pedidoId));
    });
    return creadas;
  }

  function crear(codigo, cantidad, proveedor, actor) {
    return conBloqueo_(function () { return crear_(codigo, cantidad, '', proveedor, actor); });
  }

  /**
   * Recepción con inspección: ¿materia prima apta? (tipo, humedad, impurezas).
   * Apta → entra al inventario y se reevalúan los pedidos en espera.
   * No apta → se devuelve y se emite una orden de reposición.
   */
  function recibir(id, insp, actor) {
    return conBloqueo_(function () {
      const oc = uno(id);
      if (oc.Estado !== ABIERTA) throw new Error('CONFLICTO: la orden ' + id + ' ya fue ' + oc.Estado.toLowerCase() + '.');
      const crit = CRITERIOS_MP[oc.Codigo] || { humedadMax: 10, impurezasMax: 5, nota: '' };
      const apta = insp.tipoCorrecto && insp.humedad <= crit.humedadMax && insp.impurezas <= crit.impurezasMax;
      const valor = 'Tipo ' + (insp.tipoCorrecto ? 'correcto' : 'incorrecto') + ' · humedad ' + insp.humedad +
                    ' % · impurezas ' + insp.impurezas + ' %';
      const criterio = 'Humedad ≤ ' + crit.humedadMax + ' % · impurezas ≤ ' + crit.impurezasMax + ' %' + (crit.nota ? ' · ' + crit.nota : '');
      Db.insertar('MOM_QA', {
        PedidoID: oc.Pedido, Prueba: 'Recepción de ' + oc.Material + ' (' + oc.ID + ')', Valor: valor,
        Resultado: apta ? 'Conforme' : 'No conforme', Operario: actor, Fecha: ahora_(), Lote: '', OT: '',
        Punto_Control: '¿Materia prima apta?', Criterio: criterio
      });
      bitacora_(oc.Pedido, '¿Materia prima apta? · ' + oc.ID, { nivel: 'MOM', operario: actor, resultado: apta ? 'Sí' : 'No', variables: valor });

      let reemplazo = null, liberados = [];
      if (apta) {
        Inventario.ingresar(oc.Codigo, oc.Cantidad);
        Db.actualizar('Compras', 'ID', id, { Estado: 'Recibida', Recibido: ahora_(), Apta: 'Sí', Observaciones: insp.observaciones || '' });
        bitacora_(oc.Pedido, 'Actualizar inventario de materia prima', {
          nivel: 'MOM', operario: actor, resultado: 'OK', variables: oc.Material + ' +' + oc.Cantidad + ' ' + oc.Unidad
        });
        liberados = Pedidos.reevaluarEsperandoMP();
      } else {
        Db.actualizar('Compras', 'ID', id, { Estado: 'Rechazada', Recibido: ahora_(), Apta: 'No', Observaciones: insp.observaciones || 'Devuelta al proveedor' });
        reemplazo = crear_(oc.Codigo, oc.Cantidad, oc.Pedido, oc.Proveedor, actor);
      }
      return { compra: uno(id), apta: apta, reemplazo: reemplazo, pedidosLiberados: liberados };
    });
  }

  return { todas: todas, uno: uno, paraFaltantes: paraFaltantes, crear: crear, recibir: recibir, ABIERTA: ABIERTA };
})();
