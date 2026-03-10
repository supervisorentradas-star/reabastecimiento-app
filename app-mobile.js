// ====================================================== 
// ULTIMA ACTUALIZACION: s�b. 10/01/2026 16:21:36.37 
// VERSION: 2.8.0 
// COMPILADO: s�b. 10/01/2026 16:21:36.37 
// ====================================================== 
 
// ======================================================
// SISTEMA DE RECOLECCIÓN SOKSO - VERSIÓN MOBILE DEFINITIVA
// ======================================================

// ================= CONFIGURACIÓN =================
const CONFIG = {
    appName: 'Recolección SOKSO',
    version: '2.1.0',
    cacheDuration: 5 * 60 * 1000,
    maxCacheItems: 500,
    syncInterval: 30000,
    connectionCheckInterval: 10000,
    dateFormat: 'DD/MM/YYYY',
    timeFormat: 'HH:mm'
};

// ================= VARIABLES GLOBALES =================
let currentUser = null;
let currentRoute = null;
let currentQueue = null;
let currentType = 'REGULAR';
let currentDepositIndex = 0;
let deposits = [];
let routesData = {};
let progressData = {};
let pendingChanges = {};
let isOnline = true;
let isInitialized = false;
let scannerActive = false;
let isProcessingScan = false;
let scanTimeout = null;
let lastScannedCode = '';
let syncLock = false;
let lastScanTime = 0;
const SCAN_COOLDOWN = 500;

// ================= CACHÉ =================
const cache = {
    routes: {
        data: null,
        timestamp: 0,
        get isValid() {
            return this.data && (Date.now() - this.timestamp) < CONFIG.cacheDuration;
        },
        set: function(data) {
            this.data = data;
            this.timestamp = Date.now();
        },
        clear: function() {
            this.data = null;
            this.timestamp = 0;
        }
    },
    progress: {},
    queues: {}
};

// ================= INICIALIZACIÓN =================
document.addEventListener('DOMContentLoaded', async function() {
    console.log('🚀 Iniciando sistema de recolección...');
    
    try {
        await loadUser();
        setupFirebase();
        setupUI();
        await loadInitialData();
        setupEvents();
        isInitialized = true;
        console.log('✅ Sistema inicializado correctamente');
    } catch (error) {
        console.error('❌ Error en inicialización:', error);
        showToast('Error al inicializar el sistema', 'error');
    }
});

// ================= USUARIO =================
async function loadUser() {
    try {
        currentUser = localStorage.getItem('usuarioSokso');
        
        if (!currentUser) {
            showToast('Usuario no encontrado. Redirigiendo...', 'warning');
            setTimeout(() => {
                window.location.href = 'index.html';
            }, 2000);
            throw new Error('Usuario no autenticado');
        }
        
        document.getElementById('userName').textContent = currentUser;
        console.log('👤 Usuario cargado:', currentUser);
        
    } catch (error) {
        throw error;
    }
}

function volverAlMenu() {
    if (Object.keys(pendingChanges).length > 0) {
        if (confirm('Tienes cambios sin sincronizar. ¿Seguro que quieres salir?')) {
            window.location.href = 'index.html';
        }
    } else {
        window.location.href = 'index.html';
    }
}

// ================= FIREBASE =================
function setupFirebase() {
    try {
        const connectedRef = database.ref(".info/connected");
        connectedRef.on("value", function(snap) {
            isOnline = snap.val() === true;
            updateConnectionStatus();
        });
        console.log('✅ Firebase configurado');
    } catch (error) {
        console.error('❌ Error configurando Firebase:', error);
        isOnline = false;
        updateConnectionStatus();
    }
}

function updateConnectionStatus() {
    const dot = document.getElementById('connectionDot');
    const text = document.getElementById('connectionText');
    
    if (isOnline) {
        dot.className = 'connection-dot';
        text.textContent = 'Online';
        dot.style.background = '#27ae60';
    } else {
        dot.className = 'connection-dot offline';
        text.textContent = 'Offline';
        dot.style.background = '#e74c3c';
    }
}

// ================= UI =================
function setupUI() {
    updateDateTime();
    setInterval(updateDateTime, 60000);
    setupNavigation();
    setupTouchEvents();
    showLoading('Cargando sistema...');
}

