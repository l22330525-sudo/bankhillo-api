const { pool } = require('../config/bd');

// Mapa automático: Cuenta Destino (según # de equipo) -> Módulo Solicitante
const CUENTAS_MODULOS = {
  'CTA-0003': 'REST', // Equipo 3 - Restaurante
  'CTA-0005': 'RSV',  // Equipo 5 - Reservaciones
  'CTA-0007': 'CAS',  // Equipo 7 - Casino
  'CTA-0008': 'TOUR', // Equipo 8 - Tours
  'CTA-0011': 'CHK',  // Equipo 11 - Check-In
  'CTA-0012': 'SOUV'  // Equipo 12 - Souvenir
};

function generarFolio(prefijo) {
  const ahora = new Date();
  const fecha = ahora.toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.floor(1000 + Math.random() * 9000);
  return `${prefijo}-${fecha}-${random}`;
}

function identificarModulo(moduloSolicitante, ctaDest) {
  if (moduloSolicitante) {
    return String(moduloSolicitante).trim().toUpperCase();
  }
  const cuentaNormalizada = ctaDest ? String(ctaDest).trim().toUpperCase() : '';
  return CUENTAS_MODULOS[cuentaNormalizada] || 'EXT';
}

async function obtenerCodigoRechazo(connection, clave) {
  const [rows] = await connection.query(
    'SELECT id_codigo_rechazo, codigo, descripcion FROM codigo_rechazo WHERE codigo = ? LIMIT 1',
    [clave]
  );
  return rows[0] || { id_codigo_rechazo: null, codigo: clave, descripcion: 'Operación rechazada' };
}


// Notificación saliente hacia todos los módulos externos
async function notificarModuloSolicitante(modulo, payloadEdoTrans) {
  const urlsPorModulo = {
    REST: process.env.URL_EDO_TRANS_REST,
    RSV: process.env.URL_EDO_TRANS_RSV,
    CAS: process.env.URL_EDO_TRANS_CAS,
    TOUR: process.env.URL_EDO_TRANS_TOUR,
    CHK: process.env.URL_EDO_TRANS_CHK,
    SOUV: process.env.URL_EDO_TRANS_SOUV
  };

  const urlDestino = urlsPorModulo[modulo];
  if (!urlDestino) return;

  const headers = { 'Content-Type': 'application/json' };
  if (modulo === 'REST' && process.env.BANCO_WEBHOOK_KEY) {
    headers['X-Banco-Webhook-Key'] = process.env.BANCO_WEBHOOK_KEY;
  }

  try {
    const respuesta = await fetch(urlDestino, {
      method: 'POST',
      headers,
      body: JSON.stringify(payloadEdoTrans)
    });
    console.log(`[EDO_TRANS -> ${modulo}] Enviado a ${urlDestino} | Status: ${respuesta.status}`);
  } catch (error) {
    console.warn(`[EDO_TRANS -> ${modulo}] Aviso: no se pudo contactar a ${urlDestino} (${error.message})`);
  }
}

