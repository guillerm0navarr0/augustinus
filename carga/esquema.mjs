#!/usr/bin/env node
// Crea (o completa) las tablas en Neon. Se puede repetir: no borra nada.
import { entorno, necesito, crearNeon, aplicarEsquema } from '../herramientas/neon.mjs';

const env = entorno();
aplicarEsquema(crearNeon(necesito(env, 'NEON_URL', 'cadena de conexión de tu proyecto de Neon')))
  .catch(e => { console.error('\n✖ ' + e.message + '\n'); process.exit(1); });
