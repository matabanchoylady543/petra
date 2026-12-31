/**
 * PETRA · Configuración central (parte del MODELO).
 *
 * Aquí viven las constantes de negocio: esquema de hojas, estados del pedido,
 * recetas base, parámetros de proceso y criterios de calidad. Las recetas y
 * los precios se pueden editar después en la hoja "Recetas".
 */

const PETRA = {
  ZONA: 'America/Bogota',
  IVA: 0.19,
  TOKEN_HORAS: 8,
  ESQUEMA_VERSION: 3,
  PET_KG_DIA: 96,        // capacidad de fundición de la línea (guía, sección 9)
  DIAS_ENSAYO: 1,        // cuarentena + ensayos NTC 4024
  DIAS_DESPACHO: 1
};

/**
 * Lo propio de cada instalación vive en las propiedades del script (Apps Script
 * → Configuración del proyecto → Propiedades), nunca en el código:
 *   PETRA_HOJA_ID      id de la hoja de cálculo; lo guarda instalarPETRA()
 *   PETRA_URL_APP      URL /exec del despliegue (para los enlaces entre portales)
 *   PETRA_TOKEN_SECRET y PETRA_PIMIENTA   claves que se generan solas
 */
function propiedad_(clave) {
  return PropertiesService.getScriptProperties().getProperty(clave) || '';
}

const ROLES = {
  GERENCIA: 'Gerencia',
  SUPERVISOR: 'Supervisor',
  LABORATORIO: 'Laboratorio',
  OPERARIO: 'Operario'
};

/** Estados del pedido, en el orden del diagrama de flujo. */
const ESTADO = {
  POR_CONFIRMAR: 'Por confirmar',
  ESPERANDO_MP: 'Esperando materia prima',
  EN_PLANEACION: 'En planeación',
  EN_PRODUCCION: 'En producción',
  EN_ENSAYOS: 'En ensayos NTC',
  LISTO: 'Listo para despacho',
  FACTURADO: 'Facturado',
  DESPACHADO: 'Despachado',
  CANCELADO: 'Cancelado'
};

/** Estados que escribía la versión anterior de la app. */
const ESTADOS_LEGADO = {
  'Pago Pendiente': ESTADO.POR_CONFIRMAR,
  'Esperando Materia Prima': ESTADO.ESPERANDO_MP,
  'En Cola de Producción': ESTADO.EN_PLANEACION,
  'MOM Calidad': ESTADO.EN_ENSAYOS,
  'Aprobado - En Almacén': ESTADO.LISTO,
  'Listo para Despacho': ESTADO.LISTO
};

/**
 * Esquema de la base de datos. Solo se agregan hojas y columnas que falten;
 * nunca se borran hojas, filas ni columnas existentes.
 */
const ESQUEMA = {
  Usuarios: ['ID', 'Usuario', 'Password', 'Rol', 'Activo', 'Nombre', 'Salt', 'Hash', 'Ultimo_Acceso'],
  Inventario: ['Codigo', 'Material', 'Tipo', 'Unidad', 'Stock', 'Reservado', 'Minimo', 'Costo_Unitario', 'Actualizado'],
  Recetas: ['Producto', 'Codigo', 'PET_pct', 'Escombro_pct', 'Escombro_tipo', 'Tamiz_mm', 'Cemento_pct', 'Pigmento_pct',
            'Masa_g', 'Precio_Unitario', 'Uso', 'Norma', 'Resistencia_min_MPa', 'Absorcion_max_pct', 'Molde', 'Dimensiones'],
  Pedidos: ['ID', 'Fecha', 'Cliente', 'NIT', 'Email', 'Telefono', 'Ciudad', 'Producto', 'Color', 'Cantidad',
            'Precio_Unitario', 'Precio_Venta', 'IVA', 'Total', 'Costo_Produccion', 'Estado', 'Ruta', 'Entrega_Estimada',
            'OT', 'Lote', 'Factura', 'Actualizado'],
  Compras: ['ID', 'Fecha', 'Codigo', 'Material', 'Cantidad', 'Unidad', 'Proveedor', 'Costo_Unitario', 'Total',
            'Estado', 'Pedido', 'Recibido', 'Apta', 'Observaciones'],
  Ordenes: ['ID', 'Fecha', 'Pedido', 'Producto', 'Color', 'Cantidad', 'PET_kg', 'Escombro_kg', 'Cemento_kg',
            'Pigmento_kg', 'Estado', 'Etapa', 'Operario', 'Inicio', 'Fin', 'Lote', 'Intento'],
  Lotes: ['Lote', 'Fecha', 'OT', 'Pedido', 'Producto', 'Cantidad', 'Estado', 'Compresion_MPa', 'Absorcion_pct',
          'Resultado', 'Liberado'],
  Procesos: ['PedidoID', 'Etapa', 'Inicio', 'Fin', 'Operario', 'Variables_Control', 'OT', 'Nivel', 'Resultado'],
  MOM_QA: ['PedidoID', 'Prueba', 'Valor', 'Resultado', 'Operario', 'Fecha', 'Lote', 'OT', 'Punto_Control', 'Criterio']
};

