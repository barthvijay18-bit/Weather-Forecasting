/**
 * WeatherFlow – Real-Time Weather Dashboard
 * ==========================================
 * Demonstrates:
 *  • async/await with the Fetch API
 *  • Chained async calls (geocoding → weather)
 *  • Comprehensive error handling (network, HTTP, JSON parse)
 *  • Dynamic rendering of nested JSON data
 *  • AbortController for request cancellation
 *  • Temperature unit conversion (°C ↔ °F)
 *  • Live clock for local timezone
 *
 * APIs used (no API key required):
 *  • Open-Meteo Geocoding – https://geocoding-api.open-meteo.com
 *  • Open-Meteo Weather   – https://api.open-meteo.com
 */
'use strict';
/* ============================================================
   CONSTANTS & CONFIGURATION
   ============================================================ */
const GEO_API    = 'https://geocoding-api.open-meteo.com/v1/search';
const WEATHER_API = 'https://api.open-meteo.com/v1/forecast';
/** WMO Weather Interpretation Codes → emoji + label */
const WMO_CODES = {
  0:  { icon: '☀️',  label: 'Clear Sky' },
  1:  { icon: '🌤️', label: 'Mainly Clear' },
  2:  { icon: '⛅',  label: 'Partly Cloudy' },
  3:  { icon: '☁️',  label: 'Overcast' },
  45: { icon: '🌫️', label: 'Fog' },
  48: { icon: '🌫️', label: 'Icy Fog' },
  51: { icon: '🌦️', label: 'Light Drizzle' },
  53: { icon: '🌦️', label: 'Drizzle' },
  55: { icon: '🌧️', label: 'Heavy Drizzle' },
  61: { icon: '🌧️', label: 'Slight Rain' },
  63: { icon: '🌧️', label: 'Moderate Rain' },
  65: { icon: '🌧️', label: 'Heavy Rain' },
  71: { icon: '🌨️', label: 'Slight Snowfall' },
  73: { icon: '❄️',  label: 'Moderate Snowfall' },
  75: { icon: '❄️',  label: 'Heavy Snowfall' },
  77: { icon: '🌨️', label: 'Snow Grains' },
  80: { icon: '🌦️', label: 'Slight Showers' },
  81: { icon: '🌧️', label: 'Moderate Showers' },
  82: { icon: '⛈️',  label: 'Violent Showers' },
  85: { icon: '🌨️', label: 'Snow Showers' },
  86: { icon: '❄️',  label: 'Heavy Snow Showers' },
  95: { icon: '⛈️',  label: 'Thunderstorm' },
  96: { icon: '⛈️',  label: 'Thunderstorm w/ Hail' },
  99: { icon: '⛈️',  label: 'Thunderstorm w/ Heavy Hail' },
};
/** Day-of-week short labels */
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/* ============================================================
   STATE
   ============================================================ */
let currentTempC    = null;  // Celsius value kept as source-of-truth
let feelsLikeC      = null;
let tempMaxC        = null;
let tempMinC        = null;
let useCelsius      = true;
let clockInterval   = null;   // interval ID for the live clock
let abortController = null;   // used to cancel in-flight requests
/* ============================================================
   DOM REFERENCES
   ============================================================ */
const $ = id => document.getElementById(id);
const dom = {
  form:          $('search-form'),
  input:         $('city-input'),
  searchBtn:     $('search-btn'),
  errorBanner:   $('error-banner'),
  errorMessage:  $('error-message'),
  errorClose:    $('error-close'),
  loadingState:  $('loading-state'),
  dashboard:     $('dashboard'),
  emptyState:    $('empty-state'),
  // Hero
  cityName:      $('city-name'),
  countryName:   $('country-name'),
  localTime:     $('local-time'),
  conditionIcon: $('condition-icon'),
  conditionText: $('condition-text'),
  tempValue:     $('temp-value'),
  feelsLike:     $('feels-like'),
  tempMax:       $('temp-max'),
  tempMin:       $('temp-min'),
  btnC:          $('btn-celsius'),
  btnF:          $('btn-fahrenheit'),
  // Metrics
  humidityValue: $('humidity-value'),
  humidityBar:   $('humidity-bar'),
  windValue:     $('wind-value'),
  windNeedle:    $('wind-needle'),
  pressureValue: $('pressure-value'),
  pressureArc:   $('pressure-arc'),
  visValue:      $('visibility-value'),
  visDots:       $('vis-dots'),
  precipValue:   $('precip-value'),
  rainDrops:     $('rain-drops'),
  uvValue:       $('uv-value'),
  uvLabel:       $('uv-label'),
  // Forecast
  forecastGrid:  $('forecast-grid'),
  lastUpdated:   $('last-updated'),
};
/* ============================================================
   UTILITY FUNCTIONS
   ============================================================ */
