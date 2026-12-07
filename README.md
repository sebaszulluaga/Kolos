# Kolos — MVP de pedidos y trazabilidad de fabricación

Aplicación web Node.js + PWA para registrar calzado personalizado, alistar materiales y controlar estaciones de fabricación.

## Requisitos y ejecución local
- Node.js 18 o superior (Docker usa Node 22).
- Windows: doble clic en `INICIAR.bat`.
- Terminal: `npm start`.
- Abrir `http://localhost:3000`.

La base de datos local se crea en `data/db.json`. Haz una copia antes de actualizar el proyecto.

## Usuarios de demostración local
Solo para una instalación local nueva en modo desarrollo:
- Administrador: `admin` / `Admin2026!`
- Ventas: `ventas` / `Venta2026!`
- Producción: `produccion` / `Produccion2026!`
- Corte: `corte` / `Corte2026!`
- Guarnición: `guarnicion` / `Guarnicion2026!`
- Soladura: `soladura` / `Soladura2026!`
- Terminado: `terminado` / `Terminado2026!`
- Calidad: `calidad` / `Calidad2026!`
- Empaque: `empaque` / `Empaque2026!`

**No uses estas contraseñas en Internet.** Cambia las contraseñas antes de publicar. El script `node scripts/set-password.js usuario "NuevaClaveSeguraDe12+"` permite cambiar una contraseña en la base JSON existente. Detén el servidor antes de ejecutar el script.

## Perfiles
- **Ventas:** abre directamente el configurador visual. No recibe pedidos ni notificaciones en el bootstrap y el backend bloquea las consultas administrativas. Puede crear pedidos y editar su propio perfil.
- **Administrador:** dashboard, pedidos, detalle, historial, preparación de materiales, impresión y entrega.
- **Producción:** consulta pedidos, alista materiales y confirma el paso a Corte.
- **Trabajadores:** cada usuario ve las órdenes de su estación, inicia y finaliza la etapa asignada.

## Flujo de fabricación
Corte → Guarnición → Soladura / montaje → Terminado → Control de calidad → Empaque.
Cada transición registra fecha, hora, usuario y estación en el historial.

## Configurador y precios
Las imágenes de los modelos proceden de las referencias entregadas para el proyecto. Las imágenes SVG de cuero, suelas y cordones son ilustraciones de referencia. La vista previa cambia el modelo principal y presenta un resumen de opciones; no es un render 3D que recomponga todas las piezas del zapato.

Los precios son demostrativos y están definidos en `server.js` dentro de `CATALOG`. El backend vuelve a calcular el precio a partir de las opciones permitidas; no confía en el precio enviado por el navegador.

Entrega:
- Recogida en tienda: 3 días hábiles, gratis.
- Domicilio urbano Pereira: 4 días hábiles, gratis.
- Envío nacional: 6 días hábiles, $18.000 COP. Para el MVP se exige una confirmación de pago simulada; no existe pasarela bancaria.

La fecha se calcula en zona horaria America/Bogota y excluye sábados y domingos. No contempla festivos nacionales.

## Persistencia y concurrencia
La aplicación usa un archivo JSON (`DATA_DIR/db.json`) con escritura atómica. Es adecuado para una demostración MVP de **una sola instancia**. No escales a múltiples réplicas con este almacenamiento y no lo consideres una base de datos transaccional. Para operación comercial y concurrencia alta, migra a PostgreSQL y almacenamiento de archivos compartido.

Las sesiones viven en memoria del proceso: al reiniciar o redeplegar el servidor, los usuarios deberán iniciar sesión de nuevo. Los pedidos permanecen en el volumen persistente.

## Publicar en Railway (Docker + volumen persistente)
1. Sube el contenido de esta carpeta a un repositorio privado de GitHub. No subas `data/db.json`, `.env` ni contraseñas.
2. En Railway crea un proyecto desde ese repositorio. Se usa `Dockerfile` y `railway.json`.
3. En el servicio configura las variables de entorno:
   - `NODE_ENV=production`
   - `DATA_DIR=/var/data`
   - `INITIAL_ADMIN_PASSWORD`, `INITIAL_SALES_PASSWORD`, `INITIAL_PRODUCTION_PASSWORD` (mínimo 12 caracteres cada una).
   - Define también las contraseñas iniciales de operarios: `INITIAL_CUT_PASSWORD`, `INITIAL_STITCH_PASSWORD`, `INITIAL_ASSEMBLY_PASSWORD`, `INITIAL_FINISH_PASSWORD`, `INITIAL_QUALITY_PASSWORD`, `INITIAL_PACKING_PASSWORD` (mínimo 12 caracteres cada una).
4. Añade un **Volume** al servicio y móntalo exactamente en `/var/data`. El Dockerfile define ese directorio como volumen, pero debes confirmar el montaje persistente en Railway.
5. Despliega y espera que el health check `/api/health` responda `200`.
6. En Settings → Networking genera un dominio público HTTPS.
7. Prueba cada rol desde un navegador privado y un dispositivo diferente.

**Primera inicialización de producción:** las variables `INITIAL_*_PASSWORD` se usan al crear por primera vez `data/db.json`. Si el archivo ya existe, cambiar esas variables no cambia las contraseñas existentes. Para cambiarlas en una base existente, usa el script de cambio de contraseña con `DATA_DIR=/var/data` desde una consola del contenedor, con el servidor detenido o durante una ventana de mantenimiento.

## Despliegue con Render
Usa un servicio Docker desde el repositorio y un disco persistente montado en `/var/data`. Configura las mismas variables de entorno y el health check `/api/health`.

## PWA
La aplicación incluye `manifest.webmanifest`, iconos y Service Worker. Para instalarla en móviles debe servirse por HTTPS (localhost también es válido para desarrollo). Al actualizar recursos, incrementa `CACHE_NAME` en `public/sw.js` y los parámetros `?v=` en `public/index.html`.

## Seguridad y límites conocidos
- Contraseñas almacenadas con scrypt y comparación de hash en tiempo constante.
- Limitación básica de intentos de login por IP (en memoria y por instancia).
- Permisos verificados en el backend para operaciones sensibles.
- No hay integración de pagos, correo ni WhatsApp automático; WhatsApp abre un enlace preparado.
- No hay gestión completa de creación/desactivación/restablecimiento de usuarios desde la interfaz; las cuentas iniciales se crean por seed y las contraseñas se pueden cambiar mediante script.
- JSON no es apropiado para múltiples instancias ni para un negocio en operación sin migrar a PostgreSQL.
- Antes de manejar datos reales, configura copias de seguridad del volumen, política de privacidad, aviso de tratamiento de datos y revisa la seguridad del despliegue.

## Comprobaciones
Ejecuta `npm test` para pruebas automatizadas de autenticación, permisos, cálculo de precio, ciclo de producción y persistencia.
