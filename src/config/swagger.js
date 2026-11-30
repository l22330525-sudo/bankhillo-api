const swaggerDocument = {
  openapi: '3.0.0',
  info: {
    title: 'Bankhillo API - Transferencias BCO (Equipo 1)',
    version: '1.0.0',
    description: 'Interfaces DATOS_TRANS y EDO_TRANS para la Matriz de Conectividad Crucero Mouse.'
  },
  servers: [
    {
      url: 'http://localhost:3000',
      description: 'Servidor Local / Red Crucero'
    }
  ],
  paths: {
    '/DATOS_TRANS': {
      post: {
        summary: 'Procesar transferencia bancaria (Interfaz DATOS_TRANS)',
        description: 'Recibe la solicitud de cobro, valida tarjeta/saldo, aplica cargo y abono, y notifica EDO_TRANS al módulo correspondiente según ctaDest.',
        tags: ['Transferencias BCO'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['numTarjeta', 'nomCompleto', 'CVV', 'ctaDest', 'Monto'],
                properties: {
                  numTarjeta: { type: 'string', example: '4111222233334444' },
                  nomCompleto: { type: 'string', example: 'Juan Perez' },
                  CVV: { type: 'string', example: '123' },
                  ctaDest: {
                    type: 'string',
                    description: 'CTA-0003 (REST), CTA-0005 (RSV), CTA-0007 (CAS), CTA-0008 (TOUR), CTA-0011 (CHK), CTA-0012 (SOUV)',
                    example: 'CTA-0003'
                  },
                  Monto: { type: 'number', example: 150.00 }
                }
              }
            }
          }
        },
        responses: {
          '201': {
            description: 'Transferencia APROBADA y notificada (EDO_TRANS)',
            content: {
              'application/json': {
                example: {
                  noTr: 'TRX-20261126-4821',
                  edoTr: 'APROBADO',
                  Monto: 150,
                  Fecha: '2026-11-26T23:45:00.000Z',
                  folio_comprobante: 'TB001-20261126-9104'
                }
              }
            }
          },
          '422': {
            description: 'Transferencia RECHAZADA por regla de negocio (CVV, saldo, cuenta, etc.)',
            content: {
              'application/json': {
                example: {
                  noTr: 'TRX-20261126-3608',
                  edoTr: 'RECHAZADO',
                  Monto: 9999,
                  Fecha: '2026-11-26T23:45:00.000Z',
                  motivo_rechazo: {
                    codigo: 'SALDO_INSUFICIENTE',
                    descripcion: 'La cuenta origen no cuenta con saldo suficiente'
                  }
                }
              }
            }
          }
        }
      }
    },
    '/api/transferencias/{noTr}': {
      get: {
        summary: 'Consultar estado de transacción (Interfaz EDO_TRANS)',
        tags: ['Transferencias BCO'],
        parameters: [
          {
            name: 'noTr',
            in: 'path',
            required: true,
            schema: { type: 'string' },
            example: 'TRX-20261126-4821'
          }
        ],
        responses: {
          '200': {
            description: 'Detalle y estado actual de la transacción',
            content: {
              'application/json': {
                example: {
                  noTr: 'TRX-20261126-4821',
                  edoTr: 'APROBADO',
                  Monto: 150,
                  Fecha: '2026-11-26T23:45:00.000Z',
                  folio_comprobante: 'TB001-20261126-9104'
                }
              }
            }
          },
          '404': {
            description: 'Número de transacción no encontrado'
          }
        }
      }
    }
  }
};

module.exports = swaggerDocument;