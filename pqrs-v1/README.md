# AkostaApps PQRS 1.0 — Arboleda del Parque

MVP para piloto controlado. No es un servicio publicado todavía. No usa ni modifica DaniGlow o Access. El código QR se genera con la URL definitiva del sitio.

## 1. Supabase
1. Crea un proyecto independiente. En SQL Editor ejecuta schema.sql una sola vez.
2. En Authentication > Users crea un usuario con correo y contraseña; deshabilita registros públicos en Auth si no los necesitas.
3. Ejecuta las dos instrucciones comentadas al final de schema.sql, quitando `--` y sustituyendo ADMIN@EJEMPLO.COM por el correo real. La primera asigna el rol admin, la segunda configura el destinatario de avisos de administración.
4. Obtén la URL del proyecto y su clave service_role (o clave secreta compatible). Nunca la pongas en el HTML, repositorio público o chat. El servidor usa esta clave exclusivamente en variables privadas.
5. Para Consejo crea otro usuario y ejecuta la misma sentencia de membresía cambiando admin por council. El consejo ve metadatos e indicadores, no los textos ni contactos privados. Para personal usa staff (en esta versión puede gestionar todos los casos de su organización).

## 2. Netlify
Descomprime el ZIP. El proyecto tiene package.json, netlify.toml, public y netlify/functions. Usa un repositorio Git privado e impórtalo en Netlify, o desde la carpeta raíz ejecuta `npm install`, `npx netlify-cli login`, `npx netlify-cli init` y `npx netlify-cli deploy --prod --build`. No basta arrastrar public al sitio: se necesitan dependencias y funciones de servidor.
En el sitio, configura variables de entorno para Functions (y para el entorno de producción):
- SUPABASE_URL: URL del proyecto.
- SUPABASE_SERVICE_ROLE_KEY: clave privada del servidor.
- SITE_URL: URL HTTPS definitiva del sitio, sin barra final (también se admite la variable URL de Netlify).
- RESEND_API_KEY: clave privada de Resend.
- MAIL_FROM: remitente autorizado, p. ej. Atención Arboleda <pqrs@dominio-verificado.example>.
Vuelve a desplegar después de configurar. No compartas secretos.

## 3. Correo
Crea una cuenta en Resend, verifica un dominio de envío que controles y genera una clave. Configura el remitente real. Sin credenciales, la radicación funciona pero indica que el correo no está configurado. El registro pq_mail guarda el estado de aceptación o error, no prueba entrega final. Las actualizaciones indican el estado y remiten al enlace original; no incluyen información privada en el correo. No hay reintentos automáticos todavía. Si falla el primer correo, el residente debe guardar el enlace que aparece en pantalla.

## 4. Antes de abrir al público
Configura Cloudflare Turnstile: define TURNSTILE_SECRET en Netlify y agrega `<script>window.PQ_TURNSTILE_SITE_KEY='TU_CLAVE_PUBLICA';</script>` inmediatamente antes del script resident.js en public/index.html. Vuelve a desplegar. Verifica el dominio en Turnstile. Añade límites de frecuencia en el perímetro, protección de inicio de sesión, monitoreo, política de privacidad real y reglas de conservación. Asegura que solo personal autorizado tenga credenciales y revisa los plazos aplicables con administración. No uses datos reales antes de esta revisión. No publiques sin protección antispam.

## 5. Prueba de aceptación
- Abre la URL raíz desde celular y radica con datos ficticios y un correo que controles.
- Guarda el radicado y enlace; comprueba que el enlace abre el estado en otro navegador y que uno inválido no revela datos.
- Abre /admin.html e inicia sesión. Comprueba el nuevo caso, cambia estado a En gestión, luego Resuelta con respuesta escrita. Comprueba historial y correo.
- Genera QR para Portería, descárgalo, escanéalo desde otro celular y verifica el origen en el panel.
- Prueba perfil council: no debe mostrar datos de contacto ni permitir modificar casos. Prueba otro usuario sin membresía: debe denegar acceso.
- Define una fecha límite pasada para comprobar filtro Vencidas. Exporta CSV y abre en Excel.

## Alcance y límites
Incluye formulario, radicado secuencial, token privado aleatorio almacenado como hash, historial de estados, roles, aislamiento por organización en servidor con tablas cerradas a clientes, QR PNG, correo de recepción y actualización, fechas límite manuales, indicadores y CSV. Las claves de seguimiento no expiran en este piloto; se requiere gestión de revocación antes de producción. El panel muestra hasta 1000 casos por organización. El prefijo ADP es fijo en esta versión. Alta de empresas y miembros por SQL. Pendientes: adjuntos, asignación de responsables desde interfaz, alertas programadas, reintentos de correo, encuesta, WhatsApp, panel maestro, verificación del correo del residente, plazos automáticos y paginación. No se han ejecutado pruebas integradas contra cuentas reales; solo comprobación sintáctica JS. Revisar permisos, privacidad y seguridad antes del uso público.
Configuración de despliegue Netlify actualizada.
Integración de notificaciones automáticas mediante Resend.
Activación del correo institucional de AcostaAppWorks para notificaciones automáticas.
