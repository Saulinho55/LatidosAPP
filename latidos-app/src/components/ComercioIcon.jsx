import React from 'react';

/**
 * Icono de un comercio.
 * - Si el comercio tiene una imagen subida (icono_url), se muestra la imagen.
 * - Si no, se muestra su emoji sobre su color de fondo (campo color).
 * Con `plain`, el emoji se muestra como texto sin círculo de fondo (para títulos).
 */
const ComercioIcon = ({ comercio, size = 45, plain = false, style = {} }) => {
  const url = comercio?.icono_url;
  const emoji = comercio?.emoji || '🏪';

  if (plain && !url) return <span style={style}>{emoji}</span>;

  if (url) {
    return (
      <img
        src={url}
        alt={comercio?.nombre ? `Icono de ${comercio.nombre}` : 'Icono del comercio'}
        style={{
          width: size, height: size, borderRadius: '50%', objectFit: 'cover',
          flexShrink: 0, backgroundColor: comercio?.color || 'transparent',
          verticalAlign: 'middle', ...style
        }}
      />
    );
  }

  return (
    <div style={{
      width: size, height: size, borderRadius: '50%',
      backgroundColor: comercio?.color || 'var(--color-card-alt)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size * 0.55, flexShrink: 0, ...style
    }}>
      {emoji}
    </div>
  );
};

export default ComercioIcon;
