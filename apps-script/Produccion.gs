/**
 * PETRA · Servicio de producción (nivel 3, MOM + registro de planta).
 *
 * El MOM emite la orden de trabajo con la receta y verifica cada etapa que
 * reporta la planta contra la receta y los rangos. No controla las máquinas:
 * el control en tiempo real (PID, prensa) es del PLC en los niveles 1 y 2.
 */
const Produccion = (function () {
  const DIM_NOMINAL = { 'PT-EST': [262, 125, 55], 'PT-DEC': [262, 125, 55], 'PT-ADO': [200, 100, 60] };
  const TOL_MM = 5;

  function normalizar(o) {
    ['Cantidad', 'PET_kg', 'Escombro_kg', 'Cemento_kg', 'Pigmento_kg', 'Intento'].forEach(function (k) { o[k] = num_(o[k]); });
    return o;
  }

  function todas() { return Db.leer('Ordenes').map(normalizar); }

  function uno(id) {
    const o = Db.buscar('Ordenes', 'ID', id);
    if (!o) throw new Error('NO_ENCONTRADO: no existe la orden de trabajo ' + id + '.');
    return normalizar(o);
  }

  function requerimiento_(ot) {
    return Recetas.requerimiento(ot.Producto, ot.Color, ot.Cantidad);
  }

  function emitir(pedidoId, actor) {
    return conBloqueo_(function () {
      const p = Pedidos.uno(pedidoId);
      Pedidos.exigirEstado(p, [ESTADO.EN_PLANEACION]);
      const req = Recetas.requerimiento(p.Producto, p.Color, p.Cantidad);
      const kg = function (re) {
        const l = req.lineas.find(function (x) { return re.test(x.codigo); });
        return l ? l.kg : 0;
      };
      const id = Db.siguienteId('Ordenes', 'ID', 'OT-', 4, 1);
      const intento = todas().filter(function (o) { return o.Pedido === pedidoId; }).length + 1;
      Db.insertar('Ordenes', {
        ID: id, Fecha: ahora_(), Pedido: pedidoId, Producto: p.Producto, Color: p.Color, Cantidad: p.Cantidad,
        PET_kg: kg(/PET/), Escombro_kg: kg(/ESC/), Cemento_kg: kg(/CEM/), Pigmento_kg: kg(/PIG/),
        Estado: 'Emitida', Etapa: '', Operario: '', Inicio: '', Fin: '', Lote: '', Intento: intento
      });
      bitacora_(pedidoId, 'Orden de trabajo y receta', {
        nivel: 'MOM', operario: actor, ot: id, resultado: 'Emitida',
        variables: req.lineas.map(function (l) { return l.pct + ' % ' + l.rol + ' = ' + l.kg + ' kg'; }).join(' · ')
      });
      Pedidos.cambiar(pedidoId, { Estado: ESTADO.EN_PRODUCCION, OT: id });
      return uno(id);
    });
  }

  function iniciar(otId, actor) {
    return conBloqueo_(function () {
      const ot = uno(otId);
      if (ot.Estado !== 'Emitida') throw new Error('CONFLICTO: la orden ' + otId + ' está ' + ot.Estado.toLowerCase() + '.');
      const activa = todas().find(function (o) { return o.Estado === 'En proceso'; });
      if (activa) throw new Error('CONFLICTO: la línea ya está procesando ' + activa.ID + '. Termínala o repórtala antes de iniciar otra.');
      Db.actualizar('Ordenes', 'ID', otId, { Estado: 'En proceso', Etapa: ETAPAS[0].nombre, Operario: actor, Inicio: ahora_() });
      bitacora_(ot.Pedido, 'Cargar receta e iniciar equipos', {
        nivel: 'Planta', operario: actor, ot: otId, resultado: 'OK', variables: ot.Producto + ' × ' + ot.Cantidad + ' und'
      });
      return uno(otId);
    });
  }

  function dentro_(v, min, max) { return v >= min && v <= max; }

  /** Punto de control del MOM para cada etapa. */
  function evaluar_(ot, etapaId, x) {
    const receta = Recetas.de(ot.Producto);
    switch (etapaId) {
      case 'dosificacion': {
        const pares = [['PET', x.pet, ot.PET_kg], ['Escombro', x.escombro, ot.Escombro_kg], ['Cemento', x.cemento, ot.Cemento_kg]];
        if (ot.Pigmento_kg > 0) pares.push(['Pigmento', x.pigmento, ot.Pigmento_kg]);
        const ok = pares.every(function (p) { return Math.abs(p[1] - p[2]) <= p[2] * PROCESO.dosificacionTol; });
        return {
          conforme: ok, punto: '¿La dosificación cumple la receta?', criterio: '±' + (PROCESO.dosificacionTol * 100) + ' % por componente',
          variables: pares.map(function (p) { return p[0] + ' ' + redondear_(p[1], 1) + '/' + p[2] + ' kg'; }).join(' · '),
          accion: 'Corregir el pesaje antes de fundir'
        };
      }
      case 'fundicion': {
        const f = PROCESO.fundicion;
        const ok = dentro_(x.temperatura, f.min, f.max);
        return {
          conforme: ok, punto: '¿Fundido correcto?', criterio: f.min + '–' + f.max + ' °C (termocupla tipo K, PID)',
          variables: 'T ' + redondear_(x.temperatura, 1) + ' °C · tornillo ' + redondear_(x.rpm || 0, 0) + ' rpm · ' + redondear_(x.minutos || 0, 0) + ' min',
          accion: x.temperatura < f.min ? 'Ajustar temperatura: el PET no funde parejo por debajo de ' + f.min + ' °C'
                                        : 'Ajustar temperatura: sobre ' + f.max + ' °C el PET se acerca a la degradación'
        };
      }
      case 'mezclado': {
        const m = PROCESO.mezclado;
        return {
          conforme: dentro_(x.temperatura, m.min, m.max), punto: null, criterio: m.min + '–' + m.max + ' °C',
          variables: 'T ' + redondear_(x.temperatura, 1) + ' °C · ' + redondear_(x.minutos || 0, 0) + ' min',
          accion: 'Recalentar: el escombro enfrió el PET'
        };
      }
      case 'moldeado': {
        const m = PROCESO.moldeado;
        const okP = dentro_(x.presion, m.presionMin, m.presionMax);
        const okW = dentro_(x.pesoPieza, receta.Masa_g * m.pesoMinFrac, receta.Masa_g);
        return {
          conforme: okP && okW, punto: '¿Cumple la receta? (prueba en proceso)',
          criterio: 'Presión ' + m.presionMin + '–' + m.presionMax + ' bar · peso ' + Math.round(receta.Masa_g * m.pesoMinFrac) + '–' + receta.Masa_g + ' g',
          variables: 'P ' + redondear_(x.presion, 0) + ' bar · peso ' + redondear_(x.pesoPieza, 0) + ' g · molde ' + redondear_(x.temperaturaMolde || 0, 0) + ' °C',
          accion: 'Retriturar la pieza y repetir el moldeo'
        };
      }
      case 'curado': {
        const c = PROCESO.curado;
        const ok = Math.abs(x.temperatura - c.sp) <= c.tol && x.minutos >= c.minutos && x.enfriamiento === 'aire';
        return {
          conforme: ok, punto: null, criterio: c.sp + ' ± ' + c.tol + ' °C por ' + c.minutos + ' min, enfriamiento lento al aire',
          variables: 'T ' + redondear_(x.temperatura, 1) + ' °C · ' + redondear_(x.minutos, 0) + ' min · enfriamiento ' + (x.enfriamiento === 'aire' ? 'al aire' : 'no conforme'),
          accion: 'Completar el curado térmico; nunca enfriar con agua'
        };
      }
      case 'desmolde': {
        const nom = DIM_NOMINAL[receta.Codigo];
        const med = [x.largo, x.ancho, x.alto];
        const ok = med.every(function (v, i) { return Math.abs(v - nom[i]) <= TOL_MM; });
        return {
          conforme: ok, punto: 'Registro de lote', criterio: nom.join(' × ') + ' mm ± ' + TOL_MM + ' mm',
          variables: med.map(function (v) { return redondear_(v, 1); }).join(' × ') + ' mm',
          accion: 'Revisar el molde: medidas fuera de tolerancia'
        };
      }
      case 'almacen':
        return { conforme: x.piezas > 0, punto: null, criterio: 'Cantidad y estado del lote', variables: x.piezas + ' und en cuarentena', accion: '' };
    }
    throw new Error('VALIDACION: etapa desconocida.');
  }

  function registrarEtapa(otId, etapaId, lecturas, actor) {
    return conBloqueo_(function () {
      const ot = uno(otId);
      if (ot.Estado !== 'En proceso') throw new Error('CONFLICTO: la orden ' + otId + ' no está en proceso.');
      const i = ETAPAS.findIndex(function (e) { return e.id === etapaId; });
      if (i === -1) throw new Error('VALIDACION: etapa desconocida.');
      if (ot.Etapa !== ETAPAS[i].nombre) throw new Error('CONFLICTO: la orden está en "' + ot.Etapa + '", no en "' + ETAPAS[i].nombre + '".');

      const ev = evaluar_(ot, etapaId, lecturas);
      const lote = etapaId === 'desmolde' && ev.conforme
        ? 'L-' + Utilities.formatDate(ahora_(), PETRA.ZONA, 'yyMMdd') + '-' + otId.replace('OT-', '')
        : null;
      bitacora_(ot.Pedido, ETAPAS[i].nombre, {
        nivel: 'Planta', operario: actor, ot: otId, variables: ev.variables + (lote ? ' · lote ' + lote : ''),
        resultado: ev.conforme ? 'OK' : 'No conforme'
      });
      if (ev.punto) {
        Db.insertar('MOM_QA', {
          PedidoID: ot.Pedido, Prueba: ETAPAS[i].nombre, Valor: ev.variables, Resultado: ev.conforme ? 'Conforme' : 'No conforme',
          Operario: actor, Fecha: ahora_(), Lote: lote || ot.Lote || '', OT: otId, Punto_Control: ev.punto, Criterio: ev.criterio
        });
      }
      if (!ev.conforme) return { conforme: false, accion: ev.accion, criterio: ev.criterio, ot: uno(otId) };

      if (etapaId === 'dosificacion') {
        Inventario.consumir(requerimiento_(ot).porCodigo);
      }
      if (lote) {
        Db.insertar('Lotes', {
          Lote: lote, Fecha: ahora_(), OT: otId, Pedido: ot.Pedido, Producto: ot.Producto, Cantidad: ot.Cantidad,
          Estado: 'Etiquetado', Compresion_MPa: '', Absorcion_pct: '', Resultado: '', Liberado: ''
        });
        Db.actualizar('Ordenes', 'ID', otId, { Lote: lote });
      }
      if (etapaId === 'almacen') {
        Db.actualizar('Ordenes', 'ID', otId, { Estado: 'Terminada', Etapa: ETAPAS[i].nombre, Fin: ahora_() });
        Db.actualizar('Lotes', 'Lote', ot.Lote, { Estado: 'Cuarentena' });
        Pedidos.cambiar(ot.Pedido, { Estado: ESTADO.EN_ENSAYOS, Lote: ot.Lote });
        bitacora_(ot.Pedido, 'Registro de lote para pruebas', { nivel: 'MOM', operario: actor, ot: otId, resultado: 'Cuarentena', variables: ot.Lote });
        return { conforme: true, terminada: true, lote: ot.Lote, ot: uno(otId) };
      }
      Db.actualizar('Ordenes', 'ID', otId, { Etapa: ETAPAS[i + 1].nombre });
      return { conforme: true, siguiente: ETAPAS[i + 1].id, lote: lote, ot: uno(otId) };
    });
  }

  /** Falla de equipo: la orden se aborta y el material se retritura y reincorpora. */
  function reportarFalla(otId, etapaId, motivo, actor) {
    return conBloqueo_(function () {
      const ot = uno(otId);
      if (ot.Estado !== 'En proceso') throw new Error('CONFLICTO: la orden ' + otId + ' no está en proceso.');
      const etapa = ETAPAS.find(function (e) { return e.id === etapaId; }) || { nombre: ot.Etapa };
      Db.actualizar('Ordenes', 'ID', otId, { Estado: 'Abortada', Fin: ahora_() });
      bitacora_(ot.Pedido, etapa.nombre + ' · falla', { nivel: 'Planta', operario: actor, ot: otId, resultado: 'Falla', variables: motivo });
      Db.insertar('MOM_QA', {
        PedidoID: ot.Pedido, Prueba: etapa.nombre, Valor: motivo, Resultado: 'No conforme', Operario: actor,
        Fecha: ahora_(), Lote: ot.Lote || '', OT: otId, Punto_Control: 'Falla de proceso', Criterio: 'Operación sin alarmas'
      });
      const yaDosificado = ot.Etapa !== ETAPAS[0].nombre;
      if (yaDosificado) {
        const req = requerimiento_(ot).porCodigo;
        Object.keys(req).forEach(function (c) { Inventario.ingresar(c, req[c], true); });
      }
      if (ot.Lote) Db.actualizar('Lotes', 'Lote', ot.Lote, { Estado: 'Rechazado', Resultado: 'Falla de proceso' });
      bitacora_(ot.Pedido, 'Retrituración · material reincorporado al proceso', {
        nivel: 'Planta', operario: actor, ot: otId, resultado: 'OK',
        variables: yaDosificado ? 'La mezcla se tritura y vuelve a la dosificación' : 'La materia prima sigue reservada'
      });
      Pedidos.volverAPlaneacion(ot.Pedido, { OT: '' });
      return uno(otId);
    });
  }

  return { todas: todas, uno: uno, emitir: emitir, iniciar: iniciar, registrarEtapa: registrarEtapa,
           reportarFalla: reportarFalla, requerimiento: requerimiento_ };
})();
