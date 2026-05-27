/**
 * RoadSoS — Services Module (v3 — Quality Focused)
 * Better Overpass queries with result quality filtering
 * Removes junk/incorrectly tagged OSM data
 */

import { haversineDistance, formatDistance, calculateBearing, bearingToDirection, bearingToArrow } from './utils.js';

// Overpass endpoints
const OVERPASS_ENDPOINTS = [
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];

const SEARCH_RADIUS = 5000; // 5km
const REQUEST_TIMEOUT = 15000;
const cache = new Map();
let bestEndpoint = 0;

/**
 * Category definitions with better query tags
 */
export const CATEGORIES = {
    trauma: {
        id: 'trauma', label: 'Trauma Centres', icon: '🏥',
        color: '#ef4444', glowColor: 'rgba(239, 68, 68, 0.4)',
        // Only get things explicitly tagged as hospitals AND that have a name
        overpassQuery: `(
  nwr["amenity"="hospital"]["name"];
  nwr["healthcare"="hospital"]["name"];
);`
    },
    ambulance: {
        id: 'ambulance', label: 'Ambulance', icon: '🚑',
        color: '#f59e0b', glowColor: 'rgba(245, 158, 11, 0.4)',
        // Hospitals + ambulance stations + fire stations (all provide ambulance in India)
        overpassQuery: `(
  nwr["amenity"="hospital"]["name"];
  nwr["emergency"="ambulance_station"];
  nwr["amenity"="fire_station"];
);`
    },
    vehicle: {
        id: 'vehicle', label: 'Vehicle Rescue', icon: '🔧',
        color: '#3b82f6', glowColor: 'rgba(59, 130, 246, 0.4)',
        overpassQuery: `(
  nwr["shop"="car_repair"]["name"];
  nwr["craft"="mechanic"];
  nwr["shop"="motorcycle_repair"];
  nwr["shop"="car_parts"]["name"];
);`
    },
    police: {
        id: 'police', label: 'Police', icon: '👮',
        color: '#8b5cf6', glowColor: 'rgba(139, 92, 246, 0.4)',
        overpassQuery: `(
  nwr["amenity"="police"];
  nwr["office"="government"]["government"="police"];
);`
    },
    contacts: {
        id: 'contacts', label: 'Emergency', icon: '📞',
        color: '#10b981', glowColor: 'rgba(16, 185, 129, 0.4)',
        overpassQuery: null
    }
};

/**
 * India emergency contact numbers
 */
export const EMERGENCY_CONTACTS = [
    { name: 'National Emergency', number: '112', icon: '🆘', description: 'Unified emergency — Police, Fire, Ambulance', priority: true },
    { name: 'Ambulance', number: '108', icon: '🚑', description: 'Emergency medical response', priority: true },
    { name: 'Police', number: '100', icon: '👮', description: 'Police control room', priority: true },
    { name: 'Fire', number: '101', icon: '🔥', description: 'Fire brigade', priority: false },
    { name: 'Road Accident', number: '1073', icon: '🚗', description: 'Road accident emergency service', priority: true },
    { name: 'Highway Help', number: '1033', icon: '🛣️', description: 'National highway roadside assistance', priority: false },
    { name: 'Women Helpline', number: '1091', icon: '🛡️', description: 'Women\'s safety helpline', priority: false },
    { name: 'Disaster Mgmt', number: '1078', icon: '⚠️', description: 'Disaster management services', priority: false },
    { name: 'Medical Helpline', number: '104', icon: '💊', description: 'General medical advice', priority: false },
    { name: 'Child Helpline', number: '1098', icon: '👶', description: 'Child protection helpline', priority: false }
];

/**
 * Words that indicate a result is NOT a real hospital/emergency service
 * (incorrectly tagged on OSM)
 */
