// Asistente de IA de Latidos (pruebas con un modelo local de Ollama).
//
// La app habla con Ollama por su API /api/chat y le ofrece "herramientas" que
// leen datos reales del usuario con su propia sesión (las reglas RLS de
// Supabase siguen mandando). La IA solo lee y propone: no canjea bonos ni
// guarda nada por su cuenta; guardar una ruta lo decide el usuario con un botón.

import { haversineDistance } from '../hooks/useGeolocation';

const LS_URL = 'ia_ollama_url';
const LS_MODELO = 'ia_ollama_modelo';

// En desarrollo, Vite reenvía /ollama a http://localhost:11434 (ver vite.config.js),
// así no hay problemas de CORS. Se puede cambiar desde el panel del chat.
const URL_POR_DEFECTO = import.meta.env.VITE_OLLAMA_URL || (import.meta.env.DEV ? '/ollama' : 'http://localhost:11434');
const MODELO_POR_DEFECTO = import.meta.env.VITE_OLLAMA_MODEL || 'qwen2.5:3b';

const MAX_RONDAS_HERRAMIENTAS = 4;
const TIMEOUT_MS = 90000; // si el modelo tarda más, se corta con un aviso
const CONTEXTO_TOKENS = 8192; // Ollama usa 4096 por defecto y se queda corto con las herramientas
// Detecta peticiones de ruta y respuestas que dicen haber creado una
const PIDE_RUTA = /\b(ruta|rutas|paseo|circuito|caminata|recorrido)\b/i;
const PIDE_DATOS = /(bono|latido|comercio|tienda|canje|descuento|oferta|regalo|ruta|paseo|caminar|andar)/i;
const PIDE_BONOS = /(bono|canje|canjear|descuento|oferta|regalo|comercio|tienda|gastar)/i;
const PIDE_RECOMENDACION = /(recomi[eé]nd|sugi[eé]r|qu[eé] ruta|alguna ruta|mis rutas)/i;
const DICE_QUE_CREO = /((distancia|duraci[oó]n|paradas)\s*\**\s*:|te propongo una ruta|(he|se ha|has) (creado|generado|preparado|hecho|mostrado|guardado)|aqu[ií] tienes|en el mapa|guarda(r)? la ruta|mide (aproximadamente|unos)|la ruta pasa por)/i;
const MAX_DISTANCIA_PUNTO_KM = 25; // puntos más lejos del usuario se consideran inventados
const MAX_RUTA_KM = 30;

export function getConfigIA() {
  return {
    url: (localStorage.getItem(LS_URL) || URL_POR_DEFECTO).replace(/\/+$/, ''),
    modelo: localStorage.getItem(LS_MODELO) || MODELO_POR_DEFECTO
  };
}

export function setConfigIA({ url, modelo }) {
  if (url !== undefined) {
    if (url) localStorage.setItem(LS_URL, url.trim());
    else localStorage.removeItem(LS_URL);
  }
  if (modelo !== undefined) {
    if (modelo) localStorage.setItem(LS_MODELO, modelo.trim());
    else localStorage.removeItem(LS_MODELO);
  }
}

/** Modelos instalados en Ollama (para elegir en el panel). */
export async function listarModelos(url = getConfigIA().url) {
  const res = await fetch(`${url}/api/tags`);
  if (!res.ok) throw new Error(`Ollama respondió ${res.status}`);
  const data = await res.json();
  return (data.models || []).map(m => m.name);
}

/**
 * Si el modelo configurado no está instalado, elige uno instalado que admita
 * herramientas. Devuelve el modelo que se usará (o null si no hay ninguno).
 */
export async function asegurarModelo() {
  const { url, modelo } = getConfigIA();
  const res = await fetch(`${url}/api/tags`);
  if (!res.ok) return null;
  const data = await res.json();
  const modelos = data.models || [];
  if (modelos.some(m => m.name === modelo)) return modelo;
  const conTools = modelos.find(m => (m.capabilities || []).includes('tools'));
  const elegido = conTools?.name || null;
  if (elegido) setConfigIA({ modelo: elegido });
  return elegido;
}

