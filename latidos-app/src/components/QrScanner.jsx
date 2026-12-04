import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';

/**
 * Escáner de QR con la cámara trasera. Funciona en navegador (PWA) y en el WebView de Android
 * (Capacitor concede el permiso CAMERA declarado en el AndroidManifest).
 * Usa BarcodeDetector nativo cuando existe y jsQR como alternativa.
 */
const QrScanner = ({ onResult, active = true }) => {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const onResultRef = useRef(onResult);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(true);

  useEffect(() => { onResultRef.current = onResult; }, [onResult]);

  useEffect(() => {
    if (!active) return undefined;
    let stream = null;
    let stopped = false;
    let timer = null;
    let detector = null;

    const stop = () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (stream) stream.getTracks().forEach(t => t.stop());
    };

    const scanFrame = async () => {
      if (stopped) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        let text = null;
        try {
          if (detector) {
            const codes = await detector.detect(video);
            if (codes && codes.length > 0) text = codes[0].rawValue;
          } else {
            const canvas = canvasRef.current;
            const scale = Math.min(1, 640 / video.videoWidth);
            const w = Math.round(video.videoWidth * scale);
            const h = Math.round(video.videoHeight * scale);
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(video, 0, 0, w, h);
            const img = ctx.getImageData(0, 0, w, h);
            const code = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
            if (code && code.data) text = code.data;
          }
        } catch {
          // Si el detector nativo falla, pasamos a jsQR
          detector = null;
        }
        if (text && !stopped) {
          stop();
          onResultRef.current?.(text);
          return;
        }
      }
      timer = setTimeout(scanFrame, 150);
    };

    const start = async () => {
      setError('');
      setStarting(true);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError('Este dispositivo o navegador no permite usar la cámara. Abre la app con HTTPS o desde la app de Android.');
        setStarting(false);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
        if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
        const video = videoRef.current;
        video.srcObject = stream;
        await video.play().catch(() => {});

        if ('BarcodeDetector' in window) {
          try {
            const formats = await window.BarcodeDetector.getSupportedFormats();
            if (formats.includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          } catch { detector = null; }
        }
        setStarting(false);
        scanFrame();
      } catch (e) {
        setStarting(false);
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
          setError('No hay permiso para usar la cámara. Actívalo en los ajustes del navegador o de la app y vuelve a intentarlo.');
        } else if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) {
          setError('No se ha encontrado ninguna cámara en este dispositivo.');
        } else {
          setError('No se pudo abrir la cámara. Cierra otras apps que la estén usando y vuelve a intentarlo.');
        }
      }
    };

    start();
    return stop;
  }, [active]);

  return (
    <div style={{ position: 'relative', width: '100%', aspectRatio: '1 / 1', borderRadius: '1.2rem', overflow: 'hidden', backgroundColor: '#000' }}>
      <video ref={videoRef} playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', display: error ? 'none' : 'block' }} />
      <canvas ref={canvasRef} style={{ display: 'none' }} />
      {!error && (
        <div style={{ position: 'absolute', inset: '15%', border: '3px solid rgba(255,255,255,0.85)', borderRadius: '1rem', boxShadow: '0 0 0 9999px rgba(0,0,0,0.35)', pointerEvents: 'none' }} />
      )}
      {starting && !error && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: '0.9rem' }}>
          Abriendo cámara…
        </div>
      )}
      {error && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem', color: '#fff', textAlign: 'center', fontSize: '0.9rem', lineHeight: 1.4 }}>
          ⚠️ {error}
        </div>
      )}
    </div>
  );
};

export default QrScanner;