const JUNK_NAME_PATTERNS = [
    /private\s*limited/i, /pvt\s*ltd/i, /\bllp\b/i, /\binc\b/i,
    /software/i, /tech\s*park/i, /\bIT\b/, /\boffice\b(?!r)/i,
    /restaurant/i, /hotel(?!\s*hospital)/i, /lodge/i, /resort/i,
    /school/i, /college/i, /university/i, /academy/i,
    /mall/i, /shopping/i, /cinema/i, /theater/i,
    /salon/i, /parlour/i, /beauty/i, /spa(?!\s*hospital)/i,
    /gym\b/i, /fitness/i, /yoga/i,
    /temple/i, /mosque/i, /church/i, /gurudwara/i,
    /apartment/i, /residency/i, /\btower\b/i,
    /playground/i,
    /^unnamed$/i, /^\s*$/
];

/**
 * Words that BOOST a result's relevance for hospitals
 */
const HOSPITAL_KEYWORDS = [
    /hospital/i, /medical/i, /clinic/i, /health/i, /nursing/i,
    /trauma/i, /emergency/i, /care/i, /dispensary/i,
    /\bICU\b/i, /diagnostic/i, /ortho/i, /maternity/i,
    /charitable/i, /trust/i, /foundation/i, /government/i,
    /govt/i, /municipal/i, /district/i, /civil/i,
    /ayurvedic/i, /homeopathy/i, /polyclinic/i
];

/**
 * Build Overpass query with bounding box
 * No result limit — we get ALL results and sort by distance ourselves
 */
function buildQuery(categoryId, lat, lon, radius) {
    const category = CATEGORIES[categoryId];
    if (!category || !category.overpassQuery) return null;

    // Police and ambulance are less dense — use wider radius
    const effectiveRadius = (categoryId === 'police' || categoryId === 'ambulance') 
        ? Math.max(radius, 8000) 
        : radius;

    const latDelta = effectiveRadius / 111320;
    const lonDelta = effectiveRadius / (111320 * Math.cos(lat * Math.PI / 180));

    const south = (lat - latDelta).toFixed(6);
    const west = (lon - lonDelta).toFixed(6);
    const north = (lat + latDelta).toFixed(6);
    const east = (lon + lonDelta).toFixed(6);

    // No result limit — get ALL results in bbox, we sort/filter client-side
    return `[out:json][timeout:20][bbox:${south},${west},${north},${east}];
${category.overpassQuery}
out center tags;`;
}

/**
 * Check if a name looks like junk data
 */
function isJunkName(name) {
    if (!name || name.length < 2) return true;
    return JUNK_NAME_PATTERNS.some(pattern => pattern.test(name));
}

/**
 * Calculate a quality score for a result (higher = better)
 */
function qualityScore(tags, categoryId) {
    let score = 0;
    const name = (tags.name || '').toLowerCase();

    // Has a proper name = good
    if (tags.name && tags.name.length > 3) score += 5;

    // Has phone/website = real place
    if (tags.phone || tags['contact:phone']) score += 3;
    if (tags.website || tags['contact:website']) score += 2;

    // Has address = real place
    if (tags['addr:street'] || tags['addr:city']) score += 2;

    // Has opening hours = real place
    if (tags.opening_hours) score += 1;

    // Category-specific boosts
    if (categoryId === 'trauma' || categoryId === 'ambulance') {
        if (HOSPITAL_KEYWORDS.some(p => p.test(name))) score += 5;
        if (tags.emergency === 'yes') score += 4;
        if (tags.healthcare) score += 3;
        if (tags['beds'] || tags['capacity']) score += 2;
    }

    if (categoryId === 'police') {
        if (/police/i.test(name)) score += 5;
        if (/station/i.test(name)) score += 3;
    }

    return score;
}

/**
 * Fetch with timeout
 */
async function fetchWithTimeout(url, timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        const response = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        return response;
    } catch (err) {
        clearTimeout(timer);
        if (err.name === 'AbortError') throw new Error('Request timed out');
        throw err;
    }
}

/**
 * Try fetching from one endpoint
 */
async function tryEndpoint(endpoint, query) {
    const url = `${endpoint}?data=${encodeURIComponent(query)}`;
    const response = await fetchWithTimeout(url, REQUEST_TIMEOUT);

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const text = await response.text();
    if (text.trimStart().startsWith('<')) throw new Error('Rate limited');

    return JSON.parse(text);
}

