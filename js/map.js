/**
 * RoadSoS — Map Module
 * Leaflet map initialization, markers, popups, and map controls
 */

import { CATEGORIES } from './services.js';
import { getDirectionsUrl } from './utils.js';

let map = null;
let userMarker = null;
let markersLayer = null;
let userLat = null;
let userLon = null;

/**
 * Initialize the Leaflet map
 * @param {string} containerId - ID of the map container element
 * @param {number} lat - Initial center latitude
 * @param {number} lon - Initial center longitude
 * @returns {L.Map} The Leaflet map instance
 */
export function initMap(containerId, lat, lon) {
    userLat = lat;
    userLon = lon;

    map = L.map(containerId, {
        center: [lat, lon],
        zoom: 14,
        zoomControl: false,
        attributionControl: false
    });

    // CartoDB Dark Matter tiles — free, no API key
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>',
        subdomains: 'abcd',
        maxZoom: 19
    }).addTo(map);

    // Add zoom control to bottom-right
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Add attribution to bottom-left
    L.control.attribution({ position: 'bottomleft', prefix: false }).addTo(map);

    // Create markers layer group
    markersLayer = L.layerGroup().addTo(map);

    // Add user location marker
    addUserMarker(lat, lon);

    return map;
}

/**
 * Add a pulsing marker at the user's location
 * @param {number} lat - User latitude
 * @param {number} lon - User longitude
 */
function addUserMarker(lat, lon) {
    if (userMarker) {
        map.removeLayer(userMarker);
    }

    const pulsingIcon = L.divIcon({
        className: 'user-marker-container',
        html: `
            <div class="user-marker">
                <div class="user-marker-dot"></div>
                <div class="user-marker-pulse"></div>
                <div class="user-marker-pulse user-marker-pulse-delayed"></div>
            </div>
        `,
        iconSize: [40, 40],
        iconAnchor: [20, 20]
    });

    userMarker = L.marker([lat, lon], { icon: pulsingIcon, zIndexOffset: 1000 })
        .addTo(map)
        .bindPopup(createPopupContent({
            name: 'Your Location',
            isUser: true
        }), {
            className: 'glass-popup',
            closeButton: true,
            maxWidth: 250
        });
}

/**
 * Update user marker position
 * @param {number} lat - New latitude
 * @param {number} lon - New longitude
 */
export function updateUserPosition(lat, lon) {
    userLat = lat;
    userLon = lon;
    if (userMarker) {
        userMarker.setLatLng([lat, lon]);
    }
    if (map) {
        map.setView([lat, lon], map.getZoom());
    }
}

/**
 * Clear all service markers from the map
 */
export function clearMarkers() {
    if (markersLayer) {
        markersLayer.clearLayers();
    }
}

/**
 * Add service markers to the map
 * @param {Array} services - Array of service objects
 * @param {string} categoryId - Category ID for styling
 * @param {Function} onMarkerClick - Callback when a marker is clicked
 */
export function addServiceMarkers(services, categoryId, onMarkerClick) {
    const category = CATEGORIES[categoryId];
    if (!category) return;

    services.forEach((service, index) => {
        const markerIcon = L.divIcon({
            className: 'service-marker-container',
            html: `
                <div class="service-marker" style="--marker-color: ${category.color}; --marker-glow: ${category.glowColor}">
                    <span class="service-marker-icon">${category.icon}</span>
                    <span class="service-marker-number">${index + 1}</span>
                </div>
            `,
            iconSize: [36, 44],
            iconAnchor: [18, 44],
            popupAnchor: [0, -46]
        });

        const marker = L.marker([service.lat, service.lon], {
            icon: markerIcon,
            zIndexOffset: 500 - index
        })
        .addTo(markersLayer)
        .bindPopup(createPopupContent(service, category), {
            className: 'glass-popup',
            closeButton: true,
            maxWidth: 280,
            minWidth: 220
        });

        marker.on('click', () => {
            if (onMarkerClick) onMarkerClick(service, index);
        });
    });
}

/**
 * Create HTML content for a popup
 * @param {Object} service - Service data object
 * @param {Object} category - Category definition
 * @returns {string} HTML string
 */
function createPopupContent(service, category) {
    if (service.isUser) {
        return `
            <div class="popup-content popup-user">
                <div class="popup-icon">📍</div>
                <div class="popup-title">You are here</div>
            </div>
        `;
    }

    // Always show a call button — use place phone or fallback emergency number
    const fallbackNumbers = { trauma: '108', ambulance: '108', police: '100', vehicle: '1033' };
    const callNumber = service.phone
        ? service.phone.replace(/\s/g, '')
        : (fallbackNumbers[service.categoryId] || '112');

    const phone = `<a href="tel:${callNumber}" class="popup-action popup-call">
               <span>📞</span> Call
           </a>`;

    // Directions URL with user's origin for correct routing
    const directions = `
        <a href="${getDirectionsUrl(service.lat, service.lon, userLat, userLon)}" target="_blank" rel="noopener" class="popup-action popup-navigate">
            <span>🧭</span> Directions
        </a>
    `;

    const address = service.address
        ? `<div class="popup-address">${service.address}</div>`
        : '';

    return `
        <div class="popup-content">
            <div class="popup-header">
                <span class="popup-category-dot" style="background: ${category.color}"></span>
                <div class="popup-title">${service.name}</div>
            </div>
            ${address}
            <div class="popup-distance">
                <span>${service.directionArrow}</span>
                <strong>${service.distanceText}</strong> ${service.direction}
            </div>
            <div class="popup-actions">
                ${phone}
                ${directions}
            </div>
        </div>
    `;
}

/**
 * Fit map bounds to show user location and all markers
 * @param {Array} services - Array of service objects with lat/lon
 */
export function fitBoundsToResults(services) {
    if (!map || !services || services.length === 0) return;

    const points = [[userLat, userLon]];
    services.forEach(s => {
        if (s.lat && s.lon) points.push([s.lat, s.lon]);
    });

    // Only fit to nearest 5 results to keep view useful
    const nearest = points.slice(0, 6);

    if (nearest.length > 1) {
        const bounds = L.latLngBounds(nearest);
        map.fitBounds(bounds, {
            padding: [60, 60],
            maxZoom: 15
        });
    }
}

/**
 * Focus the map on a specific service
 * @param {Object} service - Service object with lat/lon
 */
export function focusOnService(service) {
    if (!map || !service) return;
    map.setView([service.lat, service.lon], 16, {
        animate: true,
        duration: 0.5
    });
}

/**
 * Get the map instance
 * @returns {L.Map|null}
 */
export function getMap() {
    return map;
}
