/**
 * RoadSoS — Main Application Controller
 * Geolocation with permission modal, smart suggestions, location sharing
 */

import { CATEGORIES, EMERGENCY_CONTACTS, fetchNearbyServices } from './services.js';
import { initMap, clearMarkers, addServiceMarkers, fitBoundsToResults, focusOnService } from './map.js';
import { getDirectionsUrl } from './utils.js';

// Application State
const state = {
    userLat: null,
    userLon: null,
    activeCategory: 'trauma',
    results: [],
    isLoading: false,
    mapReady: false,
    locationGranted: false,
    suggestionsData: {} // cached nearest services for suggestions
};

let els = {};

// ========================
// INITIALIZATION
// ========================

export function init() {
    cacheElements();
    bindEvents();
    animateSplash();
}

function cacheElements() {
    els = {
        // Splash
        splashScreen: document.getElementById('splash-screen'),
        getHelpBtn: document.getElementById('get-help-btn'),
        locationError: document.getElementById('location-error'),
        retryLocationBtn: document.getElementById('retry-location-btn'),
        // Location Modal
        modalOverlay: document.getElementById('location-modal-overlay'),
        enableLocationBtn: document.getElementById('enable-location-btn'),
        skipLocationBtn: document.getElementById('skip-location-btn'),
        modalError: document.getElementById('modal-error'),
        // Dashboard
        dashboard: document.getElementById('dashboard'),
        mapContainer: document.getElementById('map'),
        categoryBtns: document.querySelectorAll('.category-btn'),
        resultsPanel: document.getElementById('results-panel'),
        resultsList: document.getElementById('results-list'),
        resultsTitle: document.getElementById('results-title'),
        resultsCount: document.getElementById('results-count'),
        resultsToggle: document.getElementById('results-toggle'),
        loadingIndicator: document.getElementById('loading-indicator'),
        // SOS
        sosBtn: document.getElementById('sos-btn'),
        sosPanel: document.getElementById('sos-panel'),
        sosPanelClose: document.getElementById('sos-panel-close'),
        sosOverlay: document.getElementById('sos-overlay'),
        // Smart Suggestions
        smartSuggestions: document.getElementById('smart-suggestions'),
        suggestionsList: document.getElementById('suggestions-list'),
        dismissSuggestions: document.getElementById('dismiss-suggestions'),
        shareLocationBtn: document.getElementById('share-location-btn'),
        // Call Modal
        callModalOverlay: document.getElementById('call-modal-overlay'),
        callModalIcon: document.getElementById('call-modal-icon'),
        callModalName: document.getElementById('call-modal-name'),
        callModalNumber: document.getElementById('call-modal-number'),
        callModalDial: document.getElementById('call-modal-dial'),
        callModalCopy: document.getElementById('call-modal-copy'),
        callModalClose: document.getElementById('call-modal-close')
    };
}