/**
 * Parse and filter results for quality
 */
function parseAndFilter(elements, userLat, userLon, categoryId) {
    const results = [];

    for (const el of elements) {
        const lat = el.center ? el.center.lat : el.lat;
        const lon = el.center ? el.center.lon : el.lon;
        if (!lat || !lon) continue;

        const tags = el.tags || {};
        const name = tags.name || tags['name:en'] || tags.operator || '';

        // Skip junk entries — but NOT for police/fire (these are always real tagged entries)
        if (categoryId !== 'police' && isJunkName(name)) continue;

        // For hospitals, skip entries with no name (unreliable)
        // For police, use a default name if missing
        if (categoryId === 'trauma' && !name) continue;
        const displayName = name || (categoryId === 'police' ? 'Police Station' : 'Unnamed');

        const distance = haversineDistance(userLat, userLon, lat, lon);
        const bearing = calculateBearing(userLat, userLon, lat, lon);
        const score = qualityScore(tags, categoryId);

        results.push({
            id: el.id, type: el.type, categoryId, name: displayName,
            lat, lon, distance, score,
            distanceText: formatDistance(distance),
            direction: bearingToDirection(bearing),
            directionArrow: bearingToArrow(bearing),
            phone: tags.phone || tags['contact:phone'] || null,
            address: buildAddress(tags),
            website: tags.website || null,
            openingHours: tags.opening_hours || null,
        });
    }

    // Sort by: quality score (descending) first, then distance (ascending)
    results.sort((a, b) => {
        // High-quality results first within similar distance ranges
        const distA = Math.floor(a.distance / 500); // group by 500m bands
        const distB = Math.floor(b.distance / 500);
        if (distA !== distB) return distA - distB; // closer band first
        return b.score - a.score; // within same band, higher quality first
    });

    return results;
}

function buildAddress(tags) {
    const parts = [];
    if (tags['addr:street']) parts.push(tags['addr:street']);
    if (tags['addr:suburb'] || tags['addr:neighbourhood']) parts.push(tags['addr:suburb'] || tags['addr:neighbourhood']);
    if (tags['addr:city']) parts.push(tags['addr:city']);
    return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * Main fetch function with retry and quality filtering
 */
export async function fetchNearbyServices(categoryId, lat, lon) {
    if (categoryId === 'contacts') return EMERGENCY_CONTACTS;

    // Check cache
    const cacheKey = `${categoryId}_${lat.toFixed(3)}_${lon.toFixed(3)}`;
    if (cache.has(cacheKey)) {
        const cached = cache.get(cacheKey);
        if (Date.now() - cached.ts < 300000) return cached.data;
    }

    const query = buildQuery(categoryId, lat, lon, SEARCH_RADIUS);
    if (!query) return [];

    // Try endpoints
    const endpointOrder = [];
    for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
        endpointOrder.push(OVERPASS_ENDPOINTS[(bestEndpoint + i) % OVERPASS_ENDPOINTS.length]);
    }

    let lastError;

    for (let i = 0; i < endpointOrder.length; i++) {
        const endpoint = endpointOrder[i];
        const host = new URL(endpoint).hostname;

        try {
            console.log(`[RoadSoS] ${categoryId} → ${host}...`);
            const start = Date.now();

            const data = await tryEndpoint(endpoint, query);
            const rawCount = (data.elements || []).length;
            const results = parseAndFilter(data.elements || [], lat, lon, categoryId);

            console.log(`[RoadSoS] ✅ ${results.length} quality ${categoryId} (${rawCount} raw, ${rawCount - results.length} filtered out) in ${Date.now() - start}ms`);

            bestEndpoint = OVERPASS_ENDPOINTS.indexOf(endpoint);
            cache.set(cacheKey, { data: results, ts: Date.now() });
            return results;

        } catch (err) {
            lastError = err;
            console.warn(`[RoadSoS] ⚠️ ${host}: ${err.message}`);
        }
    }

    console.error(`[RoadSoS] ❌ All attempts failed for ${categoryId}`);
    throw lastError || new Error('All servers unreachable');
}

export function clearCache() { cache.clear(); }
