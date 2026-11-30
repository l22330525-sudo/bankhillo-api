const express = require('express');
const router = express.Router();
const transferenciaControlador = require('../controladores/transferenciaControlador');

// Interfaz 1: DATOS_TRANS (Recibe solicitud y responde con EDO_TRANS)
router.post('/', transferenciaControlador.crearTransferencia);

// Interfaz 2: EDO_TRANS (Consulta estado por número de transacción)
router.get('/:noTr', transferenciaControlador.obtenerEstadoTransferencia);

module.exports = router;