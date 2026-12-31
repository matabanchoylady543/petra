# PETRA · Bloques ecológicos

Aplicación web que lleva un pedido de ladrillos desde que el cliente lo cotiza hasta que sale en el camión, pasando por compras, producción, control de calidad y despacho.

PETRA es una **ladrillera ficticia** que fabrica bloques con PET reciclado y escombro, sin arena y sin agua. La aplicación integra los niveles de la pirámide de automatización (ISA-95): **ERP**, **MOM** y **supervisión de planta**.

![Tablero de gerencia](docs/capturas/erp-tablero.jpg)

| | |
|---|---|
| **Asignatura** | Fundamentos de Automatización, Universidad del Valle (2026-II) |
| **Fecha** | Septiembre de 2026; revisión de seguridad en diciembre de 2026 |
| **Tecnologías** | Google Apps Script, Google Sheets, HTML/CSS/JavaScript, Firebase Hosting |
| **Pruebas** | Node.js, sin dependencias que instalar |

## Por qué se hizo

El reto del curso era mostrar cómo se conectan las áreas de una planta que normalmente trabajan separadas. Cuando entra un pedido alguien tiene que responder: ¿hay producto terminado?, ¿hay materia prima?, ¿qué receta va a la máquina?, ¿el lote pasó los ensayos? PETRA toma esas decisiones siguiendo un diagrama de flujo y deja registro de cada una.

![Diagrama de flujo de PETRA](docs/flujo-petra.png)

## Qué hace

**Portal del cliente.** Cotiza, crea el pedido y consulta en qué va. No muestra costos, inventarios ni datos internos.

**ERP y MOM.** Gerencia, supervisión y laboratorio manejan pedidos, compras, órdenes de trabajo, lotes, ensayos e inventario. Cada rol ve solo su parte.

**Supervisión de planta.** El operario carga la receta y sigue las siete etapas de la línea, con alarmas y fallas simuladas.

| Seguimiento del cliente | Laboratorio | Planta |
|---|---|---|
| ![Rastreo](docs/capturas/rastreo.jpg) | ![Laboratorio](docs/capturas/mom-calidad.jpg) | ![Planta](docs/capturas/planta-scada.jpg) |

> **Qué es real y qué es simulado.** Las recetas, los balances de material y las decisiones se calculan de verdad. Las lecturas de sensores son simuladas, los resultados de ensayo se escriben a mano y los pagos y facturas no tienen validez. No hay un PLC conectado.

## Cómo abrirlo

### Opción 1 · Verlo ya, sin instalar nada

1. En GitHub, botón **Code → Download ZIP**, y descomprime.
2. Entra a la carpeta `apps-script` y abre con doble clic:
   - `ClientePortal.html`: portal del cliente. Para rastrear prueba con `PED-1008`.
   - `AdminPortal.html`: ERP y MOM. Elige un rol en los botones.
   - `PlantaSCADA.html`: planta. Elige *Operación* y pulsa *Cargar receta e iniciar*.

Funciona en **modo demostración**: todo ocurre en tu navegador con datos de ejemplo, no se guarda nada y cada página trabaja por separado.

### Opción 2 · Completo, con tu propia base de datos

Necesitas una cuenta de Google y [Node.js](https://nodejs.org). Conviene usar una cuenta de Google aparte, no la personal (el porqué está en [SECURITY.md](SECURITY.md)).

1. Activa la API en <https://script.google.com/home/usersettings> y crea un proyecto vacío en <https://script.google.com>. Copia su ID desde *Configuración del proyecto*.
2. Sube el código:
   ```bash
   npm install -g @google/clasp
   clasp login
   cd apps-script
   cp .clasp.ejemplo.json .clasp.json    # escribe ahí el ID de tu proyecto
   clasp push                            # responde "y" si pregunta por el manifiesto
   ```
3. En el editor de Apps Script abre `Setup.gs`, elige `instalarPETRA` y pulsa **Ejecutar**. Google pide permiso para usar tus hojas de cálculo. Se crea la hoja *PETRA · Base de datos* y su enlace aparece en el registro.
4. En esa hoja, pestaña `Usuarios`, están los usuarios `admin`, `supervisor`, `calidad` y `planta` con una **clave temporal al azar** en la columna `Password`. Guárdalas: cada una se borra de la hoja cuando se usa por primera vez.
5. **Implementar → Nueva implementación → Aplicación web**, con *Ejecutar como: yo* y *Acceso: cualquier usuario*. Copia la URL que termina en `/exec`.
6. En *Configuración del proyecto → Propiedades de la secuencia de comandos*, agrega `PETRA_URL_APP` con esa URL.

Ya puedes abrirla: `/exec` es el portal del cliente, `/exec?portal=admin` el ERP y MOM, y `/exec?portal=planta` la planta. Si quieres pedidos de ejemplo, ejecuta `cargarDatosDemo` una vez.

### Opción 3 · Con dirección propia en Firebase (después de la opción 2)

```bash
python herramientas/firebase.py https://script.google.com/macros/s/TU_DESPLIEGUE/exec
cd firebase
npx firebase-tools login
npx firebase-tools deploy --only hosting --project TU_PROYECTO
```

### Si algo no abre

- **"No se pudo abrir el archivo" en la URL de Google:** pasa cuando hay varias cuentas abiertas en el navegador. Usa una ventana de incógnito.
- **"PETRA aún no está instalada":** falta ejecutar `instalarPETRA` (paso 3).
- **No se ven los gráficos o las fotos:** necesitan conexión a internet.

## Pruebas

```bash
node herramientas/test-flujo.js        # un pedido por cada ruta del diagrama
node herramientas/test-seguridad.js    # intenta entrar sin permiso, falsificar sesiones, etc.
```

Corren sobre un simulador de Google Sheets, así que no tocan ninguna cuenta.

## Cómo está organizado

```
apps-script/     la aplicación: servicios (.gs) y las tres páginas (.html)
firebase/        plantilla de configuración para publicarla con dirección propia
herramientas/    pruebas, simulador y scripts de publicación
docs/            diagrama de flujo, arquitectura y capturas
```

El detalle técnico está en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) y las protecciones en [SECURITY.md](SECURITY.md).

## Equipo

- Lady Matabanchoy ([@matabanchoylady543](https://github.com/matabanchoylady543))
- Daniel Valencia
- Alejandro Torres
- Esteban Soto

Fundamentos de Automatización · Universidad del Valle · Cali, Colombia

## Créditos

Íconos de [Lucide](https://lucide.dev), gráficos con [ApexCharts](https://apexcharts.com), tipografías de Google Fonts y fotografías referenciales de Unsplash. Los clientes, correos y NIT de ejemplo son inventados.
