import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Mini editor para ajustar el icono de un comercio antes de subirlo.
 * - Arrastra para mover la imagen, rueda / pellizco / barra para hacer zoom.
 * - Girar 90°, centrar y elegir fondo (transparente, blanco o un color).
 * - La guía circular enseña cómo se verá en la app (los iconos salen redondos).
 * Devuelve con onConfirm(file) un PNG cuadrado de SALIDA × SALIDA px.
 *
 * `source` puede ser un File (imagen recién elegida) o una URL (icono ya subido).
 */
const VISOR = 280;   // px en pantalla
const SALIDA = 512;  // px del PNG final
const ZOOM_MAX = 5;

const FONDOS = [
  { id: 'transparente', label: 'Transparente' },
  { id: 'blanco', label: 'Blanco', valor: '#ffffff' },
  { id: 'color', label: 'Color' }
];

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

const IconoEditor = ({ source, colorInicial = '#5E000E', onCancel, onConfirm }) => {
  const canvasRef = useRef(null);
  const [img, setImg] = useState(null);
  const [error, setError] = useState(null);
  const [zoom, setZoom] = useState(1);        // 1 = la imagen cubre todo el cuadro
  const [pos, setPos] = useState({ x: 0, y: 0 }); // desplazamiento del centro, en px de pantalla
  const [rot, setRot] = useState(0);          // 0, 90, 180, 270
  const [fondo, setFondo] = useState('transparente');
  const [color, setColor] = useState(colorInicial);
  const [guardando, setGuardando] = useState(false);
  const punteros = useRef(new Map());
  const gesto = useRef(null);

  // Cargar la imagen
  useEffect(() => {
    let url = typeof source === 'string' ? source : null;
    let objectUrl = null;
    if (!url && source) url = objectUrl = URL.createObjectURL(source);
    if (!url) return undefined;
    const im = new Image();
    if (!objectUrl) im.crossOrigin = 'anonymous';
    im.onload = () => {
      if (!im.naturalWidth || !im.naturalHeight) {
        setError('No se ha podido leer el tamaño de la imagen. Prueba con un PNG o JPG.');
        return;
      }
      setImg(im);
      setZoom(1); setPos({ x: 0, y: 0 }); setRot(0);
    };
    im.onerror = () => setError('No se ha podido abrir la imagen.');
    im.src = url;
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [source]);

  // Medidas efectivas (con el giro aplicado)
  const girada = rot % 180 !== 0;
  const ew = img ? (girada ? img.naturalHeight : img.naturalWidth) : 1;
  const eh = img ? (girada ? img.naturalWidth : img.naturalHeight) : 1;
  const escalaCubrir = VISOR / Math.min(ew, eh);
  // Zoom mínimo: la imagen entera cabe en el cuadro (útil para logos alargados)
  const zoomMin = Math.min(ew, eh) / Math.max(ew, eh);
  const escala = escalaCubrir * zoom;

  const limitar = useCallback((p, z) => {
    const s = escalaCubrir * z;
    const mx = Math.abs(ew * s - VISOR) / 2;
    const my = Math.abs(eh * s - VISOR) / 2;
    return { x: clamp(p.x, -mx, mx), y: clamp(p.y, -my, my) };
  }, [escalaCubrir, ew, eh]);

  const fondoColor = fondo === 'blanco' ? '#ffffff' : fondo === 'color' ? color : null;

  const dibujar = useCallback((ctx, lado) => {
    const k = lado / VISOR;
    ctx.clearRect(0, 0, lado, lado);
    if (fondoColor) {
      ctx.fillStyle = fondoColor;
      ctx.fillRect(0, 0, lado, lado);
    }
    if (!img) return;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate((VISOR / 2 + pos.x) * k, (VISOR / 2 + pos.y) * k);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.scale(escala * k, escala * k);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    ctx.restore();
  }, [img, pos, rot, escala, fondoColor]);

  // Vista previa
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const lado = Math.round(VISOR * dpr);
    if (cv.width !== lado) { cv.width = lado; cv.height = lado; }
    dibujar(cv.getContext('2d'), lado);
  }, [dibujar]);

  const cambiarZoom = (z, ancla = null) => {
    const nz = clamp(z, zoomMin, ZOOM_MAX);
    setPos(p => {
      // Mantener fijo el punto bajo el dedo/ratón (ancla relativa al centro del visor)
      let np = p;
      if (ancla) {
        const f = nz / zoom;
        np = { x: ancla.x - (ancla.x - p.x) * f, y: ancla.y - (ancla.y - p.y) * f };
      }
      return limitar(np, nz);
    });
    setZoom(nz);
  };

  const puntoRelativo = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };

  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    punteros.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    gesto.current = null;
  };

  const onPointerMove = (e) => {
    const prev = punteros.current.get(e.pointerId);
    if (!prev) return;
    const actual = { x: e.clientX, y: e.clientY };
    punteros.current.set(e.pointerId, actual);
    const lista = [...punteros.current.values()];
    if (lista.length === 1) {
      setPos(p => limitar({ x: p.x + actual.x - prev.x, y: p.y + actual.y - prev.y }, zoom));
    } else if (lista.length === 2) {
      const d = Math.hypot(lista[0].x - lista[1].x, lista[0].y - lista[1].y);
      if (gesto.current) {
        const r = canvasRef.current.getBoundingClientRect();
        const centro = {
          x: (lista[0].x + lista[1].x) / 2 - r.left - r.width / 2,
          y: (lista[0].y + lista[1].y) / 2 - r.top - r.height / 2
        };
        cambiarZoom(zoom * (d / gesto.current), centro);
      }
      gesto.current = d;
    }
  };

  const onPointerUp = (e) => {
    punteros.current.delete(e.pointerId);
    gesto.current = null;
  };

  // La rueda necesita un listener no pasivo para poder evitar el scroll de la página
  const wheelRef = useRef(null);
  useEffect(() => {
    wheelRef.current = (e) => {
      e.preventDefault();
      cambiarZoom(zoom * Math.exp(-e.deltaY * 0.0015), puntoRelativo(e));
    };
  });
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return undefined;
    const h = (e) => wheelRef.current?.(e);
    cv.addEventListener('wheel', h, { passive: false });
    return () => cv.removeEventListener('wheel', h);
  }, []);

  const girar = () => {
    setRot(r => (r + 90) % 360);
    setZoom(1);
    setPos({ x: 0, y: 0 });
  };

  const reiniciar = () => { setZoom(1); setPos({ x: 0, y: 0 }); };

  const confirmar = async () => {
    if (!img) return;
    setGuardando(true);
    try {
      const cv = document.createElement('canvas');
      cv.width = SALIDA; cv.height = SALIDA;
      dibujar(cv.getContext('2d'), SALIDA);
      const blob = await new Promise((res, rej) => {
        try { cv.toBlob(b => (b ? res(b) : rej(new Error('vacío'))), 'image/png'); } catch (err) { rej(err); }
      });
      await onConfirm(new File([blob], 'icono.png', { type: 'image/png' }));
    } catch {
      setError('No se ha podido preparar la imagen. Si es un icono ya subido, vuelve a elegir el archivo desde tu dispositivo.');
    }
    setGuardando(false);
  };

  // Cerrar con Escape
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape' && !guardando) onCancel(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onCancel, guardando]);

  const boton = {
    padding: '0.55rem 0.9rem', borderRadius: '2rem', border: '1px solid var(--color-border)',
    backgroundColor: 'var(--color-background)', color: 'var(--color-text)',
    fontFamily: 'var(--font-main)', fontWeight: '600', fontSize: '0.82rem', cursor: 'pointer'
  };
  const texto = { fontFamily: 'var(--font-main)', color: 'var(--color-text-muted)', fontSize: '0.75rem', margin: 0 };
  const cuadros = 'repeating-conic-gradient(#d9d9d9 0% 25%, #f4f4f4 0% 50%) 0 0 / 16px 16px';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ajustar icono del comercio"
      style={{
        position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', zIndex: 10000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem'
      }}
    >
      <div style={{
        backgroundColor: 'var(--color-card)', borderRadius: '1.2rem', padding: '1.2rem',
        width: '100%', maxWidth: '360px', maxHeight: '100%', overflowY: 'auto',
        display: 'flex', flexDirection: 'column', gap: '0.9rem', boxShadow: '0 10px 40px rgba(0,0,0,0.35)'
      }}>
        <div>
          <p style={{ fontFamily: 'var(--font-main)', fontWeight: '700', color: 'var(--color-text)', fontSize: '1rem', margin: 0 }}>Ajustar icono</p>
          <p style={texto}>Arrastra para mover y usa el zoom para encuadrar. Lo que queda dentro del círculo es lo que se verá en la app.</p>
        </div>

        <div style={{
          position: 'relative', width: VISOR, height: VISOR, maxWidth: '100%', alignSelf: 'center',
          borderRadius: '0.8rem', overflow: 'hidden', background: fondoColor || cuadros,
          touchAction: 'none', userSelect: 'none'
        }}>
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            style={{ width: VISOR, height: VISOR, display: 'block', cursor: img ? 'grab' : 'default', touchAction: 'none' }}
          />
          {/* Guía circular: oscurece lo que queda fuera del icono */}
          <div style={{
            position: 'absolute', inset: 0, borderRadius: '50%', pointerEvents: 'none',
            boxShadow: '0 0 0 400px rgba(0,0,0,0.45)', border: '2px solid rgba(255,255,255,0.9)'
          }} />
          {!img && !error && (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontFamily: 'var(--font-main)' }}>
              Cargando…
            </div>
          )}
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontFamily: 'var(--font-main)', fontSize: '0.85rem', color: 'var(--color-text)' }}>
          <span aria-hidden="true">➖</span>
          <input
            type="range"
            aria-label="Zoom"
            min={zoomMin}
            max={ZOOM_MAX}
            step={0.01}
            value={zoom}
            disabled={!img}
            onChange={e => cambiarZoom(Number(e.target.value))}
            style={{ flex: 1, accentColor: 'var(--color-accent)' }}
          />
          <span aria-hidden="true">➕</span>
        </label>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button type="button" style={boton} onClick={girar} disabled={!img}>↻ Girar</button>
          <button type="button" style={boton} onClick={reiniciar} disabled={!img}>⤾ Centrar</button>
          <button type="button" style={boton} onClick={() => cambiarZoom(zoomMin)} disabled={!img}>Ver entera</button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
          <p style={{ ...texto, color: 'var(--color-text)', fontWeight: '600', fontSize: '0.8rem' }}>Fondo</p>
          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {FONDOS.map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFondo(f.id)}
                style={{
                  ...boton,
                  backgroundColor: fondo === f.id ? 'var(--color-header-bg)' : 'var(--color-card-alt)',
                  color: fondo === f.id ? 'var(--color-header-text)' : 'var(--color-text-muted)',
                  border: 'none'
                }}
              >
                {f.label}
              </button>
            ))}
            {fondo === 'color' && (
              <input
                type="color"
                aria-label="Color de fondo"
                value={color}
                onChange={e => setColor(e.target.value)}
                style={{ width: '40px', height: '34px', padding: 0, border: 'none', borderRadius: '8px', cursor: 'pointer' }}
              />
            )}
          </div>
          <p style={texto}>El fondo se ve cuando la imagen no llena el círculo o tiene partes transparentes.</p>
        </div>

        {error && <p style={{ ...texto, color: '#e74c3c', fontSize: '0.8rem' }}>{error}</p>}

        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
          <button type="button" style={boton} onClick={onCancel} disabled={guardando}>Cancelar</button>
          <button
            type="button"
            onClick={confirmar}
            disabled={!img || guardando}
            style={{ ...boton, border: 'none', backgroundColor: 'var(--color-text)', color: 'var(--color-card)', cursor: !img || guardando ? 'wait' : 'pointer' }}
          >
            {guardando ? 'Guardando…' : 'Usar este icono'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default IconoEditor;
