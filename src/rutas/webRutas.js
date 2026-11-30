const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const router = express.Router();
const { pool } = require('../config/bd');

const uploadsDir = path.join(__dirname, '../../public/uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

function hashPassword(plain) {
  return crypto.createHash('sha256').update(String(plain)).digest('hex');
}

// 1. Registrar nueva solicitud de apertura con contraseña
router.post('/apertura', async (req, res) => {
  const {
    nombre,
    curp,
    correo,
    telefono,
    password,
    monto_inicial,
    tipo_solicitud,
    documento_nombre,
    documento_base64
  } = req.body;

  if (!nombre || !curp || !correo || !password || monto_inicial === undefined) {
    return res.status(400).json({ error: 'Completa todos los campos obligatorios, incluida tu contraseña.' });
  }

  if (String(password).length < 6) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const passHash = hashPassword(password);
    const [resCliente] = await conn.query(
      'INSERT INTO cliente (nombre, curp, correo, telefono, password_hash) VALUES (?, ?, ?, ?, ?)',
      [nombre.trim(), curp.trim().toUpperCase(), correo.trim(), telefono || '', passHash]
    );
    const idCliente = resCliente.insertId;

    const numCuenta = `CTA-${Math.floor(100000 + Math.random() * 900000)}`;
    const saldoInicial = Number(monto_inicial);
    const [resCuenta] = await conn.query(
      "INSERT INTO cuenta_bancaria (id_cliente, numero_cuenta, saldo, estatus, fecha_apertura) VALUES (?, ?, ?, 'PENDIENTE', CURDATE())",
      [idCliente, numCuenta, saldoInicial]
    );
    const idCuenta = resCuenta.insertId;

    let rutaDocumento = null;
    const nombreOriginal = documento_nombre || 'INE_Documento.pdf';
    if (documento_base64 && documento_base64.includes(',')) {
      const base64Data = documento_base64.split(',')[1];
      const ext = path.extname(nombreOriginal) || '.png';
      const fileName = `ID_CTA_${idCuenta}_${Date.now()}${ext}`;
      fs.writeFileSync(path.join(uploadsDir, fileName), Buffer.from(base64Data, 'base64'));
      rutaDocumento = `/uploads/${fileName}`;
    }

    const numTarjeta = `4509${Math.floor(100000000000 + Math.random() * 900000000000)}`;
    const cvv = String(Math.floor(100 + Math.random() * 900));
    await conn.query(
      "INSERT INTO tarjeta (id_cuenta, numero_tarjeta, cvv, fecha_emision, estatus) VALUES (?, ?, ?, CURDATE(), 'INACTIVA')",
      [idCuenta, numTarjeta, cvv]
    );

    await conn.commit();

    const folioSolicitud = `SOL-2026-${String(idCuenta).padStart(4, '0')}`;
    const hoy = new Date().toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });

    res.status(201).json({
      id_cuenta: idCuenta,
      folio_solicitud: folioSolicitud,
      nombre: nombre.trim(),
      curp: curp.trim().toUpperCase(),
      correo: correo.trim(),
      numero_cuenta: numCuenta,
      saldo_inicial: saldoInicial,
      tipo_solicitud: tipo_solicitud || (saldoInicial >= 10000 ? 'Cuenta Especial' : 'Cuenta Estándar'),
      numero_tarjeta: numTarjeta,
      cvv,
      estatus: 'PENDIENTE',
      documento_nombre: nombreOriginal,
      documento_url: rutaDocumento,
      fecha_alta: hoy
    });
  } catch (error) {
    await conn.rollback();
    console.error('Error en apertura de cuenta:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'Ya existe un cliente registrado con esa CURP o correo.' });
    }
    res.status(500).json({ error: 'Error interno al registrar la solicitud.' });
  } finally {
    conn.release();
  }
});

