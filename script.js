// Multi-API Dashboard - Discovery Challenge
// Explore API authentication, integration patterns, and data orchestration!

// API Configuration - NASA only
const API_ENDPOINTS = {
    nasa: 'https://api.nasa.gov',
    cats: 'https://api.thecatapi.com/v1'
};

// Global state
let currentPanel = 'nasa';
let apiKeys = {
    nasa: '5w9Gyc2tO4fGzkXD5nWyOBUkK4VV4yWMJOjeHqQF'
};

// DOM Elements
const apiTabs = document.querySelectorAll('.api-tab');
const apiPanels = document.querySelectorAll('.api-panel');
const loadingOverlay = document.getElementById('loadingOverlay');
const loadingMessage = document.getElementById('loadingMessage');
const errorToast = document.getElementById('errorToast');
const errorMessage = document.getElementById('errorMessage');
const configStatus = document.getElementById('configStatus');

// Initialize the application
document.addEventListener('DOMContentLoaded', function() {
    setupTabNavigation();
    loadSavedKeys();
    updateConfigStatus();
    setTodaysDate();
});

// Tab Navigation
function setupTabNavigation() {
    apiTabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const apiName = tab.dataset.api;
            switchToPanel(apiName);
        });
    });
}

// Network helper: fetch with timeout to avoid hanging requests
async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const resp = await fetch(url, { ...options, signal: controller.signal });
        return resp;
    } finally {
        clearTimeout(id);
    }
}

// Helper: subtract days from a YYYY-MM-DD string
function subtractDays(isoDate, days) {
    const d = new Date(isoDate);
    d.setDate(d.getDate() - days);
    return d.toISOString().split('T')[0];
}

// Helper: Fetch APOD with fallback to previous days when "today" has no data yet
// Returns { date, data }
async function fetchAPOD(startDate, key, fallbackDays = 30) {
    let lastError = null;
    const today = new Date().toISOString().split('T')[0];
    const safeStart = startDate > today ? today : startDate;
    const tried = [];
    for (let i = 0; i <= fallbackDays; i++) {
        const date = i === 0 ? safeStart : subtractDays(safeStart, i);
        tried.push(date);
        const url = `${API_ENDPOINTS.nasa}/planetary/apod?api_key=${encodeURIComponent(key)}&date=${encodeURIComponent(date)}`;
        try {
            // shorter timeout per attempt for responsiveness
            const res = await fetchWithTimeout(url, {}, 6000);
            const data = await res.json().catch(() => ({}));

            if (res.ok) {
                return { date, data };
            }

            const msg = data.error?.message || data.msg || data.message || `HTTP ${res.status}`;
            lastError = new Error(`${msg} (tried: ${tried.join(', ')})`);

            // Known case: APOD not ready for the requested date yet
            const isNoData = /No data available for date/i.test(msg) || res.status === 404;
            if (!isNoData) {
                // For other errors (e.g., invalid key), stop early
                throw lastError;
            }
            // Otherwise, try previous day on next loop iteration
        } catch (e) {
            // Network/timeout/AbortError: remember and continue to the next date
            lastError = e instanceof Error ? e : new Error(String(e));
            continue;
        }
    }

    // Final fallback: random recent APOD using count=1
    try {
        const randomUrl = `${API_ENDPOINTS.nasa}/planetary/apod?api_key=${encodeURIComponent(key)}&count=1`;
        const rr = await fetchWithTimeout(randomUrl);
        const arr = await rr.json().catch(() => []);
        if (rr.ok && Array.isArray(arr) && arr.length > 0) {
            const data = arr[0];
            return { date: data.date || 'random', data };
        }
    } catch (_) {
        // ignore and fall through
    }
    // If we exhausted fallbacks, throw the last error
    throw lastError || new Error(`APOD unavailable for requested date range (tried: ${tried.join(', ')})`);
}