/**
 * Converts Celsius to Fahrenheit, rounded to 1 decimal.
 * @param {number} c
 * @returns {number}
 */
const toF = c => Math.round(c * 9 / 5 + 32);
/**
 * Formats a temperature for display with unit.
 * @param {number} celsius
 * @param {boolean} useCelsius
 * @returns {string}
 */
const formatTemp = (celsius, useCels) =>
  useCels ? `${Math.round(celsius)}°C` : `${toF(celsius)}°F`;
/**
 * Returns WMO code info (icon + label), with fallback.
 * @param {number} code
 * @returns {{ icon: string, label: string }}
 */
const getWeather = code => WMO_CODES[code] ?? { icon: '🌡️', label: 'Unknown' };
/**
 * Clamps a value between min and max.
 * @param {number} val
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
const clamp = (val, min, max) => Math.min(Math.max(val, min), max);
/**
 * Sleeps for ms milliseconds (used to prevent UI flicker on fast loads).
 * @param {number} ms
 * @returns {Promise<void>}
 */
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
/* ============================================================
   NETWORK LAYER – async/await + error handling
   ============================================================ */
/**
 * Generic JSON fetcher with:
 *  - AbortController support
 *  - HTTP status validation
 *  - Structured error propagation
 *
 * @param {string} url
 * @param {AbortSignal} signal
 * @returns {Promise<object>}
 * @throws {Error} with user-friendly message
 */
async function fetchJSON(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    // Surface HTTP errors with status code
    throw new Error(
      `Server returned ${response.status} (${response.statusText}). Please try again.`
    );
  }
  // Parse JSON separately so we can surface parse errors distinctly
  try {
    return await response.json();
  } catch {
    throw new Error('Received invalid data from the server. Please try again.');
  }
}
/**
 * Step 1 – Geocoding: city name → { lat, lon, name, country, timezone }
 *
 * @param {string} cityName
 * @param {AbortSignal} signal
 * @returns {Promise<{ latitude: number, longitude: number, name: string, country: string, timezone: string }>}
 */
async function geocodeCity(cityName, signal) {
  const url = `${GEO_API}?name=${encodeURIComponent(cityName)}&count=1&language=en&format=json`;
  const data = await fetchJSON(url, signal);
  // Validate that results array exists and has at least one entry
  if (!Array.isArray(data.results) || data.results.length === 0) {
    throw new Error(
      `City "${cityName}" not found. Please check the spelling and try again.`
    );
  }
  const { latitude, longitude, name, country, timezone } = data.results[0];
  return { latitude, longitude, name, country, timezone };
}
/**
 * Step 2 – Weather: coordinates → full weather payload
 *
 * @param {number} lat
 * @param {number} lon
 * @param {string} timezone
 * @param {AbortSignal} signal
 * @returns {Promise<object>}
 */
async function fetchWeatherData(lat, lon, timezone, signal) {
  const params = new URLSearchParams({
    latitude:  lat,
    longitude: lon,
    timezone,
    current: [
      'temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'precipitation',
      'weather_code',
      'surface_pressure',
      'wind_speed_10m',
      'wind_direction_10m',
      'uv_index',
      'visibility',
    ].join(','),
    daily: [
      'weather_code',
      'temperature_2m_max',
      'temperature_2m_min',
    ].join(','),
    forecast_days: 7,
  });
  return await fetchJSON(`${WEATHER_API}?${params}`, signal);
}
/**
 * Orchestrates the full async data pipeline:
 *   geocode → fetch weather → render
 *
 * @param {string} city
 */
async function loadWeather(city) {
  if (!city.trim()) return;
  // Cancel any in-flight request from a previous search
  if (abortController) {
    abortController.abort();
  }
  abortController = new AbortController();
  const { signal } = abortController;
  showLoading();
  try {
    // Run geocoding first, then weather fetch with the resolved coords
    const { latitude, longitude, name, country, timezone } =
      await geocodeCity(city, signal);
    // Short parallel wait to avoid flicker on instant responses
    const [weatherData] = await Promise.all([
      fetchWeatherData(latitude, longitude, timezone, signal),
      sleep(400),
    ]);
    renderDashboard({ location: { name, country, timezone }, weatherData });
    hideError();
  } catch (err) {
    if (err.name === 'AbortError') {
      // Request was intentionally cancelled – do nothing
      return;
    }
    // Distinguish network failures from API/logic errors
    if (!navigator.onLine) {
      showError('No internet connection. Please check your network and try again.');
    } else {
      showError(err.message || 'An unexpected error occurred. Please try again.');
    }
    showEmptyOrDashboard();
  } finally {
    hideLoading();
    dom.searchBtn.disabled = false;
  }
}
/* ============================================================
   RENDER FUNCTIONS
   ============================================================ */
