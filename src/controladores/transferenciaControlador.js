const transferenciaServicio = require('../servicios/transferenciaServicio');

async function crearTransferencia(req, res) {
  try {
    const { modulo_solicitante, numTarjeta, nomCompleto, CVV, ctaDest, Monto } = req.body;

    if (!numTarjeta || !nomCompleto || !CVV || !ctaDest || Monto === undefined) {
      return res.status(400).json({
        error: 'Faltan campos obligatorios de DATOS_TRANS: numTarjeta, nomCompleto, CVV, ctaDest, Monto'
      });
    }

    const resultado = await transferenciaServicio.procesarTransferencia({
      modulo_solicitante,
      numTarjeta,
      nomCompleto,
      CVV,
      ctaDest,
      Monto
    });

    const statusHttp = resultado.edoTr === 'APROBADO' ? 201 : 422;
    return res.status(statusHttp).json(resultado);
  } catch (error) {
    console.error('Error al procesar transferencia:', error);
    return res.status(500).json({
      error: 'Error interno al procesar la transferencia',
      detalle: error.message
    });
  }
}

async function obtenerEstadoTransferencia(req, res) {
  try {
    const { noTr } = req.params;
    const transaccion = await transferenciaServicio.consultarEstadoTransaccion(noTr);

    if (!transaccion) {
      return res.status(404).json({
        error: `No se encontró ninguna transacción con noTr: ${noTr}`
      });
    }

    return res.json(transaccion);
  } catch (error) {
    console.error('Error al consultar estado de transferencia:', error);
    return res.status(500).json({
      error: 'Error interno al consultar el estado de la transacción'
    });
  }
}

module.exports = {
  crearTransferencia,
  obtenerEstadoTransferencia
};