async function loadNASADashboard() {
    const key = document.getElementById('nasaKey').value || apiKeys.nasa || 'DEMO_KEY';
    const today = new Date().toISOString().split('T')[0];

    showLoading('Loading APOD and Mars photos in parallel...');
    try {
        const [apodRes, marsRes] = await Promise.allSettled([
            // APOD with fallback
            (async () => {
                try {
                    const { data } = await fetchAPOD(today, key);
                    return { ok: true, status: 200, data };
                } catch (e) {
                    return { ok: false, status: 404, data: { error: { message: e.message } } };
                }
            })(),
            // Mars photos using manifest-driven selection
            (async () => {
                try {
                    const { photos, meta } = await fetchMarsPhotosBest(key);
                    return { ok: true, status: 200, data: { photos, meta } };
                } catch (e) {
                    return { ok: false, status: 0, data: { error: { message: e.message || 'Mars photos failed' } } };
                }
            })()
        ]);
        const results = document.getElementById('nasaResults');

        let apodSection = '';
        if (apodRes.status === 'fulfilled' && apodRes.value.ok) {
            const d = apodRes.value.data;
            const media = d.media_type === 'video'
                ? `<div class="card-media"><iframe src="${d.url}" frameborder="0" allowfullscreen class="card-video"></iframe></div>`
                : `<img src="${d.url}" class="card-image" alt="${d.title}">`;
            apodSection = `
                <div class="nasa-card">
                    <div class="card-header">
                        <h3>${d.title}</h3>
                        ${media}
                    </div>
                    <div class="card-content">
                        <div>
                            <h4>Description</h4>
                            <p>${d.explanation}</p>
                        </div>
                        <div>
                            <h4>Details</h4>
                            <p><strong>Date:</strong> ${d.date}</p>
                            <p><strong>Media Type:</strong> ${d.media_type}</p>
                        </div>
                    </div>
                </div>`;
        } else {
            const msg = apodRes.status === 'rejected' ? apodRes.reason?.message : (apodRes.value.data?.error?.message || `HTTP ${apodRes.value.status}`);
            apodSection = `<div class="nasa-card"><div class="card-content"><p>APOD failed: ${msg || 'Unknown error'}</p></div></div>`;
        }

        let marsSection = '';
        if (marsRes.status === 'fulfilled' && marsRes.value.ok) {
            const photos = (marsRes.value.data.photos || []).slice(0, 12);
            const items = photos.map(p => `
                <div class="gif-item">
                    <img src="${p.img_src}" alt="Mars by ${p.rover.name} - ${p.camera.full_name}">
                    <div class="movie-info"><h4>${p.rover.name} - ${p.camera.name}</h4><p>${p.earth_date}</p></div>
                </div>
            `).join('');
            marsSection = `
                <div>
                    <h3>🚀 Mars Rover Photos</h3>
                    ${marsRes.value.data.meta ? `<p style="margin-top:0.5rem;color:#4a5568">Showing ${photos.length} of ${marsRes.value.data.photos.length} from ${marsRes.value.data.meta.rover} (${marsRes.value.data.meta.query})</p>` : ''}
                    <div class="gif-grid">${items || '<p>No photos available.</p>'}</div>
                </div>`;
        } else {
            const msg = marsRes.status === 'rejected' ? marsRes.reason?.message : (marsRes.value.data?.error?.message || `HTTP ${marsRes.value.status}`);
            marsSection = `<div class="nasa-card"><div class="card-content"><p>Mars photos failed: ${msg || 'Unknown error'}</p></div></div>`;
        }

        results.innerHTML = `<div class="dashboard-grid">${apodSection}${marsSection}</div>`;
    } catch (err) {
        console.error('Parallel NASA load failed:', err);
        showError(`Parallel NASA load failed: ${err.message}`);
    } finally {
        hideLoading();
    }
}

function updateCatsCount() {
    const countEl = document.getElementById('catsCount');
    if (!countEl) return;
    const grid = document.querySelector('#catsResults .gif-grid');
    const count = grid ? grid.querySelectorAll('.gif-item').length : 0;
    countEl.textContent = `Showing ${count} cats`;
}

// Astronomy data (NeoWs) by date
async function getAstroData() {
    const key = document.getElementById('nasaKey').value || apiKeys.nasa || 'DEMO_KEY';
    const date = document.getElementById('nasaDate').value;
    if (!date) {
        showError('Please select a date for asteroid data.');
        return;
    }

    showLoading('Fetching asteroid data (NeoWs)...');
    try {
        const neoUrl = `${API_ENDPOINTS.nasa}/neo/rest/v1/feed?start_date=${encodeURIComponent(date)}&end_date=${encodeURIComponent(date)}&api_key=${encodeURIComponent(key)}`;
        const res = await fetchWithTimeout(neoUrl);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const msg = data.error?.message || data.msg || data.message || `HTTP ${res.status}`;
            throw new Error(msg);
        }

        const list = (data.near_earth_objects?.[date] || []);
        const results = document.getElementById('nasaResults');
        if (!list.length) {
            results.innerHTML = `<div class="nasa-card"><div class="card-content"><p>No asteroid approaches found for ${date}.</p></div></div>`;
            return;
        }

        const items = list.slice(0, 10).map(obj => {
            const dKm = obj.estimated_diameter?.kilometers;
            const est = dKm ? `${dKm.estimated_diameter_min.toFixed(2)} - ${dKm.estimated_diameter_max.toFixed(2)} km` : 'N/A';
            const ca = obj.close_approach_data?.[0];
            const vel = ca?.relative_velocity?.kilometers_per_second ? `${Number(ca.relative_velocity.kilometers_per_second).toFixed(2)} km/s` : 'N/A';
            const miss = ca?.miss_distance?.kilometers ? `${Number(ca.miss_distance.kilometers).toLocaleString()} km` : 'N/A';
            const when = ca?.close_approach_date_full || ca?.close_approach_date || 'N/A';
            return `
                <div class="movie-item">
                    <div class="movie-info">
                        <h4>${obj.name} ${obj.is_potentially_hazardous_asteroid ? '⚠️' : ''}</h4>
                        <p><strong>Estimated Diameter:</strong> ${est}</p>
                        <p><strong>Close Approach:</strong> ${when}</p>
                        <p><strong>Velocity:</strong> ${vel}</p>
                        <p><strong>Miss Distance:</strong> ${miss}</p>
                    </div>
                </div>`;
        }).join('');

        results.innerHTML = `
            <div>
                <h3>🛰️ Asteroid Approaches on ${date}</h3>
                <div class="movie-grid">${items}</div>
            </div>
        `;
    } catch (err) {
        console.error('NeoWs fetch failed:', err);
        showError(`Asteroid data failed: ${err.message}`);
    } finally {
        hideLoading();
    }
}