function updateDateTime() {
    const now = new Date();
    const day = String(now.getDate()).padStart(2, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const year = now.getFullYear();
    document.getElementById('currentDate').textContent = `${day}/${month}/${year}`;
    
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    document.getElementById('currentTime').textContent = `${hours}:${minutes}`;
}

function setupNavigation() {
    const navItems = document.querySelectorAll('.nav-item');
    
    navItems.forEach(item => {
        item.addEventListener('click', function() {
            const page = this.dataset.page;
            navItems.forEach(nav => nav.classList.remove('active'));
            this.classList.add('active');
            navigateTo(page);
        });
    });
    
    navigateTo('rutas');
}

function navigateTo(page) {
    console.log('📱 Navegando a:', page);
    
    switch(page) {
        case 'rutas':
            showRoutesPage();
            break;
        case 'colas':
            showQueuesPage();
            break;
        case 'picking':
            showPickingPage();
            break;
        case 'config':
            showConfigPage();
            break;
    }
}

// ================= PÁGINAS =================
function showRoutesPage() {
    const content = `
        <div class="content-section">
            <h3 class="section-title">
                <span>📊</span>
                Rutas Disponibles
            </h3>
            
            <div class="tabs-header mb-2">
                <button class="tab-button ${currentType === 'REGULAR' ? 'active' : ''}" onclick="changeType('REGULAR')">
                    REGULAR
                </button>
                <button class="tab-button ${currentType === 'BACKORDER' ? 'active' : ''}" onclick="changeType('BACKORDER')">
                    BACKORDER
                </button>
                <button class="tab-button ${currentType === 'CYBER' ? 'active' : ''}" onclick="changeType('CYBER')">
                    CYBER
                </button>
            </div>
            
            <div id="routesList">
                <div class="skeleton" style="height: 100px; margin-bottom: 10px;"></div>
                <div class="skeleton" style="height: 100px; margin-bottom: 10px;"></div>
                <div class="skeleton" style="height: 100px;"></div>
            </div>
            
            <div class="card mt-2">
                <button class="btn btn-primary" onclick="loadRoutes()">
                    🔄 Actualizar Rutas
                </button>
                <button class="btn btn-secondary mt-1" onclick="syncNow()">
                    🔄 Sincronizar (${Object.keys(pendingChanges).length})
                </button>
            </div>
        </div>
    `;
    
    document.getElementById('appContent').innerHTML = content;
    loadRoutes();
}

async function loadRoutes() {
    showLoading('Cargando rutas...');
    
    try {
        if (cache.routes.isValid) {
            console.log('📦 Usando rutas desde caché');
            processRoutesData(cache.routes.data);
            return;
        }
        
        console.log('🌐 Cargando rutas desde Firebase...');
        const snapshot = await database.ref('recoleccion_rutas').once('value');
        const data = snapshot.val();
        
        if (!data) {
            showToast('No hay rutas disponibles para hoy', 'warning');
            hideLoading();
            return;
        }
        
        cache.routes.set(data);
        processRoutesData(data);
        
    } catch (error) {
        console.error('❌ Error cargando rutas:', error);
        showToast('Error al cargar rutas', 'error');
    } finally {
        hideLoading();
    }
}

function processRoutesData(data) {
    routesData = {};
    const today = getTodayDate();
    
    const dataArray = Array.isArray(data) ? data : Object.values(data);
    
    dataArray.forEach(item => {
        const itemDate = item.FECHA || item.fecha || '';
        if (itemDate !== today) return;
        
        const deposito = item.DEPOSITO || item.deposito || '';
        const upc = item['CODIGO UPC'] || item.upc || '';
        const descripcion = item.ARTICULO || item.articulo || item.DESCRIPCION || item.descripcion || 'SIN_DESCRIPCION';
        const cantidad = parseInt(item.CANTIDAD || item.cantidad) || 0;
        const indicador = item.INDICADOR || item.indicador || 'REGULAR';
        const deposito_destino = item.DEPOSITO_DESTINO || item.deposito_destino || 'NO_ASIGNADO';
        const cola_reposicion = item.COLA_REPOSICION || item.cola_reposicion || 'NO_ASIGNADA';
        
        if (!deposito || !upc || cantidad <= 0) return;
        
        const rutaMatch = deposito.match(/^([A-Z]\d+)/);
        if (!rutaMatch) return;
        
        const ruta = rutaMatch[1];
        
        if (!routesData[ruta]) {
            routesData[ruta] = {
                REGULAR: [],
                BACKORDER: [],
                CYBER: [],
                totals: { REGULAR: 0, BACKORDER: 0, CYBER: 0 }
            };
        }
        
        const itemData = {
            deposito,
            upc: upc.toString(),
            descripcion: descripcion.toString(),
            cantidad,
            indicador,
            deposito_destino,
            cola_reposicion,
            recolectado: 0,
            no_encontrado: 0,
            completado: false
        };
        
        routesData[ruta][indicador].push(itemData);
        routesData[ruta].totals[indicador] += cantidad;
    });
    
    displayRoutes();
}

function displayRoutes() {
    const container = document.getElementById('routesList');
    
    if (!routesData || Object.keys(routesData).length === 0) {
        container.innerHTML = `
            <div class="card">
                <div class="text-center p-2">
                    <div style="font-size: 48px; margin-bottom: 10px;">📭</div>
                    <h4>No hay rutas disponibles</h4>
                    <p style="color: #666; font-size: 14px;">No hay datos para hoy (${getTodayDate()})</p>
                </div>
            </div>
        `;
        return;
    }
    
    let html = '';
    const rutas = Object.keys(routesData).sort();
    
    rutas.forEach(ruta => {
        const itemsRuta = routesData[ruta][currentType] || [];
        const totalUnidades = routesData[ruta].totals[currentType] || 0;
        
        if (itemsRuta.length === 0) return;
        
        let recolectado = 0;
        itemsRuta.forEach(item => {
            const key = `${item.deposito}_${item.upc}_${item.indicador}`;
            if (progressData[key]) {
                recolectado += progressData[key].recolectado || 0;
            }
        });
        
        const porcentaje = totalUnidades > 0 ? Math.round((recolectado / totalUnidades) * 100) : 0;
        
        html += `
            <div class="card mb-1" onclick="selectRoute('${ruta}')" style="cursor: pointer;">
                <div class="card-header">
                    <div class="card-title">Ruta ${ruta}</div>
                    <div class="card-badge">${itemsRuta.length} items</div>
                </div>
                
                <div class="progress-bar">
                    <div class="progress-fill" style="width: ${porcentaje}%"></div>
                </div>
                
                <div class="progress-text">
                    ${recolectado}/${totalUnidades} unidades (${porcentaje}%)
                </div>
                
                <div class="grid-3 mt-1">
                    <div class="text-center">
                        <small style="color: #666; font-size: 11px;">TOTAL</small>
                        <div style="font-weight: bold; color: #6600a1;">${totalUnidades}</div>
                    </div>
                    <div class="text-center">
                        <small style="color: #666; font-size: 11px;">RECOLECTADO</small>
                        <div style="font-weight: bold; color: #27ae60;">${recolectado}</div>
                    </div>
                    <div class="text-center">
                        <small style="color: #666; font-size: 11px;">PENDIENTE</small>
                        <div style="font-weight: bold; color: #f39c12;">${totalUnidades - recolectado}</div>
                    </div>
                </div>
                
                <button class="btn btn-outline mt-1" onclick="event.stopPropagation(); selectRoute('${ruta}')">
                    Seleccionar Ruta
                </button>
            </div>
        `;
    });
    
    container.innerHTML = html;
}

function changeType(type) {
    currentType = type;
    
    document.querySelectorAll('.tab-button').forEach(btn => {
        btn.classList.remove('active');
    });
    
    event.target.classList.add('active');
    
    displayRoutes();
}

function selectRoute(ruta) {
    if (!routesData[ruta] || routesData[ruta][currentType].length === 0) {
        showToast(`No hay datos de ${currentType} para esta ruta`, 'warning');
        return;
    }
    
    currentRoute = ruta;
    showToast(`Ruta ${ruta} seleccionada`, 'success');
    
    document.querySelectorAll('.nav-item').forEach(nav => nav.classList.remove('active'));
    document.querySelector('.nav-item[data-page="colas"]').classList.add('active');
    navigateTo('colas');
}

// ================= COLAS =================
function showQueuesPage() {
    if (!currentRoute) {
        showToast('Primero selecciona una ruta', 'warning');
        
        document.querySelectorAll('.nav-item').forEach(nav => nav.classList.remove('active'));
        document.querySelector('.nav-item[data-page="rutas"]').classList.add('active');
        navigateTo('rutas');
        return;
    }
    
    const content = `
        <div class="content-section">
            <h3 class="section-title">
                <span>📋</span>
                Colas - Ruta ${currentRoute}
            </h3>
            
            <div class="card mb-2">
                <div class="card-header">
                    <div class="card-title">${currentType}</div>
                    <div class="card-badge">${routesData[currentRoute] ? routesData[currentRoute][currentType].length : 0} items</div>
                </div>
                <p style="color: #666; font-size: 13px; margin: 0;">
                    Selecciona una zona para comenzar la recolección
                </p>
            </div>
            
            <div id="queuesList">
                <div class="skeleton" style="height: 80px; margin-bottom: 10px;"></div>
                <div class="skeleton" style="height: 80px; margin-bottom: 10px;"></div>
                <div class="skeleton" style="height: 80px;"></div>
            </div>
            
            <div class="card mt-2">
                <button class="btn btn-secondary" onclick="goBackToRoutes()">
                    ← Volver a Rutas
                </button>
            </div>
        </div>
    `;
    
    document.getElementById('appContent').innerHTML = content;
    loadQueues();
}

async function loadQueues() {
    if (!currentRoute || !routesData[currentRoute]) {
        showToast('No hay datos de la ruta seleccionada', 'error');
        return;
    }
    
    const items = routesData[currentRoute][currentType];
    if (!items || items.length === 0) {
        showToast('No hay items para esta ruta/tipo', 'warning');
        return;
    }
    
    const queues = groupByQueue(items);
    displayQueues(queues);
}

function groupByQueue(items) {
    const queues = {};
    
    items.forEach(item => {
        const parts = item.deposito.split('-');
        if (parts.length < 3) return;
        
        const nivel = parts[2].charAt(0);
        let cola;
        
        if (nivel === 'A' || nivel === 'B') cola = 'A+B';
        else if (nivel === 'C' || nivel === 'D' || nivel === 'E') cola = 'CDE';
        else if (nivel === 'F') cola = 'F';
        else return;
        
        if (!queues[cola]) {
            queues[cola] = [];
        }
        
        queues[cola].push(item);
    });
    
    Object.values(queues).forEach(queue => {
        queue.sort((a, b) => a.deposito.localeCompare(b.deposito));
    });
    
    return queues;
}

function displayQueues(queues) {
    const container = document.getElementById('queuesList');
    
    if (!queues || Object.keys(queues).length === 0) {
        container.innerHTML = `
            <div class="card">
                <div class="text-center p-2">
                    <div style="font-size: 48px; margin-bottom: 10px;">📭</div>
                    <h4>No hay colas disponibles</h4>
                    <p style="color: #666; font-size: 14px;">No se pudieron agrupar los depósitos</p>
                </div>
            </div>
        `;
        return;
    }
    
    let html = '';
    const colas = Object.keys(queues).sort();
    
    colas.forEach(cola => {
        const itemsCola = queues[cola];
        const totalUnidades = itemsCola.reduce((sum, item) => sum + item.cantidad, 0);
        
        let recolectado = 0;
        itemsCola.forEach(item => {
            const key = `${item.deposito}_${item.upc}_${item.indicador}`;
            if (progressData[key]) {
                recolectado += progressData[key].recolectado || 0;
            }
        });
        
        const estado = recolectado === 0 ? 'DISPONIBLE' : 
                      recolectado >= totalUnidades ? 'COMPLETADA' : 'EN PROGRESO';
        
        const clase = recolectado === 0 ? 'available' : 
                     recolectado >= totalUnidades ? 'completed' : 'in-progress';
        
        html += `
            <div class="card mb-1" onclick="selectQueue('${cola}')" style="cursor: pointer;">
                <div class="card-header">
                    <div class="card-title">Cola ${cola}</div>
                    <div class="card-badge ${clase}">${estado}</div>
                </div>
                
                <div style="font-size: 13px; color: #666;">
                    ${itemsCola.length} depósitos • ${totalUnidades} unidades
                </div>
                
                <div class="progress-bar mt-1">
                    <div class="progress-fill" style="width: ${totalUnidades > 0 ? Math.round((recolectado / totalUnidades) * 100) : 0}%"></div>
                </div>
                
                <div class="grid-2 mt-1">
                    <div class="text-center">
                        <small style="color: #666; font-size: 11px;">RECOLECTADO</small>
                        <div style="font-weight: bold; color: #27ae60;">${recolectado}</div>
                    </div>
                    <div class="text-center">
                        <small style="color: #666; font-size: 11px;">PENDIENTE</small>
                        <div style="font-weight: bold; color: #f39c12;">${totalUnidades - recolectado}</div>
                    </div>
                </div>
                
                <button class="btn btn-primary mt-1" onclick="event.stopPropagation(); selectQueue('${cola}')">
                    Seleccionar Cola
                </button>
            </div>
        `;
    });
    
    container.innerHTML = html;
}

function selectQueue(cola) {
    currentQueue = cola;
    showToast(`Cola ${cola} seleccionada`, 'success');
    
    document.querySelectorAll('.nav-item').forEach(nav => nav.classList.remove('active'));
    document.querySelector('.nav-item[data-page="picking"]').classList.add('active');
    navigateTo('picking');
}

function goBackToRoutes() {
    currentRoute = null;
    document.querySelectorAll('.nav-item').forEach(nav => nav.classList.remove('active'));
    document.querySelector('.nav-item[data-page="rutas"]').classList.add('active');
    navigateTo('rutas');
}

// ================= PICKING =================
function showPickingPage() {
    if (!currentRoute || !currentQueue) {
        showToast('Primero selecciona una ruta y cola', 'warning');
        
        document.querySelectorAll('.nav-item').forEach(nav => nav.classList.remove('active'));
        document.querySelector('.nav-item[data-page="rutas"]').classList.add('active');
        navigateTo('rutas');
        return;
    }
    
    const items = routesData[currentRoute][currentType];
    deposits = groupByQueue(items)[currentQueue] || [];
    
    if (deposits.length === 0) {
        showToast('No hay depósitos en esta cola', 'warning');
        goBackToRoutes();
        return;
    }
    
    currentDepositIndex = findNextIncompleteDeposit();
    
    const content = `
        <div class="content-section">
            <h3 class="section-title">
                <span>📦</span>
                Picking - ${currentQueue}
            </h3>
            
            <!-- Depósito Actual -->
            <div class="card mb-2" id="currentDepositCard">
                <div class="card-header">
                    <div class="card-title" id="depositCode">-----</div>
                    <div class="card-badge" id="depositProgress">0/0</div>
                </div>
                
                <div class="deposit-description" id="depositDescription">
                    -----
                </div>
                
                <div style="font-size: 12px; color: #666; margin-bottom: 10px;">
                    <div><strong>Destino:</strong> <span id="depositDestination">-----</span></div>
                    <div><strong>Cola Reposición:</strong> <span id="depositReposition">-----</span></div>
                </div>
                
                <div class="grid-3 mb-2">
                    <div class="text-center">
                        <small style="color: #666; font-size: 11px;">TOTAL</small>
                        <div style="font-weight: bold; color: #6600a1;" id="totalQty">0</div>
                    </div>
                    <div class="text-center">
                        <small style="color: #666; font-size: 11px;">RECOLECTADO</small>
                        <div style="font-weight: bold; color: #27ae60;" id="collectedQty">0</div>
                    </div>
                    <div class="text-center">
                        <small style="color: #666; font-size: 11px;">PENDIENTE</small>
                        <div style="font-weight: bold; color: #f39c12;" id="pendingQty">0</div>
                    </div>
                </div>
                
                <!-- Modo de Escaneo -->
                <div class="tabs-header mb-2">
                    <button class="tab-button active" id="modeUnit" onclick="setScanMode('unit')">
                        🔢 Unitario
                    </button>
                    <button class="tab-button" id="modeBatch" onclick="setScanMode('batch')">
                        📦 Lote
                    </button>
                </div>
                
                <!-- Campo de escaneo principal -->
                <div class="form-group">
                    <input type="text" 
                           id="upcInput" 
                           class="form-input scan-field-active" 
                           placeholder="Escanea código UPC aquí"
                           autocomplete="off"
                           autocapitalize="off"
                           autocorrect="off"
                           spellcheck="false"
                           style="text-align: center; font-size: 18px; font-weight: bold;">
                </div>
                
                <!-- Botones de Acción -->
                <div class="grid-2 mt-2">
                    <button class="btn btn-warning" onclick="markNotFound()">
                        ❌ No Encontrado
                    </button>
                    <button class="btn btn-success" onclick="nextDeposit()">
                        Siguiente →
                    </button>
                </div>
            </div>
            
            <!-- Lista de Depósitos -->
            <h4 style="font-size: 16px; margin-bottom: 10px; color: #2c3e50;">
                📋 Lista de Depósitos
            </h4>
            
            <div class="list" id="depositsList"></div>
            
            <!-- Botones Inferiores -->
            <div class="card mt-2">
                <button class="btn btn-secondary" onclick="goBackToQueues()">
                    ← Volver a Colas
                </button>
                <button class="btn btn-primary mt-1" onclick="syncNow()">
                    🔄 Sincronizar Ahora
                </button>
            </div>
        </div>
    `;
    
    document.getElementById('appContent').innerHTML = content;
    updateCurrentDeposit();
    updateDepositsList();
    
    setTimeout(() => {
        focusScanField();
    }, 100);
    
    const upcInput = document.getElementById('upcInput');
    if (upcInput) {
        upcInput.onkeypress = null;
        upcInput.onkeydown = null;
        upcInput.oninput = null;
        
        upcInput.addEventListener('input', handleScanInput);
        
        upcInput.addEventListener('keydown', function(e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                const value = this.value.trim();
                if (value && value.length >= 6) {
                    handleScan(value);
                }
            }
        });
    }
}

