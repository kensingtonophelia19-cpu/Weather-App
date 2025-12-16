const apiKey = '71920e34dc0e17bb43ee4d28c8205f98'; // keep your key here

const $ = selector => document.querySelector(selector);
const historyKey = 'weather_recent';

// user prefs and cache
let units = localStorage.getItem('weather_units') || 'C'; // 'C' or 'F'
let theme = localStorage.getItem('weather_theme') || 'light';
let lastHourly = null, lastDaily = null, lastMain = null;

function cToF(c){ return (c * 9/5) + 32; }
function formatTemp(t){
    if(t === undefined || t === null) return '-';
    const c = Math.round(t * 10) / 10;
    if(units === 'C') return `${c}°C`;
    const f = Math.round(cToF(c) * 10) / 10;
    return `${f}°F`;
}
function displayTempValue(t){
    if(t === undefined || t === null) return '-';
    const c = Math.round(t);
    return units === 'C' ? `${c}°` : `${Math.round(cToF(c))}°`;
}

function setLoading(on){
    const res = $('#weatherResult');
    if(on){ res.innerHTML = '<div class="loader" aria-hidden="true"></div>'; }
}

async function fetchJSON(url){
    const r = await fetch(url);
    return r.json();
}

function saveHistory(city){
    try{
        const list = JSON.parse(localStorage.getItem(historyKey) || '[]');
        const normalized = city.trim();
        if(!normalized) return;
        const dedup = [normalized, ...list.filter(c=>c.toLowerCase()!==normalized.toLowerCase())].slice(0,6);
        localStorage.setItem(historyKey, JSON.stringify(dedup));
        renderHistory();
    }catch(e){console.warn(e)}
}

function renderHistory(){
    const container = $('#history');
    container.innerHTML = '';
    const list = JSON.parse(localStorage.getItem(historyKey) || '[]');
    list.forEach(city=>{
        const btn = document.createElement('button'); btn.textContent = city; btn.className='';
        btn.addEventListener('click', ()=> getWeather(city));
        container.appendChild(btn);
    });
}


function iconUrl(icon){ return `https://openweathermap.org/img/wn/${icon}@2x.png`; }

function applyBackground(main){
    // apply to both small card and fullscreen background
    const card = document.querySelector('.weather-result');
    const bg = document.getElementById('weatherBg');
    if(card) card.classList.remove('bg-clear','bg-clouds','bg-rain');
    if(bg) bg.className = 'weather-bg';
    const m = (main||'').toLowerCase();
    if(/cloud/.test(m)){
        if(card) card.classList.add('bg-clouds');
        if(bg) bg.classList.add('clouds');
    } else if(/rain|drizzle|thun|storm/.test(m)){
        if(card) card.classList.add('bg-rain');
        if(bg) bg.classList.add('rain');
    } else {
        if(card) card.classList.add('bg-clear');
        if(bg) bg.classList.add('clear');
    }
}