function switchToPanel(panelName) {
    // Update tabs
    apiTabs.forEach(tab => {
        tab.classList.remove('active');
        if (tab.dataset.api === panelName) {
            tab.classList.add('active');
        }
    });

    // Update panels
    apiPanels.forEach(panel => {
        panel.classList.remove('active');
        if (panel.id === `${panelName}-panel`) {
            panel.classList.add('active');
        }
    });

    currentPanel = panelName;
}

// API Key Management
function loadSavedKeys() {
    // Load API keys from localStorage
    const saved = localStorage.getItem('multiapi-keys');
    if (saved) {
        apiKeys = { ...apiKeys, ...JSON.parse(saved) };
    }

    const nasaInput = document.getElementById('nasaKey');
    if (nasaInput) {
        nasaInput.value = apiKeys.nasa || 'DEMO_KEY';
    }
}

function saveKeys() {
    // Save current API keys to localStorage
    apiKeys.nasa = document.getElementById('nasaKey').value || '5w9Gyc2tO4fGzkXD5nWyOBUkK4VV4yWMJOjeHqQF';

    localStorage.setItem('multiapi-keys', JSON.stringify(apiKeys));
    updateConfigStatus();
}

function updateConfigStatus() {
    const configured = apiKeys.nasa ? 1 : 0;
    const total = 1;

    configStatus.innerHTML = `
        <p>API Configuration: ${configured}/${total} APIs configured</p>
        <div style="background: #e2e8f0; border-radius: 4px; height: 8px; margin-top: 0.5rem;">
            <div style="background: #48bb78; height: 100%; width: ${(configured/total)*100}%; border-radius: 4px; transition: width 0.3s ease;"></div>
        </div>
    `;
}

// Utility Functions
function showLoading(message = 'Loading API data...') {
    loadingMessage.textContent = message;
    loadingOverlay.classList.remove('hidden');
}

function hideLoading() {
    loadingOverlay.classList.add('hidden');
}

function showError(message) {
    errorMessage.textContent = message;
    errorToast.classList.remove('hidden');
    setTimeout(() => hideErrorToast(), 5000);
}

function hideErrorToast() {
    errorToast.classList.add('hidden');
}

function setTodaysDate() {
    const today = new Date().toISOString().split('T')[0];
    const dateEl = document.getElementById('nasaDate');
    if (dateEl) {
        dateEl.max = today; // prevent selecting future dates
        dateEl.value = today;
    }
}

// DISCOVERY CHALLENGE 1: API Authentication Patterns
// Research Question: How do different APIs handle authentication?
// Goal: Implement API key-based authentication and validation

async function testSuperheroAPI() {
    const key = document.getElementById('superheroKey').value;
    if (!key) {
        showError('Please enter your Superhero API key first!');
        return;
    }

    try {
        // AUTHENTICATION RESEARCH:
        // 1. How do API keys work for authorization?
        // 2. Where do you typically place API keys in requests?
        // 3. How do you validate if an API key is working?
        // CONCEPT: API Security and Authentication
        // LEARNING GOAL: Understanding different authentication methods across APIs
        // DEBUGGING TIP: Invalid API keys usually return 401 Unauthorized status
        // WATCH OUT: Never expose API keys in client-side code in production

        // INVESTIGATION STEPS:
        // - Study the API_ENDPOINTS.superhero pattern
        // - Research superhero API documentation
        // - Experiment with the endpoint structure: /${key}/search/batman
        // - Learn about API response status codes
        // HINT: This API embeds the key directly in the URL path
        // Common mistake: Confusing path-based vs header-based authentication
        // Think about: What are the security implications of different auth methods?

        // YOUR DISCOVERY:
        // - Make a test request to verify the API key
        // - Handle success/failure appropriately
        // - Update the UI to show connection status
        // CONCEPT: API Health Checking
        // DEBUGGING TIP: Test with a simple, known endpoint first
        // UX PRINCIPLE: Always give users feedback about connection status

        // YOUR CODE HERE:

        console.log('🔐 CHALLENGE: Master API authentication patterns!');
        console.log('🔍 Research: API keys, authentication, status validation');
        console.log('💡 TIP: Try a simple search request to test your API key');
        showError('🚀 Auth challenge awaits! Implement testSuperheroAPI in script.js!');

    } catch (error) {
        console.error('Superhero API test failed:', error);
        showError('Superhero API test failed. Check your API key.');
    }
}