function handleScanInput(e) {
    const value = e.target.value.trim();
    
    const now = Date.now();
    if (now - lastScanTime < SCAN_COOLDOWN) {
        console.log('⏰ Cooldown activo, ignorando escaneo');
        e.target.value = '';
        return;
    }
    
    if (scanTimeout) {
        clearTimeout(scanTimeout);
    }
    
    if (value.length >= 6 && value.length <= 14) {
        scanTimeout = setTimeout(() => {
            handleScan(value);
            e.target.value = '';
        }, 200);
    }
}

function handleScan(scannedValue) {
    if (!scannedValue || scannedValue.trim().length < 6) {
        showToast('Código muy corto', 'error');
        return;
    }
    
    console.log('🔍 Código escaneado:', scannedValue);
    
    const now = Date.now();
    if (now - lastScanTime < SCAN_COOLDOWN) {
        console.log('⏰ Cooldown activo, ignorando escaneo duplicado');
        return;
    }
    
    if (isProcessingScan) {
        console.log('⚠️ Ya se está procesando un escaneo');
        return;
    }
    
    const deposit = deposits[currentDepositIndex];
    if (!deposit) {
        showToast('No hay depósito activo', 'error');
        return;
    }
    
    isProcessingScan = true;
    lastScanTime = now;
    
    try {
        const scanned = scannedValue.replace(/\D/g, '');
        const expected = deposit.upc.toString().replace(/\D/g, '');
        
        console.log('📊 Comparando:', { escaneado: scanned, esperado: expected });
        
        let isValid = scanned === expected;
        
        if (!isValid) {
            const minLength = Math.min(scanned.length, expected.length);
            const scannedLast = scanned.slice(-minLength);
            const expectedLast = expected.slice(-minLength);
            
            if (scannedLast === expectedLast) {
                isValid = true;
            }
        }
        
        if (!isValid) {
            showToast(`UPC incorrecto. Esperado: ${deposit.upc}`, 'error');
            playErrorSound();
            console.log('❌ UPC no coincide');
            return;
        }
        
        const mode = document.querySelector('.tab-button.active').id === 'modeUnit' ? 'unit' : 'batch';
        
        if (mode === 'unit') {
            processUnitScan(deposit);
        } else {
            showQuantityModal(deposit);
        }
        
    } catch (error) {
        console.error('❌ Error procesando escaneo:', error);
        showToast('Error procesando código', 'error');
    } finally {
        setTimeout(() => {
            isProcessingScan = false;
        }, 300);
        
        const upcInput = document.getElementById('upcInput');
        if (upcInput) {
            upcInput.value = '';
        }
        
        if (scannerActive) {
            closeScanner();
        }
        
        setTimeout(() => {
            focusScanField();
        }, 100);
    }
}