/**
 * Master render function – distributes data to sub-renderers.
 * @param {{ location: object, weatherData: object }} payload
 */
function renderDashboard({ location, weatherData }) {
  const cur   = weatherData.current;
  const daily = weatherData.daily;
  // Cache temp values for unit toggling
  currentTempC = cur.temperature_2m;
  feelsLikeC   = cur.apparent_temperature;
  tempMaxC     = daily.temperature_2m_max[0];
  tempMinC     = daily.temperature_2m_min[0];
  renderHero(location, cur, daily);
  renderMetrics(cur);
  renderForecast(daily);
  renderFooter(weatherData.current_units, cur);
  // Start live clock for this timezone
  startClock(location.timezone);
  dom.emptyState.hidden = true;
  dom.dashboard.hidden  = false;
}
/**
 * Renders the hero card (location name, temperature, condition).
 */
function renderHero(location, cur, daily) {
  dom.cityName.textContent    = location.name;
  dom.countryName.textContent = location.country ?? '';
  const weather = getWeather(cur.weather_code);
  dom.conditionIcon.textContent = weather.icon;
  dom.conditionText.textContent = weather.label;
  updateTemperatureDisplay();
}
/**
 * Updates temperature display for current unit preference.
 * Called on initial render AND when toggling °C / °F.
 */
function updateTemperatureDisplay() {
  if (currentTempC === null) return;
  dom.tempValue.textContent  = useCelsius
    ? `${Math.round(currentTempC)}`
    : `${toF(currentTempC)}`;
  dom.feelsLike.textContent  = formatTemp(feelsLikeC, useCelsius);
  dom.tempMax.textContent    = formatTemp(tempMaxC,   useCelsius);
  dom.tempMin.textContent    = formatTemp(tempMinC,   useCelsius);
}
/**
 * Renders all metric cards (humidity, wind, pressure, visibility,
 * precipitation, UV index).
 */
function renderMetrics(cur) {
  // Humidity
  const humidity = cur.relative_humidity_2m;
  dom.humidityValue.textContent = `${humidity}%`;
  dom.humidityBar.style.width   = `${clamp(humidity, 0, 100)}%`;
  // Wind
  const wind      = cur.wind_speed_10m;
  const windDir   = cur.wind_direction_10m;
  dom.windValue.textContent = `${wind} km/h`;
  // Rotate needle: 0° = North, 90° = East, etc.
  dom.windNeedle.style.transform = `rotate(${windDir}deg)`;
  // Pressure (hPa – typical range ~960–1040)
  const pressure    = Math.round(cur.surface_pressure);
  dom.pressureValue.textContent = `${pressure} hPa`;
  // Map to 0–1 arc (960–1040 range), 125.66 = half circumference
  const pressurePct = clamp((pressure - 960) / 80, 0, 1);
  dom.pressureArc.style.strokeDasharray =
    `${(pressurePct * 125.66).toFixed(1)} 125.66`;
  // Visibility (meters → km)
  const visKm = (cur.visibility / 1000).toFixed(1);
  dom.visValue.textContent = `${visKm} km`;
  renderVisDots(parseFloat(visKm));
  // Precipitation
  dom.precipValue.textContent = `${cur.precipitation} mm`;
  renderRainBars(cur.precipitation);
  // UV Index
  const uv = cur.uv_index ?? 0;
  dom.uvValue.textContent = uv.toFixed(1);
  renderUVLabel(uv);
}
/**
 * Renders the visibility dot-grid indicator.
 * @param {number} visKm
 */
function renderVisDots(visKm) {
  const total  = 10;
  // 0 dots = 0 km, 10 dots = 10+ km
  const active = clamp(Math.round(visKm), 0, total);
  dom.visDots.innerHTML = Array.from({ length: total }, (_, i) =>
    `<div class="vis-dot${i < active ? ' active' : ''}"></div>`
  ).join('');
}
/**
 * Renders animated rain bar chart.
 * @param {number} precip – mm
 */
function renderRainBars(precip) {
  const levels = [0.1, 0.5, 1, 2, 5, 10, 20]; // thresholds in mm
  dom.rainDrops.innerHTML = levels.map(threshold => {
    const h = clamp((precip / threshold) * 60, 4, 60);
    return `<div class="rain-bar" style="height:${h}%;animation-delay:${Math.random() * 0.4}s"></div>`;
  }).join('');
}
/**
 * Sets the UV index label and colour class.
 * @param {number} uv
 */