async function searchSuperhero() {
    const query = document.getElementById('superheroSearch').value.trim();
    if (!query) {
        showError('Please enter a superhero name to search!');
        return;
    }

    // SEARCH IMPLEMENTATION CHALLENGE:
    // 1. How do you build URLs with user input?
    // 2. What happens when searches return multiple results?
    // 3. How do you handle "no results found" scenarios?

    // RESEARCH OBJECTIVES:
    // - Learn URL construction with dynamic parameters
    // - Investigate search result data structures
    // - Discover result filtering and display strategies

    // YOUR CODE HERE:

    console.log('🔍 CHALLENGE: Build dynamic search functionality!');
    console.log('📊 Research: URL construction, search results, data presentation');
    showError('🎯 Search challenge ready! Implement searchSuperhero in script.js!');
}

async function getRandomSuperhero() {
    // RANDOMIZATION CHALLENGE:
    // 1. How do you generate random numbers within a specific range?
    // 2. What happens when you request an invalid superhero ID?
    // 3. How do you handle API endpoints that use IDs vs names?

    // RESEARCH EXPLORATION:
    // - Learn about the superhero API ID system (1-731)
    // - Investigate Math.random() for API usage
    // - Discover error handling for invalid IDs
    // - Compare ID-based vs search-based endpoints

    // YOUR CODE HERE:

    console.log('🎲 CHALLENGE: Master random data generation!');
    console.log('📊 Research: Random numbers, ID validation, endpoint patterns');
    showError('🧿 Random challenge ready! Implement getRandomSuperhero in script.js!');
}

// DISCOVERY CHALLENGE 2: Query Parameter Authentication
// Research Question: How do different APIs structure their requests?
// Goal: Master query parameter-based authentication and data fetching

async function testNASAAPI() {
    const key = document.getElementById('nasaKey').value || apiKeys.nasa || 'DEMO_KEY';

    try {
        showLoading('Testing NASA APOD...');
        const today = new Date().toISOString().split('T')[0];
        const { data } = await fetchAPOD(today, key);
        displayNASAImage(data);
    } catch (error) {
        console.error('NASA API test failed:', error);
        showError(`NASA API test failed: ${error.message}`);
    } finally {
        hideLoading();
    }
}

async function getNASAImage() {
    const date = document.getElementById('nasaDate').value;
    const key = document.getElementById('nasaKey').value || apiKeys.nasa || 'DEMO_KEY';

    if (!date) {
        showError('Please select a date!');
        return;
    }

    try {
        showLoading('Fetching APOD for selected date...');
        const { data } = await fetchAPOD(date, key);
        displayNASAImage(data);
    } catch (error) {
        console.error('Failed to fetch APOD:', error);
        showError(`Could not load APOD: ${error.message}`);
    } finally {
        hideLoading();
    }
}

async function getTodaysNASAImage() {
    const key = document.getElementById('nasaKey').value || apiKeys.nasa || 'DEMO_KEY';
    try {
        showLoading("Fetching today's APOD...");
        const today = new Date().toISOString().split('T')[0];
        const { data } = await fetchAPOD(today, key);
        displayNASAImage(data);
    } catch (error) {
        console.error('Failed to fetch today\'s APOD:', error);
        showError(`Could not load today's APOD: ${error.message}`);
    } finally {
        hideLoading();
    }
}

