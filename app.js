// ===== CONFIGURACIÓN FIREBASE =====
const firebaseConfig = {
    apiKey: "AIzaSyBe0bINNTIm7mpB9pyF5hJt68cFkz9f2jI",
    authDomain: "reabastecimiento-d71a1.firebaseapp.com",
    databaseURL: "https://reabastecimiento-d71a1-default-rtdb.firebaseio.com",
    projectId: "reabastecimiento-d71a1",
    storageBucket: "reabastecimiento-d71a1.appspot.com",
    messagingSenderId: "474279749040",
    appId: "1:474279749040:web:1841a95439a51556a66cda"
};

try {
    firebase.initializeApp(firebaseConfig);
    console.log("Firebase inicializado correctamente");
} catch (error) {
    console.error("Error inicializando Firebase:", error);
}

const database = firebase.database();

// ===== VARIABLES GLOBALES =====
const PASSWORD_ADMIN = "E123456";
const BATCH_SIZE = 5000;
const ROW_HEIGHT = 38;
const BUFFER = 5;

let escaneoActual = [];
let modoEscaneo = 'CON_DP';
let filtroActivo = 'todos';
let filtrosActivosSet = new Set(); // Para filtros acumulativos
let filtroPasilloInventario = '';
let filtroZonaInventario = '';
let filtroDepositoInventario = '';
let filtroZonaAvance = '';
let timeoutEscaneo = null;
let nodosSeleccionados = new Set();
let panelActual = 'panelControl';
let menuActivo = false;
let depositoPadreActual = '';

// Contexto de audio
let audioContext = null;

const CACHE = {
    inventario: [],
    depositos: [],
    upc: [],
    escaneos: [],
    habilitados: [],
    depositoStatus: new Map(),

    indices: {
        inventarioPorId: new Map(),
        inventarioPorUPC: new Map(),
        escaneosPorKey: new Map(),
        escaneosPorDeposito: new Map(),
        depositosPorPadre: new Map(),
        depositosPorNumero: new Map(),
        upcPorCodigo: new Map(),
        habilitadosPorPadre: new Map(),
        zonas: new Set(),
        pasillos: new Set(),
        pasillosMap: new Map()
    },

    processed: {
        inventario: [],
        productividad: [],
        avance: [],
        depositosUnicos: [],
        liberar: [],
        escaneos: []
    }
};

let virtualScrolls = {};

// ===== FUNCIONES DE UTILIDAD =====
function showLoading(text = "Cargando datos...") {
    const overlay = document.getElementById('loadingOverlay');
    const textEl = document.getElementById('loadingText');
    if (overlay && textEl) {
        textEl.textContent = text;
        overlay.classList.add('active');
    }
}

function hideLoading() {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) overlay.classList.remove('active');
}

function showNotification(message, type = "success") {
    const existing = document.querySelector('.notification');
    if (existing) existing.remove();

    const notification = document.createElement('div');
    notification.className = `notification ${type}`;
    notification.textContent = message;
    document.body.appendChild(notification);

    setTimeout(() => notification.remove(), 3000);
}

// ===== FUNCIÓN PARA REPRODUCIR BEEP =====
function playBeep() {
    try {
        if (!audioContext) {
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (audioContext.state === 'suspended') {
            audioContext.resume().then(() => beep());
        } else {
            beep();
        }
    } catch (e) {
        console.log("Error reproduciendo sonido:", e);
    }

    function beep() {
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        oscillator.frequency.value = 800;
        gainNode.gain.value = 0.5;
        oscillator.start();
        oscillator.stop(audioContext.currentTime + 0.1);
    }
}

function obtenerUsuarioSistema() {
    return localStorage.getItem('usuarioSokso') || 'OPERADOR';
}

// ===== FUNCIONES DE CONTRASEÑA Y MENÚ =====
function cerrarPasswordModal() {
    document.getElementById('passwordModal').style.display = 'none';
}

function solicitarPasswordMenu() {
    const modal = document.getElementById('passwordModal');
    const input = document.getElementById('passwordInput');
    modal.style.display = 'flex';
    input.value = '';
    input.focus();

    input.onkeypress = function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            verificarPasswordMenu();
        }
    };
}

function verificarPasswordMenu() {
    const password = document.getElementById('passwordInput').value;
    if (password === PASSWORD_ADMIN) {
        cerrarPasswordModal();
        const url = window.location.href.split('?')[0] + '?modo=menu&panel=' + panelActual;
        window.open(url, '_blank');
        showNotification('✅ Abriendo menú en nueva ventana', 'success');
    } else {
        showNotification('❌ Contraseña incorrecta', 'error');
        document.getElementById('passwordInput').value = '';
        document.getElementById('passwordInput').focus();
    }
}

function abrirMenu() {
    menuActivo = true;
    document.getElementById('mainMenu').classList.add('active');
    document.getElementById('scanView').classList.add('hidden');
    document.getElementById('menuView').classList.add('active');

    sessionStorage.setItem('menuActivo', 'true');
    sessionStorage.setItem('panelActual', panelActual);

    cargarPanelEnContenido(panelActual);
}

function cerrarMenu() {
    menuActivo = false;
    document.getElementById('mainMenu').classList.remove('active');
    document.getElementById('scanView').classList.remove('hidden');
    document.getElementById('menuView').classList.remove('active');

    sessionStorage.setItem('menuActivo', 'false');
}

// ===== CARGA DE DATOS DE FIREBASE =====
async function obtenerDatos(nodo) {
    try {
        const snap = await database.ref(nodo).once('value');
        const data = snap.val();
        if (!data) return [];

        const all = [];
        if (typeof data === 'object' && !Array.isArray(data)) {
            Object.values(data).forEach(batch => {
                if (Array.isArray(batch)) {
                    batch.forEach(item => {
                        if (item && typeof item === 'object') all.push(item);
                    });
                } else if (batch && typeof batch === 'object') {
                    all.push(batch);
                }
            });
        } else if (Array.isArray(data)) {
            all.push(...data);
        }

        console.log(`✅ ${nodo}: ${all.length} registros`);
        return all;
    } catch (error) {
        console.error(`Error en ${nodo}:`, error);
        return [];
    }
}

async function subirEnLotes(data, nodo, tam = BATCH_SIZE) {
    if (!data || data.length === 0) return;

    const total = Math.ceil(data.length / tam);
    let subidos = 0;

    const progressBar = document.getElementById('progressBar');
    const progressText = document.getElementById('progressText');

    if (nodo === 'habilitados' || nodo === 'estado_deposito') {
        await database.ref(nodo).set({});
    }

    for (let i = 0; i < total; i++) {
        const inicio = i * tam;
        const fin = Math.min(inicio + tam, data.length);
        const lote = data.slice(inicio, fin);

        await database.ref(`${nodo}/batch_${Date.now()}_${i}`).set(lote);

        subidos += lote.length;
        const pc = Math.round((subidos / data.length) * 100);
        if (progressBar) progressBar.style.width = pc + '%';
        if (progressText) progressText.textContent = pc + '%';
        await new Promise(r => setTimeout(r, 10));
    }
}

async function cargarEstadosDepositos() {
    try {
        const snap = await database.ref('estado_deposito').once('value');
        const data = snap.val();
        CACHE.depositoStatus.clear();
        if (data) {
            Object.values(data).forEach(batch => {
                if (Array.isArray(batch)) {
                    batch.forEach(item => {
                        if (item && item.deposito) {
                            CACHE.depositoStatus.set(item.deposito, item.estado);
                        }
                    });
                } else if (batch && batch.deposito) {
                    CACHE.depositoStatus.set(batch.deposito, batch.estado);
                }
            });
        }
        console.log(`✅ depositoStatus: ${CACHE.depositoStatus.size} estados`);
    } catch (error) {
        console.error("Error cargando depositoStatus:", error);
    }
}

// ===== CONSTRUCCIÓN DE ÍNDICES =====
function construirIndices() {
    console.log("Construyendo índices...");

    CACHE.indices.inventarioPorId.clear();
    CACHE.indices.inventarioPorUPC.clear();
    CACHE.indices.escaneosPorKey.clear();
    CACHE.indices.escaneosPorDeposito.clear();
    CACHE.indices.depositosPorPadre.clear();
    CACHE.indices.depositosPorNumero.clear();
    CACHE.indices.upcPorCodigo.clear();
    CACHE.indices.habilitadosPorPadre.clear();
    CACHE.indices.zonas.clear();
    CACHE.indices.pasillos.clear();
    CACHE.indices.pasillosMap.clear();

    CACHE.inventario.forEach((item, i) => {
        if (!item) return;
        // KEY INVENTARIO: Padre + Hijo + UPC  (la fuente de verdad del inventario)
        const key = `${item.Padre || ''}_${item["Número de depósito"] || ''}_${item["Código UPC"] || ''}`;
        CACHE.indices.inventarioPorId.set(key, i);

        const upc = item["Código UPC"];
        if (upc) {
            if (!CACHE.indices.inventarioPorUPC.has(upc)) {
                CACHE.indices.inventarioPorUPC.set(upc, []);
            }
            CACHE.indices.inventarioPorUPC.get(upc).push(item);
        }

        if (item.Zona && item.Zona.trim() !== '') {
            CACHE.indices.zonas.add(item.Zona.trim());
        }

        if (item.Padre && typeof item.Padre === 'string' && item.Padre.length >= 3) {
            const pasilloKey = item.Padre.substring(0, 3);
            CACHE.indices.pasillos.add(pasilloKey);

            if (!CACHE.indices.pasillosMap.has(pasilloKey)) {
                CACHE.indices.pasillosMap.set(pasilloKey, { total: 0, esc: 0 });
            }
            const disponible = parseInt(item.Disponible) || 0;
            CACHE.indices.pasillosMap.get(pasilloKey).total += disponible;
        }
    });

    console.log("Pasillos encontrados (3 primeros caracteres):", Array.from(CACHE.indices.pasillos));
    console.log("Zonas encontradas:", Array.from(CACHE.indices.zonas));

    CACHE.escaneos.forEach(item => {
        if (!item) return;

        // KEY ESCANEO: Padre + Hijo + UPC  — usa el Padre REAL del momento del escaneo
        const key = `${item.Padre || ''}_${item["Número de depósito"] || ''}_${item["Código UPC"] || ''}`;
        const deposito = item["Número de depósito"] || '';
        const cantidad = parseInt(item.Cantidad) || 0;

        // Sumar al avance por pasillo usando el Padre del escaneo
        const padreScan = item.Padre || '';
        if (padreScan && padreScan.length >= 3) {
            const pasilloKey = padreScan.substring(0, 3);
            if (!CACHE.indices.pasillosMap.has(pasilloKey)) {
                CACHE.indices.pasillosMap.set(pasilloKey, { total: 0, esc: 0 });
            }
            CACHE.indices.pasillosMap.get(pasilloKey).esc += cantidad;
        }

        if (!CACHE.indices.escaneosPorKey.has(key)) {
            CACHE.indices.escaneosPorKey.set(key, { conteo: 0, reconteo: 0, padreScan });
        }
        const data = CACHE.indices.escaneosPorKey.get(key);

        if ((item.Tipo === "conteo" || !item.Tipo) && item.Cantidad) {
            data.conteo = parseInt(item.Cantidad) || 0;
        }
        if (item.reconteo) data.reconteo = parseInt(item.reconteo) || 0;
        if (deposito) CACHE.indices.escaneosPorDeposito.set(deposito, true);
    });

    CACHE.depositos.forEach(item => {
        if (!item || !item.Padre) return;
        CACHE.indices.depositosPorPadre.set(item.Padre, item);
        if (item["Número de depósito"]) {
            CACHE.indices.depositosPorNumero.set(item["Número de depósito"], item);
        }
        if (item.Zona) CACHE.indices.zonas.add(item.Zona);
        if (item.Pasillo) CACHE.indices.pasillos.add(item.Pasillo);
    });

    CACHE.upc.forEach(item => {
        if (!item || !item["Código UPC"]) return;
        CACHE.indices.upcPorCodigo.set(item["Código UPC"], item);
    });

    CACHE.habilitados.forEach(item => {
        if (!item || !item.Padre) return;
        CACHE.indices.habilitadosPorPadre.set(item.Padre, true);
    });
}