async function getWeather(overrideCity){
    const city = overrideCity || $('#cityInput').value.trim();
    const resultDiv = $('#weatherResult');
    if(!city){ resultDiv.innerHTML = '<p class="muted">Please enter a city name or use your location.</p>'; return; }
    setLoading(true);
    try{
        const current = await fetchJSON(`https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${apiKey}&units=metric`);
        if(current.cod && current.cod != 200){ resultDiv.innerHTML = `<p class="muted">Error: ${current.message}</p>`; return; }

        const {coord, weather, main, name, sys} = current;
        saveHistory(name);

        // fetch One Call data for hourly, daily, uv, and better precipitation info
        let one = null;
        try{
            one = await fetchJSON(`https://api.openweathermap.org/data/2.5/onecall?lat=${coord.lat}&lon=${coord.lon}&exclude=minutely&units=metric&appid=${apiKey}`);
        }catch(e){ console.warn('onecall error', e); }

        // build main card HTML
            lastMain = { coord, weather, main, name, sys };
            resultDiv.innerHTML = `
            <div class="weather-main">
                <img src="${iconUrl(weather[0].icon)}" alt="${weather[0].description}">
            </div>
            <div>
                <div class="city">${name}${sys && sys.country ? (', '+sys.country) : ''}</div>
                <div class="temp">${formatTemp(main.temp)}</div>
                <div class="desc">${weather[0].description}</div>
                <div class="meta">Humidity: ${main.humidity}% &nbsp;•&nbsp; Feels like: ${formatTemp(main.feels_like)}</div>
            </div>
        `;

        // render hourly/daily/uv/wind using One Call if available; otherwise fall back to forecast endpoint
        try{
            let hourly = (one && one.hourly) ? one.hourly.slice(0,12) : null;
            let daily = (one && one.daily) ? one.daily.slice(0,7) : null;
            let uviSource = (one && one.hourly) ? one.hourly.slice(0,12) : null;
            let windDeg = (one && one.current) ? one.current.wind_deg : (current.wind && current.wind.deg ? current.wind.deg : undefined);
            let windSpeed = (one && one.current) ? one.current.wind_speed : (current.wind && current.wind.speed ? current.wind.speed : undefined);

            if(!hourly || !daily){
                // fetch 5-day / 3-hour forecast and derive hourly and daily summaries
                try{
                    const fc = await fetchJSON(`https://api.openweathermap.org/data/2.5/forecast?lat=${coord.lat}&lon=${coord.lon}&appid=${apiKey}&units=metric`);
                    if(fc && fc.list && fc.list.length){
                        // hourly: take up to next 12 forecast entries (3-hour steps)
                        hourly = fc.list.slice(0,12);

                        // daily: group by local date and compute day/night temps, pop and precipitation
                        const days = {};
                        fc.list.forEach(item=>{
                            const d = new Date(item.dt*1000);
                            const key = d.toISOString().slice(0,10);
                            if(!days[key]) days[key] = {temps:[], pops:[], rain:0, snow:0, weather:item.weather};
                            days[key].temps.push(item.main.temp);
                            if(item.pop) days[key].pops.push(item.pop);
                            if(item.rain && item.rain['3h']) days[key].rain += item.rain['3h'];
                            if(item.snow && item.snow['3h']) days[key].snow += item.snow['3h'];
                        });
                        daily = Object.keys(days).slice(0,7).map(key=>{
                            const v = days[key];
                            return {
                                dt: new Date(key+'T00:00:00').getTime()/1000,
                                temp: { day: Math.max(...v.temps), night: Math.min(...v.temps) },
                                pop: v.pops.length ? (v.pops.reduce((a,b)=>a+b,0)/v.pops.length) : 0,
                                rain: v.rain ? Math.round(v.rain*10)/10 : undefined,
                                snow: v.snow ? Math.round(v.snow*10)/10 : undefined,
                                weather: v.weather
                            };
                        });
                        // use forecast list items as UV/fallback not available here
                        uviSource = null;
                    }
                }catch(fe){ console.warn('forecast fallback failed', fe); }
            }

            renderHourly(hourly || []);
            renderDaily(daily || []);
            renderUV(uviSource || [], (one && one.current) ? one.current.uvi : undefined);
            renderWind(main, windDeg, windSpeed);
        }catch(e){ console.warn('render extras', e); }

        applyBackground(weather[0].main + ' ' + weather[0].description);
    }catch(err){
        console.error(err);
        resultDiv.innerHTML = '<p class="muted">Failed to fetch weather data.</p>';
    }
}

async function getWeatherByCoords(lat,lon){
    setLoading(true);
    try{
        const current = await fetchJSON(`https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`);
        if(current.cod && current.cod != 200){ $('#weatherResult').innerHTML = `<p class="muted">Error: ${current.message}</p>`; return; }
        getWeather(current.name);
    }catch(e){ console.error(e); $('#weatherResult').innerHTML = '<p class="muted">Location lookup failed.</p>'; }
}

