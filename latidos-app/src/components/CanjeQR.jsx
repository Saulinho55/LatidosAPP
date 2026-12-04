import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { construirPayloadQr, referenciaCorta } from '../utils/canjeQr';

/** Muestra el QR del canje activo del usuario. */
const CanjeQR = ({ activeCode, size = 220 }) => {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');

  const token = activeCode?.qrToken;
  const comercioId = activeCode?.comercioId;
  const userId = activeCode?.userId;

  useEffect(() => {
    let cancelled = false;
    setSrc('');
    setError('');
    if (!token || !comercioId || !userId) {
      setError('No se pudo crear el QR. Cancela el código y vuelve a generarlo.');
      return;
    }
    QRCode.toDataURL(construirPayloadQr({ token, comercioId, userId }), {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: size * 2,
      color: { dark: '#000000', light: '#ffffff' }
    })
      .then(url => { if (!cancelled) setSrc(url); })
      .catch(() => { if (!cancelled) setError('No se pudo crear el QR.'); });
    return () => { cancelled = true; };
  }, [token, comercioId, userId, size]);

  if (error) {
    return <p style={{ color: '#dc2626', fontSize: '0.8rem', margin: '0.5rem 0' }}>{error}</p>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.35rem', margin: '0.4rem 0' }}>
      <div style={{ backgroundColor: '#fff', padding: '0.5rem', borderRadius: '0.9rem', width: size + 16, height: size + 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {src
          ? <img src={src} width={size} height={size} alt="Código QR del bono" style={{ display: 'block', imageRendering: 'pixelated' }} />
          : <span style={{ fontSize: '0.8rem', color: '#666' }}>Generando QR…</span>}
      </div>
      <span style={{ fontFamily: 'monospace', fontSize: '0.75rem', color: 'var(--color-text-muted)', letterSpacing: '0.08em' }}>
        Ref. {referenciaCorta(activeCode?.code)}
      </span>
    </div>
  );
};

export default CanjeQR;