// ===== PROCESAMIENTO DE DATOS =====
function procesarDatos() {
    console.log("Procesando datos...");

    // ── INVENTARIO VS ESCANEO con KEY: Padre+Hijo+UPC ──
    CACHE.processed.inventario = CACHE.inventario.map(item => {
        if (!item) return null;

        const key = `${item.Padre || ''}_${item["Número de depósito"] || ''}_${item["Código UPC"] || ''}`;
        const escaneos = CACHE.indices.escaneosPorKey.get(key) || { conteo: 0, reconteo: 0 };
        const conteo = escaneos.conteo;
        const reconteo = escaneos.reconteo;
        const disponible = parseInt(item.Disponible) || 0;

        const valorComparar = reconteo > 0 ? reconteo : conteo;
        const diferencia = valorComparar - disponible;

        let status = 0, statusText = 'sin diferencia';
        if (diferencia > 0) { status = 1; statusText = 'sobrante'; }
        else if (diferencia < 0) { status = 2; statusText = 'faltante'; }

        const inventariado = (conteo > 0 || reconteo > 0) ? 1 : 0;

        const pasilloKey = item.Padre && typeof item.Padre === 'string' && item.Padre.length >= 3
            ? item.Padre.substring(0, 3)
            : '';

        return [
            pasilloKey,           // 0
            item["ID ARTICULO"] || '',  // 1
            item.Descripción || '',     // 2
            item.Padre || '',           // 3  ← Padre del INVENTARIO
            item["Número de depósito"] || '', // 4
            disponible,           // 5
            item["Código UPC"] || '',   // 6
            item.Zona || '',            // 7
            item["Familia de proceso de artículo"] || '', // 8
            conteo,               // 9
            reconteo,             // 10
            Math.abs(diferencia), // 11
            status,               // 12
            statusText,           // 13
            inventariado          // 14
        ];
    }).filter(item => item !== null);

    console.log("Inventario procesado:", CACHE.processed.inventario.length);

    // ── ESCANEOS reales: los datos tal cual fueron capturados ──
    // Índice: [UPC, Desc, Cant, DepHijo, DepPadre, Usuario, FechaHora, Zona, Familia, Tipo, Reconteo]
    CACHE.processed.escaneos = CACHE.escaneos
        .filter(item => item && item["Código UPC"])
        .map(item => {
            // Buscar datos de inventario con el KEY real del escaneo
            const keyEsc = `${item.Padre || ''}_${item["Número de depósito"] || ''}_${item["Código UPC"] || ''}`;
            const invIdx = CACHE.indices.inventarioPorId.get(keyEsc);
            const invItem = invIdx !== undefined ? CACHE.inventario[invIdx] : null;

            // También buscar por solo Hijo+UPC para encontrar el item del inventario
            const disponible = invItem ? (parseInt(invItem.Disponible) || 0) : 0;
            const conteo = parseInt(item.Cantidad) || 0;
            const reconteo = parseInt(item.reconteo) || 0;
            const valorComparar = reconteo > 0 ? reconteo : conteo;
            const diferencia = valorComparar - disponible;

            let statusText = 'sin diferencia';
            if (diferencia > 0) statusText = 'sobrante';
            else if (diferencia < 0) statusText = 'faltante';

            return [
                item["Código UPC"] || '',           // 0
                item.Descripción || '',             // 1
                conteo,                             // 2
                item["Número de depósito"] || '',   // 3  Dep. Hijo
                item.Padre || '',                   // 4  Dep. Padre (REAL del escaneo)
                item.USUARIO || '',                 // 5
                item["FECHA Y HORA"] || '',         // 6
                item.ZONA || item.Zona || '',        // 7
                item["Familia de proceso de artículo"] || '', // 8
                disponible,                         // 9  Disponible en inventario
                reconteo,                           // 10
                Math.abs(diferencia),               // 11 Diferencia
                statusText                          // 12
            ];
        });

    console.log("Escaneos procesados:", CACHE.processed.escaneos.length);

    const prodMap = new Map();
    const depositosHijosSet = new Set();
    const usuariosSet = new Set();
    let totalUnidades = 0;

    CACHE.escaneos.forEach(item => {
        if (!item) return;

        const usuario = item.USUARIO || 'Anónimo';
        usuariosSet.add(usuario);
        const fecha = item["FECHA Y HORA"] ? item["FECHA Y HORA"].split(' ')[0] : '';
        const zona = item.ZONA || 'Sin Zona';
        const key = `${usuario}|${fecha}|${zona}`;
        const cantidad = parseInt(item.Cantidad) || 0;

        totalUnidades += cantidad;
        if (item["Número de depósito"]) depositosHijosSet.add(item["Número de depósito"]);

        if (!prodMap.has(key)) {
            prodMap.set(key, { usuario, fecha, zona, unidades: 0, cajas: new Set(), horas: [] });
        }
        const d = prodMap.get(key);
        d.unidades += cantidad;
        if (item["Número de depósito"]) d.cajas.add(item["Número de depósito"]);
        if (item["FECHA Y HORA"] && item["FECHA Y HORA"].includes(' ')) {
            d.horas.push(item["FECHA Y HORA"].split(' ')[1]);
        }
    });

    CACHE.processed.productividad = Array.from(prodMap.values()).map(d => {
        const horas = d.horas.sort();
        return [
            d.usuario,
            d.unidades,
            d.cajas.size,
            d.zona,
            d.fecha,
            horas[0] || 'N/A',
            horas[horas.length-1] || 'N/A'
        ];
    });

    let totalUnidadesInventario = 0;
    CACHE.inventario.forEach(item => {
        if (item && item.Disponible) {
            totalUnidadesInventario += parseInt(item.Disponible) || 0;
        }
    });

    let totalUnidadesEscaneadas = 0;
    CACHE.escaneos.forEach(item => {
        if (item && item.Cantidad) {
            totalUnidadesEscaneadas += parseInt(item.Cantidad) || 0;
        }
    });

    const pasillosArray = Array.from(CACHE.indices.pasillosMap.entries());
    pasillosArray.sort((a, b) => {
        const getOrden = (pas) => {
            const match = pas.match(/^([A-Z])(\d+)/);
            if (match) {
                const letra = match[1];
                const numero = parseInt(match[2]);
                const ordenLetra = letra === 'A' ? 1 : letra === 'E' ? 2 : letra === 'P' ? 3 : 4;
                return ordenLetra * 1000 + numero;
            }
            return 9999;
        };
        return getOrden(a[0]) - getOrden(b[0]);
    });

    CACHE.processed.avance = pasillosArray.map(([pas, d]) => {
        const pct = d.total > 0 ? ((d.esc / d.total) * 100).toFixed(4) : 0;
        let statusText = 'PENDIENTE', statusClass = 'danger';
        if (pct == 100) { statusText = 'COMPLETADO'; statusClass = 'success'; }
        else if (pct >= 70) { statusText = 'EN PROGRESO'; statusClass = 'warning'; }
        return [pas, d.total, d.esc, d.total - d.esc, pct, statusText, statusClass];
    });

    const depositosUnicosMap = new Map();
    CACHE.depositos.forEach(item => {
        if (item && item.Padre && !depositosUnicosMap.has(item.Padre)) {
            depositosUnicosMap.set(item.Padre, item);
        }
    });

    CACHE.processed.depositosUnicos = Array.from(depositosUnicosMap.values()).map(item => {
        if (!item) return null;
        const habilitado = CACHE.indices.habilitadosPorPadre.has(item.Padre) ? 1 : 0;
        return [
            item.Pasillo || '',
            item.Padre || '',
            item["Id Deposito Padre"] || '',
            item.Zona || 'Sin Zona',
            habilitado
        ];
    }).filter(item => item !== null);

    // Procesar datos para la pestaña LIBERAR - SOLO DEPÓSITOS QUE ESTÁN EN ESCANEO
    const liberarMap = new Map();
    
    // Primero, identificar todos los depósitos que tienen escaneos
    const depositosConEscaneo = new Set();
    CACHE.escaneos.forEach(item => {
        if (item && item["Número de depósito"]) {
            depositosConEscaneo.add(item["Número de depósito"]);
        }
        if (item && item.Padre) {
            depositosConEscaneo.add(item.Padre);
        }
    });

    // Procesar depósitos hijos del inventario que están en escaneo
    CACHE.inventario.forEach(item => {
        if (!item || !item["Número de depósito"]) return;
        const deposito = item["Número de depósito"];
        
        // Solo incluir si el depósito está en escaneo
        if (depositosConEscaneo.has(deposito)) {
            const padre = item.Padre || '';
            const pasillo = obtenerPasilloDeDeposito(deposito);
            const zona = item.Zona || 'Sin Zona';
            const estado = CACHE.depositoStatus.get(deposito) || 'cerrado';

            if (!liberarMap.has(deposito)) {
                liberarMap.set(deposito, {
                    pasillo,
                    padre,
                    deposito,
                    zona,
                    tipo: 'hijo',
                    totalArticulos: 1,
                    totalCantidad: parseInt(item.Disponible) || 0,
                    estado: estado
                });
            } else {
                const d = liberarMap.get(deposito);
                d.totalArticulos++;
                d.totalCantidad += parseInt(item.Disponible) || 0;
            }
        }
    });

    // Añadir depósitos padres que están en escaneo
    CACHE.depositos.forEach(item => {
        if (!item || !item.Padre) return;
        const padre = item.Padre;
        if (depositosConEscaneo.has(padre) && !liberarMap.has(padre)) {
            liberarMap.set(padre, {
                pasillo: item.Pasillo || '',
                padre: padre,
                deposito: padre,
                zona: item.Zona || 'Sin Zona',
                tipo: 'padre',
                totalArticulos: 0,
                totalCantidad: 0,
                estado: CACHE.depositoStatus.get(padre) || 'cerrado'
            });
        }
    });

    CACHE.processed.liberar = Array.from(liberarMap.values());

    document.dispatchEvent(new CustomEvent('datosCargados'));
}

function obtenerPasilloDeDeposito(d) {
    if (!d) return 'N/A';
    const m = d.match(/^([A-Z]\d{2})-/);
    return m ? m[1] : 'N/A';
}

// ===== CLASE VIRTUAL SCROLL =====
class VirtualScroll {
    constructor(containerId, phantomId, contentId, bodyId, getData, renderRow) {
        console.log(`Creando VirtualScroll para ${containerId}`);

        this.containerId = containerId;
        this.container = document.getElementById(containerId);
        if (!this.container) {
            console.error(`Container ${containerId} no encontrado`);
            return;
        }

        this.virtualContainer = this.container.querySelector('.virtual-scroll-container');
        this.phantom = document.getElementById(phantomId);
        this.content = document.getElementById(contentId);
        this.body = document.getElementById(bodyId);
        this.getData = getData;
        this.renderRow = renderRow;
        this._rafId = null;

        if (!this.virtualContainer || !this.phantom || !this.content || !this.body) {
            console.error(`[VirtualScroll] Elementos no encontrados para ${containerId}`);
            return;
        }

        // Sync horizontal scroll header <-> body
        this.virtualContainer.addEventListener('scroll', () => {
            if (this._rafId) return;
            this._rafId = requestAnimationFrame(() => {
                this._rafId = null;
                const fixedHeader = this.container.querySelector('.table-fixed-header');
                if (fixedHeader) fixedHeader.scrollLeft = this.virtualContainer.scrollLeft;
                this.onScroll();
            });
        });

        window.addEventListener('resize', () => this.refresh());

        // ResizeObserver para detectar cuando el contenedor obtiene altura real
        if (typeof ResizeObserver !== 'undefined') {
            this._resizeObserver = new ResizeObserver(() => { this.refresh(); });
            this._resizeObserver.observe(this.virtualContainer);
        }

        // Multiples intentos para asegurar renderizado cuando el panel es visible
        setTimeout(() => { this.onScroll(); console.log(`VirtualScroll ${containerId} inicializado`); }, 100);
        setTimeout(() => { this.onScroll(); }, 400);
        setTimeout(() => { this.onScroll(); }, 800);
    }

    onScroll() {
        if (!this.virtualContainer || !this.phantom || !this.content || !this.body) return;

        const scrollTop = this.virtualContainer.scrollTop;
        // Obtener altura real con multiples fallbacks
        let containerHeight = this.virtualContainer.clientHeight;
        if (containerHeight <= 0) containerHeight = this.virtualContainer.offsetHeight;
        if (containerHeight <= 0 && this.container) containerHeight = this.container.clientHeight - 60;
        if (containerHeight <= 0) containerHeight = window.innerHeight * 0.55; // ~55% de la pantalla

        const data = this.getData();
        const totalRows = data.length;

        if (totalRows === 0) {
            this.phantom.style.height = '0px';
            this.body.innerHTML = '<tr><td colspan="20" style="text-align:center;padding:20px;color:#888;">No hay datos disponibles</td></tr>';
            return;
        }

        this.phantom.style.height = (totalRows * ROW_HEIGHT) + 'px';

        const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - BUFFER);
        // Garantizar minimo de filas visibles aunque clientHeight sea 0
        const visibleRows = Math.max(40, Math.ceil(containerHeight / ROW_HEIGHT));
        const end = Math.min(totalRows, start + visibleRows + BUFFER * 2);

        this.content.style.transform = `translateY(${start * ROW_HEIGHT}px)`;

        const fragment = document.createDocumentFragment();
        for (let i = start; i < end; i++) {
            const row = this.renderRow(data[i], i);
            if (row) fragment.appendChild(row);
        }

        this.body.innerHTML = '';
        this.body.appendChild(fragment);
    }

    refresh() {
        requestAnimationFrame(() => this.onScroll());
    }

    destroy() {
        if (this._resizeObserver) this._resizeObserver.disconnect();
    }
}

// ===== CARGA DE PANELES EN CONTENIDO =====
function cargarPanelEnContenido(panel) {
    panelActual = panel;

    document.querySelectorAll('.menu-item').forEach(item => {
        item.classList.remove('active');
        if (item.dataset.menu === panel) item.classList.add('active');
    });

    const contentArea = document.getElementById('menuContentArea');

    switch(panel) {
        case 'panelControl':
            contentArea.innerHTML = generarPanelControl();
            setTimeout(() => inicializarPanelControl(), 50);
            break;
        case 'operaciones':
            contentArea.innerHTML = generarPanelOperaciones();
            setTimeout(() => inicializarPanelOperaciones(), 50);
            break;
        case 'configuracion':
            contentArea.innerHTML = generarPanelConfiguracion();
            setTimeout(() => inicializarPanelConfiguracion(), 200);
            break;
        case 'reset':
            contentArea.innerHTML = generarPanelReset();
            setTimeout(() => inicializarPanelReset(), 200);
            break;
    }

    sessionStorage.setItem('panelActual', panel);
}

window.cargarPanel = cargarPanelEnContenido;

