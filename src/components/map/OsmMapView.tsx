import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { DeviceStatus } from '@/src/types/tami';

export interface OsmMapMarker {
  id: string;
  lat: number;
  lng: number;
  accuracy?: number;
  title: string;
  subtitle?: string;
  status?: DeviceStatus;
  isCurrentDevice?: boolean;
  isOnline?: boolean;
  color?: string;
}

interface OsmMapViewProps {
  center?: [number, number];
  zoom?: number;
  markers?: OsmMapMarker[];
  selectedMarkerId?: string | null;
  onSelectMarker?: (id: string) => void;
  interactivePick?: boolean;
  onPickLocation?: (lat: number, lng: number) => void;
  fitBounds?: boolean;
  heightClass?: string;
  className?: string;
  interactiveControls?: boolean;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createPinIcon(marker: OsmMapMarker, isSelected: boolean): L.DivIcon {
  const isLostOrLocked =
    marker.status === 'lost' || marker.status === 'locked' || marker.status === 'logged_out';

  const primaryColor = isLostOrLocked
    ? '#EF4444'
    : marker.color || (marker.isCurrentDevice ? '#16A34A' : '#22C55E');

  const ringColor = isLostOrLocked
    ? 'rgba(239, 68, 68, 0.35)'
    : marker.isOnline !== false
      ? 'rgba(34, 197, 94, 0.35)'
      : 'rgba(148, 163, 184, 0.25)';

  const size = isSelected ? 34 : 28;
  const safeLabel = escapeHtml(marker.title.slice(0, 22));

  return L.divIcon({
    className: 'tami-osm-div-icon',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
    html: `
      <div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;" title="${safeLabel}">
        <span style="position:absolute;inset:-4px;border-radius:9999px;background:${ringColor};animation:${marker.isOnline !== false || isSelected ? 'pulse 2s infinite' : 'none'};"></span>
        <span style="position:relative;width:${size}px;height:${size}px;border-radius:9999px;background:linear-gradient(135deg, ${primaryColor}, ${isLostOrLocked ? '#B91C1C' : '#DC2626'});border:2.5px solid #ffffff;box-shadow:0 6px 16px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:800;font-size:${isSelected ? 12 : 10}px;">
          ${isLostOrLocked ? '!' : marker.isCurrentDevice ? '●' : '⌖'}
        </span>
      </div>
    `,
  });
}

export function OsmMapView({
  center = [10.776889, 106.700806],
  zoom = 15,
  markers = [],
  selectedMarkerId = null,
  onSelectMarker,
  interactivePick = false,
  onPickLocation,
  fitBounds = false,
  heightClass = 'h-72',
  className = '',
  interactiveControls = true,
}: OsmMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const markerInstancesRef = useRef<Map<string, L.Marker>>(new Map());
  const hasFittedOnceRef = useRef(false);

  const onSelectMarkerRef = useRef(onSelectMarker);
  const onPickLocationRef = useRef(onPickLocation);
  onSelectMarkerRef.current = onSelectMarker;
  onPickLocationRef.current = onPickLocation;

  const validMarkers = markers.filter(
    (m) =>
      m &&
      typeof m.lat === 'number' &&
      typeof m.lng === 'number' &&
      Number.isFinite(m.lat) &&
      Number.isFinite(m.lng) &&
      !Number.isNaN(m.lat) &&
      !Number.isNaN(m.lng) &&
      m.lat >= -90 &&
      m.lat <= 90 &&
      m.lng >= -180 &&
      m.lng <= 180 &&
      !(m.lat === 0 && m.lng === 0)
  );

  const hasValidCenter =
    center &&
    typeof center[0] === 'number' &&
    typeof center[1] === 'number' &&
    Number.isFinite(center[0]) &&
    Number.isFinite(center[1]) &&
    !Number.isNaN(center[0]) &&
    !Number.isNaN(center[1]) &&
    center[0] >= -90 &&
    center[0] <= 90 &&
    center[1] >= -180 &&
    center[1] <= 180;

  const safeCenter: [number, number] = hasValidCenter ? [center[0], center[1]] : [10.776889, 106.700806];

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: safeCenter,
      zoom,
      zoomControl: interactiveControls,
      attributionControl: true,
      dragging: interactiveControls || interactivePick,
      scrollWheelZoom: interactiveControls,
      doubleClickZoom: interactiveControls,
      touchZoom: interactiveControls,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ pan: false });
    });
    resizeObserver.observe(el);

    const timer = window.setTimeout(() => {
      map.invalidateSize({ pan: false });
    }, 180);

    return () => {
      window.clearTimeout(timer);
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      markerInstancesRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (!interactivePick) return;
      if (e?.latlng && Number.isFinite(e.latlng.lat) && Number.isFinite(e.latlng.lng)) {
        onPickLocationRef.current?.(
          Number(e.latlng.lat.toFixed(6)),
          Number(e.latlng.lng.toFixed(6))
        );
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [interactivePick]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    markerInstancesRef.current.clear();

    for (const m of validMarkers) {
      const isSelected = selectedMarkerId === m.id;
      if (typeof m.accuracy === 'number' && m.accuracy > 0 && m.accuracy <= 25000) {
        const isRestricted =
          m.status === 'lost' || m.status === 'locked' || m.status === 'logged_out';
        L.circle([m.lat, m.lng], {
          radius: m.accuracy,
          color: isRestricted ? '#EF4444' : '#22C55E',
          fillColor: isRestricted ? '#EF4444' : '#22C55E',
          fillOpacity: 0.12,
          weight: 1.5,
          opacity: 0.45,
        }).addTo(group);
      }

      const leafMarker = L.marker([m.lat, m.lng], {
        icon: createPinIcon(m, isSelected),
      });

      const popupHtml = `
        <div style="min-width:160px;font-family:system-ui,sans-serif;color:#111827;">
          <div style="font-weight:700;font-size:12px;margin-bottom:2px;">${escapeHtml(m.title)}</div>
          ${m.subtitle ? `<div style="font-size:11px;color:#4B5563;line-height:1.35;">${escapeHtml(m.subtitle)}</div>` : ''}
          <div style="font-size:10px;color:#6B7280;margin-top:4px;">${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}</div>
        </div>
      `;
      leafMarker.bindPopup(popupHtml);
      leafMarker.on('click', () => {
        onSelectMarkerRef.current?.(m.id);
      });
      leafMarker.addTo(group);
      markerInstancesRef.current.set(m.id, leafMarker);
    }

    if (selectedMarkerId) {
      const target = validMarkers.find((m) => m.id === selectedMarkerId);
      if (target) {
        map.flyTo([target.lat, target.lng], Math.max(map.getZoom(), 15), {
          duration: 0.55,
        });
        return;
      }
    }

    if (fitBounds && validMarkers.length > 1 && !hasFittedOnceRef.current) {
      const bounds = L.latLngBounds(validMarkers.map((m) => [m.lat, m.lng] as [number, number]));
      map.fitBounds(bounds, { padding: [42, 42], maxZoom: 15 });
      hasFittedOnceRef.current = true;
    } else if (validMarkers.length === 1 && !hasFittedOnceRef.current) {
      map.setView([validMarkers[0].lat, validMarkers[0].lng], zoom);
      hasFittedOnceRef.current = true;
    }
  }, [validMarkers, selectedMarkerId, fitBounds, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (selectedMarkerId) return;
    if (hasValidCenter) {
      if (validMarkers.length === 0) {
        map.setView(safeCenter, zoom, { animate: true });
      }
    }
  }, [safeCenter[0], safeCenter[1], zoom, selectedMarkerId, validMarkers.length, hasValidCenter]);

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-white/[0.12] bg-[#0F131D] ${heightClass} ${className}`}
      data-swipe-ignore="true"
    >
      <div ref={containerRef} className="w-full h-full z-0" />
      {interactivePick && (
        <div className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 z-[400] px-3 py-1 rounded-full bg-black/75 backdrop-blur-md border border-white/15 text-[11px] font-semibold text-white shadow-lg">
          Chạm lên bản đồ OpenStreetMap để chọn vị trí
        </div>
      )}
      {markers.length > 0 && validMarkers.length === 0 && (
        <div className="absolute inset-0 z-[410] bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center">
          <p className="text-xs font-bold text-amber-400 mb-1">Chưa có dữ liệu tọa độ hợp lệ</p>
          <p className="text-[11px] text-white/70 max-w-xs">
            Dữ liệu vị trí hiện tại không hợp lệ hoặc chứa giá trị NaN. Vui lòng bấm cập nhật GPS mới.
          </p>
        </div>
      )}
    </div>
  );
}
