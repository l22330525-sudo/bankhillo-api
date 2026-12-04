let ultimaCuentaCreada = null;
let ultimaTransaccion = null;
let cuentasMonitorCache = [];
let transaccionesMonitorCache = [];
let transaccionesFiltradasCache = [];
let paginaActualTrans = 1;
const TRANS_POR_PAGINA = 30;
let docArchivoBase64 = null;
let docArchivoNombre = 'INE_Documento.pdf';
let mostrarNumeroTarjetaCompleto = false;
const documentosPorCuenta = JSON.parse(localStorage.getItem('bankhillo_docs') || '{}');

// Credenciales de acceso ejecutivo
const EJECUTIVO_USER = 'admin';
const EJECUTIVO_PASS = 'bankhillo2026';

function guardarDocumentoLocal(idCuenta, nombre, url) {
  documentosPorCuenta[idCuenta] = { nombre, url };
  localStorage.setItem('bankhillo_docs', JSON.stringify(documentosPorCuenta));
}

function enmascararTarjeta(num) {
  const limpio = String(num || '').replace(/\s+/g, '');
  if (limpio.length < 8) return limpio;
  return `${limpio.slice(0, 4)} •••• •••• ${limpio.slice(-4)}`;
}

function formatearTarjetaCompleta(num) {
  const limpio = String(num || '').replace(/\s+/g, '');
  return limpio.replace(/(.{4})/g, '$1 ').trim();
}

function actualizarDisplayTarjetaPrincipal() {
  if (!ultimaCuentaCreada) return;
  const num = ultimaCuentaCreada.numero_tarjeta || '';
  document.getElementById('vcNumero').textContent = mostrarNumeroTarjetaCompleto
    ? formatearTarjetaCompleta(num)
    : enmascararTarjeta(num);
  document.getElementById('txtToggleNumero').textContent = mostrarNumeroTarjetaCompleto
    ? 'Ocultar número'
    : 'Mostrar número';
}

function alternarVisibilidadTarjeta() {
  mostrarNumeroTarjetaCompleto = !mostrarNumeroTarjetaCompleto;
  actualizarDisplayTarjetaPrincipal();
  renderizarTarjetasDeCuenta();
}