async function getMarsPhotos() {
    const key = document.getElementById('nasaKey').value || apiKeys.nasa || 'DEMO_KEY';
    try {
        showLoading('Fetching Mars rover photos...');
        const rovers = ['curiosity', 'opportunity', 'spirit'];
        let photos = [];
        let meta = null;
        let lastErr = null;

        for (const rover of rovers) {
            const manifest = await getRoverManifest(rover, key).catch(e => { lastErr = e; return null; });
            const entries = manifest?.photos ? manifest.photos.slice().reverse() : [];
            for (const entry of entries) {
                const sol = entry.sol;
                const url = `${API_ENDPOINTS.nasa}/mars-photos/api/v1/rovers/${rover}/photos?sol=${encodeURIComponent(sol)}&api_key=${encodeURIComponent(key)}`;
                try {
                    const r = await fetchWithTimeout(url, {}, 12000);
                    const j = await r.json().catch(() => ({}));
                    if (r.ok && Array.isArray(j.photos) && j.photos.length) {
                        photos = j.photos;
                        meta = { rover, query: `sol ${sol}` };
                        break;
                    }
                    if (!r.ok) {
                        lastErr = new Error(j.error?.message || j.msg || j.message || `HTTP ${r.status}`);
                    }
                } catch (e) {
                    lastErr = e instanceof Error ? e : new Error(String(e));
                }
            }
            if (photos.length) break;
        }

        const results = document.getElementById('nasaResults');
        if (photos.length === 0) {
            const msg = lastErr ? `Could not load Mars rover photos: ${lastErr.message}` : 'No Mars rover photos found.';
            results.innerHTML = `<div class="nasa-card"><div class="card-content"><p>${msg}</p><p>Tips: Try a different NASA key or wait and retry.</p></div></div>`;
            return;
        }

        const items = photos.slice(0, 12).map(p => `
            <div class="gif-item">
                <img src="${p.img_src}" alt="Mars by ${p.rover.name} - ${p.camera.full_name}">
                <div class="movie-info"><h4>${p.rover.name} - ${p.camera.name}</h4><p>${p.earth_date || ''}</p></div>
            </div>
        `).join('');
        const subtitle = meta ? `<p style=\"margin-top:0.5rem;color:#4a5568\">Showing ${pPlural(photos.length)} from ${meta.rover} (${meta.query})</p>` : '';
        results.innerHTML = `
            <div>
                <h3>🚀 Mars Rover Photos</h3>
                ${subtitle}
                <div class="gif-grid">${items}</div>
            </div>
        `;
    } catch (error) {
        console.error('Failed to fetch Mars photos:', error);
        showError('Could not load Mars rover photos.');
    } finally {
        hideLoading();
    }
}

async function getRoverManifest(rover, key) {
    const url = `${API_ENDPOINTS.nasa}/mars-photos/api/v1/manifests/${roverPathName(rover)}?api_key=${encodeURIComponent(key)}`;
    const r = await fetchWithTimeout(url, {}, 12000);
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.photo_manifest) return j.photo_manifest;
    throw new Error(j.error?.message || j.msg || j.message || `HTTP ${r.status}`);
}

// Helper used by dashboard to get a reliable set of Mars photos
async function fetchMarsPhotosBest(key) {
    const rovers = ['curiosity', 'opportunity', 'spirit'];
    let lastErr = null;
    for (const rover of rovers) {
        const manifest = await getRoverManifest(rover, key).catch(e => { lastErr = e; return null; });
        const entries = manifest?.photos ? manifest.photos.slice().reverse() : [];
        for (const entry of entries) {
            const sol = entry.sol;
            const url = `${API_ENDPOINTS.nasa}/mars-photos/api/v1/rovers/${roverPathName(rover)}/photos?sol=${encodeURIComponent(sol)}&api_key=${encodeURIComponent(key)}`;
            try {
                const r = await fetchWithTimeout(url, {}, 12000);
                const j = await r.json().catch(() => ({}));
                if (r.ok && Array.isArray(j.photos) && j.photos.length) {
                    return { photos: j.photos, meta: { rover, query: `sol ${sol}` } };
                }
                if (!r.ok) {
                    lastErr = new Error(j.error?.message || j.msg || j.message || `HTTP ${r.status}`);
                }
            } catch (e) {
                lastErr = e instanceof Error ? e : new Error(String(e));
            }
        }
    }
    // Final fallback: use latest_photos endpoint
    for (const rover of rovers) {
        const url = `${API_ENDPOINTS.nasa}/mars-photos/api/v1/rovers/${roverPathName(rover)}/latest_photos?api_key=${encodeURIComponent(key)}`;
        try {
            const r = await fetchWithTimeout(url, {}, 12000);
            const j = await r.json().catch(() => ({}));
            const list = j.latest_photos || [];
            if (r.ok && Array.isArray(list) && list.length) {
                return { photos: list, meta: { rover, query: 'latest_photos' } };
            }
            if (!r.ok) {
                lastErr = new Error(j.error?.message || j.msg || j.message || `HTTP ${r.status}`);
            }
        } catch (e) {
            lastErr = e instanceof Error ? e : new Error(String(e));
        }
    }
    throw lastErr || new Error('No Mars rover photos found.');
}

function roverPathName(rover) {
    // NASA Mars endpoints can be case-sensitive in path segments; use ProperCase
    const map = {
        curiosity: 'Curiosity',
        opportunity: 'Opportunity',
        spirit: 'Spirit'
    };
    return map[rover?.toLowerCase?.()] || rover;
}

// small helper for subtitle pluralization
function pPlural(n) { return `${n} photo${n === 1 ? '' : 's'}`; }

// DISCOVERY CHALLENGE 3: Media API Integration
// Research Question: How do you handle media-rich API responses?
// Goal: Master media APIs and content filtering

