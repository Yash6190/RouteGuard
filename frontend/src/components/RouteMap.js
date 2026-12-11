
import React, { useEffect, useMemo } from 'react';
import L from 'leaflet';

// Register Leaflet.heat with the same Leaflet instance.
window.L = L;
require('leaflet.heat');

import {
  MapContainer,
  TileLayer,
  Polyline,
  CircleMarker,
  Popup,
  useMap
} from 'react-leaflet';

// Risk colours for individual checkpoint markers.
const riskColors = {
  Low: '#16a34a',
  Moderate: '#eab308',
  High: '#f97316',
  Severe: '#dc2626',
  'No Travel': '#7f1d1d'
};

// Heat intensity for each risk level.
const riskIntensity = {
  Low: 0.20,
  Moderate: 0.40,
  High: 0.65,
  Severe: 0.85,
  'No Travel': 1.0
};

// Validate coordinates.
// Checkpoint coordinates use [longitude, latitude].
function isValidCoordinate(coordinates) {
  if (!Array.isArray(coordinates) || coordinates.length < 2) {
    return false;
  }

  const longitude = Number(coordinates[0]);
  const latitude = Number(coordinates[1]);

  return (
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    Math.abs(longitude) <= 180 &&
    Math.abs(latitude) <= 90
  );
}

// Convert route geometry from [longitude, latitude]
// into Leaflet's [latitude, longitude] format.
function convertRouteGeometry(geometry = []) {
  return geometry
    .filter(isValidCoordinate)
    .map(([longitude, latitude]) => [
      Number(latitude),
      Number(longitude)
    ]);
}

// Automatically fit the map around all available routes.
function FitRoutes({ routes }) {
  const map = useMap();

  useEffect(() => {
    const coordinates = routes.flatMap(route =>
      convertRouteGeometry(route.geometry)
    );

    if (coordinates.length > 0) {
      map.fitBounds(coordinates, {
        padding: [35, 35],
        maxZoom: 12
      });
    }
  }, [routes, map]);

  return null;
}

// Create additional heat points between checkpoints.
// This makes the heatmap look more continuous.
function interpolateHeatPoints(checkpoints) {
  const sorted = [...checkpoints].sort(
    (a, b) =>
      Number(a.distance_miles) - Number(b.distance_miles)
  );

  const result = [];

  sorted.forEach((checkpoint, index) => {
    if (!isValidCoordinate(checkpoint.coordinates)) {
      return;
    }

    const longitude = Number(checkpoint.coordinates[0]);
    const latitude = Number(checkpoint.coordinates[1]);

    const intensity = riskIntensity[checkpoint.risk] ?? 0.2;

    // Include the original checkpoint.
    result.push([latitude, longitude, intensity]);

    const next = sorted[index + 1];

    if (!next || !isValidCoordinate(next.coordinates)) {
      return;
    }

    const nextLongitude = Number(next.coordinates[0]);
    const nextLatitude = Number(next.coordinates[1]);

    const nextIntensity = riskIntensity[next.risk] ?? 0.2;

    // Add intermediate points between checkpoints.
    const subdivisions = 8;

    for (let step = 1; step < subdivisions; step++) {
      const fraction = step / subdivisions;

      const interpolatedLatitude =
        latitude +
        (nextLatitude - latitude) * fraction;

      const interpolatedLongitude =
        longitude +
        (nextLongitude - longitude) * fraction;

      const interpolatedIntensity =
        intensity +
        (nextIntensity - intensity) * fraction;

      result.push([
        interpolatedLatitude,
        interpolatedLongitude,
        interpolatedIntensity
      ]);
    }
  });

  return result;
}

