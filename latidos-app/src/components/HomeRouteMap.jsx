import React, { useMemo } from 'react';
import { MapContainer, TileLayer, Polyline, Marker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';
import { buildColoredSegments } from '../utils/routePathPasses';

// Native SVG / CSS Leaflet Marker Icons
const userGreenMarker = L.divIcon({
  className: 'user-live-marker',
  html: `
    <div style="
      position: relative;
      width: 22px;
      height: 22px;
      background: #22c55e;
      border: 3.5px solid white;
      border-radius: 50%;
      box-shadow: 0 0 14px rgba(34,197,94,0.9), 0 3px 6px rgba(0,0,0,0.3);
      display: flex;
      align-items: center;
      justify-content: center;
      animation: pulseGreenGps 1.8s infinite;
    ">
      <div style="width: 6px; height: 6px; background: white; border-radius: 50%;"></div>
    </div>
  `,
  iconSize: [22, 22],
  iconAnchor: [11, 11]
});

const startMarkerIcon = L.divIcon({
  className: 'start-flag-marker',
  html: `
    <div style="
      background: #16a34a;
      color: white;
      border-radius: 50%;
      width: 26px;
      height: 26px;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 3px 8px rgba(0,0,0,0.35);
      border: 2px solid white;
      font-size: 13px;
    ">
      🚩
    </div>
  `,
  iconSize: [26, 26],
  iconAnchor: [13, 13]
});

const Recenter = ({ lat, lon }) => {
  const map = useMap();
  React.useEffect(() => {
    if (lat && lon) {
      map.setView([lat, lon], map.getZoom(), { animate: true });
    }
  }, [lat, lon, map]);
  return null;
};

// Colores de cada pasada (verde → amarillo → naranja → rojo)
const PASS_STYLES = [
  { level: 1, color: '#22c55e' },
  { level: 2, color: '#eab308' },
  { level: 3, color: '#f97316' },
  { level: 4, color: '#ef4444' }
];

const MAP_STYLES = `
  @keyframes pulseGreenGps {
    0% { box-shadow: 0 0 0 0 rgba(34,197,94,0.7), 0 3px 6px rgba(0,0,0,0.3); }
    70% { box-shadow: 0 0 0 12px rgba(34,197,94,0), 0 3px 6px rgba(0,0,0,0.3); }
    100% { box-shadow: 0 0 0 0 rgba(34,197,94,0), 0 3px 6px rgba(0,0,0,0.3); }
  }
  .latido-trail-glow { filter: blur(3px); }
  .latido-trail-line { stroke-linecap: round; stroke-linejoin: round; }
`;

/**
 * Mapa del latido: solo el mapa, con el recorrido iluminándose
 * según la pasada (1ª verde, 2ª amarilla, 3ª naranja, 4ª roja).
 * La lógica anti-trampas vive en useLocationTracker / routePathPasses;
 * este componente solo pinta.
 */
const HomeRouteMap = ({
  currentPosition,
  routePath = [],
  isPathLimitPaused = false
}) => {
  const currentPos = currentPosition || { lat: 28.0048, lon: -15.4158 };
  const positions = (routePath || []).map(p => [p.lat, p.lon]);
  const coloredSegments = useMemo(() => buildColoredSegments(routePath), [routePath]);

  return (
    <div style={{
      height: '260px',
      margin: '0 1rem 1rem',
      borderRadius: '1.5rem',
      overflow: 'hidden',
      boxShadow: 'var(--shadow-card)',
      position: 'relative',
      zIndex: 0
    }}>
      <style>{MAP_STYLES}</style>
      <MapContainer
        center={[currentPos.lat, currentPos.lon]}
        zoom={16}
        style={{ height: '100%', width: '100%', zIndex: 1 }}
        zoomControl={false}
        attributionControl={false}
      >
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <Recenter lat={currentPos.lat} lon={currentPos.lon} />

        {/* Halo luminoso bajo cada tramo */}
        {PASS_STYLES.map(({ level, color }) => (
          coloredSegments[level] && coloredSegments[level].length > 0 && (
            <Polyline
              key={`glow-${level}`}
              positions={coloredSegments[level]}
              pathOptions={{ color, weight: 16, opacity: 0.35, className: 'latido-trail-glow', interactive: false }}
            />
          )
        ))}

        {/* Línea del recorrido */}
        {PASS_STYLES.map(({ level, color }) => (
          coloredSegments[level] && coloredSegments[level].length > 0 && (
            <Polyline
              key={`line-${level}`}
              positions={coloredSegments[level]}
              pathOptions={{ color, weight: 6, opacity: 1, className: 'latido-trail-line', interactive: false }}
            />
          )
        ))}

        {positions.length > 0 && (
          <Marker position={positions[0]} icon={startMarkerIcon}>
            <Popup>Inicio del recorrido</Popup>
          </Marker>
        )}

        <Marker position={[currentPos.lat, currentPos.lon]} icon={userGreenMarker}>
          <Popup>Tu posición actual</Popup>
        </Marker>
      </MapContainer>

      {/* Aviso discreto sobre el mapa cuando el tramo está en rojo */}
      {isPathLimitPaused && (
        <div style={{
          position: 'absolute',
          top: '0.6rem',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 500,
          backgroundColor: 'rgba(239, 68, 68, 0.92)',
          color: 'white',
          padding: '0.3rem 0.75rem',
          borderRadius: '999px',
          fontSize: '0.72rem',
          fontWeight: '800',
          whiteSpace: 'nowrap',
          boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
          fontFamily: 'var(--font-main)'
        }}>
          Pasos en pausa · busca una calle nueva
        </div>
      )}
    </div>
  );
};

export default HomeRouteMap;