function bindEvents() {
    els.getHelpBtn?.addEventListener('click', handleGetHelp);
    els.retryLocationBtn?.addEventListener('click', handleGetHelp);

    // Location modal
    els.enableLocationBtn?.addEventListener('click', handleEnableLocation);
    els.skipLocationBtn?.addEventListener('click', handleSkipLocation);

    // SOS
    els.sosBtn?.addEventListener('click', openSosPanel);
    els.sosPanelClose?.addEventListener('click', closeSosPanel);
    els.sosOverlay?.addEventListener('click', closeSosPanel);

    // Categories
    els.categoryBtns.forEach(btn => {
        btn.addEventListener('click', () => setActiveCategory(btn.dataset.category));
    });

    els.resultsToggle?.addEventListener('click', toggleResultsPanel);

    // Smart Suggestions
    els.dismissSuggestions?.addEventListener('click', dismissSuggestions);
    els.shareLocationBtn?.addEventListener('click', shareLocation);

    // Call Modal
    els.callModalCopy?.addEventListener('click', copyCallNumber);
    els.callModalClose?.addEventListener('click', closeCallModal);
    els.callModalOverlay?.addEventListener('click', (e) => {
        if (e.target === els.callModalOverlay) closeCallModal();
    });

    // Intercept ALL tel: links globally — show call modal instead
    // BUT skip the "Call Now" button inside the call modal itself
    document.addEventListener('click', (e) => {
        const link = e.target.closest('a[href^="tel:"]');
        if (!link) return;

        // Don't intercept the modal's own "Call Now" button — let it dial
        if (link.id === 'call-modal-dial') return;

        e.preventDefault();
        e.stopPropagation();
        const number = link.getAttribute('href').replace('tel:', '');
        // Try to find a name from nearby elements
        const nameEl = link.closest('.sos-contact-btn')?.querySelector('.sos-contact-name')
            || link.closest('.result-card')?.querySelector('.result-name')
            || link.closest('.suggestion-card')?.querySelector('.suggestion-label');
        const iconEl = link.closest('.sos-contact-btn')?.querySelector('.sos-contact-icon')
            || link.closest('.result-card')?.querySelector('.contact-icon');
        openCallModal(number, nameEl?.textContent || 'Emergency', iconEl?.textContent || '📞');
    }, true);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeSosPanel();
            closeLocationModal();
            closeCallModal();
        }
    });
}

function animateSplash() {
    setTimeout(() => {
        document.querySelector('.splash-title')?.classList.add('animate-in');
        document.querySelector('.splash-subtitle')?.classList.add('animate-in');
        els.getHelpBtn?.classList.add('animate-in');
    }, 300);
}

// ========================
// LOCATION FLOW
// ========================

/**
 * Step 1: User clicks "Get Help Now"
 * First try to get location silently. If it fails, show the location modal.
 */
async function handleGetHelp() {
    els.getHelpBtn.classList.add('loading');
    els.getHelpBtn.innerHTML = `<div class="spinner"></div><span>Locating you...</span>`;
    hideError();

    // Check if geolocation is supported
    if (!navigator.geolocation) {
        showLocationModal('Your browser does not support location services. Please use a modern browser.');
        resetGetHelpBtn();
        return;
    }

    // Check permission state if available
    try {
        if (navigator.permissions) {
            const perm = await navigator.permissions.query({ name: 'geolocation' });
            if (perm.state === 'denied') {
                showLocationModal('Location access was previously denied. Please enable it in your browser settings.');
                resetGetHelpBtn();
                return;
            }
            if (perm.state === 'prompt') {
                // Show our custom modal BEFORE the browser prompt
                showLocationModal();
                resetGetHelpBtn();
                return;
            }
            // If 'granted', proceed directly
        }
    } catch (e) {
        // permissions API not available, try geolocation directly
    }

    // Try to get location directly
    try {
        const position = await getUserLocation(8000);
        onLocationSuccess(position);
    } catch (error) {
        // Location failed — show the modal
        showLocationModal(getLocationErrorMessage(error));
        resetGetHelpBtn();
    }
}

/**
 * Step 2a: User clicks "Enable Location" in the modal
 */
