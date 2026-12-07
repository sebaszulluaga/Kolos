# Publicación en Railway — Kolos

## Antes de publicar
- Repositorio GitHub privado con el contenido de `kolos-produccion`.
- No subir `data/db.json`, `.env` ni secretos. `.gitignore` ya los excluye.
- Tener listas nueve contraseñas únicas de 12 caracteres o más.

## Crear servicio
1. Railway → New Project → Deploy from GitHub Repo.
2. Seleccionar el repositorio. Railway detecta `railway.json` y `Dockerfile`.
3. En Variables, configurar `NODE_ENV=production` y `DATA_DIR=/var/data`.
4. Configurar `INITIAL_ADMIN_PASSWORD`, `INITIAL_SALES_PASSWORD`, `INITIAL_PRODUCTION_PASSWORD`, `INITIAL_CUT_PASSWORD`, `INITIAL_STITCH_PASSWORD`, `INITIAL_ASSEMBLY_PASSWORD`, `INITIAL_FINISH_PASSWORD`, `INITIAL_QUALITY_PASSWORD`, `INITIAL_PACKING_PASSWORD`. Todas deben tener al menos 12 caracteres.
5. En el servicio, crear un Volume y montarlo en `/var/data`. Sin ese volumen, los datos no están protegidos frente a recreaciones del contenedor.
6. Mantener una sola réplica/instancia porque el MVP usa JSON en disco y sesiones en memoria.
7. Deploy. Confirmar que `/api/health` responde HTTP 200.
8. Settings → Networking → Generate Domain.
9. Probar los nueve perfiles y crear un pedido de prueba.

## Credenciales
Los nombres de usuario son `admin`, `ventas`, `produccion`, `corte`, `guarnicion`, `soladura`, `terminado`, `calidad` y `empaque`. Las contraseñas serán exactamente las que se hayan configurado en las variables iniciales.

## Advertencias
- Las variables `INITIAL_*_PASSWORD` solo se aplican cuando se crea por primera vez `db.json`. En despliegues posteriores no rotan contraseñas existentes.
- El almacenamiento JSON es para un MVP de una instancia. No escales a varias réplicas. Para operación comercial, migra a PostgreSQL y almacenamiento compartido de fotos.
- Configura una política de backup del volumen desde Railway o descarga respaldos periódicos.
- No introduzcas datos reales de clientes sin revisar obligaciones de protección de datos personales aplicables en Colombia.