function renderUVLabel(uv) {
  let cls, text;
  if      (uv < 3)  { cls = 'uv-low';   text = 'Low';       }
  else if (uv < 6)  { cls = 'uv-mod';   text = 'Moderate';  }
  else if (uv < 8)  { cls = 'uv-high';  text = 'High';      }
  else if (uv < 11) { cls = 'uv-high';  text = 'Very High'; }
  else              { cls = 'uv-vhigh'; text = 'Extreme';   }
  dom.uvLabel.textContent = text;
  dom.uvLabel.className   = `uv-label ${cls}`;
}
/**
 * Renders the 7-day forecast strip.
 * @param {{ time: string[], weather_code: number[], temperature_2m_max: number[], temperature_2m_min: number[] }} daily
 */
function renderForecast(daily) {
  const today = new Date().toISOString().slice(0, 10);
  dom.forecastGrid.innerHTML = daily.time.map((dateStr, i) => {
    const date    = new Date(dateStr + 'T12:00:00');
    const dayName = i === 0 ? 'Today' : DAYS[date.getDay()];
    const weather = getWeather(daily.weather_code[i]);
    const isToday = dateStr === today;
    return `
      <div class="forecast-day${isToday ? ' today' : ''}" role="listitem" aria-label="${dayName} forecast">
        <span class="forecast-label">${dayName}</span>
        <span class="forecast-icon" aria-hidden="true">${weather.icon}</span>
        <span class="forecast-max">${Math.round(daily.temperature_2m_max[i])}°</span>
        <span class="forecast-min">${Math.round(daily.temperature_2m_min[i])}°</span>
      </div>`;
  }).join('');
}
/**
 * Renders the "last updated" footer timestamp.
 */
function renderFooter(units, cur) {
  const now = new Date();
  dom.lastUpdated.textContent =
    `Updated: ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}
/* ============================================================
   LIVE CLOCK
   ============================================================ */
/**
 * Starts a 1-second interval that keeps the city's local time
 * displayed accurately using the Intl.DateTimeFormat API.
 * @param {string} timezone – IANA timezone string e.g. "Europe/London"
 */
function startClock(timezone) {
  if (clockInterval) clearInterval(clockInterval);
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    weekday: 'short',
    hour:    '2-digit',
    minute:  '2-digit',
    second:  '2-digit',
    hour12:  false,
  });
  const tick = () => {
    dom.localTime.textContent = fmt.format(new Date());
  };
  tick();
  clockInterval = setInterval(tick, 1000);
}
/* ============================================================
   UI STATE HELPERS
   ============================================================ */
function showLoading() {
  dom.loadingState.hidden = false;
  dom.dashboard.hidden    = true;
  dom.emptyState.hidden   = true;
  dom.errorBanner.hidden  = true;
  dom.searchBtn.disabled  = true;
}
function hideLoading() {
  dom.loadingState.hidden = true;
  dom.searchBtn.disabled  = false;
}
function showError(message) {
  dom.errorMessage.textContent = message;
  dom.errorBanner.hidden       = false;
}
function hideError() {
  dom.errorBanner.hidden = true;
}
function showEmptyOrDashboard() {
  // If we have rendered data before, keep dashboard visible; else show empty
  if (currentTempC === null) {
    dom.emptyState.hidden = false;
    dom.dashboard.hidden  = true;
  }
}
/* ============================================================
   EVENT LISTENERS
   ============================================================ */
// Search form submit
dom.form.addEventListener('submit', e => {
  e.preventDefault();
  const city = dom.input.value.trim();
  if (city) loadWeather(city);
});
// Temperature unit toggle
dom.btnC.addEventListener('click', () => {
  useCelsius = true;
  dom.btnC.classList.add('active');
  dom.btnF.classList.remove('active');
  dom.btnC.setAttribute('aria-pressed', 'true');
  dom.btnF.setAttribute('aria-pressed', 'false');
  updateTemperatureDisplay();
});
dom.btnF.addEventListener('click', () => {
  useCelsius = false;
  dom.btnF.classList.add('active');
  dom.btnC.classList.remove('active');
  dom.btnF.setAttribute('aria-pressed', 'true');
  dom.btnC.setAttribute('aria-pressed', 'false');
  updateTemperatureDisplay();
});
// Error dismiss
dom.errorClose.addEventListener('click', hideError);
// Quick city buttons
document.querySelectorAll('.quick-city-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const city = btn.dataset.city;
    dom.input.value = city;
    loadWeather(city);
  });
});
// Online / Offline events
window.addEventListener('offline', () => {
  showError('You are offline. Please check your internet connection.');
});
window.addEventListener('online', () => {
  if (dom.errorBanner.hidden === false &&
      dom.errorMessage.textContent.includes('offline')) {
    hideError();
  }
});
// Keyboard shortcut: '/' focuses the search bar
document.addEventListener('keydown', e => {
  if (e.key === '/' && document.activeElement !== dom.input) {
    e.preventDefault();
    dom.input.focus();
  }
});
/* ============================================================
   INIT – Load a default city on page load
   ============================================================ */
(function init() {
  loadWeather('London');
})();
