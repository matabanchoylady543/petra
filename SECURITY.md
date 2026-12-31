# Seguridad

## Qué protege a PETRA

| Riesgo | Protección |
|---|---|
| Claves publicadas en el código | No hay ninguna. Los identificadores y secretos viven en las propiedades del script de cada instalación |
| Claves por defecto | No existen: cada instalación crea claves al azar. Las de menos de 10 caracteres y las de ejemplo se rechazan |
| Robo de la hoja de cálculo | Las contraseñas se guardan como hash con sal y una clave secreta que no está en la hoja |
| Probar contraseñas | Cinco fallos bloquean ese usuario 10 minutos |
| Sesiones falsificadas o robadas | Token firmado (HMAC-SHA256) que vence en 8 horas. Deja de servir si el usuario se desactiva o cambia de clave |
| Hacer lo que no corresponde al rol | El servidor revisa el rol en cada operación, no solo la pantalla |
| Ver datos ajenos | Costos y precios solo para Gerencia; contacto del cliente solo para Gerencia y Supervisión |
| Código malicioso en un formulario | Todo texto se escapa al mostrarse. En Firebase, además, el navegador solo ejecuta los scripts autorizados (CSP con huellas) |
| Fórmulas maliciosas en Sheets | Los textos que empiezan por `=`, `+`, `-` o `@` se guardan como texto |
| Librería externa alterada | ApexCharts tiene versión fija y huella de integridad |
| Página incrustada en otra | Bloqueada con `frame-ancestors 'none'` y `X-Frame-Options` |

`node herramientas/test-seguridad.js` comprueba las que dependen del servidor.

## Tu cuenta de Google

La aplicación se ejecuta con los permisos de quien la publica, así que:

- Solo pide permiso para **hojas de cálculo**; no accede a correo, contactos ni otros archivos. Ese permiso cubre *todas* tus hojas, por eso conviene publicarla con **una cuenta de Google aparte**.
- Activa la verificación en dos pasos en Google y en GitHub.
- Comparte la hoja solo con quien la administra. Quien pueda editarla puede cambiar claves y roles.
- No subas `.clasp.json`, `.clasprc.json`, `.firebaserc` ni archivos exportados de la hoja. El `.gitignore` ya los excluye.

## Administrar usuarios

En la pestaña `Usuarios` de la hoja:

- **Cambiar una clave:** escribe la nueva en `Password`. En el siguiente ingreso se convierte en hash y la celda queda vacía, y las sesiones abiertas se cierran.
- **Quitar el acceso:** pon `NO` en `Activo`. Rige de inmediato.
- **Cerrar todas las sesiones:** borra la propiedad `PETRA_TOKEN_SECRET`; se crea otra sola.
- No borres `PETRA_PIMIENTA`: tendrías que asignar claves nuevas a todos.

## Límites conocidos

Es un proyecto académico, no un sistema para operar una empresa:

- Con el número de pedido, cualquiera puede ver su producto, cantidad y etapa. Los datos de la empresa sí exigen el correo.
- No hay verificación en dos pasos para el personal, y alguien podría bloquear a un usuario fallando su clave a propósito.
- Apps Script no entrega la IP del visitante: los límites de uso son por pedido o generales, no por persona.
- La sesión se guarda en el navegador. En un computador compartido hay que pulsar *Salir*.

## Reportar un problema

Escribe por privado a [@matabanchoylady543](https://github.com/matabanchoylady543) o usa la pestaña *Security* del repositorio. No publiques el detalle en un *issue* hasta que esté corregido.