function focusScanField() {
    const upcInput = document.getElementById('upcInput');
    if (upcInput) {
        upcInput.focus();
        upcInput.select();
        upcInput.classList.add('scan-field-active');
    }
}

function openScanner() {
    document.getElementById('scannerModal').style.display = 'flex';
    scannerActive = true;
    
    setTimeout(() => {
        const manualInput = document.getElementById('manualUPC');
        if (manualInput) {
            manualInput.focus();
            manualInput.onkeypress = function(e) {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const upc = this.value.trim();
                    if (upc && upc.length >= 6) {
                        handleScan(upc);
                        this.value = '';
                        closeScanner();
                    }
                }
            };
        }
    }, 100);
}

function closeScanner() {
    document.getElementById('scannerModal').style.display = 'none';
    scannerActive = false;
    
    const manualInput = document.getElementById('manualUPC');
    if (manualInput) {
        manualInput.value = '';
    }
    
    setTimeout(() => {
        focusScanField();
    }, 100);
}

function setScanMode(mode) {
    const unitBtn = document.getElementById('modeUnit');
    const batchBtn = document.getElementById('modeBatch');
    
    unitBtn.classList.remove('active');
    batchBtn.classList.remove('active');
    
    if (mode === 'unit') {
        unitBtn.classList.add('active');
    } else {
        batchBtn.classList.add('active');
    }
    
    updateCurrentDeposit();
    focusScanField();
}