/** Encabezados de la versión anterior que se renombran sin tocar los datos. */
const RENOMBRES = {
  Inventario: { Stock_Kg: 'Stock', Costo_Por_Kg: 'Costo_Unitario' }
};

/** Materias primas y producto terminado. El código es la llave estable. */
const MATERIALES_BASE = [
  { Codigo: 'MP-PET', Material: 'PET', Tipo: 'MP', Unidad: 'kg', Stock: 5000, Minimo: 500, Costo_Unitario: 200 },
  { Codigo: 'MP-ESC-CER', Material: 'Escombro cerámico', Tipo: 'MP', Unidad: 'kg', Stock: 10000, Minimo: 1000, Costo_Unitario: 50 },
  { Codigo: 'MP-ESC-CON', Material: 'Escombro de concreto', Tipo: 'MP', Unidad: 'kg', Stock: 8000, Minimo: 1000, Costo_Unitario: 50 },
  { Codigo: 'MP-CEM', Material: 'Cemento', Tipo: 'MP', Unidad: 'kg', Stock: 2000, Minimo: 200, Costo_Unitario: 600 },
  { Codigo: 'MP-PIG-R', Material: 'Pigmento óxido de hierro rojo', Tipo: 'MP', Unidad: 'kg', Stock: 100, Minimo: 20, Costo_Unitario: 5000 },
  { Codigo: 'MP-PIG-N', Material: 'Pigmento óxido de hierro negro', Tipo: 'MP', Unidad: 'kg', Stock: 60, Minimo: 20, Costo_Unitario: 5200 },
  { Codigo: 'PT-EST', Material: 'Ladrillo estructural', Tipo: 'PT', Unidad: 'und', Stock: 500, Minimo: 100, Costo_Unitario: 1000 },
  { Codigo: 'PT-DEC', Material: 'Ladrillo decorativo', Tipo: 'PT', Unidad: 'und', Stock: 0, Minimo: 50, Costo_Unitario: 1200 },
  { Codigo: 'PT-ADO', Material: 'Adoquín ecológico', Tipo: 'PT', Unidad: 'und', Stock: 0, Minimo: 100, Costo_Unitario: 1500 }
];

/** Proveedores de referencia para las órdenes de compra automáticas. */
const PROVEEDORES = {
  'MP-PET': 'Recicladores asociados del Valle',
  'MP-ESC-CER': 'Escombrera La Glorieta',
  'MP-ESC-CON': 'Escombrera La Glorieta',
  'MP-CEM': 'Distribuidora de cementos',
  'MP-PIG-R': 'Pigmentos Andinos',
  'MP-PIG-N': 'Pigmentos Andinos'
};

/**
 * Recetas reales: 0 % arena, 0 % agua. El pegante es el PET fundido; el
 * cemento es relleno fino (sin agua no se hidrata). Masas = máximo teórico.
 */