function tryGeolocation(){
    if(!navigator.geolocation){ alert('Geolocation not available'); return; }
    navigator.geolocation.getCurrentPosition(pos=>{
        const {latitude, longitude} = pos.coords; getWeatherByCoords(latitude, longitude);
    }, err=>{ alert('Could not get your location'); });

}

// Render helpers added: hourly graph, daily list, UV timeline, wind, clear history
function renderHourly(hourly){
    const container = document.getElementById('hourlyGraph');
    if(!container) return;
    container.innerHTML = '';
    if(!hourly || !hourly.length){ container.innerHTML = '<p class="muted">Hourly data not available.</p>'; return; }
    lastHourly = hourly;
    // ensure centered layout
    container.style.justifyContent = 'center';
    hourly.forEach(h=>{
        const d = new Date(h.dt*1000);
        const hourLabel = d.toLocaleTimeString([], {hour:'2-digit', hour12:true});
        const tempVal = (h.temp !== undefined) ? h.temp : (h.main && h.main.temp !== undefined ? h.main.temp : null);
        const icon = (h.weather && h.weather[0] && h.weather[0].icon) ? h.weather[0].icon : null;
        const pop = (h.pop !== undefined) ? Math.round(h.pop * 100) : 0;

        const bar = document.createElement('div'); bar.className='bar';
        if(icon){
            const img = document.createElement('img'); img.src = iconUrl(icon); img.alt = '';
            bar.appendChild(img);
        } else {
            const spacer = document.createElement('div'); spacer.style.height = '36px'; bar.appendChild(spacer);
        }

        const tdiv = document.createElement('div'); tdiv.className = 'temp'; tdiv.textContent = displayTempValue(tempVal);
        bar.appendChild(tdiv);

        const popDiv = document.createElement('div'); popDiv.className = 'pop'; popDiv.textContent = pop > 0 ? `💧 ${pop}%` : '';
        bar.appendChild(popDiv);

        const small = document.createElement('small'); small.textContent = hourLabel;
        bar.appendChild(small);

        container.appendChild(bar);
    });
}

function renderDaily(daily){
    const container = document.getElementById('dailyList'); if(!container) return; container.innerHTML='';
    if(!daily || !daily.length){ container.innerHTML='<p class="muted">Daily data not available.</p>'; return; }
    lastDaily = daily;
    daily.forEach(d=>{
        const dt = new Date(d.dt*1000);
        const day = dt.toLocaleDateString([], {weekday:'short'});
        const card = document.createElement('div'); card.className='day';
        const icon = `<img src="${iconUrl(d.weather[0].icon)}" alt="" style="width:44px;height:44px">`;
        const pop = Math.round((d.pop||0)*100);
        const rain = d.rain ? `${d.rain} mm` : (d.snow?`${d.snow} mm`:'-');
        const dayTemp = displayTempValue(d.temp.day);
        const nightTemp = displayTempValue(d.temp.night);
        card.innerHTML = `<div style="font-weight:700">${day}</div>${icon}<div style="margin-top:6px">${dayTemp} / ${nightTemp}</div><div style="font-size:13px;color:var(--muted);margin-top:6px">Pop: ${pop}% • ${rain}</div>`;
        container.appendChild(card);
    });
}

function renderUV(hourly, currentUvi){
    const container = document.getElementById('uvTimeline'); if(!container) return; container.innerHTML='';
    const source = (hourly && hourly.length) ? hourly : [];
    const list = source.slice(0,12);
    // if current UVI provided, show it first
    if(currentUvi !== undefined && currentUvi !== null){
        const cu = Math.round(currentUvi*10)/10;
        const elc = document.createElement('div'); elc.className='uv '+(cu<=2?'uv-low':(cu<=5?'uv-med':'uv-high'));
        elc.textContent = cu; elc.title = `Current UV index: ${cu}`; container.appendChild(elc);
    }
    if(!list.length){ if(container.children.length===0) container.innerHTML='<p class="muted">UV data not available.</p>'; return; }
    list.forEach(h=>{
        const uvi = Math.round((h.uvi||0)*10)/10;
        const el = document.createElement('div'); el.className='uv '+(uvi<=2?'uv-low':(uvi<=5?'uv-med':'uv-high'));
        el.textContent = uvi;
        el.title = `UV index: ${uvi}`;
        container.appendChild(el);
    });
}