async function handleEnableLocation() {
    const btn = els.enableLocationBtn;
    btn.classList.add('locating');
    btn.innerHTML = `<div class="spinner"></div> Detecting your location...`;
    els.modalError.classList.remove('visible');

    try {
        const position = await getUserLocation(15000);
        closeLocationModal();
        onLocationSuccess(position);
    } catch (error) {
        btn.classList.remove('locating');
        btn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg> Try Again`;

        let msg = getLocationErrorMessage(error);
        if (error.code === 1) {
            msg += ' Go to your browser settings → Site Settings → Location, and allow access for this site.';
        }
        els.modalError.textContent = msg;
        els.modalError.classList.add('visible');
    }
}

/**
 * Step 2b: User clicks "Continue without location" — use Delhi fallback
 */
function handleSkipLocation() {
    closeLocationModal();
    state.userLat = 28.6139;
    state.userLon = 77.2090;
    state.locationGranted = false;
    transitionToDashboard();
}

/**
 * Location successfully obtained
 */
function onLocationSuccess(position) {
    state.userLat = position.coords.latitude;
    state.userLon = position.coords.longitude;
    state.locationGranted = true;
    transitionToDashboard();
}

function getUserLocation(timeout = 10000) {
    return new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout,
            maximumAge: 30000
        });
    });
}

function getLocationErrorMessage(error) {
    if (error.code === 1) return 'Location access was denied.';
    if (error.code === 2) return 'Location unavailable. Check your GPS/network settings.';
    if (error.code === 3) return 'Location request timed out. Please try again.';
    return 'Unable to detect your location.';
}

// ========================
// LOCATION MODAL
// ========================

function showLocationModal(errorMsg) {
    els.splashScreen.classList.add('fade-out');
    setTimeout(() => {
        els.modalOverlay.classList.add('visible');
        if (errorMsg) {
            els.modalError.textContent = errorMsg;
            els.modalError.classList.add('visible');
        }
    }, 300);
}

function closeLocationModal() {
    els.modalOverlay.classList.remove('visible');
}

function resetGetHelpBtn() {
    els.getHelpBtn.classList.remove('loading');
    els.getHelpBtn.innerHTML = `<span class="btn-icon">🆘</span><span>Get Help Now</span>`;
}

function showError(message) {
    if (els.locationError) {
        els.locationError.querySelector('.error-text').textContent = message;
        els.locationError.classList.add('visible');
    }
}

function hideError() {
    els.locationError?.classList.remove('visible');
}

// ========================
// DASHBOARD TRANSITION
// ========================

function transitionToDashboard() {
    els.splashScreen.classList.add('fade-out');
    els.splashScreen.style.display = 'none';
    els.dashboard.classList.add('visible');

    initMap('map', state.userLat, state.userLon);
    state.mapReady = true;

    // Load default category + smart suggestions in parallel
    setActiveCategory('trauma');
    loadSmartSuggestions();
}

// ========================
// SMART SUGGESTIONS
// ========================

/**
 * Fetch nearest hospital + police + ambulance and show action-oriented suggestions
 */
async function loadSmartSuggestions() {
    try {
        // Fetch hospitals and police independently (don't let one failure block the other)
        let hospitals = [], police = [];
        
        const [hospResult, polResult] = await Promise.allSettled([
            fetchNearbyServices('trauma', state.userLat, state.userLon),
            fetchNearbyServices('police', state.userLat, state.userLon)
        ]);

        if (hospResult.status === 'fulfilled') hospitals = hospResult.value;
        if (polResult.status === 'fulfilled') police = polResult.value;

        state.suggestionsData = { hospitals, police };

        const nearestHospital = hospitals[0];
        const nearestPolice = police[0];

        let html = '';

        // Suggestion 1: Call nearest hospital
        if (nearestHospital) {
            const phoneAction = nearestHospital.phone
                ? `<a href="tel:${nearestHospital.phone.replace(/\s/g, '')}" class="suggestion-action call-action" onclick="event.stopPropagation()">📞 Call</a>`
                : `<a href="tel:108" class="suggestion-action call-action" onclick="event.stopPropagation()">📞 Call 108</a>`;

            html += `
                <div class="suggestion-card" onclick="window.__roadsos_focusSuggestion('hospital')">
                    <span class="suggestion-icon">🏥</span>
                    <div class="suggestion-info">
                        <div class="suggestion-label">Nearest Hospital — ${nearestHospital.distanceText}</div>
                        <div class="suggestion-detail">${nearestHospital.name}</div>
                    </div>
                    ${phoneAction}
                </div>`;
        }

        // Suggestion 2: Call nearest police
        if (nearestPolice) {
            const phoneAction = nearestPolice.phone
                ? `<a href="tel:${nearestPolice.phone.replace(/\s/g, '')}" class="suggestion-action call-action" onclick="event.stopPropagation()">📞 Call</a>`
                : `<a href="tel:100" class="suggestion-action call-action" onclick="event.stopPropagation()">📞 Dial 100</a>`;

            html += `
                <div class="suggestion-card" onclick="window.__roadsos_focusSuggestion('police')">
                    <span class="suggestion-icon">👮</span>
                    <div class="suggestion-info">
                        <div class="suggestion-label">Nearest Police — ${nearestPolice.distanceText}</div>
                        <div class="suggestion-detail">${nearestPolice.name}</div>
                    </div>
                    ${phoneAction}
                </div>`;
        }

        // Suggestion 3: Call 112
        html += `
            <a href="tel:112" class="suggestion-card">
                <span class="suggestion-icon">🆘</span>
                <div class="suggestion-info">
                    <div class="suggestion-label">Call National Emergency</div>
                    <div class="suggestion-detail">Police, Fire & Ambulance — All in one</div>
                </div>
                <span class="suggestion-action call-action">📞 112</span>
            </a>`;

        els.suggestionsList.innerHTML = html;
        els.smartSuggestions.classList.add('visible');

    } catch (err) {
        console.warn('Could not load smart suggestions:', err);
    }
}

function dismissSuggestions() {
    els.smartSuggestions.classList.remove('visible');
}

/**
 * Share location with emergency services via Web Share API or clipboard fallback
 */
async function shareLocation() {
    const lat = state.userLat;
    const lon = state.userLon;
    const mapsUrl = `https://www.google.com/maps?q=${lat},${lon}`;
    const message = `🚨 EMERGENCY — I need help!\n📍 My location: ${mapsUrl}\nCoordinates: ${lat.toFixed(6)}, ${lon.toFixed(6)}\nSent via RoadSoS`;

    // Try Web Share API first (works great on mobile)
    if (navigator.share) {
        try {
            await navigator.share({
                title: 'RoadSoS Emergency — My Location',
                text: message,
                url: mapsUrl
            });
            markLocationShared();
            return;
        } catch (e) {
            if (e.name === 'AbortError') return; // User cancelled
        }
    }

    // Fallback: Copy to clipboard
    try {
        await navigator.clipboard.writeText(message);
        markLocationShared('Location copied! Paste in WhatsApp/SMS to share.');
    } catch (e) {
        // Final fallback: SMS link
        const smsBody = encodeURIComponent(message);
        window.open(`sms:?body=${smsBody}`, '_blank');
        markLocationShared();
    }
}

function markLocationShared(customText) {
    els.shareLocationBtn.classList.add('sent');
    els.shareLocationBtn.innerHTML = `✅ ${customText || 'Location shared successfully!'}`;
    setTimeout(() => {
        els.shareLocationBtn.classList.remove('sent');
        els.shareLocationBtn.innerHTML = `
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
            Share My Location with Emergency Services`;
    }, 4000);
}

// Expose suggestion focus
window.__roadsos_focusSuggestion = function(type) {
    if (type === 'hospital' && state.suggestionsData.hospitals?.[0]) {
        focusOnService(state.suggestionsData.hospitals[0]);
    } else if (type === 'police' && state.suggestionsData.police?.[0]) {
        focusOnService(state.suggestionsData.police[0]);
    }
};

// ========================
// CATEGORY & RESULTS
// ========================

async function setActiveCategory(categoryId) {
    if (state.isLoading) return;
    state.activeCategory = categoryId;

    els.categoryBtns.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.category === categoryId);
    });

    if (categoryId === 'contacts') {
        renderEmergencyContacts();
        clearMarkers();
        return;
    }

    await fetchAndRenderServices(categoryId);
}