// ===== GENERADORES DE HTML =====
function generarPanelControl() {
    return `
        <div class="panel-container">
            <div class="panel-header">
                <i class="fas fa-chart-line"></i> PANEL DE CONTROL
            </div>

            <div class="internal-tabs">
                <button class="internal-tab active" data-panel-tab="inventarioVs">Inventario vs Escaneo</button>
                <button class="internal-tab" data-panel-tab="productividad">Productividad</button>
                <button class="internal-tab" data-panel-tab="avance">Avance</button>
            </div>

            <div class="internal-content">
                <div id="inventarioVsTab" class="panel-content" style="display:flex; flex-direction:column; height:100%;">
                    <div class="filters-row">
                        <div class="filters-left">
                            <span class="filter-chip active" data-filter="todos">Todos</span>
                            <span class="filter-chip" data-filter="inventariado">Inventariado</span>
                            <span class="filter-chip" data-filter="pendiente">Pendiente</span>
                            <span class="filter-chip" data-filter="con-diferencia">Con Diferencia</span>
                            <span class="filter-chip" data-filter="sobrante">Sobrante</span>
                            <span class="filter-chip" data-filter="faltante">Faltante</span>

                            <select class="filter-select" id="filtroPasilloInventario" style="width:100px;">
                                <option value="">Pasillo</option>
                            </select>

                            <select class="filter-select" id="filtroZonaInventario" style="width:130px;">
                                <option value="">Zona</option>
                            </select>

                            <input type="text" class="filter-input" id="filtroDepositoInventario" placeholder="Depósito" style="width:100px;">
                        </div>
                        <div class="filters-right">
                            <button class="icon-btn excel-btn" data-tooltip="Descargar Excel" onclick="App.exportarExcel()">
                                <i class="fas fa-file-excel"></i>
                            </button>
                        </div>
                    </div>

                    <div class="table-container" id="inventarioContainer">
                        <div class="table-fixed-header" id="inventarioFixedHeader">
                            <table style="width:100%;border-collapse:collapse;min-width:1300px;">
                                <thead>
                                    <tr>
                                        <th class="checkbox-cell" style="width:35px;"><input type="checkbox" id="reporteSelectAll" onclick="App.toggleReporteSelectAll(this)"></th>
                                        <th>Pasillo (3 dig.)</th>
                                        <th>ID ARTICULO</th>
                                        <th>Descripción</th>
                                        <th>Padre</th>
                                        <th>N° Depósito</th>
                                        <th>Disponible</th>
                                        <th>Código UPC</th>
                                        <th>Zona</th>
                                        <th>Familia</th>
                                        <th>Conteo</th>
                                        <th>Reconteo</th>
                                        <th>Diferencia</th>
                                        <th>Status</th>
                                        <th>Inventariado</th>
                                    </tr>
                                </thead>
                            </table>
                        </div>
                        <div class="virtual-scroll-container">
                            <div class="virtual-scroll-phantom" id="inventarioPhantom" style="height: 0px;"></div>
                            <div class="virtual-scroll-content" id="inventarioContent" style="transform: translateY(0px);">
                                <table class="corporate-table">
                                    <tbody id="inventarioTableBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>

                <div id="productividadTab" class="panel-content" style="display:none; flex-direction:column; height:100%;">
                    <h3 class="mb-15" style="color:var(--corporate-indigo);">📈 PRODUCTIVIDAD</h3>

                    <div class="productivity-filters">
                        <div class="filter-group">
                            <label>FECHA</label>
                            <input type="date" class="filter-input" id="fechaProd">
                        </div>
                        <div class="filter-group">
                            <label>ZONA</label>
                            <select class="filter-select" id="filtroZonaProductividad"></select>
                        </div>
                        <div class="filter-group">
                            <label>USUARIO</label>
                            <input type="text" class="filter-input" id="filtroUsuario" placeholder="Filtrar...">
                        </div>
                    </div>

                    <div class="dashboard-stats">
                        <div class="stat-card">
                            <div class="stat-icon">👤</div>
                            <div class="stat-value" id="unidadesEscaneadasFiltro">0</div>
                            <div class="stat-label">Unidades</div>
                        </div>
                        <div class="stat-card">
                            <div class="stat-icon">📦</div>
                            <div class="stat-value" id="cajasProcesadasFiltro">0</div>
                            <div class="stat-label">Cajas</div>
                        </div>
                        <div class="stat-card">
                            <div class="stat-icon">👥</div>
                            <div class="stat-value" id="usuariosActivos">0</div>
                            <div class="stat-label">Activos</div>
                        </div>
                    </div>

                    <div class="table-container" id="productividadContainer">
                        <div class="table-fixed-header">
                            <table style="width:100%;border-collapse:collapse;min-width:600px;">
                                <thead><tr>
                                    <th>Usuario</th><th>Unidades</th><th>Cajas</th>
                                    <th>Zona</th><th>Fecha</th><th>Inicio</th><th>Fin</th>
                                </tr></thead>
                            </table>
                        </div>
                        <div class="virtual-scroll-container">
                            <div class="virtual-scroll-phantom" id="productividadPhantom" style="height: 0px;"></div>
                            <div class="virtual-scroll-content" id="productividadContent" style="transform: translateY(0px);">
                                <table class="corporate-table">
                                    <tbody id="productividadTableBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>

                <div id="avanceTab" class="panel-content" style="display:none; flex-direction:column; height:100%;">
                    <div class="filters-row">
                        <div class="filters-left">
                            <select class="filter-select" id="filtroZonaAvance" style="width:150px;">
                                <option value="">Todas las Zonas</option>
                            </select>
                        </div>
                        <div class="filters-right">
                            <h3 style="color:var(--corporate-indigo); margin:0;">📊 AVANCE DE INVENTARIO</h3>
                        </div>
                    </div>

                    <div class="dashboard-stats">
                        <div class="stat-card">
                            <div class="stat-icon">📦</div>
                            <div class="stat-value" id="unidadesInventariar">0</div>
                            <div class="stat-label">Total</div>
                        </div>
                        <div class="stat-card">
                            <div class="stat-icon">✅</div>
                            <div class="stat-value" id="unidadesInventariadas">0</div>
                            <div class="stat-label">Inventariado</div>
                        </div>
                        <div class="stat-card">
                            <div class="stat-icon">⏳</div>
                            <div class="stat-value" id="unidadesPendientes">0</div>
                            <div class="stat-label">Pendiente</div>
                        </div>
                        <div class="stat-card">
                            <div class="stat-icon">📊</div>
                            <div class="stat-value" id="porcentajeAvance">0%</div>
                            <div class="stat-label">Avance</div>
                        </div>
                    </div>

                    <div class="table-container" id="avanceContainer">
                        <div class="table-fixed-header">
                            <table style="width:100%;border-collapse:collapse;min-width:500px;">
                                <thead><tr>
                                    <th>Pasillo</th><th>Total</th><th>Completado</th>
                                    <th>Pendiente</th><th>Progreso</th><th>Status</th>
                                </tr></thead>
                            </table>
                        </div>
                        <div class="virtual-scroll-container">
                            <div class="virtual-scroll-phantom" id="avancePhantom" style="height: 0px;"></div>
                            <div class="virtual-scroll-content" id="avanceContent" style="transform: translateY(0px);">
                                <table class="corporate-table">
                                    <tbody id="avanceTableBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
}

function generarPanelOperaciones() {
    return `
        <div class="panel-container">
            <div class="panel-header">
                <i class="fas fa-cogs"></i> OPERACIONES
            </div>

            <div class="internal-tabs">
                <button class="internal-tab active" data-operation-tab="escaneoTab">📱 Escaneo</button>
                <button class="internal-tab" data-operation-tab="liberar">Liberar</button>
                <button class="internal-tab" data-operation-tab="habilitar">Habilitar Depósitos</button>
                <button class="internal-tab" data-operation-tab="pendientes">Pendientes</button>
            </div>

            <div class="internal-content">
                <div id="habilitarTab" class="operation-content" style="display:none; flex-direction:column; height:100%;">
                    <div class="productivity-filters">
                        <div class="filter-group">
                            <label>ZONA</label>
                            <select class="filter-select" id="filtroZonaOperaciones"></select>
                        </div>
                        <div class="filter-group">
                            <label>PASILLO</label>
                            <select class="filter-select" id="filtroPasillo"></select>
                        </div>
                        <div class="filter-group">
                            <label>ESTADO</label>
                            <select class="filter-select" id="filtroFamilia">
                                <option value="">Todos</option>
                                <option value="habilitados">HABILITADOS</option>
                                <option value="pendientes">PENDIENTES</option>
                            </select>
                        </div>
                        <div class="filter-group">
                            <label>DEPÓSITO</label>
                            <input type="text" class="filter-input" id="filtroDepositoPadre" placeholder="Ej: A01-005-A">
                        </div>
                    </div>

                    <div class="mb-15">
                        <label style="display:inline-flex; align-items:center; gap:8px;">
                            <input type="checkbox" id="selectAll"> SELECCIONAR TODOS
                        </label>
                    </div>

                    <div class="table-container" id="depositosContainer">
                        <div class="table-fixed-header">
                            <table style="width:100%;border-collapse:collapse;min-width:600px;">
                                <thead><tr>
                                    <th class="checkbox-cell" style="width:35px;"><input type="checkbox" id="headerCheckbox"></th>
                                    <th>Pasillo</th><th>Padre</th><th>Id Deposito Padre</th><th>Zona</th><th>Status</th>
                                </tr></thead>
                            </table>
                        </div>
                        <div class="virtual-scroll-container">
                            <div class="virtual-scroll-phantom" id="depositosPhantom" style="height: 0px;"></div>
                            <div class="virtual-scroll-content" id="depositosContent" style="transform: translateY(0px);">
                                <table class="corporate-table">
                                    <tbody id="depositosTableBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>

                    <div class="text-right mt-20">
                        <button class="corporate-btn btn-success" onclick="App.guardarHabilitados()">💾 GUARDAR HABILITADOS</button>
                    </div>
                </div>

                <div id="pendientesTab" class="operation-content" style="display:none; flex-direction:column; height:100%;">
                    <h3 class="mb-15">📋 DEPÓSITOS PENDIENTES</h3>
                    <div class="table-container" id="pendientesContainer">
                        <div class="table-fixed-header">
                            <table style="width:100%;border-collapse:collapse;min-width:500px;">
                                <thead><tr>
                                    <th>Pasillo</th><th>Padre</th><th>Id Deposito Padre</th><th>Zona</th><th>Estado</th>
                                </tr></thead>
                            </table>
                        </div>
                        <div class="virtual-scroll-container">
                            <div class="virtual-scroll-phantom" id="pendientesPhantom" style="height: 0px;"></div>
                            <div class="virtual-scroll-content" id="pendientesContent" style="transform: translateY(0px);">
                                <table class="corporate-table">
                                    <tbody id="pendientesTableBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>

                <div id="liberarTab" class="operation-content" style="display:none; flex-direction:column; height:100%;">
                    <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px; flex-shrink:0;">
                        <h3 style="margin:0;">🔄 LIBERAR DEPÓSITOS</h3>
                        <div style="display:flex;gap:6px;align-items:center;">
                            <select class="filter-select" id="filtroPasilloLiberar" style="width:80px;" title="Filtrar Pasillo">
                                <option value="">Pasillo</option>
                            </select>
                            <select class="filter-select" id="filtroZonaLiberar" style="width:100px;" title="Filtrar Zona">
                                <option value="">Zona</option>
                            </select>
                            <select class="filter-select" id="filtroEstadoPadreLiberar" style="width:105px;" title="Estado Dep. Padre">
                                <option value="">Est. Padre</option>
                                <option value="abierto">DP Abierto</option>
                                <option value="cerrado">DP Cerrado</option>
                            </select>
                            <select class="filter-select" id="filtroEstadoHijoLiberar" style="width:105px;" title="Estado Dep. Hijo">
                                <option value="">Est. Hijo</option>
                                <option value="abierto">DH Abierto</option>
                                <option value="cerrado">DH Cerrado</option>
                            </select>
                            <button class="corporate-btn btn-warning" style="padding:5px 10px;font-size:12px;" onclick="window.limpiarFiltrosLiberar()">🗑️ LIMPIAR</button>
                            <button class="icon-btn excel-btn" data-tooltip="Exportar Excel (Padres + Hijos)" onclick="exportarEstadoCompletoExcel()"><i class="fas fa-file-excel"></i></button>
                        </div>
                    </div>

                    <div class="table-container" id="liberarContainer">
                        <div class="table-fixed-header">
                            <table style="width:100%;border-collapse:collapse;min-width:1050px;">
                                <thead><tr>
                                    <th class="checkbox-cell" style="width:35px;"><input type="checkbox" id="selectAllLiberar"></th>
                                    <th style="width:60px;">Pasillo</th>
                                    <th style="min-width:160px; cursor:pointer; user-select:none; position:relative;" id="thPadre" onclick="toggleColFiltro('padreColDropdown')">
                                        Dep. Padre <i class="fas fa-filter" style="font-size:10px;color:#888;margin-left:3px;"></i>
                                        <div id="padreColDropdown" class="col-filter-panel" style="display:none;" onclick="event.stopPropagation()">
                                            <textarea id="filtroPadresList" placeholder="Pegar depósitos padre, uno por línea:&#10;A01-002-D&#10;A01-004-C" rows="6" style="width:220px;border:1px solid #ddd;resize:vertical;font-size:12px;padding:6px;border-radius:4px;" onkeydown="onColFiltroKeydown(event,'padreColDropdown')"></textarea>
                                            <div style="font-size:10px;color:#888;margin-top:3px;">↵ Enter para filtrar y cerrar</div>
                                        </div>
                                    </th>
                                    <th style="width:90px;">Est. DP</th>
                                    <th style="min-width:160px; cursor:pointer; user-select:none; position:relative;" id="thDeposito" onclick="toggleColFiltro('depositoColDropdown')">
                                        Dep. Hijo <i class="fas fa-filter" style="font-size:10px;color:#888;margin-left:3px;"></i>
                                        <div id="depositoColDropdown" class="col-filter-panel" style="display:none;" onclick="event.stopPropagation()">
                                            <textarea id="filtroHijosList" placeholder="Pegar depósitos hijo, uno por línea:&#10;A01-002-D0024&#10;A01-004-C0036" rows="6" style="width:220px;border:1px solid #ddd;resize:vertical;font-size:12px;padding:6px;border-radius:4px;" onkeydown="onColFiltroKeydown(event,'depositoColDropdown')"></textarea>
                                            <div style="font-size:10px;color:#888;margin-top:3px;">↵ Enter para filtrar y cerrar</div>
                                        </div>
                                    </th>
                                    <th style="width:90px;">Est. DH</th>
                                    <th>Zona</th>
                                    <th style="width:70px;">Art.</th>
                                    <th style="width:70px;">Cant.</th>
                                    <th style="width:90px;">
                                        <button class="corporate-btn btn-success" style="padding:3px 7px;font-size:11px;white-space:nowrap;" onclick="App.liberarDP()">🔓 LIB DP</button>
                                    </th>
                                    <th style="width:90px;">
                                        <button class="corporate-btn btn-indigo" style="padding:3px 7px;font-size:11px;white-space:nowrap;" onclick="App.liberarDH()">🔓 LIB DH</button>
                                    </th>
                                </tr></thead>
                            </table>
                        </div>
                        <div class="virtual-scroll-container">
                            <div class="virtual-scroll-phantom" id="liberarPhantom" style="height: 0px;"></div>
                            <div class="virtual-scroll-content" id="liberarContent" style="transform: translateY(0px);">
                                <table class="corporate-table">
                                    <tbody id="liberarTableBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>

                <div id="escaneoTabTab" class="operation-content" style="display:flex; flex-direction:column; height:100%;">
                    <div class="filters-row" style="margin-bottom:10px; flex-shrink:0;">
                        <div class="filters-left">
                            <input type="text" class="filter-input" id="filtroEscaneoUPC" placeholder="Filtrar UPC..." style="width:130px;">
                            <input type="text" class="filter-input" id="filtroEscaneoPadre" placeholder="Dep. Padre..." style="width:120px;">
                            <input type="text" class="filter-input" id="filtroEscaneoHijo" placeholder="Dep. Hijo..." style="width:130px;">
                            <select class="filter-select" id="filtroEscaneoStatus" style="width:140px;">
                                <option value="">Todos los status</option>
                                <option value="sin diferencia">Sin Diferencia</option>
                                <option value="sobrante">Sobrante</option>
                                <option value="faltante">Faltante</option>
                            </select>
                        </div>
                        <div class="filters-right">
                            <button class="icon-btn excel-btn" data-tooltip="Exportar Escaneo" onclick="exportarEscaneoExcel()">
                                <i class="fas fa-file-excel"></i>
                            </button>
                        </div>
                    </div>
                    <div class="table-container" id="escaneoContainer">
                        <div class="table-fixed-header">
                            <table style="width:100%;border-collapse:collapse;min-width:1300px;">
                                <thead><tr>
                                    <th>Código UPC</th>
                                    <th>Descripción</th>
                                    <th>Conteo</th>
                                    <th>Reconteo</th>
                                    <th>Disponible Inv.</th>
                                    <th>Diferencia</th>
                                    <th>Status</th>
                                    <th>Dep. Hijo</th>
                                    <th>Dep. Padre (Escaneo)</th>
                                    <th>Usuario</th>
                                    <th>Fecha y Hora</th>
                                    <th>Zona</th>
                                    <th>Familia</th>
                                    <th>Est. Depósitos</th>
                                </tr></thead>
                            </table>
                        </div>
                        <div class="virtual-scroll-container">
                            <div class="virtual-scroll-phantom" id="escaneoPhantom" style="height: 0px;"></div>
                            <div class="virtual-scroll-content" id="escaneoContent" style="transform: translateY(0px);">
                                <table class="corporate-table">
                                    <tbody id="escaneoTableBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
}

function generarPanelConfiguracion() {
    return `
        <div class="panel-container">
            <div class="panel-header">
                <i class="fas fa-database"></i> CONFIGURACIÓN - CARGA DE DATOS
            </div>

            <div class="internal-tabs">
                <button class="internal-tab active" data-config-tab="1">📦 Inventario</button>
                <button class="internal-tab" data-config-tab="2">🏢 Depósitos</button>
                <button class="internal-tab" data-config-tab="3">📄 Códigos UPC</button>
            </div>

            <div class="internal-content">
                <div id="uploadProgress" class="progress-container hidden">
                    <div class="progress-bar" id="progressBar"></div>
                    <div class="progress-text" id="progressText">0%</div>
                </div>

                <div id="configTab1" class="config-content">
                    <h3 class="mb-15">📦 CARGA DE INVENTARIO</h3>
                    <p class="mb-15" style="font-size:12px;">Archivo CSV con encabezados: ID ARTICULO, Descripción, Padre, Número de depósito, Disponible, Código UPC, Zona, Familia de proceso de artículo, Id Deposito Padre, Id Deposito Hijo, Pasillo</p>

                    <div style="background:var(--light-gray); border:2px dashed var(--medium-gray); border-radius:var(--radius); padding:20px; text-align:center; margin:15px 0;">
                        <input type="file" id="inventarioFile" accept=".csv" style="display:none;">
                        <label for="inventarioFile" style="padding:10px 20px; background:var(--corporate-indigo); color:white; border-radius:var(--radius); cursor:pointer; display:inline-block;">📁 SELECCIONAR CSV</label>
                        <div class="file-info">
                            <span id="inventarioFileName"></span>
                            <span id="inventarioLineCount" class="line-count">0 líneas</span>
                        </div>
                    </div>

                    <div class="upload-options" style="display:flex; gap:10px; justify-content:flex-end;">
                        <button class="corporate-btn btn-success" onclick="App.subirInventario('replace')">🔄 REEMPLAZAR TODO</button>
                        <button class="corporate-btn btn-indigo" onclick="App.subirInventario('add')">➕ AÑADIR NUEVOS</button>
                    </div>
                </div>

                <div id="configTab2" class="config-content hidden">
                    <h3 class="mb-15">🏢 CARGA DE DEPÓSITOS</h3>
                    <p class="mb-15" style="font-size:12px;">Archivo CSV con 4 columnas: Id Deposito Padre, Zona, Padre, Pasillo</p>

                    <div style="background:var(--light-gray); border:2px dashed var(--medium-gray); border-radius:var(--radius); padding:20px; text-align:center; margin:15px 0;">
                        <input type="file" id="depositosFile" accept=".csv" style="display:none;">
                        <label for="depositosFile" style="padding:10px 20px; background:var(--corporate-indigo); color:white; border-radius:var(--radius); cursor:pointer; display:inline-block;">📁 SELECCIONAR CSV</label>
                        <div class="file-info">
                            <span id="depositosFileName"></span>
                            <span id="depositosLineCount" class="line-count">0 líneas</span>
                        </div>
                    </div>

                    <div class="upload-options" style="display:flex; gap:10px; justify-content:flex-end;">
                        <button class="corporate-btn btn-success" onclick="App.subirDepositos('replace')">🔄 REEMPLAZAR TODO</button>
                        <button class="corporate-btn btn-indigo" onclick="App.subirDepositos('add')">➕ AÑADIR NUEVOS</button>
                    </div>
                </div>

                <div id="configTab3" class="config-content hidden">
                    <h3 class="mb-15">📄 CARGA DE CÓDIGOS UPC</h3>
                    <p class="mb-15" style="font-size:12px;">Archivo CSV con encabezados: Código UPC, ID ARTICULO, Descripción</p>

                    <div style="background:var(--light-gray); border:2px dashed var(--medium-gray); border-radius:var(--radius); padding:20px; text-align:center; margin:15px 0;">
                        <input type="file" id="upcFile" accept=".csv" style="display:none;">
                        <label for="upcFile" style="padding:10px 20px; background:var(--corporate-indigo); color:white; border-radius:var(--radius); cursor:pointer; display:inline-block;">📁 SELECCIONAR CSV</label>
                        <div class="file-info">
                            <span id="upcFileName"></span>
                            <span id="upcLineCount" class="line-count">0 líneas</span>
                        </div>
                    </div>

                    <div class="upload-options" style="display:flex; gap:10px; justify-content:flex-end;">
                        <button class="corporate-btn btn-success" onclick="App.subirUPC('replace')">🔄 REEMPLAZAR TODO</button>
                        <button class="corporate-btn btn-indigo" onclick="App.subirUPC('add')">➕ AÑADIR NUEVOS</button>
                    </div>
                </div>
            </div>
        </div>
    `;
}

