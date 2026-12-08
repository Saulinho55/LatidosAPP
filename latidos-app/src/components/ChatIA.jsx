import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { MapContainer, TileLayer, Polyline, CircleMarker, Tooltip } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { useLatidos } from '../context/LatidosContext';
import { enviarMensajeIA, getConfigIA, setConfigIA, listarModelos, asegurarModelo } from '../services/iaService';

const SS_CHAT = 'ia_chat_historial';

const SUGERENCIAS = [
  'Créame una ruta de 3 km',
  '¿Qué bonos puedo canjear ya?',
  'Recomiéndame una ruta para hoy',
  'Haz una ruta que pase por 2 cafeterías'
];

const cargarHistorial = () => {
  try { return JSON.parse(sessionStorage.getItem(SS_CHAT) || '[]'); } catch { return []; }
};

// ── Mapa pequeño con la ruta propuesta ───────────────────────────────────────
const MapaRuta = ({ ruta }) => {
  const posiciones = useMemo(() => (ruta.path || []).map(p => [p.lat, p.lon]), [ruta]);
  const bounds = useMemo(() => {
    if (posiciones.length === 0) return null;
    const lats = posiciones.map(p => p[0]);
    const lons = posiciones.map(p => p[1]);
    return [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]];
  }, [posiciones]);
  if (!bounds) return null;
  return (
    <div style={{ height: '170px', borderRadius: '0.9rem', overflow: 'hidden', position: 'relative', zIndex: 0 }}>
      <MapContainer bounds={bounds} boundsOptions={{ padding: [20, 20] }} style={{ height: '100%', width: '100%' }}
        zoomControl={false} attributionControl={false} scrollWheelZoom={false}>
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <Polyline positions={posiciones} pathOptions={{ color: '#5E000E', weight: 5, opacity: 0.85, dashArray: ruta.aproximada ? '8 8' : undefined }} />
        {(ruta.points || []).map((p, i) => (
          <CircleMarker key={i} center={[p.lat, p.lon]} radius={6}
            pathOptions={{ color: 'white', weight: 2, fillColor: i === 0 ? '#16a34a' : '#5E000E', fillOpacity: 1 }}>
            <Tooltip>{p.name}</Tooltip>
          </CircleMarker>
        ))}
      </MapContainer>
    </div>
  );
};

const TarjetaRuta = ({ ruta, guardada, onGuardar, onVer }) => (
  <div style={{ marginTop: '0.6rem', backgroundColor: 'var(--color-card)', border: '1px solid var(--color-border)', borderRadius: '1rem', padding: '0.6rem' }}>
    <MapaRuta ruta={ruta} />
    <div style={{ marginTop: '0.5rem', fontWeight: 700, color: 'var(--color-text)' }}>{ruta.name}</div>
    <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
      {ruta.distance} km · ~{Math.round(ruta.duration / 60)} min · {Math.max((ruta.points || []).length - 1, 0) === 0 ? 'circuito' : `${(ruta.points || []).length - 1} paradas`}
      {ruta.aproximada && ' · trazado aproximado'}
    </div>
    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
      {!guardada ? (
        <button onClick={onGuardar} style={btnPrimario}>Guardar en mis rutas</button>
      ) : (
        <button onClick={onVer} style={btnPrimario}>Ver en Rutas</button>
      )}
    </div>
  </div>
);

const NOMBRES_HERRAMIENTAS = {
  ver_mi_perfil: 'tu perfil',
  listar_rutas: 'rutas',
  listar_comercios_y_bonos: 'comercios y bonos',
  proponer_ruta: 'mapa de rutas'
};