function formatoMoneda(val) {
  return `$${Number(val || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;
}

// Verificar estado del servicio
async function verificarConexion() {
  try {
    const res = await fetch('/health');
    const data = await res.json();
    if (data.status === 'ok') {
      document.getElementById('statusDot').classList.remove('offline');
      document.getElementById('statusText').textContent = 'Servicio En Línea';
    }
  } catch {
    document.getElementById('statusDot').classList.add('offline');
    document.getElementById('statusText').textContent = 'Servicio No Disponible';
  }
}

// Sesión Ejecutiva para Monitor de Operaciones
function iniciarSesionEjecutivo(e) {
  e.preventDefault();
  const user = document.getElementById('loginUsuario').value.trim();
  const pass = document.getElementById('loginPassword').value.trim();

  if (user === EJECUTIVO_USER && pass === EJECUTIVO_PASS) {
    sessionStorage.setItem('bankhillo_admin', '1');
    document.getElementById('loginError').classList.add('hidden');
    document.getElementById('monitor-login').classList.add('hidden');
    document.getElementById('monitor-contenido').classList.remove('hidden');
    cargarMonitor();
  } else {
    document.getElementById('loginError').classList.remove('hidden');
  }
}

function cerrarSesionEjecutivo() {
  sessionStorage.removeItem('bankhillo_admin');
  document.getElementById('loginPassword').value = '';
  document.getElementById('monitor-contenido').classList.add('hidden');
  document.getElementById('monitor-login').classList.remove('hidden');
}

// Navegación entre vistas principales
function cambiarVista(vista, btn) {
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');

  document.getElementById('vista-apertura').classList.add('hidden');
  document.getElementById('vista-pasarela').classList.add('hidden');
  document.getElementById('vista-monitor').classList.add('hidden');
  document.getElementById(`vista-${vista}`).classList.remove('hidden');

  const topbar = document.getElementById('topbar');
  const logo = document.getElementById('brandLogo');
  const title = document.getElementById('brandTitle');
  const sub = document.getElementById('brandSub');

  if (vista === 'pasarela') {
    topbar.classList.add('dark-mode');
    logo.textContent = 'BH';
    title.textContent = 'Pasarela Bancaria · Bankhillo';
    sub.textContent = 'Pagos y Transferencias Electrónicas';
  } else {
    topbar.classList.remove('dark-mode');
    logo.textContent = 'B';
    title.textContent = 'Bankhillo';
    sub.textContent = 'Banca Digital · Servicios Financieros';
  }

  if (vista === 'apertura' && ultimaCuentaCreada && ultimaCuentaCreada.id_cuenta) {
    verificarEstadoSolicitudActual(true);
  }

  if (vista === 'monitor') {
    const autenticado = sessionStorage.getItem('bankhillo_admin') === '1';
    if (autenticado) {
      document.getElementById('monitor-login').classList.add('hidden');
      document.getElementById('monitor-contenido').classList.remove('hidden');
      cargarMonitor();
    } else {
      document.getElementById('monitor-contenido').classList.add('hidden');
      document.getElementById('monitor-login').classList.remove('hidden');
    }
  }
}

// Navegación pasos Apertura y Acceso Cliente
function irPasoApertura(paso) {
  document.getElementById('ap-acceso-cliente').classList.add('hidden');
  [1, 2, 3].forEach(n => {
    document.getElementById(`ap-paso-${n}`).classList.add('hidden');
    document.getElementById(`step-ap-${n}`).classList.remove('active');
  });
  document.getElementById(`ap-paso-${paso}`).classList.remove('hidden');
  document.getElementById(`step-ap-${paso}`).classList.add('active');
}

function cerrarSesionCliente() {
  ultimaCuentaCreada = null;
  mostrarNumeroTarjetaCompleto = false;
  document.getElementById('cliLoginPassword').value = '';
  irPasoApertura(1);
}

function mostrarAccesoCliente() {
  [1, 2, 3].forEach(n => {
    document.getElementById(`ap-paso-${n}`).classList.add('hidden');
    document.getElementById(`step-ap-${n}`).classList.remove('active');
  });
  document.getElementById('cliLoginError').classList.add('hidden');
  document.getElementById('cliLoginPassword').value = '';
  if (ultimaCuentaCreada) {
    document.getElementById('cliLoginCorreo').value = ultimaCuentaCreada.correo || '';
  }
  document.getElementById('ap-acceso-cliente').classList.remove('hidden');
}

function aplicarVistaSegunEstatusCliente(cuentaData) {
  ultimaCuentaCreada = cuentaData;
  mostrarNumeroTarjetaCompleto = false;

  if (cuentaData.estatus === 'ACTIVA') {
    actualizarDisplayTarjetaPrincipal();
    document.getElementById('vcTitular').textContent = cuentaData.nombre;
    document.getElementById('vcCvv').textContent = cuentaData.cvv;
    document.getElementById('vcCuenta').textContent = cuentaData.numero_cuenta;
    document.getElementById('vcSaldo').textContent = formatoMoneda(cuentaData.saldo_inicial);
    document.getElementById('vcFecha').textContent = cuentaData.fecha_alta;
    renderizarTarjetasDeCuenta();
    irPasoApertura(3);
  } else if (cuentaData.estatus === 'RECHAZADA') {
    document.getElementById('apStep2Icon').style.background = '#fee2e2';
    document.getElementById('apStep2Icon').style.color = '#b91c1c';
    document.getElementById('apStep2Icon').textContent = 'RECHAZADA';
    document.getElementById('apStep2Titulo').textContent = 'Solicitud No Aprobada';
    document.getElementById('apStep2Sub').textContent = 'Tu identificación oficial no pudo ser validada. Puedes iniciar una nueva solicitud con documentación vigente.';
    document.getElementById('resApPillBox').style.background = '#fee2e2';
    document.getElementById('resApPillBox').style.color = '#991b1b';
    document.getElementById('resApFolio').textContent = cuentaData.folio_solicitud;
    document.getElementById('resApEstatusBadge').textContent = 'RECHAZADA';
    document.getElementById('resApTitular').textContent = cuentaData.nombre;
    document.getElementById('resApSaldo').textContent = formatoMoneda(cuentaData.saldo_inicial);
    irPasoApertura(2);
  } else {
    document.getElementById('apStep2Icon').style.background = '#fef3c7';
    document.getElementById('apStep2Icon').style.color = '#b45309';
    document.getElementById('apStep2Icon').textContent = 'EN REVISIÓN';
    document.getElementById('apStep2Titulo').textContent = 'Solicitud Recibida · En Validación Documental';
    document.getElementById('apStep2Sub').textContent = 'Tu identificación oficial ha sido enviada al área de validación. Una vez aprobada, podrás verificar tu estatus aquí mismo para ver tu tarjeta activa.';
    document.getElementById('resApPillBox').style.background = '#fef3c7';
    document.getElementById('resApPillBox').style.color = '#92400e';
    document.getElementById('resApFolio').textContent = cuentaData.folio_solicitud;
    document.getElementById('resApEstatusBadge').textContent = 'PENDIENTE';
    document.getElementById('resApTitular').textContent = cuentaData.nombre;
    document.getElementById('resApSaldo').textContent = formatoMoneda(cuentaData.saldo_inicial);
    irPasoApertura(2);
  }
}

async function consultarCuentaCliente(e) {
  e.preventDefault();
  const btn = document.getElementById('btnConsultarCliente');
  const errBox = document.getElementById('cliLoginError');
  btn.disabled = true;
  btn.textContent = 'Verificando...';
  errBox.classList.add('hidden');

  try {
    const res = await fetch('/api/web/cliente/acceso', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        correo: document.getElementById('cliLoginCorreo').value,
        password: document.getElementById('cliLoginPassword').value
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo iniciar sesión.');

    document.getElementById('cliLoginPassword').value = '';
    aplicarVistaSegunEstatusCliente(data);
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar a Mi Cuenta';
  }
}

async function verificarEstadoSolicitudActual(silencioso = false) {
  if (!ultimaCuentaCreada || !ultimaCuentaCreada.id_cuenta) return;
  try {
    const res = await fetch(`/api/web/cliente/estado/${ultimaCuentaCreada.id_cuenta}`);
    const data = await res.json();
    if (!res.ok) return;

    if (!silencioso && data.estatus === 'PENDIENTE') {
      alert('Tu solicitud sigue en revisión documental por un ejecutivo.');
    }
    aplicarVistaSegunEstatusCliente(data);
  } catch (e) {
    console.error(e);
  }
}

function actualizarNombreDoc(input) {
  if (input.files && input.files[0]) {
    const file = input.files[0];
    docArchivoNombre = file.name;
    document.getElementById('apDocBadge').textContent = `Archivo cargado: ${file.name}`;

    const reader = new FileReader();
    reader.onload = (ev) => {
      docArchivoBase64 = ev.target.result;
    };
    reader.readAsDataURL(file);
  }
}

// Registrar cuenta
async function registrarCuenta(e) {
  e.preventDefault();
  const btn = document.getElementById('btnCrearCuenta');
  btn.disabled = true;
  btn.textContent = 'Enviando solicitud a validación...';

  const payload = {
    nombre: document.getElementById('apNombre').value,
    fecha_nacimiento: document.getElementById('apFechaNac').value,
    nacionalidad: document.getElementById('apNacionalidad').value,
    curp: document.getElementById('apCurp').value,
    telefono: document.getElementById('apTelefono').value,
    correo: document.getElementById('apCorreo').value,
    password: document.getElementById('apPassword').value,
    monto_inicial: document.getElementById('apMonto').value,
    tipo_solicitud: document.getElementById('apTipo').value,
    documento_nombre: docArchivoNombre,
    documento_base64: docArchivoBase64
  };

  try {
    const res = await fetch('/api/web/apertura', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error al registrar solicitud');

    const cuentaConTarjetas = {
      ...data,
      tarjetas: [{ numero_tarjeta: data.numero_tarjeta, cvv: data.cvv, estatus: 'INACTIVA' }]
    };
    guardarDocumentoLocal(data.id_cuenta, data.documento_nombre, data.documento_url);

    docArchivoBase64 = null;
    docArchivoNombre = 'INE_Documento.pdf';
    document.getElementById('apDocBadge').textContent = 'Seleccionar archivo';
    document.getElementById('apPassword').value = '';

    aplicarVistaSegunEstatusCliente(cuentaConTarjetas);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Crear Perfil y Enviar Solicitud';
  }
}

// Gestión de múltiples tarjetas digitales por cuenta
function renderizarTarjetasDeCuenta() {
  const contenedor = document.getElementById('listaTarjetasCuenta');
  if (!contenedor || !ultimaCuentaCreada) return;

  const tarjetas = ultimaCuentaCreada.tarjetas || [
    { numero_tarjeta: ultimaCuentaCreada.numero_tarjeta, cvv: ultimaCuentaCreada.cvv, estatus: 'ACTIVA' }
  ];

  contenedor.innerHTML = tarjetas.map((t, idx) => {
    const seleccionada = t.numero_tarjeta === ultimaCuentaCreada.numero_tarjeta;
    const numVisible = mostrarNumeroTarjetaCompleto
      ? formatearTarjetaCompleta(t.numero_tarjeta)
      : enmascararTarjeta(t.numero_tarjeta);
    return `
      <div onclick="seleccionarTarjetaActiva(${idx})"
        style="cursor:pointer; display:flex; justify-content:space-between; align-items:center; padding:10px 12px; border-radius:10px; border:1px solid ${seleccionada ? '#2563eb' : 'var(--border)'}; background:${seleccionada ? '#eff6ff' : '#ffffff'}; font-size:13px;">
        <div>
          <strong>Tarjeta ${idx + 1}:</strong> <code>${numVisible}</code>
          <span style="color:var(--muted); margin-left:8px;">CVV: <strong>${t.cvv}</strong></span>
        </div>
        <span class="pill-ok">${t.estatus || 'ACTIVA'}</span>
      </div>
    `;
  }).join('');
}

function seleccionarTarjetaActiva(idx) {
  if (!ultimaCuentaCreada || !ultimaCuentaCreada.tarjetas) return;
  const elegida = ultimaCuentaCreada.tarjetas[idx];
  if (!elegida) return;

  ultimaCuentaCreada.numero_tarjeta = elegida.numero_tarjeta;
  ultimaCuentaCreada.cvv = elegida.cvv;
  actualizarDisplayTarjetaPrincipal();
  document.getElementById('vcCvv').textContent = elegida.cvv;
  renderizarTarjetasDeCuenta();
}

async function generarTarjetaAdicional() {
  if (!ultimaCuentaCreada || !ultimaCuentaCreada.id_cuenta) return;
  const btn = document.getElementById('btnEmitirExtra');
  btn.disabled = true;
  btn.textContent = 'Generando tarjeta...';

  try {
    const res = await fetch(`/api/web/cuentas/${ultimaCuentaCreada.id_cuenta}/tarjetas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error al emitir tarjeta adicional');

    if (!ultimaCuentaCreada.tarjetas) {
      ultimaCuentaCreada.tarjetas = [
        { numero_tarjeta: ultimaCuentaCreada.numero_tarjeta, cvv: ultimaCuentaCreada.cvv, estatus: 'ACTIVA' }
      ];
    }
    ultimaCuentaCreada.tarjetas.push({
      numero_tarjeta: data.numero_tarjeta,
      cvv: data.cvv,
      estatus: data.estatus
    });

    seleccionarTarjetaActiva(ultimaCuentaCreada.tarjetas.length - 1);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '+ Emitir Tarjeta Adicional';
  }
}

