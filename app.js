/**
 * SMART IRRIGATION SYSTEM - DASHBOARD CONTROLLER
 * 
 * ARCHITECTURE OVERVIEW (INDUSTRY 4.0 COMPLIANCE):
 * 1. DASHBOARD (This Layer): Acts purely as a Human-Machine Interface (HMI).
 *    - Responsibilities: Visualization (Charts/Gauges), User Input (Manual Override, Config).
 *    - RESTRICTION: DOES NOT execute irrigation logic or safety checks.
 * 
 * 2. FIRMWARE (ESP32): The "Brain" of the Cyber-Physical System.
 *    - Responsibilities: Sensor Reading, AUTO Mode Decision Logic, Pump Actuation, Alert Generation.
 *    - NOTE: In 'Simulation Mode', a 'runVirtualESP32()' function mocks this firmware behavior.
 */

// --- 1. CONFIGURATION & STATE ---

// Firebase Config (PLACEHOLDERS)
const firebaseConfig = {
    apiKey: "YOUR_API_KEY_HERE",
    authDomain: "your-project.firebaseapp.com",
    databaseURL: "https://your-project-default-rtdb.firebaseio.com",
    projectId: "your-project",
    storageBucket: "your-project.appspot.com",
    messagingSenderId: "123456789",
    appId: "1:123456789:web:abcdef"
};

// Initialize Firebase (Safely)
let db, dbRef;
try {
    firebase.initializeApp(firebaseConfig);
    db = firebase.database();
    dbRef = db.ref('irrigation_system');
    console.log("[SYSTEM] Firebase initialized");
} catch (e) {
    console.warn("[SYSTEM] Firebase init failed (Authentication missing). Simulation Only.");
}

// Data Repository (Single Source of Truth)
let currentSystemData = {
    soil_moisture: { zone1: 0, zone2: 0 },
    water_level: 0,
    pump_status: "OFF",
    mode: "AUTO",
    thresholds: { zone1: 40, zone2: 40 },
    water_usage_today: 0,
    alerts: [] // Filled by ESP32 (or Sim), read by Dashboard
};

// --- 2. DASHBOARD LAYER (HMI) ---
// This section reads data and updates pixels. It logic is "Dumb".

const ui = {
    soil1: { val: document.getElementById('soil-1-val'), status: document.getElementById('soil-1-status') },
    soil2: { val: document.getElementById('soil-2-val'), status: document.getElementById('soil-2-status') },
    tank: { val: document.getElementById('tank-val'), bar: document.getElementById('tank-bar') },
    pump: { status: document.getElementById('pump-status-text'), mode: document.getElementById('pump-mode-text') },
    controls: {
        auto: document.getElementById('mode-auto'),
        manual: document.getElementById('mode-manual'),
        pumpBtn: document.getElementById('btn-pump-toggle'),
        thresh1: document.getElementById('input-thresh-1'),
        thresh2: document.getElementById('input-thresh-2'),
        dispThresh1: document.getElementById('display-thresh-1'),
        dispThresh2: document.getElementById('display-thresh-2')
    },
    system: {
        simToggle: document.getElementById('sim-mode-toggle'),
        connDot: document.getElementById('conn-indicator'),
        connText: document.getElementById('conn-text'),
        date: document.getElementById('current-date'),
        alerts: document.getElementById('alerts-container')
    }
};

let charts = {};

function initDashboard() {
    updateDate();
    initCharts();
    setupInteractions();

    // Default State
    renderUI(currentSystemData);

    // If real Firebase is connected, bind listeners
    if (dbRef) {
        dbRef.on('value', (snapshot) => {
            if (!isSimulating && snapshot.exists()) {
                currentSystemData = snapshot.val();
                renderUI(currentSystemData);
                updateConnectionStatus(true, "Connected to Cloud");
            }
        });
    }
}