// Bonos reales (de la base de datos), por si el modelo se equivoca al resumirlos
const TarjetaBonos = ({ comercios, latidos, onVer }) => {
  const bonos = comercios
    .flatMap(c => (c.bonos || []).map(b => ({ ...b, comercio: c.nombre })))
    .sort((a, b) => (b.puedo_canjearlo - a.puedo_canjearlo) || (a.coste_latidos - b.coste_latidos))
    .slice(0, 6);
  if (bonos.length === 0) return null;
  return (
    <div style={{ marginTop: '0.6rem', backgroundColor: 'var(--color-card-alt)', borderRadius: '0.9rem', padding: '0.5rem 0.7rem' }}>
      <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginBottom: '0.3rem' }}>Bonos disponibles en Latidos</div>
      {bonos.map((b, i) => (
        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', padding: '0.3rem 0', borderTop: i ? '1px solid var(--color-border)' : 'none', fontSize: '0.82rem' }}>
          <div>
            <div style={{ fontWeight: 600 }}>{b.titulo}</div>
            <div style={{ color: 'var(--color-text-muted)', fontSize: '0.75rem' }}>{b.comercio}</div>
          </div>
          <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700 }}>{b.coste_latidos} L</div>
            <div style={{ fontSize: '0.72rem', color: b.puedo_canjearlo ? '#16a34a' : 'var(--color-text-muted)' }}>
              {b.puedo_canjearlo ? 'Puedes canjearlo' : `Te faltan ${b.coste_latidos - latidos}`}
            </div>
          </div>
        </div>
      ))}
      <button onClick={onVer} style={{ ...btnPrimario, marginTop: '0.4rem', padding: '0.4rem 0.9rem', fontSize: '0.8rem' }}>Ver comercios</button>
    </div>
  );
};

const btnPrimario = {
  backgroundColor: 'var(--color-accent)', color: 'white', border: 'none', borderRadius: '2rem',
  padding: '0.5rem 1rem', fontSize: '0.85rem', fontWeight: 700, cursor: 'pointer'
};