function abrirModalAC001() {
  if (!ultimaCuentaCreada) return;
  document.getElementById('mAcFolio').textContent = `(1) ${ultimaCuentaCreada.folio_solicitud}`;
  document.getElementById('mAcCuenta').textContent = `(2) ${ultimaCuentaCreada.numero_cuenta}`;
  document.getElementById('mAcTitular').textContent = `(3) ${ultimaCuentaCreada.nombre}`;
  document.getElementById('mAcDoc').textContent = `(4) ${ultimaCuentaCreada.documento_nombre || 'INE_VALIDADO_OK.PDF'}`;
  document.getElementById('mAcFecha').textContent = `(5) ${ultimaCuentaCreada.fecha_alta}`;
  document.getElementById('mAcTipo').textContent = `(6) ${(ultimaCuentaCreada.tipo_solicitud || 'ESTÁNDAR').toUpperCase()}`;
  document.getElementById('mAcTarjeta').textContent = `(7) ${enmascararTarjeta(ultimaCuentaCreada.numero_tarjeta)} (CVV: ${ultimaCuentaCreada.cvv})`;
  document.getElementById('mAcSaldoIni').textContent = `(8) ${formatoMoneda(ultimaCuentaCreada.saldo_inicial)}`;
  document.getElementById('mAcSaldoTot').textContent = `(10) ${formatoMoneda(ultimaCuentaCreada.saldo_inicial)}`;
  document.getElementById('modalAC001').classList.remove('hidden');
}