// Render Logic - Purely Visual
function renderUI(data) {
    // Soil
    ui.soil1.val.innerText = Math.round(data.soil_moisture.zone1);
    ui.soil2.val.innerText = Math.round(data.soil_moisture.zone2);
    ui.soil1.status.innerText = getSoilStatusLabel(data.soil_moisture.zone1);
    ui.soil2.status.innerText = getSoilStatusLabel(data.soil_moisture.zone2);

    // Tank
    ui.tank.val.innerText = Math.round(data.water_level);
    ui.tank.bar.style.width = `${data.water_level}%`;
    ui.tank.bar.style.backgroundColor = data.water_level < 20 ? 'var(--danger-color)' : 'var(--accent-color)';

    // Pump & Mode
    ui.pump.status.innerText = data.pump_status;
    ui.pump.status.style.color = data.pump_status === "ON" ? 'var(--secondary-color)' : 'var(--text-muted)';
    ui.pump.mode.innerText = `${data.mode} Mode`;

    // Controls Sync (Reflects Cloud State)
    if (data.mode === "AUTO") {
        ui.controls.auto.checked = true;
        ui.controls.pumpBtn.disabled = true;
        ui.controls.pumpBtn.innerText = "Managed by ESP32";
        ui.controls.pumpBtn.classList.remove('active');
    } else {
        ui.controls.manual.checked = true;
        ui.controls.pumpBtn.disabled = false;
        ui.controls.pumpBtn.innerText = data.pump_status === "ON" ? "STOP PUMP" : "START PUMP";
        if (data.pump_status === "ON") ui.controls.pumpBtn.classList.add('active');
        else ui.controls.pumpBtn.classList.remove('active');
    }

    // Alerts (Data-Driven Reading)
    renderAlerts(data.alerts || []);

    // Charts
    updateCharts(data);
}

function renderAlerts(alertsArray) {
    ui.system.alerts.innerHTML = "";
    if (!alertsArray || alertsArray.length === 0) return;

    // Use a Set to avoid duplicates if array grows
    const uniqueAlerts = [...new Set(alertsArray.map(JSON.stringify))].map(JSON.parse);

    uniqueAlerts.forEach(alert => {
        const div = document.createElement('div');
        div.className = `alert-item ${alert.severity}`; // 'info', 'warning', 'critical'
        div.innerHTML = `
            <span><i class="fa-solid fa-circle-exclamation"></i> ${alert.message}</span>
            <span>${new Date(alert.timestamp).toLocaleTimeString()}</span>
        `;
        ui.system.alerts.appendChild(div);
    });
}

// User Actions - Triggers Command Writes
function setupInteractions() {
    ui.system.simToggle.addEventListener('change', (e) => toggleSimulation(e.target.checked));

    // Mode Switching
    ui.controls.auto.addEventListener('change', () => sendCommand('mode', 'AUTO'));
    ui.controls.manual.addEventListener('change', () => sendCommand('mode', 'MANUAL'));

    // Manual Pump Override
    ui.controls.pumpBtn.addEventListener('click', () => {
        if (currentSystemData.mode === "MANUAL") {
            const newStatus = currentSystemData.pump_status === "ON" ? "OFF" : "ON";
            sendCommand('pump_status', newStatus);
        }
    });

    // Config Thresholds
    ui.controls.thresh1.addEventListener('input', (e) => ui.controls.dispThresh1.innerText = e.target.value + '%');
    ui.controls.thresh1.addEventListener('change', (e) => sendCommand('thresholds/zone1', parseInt(e.target.value)));

    ui.controls.thresh2.addEventListener('input', (e) => ui.controls.dispThresh2.innerText = e.target.value + '%');
    ui.controls.thresh2.addEventListener('change', (e) => sendCommand('thresholds/zone2', parseInt(e.target.value)));
}

function sendCommand(path, value) {
    console.log(`[DASHBOARD] Sending Command: ${path} = ${value}`);
    if (isSimulating) {
        // In Sim, we write directly to the "Virtual Memory"
        updateVirtualState(path, value);
    } else if (dbRef) {
        // In Real, we write to Firebase
        if (path.includes('/')) dbRef.child(path).set(value);
        else dbRef.update({ [path]: value });
    }
}

// --- 3. VIRTUAL FIRMWARE LAYER (SIMULATION) ---
// This acts as the ESP32. It is the ONLY place where DECISIONS are made.

let isSimulating = false;
let simInterval = null;
let virtualState = { ...currentSystemData }; // Isolated Memory

function toggleSimulation(enabled) {
    isSimulating = enabled;
    if (enabled) {
        console.log("[SYSTEM] Starting Virtual ESP32 Firmware...");
        updateConnectionStatus(true, "Connected to Virtual ESP32");
        simInterval = setInterval(runVirtualESP32, 2000);
    } else {
        console.log("[SYSTEM] Stopping Simulation.");
        clearInterval(simInterval);
        updateConnectionStatus(false, "Waiting for Real Device...");
    }
}

