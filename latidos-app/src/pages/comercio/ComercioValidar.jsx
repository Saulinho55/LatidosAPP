import React, { useCallback, useState } from 'react';
import { useLatidos } from '../../context/LatidosContext';
import { supabaseService } from '../../services/supabaseService';
import QrScanner from '../../components/QrScanner';
import { parsearPayloadQr, referenciaCorta } from '../../utils/canjeQr';

const cardStyle = {
  backgroundColor: 'var(--color-card)',
  borderRadius: '1.5rem',
  padding: '1.5rem',
  border: '1px solid var(--color-border)',
  boxShadow: 'var(--shadow-card)'
};

const primaryBtn = (disabled) => ({
  backgroundColor: 'var(--color-accent)',
  color: '#fff',
  border: 'none',
  padding: '0.95rem',
  borderRadius: '2rem',
  fontFamily: 'var(--font-main)',
  fontWeight: '700',
  fontSize: '0.95rem',
  cursor: disabled ? 'not-allowed' : 'pointer',
  opacity: disabled ? 0.7 : 1,
  boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
  width: '100%'
});

const secondaryBtn = {
  backgroundColor: 'transparent',
  color: 'var(--color-text)',
  border: '1.5px solid var(--color-border)',
  padding: '0.8rem',
  borderRadius: '2rem',
  fontFamily: 'var(--font-main)',
  fontWeight: '700',
  fontSize: '0.88rem',
  cursor: 'pointer',
  width: '100%'
};