function usarTarjetaEnPasarela() {
  const btnPasarela = document.querySelectorAll('.nav-btn')[1];
  cambiarVista('pasarela', btnPasarela);
  if (ultimaCuentaCreada) {
    document.getElementById('trTarjeta').value = ultimaCuentaCreada.numero_tarjeta;
    document.getElementById('trTitular').value = ultimaCuentaCreada.nombre;
    document.getElementById('trCvv').value = ultimaCuentaCreada.cvv;
  }
}

// Pasarela de Transferencias
function irPasoTransferencia(paso) {
  [1, 2].forEach(n => {
    document.getElementById(`tr-paso-${n}`).classList.add('hidden');
    document.getElementById(`step-tr-${n}`).classList.remove('active-green');
  });
  document.getElementById(`tr-paso-${paso}`).classList.remove('hidden');
  document.getElementById(`step-tr-${paso}`).classList.add('active-green');
}

async function procesarTransferenciaWeb(e) {
  e.preventDefault();
  const btn = document.getElementById('btnProcesarTrans');
  btn.disabled = true;
  btn.textContent = 'Autorizando operación...';

  const [ctaDest, modulo] = document.getElementById('trModuloDestino').value.split('|');
  const numTarjeta = document.getElementById('trTarjeta').value.replace(/\s+/g, '');
  const nomCompleto = document.getElementById('trTitular').value.trim();
  const CVV = document.getElementById('trCvv').value.trim();
  const Monto = Number(document.getElementById('trMonto').value);
  const concepto = document.getElementById('trConcepto').value;

  try {
    const res = await fetch('/DATOS_TRANS', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modulo_solicitante: modulo,
        numTarjeta,
        nomCompleto,
        CVV,
        ctaDest,
        Monto
      })
    });
    const data = await res.json();

    ultimaTransaccion = {
      ...data,
      titular: nomCompleto,
      modulo: `${modulo} (${ctaDest})`,
      concepto,
      tarjeta: enmascararTarjeta(numTarjeta)
    };

    const aprobada = data.edoTr === 'APROBADO';
    const banner = document.getElementById('trBannerEstado');
    banner.className = aprobada ? 'banner-ok' : 'banner-err';
    banner.textContent = aprobada
      ? 'TRANSACCIÓN APROBADA EXITOSAMENTE'
      : 'TRANSACCIÓN RECHAZADA POR EL BANCO';

    document.getElementById('recNoTr').textContent = data.noTr || '-';
    document.getElementById('recFecha').textContent = new Date(data.Fecha).toLocaleString('es-MX');
    document.getElementById('recModulo').textContent = `${modulo} (${ctaDest})`;
    document.getElementById('recConcepto').textContent = concepto;
    document.getElementById('recTarjeta').textContent = enmascararTarjeta(numTarjeta);
    document.getElementById('recMonto').textContent = formatoMoneda(data.Monto);

    const recEst = document.getElementById('recEstatus');
    recEst.textContent = data.edoTr;
    recEst.style.color = aprobada ? 'var(--green)' : 'var(--red)';

    const motivoBox = document.getElementById('recMotivoBox');
    if (!aprobada && data.motivo_rechazo) {
      motivoBox.textContent = `Motivo (${data.motivo_rechazo.codigo}): ${data.motivo_rechazo.descripcion}`;
      motivoBox.classList.remove('hidden');
      document.getElementById('btnVerTB001').classList.add('hidden');
    } else {
      motivoBox.classList.add('hidden');
      document.getElementById('btnVerTB001').classList.remove('hidden');
    }

    irPasoTransferencia(2);
  } catch (err) {
    alert('Error al procesar la transferencia: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Procesar Transferencia';
  }
}