// ── Panel de ajustes (URL de Ollama y modelo) ────────────────────────────────
const AjustesIA = ({ onCerrar }) => {
  const inicial = getConfigIA();
  const [url, setUrl] = useState(inicial.url);
  const [modelo, setModelo] = useState(inicial.modelo);
  const [modelos, setModelos] = useState([]);
  const [estado, setEstado] = useState('Conectando…');

  const probar = async (avisar = true) => {
    if (avisar) setEstado('Conectando…');
    try {
      const lista = await listarModelos(url.replace(/\/+$/, ''));
      setModelos(lista);
      setEstado(lista.length ? `Conectado: ${lista.length} modelo(s) instalados.` : 'Conectado, pero no hay modelos instalados.');
    } catch (e) {
      setEstado(`Sin conexión: ${e.message}`);
    }
  };

  useEffect(() => { probar(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const guardar = () => { setConfigIA({ url, modelo }); onCerrar(); };

  const input = { width: '100%', padding: '0.5rem 0.7rem', borderRadius: '0.7rem', border: '1px solid var(--color-border)', backgroundColor: 'var(--color-card)', color: 'var(--color-text)', fontSize: '0.9rem', boxSizing: 'border-box' };

  return (
    <div style={{ padding: '1rem', borderBottom: '1px solid var(--color-border)', backgroundColor: 'var(--color-card-alt)' }}>
      <label style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>Dirección de Ollama</label>
      <input value={url} onChange={e => setUrl(e.target.value)} style={input} placeholder="/ollama o http://localhost:11434" />
      <label style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', display: 'block', marginTop: '0.5rem' }}>Modelo</label>
      {modelos.length > 0 ? (
        <select value={modelo} onChange={e => setModelo(e.target.value)} style={input}>
          {!modelos.includes(modelo) && <option value={modelo}>{modelo} (no instalado)</option>}
          {modelos.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      ) : (
        <input value={modelo} onChange={e => setModelo(e.target.value)} style={input} />
      )}
      <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', marginTop: '0.4rem' }}>{estado}</div>
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem' }}>
        <button onClick={() => probar()} style={{ ...btnPrimario, backgroundColor: 'transparent', color: 'var(--color-accent)', border: '1px solid var(--color-accent)' }}>Probar conexión</button>
        <button onClick={guardar} style={btnPrimario}>Guardar</button>
      </div>
    </div>
  );
};

// ── Chat ─────────────────────────────────────────────────────────────────────
const ChatIA = () => {
  const ctx = useLatidos();
  const location = useLocation();
  const navigate = useNavigate();
  const [abierto, setAbierto] = useState(false);
  const [ajustes, setAjustes] = useState(false);
  const [mensajes, setMensajes] = useState(cargarHistorial);
  const [texto, setTexto] = useState('');
  const [pensando, setPensando] = useState(false);
  const [guardadas, setGuardadas] = useState({});
  const abortRef = useRef(null);
  const enviandoRef = useRef(false);
  const finRef = useRef(null);
  const [modeloActual, setModeloActual] = useState(() => getConfigIA().modelo);

  // Al abrir el chat, si el modelo elegido no está instalado se usa uno que sí lo esté
  useEffect(() => {
    if (!abierto) return;
    asegurarModelo().then(m => { if (m) setModeloActual(m); }).catch(() => {});
  }, [abierto, ajustes]);

  useEffect(() => {
    sessionStorage.setItem(SS_CHAT, JSON.stringify(mensajes.slice(-40)));
  }, [mensajes]);

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [mensajes, pensando, abierto]);

  const rol = ctx?.user?.role;
  const visible = ctx?.isAuthenticated && rol !== 'admin' && rol !== 'superadmin' && rol !== 'comercio'
    && !location.pathname.startsWith('/login');
  if (!visible) return null;

  const enviar = async (contenido) => {
    const limpio = (contenido ?? texto).trim();
    if (!limpio || pensando || enviandoRef.current) return;
    enviandoRef.current = true;
    setTexto('');
    const nuevos = [...mensajes, { role: 'user', content: limpio }];
    setMensajes(nuevos);
    setPensando(true);

    const rutas = [];
    let bonos = null;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const respuesta = await enviarMensajeIA(
        // Solo lo último de la conversación, para que no copie respuestas antiguas
        nuevos.filter(m => !m.error).slice(-6).map(m => ({ role: m.role, content: m.content })),
        { ...ctx, onPropuestaRuta: (r) => rutas.push(r), onBonos: (lista) => { bonos = lista; } },
        controller.signal
      );
      setMensajes(prev => [...prev, { role: 'assistant', content: respuesta.texto, rutas, bonos, herramientas: respuesta.herramientas }]);
    } catch (e) {
      if (e.name !== 'AbortError') {
        setMensajes(prev => [...prev, { role: 'assistant', content: e.message || 'Algo ha fallado.', error: true, rutas }]);
      }
    } finally {
      setPensando(false);
      enviandoRef.current = false;
      abortRef.current = null;
    }
  };

  const guardarRuta = async (ruta) => {
    const { id: _id, aproximada: _a, ...datos } = ruta;
    await ctx.saveRoute(datos);
    setGuardadas(prev => ({ ...prev, [ruta.id]: true }));
  };

  const reiniciar = () => {
    abortRef.current?.abort();
    setMensajes([]);
    setGuardadas({});
  };

  if (!abierto) {
    return (
      <button
        onClick={() => setAbierto(true)}
        aria-label="Abrir asistente de IA"
        style={{
          position: 'fixed', bottom: '6rem', right: 'max(1rem, calc(50% - 250px + 1rem))', zIndex: 900,
          width: '56px', height: '56px', borderRadius: '50%', border: 'none', cursor: 'pointer',
          backgroundColor: 'var(--color-accent)', color: 'white', fontSize: '1.5rem',
          boxShadow: '0 6px 18px rgba(0,0,0,0.25)'
        }}
      >✨</button>
    );
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 2000, backgroundColor: 'rgba(0,0,0,0.35)',
      display: 'flex', justifyContent: 'center'
    }}>
      <div style={{
        width: '100%', maxWidth: '500px', height: '100%', backgroundColor: 'var(--color-primary)',
        display: 'flex', flexDirection: 'column'
      }}>
        {/* Cabecera */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.9rem 1rem', borderBottom: '1px solid var(--color-border)', backgroundColor: 'var(--color-card)' }}>
          <div style={{ fontSize: '1.4rem' }}>✨</div>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, color: 'var(--color-text)', fontFamily: 'var(--font-display)' }}>Asistente Latidos</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>Beta · {modeloActual}</div>
          </div>
          <button onClick={() => setAjustes(a => !a)} aria-label="Ajustes" style={iconBtn}>⚙️</button>
          <button onClick={reiniciar} aria-label="Nueva conversación" style={iconBtn}>🗑️</button>
          <button onClick={() => setAbierto(false)} aria-label="Cerrar" style={iconBtn}>✕</button>
        </div>

        {ajustes && <AjustesIA onCerrar={() => setAjustes(false)} />}

        {/* Mensajes */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>
          {mensajes.length === 0 && (
            <div style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem', textAlign: 'center', marginTop: '1.5rem' }}>
              <div style={{ fontSize: '2.2rem' }}>👟</div>
              <p>Hola{ctx.user?.name ? `, ${ctx.user.name.split(' ')[0]}` : ''}. Puedo crearte rutas, recomendarte paseos y decirte qué bonos te convienen.</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'center', marginTop: '1rem' }}>
                {SUGERENCIAS.map(s => (
                  <button key={s} onClick={() => enviar(s)} style={{
                    border: '1px solid var(--color-border)', backgroundColor: 'var(--color-card)', color: 'var(--color-text)',
                    borderRadius: '2rem', padding: '0.45rem 0.8rem', fontSize: '0.82rem', cursor: 'pointer'
                  }}>{s}</button>
                ))}
              </div>
            </div>
          )}

          {mensajes.map((m, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start', marginBottom: '0.7rem' }}>
              <div style={{
                maxWidth: '85%', padding: '0.6rem 0.85rem', borderRadius: '1rem', whiteSpace: 'pre-wrap', lineHeight: 1.45, fontSize: '0.92rem',
                backgroundColor: m.role === 'user' ? 'var(--color-accent)' : (m.error ? '#fde8e8' : 'var(--color-card)'),
                color: m.role === 'user' ? 'white' : (m.error ? '#8a1c1c' : 'var(--color-text)'),
                border: m.role === 'user' ? 'none' : '1px solid var(--color-border)',
                borderBottomRightRadius: m.role === 'user' ? '0.3rem' : '1rem',
                borderBottomLeftRadius: m.role === 'user' ? '1rem' : '0.3rem'
              }}>
                {m.content}
                {m.bonos && m.bonos.length > 0 && (
                  <TarjetaBonos comercios={m.bonos} latidos={ctx.latidos}
                    onVer={() => { setAbierto(false); navigate('/comercios'); }} />
                )}
                {m.role === 'assistant' && !m.error && (
                  <div style={{ marginTop: '0.4rem', fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>
                    {m.herramientas?.length
                      ? `Datos consultados: ${m.herramientas.map(h => NOMBRES_HERRAMIENTAS[h] || h).join(', ')}`
                      : 'Sin consultar datos de la app'}
                  </div>
                )}
                {(m.rutas || []).map(r => (
                  <TarjetaRuta key={r.id} ruta={r} guardada={!!guardadas[r.id]}
                    onGuardar={() => guardarRuta(r)}
                    onVer={() => { setAbierto(false); navigate('/rutas'); }} />
                ))}
              </div>
            </div>
          ))}

          {pensando && (
            <div style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem', marginBottom: '0.7rem' }}>Pensando…</div>
          )}
          <div ref={finRef} />
        </div>

        {/* Entrada */}
        <form onSubmit={e => { e.preventDefault(); enviar(); }}
          style={{ display: 'flex', gap: '0.5rem', padding: '0.75rem', borderTop: '1px solid var(--color-border)', backgroundColor: 'var(--color-card)' }}>
          <input
            value={texto}
            onChange={e => setTexto(e.target.value)}
            placeholder="Pregúntame por rutas o bonos…"
            style={{ flex: 1, padding: '0.7rem 1rem', borderRadius: '2rem', border: '1px solid var(--color-border)', backgroundColor: 'var(--color-card-alt)', color: 'var(--color-text)', fontSize: '0.95rem' }}
          />
          {pensando ? (
            <button type="button" onClick={() => abortRef.current?.abort()} style={btnPrimario}>Parar</button>
          ) : (
            <button type="submit" disabled={!texto.trim()} style={{ ...btnPrimario, opacity: texto.trim() ? 1 : 0.5 }}>Enviar</button>
          )}
        </form>
      </div>
    </div>
  );
};

const iconBtn = { background: 'transparent', border: 'none', fontSize: '1.05rem', cursor: 'pointer', padding: '0.3rem', color: 'var(--color-text)' };

export default ChatIA;