const ComercioValidar = () => {
  const { canjearBonoQr } = useLatidos();

  // 'scanning' | 'confirm' | 'done'
  const [step, setStep] = useState('scanning');
  const [qr, setQr] = useState(null);
  const [preview, setPreview] = useState(null);
  const [importe, setImporte] = useState('');
  const [status, setStatus] = useState(null);
  const [isValidating, setIsValidating] = useState(false);

  const reset = () => {
    setQr(null);
    setPreview(null);
    setImporte('');
    setStatus(null);
    setStep('scanning');
  };

  const handleScan = useCallback(async (texto) => {
    setStatus(null);
    let parsed;
    try {
      parsed = parsearPayloadQr(texto);
    } catch (e) {
      setStatus({ type: 'error', msg: e.message });
      setStep('done');
      return;
    }
    setQr(parsed);
    setStep('confirm');
    try {
      const tx = await supabaseService.getTransactionByQrToken(parsed.token);
      setPreview(tx || null);
      if (!tx) setStatus({ type: 'error', msg: 'Este QR no corresponde a ningún bono.' });
    } catch {
      setPreview(null);
    }
  }, []);

  const handleCanjear = async (e) => {
    e.preventDefault();
    if (!qr || !importe || parseFloat(importe) <= 0) {
      setStatus({ type: 'error', msg: 'Introduce el importe total de la compra.' });
      return;
    }
    setIsValidating(true);
    setStatus(null);
    try {
      const result = await canjearBonoQr(qr, importe);
      if (result.success) {
        const tx = result.data || preview || {};
        setStatus({
          type: 'success',
          msg: '¡Bono canjeado con éxito!',
          detail: {
            ref: referenciaCorta(qr.token),
            descuento: typeof tx.descuento === 'number' ? `${tx.descuento} € dto.` : (tx.descuento || 'Bono aplicado'),
            importe: parseFloat(importe).toFixed(2),
            fecha: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        });
        setStep('done');
      } else {
        setStatus({ type: 'error', msg: result.error || 'No se pudo canjear el bono.' });
      }
    } catch (err) {
      setStatus({ type: 'error', msg: err.message || 'Error de conexión al canjear el bono.' });
    } finally {
      setIsValidating(false);
    }
  };

  return (
    <div style={{ maxWidth: '460px', margin: '0 auto' }}>
      <div style={cardStyle}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.6rem', color: 'var(--color-text)', marginBottom: '0.4rem', fontWeight: '700' }}>
          Escanear bono del vecino
        </h2>
        <p style={{ fontFamily: 'var(--font-main)', fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '1.2rem' }}>
          {step === 'scanning'
            ? 'Apunta la cámara al QR que el cliente muestra en su móvil.'
            : step === 'confirm'
              ? 'Comprueba el bono e introduce el importe total de la compra.'
              : 'Resultado del canje.'}
        </p>

        {step === 'scanning' && <QrScanner active onResult={handleScan} />}

        {step === 'confirm' && qr && (
          <form onSubmit={handleCanjear} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ backgroundColor: 'var(--color-card-alt)', borderRadius: '1rem', padding: '1rem', fontFamily: 'var(--font-main)', fontSize: '0.88rem', color: 'var(--color-text)', lineHeight: 1.6 }}>
              <p style={{ margin: 0 }}><strong>Referencia:</strong> {referenciaCorta(qr.token)}</p>
              <p style={{ margin: 0 }}><strong>Cliente:</strong> #{qr.userId}</p>
              <p style={{ margin: 0 }}><strong>Comercio:</strong> {preview?.comercio_nombre ? `${preview.comercio_emoji || '🏪'} ${preview.comercio_nombre}` : `#${qr.comercioId}`}</p>
              {preview && (
                <p style={{ margin: 0 }}>
                  <strong>Bono:</strong> {typeof preview.descuento === 'number' ? `${preview.descuento} € dto.` : preview.descuento} ({preview.latidos_usados || 0} ❤)
                </p>
              )}
            </div>

            <div>
              <label style={{ display: 'block', fontFamily: 'var(--font-main)', fontSize: '0.82rem', color: 'var(--color-text)', fontWeight: '700', marginBottom: '0.4rem' }}>
                Importe de la compra (€) *
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                placeholder="0.00"
                value={importe}
                onChange={(e) => setImporte(e.target.value)}
                autoFocus
                style={{
                  width: '100%',
                  padding: '0.85rem 1rem',
                  borderRadius: '0.9rem',
                  border: '1.5px solid var(--color-border)',
                  backgroundColor: 'var(--color-input-bg)',
                  fontFamily: 'var(--font-main)',
                  fontSize: '1.1rem',
                  color: 'var(--color-text)',
                  outline: 'none'
                }}
                required
              />
            </div>

            {status && <StatusBox status={status} />}

            <button type="submit" disabled={isValidating} style={primaryBtn(isValidating)}>
              {isValidating ? 'Canjeando...' : '✓ Canjear y registrar venta'}
            </button>
            <button type="button" onClick={reset} style={secondaryBtn}>
              Escanear otro QR
            </button>
          </form>
        )}

        {step === 'done' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {status && <StatusBox status={status} />}
            <button type="button" onClick={reset} style={primaryBtn(false)}>
              📷 Escanear otro QR
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

const StatusBox = ({ status }) => (
  <div style={{
    padding: '1.1rem',
    borderRadius: '1rem',
    backgroundColor: status.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
    border: `1.5px solid ${status.type === 'success' ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
    color: status.type === 'success' ? '#059669' : '#dc2626',
    fontFamily: 'var(--font-main)',
    fontSize: '0.88rem'
  }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: '700', fontSize: '0.95rem', marginBottom: status.detail ? '0.4rem' : 0 }}>
      <span>{status.type === 'success' ? '🎉' : '⚠️'}</span>
      <span>{status.msg}</span>
    </div>
    {status.detail && (
      <div style={{ fontSize: '0.82rem', opacity: 0.95, lineHeight: 1.5, borderTop: '1px dashed rgba(16,185,129,0.3)', paddingTop: '0.5rem', marginTop: '0.4rem', color: 'var(--color-text)' }}>
        <p style={{ margin: 0 }}><strong>Referencia:</strong> {status.detail.ref}</p>
        <p style={{ margin: 0 }}><strong>Bono:</strong> {status.detail.descuento}</p>
        <p style={{ margin: 0 }}><strong>Total compra:</strong> {status.detail.importe} €</p>
        <p style={{ margin: 0 }}><strong>Hora:</strong> {status.detail.fecha}</p>
      </div>
    )}
  </div>
);

export default ComercioValidar;