// 2. Acceso del Cliente (Correo Electrónico + Contraseña)
router.post('/cliente/acceso', async (req, res) => {
  const { correo, password } = req.body;

  if (!correo || !password) {
    return res.status(400).json({ error: 'Ingresa tu correo electrónico y contraseña.' });
  }

  try {
    const passHash = hashPassword(password);
    const [cuentas] = await pool.query(`
      SELECT 
        cb.id_cuenta,
        c.nombre,
        c.curp,
        c.correo,
        c.password_hash,
        cb.numero_cuenta,
        cb.saldo,
        cb.estatus,
        cb.fecha_apertura
      FROM cuenta_bancaria cb
      INNER JOIN cliente c ON cb.id_cliente = c.id_cliente
      WHERE LOWER(c.correo) = LOWER(?)
      ORDER BY cb.id_cuenta DESC
      LIMIT 1
    `, [correo.trim()]);

    if (cuentas.length === 0 || !cuentas[0].password_hash || cuentas[0].password_hash !== passHash) {
      return res.status(401).json({ error: 'Correo electrónico o contraseña incorrectos.' });
    }

    const cta = cuentas[0];
    const [tarjetas] = await pool.query(
      'SELECT numero_tarjeta, cvv, estatus FROM tarjeta WHERE id_cuenta = ? ORDER BY id_tarjeta ASC',
      [cta.id_cuenta]
    );

    const folioSolicitud = `SOL-2026-${String(cta.id_cuenta).padStart(4, '0')}`;
    const fechaFormateada = cta.fecha_apertura
      ? new Date(cta.fecha_apertura).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })
      : '-';

    res.json({
      id_cuenta: cta.id_cuenta,
      folio_solicitud: folioSolicitud,
      nombre: cta.nombre,
      curp: cta.curp,
      correo: cta.correo,
      numero_cuenta: cta.numero_cuenta,
      saldo_inicial: Number(cta.saldo),
      tipo_solicitud: Number(cta.saldo) >= 10000 ? 'Cuenta Especial' : 'Cuenta Estándar',
      estatus: cta.estatus,
      fecha_alta: fechaFormateada,
      numero_tarjeta: tarjetas[0]?.numero_tarjeta || '',
      cvv: tarjetas[0]?.cvv || '',
      tarjetas
    });
  } catch (error) {
    console.error('Error en acceso de cliente:', error);
    res.status(500).json({ error: 'Error al verificar las credenciales.' });
  }
});

// 3. Consultar estatus por id_cuenta (solo para refrescar una sesión ya abierta en pantalla)
router.get('/cliente/estado/:idCuenta', async (req, res) => {
  const { idCuenta } = req.params;
  try {
    const [cuentas] = await pool.query(`
      SELECT 
        cb.id_cuenta,
        c.nombre,
        c.curp,
        c.correo,
        cb.numero_cuenta,
        cb.saldo,
        cb.estatus,
        cb.fecha_apertura
      FROM cuenta_bancaria cb
      INNER JOIN cliente c ON cb.id_cliente = c.id_cliente
      WHERE cb.id_cuenta = ?
    `, [idCuenta]);

    if (cuentas.length === 0) return res.status(404).json({ error: 'Cuenta no encontrada.' });

    const cta = cuentas[0];
    const [tarjetas] = await pool.query(
      'SELECT numero_tarjeta, cvv, estatus FROM tarjeta WHERE id_cuenta = ? ORDER BY id_tarjeta ASC',
      [cta.id_cuenta]
    );

    const folioSolicitud = `SOL-2026-${String(cta.id_cuenta).padStart(4, '0')}`;
    const fechaFormateada = cta.fecha_apertura
      ? new Date(cta.fecha_apertura).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })
      : '-';

    res.json({
      id_cuenta: cta.id_cuenta,
      folio_solicitud: folioSolicitud,
      nombre: cta.nombre,
      curp: cta.curp,
      correo: cta.correo,
      numero_cuenta: cta.numero_cuenta,
      saldo_inicial: Number(cta.saldo),
      tipo_solicitud: Number(cta.saldo) >= 10000 ? 'Cuenta Especial' : 'Cuenta Estándar',
      estatus: cta.estatus,
      fecha_alta: fechaFormateada,
      numero_tarjeta: tarjetas[0]?.numero_tarjeta || '',
      cvv: tarjetas[0]?.cvv || '',
      tarjetas
    });
  } catch (error) {
    res.status(500).json({ error: 'Error al consultar estatus.' });
  }
});

// 4. Obtener archivo de identificación guardado en disco para el visor ejecutivo
router.get('/solicitudes/:idCuenta/documento', (req, res) => {
  const { idCuenta } = req.params;
  try {
    const archivos = fs.readdirSync(uploadsDir);
    const encontrado = archivos.find(f => f.startsWith(`ID_CTA_${idCuenta}_`));
    if (!encontrado) {
      return res.json({ url: null, nombre: null });
    }
    res.json({ url: `/uploads/${encontrado}`, nombre: encontrado });
  } catch {
    res.json({ url: null, nombre: null });
  }
});

