import express from 'express';
import dotenv from 'dotenv';
import { db } from './src/models/index.js';

import { router } from './src/routes/index.js';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import morgan from 'morgan';
import iniciarResumenSemanalCron from './src/cron/resumenSemanalCron.js';
import { auditContextMiddleware } from './src/middlewares/auditContext.js';

dotenv.config();

const app = express();

app.use((req, res, next) => {
  console.log('🌐', req.method, req.originalUrl);
  next();
});

app.use(express.json());
app.use(cookieParser());
app.use(auditContextMiddleware);

app.use(
  cors({
    /*  origin: process.env.URL, */
    // origin: 'http://localhost:5173',
    origin: true,
    methods: 'GET,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: 'Content-Type',
    credentials: true,
  }),
);
// app.options(/.*/, cors());

// 🔐 RUTAS CON AUTENTICACIÓN
app.use('/', router);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// const uploadsPath = path.join(process.cwd(), 'uploads');
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));
app.use(
  '/reports',
  express.static(path.join(process.cwd(), 'public', 'reports')),
);

const PORT = process.env.SERVER_PORT || 3000;

process.on('SIGTERM', async () => {
  if (browserInstance) await browserInstance.close();
});

const startServer = async () => {
  try {
    // 🔹 Primero probar conexión
    await db.authenticate();
    console.log('✅ Conexión a la base de datos establecida correctamente.');

    // 🔹 Luego sincronizar modelos (sin borrar da    // await db.sync({ force: false });
    // La estructura se administra exclusivamente mediante migraciones versionadas.
    console.log('📦 Esquema gestionado mediante migraciones; arranque sin sync.');

    // ✅ INICIAR CRON
    /*  iniciarResumenSemanalCron();
    console.log('🕒 Cron resumen semanal iniciado.'); */

    // 🔹 Iniciar servidor Express
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error(
      '❌ Error al conectar o sincronizar la base de datos:',
      error,
    );
  }
};

/* app.use(morgan('dev')); */

startServer();
