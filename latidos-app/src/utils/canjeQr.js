// Utilidades para el canje de bonos mediante QR.
// El QR contiene: identificador aleatorio del canje (UUID), ID del comercio e ID del usuario.

export const QR_TYPE = 'latidos-canje';
export const QR_VERSION = 1;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Genera un identificador aleatorio (UUID v4) usando el generador criptográfico. */
export const generarIdCanje = () => {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('Este dispositivo no permite generar códigos seguros.');
  }
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** Texto que se codifica dentro del QR. */
export const construirPayloadQr = ({ token, comercioId, userId }) =>
  JSON.stringify({ t: QR_TYPE, v: QR_VERSION, c: token, s: Number(comercioId), u: Number(userId) });

/**
 * Lee el texto de un QR escaneado. Devuelve { token, comercioId, userId }
 * o lanza un Error si el QR no es un canje de Latidos válido.
 */
export const parsearPayloadQr = (texto) => {
  let data;
  try {
    data = JSON.parse(String(texto || '').trim());
  } catch {
    throw new Error('Este QR no es un bono de Latidos.');
  }
  if (!data || data.t !== QR_TYPE) throw new Error('Este QR no es un bono de Latidos.');
  const token = String(data.c || '');
  const comercioId = Number(data.s);
  const userId = Number(data.u);
  if (!UUID_RE.test(token) || !Number.isInteger(comercioId) || comercioId <= 0 || !Number.isInteger(userId) || userId <= 0) {
    throw new Error('El QR está incompleto o dañado.');
  }
  return { token, comercioId, userId };
};

/** Referencia corta y legible del canje (para listados y soporte). */
export const referenciaCorta = (code) => {
  const s = String(code || '');
  return UUID_RE.test(s) ? s.slice(0, 8).toUpperCase() : s;
};
