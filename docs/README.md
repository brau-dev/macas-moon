# Macas Moon: guía del proyecto

Web de glamping en Monteverde con catálogo, galería, servicios, experiencias y
reservas directas. El administrador gestiona disponibilidad, precios e incidencias.

| Alojamiento | Identificador | Capacidad | Precio base por noche |
| --- | --- | --- | --- |
| Domo Romántico | `domo-romantico` | 2 huéspedes | USD 170 |
| Domo Amplio | `domo-amplio` | 4 huéspedes | USD 170 |

Los precios especiales se configuran por fecha y domo. La salida no cuenta como
noche: una estancia del 10 al 11 ocupa y cobra solo la noche del 10.

## Qué leer

- [Configuración y publicación](configuracion-y-deploy.md): desarrollo local,
  variables, base de datos, Netlify y cambio autorizado a cobros reales.
- [Manual del administrador](operacion.md): calendarios, precios, bloqueos,
  anulaciones, pagos, correos e incidencias.
- [Comandos disponibles](../scripts/README.md): propósito y efectos de cada script.

## Entorno de trabajo

El sitio de pruebas es **https://macasmoon-reservas-testing.netlify.app**.
La rama `main` está vinculada al despliegue de **https://macasmoonglampings.com**.
El propietario realiza los commits, los pushes y los despliegues. El nombre del
proyecto no determina el entorno de los pagos.

El 25 de diciembre de 2026 pasaron las ocho lecturas públicas de
`npm run check:published` sobre el dominio principal. Se tomaron como referencia
las tarifas publicadas porque no había un archivo local `.env.netlify`. Esta
comprobación cubre el formulario de acceso, precios, disponibilidad y las dos
exportaciones iCal. La versión desplegada y el modo del comercio siguen
pendientes de verificación.

## Cómo funciona una reserva

1. La web combina las noches locales con los iCal de Airbnb y Expedia de cada domo.
   Antes de reservar, vuelve a consultar ambas fuentes; si alguna falla, no acepta
   nuevas reservas ni bloqueos manuales.
2. El huésped elige entre 1 y 30 noches a partir de mañana y consulta el total.
   El calendario público no muestra precios diarios; el administrador sí.
3. El servidor comprueba precio, moneda, capacidad y disponibilidad. Las noches
   se asignan en una transacción con restricción única por domo y noche.
4. Se crea un enlace Tilopay de un solo uso. El retorno y el webhook solicitan una
   verificación autenticada: por sí solos no prueban un pago. Deben coincidir la
   identidad exacta, importe, moneda, aprobación, captura y entorno.
5. Si el pago se verifica con el bloqueo vigente, se confirma la reserva y se
   intentan dos correos separados, al huésped y al negocio. Cada envío conserva
   su resultado y reintentos; un fallo de correo no anula la reserva.
6. Solo se exportan al iCal las reservas locales confirmadas y los bloqueos manuales
   activos, sin datos personales. No se exportan pendientes ni cierres importados.

Para solicitudes nuevas, desde su creación: plazo objetivo del enlace **10 minutos**,
retención de noches **15 minutos**. Un único respaldo programado cada **5 minutos**
coordina verificaciones, cierres y correos. Solicita el cierre en la primera revisión
posterior al minuto 10, normalmente entre los minutos 10 y 15; los fallos o la
acumulación pueden retrasarlo. No hay cierre exacto ni máximo garantizado.
Cerrar el enlace no libera antes las noches. Estas vencen por su fecha aunque
Tilopay falle; las confirmadas se conservan. Los registros anteriores mantienen
sus plazos originales. Un pago tras perder el bloqueo queda como incidencia,
nunca recupera noches automáticamente.

iCal conserva retrasos y riesgo de reservas cruzadas entre plataformas. La
restricción de PostgreSQL protege las reservas de esta web; no bloquea de forma
instantánea el inventario de Airbnb o Expedia. SMTP tampoco garantiza entrega
exactamente una vez: un fallo tras aceptar un correo y antes de registrarlo puede
ocasionar un duplicado. La confirmación de reserva no es una factura fiscal.

## Dónde está cada parte

Next.js, React, TypeScript y Tailwind forman la web. PostgreSQL guarda las reservas;
Netlify aloja la aplicación y ejecuta el respaldo. Tilopay procesa pagos,
Cloudflare Turnstile comprueba el formulario y Gmail envía los correos.

| Ruta | Contenido |
| --- | --- |
| `src/app/` | Páginas públicas, `/reservar`, `/reservar/estado`, `/admin` y APIs. |
| `src/components/` | Interfaz, calendario público y panel administrativo. |
| `src/data/` | Domos, servicios, galería, reseñas, preguntas frecuentes y reglas. |
| `src/i18n/` | Selector y traducciones de español, inglés, francés y alemán. |
| `src/lib/` | Reservas, pagos, correo, precios, iCal, autenticación y registros seguros. |
| `public/assets/` | Fotos y recursos públicos; nunca colocar secretos o SQL aquí. |
| `src/app/fonts/` | Fuentes locales y sus licencias, que deben conservarse. |
| `netlify/functions/` | Función programada de conciliación. |
| `netlify/database/migrations/` | Migraciones SQL para Netlify; no contiene una segunda base. |
| `db/` | Copias equivalentes para aplicar migraciones manualmente o en una base local. |
| `scripts/`, `tests/` | Herramientas de mantenimiento y pruebas con proveedores simulados. |