// Render the weather-risk heatmap.
function WeatherHeatmap({ points }) {
  const map = useMap();

  const heatPoints = useMemo(() => {
    return interpolateHeatPoints(points);
  }, [points]);

  useEffect(() => {
    if (typeof L.heatLayer !== 'function') {
      console.error(
        'Leaflet heat plugin is not registered. Check leaflet.heat installation.'
      );
      return;
    }

    if (heatPoints.length === 0) {
      return;
    }

    const heatLayer = L.heatLayer(heatPoints, {
      radius: 35,
      blur: 25,
      maxZoom: 12,
      minOpacity: 0.35,
      max: 1,

      gradient: {
        0.2: '#16a34a',
        0.4: '#eab308',
        0.65: '#f97316',
        0.85: '#dc2626',
        1.0: '#7f1d1d'
      }
    });

    heatLayer.addTo(map);

    return () => {
      map.removeLayer(heatLayer);
    };
  }, [map, heatPoints]);

  return null;
}

// Main map component.
export default function RouteMap({
  routes = [],
  selectedRoute,
  forecastOffset = 48,
  departureDatetime
}) {

  // Find the currently selected route.
  const active = useMemo(() => {
    return (
      routes.find(route => route.id === selectedRoute) ||
      routes[0] ||
      null
    );
  }, [routes, selectedRoute]);

  // Filter checkpoints according to the forecast slider.
  const visibleCheckpoints = useMemo(() => {
    if (!active) {
      return [];
    }

    if (!departureDatetime) {
      return active.checkpoints || [];
    }

    const departure = new Date(
      departureDatetime
    ).getTime();

    if (!Number.isFinite(departure)) {
      return [];
    }

    const forecastEnd =
      departure +
      Number(forecastOffset) * 60 * 60 * 1000;

    return (active.checkpoints || []).filter(cp => {
      const arrival = new Date(cp.arrival_time).getTime();

      return (
        Number.isFinite(arrival) &&
        arrival >= departure &&
        arrival <= forecastEnd
      );
    });
  }, [active, departureDatetime, forecastOffset]);

  return (
    <MapContainer
      center={[31.326, 75.576]}
      zoom={6}
      scrollWheelZoom={true}
      style={{
        height: '100%',
        width: '100%'
      }}
    >

      {/* OpenStreetMap tiles */}
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      {/* Automatically zoom to all routes */}
      <FitRoutes routes={routes} />

      {/* Weather risk heatmap */}
      <WeatherHeatmap
        points={visibleCheckpoints}
      />

      {/* Display all route alternatives */}
      {routes.map(route => {
        const positions = convertRouteGeometry(
          route.geometry
        );

        return (
          <Polyline
            key={route.id}
            positions={positions}
            pathOptions={{
              color:
                route.id === selectedRoute
                  ? '#2563eb'
                  : '#94a3b8',

              weight:
                route.id === selectedRoute
                  ? 6
                  : 3,

              opacity:
                route.id === selectedRoute
                  ? 1
                  : 0.55
            }}
          />
        );
      })}

      {/* Display selected route's weather checkpoints */}
      {visibleCheckpoints
        .filter(cp => isValidCoordinate(cp.coordinates))
        .map((cp, index) => (
          <CircleMarker
            key={`${cp.distance_miles}-${index}`}
            center={[
              Number(cp.coordinates[1]),
              Number(cp.coordinates[0])
            ]}
            radius={7}
            pathOptions={{
              color: '#ffffff',
              weight: 2,
              fillColor:
                riskColors[cp.risk] || '#64748b',
              fillOpacity: 1
            }}
          >
            <Popup>
              <strong>
                {cp.risk} Risk
              </strong>

              <br />

              Mile: {cp.distance_miles}

              <br />

              Wind: {cp.wind_mph ?? 'N/A'} mph

              <br />

              Rain: {cp.rain_in_hr ?? 'N/A'} in/hr

              <br />

              Snow: {cp.snow_in_hr ?? 'N/A'} in/hr

              <br />

              ETA: {
                new Date(
                  cp.arrival_time
                ).toLocaleString()
              }
            </Popup>
          </CircleMarker>
        ))}

    </MapContainer>
  );
}