// ================= FUNCIÓN CRÍTICA REVISADA =================
function processUnitScan(deposit) {
    const key = `${deposit.deposito}_${deposit.upc}_${deposit.indicador}`;
    const progress = progressData[key] || { recolectado: 0, no_encontrado: 0 };
    
    const nuevoRecolectado = (progress.recolectado || 0) + 1;
    const total = nuevoRecolectado + (progress.no_encontrado || 0);
    
    console.log(`📊 Conteo actual: ${nuevoRecolectado}/${deposit.cantidad}`);
    
    if (total > deposit.cantidad) {
        showToast(`Cantidad excedida. Máximo: ${deposit.cantidad}`, 'warning');
        return;
    }
    
    progressData[key] = {
        recolectado: nuevoRecolectado,
        no_encontrado: progress.no_encontrado || 0
    };
    
    // 🔥🔥🔥 CORRECCIÓN DEFINITIVA: INCLUIR TODOS LOS CAMPOS CON VALORES POR DEFECTO
    pendingChanges[key] = {
        deposito: deposit.deposito || 'NO_DISPONIBLE',
        upc: deposit.upc || 'NO_DISPONIBLE',
        indicador: deposit.indicador || currentType,
        articulo: deposit.descripcion || 'SIN_DESCRIPCION',
        descripcion: deposit.descripcion || 'SIN_DESCRIPCION',
        deposito_destino: deposit.deposito_destino || 'NO_ASIGNADO',
        cola_reposicion: deposit.cola_reposicion || 'NO_ASIGNADA',
        recolectado: nuevoRecolectado,
        no_encontrado: progress.no_encontrado || 0,
        timestamp: Date.now(),
        usuario: currentUser
    };
    
    console.log('📝 PendingChange creado:', pendingChanges[key]);
    
    updateCurrentDeposit();
    updateDepositsList();
    
    playSuccessSound();
    showToast('✅ 1 unidad registrada', 'success');
    
    if (total >= deposit.cantidad) {
        setTimeout(() => nextDeposit(), 1000);
    }
}

function updateCurrentDeposit() {
    if (currentDepositIndex >= deposits.length) {
        showToast('¡Cola completada!', 'success');
        goBackToQueues();
        return;
    }
    
    const deposit = deposits[currentDepositIndex];
    if (!deposit) {
        showToast('Error: Depósito no encontrado', 'error');
        return;
    }
    
    const key = `${deposit.deposito}_${deposit.upc}_${deposit.indicador}`;
    const progress = progressData[key] || { recolectado: 0, no_encontrado: 0 };
    
    const recolectado = progress.recolectado || 0;
    const no_encontrado = progress.no_encontrado || 0;
    const totalLeido = recolectado + no_encontrado;
    const pendiente = Math.max(0, deposit.cantidad - totalLeido);
    
    document.getElementById('depositCode').textContent = deposit.deposito || 'N/A';
    document.getElementById('depositDescription').textContent = deposit.descripcion || 'Sin descripción';
    document.getElementById('depositDestination').textContent = deposit.deposito_destino || 'N/A';
    document.getElementById('depositReposition').textContent = deposit.cola_reposicion || 'N/A';
    document.getElementById('depositProgress').textContent = `${totalLeido}/${deposit.cantidad}`;
    document.getElementById('totalQty').textContent = deposit.cantidad;
    document.getElementById('collectedQty').textContent = totalLeido;
    document.getElementById('pendingQty').textContent = pendiente;
    
    const card = document.getElementById('currentDepositCard');
    card.classList.remove('completed', 'not-found');
    
    if (totalLeido >= deposit.cantidad) {
        card.classList.add('completed');
    } else if (no_encontrado > 0) {
        card.classList.add('not-found');
    }
    
    const upcInput = document.getElementById('upcInput');
    if (upcInput) {
        upcInput.placeholder = "Escanea código UPC aquí";
    }
}

function updateDepositsList() {
    const container = document.getElementById('depositsList');
    
    if (!deposits || deposits.length === 0) {
        container.innerHTML = '<div class="list-item text-center p-2">No hay depósitos</div>';
        return;
    }
    
    let html = '';
    
    deposits.forEach((deposit, index) => {
        const key = `${deposit.deposito}_${deposit.upc}_${deposit.indicador}`;
        const progress = progressData[key] || { recolectado: 0, no_encontrado: 0 };
        const totalLeido = (progress.recolectado || 0) + (progress.no_encontrado || 0);
        const completado = totalLeido >= deposit.cantidad;
        
        let clase = 'list-item';
        if (index === currentDepositIndex) clase += ' current';
        if (completado) clase += ' completed';
        if (progress.no_encontrado > 0) clase += ' not-found';
        
        html += `
            <div class="${clase}" onclick="selectDeposit(${index})">
                <div class="list-item-icon">
                    ${index + 1}
                </div>
                <div class="list-item-content">
                    <div class="list-item-title">${deposit.deposito || 'N/A'}</div>
                    <div class="list-item-subtitle">${(deposit.descripcion || 'Sin descripción').substring(0, 30)}...</div>
                    ${deposit.deposito_destino ? `<div class="list-item-subtitle" style="font-size: 10px; color: #6600a1;">Destino: ${deposit.deposito_destino}</div>` : ''}
                </div>
                <div class="list-item-badge ${completado ? 'badge-success' : 'badge-warning'}">
                    ${totalLeido}/${deposit.cantidad}
                </div>
            </div>
        `;
    });
    
    container.innerHTML = html;
}

function selectDeposit(index) {
    currentDepositIndex = index;
    updateCurrentDeposit();
    updateDepositsList();
    setTimeout(() => focusScanField(), 100);
}

function findNextIncompleteDeposit() {
    for (let i = 0; i < deposits.length; i++) {
        const deposit = deposits[i];
        const key = `${deposit.deposito}_${deposit.upc}_${deposit.indicador}`;
        const progress = progressData[key] || { recolectado: 0, no_encontrado: 0 };
        const totalLeido = (progress.recolectado || 0) + (progress.no_encontrado || 0);
        
        if (totalLeido < deposit.cantidad) {
            return i;
        }
    }
    return 0;
}