Para cambiar contenido, editar `src/data/` y las traducciones correspondientes.
Contacto y URL base están en `src/lib/site.ts`; SEO, sitemap y robots se generan
desde la aplicación. En Test, `robots.txt` solicita a los buscadores no rastrear el sitio.
La integración anterior de Cloudbeds y el formulario de WhatsApp se conservan en
el código, pero `/reservar` utiliza el flujo directo de PostgreSQL + iCal + Tilopay.
Una conversación de WhatsApp no bloquea noches por sí sola.

## Estado y condiciones para lanzar

**Revisión local del 25 de diciembre de 2026.** En PostgreSQL 17, tres solicitudes
para el mismo domo y noches dieron una sola asignación. Si la retención vence
mientras la confirmación espera el bloqueo de la fila, se rechaza la confirmación.
En el navegador se probó un rechazo, un reintento y el retorno con proveedores
simulados. El correo de prueba se recibió en un servidor SMTP local.
El formulario envía el total y la moneda de la cotización. Después del despliegue,
quien tenga abierta la versión anterior debe recargar la página antes de continuar.

**Preparación de producción, 16 de noviembre de 2026:** se actualizaron Next.js
y su configuración ESLint a 16.4.5, Nodemailer a 10.6.0 y dependencias afectadas
de desarrollo. `npm audit fix` terminó sin vulnerabilidades conocidas. Referencia:
[actualización de seguridad de Next.js](https://nextjs.org/blog/november-2026-security-release).
Las verificaciones locales no demuestran que el comercio esté en modo real ni
que las migraciones, el respaldo programado y los correos funcionen en Netlify.
La conexión Neon disponible en esta revisión corresponde a otro proyecto;
no se consultó ni modificó su base para validar Macas Moon.

**Validación local anterior, 16 de noviembre de 2026:** 98 pruebas, lint,
TypeScript, compilación, auditoría de exposición sin hallazgos y comprobaciones
HTTP aisladas. Las pruebas utilizan PostgreSQL embebido y proveedores simulados;
no certifican el comercio publicado, entrega real de correo ni liquidación bancaria.
La simulación de concurrencia no reproduce todos los bloqueos de PostgreSQL remoto.

Los cuatro iCal privados respondieron y Gmail aceptó conexión/autenticación sin
enviar correos. Tilopay aceptó el login API sin crear enlaces ni cobros; eso no
comprueba el modo del comercio ni la llave API. Después del push a `main`, ejecutar
`npm run check:published` para validar el despliegue en `macasmoonglampings.com`.

Las migraciones **0009 y 0010 están preparadas localmente**; su aplicación remota
no está comprobada. La 0010 conserva identidades obtenidas del detalle autenticado
de cada enlace para verificar transacciones aunque ese detalle desaparezca con
HTTP 400/404. No reconstruye identidades de enlaces eliminados anteriormente.

**Pagos tardíos: gestión manual acordada.** Cuando se verifica un cobro aprobado
sin bloqueo vigente, se registra una incidencia en el panel. El administrador
revisa el cobro; las noches no se recuperan automáticamente.
El caso de una transacción aún no identificada al eliminar el enlace sigue pendiente
de validación: sin una identidad verificable no puede garantizarse una alerta de
cobro. No se han observado demoras superiores a cinco minutos de Tilopay en estas
pruebas ni se encontró una garantía pública sobre los pagos que siguen en proceso.
La documentación de [webhooks](https://tilopay.com/developers/api/webhooks) indica
un solo intento para compras y remite a soporte para el algoritmo de `orderHash`.
No se ha implementado una firma supuesta ni contactado al proveedor.

Pruebas de aceptación pendientes en un sitio aislado, con comercio en Test y fechas
acordadas: una reserva completa por cada domo, retorno, webhook,
confirmación, dos correos, iCal correcto, rechazo, abandono, pago durante el cierre,
pago tardío sin recuperar noches, enlaces antiguos/HTTP 400/`Just Once`, precios
especiales y total desactualizado, anulación, bloqueo parcial y resolución de
incidencias con historial. Probar también móvil, idiomas y billeteras habilitadas
por el comercio; la web no activa Apple Pay/Google Pay por sí sola.

Se añadieron condiciones y privacidad, aceptación registrada y política unificada
de noches confirmadas no reembolsables. La migración **0012** añade el registro de
aceptación; debe aplicarse si está pendiente al desplegar.
Los enlaces y el formulario de contacto por WhatsApp siguen disponibles.

Antes de ventas reales también faltan:

- Revisar el texto final de privacidad, impuestos y cargos antes de abrir ventas reales.
  Privacidad incluye la ubicación pública de Macas Moon Glamping como contacto del responsable.
- Mantener un responsable que atienda incidencias en el panel y revise los fallos
  del respaldo y del correo.
- Comprobar carga y recuperación ante caídas: los lotes de pagos y correos comparten
  plazo de ejecución y avanzan en paralelo. Comprobar el tiempo real de atención.
- Verificar retención de respaldos y restaurar una copia en una base aislada.
- Confirmar importación y reapertura de fechas en ambos anuncios de Airbnb y Expedia.
