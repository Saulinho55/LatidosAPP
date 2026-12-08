import React, { useEffect, useRef, useState } from 'react';
import { useLatidos } from '../../context/LatidosContext';
import ComercioIcon from '../../components/ComercioIcon';
import UbicacionPicker from '../../components/UbicacionPicker';
import IconoEditor from '../../components/IconoEditor';
import { tieneCoordenadas, coordenadasDeEnlaceMaps, esEnlaceCortoMaps, buscarDireccion, direccionDeCoordenadas, nombreLugarDeEnlaceMaps } from '../../utils/ubicacion';

const EMPTY_FORM = {
  nombre: '', categoria: '', direccion: '', maps_url: '', lat: '', lon: '',
  color: '#5E000E', emoji: '🏪', icono_url: ''
};

const EMOJIS_SUGERIDOS = ['🏪', '☕', '🍎', '🥖', '🍕', '🍦', '🌸', '💇', '🏋️', '👕', '👟', '📚', '💊', '🐾', '🛠️', '🎁'];

// La imagen original puede ser grande: el editor la recorta y la guarda como PNG de 512 px
const MAX_ICON_BYTES = 15 * 1024 * 1024; // 15 MB

const AdminComercios = () => {
  const { fetchComercios, createComercio, updateComercio, deleteComercio, uploadComercioIcon } = useLatidos();
  const [comercios, setComercios] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [iconMode, setIconMode] = useState('emoji'); // 'emoji' | 'imagen'
  const [iconTouched, setIconTouched] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [editorSource, setEditorSource] = useState(null); // File o URL que se está ajustando
  const [saving, setSaving] = useState(false);
  const [aviso, setAviso] = useState(null); // { tipo: 'ok' | 'error', texto }
  const [ubicNota, setUbicNota] = useState(null); // mensaje bajo el mapa
  const [buscando, setBuscando] = useState(false);
  const fileInputRef = useRef(null);

  const loadComercios = async () => {
    const data = await fetchComercios();
    setComercios(data);
  };

  useEffect(() => {
    loadComercios();
  }, [fetchComercios]);

  const resetForm = () => {
    setShowForm(false);
    setEditingId(null);
    setFormData(EMPTY_FORM);
    setIconMode('emoji');
    setIconTouched(false);
    setUbicNota(null);
  };

  const setCoords = (p, nota = null) => {
    setFormData(f => ({ ...f, lat: p ? String(p.lat) : '', lon: p ? String(p.lon) : '' }));
    setUbicNota(nota);
  };

  // Si la dirección está vacía, la rellenamos a partir del sitio (nombre del enlace o calle del mapa)
  const autocompletarDireccion = async (p, url = '') => {
    if (!p) return;
    let texto = '';
    try { texto = await direccionDeCoordenadas(p.lat, p.lon); } catch { texto = ''; }
    if (!texto) texto = nombreLugarDeEnlaceMaps(url);
    if (texto) setFormData(f => (f.direccion.trim() ? f : { ...f, direccion: texto }));
  };

  const handleMapsUrl = (url) => {
    setFormData(f => ({ ...f, maps_url: url }));
    if (!url.trim()) { setUbicNota(null); return; }
    const p = coordenadasDeEnlaceMaps(url);
    if (p) {
      setCoords(p, '📍 Ubicación sacada del enlace de Google Maps.');
      autocompletarDireccion(p, url);
    } else if (esEnlaceCortoMaps(url)) {
      setUbicNota('Este enlace corto no trae la ubicación dentro. Se guardará igual; para colocar el pin, toca el mapa, busca la dirección o abre el enlace y copia la URL larga de la barra del navegador.');
    } else {
      setUbicNota('No he encontrado coordenadas en el enlace. Se guardará igual; toca el mapa para colocar el pin.');
    }
  };

  const handleBuscarDireccion = async () => {
    setBuscando(true);
    try {
      const p = await buscarDireccion(formData.direccion);
      if (p) setCoords(p, '📍 Ubicación encontrada por la dirección. Revisa el pin y muévelo si hace falta.');
      else setUbicNota('No he encontrado esa dirección. Prueba a añadir la ciudad (ej: «…, Telde») o toca el mapa.');
    } catch {
      setUbicNota('No se pudo buscar la dirección ahora mismo. Toca el mapa para colocar el pin.');
    }
    setBuscando(false);
  };

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setAviso({ tipo: 'error', texto: 'El archivo tiene que ser una imagen (PNG, JPG, WEBP o SVG).' });
      return;
    }
    if (file.size > MAX_ICON_BYTES) {
      setAviso({ tipo: 'error', texto: 'La imagen pesa más de 15 MB. Prueba con una más pequeña.' });
      return;
    }
    setAviso(null);
    setEditorSource(file);
  };

  // El editor devuelve el icono ya recortado; ahora sí lo subimos
  const handleIconoEditado = async (file) => {
    setEditorSource(null);
    setUploading(true);
    const res = await uploadComercioIcon(file);
    setUploading(false);
    if (res.success) {
      setFormData(f => ({ ...f, icono_url: res.url }));
      setIconTouched(true);
      setAviso(null);
    } else {
      setAviso({ tipo: 'error', texto: `No se pudo subir la imagen: ${res.error}` });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (iconMode === 'imagen' && !formData.icono_url) {
      setAviso({ tipo: 'error', texto: 'Sube una imagen o cambia a «Emoji y color».' });
      return;
    }
    if (!formData.direccion.trim() && !formData.maps_url.trim() && !tieneCoordenadas(formData)) {
      setAviso({ tipo: 'error', texto: 'Pon al menos la dirección, el enlace de Google Maps o marca el sitio en el mapa.' });
      return;
    }
    let coords = tieneCoordenadas(formData) ? { lat: Number(formData.lat), lon: Number(formData.lon) } : null;
    // Si solo hay dirección, intentamos ubicarla para que salga en el mapa
    if (!coords && formData.direccion.trim()) {
      try { coords = await buscarDireccion(formData.direccion); } catch { coords = null; }
    }
    // Sin dirección: la sacamos del sitio para que los vecinos sepan dónde está
    let direccion = formData.direccion.trim();
    if (!direccion && coords) {
      try { direccion = await direccionDeCoordenadas(coords.lat, coords.lon); } catch { direccion = ''; }
    }
    if (!direccion) direccion = nombreLugarDeEnlaceMaps(formData.maps_url);
    const dataToSend = {
      nombre: formData.nombre,
      categoria: formData.categoria,
      direccion,
      maps_url: formData.maps_url.trim() || null,
      lat: coords ? coords.lat : null,
      lon: coords ? coords.lon : null,
      color: formData.color,
      emoji: formData.emoji || '🏪'
    };
    // Solo enviamos el icono si se ha tocado, para no pisar el que ya tenga
    if (iconTouched) {
      dataToSend.icono_url = iconMode === 'imagen' ? formData.icono_url : null;
    }

    setSaving(true);
    const success = editingId
      ? await updateComercio(editingId, dataToSend)
      : await createComercio({ ...dataToSend, bonos: [] });
    setSaving(false);

    if (success) {
      setAviso({ tipo: 'ok', texto: `Comercio ${editingId ? 'actualizado' : 'añadido'} con éxito.${coords ? '' : ' Aún no tiene ubicación en el mapa.'}` });
      resetForm();
      loadComercios();
    } else {
      setAviso({ tipo: 'error', texto: 'Error al guardar el comercio.' });
    }
  };

  const handleEdit = (c) => {
    setEditingId(c.id);
    setFormData({
      nombre: c.nombre || '', categoria: c.categoria || '', direccion: c.direccion || '',
      maps_url: c.maps_url || '',
      lat: c.lat ?? '', lon: c.lon ?? '',
      color: c.color || '#5E000E', emoji: c.emoji || '🏪', icono_url: c.icono_url || ''
    });
    setIconMode(c.icono_url ? 'imagen' : 'emoji');
    setIconTouched(false);
    setUbicNota(null);
    setAviso(null);
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    if (window.confirm('¿Seguro que quieres borrar este comercio?')) {
      const ok = await deleteComercio(id);
      if (ok) {
        loadComercios();
      } else {
        setAviso({ tipo: 'error', texto: 'Error al borrar el comercio.' });
      }
    }
  };

  const previewComercio = {
    nombre: formData.nombre,
    color: formData.color,
    emoji: formData.emoji,
    icono_url: iconMode === 'imagen' ? formData.icono_url : ''
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.5rem', color: 'var(--color-text)' }}>
          Comercios
        </h2>
        <button
          onClick={() => {
            if (showForm) {
              resetForm();
            } else {
              setAviso(null);
              setShowForm(true);
            }
          }}
          style={{
            backgroundColor: showForm ? 'var(--color-text-muted)' : 'var(--color-accent)',
            color: 'white',
            border: 'none',
            padding: '0.6rem 1rem',
            borderRadius: '2rem',
            fontFamily: 'var(--font-main)',
            fontWeight: '600',
            cursor: 'pointer'
          }}
        >
          {showForm ? 'Cancelar' : '+ Añadir Comercio'}
        </button>
      </div>

      {aviso && (
        <div role="status" style={{
          marginBottom: '1rem',
          padding: '0.8rem 1rem',
          borderRadius: '0.8rem',
          fontFamily: 'var(--font-main)',
          fontSize: '0.85rem',
          backgroundColor: aviso.tipo === 'ok' ? 'rgba(46, 160, 67, 0.12)' : 'rgba(231, 76, 60, 0.12)',
          color: aviso.tipo === 'ok' ? '#2ea043' : '#e74c3c',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem'
        }}>
          <span>{aviso.texto}</span>
          <button onClick={() => setAviso(null)} aria-label="Cerrar aviso" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', fontSize: '1rem' }}>×</button>
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} style={{
          backgroundColor: 'var(--color-card)',
          padding: '1.5rem',
          borderRadius: '1.2rem',
          marginBottom: '2rem',
          boxShadow: 'var(--shadow-card)',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem'
        }}>
          <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', color: 'var(--color-text)', marginBottom: '0.5rem' }}>
            {editingId ? 'Editar Comercio' : 'Nuevo Comercio'}
          </h3>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <input required placeholder="Nombre" value={formData.nombre} onChange={e => setFormData({ ...formData, nombre: e.target.value })} style={inputStyle} />
            <input required placeholder="Categoría" value={formData.categoria} onChange={e => setFormData({ ...formData, categoria: e.target.value })} style={inputStyle} />
          </div>

          {/* Ubicación: dirección, enlace de Google Maps o pin en el mapa (todo opcional, al menos uno) */}
          <div style={{ border: '1px solid var(--color-border)', borderRadius: '1rem', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
            <div>
              <p style={{ fontFamily: 'var(--font-main)', fontWeight: '700', color: 'var(--color-text)', fontSize: '0.95rem', margin: 0 }}>Ubicación</p>
              <p style={{ fontFamily: 'var(--font-main)', color: 'var(--color-text-muted)', fontSize: '0.75rem', margin: 0 }}>
                Rellena lo que tengas: la dirección, el enlace de Google Maps o toca el mapa.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input placeholder="Dirección (opcional)" value={formData.direccion} onChange={e => setFormData({ ...formData, direccion: e.target.value })} style={{ ...inputStyle, flex: 1 }} />
              <button
                type="button"
                disabled={!formData.direccion.trim() || buscando}
                onClick={handleBuscarDireccion}
                title="Buscar la dirección en el mapa"
                style={{ ...inputStyle, width: 'auto', whiteSpace: 'nowrap', cursor: formData.direccion.trim() ? 'pointer' : 'not-allowed', opacity: formData.direccion.trim() ? 1 : 0.5, fontWeight: '600' }}
              >
                {buscando ? 'Buscando…' : '🔎 Ubicar'}
              </button>
            </div>
            <input
              type="url"
              placeholder="Enlace de Google Maps (opcional)"
              value={formData.maps_url}
              onChange={e => handleMapsUrl(e.target.value)}
              style={inputStyle}
            />
            <UbicacionPicker lat={formData.lat} lon={formData.lon} onChange={(p) => { setCoords(p, '📍 Pin colocado en el mapa.'); autocompletarDireccion(p); }} />
            {ubicNota && (
              <p style={{ fontFamily: 'var(--font-main)', color: 'var(--color-text-muted)', fontSize: '0.78rem', margin: 0 }}>{ubicNota}</p>
            )}
            <details>
              <summary style={{ fontFamily: 'var(--font-main)', color: 'var(--color-text-muted)', fontSize: '0.78rem', cursor: 'pointer' }}>
                Coordenadas (opcional){tieneCoordenadas(formData) ? `: ${Number(formData.lat).toFixed(5)}, ${Number(formData.lon).toFixed(5)}` : ''}
              </summary>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '0.5rem', marginTop: '0.5rem' }}>
                <input type="number" step="any" placeholder="Latitud" value={formData.lat} onChange={e => setFormData({ ...formData, lat: e.target.value })} style={inputStyle} />
                <input type="number" step="any" placeholder="Longitud" value={formData.lon} onChange={e => setFormData({ ...formData, lon: e.target.value })} style={inputStyle} />
                <button type="button" onClick={() => setCoords(null)} style={{ ...inputStyle, width: 'auto', cursor: 'pointer' }}>Quitar</button>
              </div>
            </details>
          </div>

          {/* Icono del comercio */}
          <div style={{ border: '1px solid var(--color-border)', borderRadius: '1rem', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
              <ComercioIcon comercio={previewComercio} size={56} />
              <div>
                <p style={{ fontFamily: 'var(--font-main)', fontWeight: '700', color: 'var(--color-text)', fontSize: '0.95rem', margin: 0 }}>Icono del comercio</p>
                <p style={{ fontFamily: 'var(--font-main)', color: 'var(--color-text-muted)', fontSize: '0.75rem', margin: 0 }}>Así se verá en la app.</p>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem' }}>
              {[
                { id: 'emoji', label: '😀 Emoji y color' },
                { id: 'imagen', label: '🖼️ Subir imagen' }
              ].map(op => (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => { setIconMode(op.id); setIconTouched(true); }}
                  style={{
                    flex: 1,
                    padding: '0.55rem 0.8rem',
                    borderRadius: '2rem',
                    border: 'none',
                    fontFamily: 'var(--font-main)',
                    fontWeight: '600',
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                    backgroundColor: iconMode === op.id ? 'var(--color-header-bg)' : 'var(--color-card-alt)',
                    color: iconMode === op.id ? 'var(--color-header-text)' : 'var(--color-text-muted)'
                  }}
                >
                  {op.label}
                </button>
              ))}
            </div>

            {iconMode === 'emoji' ? (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                  {EMOJIS_SUGERIDOS.map(em => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => { setFormData({ ...formData, emoji: em }); setIconTouched(true); }}
                      aria-label={`Usar ${em}`}
                      style={{
                        width: '38px', height: '38px', fontSize: '1.2rem', cursor: 'pointer',
                        borderRadius: '0.6rem',
                        border: formData.emoji === em ? '2px solid var(--color-accent)' : '1px solid var(--color-border)',
                        backgroundColor: 'var(--color-background)'
                      }}
                    >
                      {em}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: '0.8rem', alignItems: 'center' }}>
                  <label style={labelStyle}>
                    Otro emoji
                    <input
                      placeholder="Ej: ☕"
                      value={formData.emoji}
                      onChange={e => { setFormData({ ...formData, emoji: e.target.value }); setIconTouched(true); }}
                      style={{ ...inputStyle, width: '90px', marginTop: '0.3rem' }}
                    />
                  </label>
                  <label style={labelStyle}>
                    Color de fondo
                    <input
                      type="color"
                      value={formData.color}
                      onChange={e => setFormData({ ...formData, color: e.target.value })}
                      style={{ display: 'block', width: '48px', height: '40px', padding: 0, border: 'none', borderRadius: '8px', marginTop: '0.3rem', cursor: 'pointer' }}
                    />
                  </label>
                </div>
              </>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" onChange={handleFile} style={{ display: 'none' }} />
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    style={{ ...inputStyle, width: 'auto', cursor: uploading ? 'wait' : 'pointer', fontWeight: '600' }}
                  >
                    {uploading ? 'Subiendo…' : formData.icono_url ? 'Cambiar imagen' : 'Elegir imagen'}
                  </button>
                  {formData.icono_url && (
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => setEditorSource(formData.icono_url)}
                      style={{ ...inputStyle, width: 'auto', cursor: 'pointer', fontWeight: '600' }}
                    >
                      ✂️ Ajustar
                    </button>
                  )}
                  {formData.icono_url && (
                    <button
                      type="button"
                      onClick={() => { setFormData({ ...formData, icono_url: '' }); setIconTouched(true); }}
                      style={{ ...inputStyle, width: 'auto', cursor: 'pointer', color: '#e74c3c' }}
                    >
                      Quitar imagen
                    </button>
                  )}
                </div>
                <p style={{ fontFamily: 'var(--font-main)', color: 'var(--color-text-muted)', fontSize: '0.75rem', margin: 0 }}>
                  PNG, JPG, WEBP o SVG de hasta 15 MB. Al elegirla podrás recortarla, moverla y hacer zoom.
                </p>
              </div>
            )}
          </div>

          <button type="submit" disabled={saving || uploading} style={{
            backgroundColor: 'var(--color-text)',
            color: 'var(--color-card)',
            border: 'none',
            padding: '1rem',
            borderRadius: '1rem',
            fontFamily: 'var(--font-main)',
            fontWeight: '700',
            cursor: saving || uploading ? 'wait' : 'pointer',
            opacity: saving || uploading ? 0.7 : 1,
            marginTop: '0.5rem'
          }}>
            {saving ? 'Guardando…' : 'Guardar Comercio'}
          </button>
        </form>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
        {comercios.map(c => (
          <div key={c.id} style={{
            backgroundColor: 'var(--color-card)',
            padding: '1rem',
            borderRadius: '1rem',
            boxShadow: 'var(--shadow-card)',
            display: 'flex',
            alignItems: 'center',
            gap: '1rem'
          }}>
            <ComercioIcon comercio={c} size={45} />
            <div style={{ flex: 1 }}>
              <p style={{ fontFamily: 'var(--font-display)', fontWeight: '600', color: 'var(--color-text)', fontSize: '1.05rem' }}>{c.nombre}</p>
              <p style={{ fontFamily: 'var(--font-main)', color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>{[c.categoria, c.direccion].filter(Boolean).join(' • ')}</p>
              {!tieneCoordenadas(c) && (
                <p style={{ fontFamily: 'var(--font-main)', color: '#e67e22', fontSize: '0.72rem', marginTop: '0.2rem' }}>⚠️ Sin ubicación en el mapa</p>
              )}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
              <button onClick={() => handleEdit(c)} aria-label={`Editar ${c.nombre}`} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem' }}>✏️</button>
              <button onClick={() => handleDelete(c.id)} aria-label={`Borrar ${c.nombre}`} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem' }}>🗑️</button>
            </div>
          </div>
        ))}
        {comercios.length === 0 && (
          <p style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>No hay comercios dados de alta.</p>
        )}
      </div>

      {editorSource && (
        <IconoEditor
          source={editorSource}
          colorInicial={formData.color}
          onCancel={() => setEditorSource(null)}
          onConfirm={handleIconoEditado}
        />
      )}
    </div>
  );
};

const labelStyle = {
  fontFamily: 'var(--font-main)',
  fontSize: '0.78rem',
  fontWeight: '600',
  color: 'var(--color-text-muted)'
};

const inputStyle = {
  padding: '0.8rem 1rem',
  borderRadius: '0.8rem',
  border: '1px solid var(--color-border)',
  backgroundColor: 'var(--color-background)',
  color: 'var(--color-text)',
  fontFamily: 'var(--font-main)',
  fontSize: '0.9rem',
  outline: 'none',
  width: '100%',
  boxSizing: 'border-box'
};

export default AdminComercios;