async function fetchAndRenderServices(categoryId) {
    state.isLoading = true;
    showLoading(true);
    clearMarkers();
    clearResults();

    try {
        const results = await fetchNearbyServices(categoryId, state.userLat, state.userLon);
        state.results = results;

        if (results.length === 0) {
            renderNoResults(categoryId);
        } else {
            renderResults(results, categoryId);
            addServiceMarkers(results, categoryId, handleMarkerClick);
            fitBoundsToResults(results);
        }
    } catch (error) {
        renderError('Failed to fetch nearby services. Please check your connection and try again.', categoryId);
    } finally {
        state.isLoading = false;
        showLoading(false);
    }
}

/**
 * Get the best phone number to call for a service result.
 * Uses the place's own number if available, otherwise the relevant emergency number.
 */
function getCallNumber(service, categoryId) {
    if (service.phone) return service.phone.replace(/\s/g, '');

    // Fallback emergency numbers per category
    const fallbackNumbers = {
        trauma: '108',      // Ambulance — hospitals always have one
        ambulance: '108',   // Ambulance helpline
        police: '100',      // Police control room
        vehicle: '1033',    // Highway roadside assistance
    };
    return fallbackNumbers[categoryId] || '112';
}

function renderResults(results, categoryId) {
    const category = CATEGORIES[categoryId];
    const displayResults = results.slice(0, 15);

    els.resultsTitle.textContent = category.label;
    els.resultsCount.textContent = `${results.length} found nearby`;

    els.resultsList.innerHTML = displayResults.map((service, index) => `
        <div class="result-card" data-index="${index}" onclick="window.__roadsos_focusResult(${index})">
            <div class="result-rank" style="background: ${category.color}">${index + 1}</div>
            <div class="result-info">
                <div class="result-name">${service.name}</div>
                ${service.address ? `<div class="result-address">${service.address}</div>` : ''}
                <div class="result-distance">
                    <span class="result-arrow">${service.directionArrow}</span>
                    <strong>${service.distanceText}</strong>
                    <span class="result-direction">${service.direction}</span>
                </div>
            </div>
            <div class="result-actions">
                <a href="tel:${getCallNumber(service, categoryId)}" class="result-action-btn call-btn" title="Call" onclick="event.stopPropagation()">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>
                    </svg>
                </a>
                <a href="${getDirectionsUrl(service.lat, service.lon, state.userLat, state.userLon)}" target="_blank" rel="noopener" class="result-action-btn nav-btn" title="Directions" onclick="event.stopPropagation()">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polygon points="3 11 22 2 13 21 11 13 3 11"/>
                    </svg>
                </a>
            </div>
        </div>
    `).join('');

    els.resultsPanel.classList.add('open');
}

