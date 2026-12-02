#!/usr/bin/env node
// Ejecuta las pruebas de la carpeta pruebas/ (archivos *.test.mjs o *.test.js) con el ejecutor de Node.
import { readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'pruebas');
const pruebas = existsSync(dir) ? readdirSync(dir).filter(n => /\.test\.(mjs|cjs|js)$/.test(n)).map(n => join(dir, n)) : [];
if (!pruebas.length) { console.log('Sin pruebas en pruebas/ todavía.'); process.exit(0); }
const r = spawnSync(process.execPath, ['--test', ...pruebas], { stdio: 'inherit' });
process.exit(r.status ?? 1);
