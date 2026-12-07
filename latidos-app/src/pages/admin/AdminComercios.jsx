import React, { useEffect, useRef, useState } from 'react';
import { useLatidos } from '../../context/LatidosContext';
import ComercioIcon from '../../components/ComercioIcon';

const EMPTY_FORM = {
  nombre: '', categoria: '', direccion: '', lat: '', lon: '',
  color: '#5E000E', emoji: '🏪', icono_url: ''
};

const EMOJIS_SUGERIDOS = ['🏪', '☕', '🍎', '🥖', '🍕', '🍦', '🌸', '💇', '🏋️', '👕', '👟', '📚', '💊', '🐾', '🛠️', '🎁'];

const MAX_ICON_BYTES = 1024 * 1024; // 1 MB

const AdminComercios = () => {
  const { fetchComercios, createComercio, updateComercio, deleteComercio, uploadComercioIcon } = useLatidos();
  const [comercios, setComercios] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [iconMode, setIconMode] = useState('emoji'); // 'emoji' | 'imagen'
  const [iconTouched, setIconTouched] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aviso, setAviso] = useState(null); // { tipo: 'ok' | 'error', texto }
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
      setAviso({ tipo: 'error', texto: 'La imagen pesa más de 1 MB. Prueba con una más pequeña.' });
      return;
    }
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
    const dataToSend = {
      nombre: formData.nombre,
      categoria: formData.categoria,
      direccion: formData.direccion,
      lat: parseFloat(formData.lat),
      lon: parseFloat(formData.lon),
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
      setAviso({ tipo: 'ok', texto: `Comercio ${editingId ? 'actualizado' : 'añadido'} con éxito.` });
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
      lat: c.lat ?? '', lon: c.lon ?? '',
      color: c.color || '#5E000E', emoji: c.emoji || '🏪', icono_url: c.icono_url || ''
    });
    setIconMode(c.icono_url ? 'imagen' : 'emoji');
    setIconTouched(false);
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
            <input required placeholder="Dirección" value={formData.direccion} onChange={e => setFormData({ ...formData, direccion: e.target.value })} style={{ ...inputStyle, gridColumn: '1 / -1' }} />
            <input required type="number" step="any" placeholder="Latitud" value={formData.lat} onChange={e => setFormData({ ...formData, lat: e.target.value })} style={inputStyle} />
            <input required type="number" step="any" placeholder="Longitud" value={formData.lon} onChange={e => setFormData({ ...formData, lon: e.target.value })} style={inputStyle} />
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
                      onClick={() => { setFormData({ ...formData, icono_url: '' }); setIconTouched(true); }}
                      style={{ ...inputStyle, width: 'auto', cursor: 'pointer', color: '#e74c3c' }}
                    >
                      Quitar imagen
                    </button>
                  )}
                </div>
                <p style={{ fontFamily: 'var(--font-main)', color: 'var(--color-text-muted)', fontSize: '0.75rem', margin: 0 }}>
                  PNG, JPG, WEBP o SVG de hasta 1 MB. Mejor cuadrada.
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
              <p style={{ fontFamily: 'var(--font-main)', color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>{c.categoria} • {c.direccion}</p>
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