// 5. Aprobar o Rechazar solicitud desde la Bandeja de Validación
router.post('/solicitudes/:idCuenta/dictamen', async (req, res) => {
  const { idCuenta } = req.params;
  const { accion } = req.body;

  if (!['APROBAR', 'RECHAZAR'].includes(accion)) {
    return res.status(400).json({ error: 'Acción no válida.' });
  }

  const nuevoEstatusCuenta = accion === 'APROBAR' ? 'ACTIVA' : 'RECHAZADA';
  const nuevoEstatusTarjeta = accion === 'APROBAR' ? 'ACTIVA' : 'BLOQUEADA';

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.query('UPDATE cuenta_bancaria SET estatus = ? WHERE id_cuenta = ?', [nuevoEstatusCuenta, idCuenta]);
    await conn.query('UPDATE tarjeta SET estatus = ? WHERE id_cuenta = ?', [nuevoEstatusTarjeta, idCuenta]);

    await conn.commit();
    res.json({
      estatus_cuenta: nuevoEstatusCuenta,
      estatus_tarjeta: nuevoEstatusTarjeta
    });
  } catch (error) {
    await conn.rollback();
    console.error('Error al dictaminar solicitud:', error);
    res.status(500).json({ error: 'No se pudo actualizar el estatus de la solicitud.' });
  } finally {
    conn.release();
  }
});

// 6. Emitir tarjeta digital adicional para una cuenta activa
router.post('/cuentas/:idCuenta/tarjetas', async (req, res) => {
  const { idCuenta } = req.params;

  try {
    const [cuentas] = await pool.query(
      'SELECT id_cuenta, numero_cuenta, estatus FROM cuenta_bancaria WHERE id_cuenta = ?',
      [idCuenta]
    );

    if (cuentas.length === 0) return res.status(404).json({ error: 'La cuenta bancaria no existe.' });
    if (cuentas[0].estatus !== 'ACTIVA') {
      return res.status(400).json({ error: 'Solo se pueden emitir tarjetas adicionales en cuentas activas.' });
    }

    const numTarjeta = `4509${Math.floor(100000000000 + Math.random() * 900000000000)}`;
    const cvv = String(Math.floor(100 + Math.random() * 900));

    await pool.query(
      "INSERT INTO tarjeta (id_cuenta, numero_tarjeta, cvv, fecha_emision, estatus) VALUES (?, ?, ?, CURDATE(), 'ACTIVA')",
      [idCuenta, numTarjeta, cvv]
    );

    res.status(201).json({
      id_cuenta: Number(idCuenta),
      numero_cuenta: cuentas[0].numero_cuenta,
      numero_tarjeta: numTarjeta,
      cvv,
      estatus: 'ACTIVA'
    });
  } catch (error) {
    console.error('Error al emitir tarjeta adicional:', error);
    res.status(500).json({ error: 'No se pudo emitir la tarjeta digital adicional.' });
  }
});

// 7. Listar clientes, cuentas y tarjetas
router.get('/cuentas', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT 
        cb.id_cuenta,
        c.nombre,
        c.curp,
        c.correo,
        cb.numero_cuenta,
        cb.saldo,
        cb.estatus AS estatus_cuenta,
        cb.fecha_apertura,
        t.numero_tarjeta,
        t.cvv,
        t.estatus AS estatus_tarjeta
      FROM cuenta_bancaria cb
      INNER JOIN cliente c ON cb.id_cliente = c.id_cliente
      LEFT JOIN tarjeta t ON cb.id_cuenta = t.id_cuenta
      ORDER BY cb.id_cuenta DESC, t.id_tarjeta ASC
    `);
    res.json(rows);
  } catch (error) {
    console.error('Error consultando cuentas:', error);
    res.status(500).json({ error: 'Error al consultar cuentas.' });
  }
});

// 8. Listar últimas transacciones
router.get('/transacciones', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT 
        tt.id_transaccion,
        tt.no_transaccion,
        tt.modulo_solicitante,
        tt.monto,
        tt.estado,
        tt.folio_comprobante,
        tt.fecha_hora AS fecha_transaccion,
        c.nombre AS titular_origen,
        cb_dest.numero_cuenta AS cuenta_destino
      FROM transaccion_transferencia tt
      LEFT JOIN tarjeta t ON tt.id_tarjeta_origen = t.id_tarjeta
      LEFT JOIN cuenta_bancaria cb_orig ON t.id_cuenta = cb_orig.id_cuenta
      LEFT JOIN cliente c ON cb_orig.id_cliente = c.id_cliente
      LEFT JOIN cuenta_bancaria cb_dest ON tt.id_cuenta_destino = cb_dest.id_cuenta
      ORDER BY tt.id_transaccion DESC
      LIMIT 30
    `);
    res.json(rows);
  } catch (error) {
    console.error('Error consultando transacciones:', error);
    res.status(500).json({ error: 'Error al consultar transacciones.' });
  }
});

module.exports = router;