async function testGiphyAPI() {
    const key = document.getElementById('giphyKey').value;
    if (!key) {
        showError('Please enter your GIPHY API key first!');
        return;
    }

    try {
        // MEDIA API EXPLORATION:
        // 1. How do media APIs differ from data APIs?
        // 2. What are query parameters like 'limit' used for?
        // 3. How do you handle large media file responses?
        // CONCEPT: Media Content APIs and Performance
        // LEARNING GOAL: Working with image/video APIs and optimization
        // DEBUGGING TIP: Check image URLs in browser to verify they work
        // WATCH OUT: Media files can be large - consider bandwidth and loading times

        // RESEARCH OBJECTIVES:
        // - Learn about content filtering and limits
        // - Investigate GIPHY's response data structure
        // - Discover different image quality options
        // - Explore rating/content filtering systems
        // HINT: GIPHY returns multiple image sizes - choose appropriate ones
        // Common mistake: Loading full-size GIFs when thumbnails would work
        // Think about: How does content filtering protect users and comply with policies?

        // YOUR DISCOVERY:
        // - Build the search endpoint with proper parameters
        // - Handle the GIPHY response format
        // - Implement content validation
        // CONCEPT: API Response Pagination and Limits
        // DEBUGGING TIP: Start with small limits to understand the data structure
        // UX PRINCIPLE: Limit results to prevent overwhelming users

        // YOUR CODE HERE:

        console.log('🎨 CHALLENGE: Master media API integration!');
        console.log('🗺 Research: Media APIs, content filtering, response handling');
        console.log('💡 TIP: Use limit parameter to control response size');
        showError('🎉 Media challenge awaits! Implement testGiphyAPI in script.js!');

    } catch (error) {
        console.error('GIPHY API test failed:', error);
        showError('GIPHY API test failed. Check your API key.');
    }
}

async function searchGIFs() {
    const query = document.getElementById('giphySearch').value.trim();
    const key = document.getElementById('giphyKey').value;

    if (!query) {
        showError('Please enter a search term for GIFs!');
        return;
    }

    if (!key) {
        showError('Please configure your GIPHY API key first!');
        return;
    }

    // TODO: Search for GIFs
    // Endpoint: `${API_ENDPOINTS.giphy}/search?api_key=${key}&q=${query}&limit=12&rating=g`

    console.log('TODO: Implement searchGIFs function');
    showError('searchGIFs function not implemented yet. Check script.js TODO 3!');
}

async function getTrendingGIFs() {
    // TODO: Get trending GIFs
    // Endpoint: `${API_ENDPOINTS.giphy}/trending?api_key=${key}&limit=12&rating=g`

    console.log('TODO: Implement getTrendingGIFs function');
    showError('getTrendingGIFs function not implemented yet. Check script.js TODO 3!');
}

async function getRandomGIF() {
    // TODO: Get a random GIF
    // Endpoint: `${API_ENDPOINTS.giphy}/random?api_key=${key}&rating=g`

    console.log('TODO: Implement getRandomGIF function');
    showError('getRandomGIF function not implemented yet. Check script.js TODO 3!');
}

// TODO 4: Complete TMDB (Movie) API Integration
async function testTMDBAPI() {
    const key = document.getElementById('tmdbKey').value;
    if (!key) {
        showError('Please enter your TMDB API key first!');
        return;
    }

    try {
        // TODO: Test TMDB API
        // Endpoint: `${API_ENDPOINTS.tmdb}/movie/popular?api_key=${key}&page=1`

        console.log('TODO: Implement testTMDBAPI function');
        showError('testTMDBAPI function not implemented yet. Check script.js TODO 4!');

    } catch (error) {
        console.error('TMDB API test failed:', error);
        showError('TMDB API test failed. Check your API key.');
    }
}

async function searchMovies() {
    const query = document.getElementById('tmdbSearch').value.trim();
    const key = document.getElementById('tmdbKey').value;

    if (!query) {
        showError('Please enter a movie title to search!');
        return;
    }

    if (!key) {
        showError('Please configure your TMDB API key first!');
        return;
    }

    // TODO: Search for movies
    // Endpoint: `${API_ENDPOINTS.tmdb}/search/movie?api_key=${key}&query=${query}`

    console.log('TODO: Implement searchMovies function');
    showError('searchMovies function not implemented yet. Check script.js TODO 4!');
}

async function getPopularMovies() {
    // TODO: Get popular movies
    // Endpoint: `${API_ENDPOINTS.tmdb}/movie/popular?api_key=${key}&page=1`

    console.log('TODO: Implement getPopularMovies function');
    showError('getPopularMovies function not implemented yet. Check script.js TODO 4!');
}