function abrirModalTB001() {
  if (!ultimaTransaccion) return;
  document.getElementById('mTbNoTr').textContent = ultimaTransaccion.noTr;
  document.getElementById('mTbFecha').textContent = new Date(ultimaTransaccion.Fecha).toLocaleString('es-MX');
  document.getElementById('mTbFolio').textContent = ultimaTransaccion.folio_comprobante || 'N/A';
  document.getElementById('mTbTitular').textContent = ultimaTransaccion.titular;
  document.getElementById('mTbModulo').textContent = ultimaTransaccion.modulo;
  document.getElementById('mTbConcepto').textContent = ultimaTransaccion.concepto;
  document.getElementById('mTbTarjeta').textContent = ultimaTransaccion.tarjeta;
  document.getElementById('mTbMonto').textContent = formatoMoneda(ultimaTransaccion.Monto);
  document.getElementById('mTbHash').textContent = `SHA256-${btoa(ultimaTransaccion.noTr).slice(0, 18)}`;
  document.getElementById('modalTB001').classList.remove('hidden');
}

function cerrarModal(id) {
  document.getElementById(id).classList.add('hidden');
}

// Visor de Identificación Oficial
async function verIdentificacion(idCuenta, nombre, curp) {
  let doc = documentosPorCuenta[idCuenta] || { nombre: 'INE_Documento.pdf', url: null };

  if (!doc.url) {
    try {
      const res = await fetch(`/api/web/solicitudes/${idCuenta}/documento`);
      const diskDoc = await res.json();
      if (diskDoc.url) {
        doc = diskDoc;
        guardarDocumentoLocal(idCuenta, diskDoc.nombre, diskDoc.url);
      }
    } catch (e) {
      console.error(e);
    }
  }

  document.getElementById('visIdNombre').textContent = nombre;
  document.getElementById('visIdCurp').textContent = curp || '-';
  document.getElementById('visIdArchivo').textContent = doc.nombre;

  const contenedor = document.getElementById('visIdContenido');
  if (doc.url) {
    if (doc.url.toLowerCase().endsWith('.pdf')) {
      contenedor.innerHTML = `<iframe src="${doc.url}" style="width:100%; height:360px; border:none; border-radius:8px;"></iframe>`;
    } else {
      contenedor.innerHTML = `<img src="${doc.url}" alt="Identificación Oficial" style="max-width:100%; max-height:360px; border-radius:8px; box-shadow:0 4px 12px rgba(0,0,0,0.1);" />`;
    }
  } else {
    contenedor.innerHTML = `
      <div style="padding:20px; color:var(--muted);">
        <strong>Documento Digitalizado (${doc.nombre})</strong><br/>
        <span style="font-size:12px;">Identificación oficial adjunta por ${nombre} (CURP: ${curp || 'N/A'})</span>
      </div>
    `;
  }

  document.getElementById('btnModalAprobar').onclick = () => {
    cerrarModal('modalIdentificacion');
    dictaminarSolicitud(idCuenta, 'APROBAR');
  };
  document.getElementById('btnModalRechazar').onclick = () => {
    cerrarModal('modalIdentificacion');
    dictaminarSolicitud(idCuenta, 'RECHAZAR');
  };

  document.getElementById('modalIdentificacion').classList.remove('hidden');
}

