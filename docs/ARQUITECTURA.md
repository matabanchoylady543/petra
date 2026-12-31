# Arquitectura

```
Páginas (cliente · personal · planta)
        │  google.script.run, o POST desde Firebase
        ▼
Api.gs ── valida la entrada, verifica el rol y llama a un servicio
        ▼
Pedidos · Compras · Produccion · Calidad · Inventario
        ▼
Db.gs ── única puerta a Google Sheets
```

| Archivo | Qué hace |
|---|---|
| `Config.gs` | Esquema de hojas, estados, recetas base y rangos de proceso |
| `Db.gs` | Lee y escribe por nombre de columna, bloquea escrituras simultáneas y lleva la bitácora |
| `Pedidos.gs` | Decisiones del diagrama: cotizar, crear, confirmar, facturar, despachar y rastrear |
| `Compras.gs` | Órdenes de compra por el faltante neto y recepción con "¿materia prima apta?" |
| `Produccion.gs` | Órdenes de trabajo, etapas de planta, fallas y retrituración |
| `Calidad.gs` | Ensayos y liberación o rechazo del lote |
| `Inventario.gs` | Recetas e inventario (existencias, reservado y disponible) |
| `Auth.gs` | Claves, sesiones y roles |
| `Setup.gs` | Instalación y datos de ejemplo |

## Recorrido de un pedido

1. Al confirmarse el pago se pregunta si hay **producto terminado**. Si lo hay, se reserva y pasa a despacho.
2. Si no, se pregunta si hay **materia prima**. Si alcanza, se reserva y pasa a planeación.
3. Si tampoco hay, se emite la **orden de compra** por lo que falta y el pedido espera. Un pedido nunca se rechaza por falta de inventario.
4. La **orden de trabajo** lleva la receta en kilogramos. En cada etapa el MOM compara la lectura con el rango permitido; si no cumple, la etapa se repite.
5. El lote queda en **cuarentena** hasta los ensayos. Si no cumple, se retritura, el material vuelve al inventario y el pedido regresa a planeación.

## Recetas

| Producto | PET | Escombro | Cemento | Pigmento | Masa por pieza |
|---|---|---|---|---|---|
| Ladrillo estructural | 33 % | 62 % cerámico | 5 % | – | 3.545 g |
| Ladrillo decorativo | 30 % | 63 % cerámico | 5 % | 2 % | 3.643 g |
| Adoquín ecológico | 25 % | 68 % concreto | 5 % | 2 % | 2.507 g |

El pegante es el PET fundido (260–280 °C); el cemento actúa como relleno. Las masas son un máximo teórico que habría que calibrar con un primer lote.

Los ensayos siguen la NTC 4024 con los criterios de la NTC 4026 (estructural) y la NTC 4076 (no estructural). Para el adoquín se usa un criterio propio del proyecto, pendiente de comparar con la norma vigente. Que un lote cumpla en la aplicación no certifica el material para una obra.

## Para modificarlo

- Las páginas son un solo archivo cada una. Si cambias íconos, logo o datos de ejemplo: `python herramientas/ensamblar.py`.
- Toda función global de Apps Script que **no** termine en `_` puede llamarse desde el navegador. Las internas deben terminar en `_`.
- Una operación nueva que deba funcionar en Firebase se agrega a la lista `permitidas` de `doPost`.
