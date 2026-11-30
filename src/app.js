const express = require('express');
const path = require('path');
const swaggerUi = require('swagger-ui-express');
const swaggerDocument = require('./config/swagger');
require('dotenv').config();
const { pool, testConnection } = require('./config/bd');
const transferenciaRutas = require('./rutas/transferenciaRutas');
const webRutas = require('./rutas/webRutas');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

// Documentación interactiva Swagger
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));

// Rutas de integración del módulo de Transferencias (EQ1 - BCO)
app.use('/api/transferencias', transferenciaRutas);
app.use('/DATOS_TRANS', transferenciaRutas);
app.use('/api/DATOS_TRANS', transferenciaRutas);

// Rutas para las pantallas web de Bankhillo
app.use('/api/web', webRutas);

app.get('/health', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT 1 AS ok');
    res.json({
      status: 'ok',
      database: process.env.DB_NAME,
      dbCheck: rows[0].ok === 1
    });
  } catch (error) {
    console.error('Error en /health:', error);
    res.status(500).json({
      status: 'error',
      message: 'No se pudo conectar a la base de datos'
    });
  }
});

async function startServer() {
  try {
    await testConnection();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Servidor corriendo en http://localhost:${PORT}`);
      console.log(`Documentación Swagger en http://localhost:${PORT}/api-docs`);
    });
  } catch (error) {
    console.error('Error al iniciar el servidor por conexión a BD:', error.message);
    process.exit(1);
  }
}

startServer();