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
const MODELO_POR_DEFECTO = import.meta.env.VITE_OLLAMA_MODEL || 'qwen2.5:7b';

const MAX_RONDAS_HERRAMIENTAS = 4;
const TIMEOUT_MS = 90000; // si el modelo tarda más, se corta con un aviso
const CONTEXTO_TOKENS = 8192; // Ollama usa 4096 por defecto y se queda corto con las herramientas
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
      description: 'Crea una propuesta de ruta a pie que el usuario verá en un mapa y podrá guardar. Usa "paradas" con coordenadas REALES sacadas de listar_comercios_y_bonos o listar_rutas (nunca inventes coordenadas). Si el usuario solo pide una distancia, no pases paradas y usa distancia_km para hacer un circuito desde su ubicación.',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', description: 'Nombre corto y atractivo para la ruta.' },
          paradas: {
            type: 'array',
            description: 'Paradas en orden, con coordenadas obtenidas de otras herramientas.',
            items: {
              type: 'object',
              properties: {
                nombre: { type: 'string' },
                lat: { type: 'number' },
                lon: { type: 'number' }
              },
              required: ['nombre', 'lat', 'lon']
            }
          },
          distancia_km: { type: 'number', description: 'Distancia aproximada deseada para un circuito sin paradas.' },
          volver_al_inicio: { type: 'boolean', description: 'Si la ruta debe terminar donde empezó. Por defecto true.' }
        },
        required: ['nombre']
      }
    }
  }
];

function crearPropuestaRuta(args, ctx) {
  const origen = ctx.currentPosition ? { lat: ctx.currentPosition.lat, lon: ctx.currentPosition.lon } : null;
  const nombre = String(args.nombre || 'Ruta sugerida').slice(0, 80);
  const volver = args.volver_al_inicio !== false;
  const paradasIn = parseLista(args.paradas);

  let points = [];
  let path = [];

  if (paradasIn.length > 0) {
    const validas = [];
    const descartadas = [];
    for (const p of paradasIn) {
      const lat = Number(p.lat), lon = Number(p.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        descartadas.push(p.nombre || '?');
        continue;
      }
      if (origen && haversineDistance(origen, { lat, lon }) / 1000 > MAX_DISTANCIA_PUNTO_KM) {
        descartadas.push(p.nombre || '?');
        continue;
      }
      validas.push({ lat, lon, name: String(p.nombre || 'Parada').slice(0, 60) });
    }
    if (validas.length === 0) {
      return { error: 'Ninguna parada tenía coordenadas válidas y cercanas. Usa coordenadas de listar_comercios_y_bonos o listar_rutas.' };
    }
    const inicio = ctx.hasRealLocation && origen ? [{ ...origen, name: 'Tu ubicación' }] : [];
    points = [...inicio, ...validas];
    path = points.map(({ lat, lon }) => ({ lat, lon }));
    if (volver && path.length > 1) path.push({ ...path[0] });
    if (descartadas.length) args._descartadas = descartadas;
  } else {
    const objetivo = Math.min(Math.max(Number(args.distancia_km) || 2, 0.5), 15);
    if (!origen) return { error: 'No conozco la ubicación del usuario para hacer un circuito.' };
    // Circuito aproximado: un polígono alrededor del usuario cuyo perímetro es la distancia pedida
    const lados = 8;
    const radioM = (objetivo * 1000) / (2 * lados * Math.sin(Math.PI / lados));
    const centro = {
      lat: origen.lat + (radioM / 111320),
      lon: origen.lon
    };
    const mLon = 111320 * Math.cos((centro.lat * Math.PI) / 180);
    for (let i = 0; i <= lados; i++) {
      const ang = -Math.PI / 2 + (2 * Math.PI * i) / lados;
      path.push({ lat: centro.lat + (radioM * Math.sin(ang)) / 111320, lon: centro.lon + (radioM * Math.cos(ang)) / mLon });
    }
    path[0] = { ...origen };
    path[path.length - 1] = { ...origen };
    points = [{ ...origen, name: 'Inicio' }];
  }

  const metros = longitudRutaM(path);
  if (metros / 1000 > MAX_RUTA_KM) {
    return { error: `La ruta saldría de ${km(metros)} km, demasiado larga. Propón menos paradas o más cercanas.` };
  }

  const propuesta = {
    id: `ia-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: nombre,
    distance: km(metros),
    duration: duracionEstimadaS(metros),
    latidos_earned: 0,
    points,
    path,
    aproximada: paradasIn.length === 0
  };
  ctx.onPropuestaRuta?.(propuesta);

  return {
    ok: true,
    mensaje: 'Ruta mostrada al usuario en un mapa con botón para guardarla.',
    nombre,
    distancia_km: propuesta.distance,
    duracion_min: Math.round(propuesta.duration / 60),
    paradas: points.map(p => p.name),
    ...(args._descartadas ? { paradas_descartadas_por_coordenadas_no_validas: args._descartadas } : {})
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
      return { latidos_del_usuario: ctx.latidos, comercios: lista.slice(0, 10) };
    }

    case 'proponer_ruta':
      return crearPropuestaRuta(args, ctx);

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
    '- Para crear una ruta usa proponer_ruta. Si quieres que pase por comercios, llama antes a listar_comercios_y_bonos y usa sus coordenadas.',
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
 * @returns {Promise<string>} texto final del asistente
 */
export async function enviarMensajeIA(historial, ctx, signal) {
  const { url, modelo } = getConfigIA();
  const mensajes = [
    { role: 'system', content: promptSistema(ctx) },
    ...historial.map(m => ({ role: m.role, content: m.content }))
  ];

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
      return (msg.content || '').trim() || 'No tengo respuesta para eso, ¿puedes reformularlo?';
    }

    mensajes.push({ role: 'assistant', content: msg.content || '', tool_calls: llamadas });
    for (const llamada of llamadas) {
      const nombre = llamada.function?.name;
      let args = llamada.function?.arguments || {};
      if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
      let resultado;
      try {
        resultado = await ejecutarHerramienta(nombre, args || {}, ctx);
      } catch (e) {
        resultado = { error: e.message || String(e) };
      }
      mensajes.push({ role: 'tool', tool_name: nombre, content: JSON.stringify(resultado) });
    }
  }
  return 'He necesitado demasiados pasos para responder. ¿Puedes concretar un poco más?';
}
