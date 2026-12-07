import React, { useEffect } from 'react';
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const TELDE = [28.0034, -15.4144];

const pin = L.divIcon({
  className: '',
  html: `<div style="width:30px;height:30px;background:var(--color-accent,#5E000E);border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:3px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.3)"></div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 30]
});

const Recentrar = ({ pos }) => {
  const map = useMap();
  useEffect(() => {
    if (pos) map.setView(pos, Math.max(map.getZoom(), 17));
  }, [pos?.[0], pos?.[1]]);
  return null;
};

const AlTocar = ({ onPick }) => {
  useMapEvents({ click: (e) => onPick({ lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6) }) });
  return null;
};

/** Mini mapa para colocar el comercio: toca el mapa o arrastra el pin. */
const UbicacionPicker = ({ lat, lon, onChange, height = 220 }) => {
  const pos = lat !== '' && lat != null && lon !== '' && lon != null && Number.isFinite(+lat) && Number.isFinite(+lon)
    ? [+lat, +lon]
    : null;

  return (
    <div style={{ height, borderRadius: '0.8rem', overflow: 'hidden', border: '1px solid var(--color-border)' }}>
      <MapContainer center={pos || TELDE} zoom={pos ? 17 : 14} style={{ height: '100%', width: '100%' }} scrollWheelZoom={false}>
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OpenStreetMap" />
        <Recentrar pos={pos} />
        <AlTocar onPick={onChange} />
        {pos && (
          <Marker
            position={pos}
            icon={pin}
            draggable
            eventHandlers={{
              dragend: (e) => {
                const ll = e.target.getLatLng();
                onChange({ lat: +ll.lat.toFixed(6), lon: +ll.lng.toFixed(6) });
              }
            }}
          />
        )}
      </MapContainer>
    </div>
  );
};

export default UbicacionPicker;