// ================= MODAL DE CANTIDAD =================
function showQuantityModal(deposit) {
    const key = `${deposit.deposito}_${deposit.upc}_${deposit.indicador}`;
    const progress = progressData[key] || { recolectado: 0, no_encontrado: 0 };
    
    const recolectado = progress.recolectado || 0;
    const no_encontrado = progress.no_encontrado || 0;
    const totalLeido = recolectado + no_encontrado;
    const pendiente = Math.max(0, deposit.cantidad - totalLeido);
    
    document.getElementById('modalItemTitle').textContent = deposit.deposito || 'N/A';
    document.getElementById('modalItemBadge').textContent = `${totalLeido}/${deposit.cantidad}`;
    document.getElementById('modalItemInfo').innerHTML = `
        <div style="margin-bottom: 5px;"><strong>UPC:</strong> ${deposit.upc || 'N/A'}</div>
        <div style="margin-bottom: 5px;"><strong>Artículo:</strong> ${(deposit.descripcion || 'Sin descripción').substring(0, 40)}${(deposit.descripcion || '').length > 40 ? '...' : ''}</div>
        ${deposit.deposito_destino ? `<div style="margin-bottom: 5px;"><strong>Destino:</strong> ${deposit.deposito_destino}</div>` : ''}
        <div style="margin-bottom: 10px;"><strong>Pendiente:</strong> <span style="color: #f39c12; font-weight: bold;">${pendiente} unidades</span></div>
    `;
    
    const qtyInput = document.getElementById('quantityInput');
    qtyInput.value = pendiente > 0 ? pendiente : 1;
    qtyInput.max = pendiente;
    qtyInput.min = 1;
    
    document.getElementById('quantityModal').style.display = 'flex';
    
    setTimeout(() => {
        qtyInput.focus();
        qtyInput.select();
    }, 100);
    
    qtyInput.onkeypress = function(e) {
        if (e.key === 'Enter') {
            confirmQuantity();
        }
    };
}

function closeQuantityModal() {
    document.getElementById('quantityModal').style.display = 'none';
    
    const qtyInput = document.getElementById('quantityInput');
    if (qtyInput) {
        qtyInput.onkeypress = null;
    }
    
    setTimeout(() => {
        focusScanField();
    }, 100);
}

function adjustQuantity(amount) {
    const input = document.getElementById('quantityInput');
    const current = parseInt(input.value) || 0;
    const max = parseInt(input.max) || 0;
    
    let newValue = current + amount;
    if (newValue < 1) newValue = 1;
    if (newValue > max) newValue = max;
    
    input.value = newValue;
}

function confirmQuantity() {
    const input = document.getElementById('quantityInput');
    const cantidad = parseInt(input.value) || 0;
    
    if (cantidad < 1) {
        showToast('Cantidad inválida', 'error');
        return;
    }
    
    const deposit = deposits[currentDepositIndex];
    const key = `${deposit.deposito}_${deposit.upc}_${deposit.indicador}`;
    const progress = progressData[key] || { recolectado: 0, no_encontrado: 0 };
    
    const nuevoRecolectado = (progress.recolectado || 0) + cantidad;
    const total = nuevoRecolectado + (progress.no_encontrado || 0);
    
    if (total > deposit.cantidad) {
        showToast(`Máximo permitido: ${deposit.cantidad - (progress.no_encontrado || 0)}`, 'warning');
        return;
    }
    
    progressData[key] = {
        recolectado: nuevoRecolectado,
        no_encontrado: progress.no_encontrado || 0
    };
    
    // 🔥🔥🔥 CORRECCIÓN DEFINITIVA: INCLUIR TODOS LOS CAMPOS CON VALORES POR DEFECTO
    pendingChanges[key] = {
        deposito: deposit.deposito || 'NO_DISPONIBLE',
        upc: deposit.upc || 'NO_DISPONIBLE',
        indicador: deposit.indicador || currentType,
        articulo: deposit.descripcion || 'SIN_DESCRIPCION',
        descripcion: deposit.descripcion || 'SIN_DESCRIPCION',
        deposito_destino: deposit.deposito_destino || 'NO_ASIGNADO',
        cola_reposicion: deposit.cola_reposicion || 'NO_ASIGNADA',
        recolectado: nuevoRecolectado,
        no_encontrado: progress.no_encontrado || 0,
        timestamp: Date.now(),
        usuario: currentUser
    };
    
    console.log('📝 PendingChange creado (lote):', pendingChanges[key]);
    
    closeQuantityModal();
    
    updateCurrentDeposit();
    updateDepositsList();
    
    playSuccessSound();
    showToast(`${cantidad} unidades registradas`, 'success');
    
    if (total >= deposit.cantidad) {
        setTimeout(() => nextDeposit(), 800);
    }
}

function markNotFound() {
    const deposit = deposits[currentDepositIndex];
    if (!deposit) return;
    
    const key = `${deposit.deposito}_${deposit.upc}_${deposit.indicador}`;
    const progress = progressData[key] || { recolectado: 0, no_encontrado: 0 };
    
    const recolectado = progress.recolectado || 0;
    const pendiente = Math.max(0, deposit.cantidad - recolectado);
    
    if (pendiente <= 0) {
        showToast('Este depósito ya está completado', 'warning');
        return;
    }
    
    if (confirm(`¿Marcar ${pendiente} unidad(es) como NO ENCONTRADA(S) en ${deposit.deposito}?`)) {
        progressData[key] = {
            recolectado: recolectado,
            no_encontrado: pendiente
        };
        
        // 🔥🔥🔥 CORRECCIÓN DEFINITIVA: INCLUIR TODOS LOS CAMPOS CON VALORES POR DEFECTO
        pendingChanges[key] = {
            deposito: deposit.deposito || 'NO_DISPONIBLE',
            upc: deposit.upc || 'NO_DISPONIBLE',
            indicador: deposit.indicador || currentType,
            articulo: deposit.descripcion || 'SIN_DESCRIPCION',
            descripcion: deposit.descripcion || 'SIN_DESCRIPCION',
            deposito_destino: deposit.deposito_destino || 'NO_ASIGNADO',
            cola_reposicion: deposit.cola_reposicion || 'NO_ASIGNADA',
            recolectado: recolectado,
            no_encontrado: pendiente,
            timestamp: Date.now(),
            usuario: currentUser
        };
        
        console.log('📝 PendingChange creado (no encontrado):', pendingChanges[key]);
        
        updateCurrentDeposit();
        updateDepositsList();
        
        showToast(`${pendiente} unidad(es) marcadas como no encontradas`, 'warning');
        
        setTimeout(() => nextDeposit(), 1000);
    }
}