async function procesarTransferencia(datos) {
  const { modulo_solicitante, numTarjeta, nomCompleto, CVV, ctaDest, Monto } = datos;
  const montoNumerico = Number(Monto);
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const noTr = generarFolio('TRX');
    const modulo = identificarModulo(modulo_solicitante, ctaDest);

    // 1. Buscar tarjeta + cuenta origen + titular
    const [tarjetas] = await connection.query(
      `SELECT 
         t.id_tarjeta, t.numero_tarjeta, t.cvv, t.estatus AS estatus_tarjeta,
         c.id_cuenta AS id_cuenta_origen, c.numero_cuenta AS cuenta_origen, c.saldo, c.estatus AS estatus_cuenta,
         cl.nombre AS nombre_titular
       FROM tarjeta t
       INNER JOIN cuenta_bancaria c ON t.id_cuenta = c.id_cuenta
       INNER JOIN cliente cl ON c.id_cliente = cl.id_cliente
       WHERE t.numero_tarjeta = ?
       FOR UPDATE`,
      [numTarjeta]
    );

    // 2. Buscar cuenta destino (incluyendo saldo para movimientos)
    const [cuentasDest] = await connection.query(
      `SELECT id_cuenta, numero_cuenta, saldo, estatus
       FROM cuenta_bancaria
       WHERE numero_cuenta = ?
       FOR UPDATE`,
      [ctaDest]
    );

    const tarjetaOrigen = tarjetas[0];
    const cuentaDestino = cuentasDest[0];

    // Validaciones de negocio
    let codigoRechazo = null;

    if (!tarjetaOrigen || tarjetaOrigen.estatus_tarjeta.toUpperCase() !== 'ACTIVA' || tarjetaOrigen.estatus_cuenta.toUpperCase() !== 'ACTIVA') {
      codigoRechazo = await obtenerCodigoRechazo(connection, 'TARJETA_INVALIDA');
    } else if (String(tarjetaOrigen.cvv).trim() !== String(CVV).trim()) {
      codigoRechazo = await obtenerCodigoRechazo(connection, 'CVV_INCORRECTO');
    } else if (tarjetaOrigen.nombre_titular.trim().toLowerCase() !== String(nomCompleto).trim().toLowerCase()) {
      codigoRechazo = await obtenerCodigoRechazo(connection, 'TITULAR_NO_COINCIDE');
    } else if (!cuentaDestino || cuentaDestino.estatus.toUpperCase() !== 'ACTIVA') {
      codigoRechazo = await obtenerCodigoRechazo(connection, 'CUENTA_DESTINO_INVALIDA');
    } else if (tarjetaOrigen.id_cuenta_origen === cuentaDestino.id_cuenta) {
      codigoRechazo = await obtenerCodigoRechazo(connection, 'MISMA_CUENTA');
    } else if (isNaN(montoNumerico) || montoNumerico <= 0) {
      codigoRechazo = await obtenerCodigoRechazo(connection, 'MONTO_INVALIDO');
    } else if (Number(tarjetaOrigen.saldo) < montoNumerico) {
      codigoRechazo = await obtenerCodigoRechazo(connection, 'SALDO_INSUFICIENTE');
    }

    // Si hay rechazo: registrar transacción RECHAZADO y devolver EDO_TRANS
    if (codigoRechazo) {
      const [resTrans] = await connection.query(
        `INSERT INTO transaccion_transferencia 
         (no_transaccion, id_tarjeta_origen, id_cuenta_destino, id_codigo_rechazo, modulo_solicitante, monto, estado, fecha_hora, folio_comprobante)
         VALUES (?, ?, ?, ?, ?, ?, 'RECHAZADO', NOW(), NULL)`,
        [
          noTr,
          tarjetaOrigen ? tarjetaOrigen.id_tarjeta : null,
          cuentaDestino ? cuentaDestino.id_cuenta : null,
          codigoRechazo.id_codigo_rechazo,
          modulo,
          isNaN(montoNumerico) ? 0 : montoNumerico
        ]
      );

      const [transCreada] = await connection.query(
        'SELECT no_transaccion, estado, monto, fecha_hora FROM transaccion_transferencia WHERE id_transaccion = ?',
        [resTrans.insertId]
      );

      await connection.commit();

      const payloadNotificacion = {
        noTr: transCreada[0].no_transaccion,
        edoTr: 'RECHAZADO',
        Monto: Number(transCreada[0].monto),
        Fecha: new Date(transCreada[0].fecha_hora).toISOString()
      };

      await notificarModuloSolicitante(modulo, payloadNotificacion);

      return {
        ...payloadNotificacion,
        motivo_rechazo: {
          codigo: codigoRechazo.codigo,
          descripcion: codigoRechazo.descripcion
        }
      };
    }

    // 3. Si todo es válido: calcular saldos anteriores y posteriores
    const saldoAnteriorOrigen = Number(tarjetaOrigen.saldo);
    const saldoPosteriorOrigen = Number((saldoAnteriorOrigen - montoNumerico).toFixed(2));

    const saldoAnteriorDestino = Number(cuentaDestino.saldo);
    const saldoPosteriorDestino = Number((saldoAnteriorDestino + montoNumerico).toFixed(2));

    const folioComprobante = generarFolio('TB001');

    // 4. Registrar transacción APROBADO con su folio_comprobante
    const [resTrans] = await connection.query(
      `INSERT INTO transaccion_transferencia 
       (no_transaccion, id_tarjeta_origen, id_cuenta_destino, id_codigo_rechazo, modulo_solicitante, monto, estado, fecha_hora, folio_comprobante)
       VALUES (?, ?, ?, NULL, ?, ?, 'APROBADO', NOW(), ?)`,
      [noTr, tarjetaOrigen.id_tarjeta, cuentaDestino.id_cuenta, modulo, montoNumerico, folioComprobante]
    );
    const idTransaccion = resTrans.insertId;

    // 5. Actualizar saldos en cuenta_bancaria
    await connection.query(
      'UPDATE cuenta_bancaria SET saldo = ? WHERE id_cuenta = ?',
      [saldoPosteriorOrigen, tarjetaOrigen.id_cuenta_origen]
    );
    await connection.query(
      'UPDATE cuenta_bancaria SET saldo = ? WHERE id_cuenta = ?',
      [saldoPosteriorDestino, cuentaDestino.id_cuenta]
    );

    // 6. Registrar movimientos contables (CARGO con id_tarjeta y ABONO con id_tarjeta = NULL)
    await connection.query(
      `INSERT INTO movimiento_transferencia 
       (id_transaccion, id_cuenta, id_tarjeta, tipo_movimiento, monto, saldo_anterior, saldo_posterior, fecha_hora)
       VALUES (?, ?, ?, 'CARGO', ?, ?, ?, NOW())`,
      [
        idTransaccion,
        tarjetaOrigen.id_cuenta_origen,
        tarjetaOrigen.id_tarjeta,
        montoNumerico,
        saldoAnteriorOrigen,
        saldoPosteriorOrigen
      ]
    );

    await connection.query(
      `INSERT INTO movimiento_transferencia 
       (id_transaccion, id_cuenta, id_tarjeta, tipo_movimiento, monto, saldo_anterior, saldo_posterior, fecha_hora)
       VALUES (?, ?, NULL, 'ABONO', ?, ?, ?, NOW())`,
      [
        idTransaccion,
        cuentaDestino.id_cuenta,
        montoNumerico,
        saldoAnteriorDestino,
        saldoPosteriorDestino
      ]
    );

    const [transFinal] = await connection.query(
      'SELECT no_transaccion, estado, monto, fecha_hora, folio_comprobante FROM transaccion_transferencia WHERE id_transaccion = ?',
      [idTransaccion]
    );

    await connection.commit();

    const payloadNotificacion = {
      noTr: transFinal[0].no_transaccion,
      edoTr: 'APROBADO',
      Monto: Number(transFinal[0].monto),
      Fecha: new Date(transFinal[0].fecha_hora).toISOString()
    };

    await notificarModuloSolicitante(modulo, payloadNotificacion);

    // Respuesta con formato EDO_TRANS de tu matriz
    return {
      ...payloadNotificacion,
      folio_comprobante: transFinal[0].folio_comprobante
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function consultarEstadoTransaccion(noTr) {
  const [rows] = await pool.query(
    `SELECT 
       t.no_transaccion AS noTr,
       t.estado AS edoTr,
       t.monto AS Monto,
       t.fecha_hora AS Fecha,
       t.folio_comprobante,
       cr.codigo AS codigo_rechazo,
       cr.descripcion AS descripcion_rechazo
     FROM transaccion_transferencia t
     LEFT JOIN codigo_rechazo cr ON t.id_codigo_rechazo = cr.id_codigo_rechazo
     WHERE t.no_transaccion = ?
     LIMIT 1`,
    [noTr]
  );

  return rows[0] || null;
}

module.exports = {
  procesarTransferencia,
  consultarEstadoTransaccion
};