function generarPanelReset() {
    return `
        <div class="panel-container">
            <div class="panel-header" style="color: var(--danger-red);">
                <i class="fas fa-trash-alt"></i> RESTABLECER DATOS
            </div>

            <div class="internal-content">
                <p style="margin-bottom: 20px; color: var(--dark-gray); font-size: 14px;">
                    ⚠️ Esta acción eliminará permanentemente los datos seleccionados.
                    <strong>Esta operación NO SE PUEDE DESHACER.</strong>
                </p>

                <div style="background: var(--light-gray); padding: 15px; border-radius: var(--radius); margin-bottom: 20px;">
                    <h4 style="margin-bottom: 10px; color: var(--corporate-indigo);">📊 ESTADÍSTICAS ACTUALES</h4>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;" id="resetStats"></div>
                </div>

                <div style="margin-bottom: 20px;">
                    <h4 style="margin-bottom: 10px; color: var(--corporate-indigo);">📋 SELECCIONAR NODOS A ELIMINAR</h4>
                    <div style="display: flex; gap: 10px; margin-bottom: 10px;">
                        <button class="corporate-btn btn-indigo" style="padding: 5px 10px;" onclick="seleccionarTodosNodos()">✅ Seleccionar Todos</button>
                        <button class="corporate-btn btn-warning" style="padding: 5px 10px;" onclick="deseleccionarTodosNodos()">⬜ Deseleccionar Todos</button>
                    </div>
                    <div id="nodosCheckboxes"></div>
                </div>

                <div style="background: #fff3cd; border: 1px solid #ffeeba; border-radius: var(--radius); padding: 15px; margin-bottom: 20px;">
                    <label style="display: flex; align-items: center; gap: 10px; cursor: pointer;">
                        <input type="checkbox" id="confirmarEliminacion">
                        <span style="color: #856404; font-size: 13px; font-weight: 600;">
                            Confirmo que entiendo las consecuencias
                        </span>
                    </label>
                </div>

                <div id="resetProgressContainer" class="progress-container hidden" style="margin-bottom: 20px;">
                    <div class="progress-bar" id="resetProgressBar"></div>
                    <div class="progress-text" id="resetProgressText">0%</div>
                </div>

                <div class="upload-options" style="justify-content: space-between;">
                    <button class="corporate-btn btn-danger" onclick="ejecutarRestablecimiento()" id="btnEjecutarReset" disabled>
                        🗑️ ELIMINAR SELECCIONADOS
                    </button>
                    <button class="corporate-btn btn-warning" onclick="cerrarResetModal()">
                        ❌ CANCELAR
                    </button>
                </div>

                <div id="resetLog" style="margin-top: 20px; max-height: 200px; overflow-y: auto; background: var(--light-gray); padding: 10px; border-radius: var(--radius); font-size: 12px; display: none;">
                    <h5>📝 Registro:</h5>
                    <div id="resetLogContent"></div>
                </div>
            </div>
        </div>
    `;
}

// ===== INICIALIZACIÓN DE PANELES =====
function inicializarPanelControl() {
    console.log("Inicializando Panel de Control");

    document.querySelectorAll('[data-panel-tab]').forEach(tab => {
        tab.addEventListener('click', function(e) {
            document.querySelectorAll('[data-panel-tab]').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.panel-content').forEach(c => c.style.display = 'none');

            this.classList.add('active');
            const targetId = this.dataset.panelTab + 'Tab';
            document.getElementById(targetId).style.display = 'flex';

            setTimeout(() => {
                if (this.dataset.panelTab === 'inventarioVs') virtualScrolls.inventario?.refresh();
                if (this.dataset.panelTab === 'productividad') virtualScrolls.productividad?.refresh();
                if (this.dataset.panelTab === 'avance') virtualScrolls.avance?.refresh();
            }, 100);
        });
    });

    // Dar tiempo al DOM para que el panel sea visible y tenga altura
    setTimeout(() => {
        virtualScrolls = {};
        inicializarVirtualScrollPanel();
        actualizarFiltrosPanel();
        actualizarEstadisticas();
        configurarEventListenersFiltros();
    }, 150);

    // Refresh adicional para garantizar que los datos aparezcan
    setTimeout(() => {
        Object.values(virtualScrolls).forEach(vs => vs?.refresh());
    }, 500);

    setTimeout(() => {
        Object.values(virtualScrolls).forEach(vs => vs?.refresh());
    }, 1000);
}

function configurarEventListenersFiltros() {
    document.getElementById('filtroPasilloInventario')?.addEventListener('change', filtrarInventarioPanel);
    document.getElementById('filtroZonaInventario')?.addEventListener('change', filtrarInventarioPanel);
    document.getElementById('filtroDepositoInventario')?.addEventListener('input', filtrarInventarioPanel);
    document.getElementById('filtroZonaAvance')?.addEventListener('change', filtrarAvancePanel);
    document.getElementById('fechaProd')?.addEventListener('change', () => virtualScrolls.productividad?.refresh());
    document.getElementById('filtroZonaProductividad')?.addEventListener('change', () => virtualScrolls.productividad?.refresh());
    document.getElementById('filtroUsuario')?.addEventListener('input', () => virtualScrolls.productividad?.refresh());

    document.querySelectorAll('.filter-chip').forEach(chip => {
        chip.addEventListener('click', function(e) {
            aplicarFiltroHorizontalPanel(this.dataset.filter);
        });
    });
}

function inicializarPanelOperaciones() {
    console.log("Inicializando Operaciones");

    document.querySelectorAll('[data-operation-tab]').forEach(tab => {
        tab.addEventListener('click', function(e) {
            document.querySelectorAll('[data-operation-tab]').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.operation-content').forEach(c => c.style.display = 'none');

            this.classList.add('active');
            const targetId = this.dataset.operationTab + 'Tab';
            document.getElementById(targetId).style.display = 'flex';

            setTimeout(() => {
                if (this.dataset.operationTab === 'habilitar') virtualScrolls.depositos?.refresh();
                if (this.dataset.operationTab === 'pendientes') virtualScrolls.pendientes?.refresh();
                if (this.dataset.operationTab === 'liberar') virtualScrolls.liberar?.refresh();
                if (this.dataset.operationTab === 'escaneoTab') virtualScrolls.escaneoTab?.refresh();
            }, 100);
        });
    });

    // Asegurar que la pestaña activa inicial sea escaneoTab
    document.querySelectorAll('[data-operation-tab]').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.operation-content').forEach(c => c.style.display = 'none');
    const tabEscaneo = document.querySelector('[data-operation-tab="escaneoTab"]');
    if (tabEscaneo) tabEscaneo.classList.add('active');
    const contentEscaneo = document.getElementById('escaneoTabTab');
    if (contentEscaneo) contentEscaneo.style.display = 'flex';

    setTimeout(() => {
        virtualScrolls = {};
        inicializarVirtualScrollOperaciones();
        actualizarFiltrosPanel();

        // Refresh adicional para garantizar que los datos aparezcan
        setTimeout(() => { Object.values(virtualScrolls).forEach(vs => vs?.refresh()); }, 400);
        setTimeout(() => { Object.values(virtualScrolls).forEach(vs => vs?.refresh()); }, 900);

        document.getElementById('filtroZonaOperaciones')?.addEventListener('change', filtrarDepositosPanel);
        document.getElementById('filtroPasillo')?.addEventListener('change', filtrarDepositosPanel);
        document.getElementById('filtroFamilia')?.addEventListener('change', filtrarDepositosPanel);
        document.getElementById('filtroDepositoPadre')?.addEventListener('input', filtrarDepositosPanel);
        document.getElementById('filtroPasilloLiberar')?.addEventListener('change', () => virtualScrolls.liberar?.refresh());
        document.getElementById('filtroZonaLiberar')?.addEventListener('change', () => virtualScrolls.liberar?.refresh());
        document.getElementById('filtroEstadoPadreLiberar')?.addEventListener('change', () => virtualScrolls.liberar?.refresh());
        document.getElementById('filtroEstadoHijoLiberar')?.addEventListener('change', () => virtualScrolls.liberar?.refresh());

        // Filtros pestaña ESCANEO
        document.getElementById('filtroEscaneoUPC')?.addEventListener('input', () => virtualScrolls.escaneoTab?.refresh());
        document.getElementById('filtroEscaneoPadre')?.addEventListener('input', () => virtualScrolls.escaneoTab?.refresh());
        document.getElementById('filtroEscaneoHijo')?.addEventListener('input', () => virtualScrolls.escaneoTab?.refresh());
        document.getElementById('filtroEscaneoStatus')?.addEventListener('change', () => virtualScrolls.escaneoTab?.refresh());

        document.getElementById('selectAll')?.addEventListener('change', (e) => {
            toggleSelectAllPanel(e.target);
            document.getElementById('headerCheckbox').checked = e.target.checked;
        });

        document.getElementById('headerCheckbox')?.addEventListener('change', (e) => {
            toggleSelectAllPanel(e.target);
            document.getElementById('selectAll').checked = e.target.checked;
        });

        document.getElementById('selectAllLiberar')?.addEventListener('change', (e) => toggleSelectAllLiberarPanel(e.target));
    }, 100);
}

function inicializarPanelConfiguracion() {
    console.log("Inicializando Configuración");

    document.querySelectorAll('[data-config-tab]').forEach(tab => {
        tab.addEventListener('click', function(e) {
            document.querySelectorAll('[data-config-tab]').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.config-content').forEach(c => c.classList.add('hidden'));

            this.classList.add('active');
            const targetId = 'configTab' + this.dataset.configTab;
            document.getElementById(targetId).classList.remove('hidden');
        });
    });

    document.getElementById('inventarioFile')?.addEventListener('change', (e) => previewCSV(e.target));
    document.getElementById('depositosFile')?.addEventListener('change', (e) => previewCSV(e.target));
    document.getElementById('upcFile')?.addEventListener('change', (e) => previewCSV(e.target));
}

function inicializarPanelReset() {
    console.log("Inicializando Reset");
    actualizarEstadisticasNodos();
    generarCheckboxesNodos();

    document.getElementById('confirmarEliminacion')?.addEventListener('change', actualizarSeleccionNodos);
}

function actualizarEstadisticas() {
    const unidadesEscaneadasEl = document.getElementById('unidadesEscaneadasFiltro');
    const cajasProcesadasEl = document.getElementById('cajasProcesadasFiltro');
    const usuariosActivosEl = document.getElementById('usuariosActivos');
    const unidadesInventariarEl = document.getElementById('unidadesInventariar');
    const unidadesInventariadasEl = document.getElementById('unidadesInventariadas');
    const unidadesPendientesEl = document.getElementById('unidadesPendientes');
    const porcentajeAvanceEl = document.getElementById('porcentajeAvance');

    if (!unidadesEscaneadasEl || !cajasProcesadasEl || !usuariosActivosEl) return;

    let totalUnidades = 0;
    const depositosHijosSet = new Set();
    const usuariosSet = new Set();

    CACHE.escaneos.forEach(item => {
        if (!item) return;
        usuariosSet.add(item.USUARIO || 'Anónimo');
        totalUnidades += parseInt(item.Cantidad) || 0;
        if (item["Número de depósito"]) depositosHijosSet.add(item["Número de depósito"]);
    });

    unidadesEscaneadasEl.textContent = totalUnidades.toLocaleString();
    cajasProcesadasEl.textContent = depositosHijosSet.size.toLocaleString();
    usuariosActivosEl.textContent = usuariosSet.size;

    let totalInv = 0, totalEsc = 0;
    CACHE.inventario.forEach(i => totalInv += parseInt(i?.Disponible) || 0);
    CACHE.escaneos.forEach(e => totalEsc += parseInt(e?.Cantidad) || 0);

    if (unidadesInventariarEl) unidadesInventariarEl.textContent = totalInv.toLocaleString();
    if (unidadesInventariadasEl) unidadesInventariadasEl.textContent = totalEsc.toLocaleString();
    if (unidadesPendientesEl) unidadesPendientesEl.textContent = Math.max(0, totalInv - totalEsc).toLocaleString();
    if (porcentajeAvanceEl) porcentajeAvanceEl.textContent = totalInv > 0 ? Math.round((totalEsc / totalInv) * 100) + '%' : '0%';
}

