// Utilidades para la ubicación de los comercios.

/** true si el comercio tiene coordenadas válidas para pintarlo en el mapa. */
export const tieneCoordenadas = (c) =>
  c != null &&
  c.lat !== null && c.lat !== '' && c.lon !== null && c.lon !== '' &&
  Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon)) &&
  Math.abs(Number(c.lat)) <= 90 && Math.abs(Number(c.lon)) <= 180;

/** true si el texto parece un enlace corto de Google Maps (sin coordenadas dentro). */
export const esEnlaceCortoMaps = (url = '') =>
  /(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)/i.test(url);

/**
 * Saca las coordenadas de un enlace de Google Maps.
 * Soporta .../@28.0,-15.4,17z, ...!3d28.0!4d-15.4, ?q=28.0,-15.4, ?ll=, ?destination=, ?query=.
 * Devuelve { lat, lon } o null.
 */
export const coordenadasDeEnlaceMaps = (url = '') => {
  if (!url) return null;
  let texto = url.trim();
  try { texto = decodeURIComponent(texto); } catch { /* se usa tal cual */ }
  const num = '(-?\\d{1,3}(?:\\.\\d+)?)';
  // Punto exacto del sitio: si hay varios (!3d…!4d…), el último es el lugar elegido
  const exactos = [...texto.matchAll(new RegExp(`!3d${num}!4d${num}`, 'g'))];
  for (const m of exactos.reverse()) {
    const p = { lat: parseFloat(m[1]), lon: parseFloat(m[2]) };
    if (tieneCoordenadas(p)) return p;
  }
  const patrones = [
    new RegExp(`[?&](?:q|query|ll|destination|center|daddr)=${num},\\s*${num}`),
    new RegExp(`@${num},${num}`)                                         // centro de la vista
  ];
  for (const re of patrones) {
    const m = texto.match(re);
    if (m) {
      const p = { lat: parseFloat(m[1]), lon: parseFloat(m[2]) };
      if (tieneCoordenadas(p)) return p;
    }
  }
  return null;
};

/** Busca una dirección en OpenStreetMap (Nominatim). Devuelve { lat, lon } o null. */
export const buscarDireccion = async (direccion) => {
  if (!direccion?.trim()) return null;
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=es&accept-language=es&q=${encodeURIComponent(direccion.trim())}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) return null;
  const p = { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
  return tieneCoordenadas(p) ? p : null;
};

/** Enlace para abrir el comercio en Google Maps: el guardado o uno hecho con sus coordenadas. */
export const enlaceMapsDe = (c) => {
  if (c?.maps_url) return c.maps_url;
  if (tieneCoordenadas(c)) return `https://www.google.com/maps/search/?api=1&query=${c.lat},${c.lon}`;
  if (c?.direccion) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c.direccion)}`;
  return null;
};

/** true si el comercio ofrece algo que canjear: bonos propios o un descuento general mayor que 0. */
export const tieneRecompensas = (c) =>
  (Array.isArray(c?.bonos) && c.bonos.length > 0) || Number(c?.descuento) > 0;

/** Nombre del lugar en un enlace de Google Maps (…/maps/place/Mercado+Municipal+Telde/…) o ''. */
export const nombreLugarDeEnlaceMaps = (url = '') => {
  const m = (url || '').match(/\/maps\/place\/([^/@?]+)/);
  if (!m) return '';
  let nombre = m[1].replace(/\+/g, ' ');
  try { nombre = decodeURIComponent(nombre); } catch { /* tal cual */ }
  return nombre.trim();
};

/** Dirección legible a partir de coordenadas (OpenStreetMap). Devuelve '' si no la encuentra. */
export const direccionDeCoordenadas = async (lat, lon) => {
  if (!tieneCoordenadas({ lat, lon })) return '';
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=18&addressdetails=1&accept-language=es&lat=${lat}&lon=${lon}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return '';
  const d = await res.json();
  const a = d?.address || {};
  const calle = [a.road || a.pedestrian || a.square || a.footway, a.house_number].filter(Boolean).join(', ');
  const lugar = a.town || a.city || a.village || a.municipality || '';
  const texto = [calle, lugar].filter(Boolean).join(', ');
  return texto || (d?.display_name || '').split(',').slice(0, 3).join(',').trim();
};

/** Texto de dirección para mostrar: la guardada o, si falta, el nombre del lugar del enlace. */
export const textoDireccion = (c) => (c?.direccion || '').trim() || nombreLugarDeEnlaceMaps(c?.maps_url);