// Dictaminar Solicitud
async function dictaminarSolicitud(idCuenta, accion) {
  try {
    const res = await fetch(`/api/web/solicitudes/${idCuenta}/dictamen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error al procesar dictamen');

    if (ultimaCuentaCreada && Number(ultimaCuentaCreada.id_cuenta) === Number(idCuenta)) {
      ultimaCuentaCreada.estatus = data.estatus_cuenta;
    }

    await cargarMonitor();
  } catch (err) {
    alert(err.message);
  }
}

// =========================================================
// MONITOR DE OPERACIONES (KPIs + FILTROS + PAGINACIÓN)
// =========================================================

function formatearFechaHoraMonitor(fechaRaw) {
  if (!fechaRaw) return '-';
  const d = new Date(fechaRaw);
  if (Number.isNaN(d.getTime())) return String(fechaRaw);
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function obtenerFechaISOLocal(fechaRaw) {
  if (!fechaRaw) return '';
  const d = new Date(fechaRaw);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function actualizarKPIsMonitor(listaTrans) {
  let aprobadas = 0;
  let rechazadas = 0;
  let montoAprobado = 0;

  listaTrans.forEach(t => {
    const est = String(t.estado || '').toUpperCase();
    if (est === 'APROBADO' || est === 'APROBADA') {
      aprobadas++;
      montoAprobado += Number(t.monto || 0);
    } else {
      rechazadas++;
    }
  });

  document.getElementById('kpiTotalOps').textContent = listaTrans.length;
  document.getElementById('kpiMontoTotal').textContent = formatoMoneda(montoAprobado);
  document.getElementById('kpiAprobadas').textContent = aprobadas;
  document.getElementById('kpiRechazadas').textContent = rechazadas;
}

function cambiarPaginaTrans(nuevaPagina) {
  const totalPaginas = Math.max(1, Math.ceil(transaccionesFiltradasCache.length / TRANS_POR_PAGINA));
  if (nuevaPagina < 1 || nuevaPagina > totalPaginas) return;
  paginaActualTrans = nuevaPagina;
  renderizarPaginaActualTransacciones();
}

function renderizarControlesPaginacion(totalRegistros, totalPaginas) {
  const contenedor = document.getElementById('paginacionTrans');
  if (!contenedor) return;

  if (totalRegistros === 0) {
    contenedor.innerHTML = '';
    return;
  }

  const inicio = (paginaActualTrans - 1) * TRANS_POR_PAGINA + 1;
  const fin = Math.min(paginaActualTrans * TRANS_POR_PAGINA, totalRegistros);

  let botonesPaginas = '';
  for (let i = 1; i <= totalPaginas; i++) {
    if (i === 1 || i === totalPaginas || (i >= paginaActualTrans - 2 && i <= paginaActualTrans + 2)) {
      const activa = i === paginaActualTrans;
      botonesPaginas += `
        <button type="button" onclick="cambiarPaginaTrans(${i})"
          style="padding:6px 11px; border-radius:8px; font-size:12px; font-weight:700; cursor:pointer; border:1px solid ${activa ? '#1e3a8a' : 'var(--border)'}; background:${activa ? '#1e3a8a' : '#ffffff'}; color:${activa ? '#ffffff' : '#0f172a'};">
          ${i}
        </button>
      `;
    } else if (i === paginaActualTrans - 3 || i === paginaActualTrans + 3) {
      botonesPaginas += `<span style="padding:0 4px; color:var(--muted); font-size:12px;">...</span>`;
    }
  }

  contenedor.innerHTML = `
    <div style="font-size:12px; color:var(--muted);">
      Mostrando <strong>${inicio}–${fin}</strong> de <strong>${totalRegistros}</strong> operaciones (Hoja ${paginaActualTrans} de ${totalPaginas})
    </div>
    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
      <button type="button" onclick="cambiarPaginaTrans(${paginaActualTrans - 1})" ${paginaActualTrans === 1 ? 'disabled' : ''}
        style="padding:6px 12px; border-radius:8px; font-size:12px; font-weight:600; border:1px solid var(--border); background:#ffffff; color:#0f172a; cursor:${paginaActualTrans === 1 ? 'not-allowed' : 'pointer'}; opacity:${paginaActualTrans === 1 ? '0.45' : '1'};">
        « Anterior
      </button>
      ${botonesPaginas}
      <button type="button" onclick="cambiarPaginaTrans(${paginaActualTrans + 1})" ${paginaActualTrans === totalPaginas ? 'disabled' : ''}
        style="padding:6px 12px; border-radius:8px; font-size:12px; font-weight:600; border:1px solid var(--border); background:#ffffff; color:#0f172a; cursor:${paginaActualTrans === totalPaginas ? 'not-allowed' : 'pointer'}; opacity:${paginaActualTrans === totalPaginas ? '0.45' : '1'};">
        Siguiente »
      </button>
    </div>
  `;
}

function renderizarPaginaActualTransacciones() {
  const tbodyT = document.getElementById('tablaTransBody');
  const totalRegistros = transaccionesFiltradasCache.length;
  const totalPaginas = Math.max(1, Math.ceil(totalRegistros / TRANS_POR_PAGINA));

  if (paginaActualTrans > totalPaginas) paginaActualTrans = totalPaginas;

  const inicio = (paginaActualTrans - 1) * TRANS_POR_PAGINA;
  const slicePagina = transaccionesFiltradasCache.slice(inicio, inicio + TRANS_POR_PAGINA);

  if (slicePagina.length === 0) {
    tbodyT.innerHTML = '<tr><td colspan="8" style="text-align:center; color:var(--muted); padding:20px;">No se encontraron transacciones con los filtros aplicados.</td></tr>';
    renderizarControlesPaginacion(0, 1);
    return;
  }

  tbodyT.innerHTML = slicePagina.map(t => {
    const est = String(t.estado || '').toUpperCase();
    const ok = est === 'APROBADO' || est === 'APROBADA';
    const motivoTexto = t.codigo_rechazo
      ? `${t.codigo_rechazo}: ${t.descripcion_rechazo || 'Rechazada'}`
      : (t.descripcion_rechazo || t.motivo_rechazo || 'RECHAZADA');

    return `
      <tr>
        <td><code>${t.no_transaccion}</code></td>
        <td style="font-size:12px; color:var(--muted); white-space:nowrap;">${formatearFechaHoraMonitor(t.fecha_transaccion)}</td>
        <td><strong>${t.modulo_solicitante || '-'}</strong></td>
        <td>${t.titular_origen || 'Tarjeta externa'}</td>
        <td><code>${t.cuenta_destino || '-'}</code></td>
        <td style="font-weight:700;">${formatoMoneda(t.monto)}</td>
        <td><span class="${ok ? 'pill-ok' : 'pill-err'}">${t.estado}</span></td>
        <td>${ok
          ? `<code>${t.folio_comprobante || '-'}</code>`
          : `<span style="color:var(--red); font-size:12px; font-weight:600;">${motivoTexto}</span>`
        }</td>
      </tr>
    `;
  }).join('');

  renderizarControlesPaginacion(totalRegistros, totalPaginas);
}

function renderizarTablaTransacciones(lista) {
  transaccionesFiltradasCache = lista;
  paginaActualTrans = 1;

  const contador = document.getElementById('contadorTransFiltradas');
  if (contador) {
    contador.textContent = `${lista.length} ${lista.length === 1 ? 'registro' : 'registros'}`;
  }

  actualizarKPIsMonitor(lista);
  renderizarPaginaActualTransacciones();
}

function aplicarFiltrosTransacciones() {
  const texto = (document.getElementById('filtroTransTexto')?.value || '').trim().toLowerCase();
  const modulo = (document.getElementById('filtroTransModulo')?.value || '').trim().toUpperCase();
  const estado = (document.getElementById('filtroTransEstado')?.value || '').trim().toUpperCase();
  const fecha = (document.getElementById('filtroTransFecha')?.value || '').trim();

  const filtradas = transaccionesMonitorCache.filter(t => {
    if (modulo && String(t.modulo_solicitante || '').toUpperCase() !== modulo) return false;

    if (estado) {
      const est = String(t.estado || '').toUpperCase();
      if (estado === 'APROBADO' && est !== 'APROBADO' && est !== 'APROBADA') return false;
      if (estado === 'RECHAZADO' && est !== 'RECHAZADO' && est !== 'RECHAZADA') return false;
    }

    if (fecha) {
      const fechaFila = obtenerFechaISOLocal(t.fecha_transaccion);
      if (fechaFila !== fecha) return false;
    }

    if (texto) {
      const bloqueBusqueda = [
        t.no_transaccion,
        t.titular_origen,
        t.cuenta_destino,
        t.folio_comprobante,
        t.modulo_solicitante,
        t.codigo_rechazo,
        t.descripcion_rechazo
      ].join(' ').toLowerCase();
      if (!bloqueBusqueda.includes(texto)) return false;
    }

    return true;
  });

  renderizarTablaTransacciones(filtradas);
}

function limpiarFiltrosTransacciones() {
  document.getElementById('filtroTransTexto').value = '';
  document.getElementById('filtroTransModulo').value = '';
  document.getElementById('filtroTransEstado').value = '';
  document.getElementById('filtroTransFecha').value = '';
  aplicarFiltrosTransacciones();
}

function renderizarTablaCuentas(lista) {
  const tbodyC = document.getElementById('tablaCuentasBody');
  const contador = document.getElementById('contadorCuentasFiltradas');
  if (contador) contador.textContent = `${lista.length} ${lista.length === 1 ? 'registro' : 'registros'}`;

  if (lista.length === 0) {
    tbodyC.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--muted); padding:18px;">No se encontraron cuentas con ese criterio.</td></tr>';
    return;
  }

  const cuentasEspecialesModulos = ['CTA-0003', 'CTA-0005', 'CTA-0007', 'CTA-0008', 'CTA-0011', 'CTA-0012'];

  tbodyC.innerHTML = lista.map(c => {
    let badgeClass = 'pill-ok';
    if (c.estatus_cuenta === 'PENDIENTE' || c.estatus_cuenta === 'RECHAZADA') badgeClass = 'pill-err';

    const esEspecial = cuentasEspecialesModulos.includes(c.numero_cuenta) || Number(c.saldo) >= 10000;
    const tipoCuentaHtml = esEspecial
      ? '<span style="background:#ede9fe; color:#5b21b6; padding:3px 8px; border-radius:999px; font-size:11px; font-weight:700;">Cuenta Especial</span>'
      : '<span style="background:#f1f5f9; color:#475569; padding:3px 8px; border-radius:999px; font-size:11px; font-weight:600;">Cuenta Estándar</span>';

    return `
      <tr>
        <td><strong>${c.nombre}</strong></td>
        <td><code>${c.numero_cuenta}</code></td>
        <td>${tipoCuentaHtml}</td>
        <td style="font-weight:700; color:var(--green);">${formatoMoneda(c.saldo)}</td>
        <td><code>${c.numero_tarjeta || 'Sin tarjeta'}</code></td>
        <td>${c.cvv || '-'}</td>
        <td><span class="${badgeClass}">${c.estatus_cuenta}</span></td>
      </tr>
    `;
  }).join('');
}

function aplicarFiltrosCuentas() {
  const texto = (document.getElementById('filtroCuentasTexto')?.value || '').trim().toLowerCase();
  const estatus = (document.getElementById('filtroCuentasEstatus')?.value || '').trim().toUpperCase();

  const filtradas = cuentasMonitorCache.filter(c => {
    if (estatus && String(c.estatus_cuenta || '').toUpperCase() !== estatus) return false;
    if (texto) {
      const bloque = [c.nombre, c.numero_cuenta, c.numero_tarjeta, c.correo].join(' ').toLowerCase();
      if (!bloque.includes(texto)) return false;
    }
    return true;
  });

  renderizarTablaCuentas(filtradas);
}

function limpiarFiltrosCuentas() {
  document.getElementById('filtroCuentasTexto').value = '';
  document.getElementById('filtroCuentasEstatus').value = '';
  aplicarFiltrosCuentas();
}

async function cargarMonitor() {
  try {
    const [resCuentas, resTrans] = await Promise.all([
      fetch('/api/web/cuentas'),
      fetch('/api/web/transacciones')
    ]);
    cuentasMonitorCache = await resCuentas.json();
    transaccionesMonitorCache = await resTrans.json();

    aplicarFiltrosTransacciones();
    aplicarFiltrosCuentas();

    const pendientes = cuentasMonitorCache.filter(c => c.estatus_cuenta === 'PENDIENTE');
    const tbodyP = document.getElementById('tablaPendientesBody');
    if (pendientes.length === 0) {
      tbodyP.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--muted); padding:18px;">No hay solicitudes pendientes de validación.</td></tr>';
    } else {
      tbodyP.innerHTML = pendientes.map(p => {
        const folio = `SOL-2026-${String(p.id_cuenta).padStart(4, '0')}`;
        const doc = documentosPorCuenta[p.id_cuenta] || { nombre: 'Identificación Adjunta' };
        return `
          <tr>
            <td><code>${folio}</code></td>
            <td><strong>${p.nombre}</strong></td>
            <td><code>${p.curp || '-'}</code></td>
            <td><code>${p.numero_cuenta}</code> · <strong style="color:var(--green);">${formatoMoneda(p.saldo)}</strong></td>
            <td>
              <button class="btn btn-light" style="width:auto; margin:0; padding:6px 12px; font-size:12px;"
                onclick="verIdentificacion(${p.id_cuenta}, '${p.nombre.replace(/'/g, "\\'")}', '${p.curp || ''}')">
                Ver INE (${doc.nombre})
              </button>
            </td>
            <td style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-green" style="width:auto; padding:6px 12px; font-size:12px;"
                onclick="dictaminarSolicitud(${p.id_cuenta}, 'APROBAR')">
                Aprobar y Activar Tarjeta
              </button>
              <button class="btn btn-light" style="width:auto; margin:0; padding:6px 12px; font-size:12px; color:#dc2626; border-color:#fecaca;"
                onclick="dictaminarSolicitud(${p.id_cuenta}, 'RECHAZAR')">
                Rechazar
              </button>
            </td>
          </tr>
        `;
      }).join('');
    }
  } catch (e) {
    console.error('Error cargando monitor:', e);
  }
}

verificarConexion();