function renderEmergencyContacts() {
    els.resultsTitle.textContent = 'Emergency Contacts';
    els.resultsCount.textContent = 'India helpline numbers';

    els.resultsList.innerHTML = EMERGENCY_CONTACTS.map(contact => `
        <a href="tel:${contact.number}" class="result-card contact-card ${contact.priority ? 'priority' : ''}">
            <div class="contact-icon">${contact.icon}</div>
            <div class="result-info">
                <div class="result-name">${contact.name}</div>
                <div class="result-address">${contact.description}</div>
            </div>
            <div class="contact-number">${contact.number}</div>
        </a>
    `).join('');

    els.resultsPanel.classList.add('open');
}

function renderNoResults(categoryId) {
    const category = CATEGORIES[categoryId];
    els.resultsTitle.textContent = category.label;
    els.resultsCount.textContent = 'None nearby';

    // Category-specific emergency call suggestions
    const fallbacks = {
        trauma: [
            { icon: '🚑', name: 'Call Ambulance (108)', number: '108', desc: 'Request nearest ambulance dispatch' },
            { icon: '🆘', name: 'National Emergency (112)', number: '112', desc: 'Police, Fire & Ambulance' },
            { icon: '💊', name: 'Medical Helpline (104)', number: '104', desc: 'Get medical guidance' }
        ],
        ambulance: [
            { icon: '🚑', name: 'Call Ambulance — 108', number: '108', desc: 'Fastest way to get an ambulance' },
            { icon: '🆘', name: 'National Emergency — 112', number: '112', desc: 'Police, Fire & Ambulance' },
            { icon: '🚗', name: 'Road Accident — 1073', number: '1073', desc: 'Road accident emergency service' }
        ],
        vehicle: [
            { icon: '🛣️', name: 'Highway Assistance — 1033', number: '1033', desc: 'Roadside breakdown assistance' },
            { icon: '🆘', name: 'National Emergency — 112', number: '112', desc: 'All emergency services' }
        ],
        police: [
            { icon: '👮', name: 'Police Control Room — 100', number: '100', desc: 'Nearest police help' },
            { icon: '🆘', name: 'National Emergency — 112', number: '112', desc: 'Police, Fire & Ambulance' }
        ]
    };

    const suggestions = fallbacks[categoryId] || fallbacks.trauma;

    const callCards = suggestions.map(s => `
        <a href="tel:${s.number}" class="result-card contact-card priority">
            <div class="contact-icon">${s.icon}</div>
            <div class="result-info">
                <div class="result-name">${s.name}</div>
                <div class="result-address">${s.desc}</div>
            </div>
            <div class="contact-number">${s.number}</div>
        </a>
    `).join('');

    els.resultsList.innerHTML = `
        <div class="no-results" style="padding-bottom: 0.5rem;">
            <div class="no-results-icon">${category.icon}</div>
            <div class="no-results-text">No ${category.label.toLowerCase()} found within 5 km</div>
            <div class="no-results-hint">Call these numbers for immediate help instead</div>
        </div>
        ${callCards}`;
    els.resultsPanel.classList.add('open');
}