function nextDeposit() {
    for (let i = currentDepositIndex + 1; i < deposits.length; i++) {
        const deposit = deposits[i];
        const key = `${deposit.deposito}_${deposit.upc}_${deposit.indicador}`;
        const progress = progressData[key] || { recolectado: 0, no_encontrado: 0 };
        const totalLeido = (progress.recolectado || 0) + (progress.no_encontrado || 0);
        
        if (totalLeido < deposit.cantidad) {
            currentDepositIndex = i;
            updateCurrentDeposit();
            updateDepositsList();
            
            setTimeout(() => {
                focusScanField();
            }, 300);
            
            return;
        }
    }
    
    showToast('¡Todos los depósitos están completados!', 'success');
    
    setTimeout(() => {
        if (confirm('¿Finalizar esta cola y volver a la lista de colas?')) {
            goBackToQueues();
        }
    }, 1000);
}

function goBackToQueues() {
    if (Object.keys(pendingChanges).length > 0) {
        if (confirm('Tienes cambios sin sincronizar. ¿Sincronizar ahora?')) {
            syncNow();
        }
    }
    
    currentQueue = null;
    deposits = [];
    currentDepositIndex = 0;
    
    document.querySelectorAll('.nav-item').forEach(nav => nav.classList.remove('active'));
    document.querySelector('.nav-item[data-page="colas"]').classList.add('active');
    navigateTo('colas');
}

// ================= CONFIG =================
function showConfigPage() {
    const content = `
        <div class="content-section">
            <h3 class="section-title">
                <span>⚙️</span>
                Configuración
            </h3>
            
            <div class="card mb-2">
                <div class="card-header">
                    <div class="card-title">Usuario</div>
                </div>
                <div style="padding: 10px;">
                    <div><strong>Nombre:</strong> ${currentUser}</div>
                    <div><strong>Estado:</strong> ${isOnline ? '🟢 Online' : '🔴 Offline'}</div>
                </div>
            </div>
            
            <div class="card mb-2">
                <div class="card-header">
                    <div class="card-title">Sistema</div>
                </div>
                <div style="padding: 10px;">
                    <div><strong>Versión:</strong> ${CONFIG.version}</div>
                    <div><strong>Ruta actual:</strong> ${currentRoute || 'Ninguna'}</div>
                    <div><strong>Cola actual:</strong> ${currentQueue || 'Ninguna'}</div>
                    <div><strong>Cambios pendientes:</strong> ${Object.keys(pendingChanges).length}</div>
                </div>
            </div>
            
            <div class="card mb-2">
                <div class="card-header">
                    <div class="card-title">Acciones</div>
                </div>
                <div style="padding: 10px;">
                    <button class="btn btn-primary mb-1" onclick="syncNow()" style="width: 100%;">
                        🔄 Sincronizar Cambios (${Object.keys(pendingChanges).length})
                    </button>
                    <button class="btn btn-secondary mb-1" onclick="clearCache()" style="width: 100%;">
                        🧹 Limpiar Caché
                    </button>
                    <button class="btn btn-warning" onclick="testScanner()" style="width: 100%;">
                        📷 Probar Escáner
                    </button>
                </div>
            </div>
            
            <div class="card">
                <div class="card-header">
                    <div class="card-title">Información</div>
                </div>
                <div style="padding: 10px; font-size: 12px; color: #666;">
                    <p>Este es el sistema de recolección móvil de SOKSO.</p>
                    <p>Desarrollado para operaciones en almacén.</p>
                    <p>Fecha: ${getTodayDate()}</p>
                </div>
            </div>
        </div>
    `;
    
    document.getElementById('appContent').innerHTML = content;
}

