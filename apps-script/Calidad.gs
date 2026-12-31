/**
 * PETRA · Servicio de calidad (laboratorio del MOM).
 *
 * Ensayos por NTC 4024 (método: compresión sobre área neta, absorción,
 * dimensiones) con el criterio de aceptación de cada producto: NTC 4026 para
 * el estructural, NTC 4076 para el decorativo y el criterio del proyecto para
 * el adoquín. Los resultados se ingresan a mano: no hay prensa conectada.
 */
const Calidad = (function () {
  function lotes() {
    return Db.leer('Lotes').map(function (l) {
      l.Cantidad = num_(l.Cantidad);
      l.Compresion_MPa = l.Compresion_MPa === '' ? '' : num_(l.Compresion_MPa);
      l.Absorcion_pct = l.Absorcion_pct === '' ? '' : num_(l.Absorcion_pct);
      return l;
    });
  }

  function registros() { return Db.leer('MOM_QA'); }

  function registrarEnsayo(loteId, d, actor) {
    return conBloqueo_(function () {
      const l = Db.buscar('Lotes', 'Lote', loteId);
      if (!l) throw new Error('NO_ENCONTRADO: no existe el lote ' + loteId + '.');
      if (l.Estado !== 'Cuarentena') throw new Error('CONFLICTO: el lote ' + loteId + ' ya fue ' + String(l.Estado).toLowerCase() + '.');
      const r = Recetas.de(l.Producto);
      const okC = d.compresion >= r.Resistencia_min_MPa;
      const okA = d.absorcion <= r.Absorcion_max_pct;
      const okD = !!d.dimensionesOk;
      const cumple = okC && okA && okD;
      const base = { PedidoID: l.Pedido, Operario: actor, Fecha: ahora_(), Lote: loteId, OT: l.OT, Punto_Control: '¿Pruebas NTC cumplen?' };
      Db.insertarVarios('MOM_QA', [
        Object.assign({}, base, { Prueba: 'Compresión · NTC 4024', Valor: d.compresion + ' MPa', Resultado: okC ? 'Conforme' : 'No conforme', Criterio: '≥ ' + r.Resistencia_min_MPa + ' MPa · ' + r.Norma }),
        Object.assign({}, base, { Prueba: 'Absorción · NTC 4024', Valor: d.absorcion + ' %', Resultado: okA ? 'Conforme' : 'No conforme', Criterio: '≤ ' + r.Absorcion_max_pct + ' % · ' + r.Norma }),
        Object.assign({}, base, { Prueba: 'Dimensiones · NTC 4024', Valor: okD ? 'Dentro de tolerancia' : 'Fuera de tolerancia', Resultado: okD ? 'Conforme' : 'No conforme', Criterio: r.Dimensiones })
      ]);
      Db.actualizar('Lotes', 'Lote', loteId, {
        Estado: cumple ? 'Liberado' : 'Rechazado', Compresion_MPa: d.compresion, Absorcion_pct: d.absorcion,
        Resultado: cumple ? 'Cumple' : 'No cumple', Liberado: cumple ? ahora_() : ''
      });
      const resumen = 'Compresión ' + d.compresion + ' MPa · absorción ' + d.absorcion + ' % · dimensiones ' + (okD ? 'OK' : 'fuera');
      bitacora_(l.Pedido, '¿Pruebas NTC cumplen? · lote ' + loteId, { nivel: 'MOM', operario: actor, ot: l.OT, resultado: cumple ? 'Sí' : 'No', variables: resumen });

      const p = Pedidos.uno(l.Pedido);
      if (cumple) {
        Inventario.ingresar(r.Codigo, num_(l.Cantidad), true);
        bitacora_(l.Pedido, 'Liberar lote y actualizar inventario de producto', {
          nivel: 'MOM', operario: actor, ot: l.OT, resultado: 'Liberado', variables: loteId + ' · +' + l.Cantidad + ' und reservadas al pedido'
        });
        if (p.Estado === ESTADO.EN_ENSAYOS) Pedidos.cambiar(l.Pedido, { Estado: ESTADO.LISTO });
      } else {
        const req = Recetas.requerimiento(l.Producto, p.Color, num_(l.Cantidad)).porCodigo;
        Object.keys(req).forEach(function (c) { Inventario.ingresar(c, req[c], true); });
        bitacora_(l.Pedido, 'Retrituración del lote rechazado', {
          nivel: 'Planta', operario: actor, ot: l.OT, resultado: 'Reincorporado',
          variables: 'El PET es termoplástico: la mezcla vuelve a la dosificación sin desperdicio'
        });
        if (p.Estado === ESTADO.EN_ENSAYOS) Pedidos.volverAPlaneacion(l.Pedido, { OT: '', Lote: '' });
      }
      return { lote: Db.buscar('Lotes', 'Lote', loteId), cumple: cumple, detalle: { compresion: okC, absorcion: okA, dimensiones: okD },
               criterio: { resistenciaMin: r.Resistencia_min_MPa, absorcionMax: r.Absorcion_max_pct, norma: r.Norma } };
    });
  }

  return { lotes: lotes, registros: registros, registrarEnsayo: registrarEnsayo };
})();