async function getNowPlaying() {
    // TODO: Get now playing movies
    // Endpoint: `${API_ENDPOINTS.tmdb}/movie/now_playing?api_key=${key}&page=1`

    console.log('TODO: Implement getNowPlaying function');
    showError('getNowPlaying function not implemented yet. Check script.js TODO 4!');
}

// TODO 5: Complete Multi-API Dashboard Features
async function createRandomDashboard() {
    showLoading('Creating awesome multi-API dashboard...');

    try {
        // TODO: Fetch data from multiple APIs simultaneously using Promise.all()
        // Combine superhero, NASA image, random GIF, and popular movie
        // Display them in a dashboard grid

        console.log('TODO: Implement createRandomDashboard function');
        hideLoading();
        showError('createRandomDashboard function not implemented yet. Check script.js TODO 5!');

    } catch (error) {
        console.error('Dashboard creation failed:', error);
        hideLoading();
        showError('Could not create dashboard. Check your API keys.');
    }
}

async function createThemedDashboard() {
    const theme = prompt('Enter a theme (e.g., space, action, comedy):');
    if (!theme) return;

    showLoading(`Creating ${theme}-themed dashboard...`);

    try {
        // TODO: Create themed content by searching APIs with the theme
        // Search superhero by theme, get NASA image, search themed GIFs, search themed movies

        console.log('TODO: Implement createThemedDashboard function');
        hideLoading();
        showError('createThemedDashboard function not implemented yet. Check script.js TODO 5!');

    } catch (error) {
        console.error('Themed dashboard creation failed:', error);
        hideLoading();
        showError('Could not create themed dashboard.');
    }
}

function clearDashboard() {
    document.getElementById('dashboardResults').innerHTML = `
        <div class="dashboard-placeholder">
            <h3>🎯 Multi-API Integration</h3>
            <p>This dashboard combines data from all APIs to create rich, integrated experiences!</p>
            <div class="features-grid">
                <div class="feature-card">
                    <h4>🔄 Data Fusion</h4>
                    <p>Combine superhero and movie data</p>
                </div>
                <div class="feature-card">
                    <h4>🎨 Rich Media</h4>
                    <p>Mix images, GIFs, and text</p>
                </div>
                <div class="feature-card">
                    <h4>⚡ Parallel Loading</h4>
                    <p>Fetch multiple APIs simultaneously</p>
                </div>
                <div class="feature-card">
                    <h4>🎪 Interactive</h4>
                    <p>Click to explore connections</p>
                </div>
            </div>
        </div>
    `;
}

