# KOLOS Producción

Segunda instalación independiente basada en el sistema operativo de Milenitas. Incluye acceso por roles, ventas, configurador visual, pedidos, alistamiento, seis estaciones de producción, trazabilidad, administración y PWA.

## Catálogo

Incluye 14 referencias Kolos visibles en las capturas compartidas: Chapola, Cafeto, Arriero, Sendero, Colino, Yarumo, Micelio, Comando, Agropecuario, Montaña, Potro, Don Kolos, Trocha y Nativa. Los valores configurados son precios base de referencia observados en el catálogo/capturas; deben confirmarse con Kolos antes de operar ventas reales. Las imágenes se recortaron de las capturas facilitadas, por lo que se recomienda sustituirlas por fotografías originales de alta resolución.

## Usuarios y roles

Se conservan los usuarios: `admin`, `ventas`, `produccion`, `corte`, `guarnicion`, `soladura`, `terminado`, `calidad` y `empaque`. En producción configura las nueve variables `INITIAL_*_PASSWORD` con contraseñas únicas de al menos 12 caracteres.

## Separación respecto a Milenitas

- La base de datos usa `kolos-data/` por defecto (o `DATA_DIR` si se configura).
- La sesión del navegador usa la clave `kolos_token`.
- La PWA usa el caché `kolos-shell-v3`.
- Debe desplegarse como un servicio y repositorio propios, con su propio volumen/base de datos. No conectes la instalación Kolos al mismo archivo de datos de Milenitas.

## Inicio local

```bash
npm start
```

Abrir `http://localhost:3000`. Para despliegue en Render, configura `NODE_ENV=production`, las nueve variables de contraseña y un disco persistente montado en `/var/data` con `DATA_DIR=/var/data`.
\n## Identidad de aplicación\n\nEl favicon `public/favicon.ico` y los iconos PWA `public/icons/icon-192.png` y `icon-512.png` son exclusivos de KOLOS. El manifiesto, los metadatos del navegador y la caché del service worker están configurados para KOLOS.\n