// ── Utilidades ───────────────────────────────────────────────────────────────

const parseLista = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') { try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; } }
  return [];
};

const km = (metros) => Math.round((metros / 1000) * 100) / 100;

const longitudRutaM = (path) => {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += haversineDistance(path[i - 1], path[i]);
  return total;
};

// Paso tranquilo: ~4,5 km/h
const duracionEstimadaS = (metros) => Math.round(metros / (4500 / 3600));

const resumenRuta = (r, origen) => {
  const puntos = parseLista(r.points);
  const inicio = puntos[0] || parseLista(r.path)[0];
  return {
    id: r.id,
    nombre: r.name,
    distancia_km: Number(r.distance) || 0,
    duracion_min: Math.round((Number(r.duration) || 0) / 60),
    latidos: Number(r.latidos_earned) || 0,
    paradas: puntos.map(p => p.name).filter(Boolean).slice(0, 4),
    ...(inicio && origen ? { distancia_hasta_inicio_km: km(haversineDistance(origen, inicio)) } : {})
  };
};

// ── Herramientas que puede usar la IA ────────────────────────────────────────

const HERRAMIENTAS = [
  {
    type: 'function',
    function: {
      name: 'ver_mi_perfil',
      description: 'Datos del usuario: latidos disponibles (la moneda para canjear bonos), pasos de hoy, meta diaria de pasos, racha de días y si se conoce su ubicación.',
      parameters: { type: 'object', properties: {}, required: [] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'listar_rutas',
      description: 'Rutas del usuario (las que ya ha hecho y guardado) y rutas recomendadas de Latidos, con distancia, duración, latidos ganados, paradas y lo lejos que empiezan del usuario.',
      parameters: {
        type: 'object',
        properties: {
          tipo: { type: 'string', enum: ['mias', 'recomendadas', 'todas'], description: 'Qué rutas listar. Por defecto, todas.' }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'listar_comercios_y_bonos',
      description: 'Comercios de Latidos con su categoría, dirección, coordenadas, distancia al usuario y los bonos que ofrecen (título, coste en latidos, descripción) y si el usuario ya puede pagarlos.',
      parameters: {
        type: 'object',
        properties: {
          categoria: { type: 'string', description: 'Filtrar por categoría (opcional), por ejemplo "cafetería".' },
          solo_asequibles: { type: 'boolean', description: 'Si es true, solo bonos que el usuario puede canjear ya con sus latidos.' }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'proponer_ruta',
      description: 'Crea una ruta a pie por calles reales y se la muestra al usuario en un mapa. Llámala SIEMPRE que el usuario pida una ruta, aunque ya hayas creado otras antes. Ejemplos: "ruta de 3 km" -> {nombre, distancia_km: 3}. "ruta por Santa Lucía" -> {nombre, zona: "Santa Lucía de Tirajana", distancia_km: 3}. "ruta de centros comerciales en Las Palmas" -> {nombre, zona: "Las Palmas de Gran Canaria", buscar_sitios: "centro comercial"}. "ruta que pase por <un comercio de Latidos>" -> {nombre, paradas: [{nombre, lat, lon}]} con lat/lon de listar_comercios_y_bonos.',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', description: 'Nombre corto y atractivo para la ruta.' },
          zona: { type: 'string', description: 'Pueblo, barrio o lugar donde hacer la ruta, si el usuario lo dice. Si no, la ruta sale de su ubicación.' },
          distancia_km: { type: 'number', description: 'Distancia aproximada del circuito, en km. Por defecto 3.' },
          buscar_sitios: { type: 'string', description: 'Tipo de sitio por el que pasar, si el usuario lo pide en general. Ej: "centros comerciales", "parques", "cafeterías". La app busca hasta 4 en la zona.' },
          paradas: {
            type: 'array',
            description: 'Opcional. Sitios por los que pasar, en orden. Pon lat/lon si los tienes de otra herramienta; si no, solo el nombre del sitio y la app lo busca.',
            items: {
              type: 'object',
              properties: {
                nombre: { type: 'string' },
                lat: { type: 'number' },
                lon: { type: 'number' }
              },
              required: ['nombre']
            }
          }
        },
        required: ['nombre']
      }
    }
  }
];

// ── Servicios de mapas (OpenStreetMap) ──────────────────────────────────────
// Nominatim para buscar lugares por nombre y OSRM (perfil a pie) para trazar
// por calles. Son servicios públicos y gratuitos: válidos para pruebas, con
// poco tráfico. Para producción habría que usar uno propio o de pago.

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM_PIE = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';

const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const c_tieneCoords = (c) => c.lat !== null && c.lon !== null && c.lat !== '' && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon));

// Singular aproximado en español: "centros comerciales" -> "centro comercial"
const singular = (texto) => texto.split(/\s+/).map(p => {
  const w = p.toLowerCase();
  if (w.length > 4 && /[lrndj]es$/.test(w)) return p.slice(0, -2);
  if (w.length > 3 && /[aeiouáéíóú]s$/.test(w)) return p.slice(0, -1);
  return p;
}).join(' ');

async function buscarLugar(texto, cerca) {
  const [r] = await buscarLugares(texto, cerca, 1);
  return r || null;
}

async function buscarLugares(texto, cerca, limite = 4) {
  const params = new URLSearchParams({ q: texto, format: 'jsonv2', limit: String(limite), countrycodes: 'es', 'accept-language': 'es' });
  if (cerca) {
    // Prioriza resultados cerca del usuario (sin excluir los de fuera)
    params.set('viewbox', `${cerca.lon - 0.6},${cerca.lat + 0.6},${cerca.lon + 0.6},${cerca.lat - 0.6}`);
  }
  try {
    const res = await fetch(`${NOMINATIM}?${params}`);
    if (!res.ok) return [];
    const lista = await res.json();
    return lista.map(r => ({ lat: Number(r.lat), lon: Number(r.lon), nombre: r.name || texto, descripcion: r.display_name }));
  } catch {
    return [];
  }
}

/** Traza a pie pasando por los puntos. Devuelve {path, metros} o null si falla. */
async function trazarAPie(puntos) {
  const coords = puntos.map(p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  try {
    const res = await fetch(`${OSRM_PIE}/${coords}?overview=full&geometries=geojson`);
    if (!res.ok) return null;
    const data = await res.json();
    const ruta = data.routes?.[0];
    if (data.code !== 'Ok' || !ruta) return null;
    // Se reduce el número de puntos para no guardar trazados enormes
    const todos = ruta.geometry.coordinates.map(([lon, lat]) => ({ lat, lon }));
    const paso = Math.max(1, Math.ceil(todos.length / 300));
    const path = todos.filter((_, i) => i % paso === 0 || i === todos.length - 1);
    return { path, metros: ruta.distance };
  } catch {
    return null;
  }
}

/** Puntos de un circuito alrededor de "inicio" con un perímetro aproximado. */
function puntosCircuito(inicio, km, lados = 4, giro = Math.random() * Math.PI * 2) {
  const radioM = (km * 1000) / (2 * lados * Math.sin(Math.PI / lados));
  const mLat = 111320;
  const mLon = 111320 * Math.cos((inicio.lat * Math.PI) / 180);
  // El centro queda a un radio de distancia del inicio, en dirección "giro"
  const centro = { lat: inicio.lat + (radioM * Math.sin(giro)) / mLat, lon: inicio.lon + (radioM * Math.cos(giro)) / mLon };
  const pts = [];
  for (let i = 1; i < lados; i++) {
    const ang = giro + Math.PI + (2 * Math.PI * i) / lados;
    pts.push({ lat: centro.lat + (radioM * Math.sin(ang)) / mLat, lon: centro.lon + (radioM * Math.cos(ang)) / mLon });
  }
  return [inicio, ...pts, inicio];
}

async function crearPropuestaRuta(args, ctx) {
  const ubicacion = ctx.currentPosition ? { lat: ctx.currentPosition.lat, lon: ctx.currentPosition.lon } : null;
  const nombre = String(args.nombre || 'Ruta sugerida').slice(0, 80);
  const paradasIn = parseLista(args.paradas);
  const objetivoKm = Math.min(Math.max(Number(args.distancia_km) || 3, 0.5), 15);

  // 1. Punto de inicio: la zona pedida o la ubicación del usuario
  let inicio = ubicacion ? { ...ubicacion, name: ctx.hasRealLocation ? 'Tu ubicación' : 'Inicio' } : null;
  let zona = String(args.zona || '').trim();
  // Los modelos pequeños a veces se inventan la zona: solo se usa si el usuario la ha nombrado
  if (zona && ctx.ultimoUsuario !== undefined) {
    const dicho = normalizar(ctx.ultimoUsuario);
    const palabras = normalizar(zona).split(' ').filter(w => w.length >= 4 && !['gran', 'canaria', 'santa', 'playa', 'calle'].includes(w));
    if (palabras.length && !palabras.some(w => dicho.includes(w))) zona = '';
  }
  if (zona) {
    const lugar = await buscarLugar(zona, ubicacion);
    if (!lugar) return { error: `No he encontrado "${zona}" en el mapa. Pide al usuario un nombre más concreto.` };
    inicio = { lat: lugar.lat, lon: lugar.lon, name: lugar.nombre };
  }
  if (!inicio) return { error: 'No conozco la ubicación del usuario. Pregúntale desde qué lugar quiere salir.' };

  // 2. Paradas: comercios de Latidos por nombre, coordenadas dadas, o búsqueda en el mapa
  const paradas = [];
  const noEncontradas = [];
  let comercios = null;
  for (const p of paradasIn.slice(0, 6)) {
    let lat = Number(p.lat), lon = Number(p.lon);
    let nombreParada = String(p.nombre || 'Parada').slice(0, 60);
    // Si es un comercio de Latidos, se usan sus coordenadas guardadas
    if (!comercios) { try { comercios = await ctx.fetchComercios?.() || []; } catch { comercios = []; } }
    const buscado = normalizar(nombreParada);
    const comercio = buscado.length >= 3 && comercios.find(c => {
      const n = normalizar(c.nombre);
      return n && (n === buscado || n.includes(buscado) || buscado.includes(n));
    });
    if (comercio && c_tieneCoords(comercio)) {
      lat = Number(comercio.lat); lon = Number(comercio.lon); nombreParada = String(comercio.nombre).trim();
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) {
      const lugar = await buscarLugar(zona ? `${nombreParada}, ${zona}` : nombreParada, inicio);
      if (!lugar) { noEncontradas.push(nombreParada); continue; }
      lat = lugar.lat; lon = lugar.lon;
    }
    if (haversineDistance(inicio, { lat, lon }) / 1000 > MAX_DISTANCIA_PUNTO_KM) { noEncontradas.push(nombreParada); continue; }
    paradas.push({ lat, lon, name: nombreParada });
  }
  const tipoSitio = String(args.buscar_sitios || '').trim();
  if (tipoSitio && paradas.length < 4) {
    // Primero, comercios de Latidos cuyo nombre o categoría encaje
    if (!comercios) { try { comercios = await ctx.fetchComercios?.() || []; } catch { comercios = []; } }
    const t1 = normalizar(tipoSitio), t2 = normalizar(singular(tipoSitio));
    for (const c of comercios) {
      if (paradas.length >= 4 || !c_tieneCoords(c)) continue;
      const n = normalizar(c.nombre), cat = normalizar(c.categoria);
      if ((n && (n.includes(t1) || t1.includes(n))) || (cat && (cat.includes(t2) || cat.includes(t1)))) {
        paradas.push({ lat: Number(c.lat), lon: Number(c.lon), name: String(c.nombre).trim() });
      }
    }
  }
  if (tipoSitio && paradas.length === 0) {
    // Nominatim no entiende bien los plurales ("centros comerciales"): se prueba también en singular
    let encontrados = [];
    for (const termino of [...new Set([tipoSitio, singular(tipoSitio)])]) {
      encontrados = await buscarLugares(`${termino}${zona ? `, ${zona}` : ''}`, inicio, 8);
      if (encontrados.length) break;
    }
    // Solo sitios a distancia paseable del inicio (la mitad de la distancia pedida, o 2,5 km),
    // los más cercanos primero, y como mucho 3 para que la ruta no se dispare
    const radioKm = Number(args.distancia_km) > 0 ? Math.max(1, Number(args.distancia_km) / 2) : 2.5;
    const cercanos = encontrados
      .map(l => ({ ...l, d: haversineDistance(inicio, l) }))
      .filter(l => l.d / 1000 <= radioKm)
      .sort((x, y) => x.d - y.d);
    const elegidos = [];
    for (const l of cercanos) {
      if (elegidos.length >= 3) break;
      if ([...paradas, ...elegidos].some(p => haversineDistance(p, l) < 150)) continue;
      elegidos.push({ lat: l.lat, lon: l.lon, name: String(l.nombre).slice(0, 60) });
    }
    // Orden de visita: siempre al más cercano desde donde estás
    let actual = inicio;
    while (elegidos.length) {
      elegidos.sort((x, y) => haversineDistance(actual, x) - haversineDistance(actual, y));
      actual = elegidos.shift();
      paradas.push(actual);
    }
    if (paradas.length === 0) {
      return { error: `No he encontrado "${tipoSitio}" a distancia paseable de ${inicio.name}. La ruta NO se ha creado. Díselo al usuario y propón un circuito normal o una zona más concreta.` };
    }
  }
  if (paradasIn.length > 0 && paradas.length === 0) {
    return { error: `No he encontrado ninguna de las paradas (${noEncontradas.join(', ')}) cerca del inicio. La ruta NO se ha creado. Díselo al usuario; no inventes sitios.` };
  }

  // 3. Trazado por calles
  let path = null;
  let metros = 0;
  let aproximada = false;
  const points = [inicio, ...paradas];

  if (paradas.length > 0) {
    const r = await trazarAPie([...points, inicio]);
    if (r) { path = r.path; metros = r.metros; }
  } else {
    // Circuito: se prueba una vez y se corrige el tamaño según la distancia real
    // Se guarda el intento más cercano a la distancia pedida
    let km = objetivoKm * 0.75; // las calles alargan el recorrido respecto al polígono
    let giro = Math.random() * Math.PI * 2;
    let mejorError = Infinity;
    for (let intento = 0; intento < 4; intento++) {
      const r = await trazarAPie(puntosCircuito(inicio, km, 4, giro));
      if (!r) break;
      const ratio = r.metros / 1000 / objetivoKm;
      const err = Math.abs(Math.log(ratio || 0.01));
      if (err < mejorError) { mejorError = err; path = r.path; metros = r.metros; }
      if (ratio > 0.8 && ratio < 1.25) break;
      if (ratio < 0.5) giro += Math.PI / 2; // casi no hay calles en esa dirección: se prueba otra
      else km = Math.min(km / ratio, objetivoKm * 2);
    }
  }
  if (!path) {
    // Sin servicio de rutas: líneas rectas entre puntos
    const pts = paradas.length > 0 ? [...points, inicio] : puntosCircuito(inicio, objetivoKm, 8);
    path = pts.map(({ lat, lon }) => ({ lat, lon }));
    metros = longitudRutaM(path);
    aproximada = true;
  }
  if (metros / 1000 > MAX_RUTA_KM) {
    return { error: `La ruta saldría de ${km(metros)} km, demasiado larga. Propón menos paradas o más cercanas.` };
  }

  const propuesta = {
    id: `ia-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: nombre,
    distance: km(metros),
    duration: duracionEstimadaS(metros),
    latidos_earned: 0,
    points: points.map(({ lat, lon, name }) => ({ lat, lon, name })),
    path,
    aproximada
  };
  ctx.onPropuestaRuta?.(propuesta);

  return {
    ok: true,
    hecho: 'La ruta ya aparece en un mapa dentro del chat, con un botón para guardarla. Háblale al usuario de tú.',
    nombre,
    sale_de: inicio.name,
    distancia_km: propuesta.distance,
    duracion_min: Math.round(propuesta.duration / 60),
    numero_de_paradas: paradas.length,
    paradas: paradas.map(p => p.name),
    ...(noEncontradas.length ? { paradas_no_encontradas: noEncontradas } : {}),
    ...(aproximada ? { aviso: 'No se pudo trazar por calles; es un trazado aproximado en línea recta.' } : {})
  };
}

async function ejecutarHerramienta(nombre, args, ctx) {
  const origen = ctx.currentPosition ? { lat: ctx.currentPosition.lat, lon: ctx.currentPosition.lon } : null;
  switch (nombre) {
    case 'ver_mi_perfil':
      return {
        nombre: ctx.user?.name || null,
        latidos: ctx.latidos,
        pasos_hoy: ctx.steps,
        meta_diaria_pasos: ctx.dailyGoal,
        racha_dias: ctx.racha,
        ubicacion_conocida: !!ctx.hasRealLocation,
        ...(ctx.hasRealLocation && origen ? { ubicacion: origen } : {})
      };

    case 'listar_rutas': {
      const tipo = args.tipo || 'todas';
      const res = {};
      if (tipo !== 'recomendadas') res.mias = (ctx.savedRoutes || []).slice(0, 6).map(r => resumenRuta(r, origen));
      if (tipo !== 'mias') res.recomendadas = (ctx.recommendedRoutes || []).slice(0, 6).map(r => resumenRuta(r, origen));
      return res;
    }

    case 'listar_comercios_y_bonos': {
      const comercios = await ctx.fetchComercios();
      const cat = (args.categoria || '').toLowerCase().trim();
      const lista = comercios
        .filter(c => !cat || String(c.categoria || '').toLowerCase().includes(cat))
        .map(c => {
          const bonos = (Array.isArray(c.bonos) && c.bonos.length > 0)
            ? c.bonos.map(b => ({
                titulo: b.titulo,
                coste_latidos: b.coste !== undefined ? Number(b.coste) : c.latidosNecesarios,
                ...(b.descripcion ? { descripcion: String(b.descripcion).slice(0, 80) } : {})
              }))
            : (Number(c.descuento) > 0 ? [{ titulo: `${c.descuento}% de descuento`, coste_latidos: c.latidosNecesarios, descripcion: '' }] : []);
          const conAsequible = bonos.map(b => ({ ...b, puedo_canjearlo: ctx.latidos >= b.coste_latidos }));
          const tieneCoords = Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon)) && c.lat !== null && c.lon !== null;
          return {
            nombre: c.nombre,
            categoria: c.categoria,
            direccion: c.direccion,
            ...(tieneCoords ? { lat: Number(c.lat), lon: Number(c.lon) } : {}),
            ...(tieneCoords && origen ? { distancia_km: km(haversineDistance(origen, { lat: Number(c.lat), lon: Number(c.lon) })) } : {}),
            bonos: args.solo_asequibles ? conAsequible.filter(b => b.puedo_canjearlo) : conAsequible
          };
        })
        .filter(c => !args.solo_asequibles || c.bonos.length > 0)
        .sort((a, b) => (a.distancia_km ?? 999) - (b.distancia_km ?? 999));
      ctx.onBonos?.(lista);
      return {
        importante: 'Estos son TODOS los comercios y bonos que existen. Usa solo estos nombres y cifras; no inventes otros.',
        latidos_del_usuario: ctx.latidos,
        comercios: lista.slice(0, 10)
      };
    }

    case 'proponer_ruta':
      return await crearPropuestaRuta(args, ctx);

    default:
      return { error: `Herramienta desconocida: ${nombre}` };
  }
}

function promptSistema(ctx) {
  const hoy = new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return [
    'Eres el asistente de Latidos, una app que premia caminar: al andar se ganan "latidos", que se canjean por bonos en comercios locales.',
    `Hoy es ${hoy}. El usuario se llama ${ctx.user?.name || 'usuario'}.`,
    'Ayudas a: crear rutas a pie, recomendar rutas, y recomendar bonos de comercios.',
    'Reglas:',
    '- Responde siempre en español, breve y cercano (2-5 frases o una lista corta).',
    '- Usa las herramientas para obtener datos reales. Nunca inventes rutas, comercios, bonos, precios ni coordenadas.',
    '- Cada vez que el usuario pida una ruta, crea una NUEVA con la herramienta de rutas en ese mismo turno. Nunca digas que has creado una ruta si la herramienta no te ha respondido ok.',
    '- Si nombra un pueblo, barrio o lugar, pásalo como zona. Si quiere pasar por comercios, consulta antes los comercios y usa sus coordenadas.',
    '- Cuando una ruta se crea, el usuario ya la ve en un mapa con el botón "Guardar en mis rutas". Díselo y resume distancia, duración y paradas tal como vienen en la respuesta.',
    '- Las rutas no cuestan latidos: los latidos se ganan caminando y se gastan en bonos.',
    '- Si la herramienta de rutas devuelve error, la ruta NO existe: no la describas ni inventes sitios.',
    '- No hagas preguntas si puedes resolverlo tú: usa valores por defecto razonables (3 km, desde su ubicación).',
    '- Nunca menciones herramientas, funciones, JSON ni nombres técnicos al usuario.',
    '- Al recomendar bonos, di cuántos latidos cuestan y si el usuario ya los puede canjear; si no, cuántos le faltan.',
    '- No puedes canjear bonos ni guardar nada: el usuario lo hace con los botones de la app.',
    '- Si una herramienta devuelve un error, explícalo con sencillez o inténtalo de otra forma.'
  ].join('\n');
}

/**
 * Envía la conversación a Ollama y resuelve las llamadas a herramientas.
 * @param {Array} historial mensajes {role, content} visibles (user/assistant)
 * @param {object} ctx datos del contexto de Latidos + onPropuestaRuta(propuesta)
 * @param {AbortSignal} [signal]
 * @returns {Promise<{texto: string, herramientas: string[]}>} respuesta y datos consultados
 */
export async function enviarMensajeIA(historial, ctx, signal) {
  const { url, modelo } = getConfigIA();
  const mensajes = [
    { role: 'system', content: promptSistema(ctx) },
    ...historial.map(m => ({ role: m.role, content: m.content }))
  ];
  const ultimoUsuario = [...historial].reverse().find(m => m.role === 'user')?.content || '';
  const pideRuta = PIDE_RUTA.test(ultimoUsuario);
  const pideDatos = PIDE_DATOS.test(ultimoUsuario);
  let rutasCreadas = 0;
  let corregido = false;
  const usadas = new Set();
  ctx = { ...ctx, ultimoUsuario };

  // Los modelos pequeños a veces responden sin consultar e inventan datos. Para
  // las preguntas típicas, la app consulta los datos reales antes de que responda.
  const previas = [];
  if (PIDE_BONOS.test(ultimoUsuario)) previas.push(['listar_comercios_y_bonos', {}]);
  if (PIDE_RECOMENDACION.test(ultimoUsuario) && pideRuta) previas.push(['listar_rutas', {}]);
  if (previas.length) {
    mensajes.push({ role: 'assistant', content: '', tool_calls: previas.map(([name, args]) => ({ function: { name, arguments: args } })) });
    for (const [name, args] of previas) {
      let resultado;
      try { resultado = await ejecutarHerramienta(name, args, ctx); } catch (e) { resultado = { error: e.message || String(e) }; }
      usadas.add(name);
      mensajes.push({ role: 'tool', tool_name: name, content: JSON.stringify(resultado) });
    }
  }

  for (let ronda = 0; ronda <= MAX_RONDAS_HERRAMIENTAS; ronda++) {
    let res;
    const limite = AbortSignal.timeout(TIMEOUT_MS);
    const señal = signal ? AbortSignal.any([signal, limite]) : limite;
    try {
      res = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: señal,
        body: JSON.stringify({
          model: modelo,
          messages: mensajes,
          tools: ronda < MAX_RONDAS_HERRAMIENTAS ? HERRAMIENTAS : undefined,
          stream: false,
          keep_alive: '30m',
          options: { temperature: 0.4, num_ctx: CONTEXTO_TOKENS }
        })
      });
    } catch (e) {
      if (limite.aborted) throw new Error(`El modelo ha tardado más de ${TIMEOUT_MS / 1000} s en responder. Prueba con una pregunta más concreta o un modelo más ligero.`);
      if (e.name === 'AbortError') throw e;
      throw new Error(`No pude conectar con Ollama en ${url}. ¿Está abierto?`);
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      if (res.status === 404 && txt.includes('not found')) throw new Error(`El modelo "${modelo}" no está instalado en Ollama.`);
      if (res.status === 400 && txt.includes('does not support tools')) throw new Error(`El modelo "${modelo}" no admite herramientas. Prueba con qwen2.5, llama3.1 o mistral-nemo.`);
      throw new Error(`Ollama respondió ${res.status}: ${txt.slice(0, 200)}`);
    }
    const data = await res.json();
    const msg = data.message || {};
    const llamadas = msg.tool_calls || [];

    if (llamadas.length === 0) {
      const texto = (msg.content || '').trim();
      // Los modelos pequeños a veces dicen que han creado la ruta sin hacerlo:
      // se le corrige una vez para que la cree de verdad.
      // Si consultó rutas existentes (recomendación), describirlas es legítimo
      const diceRuta = PIDE_RUTA.test(texto) && DICE_QUE_CREO.test(texto) && !usadas.has('listar_rutas');
      if (!corregido && rutasCreadas === 0 && (diceRuta || (pideDatos && usadas.size === 0)) && ronda < MAX_RONDAS_HERRAMIENTAS) {
        corregido = true;
        mensajes.push({ role: 'assistant', content: texto });
        mensajes.push({
          role: 'system',
          content: diceRuta
            ? 'Atención: en este turno NO has creado ninguna ruta, el usuario no ve nada en el mapa. Llama ahora a proponer_ruta con lo que ha pedido el usuario (usa zona si nombra un lugar).'
            : 'No has consultado ningún dato y no hace falta pedir permiso: usa ya las herramientas. Bonos o comercios: listar_comercios_y_bonos. Ruta nueva: proponer_ruta. Recomendar rutas: listar_rutas. Latidos o pasos: ver_mi_perfil.'
        });
        continue;
      }
      const limpio = texto.replace(/^\s*\(?Ruta mostrada en el mapa:.*$/gim, '').trim();
      if (rutasCreadas === 0 && diceRuta) {
        return { herramientas: [...usadas], texto: `${limpio}\n\n⚠️ Ojo: no se ha creado ninguna ruta en el mapa, lo anterior no es fiable. Prueba a pedirla de otra forma, por ejemplo «ruta de 3 km por Vecindario».` };
      }
      return { herramientas: [...usadas], texto: limpio || 'No tengo respuesta para eso, ¿puedes reformularlo?' };
    }

    mensajes.push({ role: 'assistant', content: msg.content || '', tool_calls: llamadas });
    for (const llamada of llamadas) {
      const nombre = llamada.function?.name;
      let args = llamada.function?.arguments || {};
      if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
      let resultado;
      try {
        resultado = await ejecutarHerramienta(nombre, args || {}, ctx);
        if (nombre === 'proponer_ruta' && resultado?.ok) rutasCreadas++;
        usadas.add(nombre);
      } catch (e) {
        resultado = { error: e.message || String(e) };
      }
      mensajes.push({ role: 'tool', tool_name: nombre, content: JSON.stringify(resultado) });
    }
  }
  return { herramientas: [...usadas], texto: 'He necesitado demasiados pasos para responder. ¿Puedes concretar un poco más?' };
}