function runVirtualESP32() {
    // A. SENSOR READING (Physics Simulation)
    // --------------------------------------
    if (virtualState.pump_status === "ON") {
        virtualState.soil_moisture.zone1 += 2.5; // Wetting
        virtualState.soil_moisture.zone2 += 2.1;
        virtualState.water_level -= 0.5; // Draining
        virtualState.water_usage_today += 0.2;
    } else {
        virtualState.soil_moisture.zone1 -= 0.5 + Math.random(); // Drying
        virtualState.soil_moisture.zone2 -= 0.3 + Math.random();
    }
    // Physics Constraints
    virtualState.soil_moisture.zone1 = clamp(virtualState.soil_moisture.zone1, 0, 100);
    virtualState.soil_moisture.zone2 = clamp(virtualState.soil_moisture.zone2, 0, 100);
    virtualState.water_level = clamp(virtualState.water_level, 0, 100);


    // B. DECISION LOGIC (The "Smart" Part)
    // ------------------------------------
    const z1 = virtualState.soil_moisture.zone1;
    const z2 = virtualState.soil_moisture.zone2;
    const t1 = virtualState.thresholds.zone1;
    const t2 = virtualState.thresholds.zone2;
    const tank = virtualState.water_level;

    if (virtualState.mode === "AUTO") {
        // [LOGIC] Start Pump if ANY zone is dry AND Tank is healthy
        if ((z1 < t1 || z2 < t2) && tank > 15) {
            virtualState.pump_status = "ON";
        }
        // [LOGIC] Stop Pump if ALL zones wet OR Tank Critical
        else if ((z1 > t1 + 10 && z2 > t2 + 10) || tank < 15) {
            virtualState.pump_status = "OFF";
        }
    }

    // C. ALERT GENERATION
    // -------------------
    let newAlerts = [];

    // [ALERT] Low Water
    if (tank < 20) {
        newAlerts.push({
            message: "Low Water Level - Pump Restricted",
            severity: "critical",
            timestamp: Date.now()
        });
    }

    // [ALERT] Over-Saturation (Sensor Failure Check)
    if (z1 > 95 || z2 > 95) {
        newAlerts.push({
            message: "High Saturation Detected (Risk of Root Rot)",
            severity: "warning",
            timestamp: Date.now()
        });
    }

    virtualState.alerts = newAlerts; // Update System Register

    // D. NETWORK BROADCAST
    // --------------------
    // Sync Virtual Memory to Dashboard View
    currentSystemData = { ...virtualState };
    renderUI(currentSystemData);
}

// Helper to update virtual state from Dashboard Commands
function updateVirtualState(path, value) {
    if (path === 'mode') virtualState.mode = value;
    if (path === 'pump_status') virtualState.pump_status = value;
    if (path === 'thresholds/zone1') virtualState.thresholds.zone1 = value;
    if (path === 'thresholds/zone2') virtualState.thresholds.zone2 = value;
    // Immediate reflection
    currentSystemData = { ...virtualState };
    renderUI(currentSystemData);
}


// --- 4. UTILITIES ---

function clamp(num, min, max) { return Math.min(Math.max(num, min), max); }

function getSoilStatusLabel(val) {
    if (val < 30) return "Dry";
    if (val < 70) return "Moist";
    return "Wet";
}

function updateConnectionStatus(connected, msg) {
    ui.system.connDot.className = connected ? 'status-dot connected' : 'status-dot disconnected';
    ui.system.connText.innerText = msg;
}

function updateDate() {
    ui.system.date.innerText = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

function initCharts() {
    const ctxM = document.getElementById('moistureChart').getContext('2d');
    charts.moisture = new Chart(ctxM, {
        type: 'line',
        data: { labels: [], datasets: [{ label: 'Zone 1', borderColor: '#3498db', data: [] }, { label: 'Zone 2', borderColor: '#2ecc71', data: [] }] },
        options: { responsive: true, maintainAspectRatio: false, animation: false }
    });

    const ctxU = document.getElementById('usageChart').getContext('2d');
    charts.usage = new Chart(ctxU, {
        type: 'bar',
        data: { labels: ['Today'], datasets: [{ label: 'Water Usage (L)', backgroundColor: '#3498db', data: [0] }] },
        options: { responsive: true, maintainAspectRatio: false }
    });
}

function updateCharts(data) {
    const time = new Date().toLocaleTimeString();
    if (charts.moisture.data.labels.length > 20) {
        charts.moisture.data.labels.shift();
        charts.moisture.data.datasets[0].data.shift();
        charts.moisture.data.datasets[1].data.shift();
    }
    charts.moisture.data.labels.push(time);
    charts.moisture.data.datasets[0].data.push(data.soil_moisture.zone1);
    charts.moisture.data.datasets[1].data.push(data.soil_moisture.zone2);
    charts.moisture.update();

    charts.usage.data.datasets[0].data[0] = data.water_usage_today;
    charts.usage.update();
}

// Start
initDashboard();