function renderError(message, categoryId) {
    els.resultsList.innerHTML = `
        <div class="no-results">
            <div class="no-results-icon">⚠️</div>
            <div class="no-results-text">${message}</div>
            <button class="retry-fetch-btn" onclick="window.__roadsos_retry('${categoryId || state.activeCategory}')">
                🔄 Retry
            </button>
        </div>`;
    els.resultsPanel.classList.add('open');
}

// Expose retry for inline onclick
window.__roadsos_retry = function(categoryId) {
    setActiveCategory(categoryId);
};

function clearResults() { els.resultsList.innerHTML = ''; els.resultsCount.textContent = ''; }
function showLoading(show) { els.loadingIndicator?.classList.toggle('visible', show); }
function toggleResultsPanel() { els.resultsPanel.classList.toggle('expanded'); }

function handleMarkerClick(service, index) {
    const card = els.resultsList.querySelector(`[data-index="${index}"]`);
    if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('highlight');
        setTimeout(() => card.classList.remove('highlight'), 2000);
    }
}

// ========================
// SOS PANEL
// ========================

function openSosPanel() {
    els.sosPanel?.classList.add('open');
    els.sosOverlay?.classList.add('visible');
    document.body.classList.add('panel-open');
    if (navigator.vibrate) navigator.vibrate([100, 50, 100]);
}

function closeSosPanel() {
    els.sosPanel?.classList.remove('open');
    els.sosOverlay?.classList.remove('visible');
    document.body.classList.remove('panel-open');
}

// Global handlers
window.__roadsos_focusResult = function(index) {
    const service = state.results[index];
    if (service) focusOnService(service);
};

// ========================
// CALL MODAL
// ========================

let currentCallNumber = '';

function openCallModal(number, name, icon) {
    currentCallNumber = number;
    els.callModalIcon.textContent = icon;
    els.callModalName.textContent = name;
    els.callModalNumber.textContent = number;
    els.callModalDial.href = `tel:${number}`;
    els.callModalOverlay.classList.add('visible');

    // Reset copy button
    els.callModalCopy.classList.remove('copied');
    els.callModalCopy.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        Copy Number`;

    // Haptic feedback
    if (navigator.vibrate) navigator.vibrate(50);
}

function closeCallModal() {
    els.callModalOverlay.classList.remove('visible');
}

async function copyCallNumber() {
    try {
        await navigator.clipboard.writeText(currentCallNumber);
        els.callModalCopy.classList.add('copied');
        els.callModalCopy.innerHTML = `✅ Copied!`;
        setTimeout(() => {
            els.callModalCopy.classList.remove('copied');
            els.callModalCopy.innerHTML = `
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                Copy Number`;
        }, 2000);
    } catch (e) {
        // Fallback: select text
        const input = document.createElement('input');
        input.value = currentCallNumber;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        els.callModalCopy.innerHTML = `✅ Copied!`;
    }
}

document.addEventListener('DOMContentLoaded', init);