// ===== VIRTUAL SCROLL INICIALIZACIÓN =====
function inicializarVirtualScrollPanel() {
    console.log("Inicializando virtual scrolls de panel de control...");

    if (document.getElementById('inventarioContainer')) {
        virtualScrolls.inventario = new VirtualScroll(
            'inventarioContainer',
            'inventarioPhantom',
            'inventarioContent',
            'inventarioTableBody',
            () => {
                let data = CACHE.processed.inventario || [];

                // Filtros de chips acumulativos
                if (filtrosActivosSet.size > 0) {
                    data = data.filter(item => {
                        if (!item) return false;
                        // El item pasa si cumple AL MENOS UNO de los filtros activos
                        // (para "inventariado" + "sobrante" → muestra inventariados O sobrantes, etc.)
                        // Pero si mezcla "inventariado" con "sobrante"/"faltante", el sobrante/faltante
                        // implica inventariado, así que la lógica AND es más útil para refinar
                        return Array.from(filtrosActivosSet).every(f => {
                            if (f === 'inventariado') return item[14] === 1;
                            if (f === 'pendiente') return item[14] === 0;
                            if (f === 'con-diferencia') return item[11] > 0;
                            if (f === 'sobrante') return item[12] === 1;
                            if (f === 'faltante') return item[12] === 2;
                            return true;
                        });
                    });
                }

                if (filtroPasilloInventario) {
                    data = data.filter(item => item && item[0] === filtroPasilloInventario);
                }

                if (filtroZonaInventario) {
                    data = data.filter(item => item && item[7] === filtroZonaInventario);
                }

                if (filtroDepositoInventario) {
                    const depositoLower = filtroDepositoInventario.toLowerCase();
                    data = data.filter(item => item && item[4].toLowerCase().includes(depositoLower));
                }

                return data;
            },
            (item, i) => {
                if (!item) return null;
                const statusClass = ['status-success', 'status-warning', 'status-danger'][item[12]] || 'status-info';
                const diffColor = ['green', 'orange', 'red'][item[12]] || 'gray';
                const inventariadoClass = item[14] ? 'status-success' : 'status-warning';
                const inventariadoText = item[14] ? 'SÍ' : 'NO';

                const row = document.createElement('tr');
                row.innerHTML = `
                    <td class="checkbox-cell"><input type="checkbox" class="reporte-checkbox" data-index="${i}"></td>
                    <td><strong>${item[0] || ''}</strong></td>
                    <td>${item[1] || ''}</td>
                    <td>${item[2] || ''}</td>
                    <td>${item[3] || ''}</td>
                    <td>${item[4] || ''}</td>
                    <td>${item[5] || 0}</td>
                    <td>${item[6] || ''}</td>
                    <td>${item[7] || ''}</td>
                    <td>${item[8] || ''}</td>
                    <td>${item[9] || 0}</td>
                    <td>${item[10] || 0}</td>
                    <td style="color:${diffColor}; font-weight:bold;">${item[11] || 0}</td>
                    <td><span class="status-cell ${statusClass}">${item[13] || ''}</span></td>
                    <td><span class="status-cell ${inventariadoClass}">${inventariadoText}</span></td>
                `;
                return row;
            }
        );
    }

    if (document.getElementById('productividadContainer')) {
        virtualScrolls.productividad = new VirtualScroll(
            'productividadContainer',
            'productividadPhantom',
            'productividadContent',
            'productividadTableBody',
            () => {
                let data = CACHE.processed.productividad || [];
                const zona = document.getElementById('filtroZonaProductividad')?.value;
                const usuario = document.getElementById('filtroUsuario')?.value?.toLowerCase();
                const fecha = document.getElementById('fechaProd')?.value;

                if (zona) data = data.filter(item => item && item[3] === zona);
                if (usuario) data = data.filter(item => item && item[0].toLowerCase().includes(usuario));
                if (fecha) data = data.filter(item => item && item[4] === fecha);

                return data;
            },
            (item) => {
                if (!item) return null;
                const row = document.createElement('tr');
                row.innerHTML = `
                    <td>${item[0] || ''}</td>
                    <td>${(item[1] || 0).toLocaleString()}</td>
                    <td>${item[2] || 0}</td>
                    <td>${item[3] || ''}</td>
                    <td>${item[4] || ''}</td>
                    <td>${item[5] || ''}</td>
                    <td>${item[6] || ''}</td>
                `;
                return row;
            }
        );
    }

    if (document.getElementById('avanceContainer')) {
        virtualScrolls.avance = new VirtualScroll(
            'avanceContainer',
            'avancePhantom',
            'avanceContent',
            'avanceTableBody',
            () => {
                let data = CACHE.processed.avance || [];
                if (filtroZonaAvance) {
                    data = data.filter(item => {
                        const pasillo = item[0];
                        const zona = pasillo?.startsWith('A') ? 'Almacén Central' :
                                    pasillo?.startsWith('P') ? 'Picking' :
                                    pasillo?.startsWith('E') ? 'General Calzados' : 'General';
                        return zona === filtroZonaAvance;
                    });
                }
                return data;
            },
            (item) => {
                if (!item) return null;
                const row = document.createElement('tr');
                row.innerHTML = `
                    <td><strong>${item[0] || ''}</strong></td>
                    <td>${(item[1] || 0).toLocaleString()}</td>
                    <td>${(item[2] || 0).toLocaleString()}</td>
                    <td>${(item[3] || 0).toLocaleString()}</td>
                    <td>
                        <div style="background:var(--medium-gray); border-radius:20px; height:8px; width:100px;">
                            <div style="height:100%; background:linear-gradient(90deg, var(--indigo-light), var(--success-green)); width:${item[4] || 0}%;"></div>
                        </div>
                        <small>${item[4] || 0}%</small>
                    </td>
                    <td><span class="status-cell status-${item[6] || 'danger'}">${item[5] || 'PENDIENTE'}</span></td>
                `;
                return row;
            }
        );
    }
}

function inicializarVirtualScrollOperaciones() {
    console.log("Inicializando virtual scrolls de operaciones...");

    if (document.getElementById('depositosContainer')) {
        virtualScrolls.depositos = new VirtualScroll(
            'depositosContainer',
            'depositosPhantom',
            'depositosContent',
            'depositosTableBody',
            () => CACHE.processed.depositosUnicos || [],
            (item) => {
                if (!item) return null;
                const row = document.createElement('tr');
                row.innerHTML = `
                    <td class="checkbox-cell"><input type="checkbox" class="deposito-checkbox" data-padre="${item[1] || ''}" ${item[4] ? 'checked' : ''}></td>
                    <td>${item[0] || ''}</td>
                    <td>${item[1] || ''}</td>
                    <td>${item[2] || ''}</td>
                    <td>${item[3] || ''}</td>
                    <td><span class="status-cell ${item[4] ? 'status-success' : 'status-warning'}">${item[4] ? 'HABILITADO' : 'PENDIENTE'}</span></td>
                `;
                return row;
            }
        );
    }

    if (document.getElementById('pendientesContainer')) {
        virtualScrolls.pendientes = new VirtualScroll(
            'pendientesContainer',
            'pendientesPhantom',
            'pendientesContent',
            'pendientesTableBody',
            () => (CACHE.processed.depositosUnicos || []).filter(d => d && !d[4]),
            (item) => {
                if (!item) return null;
                const row = document.createElement('tr');
                row.innerHTML = `
                    <td>${item[0] || ''}</td>
                    <td>${item[1] || ''}</td>
                    <td>${item[2] || ''}</td>
                    <td>${item[3] || ''}</td>
                    <td><span class="status-cell status-warning">PENDIENTE</span></td>
                `;
                return row;
            }
        );
    }

    if (document.getElementById('liberarContainer')) {
        virtualScrolls.liberar = new VirtualScroll(
            'liberarContainer',
            'liberarPhantom',
            'liberarContent',
            'liberarTableBody',
            () => {
                let data = CACHE.processed.liberar || [];
                // Solo mostrar hijos (no padres como filas separadas — la info del padre va en columna Est. DP)
                data = data.filter(item => item && item.tipo !== 'padre');

                const padresList = document.getElementById('filtroPadresList')?.value.split('\n').map(s => s.trim()).filter(Boolean);
                const hijosList = document.getElementById('filtroHijosList')?.value.split('\n').map(s => s.trim()).filter(Boolean);
                const pasillo = document.getElementById('filtroPasilloLiberar')?.value || '';
                const zona = document.getElementById('filtroZonaLiberar')?.value || '';
                const estadoPadreF = document.getElementById('filtroEstadoPadreLiberar')?.value || '';
                const estadoHijoF = document.getElementById('filtroEstadoHijoLiberar')?.value || '';

                if (padresList && padresList.length > 0) {
                    data = data.filter(item => padresList.includes(item.padre));
                }
                if (hijosList && hijosList.length > 0) {
                    data = data.filter(item => hijosList.includes(item.deposito));
                }
                if (pasillo) data = data.filter(item => item.pasillo === pasillo);
                if (zona) data = data.filter(item => item.zona === zona);
                if (estadoPadreF) {
                    data = data.filter(item => {
                        const ep = CACHE.depositoStatus.get(item.padre) || 'abierto';
                        return ep === estadoPadreF;
                    });
                }
                if (estadoHijoF) {
                    data = data.filter(item => item.estado === estadoHijoF);
                }
                return data;
            },
            (item) => {
                if (!item) return null;
                const estadoDH = item.estado === 'abierto' ? 'ABIERTO' : 'CERRADO';
                const estadoDHClass = item.estado === 'abierto' ? 'status-success' : 'status-danger';
                const estadoDP = CACHE.depositoStatus.get(item.padre) || 'abierto';
                const estadoDPClass = estadoDP === 'abierto' ? 'status-success' : 'status-danger';
                const estadoDPText = estadoDP === 'abierto' ? 'ABIERTO' : 'CERRADO';
                const row = document.createElement('tr');
                row.innerHTML = `
                    <td class="checkbox-cell"><input type="checkbox" class="liberar-checkbox" data-deposito="${item.deposito || ''}" data-padre="${item.padre || ''}"></td>
                    <td>${item.pasillo || ''}</td>
                    <td>${item.padre || ''}</td>
                    <td><span class="status-cell ${estadoDPClass}" style="font-size:10px;">${estadoDPText}</span></td>
                    <td>${item.deposito || ''}</td>
                    <td><span class="status-cell ${estadoDHClass}" style="font-size:10px;">${estadoDH}</span></td>
                    <td>${item.zona || ''}</td>
                    <td>${item.totalArticulos || 0}</td>
                    <td>${item.totalCantidad || 0}</td>
                    <td></td>
                    <td></td>
                `;
                return row;
            }
        );
    }

    if (document.getElementById('escaneoContainer')) {
        virtualScrolls.escaneoTab = new VirtualScroll(
            'escaneoContainer',
            'escaneoPhantom',
            'escaneoContent',
            'escaneoTableBody',
            () => {
                let data = CACHE.processed.escaneos || [];
                const upcF = (document.getElementById('filtroEscaneoUPC')?.value || '').toLowerCase();
                const padreF = (document.getElementById('filtroEscaneoPadre')?.value || '').toLowerCase();
                const hijoF = (document.getElementById('filtroEscaneoHijo')?.value || '').toLowerCase();
                const statusF = document.getElementById('filtroEscaneoStatus')?.value || '';

                if (upcF) data = data.filter(i => i && i[0].toLowerCase().includes(upcF));
                if (padreF) data = data.filter(i => i && i[4].toLowerCase().includes(padreF));
                if (hijoF) data = data.filter(i => i && i[3].toLowerCase().includes(hijoF));
                if (statusF) data = data.filter(i => i && i[12] === statusF);
                return data;
            },
            (item) => {
                if (!item) return null;
                const statusColors = { 'sobrante': 'orange', 'faltante': 'red', 'sin diferencia': 'green' };
                const statusClasses = { 'sobrante': 'status-warning', 'faltante': 'status-danger', 'sin diferencia': 'status-success' };
                const color = statusColors[item[12]] || 'gray';
                const cls = statusClasses[item[12]] || 'status-success';

                // Calcular estado de depósitos para la columna "Est. Depósitos"
                const padre = item[4] || '';
                const hijo = item[3] || '';
                const epAb = (CACHE.depositoStatus.get(padre) || 'abierto') === 'abierto';
                const ehAb = (CACHE.depositoStatus.get(hijo)  || 'abierto') === 'abierto';
                let estDep = '';
                if (epAb && ehAb) estDep = '<span style="background:#c6f6d5;color:#22543d;padding:2px 5px;border-radius:4px;font-size:10px;font-weight:700;">DP-DH</span>';
                else if (epAb) estDep = '<span style="background:#bee3f8;color:#2a4365;padding:2px 5px;border-radius:4px;font-size:10px;font-weight:700;">DP</span>';
                else if (ehAb) estDep = '<span style="background:#feebc8;color:#744210;padding:2px 5px;border-radius:4px;font-size:10px;font-weight:700;">DH</span>';
                else estDep = '<span style="background:#fed7d7;color:#742a2a;padding:2px 5px;border-radius:4px;font-size:10px;font-weight:700;">CERRADO</span>';

                const row = document.createElement('tr');
                row.innerHTML = `
                    <td>${item[0] || ''}</td>
                    <td>${item[1] || ''}</td>
                    <td><strong>${item[2] || 0}</strong></td>
                    <td>${item[10] || 0}</td>
                    <td>${item[9] || 0}</td>
                    <td style="color:${color};font-weight:bold;">${item[11] || 0}</td>
                    <td><span class="status-cell ${cls}">${item[12] || ''}</span></td>
                    <td>${item[3] || ''}</td>
                    <td><strong>${item[4] || ''}</strong></td>
                    <td>${item[5] || ''}</td>
                    <td>${item[6] || ''}</td>
                    <td>${item[7] || ''}</td>
                    <td>${item[8] || ''}</td>
                    <td>${estDep}</td>
                `;
                return row;
            }
        );
    }
}

// ===== FUNCIONES DE FILTRADO =====
function filtrarDepositosPanel() {
    const zona = document.getElementById('filtroZonaOperaciones')?.value || '';
    const pasillo = document.getElementById('filtroPasillo')?.value || '';
    const estado = document.getElementById('filtroFamilia')?.value || '';
    const padre = (document.getElementById('filtroDepositoPadre')?.value || '').toLowerCase();

    let filtrados = (CACHE.processed.depositosUnicos || []).filter(d => {
        if (!d) return false;
        if (zona && d[3] !== zona) return false;
        if (pasillo && d[0] !== pasillo) return false;
        if (estado === 'habilitados' && d[4] !== 1) return false;
        if (estado === 'pendientes' && d[4] !== 0) return false;
        if (padre && !d[1].toLowerCase().includes(padre)) return false;
        return true;
    });

    if (virtualScrolls.depositos) {
        virtualScrolls.depositos.getData = () => filtrados;
        virtualScrolls.depositos.refresh();
    }
}