const RECETAS_BASE = [
  {
    Producto: 'Ladrillo estructural', Codigo: 'PT-EST', PET_pct: 33, Escombro_pct: 62, Escombro_tipo: 'Cerámico',
    Tamiz_mm: 4.75, Cemento_pct: 5, Pigmento_pct: 0, Masa_g: 3545, Precio_Unitario: 1500, Uso: 'Estructural',
    Norma: 'NTC 4026 · Clase A', Resistencia_min_MPa: 13, Absorcion_max_pct: 12,
    Molde: 'Con perforaciones para refuerzo', Dimensiones: '5,5 × 12,5 × 26,2 cm'
  },
  {
    Producto: 'Ladrillo decorativo', Codigo: 'PT-DEC', PET_pct: 30, Escombro_pct: 63, Escombro_tipo: 'Cerámico',
    Tamiz_mm: 2.36, Cemento_pct: 5, Pigmento_pct: 2, Masa_g: 3643, Precio_Unitario: 1800, Uso: 'No estructural',
    Norma: 'NTC 4076 · no estructural', Resistencia_min_MPa: 8, Absorcion_max_pct: 15,
    Molde: 'Liso', Dimensiones: '5,5 × 12,5 × 26,2 cm'
  },
  {
    Producto: 'Adoquín ecológico', Codigo: 'PT-ADO', PET_pct: 25, Escombro_pct: 68, Escombro_tipo: 'Concreto',
    Tamiz_mm: 9.5, Cemento_pct: 5, Pigmento_pct: 2, Masa_g: 2507, Precio_Unitario: 2200, Uso: 'Pavimento peatonal',
    Norma: 'Criterio del proyecto (verificar NTC de adoquines vigente)', Resistencia_min_MPa: 8, Absorcion_max_pct: 15,
    Molde: 'Texturizado antideslizante', Dimensiones: '20 × 10 × 6 cm'
  }
];

/** Colores de pigmento permitidos: el amarillo cambia de color sobre 180–200 °C. */
const PIGMENTOS = { Rojo: 'MP-PIG-R', Negro: 'MP-PIG-N' };

/**
 * Etapas de la línea (niveles 1 y 2). El SCADA las recorre en este orden y el
 * MOM verifica cada punto de control contra la receta y los rangos.
 */
const ETAPAS = [
  { id: 'dosificacion', nombre: 'Dosificación' },
  { id: 'fundicion', nombre: 'Fundición' },
  { id: 'mezclado', nombre: 'Mezclado en caliente' },
  { id: 'moldeado', nombre: 'Moldeado' },
  { id: 'curado', nombre: 'Curado térmico y enfriamiento' },
  { id: 'desmolde', nombre: 'Desmolde y etiquetado' },
  { id: 'almacen', nombre: 'Almacén (cuarentena)' }
];

/** Rangos de proceso. Los de fundición y curado vienen de la guía; el resto son de referencia. */
const PROCESO = {
  fundicion: { min: 260, max: 280, sp: 270, degrada: 300 },
  mezclado: { min: 250, max: 280 },
  moldeado: { presionMin: 90, presionMax: 130, pesoMinFrac: 0.85 },
  curado: { sp: 180, tol: 5, minutos: 120 },
  dosificacionTol: 0.02
};

/** ¿Materia prima apta? Criterios de recepción de la demo, ajustables. */
const CRITERIOS_MP = {
  'MP-PET': { humedadMax: 1.0, impurezasMax: 5, nota: 'Solo PET código 1; nada de PVC' },
  'MP-ESC-CER': { humedadMax: 8, impurezasMax: 3, nota: 'Sin madera, yeso ni metal' },
  'MP-ESC-CON': { humedadMax: 8, impurezasMax: 3, nota: 'Sin madera, yeso ni metal' },
  'MP-CEM': { humedadMax: 1.0, impurezasMax: 1, nota: 'Sin grumos ni fraguado previo' },
  'MP-PIG-R': { humedadMax: 1.0, impurezasMax: 1, nota: 'Óxido de hierro rojo' },
  'MP-PIG-N': { humedadMax: 1.0, impurezasMax: 1, nota: 'Óxido de hierro negro' }
};