function renderWind(main, deg, speed){
    const container = document.getElementById('windDisplay'); if(!container) return; container.innerHTML='';
    const arrow = document.createElement('div'); arrow.className='wind-arrow';
    arrow.innerHTML = `<svg width="36" height="36" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="transform:rotate(${deg||0}deg)"><path d="M12 2 L12 18" stroke="#0f172a" stroke-width="2" stroke-linecap="round"/><path d="M7 7 L12 2 L17 7" stroke="#0f172a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    const speedEl = document.createElement('div'); speedEl.className='wind-speed'; speedEl.textContent = `${(speed||0)} m/s`;
    container.appendChild(arrow); container.appendChild(speedEl);
}

function clearHistory(){ localStorage.removeItem(historyKey); renderHistory(); }

// wire UI
document.addEventListener('DOMContentLoaded', ()=>{
    renderHistory();
    $('#searchBtn').addEventListener('click', ()=> getWeather());
    $('#cityInput').addEventListener('keypress', e=>{ if(e.key==='Enter') getWeather(); });
    $('#locBtn').addEventListener('click', tryGeolocation);
    const clearBtn = document.getElementById('clearHistoryBtn'); if(clearBtn) clearBtn.addEventListener('click', clearHistory);
    // delegate clicks on history container
    const hist = document.getElementById('history'); if(hist){ hist.addEventListener('click', e=>{ if(e.target && e.target.tagName==='BUTTON'){ getWeather(e.target.textContent); } }); }
    // initialize toggles
    try{
        const unitBtn = document.getElementById('unitToggle');
        if(unitBtn){ unitBtn.textContent = units === 'C' ? '°C' : '°F'; unitBtn.addEventListener('click', ()=>{
            units = units === 'C' ? 'F' : 'C';
            localStorage.setItem('weather_units', units);
            unitBtn.textContent = units === 'C' ? '°C' : '°F';
            // re-render views using cached data
            if(lastMain) {
                // re-render main
                const { name, sys, main, weather } = lastMain;
                const resultDiv = $('#weatherResult');
                resultDiv.innerHTML = `
                    <div class="weather-main">
                        <img src="${iconUrl(weather[0].icon)}" alt="${weather[0].description}">
                    </div>
                    <div>
                        <div class="city">${name}${sys && sys.country ? (', '+sys.country) : ''}</div>
                        <div class="temp">${formatTemp(main.temp)}</div>
                        <div class="desc">${weather[0].description}</div>
                        <div class="meta">Humidity: ${main.humidity}% &nbsp;•&nbsp; Feels like: ${formatTemp(main.feels_like)}</div>
                    </div>
                `;
            }
            renderHourly(lastHourly);
            renderDaily(lastDaily);
        }); }
        const darkBtn = document.getElementById('darkToggle');
        if(darkBtn){ if(theme === 'dark'){ document.body.classList.add('dark'); darkBtn.textContent = '☀️'; } else { document.body.classList.remove('dark'); darkBtn.textContent = '🌙'; }
            darkBtn.addEventListener('click', ()=>{
                if(document.body.classList.contains('dark')){ document.body.classList.remove('dark'); theme = 'light'; darkBtn.textContent = '🌙'; }
                else { document.body.classList.add('dark'); theme = 'dark'; darkBtn.textContent = '☀️'; }
                localStorage.setItem('weather_theme', theme);
            }); }
    }catch(e){ console.warn(e); }
});