// ================= SINCRONIZACIÓN DEFINITIVA CORREGIDA =================
async function syncNow() {
    if (syncLock) {
        console.log('⚠️ Sincronización en progreso, esperando...');
        showToast('Sincronización en progreso', 'warning');
        return;
    }
    
    if (Object.keys(pendingChanges).length === 0) {
        showToast('No hay cambios pendientes', 'info');
        return;
    }
    
    if (!isOnline) {
        showToast('Sin conexión para sincronizar', 'warning');
        return;
    }
    
    syncLock = true;
    showLoading('Sincronizando...');
    
    try {
        const changes = Object.values(pendingChanges);
        console.log(`🔄 Iniciando sincronización de ${changes.length} cambios`);
        
        const batch = {};
        const timestamp = Date.now();
        
        changes.forEach(change => {
            const key = `${getTodayDate()}_${change.usuario}_${change.deposito}_${change.upc}_${timestamp}`;
            const safeKey = key.replace(/\//g, '_').replace(/:/g, '_');
            
            console.log('📤 Preparando registro:', {
                deposito: change.deposito,
                articulo: change.articulo,
                destino: change.deposito_destino,
                cola: change.cola_reposicion
            });
            
            // 🔥🔥🔥 CORRECCIÓN DEFINITIVA: GARANTIZAR QUE TODOS LOS CAMPOS SE INCLUYAN
            batch[`recolecciones/${safeKey}`] = {
                // Información básica
                usuario: change.usuario || currentUser || 'ANONIMO',
                ruta: currentRoute || 'NO_ASIGNADA',
                cola: currentQueue || 'NO_ASIGNADA',
                
                // Información del depósito (CRÍTICO)
                deposito: change.deposito || 'NO_DISPONIBLE',
                upc: change.upc || 'NO_DISPONIBLE',
                indicador: change.indicador || currentType || 'REGULAR',
                
                // Información del artículo (CORREGIDO)
                articulo: change.articulo || change.descripcion || 'SIN_DESCRIPCION',
                descripcion: change.descripcion || change.articulo || 'SIN_DESCRIPCION',
                
                // Información de destino (CRÍTICO)
                deposito_destino: change.deposito_destino || 'NO_ASIGNADO',
                cola_reposicion: change.cola_reposicion || 'NO_ASIGNADA',
                
                // Cantidades
                cantidad_recolectada: change.recolectado || 0,
                no_encontrados: change.no_encontrado || 0,
                
                // Metadata
                fecha: getTodayDate(),
                hora: new Date().toLocaleTimeString(),
                timestamp: timestamp,
                sincronizado_en: timestamp, // 🔥 NUEVO: Siempre incluir
                tipoRecoleccion: currentType || 'REGULAR'
            };
        });
        
        console.log('📤 Enviando lote a Firebase...', batch);
        await database.ref().update(batch);
        
        console.log(`✅ ${changes.length} cambios sincronizados exitosamente`);
        
        // Limpiar pendingChanges después de éxito
        Object.keys(pendingChanges).forEach(key => {
            delete pendingChanges[key];
        });
        
        showToast(`${changes.length} cambios sincronizados`, 'success');
        
        // Recargar progreso para reflejar cambios
        setTimeout(async () => {
            try {
                await loadProgress();
            } catch (e) {
                console.error('Error recargando progreso:', e);
            }
        }, 500);
        
    } catch (error) {
        console.error('❌ Error en sincronización:', error);
        showToast(`Error al sincronizar: ${error.message}`, 'error');
    } finally {
        syncLock = false;
        hideLoading();
    }
}

async function loadProgress() {
    try {
        const today = getTodayDate();
        console.log('📊 Cargando progreso para:', today);
        
        const snapshot = await database.ref('recolecciones')
            .orderByChild('fecha')
            .equalTo(today)
            .once('value');
        
        const data = snapshot.val() || {};
        progressData = {};
        
        Object.values(data).forEach(record => {
            const key = `${record.deposito}_${record.upc}_${record.indicador}`;
            
            if (!progressData[key]) {
                progressData[key] = {
                    recolectado: 0,
                    no_encontrado: 0
                };
            }
            
            progressData[key].recolectado = (progressData[key].recolectado || 0) + (record.cantidad_recolectada || 0);
            progressData[key].no_encontrado = (progressData[key].no_encontrado || 0) + (record.no_encontrados || 0);
        });
        
        console.log('📊 Progreso cargado:', Object.keys(progressData).length, 'registros únicos');
        
    } catch (error) {
        console.error('Error cargando progreso:', error);
    }
}

// ================= DATOS INICIALES =================
async function loadInitialData() {
    showLoading('Cargando datos...');
    
    try {
        await loadProgress();
        
        if (cache.routes.isValid) {
            processRoutesData(cache.routes.data);
        }
        
    } catch (error) {
        console.error('Error cargando datos iniciales:', error);
    } finally {
        hideLoading();
    }
}

// ================= UTILIDADES =================
function getTodayDate() {
    const now = new Date();
    const day = String(now.getDate()).padStart(2, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const year = now.getFullYear();
    return `${day}/${month}/${year}`;
}

function showLoading(message = 'Cargando...') {
    const overlay = document.getElementById('loadingOverlay');
    const text = document.getElementById('loadingText');
    
    if (overlay && text) {
        text.textContent = message;
        overlay.style.display = 'flex';
    }
}

function hideLoading() {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) {
        overlay.style.display = 'none';
    }
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
        <span class="toast-icon">${getToastIcon(type)}</span>
        <span style="flex: 1;">${message}</span>
    `;
    
    container.appendChild(toast);
    
    setTimeout(() => {
        toast.style.animation = 'toastSlideIn 0.3s ease-out reverse';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

function getToastIcon(type) {
    switch(type) {
        case 'success': return '✅';
        case 'error': return '❌';
        case 'warning': return '⚠️';
        default: return 'ℹ️';
    }
}

function playSuccessSound() {
    try {
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        
        oscillator.frequency.value = 800;
        oscillator.type = 'sine';
        
        gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.1);
        
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.1);
    } catch (error) {}
}

function playErrorSound() {
    try {
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        
        oscillator.frequency.value = 400;
        oscillator.type = 'sawtooth';
        
        gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.3);
        
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.3);
    } catch (error) {}
}

function setupEvents() {
    window.addEventListener('beforeunload', function(e) {
        if (Object.keys(pendingChanges).length > 0) {
            e.preventDefault();
            e.returnValue = 'Tienes cambios sin sincronizar. ¿Seguro que quieres salir?';
            return e.returnValue;
        }
    });
    
    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape') {
            if (document.getElementById('scannerModal').style.display === 'flex') {
                closeScanner();
            }
            if (document.getElementById('quantityModal').style.display === 'flex') {
                closeQuantityModal();
            }
        }
        
        if (e.key === 'F2') {
            e.preventDefault();
            focusScanField();
        }
        
        if (e.ctrlKey && e.key === 's') {
            e.preventDefault();
            syncNow();
        }
    });
    
    document.addEventListener('click', function(e) {
        const scannerModal = document.getElementById('scannerModal');
        if (scannerModal.style.display === 'flex' && e.target === scannerModal) {
            closeScanner();
        }
        
        const quantityModal = document.getElementById('quantityModal');
        if (quantityModal.style.display === 'flex' && e.target === quantityModal) {
            closeQuantityModal();
        }
    });
    
    setupTouchEvents();
}

function setupTouchEvents() {
    let touchStartX = 0;
    
    document.addEventListener('touchstart', function(e) {
        touchStartX = e.touches[0].clientX;
    }, { passive: true });
    
    document.addEventListener('touchend', function(e) {
        const touchEndX = e.changedTouches[0].clientX;
        const deltaX = touchEndX - touchStartX;
        
        if (Math.abs(deltaX) > 50) {
            const currentPage = document.querySelector('.nav-item.active').dataset.page;
            const pages = ['rutas', 'colas', 'picking', 'config'];
            const currentIndex = pages.indexOf(currentPage);
            
            if (deltaX > 0) {
                const prevIndex = (currentIndex - 1 + pages.length) % pages.length;
                document.querySelector(`.nav-item[data-page="${pages[prevIndex]}"]`).click();
            } else {
                const nextIndex = (currentIndex + 1) % pages.length;
                document.querySelector(`.nav-item[data-page="${pages[nextIndex]}"]`).click();
            }
        }
    }, { passive: true });
}

// ================= FUNCIONES DE CONFIG =================
function clearCache() {
    cache.routes.clear();
    cache.progress = {};
    cache.queues = {};
    
    showToast('Caché limpiado', 'success');
    
    if (document.querySelector('.nav-item.active').dataset.page === 'rutas') {
        loadRoutes();
    }
}

function testScanner() {
    openScanner();
    showToast('Modo escáner activado. Usa la cámara o ingresa manualmente.', 'info');
}

// ================= FUNCIONES GLOBALES =================
window.volverAlMenu = volverAlMenu;
window.changeType = changeType;
window.selectRoute = selectRoute;
window.selectQueue = selectQueue;
window.goBackToRoutes = goBackToRoutes;
window.goBackToQueues = goBackToQueues;
window.setScanMode = setScanMode;
window.openScanner = openScanner;
window.closeScanner = closeScanner;
window.focusScanField = focusScanField;
window.processScan = handleScan;
window.markNotFound = markNotFound;
window.nextDeposit = nextDeposit;
window.selectDeposit = selectDeposit;
window.adjustQuantity = adjustQuantity;
window.confirmQuantity = confirmQuantity;
window.closeQuantityModal = closeQuantityModal;
window.syncNow = syncNow;
window.clearCache = clearCache;
window.testScanner = testScanner;