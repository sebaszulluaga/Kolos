'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const [username, newPassword] = process.argv.slice(2);
if (!username || !newPassword || newPassword.length < 10) {
  console.error('Uso: node scripts/set-password.js <usuario> <nueva-clave-de-10-o-mas-caracteres>');
  process.exit(1);
}

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const dbFile = path.join(dataDir, 'db.json');
if (!fs.existsSync(dbFile)) {
  console.error(`No existe ${dbFile}. Inicia el servidor al menos una vez para crear la base de datos.`);
  process.exit(1);
}

const db = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
const user = db.users.find((item) => item.username.toLowerCase() === username.toLowerCase());
if (!user) {
  console.error(`No se encontró el usuario: ${username}`);
  process.exit(1);
}

const salt = crypto.randomBytes(16).toString('hex');
user.salt = salt;
user.passwordHash = crypto.scryptSync(newPassword, salt, 64).toString('hex');
const tempFile = `${dbFile}.tmp`;
fs.writeFileSync(tempFile, JSON.stringify(db, null, 2), 'utf8');
fs.renameSync(tempFile, dbFile);
console.log(`Contraseña actualizada para ${user.username}. Reinicia el servidor para invalidar sesiones existentes.`);