// ===== HELPER: obtener filas visibles en la tabla LIBERAR (datos filtrados) =====
function obtenerFilasVisiblesLiberar() {
    // Reusar la misma lógica de filtrado del virtualScroll para obtener datos actuales
    let data = (CACHE.processed.liberar || []).filter(item => item && item.tipo !== 'padre');

    const padresList = document.getElementById('filtroPadresList')?.value.split('\n').map(s => s.trim()).filter(Boolean) || [];
    const hijosList  = document.getElementById('filtroHijosList')?.value.split('\n').map(s => s.trim()).filter(Boolean) || [];
    const pasillo    = document.getElementById('filtroPasilloLiberar')?.value || '';
    const zona       = document.getElementById('filtroZonaLiberar')?.value || '';
    const estadoPadreF = document.getElementById('filtroEstadoPadreLiberar')?.value || '';
    const estadoHijoF  = document.getElementById('filtroEstadoHijoLiberar')?.value || '';

    if (padresList.length > 0) data = data.filter(item => padresList.includes(item.padre));
    if (hijosList.length > 0)  data = data.filter(item => hijosList.includes(item.deposito));
    if (pasillo) data = data.filter(item => item.pasillo === pasillo);
    if (zona)    data = data.filter(item => item.zona === zona);
    if (estadoPadreF) data = data.filter(item => (CACHE.depositoStatus.get(item.padre) || 'abierto') === estadoPadreF);
    if (estadoHijoF)  data = data.filter(item => item.estado === estadoHijoF);



    ['filtroPadresList','filtroHijosList','filtroPasilloLiberar','filtroZonaLiberar','filtroEstadoPadreLiberar','filtroEstadoHijoLiberar'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    document.querySelectorAll('.col-filter-panel').forEach(p => p.style.display = 'none');
    virtualScrolls.liberar?.refresh();
}

function filtrarInventarioPanel() {
    filtroPasilloInventario = document.getElementById('filtroPasilloInventario')?.value || '';
    filtroZonaInventario = document.getElementById('filtroZonaInventario')?.value || '';
    filtroDepositoInventario = document.getElementById('filtroDepositoInventario')?.value || '';
    virtualScrolls.inventario?.refresh();
}

function filtrarAvancePanel() {
    filtroZonaAvance = document.getElementById('filtroZonaAvance')?.value || '';
    virtualScrolls.avance?.refresh();
}

function aplicarFiltroHorizontalPanel(filtro) {
    if (filtro === 'todos') {
        // "Todos" limpia todos los filtros de chips
        filtrosActivosSet.clear();
        filtroActivo = 'todos';
    } else {
        // Toggle del filtro: si ya está activo, lo quita; si no, lo agrega
        if (filtrosActivosSet.has(filtro)) {
            filtrosActivosSet.delete(filtro);
        } else {
            filtrosActivosSet.add(filtro);
        }
        filtroActivo = filtrosActivosSet.size > 0 ? 'custom' : 'todos';
    }

    // Actualizar visual de los chips
    document.querySelectorAll('.filter-chip').forEach(chip => {
        const cf = chip.dataset.filter;
        if (cf === 'todos') {
            chip.classList.toggle('active', filtrosActivosSet.size === 0);
        } else {
            chip.classList.toggle('active', filtrosActivosSet.has(cf));
        }
    });

    filtrarInventarioPanel();
}

function actualizarFiltrosPanel() {
    const zonas = Array.from(CACHE.indices.zonas).sort();
    const pasillos = Array.from(CACHE.indices.pasillos).sort();

    ['filtroZonaProductividad', 'filtroZonaOperaciones', 'filtroZonaLiberar', 'filtroZonaInventario'].forEach(id => {
        const select = document.getElementById(id);
        if (select) {
            select.innerHTML = '<option value="">Todas las zonas</option>' +
                zonas.map(z => `<option value="${z}">${z}</option>`).join('');
        }
    });

    const selectAvance = document.getElementById('filtroZonaAvance');
    if (selectAvance) {
        selectAvance.innerHTML = '<option value="">Todas las Zonas</option>' +
            zonas.map(z => `<option value="${z}">${z}</option>`).join('');
    }

    ['filtroPasillo', 'filtroPasilloLiberar', 'filtroPasilloInventario'].forEach(id => {
        const select = document.getElementById(id);
        if (select) {
            select.innerHTML = '<option value="">Todos</option>' +
                pasillos.map(p => `<option value="${p}">${p}</option>`).join('');
        }
    });
}

// ===== FUNCIONES DE CHECKBOXES =====
function toggleSelectAllPanel(cb) {
    document.querySelectorAll('#depositosTableBody .deposito-checkbox').forEach(c => c.checked = cb.checked);
}

function toggleSelectAllLiberarPanel(cb) {
    document.querySelectorAll('#liberarTableBody .liberar-checkbox').forEach(c => c.checked = cb.checked);
}

// ===== FUNCIÓN GUARDAR HABILITADOS =====
async function guardarHabilitados() {
    const filtrados = CACHE.processed.depositosUnicos || [];
    const padresSeleccionados = new Set(filtrados.map(d => d[1]).filter(Boolean));

    if (padresSeleccionados.size === 0) {
        return showNotification('❌ No hay depósitos para habilitar', 'error');
    }

    showLoading(`Habilitando ${padresSeleccionados.size} depósitos...`);
    try {
        const padresHabilitados = new Set(CACHE.habilitados.map(h => h?.Padre).filter(Boolean));
        padresSeleccionados.forEach(p => padresHabilitados.add(p));

        const habilitadosCompletos = Array.from(padresHabilitados).map(padre =>
            CACHE.depositos.find(d => d?.Padre === padre)
        ).filter(Boolean);

        await database.ref('habilitados').set({});
        await subirEnLotes(habilitadosCompletos, 'habilitados');

        CACHE.habilitados = habilitadosCompletos;
        CACHE.indices.habilitadosPorPadre.clear();
        habilitadosCompletos.forEach(d => d?.Padre && CACHE.indices.habilitadosPorPadre.set(d.Padre, true));

        procesarDatos();

        virtualScrolls.depositos?.refresh();
        virtualScrolls.pendientes?.refresh();

        showNotification(`✅ ${padresSeleccionados.size} depósitos habilitados`);
    } catch (e) {
        showNotification(`❌ Error: ${e.message}`, 'error');
    } finally {
        hideLoading();
    }
}

// ===== EXPORTAR EXCEL =====
function exportarExcel() {
    let data = CACHE.processed.inventario || [];

    if (filtrosActivosSet.size > 0) {
        data = data.filter(item => {
            if (!item) return false;
            return Array.from(filtrosActivosSet).every(f => {
                if (f === 'inventariado') return item[14] === 1;
                if (f === 'pendiente') return item[14] === 0;
                if (f === 'con-diferencia') return item[11] > 0;
                if (f === 'sobrante') return item[12] === 1;
                if (f === 'faltante') return item[12] === 2;
                return true;
            });
        });
    }

    if (filtroPasilloInventario) data = data.filter(i => i?.[0] === filtroPasilloInventario);
    if (filtroZonaInventario) data = data.filter(i => i?.[7] === filtroZonaInventario);
    if (filtroDepositoInventario) data = data.filter(i => i?.[4].toLowerCase().includes(filtroDepositoInventario.toLowerCase()));

    if (!data.length) return showNotification('❌ No hay datos para exportar', 'error');

    const headers = ['Pasillo (3 dig.)', 'ID ARTICULO', 'Descripción', 'Padre', 'N° Depósito', 'Disponible', 'Código UPC', 'Zona', 'Familia', 'Conteo', 'Reconteo', 'Diferencia', 'Status', 'Inventariado'];
    let csv = headers.join(';') + '\n';

    data.forEach(item => {
        if (!item) return;
        const row = [
            item[0] || '',
            item[1] || '',
            (item[2] || '').replace(/;/g, ','),
            item[3] || '',
            item[4] || '',
            item[5] || 0,
            item[6] || '',
            (item[7] || '').replace(/;/g, ','),
            (item[8] || '').replace(/;/g, ','),
            item[9] || 0,
            item[10] || 0,
            item[11] || 0,
            ['sin diferencia', 'sobrante', 'faltante'][item[12]] || '',
            item[14] ? 'SÍ' : 'NO'
        ];
        csv += row.join(';') + '\n';
    });

    const blob = new Blob(['\uFEFF' + csv], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `inventario_${new Date().toISOString().split('T')[0]}.xls`;
    link.click();
    URL.revokeObjectURL(link.href);

    showNotification('✅ Archivo Excel generado');
}

// ===== EXPORTAR ESCANEO A EXCEL =====
function exportarEscaneoExcel() {
    let data = CACHE.processed.escaneos || [];
    if (!data.length) return showNotification('❌ No hay datos de escaneo', 'error');

    const headers = ['Código UPC', 'Descripción', 'Conteo', 'Reconteo', 'Disponible Inv.', 'Diferencia', 'Status', 'Dep. Hijo', 'Dep. Padre (Escaneo)', 'Usuario', 'Fecha y Hora', 'Zona', 'Familia', 'Est. Depósitos'];
    let csv = headers.join(';') + '\n';

    data.forEach(item => {
        if (!item) return;
        const padre = item[4] || '';
        const hijo  = item[3] || '';
        const epAb = (CACHE.depositoStatus.get(padre) || 'abierto') === 'abierto';
        const ehAb = (CACHE.depositoStatus.get(hijo)  || 'abierto') === 'abierto';
        let estDep = 'CERRADO';
        if (epAb && ehAb) estDep = 'DP-DH';
        else if (epAb) estDep = 'DP';
        else if (ehAb) estDep = 'DH';

        csv += [
            item[0] || '', (item[1] || '').replace(/;/g, ','),
            item[2] || 0, item[10] || 0, item[9] || 0,
            item[11] || 0, item[12] || '',
            item[3] || '', item[4] || '',
            item[5] || '', item[6] || '',
            (item[7] || '').replace(/;/g, ','),
            (item[8] || '').replace(/;/g, ','),
            estDep
        ].join(';') + '\n';
    });

    const blob = new Blob(['\uFEFF' + csv], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `escaneo_${new Date().toISOString().split('T')[0]}.xls`;
    link.click();
    URL.revokeObjectURL(link.href);
    showNotification('✅ Exportación de escaneo generada');
}
// ===== EXPORTAR ESTADO COMPLETO PADRES + HIJOS A EXCEL (una sola función) =====
function exportarEstadoCompletoExcel() {
    // Usar los datos filtrados visibles
    const data = obtenerFilasVisiblesLiberar();
    if (!data.length) return showNotification('❌ No hay datos para exportar', 'error');

    const headers = ['Pasillo', 'Dep. Padre', 'ESTADO-DP', 'Dep. Hijo', 'ESTADO-DH', 'Zona'];
    let csv = headers.join('\t') + '\n';

    data.forEach(item => {
        const ep = (CACHE.depositoStatus.get(item.padre) || 'abierto').toUpperCase();
        const eh = (item.estado || 'abierto').toUpperCase();
        csv += [
            item.pasillo || '',
            item.padre || '',
            ep,
            item.deposito || '',
            eh,
            item.zona || ''
        ].join('\t') + '\n';
    });

    const blob = new Blob(['\uFEFF' + csv], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `estado_depositos_${new Date().toISOString().split('T')[0]}.xls`;
    link.click();
    URL.revokeObjectURL(link.href);
    showNotification('✅ Excel de estados generado');
}
window.exportarEstadoCompletoExcel = exportarEstadoCompletoExcel;




// ===== FUNCIONES DE CARGA DE ARCHIVOS =====
function previewCSV(input) {
    if (!input?.files?.[0]) return;
    const file = input.files[0];
    const fileNameEl = document.getElementById(input.id + 'Name');
    if (fileNameEl) fileNameEl.textContent = file.name;

    const reader = new FileReader();
    reader.onload = e => {
        const lines = e.target.result.split('\n');
        const dataLines = Math.max(0, lines.filter(l => l.trim()).length - 1);
        const lineCountEl = document.getElementById(input.id.replace('File', 'LineCount'));
        if (lineCountEl) lineCountEl.textContent = `${dataLines} líneas`;
    };
    reader.readAsText(file);
}

async function subirInventario(modo) {
    const fileInput = document.getElementById('inventarioFile');
    if (!fileInput?.files?.[0]) return showNotification('❌ Seleccione un archivo', 'error');

    const reader = new FileReader();
    reader.onload = async e => {
        const lines = e.target.result.split('\n');
        const headers = lines[0]?.split(',').map(h => h.trim()) || [];

        const nuevos = [];
        for (let i = 1; i < lines.length; i++) {
            if (!lines[i]?.trim()) continue;
            const cells = lines[i].split(',').map(c => c.trim());
            if (cells.length === headers.length) {
                const item = {};
                headers.forEach((h, j) => item[h] = cells[j]);
                nuevos.push(item);
            }
        }

        showLoading(`Procesando ${nuevos.length} registros...`);

        if (modo === 'replace') {
            await database.ref('inventario').set({});
            await subirEnLotes(nuevos, 'inventario');
            CACHE.inventario = nuevos;
            showNotification(`✅ Reemplazados: ${nuevos.length} registros`);
        } else {
            const existentes = new Set(CACHE.inventario.map(it =>
                it && `${it["ID ARTICULO"]}_${it["Número de depósito"]}`
            ));
            const realmenteNuevos = nuevos.filter(it =>
                it && !existentes.has(`${it["ID ARTICULO"]}_${it["Número de depósito"]}`)
            );
            if (realmenteNuevos.length) {
                await subirEnLotes(realmenteNuevos, 'inventario');
                CACHE.inventario = [...CACHE.inventario, ...realmenteNuevos];
                showNotification(`✅ ${realmenteNuevos.length} registros añadidos`);
            } else {
                showNotification('⚠️ No hay registros nuevos', 'warning');
            }
        }

        construirIndices();
        procesarDatos();
        hideLoading();
    };
    reader.readAsText(fileInput.files[0]);
}

async function subirDepositos(modo) {
    const fileInput = document.getElementById('depositosFile');
    if (!fileInput?.files?.[0]) return showNotification('❌ Seleccione un archivo', 'error');

    const reader = new FileReader();
    reader.onload = async e => {
        const lines = e.target.result.split('\n');
        const headers = lines[0]?.split(',').map(h => h.trim()) || [];

        const nuevos = [];
        for (let i = 1; i < lines.length; i++) {
            if (!lines[i]?.trim()) continue;
            const cells = lines[i].split(',').map(c => c.trim());
            if (cells.length === headers.length) {
                const item = {};
                headers.forEach((h, j) => item[h] = cells[j]);
                if (item.Padre) item["Número de depósito"] = item.Padre;
                nuevos.push(item);
            }
        }

        showLoading(`Procesando ${nuevos.length} registros...`);

        if (modo === 'replace') {
            await database.ref('depositos').set({});
            await subirEnLotes(nuevos, 'depositos');
            CACHE.depositos = nuevos;
            showNotification(`✅ Reemplazados: ${nuevos.length} registros`);
        } else {
            const existentes = new Set(CACHE.depositos.map(d => d?.Padre));
            const realmenteNuevos = nuevos.filter(d => d?.Padre && !existentes.has(d.Padre));
            if (realmenteNuevos.length) {
                await subirEnLotes(realmenteNuevos, 'depositos');
                CACHE.depositos = [...CACHE.depositos, ...realmenteNuevos];
                showNotification(`✅ ${realmenteNuevos.length} registros añadidos`);
            } else {
                showNotification('⚠️ No hay registros nuevos', 'warning');
            }
        }

        construirIndices();
        procesarDatos();
        hideLoading();
    };
    reader.readAsText(fileInput.files[0]);
}

async function subirUPC(modo) {
    const fileInput = document.getElementById('upcFile');
    if (!fileInput?.files?.[0]) return showNotification('❌ Seleccione un archivo', 'error');

    const reader = new FileReader();
    reader.onload = async e => {
        const lines = e.target.result.split('\n');
        const headers = lines[0]?.split(',').map(h => h.trim()) || [];

        const nuevos = [];
        for (let i = 1; i < lines.length; i++) {
            if (!lines[i]?.trim()) continue;
            const cells = lines[i].split(',').map(c => c.trim());
            if (cells.length === headers.length) {
                const item = {};
                headers.forEach((h, j) => item[h] = cells[j]);
                nuevos.push(item);
            }
        }

        showLoading(`Procesando ${nuevos.length} registros...`);

        if (modo === 'replace') {
            await database.ref('upc').set({});
            await subirEnLotes(nuevos, 'upc');
            CACHE.upc = nuevos;
            showNotification(`✅ Reemplazados: ${nuevos.length} registros`);
        } else {
            const existentes = new Set(CACHE.upc.map(u => u?.["Código UPC"]));
            const realmenteNuevos = nuevos.filter(u => u?.["Código UPC"] && !existentes.has(u["Código UPC"]));
            if (realmenteNuevos.length) {
                await subirEnLotes(realmenteNuevos, 'upc');
                CACHE.upc = [...CACHE.upc, ...realmenteNuevos];
                showNotification(`✅ ${realmenteNuevos.length} registros añadidos`);
            } else {
                showNotification('⚠️ No hay registros nuevos', 'warning');
            }
        }

        construirIndices();
        hideLoading();
    };
    reader.readAsText(fileInput.files[0]);
}

// ===== FUNCIONES DE ESCANEO =====
function toggleModoEscaneo(modo) {
    modoEscaneo = modo;
    const con = document.getElementById('camposConDP');
    const sin = document.getElementById('camposSinDP');
    const btnCon = document.getElementById('modoConDP');
    const btnSin = document.getElementById('modoSinDP');

    if (modo === 'CON_DP') {
        btnCon.classList.add('active');
        btnSin.classList.remove('active');
        con.style.display = 'block';
        sin.style.display = 'none';
        document.getElementById('depositoPadre').focus();
    } else {
        btnSin.classList.add('active');
        btnCon.classList.remove('active');
        sin.style.display = 'block';
        con.style.display = 'none';
        document.getElementById('depositoUnico')?.focus();
    }
}

function iniciarEscaneo() {
    document.getElementById('depositoPadre').value = '';
    document.getElementById('depositoHijo').value = '';
    document.getElementById('depositoUnico').value = '';
    document.getElementById('codigoUPC').value = '';
    escaneoActual = [];
    depositoPadreActual = '';
    actualizarDetalle();
    actualizarStatsEscaneo();
}

function actualizarDetalle() {
    const tbody = document.getElementById('detalleTable');
    if (!tbody) return;

    if (!escaneoActual.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-center" style="padding:20px;color:#888;">No hay productos escaneados</td></tr>';
    } else {
        tbody.innerHTML = escaneoActual.map((item, i) => {
            return `
            <tr style="border-bottom:1px solid #eee;">
                <td style="padding:6px 4px;font-size:11px;">${item.upc || ''}</td>
                <td style="padding:6px 4px;font-size:11px;max-width:120px;overflow:hidden;text-overflow:ellipsis;">${item.desc || ''}</td>
                <td style="padding:6px 4px;font-size:11px;font-weight:700;text-align:center;">${item.cant || 0}</td>
                <td style="padding:6px 4px;font-size:11px;">${item.hijo || ''}</td>
                <td style="padding:6px 4px;font-size:11px;">${item.padre || ''}</td>
            </tr>`;
        }).join('');
    }

    // Contador junto al botón GUARDAR: muestra unidades del depósito hijo ACTUAL
    const hijoActual = document.getElementById('depositoHijo')?.value?.trim() || '';
    let contadorHijo = 0;
    if (hijoActual) {
        contadorHijo = escaneoActual
            .filter(i => i.hijo === hijoActual)
            .reduce((sum, i) => sum + (i.cant || 0), 0);
    } else {
        const ultimoHijo = escaneoActual.length > 0 ? escaneoActual[escaneoActual.length - 1].hijo : '';
        if (ultimoHijo) {
            contadorHijo = escaneoActual
                .filter(i => i.hijo === ultimoHijo)
                .reduce((sum, i) => sum + (i.cant || 0), 0);
        }
    }
    document.getElementById('contadorUnidades').innerHTML = `<i class="fas fa-calculator"></i> ${contadorHijo}`;
    actualizarStatsEscaneo();
}

function actualizarStatsEscaneo() {
    const depositosHijosUnicos = new Set(escaneoActual.map(item => item.hijo).filter(Boolean)).size;
    const totalArticulos = escaneoActual.reduce((sum, i) => sum + (i.cant || 0), 0);

    document.getElementById('statsDh').textContent = depositosHijosUnicos;
    document.getElementById('statsArt').textContent = totalArticulos;
}

function eliminarEscaneo(i) {
    if (confirm('¿Eliminar registro?')) {
        escaneoActual.splice(i, 1);
        actualizarDetalle();
    }
}

function setCursorRojo() {
    const input = document.getElementById(modoEscaneo === 'CON_DP' ? 'depositoHijo' : 'depositoUnico');
    if (input) {
        input.classList.add('active-focus');
        input.focus();
        setTimeout(() => input.classList.remove('active-focus'), 1000);
    }
}

function extraerPadreDeHijo(hijo) {
    return hijo?.length >= 9 ? hijo.substring(0, 9) : hijo;
}

function limpiarCamposEscaneo() {
    if (modoEscaneo === 'CON_DP') {
        // Solo limpiar y enfocar el UPC para seguir escaneando el siguiente código
        const upcInput = document.getElementById('codigoUPC');
        upcInput.value = '';
        upcInput.select();
        upcInput.focus();
    } else {
        document.getElementById('codigoUPC').value = '';
        document.getElementById('codigoUPC').focus();
    }
}

function procesarCampoCompleto() {
    // Esta función ya no es necesaria para el flujo principal de escaneo.
    // El flujo CON DP se maneja via los listeners de input/keypress en setupEventListeners.
    // Solo se mantiene para compatibilidad con el modo SIN DP si se escribe manualmente.
    clearTimeout(timeoutEscaneo);
    timeoutEscaneo = setTimeout(() => {
        if (modoEscaneo === 'SIN_DP') {
            const upc = document.getElementById('codigoUPC')?.value?.trim() || '';
            const deposito = document.getElementById('depositoUnico')?.value?.trim() || '';
            if (deposito && upc) agregarEscaneoManual(deposito, deposito, upc);
            else if (deposito && !upc) document.getElementById('codigoUPC').focus();
        }
    }, 300);
}

function agregarEscaneoManual(padre, hijo, upc) {
    const regexDP = /^[A-Z]\d{2}-\d{3}-[A-Z]$/;
    const regexHijo = /^[A-Z]\d{2}-\d{3}-[A-Z]\d{4}$/;

    if (modoEscaneo === 'CON_DP') {
        if (!regexDP.test(padre)) return showNotification('❌ Formato padre inválido', 'error');
        if (!regexHijo.test(hijo)) return showNotification('❌ Formato hijo inválido', 'error');
    } else {
        if (!regexDP.test(padre) && !regexHijo.test(padre)) {
            return showNotification('❌ Formato depósito inválido', 'error');
        }
    }

    if (!CACHE.indices.habilitadosPorPadre.has(padre)) {
        showNotification('❌ Depósito padre no habilitado', 'error');
        return setCursorRojo();
    }

    // Validar estado del PADRE y del HIJO desde el caché de estado_deposito
    const estadoPadre = CACHE.depositoStatus.get(padre) || 'abierto';
    const estadoHijo  = CACHE.depositoStatus.get(hijo)  || 'abierto';

    // Ambos cerrados
    if (estadoPadre === 'cerrado' && estadoHijo === 'cerrado') {
        showNotification('⛔ Depósitos escaneados — ambos están cerrados. Libérelos primero.', 'error');
        return setCursorRojo();
    }
    // Solo padre cerrado
    if (estadoPadre === 'cerrado') {
        showNotification('🔒 DP cerrado — Libere el depósito padre primero.', 'error');
        return setCursorRojo();
    }
    // Solo hijo cerrado
    if (estadoHijo === 'cerrado') {
        showNotification('🔒 DH cerrado — Libere el depósito hijo primero.', 'error');
        return setCursorRojo();
    }

    const upcData = CACHE.indices.upcPorCodigo.get(upc);
    if (!upcData) return showNotification('❌ UPC no encontrado', 'error');

    const existente = escaneoActual.find(e => e.upc === upc && e.hijo === hijo);
    if (existente) {
        existente.cant++;
        playBeep();
        showNotification('✅ Cantidad incrementada');
    } else {
        escaneoActual.push({ upc, desc: upcData.Descripción || '', cant: 1, padre, hijo });
        playBeep();
        showNotification('✅ Producto agregado');
    }

    actualizarDetalle();
    // Solo limpiar UPC y re-enfocar para escanear el siguiente sin parar
    const upcInput = document.getElementById('codigoUPC');
    if (upcInput) {
        upcInput.value = '';
        upcInput.select();
        upcInput.focus();
    }
}

function agregarEscaneo() {
    const upc = document.getElementById('codigoUPC')?.value?.trim() || '';
    let padre, hijo;

    if (modoEscaneo === 'CON_DP') {
        padre = document.getElementById('depositoPadre')?.value?.trim() || '';
        hijo = document.getElementById('depositoHijo')?.value?.trim() || '';
    } else {
        padre = document.getElementById('depositoUnico')?.value?.trim() || '';
        hijo = padre;
    }

    if (!padre || !hijo || !upc) return showNotification('❌ Complete todos los campos', 'error');
    agregarEscaneoManual(padre, hijo, upc);
}

async function guardarYCerrar() {
    if (!escaneoActual.length) return showNotification('❌ No hay productos', 'error');

    const usuario = obtenerUsuarioSistema();
    showLoading("Guardando...");

    try {
        let nuevosEscaneos = [...CACHE.escaneos];

        for (const item of escaneoActual) {
            const { upc, desc, cant, padre, hijo } = item;

            // KEY: Padre + Hijo + UPC — igual al índice
            const existenteIndex = nuevosEscaneos.findIndex(e =>
                e.Padre === padre &&
                e["Número de depósito"] === hijo &&
                e["Código UPC"] === upc &&
                e.Tipo === "conteo"
            );

            const invItem = CACHE.inventario.find(i =>
                i["Código UPC"] === upc &&
                i["Número de depósito"] === hijo &&
                i.Padre === padre
            ) || CACHE.inventario.find(i =>
                i["Código UPC"] === upc &&
                i["Número de depósito"] === hijo
            );

            if (existenteIndex >= 0) {
                nuevosEscaneos[existenteIndex] = {
                    ...nuevosEscaneos[existenteIndex],
                    reconteo: cant,
                    FECHA_HORA_RECONTEO: new Date().toLocaleString(),
                    USUARIO_RECONTEO: usuario
                };
            } else {
                const nuevo = {
                    "Código UPC": upc,
                    "Descripción": desc,
                    "Cantidad": cant,
                    "Padre": padre,
                    "Número de depósito": hijo,
                    "ID ARTICULO": invItem?.["ID ARTICULO"] || '',
                    "USUARIO": usuario,
                    "FECHA Y HORA": new Date().toLocaleString(),
                    "ZONA": invItem?.Zona || 'General',
                    "Familia de proceso de artículo": invItem?.["Familia de proceso de artículo"] || '',
                    "Tipo": "conteo",
                    "reconteo": 0
                };
                nuevosEscaneos.push(nuevo);
            }
        }

        const depositosAActualizar = new Map();
        // Recolectar todos los depósitos (padre e hijo) que participaron en este escaneo
        escaneoActual.forEach(item => {
            depositosAActualizar.set(item.hijo, 'cerrado');
            depositosAActualizar.set(item.padre, 'cerrado');
        });

        // Actualizar el caché local con los nuevos estados
        depositosAActualizar.forEach((estado, dep) => {
            CACHE.depositoStatus.set(dep, estado);
        });

        // Construir el array COMPLETO de estados (todos los existentes + los nuevos/actualizados)
        const todosLosEstados = [];
        CACHE.depositoStatus.forEach((estado, deposito) => {
            todosLosEstados.push({ deposito, estado });
        });

        await database.ref('escaneo').set({});
        await subirEnLotes(nuevosEscaneos, 'escaneo');

        await database.ref('estado_deposito').set({});
        await subirEnLotes(todosLosEstados, 'estado_deposito');

        CACHE.escaneos = nuevosEscaneos;

        construirIndices();
        procesarDatos();

        refrescarPanelActual();
        showNotification(`✅ ${escaneoActual.reduce((sum, i) => sum + i.cant, 0)} unidades guardadas`);

        // Limpiar todo: escaneos, campos, contadores
        escaneoActual = [];
        depositoPadreActual = '';
        document.getElementById('depositoPadre').value = '';
        document.getElementById('depositoHijo').value = '';
        document.getElementById('codigoUPC').value = '';
        document.getElementById('depositoUnico').value = '';
        actualizarDetalle();
        actualizarStatsEscaneo();
        document.getElementById('contadorUnidades').innerHTML = `<i class="fas fa-calculator"></i> 0`;
        document.getElementById('depositoPadre').focus();

    } catch (e) {
        showNotification(`❌ Error: ${e.message}`, 'error');
    } finally {
        hideLoading();
    }
}

async function cerrarDeposito() {
    if (escaneoActual.length && !confirm('¿Cerrar sin guardar?')) return;
    iniciarEscaneo();
    showNotification('✅ Depósito cerrado');
}

// ===== FUNCIONES DROPDOWN FILTROS =====
function toggleFilterDropdown(id) {
    const panel = document.getElementById(id);
    if (!panel) return;
    const isOpen = panel.style.display !== 'none';
    // Cerrar todos primero
    document.querySelectorAll('.filter-dropdown-panel').forEach(p => p.style.display = 'none');
    document.querySelectorAll('.filter-dropdown-toggle i').forEach(i => {
        i.classList.remove('fa-chevron-up');
        i.classList.add('fa-chevron-down');
    });
    if (!isOpen) {
        panel.style.display = 'block';
        const toggle = panel.previousElementSibling;
        if (toggle) {
            const icon = toggle.querySelector('i');
            if (icon) { icon.classList.remove('fa-chevron-down'); icon.classList.add('fa-chevron-up'); }
        }
    }
}

function actualizarDropdownLabel(textareaId, labelId, tipo) {
    const ta = document.getElementById(textareaId);
    const lbl = document.getElementById(labelId);
    if (!ta || !lbl) return;
    const lines = ta.value.split('\n').map(l => l.trim()).filter(Boolean);
    lbl.textContent = lines.length > 0
        ? `${lines.length} ${tipo}(s) seleccionado(s)`
        : 'Pegar depósitos...';
}

window.toggleFilterDropdown = toggleFilterDropdown;
window.actualizarDropdownLabel = actualizarDropdownLabel;

// ===== FILTROS TIPO EXCEL EN CABECERA DE COLUMNA =====
function toggleColFiltro(panelId) {
    const panel = document.getElementById(panelId);
    if (!panel) return;
    // Cerrar todos los otros paneles de columna
    document.querySelectorAll('.col-filter-panel').forEach(p => {
        if (p.id !== panelId) p.style.display = 'none';
    });
    const isOpen = panel.style.display !== 'none';
    panel.style.display = isOpen ? 'none' : 'block';
    if (!isOpen) {
        // Enfocar el textarea cuando se abre
        const ta = panel.querySelector('textarea');
        if (ta) setTimeout(() => ta.focus(), 50);
    }
}

function onColFiltroKeydown(event, panelId) {
    // Enter (sin Shift) → filtrar y cerrar
    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        const panel = document.getElementById(panelId);
        if (panel) panel.style.display = 'none';
        virtualScrolls.liberar?.refresh();
    }
}

// Cerrar paneles de columna al hacer clic fuera
document.addEventListener('click', function(e) {
    if (!e.target.closest('.col-filter-panel') && !e.target.closest('th')) {
        document.querySelectorAll('.col-filter-panel').forEach(p => p.style.display = 'none');
    }
});

window.toggleColFiltro = toggleColFiltro;
window.onColFiltroKeydown = onColFiltroKeydown;


// ===== FUNCIONES DE RESTABLECIMIENTO =====
function cerrarConfigModal() {
    document.getElementById('configModal').classList.remove('active');
}

function cerrarResetModal() {
    document.getElementById('resetModal').classList.remove('active');
}

function actualizarEstadisticasNodos() {
    const stats = document.getElementById('resetStats');
    if (!stats) return;

    const nodos = [
        { label: '📦 Inventario', data: CACHE.inventario },
        { label: '🏢 Depósitos', data: CACHE.depositos },
        { label: '📄 Códigos UPC', data: CACHE.upc },
        { label: '📱 Escaneos', data: CACHE.escaneos },
        { label: '✅ Habilitados', data: CACHE.habilitados },
        { label: '🔓 Estados Dep.', data: Array.from(CACHE.depositoStatus.entries()) }
    ];

    stats.innerHTML = nodos.map(n => `
        <div class="stat-item">
            <div class="stat-label">${n.label}</div>
            <div class="stat-value">${(n.data?.length || 0).toLocaleString()} registros</div>
            <div class="stat-detail">${((JSON.stringify(n.data)?.length || 0) / 1024).toFixed(2)} KB</div>
        </div>
    `).join('');
}

function generarCheckboxesNodos() {
    const container = document.getElementById('nodosCheckboxes');
    if (!container) return;

    const nodos = [
        { id: 'inventario', nombre: '📦 Inventario' },
        { id: 'depositos', nombre: '🏢 Depósitos' },
        { id: 'upc', nombre: '📄 Códigos UPC' },
        { id: 'escaneo', nombre: '📱 Escaneos' },
        { id: 'habilitados', nombre: '✅ Habilitados' },
        { id: 'estado_deposito', nombre: '🔓 Estados Depósitos' }
    ];

    container.innerHTML = nodos.map(n => `
        <label>
            <input type="checkbox" class="nodo-checkbox" value="${n.id}" onchange="actualizarSeleccionNodos()">
            <span style="flex:1;">${n.nombre}</span>
            <span style="font-size:11px;">${n.id === 'estado_deposito' ? CACHE.depositoStatus.size.toLocaleString() : (CACHE[n.id]?.length || 0).toLocaleString()}</span>
        </label>
    `).join('');
}

function seleccionarTodosNodos() {
    document.querySelectorAll('.nodo-checkbox').forEach(cb => cb.checked = true);
    actualizarSeleccionNodos();
}

function deseleccionarTodosNodos() {
    document.querySelectorAll('.nodo-checkbox').forEach(cb => cb.checked = false);
    actualizarSeleccionNodos();
}

function actualizarSeleccionNodos() {
    nodosSeleccionados.clear();
    document.querySelectorAll('.nodo-checkbox:checked').forEach(cb => nodosSeleccionados.add(cb.value));

    const confirmar = document.getElementById('confirmarEliminacion')?.checked || false;
    const btn = document.getElementById('btnEjecutarReset');
    if (btn) {
        btn.disabled = nodosSeleccionados.size === 0 || !confirmar;
        btn.textContent = nodosSeleccionados.size ? `🗑️ ELIMINAR ${nodosSeleccionados.size} NODO${nodosSeleccionados.size > 1 ? 'S' : ''}` : '🗑️ ELIMINAR SELECCIONADOS';
    }
}

function agregarLog(mensaje, tipo = 'info') {
    const logContent = document.getElementById('resetLogContent');
    const logDiv = document.getElementById('resetLog');
    if (logContent && logDiv) {
        logDiv.style.display = 'block';
        const entry = document.createElement('div');
        entry.className = `log-entry log-${tipo}`;
        entry.textContent = `[${new Date().toLocaleTimeString()}] ${mensaje}`;
        logContent.appendChild(entry);
        logDiv.scrollTop = logDiv.scrollHeight;
    }
}

async function ejecutarRestablecimiento() {
    if (nodosSeleccionados.size === 0) return showNotification('❌ Selecciona nodos', 'error');

    const progressContainer = document.getElementById('resetProgressContainer');
    const progressBar = document.getElementById('resetProgressBar');
    const progressText = document.getElementById('resetProgressText');
    const btn = document.getElementById('btnEjecutarReset');

    progressContainer.classList.remove('hidden');
    btn.disabled = true;

    agregarLog(`Iniciando restablecimiento...`, 'info');

    const nodosArray = Array.from(nodosSeleccionados);
    let eliminados = 0, errores = [], registrosEliminados = 0;

    for (let i = 0; i < nodosArray.length; i++) {
        const nodo = nodosArray[i];
        let registros = 0;
        if (nodo === 'estado_deposito') {
            registros = CACHE.depositoStatus.size;
        } else {
            registros = CACHE[nodo]?.length || 0;
        }

        try {
            agregarLog(`Eliminando ${nodo} (${registros.toLocaleString()} registros)...`, 'info');
            await database.ref(nodo).set({});
            if (nodo === 'estado_deposito') {
                CACHE.depositoStatus.clear();
            } else {
                CACHE[nodo] = [];
            }

            if (nodo === 'inventario') {
                CACHE.indices.inventarioPorId.clear();
                CACHE.indices.inventarioPorUPC.clear();
                CACHE.indices.zonas.clear();
                CACHE.indices.pasillos.clear();
                CACHE.indices.pasillosMap.clear();
            } else if (nodo === 'depositos') {
                CACHE.indices.depositosPorPadre.clear();
                CACHE.indices.depositosPorNumero.clear();
            } else if (nodo === 'upc') {
                CACHE.indices.upcPorCodigo.clear();
            } else if (nodo === 'escaneo') {
                CACHE.indices.escaneosPorKey.clear();
                CACHE.indices.escaneosPorDeposito.clear();
            } else if (nodo === 'habilitados') {
                CACHE.indices.habilitadosPorPadre.clear();
            }

            eliminados++;
            registrosEliminados += registros;
            agregarLog(`✅ ${nodo} eliminado`, 'success');
        } catch (error) {
            errores.push(`${nodo}: ${error.message}`);
            agregarLog(`❌ Error: ${error.message}`, 'error');
        }

        const progreso = Math.round(((i + 1) / nodosArray.length) * 100);
        progressBar.style.width = progreso + '%';
        progressText.textContent = progreso + '%';
        await new Promise(r => setTimeout(r, 200));
    }

    if (eliminados > 0) {
        construirIndices();
        procesarDatos();
        refrescarPanelActual();
    }

    agregarLog(`✅ Completado: ${eliminados} nodos, ${registrosEliminados.toLocaleString()} registros`, 'success');
    showNotification(`✅ ${eliminados} nodos eliminados`);

    setTimeout(() => cerrarResetModal(), 2000);
}

// ===== FUNCIÓN PARA REFRESCAR EL PANEL ACTUAL =====
function refrescarPanelActual() {
    if (panelActual === 'panelControl') {
        if (virtualScrolls.inventario) virtualScrolls.inventario.refresh();
        if (virtualScrolls.productividad) virtualScrolls.productividad.refresh();
        if (virtualScrolls.avance) virtualScrolls.avance.refresh();
        actualizarEstadisticas();
    } else if (panelActual === 'operaciones') {
        if (virtualScrolls.depositos) virtualScrolls.depositos.refresh();
        if (virtualScrolls.pendientes) virtualScrolls.pendientes.refresh();
        if (virtualScrolls.liberar) virtualScrolls.liberar.refresh();
        if (virtualScrolls.escaneoTab) virtualScrolls.escaneoTab.refresh();
    }
}

// ===== CARGA INICIAL =====
async function cargarDatosIniciales() {
    showLoading("Cargando datos...");

    try {
        const [inv, dep, upc, esc, hab] = await Promise.all([
            obtenerDatos('inventario'),
            obtenerDatos('depositos'),
            obtenerDatos('upc'),
            obtenerDatos('escaneo'),
            obtenerDatos('habilitados')
        ]);

        CACHE.inventario = inv;
        CACHE.depositos = dep;
        CACHE.upc = upc;
        CACHE.escaneos = esc;
        CACHE.habilitados = hab;

        await cargarEstadosDepositos();

        construirIndices();
        procesarDatos();
        iniciarEscaneo();

        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('modo') && urlParams.get('modo') === 'menu') {
            const panel = urlParams.get('panel') || 'panelControl';
            panelActual = panel;
            abrirMenu();
        } else {
            const menuGuardado = sessionStorage.getItem('menuActivo');
            const panelGuardado = sessionStorage.getItem('panelActual');

            if (menuGuardado === 'true' && panelGuardado) {
                panelActual = panelGuardado;
                abrirMenu();
            }
        }

        showNotification(`✅ Datos cargados: ${CACHE.inventario.length} registros`);
    } catch (error) {
        console.error('Error:', error);
        showNotification('❌ Error al cargar datos', 'error');
    } finally {
        hideLoading();
    }
}

// ===== EVENT LISTENERS =====
function setupEventListeners() {
    document.getElementById('menuBtn')?.addEventListener('click', solicitarPasswordMenu);
    document.getElementById('refreshBtn')?.addEventListener('click', cargarDatosIniciales);
    document.getElementById('menuCloseBtn')?.addEventListener('click', cerrarMenu);

    document.querySelectorAll('.menu-item').forEach(item => {
        item.addEventListener('click', function() {
            const menu = this.dataset.menu;
            if (menu) {
                cargarPanelEnContenido(menu);
            }
        });
    });

    document.getElementById('closeConfigModal')?.addEventListener('click', cerrarConfigModal);
    document.getElementById('closeResetModal')?.addEventListener('click', cerrarResetModal);

    // ===== FLUJO CON DP: Padre → Hijo → UPC (sin parar) =====
    document.getElementById('depositoPadre')?.addEventListener('input', async function(e) {
        const valor = e.target.value.trim();
        depositoPadreActual = valor;
        // Al completar el padre (9 chars: A01-005-A), recargar estados frescos y mover cursor al hijo
        if (valor.length >= 9) {
            // Recargar estados de depositos desde Firebase para tener datos frescos
            await cargarEstadosDepositos();
            document.getElementById('depositoHijo').value = '';
            document.getElementById('depositoHijo').focus();
        }
    });

    document.getElementById('depositoHijo')?.addEventListener('input', function(e) {
        const valor = e.target.value.trim();
        // Al completar el hijo (A01-005-A0001 = 13 chars), validar estados y mover al UPC
        if (valor.length >= 13) {
            const padre = document.getElementById('depositoPadre')?.value?.trim() || '';
            const hijo = valor;

            // Validar habilitado
            if (padre && !CACHE.indices.habilitadosPorPadre.has(padre)) {
                showNotification('❌ Depósito padre no habilitado', 'error');
                setCursorRojo();
                return;
            }

            const estadoPadre = padre ? (CACHE.depositoStatus.get(padre) || 'abierto') : 'abierto';
            const estadoHijo  = CACHE.depositoStatus.get(hijo) || 'abierto';

            if (estadoPadre === 'cerrado' && estadoHijo === 'cerrado') {
                showNotification('⛔ Depósitos escaneados — ambos cerrados. Libérelos primero.', 'error');
                setCursorRojo();
                return;
            }
            if (estadoPadre === 'cerrado') {
                showNotification('🔒 DP cerrado — Libere el depósito padre primero.', 'error');
                setCursorRojo();
                return;
            }
            if (estadoHijo === 'cerrado') {
                showNotification('🔒 DH cerrado — Libere el depósito hijo primero.', 'error');
                setCursorRojo();
                return;
            }

            document.getElementById('codigoUPC').value = '';
            document.getElementById('codigoUPC').focus();
        }
    });

    document.getElementById('depositoHijo')?.addEventListener('keypress', e => {
        if (e.key === 'Enter') {
            document.getElementById('codigoUPC').value = '';
            document.getElementById('codigoUPC').focus();
        }
    });

    // SIN_DP: al completar el depósito único (9 chars: A01-005-A), recargar estados y mover al UPC
    document.getElementById('depositoUnico')?.addEventListener('input', async function(e) {
        const valor = e.target.value.trim();
        if (valor.length >= 9) {
            await cargarEstadosDepositos();
            document.getElementById('codigoUPC').value = '';
            document.getElementById('codigoUPC').focus();
        }
    });

    document.getElementById('depositoUnico')?.addEventListener('keypress', e => {
        if (e.key === 'Enter') {
            document.getElementById('codigoUPC').value = '';
            document.getElementById('codigoUPC')?.focus();
        }
    });

    // UPC: disparar escaneo automáticamente por longitud (sin Enter)
    // Los UPC con 13 dígitos (EAN-13), o los que empiezan con 19 (longitud variable) se disparan al alcanzar longitud >= 13
    document.getElementById('codigoUPC')?.addEventListener('input', function(e) {
        const upc = e.target.value.trim();
        if (upc.length >= 13) {
            clearTimeout(timeoutEscaneo);
            timeoutEscaneo = setTimeout(() => agregarEscaneo(), 80);
        }
    });

    document.getElementById('codigoUPC')?.addEventListener('keypress', e => {
        if (e.key === 'Enter') {
            clearTimeout(timeoutEscaneo);
            agregarEscaneo();
        }
    });

    document.addEventListener('datosCargados', () => {
        refrescarPanelActual();
    });
}

// ===== EXPORTAR FUNCIONES GLOBALES =====
window.App = {
    toggleModoEscaneo,
    iniciarEscaneo,
    agregarEscaneo,
    eliminarEscaneo,
    guardarYCerrar,
    cerrarDeposito,

    activarReconteo: () => {
        if (!document.querySelector('.reporte-checkbox:checked')?.length) {
            return showNotification('❌ Seleccione registros', 'error');
        }
        showNotification('✅ RECONTEO ACTIVADO');
    },
    exportarExcel,
    toggleReporteSelectAll: (cb) => {
        document.querySelectorAll('.reporte-checkbox').forEach(c => c.checked = cb.checked);
    },

    guardarHabilitados,

    // ── Función interna reutilizable para liberar una lista de depósitos ──
    _liberarLista: async function(depositos, label) {
        if (!depositos.length) return showNotification(`❌ No hay depósitos ${label} visibles para liberar`, 'error');
        if (!confirm(`¿Liberar ${depositos.length} depósito(s) ${label}?`)) return;

        showLoading(`Liberando ${label}...`);
        try {
            depositos.forEach(dep => CACHE.depositoStatus.set(dep, 'abierto'));
            const todosLosEstados = [];
            CACHE.depositoStatus.forEach((estado, deposito) => {
                todosLosEstados.push({ deposito, estado });
            });
            await database.ref('estado_deposito').set({});
            await subirEnLotes(todosLosEstados, 'estado_deposito');
            procesarDatos();
            refrescarPanelActual();
            showNotification(`✅ ${depositos.length} depósito(s) ${label} liberados`);
        } catch (e) {
            showNotification(`❌ Error: ${e.message}`, 'error');
        } finally {
            hideLoading();
        }
    },

    // LIB DP → libera todos los depósitos PADRE únicos de las filas visibles filtradas
    liberarDP: async function() {
        const visibles = obtenerFilasVisiblesLiberar();
        // Obtener padres únicos de las filas visibles
        const padresUnicos = [...new Set(visibles.map(item => item.padre).filter(Boolean))];
        await window.App._liberarLista(padresUnicos, 'PADRE');
    },

    // LIB DH → libera todos los depósitos HIJO (deposito) de las filas visibles filtradas
    // Valida que el par (padre, hijo) realmente corresponda a un escaneo real
    liberarDH: async function() {
        const visibles = obtenerFilasVisiblesLiberar();
        // Solo hijos cuyo par padre-hijo existe en escaneos reales
        const hijosValidos = visibles
            .filter(item => {
                // Verificar que este deposito hijo pertenece al padre con el que está relacionado en escaneo
                const existeEnEscaneo = CACHE.escaneos.some(e =>
                    e && e["Número de depósito"] === item.deposito && e.Padre === item.padre
                );
                return existeEnEscaneo;
            })
            .map(item => item.deposito)
            .filter(Boolean);
        const hijosUnicos = [...new Set(hijosValidos)];
        await window.App._liberarLista(hijosUnicos, 'HIJO');
    },

    liberarMasivo: async function() {
        // Mantener compatibilidad — libera todos los visibles (padre + hijo)
        const visibles = obtenerFilasVisiblesLiberar();
        const todos = [...new Set(visibles.flatMap(item => [item.padre, item.deposito]).filter(Boolean))];
        await window.App._liberarLista(todos, '');
    },

    liberarDeposito: async (dep) => {
        if (!dep || !confirm(`¿Liberar depósito ${dep}?`)) return;
        await window.App._liberarLista([dep], '');
    },

    subirInventario,
    subirDepositos,
    subirUPC,
    previewCSV
};

function limpiarFiltrosLiberar() {
    ['filtroPadresList','filtroHijosList','filtroPasilloLiberar','filtroZonaLiberar','filtroEstadoPadreLiberar','filtroEstadoHijoLiberar'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    document.querySelectorAll('.col-filter-panel').forEach(p => p.style.display = 'none');
    virtualScrolls.liberar?.refresh();
}
window.limpiarFiltrosLiberar = limpiarFiltrosLiberar;
window.seleccionarTodosNodos = seleccionarTodosNodos;
window.deseleccionarTodosNodos = deseleccionarTodosNodos;
window.actualizarSeleccionNodos = actualizarSeleccionNodos;
window.ejecutarRestablecimiento = ejecutarRestablecimiento;
window.cerrarResetModal = cerrarResetModal;
window.cerrarPasswordModal = cerrarPasswordModal;
window.verificarPasswordMenu = verificarPasswordMenu;

document.addEventListener('DOMContentLoaded', () => {
    setupEventListeners();
    cargarDatosIniciales();
});