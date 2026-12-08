// Redes sociales de los comercios: lista, lectura y validación de enlaces.
// Las mismas reglas se comprueban también en la base de datos
// (supabase/migrations/20261208_redes_comercios.sql).

/** Orden en el que se piden en el formulario y se muestran en la ficha.
 *  X y TikTok usan currentColor (su marca es negra) para verse bien en modo oscuro. */
export const REDES = [
  { key: 'web',       label: 'Página web', color: '#5E000E', placeholder: 'https://www.tutienda.es' },
  { key: 'instagram', label: 'Instagram',  color: '#FF0069', placeholder: '@tutienda o enlace al perfil' },
  { key: 'facebook',  label: 'Facebook',   color: '#0866FF', placeholder: 'facebook.com/tutienda' },
  { key: 'whatsapp',  label: 'WhatsApp',   color: '#25D366', placeholder: 'Ej: 600 123 456 o wa.me/34600123456' },
  { key: 'tiktok',    label: 'TikTok',     color: 'currentColor', placeholder: '@tutienda o enlace al perfil' },
  { key: 'x',         label: 'X',          color: 'currentColor', placeholder: '@tutienda o enlace al perfil' },
  { key: 'otros',     label: 'Otro enlace', color: '#6B7280', placeholder: 'https://… (Linktree, YouTube, tienda online…)' }
];

const CLAVES = REDES.map(r => r.key);
const MAX_LARGO = 300;

// Dominios permitidos en cada red (web y otros admiten cualquiera)
const DOMINIOS = {
  facebook:  /^([a-z0-9-]+\.)?(facebook\.com|fb\.com|fb\.me)$/i,
  x:         /^(www\.|mobile\.)?(x\.com|twitter\.com)$/i,
  instagram: /^(www\.)?(instagram\.com|instagr\.am)$/i,
  tiktok:    /^(www\.|m\.|vm\.)?tiktok\.com$/i,
  whatsapp:  /^(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|(www\.)?whatsapp\.com)$/i
};

// Si el comercio escribe solo su usuario (@tutienda) se completa el enlace
const PERFIL_BASE = {
  facebook:  'https://www.facebook.com/',
  x:         'https://x.com/',
  instagram: 'https://www.instagram.com/',
  tiktok:    'https://www.tiktok.com/@'
};

const ERROR_RED = {
  web:       'Escribe una dirección web válida (ej: https://www.tutienda.es).',
  otros:     'Escribe un enlace válido que empiece por https://',
  facebook:  'Pon tu usuario o un enlace de facebook.com.',
  x:         'Pon tu usuario o un enlace de x.com.',
  instagram: 'Pon tu usuario o un enlace de instagram.com.',
  tiktok:    'Pon tu usuario o un enlace de tiktok.com.',
  whatsapp:  'Pon un número de móvil o un enlace de wa.me.'
};

/**
 * Convierte lo que escribe el comercio en un enlace seguro para su red.
 * Devuelve { url, error }. url = '' si el campo está vacío.
 */
export const normalizarRed = (key, valor) => {
  if (!CLAVES.includes(key)) return { url: '', error: 'Red no permitida.' };
  let texto = String(valor ?? '').trim();
  if (!texto) return { url: '', error: null };
  const fallo = { url: '', error: ERROR_RED[key] };

  // WhatsApp: un número de teléfono se convierte en https://wa.me/<número>
  if (key === 'whatsapp' && /^\+?[\d\s().-]{6,}$/.test(texto)) {
    let digitos = texto.replace(/\D/g, '');
    if (digitos.startsWith('00')) digitos = digitos.slice(2);
    if (digitos.length === 9 && /^[6789]/.test(digitos)) digitos = `34${digitos}`; // móvil/fijo español sin prefijo
    if (digitos.length < 8 || digitos.length > 15) return fallo;
    return { url: `https://wa.me/${digitos}`, error: null };
  }

  // Redes: «@usuario» o «usuario» a secas
  const sinEsquema = !/^[a-z][a-z0-9+.-]*:/i.test(texto);
  if (PERFIL_BASE[key] && sinEsquema && !texto.includes('/')) {
    const usuario = texto.replace(/^@/, '');
    const pareceDominio = DOMINIOS[key].test(usuario);
    if (!pareceDominio) {
      if (!/^[A-Za-z0-9._-]{1,60}$/.test(usuario)) return fallo;
      texto = PERFIL_BASE[key] + usuario;
    }
  }

  // Sin «https://» delante: se añade
  if (!/^[a-z][a-z0-9+.-]*:/i.test(texto)) texto = `https://${texto.replace(/^\/+/, '')}`;

  let u;
  try { u = new URL(texto); } catch { return fallo; }

  const admiteHttp = key === 'web' || key === 'otros';
  if (u.protocol !== 'https:' && !(admiteHttp && u.protocol === 'http:')) return fallo;
  if (u.username || u.password) return fallo;

  const host = u.hostname.toLowerCase();
  if (DOMINIOS[key]) {
    if (!DOMINIOS[key].test(host)) return fallo;
    if (u.pathname === '/' && !u.search) return fallo; // falta el perfil
  } else if (!/^[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(host)) {
    return fallo;
  }

  const url = u.href;
  if (url.length > MAX_LARGO || /[\s<>"]/.test(url)) return fallo;
  return { url, error: null };
};

/** Lee la columna «redes» venga como objeto o como texto JSON. */
export const parseRedes = (raw) => {
  let obj = raw;
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj || '{}'); } catch { obj = {}; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const limpio = {};
  CLAVES.forEach(k => {
    if (typeof obj[k] === 'string' && obj[k].trim()) limpio[k] = obj[k].trim();
  });
  return limpio;
};

/**
 * Valida todo el formulario de redes.
 * Devuelve { redes, errores }: redes solo con los enlaces correctos y normalizados,
 * errores = { clave: mensaje } de los que están mal.
 */
export const validarRedes = (form = {}) => {
  const redes = {};
  const errores = {};
  CLAVES.forEach(k => {
    const { url, error } = normalizarRed(k, form[k]);
    if (error) errores[k] = error;
    else if (url) redes[k] = url;
  });
  return { redes, errores };
};

/** Texto corto para el enlace «otros» (el dominio sin www). */
export const etiquetaOtros = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'Enlace'; }
};