// TODO 6: Helper Functions for Display
function displaySuperhero(hero) {
    const results = document.getElementById('superheroResults');

    // TODO: Create and display superhero card with image, stats, biography

    results.innerHTML = `
        <div class="superhero-card">
            <div class="card-header">
                <h3>${hero.name}</h3>
                <img src="${hero.image?.url || 'https://via.placeholder.com/200?text=No+Image'}" class="card-image" alt="${hero.name}">
            </div>
            <div class="card-content">
                <div>
                    <h4>Biography</h4>
                    <p><strong>Full Name:</strong> ${hero.biography?.['full-name'] || 'Unknown'}</p>
                    <p><strong>Publisher:</strong> ${hero.biography?.publisher || 'Unknown'}</p>
                    <p><strong>First Appearance:</strong> ${hero.biography?.['first-appearance'] || 'Unknown'}</p>
                </div>
                <div>
                    <h4>Power Stats</h4>
                    <div class="stat-grid">
                        <div class="stat-item">
                            <h4>Intelligence</h4>
                            <p>${hero.powerstats?.intelligence || '?'}</p>
                        </div>
                        <div class="stat-item">
                            <h4>Strength</h4>
                            <p>${hero.powerstats?.strength || '?'}</p>
                        </div>
                        <div class="stat-item">
                            <h4>Speed</h4>
                            <p>${hero.powerstats?.speed || '?'}</p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
}

function displayNASAImage(data) {
    const results = document.getElementById('nasaResults');

    const media = data.media_type === 'video'
        ? `<div class="card-media"><iframe src="${data.url}" frameborder="0" allowfullscreen class="card-video"></iframe></div>`
        : `<img src="${data.url}" class="card-image" alt="${data.title}">`;

    results.innerHTML = `
        <div class="nasa-card">
            <div class="card-header">
                <h3>${data.title}</h3>
                ${media}
            </div>
            <div class="card-content">
                <div>
                    <h4>Description</h4>
                    <p>${data.explanation}</p>
                </div>
                <div>
                    <h4>Details</h4>
                    <p><strong>Date:</strong> ${data.date}</p>
                    <p><strong>Media Type:</strong> ${data.media_type}</p>
                    ${data.copyright ? `<p><strong>Copyright:</strong> ${data.copyright}</p>` : ''}
                </div>
            </div>
        </div>
    `;
}

function displayGIFs(gifs) {
    const results = document.getElementById('giphyResults');

    const gifHTML = gifs.map(gif => `
        <div class="gif-item">
            <img src="${gif.images.fixed_height.url}" alt="${gif.title}">
        </div>
    `).join('');

    results.innerHTML = `
        <div>
            <h3>🎬 GIF Results</h3>
            <div class="gif-grid">
                ${gifHTML}
            </div>
        </div>
    `;
}

// Removed movie display since non-NASA panels were removed

// Event listeners for saving API keys
document.getElementById('nasaKey').addEventListener('change', saveKeys);

// Cats: The Cat API integration
async function getRandomCats() {
    try {
        showLoading('Fetching adorable cats...');
        const url = `${API_ENDPOINTS.cats}/images/search?limit=100&size=med`;
        const res = await fetchWithTimeout(url, {}, 12000);
        const data = await res.json().catch(() => []);
        if (!res.ok) {
            const msg = (data && data.message) || `HTTP ${res.status}`;
            throw new Error(msg);
        }
        // Reset results and display fresh batch
        const results = document.getElementById('catsResults');
        results.innerHTML = '';
        displayCats(Array.isArray(data) ? data : [], false);
    } catch (err) {
        console.error('Cat API failed:', err);
        showError(`Could not load cat images: ${err.message}`);
    } finally {
        hideLoading();
    }
}

function ensureCatsGrid() {
    const results = document.getElementById('catsResults');
    let grid = results.querySelector('.gif-grid');
    if (!grid) {
        results.innerHTML = `
            <div>
                <h3>🐱 Random Cats</h3>
                <div class="gif-grid"></div>
            </div>`;
        grid = results.querySelector('.gif-grid');
    }
    return grid;
}

function renderCatItems(images) {
    return images.map(img => {
        const url = img.url;
        const w = img.width || '';
        const h = img.height || '';
        return `
            <div class="gif-item">
                <img src="${url}" alt="Cat" loading="lazy" width="${w}" height="${h}">
            </div>`;
    }).join('');
}

function displayCats(images, append = true) {
    const results = document.getElementById('catsResults');
    if (!images || images.length === 0) {
        if (!append || !results.querySelector('.gif-grid')) {
            results.innerHTML = `<div class="nasa-card"><div class="card-content"><p>No cats found. Try again.</p></div></div>`;
        }
        updateCatsCount();
        return;
    }
    const grid = ensureCatsGrid();
    grid.insertAdjacentHTML('beforeend', renderCatItems(images));
    updateCatsCount();
}

async function loadMoreCats() {
    try {
        showLoading('Loading more cats...');
        const url = `${API_ENDPOINTS.cats}/images/search?limit=10&size=med`;
        const res = await fetchWithTimeout(url, {}, 12000);
        const data = await res.json().catch(() => []);
        if (!res.ok) {
            const msg = (data && data.message) || `HTTP ${res.status}`;
            throw new Error(msg);
        }
        displayCats(Array.isArray(data) ? data : [], true);
    } catch (err) {
        console.error('Load more cats failed:', err);
        showError(`Could not load more cats: ${err.message}`);
    } finally {
        hideLoading();
    }
}

/*
STUDENT INSTRUCTIONS:

🚀 MULTI-API INTEGRATION CHALLENGE

This is the most advanced template in the series! You'll integrate 4 different APIs
with authentication, error handling, and create a combined dashboard.

PHASE 1: API SETUP (TODOs 1-4)
1. Get API keys from:
   - Superhero API: https://superheroapi.com/ (free)
   - NASA API: https://api.nasa.gov/ (free, instant)
   - GIPHY: https://developers.giphy.com/ (free)
   - TMDB: https://www.themoviedb.org/settings/api (free)

2. Complete each API integration:
   - TODO 1: Superhero API (search heroes, get random hero)
   - TODO 2: NASA API (space images, Mars photos)
   - TODO 3: GIPHY API (search GIFs, trending, random)
   - TODO 4: TMDB API (search movies, popular, now playing)

PHASE 2: MULTI-API DASHBOARD (TODO 5)
- Combine data from multiple APIs
- Use Promise.all() for parallel requests
- Create rich, interactive displays
- Handle mixed success/failure scenarios

KEY CONCEPTS TO MASTER:
✅ API authentication with keys
✅ Error handling and user feedback
✅ Multiple API coordination
✅ Data transformation and display
✅ Local storage for API keys
✅ Promise.all() for parallel requests

DEBUGGING TIPS:
- Use Network tab to inspect API requests
- Check API documentation for exact endpoints
- Test one API at a time before combining
- Handle CORS issues with proper error messages
- Use console.log() to debug API responses

SUCCESS CRITERIA:
- All 4 APIs work individually
- API keys are saved and loaded properly
- Dashboard combines multiple API data
- Error handling works gracefully
- Mobile responsive design works

This project teaches real-world API integration skills! 🎯
*/