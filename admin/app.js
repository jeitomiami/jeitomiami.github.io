/* ============================================================================
   JEITO MIAMI · Sistema interno · app.js
   Versión: ver APP_VERSION (subir en CADA entrega; ver docs/).

   Cómo está organizado este archivo:
     1. Constantes y estado en memoria
     2. Utilidades (fechas, texto, toasts)
     3. Conexión a Supabase, login y perfil
     4. Candado de versión (no guardar con un app.js viejo)
     5. Capa de datos (lectura y guardado por tabla)
     6. Interfaz: esqueleto, Acta de clientes, ficha, Administración
     7. Arranque
   ========================================================================== */
(function () {
  "use strict";

  /* ==========================================================================
     1. CONSTANTES Y ESTADO
     ========================================================================== */
  const APP_VERSION = "1.16.0";

  // Seguridad de la sesión
  const PASSWORD_MIN = 8;                       // largo mínimo de contraseña
  const IDLE_MS = 8 * 60 * 60 * 1000;           // se cierra sola tras 8 h sin uso
  const IDLE_WARN_MS = 5 * 60 * 1000;           // aviso 5 min antes
  const IDLE_KEY = "jm_last_activity";          // compartido entre pestañas

  const ROLES = {
    direccion:           "Dirección",
    ventas:              "Ventas",
    operaciones:         "Operaciones",
    operador_financiero: "Op. financiero",
    chofer:              "Chofer"
  };
  // Quién puede hacer qué en la interfaz. (La base tiene las mismas reglas en
  // RLS: aunque alguien toque el JavaScript, la base no lo deja.)
  const CAN = {
    verClientes:     ["direccion", "ventas", "operaciones", "operador_financiero"],
    editarClientes:  ["direccion", "ventas", "operaciones"],
    verProveedores:  ["direccion", "operaciones", "operador_financiero"],
    editarProveedores: ["direccion", "operaciones"],
    verItinerarios:  ["direccion", "ventas", "operaciones", "operador_financiero"],
    editarItinerarios: ["direccion", "ventas", "operaciones"],
    verCostos:       ["direccion", "operaciones", "operador_financiero"],
    verLogistica:    ["direccion", "operaciones", "operador_financiero"],
    editarLogistica: ["direccion", "operaciones"],
    verFinanzas:     ["direccion", "operador_financiero"],
    editarFinanzas:  ["direccion"],
    verEstadisticas: ["direccion"],
    admin:           ["direccion"]
  };

  const LEAD_STATUS = {
    ingreso:     "Ingreso",
    pendiente:   "Pendiente",
    seguimiento: "Seguimiento",
    cerrado:     "Cerrado",
    no_cerrado:  "No cerrado"
  };
  const NO_CLOSE_REASONS = ["Precio", "Cambió de destino", "Sin respuesta", "Fechas", "Otro"];
  const SOURCES = ["Instagram", "WhatsApp directo", "Indicación", "Web", "TikTok", "Agencia asociada", "Otro"];

  // País de origen → idioma del itinerario (se puede cambiar a mano en la ficha).
  const LANGS = { pt: "Português", es: "Español", en: "English" };
  const LANG_PT = ["BR", "PT", "AO", "MZ", "CV", "GW", "ST", "TL"];
  const LANG_ES = ["AR", "BO", "CL", "CO", "CR", "CU", "DO", "EC", "SV", "GQ", "GT", "HN", "MX", "NI", "PA", "PY", "PE", "PR", "ES", "UY", "VE"];
  const COUNTRIES_TOP = ["BR", "AR", "UY", "CL", "PY", "CO", "PE", "MX", "ES", "PT", "US"];
  const COUNTRIES_ALL = ("AF AL DE AD AO AG SA DZ AR AM AU AT AZ BS BD BB BH BE BZ BJ BY BO BA BW BR BN BG BF BI BT CV KH CM CA QA TD CL CN CY CO KM CG CD KP KR CI CR HR CU DK DM EC EG SV AE ER SK SI ES US EE SZ ET PH FI FJ FR GA GM GE GH GD GR GT GN GQ GW GY HT HN HK HU IN ID IQ IR IE IS IL IT JM JP JO KZ KE KG KI KW LA LS LV LB LR LY LI LT LU MO MK MG MY MW MV ML MT MA MH MU MR MX FM MD MC MN ME MZ MM NA NR NP NI NE NG NO NZ OM NL PK PW PS PA PG PY PE PL PT PR GB CF CZ DO RW RO RU WS KN SM VC LC ST SN RS SC SL SG SY SO LK ZA SD SS SE CH SR TH TW TZ TJ TL TG TO TT TN TM TR TV UA UG UY UZ VU VA VE VN YE DJ ZM ZW").split(" ");
  const _regionNames = (() => { try { return new Intl.DisplayNames(["es"], { type: "region" }); } catch (e) { return null; } })();
  function countryName(code) { if (!code) return ""; try { return (_regionNames && _regionNames.of(code)) || code; } catch (e) { return code; } }
  function langForCountry(code) { return LANG_PT.includes(code) ? "pt" : LANG_ES.includes(code) ? "es" : "en"; }
  function countryOptions() {
    const byName = (a, b) => countryName(a).localeCompare(countryName(b), "es");
    const rest = COUNTRIES_ALL.filter(c => !COUNTRIES_TOP.includes(c)).sort(byName);
    return { top: COUNTRIES_TOP.map(c => ({ v: c, l: countryName(c) })), rest: rest.map(c => ({ v: c, l: countryName(c) })) };
  }

  const state = {
    supabase: null,
    session: null,
    me: null,            // fila de app_users del usuario logueado
    users: [],           // app_users (para elegir vendedor)
    settings: {},        // {key: value}
    zones: [], serviceTypes: [], paymentMethods: [],
    clients: [],         // fichas cargadas (sin borradas salvo que se pida)
    view: "acta",
    filters: { q: "", period: "", seller: "", status: "", showDeleted: false },      // el Acta arranca mostrando todo
    drawer: null,        // {client, tab, loadedUpdatedAt, events}
    cat: null,           // proveedores, servicios, ofertas y valores (se carga al entrar a Proveedores)
    prov: { tab: "prov", edit: null, dirty: false, q: "", month: currentPeriod(), showOff: false },
    logi: { tab: "board", range: "todo", day: null, month: null, jobs: [], expenses: [], expFilter: "", acctDriver: "" },
    fleet: null,         // choferes y vehículos
    stats: { year: null, basis: "venta", tab: "ven", d: null, table: false },
    fin: { month: null, tab: "res", S: null, moves: [], q: "", cobF: "due", movG: "", movAcc: "", movAll: "", open: null },
    driver: null,        // si quien entró es un chofer: {home, tab, day}
    itin: { clientId: null, baseId: null, versions: [], work: null, recover: null, dirty: false, token: null, list: null, filters: { q: "", status: "" }, catCache: {}, trfCache: {} },
    modal: null,
    codeStale: false,    // hay una versión más nueva publicada
    remoteVersion: null,
    sync: { status: "ok", text: "" },
    loginNote: "",       // aviso en la pantalla de login (ej. sesión cerrada por inactividad)
    weakPassword: false, // entró con una contraseña de menos de PASSWORD_MIN
    versionTimer: null
  };

  /* ==========================================================================
     2. UTILIDADES
     ========================================================================== */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function pad(n) { return String(n).padStart(2, "0"); }
  function currentPeriod() { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1); }
  function periodOf(iso) { const d = new Date(iso); return d.getFullYear() + "-" + pad(d.getMonth() + 1); }
  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  function periodLabel(p) { if (!p) return "Todo"; const [y, m] = p.split("-"); return MESES[+m - 1] + " " + y; }
  function fmtDateTime(iso) { if (!iso) return ""; const d = new Date(iso); return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function fmtDateLong(iso) { if (!iso) return ""; const d = new Date(iso); return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function fmtDate(ymd) { if (!ymd) return "—"; const [y, m, d] = ymd.split("-"); return d + "/" + m; }
  function ago(iso) {
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return "hace " + s + " s";
    if (s < 3600) return "hace " + Math.round(s / 60) + " min";
    if (s < 86400) return "hace " + Math.round(s / 3600) + " h";
    return "hace " + Math.round(s / 86400) + " días";
  }
  function fullName(c) { return ((c.first_name || "") + " " + (c.last_name || "")).trim(); }
  function userName(id) { const u = state.users.find(u => u.id === id); return u ? u.display_name : (id ? "—" : "—"); }
  function initials(name) { return (name || "?").split(/\s+/).map(p => p[0]).join("").slice(0, 2).toUpperCase(); }
  function cmpVersion(a, b) {        // devuelve >0 si a es más nueva que b
    const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
    for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
    return 0;
  }
  function toast(msg, kind) {
    const t = document.createElement("div");
    t.className = "toast " + (kind || "");
    t.textContent = msg;
    $("#toasts").appendChild(t);
    setTimeout(() => t.remove(), kind === "bad" ? 7000 : 3500);
  }
  function setSync(status, text) { state.sync = { status, text }; const el = $("#syncBox"); if (el) el.outerHTML = syncHTML(); }
  function syncHTML() {
    const s = state.sync;
    const txt = s.text || (s.status === "ok" ? "Conectado" : s.status === "busy" ? "Guardando…" : "Sin conexión");
    return `<div class="sync ${s.status === "ok" ? "" : s.status}" id="syncBox"><i></i>${esc(txt)}</div>`;
  }
  function explainError(err) {
    // Traduce los errores de Supabase a algo que se entienda
    const m = (err && (err.message || err.error_description || err.msg)) || String(err);
    if (/row-level security|permission denied/i.test(m)) return "Tu usuario no tiene permiso para hacer esto.";
    if (/Failed to fetch|NetworkError|network/i.test(m)) return "No hay conexión con la base. Revisá internet y volvé a intentar.";
    if (/Invalid login credentials/i.test(m)) return "Usuario o contraseña incorrectos.";
    if (/duplicate key.*username/i.test(m)) return "Ya existe un usuario con ese nombre.";
    if (/already registered/i.test(m)) return "Ya existe un usuario con ese nombre.";
    if (/Password should be|at least \d+ characters/i.test(m)) return "La contraseña tiene que tener al menos " + PASSWORD_MIN + " caracteres.";
    if (/departure/i.test(m)) return "La fecha de salida no puede ser anterior a la de llegada.";
    return m;
  }

  /* ==========================================================================
     3. SUPABASE, LOGIN Y PERFIL
     ========================================================================== */
  function configOk() {
    const c = window.JEITO_CONFIG || {};
    return c.SUPABASE_URL && c.SUPABASE_ANON_KEY && !/PEGAR_ACA/.test(c.SUPABASE_URL + c.SUPABASE_ANON_KEY);
  }
  function emailFor(username) {
    const raw = String(username || "").trim().toLowerCase();
    if (raw.includes("@")) return raw;            // si escriben el mail completo, se usa tal cual
    const dom = (window.JEITO_CONFIG && window.JEITO_CONFIG.AUTH_EMAIL_DOMAIN) || "jeitomiami.app";
    return cleanUsername(username) + "@" + dom;
  }
  // Acepta la URL aunque se haya pegado con /rest/v1/ o barras al final.
  function cleanUrl(u) { return String(u || "").trim().replace(/\/+(rest\/v1|auth\/v1)?\/*$/i, ""); }
  function cleanUsername(u) { return String(u || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, ""); }

  async function login(username, password) {
    const { error } = await state.supabase.auth.signInWithPassword({ email: emailFor(username), password });
    if (error) throw error;
  }
  async function logout(note) {
    state.loginNote = typeof note === "string" ? note : "";
    state.weakPassword = false; hideIdleWarn();
    flushDraft(); try { localStorage.removeItem("jm_preview"); } catch (e) { }
    await state.supabase.auth.signOut();
    if (state.driver) clearInterval(state.driver.timer);
    state.session = null; state.me = null; state.clients = []; state.cat = null; state.driver = null; state.fleet = null;
    Object.assign(state.itin, { clientId: null, list: null, dirty: false, work: null, versions: [], recover: null, token: null, catCache: {}, trfCache: {} });
    render();
  }
  async function loadProfile() {
    const { data, error } = await state.supabase.from("app_users").select("*").eq("id", state.session.user.id).maybeSingle();
    if (error) throw error;
    state.me = (data && data.id) ? data : null;   // null = existe en Auth pero no está activo (RLS no lo deja verse)
  }
  function can(action) { return !!state.me && CAN[action].includes(state.me.role); }

  /* ==========================================================================
     4. CANDADO DE VERSIÓN
     Cada app.js trae APP_VERSION. En la base, settings.app_version dice cuál
     es la última publicada. Si la de esta pestaña es más vieja, no se guarda
     nada hasta recargar. Se revisa al entrar, antes de cada guardado y cada
     60 segundos.
     ========================================================================== */
  async function checkVersion() {
    const { data, error } = await state.supabase.from("settings").select("value").eq("key", "app_version").maybeSingle();
    if (error || !data) return true;            // si no se puede leer, no bloquea (se avisa en el guardado si falla)
    state.remoteVersion = data.value;
    const stale = cmpVersion(data.value, APP_VERSION) > 0;
    if (stale !== state.codeStale) { state.codeStale = stale; renderBanner(); renderUpdateBar(); }
    return !stale;
  }
  // ¿Ya se subió un app.js más nuevo a la página? (se mira el index.html publicado, sin caché)
  async function checkNewCode() {
    if (!/^https?:/.test(location.protocol)) return;
    try {
      const r = await fetch(location.pathname + "?_chk=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return;
      const m = (await r.text()).match(/app\.js\?v=(\d+\.\d+\.\d+)/);
      if (m && cmpVersion(m[1], APP_VERSION) > 0 && m[1] !== state.newCode) { state.newCode = m[1]; renderUpdateBar(); }
    } catch (e) { }
  }
  function hasUnsaved() { return !!((state.itin && state.itin.dirty) || (state.prov && state.prov.dirty)); }
  // recarga trayendo los archivos nuevos (cambia la dirección para que el navegador no use la copia vieja)
  function hardReload() {
    const v = state.newCode || state.remoteVersion || String(Date.now());
    const q = new URLSearchParams(location.search); q.set("_v", v);
    location.replace(location.pathname + "?" + q.toString() + location.hash);
  }
  function renderUpdateBar() {
    const nv = [state.newCode, state.codeStale ? state.remoteVersion : null].filter(Boolean).sort((a, b) => cmpVersion(b, a))[0];
    let w = $("#updBar");
    if (!nv || (!state.codeStale && state.updSnooze && Date.now() < state.updSnooze)) { if (w) w.remove(); return; }
    if (!w) { w = document.createElement("div"); w.id = "updBar"; w.className = "upd-bar"; w.setAttribute("role", "alert"); document.body.appendChild(w); }
    w.innerHTML = `<div class="upd-ic" aria-hidden="true">↻</div>
      <div class="upd-tx"><b>Hay una versión nueva del sistema (${esc(nv)})</b>
        <span>${state.codeStale ? "Hasta que actualices, esta pestaña <b>no puede guardar</b>." : "Actualizá para ver las mejoras."}${hasUnsaved() ? " Primero guardá lo que estás cargando." : ""}</span></div>
      <div class="upd-acts">${state.codeStale ? "" : `<button type="button" class="btn sm ghost" data-upd="later">Más tarde</button>`}<button type="button" class="btn sm primary" data-upd="now">Actualizar</button></div>`;
    w.onclick = e => {
      const b = e.target.closest("[data-upd]"); if (!b) return;
      if (b.dataset.upd === "later") { state.updSnooze = Date.now() + 15 * 60000; w.remove(); return; }
      if (hasUnsaved() && !confirm("Tenés cambios sin guardar. Si actualizás ahora se pierden. ¿Actualizar igual?")) return;
      hardReload();
    };
  }
  function startUpdateWatch() {
    if (state.updWired) return; state.updWired = true;
    // al volver a la pestaña se limpia la dirección y se revisa si hay versión nueva
    if (new URLSearchParams(location.search).has("_v")) { const q = new URLSearchParams(location.search); q.delete("_v"); history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash); }
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkNewCode(); if (state.me) checkVersion(); } });
    setInterval(() => { if (!document.hidden) checkNewCode(); }, 3 * 60000);
    setTimeout(checkNewCode, 5000);
  }
  async function assertCanSave() {
    if (!(await checkVersion())) {
      throw new Error("Hay una versión más nueva del sistema (" + state.remoteVersion + "). Recargá la página para actualizar y volvé a intentar.");
    }
  }

  /* ==========================================================================
     5. CAPA DE DATOS
     ========================================================================== */
  const db = {
    async loadBase() {
      const sb = state.supabase;
      const [users, settings, zones, types, methods] = await Promise.all([
        sb.from("app_users").select("*").order("display_name"),
        sb.from("settings").select("*"),
        sb.from("zones").select("*").order("sort_order"),
        sb.from("service_types").select("*").order("sort_order"),
        sb.from("payment_methods").select("*").order("sort_order")
      ]);
      for (const r of [users, settings, zones, types, methods]) if (r.error) throw r.error;
      state.users = users.data || [];
      state.settings = {}; (settings.data || []).forEach(s => { state.settings[s.key] = s.value; });
      state.zones = zones.data || []; state.serviceTypes = types.data || []; state.paymentMethods = methods.data || [];
      if (state.settings.app_version) { state.remoteVersion = state.settings.app_version; state.codeStale = cmpVersion(state.remoteVersion, APP_VERSION) > 0; }
    },
    async loadClients() {
      const { data, error } = await state.supabase.from("clients").select("*").order("created_at", { ascending: false }).limit(2000);
      if (error) throw error;
      state.clients = data || [];
    },
    async createClient(fields) {
      await assertCanSave();
      const { data, error } = await state.supabase.from("clients").insert(fields).select().single();
      if (error) throw error;
      return data;
    },
    // Guardado con candado optimista: solo pisa si la fila en la nube sigue
    // siendo la misma que se leyó (updated_at igual). Si otra persona la
    // cambió en el medio, no se guarda y se avisa.
    async updateClient(id, loadedUpdatedAt, patch) {
      await assertCanSave();
      const { data, error } = await state.supabase.from("clients").update(patch).eq("id", id).eq("updated_at", loadedUpdatedAt).select();
      if (error) throw error;
      if (!data || !data.length) {
        const err = new Error("CONFLICTO"); err.conflict = true; throw err;
      }
      return data[0];
    },
    async fetchClient(id) {
      const { data, error } = await state.supabase.from("clients").select("*").eq("id", id).single();
      if (error) throw error;
      return data;
    },
    async clientEvents(id) {
      const { data, error } = await state.supabase.from("client_events").select("*").eq("client_id", id).order("at", { ascending: false }).limit(200);
      if (error) throw error;
      return data || [];
    },
    async upsertConfig(table, row) {
      await assertCanSave();
      const q = row.id ? state.supabase.from(table).update(row).eq("id", row.id).select() : state.supabase.from(table).insert(row).select();
      const { data, error } = await q;
      if (error) throw error;
      return data[0];
    },
    async setSetting(key, value) {
      await assertCanSave();
      const { error } = await state.supabase.from("settings").update({ value }).eq("key", key);
      if (error) throw error;
      state.settings[key] = value;
    },
    async updateUser(id, patch) {
      await assertCanSave();
      const { data, error } = await state.supabase.from("app_users").update(patch).eq("id", id).select();
      if (error) throw error;
      if (!data || !data.length) throw new Error("No se pudo guardar el usuario (¿tenés permiso?).");
      return data[0];
    },
    // Crear un usuario: se usa una conexión aparte y descartable para
    // registrarlo, así la sesión de dirección no se toca. El usuario nace
    // inactivo (lo decide la base) y acá mismo se activa.
    async createUser({ username, display_name, role, password }) {
      if (String(password || "").length < PASSWORD_MIN) throw new Error("La contraseña tiene que tener al menos " + PASSWORD_MIN + " caracteres.");
      await assertCanSave();
      const c = window.JEITO_CONFIG;
      const tmp = window.supabase.createClient(cleanUrl(c.SUPABASE_URL), c.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
      const { data, error } = await tmp.auth.signUp({ email: emailFor(username), password, options: { data: { username: cleanUsername(username), display_name, role } } });
      if (error) throw error;
      const newId = data.user && data.user.id;
      if (!newId) throw new Error("Supabase no devolvió el usuario nuevo. Revisá que en Authentication esté desactivado 'Confirm email'.");
      try { await tmp.auth.signOut(); } catch (e) { /* no importa */ }
      // activar + asegurar rol (por si el metadata no llegó)
      let ok = false;
      for (let i = 0; i < 6 && !ok; i++) {          // el trigger de la base tarda un instante
        const { data: rows } = await state.supabase.from("app_users").update({ active: true, role, display_name }).eq("id", newId).select();
        ok = rows && rows.length > 0;
        if (!ok) await new Promise(r => setTimeout(r, 500));
      }
      if (!ok) throw new Error("El usuario se creó pero no se pudo activar. Activalo desde la lista (botón Activar).");
    },
    async changeMyPassword(password) {
      const { error } = await state.supabase.auth.updateUser({ password });
      if (error) throw error;
    },
    async backups() {
      const { data, error } = await state.supabase.from("backups").select("id, taken_at, taken_by, note, size_bytes").order("taken_at", { ascending: false }).limit(50);
      if (error) throw error;
      return data || [];
    },
    async takeBackup() {
      const { data, error } = await state.supabase.rpc("take_backup", { p_note: "manual" });
      if (error) throw error;
      return data;
    },
    async restoreBackup(id) {
      await assertCanSave();
      const { data, error } = await state.supabase.rpc("restore_backup", { p_id: id });
      if (error) throw error;
      return data;
    },
    async backupPayload(id) {
      const { data, error } = await state.supabase.from("backups").select("payload").eq("id", id).single();
      if (error) throw error;
      return data.payload;
    },
    async ledgerCount() {
      const { count, error } = await state.supabase.from("money_ledger").select("id", { count: "exact", head: true });
      if (error) return null;
      return count;
    }
  };

  /* ==========================================================================
     6. INTERFAZ
     ========================================================================== */
  function render() {
    const app = $("#app");
    if (!configOk()) {
      app.innerHTML = `<div class="splash"><div class="box"><h3>Falta configurar la conexión</h3><p>Abrí <code>config.js</code> y pegá la URL y la anon key del proyecto de Supabase (ver GUIA-INSTALACION.md, paso 3).</p></div></div>`;
      return;
    }
    if (!state.session) { app.innerHTML = loginHTML(); wireLogin(); return; }
    if (!state.me && state.driver) { renderDriver(); return; }
    if (!state.me) { app.innerHTML = noAccessHTML(); wireNoAccess(); return; }
    app.innerHTML = shellHTML();
    wireShell();
    renderView();
  }

  /* ---------- login ---------- */
  function logoSVG(w) {
    return `<svg width="${w}" height="${Math.round(w * 0.4)}" viewBox="0 0 300 120" aria-label="Jeito Miami"><text x="150" y="70" text-anchor="middle" font-family="Inter,sans-serif" font-weight="700" font-size="58" fill="#001E48" letter-spacing="2">JEI<tspan fill="#E4B472">TO</tspan></text><text x="150" y="100" text-anchor="middle" font-family="Inter,sans-serif" font-weight="500" font-size="15" fill="#E4B472" letter-spacing="9">MIAMI</text></svg>`;
  }
  function loginHTML() {
    return `<div class="login"><form class="login-card" id="loginForm">
      <div class="logo">${logoSVG(150)}</div>
      <h1>Ingresar al sistema</h1>
      <p class="sub">Usuario y contraseña de Jeito Miami</p>
      <div id="loginErr">${state.loginNote ? `<div class="infomsg">${esc(state.loginNote)}</div>` : ""}</div>
      <div class="field"><label>Usuario</label><input name="u" autocomplete="username" autofocus placeholder="tu.usuario" required></div>
      <div class="field"><label>Contraseña</label><input name="p" type="password" autocomplete="current-password" required></div>
      <button class="btn primary block" type="submit">Entrar</button>
      <div class="foot">¿Olvidaste la contraseña? Pedísela a dirección. · v${APP_VERSION}</div>
    </form></div>`;
  }
  function wireLogin() {
    $("#loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target; const btn = $("button", f); btn.disabled = true; $("#loginErr").innerHTML = "";
      try {
        state.weakPassword = f.p.value.length < PASSWORD_MIN;
        state.loginNote = "";
        touchActivity(true);
        await login(f.u.value, f.p.value);
      } catch (err) {
        $("#loginErr").innerHTML = `<div class="err">${esc(explainError(err))}</div>`;
        btn.disabled = false;
      }
    });
  }
  function noAccessHTML() {
    return `<div class="splash"><div class="box"><h3>Tu usuario todavía no está habilitado</h3><p>Existe, pero dirección tiene que activarlo y darle un rol. Avisale y volvé a entrar.</p><button class="btn" id="btnOut">Salir</button></div></div>`;
  }
  function wireNoAccess() { $("#btnOut").addEventListener("click", () => logout()); }

  /* ---------- esqueleto ---------- */
  const NAV = [
    { group: "Comercial" },
    { id: "acta", label: "Acta de clientes", icon: "M4 5h16v14H4z M8 9h8M8 13h5", need: "verClientes" },
    { id: "itin", label: "Itinerarios", icon: "M4 6h16M4 12h16M4 18h10", need: "verItinerarios" },
    { id: "banco", label: "Banco de reservas", icon: "M3 4h18v16H3z M8 2v4M16 2v4M3 10h18", soon: "etapa 6" },
    { group: "Operaciones" },
    { id: "logi", label: "Logística", icon: "M3 7h13l3 4h2v6H3z", need: "verLogistica" },
    { id: "chof", label: "Choferes y flota", icon: "M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8z M4 20c0-4 4-6 8-6s8 2 8 6", need: "verLogistica" },
    { id: "prov", label: "Proveedores", icon: "M4 4h16v16H4z M4 9h16M9 9v11", need: "verProveedores" },
    { group: "Dinero" },
    { id: "fin", label: "Finanzas", icon: "M3 6h18v12H3z M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z", need: "verFinanzas" },
    { id: "stats", label: "Estadísticas", icon: "M5 20V10M12 20V4M19 20v-7", need: "verEstadisticas" },
    { group: "Sistema" },
    { id: "admin", label: "Administración", icon: "M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z M12 2v3M12 19v3M2 12h3M19 12h3", need: "admin" }
  ];
  const TITLES = { acta: "Acta de clientes", itin: "Itinerarios", prov: "Proveedores y servicios", logi: "Logística", chof: "Choferes y flota", fin: "Finanzas", stats: "Estadísticas", admin: "Administración", perfil: "Mi usuario" };

  function shellHTML() {
    const nav = NAV.map(n => {
      if (n.group) return `<div class="group">${n.group}</div>`;
      const icon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="17" height="17"><path d="${n.icon}"/></svg>`;
      if (n.soon) return `<a class="soon">${icon}${n.label}<span class="tag">${n.soon}</span></a>`;
      if (n.need && !can(n.need)) return "";
      return `<a data-view="${n.id}" class="${state.view === n.id ? "on" : ""}">${icon}${n.label}${n.id === "fin" && state.finPending ? `<span class="dot" title="Hay un cierre esperando tu aprobación"></span>` : ""}</a>`;
    }).join("");
    return `<div class="shell">
      <aside class="side">
        <div class="brand"><svg width="34" height="34" viewBox="0 0 34 34"><circle cx="17" cy="17" r="16" fill="#E4B472"/><text x="17" y="22" text-anchor="middle" font-family="Inter,sans-serif" font-weight="700" font-size="14" fill="#001E48">JM</text></svg><div><b>Jeito Miami</b><small>Sistema interno</small></div></div>
        <nav id="nav">${nav}</nav>
        <div class="me"><div class="av">${esc(initials(state.me.display_name))}</div><div><b>${esc(state.me.display_name)}</b><small>${esc(ROLES[state.me.role] || state.me.role)} · <a data-view="perfil" style="color:inherit;cursor:pointer">mi usuario</a></small></div><button id="btnLogout" title="Salir">Salir</button></div>
      </aside>
      <div class="main">
        <div id="banner"></div>
        <div class="topbar"><h2 id="pageTitle">${esc(TITLES[state.view] || "")}</h2><span class="ver">v${APP_VERSION}</span>${syncHTML()}</div>
        <div class="content" id="content"></div>
      </div>
    </div>`;
  }
  function wireShell() {
    $("#app").addEventListener("click", (e) => {
      const a = e.target.closest("[data-view]");
      if (a) { e.preventDefault(); goView(a.dataset.view); }
    });
    $("#btnLogout").addEventListener("click", () => logout());
    renderBanner();
  }
  function goView(v) {
    if (state.view === "itin" && state.itin.clientId) { flushDraft(); state.itin.clientId = null; state.itin.dirty = false; }   // los cambios quedan como borrador
    state.view = v; state.drawer = null;
    $$("#nav a[data-view]").forEach(a => a.classList.toggle("on", a.dataset.view === v));
    $("#pageTitle").textContent = TITLES[v] || "";
    renderView();
  }
  function renderBanner() {
    const el = $("#banner"); if (!el) return;
    if (!state.codeStale && state.weakPassword) {
      el.innerHTML = `<div class="banner">🔒 Tu contraseña tiene menos de ${PASSWORD_MIN} caracteres. Por seguridad, cambiala por una más larga. <button class="btn sm primary" data-view="perfil">Cambiarla ahora</button></div>`;
      return;
    }
    el.innerHTML = "";      // la versión nueva se avisa con el cartel flotante (renderUpdateBar)
  }
  async function renderView() {
    const c = $("#content"); if (!c) return;
    if (state.view === "acta") return renderActa();
    if (state.view === "admin") return renderAdmin();
    if (state.view === "prov") return renderProv();
    if (state.view === "itin") return renderItin();
    if (state.view === "logi") return renderLogi();
    if (state.view === "chof") return renderFleet();
    if (state.view === "fin") return renderFin();
    if (state.view === "stats") return renderStats();
    if (state.view === "perfil") return renderPerfil();
    c.innerHTML = `<div class="placeholder"><b>En construcción</b></div>`;
  }

  /* ==========================================================================
     6a. ACTA DE CLIENTES
     ========================================================================== */
  function visibleClients() {
    const f = state.filters; const q = f.q.trim().toLowerCase();
    return state.clients.filter(c => {
      if (!f.showDeleted && c.deleted_at) return false;
      if (f.period && periodOf(c.created_at) !== f.period) return false;
      if (f.seller && c.seller_id !== f.seller) return false;
      if (f.status && c.lead_status !== f.status) return false;
      if (q && !(fullName(c).toLowerCase().includes(q) || String(c.number).includes(q) || countryName(c.origin_country).toLowerCase().includes(q))) return false;
      return true;
    });
  }
  function kpisFor(period) {
    const inPeriod = c => !c.deleted_at && (!period || periodOf(c.created_at) === period);
    const rows = state.clients.filter(inPeriod);
    const closed = rows.filter(c => c.lead_status === "cerrado");
    const pax = closed.reduce((a, c) => a + (c.adults || 0) + (c.minors || 0), 0);
    const bySeller = {};
    rows.forEach(c => { const k = c.seller_id || "sin"; bySeller[k] = bySeller[k] || { n: 0, closed: 0, pax: 0 }; bySeller[k].n++; if (c.lead_status === "cerrado") { bySeller[k].closed++; bySeller[k].pax += (c.adults || 0) + (c.minors || 0); } });
    let best = null; Object.entries(bySeller).forEach(([k, v]) => { if (k !== "sin" && (!best || v.closed > best.v.closed)) best = { k, v }; });
    const seg = rows.filter(c => c.lead_status === "seguimiento");
    const stale = seg.filter(c => Date.now() - new Date(c.status_changed_at).getTime() > 3 * 86400000).length;
    return { total: rows.length, closed: closed.length, pct: rows.length ? Math.round(closed.length * 100 / rows.length) : 0, seg: seg.length, stale, pax, adults: closed.reduce((a, c) => a + (c.adults || 0), 0), minors: closed.reduce((a, c) => a + (c.minors || 0), 0), best, bySeller };
  }
  function periodsAvailable() {
    const set = new Set(state.clients.map(c => periodOf(c.created_at))); set.add(currentPeriod());
    return Array.from(set).sort().reverse();
  }

  function renderActa() {
    const f = state.filters, k = kpisFor(f.period), rows = visibleClients();
    const sellers = state.users.filter(u => u.active && ["direccion", "ventas", "operaciones"].includes(u.role));
    const c = $("#content");
    c.innerHTML = `
      <div class="kpis">
        <div class="kpi gold"><small>Ingresados</small><b>${k.total}</b><span>${f.period ? esc(periodLabel(f.period)) : "todos los meses"}</span></div>
        <div class="kpi"><small>Cerrados</small><b>${k.closed}</b><span>${k.pct}% de cierre</span></div>
        <div class="kpi"><small>En seguimiento</small><b>${k.seg}</b><span>${k.stale ? k.stale + " sin novedades hace +3 días" : "al día"}</span></div>
        <div class="kpi"><small>Pasajeros vendidos</small><b>${k.pax}</b><span>${k.adults} adultos · ${k.minors} menores</span></div>
        <div class="kpi"><small>Mejor vendedor</small><b>${k.best ? esc(userName(k.best.k)) : "—"}</b><span>${k.best ? k.best.v.closed + " cierres · " + Math.round(k.best.v.closed * 100 / k.best.v.n) + "%" : "sin cierres"}</span></div>
      </div>
      <div class="toolbar">
        <input class="grow" id="fQ" placeholder="Buscar por nombre, número o país…" value="${esc(f.q)}">
        <select id="fPeriod"><option value="">Todo</option>${periodsAvailable().map(p => `<option value="${p}" ${p === f.period ? "selected" : ""}>${esc(periodLabel(p))}</option>`).join("")}</select>
        <select id="fSeller"><option value="">Todos los vendedores</option>${sellers.map(u => `<option value="${u.id}" ${u.id === f.seller ? "selected" : ""}>${esc(u.display_name)}</option>`).join("")}</select>
        <div class="chips" id="fStatus"><span class="chip ${!f.status ? "on" : ""}" data-s="">Todos</span>${Object.entries(LEAD_STATUS).map(([k, v]) => `<span class="chip ${f.status === k ? "on" : ""}" data-s="${k}">${v}</span>`).join("")}</div>
        ${state.clients.some(x => x.deleted_at) ? `<label class="toggle"><input type="checkbox" id="fDeleted" ${f.showDeleted ? "checked" : ""}> ver borrados</label>` : ""}
        ${can("editarClientes") ? `<button class="btn gold" id="btnNew">+ Nuevo cliente</button>` : ""}
      </div>
      <div class="card">
        <div class="tablewrap"><table>
          <thead><tr><th>Nº</th><th>Ingreso</th><th>Cliente</th><th>Pax</th><th>Viaje</th><th>País · medio</th><th>Vendedor</th><th>Estado</th></tr></thead>
          <tbody>${rows.length ? rows.map(rowHTML).join("") : `<tr><td colspan="8" class="empty">No hay clientes con estos filtros.</td></tr>`}</tbody>
        </table></div>
        <div class="tfoot">Mostrando ${rows.length} de ${state.clients.filter(c => f.showDeleted || !c.deleted_at).length} · ordenado por ingreso <button class="btn sm" id="btnExport">Exportar a Excel</button></div>
      </div>`;
    // eventos
    $("#fQ").addEventListener("input", e => { f.q = e.target.value; refreshTable(); });
    $("#fPeriod").addEventListener("change", e => { f.period = e.target.value; renderActa(); });
    $("#fSeller").addEventListener("change", e => { f.seller = e.target.value; refreshTable(); });
    if ($("#fDeleted")) $("#fDeleted").addEventListener("change", e => { f.showDeleted = e.target.checked; refreshTable(); });
    $("#fStatus").addEventListener("click", e => { const ch = e.target.closest(".chip"); if (!ch) return; f.status = ch.dataset.s; $$("#fStatus .chip").forEach(x => x.classList.toggle("on", x === ch)); refreshTable(); });
    $("#btnExport").addEventListener("click", exportCSV);
    if ($("#btnNew")) $("#btnNew").addEventListener("click", () => openDrawer(null));
    c.querySelector("tbody").addEventListener("click", e => { const tr = e.target.closest("tr.row"); if (tr) openDrawer(state.clients.find(x => x.id === tr.dataset.id)); });
  }
  function refreshTable() {
    const rows = visibleClients(); const tb = $("#content tbody");
    if (tb) tb.innerHTML = rows.length ? rows.map(rowHTML).join("") : `<tr><td colspan="8" class="empty">No hay clientes con estos filtros.</td></tr>`;
    const foot = $("#content .tfoot"); if (foot) foot.firstChild.textContent = `Mostrando ${rows.length} de ${state.clients.filter(c => state.filters.showDeleted || !c.deleted_at).length} · ordenado por ingreso `;
  }
  function rowHTML(c) {
    const pax = (c.adults || 0) + (c.minors ? " + " + c.minors : "");
    const viaje = c.arrival ? fmtDate(c.arrival) + " → " + fmtDate(c.departure) : "—";
    return `<tr class="row ${c.deleted_at ? "deleted" : ""}" data-id="${c.id}">
      <td class="num">${c.number}</td><td class="num">${fmtDateTime(c.created_at)}</td>
      <td><span class="name">${esc(fullName(c))}</span>${c.interests ? `<span class="sub">${esc(c.interests)}</span>` : ""}</td>
      <td>${pax}</td><td class="num">${viaje}</td>
      <td>${esc(countryName(c.origin_country) || "—")}${c.lang ? ` <span class="lang">${c.lang.toUpperCase()}</span>` : ""}<span class="sub">${esc(c.source || "")}</span></td>
      <td>${esc(userName(c.seller_id))}</td>
      <td><span class="st ${c.lead_status}">${LEAD_STATUS[c.lead_status] || c.lead_status}</span>${c.lead_status === "no_cerrado" && c.no_close_reason ? `<span class="sub">${esc(c.no_close_reason)}</span>` : ""}</td>
    </tr>`;
  }
  function exportCSV() {
    const rows = visibleClients();
    const head = ["Nº", "Ingreso", "Nombre", "Apellido", "Adultos", "Menores", "Edades menores", "Llegada", "Salida", "País", "Idioma", "Medio", "Qué le interesa", "Vendedor", "Estado", "Motivo no cierre", "Cerrado el", "Observaciones"];
    const lines = [head].concat(rows.map(c => [c.number, fmtDateLong(c.created_at), c.first_name, c.last_name, c.adults, c.minors, c.minors_ages, c.arrival, c.departure, countryName(c.origin_country), LANGS[c.lang] || "", c.source, c.interests, userName(c.seller_id), LEAD_STATUS[c.lead_status], c.no_close_reason, c.closed_at ? fmtDateLong(c.closed_at) : "", c.observations]));
    const csv = "﻿" + lines.map(r => r.map(v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); a.download = "clientes-" + (state.filters.period || "todo") + ".csv"; a.click();
  }

  /* ---------- ficha (drawer) ---------- */
  function openDrawer(client) {
    state.drawer = { client: client ? Object.assign({}, client) : null, tab: "datos", loadedUpdatedAt: client ? client.updated_at : null, events: null, dirty: false };
    renderDrawer();
    if (client) db.clientEvents(client.id).then(ev => { if (state.drawer && state.drawer.client && state.drawer.client.id === client.id) { state.drawer.events = ev; if (state.drawer.tab === "historial") renderDrawerBody(); } }).catch(() => { });
  }
  function closeDrawer(force) {
    if (!force && state.drawer && state.drawer.dirty && !confirm("Hay cambios sin guardar. ¿Cerrar igual?")) return;
    state.drawer = null; const d = $("#drawerRoot"); if (d) d.remove();
  }
  function renderDrawer() {
    let root = $("#drawerRoot");
    if (!root) { root = document.createElement("div"); root.id = "drawerRoot"; document.body.appendChild(root); }
    const d = state.drawer, c = d.client, isNew = !c;
    const editable = can("editarClientes") && !(c && c.deleted_at);
    root.innerHTML = `<div class="overlay" id="ovl"></div>
      <aside class="drawer" role="dialog">
        <header><div><div class="n">${isNew ? "Ficha nueva · el número se asigna al guardar" : `Ficha Nº ${c.number} · ingresó ${fmtDateLong(c.created_at)} · cargó ${esc(userName(c.created_by))}`}</div><h3>${isNew ? "Nuevo cliente" : esc(fullName(c))}${c && c.deleted_at ? ' <span class="st no_cerrado">borrado</span>' : ""}</h3></div><button class="x" id="btnX" title="Cerrar">×</button></header>
        <div class="tabs" id="dTabs"><button data-t="datos" class="${d.tab === "datos" ? "on" : ""}">Datos</button>${isNew ? "" : `<button data-t="itin" class="${d.tab === "itin" ? "on" : ""}">Itinerarios</button><button data-t="cobros" class="${d.tab === "cobros" ? "on" : ""}">Cobros</button><button data-t="historial" class="${d.tab === "historial" ? "on" : ""}">Historial</button>`}</div>
        <div class="body" id="dBody"></div>
        <footer id="dFoot"></footer>
      </aside>`;
    $("#ovl").addEventListener("click", () => closeDrawer());
    $("#btnX").addEventListener("click", () => closeDrawer());
    $("#dTabs").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; d.tab = b.dataset.t; $$("#dTabs button").forEach(x => x.classList.toggle("on", x === b)); renderDrawerBody(); });
    document.addEventListener("keydown", escClose);
    renderDrawerBody();
    void editable;
  }
  function escClose(e) { if (e.key === "Escape") { document.removeEventListener("keydown", escClose); closeDrawer(); } }

  function renderDrawerBody() {
    const d = state.drawer; if (!d) return;
    const c = d.client || {}, isNew = !d.client;
    const editable = can("editarClientes") && !c.deleted_at;
    const body = $("#dBody"), foot = $("#dFoot");
    if (d.tab === "datos") {
      const sellers = state.users.filter(u => u.active && ["direccion", "ventas", "operaciones"].includes(u.role));
      const sel = (name, opts, val, extra) => `<select name="${name}" ${extra || ""} ${editable ? "" : "disabled"}>${opts.map(o => `<option value="${esc(o.v)}" ${o.v === (val || "") ? "selected" : ""}>${esc(o.l)}</option>`).join("")}</select>`;
      const co = countryOptions();
      const inp = (name, val, type, extra) => `<input name="${name}" type="${type || "text"}" value="${esc(val == null ? "" : val)}" ${extra || ""} ${editable ? "" : "disabled"}>`;
      body.innerHTML = `<form id="cForm">
        <div class="sect">Cliente</div>
        <div class="grid2">
          <div class="field"><label>Nombre *</label>${inp("first_name", c.first_name, "text", "required")}</div>
          <div class="field"><label>Apellido</label>${inp("last_name", c.last_name)}</div>
          <div class="field"><label>WhatsApp del cliente</label>${inp("phone", c.phone, "tel", 'placeholder="+55 21 99999-9999" maxlength="30" autocomplete="off"')}<span class="help">Con código de país. Se usa para mandarle los mensajes desde Logística.</span></div>
          <div class="field"><label>País de origen</label><select name="origin_country" id="fCountry" ${editable ? "" : "disabled"}><option value="">—</option><optgroup label="Más frecuentes">${co.top.map(o => `<option value="${o.v}" ${o.v === c.origin_country ? "selected" : ""}>${esc(o.l)}</option>`).join("")}</optgroup><optgroup label="Todos">${co.rest.map(o => `<option value="${o.v}" ${o.v === c.origin_country ? "selected" : ""}>${esc(o.l)}</option>`).join("")}</optgroup></select>${c.origin_city ? `<span class="help">Ciudad cargada antes: ${esc(c.origin_city)}</span>` : ""}</div>
          <div class="field"><label>Idioma del itinerario</label>${sel("lang", Object.entries(LANGS).map(([v, l]) => ({ v, l })), c.lang || "pt", 'id="fLang"')}<span class="help">Se elige solo según el país; se puede cambiar.</span></div>
          <div class="field"><label>¿Cómo llegó?</label>${sel("source", [{ v: "", l: "—" }].concat(SOURCES.map(s => ({ v: s, l: s }))), c.source)}</div>
        </div>
        <div class="sect">Viaje</div>
        <div class="grid3">
          <div class="field"><label>Adultos</label>${inp("adults", c.adults == null ? 2 : c.adults, "number", 'min="0"')}</div>
          <div class="field"><label>Menores</label>${inp("minors", c.minors == null ? 0 : c.minors, "number", 'min="0"')}</div>
          <div class="field"><label>Edades menores</label>${inp("minors_ages", c.minors_ages, "text", 'placeholder="7, 12"')}</div>
          <div class="field"><label>Llegada</label>${inp("arrival", c.arrival, "date")}</div>
          <div class="field"><label>Salida</label>${inp("departure", c.departure, "date")}</div>
        </div>
        <div class="field"><label>Qué le interesa</label>${inp("interests", c.interests, "text", 'placeholder="Parques, compras, Key West…"')}</div>
        <div class="sect">Comercial</div>
        <div class="grid3">
          <div class="field"><label>Vendedor</label>${sel("seller_id", [{ v: "", l: "—" }].concat(sellers.map(u => ({ v: u.id, l: u.display_name }))), c.seller_id || (isNew ? state.me.id : ""))}</div>
          <div class="field"><label>Estado</label>${sel("lead_status", Object.entries(LEAD_STATUS).map(([v, l]) => ({ v, l })), c.lead_status || "ingreso", 'id="fStatusSel"')}</div>
          <div class="field"><label>Motivo de no cierre</label>${sel("no_close_reason", [{ v: "", l: "—" }].concat(NO_CLOSE_REASONS.map(s => ({ v: s, l: s }))), c.no_close_reason, 'id="fReason"')}</div>
        </div>
        <div class="field"><label>Observaciones</label><textarea name="observations" rows="3" ${editable ? "" : "disabled"}>${esc(c.observations || "")}</textarea></div>
        ${c.closed_at ? `<div class="field"><span class="help">Cerrado por primera vez el ${fmtDateLong(c.closed_at)} · último cambio de estado ${fmtDateLong(c.status_changed_at)}</span></div>` : ""}
      </form>`;
      const syncReason = () => { const s = $("#fStatusSel"), r = $("#fReason"); if (s && r) { r.disabled = !editable || s.value !== "no_cerrado"; if (s.value !== "no_cerrado") r.value = ""; } };
      syncReason();
      if ($("#fCountry")) $("#fCountry").addEventListener("change", e => { if (e.target.value) $("#fLang").value = langForCountry(e.target.value); });
      $("#cForm").addEventListener("change", () => { d.dirty = true; syncReason(); });
      $("#cForm").addEventListener("input", () => { d.dirty = true; });
      $("#cForm").addEventListener("submit", e => { e.preventDefault(); saveClient(); });
      foot.innerHTML = `${c.deleted_at && can("editarClientes") ? `<button class="btn ghost" id="btnRestore">Restaurar</button>` : ""}
        <div class="rightside"><button class="btn" id="btnCancel">Cerrar</button>${editable ? `<button class="btn primary" id="btnSave">Guardar</button>` : ""}</div>`;
      $("#btnCancel").addEventListener("click", () => closeDrawer());
      if ($("#btnSave")) $("#btnSave").addEventListener("click", saveClient);
      if ($("#btnRestore")) $("#btnRestore").addEventListener("click", () => softDelete(false));
    } else if (d.tab === "itin") {
      renderClientItinTab(body, d.client);
      foot.innerHTML = `<div class="rightside"><button class="btn" id="btnCancel">Cerrar</button></div>`; $("#btnCancel").addEventListener("click", () => closeDrawer());
    } else if (d.tab === "cobros") {
      body.innerHTML = `<div class="placeholder"><b>Cobros · etapa 5</b>Lo que debe según el itinerario cerrado, lo que pagó (en reales o dólares, con la cotización de ese día) y el saldo. Solo lo ve dirección.</div>`;
      foot.innerHTML = `<div class="rightside"><button class="btn" id="btnCancel">Cerrar</button></div>`; $("#btnCancel").addEventListener("click", () => closeDrawer());
    } else {
      const ev = d.events;
      body.innerHTML = ev == null ? `<div class="empty">Cargando historial…</div>` : ev.length ? `<ul class="list">${ev.map(eventHTML).join("")}</ul><div class="note">Cada cambio lo registra la base de datos sola, con quién y cuándo. Nada se borra de acá.</div>` : `<div class="empty">Sin movimientos.</div>`;
      foot.innerHTML = `<div class="rightside"><button class="btn" id="btnCancel">Cerrar</button></div>`; $("#btnCancel").addEventListener("click", () => closeDrawer());
    }
  }
  const FIELD_LABELS = { phone: "WhatsApp", first_name: "nombre", last_name: "apellido", origin_city: "ciudad", origin_country: "país", lang: "idioma", source: "medio", adults: "adultos", minors: "menores", minors_ages: "edades", arrival: "llegada", departure: "salida", hotel_zone: "hotel/zona", interests: "intereses", seller_id: "vendedor", lead_status: "estado", no_close_reason: "motivo", observations: "observaciones", deleted_at: "borrado" };
  function eventHTML(e) {
    const who = esc(userName(e.by_user));
    let txt;
    if (e.action === "creado") txt = `<b>${who}</b> creó la ficha`;
    else if (e.action === "borrado") txt = `<b>${who}</b> la marcó como borrada`;
    else if (e.action === "restaurado") txt = `<b>${who}</b> la restauró`;
    else {
      const parts = Object.entries(e.detail || {}).filter(([k]) => k !== "restore_backup").map(([k, v]) => {
        const fmt = x => { if (x == null || x === "") return "—"; if (k === "lead_status") return LEAD_STATUS[x] || x; if (k === "seller_id") return userName(x); if (k === "origin_country") return countryName(x); if (k === "lang") return LANGS[x] || x; return String(x); };
        return `${FIELD_LABELS[k] || k}: ${esc(fmt(v.de))} → <b>${esc(fmt(v.a))}</b>`;
      });
      if (e.detail && e.detail.restore_backup) parts.push("restaurado desde el backup " + e.detail.restore_backup);
      txt = `<b>${who}</b> · ${parts.join(" · ") || "modificó la ficha"}`;
    }
    return `<li><div class="grow">${txt}</div><small class="nowrap">${fmtDateLong(e.at)}</small></li>`;
  }
  function readForm() {
    const f = $("#cForm"); const fd = new FormData(f); const o = {};
    for (const [k, v] of fd.entries()) o[k] = typeof v === "string" ? v.trim() : v;
    o.adults = Math.max(0, parseInt(o.adults || "0", 10) || 0);
    o.minors = Math.max(0, parseInt(o.minors || "0", 10) || 0);
    ["origin_country", "source", "minors_ages", "arrival", "departure", "interests", "seller_id", "no_close_reason", "observations", "last_name", "phone"].forEach(k => { if (o[k] === "") o[k] = k === "last_name" ? "" : null; });
    if (o.lead_status !== "no_cerrado") o.no_close_reason = null;
    return o;
  }
  async function saveClient() {
    const d = state.drawer; if (!d) return;
    const form = $("#cForm"); if (!form.reportValidity()) return;
    const fields = readForm();
    if (fields.lead_status === "no_cerrado" && !fields.no_close_reason) { toast("Elegí el motivo de no cierre.", "bad"); return; }
    if (fields.arrival && fields.departure && fields.departure < fields.arrival) { toast("La salida no puede ser antes que la llegada.", "bad"); return; }
    const btn = $("#btnSave"); if (btn) btn.disabled = true; setSync("busy", "Guardando…");
    try {
      let saved;
      if (!d.client) {
        saved = await db.createClient(fields);
        state.clients.unshift(saved);
        toast("Cliente Nº " + saved.number + " creado.", "ok");
      } else {
        // solo mando lo que cambió (regla 3: nadie pisa lo que no editó)
        const patch = {}; Object.keys(fields).forEach(k => { if ((fields[k] == null ? null : fields[k]) !== (d.client[k] == null ? null : d.client[k])) patch[k] = fields[k]; });
        if (!Object.keys(patch).length) { toast("No había cambios."); d.dirty = false; closeDrawer(true); return; }
        saved = await db.updateClient(d.client.id, d.loadedUpdatedAt, patch);
        const i = state.clients.findIndex(x => x.id === saved.id); if (i >= 0) state.clients[i] = saved;
        toast("Guardado.", "ok");
      }
      d.dirty = false; closeDrawer(true); setSync("ok", "Guardado " + ago(new Date().toISOString()));
      if (state.view === "acta") renderActa();
    } catch (err) {
      if (err.conflict) {
        const fresh = await db.fetchClient(d.client.id).catch(() => null);
        if (fresh) { const i = state.clients.findIndex(x => x.id === fresh.id); if (i >= 0) state.clients[i] = fresh; d.client = fresh; d.loadedUpdatedAt = fresh.updated_at; d.dirty = false; renderDrawerBody(); }
        toast("Otra persona modificó esta ficha mientras la editabas. Te muestro la versión actual: volvé a hacer tu cambio.", "bad");
      } else toast(explainError(err), "bad");
      setSync("ok", "");
      if (btn) btn.disabled = false;
    }
  }
  async function softDelete(del) {
    const d = state.drawer; if (!d || !d.client) return;
    if (del && !confirm("¿Marcar la ficha Nº " + d.client.number + " como borrada? Deja de verse en la lista, pero no se pierde.")) return;
    setSync("busy", "Guardando…");
    try {
      const saved = await db.updateClient(d.client.id, d.loadedUpdatedAt, { deleted_at: del ? new Date().toISOString() : null });
      const i = state.clients.findIndex(x => x.id === saved.id); if (i >= 0) state.clients[i] = saved;
      toast(del ? "Ficha marcada como borrada." : "Ficha restaurada.", "ok"); closeDrawer(true); renderActa();
    } catch (err) { toast(err.conflict ? "Otra persona modificó esta ficha. Cerrala y volvé a abrirla." : explainError(err), "bad"); }
    setSync("ok", "");
  }

  /* ==========================================================================
     6a2. PROVEEDORES Y CATÁLOGO DE SERVICIOS
     Proveedor → experiencias que ofrece → valores por mes:
       público (lo que paga el pasajero) y agencia (lo que paga Jeito).
     La misma experiencia (servicio) la pueden ofrecer varios proveedores.
     ========================================================================== */
  function money(n) {
    if (n == null || n === "") return "—";
    return "US$ " + Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 });
  }
  function monthKey(ym) { return ym + "-01"; }                       // "2027-01" → "2027-01-01"
  function numOrNull(v) { const s = String(v == null ? "" : v).trim().replace(",", "."); if (s === "") return null; const n = Number(s); return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN; }
  function sameVal(a, b) {
    const na = a == null || a === "" ? null : a, nb = b == null || b === "" ? null : b;
    if (na === null || nb === null) return na === nb;
    if (typeof na === "number" || typeof nb === "number") return Number(na) === Number(nb);
    return String(na) === String(nb);
  }
  function svcName(s) { return s ? s.name_es : "—"; }
  function provById(id) { return ((state.cat || {}).providers || []).find(p => p.id === id); }
  // horarios sugeridos de un servicio ("HH:MM", ordenados); si tiene uno solo, sale de default_time
  function svcTimes(sv) { if (!sv) return []; const t = (sv.time_options && sv.time_options.length ? sv.time_options : (sv.default_time ? [sv.default_time] : [])).map(x => String(x).slice(0, 5)); return Array.from(new Set(t)).sort(); }
  function timeRow(t, dis) { return `<span class="tm"><input type="time" data-time value="${esc(t || "")}" ${dis} aria-label="Horario">${dis ? "" : `<button type="button" class="tm-x" data-tmdel title="Quitar este horario" aria-label="Quitar este horario">×</button>`}</span>`; }
  function svcById(id) { return ((state.cat || {}).services || []).find(s => s.id === id); }
  function offersOfProvider(pid) { return state.cat.offers.filter(o => o.provider_id === pid); }
  function offersOfService(sid) { return state.cat.offers.filter(o => o.service_id === sid); }
  function priceOf(offerId, ym) { return state.cat.prices.find(p => p.offer_id === offerId && p.month === monthKey(ym)) || null; }
  function margin(pub, ag) { if (pub == null || ag == null) return null; return Number(pub) - Number(ag); }
  function marginHTML(pub, ag) {
    const m = margin(pub, ag); if (m == null) return `<span class="muted">—</span>`;
    const pct = Number(pub) > 0 ? Math.round(m * 100 / Number(pub)) : 0;
    return `<b class="${m < 0 ? "neg" : "pos"}">${money(m)}</b><span class="sub">${pct}%</span>`;
  }
  function typeName(id) { const t = state.serviceTypes.find(x => x.id === id); return t ? t.name : ""; }
  function zoneName(id) { const z = state.zones.find(x => x.id === id); return z ? z.name : ""; }

  Object.assign(db, {
    async loadCatalog() {
      const sb = state.supabase;
      const [p, s, o, pr, ti, tr, tp, dr] = await Promise.all([
        sb.from("providers").select("*").order("name"),
        sb.from("services").select("*").order("name_es"),
        sb.from("provider_services").select("*"),
        sb.from("offer_prices").select("*"),
        sb.from("vehicle_tiers").select("*").order("pax_from"),
        sb.from("transfers").select("*").order("name_es"),
        sb.from("transfer_prices").select("*"),
        sb.from("driver_rates").select("*")
      ]);
      for (const r of [p, s, o, pr]) if (r.error) throw r.error;
      const ok = r => (r.error ? [] : r.data || []);     // si todavía no se corrió el SQL de traslados, sigue andando
      state.cat = { providers: p.data || [], services: s.data || [], offers: o.data || [], prices: pr.data || [], tiers: ok(ti), transfers: ok(tr), tprices: ok(tp), drates: ok(dr) };
    },
    // Guarda UNA fila: si es nueva la crea; si existe manda solo los campos que
    // cambiaron, con candado (updated_at = el que leí). Regla 3.
    async saveRow(table, orig, fields) {
      await assertCanSave();
      if (!orig) {
        const { data, error } = await state.supabase.from(table).insert(fields).select().single();
        if (error) throw error;
        return data;
      }
      const patch = {}; Object.keys(fields).forEach(k => { if (!sameVal(fields[k], orig[k])) patch[k] = fields[k]; });
      if (!Object.keys(patch).length) return orig;
      const { data, error } = await state.supabase.from(table).update(patch).eq("id", orig.id).eq("updated_at", orig.updated_at).select();
      if (error) throw error;
      if (!data || !data.length) { const err = new Error("CONFLICTO"); err.conflict = true; throw err; }
      return data[0];
    },
    async auditFor(col, id) {
      const { data, error } = await state.supabase.from("audit_events").select("*").eq(col, id).order("at", { ascending: false }).limit(80);
      if (error) throw error;
      return data || [];
    },
    async rpcRead(fn, args) {
      const { data, error } = await state.supabase.rpc(fn, args);
      if (error) throw error;
      return data || [];
    },
    async restoreCatalog(id) {
      const { data, error } = await state.supabase.rpc("restore_catalog", { p_id: id });
      if (error) throw error;
      return data;
    }
  });

  function catError(err) {
    if (err && err.conflict) return "Otra persona cambió esto mientras lo editabas. Te muestro lo actual: volvé a hacer tu cambio.";
    const m = (err && err.message) || "";
    if (/providers_name_uq/.test(m)) return "Ya existe un proveedor con ese nombre.";
    if (/services_name_uq/.test(m)) return "Ya existe un servicio con ese nombre.";
    if (/provider_services_provider_id_service_id/.test(m)) return "Ese proveedor ya ofrece esa experiencia.";
    if (/default_time|time_options/.test(m)) return "Cada horario tiene que ser HH:MM (por ejemplo 08:30), hasta 8 horarios.";
    return explainError(err);
  }

  /* ---------- pantalla: arriba el formulario (nuevo / editar), abajo la lista ---------- */
  async function renderProv() {
    const c = $("#content");
    if (!can("verProveedores")) { c.innerHTML = `<div class="placeholder"><b>Sin acceso</b>Proveedores lo ven dirección, operaciones y op. financiero.</div>`; return; }
    const P = state.prov;
    if (!state.cat) {
      c.innerHTML = `<div class="empty">Cargando proveedores…</div>`;
      try { await db.loadCatalog(); } catch (err) { c.innerHTML = `<div class="placeholder"><b>No se pudo cargar</b>${esc(explainError(err))}<br><br>¿Ya se corrió el SQL de Proveedores en Supabase?</div>`; return; }
      if (state.view !== "prov") return;
    }
    const isProv = P.tab === "prov", isTrf = P.tab === "trf", ed = can("editarProveedores");
    const nOffers = state.cat.offers.filter(o => o.active && (svcById(o.service_id) || {}).active !== false).length;
    const H = { prov: ["Proveedores", "Las empresas que hacen las excursiones, con sus datos de pago.", "proveedor"],
                svc: ["Servicios", "Cada servicio con su proveedor y los valores del mes: público (lo que paga el pasajero) y agencia (lo que paga Jeito).", "servicio"],
                trf: ["Traslados", "Los hacen nuestros choferes. Precio por traslado según cuántos pasajeros van, por mes. En el itinerario se puede cambiar a mano.", "traslado"] }[P.tab];
    c.innerHTML = `
      <div class="subtabs" id="pvTabs"><button data-t="prov" class="${isProv ? "on" : ""}">Proveedores <span>${state.cat.providers.filter(x => x.active).length}</span></button><button data-t="svc" class="${P.tab === "svc" ? "on" : ""}">Servicios <span>${nOffers}</span></button><button data-t="trf" class="${isTrf ? "on" : ""}">Traslados <span>${state.cat.transfers.filter(x => x.active && !x.service_id).length}</span></button></div>
      <div class="pv-head"><div><h3>${H[0]}</h3><small>${H[1]}${isTrf ? ` · Tramos: <b>${esc(tiersActive().map(tierLabel).join(" · ") || "sin cargar")}</b>` : ""}</small></div>
        <div class="pv-head-btns">${ed && isTrf ? `<button class="btn" id="pvTiers">Tramos de pasajeros</button>` : ""}${ed ? `<button class="btn gold" id="pvNew">+ Nuevo ${H[2]}</button>` : ""}</div></div>
      <div id="pvDetail"></div>
      <div class="card" id="pvList"></div>`;
    $("#pvTabs").addEventListener("click", e => {
      const b = e.target.closest("button[data-t]"); if (!b || b.dataset.t === P.tab) return;
      if (P.dirty && !confirm("Hay cambios sin guardar en el formulario. ¿Salir igual?")) return;
      P.tab = b.dataset.t; P.edit = null; P.dirty = false; P.q = ""; renderProv();
    });
    if ($("#pvNew")) $("#pvNew").addEventListener("click", () => openForm("new"));
    if ($("#pvTiers")) $("#pvTiers").addEventListener("click", tiersModal);
    renderPvDetail(); renderPvList();
  }
  function openForm(id) {
    const P = state.prov;
    if (P.dirty && P.edit !== id && !confirm("Hay cambios sin guardar en el formulario. ¿Descartarlos?")) return;
    P.edit = id; P.dirty = false; renderPvDetail(); renderPvList();
    const el = $("#pvDetail"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    const first = el && el.querySelector("input:not([disabled]), select:not([disabled])"); if (first && id === "new") setTimeout(() => first.focus(), 250);
  }
  function closeForm() {
    const P = state.prov;
    if (P.dirty && !confirm("Hay cambios sin guardar. ¿Cerrar igual?")) return;
    P.edit = null; P.dirty = false; renderPvDetail(); renderPvList();
  }
  function renderPvDetail() {
    const P = state.prov, el = $("#pvDetail"); if (!el) return;
    if (!P.edit) { el.innerHTML = ""; return; }
    if (P.dirty && el.firstChild) return;            // no borrar lo que se está escribiendo
    if (P.tab === "prov") providerForm(el); else if (P.tab === "trf") transferForm(el); else serviceForm(el);
  }
  function wireDirty(form) {
    const P = state.prov;
    form.addEventListener("input", () => { P.dirty = true; });
    form.addEventListener("change", () => { P.dirty = true; });
  }

  /* ---------- lista de abajo ---------- */
  function renderPvList() {
    const P = state.prov, el = $("#pvList"); if (!el) return;
    const isProv = P.tab === "prov", isTrf = P.tab === "trf";
    const q = P.q.trim().toLowerCase();
    let body, count;
    if (isTrf) { const r = renderTrfList(q); body = r.body; count = r.count; }
    else if (isProv) {
      const rows = state.cat.providers.filter(x => P.showOff || x.active).filter(x => !q || [x.name, x.payment_method, x.conditions].join(" ").toLowerCase().includes(q));
      count = rows.length;
      body = `<table><thead><tr><th>Proveedor</th><th>Moneda</th><th>Forma de pago</th><th>Condiciones</th><th class="r">Servicios</th></tr></thead><tbody>${rows.map(x => {
        const n = offersOfProvider(x.id).filter(o => o.active).length;
        return `<tr class="row ${x.id === P.edit ? "sel" : ""} ${x.active ? "" : "off"}" data-id="${x.id}"><td><span class="name">${esc(x.name)}</span>${x.active ? "" : '<span class="sub">inactivo</span>'}</td><td>${x.currency}</td><td>${esc(x.payment_method || "—")}</td><td class="clip">${esc(x.conditions || "—")}</td><td class="r">${n}</td></tr>`;
      }).join("") || `<tr><td colspan="5" class="empty">${q ? "Nada coincide con la búsqueda." : "Todavía no hay proveedores. Tocá “+ Nuevo proveedor”."}</td></tr>`}</tbody></table>`;
    } else {
      const rows = state.cat.offers.map(o => ({ o, s: svcById(o.service_id), p: provById(o.provider_id) }))
        .filter(r => r.s && r.p && (P.showOff || (r.o.active && r.s.active)))
        .filter(r => !q || [r.s.name_es, r.s.name_pt, r.s.name_en, r.p.name].join(" ").toLowerCase().includes(q))
        .sort((a, b) => a.s.name_es.localeCompare(b.s.name_es, "es") || a.p.name.localeCompare(b.p.name, "es"));
      count = rows.length;
      body = `<table class="money"><thead><tr><th rowspan="2">Servicio</th><th rowspan="2">Proveedor</th><th colspan="2" class="c">Valor público</th><th colspan="2" class="c">Valor agencia</th><th rowspan="2" class="r">Ganancia<br>por adulto</th><th rowspan="2"></th></tr>
        <tr><th class="r">Adulto</th><th class="r">Menor</th><th class="r">Adulto</th><th class="r">Menor</th></tr></thead><tbody>${rows.map(({ o, s, p }) => {
          const pr = priceOf(o.id, P.month), miss = missingFor(s);
          return `<tr class="row ${o.id === P.edit ? "sel" : ""} ${o.active && s.active ? "" : "off"}" data-id="${o.id}"><td><span class="name">${esc(s.name_es)}</span>${miss.length ? `<span class="sub warn">falta: ${esc(miss.join(", "))}</span>` : ""}${o.active ? "" : '<span class="sub">ya no lo ofrece</span>'}</td><td>${esc(p.name)}</td>
            ${pr ? `<td class="r">${money(pr.public_adult)}</td><td class="r">${money(pr.public_minor)}</td><td class="r">${money(pr.agency_adult)}</td><td class="r">${money(pr.agency_minor)}</td><td class="r">${marginHTML(pr.public_adult, pr.agency_adult)}</td>` : `<td colspan="5" class="c"><span class="sub warn" style="display:inline">sin valores en ${esc(periodLabel(P.month))}</span></td>`}
            <td class="r"><button class="btn sm" data-act="months">Meses</button></td></tr>`;
        }).join("") || `<tr><td colspan="8" class="empty">${q ? "Nada coincide con la búsqueda." : state.cat.providers.some(x => x.active) ? "Todavía no hay servicios. Tocá “+ Nuevo servicio”." : "Primero cargá un proveedor en la pestaña Proveedores."}</td></tr>`}</tbody></table>`;
    }
    el.innerHTML = `<div class="pv-tools"><input id="pvQ" placeholder="${isProv ? "Buscar proveedor…" : isTrf ? "Buscar traslado…" : "Buscar servicio o proveedor…"}" value="${esc(P.q)}">
        ${isProv ? "" : `<label class="pv-month">Valores de <input type="month" id="pvMonth" value="${P.month}"></label>`}
        <label class="toggle"><input type="checkbox" id="pvOff" ${P.showOff ? "checked" : ""}> ver inactivos</label></div>
      <div class="tablewrap">${body}</div>
      <div class="tfoot">${count} ${isProv ? (count === 1 ? "proveedor" : "proveedores") : isTrf ? (count === 1 ? "traslado" : "traslados") : (count === 1 ? "servicio" : "servicios")} · tocá un renglón para ${can("editarProveedores") ? "editarlo" : "ver el detalle"}</div>`;
    $("#pvQ").addEventListener("input", e => { P.q = e.target.value; const pos = e.target.selectionStart; renderPvList(); const i = $("#pvQ"); i.focus(); i.setSelectionRange(pos, pos); });
    $("#pvOff").addEventListener("change", e => { P.showOff = e.target.checked; renderPvList(); });
    if ($("#pvMonth")) $("#pvMonth").addEventListener("change", e => { if (!e.target.value) return; P.month = e.target.value; renderPvList(); if (P.edit && !P.dirty) renderPvDetail(); });
    el.querySelector("tbody").addEventListener("click", e => {
      const tr = e.target.closest("tr[data-id]"); if (!tr) return;
      if (e.target.closest("button[data-act=months]")) { if (P.tab === "trf") trfMonthsModal(trfById(tr.dataset.id)); else pricesModal(state.cat.offers.find(o => o.id === tr.dataset.id)); return; }
      openForm(tr.dataset.id);
    });
  }
  function missingFor(s) {
    const m = [];
    if (!s.name_pt) m.push("nombre PT"); if (!s.name_en) m.push("nombre EN");
    if (!s.service_type_id) m.push("tipo"); if (!s.zone_id) m.push("zona");
    return m;
  }

  /* ---------- formulario de proveedor ---------- */
  function providerForm(el) {
    const P = state.prov, isNew = P.edit === "new";
    const p = isNew ? null : provById(P.edit); if (!isNew && !p) { P.edit = null; el.innerHTML = ""; return; }
    const ed = can("editarProveedores"), dis = ed ? "" : "disabled";
    const v = p || { currency: "USD", active: true };
    const methods = Array.from(new Set(state.paymentMethods.map(m => m.name).concat(["Zelle", "Transferencia bancaria", "Efectivo", "Tarjeta", "Pix"])));
    const nSvc = isNew ? 0 : offersOfProvider(p.id).filter(o => o.active).length;
    el.innerHTML = `<div class="card form-card"><h3 class="t">${isNew ? "Nuevo proveedor" : esc(p.name)}${!isNew && !p.active ? ' <span class="st no_cerrado">inactivo</span>' : ""}<button class="x" type="button" id="pfClose" title="Cerrar">×</button></h3>
      <form id="provForm" class="pad">
        <div class="grid2">
          <div class="field"><label>Nombre de la empresa *</label><input name="name" required value="${esc(v.name || "")}" ${dis} placeholder="Ej.: Everglades Holiday Park"></div>
          <div class="field"><label>Moneda en que cobra</label><select name="currency" ${dis}><option value="USD" ${v.currency === "USD" ? "selected" : ""}>Dólares (USD)</option><option value="BRL" ${v.currency === "BRL" ? "selected" : ""}>Reales (BRL)</option></select></div>
          <div class="field"><label>Forma de pago</label><input name="payment_method" list="pmList" value="${esc(v.payment_method || "")}" ${dis} placeholder="Zelle, transferencia…"><datalist id="pmList">${methods.map(m => `<option value="${esc(m)}">`).join("")}</datalist></div>
          <div class="field"><label>Datos de pago</label><input name="payment_details" value="${esc(v.payment_details || "")}" ${dis} placeholder="Banco, cuenta, mail de Zelle…"></div>
        </div>
        <div class="grid2">
          <div class="field"><label>Condiciones</label><textarea name="conditions" rows="2" ${dis} placeholder="Seña, cancelación, plazo de pago…">${esc(v.conditions || "")}</textarea></div>
          <div class="field"><label>Notas internas</label><textarea name="notes" rows="2" ${dis}>${esc(v.notes || "")}</textarea></div>
        </div>
        ${isNew ? "" : `<div class="meta">Último cambio: ${esc(userName(p.updated_by))} · ${fmtDateLong(p.updated_at)} · ${nSvc} servicio${nSvc === 1 ? "" : "s"} <button type="button" class="linkbtn" id="pfSvcs">ver sus servicios</button> · <button type="button" class="linkbtn" id="pfHist">ver historial</button></div>`}
        <div class="acts">${ed && !isNew ? `<button type="button" class="btn ghost ${p.active ? "danger" : ""}" id="provToggle">${p.active ? "Desactivar" : "Volver a activar"}</button>` : ""}<span class="grow"></span><button type="button" class="btn" id="pfCancel">${ed ? "Cancelar" : "Cerrar"}</button>${ed ? `<button class="btn primary" type="submit">${isNew ? "Crear proveedor" : "Guardar"}</button>` : ""}</div>
      </form><div id="pfHistBox"></div></div>`;
    const form = $("#provForm"); wireDirty(form);
    $("#pfClose").addEventListener("click", closeForm); $("#pfCancel").addEventListener("click", closeForm);
    if ($("#pfSvcs")) $("#pfSvcs").addEventListener("click", () => { if (P.dirty && !confirm("Hay cambios sin guardar. ¿Salir igual?")) return; P.tab = "svc"; P.edit = null; P.dirty = false; P.q = p.name; renderProv(); });
    if ($("#pfHist")) $("#pfHist").addEventListener("click", () => { $("#pfHistBox").className = "hist"; showHistory("#pfHistBox", "provider_id", p.id); });
    if (!ed) return;
    form.addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target, t = k => f[k].value.trim() || null;
      const fields = { name: f.name.value.trim(), currency: f.currency.value, payment_method: t("payment_method"), payment_details: t("payment_details"), conditions: t("conditions"), notes: t("notes") };
      await saveAndRefresh(async () => { await db.saveRow("providers", p, fields); }, isNew ? "Proveedor creado." : "Guardado.", true);
    });
    if ($("#provToggle")) $("#provToggle").addEventListener("click", async () => {
      if (p.active && !confirm("¿Desactivar " + p.name + "? No se borra nada: deja de aparecer para armar itinerarios nuevos.")) return;
      await saveAndRefresh(async () => { await db.saveRow("providers", p, { active: !p.active }); }, p.active ? "Proveedor desactivado." : "Proveedor activado.", true);
    });
  }

  /* ---------- formulario de servicio (siempre con su proveedor) ---------- */
  /* ---------- foto del servicio / traslado (la ve el cliente en su itinerario) ----------
     Se achica en el navegador (máx. 1400 px, JPG) antes de subirla: carga rápido en el
     celular del cliente y no viaja la foto original con sus datos internos (GPS, cámara). */
  function photoBoxHTML(url, ed) {
    return `<div class="photo-box" id="phBox"><span id="phPrev">${url ? `<img src="${esc(url)}" alt="">` : `<span class="ph-empty">sin foto</span>`}</span>
      <div class="grow"><b>Foto para el cliente</b><small>La ve al lado del servicio en su itinerario. JPG o PNG; la achicamos sola.</small><small id="phState"></small></div>
      ${ed ? `<label class="btn sm" for="phFile">${url ? "Cambiar foto" : "Elegir foto"}</label><input type="file" id="phFile" accept="image/jpeg,image/png,image/webp">${url ? `<button type="button" class="btn sm ghost danger" id="phDel">Quitar</button>` : ""}` : ""}</div>`;
  }
  function wirePhotoBox(form) {
    const st = { mode: "keep", blob: null };
    const file = $("#phFile"); if (!file) return st;
    file.addEventListener("change", async () => {
      const f = file.files && file.files[0]; if (!f) return;
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { toast("Elegí una foto JPG, PNG o WEBP.", "bad"); file.value = ""; return; }
      try {
        st.blob = await shrinkPhoto(f, 1400); st.mode = "new";
        $("#phPrev").innerHTML = `<img src="${URL.createObjectURL(st.blob)}" alt="">`;
        $("#phState").textContent = "Foto nueva lista (" + Math.round(st.blob.size / 1024) + " KB). Se sube al tocar Guardar.";
        form.dispatchEvent(new Event("change"));
      } catch (e) { toast("No se pudo leer esa foto. Probá con otra (JPG o PNG).", "bad"); }
      file.value = "";
    });
    if ($("#phDel")) $("#phDel").addEventListener("click", () => { st.mode = "remove"; st.blob = null; $("#phPrev").innerHTML = `<span class="ph-empty">sin foto</span>`; $("#phState").textContent = "La foto se quita al tocar Guardar."; form.dispatchEvent(new Event("change")); });
    return st;
  }
  function shrinkPhoto(file, max) {
    return new Promise((ok, bad) => {
      const img = new Image(), u = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
        const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
        const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(u);
        cv.toBlob(b => b ? ok(b) : bad(new Error("foto")), "image/jpeg", 0.82);
      };
      img.onerror = () => { URL.revokeObjectURL(u); bad(new Error("foto")); };
      img.src = u;
    });
  }
  // sube la foto y devuelve la dirección pública (o null si se quitó; undefined = no cambia)
  async function applyPhoto(st, folder, id) {
    if (st.mode === "remove") return null;
    if (st.mode !== "new" || !st.blob) return undefined;
    const path = folder + "/" + id + "-" + Date.now() + ".jpg";
    const up = await state.supabase.storage.from("catalog").upload(path, st.blob, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
    if (up.error) { const e = new Error("No se pudo subir la foto: " + (up.error.message || "")); throw e; }
    return state.supabase.storage.from("catalog").getPublicUrl(path).data.publicUrl;
  }

  function serviceForm(el) {
    const P = state.prov, isNew = P.edit === "new";
    const o = isNew ? null : state.cat.offers.find(x => x.id === P.edit); if (!isNew && !o) { P.edit = null; el.innerHTML = ""; return; }
    const s = o ? svcById(o.service_id) : null, p = o ? provById(o.provider_id) : null;
    const ed = can("editarProveedores"), dis = ed ? "" : "disabled";
    const v = s || {};
    const pr = o ? (priceOf(o.id, P.month) || {}) : {};
    const val = x => x == null ? "" : String(Number(x));
    const provs = state.cat.providers.filter(x => x.active).sort((a, b) => a.name.localeCompare(b.name, "es"));
    const opt = (list, cur) => `<option value="">—</option>` + list.filter(x => x.active || x.id === cur).map(x => `<option value="${x.id}" ${x.id === cur ? "selected" : ""}>${esc(x.name)}</option>`).join("");
    const shared = o ? offersOfService(s.id).filter(x => x.active && x.id !== o.id).length : 0;
    if (isNew && !provs.length) { el.innerHTML = `<div class="card form-card"><div class="placeholder" style="border:0"><b>Primero cargá un proveedor</b>Cada servicio pertenece a un proveedor. Andá a la pestaña Proveedores y tocá “+ Nuevo proveedor”.</div></div>`; return; }
    el.innerHTML = `<div class="card form-card"><h3 class="t">${isNew ? "Nuevo servicio" : esc(s.name_es) + ` <small class="muted">· ${esc(p.name)}</small>`}${o && !o.active ? ' <span class="st no_cerrado">ya no lo ofrece</span>' : ""}<button class="x" type="button" id="sfClose" title="Cerrar">×</button></h3>
      <form id="svcForm" class="pad">
        <div class="grid2">
          <div class="field"><label>Proveedor *</label>${isNew ? `<select name="provider_id" required ${dis}><option value="">Elegí el proveedor…</option>${provs.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select>` : `<input value="${esc(p.name)}" disabled><span class="help">El proveedor no se cambia; si es otro, cargá el servicio de nuevo con ese proveedor.</span>`}</div>
          <div class="field"><label>Nombre del servicio (español) *</label><input name="name_es" required value="${esc(v.name_es || "")}" ${dis} list="svcNames" autocomplete="off" placeholder="Ej.: Everglades en airboat"><datalist id="svcNames">${state.cat.services.map(x => `<option value="${esc(x.name_es)}">`).join("")}</datalist><span class="help" id="sfSame"></span></div>
        </div>
        <div class="grid2">
          <div class="field"><label>Nombre en portugués</label><input name="name_pt" value="${esc(v.name_pt || "")}" ${dis} placeholder="Lo que lee un cliente de Brasil"></div>
          <div class="field"><label>Nombre en inglés</label><input name="name_en" value="${esc(v.name_en || "")}" ${dis}></div>
        </div>
        <div class="grid4">
          <div class="field"><label>Tipo</label><select name="service_type_id" ${dis}>${opt(state.serviceTypes, v.service_type_id)}</select></div>
          <div class="field"><label>Zona</label><select name="zone_id" ${dis}>${opt(state.zones, v.zone_id)}</select></div>
          <div class="field"><label>Duración</label><input name="duration" value="${esc(v.duration || "")}" placeholder="4 h, día completo…" ${dis}></div>
          <div class="field"><label>Horarios</label><div class="tm-list" id="sfTimes">${(svcTimes(v).length ? svcTimes(v) : [""]).map(t => timeRow(t, dis)).join("")}${dis ? "" : `<button type="button" class="btn sm" id="sfTimeAdd">+ Otro horario</button>`}</div>
            <span class="help">Si sale en varios horarios, cargalos todos: al armar el itinerario se elige uno.</span></div>
        </div>
        <div class="grid4">
          <div class="field"><label>Paga como menor hasta</label><div class="suffix"><input name="minor_age_max" type="number" min="0" max="17" value="${esc(v.minor_age_max == null ? 11 : v.minor_age_max)}" ${dis}><span>años</span></div></div>
          <div class="field"><label>Bebés sin cargo hasta</label><div class="suffix"><input name="infant_age_max" type="number" min="0" max="16" value="${esc(v.id ? (v.infant_age_max == null ? "" : v.infant_age_max) : 2)}" placeholder="—" ${dis}><span>años</span></div></div>
          <div class="field" style="grid-column:span 2"><span class="help" style="margin-top:22px">Mayores de esa edad pagan como adulto. Si dejás “bebés” vacío, los bebés pagan como menor.</span></div>
        </div>
        ${(() => {
          const tiers = tiersActive(), lt = v.id ? svcTransfer(v.id) : null, on = !!(lt && lt.active) || !!v.jeito_drives, costs = can("verCostos");
          const rate = (t, f) => { const r = lt ? rateFor({ transfer_id: lt.id, tier_id: t.id }) : null; if (r && r[f] != null) return r[f]; const o = v.id ? (rateFor({ service_id: v.id, tier_id: t.id }) || rateFor({ service_id: v.id })) : null; return o ? o[f] : null; };
          const cell = (t, x, attr) => `<td class="v"><input inputmode="decimal" ${attr}="${t.id}" value="${val(x)}" ${dis} aria-label="${esc(tierLabel(t))}"></td>`;
          const row = (lbl, sub, attr, get, cls) => `<tr class="${cls || ""}"><td>${lbl}${sub ? `<small>${sub}</small>` : ""}</td>${tiers.map(t => cell(t, get(t), attr)).join("")}</tr>`;
          return `<div class="vals lg-svc sv-veh"><label class="toggle"><input type="checkbox" name="with_vehicle" ${on ? "checked" : ""} ${dis}> <b>Incluye auto o van de Jeito</b> <span class="muted">· al armar el itinerario se suma el vehículo según cuántos van, y pasa a Logística</span></label>
            <div id="sfDrive" ${on ? "" : "hidden"}>${tiers.length ? `<div class="tablewrap"><table class="sv-vt"><thead><tr><th></th>${tiers.map((t, k) => `<th>${k === 0 && tiers.length > 1 ? "Auto" : k === tiers.length - 1 && tiers.length > 1 ? "Van" : "Vehículo"}<small>${t.pax_from} a ${t.pax_to}</small></th>`).join("")}</tr></thead><tbody>
              ${row("Precio del vehículo al cliente", "US$ · valores de " + esc(periodLabel(P.month)), "data-vprice", t => { const pp = lt ? trfPrice(lt.id, t.id, P.month) : null; return pp && pp.price; }, "pub")}
              ${costs ? row("Alquiler", "a la rentadora (empresa de Lautaro)", "data-rent", t => rate(t, "rent_amount")) + row("Chofer", "pago por hacer la experiencia", "data-dpay", t => rate(t, "amount")) + row("Combustible estimado", "si se carga la nafta real, se usa la real", "data-fuel", t => rate(t, "fuel_amount")) + row("Peajes estimados", "si se carga el peaje real, se usa el real", "data-toll", t => rate(t, "toll_amount")) : ""}
            </tbody></table></div>
            <p class="help" style="margin:8px 0 0">Los tramos (cuántos van en auto y cuántos en van) se cambian en <b>Traslados → Tramos de pasajeros</b>.${costs ? " El costo de venta (por experiencia) se carga en cada vendedor, en Administración." : ""}</p>
            ${costs ? `<div class="sv-ex" id="sfEx"></div>` : ""}` : `<div class="muted" style="margin-top:10px">No hay tramos de pasajeros. Cargalos en Traslados → “Tramos de pasajeros”.</div>`}</div></div>`;
        })()}
        <div class="vals"><div class="vals-h"><b>Valores de ${esc(periodLabel(P.month))}</b> <span class="muted">· USD por persona</span>${o ? ` <button type="button" class="linkbtn" id="sfMonths">ver / cargar otros meses</button>` : ""}</div>
          <div class="grid4">
            <div class="field"><label>Público adulto</label><input name="pa" inputmode="decimal" value="${val(pr.public_adult)}" ${dis}></div>
            <div class="field"><label>Público menor</label><input name="pm" inputmode="decimal" value="${val(pr.public_minor)}" ${dis}></div>
            <div class="field"><label>Agencia adulto</label><input name="aa" inputmode="decimal" value="${val(pr.agency_adult)}" ${dis}></div>
            <div class="field"><label>Agencia menor</label><input name="am" inputmode="decimal" value="${val(pr.agency_minor)}" ${dis}></div>
          </div>
          <div class="vals-f"><span id="sfGain"></span>${ed ? `<label class="toggle"><input type="checkbox" name="all_year"> usar estos valores en los meses vacíos de ${P.month.slice(0, 4)}</label>` : ""}</div>
        </div>
        ${photoBoxHTML(v.image_url, ed)}
        <details ${v.desc_es || v.desc_pt || v.desc_en || v.notes ? "open" : ""}><summary>Descripción para el cliente y notas internas (opcional)</summary>
          <div class="grid3" style="margin-top:10px">
            <div class="field"><label>Descripción en español</label><textarea name="desc_es" rows="2" ${dis}>${esc(v.desc_es || "")}</textarea></div>
            <div class="field"><label>En portugués</label><textarea name="desc_pt" rows="2" ${dis}>${esc(v.desc_pt || "")}</textarea></div>
            <div class="field"><label>En inglés</label><textarea name="desc_en" rows="2" ${dis}>${esc(v.desc_en || "")}</textarea></div>
          </div>
          <div class="field"><label>Notas internas</label><textarea name="notes" rows="2" ${dis}>${esc(v.notes || "")}</textarea></div>
        </details>
        ${shared ? `<div class="meta">Nombre, tipo, zona y descripción son del servicio: si los cambiás, se cambian también para ${shared === 1 ? "el otro proveedor" : "los otros " + shared + " proveedores"} que lo ofrecen.</div>` : ""}
        ${o ? `<div class="meta">Último cambio: ${esc(userName(s.updated_by))} · ${fmtDateLong(s.updated_at)} · <button type="button" class="linkbtn" id="sfHist">ver historial</button></div>` : ""}
        <div class="acts">${ed && o ? `<button type="button" class="btn ghost ${o.active ? "danger" : ""}" id="offToggle2">${o.active ? "Ya no lo ofrece" : "Lo vuelve a ofrecer"}</button>` : ""}<span class="grow"></span><button type="button" class="btn" id="sfCancel">${ed ? "Cancelar" : "Cerrar"}</button>${ed ? `<button class="btn primary" type="submit">${isNew ? "Crear servicio" : "Guardar"}</button>` : ""}</div>
      </form><div id="sfHistBox"></div></div>`;
    const form = $("#svcForm"); wireDirty(form);
    if (form.with_vehicle) form.with_vehicle.addEventListener("change", () => { $("#sfDrive").hidden = !form.with_vehicle.checked; drawSvcExample(form); });
    if ($("#sfEx")) { form.addEventListener("input", () => drawSvcExample(form)); drawSvcExample(form);
      if (state.comRates === undefined && can("admin")) db.rpcRead("fin_commission_rates", {}).then(r => { state.comRates = {}; (r || []).forEach(x => { state.comRates[x.user_id] = Number(x.amount); }); drawSvcExample(form); }).catch(() => { state.comRates = null; }); }
    if ($("#sfTimeAdd")) {
      $("#sfTimeAdd").addEventListener("click", () => { if ($$("[data-time]", form).length >= 8) return toast("Hasta 8 horarios por servicio.", "bad"); $("#sfTimeAdd").insertAdjacentHTML("beforebegin", timeRow("", "")); const all = $$("[data-time]", form); all[all.length - 1].focus(); });
      $("#sfTimes").addEventListener("click", e => { if (!e.target.closest("[data-tmdel]")) return; const rows = $$(".tm", $("#sfTimes")); if (rows.length > 1) e.target.closest(".tm").remove(); else $("[data-time]", rows[0]).value = ""; form.dispatchEvent(new Event("input", { bubbles: true })); });
    }
    const photo = wirePhotoBox(form);
    const gain = () => {
      const pa = numOrNull(form.pa.value), aa = numOrNull(form.aa.value), pm = numOrNull(form.pm.value), am = numOrNull(form.am.value);
      $("#sfGain").innerHTML = pa != null && aa != null && !isNaN(pa) && !isNaN(aa) ? "Ganancia por adulto: " + marginHTML(pa, aa).replace('<span class="sub">', " · ").replace("</span>", "") : "";
      form.aa.classList.toggle("warnbox", pa != null && aa != null && aa > pa); form.am.classList.toggle("warnbox", pm != null && am != null && am > pm);
    };
    gain(); form.addEventListener("input", gain);
    $("#sfClose").addEventListener("click", closeForm); $("#sfCancel").addEventListener("click", closeForm);
    if ($("#sfMonths")) $("#sfMonths").addEventListener("click", () => pricesModal(o));
    if ($("#sfHist")) $("#sfHist").addEventListener("click", () => { $("#sfHistBox").className = "hist"; showHistory("#sfHistBox", "service_id", s.id); });
    // si escriben un servicio que ya existe (lo ofrece otro proveedor), se reutiliza y se completan sus datos
    if (isNew) form.name_es.addEventListener("change", () => {
      const ex = state.cat.services.find(x => x.name_es.trim().toLowerCase() === form.name_es.value.trim().toLowerCase());
      $("#sfSame").textContent = ex ? "Este servicio ya existe con otro proveedor: se usan sus mismos datos y se le suma este proveedor." : "";
      if (ex) { ["name_pt", "name_en", "service_type_id", "zone_id", "duration", "desc_es", "desc_pt", "desc_en"].forEach(k => { if (!form[k].value && ex[k]) form[k].value = ex[k]; });
        if (!$$("[data-time]", form).some(i => i.value) && svcTimes(ex).length) { $$(".tm", form).forEach(r => r.remove()); svcTimes(ex).forEach(t => $("#sfTimeAdd").insertAdjacentHTML("beforebegin", timeRow(t, ""))); } form.minor_age_max.value = ex.minor_age_max == null ? 11 : ex.minor_age_max; form.infant_age_max.value = ex.infant_age_max == null ? "" : ex.infant_age_max; }
    });
    if (!ed) return;
    if ($("#offToggle2")) $("#offToggle2").addEventListener("click", async () => {
      if (o.active && !confirm("¿Marcar que " + p.name + " ya no ofrece " + s.name_es + "? No se borra nada.")) return;
      await saveAndRefresh(async () => { await db.saveRow("provider_services", o, { active: !o.active }); }, o.active ? "Listo: ya no lo ofrece." : "Lo vuelve a ofrecer.", true);
    });
    form.addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target, t = k => f[k].value.trim() || null;
      const vals = {};
      for (const [n, col] of [["pa", "public_adult"], ["pm", "public_minor"], ["aa", "agency_adult"], ["am", "agency_minor"]]) {
        const x = numOrNull(f[n].value); if (Number.isNaN(x)) { toast("Hay un valor que no es un número.", "bad"); f[n].focus(); return; } vals[col] = x;
      }
      const times = Array.from(new Set($$("[data-time]", f).map(i => i.value.slice(0, 5)).filter(Boolean))).sort();
      const mAge = parseInt(f.minor_age_max.value, 10), iAge = f.infant_age_max.value.trim() === "" ? null : parseInt(f.infant_age_max.value, 10);
      if (!(mAge >= 0 && mAge <= 17)) { toast("La edad de menor tiene que ser entre 0 y 17.", "bad"); f.minor_age_max.focus(); return; }
      if (iAge != null && !(iAge >= 0 && iAge < mAge)) { toast("La edad de bebé tiene que ser menor que la de menor.", "bad"); f.infant_age_max.focus(); return; }
      const svcFields = { minor_age_max: mAge, infant_age_max: iAge, name_es: f.name_es.value.trim(), name_pt: t("name_pt"), name_en: t("name_en"), service_type_id: f.service_type_id.value || null, zone_id: f.zone_id.value || null, default_time: times[0] || null, time_options: times.length > 1 ? times : null, duration: t("duration"), desc_es: t("desc_es"), desc_pt: t("desc_pt"), desc_en: t("desc_en"), notes: t("notes") };
      const allYear = f.all_year && f.all_year.checked;
      const wv = !!(f.with_vehicle && f.with_vehicle.checked), veh = { vprice: {}, dpay: {}, rent: {}, fuel: {}, toll: {} };
      for (const [k, lbl] of [["vprice", "El precio del vehículo"], ["dpay", "El pago al chofer"], ["rent", "El alquiler"], ["fuel", "El combustible"], ["toll", "El peaje"]]) {
        for (const inp of $$("[data-" + k + "]", f)) { const n = numOrNull(inp.value); if (Number.isNaN(n)) { toast(lbl + " tiene que ser un número.", "bad"); inp.focus(); return; } veh[k][inp.dataset[k]] = n; }
      }
      const btn = $("button[type=submit]", f); btn.disabled = true;
      await saveAndRefresh(async () => {
        let offer = o, svc = s;
        if (isNew) {
          const pid = f.provider_id.value; if (!pid) throw new Error("Elegí el proveedor.");
          svc = state.cat.services.find(x => x.name_es.trim().toLowerCase() === svcFields.name_es.toLowerCase()) || null;
          if (svc) {           // ya existe: solo completo lo que estaba vacío (nunca piso lo que cargó otro)
            const fill = {}; Object.keys(svcFields).forEach(k => { if (k === "minor_age_max" || k === "infant_age_max") return; if (svcFields[k] != null && (svc[k] == null || svc[k] === "")) fill[k] = svcFields[k]; });
            if (!svc.active) fill.active = true;
            if (Object.keys(fill).length) svc = await db.saveRow("services", svc, fill);
          } else svc = await db.saveRow("services", null, svcFields);
          const prev = state.cat.offers.find(x => x.provider_id === pid && x.service_id === svc.id);
          if (prev && prev.active) throw new Error("Ese proveedor ya tiene ese servicio cargado. Buscalo en la lista para editarlo.");
          offer = prev ? await db.saveRow("provider_services", prev, { active: true }) : await db.saveRow("provider_services", null, { provider_id: pid, service_id: svc.id });
        } else {
          svc = await db.saveRow("services", s, svcFields);
        }
        await saveSvcVehicle(svc, wv, veh, P.month, allYear);
        if (svc.jeito_drives) svc = await db.saveRow("services", svc, { jeito_drives: false });   // el vehículo ahora va como traslado propio de la experiencia
        const img = await applyPhoto(photo, "services", svc.id);
        if (img !== undefined) await db.saveRow("services", svc, { image_url: img });
        await savePrices(offer.id, P.month, vals, allYear);
        state.prov.edit = isNew ? null : offer.id;
      }, isNew ? "Servicio creado." : "Guardado.", isNew);
      if ($("#svcForm button[type=submit]")) $("#svcForm button[type=submit]").disabled = false;
    });
  }
  // el auto o van de una experiencia es un traslado propio de ese servicio (no aparece en la lista de Traslados)
  function svcTransfer(serviceId) { return ((state.cat || {}).transfers || []).find(t => t.service_id === serviceId) || null; }
  async function saveSvcVehicle(svc, on, veh, ym, allYear) {
    let lt = svcTransfer(svc.id);
    if (!on) { if (lt && lt.active) await db.saveRow("transfers", lt, { active: false }); return; }
    const names = { name_es: "Traslado · " + svc.name_es, name_pt: "Traslado · " + (svc.name_pt || svc.name_es), name_en: "Transfer · " + (svc.name_en || svc.name_es), default_time: svc.default_time || null };
    if (!lt) { lt = await db.saveRow("transfers", null, Object.assign({ service_id: svc.id, active: true }, names)); state.cat.transfers.push(lt); }
    else { const fx = {}; if (!lt.active) fx.active = true; Object.keys(names).forEach(k => { if ((lt[k] || null) !== names[k]) fx[k] = names[k]; }); if (Object.keys(fx).length) lt = await db.saveRow("transfers", lt, fx); }
    for (const [tierId, amount] of Object.entries(veh.dpay)) await saveRate({ transfer_id: lt.id, tier_id: tierId }, amount);
    for (const [tierId, amount] of Object.entries(veh.rent)) await saveRate({ transfer_id: lt.id, tier_id: tierId }, amount, "rent_amount");
    for (const [tierId, amount] of Object.entries(veh.fuel)) await saveRate({ transfer_id: lt.id, tier_id: tierId }, amount, "fuel_amount");
    for (const [tierId, amount] of Object.entries(veh.toll)) await saveRate({ transfer_id: lt.id, tier_id: tierId }, amount, "toll_amount");
    await saveTrfPrices(lt.id, ym, veh.vprice, allYear);
  }
  // ejemplo en vivo en la ficha: cuánto paga el cliente, cuánto cuesta y cuánto queda, en auto y en van
  function drawSvcExample(form) {
    const el = $("#sfEx", form); if (!el) return;
    if (!form.with_vehicle || !form.with_vehicle.checked) { el.innerHTML = ""; return; }
    const n = x => { const v = numOrNull(x); return v == null || Number.isNaN(v) ? 0 : v; }, get = (k, t) => { const i = $(`[data-${k}="${t}"]`, form); return i ? n(i.value) : 0; };
    const pa = n(form.pa && form.pa.value), aa = n(form.aa && form.aa.value);
    const coms = state.comRates ? Object.values(state.comRates).filter(x => x > 0) : [], com = coms.length ? Math.max.apply(null, coms) : 0;
    el.innerHTML = tiersActive().map((t, k, all) => {
      const px = t.pax_to, veh = k === 0 && all.length > 1 ? "auto" : k === all.length - 1 && all.length > 1 ? "van" : "vehículo";
      const pub = get("vprice", t.id) + px * pa, cost = px * aa + get("rent", t.id) + get("dpay", t.id) + get("fuel", t.id) + get("toll", t.id) + com, g = pub - cost;
      return `<div class="sv-exr"><b>Ejemplo: ${px} adultos en ${veh}</b><span>cliente ${money(pub)} · costos ${money(cost)}${com ? " (con venta " + money(com) + ")" : ""}</span><b class="${g < 0 ? "neg" : "pos"}">ganancia ${money(g)}${pub > 0 ? " · " + Math.round(g / pub * 100) + "%" : ""}</b></div>`;
    }).join("");
  }
  // guarda los valores del mes elegido (y, si se pide, los copia a los meses vacíos del año)
  async function savePrices(offerId, ym, vals, allYear) {
    const empty = Object.values(vals).every(x => x == null);
    const months = allYear && !empty ? Array.from({ length: 12 }, (_, i) => ym.slice(0, 4) + "-" + pad(i + 1)) : [ym];
    for (const m of months) {
      const orig = priceOf(offerId, m);
      if (m !== ym && orig && ["public_adult", "public_minor", "agency_adult", "agency_minor"].some(k => orig[k] != null)) continue;   // no pisar meses ya cargados
      if (!orig && empty) continue;
      if (orig && Object.keys(vals).every(k => sameVal(vals[k], orig[k]))) continue;
      await db.saveRow("offer_prices", orig, orig ? vals : Object.assign({ offer_id: offerId, month: monthKey(m) }, vals));
    }
  }

  async function saveAndRefresh(fn, okMsg, closeAfter) {
    const P = state.prov;
    setSync("busy", "Guardando…");
    let ok = false;
    try { await fn(); ok = true; toast(okMsg, "ok"); }
    catch (err) { toast(catError(err), "bad"); }
    await db.loadCatalog().catch(() => { });
    setSync("ok", "");
    if (ok) { P.dirty = false; if (closeAfter) P.edit = null; }
    const keepForm = !ok && P.dirty;          // si falló, no borro lo que la persona escribió
    if (state.view === "prov") {
      const tabs = $("#pvTabs");
      if (tabs) { const nO = state.cat.offers.filter(o => o.active && (svcById(o.service_id) || {}).active !== false).length; tabs.querySelector('[data-t=prov] span').textContent = state.cat.providers.filter(x => x.active).length; tabs.querySelector('[data-t=svc] span').textContent = nO; const ts = tabs.querySelector('[data-t=trf] span'); if (ts) ts.textContent = state.cat.transfers.filter(x => x.active && !x.service_id).length; }
      if (!keepForm) renderPvDetail();
      renderPvList();
    }
  }

  function pricesModal(o, year) {
    const P = state.prov, ed = can("editarProveedores");
    const s = svcById(o.service_id), p = provById(o.provider_id);
    const y = year || +P.month.slice(0, 4);
    const months = Array.from({ length: 12 }, (_, i) => y + "-" + pad(i + 1));
    const dis = ed ? "" : "disabled";
    const val = x => x == null ? "" : String(Number(x));
    openModal(`<h3>${esc(svcName(s))} · ${esc(p ? p.name : "")}</h3>
      <p>Valores en USD por persona. Dejá vacío el mes que no tenga valor.</p>
      <div class="row-y"><button class="btn sm" id="yPrev">← ${y - 1}</button><b>${y}</b><button class="btn sm" id="yNext">${y + 1} →</button></div>
      <form id="prForm"><div class="tablewrap"><table class="money prices">
        <thead><tr><th rowspan="2">Mes</th><th colspan="2" class="c">Público</th><th colspan="2" class="c">Agencia</th><th rowspan="2" class="r">Ganancia<br>adulto</th></tr>
        <tr><th>Adulto</th><th>Menor</th><th>Adulto</th><th>Menor</th></tr></thead>
        <tbody>${months.map((ym, i) => { const r = priceOf(o.id, ym) || {}; return `<tr data-ym="${ym}"><td>${MESES[i].slice(0, 3)}</td>
          <td><input inputmode="decimal" name="pa" value="${val(r.public_adult)}" ${dis}></td><td><input inputmode="decimal" name="pm" value="${val(r.public_minor)}" ${dis}></td>
          <td><input inputmode="decimal" name="aa" value="${val(r.agency_adult)}" ${dis}></td><td><input inputmode="decimal" name="am" value="${val(r.agency_minor)}" ${dis}></td>
          <td class="r g"></td></tr>`; }).join("")}</tbody></table></div>
        ${ed ? `<div class="acts" style="justify-content:space-between;flex-wrap:wrap"><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn sm" id="prFill">Repetir el primer mes en los vacíos</button><button type="button" class="btn sm ghost ${o.active ? "danger" : ""}" id="offToggle">${o.active ? "Ya no lo ofrece" : "Lo vuelve a ofrecer"}</button></div><div style="display:flex;gap:8px"><button type="button" class="btn" id="mCancel">Cancelar</button><button type="submit" class="btn primary">Guardar valores</button></div></div>` : `<div class="acts"><button type="button" class="btn" id="mCancel">Cerrar</button></div>`}
      </form>`);
    $("#modal .box").classList.add("wide");
    const form = $("#prForm");
    const calc = () => $$("tbody tr", form).forEach(tr => {
      const pa = numOrNull($("[name=pa]", tr).value), aa = numOrNull($("[name=aa]", tr).value), pm = numOrNull($("[name=pm]", tr).value), am = numOrNull($("[name=am]", tr).value);
      $(".g", tr).innerHTML = pa != null && aa != null && !isNaN(pa) && !isNaN(aa) ? marginHTML(pa, aa) : "";
      $("[name=aa]", tr).classList.toggle("warnbox", pa != null && aa != null && aa > pa);
      $("[name=am]", tr).classList.toggle("warnbox", pm != null && am != null && am > pm);
    });
    calc(); form.addEventListener("input", calc);
    $("#mCancel").addEventListener("click", closeModal);
    $("#yPrev").addEventListener("click", () => pricesModal(o, y - 1));
    $("#yNext").addEventListener("click", () => pricesModal(o, y + 1));
    if (!ed) return;
    $("#prFill").addEventListener("click", () => {
      const rows = $$("tbody tr", form), src = rows.find(tr => ["pa", "pm", "aa", "am"].some(n => $(`[name=${n}]`, tr).value.trim() !== ""));
      if (!src) return toast("Cargá primero un mes.", "bad");
      rows.forEach(tr => { if (["pa", "pm", "aa", "am"].every(n => $(`[name=${n}]`, tr).value.trim() === "")) ["pa", "pm", "aa", "am"].forEach(n => { $(`[name=${n}]`, tr).value = $(`[name=${n}]`, src).value; }); });
      calc();
    });
    $("#offToggle").addEventListener("click", async () => {
      try { await db.saveRow("provider_services", o, { active: !o.active }); await db.loadCatalog(); closeModal(); renderPvList(); renderPvDetail(); toast(o.active ? "Marcado como que ya no lo ofrece." : "Lo vuelve a ofrecer.", "ok"); }
      catch (err) { toast(catError(err), "bad"); if (err.conflict) { await db.loadCatalog(); closeModal(); renderPvDetail(); } }
    });
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const todo = [];
      for (const tr of $$("tbody tr", form)) {
        const ym = tr.dataset.ym, vals = {};
        for (const [n, col] of [["pa", "public_adult"], ["pm", "public_minor"], ["aa", "agency_adult"], ["am", "agency_minor"]]) {
          const x = numOrNull($(`[name=${n}]`, tr).value);
          if (Number.isNaN(x)) { toast("Hay un valor que no es un número (" + MESES[+ym.slice(5) - 1] + ").", "bad"); return; }
          vals[col] = x;
        }
        const orig = priceOf(o.id, ym);
        const empty = Object.values(vals).every(x => x == null);
        if (!orig && empty) continue;
        if (orig && Object.keys(vals).every(k => sameVal(vals[k], orig[k]))) continue;
        todo.push({ orig, fields: orig ? vals : Object.assign({ offer_id: o.id, month: monthKey(ym) }, vals) });
      }
      if (!todo.length) { closeModal(); return toast("No había cambios."); }
      const btn = $("button[type=submit]", form); btn.disabled = true; setSync("busy", "Guardando…");
      let ok = 0;
      try {
        for (const t of todo) { await db.saveRow("offer_prices", t.orig, t.fields); ok++; }
        toast(ok === 1 ? "Guardado 1 mes." : "Guardados " + ok + " meses.", "ok");
      } catch (err) { toast((ok ? "Se guardaron " + ok + " meses, pero " : "") + catError(err), "bad"); }
      setSync("ok", ""); await db.loadCatalog().catch(() => { }); closeModal(); renderPvList(); renderPvDetail();
    });
  }

  const AUDIT_LABELS = { name: "nombre", currency: "moneda", payment_method: "forma de pago", payment_details: "datos de pago", conditions: "condiciones", notes: "notas", active: "activo", name_es: "nombre ES", name_pt: "nombre PT", name_en: "nombre EN", desc_es: "descripción ES", desc_pt: "descripción PT", desc_en: "descripción EN", service_type_id: "tipo", zone_id: "zona", default_time: "horario", duration: "duración", pax_from: "desde", pax_to: "hasta", price: "precio", minor_age_max: "menor hasta", infant_age_max: "bebé hasta", public_adult: "público adulto", public_minor: "público menor", agency_adult: "agencia adulto", agency_minor: "agencia menor", amount: "pago al chofer", rent_amount: "alquiler del auto", fuel_amount: "combustible estimado", toll_amount: "peajes estimados", time_options: "horarios", jeito_drives: "lo lleva Jeito", image_url: "foto" };
  function auditVal(k, x) {
    if (x == null || x === "") return "—";
    if (k === "active") return x ? "sí" : "no";
    if (k === "service_type_id") return typeName(x) || "—";
    if (k === "zone_id") return zoneName(x) || "—";
    if (/^(public|agency)_/.test(k) || k === "price" || k === "amount" || k === "rent_amount" || k === "fuel_amount" || k === "toll_amount") return money(x);
    if (Array.isArray(x)) return x.join(" · ");
    if (k === "jeito_drives") return x ? "sí" : "no";
    if (k === "image_url") return "foto nueva";
    return String(x);
  }
  async function showHistory(sel, col, id) {
    const el = $(sel); if (!el) return;
    el.innerHTML = `<h3 class="t">Historial</h3><div class="empty">Cargando…</div>`;
    let ev; try { ev = await db.auditFor(col, id); } catch (err) { el.innerHTML = `<h3 class="t">Historial</h3><div class="note">${esc(explainError(err))}</div>`; return; }
    const what = e => {
      if (e.table_name === "transfer_prices") { const pr = state.cat.tprices.find(x => x.id === e.row_id) || {}; const t = state.cat.tiers.find(x => x.id === (e.detail.tier_id || pr.tier_id)); const m = e.detail.month || pr.month || ""; return "precio " + (m ? periodLabel(m.slice(0, 7)) : "") + (t ? " · " + tierLabel(t) : ""); }
      if (e.table_name === "offer_prices") { const o = state.cat.offers.find(x => x.id === (e.detail.offer_id || "")) || null; const pr = state.cat.prices.find(x => x.id === e.row_id); const off = o || (pr && state.cat.offers.find(x => x.id === pr.offer_id)); const m = (e.detail.month || (pr && pr.month) || ""); return "valores " + (m ? periodLabel(m.slice(0, 7)) : "") + (off ? " · " + (col === "provider_id" ? svcName(svcById(off.service_id)) : (provById(off.provider_id) || {}).name || "") : ""); }
      if (e.table_name === "driver_rates") { const r = (state.cat.drates || []).find(x => x.id === e.row_id) || {}; const t = state.cat.tiers.find(x => x.id === (e.detail.tier_id || r.tier_id)); return "pago al chofer" + (t ? " · " + tierLabel(t) : ""); }
      if (e.table_name === "provider_services") { const o = state.cat.offers.find(x => x.id === e.row_id); return o ? (col === "provider_id" ? "experiencia " + svcName(svcById(o.service_id)) : "proveedor " + ((provById(o.provider_id) || {}).name || "")) : "experiencia"; }
      return "";
    };
    const line = e => {
      const who = `<b>${esc(userName(e.by_user))}</b>`, w = what(e);
      if (e.action === "creado") return `${who} creó ${w ? esc(w) : "la ficha"}`;
      const parts = Object.entries(e.detail || {}).map(([k, v]) => `${esc(AUDIT_LABELS[k] || k)}: ${esc(auditVal(k, v.de))} → <b>${esc(auditVal(k, v.a))}</b>`);
      return `${who}${w ? " · " + esc(w) : ""} · ${parts.join(" · ")}`;
    };
    el.innerHTML = `<h3 class="t">Historial</h3>${ev.length ? `<ul class="list">${ev.map(e => `<li><div class="grow">${line(e)}</div><small class="nowrap">${fmtDateLong(e.at)}</small></li>`).join("")}</ul>` : `<div class="empty">Sin cambios registrados.</div>`}<div class="note">Lo registra la base de datos sola, con quién y cuándo. No se puede editar.</div>`;
  }

  /* ==========================================================================
     6a3. ITINERARIOS · versiones y opciones
     Cada GUARDAR crea una versión nueva (las viejas nunca se tocan). Mientras se
     edita, la copia de trabajo vive en el navegador y se guarda sola como
     borrador local. El cliente ve las versiones tildadas ("mostrar al
     pasajero"); si no hay ninguna, la última guardada.
     ========================================================================== */
  const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  function numSigned(v) { const s = String(v == null ? "" : v).trim().replace(",", ".").replace("−", "-"); if (s === "" || s === "-") return null; const n = Number(s); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; }
  function numFx(v) { const s = String(v == null ? "" : v).trim().replace(",", "."); if (s === "") return null; const n = Number(s); return isFinite(n) && n > 0 ? Math.round(n * 10000) / 10000 : NaN; }
  function itemPublic(i) { if (i.kind === "transfer") return Number(i.total_price) || 0; return (i.n_adults || 0) * (Number(i.public_adult) || 0) + (i.n_minors || 0) * (Number(i.public_minor) || 0); }
  function itemCost(i) { const c = i._cost; if (i.kind === "transfer") { const e = trfCostEst(i); return e ? e.total : null; } if (!c) return null; return (i.n_adults || 0) * (Number(c.agency_adult) || 0) + (i.n_minors || 0) * (Number(c.agency_minor) || 0); }
  function addDays(ymd, n) { const d = new Date(ymd + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
  function daysBetween(a, b) { if (!a || !b || b < a) return []; const out = []; let d = a; for (let k = 0; k < 120 && d <= b; k++) { out.push(d); d = addDays(d, 1); } return out; }
  function dayLabel(ymd, idx) { const d = new Date(ymd + "T12:00:00"); return (idx != null ? "Día " + (idx + 1) + " · " : "") + DIAS[d.getDay()] + " " + fmtDate(ymd); }
  function agesOf(t) { return (String(t || "").match(/\d{1,2}/g) || []).map(Number); }
  function agesCount(t) { return agesOf(t).length; }
  function paxOf(w) { return (Number(w.adults) || 0) + agesCount(w.minors_ages); }
  // traslados de aeropuerto: llevan los datos del vuelo (aerolínea, número y horario)
  const AIRPORT_RX = /aeropuerto|aeroporto|airport|\b(MIA|FLL|PBI|MCO)\b/i;
  function isAirportTrf(x) { return x && x.kind === "transfer" && AIRPORT_RX.test(x.name_es || ""); }
  function flightDir(name) { const n = String(name || ""), k = n.indexOf("→"); return k >= 0 && AIRPORT_RX.test(n.slice(k + 1)) && !AIRPORT_RX.test(n.slice(0, k)) ? "out" : "in"; }
  function flightText(f, name) { if (!f || !(f.airline || f.flight_no || f.flight_time)) return ""; return "✈ " + [f.flight_no, f.airline].filter(Boolean).join(" · ") + (f.flight_time ? (f.flight_no || f.airline ? " · " : "") + (flightDir(name) === "out" ? "sale " : "llega ") + f.flight_time : ""); }
  function flightOf(list, clientId, transferId, day) { return (list || []).find(f => String(f.client_id) === String(clientId) && f.transfer_id === transferId && f.day === day) || null; }
  async function saveFlight(clientId, transferId, day, vals, oldDay) {
    return db.rpcOk("set_trip_flight", { p_client: String(clientId), p_transfer: transferId, p_day: day, p_airline: vals.airline || null, p_number: vals.flight_no || null, p_time: vals.flight_time || null, p_old_day: oldDay || null });
  }
  // la experiencia y su auto o van van juntos (mismo día): si se mueve o se quita una, la otra también
  function vehMate(items, x) {
    if (!x) return null;
    if (x.kind === "service") { const lt = svcTransfer(x.service_id); return lt ? items.find(i => i !== x && i.kind === "transfer" && i.transfer_id === lt.id && i.day === x.day) || null : null; }
    const t = trfById(x.transfer_id); return t && t.service_id ? items.find(i => i !== x && i.kind === "service" && i.service_id === t.service_id && i.day === x.day) || null : null;
  }
  // costo estimado de un traslado (chofer + alquiler + combustible) según el tramo de pasajeros
  function trfCostEst(x) {
    const tier = tiersActive().find(t => (x.pax || 0) >= t.pax_from && (x.pax || 0) <= t.pax_to); if (!tier) return null;
    const r = rateFor({ transfer_id: x.transfer_id, tier_id: tier.id }); if (!r) return null;
    return { drv: Number(r.amount) || 0, rent: Number(r.rent_amount) || 0, fuel: Number(r.fuel_amount) || 0, toll: Number(r.toll_amount) || 0, total: (Number(r.amount) || 0) + (Number(r.rent_amount) || 0) + (Number(r.fuel_amount) || 0) + (Number(r.toll_amount) || 0) };
  }
  function countsFor(w, rules) {
    let a = Number(w.adults) || 0, m = 0, i = 0;
    agesOf(w.minors_ages).forEach(x => { if (x > rules.minor_age_max) a++; else if (rules.infant_age_max != null && x <= rules.infant_age_max) i++; else m++; });
    return { a, m, i };
  }
  function paxText(i) {
    if (i.kind === "transfer") return "traslado · " + (i.pax || 0) + " pax" + (i.tier_label ? " · tramo " + i.tier_label : " · sin tramo");
    return [i.n_adults ? i.n_adults + " ad" : "", i.n_minors ? i.n_minors + " men" : "", i.n_infants ? i.n_infants + " bebé" + (i.n_infants > 1 ? "s" : "") : ""].filter(Boolean).join(" · ") || "0 pax";
  }
  function dayCount(l) {
    if (!l.length) return "día libre";
    const t = l.filter(x => x.kind === "transfer").length, sv = l.length - t;
    return [sv ? sv + " servicio" + (sv > 1 ? "s" : "") : "", t ? t + " traslado" + (t > 1 ? "s" : "") : ""].filter(Boolean).join(" · ");
  }
  function noPriceItem(x) { return x.kind === "transfer" ? x.total_price == null : x.public_adult == null; }
  function clientById(id) { return state.clients.find(c => String(c.id) === String(id)); }
  function roteiroUrl(token) { return location.origin + "/roteiro/?c=" + encodeURIComponent(token); }
  function workTotal(w) { const adj = numSigned(w.it.adjustment); return w.items.reduce((a, x) => a + itemPublic(x), 0) + (Number.isNaN(adj) ? 0 : (adj || 0)); }
  function versionTotal(v) { return (v._items || []).reduce((a, x) => a + itemPublic(x), 0) + Number(v.adjustment || 0); }
  function rulesFor(serviceId) { const s = svcById(serviceId); return s ? { minor_age_max: s.minor_age_max == null ? 11 : s.minor_age_max, infant_age_max: s.infant_age_max } : { minor_age_max: 11, infant_age_max: 2 }; }

  Object.assign(db, {
    async itinList() {
      const sb = state.supabase;
      const [it, items] = await Promise.all([
        sb.from("itineraries").select("*").order("version", { ascending: false }).limit(3000),
        sb.from("itinerary_items").select("itinerary_id, kind, n_adults, n_minors, public_adult, public_minor, total_price").limit(20000)
      ]);
      for (const r of [it, items]) if (r.error) throw r.error;
      const tot = {}; (items.data || []).forEach(i => { tot[i.itinerary_id] = (tot[i.itinerary_id] || 0) + itemPublic(i); });
      return (it.data || []).map(x => Object.assign({}, x, { _total: (tot[x.id] || 0) + Number(x.adjustment || 0) }));
    },
    // todas las versiones del cliente con sus hoteles, líneas (y costos si corresponde)
    async itinClient(clientId) {
      const sb = state.supabase;
      const { data: vs, error } = await sb.from("itineraries").select("*").eq("client_id", clientId).order("version", { ascending: false });
      if (error) throw error;
      const ids = (vs || []).map(v => v.id);
      if (!ids.length) return [];
      const [h, it] = await Promise.all([sb.from("itinerary_hotels").select("*").in("itinerary_id", ids), sb.from("itinerary_items").select("*").in("itinerary_id", ids)]);
      for (const r of [h, it]) if (r.error) throw r.error;
      let costs = {};
      if (can("verCostos") && (it.data || []).length) {
        const c = await sb.from("itinerary_item_costs").select("*").in("item_id", it.data.map(x => x.id));
        if (!c.error) (c.data || []).forEach(x => { costs[x.item_id] = x; });
      }
      return vs.map(v => Object.assign({}, v, {
        _hotels: (h.data || []).filter(x => x.itinerary_id === v.id).sort((a, b) => a.sort - b.sort),
        _items: (it.data || []).filter(x => x.itinerary_id === v.id).sort((a, b) => a.day.localeCompare(b.day) || a.sort - b.sort).map(x => Object.assign({}, x, { _cost: costs[x.id] || null }))
      }));
    },
    async rpcOk(fn, args) {
      await assertCanSave();
      const { data, error } = await state.supabase.rpc(fn, args);
      if (error) throw error;
      return data;
    },
    async itinCatalog(ym) {
      const { data, error } = await state.supabase.rpc("itin_catalog", { p_month: ym + "-01" });
      if (error) throw error;
      return data || [];
    }
  });
  async function catFor(ym) { const I = state.itin; I.catCache = I.catCache || {}; return I.catCache[ym] || (I.catCache[ym] = await db.itinCatalog(ym)); }
  async function trfFor(ym) { const I = state.itin; I.trfCache = I.trfCache || {}; return I.trfCache[ym] || (I.trfCache[ym] = await db.rpcRead("itin_transfers", { p_month: ym + "-01" })); }
  function quoteFrom(list, transferId, pax) {
    const t = (list || []).find(x => x.transfer_id === transferId); if (!t) return { label: null, price: null };
    const tier = (t.tiers || []).find(x => pax >= x.from && pax <= x.to);
    return tier ? { label: tier.from + "–" + tier.to + " pax", price: tier.price == null ? null : Number(tier.price) } : { label: null, price: null };
  }

  /* ---------- lista general ---------- */
  async function renderItin() {
    const c = $("#content");
    if (!can("verItinerarios")) { c.innerHTML = `<div class="placeholder"><b>Sin acceso</b></div>`; return; }
    if (state.itin.clientId) return renderItinEditor();
    c.innerHTML = `<div class="empty">Cargando itinerarios…</div>`;
    let all;
    try { all = await db.itinList(); } catch (err) { c.innerHTML = `<div class="placeholder"><b>No se pudo cargar</b>${esc(explainError(err))}<br><br>¿Ya se corrió el SQL de la entrega 1.5 en Supabase?</div>`; return; }
    if (state.view !== "itin" || state.itin.clientId) return;
    state.itin.list = all;
    drawItinList();
  }
  function drawItinList() {
    const c = $("#content"), F = state.itin.filters, all = state.itin.list || [];
    const byClient = {};
    all.forEach(x => { const k = String(x.client_id); (byClient[k] = byClient[k] || []).push(x); });
    let rows = Object.entries(byClient).map(([cid, vs]) => ({ cid, last: vs[0], n: vs.length, closed: vs.find(v => v.status === "cerrada"), shown: vs.filter(v => v.shown), client: clientById(cid) }));
    const q = F.q.trim().toLowerCase();
    rows = rows.filter(r => (!F.status || (F.status === "cerrada" ? r.closed : !r.closed)) && (!q || (r.client && (fullName(r.client).toLowerCase().includes(q) || String(r.client.number).includes(q)))))
      .sort((a, b) => String(b.last.created_at).localeCompare(String(a.last.created_at)));
    const chip = (v, l) => `<span class="chip ${F.status === v ? "on" : ""}" data-s="${v}">${l}</span>`;
    c.innerHTML = `
      <div class="pv-head"><div><h3>Itinerarios</h3><small>Uno por cliente, con todas sus versiones. Tocá un renglón para abrirlo.</small></div>${can("editarItinerarios") ? `<button class="btn gold" id="itNew">+ Nuevo itinerario</button>` : ""}</div>
      <div class="card"><div class="pv-tools"><input id="itQ" placeholder="Buscar cliente por nombre o número…" value="${esc(F.q)}"><div class="chips" id="itSt">${chip("", "Todos")}${chip("abierto", "Sin cerrar")}${chip("cerrada", "Cerrados")}</div></div>
      <div class="tablewrap"><table><thead><tr><th>Cliente</th><th>Viaje</th><th>Versiones</th><th>El cliente ve</th><th class="r">Total</th><th>Vendedor</th><th>Última</th></tr></thead>
      <tbody>${rows.map(r => { const cl = r.client || {}, see = r.shown.length ? r.shown : [r.last];
        return `<tr class="row" data-cid="${esc(r.cid)}"><td><span class="name">${esc(fullName(cl) || "Cliente")}</span><span class="sub">Nº ${esc(cl.number || "—")}${cl.lang ? " · " + cl.lang.toUpperCase() : ""}</span></td>
        <td class="num">${r.last.start_date ? fmtDate(r.last.start_date) + " → " + fmtDate(r.last.end_date) : "—"}</td><td>${r.n}${r.closed ? ` <span class="ist cerrada">cerrada v${r.closed.version}</span>` : ""}</td>
        <td>${see.length > 1 ? see.length + " opciones" : "v" + see[0].version}</td><td class="r"><b>${money(see[0]._total)}</b></td><td>${esc(userName(cl.seller_id))}</td><td class="num">${fmtDateTime(r.last.created_at)}</td></tr>`; }).join("") || `<tr><td colspan="7" class="empty">${all.length ? "Nada coincide con el filtro." : "Todavía no hay itinerarios. Tocá “+ Nuevo itinerario” o abrí un cliente desde la Acta."}</td></tr>`}</tbody></table></div>
      <div class="tfoot">${rows.length} cliente${rows.length === 1 ? "" : "s"} con itinerario</div></div>`;
    $("#itQ").addEventListener("input", e => { F.q = e.target.value; const pos = e.target.selectionStart; drawItinList(); const i = $("#itQ"); i.focus(); i.setSelectionRange(pos, pos); });
    $("#itSt").addEventListener("click", e => { const ch = e.target.closest(".chip"); if (!ch) return; F.status = ch.dataset.s; drawItinList(); });
    if ($("#itNew")) $("#itNew").addEventListener("click", newItinModal);
    c.querySelector("tbody").addEventListener("click", e => { const tr = e.target.closest("tr[data-cid]"); if (tr) openItinEditor(tr.dataset.cid); });
  }
  function newItinModal() {
    const has = new Set((state.itin.list || []).map(x => String(x.client_id)));
    const cls = state.clients.filter(c => !c.deleted_at).sort((a, b) => b.number - a.number);
    openModal(`<h3>Nuevo itinerario</h3><p>Elegí el cliente. Las fechas y los pasajeros se toman de su ficha.</p>
      <div class="field"><label>Cliente</label><input id="niQ" placeholder="Buscar por nombre o número…" autocomplete="off"></div>
      <ul class="list sel pick" id="niList"></ul><div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button></div>`);
    const draw = () => {
      const q = $("#niQ").value.trim().toLowerCase();
      $("#niList").innerHTML = cls.filter(c => !q || fullName(c).toLowerCase().includes(q) || String(c.number).includes(q)).slice(0, 40)
        .map(c => `<li data-id="${esc(c.id)}"><div class="grow"><b>${esc(fullName(c))}</b><small>Nº ${c.number} · ${c.arrival ? fmtDate(c.arrival) + " → " + fmtDate(c.departure) : "sin fechas"} · ${c.adults || 0} ad${c.minors ? " + " + c.minors + " men" : ""}</small></div>${has.has(String(c.id)) ? `<span class="ist guardada">ya tiene</span>` : ""}</li>`).join("") || `<li class="muted">No hay clientes con ese nombre.</li>`;
    };
    draw(); $("#niQ").addEventListener("input", draw); $("#niQ").focus();
    $("#mCancel").addEventListener("click", closeModal);
    $("#niList").addEventListener("click", e => { const li = e.target.closest("li[data-id]"); if (!li) return; closeModal(); openItinEditor(li.dataset.id); });
  }

  /* ---------- copia de trabajo y borrador local ---------- */
  // el borrador es de cada usuario y NO guarda costos (por si otra persona usa la misma compu)
  const DRAFT_KEY = id => "jm_itin_draft_" + ((state.me && state.me.id) || "x") + "_" + id;
  function stripCosts(w) { return Object.assign({}, w, { items: w.items.map(x => { const y = Object.assign({}, x); delete y._cost; return y; }) }); }
  function addCosts(w) {
    if (!can("verCostos")) return w;
    const byItem = {}; state.itin.versions.forEach(v => (v._items || []).forEach(x => { byItem[x.id] = x._cost; }));
    w.items.forEach(x => { if (!x._cost && x.from_item_id) x._cost = byItem[x.from_item_id] || null; });
    return w;
  }
  function flushDraft() {
    const I = state.itin; if (!_draftTimer) return; clearTimeout(_draftTimer); _draftTimer = null;
    if (I.clientId && I.dirty && I.work) try { localStorage.setItem(DRAFT_KEY(I.clientId), JSON.stringify({ baseId: I.baseId, at: Date.now(), work: stripCosts(I.work) })); } catch (e) { }
  }
  function readDraft(clientId) { try { const s = localStorage.getItem(DRAFT_KEY(clientId)); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function clearDraft(clientId) { try { localStorage.removeItem(DRAFT_KEY(clientId)); } catch (e) { } }
  let _draftTimer = null;
  function saveDraftSoon() {
    const I = state.itin; clearTimeout(_draftTimer);
    _draftTimer = setTimeout(() => { _draftTimer = null; try { localStorage.setItem(DRAFT_KEY(I.clientId), JSON.stringify({ baseId: I.baseId, at: Date.now(), work: stripCosts(I.work) })); } catch (e) { } const s = $("#itDraftAt"); if (s) s.textContent = "borrador guardado solo hace un momento"; }, 500);
  }
  function workFromVersion(v) {
    return {
      it: { start_date: v.start_date, end_date: v.end_date, adults: v.adults, minors_ages: v.minors_ages || "", adjustment: Number(v.adjustment) ? Number(v.adjustment) : "", adjustment_reason: v.adjustment_reason || "", client_note: v.client_note || "", show_item_prices: !!v.show_item_prices, fx_brl: v.fx_brl == null ? "" : Number(v.fx_brl) },
      hotels: (v._hotels || []).map(h => ({ name: h.name, date_from: h.date_from, date_to: h.date_to })),
      items: (v._items || []).map(x => ({ kind: x.kind, offer_id: x.offer_id, service_id: x.service_id, transfer_id: x.transfer_id, day: x.day, time: x.time || "", name_es: x.name_es,
        n_adults: x.n_adults, n_minors: x.n_minors, n_infants: x.n_infants, pax: x.pax, tier_label: x.tier_label,
        public_adult: x.public_adult == null ? null : Number(x.public_adult), public_minor: x.public_minor == null ? null : Number(x.public_minor),
        catalog_public_adult: x.catalog_public_adult == null ? null : Number(x.catalog_public_adult), catalog_public_minor: x.catalog_public_minor == null ? null : Number(x.catalog_public_minor),
        total_price: x.total_price == null ? null : Number(x.total_price), catalog_total_price: x.catalog_total_price == null ? null : Number(x.catalog_total_price),
        from_item_id: x.id, _cost: x._cost }))
    };
  }
  function workFromClient(cl) {
    return { it: { start_date: cl.arrival || null, end_date: cl.departure || null, adults: cl.adults == null ? 2 : cl.adults, minors_ages: cl.minors_ages || "", adjustment: "", adjustment_reason: "", client_note: "", show_item_prices: false, fx_brl: "" }, hotels: [], items: [] };
  }
  // la versión que el cliente está viendo hoy (la que se abre por defecto)
  function defaultBase(vs) { return vs.find(v => v.shown) || vs[0] || null; }
  function linkShows(vs) { const s = vs.filter(v => v.shown); return s.length ? s : vs.slice(0, 1); }

  /* ---------- abrir el editor ---------- */
  async function openItinEditor(clientId) {
    if (state.view !== "itin") { state.view = "itin"; $$("#nav a[data-view]").forEach(a => a.classList.toggle("on", a.dataset.view === "itin")); $("#pageTitle").textContent = TITLES.itin; }
    const I = state.itin; I.clientId = String(clientId); I.dirty = false; I.catCache = {}; I.trfCache = {}; I.recover = null;
    $("#content").innerHTML = `<div class="empty">Cargando itinerario…</div>`;
    try {
      if (!state.cat) await db.loadCatalog().catch(() => { });
      I.versions = await db.itinClient(I.clientId);
    } catch (err) { toast(explainError(err), "bad"); I.clientId = null; return renderItin(); }
    const base = defaultBase(I.versions);
    I.baseId = base ? base.id : null;
    I.work = base ? workFromVersion(base) : workFromClient(clientById(I.clientId) || {});
    const d = readDraft(I.clientId);
    if (d && d.work && can("editarItinerarios")) I.recover = d;
    renderItinEditor();
    loadSaleCosts();
    loadItinFlights();
  }
  async function loadItinFlights() {
    const I = state.itin; if (!I.clientId) return;
    try { const r = await state.supabase.from("trip_flights").select("*").eq("client_id", I.clientId); I.flights = r.error ? [] : r.data || []; } catch (e) { I.flights = []; }
    if (state.view === "itin" && state.itin.clientId === I.clientId && $("#itEd")) renderItinEditor();
  }
  // costo de venta (por experiencia, según el vendedor) y publicidad: solo Dirección los ve; se suman al resumen del itinerario
  function loadSaleCosts() {
    if (!can("admin")) return;
    const redraw = () => { const box = $("#itSum"); if (box) box.innerHTML = sumHTML(); };
    if (state.comRates === undefined) db.rpcRead("fin_commission_rates", {}).then(r => { state.comRates = {}; (r || []).forEach(x => { state.comRates[x.user_id] = Number(x.amount); }); redraw(); }).catch(() => { state.comRates = null; });
    db.rpcRead("fin_ad_rate", {}).then(r => { state.adRate = r && r.amount != null ? Number(r.amount) : 0; redraw(); }).catch(() => { state.adRate = null; });
  }
  async function reloadVersions(selectId) {
    const I = state.itin;
    I.versions = await db.itinClient(I.clientId);
    const v = I.versions.find(x => x.id === selectId) || defaultBase(I.versions);
    I.baseId = v ? v.id : null; I.work = v ? workFromVersion(v) : workFromClient(clientById(I.clientId) || {}); I.dirty = false;
    renderItinEditor();
  }
  function leaveItinEditor() {
    const I = state.itin;
    flushDraft(); I.clientId = null; I.dirty = false; renderItin();          // el borrador queda guardado en el navegador
  }

  /* ---------- editor ---------- */
  function renderItinEditor() {
    const I = state.itin, c = $("#content"), cl = clientById(I.clientId) || {}, W = I.work, it = W.it;
    const ed = can("editarItinerarios"), showCost = can("verCostos"), dis = ed ? "" : "disabled";
    const base = I.versions.find(v => v.id === I.baseId);
    const lang = cl.lang || "pt";
    const sees = new Set(linkShows(I.versions).map(v => v.id));
    let html = `<div class="it-top card">
      <div class="it-top-row"><button class="linkbtn" id="itBack">← Todos los itinerarios</button></div>
      <div class="it-client"><div><small>Nº ${esc(cl.number || "—")} · ${esc(countryName(cl.origin_country) || "país sin cargar")} · lo lee en <b>${esc(LANGS[lang] || lang)}</b> · vendedor: ${esc(userName(cl.seller_id))}</small><h3>${esc(fullName(cl) || "Cliente")}</h3>
        <small>${esc(it.adults)} adulto${Number(it.adults) === 1 ? "" : "s"}${agesCount(it.minors_ages) ? " + " + agesCount(it.minors_ages) + " menor" + (agesCount(it.minors_ages) > 1 ? "es" : "") + " (" + esc(it.minors_ages) + ")" : ""}${it.start_date ? " · " + fmtDate(it.start_date) + " → " + fmtDate(it.end_date) + "/" + String(it.end_date || "").slice(0, 4) : ""}</small></div>
        <div class="it-acts"><button class="btn" id="itPrev">👁 Vista previa</button>${ed ? `<button class="btn" id="itCopy">🔗 Copiar link</button><button class="btn primary" id="itSave">💾 Guardar</button>` : ""}</div></div>
      ${I.recover ? `<div class="draftbar">Tenés un <b>borrador sin guardar</b> de este itinerario (${esc(ago(new Date(I.recover.at).toISOString()))}). <button class="btn sm" id="itRecover">Recuperarlo</button> <button class="btn sm ghost" id="itDiscard">Descartarlo</button></div>`
        : I.dirty ? `<div class="draftbar">✎ Tenés cambios sin guardar${base ? " desde la versión " + base.version : ""} (<span id="itDraftAt">borrador guardado solo</span>). Tocá <b>Guardar</b> para que el cliente los vea, o <b>Vista previa</b> para mirarlos antes.</div>`
        : base ? `<div class="okbar">Estás viendo la <b>versión ${base.version}</b>${base.option_name ? " · “" + esc(base.option_name) + "”" : ""}${sees.has(base.id) ? " · es la que ve el cliente" : ""}. Cualquier cambio que hagas y guardes crea una versión nueva.</div>`
        : `<div class="okbar">Todavía no hay versiones guardadas. Armalo y tocá <b>Guardar</b>: el cliente lo ve en su link.</div>`}
    </div>`;
    // versiones
    if (I.versions.length) html += versionsCardHTML(sees);
    // viaje
    const nAges = agesCount(it.minors_ages);
    const warnAges = cl.minors && nAges < cl.minors ? `<span class="help warn">La ficha dice ${cl.minors} menor${cl.minors > 1 ? "es" : ""}: cargá sus edades para calcular bien los precios.</span>` : `<span class="help">Separadas por coma, ej. 3, 7, 12. Cada servicio decide quién paga como menor y quién no paga (bebés).</span>`;
    html += `<div class="card it-sec"><h3 class="t">Viaje</h3><div class="pad"><div class="grid4">
        <div class="field"><label>Llegada</label><input type="date" data-f="start_date" value="${esc(it.start_date || "")}" ${dis}></div>
        <div class="field"><label>Salida</label><input type="date" data-f="end_date" value="${esc(it.end_date || "")}" ${dis}></div>
        <div class="field"><label>Adultos</label><input type="number" min="0" data-f="adults" value="${esc(it.adults)}" ${dis}></div>
        <div class="field"><label>Edades de los menores</label><input data-f="minors_ages" value="${esc(it.minors_ages || "")}" placeholder="ej. 3, 7, 12" ${dis}>${warnAges}</div>
      </div></div></div>`;
    html += `<div class="card it-sec"><h3 class="t">Hoteles${ed ? `<button class="btn sm" id="itAddHotel">+ Agregar hotel</button>` : ""}</h3><div class="pad" id="itHotels">${W.hotels.map((h, k) => `<div class="hotel-row" data-k="${k}">
        <div class="field"><label>Hotel</label><input data-h="name" value="${esc(h.name || "")}" placeholder="Nombre del hotel" ${dis}></div>
        <div class="field"><label>Desde</label><input type="date" data-h="date_from" value="${esc(h.date_from || "")}" ${dis}></div>
        <div class="field"><label>Hasta</label><input type="date" data-h="date_to" value="${esc(h.date_to || "")}" ${dis}></div>
        ${ed ? `<button class="btn sm ghost danger" data-act="delhotel" title="Quitar">✕</button>` : ""}</div>`).join("") || `<div class="muted" style="padding:4px 0 10px">Sin hotel cargado.</div>`}</div></div>`;
    // días
    const days = daysBetween(it.start_date, it.end_date), inRange = new Set(days);
    const byDay = {}; W.items.forEach(x => { (byDay[x.day] = byDay[x.day] || []).push(x); });
    Object.values(byDay).forEach(l => l.sort((a, b) => (a.time || "99").localeCompare(b.time || "99")));
    const out = Object.keys(byDay).filter(d => !inRange.has(d)).sort();
    const itemRow = x => {
      const k = W.items.indexOf(x), isT = x.kind === "transfer", pub = itemPublic(x), cost = itemCost(x);
      const changed = isT ? (x.catalog_total_price != null && !sameVal(x.total_price, x.catalog_total_price))
        : (x.catalog_public_adult != null && !sameVal(x.public_adult, x.catalog_public_adult)) || (x.catalog_public_minor != null && !sameVal(x.public_minor, x.catalog_public_minor));
      const prov = showCost && x._cost && x._cost.provider_id ? ((provById(x._cost.provider_id) || {}).name || x._cost.provider_name || "") : (showCost && x._cost && x._cost.provider_name) || "";
      return `<div class="it-row" data-k="${k}">
        <div class="c-time"><input type="time" data-i="time" value="${esc(x.time || "")}" ${dis}>${ed && days.length ? `<select data-i="day" title="Mover a otro día">${days.map((d, n) => `<option value="${d}" ${d === x.day ? "selected" : ""}>Día ${n + 1}</option>`).join("")}${inRange.has(x.day) ? "" : `<option value="${x.day}" selected>${fmtDate(x.day)}</option>`}</select>` : ""}</div>
        <div class="c-name"><b>${esc(x.name_es)}</b><small>${prov ? esc(prov) + " · " : ""}${paxText(x)}${x.n_infants ? " (bebés sin cargo)" : ""}</small>${noPriceItem(x) ? `<small class="warn">${isT ? "sin precio para este tramo o mes: cargalo a mano" : "sin valor del mes: cargalo a mano"}</small>` : changed ? `<small class="warn">valor cambiado a mano (catálogo: ${isT ? money(x.catalog_total_price) : money(x.catalog_public_adult) + " / " + money(x.catalog_public_minor)})</small>` : ""}</div>
        ${isT ? `<div class="c-pr"><label>Precio</label><input inputmode="decimal" data-i="total_price" value="${x.total_price == null ? "" : Number(x.total_price)}" ${dis}></div><div class="c-pr"></div>`
        : `<div class="c-pr"><label>Adulto</label><input inputmode="decimal" data-i="public_adult" value="${x.public_adult == null ? "" : Number(x.public_adult)}" ${dis}></div>
        <div class="c-pr"><label>Menor</label><input inputmode="decimal" data-i="public_minor" value="${x.public_minor == null ? "" : Number(x.public_minor)}" ${dis}></div>`}
        <div class="c-sub"><label>Subtotal</label><b>${money(pub)}</b>${showCost ? (isT ? (cost == null ? `<small>chofer propio · sin costos cargados</small>` : `<small title="chofer ${money(trfCostEst(x).drv)} · alquiler ${money(trfCostEst(x).rent)} · combustible ${money(trfCostEst(x).fuel)} · peajes ${money(trfCostEst(x).toll)}">costo est. ${money(cost)} · <span class="${pub - cost < 0 ? "neg" : "pos"}">gan. ${money(pub - cost)}</span></small>`) : `<small>costo ${cost == null ? "—" : money(cost)} · <span class="${pub - (cost || 0) < 0 ? "neg" : "pos"}">gan. ${money(pub - (cost || 0))}</span></small>`) : ""}</div>
        <div class="c-x">${ed ? `<button class="btn sm ghost danger" data-act="delitem" title="Quitar">✕</button>` : ""}</div>
        ${isAirportTrf(x) ? (() => { const f = flightOf(I.flights, I.clientId, x.transfer_id, x.day) || {}, out = flightDir(x.name_es) === "out";
          return `<div class="c-fl"><span class="fl-ic" aria-hidden="true">✈</span><b>Vuelo</b>
            <input data-fl="airline" value="${esc(f.airline || "")}" placeholder="Aerolínea" maxlength="60" ${dis} aria-label="Aerolínea">
            <input data-fl="flight_no" value="${esc(f.flight_no || "")}" placeholder="Nº de vuelo (ej. AA1234)" maxlength="12" ${dis} aria-label="Número de vuelo">
            <label class="fl-t">${out ? "sale" : "llega"} <input type="time" data-fl="flight_time" value="${esc(f.flight_time || "")}" ${dis} aria-label="${out ? "Horario de salida del vuelo" : "Horario de llegada del vuelo"}"></label>
            <span class="fl-st muted">${f.id ? "se guarda solo" : ""}</span></div>`; })() : ""}</div>`;
    };
    html += `<div class="card it-sec"><h3 class="t">Día por día${ed && W.items.length ? `<button class="btn sm" id="itRefresh" title="Trae los valores actuales de Proveedores y Traslados">↻ Actualizar precios del catálogo</button>` : ""}</h3><div class="pad">`;
    if (!days.length) html += `<div class="muted">Cargá la llegada y la salida (arriba) para ver los días del viaje.</div>`;
    days.forEach((d, n) => {
      const l = byDay[d] || [];
      html += `<div class="day"><div class="day-h"><b>${esc(dayLabel(d, n))}</b><span class="muted">${dayCount(l)}</span></div>${l.map(itemRow).join("")}${ed ? `<div class="day-add"><button class="btn sm add-svc" data-day="${d}">+ Servicio</button><button class="btn sm add-trf" data-day="${d}">+ Traslado</button></div>` : ""}</div>`;
    });
    if (out.length) html += `<div class="day out"><div class="day-h"><b>Fuera de las fechas del viaje</b><span class="muted">movelos a un día del viaje o quitalos</span></div>${out.map(d => byDay[d].map(itemRow).join("")).join("")}</div>`;
    html += `</div></div>`;
    // precio
    html += `<div class="it-price"><div class="card it-sec"><h3 class="t">Precio, cotización y nota</h3><div class="pad">
        <div class="grid2"><div class="field"><label>Ajuste o descuento (US$, negativo = descuento)</label><input inputmode="decimal" data-f="adjustment" value="${esc(it.adjustment)}" placeholder="ej. -100" ${dis}></div>
        <div class="field"><label>Motivo del ajuste (interno, el cliente no lo ve)</label><input data-f="adjustment_reason" value="${esc(it.adjustment_reason || "")}" ${dis}></div></div>
        <div class="field"><label>Cotización para pagar en reales por Pix (R$ por cada US$)</label><input inputmode="decimal" data-f="fx_brl" value="${esc(it.fx_brl)}" placeholder="ej. 5,50" ${dis}><span class="help">Cada versión guarda la suya. Vacío = el cliente ve solo dólares.</span></div>
        <div class="field"><label>Nota para el cliente (escribila en ${esc(LANGS[lang] || lang)})</label><textarea rows="2" data-f="client_note" ${dis}>${esc(it.client_note || "")}</textarea></div>
        <div class="field"><label>Qué precios ve el cliente</label><select data-f="show_item_prices" ${dis}><option value="0" ${it.show_item_prices ? "" : "selected"}>Solo el total del viaje</option><option value="1" ${it.show_item_prices ? "selected" : ""}>El total y el precio de cada servicio</option></select></div>
      </div></div>
      <div class="sum" id="itSum">${sumHTML()}</div></div>`;
    if (I.versions.length) html += historyCardHTML();
    c.innerHTML = `<div id="itEd">${html}</div>`;
    wireItinEditor();
  }
  function sumHTML() {
    const I = state.itin, W = I.work, it = W.it, showCost = can("verCostos");
    const sub = W.items.reduce((a, x) => a + itemPublic(x), 0), adjN = numSigned(it.adjustment), adj = Number.isNaN(adjN) ? 0 : Number(adjN || 0), total = sub + adj;
    const costT = W.items.reduce((a, x) => a + (itemCost(x) || 0), 0), fx = numFx(it.fx_brl);
    const payers = paxOf(it);
    return `<div class="l"><span>Servicios y traslados (${W.items.length})</span><span>${money(sub)}</span></div>${adj ? `<div class="l"><span>Ajuste${it.adjustment_reason ? " · " + esc(it.adjustment_reason) : ""}</span><span>${adj < 0 ? "−" : "+"} ${money(Math.abs(adj))}</span></div>` : ""}
      <div class="l big"><span>Total</span><span>${money(total)}</span></div>
      ${fx && !Number.isNaN(fx) ? `<div class="l pix"><span>Pagando por Pix (${String(fx).replace(".", ",")})</span><b>R$ ${Math.round(total * fx).toLocaleString("es-AR")}</b></div>` : ""}
      ${payers ? `<div class="l sm"><span>Promedio por pasajero (${payers})</span><span>${money(Math.round(total / payers))}</span></div>` : ""}
      ${showCost ? (() => {
        const cl = clientById(I.clientId) || {}, seller = cl.seller_id, known = can("admin") && state.comRates && state.adRate != null;
        const nExp = W.items.filter(x => x.kind === "service").length, unit = known && seller ? (state.comRates[seller] || 0) : 0;
        const venta = unit * nExp, ad = known && W.items.length ? state.adRate : 0, cost = costT + venta + ad, gan = total - cost;
        return `<div class="l sm sep"><span>Costo de servicios y traslados${W.items.some(x => x.kind === "transfer") ? "<br><small>traslados: chofer, alquiler, combustible y peajes estimados</small>" : ""}</span><span>${money(costT)}</span></div>
          ${known ? `<div class="l sm"><span>Costo de venta${unit ? ` <small>(${nExp} experiencia${nExp === 1 ? "" : "s"} × ${money(unit)} · ${esc(userName(seller))})</small>` : seller ? " <small>(el vendedor no tiene costo de venta)</small>" : " <small>(la ficha no tiene vendedor)</small>"}</span><span>${money(venta)}</span></div>
          <div class="l sm"><span>Publicidad</span><span>${money(ad)}</span></div>
          <div class="l sm"><span><b>Costo total</b></span><b>${money(cost)}</b></div>` : can("admin") ? "" : `<div class="l sm"><span><small>el costo de venta y la publicidad los ve Dirección</small></span><span></span></div>`}
          <div class="l"><span>Ganancia</span><b class="${gan < 0 ? "neg" : "pos"}">${money(gan)}${total > 0 ? " · " + Math.round(gan * 100 / total) + "%" : ""}</b></div>`;
      })() : ""}`;
  }
  function versionsCardHTML(sees) {
    const I = state.itin, ed = can("editarItinerarios"), dis = ed ? "" : "disabled";
    return `<div class="card it-sec"><h3 class="t">Versiones <span class="muted" style="font-weight:500">· la más nueva arriba · el tilde y el nombre se guardan al instante</span></h3>
      <div class="tablewrap"><table class="vers-t"><thead><tr><th>Nombre de la opción<br><span class="lc">(lo ve el cliente)</span></th><th>Guardada</th><th class="r">Ítems</th><th class="r">Total</th><th>Mostrar al<br>pasajero</th><th>Estado</th><th></th><th></th></tr></thead>
      <tbody>${I.versions.map(v => { const tot = versionTotal(v), fx = v.fx_brl ? Number(v.fx_brl) : null;
        return `<tr data-id="${v.id}" class="${v.id === I.baseId ? "cur" : ""}"><td><input class="opt" data-act="name" value="${esc(v.option_name || "")}" placeholder="Sin nombre" ${dis}></td>
          <td class="nowrap">${fmtDateTime(v.created_at)}<span class="sub">v${v.version} · por ${esc(userName(v.created_by))}</span></td><td class="r">${(v._items || []).length}</td>
          <td class="r nowrap"><b>${money(tot)}</b><span class="sub">${fx ? "R$ " + Math.round(tot * fx).toLocaleString("es-AR") + " · Pix " + String(fx).replace(".", ",") : "sin cotización"}</span></td>
          <td><input type="checkbox" class="chk" data-act="shown" ${v.shown ? "checked" : ""} ${dis} title="Mostrar al pasajero"></td>
          <td>${v.status === "cerrada" ? `<span class="ist cerrada">CERRADA</span> ` : ""}${sees.has(v.id) ? `<span class="ist aplicada">${v.shown ? "APLICADA" : "APLICADA · última"}</span>` : `<span class="ist noapl">NO APLICADA</span>`}</td>
          <td class="nowrap">${v.id === I.baseId ? `<span class="muted">abierta</span>` : `<button class="btn sm" data-act="open">Abrir</button>`}</td>
          <td>${ed && v.status !== "cerrada" ? `<button class="btn sm" data-act="close">Cerrar</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
      <div class="note">Con <b>un</b> tilde el cliente ve esa sola; con <b>varios</b>, ve un botón por opción (la más nueva se abre primero). Sin ningún tilde ve la última guardada, así el link nunca queda vacío. <b>Cerrar</b> marca la que el cliente eligió y pagó (solo una).</div></div>`;
  }
  function historyCardHTML() {
    const I = state.itin;
    return `<div class="card it-sec"><h3 class="t">Historial <span class="muted" style="font-weight:500">· todo lo que se guardó, con quién y cuándo</span></h3><ul class="list hist">${I.versions.map(v => {
      const items = v._items || [], tr = items.filter(x => x.kind === "transfer").length, sv = items.length - tr;
      return `<li data-id="${v.id}"><div class="hd"><b>${fmtDateLong(v.created_at)}</b><small>v${v.version} · ${esc(userName(v.created_by))}${v.option_name ? " · “" + esc(v.option_name) + "”" : ""}</small></div>
        <div class="grow">${Number(v.adults) + agesCount(v.minors_ages)} pax · ${sv} servicio${sv === 1 ? "" : "s"} · ${tr} traslado${tr === 1 ? "" : "s"} · <b>${money(versionTotal(v))}</b><small style="display:block">${v.client_note ? "“" + esc(v.client_note.slice(0, 90)) + (v.client_note.length > 90 ? "…" : "") + "”" : "sin notas"}</small></div>
        <button class="btn sm" data-act="xls">⬇ Excel</button></li>`; }).join("")}</ul></div>`;
  }

  function wireItinEditor() {
    const I = state.itin, W = I.work, root = $("#itEd"); if (!root) return;
    const ed = can("editarItinerarios");
    const changed = (redraw) => { I.dirty = true; saveDraftSoon(); if (redraw) renderItinEditor(); else { refreshLive(); showDirtyBar(); } };
    root.addEventListener("input", e => {
      if (!ed) return; const t = e.target;
      if (t.dataset.f) {
        W.it[t.dataset.f] = t.dataset.f === "show_item_prices" ? t.value === "1" : t.value;
        if (t.dataset.f === "adults" || t.dataset.f === "minors_ages") { recountLocal(); }
        changed(false);
      } else if (t.dataset.h) { W.hotels[+t.closest(".hotel-row").dataset.k][t.dataset.h] = t.value; changed(false); }
      else if (t.dataset.i) {
        const x = W.items[+t.closest(".it-row").dataset.k];
        if (["public_adult", "public_minor", "total_price"].includes(t.dataset.i)) { const v = numOrNull(t.value); x[t.dataset.i] = Number.isNaN(v) ? x[t.dataset.i] : v; }
        else if (t.dataset.i !== "day") x[t.dataset.i] = t.value;
        changed(false);
      }
    });
    root.addEventListener("change", async e => {
      const t = e.target;
      if (t.dataset.act === "shown" || t.dataset.act === "name") return onVersionDisplay(t);
      if (!ed) return;
      if (t.dataset.fl) {
        const row = t.closest(".it-row"), x = W.items[+row.dataset.k], vals = {}; $$("[data-fl]", row).forEach(i => { vals[i.dataset.fl] = i.value.trim(); });
        const st = $(".fl-st", row);
        try { const f = await saveFlight(I.clientId, x.transfer_id, x.day, vals); I.flights = (I.flights || []).filter(o => o.id !== f.id).concat([f]); if (st) { st.textContent = "✓ guardado"; st.className = "fl-st ok"; } }
        catch (err) { toast(explainError(err), "bad"); if (st) { st.textContent = "no se guardó"; st.className = "fl-st warnc"; } }
        return;
      }
      if (t.dataset.f === "show_item_prices") { W.it.show_item_prices = t.value === "1"; changed(false); }
      if (t.dataset.i === "day") {
        const x = W.items[+t.closest(".it-row").dataset.k], mate = vehMate(W.items, x), old = x.day, f = isAirportTrf(x) ? flightOf(I.flights, I.clientId, x.transfer_id, old) : null;
        x.day = t.value; if (mate) mate.day = t.value;
        if (f) saveFlight(I.clientId, x.transfer_id, x.day, f, old).then(n => { I.flights = (I.flights || []).filter(o => o.id !== n.id).concat([n]); }).catch(err => toast(explainError(err), "bad"));
        changed(true);
      }
      if (t.dataset.f === "start_date" || t.dataset.f === "end_date") changed(true);
      if (t.dataset.f === "adults" || t.dataset.f === "minors_ages") { await requoteTransfers(); changed(true); }
    });
    root.addEventListener("click", async e => {
      const b = e.target.closest("button,a"); if (!b) return;
      if (b.id === "itBack") return leaveItinEditor();
      if (b.id === "itPrev") return previewItin();
      if (b.id === "itCopy") return copyLink();
      if (b.id === "itSave") return saveItinVersion();
      if (b.id === "itRecover") { I.work = addCosts(I.recover.work); I.baseId = I.versions.some(v => v.id === I.recover.baseId) ? I.recover.baseId : I.baseId; I.recover = null; I.dirty = true; renderItinEditor(); toast("Borrador recuperado. Revisalo y tocá Guardar.", "ok"); return; }
      if (b.id === "itDiscard") { clearDraft(I.clientId); I.recover = null; renderItinEditor(); return; }
      if (b.id === "itRefresh") return refreshPrices();
      const tr = b.closest("tr[data-id]");
      if (b.dataset.act === "open" && tr) return openVersion(tr.dataset.id);
      if (b.dataset.act === "close" && tr) return closeVersion(tr.dataset.id);
      const li = b.closest("li[data-id]");
      if (b.dataset.act === "xls" && li) return exportVersion(I.versions.find(v => v.id === li.dataset.id));
      if (!ed) return;
      if (b.dataset.act === "delhotel") { W.hotels.splice(+b.closest(".hotel-row").dataset.k, 1); changed(true); }
      else if (b.dataset.act === "delitem") { const x = W.items[+b.closest(".it-row").dataset.k], mate = vehMate(W.items, x); W.items.splice(W.items.indexOf(x), 1); if (mate && x.kind === "service") { W.items.splice(W.items.indexOf(mate), 1); toast("Se quitó también su vehículo (" + mate.name_es + ").", "ok"); } changed(true); }
      else if (b.id === "itAddHotel") { W.hotels.push({ name: "", date_from: W.it.start_date || null, date_to: W.it.end_date || null }); changed(true); const ins = $$("#itHotels [data-h=name]"); if (ins.length) ins[ins.length - 1].focus(); }
      else if (b.classList.contains("add-svc")) pickServiceModal(b.dataset.day);
      else if (b.classList.contains("add-trf")) pickTransferModal(b.dataset.day);
    });
  }
  function showDirtyBar() {
    const I = state.itin, bar = $("#itEd .okbar"); if (!bar || !I.dirty) return;
    const base = I.versions.find(v => v.id === I.baseId);
    bar.outerHTML = `<div class="draftbar">✎ Tenés cambios sin guardar${base ? " desde la versión " + base.version : ""} (<span id="itDraftAt">borrador guardado solo</span>). Tocá <b>Guardar</b> para que el cliente los vea, o <b>Vista previa</b> para mirarlos antes.</div>`;
  }
  function refreshLive() {
    const I = state.itin;
    $$("#itEd .it-row").forEach(row => { const x = I.work.items[+row.dataset.k]; const s = $(".c-sub b", row); if (x && s) s.textContent = money(itemPublic(x)); });
    const box = $("#itSum"); if (box) box.innerHTML = sumHTML();
  }
  function recountLocal() {
    const W = state.itin.work;
    W.items.forEach(x => { if (x.kind === "transfer") return; const n = countsFor(W.it, rulesFor(x.service_id)); x.n_adults = n.a; x.n_minors = n.m; x.n_infants = n.i; });
  }
  // con otra cantidad de pasajeros, cada traslado pasa al tramo que corresponde (si su precio no se tocó a mano, toma el nuevo)
  async function requoteTransfers() {
    const W = state.itin.work, px = paxOf(W.it);
    for (const x of W.items.filter(i => i.kind === "transfer")) {
      if (x.pax === px) continue;
      let list = []; try { list = await trfFor(x.day.slice(0, 7)); } catch (e) { }
      const q = quoteFrom(list, x.transfer_id, px), manual = !sameVal(x.total_price, x.catalog_total_price);
      x.pax = px; x.tier_label = q.label; x.catalog_total_price = q.price; if (!manual) x.total_price = q.price;
    }
  }
  async function refreshPrices() {
    const I = state.itin, W = I.work;
    if (!confirm("¿Traer los valores actuales del catálogo? Se reemplazan los precios de todas las líneas, también los que cambiaste a mano.")) return;
    let missing = 0;
    try {
      for (const x of W.items) {
        const ym = x.day.slice(0, 7);
        if (x.kind === "transfer") { const q = quoteFrom(await trfFor(ym), x.transfer_id, paxOf(W.it)); x.total_price = q.price; x.catalog_total_price = q.price; x.tier_label = q.label; x.pax = paxOf(W.it); if (q.price == null) missing++; continue; }
        const e = (await catFor(ym)).find(o => o.offer_id === x.offer_id);
        if (!e) { missing++; continue; }
        x.public_adult = e.public_adult == null ? null : Number(e.public_adult); x.public_minor = e.public_minor == null ? null : Number(e.public_minor);
        x.catalog_public_adult = x.public_adult; x.catalog_public_minor = x.public_minor; x.from_item_id = null;
        if (can("verCostos")) x._cost = { provider_name: e.provider, agency_adult: e.agency_adult, agency_minor: e.agency_minor };
        if (x.public_adult == null) missing++;
      }
    } catch (err) { return toast(explainError(err), "bad"); }
    I.dirty = true; saveDraftSoon(); renderItinEditor();
    toast(missing ? "Precios actualizados. " + missing + " línea(s) no tienen valor en el catálogo: revisalas." : "Precios actualizados con el catálogo. Tocá Guardar para crear la versión.", missing ? "bad" : "ok");
  }
  async function onVersionDisplay(t) {
    const I = state.itin, id = t.closest("tr").dataset.id;
    try {
      if (t.dataset.act === "shown") await db.rpcOk("set_itin_display", { p_id: id, p_shown: t.checked, p_name: null });
      else await db.rpcOk("set_itin_display", { p_id: id, p_shown: null, p_name: t.value });
      const v = I.versions.find(x => x.id === id); if (v) { if (t.dataset.act === "shown") v.shown = t.checked; else v.option_name = t.value.trim() || null; }
      toast(t.dataset.act === "shown" ? (t.checked ? "Ahora el cliente ve esta versión." : "Esta versión ya no se muestra.") : "Nombre guardado.", "ok");
      if (t.dataset.act === "shown") { const keepWork = I.work, keepDirty = I.dirty; I.versions = await db.itinClient(I.clientId); I.work = keepWork; I.dirty = keepDirty; renderItinEditor(); }
    } catch (err) { toast(explainError(err), "bad"); t.checked = !t.checked; }
  }
  function openVersion(id) {
    const I = state.itin;
    if (I.dirty && !confirm("Tenés cambios sin guardar. Si abrís otra versión se pierden. ¿Abrirla igual?")) return;
    const v = I.versions.find(x => x.id === id); if (!v) return;
    I.baseId = v.id; I.work = workFromVersion(v); I.dirty = false; clearDraft(I.clientId); I.recover = null; renderItinEditor();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function closeVersion(id) {
    const I = state.itin, v = I.versions.find(x => x.id === id), cl = clientById(I.clientId);
    if (!v) return;
    const prev = I.versions.find(x => x.status === "cerrada");
    if (!confirm("¿El cliente eligió y pagó la versión " + v.version + (v.option_name ? " (“" + v.option_name + "”)" : "") + "? Queda CERRADA y es la que se usa para cobrar y operar." + (prev ? " La versión " + prev.version + " deja de estar cerrada." : ""))) return;
    try {
      await db.rpcOk("close_itinerary", { p_itin: id });
      const keepWork = I.work, keepDirty = I.dirty; I.versions = await db.itinClient(I.clientId); I.work = keepWork; I.dirty = keepDirty; renderItinEditor();
      toast("Versión " + v.version + " cerrada.", "ok");
      if (cl && cl.lead_status !== "cerrado" && can("editarClientes") && confirm("¿Pasar la ficha de " + fullName(cl) + " a “Cerrado” en la Acta?")) {
        try { const saved = await db.updateClient(cl.id, cl.updated_at, { lead_status: "cerrado" }); const k = state.clients.findIndex(x => x.id === saved.id); if (k >= 0) state.clients[k] = saved; toast("Ficha pasada a Cerrado.", "ok"); }
        catch (err) { toast(err.conflict ? "La ficha cambió mientras tanto: pasala a Cerrado desde la Acta." : explainError(err), "bad"); }
      }
    } catch (err) { toast(explainError(err), "bad"); }
  }
  async function copyLink() {
    const I = state.itin;
    try {
      I.token = I.token || await db.rpcOk("get_client_link", { p_client: I.clientId });
      const t = roteiroUrl(I.token);
      const done = () => toast(I.versions.length ? "Link copiado. Pegalo en el WhatsApp del cliente." : "Link copiado. Ojo: todavía no guardaste ninguna versión, el cliente va a ver “en preparación”.", "ok");
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, () => prompt("Copiá el link:", t)); else prompt("Copiá el link:", t);
    } catch (err) { toast(explainError(err), "bad"); }
  }

  /* ---------- guardar = versión nueva ---------- */
  function validateWork() {
    const W = state.itin.work, it = W.it;
    if (!W.items.length) return "Agregá al menos un servicio o traslado antes de guardar.";
    if (W.items.some(noPriceItem)) return "Hay servicios o traslados sin precio. Cargalos antes de guardar.";
    if (it.start_date && it.end_date && it.end_date < it.start_date) return "La salida no puede ser antes que la llegada.";
    if (W.hotels.some(h => !String(h.name || "").trim())) return "Hay un hotel sin nombre (escribilo o quitá ese renglón).";
    if (Number.isNaN(numSigned(it.adjustment))) return "El ajuste tiene que ser un número.";
    if (Number.isNaN(numFx(it.fx_brl))) return "La cotización tiene que ser un número mayor a 0 (ej. 5,50).";
    return null;
  }
  function payloadOf(W) {
    const it = W.it, adj = numSigned(it.adjustment), fx = numFx(it.fx_brl);
    return {
      start_date: it.start_date || null, end_date: it.end_date || null, adults: Math.max(0, parseInt(it.adults, 10) || 0), minors_ages: String(it.minors_ages || "").trim() || null,
      adjustment: adj == null ? 0 : adj, adjustment_reason: String(it.adjustment_reason || "").trim() || null, client_note: String(it.client_note || "").trim() || null,
      show_item_prices: !!it.show_item_prices, fx_brl: fx,
      hotels: W.hotels.map(h => ({ name: String(h.name).trim(), date_from: h.date_from || null, date_to: h.date_to || null })),
      items: W.items.slice().sort((a, b) => a.day.localeCompare(b.day) || (a.time || "99").localeCompare(b.time || "99")).map(x => x.kind === "transfer"
        ? { kind: "transfer", transfer_id: x.transfer_id, day: x.day, time: x.time || null, total_price: x.total_price, catalog_total_price: x.catalog_total_price, from_item_id: x.from_item_id || null }
        : { kind: "service", offer_id: x.offer_id, day: x.day, time: x.time || null, public_adult: x.public_adult, public_minor: x.public_minor, catalog_public_adult: x.catalog_public_adult, catalog_public_minor: x.catalog_public_minor, from_item_id: x.from_item_id || null })
    };
  }
  async function saveItinVersion() {
    const I = state.itin, msg = validateWork(); if (msg) return toast(msg, "bad");
    const shown = I.versions.filter(v => v.shown), base = I.versions.find(v => v.id === I.baseId);
    const nextV = (I.versions[0] ? I.versions[0].version : 0) + 1;
    if (!shown.length) return doSave("auto", null);
    const baseShown = base && base.shown;
    openModal(`<h3>Guardar versión ${nextV}</h3>
      <p>${baseShown ? `Estás cambiando <b>${base.option_name ? "“" + esc(base.option_name) + "”" : "la versión " + base.version}</b>, que el cliente está viendo en su link.` : `El cliente hoy ve ${shown.length > 1 ? shown.length + " opciones" : "<b>" + (shown[0].option_name ? "“" + esc(shown[0].option_name) + "”" : "la versión " + shown[0].version) + "</b>"}. ¿Qué hacemos con esta versión nueva?`}</p>
      <form id="svForm">
        <label class="choice on"><input type="radio" name="m" value="replace" checked><span class="rd"></span><div><b>${baseShown ? "Reemplazarla" : "Reemplazar lo que ve el cliente"}</b><small>${baseShown ? "El cliente pasa a ver esta versión con el mismo nombre. La anterior queda en el historial." : "El cliente pasa a ver solo esta versión. Las anteriores quedan en el historial."}</small></div></label>
        <label class="choice"><input type="radio" name="m" value="add"><span class="rd"></span><div><b>Sumarla como otra opción</b><small>El cliente ve ${shown.length > 1 ? "todas" : "las dos"} y elige. Nombre: <input name="nm" class="opt" placeholder="Ej.: Con crucero" style="margin-top:4px"></small></div></label>
        <label class="choice"><input type="radio" name="m" value="hidden"><span class="rd"></span><div><b>Guardar sin mostrarla todavía</b><small>Queda guardada; el cliente sigue viendo lo mismo de antes.</small></div></label>
        <div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button><button type="submit" class="btn primary">Guardar</button></div></form>`);
    const f = $("#svForm");
    f.addEventListener("change", () => $$(".choice", f).forEach(ch => ch.classList.toggle("on", $("input[type=radio]", ch).checked)));
    f.nm.addEventListener("focus", () => { f.querySelector("input[value=add]").checked = true; f.dispatchEvent(new Event("change")); });
    $("#mCancel").addEventListener("click", closeModal);
    f.addEventListener("submit", e => { e.preventDefault(); const m = f.m.value; closeModal(); doSave(m, m === "add" ? f.nm.value.trim() || null : null); });
  }
  async function doSave(mode, name) {
    const I = state.itin, btn = $("#itSave"); if (btn) btn.disabled = true; setSync("busy", "Guardando…");
    try {
      const id = await db.rpcOk("save_itinerary_version", { p_client: I.clientId, p_base: I.baseId, p_data: payloadOf(I.work), p_mode: mode, p_name: name });
      clearDraft(I.clientId); I.recover = null;
      await reloadVersions(id);
      const v = I.versions.find(x => x.id === id), sees = new Set(linkShows(I.versions).map(x => x.id));
      toast("Versión " + (v ? v.version : "") + " guardada. " + (sees.has(id) ? "El cliente ya la ve en su link." : "No se muestra al cliente."), "ok");
      setSync("ok", "Guardado " + ago(new Date().toISOString()));
    } catch (err) { toast(explainError(err), "bad"); setSync("ok", ""); if (btn) btn.disabled = false; }
  }

  /* ---------- vista previa (sin guardar): el link del cliente con la copia de trabajo ---------- */
  function previewItin() {
    const I = state.itin, W = I.work, cl = clientById(I.clientId) || {}, lg = cl.lang || "pt";
    const nm = x => (lg === "pt" ? x.name_pt : lg === "en" ? x.name_en : null) || x.name_es;
    const items = W.items.map(x => {
      const s = x.kind === "transfer" ? trfById(x.transfer_id) || {} : svcById(x.service_id) || {};
      const st = state.serviceTypes.find(t => t.id === s.service_type_id);
      return { day: x.day, time: x.time || null, kind: x.kind, name: nm(Object.assign({ name_es: x.name_es }, s)), desc: (lg === "pt" ? s.desc_pt : lg === "en" ? s.desc_en : null) || s.desc_es || null,
        image: s.image_url || null, icon: x.kind === "transfer" ? "transfer" : (st ? st.name.toLowerCase() : ""),
        pax: x.kind === "transfer" ? { a: x.pax, m: 0, i: 0 } : { a: x.n_adults, m: x.n_minors, i: x.n_infants }, price: W.it.show_item_prices ? itemPublic(x) : null };
    }).sort((a, b) => a.day.localeCompare(b.day) || (a.time || "99").localeCompare(b.time || "99"));
    const total = workTotal(W), fx = numFx(W.it.fx_brl), adj = numSigned(W.it.adjustment);
    const base = I.versions.find(v => v.id === I.baseId);
    const data = { lang: lg, number: cl.number, name: cl.first_name || null, wa: waNumber() || null, preview: true, options: [{
      name: base && base.option_name || null, version: (I.versions[0] ? I.versions[0].version : 0) + (I.dirty || !base ? 1 : 0), confirmed: false, updated: new Date().toISOString().slice(0, 10),
      start: W.it.start_date, end: W.it.end_date, adults: Number(W.it.adults) || 0, minors: agesCount(W.it.minors_ages), note: String(W.it.client_note || "").trim() || null,
      show_prices: !!W.it.show_item_prices, hotels: W.hotels.filter(h => h.name).map(h => ({ name: h.name, from: h.date_from, to: h.date_to })), items,
      adjustment: W.it.show_item_prices && adj ? adj : null, total, total_brl: fx && !Number.isNaN(fx) ? Math.round(total * fx) : null }] };
    try { localStorage.setItem("jm_preview", JSON.stringify(data)); } catch (e) { return toast("No se pudo abrir la vista previa en este navegador.", "bad"); }
    window.open("/roteiro/?preview=1", "_blank", "noopener");
  }

  /* ---------- Excel de una versión ---------- */
  function exportVersion(v) {
    if (!v) return;
    const cl = clientById(v.client_id) || {}, showCost = can("verCostos"), fx = v.fx_brl ? Number(v.fx_brl) : null;
    const head = ["Día", "Fecha", "Hora", "Tipo", "Servicio", "Adultos", "Menores", "Bebés", "Pax traslado", "Precio adulto", "Precio menor", "Precio traslado", "Subtotal US$"].concat(showCost ? ["Costo US$", "Ganancia US$"] : []);
    const days = daysBetween(v.start_date, v.end_date);
    const rows = (v._items || []).map(x => { const pub = itemPublic(x), cost = itemCost(x);
      return [days.indexOf(x.day) >= 0 ? days.indexOf(x.day) + 1 : "", x.day, x.time || "", x.kind === "transfer" ? "Traslado" : "Servicio", x.name_es, x.n_adults || "", x.n_minors || "", x.n_infants || "", x.kind === "transfer" ? x.pax : "",
        x.public_adult ?? "", x.public_minor ?? "", x.total_price ?? "", pub].concat(showCost ? [cost == null ? "" : cost, cost == null ? "" : pub - cost] : []); });
    const tot = versionTotal(v);
    const lines = [["Cliente", fullName(cl), "Nº " + (cl.number || "")], ["Versión", v.version, v.option_name || ""], ["Guardada", fmtDateLong(v.created_at), userName(v.created_by)], [], head].concat(rows)
      .concat([[], ["Ajuste", Number(v.adjustment || 0), v.adjustment_reason || ""], ["Total US$", tot]]).concat(fx ? [["Total R$ (Pix " + fx + ")", Math.round(tot * fx)]] : []).concat(v.client_note ? [["Nota", v.client_note]] : []);
    const csv = "﻿" + lines.map(r => r.map(x => `"${String(x == null ? "" : x).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "itinerario-" + (cl.number || "") + "-v" + v.version + ".csv"; a.click();
  }

  /* ---------- elegir servicio del catálogo (se agrega a la copia de trabajo) ---------- */
  async function pickServiceModal(day) {
    const I = state.itin, W = I.work, ym = day.slice(0, 7), priv = can("verCostos"), days = daysBetween(W.it.start_date, W.it.end_date);
    openModal(`<h3>Agregar servicio</h3><p>Cargando catálogo…</p>`); $("#modal .box").classList.add("wide");
    let cat; try { cat = await catFor(ym); } catch (err) { closeModal(); return toast(explainError(err), "bad"); }
    const list0 = priv ? cat : cat.filter(o => o.preferred);
    const groups = {}; list0.forEach(o => { (groups[o.service_id] = groups[o.service_id] || []).push(o); });
    const draw = q => {
      q = (q || "").trim().toLowerCase();
      const list = Object.values(groups).filter(g => !q || [g[0].name_es, g[0].name_pt, g[0].name_en].concat(g.map(o => o.provider || "")).join(" ").toLowerCase().includes(q));
      $("#pkList").innerHTML = list.map(g => {
        const s = g[0], n = countsFor(W.it, s), meta = [typeName(s.service_type_id), zoneName(s.zone_id), s.duration].filter(Boolean).join(" · ");
        const minAg = g.filter(o => o.agency_adult != null).reduce((a, o) => a == null || o.agency_adult < a ? o.agency_adult : a, null);
        return `<div class="pk"><div class="pk-h">${s.image_url ? `<img class="pk-img" src="${esc(s.image_url)}" alt="" loading="lazy">` : ""}<b>${esc(s.name_es)}</b><small>${meta ? esc(meta) + " · " : ""}menor hasta ${s.minor_age_max} años${s.infant_age_max != null ? " · bebés gratis hasta " + s.infant_age_max : ""}</small><small>Para este grupo: ${n.a} adulto${n.a === 1 ? "" : "s"}${n.m ? " · " + n.m + " menor" + (n.m > 1 ? "es" : "") : ""}${n.i ? " · " + n.i + " bebé" + (n.i > 1 ? "s" : "") + " sin cargo" : ""}</small>${(() => { const ts = svcTimes(svcById(s.service_id)); return (svcTransfer(s.service_id) || {}).active ? `<div class="pk-veh">🚐 Incluye auto o van de Jeito: se suma el vehículo para ${paxOf(W.it)} pasajeros</div>` : ""; })()}${(() => { const ts = svcTimes(svcById(s.service_id)); return ts.length > 1 ? `<div class="chips pk-times"><small>Horarios:</small>${ts.map(t => `<button type="button" class="chip${$("#pkTime") && $("#pkTime").value === t ? " on" : ""}" data-pktime="${esc(t)}">${esc(t)}</button>`).join("")}</div>` : ""; })()}</div>
          ${g.map(o => { const sub = o.public_adult == null ? null : n.a * Number(o.public_adult) + n.m * Number(o.public_minor || 0); const cost = o.agency_adult == null ? null : n.a * Number(o.agency_adult) + n.m * Number(o.agency_minor || 0);
            return `<div class="pk-o"><div class="grow">${priv ? `<b>${esc(o.provider || "")}</b>${g.length > 1 && o.agency_adult != null && o.agency_adult === minAg ? ' <span class="ist cerrada">menor costo</span>' : ""}<br>` : ""}<small>${o.public_adult == null ? `<span class="warn">sin valor en ${esc(periodLabel(ym))}: se agrega vacío y lo cargás a mano</span>` : `${money(o.public_adult)} adulto · ${money(o.public_minor)} menor → <b>${money(sub)}</b>`}${priv && cost != null && sub != null ? ` · costo ${money(cost)} · <span class="${sub - cost < 0 ? "neg" : "pos"}">gan. ${money(sub - cost)}</span>` : ""}</small></div><button class="btn sm primary" data-offer="${o.offer_id}">Agregar</button></div>`; }).join("")}</div>`;
      }).join("") || `<div class="empty">${cat.length ? "Nada coincide con la búsqueda." : "El catálogo está vacío: cargá servicios en Proveedores → Servicios."}</div>`;
    };
    $("#modal .box").innerHTML = `<h3>Agregar servicio</h3><p>${esc(dayLabel(day, days.indexOf(day) >= 0 ? days.indexOf(day) : null))} · valores de ${esc(periodLabel(ym))}</p>
      <div class="grid2"><div class="field"><label>Buscar</label><input id="pkQ" placeholder="Nombre del servicio${priv ? " o proveedor" : ""}…" autocomplete="off"></div><div class="field"><label>Horario (vacío = el sugerido)</label><input id="pkTime" type="time"></div></div>
      <div id="pkList" class="pk-list"></div><div class="acts"><button type="button" class="btn" id="mCancel">Listo</button></div>`;
    draw(""); $("#pkQ").focus(); $("#pkQ").addEventListener("input", e => draw(e.target.value));
    $("#pkTime").addEventListener("input", e => $$("[data-pktime]").forEach(x => x.classList.toggle("on", x.dataset.pktime === e.target.value)));
    $("#mCancel").addEventListener("click", closeModal);
    $("#pkList").addEventListener("click", async e => {
      const tb = e.target.closest("[data-pktime]");
      if (tb) { $("#pkTime").value = tb.dataset.pktime; $$("[data-pktime]").forEach(x => x.classList.toggle("on", x === tb)); return; }
      const b = e.target.closest("button[data-offer]"); if (!b) return;
      const o = cat.find(x => x.offer_id === b.dataset.offer), n = countsFor(W.it, o), lt = svcTransfer(o.service_id), tm = $("#pkTime").value || o.default_time || "";
      if (lt && lt.active) {
        const px = paxOf(W.it); let tl = []; try { tl = await trfFor(ym); } catch (e) { }
        const q = quoteFrom(tl, lt.id, px);
        W.items.push({ kind: "transfer", transfer_id: lt.id, day, time: tm, name_es: lt.name_es, pax: px, tier_label: q.label, total_price: q.price, catalog_total_price: q.price, from_item_id: null });
      }
      W.items.push({ kind: "service", offer_id: o.offer_id, service_id: o.service_id, day, time: $("#pkTime").value || o.default_time || "", name_es: o.name_es,
        n_adults: n.a, n_minors: n.m, n_infants: n.i, public_adult: o.public_adult == null ? null : Number(o.public_adult), public_minor: o.public_minor == null ? null : Number(o.public_minor),
        catalog_public_adult: o.public_adult == null ? null : Number(o.public_adult), catalog_public_minor: o.public_minor == null ? null : Number(o.public_minor), from_item_id: null,
        _cost: priv ? { provider_name: o.provider, agency_adult: o.agency_adult, agency_minor: o.agency_minor } : null });
      I.dirty = true; saveDraftSoon(); closeModal(); renderItinEditor(); toast("Agregado: " + o.name_es + (lt && lt.active ? " con su vehículo para " + paxOf(W.it) + " pasajeros" : "") + ". Se guarda al tocar Guardar.", "ok");
    });
  }
  /* ---------- elegir traslado ---------- */
  async function pickTransferModal(day) {
    const I = state.itin, W = I.work, ym = day.slice(0, 7), days = daysBetween(W.it.start_date, W.it.end_date), pax = paxOf(W.it);
    openModal(`<h3>Agregar traslado</h3><p>Cargando…</p>`); $("#modal .box").classList.add("wide");
    let list; try { list = await trfFor(ym); } catch (err) { closeModal(); return toast(explainError(err), "bad"); }
    list = list.filter(t => !(trfById(t.transfer_id) || {}).service_id);     // el auto o van de una experiencia se agrega con la experiencia
    const draw = q => {
      q = (q || "").trim().toLowerCase();
      $("#ptList").innerHTML = list.filter(t => !q || [t.name_es, t.name_pt].join(" ").toLowerCase().includes(q)).map(t => {
        const tier = (t.tiers || []).find(x => pax >= x.from && pax <= x.to);
        return `<div class="pk-o" style="padding-left:14px"><div class="grow"><b>${esc(t.name_es)}</b><br><small>${tier ? (tier.price != null ? `Tramo ${tier.from}–${tier.to} pax → <b>${money(tier.price)}</b>` : `<span class="warn">sin precio para ${tier.from}–${tier.to} pax en ${esc(periodLabel(ym))}: se agrega vacío y lo cargás a mano</span>`) : `<span class="warn">ningún tramo cubre ${pax} pasajeros: se agrega vacío y lo cargás a mano</span>`}</small></div><button class="btn sm primary" data-trf="${t.transfer_id}">Agregar</button></div>`;
      }).join("") || `<div class="empty">${list.length ? "Nada coincide con la búsqueda." : "Todavía no hay traslados cargados: se cargan en Proveedores → Traslados."}</div>`;
    };
    $("#modal .box").innerHTML = `<h3>Agregar traslado</h3><p>${esc(dayLabel(day, days.indexOf(day) >= 0 ? days.indexOf(day) : null))} · ${pax} pasajero${pax === 1 ? "" : "s"} · precios de ${esc(periodLabel(ym))}</p>
      <div class="grid2"><div class="field"><label>Buscar</label><input id="ptQ" placeholder="Ej.: aeropuerto" autocomplete="off"></div><div class="field"><label>Horario (vacío = el sugerido)</label><input id="ptTime" type="time"></div></div>
      <div id="ptList" class="pk-list"></div><div class="acts"><button type="button" class="btn" id="mCancel">Listo</button></div>`;
    draw(""); $("#ptQ").focus(); $("#ptQ").addEventListener("input", e => draw(e.target.value));
    $("#mCancel").addEventListener("click", closeModal);
    $("#ptList").addEventListener("click", e => {
      const b = e.target.closest("button[data-trf]"); if (!b) return;
      const t = list.find(x => x.transfer_id === b.dataset.trf), q = quoteFrom(list, t.transfer_id, pax);
      W.items.push({ kind: "transfer", transfer_id: t.transfer_id, day, time: $("#ptTime").value || t.default_time || "", name_es: t.name_es, pax, tier_label: q.label, total_price: q.price, catalog_total_price: q.price, from_item_id: null });
      I.dirty = true; saveDraftSoon(); closeModal(); renderItinEditor(); toast("Traslado agregado. El precio se puede cambiar en la línea.", "ok");
    });
  }

  /* ---------- pestaña “Itinerarios” en la ficha del cliente ---------- */
  async function renderClientItinTab(body, client) {
    body.innerHTML = `<div class="empty">Cargando…</div>`;
    let vs; try { const r = await state.supabase.from("itineraries").select("*").eq("client_id", client.id).order("version", { ascending: false }); if (r.error) throw r.error; vs = r.data || []; } catch (err) { body.innerHTML = `<div class="placeholder"><b>No se pudo cargar</b>${esc(explainError(err))}</div>`; return; }
    if (!state.drawer || !state.drawer.client || state.drawer.client.id !== client.id || state.drawer.tab !== "itin") return;
    const ed = can("editarItinerarios"), sees = new Set(linkShows(vs).map(v => v.id));
    body.innerHTML = vs.length ? `<ul class="list">${vs.map(v => `<li><div class="grow"><b>Versión ${v.version}</b>${v.option_name ? " · “" + esc(v.option_name) + "”" : ""} ${v.status === "cerrada" ? '<span class="ist cerrada">CERRADA</span>' : ""} ${sees.has(v.id) ? '<span class="ist aplicada">la ve el cliente</span>' : ""}<small> · ${fmtDateLong(v.created_at)} · ${esc(userName(v.created_by))}</small></div></li>`).join("")}</ul>
      <div style="margin-top:14px"><button class="btn primary" id="ciOpen">Abrir itinerario</button></div>`
      : `<div class="placeholder"><b>Todavía no tiene itinerario</b>Se arma con las fechas y pasajeros de esta ficha.${ed ? `<br><br><button class="btn gold" id="ciOpen">Armar itinerario</button>` : ""}</div>`;
    if ($("#ciOpen")) $("#ciOpen").addEventListener("click", () => { closeDrawer(true); openItinEditor(client.id); });
  }

  /* ---------- TRASLADOS (choferes propios): precio por tramo de pasajeros y por mes ---------- */
  function tiersActive() { return ((state.cat || {}).tiers || []).filter(t => t.active).sort((a, b) => a.pax_from - b.pax_from); }
  function tierLabel(t) { return t.pax_from + "–" + t.pax_to + " pax"; }
  function rateFor(q) { return (((state.cat || {}).drates) || []).find(r => q.service_id ? (r.service_id === q.service_id && (r.tier_id || null) === (q.tier_id || null)) : (r.transfer_id === q.transfer_id && r.tier_id === q.tier_id)); }
  async function saveRate(q, amount, field) {
    field = field || "amount";
    const cur = rateFor(q);
    if (!cur && amount == null) return;
    if (cur && sameVal(cur[field], amount)) return;
    const saved = await db.saveRow("driver_rates", cur || null, cur ? { [field]: amount } : Object.assign({}, q, { [field]: amount }));
    if (state.cat && state.cat.drates) { if (cur) Object.assign(cur, saved); else state.cat.drates.push(saved); }
  }
  function trfById(id) { return ((state.cat || {}).transfers || []).find(t => t.id === id); }
  function trfPrice(trfId, tierId, ym) { return ((state.cat || {}).tprices || []).find(p => p.transfer_id === trfId && p.tier_id === tierId && p.month === monthKey(ym)) || null; }

  function renderTrfList(q) {
    const P = state.prov, tiers = tiersActive();
    const rows = state.cat.transfers.filter(x => !x.service_id).filter(x => P.showOff || x.active).filter(x => !q || [x.name_es, x.name_pt, x.name_en].join(" ").toLowerCase().includes(q));
    const body = `<table class="money"><thead><tr><th>Traslado</th><th>Horario</th>${tiers.map(t => `<th class="r">${esc(tierLabel(t))}</th>`).join("")}<th></th></tr></thead><tbody>${rows.map(x => {
      const prs = tiers.map(t => trfPrice(x.id, t.id, P.month)), none = prs.every(p => !p || p.price == null);
      const miss = []; if (!x.name_pt) miss.push("nombre PT"); if (!x.name_en) miss.push("nombre EN");
      return `<tr class="row ${x.id === P.edit ? "sel" : ""} ${x.active ? "" : "off"}" data-id="${x.id}"><td><span class="name">${esc(x.name_es)}</span>${miss.length ? `<span class="sub warn">falta: ${esc(miss.join(", "))}</span>` : ""}${x.active ? "" : '<span class="sub">inactivo</span>'}</td><td class="num">${esc(x.default_time || "—")}</td>
        ${none ? `<td colspan="${tiers.length}" class="c"><span class="sub warn" style="display:inline">sin valores en ${esc(periodLabel(P.month))}</span></td>` : prs.map(p => `<td class="r">${p && p.price != null ? money(p.price) : '<span class="muted">—</span>'}</td>`).join("")}
        <td class="r"><button class="btn sm" data-act="months">Meses</button></td></tr>`;
    }).join("") || `<tr><td colspan="${tiers.length + 3}" class="empty">${q ? "Nada coincide con la búsqueda." : "Todavía no hay traslados. Tocá “+ Nuevo traslado”."}</td></tr>`}</tbody></table>`;
    return { body, count: rows.length };
  }

  function transferForm(el) {
    const P = state.prov, isNew = P.edit === "new";
    const x = isNew ? null : trfById(P.edit); if (!isNew && !x) { P.edit = null; el.innerHTML = ""; return; }
    const ed = can("editarProveedores"), dis = ed ? "" : "disabled", v = x || {}, tiers = tiersActive();
    const val = n => n == null ? "" : String(Number(n));
    el.innerHTML = `<div class="card form-card"><h3 class="t">${isNew ? "Nuevo traslado" : esc(x.name_es)}${x && !x.active ? ' <span class="st no_cerrado">inactivo</span>' : ""}<button class="x" type="button" id="tfClose" title="Cerrar">×</button></h3>
      <form id="trfForm" class="pad">
        <div class="grid3">
          <div class="field"><label>Nombre (español) *</label><input name="name_es" required value="${esc(v.name_es || "")}" ${dis} placeholder="Ej.: Aeropuerto MIA → Brickell"></div>
          <div class="field"><label>Nombre en portugués</label><input name="name_pt" value="${esc(v.name_pt || "")}" ${dis} placeholder="Aeroporto MIA → Brickell"></div>
          <div class="field"><label>Nombre en inglés</label><input name="name_en" value="${esc(v.name_en || "")}" ${dis}></div>
        </div>
        <div class="grid4"><div class="field"><label>Horario sugerido</label><input name="default_time" type="time" value="${esc(v.default_time || "")}" ${dis}></div></div>
        <div class="vals"><div class="vals-h"><b>Precios de ${esc(periodLabel(P.month))}</b> <span class="muted">· US$ por traslado (el vehículo completo), según cuántos pasajeros van</span>${x ? ` <button type="button" class="linkbtn" id="tfMonths">ver / cargar otros meses</button>` : ""}</div>
          <div class="tiers-grid">${tiers.map(t => { const p = x ? trfPrice(x.id, t.id, P.month) : null; return `<div class="field"><label>${esc(tierLabel(t))}</label><input inputmode="decimal" data-tier="${t.id}" value="${val(p && p.price)}" ${dis}></div>`; }).join("") || `<div class="muted">No hay tramos de pasajeros. Cargalos con “Tramos de pasajeros”.</div>`}</div>
          ${ed ? `<div class="vals-f"><span></span><label class="toggle"><input type="checkbox" name="all_year"> usar estos precios en los meses vacíos de ${P.month.slice(0, 4)}</label></div>` : ""}
        </div>
        ${can("verCostos") ? `<div class="vals"><div class="vals-h"><b>Pago al chofer</b> <span class="muted">· US$ que cobra el chofer por hacer este traslado (se completa solo en Logística, se puede cambiar)</span></div>
          <div class="tiers-grid">${tiers.map(t => { const r = x ? rateFor({ transfer_id: x.id, tier_id: t.id }) : null; return `<div class="field"><label>${esc(tierLabel(t))}</label><input inputmode="decimal" data-dpay="${t.id}" value="${val(r && r.amount)}" ${dis}></div>`; }).join("")}</div></div>
        <div class="vals"><div class="vals-h"><b>Alquiler del auto</b> <span class="muted">· US$ que cuesta el auto alquilado para este traslado. Se suma solo cuando en Logística se le asigna un vehículo <b>alquilado</b>.</span></div>
          <div class="tiers-grid">${tiers.map(t => { const r = x ? rateFor({ transfer_id: x.id, tier_id: t.id }) : null; return `<div class="field"><label>${esc(tierLabel(t))}</label><input inputmode="decimal" data-rent="${t.id}" value="${val(r && r.rent_amount)}" ${dis}></div>`; }).join("")}</div></div>
        <div class="vals"><div class="vals-h"><b>Combustible estimado</b> <span class="muted">· US$ que se calcula de nafta para este traslado. Si el chofer carga la nafta real, se usa la real.</span></div>
          <div class="tiers-grid">${tiers.map(t => { const r = x ? rateFor({ transfer_id: x.id, tier_id: t.id }) : null; return `<div class="field"><label>${esc(tierLabel(t))}</label><input inputmode="decimal" data-fuel="${t.id}" value="${val(r && r.fuel_amount)}" ${dis}></div>`; }).join("")}</div></div>
        <div class="vals"><div class="vals-h"><b>Peajes estimados</b> <span class="muted">· US$ de peajes para este traslado. Si el chofer carga el peaje real, se usa el real.</span></div>
          <div class="tiers-grid">${tiers.map(t => { const r = x ? rateFor({ transfer_id: x.id, tier_id: t.id }) : null; return `<div class="field"><label>${esc(tierLabel(t))}</label><input inputmode="decimal" data-toll="${t.id}" value="${val(r && r.toll_amount)}" ${dis}></div>`; }).join("")}</div></div>` : ""}
        ${photoBoxHTML(v.image_url, ed)}
        <details ${v.desc_es || v.desc_pt || v.desc_en || v.notes ? "open" : ""}><summary>Descripción para el cliente y notas internas (opcional)</summary>
          <div class="grid3" style="margin-top:10px">
            <div class="field"><label>Descripción en español</label><textarea name="desc_es" rows="2" ${dis}>${esc(v.desc_es || "")}</textarea></div>
            <div class="field"><label>En portugués</label><textarea name="desc_pt" rows="2" ${dis}>${esc(v.desc_pt || "")}</textarea></div>
            <div class="field"><label>En inglés</label><textarea name="desc_en" rows="2" ${dis}>${esc(v.desc_en || "")}</textarea></div>
          </div>
          <div class="field"><label>Notas internas</label><textarea name="notes" rows="2" ${dis}>${esc(v.notes || "")}</textarea></div>
        </details>
        ${x ? `<div class="meta">Último cambio: ${esc(userName(x.updated_by))} · ${fmtDateLong(x.updated_at)} · <button type="button" class="linkbtn" id="tfHist">ver historial</button></div>` : ""}
        <div class="acts">${ed && x ? `<button type="button" class="btn ghost ${x.active ? "danger" : ""}" id="tfToggle">${x.active ? "Desactivar" : "Volver a activar"}</button>` : ""}<span class="grow"></span><button type="button" class="btn" id="tfCancel">${ed ? "Cancelar" : "Cerrar"}</button>${ed ? `<button class="btn primary" type="submit">${isNew ? "Crear traslado" : "Guardar"}</button>` : ""}</div>
      </form><div id="tfHistBox"></div></div>`;
    const form = $("#trfForm"); wireDirty(form);
    const photo = wirePhotoBox(form);
    $("#tfClose").addEventListener("click", closeForm); $("#tfCancel").addEventListener("click", closeForm);
    if ($("#tfMonths")) $("#tfMonths").addEventListener("click", () => trfMonthsModal(x));
    if ($("#tfHist")) $("#tfHist").addEventListener("click", () => { $("#tfHistBox").className = "hist"; showHistory("#tfHistBox", "transfer_id", x.id); });
    if (!ed) return;
    if ($("#tfToggle")) $("#tfToggle").addEventListener("click", async () => {
      if (x.active && !confirm("¿Desactivar " + x.name_es + "? No se borra: deja de aparecer para armar itinerarios nuevos.")) return;
      await saveAndRefresh(async () => { await db.saveRow("transfers", x, { active: !x.active }); }, x.active ? "Traslado desactivado." : "Traslado activado.", true);
    });
    form.addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target, t = k => f[k].value.trim() || null;
      const vals = {};
      for (const inp of $$("[data-tier]", f)) { const n = numOrNull(inp.value); if (Number.isNaN(n)) { toast("Hay un precio que no es un número.", "bad"); inp.focus(); return; } vals[inp.dataset.tier] = n; }
      const fields = { name_es: f.name_es.value.trim(), name_pt: t("name_pt"), name_en: t("name_en"), default_time: t("default_time"), desc_es: t("desc_es"), desc_pt: t("desc_pt"), desc_en: t("desc_en"), notes: t("notes") };
      const allYear = f.all_year && f.all_year.checked;
      await saveAndRefresh(async () => {
        const dpay = {};
        for (const inp of $$("[data-dpay]", f)) { const n = numOrNull(inp.value); if (Number.isNaN(n)) throw new Error("El pago al chofer tiene que ser un número."); dpay[inp.dataset.dpay] = n; }
        const rent = {};
        for (const inp of $$("[data-rent]", f)) { const n = numOrNull(inp.value); if (Number.isNaN(n)) throw new Error("El alquiler del auto tiene que ser un número."); rent[inp.dataset.rent] = n; }
        const fuel = {};
        for (const inp of $$("[data-fuel]", f)) { const n = numOrNull(inp.value); if (Number.isNaN(n)) throw new Error("El combustible tiene que ser un número."); fuel[inp.dataset.fuel] = n; }
        const toll = {};
        for (const inp of $$("[data-toll]", f)) { const n = numOrNull(inp.value); if (Number.isNaN(n)) throw new Error("El peaje tiene que ser un número."); toll[inp.dataset.toll] = n; }
        let saved = await db.saveRow("transfers", x, fields);
        for (const [tierId, amount] of Object.entries(dpay)) await saveRate({ transfer_id: saved.id, tier_id: tierId }, amount);
        for (const [tierId, amount] of Object.entries(rent)) await saveRate({ transfer_id: saved.id, tier_id: tierId }, amount, "rent_amount");
        for (const [tierId, amount] of Object.entries(fuel)) await saveRate({ transfer_id: saved.id, tier_id: tierId }, amount, "fuel_amount");
        for (const [tierId, amount] of Object.entries(toll)) await saveRate({ transfer_id: saved.id, tier_id: tierId }, amount, "toll_amount");
        const img = await applyPhoto(photo, "transfers", saved.id);
        if (img !== undefined) saved = await db.saveRow("transfers", saved, { image_url: img });
        await saveTrfPrices(saved.id, P.month, vals, allYear);
      }, isNew ? "Traslado creado." : "Guardado.", true);
    });
  }
  // guarda los precios del mes (y si se pide, los copia a los meses vacíos del año); nunca pisa meses cargados
  async function saveTrfPrices(trfId, ym, vals, allYear) {
    const any = Object.values(vals).some(v => v != null);
    const months = allYear && any ? Array.from({ length: 12 }, (_, i) => ym.slice(0, 4) + "-" + pad(i + 1)) : [ym];
    for (const m of months) {
      const monthHasData = tiersActive().some(t => { const p = trfPrice(trfId, t.id, m); return p && p.price != null; });
      if (m !== ym && monthHasData) continue;
      for (const [tierId, price] of Object.entries(vals)) {
        const orig = trfPrice(trfId, tierId, m);
        if (!orig && price == null) continue;
        if (orig && sameVal(orig.price, price)) continue;
        await db.saveRow("transfer_prices", orig, orig ? { price } : { transfer_id: trfId, tier_id: tierId, month: monthKey(m), price });
      }
    }
  }
  function trfMonthsModal(x, year) {
    const P = state.prov, ed = can("editarProveedores"), tiers = tiersActive();
    const y = year || +P.month.slice(0, 4), months = Array.from({ length: 12 }, (_, i) => y + "-" + pad(i + 1));
    const dis = ed ? "" : "disabled", val = n => n == null ? "" : String(Number(n));
    openModal(`<h3>${esc(x.name_es)}</h3><p>Precio en US$ por traslado, según cuántos pasajeros van. Dejá vacío lo que no tenga precio.</p>
      <div class="row-y"><button class="btn sm" id="yPrev">← ${y - 1}</button><b>${y}</b><button class="btn sm" id="yNext">${y + 1} →</button></div>
      <form id="tmForm"><div class="tablewrap"><table class="money prices"><thead><tr><th>Mes</th>${tiers.map(t => `<th>${esc(tierLabel(t))}</th>`).join("")}</tr></thead>
      <tbody>${months.map((ym, i) => `<tr data-ym="${ym}"><td>${MESES[i].slice(0, 3)}</td>${tiers.map(t => { const p = trfPrice(x.id, t.id, ym); return `<td><input inputmode="decimal" data-tier="${t.id}" value="${val(p && p.price)}" ${dis}></td>`; }).join("")}</tr>`).join("")}</tbody></table></div>
      ${ed ? `<div class="acts" style="justify-content:space-between;flex-wrap:wrap"><button type="button" class="btn sm" id="tmFill">Repetir el primer mes en los vacíos</button><div style="display:flex;gap:8px"><button type="button" class="btn" id="mCancel">Cancelar</button><button type="submit" class="btn primary">Guardar precios</button></div></div>` : `<div class="acts"><button type="button" class="btn" id="mCancel">Cerrar</button></div>`}</form>`);
    $("#modal .box").classList.add("wide");
    $("#mCancel").addEventListener("click", closeModal);
    $("#yPrev").addEventListener("click", () => trfMonthsModal(x, y - 1)); $("#yNext").addEventListener("click", () => trfMonthsModal(x, y + 1));
    if (!ed) return;
    const form = $("#tmForm");
    $("#tmFill").addEventListener("click", () => {
      const rows = $$("tbody tr", form), src = rows.find(tr => $$("input", tr).some(i => i.value.trim() !== ""));
      if (!src) return toast("Cargá primero un mes.", "bad");
      rows.forEach(tr => { if ($$("input", tr).every(i => i.value.trim() === "")) $$("input", tr).forEach((i, k) => { i.value = $$("input", src)[k].value; }); });
    });
    form.addEventListener("submit", async e => {
      e.preventDefault(); const todo = [];
      for (const tr of $$("tbody tr", form)) for (const inp of $$("input", tr)) {
        const n = numOrNull(inp.value); if (Number.isNaN(n)) { toast("Hay un precio que no es un número.", "bad"); inp.focus(); return; }
        const orig = trfPrice(x.id, inp.dataset.tier, tr.dataset.ym);
        if ((!orig && n == null) || (orig && sameVal(orig.price, n))) continue;
        todo.push({ orig, fields: orig ? { price: n } : { transfer_id: x.id, tier_id: inp.dataset.tier, month: monthKey(tr.dataset.ym), price: n } });
      }
      if (!todo.length) { closeModal(); return toast("No había cambios."); }
      const btn = $("button[type=submit]", form); btn.disabled = true; setSync("busy", "Guardando…"); let ok = 0;
      try { for (const t of todo) { await db.saveRow("transfer_prices", t.orig, t.fields); ok++; } toast("Precios guardados.", "ok"); }
      catch (err) { toast((ok ? "Se guardaron " + ok + " precios, pero " : "") + catError(err), "bad"); }
      setSync("ok", ""); await db.loadCatalog().catch(() => { }); closeModal(); renderPvList(); renderPvDetail();
    });
  }
  function tiersModal() {
    const all = (state.cat.tiers || []).slice().sort((a, b) => a.pax_from - b.pax_from);
    const rows = all.map(t => Object.assign({}, t));
    const draw = () => {
      $("#tiList").innerHTML = rows.map((t, k) => `<div class="tier-row ${t.active === false ? "off" : ""}" data-k="${k}"><label>De</label><input type="number" min="1" data-f="pax_from" value="${t.pax_from || ""}"><label>a</label><input type="number" min="1" data-f="pax_to" value="${t.pax_to || ""}"><span>pasajeros</span>${t.id ? `<label class="toggle"><input type="checkbox" data-f="active" ${t.active !== false ? "checked" : ""}> en uso</label>` : `<button type="button" class="btn sm ghost danger" data-del="${k}">✕</button>`}</div>`).join("");
    };
    openModal(`<h3>Tramos de pasajeros</h3><p>Son los rangos de los vehículos. Cada traslado tiene un precio por tramo, y el itinerario elige el tramo según cuántos viajan (bebés incluidos, porque ocupan lugar).</p>
      <div id="tiList"></div><button type="button" class="btn sm" id="tiAdd">+ Agregar tramo</button>
      <div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button><button type="button" class="btn primary" id="tiSave">Guardar tramos</button></div>`);
    draw();
    $("#mCancel").addEventListener("click", closeModal);
    $("#tiAdd").addEventListener("click", () => { const last = rows.filter(r => r.active !== false).reduce((a, r) => Math.max(a, +r.pax_to || 0), 0); rows.push({ pax_from: last + 1, pax_to: last + 4, active: true }); draw(); });
    $("#tiList").addEventListener("input", e => { const k = +e.target.closest(".tier-row").dataset.k, f = e.target.dataset.f; rows[k][f] = f === "active" ? e.target.checked : parseInt(e.target.value, 10); });
    $("#tiList").addEventListener("change", e => { if (e.target.dataset.f === "active") { rows[+e.target.closest(".tier-row").dataset.k].active = e.target.checked; draw(); } });
    $("#tiList").addEventListener("click", e => { const b = e.target.closest("[data-del]"); if (b) { rows.splice(+b.dataset.del, 1); draw(); } });
    $("#tiSave").addEventListener("click", async () => {
      const act = rows.filter(r => r.active !== false).sort((a, b) => a.pax_from - b.pax_from);
      for (const r of act) if (!(r.pax_from >= 1 && r.pax_to >= r.pax_from)) return toast("Cada tramo necesita “de” y “a”, con “a” mayor o igual que “de”.", "bad");
      for (let i = 1; i < act.length; i++) if (act[i].pax_from <= act[i - 1].pax_to) return toast("Los tramos " + tierLabel(act[i - 1]) + " y " + tierLabel(act[i]) + " se superponen.", "bad");
      setSync("busy", "Guardando…");
      try {
        for (const r of rows) {
          const f = { pax_from: r.pax_from, pax_to: r.pax_to, active: r.active !== false };
          if (r.id) await db.saveRow("vehicle_tiers", all.find(o => o.id === r.id), f); else await db.saveRow("vehicle_tiers", null, f);
        }
        toast("Tramos guardados.", "ok");
      } catch (err) { toast(catError(err), "bad"); }
      setSync("ok", ""); await db.loadCatalog().catch(() => { }); closeModal(); renderProv();
    });
  }

  /* ==========================================================================
     6a4. LOGÍSTICA · tablero del día, gastos y cuentas de choferes
     Los servicios salen solos de la versión CERRADA de cada itinerario.
     Todo se muestra en hora de Miami.
     ========================================================================== */
  const MIAMI_TZ = "America/New_York";
  function miamiToday(off) {
    const s = new Intl.DateTimeFormat("en-CA", { timeZone: MIAMI_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return off ? addDays(s, off) : s;
  }
  function hhmmMiami(iso) { if (!iso) return ""; return new Date(iso).toLocaleTimeString("es-AR", { timeZone: MIAMI_TZ, hour: "2-digit", minute: "2-digit", hour12: false }); }
  function dmMiami(iso) { if (!iso) return ""; const p = new Intl.DateTimeFormat("en-CA", { timeZone: MIAMI_TZ, month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso)); const g = t => (p.find(x => x.type === t) || {}).value; return g("day") + "/" + g("month"); }
  function cap1(t) { t = String(t || ""); return t.charAt(0).toUpperCase() + t.slice(1); }
  // último día real del mes ("2026-11" → "2026-11-30"): la base rechaza fechas que no existen
  function monthEnd(ym) { const [y, m] = ym.split("-").map(Number); return ym + "-" + pad(new Date(y, m, 0).getDate()); }
  function dayLong(ymd) { const d = new Date(ymd + "T12:00:00"); return DIAS[d.getDay()] + " " + fmtDate(ymd); }
  const JOB_ST = { pendiente: "Asignado", visto: "Visto por el chofer", en_camino: "En camino", a_bordo: "Pasajeros a bordo", terminado: "Terminado" };
  const EXP_CAT = { nafta: "⛽ Nafta", peaje: "🛣 Peaje", estacionamiento: "🅿 Estacionamiento", lavado: "🧽 Lavado", taller: "🔧 Taller", otro: "Otro" };
  function expenseMethods() {
    let v = state.settings.expense_methods;
    for (let i = 0; i < 2 && typeof v === "string"; i++) { try { v = JSON.parse(v); } catch (e) { v = null; } }
    return Array.isArray(v) && v.length ? v.map(String) : ["Efectivo"];
  }
  function jobState(j) {
    if (j.cancelled) return { cls: "t-canc", label: "Cancelado" };
    if (!j.driver_id) return { cls: "t-pend", label: "Sin chofer" };
    if (j.problem_note && j.status !== "terminado") return { cls: "t-prob", label: "⚠ Problema" };
    const t = { visto: j.seen_at, en_camino: j.started_at, a_bordo: j.onboard_at, terminado: j.done_at }[j.status];
    return { cls: "t-" + j.status, label: (j.status === "terminado" ? "✓ " : "") + JOB_ST[j.status] + (t ? " " + hhmmMiami(t) : "") };
  }
  function driverById(id) { return ((state.fleet || {}).drivers || []).find(d => d.id === id); }
  function vehicleById(id) { return ((state.fleet || {}).vehicles || []).find(v => v.id === id); }
  function whoName(uid) {
    if (!uid) return "Sistema";
    const d = driverByUser(uid); if (d) return d.name + " (chofer)";
    return userName(uid);
  }
  function driverByUser(uid) { return ((state.fleet || {}).drivers || []).find(d => d.user_id === uid); }
  function vehicleProblem(v, day) {
    if (!v) return "";
    if (!v.active) return "desactivado";
    if (v.insurance_expires && v.insurance_expires < day) return "seguro vencido";
    if (v.registration_expires && v.registration_expires < day) return "registro vencido";
    return "";
  }
  function driverProblem(d, day) {
    if (!d) return "";
    if (!d.active) return "desactivado";
    if (d.license_expires && d.license_expires < day) return "licencia vencida";
    return "";
  }
  function daysUntil(ymd) { if (!ymd) return null; return Math.round((new Date(ymd + "T12:00:00") - new Date(miamiToday() + "T12:00:00")) / 864e5); }

  Object.assign(db, {
    async loadFleet() {
      const sb = state.supabase;
      const [d, v] = await Promise.all([sb.from("drivers").select("*").order("name"), sb.from("vehicles").select("*").order("name")]);
      for (const r of [d, v]) if (r.error) throw r.error;
      const byName = (x, y) => String(x.name).localeCompare(String(y.name), "es");
      state.fleet = { drivers: (d.data || []).sort(byName), vehicles: (v.data || []).sort(byName) };
    },
    async loadJobs(from, to) {
      const { data, error } = await state.supabase.from("ops_jobs").select("*").gte("day", from).lte("day", to).order("day").limit(3000);
      if (error) throw error;
      return (data || []).sort((a, b) => a.day.localeCompare(b.day) || String(a.time || "99").localeCompare(String(b.time || "99")));
    },
    async jobEvents(id) {
      const { data, error } = await state.supabase.from("ops_job_events").select("*").eq("job_id", id).order("at");
      if (error) throw error;
      return (data || []).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    },
    // paseos de los itinerarios cerrados que hace el proveedor (para control, no se asignan)
    async providerRows(from, to) {
      const sb = state.supabase;
      const { data: its, error } = await sb.from("itineraries").select("id, client_id").eq("status", "cerrada");
      if (error || !its || !its.length) return [];
      const { data: items, error: e2 } = await sb.from("itinerary_items").select("*").in("itinerary_id", its.map(x => x.id)).gte("day", from).lte("day", to);
      if (e2) return [];
      const byIt = {}; its.forEach(x => { byIt[x.id] = x.client_id; });
      return (items || []).filter(i => i.kind === "service" && !(svcById(i.service_id) || {}).jeito_drives)
        .map(i => ({ _prov: true, id: "p-" + i.id, day: i.day, time: i.time, name_es: i.name_es, client_id: byIt[i.itinerary_id], pax: (i.n_adults || 0) + (i.n_minors || 0) + (i.n_infants || 0), offer_id: i.offer_id }));
    },
    async loadExpenses(from, to) {
      const { data, error } = await state.supabase.from("expenses").select("*").gte("day", from).lte("day", to).order("day").limit(5000);
      if (error) throw error;
      return (data || []).sort((a, b) => b.day.localeCompare(a.day) || String(b.created_at).localeCompare(String(a.created_at)));
    },
    async ticketUrl(path) {
      const { data, error } = await state.supabase.storage.from("tickets").createSignedUrl(path, 300);
      if (error) throw error;
      return data.signedUrl;
    },
    async uploadTicket(folder, blob) {
      const path = folder + "/" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + ".jpg";
      const up = await state.supabase.storage.from("tickets").upload(path, blob, { contentType: "image/jpeg", upsert: false });
      if (up.error) throw new Error("No se pudo subir la foto del ticket: " + (up.error.message || ""));
      return path;
    }
  });

  /* ---------- pantalla Logística ---------- */
  async function renderLogi() {
    const c = $("#content");
    if (!can("verLogistica")) { c.innerHTML = `<div class="placeholder"><b>Sin acceso</b></div>`; return; }
    const L = state.logi; logiInit();
    c.innerHTML = `<div class="empty">Cargando logística…</div>`;
    try {
      await Promise.all([db.loadFleet(), state.cat ? null : db.loadCatalog().catch(() => { })]);
    } catch (err) { c.innerHTML = `<div class="placeholder"><b>No se pudo cargar</b>${esc(explainError(err))}<br><br>¿Ya se corrió el SQL de la entrega 1.6 en Supabase?</div>`; return; }
    if (state.view !== "logi") return;
    if (L.tab === "exp") return renderExpenses();
    if (L.tab === "acct") return renderAccounts();
    return renderBoard();
  }
  function logiHead(extra) {
    const L = state.logi, t = (k, l) => `<button data-t="${k}" class="${L.tab === k ? "on" : ""}">${l}</button>`;
    return `<div class="subtabs" id="lgTabs">${t("board", "Tablero del día")}${t("exp", "Gastos")}${t("acct", "Cuentas de choferes")}${extra || ""}</div>`;
  }
  function wireLogiTabs() {
    $("#lgTabs").addEventListener("click", e => { const b = e.target.closest("button[data-t]"); if (!b) return; state.logi.tab = b.dataset.t; renderLogi(); });
  }
  function logiInit() { const L = state.logi; if (!L.month) L.month = miamiToday().slice(0, 7); if (!L.day) L.day = miamiToday(); }
  function boardRange() {
    const L = state.logi, t = miamiToday();
    if (L.range === "todo") return ["2000-01-01", "2100-12-31"];      // sin filtro: todos los servicios
    if (L.range === "ayer") return [addDays(t, -1), addDays(t, -1)];
    if (L.range === "manana") return [addDays(t, 1), addDays(t, 1)];
    if (L.range === "semana") return [t, addDays(t, 6)];
    if (L.range === "fecha") return [L.day, L.day];
    return [t, t];
  }
  async function renderBoard() {
    const L = state.logi, c = $("#content"), [from, to] = boardRange(), ed = can("editarLogistica");
    let jobs, prov, tomorrow = [];
    try {
      [jobs, prov] = await Promise.all([db.loadJobs(from, to), db.providerRows(from, to)]);
      try { const r = await state.supabase.from("trip_flights").select("*").gte("day", from).lte("day", to); L.flights = r.error ? [] : r.data || []; } catch (e) { L.flights = []; }
      if (L.range === "hoy") tomorrow = await db.loadJobs(miamiToday(1), miamiToday(1));
    } catch (err) { c.innerHTML = `<div class="placeholder"><b>No se pudo cargar</b>${esc(explainError(err))}<br><br>¿Ya se corrió el SQL de la entrega 1.6 en Supabase?</div>`; return; }
    if (state.view !== "logi" || L.tab !== "board") return;
    L.jobs = jobs; L.prov = prov;
    const live = jobs.filter(j => !j.cancelled);
    const noDrv = live.filter(j => !j.driver_id), done = live.filter(j => j.status === "terminado"), probs = live.filter(j => j.problem_note && j.status !== "terminado");
    const tmNo = tomorrow.filter(j => !j.cancelled && !j.driver_id).length;
    const changes = jobs.filter(j => j.change_pending);
    const chip = (k, l) => `<span class="chip ${L.range === k ? "on" : ""}" data-r="${k}">${l}</span>`;
    const title = L.range === "todo" ? "Todos los servicios" : from === to ? dayLong(from) : dayLong(from) + " → " + dayLong(to);
    const rows = live.concat(jobs.filter(j => j.cancelled)).concat(prov).sort((a, b) => a.day.localeCompare(b.day) || String(a.time || "99").localeCompare(String(b.time || "99")) || (a._prov ? 1 : 0) - (b._prov ? 1 : 0));
    let lastDay = null;
    const body = rows.map(j => {
      const dh = from !== to && j.day !== lastDay ? `<tr class="dayrow"><td colspan="9">${esc(dayLong(j.day))}</td></tr>` : ""; lastDay = j.day;
      return dh + jobRowHTML(j, ed);
    }).join("");
    c.innerHTML = `<div id="lgRoot">${logiHead()}
      <div class="pv-head lg-head"><div><h3>Logística</h3><small>${esc(title)} · hora de Miami</small></div>
        <div class="lg-tools"><div class="chips" id="lgRange">${chip("todo", "Todo")}${chip("ayer", "Ayer")}${chip("hoy", "Hoy")}${chip("manana", "Mañana")}${chip("semana", "Semana")}</div>
        <input type="date" id="lgDay" value="${esc(L.range === "fecha" ? L.day : L.range === "todo" ? miamiToday() : from)}">${ed ? `<button class="btn sm" id="lgSync" title="Vuelve a leer los itinerarios cerrados">↻ Actualizar desde itinerarios</button>` : ""}</div></div>
      <div class="kpis lg-kpis"><div class="kpi"><small>Servicios</small><b>${live.length}</b></div><div class="kpi ${noDrv.length ? "bad" : ""}"><small>Sin chofer</small><b>${noDrv.length}</b></div><div class="kpi"><small>Terminados</small><b>${done.length} / ${live.length}</b></div><div class="kpi ${probs.length ? "bad" : ""}"><small>Problemas</small><b>${probs.length}</b></div></div>
      ${noDrv.length || tmNo ? `<div class="lg-alert">⚠️ ${noDrv.length ? `<b>${noDrv.length} servicio${noDrv.length > 1 ? "s" : ""} sin chofer</b> (${L.range === "todo" || L.range === "semana" ? noDrv.slice(0, 6).map(j => esc(fmtDate(j.day) + " " + (j.time || ""))).join(", ") + (noDrv.length > 6 ? "…" : "") : noDrv.map(j => esc(j.time || "sin hora")).join(", ")})` : ""}${noDrv.length && tmNo ? " · " : ""}${tmNo ? `<b>Mañana</b> hay ${tmNo} sin chofer` : ""}.</div>` : ""}
      ${probs.map(j => `<div class="lg-alert">⚠️ <b>${esc(j.time || "")} ${esc(j.name_es)}</b>: el chofer avisó “${esc(j.problem_note)}” <button class="btn sm" data-open="${j.id}">Ver</button></div>`).join("")}
      ${changes.map(j => `<div class="lg-alert warn">↻ <b>${esc(clientLabel(j.client_id))}</b> · ${esc(fmtDate(j.day))} ${esc(j.name_es)}: ${esc(j.change_note || "cambió el itinerario")} ${ed ? `<button class="btn sm" data-ack="${j.id}">Entendido</button>` : ""}</div>`).join("")}
      <div class="card"><div class="tablewrap"><table class="lg-t"><thead><tr><th>Hora</th><th>Servicio</th><th>Cliente</th><th class="r">Pax</th><th>Recoger en</th><th>Chofer</th><th>Vehículo</th><th class="r">Pago chofer</th><th>Estado</th></tr></thead>
      <tbody>${body || `<tr><td colspan="9" class="empty">No hay servicios ${L.range === "todo" ? "cargados" : from === to ? "este día" : "en estos días"}. Aparecen solos cuando se CIERRA un itinerario con traslados o paseos que llevamos nosotros.</td></tr>`}</tbody></table></div>
      <div class="tfoot">Tocá un renglón para ver el detalle, la nota para el chofer y todo lo que pasó con ese servicio.</div></div></div>`;
    wireLogiTabs();
    $("#lgRange").addEventListener("click", e => { const ch = e.target.closest(".chip"); if (!ch) return; L.range = ch.dataset.r; renderBoard(); });
    $("#lgDay").addEventListener("change", e => { if (!e.target.value) return; L.range = "fecha"; L.day = e.target.value; renderBoard(); });
    if ($("#lgSync")) $("#lgSync").addEventListener("click", async () => { try { const n = await db.rpcOk("sync_ops_jobs", {}); toast("Listo: se revisaron " + n + " itinerario" + (n === 1 ? "" : "s") + " cerrado" + (n === 1 ? "" : "s") + ".", "ok"); renderBoard(); } catch (err) { toast(explainError(err), "bad"); } });
    $("#lgRoot").addEventListener("click", boardClick);
    $("#lgRoot").addEventListener("change", boardChange);
  }
  // ---- mensajes de WhatsApp (cliente y chofer) ----
  const MSG_T = {
    pt: { loc: "pt-BR", tomorrow: "✨ Amanhã é dia de passeio!", today: "✨ Hoje é dia de passeio!", next: "✨ Seu próximo dia em Miami!", lead: "Abaixo, todas as informações do serviço e do seu motorista. 🚐",
      people: ["pessoa", "pessoas"], pick: "Busca em", to: "Destino", flight: "Voo", arr: "chegada", dep: "partida", driver: "Motorista", vehicle: "Veículo", bye: "Qualquer dúvida, estamos à disposição.\nJeito Miami 💙", byProv: "com o fornecedor" },
    es: { loc: "es-AR", tomorrow: "✨ ¡Mañana es día de paseo!", today: "✨ ¡Hoy es día de paseo!", next: "✨ ¡Tu próximo día en Miami!", lead: "Te dejamos toda la información del servicio y de tu chofer. 🚐",
      people: ["persona", "personas"], pick: "Te buscamos en", to: "Destino", flight: "Vuelo", arr: "llegada", dep: "salida", driver: "Chofer", vehicle: "Vehículo", bye: "Cualquier duda, estamos a disposición.\nJeito Miami 💙", byProv: "con el proveedor" },
    en: { loc: "en-US", tomorrow: "✨ Tomorrow is tour day!", today: "✨ Today is tour day!", next: "✨ Your next day in Miami!", lead: "Here is all the information about your service and your driver. 🚐",
      people: ["person", "people"], pick: "Pick-up at", to: "Drop-off", flight: "Flight", arr: "arrival", dep: "departure", driver: "Driver", vehicle: "Vehicle", bye: "Any questions, we're here to help.\nJeito Miami 💙", byProv: "with the provider" }
  };
  function itemNameLang(x, lg) {
    const o = x.transfer_id ? trfById(x.transfer_id) : x.service_id ? svcById(x.service_id) : null;
    return (o && (lg === "pt" ? o.name_pt : lg === "en" ? o.name_en : o.name_es)) || x.name_es || "";
  }
  function vehText(v) { return v ? v.name + (v.plate ? " (" + v.plate + ")" : "") : ""; }
  function msgDayText(day, loc) { const d = new Date(day + "T12:00:00"); const s = d.toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" }); return s.charAt(0).toUpperCase() + s.slice(1); }
  function clientMsg(cid, day) {
    const cl = clientById(cid) || {}, lg = ["pt", "es", "en"].includes(cl.lang) ? cl.lang : "pt", T = MSG_T[lg], L = state.logi;
    const jobs = (L.jobs || []).filter(x => !x.cancelled && String(x.client_id) === String(cid) && x.day === day);
    const prov = (L.prov || []).filter(x => String(x.client_id) === String(cid) && x.day === day);
    const all = jobs.concat(prov).sort((a, b) => String(a.time || "99").localeCompare(String(b.time || "99")));
    const t = miamiToday(), head = day === addDays(t, 1) ? T.tomorrow : day === t ? T.today : T.next;
    const pax = Math.max(0, ...all.map(x => Number(x.pax) || 0));
    const drivers = Array.from(new Set(jobs.map(x => x.driver_id).filter(Boolean))), vehs = Array.from(new Set(jobs.map(x => x.vehicle_id).filter(Boolean)));
    const perJob = drivers.length > 1 || vehs.length > 1;
    const L1 = [head, T.lead, "", "📅 " + msgDayText(day, T.loc), "👤 " + fullName(cl)];
    if (pax) L1.push("👥 " + pax + " " + (pax === 1 ? T.people[0] : T.people[1]));
    all.forEach(x => {
      L1.push("", "🕐 " + (x.time ? x.time + " · " : "") + itemNameLang(x, lg) + (x._prov ? " (" + T.byProv + ")" : ""));
      if (x.pickup) L1.push("📍 " + T.pick + ": " + x.pickup);
      if (x.dropoff) L1.push("🏁 " + T.to + ": " + x.dropoff);
      const f = x._prov ? null : flightOf(L.flights, x.client_id, x.transfer_id, x.day);
      if (f && (f.flight_no || f.airline || f.flight_time)) L1.push("✈️ " + T.flight + " " + [f.flight_no, f.airline].filter(Boolean).join(" · ") + (f.flight_time ? " · " + (flightDir(x.name_es) === "out" ? T.dep : T.arr) + " " + f.flight_time : ""));
      if (perJob && !x._prov) { const d = driverById(x.driver_id), v = vehicleById(x.vehicle_id); if (d) L1.push("🚐 " + T.driver + ": " + d.name); if (v) L1.push("🚗 " + T.vehicle + ": " + vehText(v)); }
    });
    if (!perJob && jobs.length) { const d = driverById(drivers[0]), v = vehicleById(vehs[0]); L1.push(""); if (d) L1.push("🚐 " + T.driver + ": " + d.name); if (v) L1.push("🚗 " + T.vehicle + ": " + vehText(v)); }
    L1.push("", T.bye);
    return { text: L1.join("\n"), phone: cl.phone || "", lang: lg, missing: { driver: jobs.some(x => !x.driver_id), vehicle: jobs.some(x => !x.vehicle_id) } };
  }
  function driverMsg(cid, day, driverId) {
    const cl = clientById(cid) || {}, L = state.logi, d = driverById(driverId) || {};
    const jobs = (L.jobs || []).filter(x => !x.cancelled && String(x.client_id) === String(cid) && x.day === day && x.driver_id === driverId).sort((a, b) => String(a.time || "99").localeCompare(String(b.time || "99")));
    const out = ["🚐 Servicio Jeito Miami", "📅 " + msgDayText(day, "es-AR"), ""];
    jobs.forEach(x => {
      out.push("🕐 " + (x.time || "sin hora") + " · " + x.name_es, "👤 " + fullName(cl) + " (Nº " + (cl.number || "—") + ") · " + x.pax + " pax");
      if (x.pickup) out.push("📍 Recoger en: " + x.pickup);
      if (x.dropoff) out.push("🏁 Llevar a: " + x.dropoff);
      const f = flightOf(L.flights, x.client_id, x.transfer_id, x.day); if (f && (f.flight_no || f.airline || f.flight_time)) out.push("✈️ Vuelo " + [f.flight_no, f.airline].filter(Boolean).join(" · ") + (f.flight_time ? " · " + (flightDir(x.name_es) === "out" ? "sale" : "llega") + " " + f.flight_time : ""));
      const v = vehicleById(x.vehicle_id); if (v) out.push("🚗 Vehículo: " + vehText(v));
      if (x.note_driver) out.push("📝 " + x.note_driver);
      out.push("");
    });
    if (cl.phone) out.push("📞 WhatsApp del cliente: " + cl.phone);
    out.push("Cualquier cambio, avisá por acá. ¡Gracias!");
    return { text: out.join("\n"), phone: d.phone || "", jobs };
  }
  function waDigits(p) { const n = String(p || "").replace(/\D/g, ""); return n.length >= 8 && n.length <= 15 ? n : ""; }
  function openMsgModal(cid, day, jid) {
    const L = state.logi, cl = clientById(cid) || {}, ed = can("editarLogistica");
    const jobsDay = (L.jobs || []).filter(x => !x.cancelled && String(x.client_id) === String(cid) && x.day === day);
    const job = jobsDay.find(x => x.id === jid) || jobsDay[0] || null;
    const drvs = Array.from(new Set(jobsDay.map(x => x.driver_id).filter(Boolean)));
    let tab = "cli", drv = job && job.driver_id ? job.driver_id : drvs[0] || null;
    const draw = () => {
      const m = tab === "cli" ? clientMsg(cid, day) : drv ? driverMsg(cid, day, drv) : null;
      const sent = tab === "cli" ? jobsDay.map(x => x.msg_client_at).filter(Boolean).sort().pop() : m ? m.jobs.map(x => x.msg_driver_at).filter(Boolean).sort().pop() : null;
      $("#modal .box").innerHTML = `<div class="tg-head"><div><h3>Mensaje de WhatsApp</h3><p>${esc(fullName(cl))} · Nº ${esc(cl.number || "—")} · ${esc(dayLong(day))}</p></div><button type="button" class="x" id="mX" title="Cerrar">×</button></div>
        <div class="subtabs msg-tabs"><button data-mt="cli" class="${tab === "cli" ? "on" : ""}">Al cliente${cl.lang ? ` <span class="lang">${esc(String(cl.lang).toUpperCase())}</span>` : ""}</button><button data-mt="drv" class="${tab === "drv" ? "on" : ""}" ${drvs.length ? "" : "disabled title=\"Todavía no tiene chofer asignado\""}>Al chofer</button>
          ${tab === "drv" && drvs.length > 1 ? `<select id="msgDrv">${drvs.map(id => `<option value="${id}" ${id === drv ? "selected" : ""}>${esc((driverById(id) || {}).name || "Chofer")}</option>`).join("")}</select>` : ""}</div>
        ${m ? `${tab === "cli" && (m.missing.driver || m.missing.vehicle) ? `<div class="lg-alert">⚠️ Falta asignar ${[m.missing.driver ? "el chofer" : "", m.missing.vehicle ? "el vehículo" : ""].filter(Boolean).join(" y ")}: el mensaje sale sin ese dato.</div>` : ""}
        <textarea id="msgText" class="msg-text" rows="16">${esc(m.text)}</textarea>
        <div class="msg-foot"><div class="field" style="margin:0;flex:1 1 220px"><label>Destino (WhatsApp ${tab === "cli" ? "del cliente" : "del chofer"})</label><input id="msgTo" type="tel" value="${esc(m.phone)}" placeholder="+55 21 99999-9999"></div>
          <div class="msg-acts">${sent ? `<span class="msg-ok">✓ enviado ${esc(fmtDate(sent.slice(0, 10)))} ${esc(hhmmMiami(sent))}</span>` : ""}<button type="button" class="btn" id="msgCopy">Copiar</button><button type="button" class="btn msg-send" id="msgSend">Enviar por WhatsApp</button></div></div>
        ${tab === "cli" && !m.phone ? `<p class="help" style="margin:6px 0 0">El cliente no tiene WhatsApp en su ficha. Si lo escribís acá, queda guardado en la ficha al enviar.</p>` : ""}
        ${tab === "drv" && !m.phone ? `<p class="help" style="margin:6px 0 0">El chofer no tiene teléfono cargado (Choferes y flota). Podés escribirlo acá para este envío.</p>` : ""}` : `<div class="empty">Todavía no tiene chofer asignado.</div>`}`;
      $("#mX").addEventListener("click", closeModal);
      $$("[data-mt]").forEach(b => b.addEventListener("click", () => { if (b.disabled) return; tab = b.dataset.mt; draw(); }));
      if ($("#msgDrv")) $("#msgDrv").addEventListener("change", e => { drv = e.target.value; draw(); });
      if (!m) return;
      $("#msgCopy").addEventListener("click", async () => { const t = $("#msgText").value; try { await navigator.clipboard.writeText(t); toast("Mensaje copiado.", "ok"); } catch (e) { $("#msgText").select(); document.execCommand("copy"); toast("Mensaje copiado.", "ok"); } });
      $("#msgSend").addEventListener("click", async () => {
        const to = waDigits($("#msgTo").value), t = $("#msgText").value;
        if (!to) { toast("Escribí el WhatsApp con código de país (ej.: +55 21 99999-9999).", "bad"); $("#msgTo").focus(); return; }
        window.open("https://wa.me/" + to + "?text=" + encodeURIComponent(t), "_blank", "noopener");
        if (!ed) return;
        try {
          if (tab === "cli" && !cl.phone && $("#msgTo").value.trim() && cl.id) { const saved = await db.updateClient(cl.id, cl.updated_at, { phone: $("#msgTo").value.trim() }); Object.assign(cl, saved); }
          const now = new Date().toISOString(), list = tab === "cli" ? jobsDay : m.jobs, f = tab === "cli" ? "msg_client_at" : "msg_driver_at";
          for (const x of list) { const sv = await db.saveRow("ops_jobs", x, { [f]: now }); Object.assign(x, sv); }
          toast("Listo: quedó marcado como enviado.", "ok"); draw(); if (state.view === "logi" && L.tab === "board") renderBoard();
        } catch (err) { toast(explainError(err), "bad"); }
      });
    };
    openModal(`<div class="empty">…</div>`); $("#modal .box").classList.add("wide", "msg-box"); draw();
  }
  function clientLabel(id) { const cl = clientById(id); return cl ? fullName(cl) + " (Nº " + cl.number + ")" : "Cliente"; }
  function jobRowHTML(j, ed) {
    const cl = clientById(j.client_id) || {};
    const cli = `<td class="lg-cli">${esc(fullName(cl) || "—")}<span class="sub">Nº ${esc(cl.number || "—")}</span>${j.cancelled ? "" : msgBtnHTML(j)}</td>`;
    if (j._prov) return `<tr class="prov"><td class="time">${esc(j.time || "")}</td><td><b>${esc(j.name_es)}</b><span class="sub">paseo · lo hace el proveedor</span></td>${cli}<td class="r">${j.pax}</td><td colspan="4" class="sub">${esc(((state.cat && provById(((state.cat.offers || []).find(o => o.id === j.offer_id) || {}).provider_id)) || {}).name || "El proveedor")} se encarga</td><td><span class="tag t-prov">Proveedor</span></td></tr>`;
    const st = jobState(j), F = state.fleet, dis = ed && !j.cancelled ? "" : "disabled";
    const drvOpts = `<option value="">Elegir chofer…</option>` + F.drivers.filter(d => d.active || d.id === j.driver_id).map(d => { const p = driverProblem(d, j.day); return `<option value="${d.id}" ${d.id === j.driver_id ? "selected" : ""} ${p && d.id !== j.driver_id ? "disabled" : ""}>${esc(d.name)}${p ? " (" + p + ")" : ""}</option>`; }).join("");
    const vehOpts = `<option value="">—</option>` + F.vehicles.filter(v => v.active || v.id === j.vehicle_id).map(v => { const p = vehicleProblem(v, j.day); return `<option value="${v.id}" ${v.id === j.vehicle_id ? "selected" : ""} ${p && v.id !== j.vehicle_id ? "disabled" : ""}>${esc(v.name)} · ${v.capacity}${v.ownership === "alquilado" ? " · alquilado" : ""}${p ? " (" + p + ")" : ""}</option>`; }).join("");
    const veh = vehicleById(j.vehicle_id), cap = veh && veh.capacity < j.pax ? `<div class="warnline">⚠ ${j.pax} pax no entran en ${veh.capacity}</div>` : "";
    const rentTxt = veh && veh.ownership === "alquilado" ? (j.rent_cost == null ? `<div class="warnline">⚠ alquilado: falta el costo del alquiler</div>` : `<span class="sub">alquiler ${money(j.rent_cost)}</span>`) : !veh && j.rent_cost != null && can("verCostos") ? `<span class="sub">alquiler estimado ${money(j.rent_cost)}</span>` : "";
    const kindTxt = j.kind === "transfer" ? "traslado" : "paseo · lo llevamos nosotros";
    return `<tr class="row ${j.cancelled ? "canc" : ""}" data-id="${j.id}"><td class="time">${esc(j.time || "—")}</td><td><b>${esc(j.name_es)}</b><span class="sub">${kindTxt}${j.dropoff ? " · a " + esc(j.dropoff) : ""}</span>${(() => { const ft = flightText(flightOf(state.logi.flights, j.client_id, j.transfer_id, j.day), j.name_es); return ft ? `<span class="sub fl-sub">${esc(ft)}</span>` : (j.kind === "transfer" && AIRPORT_RX.test(j.name_es || "") ? `<span class="sub warnc">✈ falta el vuelo</span>` : ""); })()}</td>${cli}<td class="r">${j.pax}</td><td>${esc(j.pickup || "—")}</td>
      <td>${ed && !j.cancelled ? `<select class="s ${j.driver_id ? "" : "empty"}" data-f="driver_id" ${dis}>${drvOpts}</select>` : esc((driverById(j.driver_id) || {}).name || "—")}</td>
      <td>${ed && !j.cancelled ? `<select class="s" data-f="vehicle_id" ${dis}>${vehOpts}</select>` : esc(veh ? veh.name : "—")}${cap}${rentTxt}</td>
      <td class="r">${ed && !j.cancelled ? `<input class="s money" inputmode="decimal" data-f="driver_pay" value="${j.driver_pay == null ? "" : Number(j.driver_pay)}" placeholder="—">` : money(j.driver_pay)}</td>
      <td><span class="tag ${st.cls}">${esc(st.label)}</span>${j.note_driver ? `<span class="sub">📝 con nota</span>` : ""}</td>
</tr>`;
  }
  // botón "Mensaje": arma el WhatsApp para el cliente (todo su día) y para el chofer
  function msgBtnHTML(j) {
    const sib = (state.logi.jobs || []).filter(x => !x.cancelled && String(x.client_id) === String(j.client_id) && x.day === j.day);
    const sent = sib.map(x => x.msg_client_at).filter(Boolean).sort().pop();
    return `<button type="button" class="btn sm msg-btn" title="Mensaje de WhatsApp para el cliente y el chofer" data-msg="${esc(String(j.client_id))}|${esc(j.day)}|${esc(j._prov ? "" : j.id)}">💬 Mensaje</button>${sent ? `<span class="msg-ok" title="Mensaje al cliente enviado">✓ ${esc(hhmmMiami(sent))}</span>` : ""}`;
  }
  async function boardClick(e) {
    if (state.view !== "logi" || state.logi.tab !== "board") return;
    const ack = e.target.closest("[data-ack]");
    if (ack) { const j = state.logi.jobs.find(x => x.id === ack.dataset.ack); if (j) await saveJob(j, { change_pending: false }, "Listo."); return; }
    const op = e.target.closest("[data-open]"); if (op) return openJob(op.dataset.open);
    const mb = e.target.closest("[data-msg]"); if (mb) { const [cid, day, jid] = mb.dataset.msg.split("|"); return openMsgModal(cid, day, jid); }
    if (e.target.closest("select,input,button,a")) return;
    const tr = e.target.closest("tr.row[data-id]"); if (tr) openJob(tr.dataset.id);
  }
  async function boardChange(e) {
    if (state.view !== "logi" || state.logi.tab !== "board") return;
    const t = e.target, tr = t.closest("tr.row[data-id]"); if (!tr || !t.dataset.f) return;
    const j = state.logi.jobs.find(x => x.id === tr.dataset.id); if (!j) return;
    let v = t.value || null;
    if (t.dataset.f === "driver_pay") { v = numOrNull(t.value); if (Number.isNaN(v)) { toast("El pago tiene que ser un número.", "bad"); t.value = j.driver_pay == null ? "" : Number(j.driver_pay); return; } }
    const patch = { [t.dataset.f]: v };
    // al elegir chofer, si no hay vehículo, se propone el suyo (si tiene uno propio)
    if (t.dataset.f === "driver_id" && v && !j.vehicle_id) { const own = state.fleet.vehicles.find(x => x.owner_driver_id === v && x.active && !vehicleProblem(x, j.day)); if (own) patch.vehicle_id = own.id; }
    await saveJob(j, patch, t.dataset.f === "driver_id" ? (v ? "Asignado. El chofer lo ve en su celular." : "Se sacó el chofer.") : "Guardado.");
  }
  async function saveJob(j, patch, okMsg) {
    setSync("busy", "Guardando…");
    try {
      const saved = await db.saveRow("ops_jobs", j, patch);
      Object.assign(j, saved); toast(okMsg || "Guardado.", "ok"); setSync("ok", "Guardado " + ago(new Date().toISOString()));
    } catch (err) {
      setSync("ok", "");
      toast(err.conflict ? "Otra persona cambió este servicio recién: te muestro cómo quedó." : explainError(err), "bad");
    }
    if (state.view === "logi" && state.logi.tab === "board") { if ($("#modal")) closeModal(); renderBoard(); }
    return j;
  }
  async function openJob(id) {
    const j = state.logi.jobs.find(x => x.id === id); if (!j) return;
    const ed = can("editarLogistica") && !j.cancelled, dis = ed ? "" : "disabled", st = jobState(j), cl = clientById(j.client_id) || {};
    openModal(`<h3>${esc(j.time || "")} · ${esc(j.name_es)}</h3><p>${esc(dayLong(j.day))} · ${esc(fullName(cl))} (Nº ${esc(cl.number || "—")}) · ${j.pax} pasajeros · <span class="tag ${st.cls}">${esc(st.label)}</span></p>
      ${j.cancelled ? `<div class="lg-alert">Cancelado: ${esc(j.cancel_note || "")}</div>` : ""}
      ${j.problem_note ? `<div class="lg-alert">⚠️ El chofer avisó: “${esc(j.problem_note)}” ${ed ? `<button class="btn sm" id="jbSolved">Marcar resuelto</button>` : ""}</div>` : ""}
      <form id="jbForm"><div class="grid2">
        <div class="field"><label>Recoger en</label><input name="pickup" value="${esc(j.pickup || "")}" ${dis}></div>
        <div class="field"><label>Llevar a</label><input name="dropoff" value="${esc(j.dropoff || "")}" ${dis}></div></div>
        <div class="grid2"><div class="field"><label>Hora (Miami)</label><input name="time" type="time" value="${esc(j.time || "")}" ${dis}></div>
        <div class="field"><label>Estado</label><select name="status" ${dis || (j.driver_id ? "" : "disabled")}>${Object.entries(JOB_ST).map(([k, l]) => `<option value="${k}" ${j.status === k ? "selected" : ""}>${l}</option>`).join("")}</select><span class="help">Lo cambia el chofer desde su celular; acá solo si se olvidó.</span></div></div>
        ${(vehicleById(j.vehicle_id) || {}).ownership === "alquilado" ? `<div class="grid2"><div class="field"><label>Alquiler del vehículo (US$)</label><input name="rent_cost" inputmode="decimal" value="${j.rent_cost == null ? "" : Number(j.rent_cost)}" placeholder="—" ${dis}><span class="help">Se completa solo con la tarifa del traslado; se puede corregir. Se le debe a ${esc((provById((vehicleById(j.vehicle_id) || {}).rent_provider_id) || {}).name || "la rentadora")}.</span></div><div></div></div>` : ""}
        ${j.kind === "transfer" && AIRPORT_RX.test(j.name_es || "") ? (() => { const f = flightOf(state.logi.flights, j.client_id, j.transfer_id, j.day) || {}, out = flightDir(j.name_es) === "out";
          return `<div class="grid3 jb-fl"><div class="field"><label>✈ Aerolínea</label><input name="fl_airline" value="${esc(f.airline || "")}" maxlength="60" ${dis}></div>
            <div class="field"><label>Nº de vuelo</label><input name="fl_number" value="${esc(f.flight_no || "")}" maxlength="12" placeholder="AA1234" ${dis}></div>
            <div class="field"><label>Horario de ${out ? "salida" : "llegada"} del vuelo</label><input name="fl_time" type="time" value="${esc(f.flight_time || "")}" ${dis}></div></div>`; })() : ""}
        <div class="field"><label>Nota para el chofer (la ve solo el chofer asignado)</label><textarea name="note_driver" rows="2" placeholder="Ej.: Esperar en el lobby. Llevar sillita de bebé." ${dis}>${esc(j.note_driver || "")}</textarea></div>
        <div class="acts"><button type="button" class="btn" id="mCancel">${ed ? "Cancelar" : "Cerrar"}</button>${ed ? `<button class="btn primary" type="submit">Guardar</button>` : ""}</div></form>
      <h4 class="lg-h4">Todo lo que pasó</h4><ul class="tl" id="jbTl"><li class="muted">Cargando…</li></ul>`);
    $("#modal .box").classList.add("wide");
    $("#mCancel").addEventListener("click", closeModal);
    if ($("#jbSolved")) $("#jbSolved").addEventListener("click", () => saveJob(j, { problem_note: null }, "Problema marcado como resuelto."));
    $("#jbForm").addEventListener("submit", e => {
      e.preventDefault(); const f = e.target, t = k => f[k].value.trim() || null;
      const patch = { pickup: t("pickup"), dropoff: t("dropoff"), time: t("time"), note_driver: t("note_driver"), status: f.status.value };
      if (f.rent_cost) { const n = numOrNull(f.rent_cost.value); if (Number.isNaN(n) || n < 0) return toast("El alquiler tiene que ser un número.", "bad"); patch.rent_cost = n; }
      if (f.fl_airline) {
        const old = flightOf(state.logi.flights, j.client_id, j.transfer_id, j.day) || {}, nv = { airline: f.fl_airline.value.trim(), flight_no: f.fl_number.value.trim(), flight_time: f.fl_time.value };
        if ((old.airline || "") !== nv.airline || (old.flight_no || "") !== nv.flight_no.toUpperCase().replace(/\s+/g, "") || (old.flight_time || "") !== nv.flight_time)
          return saveFlight(j.client_id, j.transfer_id, j.day, nv).then(() => saveJob(j, patch, "Guardado.")).catch(err => toast(explainError(err), "bad"));
      }
      saveJob(j, patch, "Guardado.");
    });
    try {
      const ev = await db.jobEvents(j.id); const tl = $("#jbTl"); if (!tl) return;
      tl.innerHTML = ev.map(e => `<li><span>${esc(dmMiami(e.at))} ${esc(hhmmMiami(e.at))}</span><div>${eventText(e)}</div></li>`).join("") || `<li class="muted">Sin movimientos todavía.</li>`;
    } catch (err) { const tl = $("#jbTl"); if (tl) tl.innerHTML = `<li class="muted">${esc(explainError(err))}</li>`; }
  }
  function eventText(e) {
    const who = `<b>${esc(whoName(e.by_user))}</b>`, d = e.detail || {};
    if (e.action === "creado") return `Llegó del itinerario cerrado${e.by_user ? " (" + esc(whoName(e.by_user)) + " cerró la versión)" : ""}`;
    if (e.action === "itinerario") return `Cambió el itinerario${d.change_note && d.change_note.a ? ": " + esc(d.change_note.a) : ""}${d.cancelled && d.cancelled.a ? " · <b>cancelado</b>" : ""}`;
    const nm = (k, x) => k === "driver_id" ? ((driverById(x) || {}).name || "nadie") : k === "vehicle_id" ? ((vehicleById(x) || {}).name || "ninguno") : k === "driver_pay" || k === "rent_cost" || k === "fuel_est" || k === "toll_est" ? money(x) : k === "status" ? (JOB_ST[x] || x) : x == null || x === "" ? "—" : String(x);
    const parts = [];
    Object.entries(d).forEach(([k, v]) => {
      if (k === "status") parts.push(v.a === "visto" ? "lo vio" : v.a === "en_camino" ? "<b>salió</b>" : v.a === "a_bordo" ? "<b>pasajeros a bordo</b>" : v.a === "terminado" ? "<b>terminado</b>" : "estado: " + esc(nm(k, v.a)));
      else if (k === "problem_note") parts.push(v.a ? "⚠️ avisó un problema: “" + esc(v.a) + "”" : "marcó el problema como resuelto");
      else if (k === "change_pending") { if (v.a === false) parts.push("vio el cambio del itinerario"); }
      else if (k === "driver_id") parts.push("chofer: " + esc(nm(k, v.de)) + " → <b>" + esc(nm(k, v.a)) + "</b>");
      else if (k === "vehicle_id") parts.push("vehículo: " + esc(nm(k, v.de)) + " → <b>" + esc(nm(k, v.a)) + "</b>");
      else parts.push(esc({ driver_pay: "pago al chofer", rent_cost: "alquiler del vehículo", fuel_est: "combustible estimado", toll_est: "peajes estimados", time: "hora", pickup: "recoger en", dropoff: "llevar a", note_driver: "nota para el chofer", day: "día", pax: "pasajeros" }[k] || k) + ": " + esc(nm(k, v.de)) + " → <b>" + esc(nm(k, v.a)) + "</b>");
    });
    return `${who} ${parts.join(" · ") || "editó"}`;
  }

  /* ---------- gastos ---------- */
  async function renderExpenses() {
    const L = state.logi, c = $("#content"), ed = can("editarLogistica");
    const ym = L.month, from = ym + "-01", to = monthEnd(ym);
    let all; try { all = await db.loadExpenses(from, to); } catch (err) { c.innerHTML = logiHead() + `<div class="placeholder"><b>No se pudo cargar</b>${esc(explainError(err))}</div>`; wireLogiTabs(); return; }
    if (state.view !== "logi" || L.tab !== "exp") return;
    L.expenses = all;
    const ok = all.filter(x => !x.voided), sum = l => l.reduce((a, x) => a + Number(x.amount), 0);
    const list = L.expFilter === "chofer" ? ok.filter(x => x.paid_by === "chofer") : L.expFilter === "jeito" ? ok.filter(x => x.paid_by === "jeito") : L.expFilter === "anulados" ? all.filter(x => x.voided) : all;
    const byCat = {}; ok.forEach(x => { byCat[x.category] = (byCat[x.category] || 0) + Number(x.amount); });
    const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
    const chip = (k, l) => `<span class="chip ${L.expFilter === k ? "on" : ""}" data-f="${k}">${l}</span>`;
    c.innerHTML = `${logiHead()}
      <div class="pv-head lg-head"><div><h3>Gastos</h3><small>${esc(periodLabel(ym))} · formas de pago: ${esc(expenseMethods().join(", "))}${can("admin") ? ` <button class="linkbtn" id="exMethods">editar</button>` : ""}</small></div>
        <div class="lg-tools"><div class="chips" id="exF">${chip("", "Todos")}${chip("chofer", "Pagó el chofer")}${chip("jeito", "Pagó Jeito")}${chip("anulados", "Anulados")}</div><input type="month" id="exMonth" value="${esc(ym)}">${ed ? `<button class="btn gold" id="exNew">+ Cargar gasto</button>` : ""}</div></div>
      <div class="kpis lg-kpis"><div class="kpi"><small>Total del mes</small><b>${money(sum(ok))}</b></div><div class="kpi"><small>Pagó Jeito</small><b>${money(sum(ok.filter(x => x.paid_by === "jeito")))}</b></div><div class="kpi"><small>Pagaron los choferes</small><b>${money(sum(ok.filter(x => x.paid_by === "chofer")))}</b></div><div class="kpi"><small>Mayor rubro</small><b>${top ? esc(EXP_CAT[top[0]].replace(/^\S+\s/, "")) : "—"}</b></div></div>
      <div class="card"><div class="tablewrap"><table class="lg-t"><thead><tr><th>Fecha</th><th>Qué</th><th>Vehículo / servicio</th><th>Quién pagó</th><th>Cómo</th><th class="r">Monto</th><th>Ticket</th><th>Cargó</th><th></th></tr></thead>
      <tbody>${list.map(x => expRowHTML(x, ed)).join("") || `<tr><td colspan="9" class="empty">No hay gastos ${L.expFilter ? "con este filtro " : ""}en ${esc(periodLabel(ym))}.</td></tr>`}</tbody></table></div>
      <div class="tfoot">Los gastos no se borran ni se cambian: si hay un error, se anulan con el motivo y quedan a la vista.</div></div>`;
    wireLogiTabs();
    $("#exF").addEventListener("click", e => { const ch = e.target.closest(".chip"); if (!ch) return; L.expFilter = ch.dataset.f; renderExpenses(); });
    $("#exMonth").addEventListener("change", e => { if (e.target.value) { L.month = e.target.value; renderExpenses(); } });
    if ($("#exNew")) $("#exNew").addEventListener("click", () => expenseModal());
    if ($("#exMethods")) $("#exMethods").addEventListener("click", editMethods);
    c.querySelector("tbody").addEventListener("click", async e => {
      const b = e.target.closest("button[data-act]"); if (!b) return; const x = L.expenses.find(y => y.id === b.closest("tr").dataset.id); if (!x) return;
      if (b.dataset.act === "ticket") { try { window.open(await db.ticketUrl(x.photo_path), "_blank", "noopener"); } catch (err) { toast(explainError(err), "bad"); } }
      if (b.dataset.act === "void") {
        const r = prompt("¿Por qué se anula este gasto de " + money(x.amount) + "? (queda a la vista con el motivo)"); if (r == null) return;
        if (!r.trim()) return toast("Escribí el motivo.", "bad");
        try { await db.saveRow("expenses", x, { voided: true, void_reason: r.trim() }); toast("Gasto anulado.", "ok"); } catch (err) { toast(err.conflict ? "El gasto cambió mientras tanto. Recargá." : explainError(err), "bad"); }
        renderExpenses();
      }
    });
  }
  function expRowHTML(x, ed) {
    const v = vehicleById(x.vehicle_id), job = (state.logi.jobs || []).find(j => j.id === x.job_id);
    const payer = x.paid_by === "jeito" ? `<span class="who"><span class="av j">J</span>Jeito</span>` : `<span class="who"><span class="av">${esc(initials((driverById(x.payer_driver_id) || {}).name))}</span>${esc((driverById(x.payer_driver_id) || {}).name || "Chofer")}</span>`;
    return `<tr data-id="${x.id}" class="${x.voided ? "voided" : ""}"><td class="nowrap">${esc(fmtDate(x.day))}<span class="sub">${esc(hhmmMiami(x.created_at))}</span></td><td><b>${esc(EXP_CAT[x.category] || x.category)}</b>${x.description ? `<span class="sub">${esc(x.description)}</span>` : ""}</td>
      <td>${esc(v ? v.name : "—")}${job ? `<span class="sub">${esc(job.time || "")} ${esc(job.name_es)}</span>` : ""}</td><td>${payer}</td><td>${esc(x.method)}</td><td class="r"><b>${money(x.amount)}</b></td>
      <td>${x.photo_path ? `<button class="btn sm" data-act="ticket" title="Ver la foto del ticket">🧾</button>` : `<span class="sub">sin foto</span>`}</td>
      <td>${esc(whoName(x.created_by))}${x.voided ? `<span class="sub bad">ANULADO por ${esc(whoName(x.voided_by))}: “${esc(x.void_reason || "")}”</span>` : ""}</td>
      <td>${ed && !x.voided ? `<button class="btn sm ghost danger" data-act="void">Anular</button>` : ""}</td></tr>`;
  }
  async function editMethods() {
    const cur = expenseMethods().join(", ");
    const v = prompt("Formas de pago de los gastos, separadas por coma:", cur); if (v == null) return;
    const list = Array.from(new Set(v.split(",").map(s => s.trim()).filter(Boolean))).slice(0, 12);
    if (!list.length) return toast("Tiene que quedar al menos una.", "bad");
    try { await db.setSetting("expense_methods", JSON.stringify(list)); state.settings.expense_methods = JSON.stringify(list); toast("Formas de pago guardadas.", "ok"); renderExpenses(); } catch (err) { toast(explainError(err), "bad"); }
  }
  function expenseModal() {
    const F = state.fleet, methods = expenseMethods(), today = miamiToday();
    openModal(`<h3>Cargar gasto</h3><p>Qué fue, cuánto, quién lo pagó y cómo. Queda con tu nombre y la hora.</p>
      <form id="exForm"><div class="grid2">
        <div class="field"><label>Fecha</label><input type="date" name="day" value="${today}" max="${today}" required></div>
        <div class="field"><label>Qué fue</label><select name="category">${Object.entries(EXP_CAT).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div></div>
        <div class="grid2"><div class="field"><label>Monto (US$)</label><input name="amount" inputmode="decimal" required placeholder="0,00"></div>
        <div class="field"><label>Cómo se pagó</label><select name="method">${methods.map(m => `<option>${esc(m)}</option>`).join("")}</select></div></div>
        <div class="grid2"><div class="field"><label>Quién lo pagó</label><select name="payer"><option value="jeito">Jeito</option>${F.drivers.filter(d => d.active).map(d => `<option value="${d.id}">${esc(d.name)} (chofer)</option>`).join("")}</select></div>
        <div class="field"><label>Vehículo (opcional)</label><select name="vehicle_id"><option value="">—</option>${F.vehicles.filter(v => v.active).map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join("")}</select></div></div>
        <div class="field"><label>Detalle (opcional)</label><input name="description" maxlength="300" placeholder="Ej.: Shell Biscayne, cambio de aceite…"></div>
        ${photoBoxHTML(null, true).replace("Foto para el cliente", "Foto del ticket (opcional)").replace("La ve al lado del servicio en su itinerario. JPG o PNG; la achicamos sola.", "Solo la ve el equipo.")}
        <div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button><button class="btn primary" type="submit">Guardar gasto</button></div></form>`);
    const f = $("#exForm"), photo = wirePhotoBox(f);
    $("#mCancel").addEventListener("click", closeModal);
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const amount = numOrNull(f.amount.value); if (!(amount > 0)) return toast("El monto tiene que ser mayor a 0.", "bad");
      const btn = $("button[type=submit]", f); btn.disabled = true;
      try {
        await assertCanSave();
        const path = photo.mode === "new" && photo.blob ? await db.uploadTicket("jeito", photo.blob) : null;
        const chofer = f.payer.value !== "jeito";
        await db.saveRow("expenses", null, { day: f.day.value, category: f.category.value, amount, paid_by: chofer ? "chofer" : "jeito", payer_driver_id: chofer ? f.payer.value : null, method: f.method.value, vehicle_id: f.vehicle_id.value || null, description: f.description.value.trim() || null, photo_path: path });
        closeModal(); toast("Gasto guardado.", "ok"); state.logi.month = f.day.value.slice(0, 7); renderExpenses();
      } catch (err) { toast(explainError(err), "bad"); btn.disabled = false; }
    });
  }

  /* ---------- cuenta de cada chofer (mensual) ---------- */
  async function renderAccounts() {
    const L = state.logi, c = $("#content"), F = state.fleet;
    const ym = L.month, from = ym + "-01", to = monthEnd(ym);
    if (!L.acctDriver || !driverById(L.acctDriver)) L.acctDriver = (F.drivers.find(d => d.active) || F.drivers[0] || {}).id || "";
    let jobs = [], exps = [];
    try { [jobs, exps] = await Promise.all([db.loadJobs(from, to), db.loadExpenses(from, to)]); } catch (err) { c.innerHTML = logiHead() + `<div class="placeholder"><b>No se pudo cargar</b>${esc(explainError(err))}</div>`; wireLogiTabs(); return; }
    if (state.view !== "logi" || L.tab !== "acct") return;
    const d = driverById(L.acctDriver);
    const mine = jobs.filter(j => j.driver_id === L.acctDriver && j.status === "terminado" && !j.cancelled);
    const paid = exps.filter(x => !x.voided && x.paid_by === "chofer" && x.payer_driver_id === L.acctDriver);
    const tJobs = mine.reduce((a, j) => a + Number(j.driver_pay || 0), 0), tExp = paid.reduce((a, x) => a + Number(x.amount), 0);
    const noPay = mine.filter(j => j.driver_pay == null).length;
    L.acct = { d, mine, paid, tJobs, tExp, ym };
    c.innerHTML = `${logiHead()}
      <div class="pv-head lg-head"><div><h3>Cuenta de ${esc(d ? d.name : "—")}</h3><small>${esc(periodLabel(ym))} · servicios terminados + gastos que pagó él</small></div>
        <div class="lg-tools"><select id="acDrv" class="s">${F.drivers.map(x => `<option value="${x.id}" ${x.id === L.acctDriver ? "selected" : ""}>${esc(x.name)}${x.active ? "" : " (inactivo)"}</option>`).join("") || `<option value="">Todavía no hay choferes</option>`}</select><input type="month" id="acMonth" value="${esc(ym)}"><button class="btn" id="acXls" ${d ? "" : "disabled"}>⬇ Excel</button></div></div>
      ${noPay ? `<div class="lg-alert warn">${noPay} servicio${noPay > 1 ? "s" : ""} terminado${noPay > 1 ? "s" : ""} sin pago cargado: completalo${noPay > 1 ? "s" : ""} en el Tablero.</div>` : ""}
      <div class="two"><div class="card"><h3 class="t">Servicios terminados (${mine.length})</h3><div class="tablewrap"><table class="lg-t"><thead><tr><th>Fecha</th><th>Servicio</th><th>Cliente</th><th class="r">Monto</th></tr></thead>
        <tbody>${mine.map(j => `<tr><td class="nowrap">${esc(fmtDate(j.day))} ${esc(j.time || "")}</td><td>${esc(j.name_es)}</td><td>Nº ${esc((clientById(j.client_id) || {}).number || "—")}</td><td class="r">${money(j.driver_pay)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">Ninguno en este mes.</td></tr>`}</tbody></table></div></div>
      <div class="card"><h3 class="t">Gastos que pagó él (${paid.length})</h3><div class="tablewrap"><table class="lg-t"><thead><tr><th>Fecha</th><th>Qué</th><th>Cómo</th><th class="r">Monto</th></tr></thead>
        <tbody>${paid.map(x => `<tr><td>${esc(fmtDate(x.day))}</td><td>${esc(EXP_CAT[x.category] || x.category)}</td><td>${esc(x.method)}</td><td class="r">${money(x.amount)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">Ninguno en este mes.</td></tr>`}</tbody></table></div></div></div>
      <div class="card lg-total"><div><small>Servicios</small><b>${money(tJobs)}</b></div><i>+</i><div><small>Gastos que pagó él</small><b>${money(tExp)}</b></div><i>=</i><div><small>Total de ${esc(periodLabel(ym))}</small><b class="big">${money(tJobs + tExp)}</b></div>
        <span class="grow"></span><span class="sub">Él ve exactamente esta cuenta en su celular. Los pagos que se le hicieron se anotan en Finanzas → Pagos.</span></div>`;
    wireLogiTabs();
    $("#acDrv").addEventListener("change", e => { L.acctDriver = e.target.value; renderAccounts(); });
    $("#acMonth").addEventListener("change", e => { if (e.target.value) { L.month = e.target.value; renderAccounts(); } });
    $("#acXls").addEventListener("click", exportAccount);
  }
  function exportAccount() {
    const A = state.logi.acct; if (!A || !A.d) return;
    const lines = [["Chofer", A.d.name], ["Mes", periodLabel(A.ym)], [], ["SERVICIOS TERMINADOS"], ["Fecha", "Hora", "Servicio", "Cliente Nº", "Monto US$"]]
      .concat(A.mine.map(j => [j.day, j.time || "", j.name_es, (clientById(j.client_id) || {}).number || "", j.driver_pay == null ? "" : Number(j.driver_pay)]))
      .concat([["", "", "", "Subtotal", A.tJobs], [], ["GASTOS QUE PAGÓ ÉL"], ["Fecha", "Qué", "Cómo", "Detalle", "Monto US$"]])
      .concat(A.paid.map(x => [x.day, (EXP_CAT[x.category] || x.category).replace(/^\S+\s/, ""), x.method, x.description || "", Number(x.amount)]))
      .concat([["", "", "", "Subtotal", A.tExp], [], ["", "", "", "TOTAL", A.tJobs + A.tExp]]);
    const csv = "﻿" + lines.map(r => r.map(x => `"${String(x == null ? "" : x).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "cuenta-" + cleanUsername(A.d.name.replace(/\s+/g, "-")) + "-" + A.ym + ".csv"; a.click();
  }

  /* ==========================================================================
     6a5. CHOFERES Y FLOTA
     ========================================================================== */
  async function renderFleet() {
    const c = $("#content");
    if (!can("verLogistica")) { c.innerHTML = `<div class="placeholder"><b>Sin acceso</b></div>`; return; }
    c.innerHTML = `<div class="empty">Cargando…</div>`;
    let month = [];
    const ym = miamiToday().slice(0, 7);
    try { await Promise.all([db.loadFleet(), state.cat ? null : db.loadCatalog().catch(() => { })]); month = await db.loadJobs(ym + "-01", monthEnd(ym)); } catch (err) { c.innerHTML = `<div class="placeholder"><b>No se pudo cargar</b>${esc(explainError(err))}<br><br>¿Ya se corrió el SQL de la entrega 1.6 en Supabase?</div>`; return; }
    if (state.view !== "chof") return;
    const F = state.fleet, ed = can("editarLogistica");
    const soon = [];
    const chk = (what, name, ymd) => { const n = daysUntil(ymd); if (n != null && n <= 30) soon.push(`${what} de <b>${esc(name)}</b> (${n < 0 ? "<span class='bad'>vencido el " + fmtDate(ymd) + "</span>" : fmtDate(ymd) + "/" + ymd.slice(0, 4)})`); };
    F.drivers.filter(d => d.active).forEach(d => chk("licencia", d.name, d.license_expires));
    F.vehicles.filter(v => v.active).forEach(v => { chk("seguro", v.name, v.insurance_expires); chk("registro", v.name, v.registration_expires); });
    const dateCell = ymd => { const n = daysUntil(ymd); return ymd ? `<span class="${n < 0 ? "bad" : n <= 30 ? "warnc" : ""}">${fmtDate(ymd)}/${ymd.slice(0, 4)}</span>` : `<span class="muted">—</span>`; };
    const cnt = id => month.filter(j => j.driver_id === id && !j.cancelled).length;
    c.innerHTML = `${soon.length ? `<div class="lg-alert warn">⏰ <b>Vence pronto:</b> ${soon.join(" · ")}. No se puede asignar un chofer o vehículo vencido.</div>` : ""}
      <div class="two">
        <div class="card"><h3 class="t">Choferes ${ed ? `<button class="btn sm gold" id="flNewD">+ Nuevo chofer</button>` : ""}</h3><div class="tablewrap"><table class="lg-t"><thead><tr><th>Chofer</th><th>Usuario</th><th>Licencia vence</th><th class="r">Servicios del mes</th><th></th></tr></thead>
          <tbody id="flD">${F.drivers.map(d => `<tr class="row ${d.active ? "" : "off"}" data-id="${d.id}"><td><span class="who"><span class="av">${esc(initials(d.name))}</span><b>${esc(d.name)}</b></span>${d.phone ? `<span class="sub">${esc(d.phone)}</span>` : ""}</td><td>${esc(d.username || "—")}</td><td>${dateCell(d.license_expires)}</td><td class="r">${cnt(d.id)}</td><td><span class="tag ${d.active ? "t-terminado" : "t-prov"}">${d.active ? "activo" : "inactivo"}</span></td></tr>`).join("") || `<tr><td colspan="5" class="empty">Todavía no hay choferes.${ed ? " Tocá “+ Nuevo chofer”." : ""}</td></tr>`}</tbody></table></div>
          <div class="note">Cada chofer entra con su usuario y contraseña desde el celular y ve <b>solo sus servicios de hoy y mañana</b>: hora, servicio, pasajero, cuántos son, dónde recogerlos y la nota. No ve precios ni datos internos.</div></div>
        <div class="card"><h3 class="t">Vehículos ${ed ? `<button class="btn sm gold" id="flNewV">+ Nuevo vehículo</button>` : ""}</h3><div class="tablewrap"><table class="lg-t"><thead><tr><th>Vehículo</th><th>De quién</th><th class="r">Pax</th><th>Seguro</th><th>Registro</th></tr></thead>
          <tbody id="flV">${F.vehicles.map(v => `<tr class="row ${v.active ? "" : "off"}" data-id="${v.id}"><td><b>${esc(v.name)}</b><span class="sub">${esc([v.plate ? "Patente " + v.plate : "", v.color].filter(Boolean).join(" · ") || "—")}</span></td><td>${v.ownership === "alquilado" ? `Alquilado<span class="sub">${esc((provById(v.rent_provider_id) || {}).name || "rentadora")}</span>` : v.owner_driver_id ? esc((driverById(v.owner_driver_id) || {}).name || "Chofer") : "Jeito"}</td><td class="r">${v.capacity}</td><td>${dateCell(v.insurance_expires)}</td><td>${dateCell(v.registration_expires)}${v.active ? "" : ` <span class="tag t-prov">inactivo</span>`}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">Todavía no hay vehículos.${ed ? " Tocá “+ Nuevo vehículo”." : ""}</td></tr>`}</tbody></table></div>
          <div class="note">El pago al chofer por defecto se carga en <b>Proveedores → Traslados</b> (por tramo de pasajeros) y en cada <b>servicio</b> que llevamos nosotros. Al asignar se completa solo y se puede cambiar.</div></div>
      </div>`;
    if ($("#flNewD")) $("#flNewD").addEventListener("click", () => driverModal(null));
    if ($("#flNewV")) $("#flNewV").addEventListener("click", () => vehicleModal(null));
    $("#flD").addEventListener("click", e => { const tr = e.target.closest("tr[data-id]"); if (tr) driverModal(driverById(tr.dataset.id)); });
    $("#flV").addEventListener("click", e => { const tr = e.target.closest("tr[data-id]"); if (tr) vehicleModal(vehicleById(tr.dataset.id)); });
  }
  function driverModal(d) {
    const ed = can("editarLogistica"), dis = ed ? "" : "disabled", isNew = !d;
    openModal(`<h3>${isNew ? "Nuevo chofer" : esc(d.name)}</h3><p>${isNew ? "Se le crea su usuario para entrar desde el celular. Solo va a ver sus servicios." : "Usuario para entrar: <b>" + esc(d.username || "—") + "</b>. Si se olvida la contraseña, se la cambia desde su celular o, si no puede entrar, desde Supabase → Authentication."}</p>
      <form id="drForm"><div class="grid2">
        <div class="field"><label>Nombre *</label><input name="name" required value="${esc(d ? d.name : "")}" ${dis}></div>
        <div class="field"><label>Teléfono</label><input name="phone" value="${esc(d ? d.phone || "" : "")}" placeholder="+1 305…" ${dis}></div></div>
        ${isNew ? `<div class="grid2"><div class="field"><label>Usuario para entrar *</label><input name="username" required autocomplete="off" placeholder="ej. carlos"><span class="help">Solo letras y números, sin espacios. Distinto al de cualquier otro usuario.</span></div>
        <div class="field"><label>Contraseña * (mínimo ${PASSWORD_MIN} caracteres)</label><input name="password" type="text" required minlength="${PASSWORD_MIN}" autocomplete="new-password" placeholder="mínimo ${PASSWORD_MIN} caracteres"><span class="help">Pasásela por WhatsApp y que la cambie al entrar.</span></div></div>` : ""}
        <div class="grid2"><div class="field"><label>Licencia de conducir vence (opcional)</label><input type="date" name="license_expires" value="${esc(d ? d.license_expires || "" : "")}" ${dis}></div>
        <div class="field"><label>Notas internas</label><input name="notes" value="${esc(d ? d.notes || "" : "")}" ${dis}></div></div>
        <div class="acts">${ed && !isNew ? `<button type="button" class="btn ghost ${d.active ? "danger" : ""}" id="drToggle">${d.active ? "Desactivar" : "Volver a activar"}</button><span class="grow"></span>` : ""}<button type="button" class="btn" id="mCancel">${ed ? "Cancelar" : "Cerrar"}</button>${ed ? `<button class="btn primary" type="submit">${isNew ? "Crear chofer" : "Guardar"}</button>` : ""}</div></form>`);
    $("#mCancel").addEventListener("click", closeModal);
    if (!ed) return;
    if ($("#drToggle")) $("#drToggle").addEventListener("click", async () => {
      if (d.active && !confirm("¿Desactivar a " + d.name + "? No va a poder entrar ni recibir servicios. No se borra nada.")) return;
      try { await db.saveRow("drivers", d, { active: !d.active }); closeModal(); toast(d.active ? "Chofer desactivado." : "Chofer activado.", "ok"); renderFleet(); } catch (err) { toast(explainError(err), "bad"); }
    });
    $("#drForm").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target, t = k => f[k].value.trim() || null, btn = $("button[type=submit]", f); btn.disabled = true;
      try {
        if (isNew) await createDriver({ name: f.name.value.trim(), username: f.username.value, password: f.password.value, phone: t("phone"), license: t("license_expires"), notes: t("notes") });
        else await db.saveRow("drivers", d, { name: f.name.value.trim(), phone: t("phone"), license_expires: t("license_expires"), notes: t("notes") });
        closeModal(); toast(isNew ? "Chofer creado. Ya puede entrar con su usuario." : "Guardado.", "ok"); renderFleet();
      } catch (err) { toast(err.conflict ? "Otra persona cambió este chofer recién. Cerrá y volvé a abrir." : explainError(err), "bad"); btn.disabled = false; }
    });
  }
  // el usuario del chofer se crea con una conexión aparte (no toca la sesión de quien lo carga) y se registra como chofer
  async function createDriver({ name, username, password, phone, license, notes }) {
    const u = cleanUsername(username);
    if (!u) throw new Error("Escribí un usuario (solo letras y números).");
    if (String(password || "").length < PASSWORD_MIN) throw new Error("La contraseña tiene que tener al menos " + PASSWORD_MIN + " caracteres.");
    await assertCanSave();
    const c = window.JEITO_CONFIG;
    const tmp = window.supabase.createClient(cleanUrl(c.SUPABASE_URL), c.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await tmp.auth.signUp({ email: emailFor(u), password, options: { data: { username: u, display_name: name, role: "ventas", driver: true } } });
    if (error) throw error;
    const newId = data.user && data.user.id;
    if (!newId) throw new Error("Supabase no devolvió el usuario nuevo. Revisá que en Authentication esté desactivado 'Confirm email'.");
    try { await tmp.auth.signOut(); } catch (e) { }
    const id = await db.rpcOk("register_driver", { p_user: newId, p_name: name, p_username: u, p_phone: phone, p_license: license });
    if (notes) { await db.loadFleet(); const d = driverById(id); if (d) await db.saveRow("drivers", d, { notes }); }
  }
  function vehicleModal(v) {
    const ed = can("editarLogistica"), dis = ed ? "" : "disabled", isNew = !v, F = state.fleet;
    const own = v ? (v.ownership || (v.owner_driver_id ? "chofer" : "jeito")) : "jeito";
    const rentProvs = ((state.cat || {}).providers || []).filter(p => p.active || (v && p.id === v.rent_provider_id));
    openModal(`<h3>${isNew ? "Nuevo vehículo" : esc(v.name)}</h3><p>La flota es mixta: de Jeito, de un chofer o alquilada a una rentadora.</p>
      <form id="vhForm"><div class="grid2">
        <div class="field"><label>Nombre *</label><input name="name" required value="${esc(v ? v.name : "")}" placeholder="Ej.: Van Ford Transit" ${dis}></div>
        <div class="field"><label>Pasajeros que entran *</label><input name="capacity" type="number" min="1" max="60" required value="${esc(v ? v.capacity : "")}" ${dis}></div></div>
        <div class="grid3"><div class="field"><label>Patente</label><input name="plate" value="${esc(v ? v.plate || "" : "")}" ${dis}></div>
        <div class="field"><label>Color</label><input name="color" value="${esc(v ? v.color || "" : "")}" ${dis}></div>
        <div class="field"><label>De quién es</label><select name="ownership" ${dis}><option value="jeito" ${own === "jeito" ? "selected" : ""}>De Jeito</option><option value="chofer" ${own === "chofer" ? "selected" : ""}>De un chofer</option><option value="alquilado" ${own === "alquilado" ? "selected" : ""}>Alquilado</option></select></div></div>
        <div class="field ${own === "chofer" ? "" : "hidden"}" id="vhOwnerBox"><label>¿De qué chofer?</label><select name="owner" ${dis}><option value="">Elegí…</option>${F.drivers.filter(d => d.active || (v && d.id === v.owner_driver_id)).map(d => `<option value="${d.id}" ${v && v.owner_driver_id === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("")}</select></div>
        <div class="field ${own === "alquilado" ? "" : "hidden"}" id="vhRentBox"><label>Rentadora</label><select name="rent_provider_id" ${dis}><option value="">Elegí…</option>${rentProvs.map(p => `<option value="${p.id}" ${v && v.rent_provider_id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
          <span class="help">La rentadora se carga como un proveedor más (en Proveedores). El alquiler de cada traslado se carga en Proveedores → Traslados y se suma solo cuando el traslado lo hace este vehículo.</span></div>
        <div class="grid2"><div class="field"><label>Seguro vence</label><input type="date" name="insurance_expires" value="${esc(v ? v.insurance_expires || "" : "")}" ${dis}></div>
        <div class="field"><label>Registro vence</label><input type="date" name="registration_expires" value="${esc(v ? v.registration_expires || "" : "")}" ${dis}></div></div>
        <div class="field"><label>Notas internas</label><input name="notes" value="${esc(v ? v.notes || "" : "")}" ${dis}></div>
        <div class="acts">${ed && !isNew ? `<button type="button" class="btn ghost ${v.active ? "danger" : ""}" id="vhToggle">${v.active ? "Desactivar" : "Volver a activar"}</button><span class="grow"></span>` : ""}<button type="button" class="btn" id="mCancel">${ed ? "Cancelar" : "Cerrar"}</button>${ed ? `<button class="btn primary" type="submit">${isNew ? "Crear vehículo" : "Guardar"}</button>` : ""}</div></form>`);
    $("#mCancel").addEventListener("click", closeModal);
    if (!ed) return;
    if ($("#vhToggle")) $("#vhToggle").addEventListener("click", async () => {
      try { await db.saveRow("vehicles", v, { active: !v.active }); closeModal(); toast(v.active ? "Vehículo desactivado." : "Vehículo activado.", "ok"); renderFleet(); } catch (err) { toast(explainError(err), "bad"); }
    });
    $("#vhForm").ownership.addEventListener("change", e => { $("#vhOwnerBox").classList.toggle("hidden", e.target.value !== "chofer"); $("#vhRentBox").classList.toggle("hidden", e.target.value !== "alquilado"); });
    $("#vhForm").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target, t = k => f[k].value.trim() || null, ow = f.ownership.value;
      const cap = parseInt(f.capacity.value, 10); if (!(cap >= 1 && cap <= 60)) return toast("La capacidad tiene que ser entre 1 y 60.", "bad");
      if (ow === "chofer" && !f.owner.value) return toast("Elegí de qué chofer es el vehículo.", "bad");
      if (ow === "alquilado" && !f.rent_provider_id.value) return toast("Elegí la rentadora. Si no está, cargala primero en Proveedores.", "bad");
      try {
        await db.saveRow("vehicles", v, { name: f.name.value.trim(), capacity: cap, plate: t("plate"), color: t("color"), ownership: ow, owner_driver_id: ow === "chofer" ? f.owner.value : null, rent_provider_id: ow === "alquilado" ? f.rent_provider_id.value : null, insurance_expires: t("insurance_expires"), registration_expires: t("registration_expires"), notes: t("notes") });
        closeModal(); toast(isNew ? "Vehículo creado." : "Guardado.", "ok"); renderFleet();
      } catch (err) { toast(err.conflict ? "Otra persona cambió este vehículo recién. Cerrá y volvé a abrir." : explainError(err), "bad"); }
    });
  }

  /* ==========================================================================
     6a6. PANEL DEL CHOFER (celular)
     Solo usa funciones de la base que devuelven SUS servicios.
     ========================================================================== */
  async function loadDriverHome() { const { data, error } = await state.supabase.rpc("driver_home"); if (error) throw error; return data; }
  function renderDriver() {
    const D = state.driver, me = D.home.me || {}, tab = D.tab || "jobs";
    const t = (k, l) => `<button data-t="${k}" class="${tab === k ? "on" : ""}">${l}</button>`;
    $("#app").innerHTML = `<div class="drv">
      <header class="drv-h"><div class="drv-top"><img src="../roteiro/logo-blanco.png" alt="Jeito Miami" onerror="this.outerHTML='<b class=drv-wm>JEI<i>TO</i> MIAMI</b>'"><button id="drvOut">Salir</button></div>
        <h1>Hola, ${esc(String(me.name || "").split(" ")[0])}</h1><small>${esc(cap1(dayLong(D.home.today)))} · hora de Miami</small></header>
      <nav class="drv-tabs" id="drvTabs">${t("jobs", "Mis servicios")}${t("exp", "Cargar gasto")}${t("acct", "Mi cuenta")}</nav>
      <main id="drvBody"></main></div>`;
    $("#drvOut").addEventListener("click", () => logout());
    clearInterval(D.timer); D.timer = setInterval(() => { if (state.driver && (state.driver.tab || "jobs") === "jobs" && !document.hidden) drvRefresh(false); }, 60000);
    $("#drvTabs").addEventListener("click", e => { const b = e.target.closest("button[data-t]"); if (!b) return; D.tab = b.dataset.t; renderDriver(); });
    if (tab === "exp") return drvExpense();
    if (tab === "acct") return drvAccount();
    return drvJobs();
  }
  function drvJobs() {
    const D = state.driver, H = D.home, day = D.day === "manana" ? addDays(H.today, 1) : H.today;
    const jobs = (H.jobs || []).filter(j => j.day === day);
    const nT = (H.jobs || []).filter(j => j.day === addDays(H.today, 1)).length;
    const btn = j => {
      if (j.status === "pendiente") return `<button class="btn primary" data-a="seen">✓ Lo vi</button>`;
      if (j.day !== H.today) return `<span class="drv-mut">Se empieza el día del servicio</span>`;
      if (j.status === "visto") return `<button class="btn primary" data-a="en_camino">🚐 Salí</button>`;
      if (j.status === "en_camino") return `<button class="btn ok" data-a="a_bordo">👥 Pasajeros a bordo</button>`;
      if (j.status === "a_bordo") return `<button class="btn ok" data-a="terminado">✓ Terminé</button>`;
      return "";
    };
    const tag = j => j.status === "terminado" ? `<span class="tag t-terminado">✓ Terminado</span>` : j.status === "pendiente" ? `<span class="tag t-pendiente">Nuevo</span>` : `<span class="tag t-${j.status}">${esc(JOB_ST[j.status])}</span>`;
    $("#drvBody").innerHTML = `<div id="drvJobs"><div class="drv-days"><button data-d="hoy" class="${D.day !== "manana" ? "on" : ""}">Hoy</button><button data-d="manana" class="${D.day === "manana" ? "on" : ""}">Mañana${nT ? " · " + nT : ""}</button><button class="drv-ref" id="drvRef" title="Actualizar">↻</button></div>
      ${jobs.map(j => `<div class="drv-job ${j.status === "terminado" ? "done" : ""}" data-id="${j.id}">
        <div class="h"><span class="t">${esc(j.time || "—")}</span>${tag(j)}</div>
        <div class="b"><div class="n">${esc(j.name)}</div>
          ${j.change ? `<div class="drv-chg">↻ Cambió: ${esc(j.change)}</div>` : ""}
          <div class="ln"><i>👤</i>${esc(j.client || "—")} · ${j.pax} pasajero${j.pax === 1 ? "" : "s"}</div>
          ${j.flight ? `<div class="ln fl"><i>✈</i>Vuelo: ${esc([j.flight.number, j.flight.airline].filter(Boolean).join(" · "))}${j.flight.time ? (j.flight.number || j.flight.airline ? " · " : "") + (flightDir(j.name) === "out" ? "sale " : "llega ") + esc(j.flight.time) : ""}</div>` : ""}
          ${j.pickup ? `<div class="ln"><i>📍</i>Recoger en: ${esc(j.pickup)}</div>` : ""}${j.dropoff ? `<div class="ln"><i>🏁</i>Llevar a: ${esc(j.dropoff)}</div>` : ""}
          ${j.vehicle ? `<div class="ln"><i>🚐</i>${esc(j.vehicle)}</div>` : ""}
          ${j.note ? `<div class="drv-note">📝 ${esc(j.note)}</div>` : ""}
          ${j.problem ? `<div class="drv-prob">⚠️ Avisaste: ${esc(j.problem)}</div>` : ""}</div>
        ${j.status !== "terminado" ? `<div class="act">${btn(j)}<button class="btn drv-pb" data-a="problem">⚠ Problema</button></div>` : ""}</div>`).join("") || `<div class="drv-empty">No tenés servicios ${D.day === "manana" ? "mañana" : "hoy"}. 🙌</div>`}
      <div class="drv-fab"><button class="btn gold" id="drvGoExp">+ Cargar gasto</button></div></div>`;
    $("#drvBody").querySelector(".drv-days").addEventListener("click", e => { const b = e.target.closest("button[data-d]"); if (!b) return; D.day = b.dataset.d; drvJobs(); });
    $("#drvRef").addEventListener("click", () => drvRefresh(true));
    $("#drvGoExp").addEventListener("click", () => { D.tab = "exp"; renderDriver(); });
    $("#drvJobs").addEventListener("click", async e => {
      const b = e.target.closest("button[data-a]"); if (!b) return; const id = b.closest(".drv-job").dataset.id; b.disabled = true;
      try {
        if (b.dataset.a === "seen") await db.rpcOk("driver_seen", { p_job: id });
        else if (b.dataset.a === "problem") { const n = prompt("¿Qué pasa? (lo ven enseguida en Mendoza)"); if (n == null || !n.trim()) { b.disabled = false; return; } await db.rpcOk("driver_problem", { p_job: id, p_note: n.trim() }); toast("Avisado. Ya lo ven en Mendoza.", "ok"); }
        else await db.rpcOk("driver_step", { p_job: id, p_to: b.dataset.a });
        await drvRefresh(false);
      } catch (err) { toast(explainError(err), "bad"); b.disabled = false; }
    });
  }
  async function drvRefresh(showToast) {
    try { state.driver.home = await loadDriverHome(); if ((state.driver.tab || "jobs") === "jobs" && $("#drvBody")) drvJobs(); if (showToast) toast("Actualizado.", "ok"); }
    catch (err) { toast(explainError(err), "bad"); }
  }
  function drvExpense() {
    const D = state.driver, H = D.home, methods = H.methods && H.methods.length ? H.methods : ["Efectivo"];
    const todayVeh = ((H.jobs || []).find(j => j.day === H.today && j.vehicle) || {}).vehicle;
    const vDef = (H.vehicles || []).find(v => v.name === todayVeh);
    const seg = (name, opts, cur, cls) => `<div class="seg ${cls || ""}" data-n="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === cur ? "on" : ""}">${l}</button>`).join("")}</div><input type="hidden" name="${name}" value="${cur}">`;
    $("#drvBody").innerHTML = `<form id="dxForm" class="drv-form">
      <div class="f"><label>¿Qué fue?</label>${seg("category", Object.entries(EXP_CAT).map(([k, l]) => [k, k === "estacionamiento" ? "🅿 Estacion." : l]), "nafta", "c3")}</div>
      <div class="f"><label>Monto (US$)</label><input name="amount" inputmode="decimal" placeholder="0,00" required></div>
      <div class="f"><label>¿Quién lo pagó?</label>${seg("paid_by", [["chofer", "Yo (me lo devuelven)"], ["jeito", "Jeito"]], "chofer")}</div>
      <div class="f"><label>¿Cómo se pagó?</label>${methods.length === 1 ? `<div class="drv-fixed">${esc(methods[0])}</div><input type="hidden" name="method" value="${esc(methods[0])}">` : `<select name="method">${methods.map(m => `<option>${esc(m)}</option>`).join("")}</select>`}</div>
      <div class="f"><label>Vehículo</label><select name="vehicle"><option value="">—</option>${(H.vehicles || []).map(v => `<option value="${v.id}" ${vDef && vDef.id === v.id ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></div>
      <div class="f"><label>¿De qué servicio? (opcional)</label><select name="job"><option value="">Ninguno</option>${(H.recent || []).map(r => `<option value="${r.id}">${esc(r.label)}</option>`).join("")}</select></div>
      <div class="f"><label>Detalle (opcional)</label><input name="description" maxlength="300" placeholder="Ej.: SunPass, Shell Biscayne…"></div>
      <div class="f"><label>Foto del ticket (opcional)</label><label class="drv-photo" for="dxPhoto"><span id="dxPhState">📷 Sacar foto</span></label><input type="file" id="dxPhoto" accept="image/*" capture="environment" hidden></div>
      <div class="drv-fab"><button class="btn primary" type="submit">Guardar gasto</button></div></form>`;
    const f = $("#dxForm"); let blob = null;
    f.addEventListener("click", e => { const b = e.target.closest(".seg button"); if (!b) return; const s = b.closest(".seg"); $$("button", s).forEach(x => x.classList.toggle("on", x === b)); f[s.dataset.n].value = b.dataset.v; });
    $("#dxPhoto").addEventListener("change", async e => {
      const file = e.target.files && e.target.files[0]; if (!file) return;
      try { blob = await shrinkPhoto(file, 1600); $("#dxPhState").textContent = "✓ Foto lista (" + Math.round(blob.size / 1024) + " KB) · tocá para cambiarla"; } catch (err) { toast("No se pudo leer esa foto. Probá de nuevo.", "bad"); }
    });
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const amount = numOrNull(f.amount.value); if (!(amount > 0)) return toast("Poné el monto.", "bad");
      const btn = $("button[type=submit]", f); btn.disabled = true; btn.textContent = "Guardando…";
      try {
        await assertCanSave();
        const path = blob ? await db.uploadTicket(H.me.id, blob) : null;
        await db.rpcOk("driver_add_expense", { p_category: f.category.value, p_amount: amount, p_paid_by: f.paid_by.value, p_method: f.method.value, p_vehicle: f.vehicle.value || null, p_job: f.job.value || null, p_description: f.description.value.trim() || null, p_photo: path });
        toast("Gasto guardado. " + (f.paid_by.value === "chofer" ? "Se suma a tu cuenta." : "Lo pagó Jeito."), "ok");
        drvExpense();
      } catch (err) { toast(explainError(err), "bad"); btn.disabled = false; btn.textContent = "Guardar gasto"; }
    });
  }
  async function drvAccount() {
    const D = state.driver, H = D.home, cur = H.today.slice(0, 7), prev = addDays(cur + "-01", -1).slice(0, 7);
    D.month = D.month || cur;
    $("#drvBody").innerHTML = `<div class="drv-empty">Cargando…</div>`;
    let A; try { const r = await state.supabase.rpc("driver_account", { p_month: D.month + "-01" }); if (r.error) throw r.error; A = r.data; } catch (err) { $("#drvBody").innerHTML = `<div class="drv-empty">${esc(explainError(err))}</div>`; return; }
    if ((D.tab || "jobs") !== "acct") return;
    const jobs = A.jobs || [], exps = A.expenses || [], mine = exps.filter(x => x.paid_by === "chofer");
    const tJ = jobs.reduce((a, j) => a + Number(j.pay || 0), 0), tE = mine.reduce((a, x) => a + Number(x.amount), 0);
    const items = jobs.map(j => ({ d: j.day, l: fmtDate(j.day) + " " + j.name, v: j.pay == null ? "a definir" : money(j.pay), m: false }))
      .concat(exps.map(x => ({ d: x.day, l: fmtDate(x.day) + " " + (EXP_CAT[x.category] || x.category).replace(/^\S+\s/, "") + (x.paid_by === "chofer" ? " (pagué yo)" : " (pagó Jeito)"), v: x.paid_by === "chofer" ? money(x.amount) : "no suma", m: x.paid_by !== "chofer" })))
      .sort((a, b) => b.d.localeCompare(a.d));
    $("#drvBody").innerHTML = `<div class="drv-days"><button data-m="${cur}" class="${D.month === cur ? "on" : ""}">${esc(periodLabel(cur))}</button><button data-m="${prev}" class="${D.month === prev ? "on" : ""}">${esc(periodLabel(prev))}</button></div>
      <div class="drv-card"><div class="l"><span>Servicios terminados (${jobs.length})</span><b>${money(tJ)}</b></div><div class="l"><span>Gastos que pagué yo (${mine.length})</span><b>${money(tE)}</b></div><div class="l big"><span>Total</span><span>${money(tJ + tE)}</span></div></div>
      <div class="drv-card"><b class="drv-cap">DETALLE</b>${items.map(i => `<div class="l ${i.m ? "mut" : ""}"><span>${esc(i.l)}</span><span>${esc(i.v)}</span></div>`).join("") || `<div class="l mut"><span>Todavía nada este mes.</span></div>`}</div>
      <div class="drv-card mut">Es la misma cuenta que ven en Mendoza. Si ves algo raro, avisales.</div>
      <form class="drv-card" id="dpForm"><b class="drv-cap">CAMBIAR MI CONTRASEÑA</b><input name="p1" type="password" minlength="${PASSWORD_MIN}" required autocomplete="new-password" placeholder="Nueva (mínimo ${PASSWORD_MIN})"><input name="p2" type="password" minlength="${PASSWORD_MIN}" required autocomplete="new-password" placeholder="Repetir"><button class="btn" type="submit">Cambiar</button></form>`;
    $("#drvBody").querySelector(".drv-days").addEventListener("click", e => { const b = e.target.closest("button[data-m]"); if (!b) return; D.month = b.dataset.m; drvAccount(); });
    $("#dpForm").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target;
      if (f.p1.value.length < PASSWORD_MIN) return toast("Mínimo " + PASSWORD_MIN + " caracteres.", "bad");
      if (f.p1.value !== f.p2.value) return toast("Las contraseñas no coinciden.", "bad");
      try { await db.changeMyPassword(f.p1.value); toast("Contraseña cambiada.", "ok"); f.reset(); } catch (err) { toast(explainError(err), "bad"); }
    });
  }

  /* ==========================================================================
     6a7. FINANZAS (1.8): cobros, pagos, cuentas y reparto entre los socios
     La cuenta la hace la base (fin_state): acá solo se muestra y se anotan
     movimientos. Nada de plata se borra: se anula con el motivo.
     ========================================================================== */
  const FIN_KIND = { cobro: "Cobro", devolucion: "Devolución a cliente", pago_proveedor: "Pago a proveedor", pago_chofer: "Pago a chofer", pago_comision: "Pago de comisión", gasto_general: "Gasto general", retiro: "Retiro", aporte: "Aporte", ajuste: "Saldo inicial / ajuste", pase: "Transferencia entre cuentas" };
  const FIN_CUR = { USD: "US$", BRL: "R$", USDT: "USDT", ARS: "$" };
  const FIN_CUR_NAME = { USD: "dólares", BRL: "reales", USDT: "USDT", ARS: "pesos argentinos" };
  const FIN_CATS = ["Publicidad", "Sistema y dominio", "Contador e impuestos", "Comisiones bancarias", "Sueldos y honorarios", "Otros"];
  const FIN_GROUPS = { cob: ["cobro", "devolucion"], pag: ["pago_proveedor", "pago_chofer", "pago_comision"], gas: ["gasto_general"], soc: ["retiro", "aporte"], pas: ["pase", "ajuste"] };
  const FIN_ICONS = { gasto: "M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6M9 12h6", traslado: "M3 13l2-5h14l2 5v5H3z M7 18v2M17 18v2M3 13h18", servicio: "M4 7h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z",
    llave: "M15 3a6 6 0 1 1-5.6 8.2L3 17.6V21h3.4v-2.2h2.2v-2.2h2.2l1.4-1.4A6 6 0 0 1 15 3z M16.5 7.5h.01", nafta: "M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16 M3 21h12 M6 8h6 M14 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V9l-3-3",
    pct: "M19 5L5 19 M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z", mega: "M3 10v4a1 1 0 0 0 1 1h3l6 4V5L7 9H4a1 1 0 0 0-1 1z M17 9a4 4 0 0 1 0 6 M20 6a8 8 0 0 1 0 12" };
  function fIcon(n) { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" aria-hidden="true"><path d="${FIN_ICONS[n] || FIN_ICONS.gasto}"/></svg>`; }
  // ventana propia para confirmar o pedir un texto (en lugar de las del navegador). Devuelve el texto, true o null.
  function askModal(o) {
    return new Promise(res => {
      openModal(`<h3>${esc(o.title)}</h3>${o.html || (o.text ? `<p>${esc(o.text)}</p>` : "")}
        <form id="askForm">${o.input ? `<div class="field"><label>${esc(o.input)}</label>${o.long ? `<textarea name="v" rows="3" maxlength="300" required></textarea>` : `<input name="v" maxlength="300" required value="${esc(o.value || "")}">`}</div>` : ""}
        <div class="acts"><button type="button" class="btn" id="askNo">${esc(o.cancel || "Cancelar")}</button><button class="btn ${o.danger ? "danger-solid" : "primary"}" type="submit">${esc(o.ok || "Aceptar")}</button></div></form>`);
      const f = $("#askForm"), done = v => { closeModal(); res(v); };
      $("#askNo").addEventListener("click", () => done(null));
      f.addEventListener("submit", e => { e.preventDefault(); if (!o.input) return done(true); const v = f.elements.v.value.trim(); if (!v) return toast("Completá el campo.", "bad"); done(v); });
      setTimeout(() => { const x = f.elements.v || $("button[type=submit]", f); if (x) x.focus(); }, 30);
    });
  }
  function nf(n) { const v = Number(n || 0); return v.toLocaleString("es-AR", { minimumFractionDigits: Math.abs(v - Math.round(v)) > 0.004 ? 2 : 0, maximumFractionDigits: 2 }); }
  function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function fUsd(n) { const r = r2(n); return (r < 0 ? "− " : "") + "US$ " + nf(Math.abs(r)); }
  function fCur(n, cur) { const r = r2(n), a = nf(Math.abs(r)); return (r < 0 ? "− " : "") + (cur === "USDT" ? a + " USDT" : (FIN_CUR[cur] || "") + " " + a); }
  // "3.575" → 3575 · "3.575,50" → 3575.5 · "5,5" y "5.5" → 5.5
  function numMoney(v) {
    let s = String(v == null ? "" : v).trim().replace(/\s/g, ""); if (s === "") return null;
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
    const n = Number(s); return Number.isFinite(n) ? n : NaN;
  }
  function dShort(ymd) { if (!ymd) return "—"; const p = String(ymd).slice(0, 10).split("-"); return (+p[2]) + " " + MESES[+p[1] - 1].slice(0, 3); }
  function shiftMonth(ym, d) { const [y, m] = ym.split("-").map(Number), t = new Date(y, m - 1 + d, 1); return t.getFullYear() + "-" + pad(t.getMonth() + 1); }
  function finAcc(id) { return (state.fin.S.accounts || []).find(a => a.id === id); }
  function finClientName(id) { const cl = clientById(id); if (cl) return fullName(cl); const t = (state.fin.S.trips || []).find(x => x.client_id === String(id)); return t ? t.name : "Cliente"; }
  function finClientNum(id) { const cl = clientById(id); if (cl) return cl.number; const t = (state.fin.S.trips || []).find(x => x.client_id === String(id)); return t ? t.number : ""; }

  Object.assign(db, {
    async finMoves() {
      const { data, error } = await state.supabase.from("fin_moves").select("*").order("seq", { ascending: false }).limit(3000);
      if (error) throw error;
      return data || [];
    },
    async finUpload(blob) {
      const path = "fin/" + Date.now() + "-" + Math.random().toString(36).slice(2, 10) + ".jpg";
      const up = await state.supabase.storage.from("finanzas").upload(path, blob, { contentType: "image/jpeg", upsert: false });
      if (up.error) throw new Error("No se pudo subir el comprobante: " + (up.error.message || ""));
      return path;
    },
    async finPhotoUrl(path) {
      const { data, error } = await state.supabase.storage.from("finanzas").createSignedUrl(path, 300);
      if (error) throw error;
      return data.signedUrl;
    }
  });

  // todo lo que se deriva de la cuenta de la base (saldos en dólares, a quién corresponde, lo pendiente)
  function finD() {
    const S = state.fin.S, T = S.totals, num = x => Number(x) || 0;
    const rate = c => c === "USD" ? 1 : (num((S.rates || {})[c]) > 0 ? num(S.rates[c]) : (c === "USDT" ? 1 : null));
    const acc = (S.accounts || []).map(a => { const r = rate(a.currency); return Object.assign({}, a, { balance: num(a.balance), rate: r, usd: r ? num(a.balance) / r : null }); });
    const cash = acc.reduce((s, a) => s + (a.usd || 0), 0);
    const partners = [0, 1].map(k => ({ k: k + 1, name: String((S.partners || [])[k] || "Socio " + (k + 1)), pct: num((S.split || [])[k]), entitled: num(T.entitled[k]), withdrawn: num(T.withdrawn[k]), balance: num(T.entitled[k]) - num(T.withdrawn[k]) }));
    const fx = r2(cash - num(T.book));
    const company = { pct: 100 - partners[0].pct - partners[1].pct, inn: num(T.company_in), gastos: num(T.gastos), ajustes: num(T.ajustes), fx, balance: num(T.company_in) - num(T.gastos) + num(T.ajustes) + fx };
    const trips = (S.trips || []).map(t => Object.assign({}, t, { vendido: t.vendido == null ? null : num(t.vendido), cobrado: num(t.cobrado), costo: num(t.c_prov) + num(t.c_drv) + num(t.c_exp), falta: t.vendido == null ? 0 : r2(num(t.vendido) - num(t.cobrado)) }));
    const due = trips.filter(t => t.falta > 0.005);
    const items = (S.items || []).map(i => Object.assign({}, i, { cost: i.cost == null ? null : num(i.cost), cost_cat: i.cost_cat == null ? null : num(i.cost_cat), paid: num(i.paid), left: i.cost == null ? 0 : r2(num(i.cost) - num(i.paid)) }));
    const provs = (S.providers || []).map(p => Object.assign({}, p, { falta: r2(num(p.owed) - num(p.paid)), credit: r2(num(p.paid) - num(p.alloc)) }));
    const drvs = (S.drivers || []).map(d => Object.assign({}, d, { falta: r2(num(d.owed) - num(d.paid)) }));
    const coms = (S.commissions || []).map(c => Object.assign({}, c, { name: userName(c.id), earned: num(c.earned), pending: num(c.pending), paid: num(c.paid), falta: r2(num(c.earned) - num(c.paid)) }))
      .sort((a, b) => b.falta - a.falta || a.name.localeCompare(b.name, "es"));
    const pos = l => l.reduce((s, x) => s + Math.max(0, x.falta), 0);
    const seen = S.seen_at ? Date.parse(S.seen_at) : null;
    const news = seen == null ? [] : (state.fin.moves || []).filter(m => (m.created_by !== S.me && Date.parse(m.created_at) > seen) || (m.voided && m.voided_by !== S.me && Date.parse(m.voided_at) > seen));
    return { S, T, rate, acc, cash, partners, company, trips, due, dueTotal: pos(due), items, provs, drvs, coms, provDue: pos(provs), drvDue: pos(drvs), comDue: pos(coms), news,
      approvers: state.users.filter(u => u.role === "direccion" && u.active),
      noRate: acc.filter(a => a.usd == null && a.balance !== 0), advances: num(T.advances), reserved: num(T.reserved), dueRep: num(T.due_rep) };
  }
  function finApproverNames(except) { return state.users.filter(u => u.role === "direccion" && u.active && u.id !== except).map(u => u.display_name).join(" o "); }
  // puntito en el menú cuando hay un cierre esperando MI aprobación
  function finSetPending(v) {
    state.finPending = !!v; const a = $("#nav a[data-view=fin]"); if (!a) return;
    const d = a.querySelector(".dot");
    if (v && !d) a.insertAdjacentHTML("beforeend", `<span class="dot" title="Hay un cierre esperando tu aprobación"></span>`);
    if (!v && d) d.remove();
  }

  async function renderFin() {
    const c = $("#content"), F = state.fin;
    if (!can("verFinanzas")) { c.innerHTML = `<div class="placeholder"><b>Sin acceso</b></div>`; return; }
    if (!F.month) F.month = miamiToday().slice(0, 7);
    if (!F.S) c.innerHTML = `<div class="empty">Cargando finanzas…</div>`;
    try {
      const [S, mv] = await Promise.all([db.rpcRead("fin_state", { p_month: F.month + "-01" }), db.finMoves(),
        state.fleet ? null : db.loadFleet().catch(() => { }), state.cat ? null : db.loadCatalog().catch(() => { })]);
      if (!S || !S.totals) throw new Error("La base no devolvió la cuenta.");
      F.S = S; F.moves = mv;
      if (S.seen_at == null) state.supabase.rpc("fin_mark_seen").then(() => { }, () => { });   // primera visita: de acá en más se avisa lo nuevo
      finSetPending(S.request && !S.request.mine && S.can_edit);
    } catch (err) {
      F.S = null;
      c.innerHTML = `<div class="placeholder"><b>No se pudo cargar Finanzas</b>${esc(explainError(err))}<br><br>¿Ya se corrió el SQL de la entrega 1.9 en Supabase?</div>`; return;
    }
    if (state.view !== "fin") return;
    drawFin();
  }

  function drawFin() {
    const c = $("#content"), F = state.fin, D = finD(); F.D = D;
    const t = (k, l, n) => `<button data-act="tab" data-t="${k}" class="${F.tab === k ? "on" : ""}">${l}${n ? `<span>${n}</span>` : ""}</button>`;
    const body = F.tab === "cob" ? finCobrosHTML(D) : F.tab === "pag" ? finPagosHTML(D) : F.tab === "rep" ? finRepartoHTML(D) : F.tab === "mov" ? finMovsHTML(D) : finResumenHTML(D);
    const rq = D.S.request, rqm = rq ? rq.month.slice(0, 7) : "", here = rq && F.tab === "rep" && F.month === rqm;
    const banner = !rq || here ? "" : rq.mine
      ? `<div class="lg-alert warn">Preparaste el cierre de ${esc(periodLabel(rqm))}. Falta la aprobación de ${esc(finApproverNames(rq.requested_by) || "otro usuario de Dirección")}. <button class="btn sm" data-act="gomonth" data-t="rep" data-m="${esc(rqm)}">Ver</button></div>`
      : `<div class="lg-alert warn"><b>${esc(userName(rq.requested_by))} preparó el cierre de ${esc(periodLabel(rqm))}</b> (ganancia ${fUsd(rq.ganancia)}). ${D.S.can_edit ? "Falta tu aprobación." : ""} <button class="btn sm primary" data-act="gomonth" data-t="rep" data-m="${esc(rqm)}">Revisar</button></div>`;
    c.innerHTML = `<div id="fnRoot"><div class="fn-top">
        <div class="fn-month"><button class="btn sm" data-act="month" data-d="-1" aria-label="Mes anterior">‹</button><input type="month" id="fnMonth" value="${esc(F.month)}" aria-label="Mes"><button class="btn sm" data-act="month" data-d="1" aria-label="Mes siguiente">›</button></div>
        <div class="subtabs fn-tabs">${t("res", "Resumen")}${t("cob", "Cobros", D.due.length)}${t("pag", "Pagos", D.S.unassigned.length)}${t("rep", "Reparto", rq ? 1 : 0)}${t("mov", "Movimientos")}</div></div>
      ${D.S.can_edit ? "" : `<div class="lg-alert warn">Tu usuario consulta Finanzas pero no registra movimientos: eso lo hace Dirección.</div>`}${banner}${body}</div>`;
    const root = $("#fnRoot");
    root.addEventListener("click", finClick);
    $("#fnMonth").addEventListener("change", e => { if (e.target.value) { F.month = e.target.value; renderFin(); } });
    const q = $("#fnQ"); if (q) q.addEventListener("input", () => { F.q = q.value; const l = $("#fnCobList"); if (l) l.innerHTML = finCobListHTML(F.D); });
    const ma = $("#fnMovAcc"); if (ma) ma.addEventListener("change", () => { F.movAcc = ma.value; drawFin(); });
  }

  async function finClick(e) {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const F = state.fin, a = b.dataset.act, D = F.D;
    if (a === "tab") { F.tab = b.dataset.t; return drawFin(); }
    if (a === "month") { F.month = shiftMonth(F.month, +b.dataset.d); return renderFin(); }
    if (a === "gomonth") { F.month = b.dataset.m; if (b.dataset.t) F.tab = b.dataset.t; return renderFin(); }
    if (a === "filter") { F[b.dataset.k] = b.dataset.v; return drawFin(); }
    if (a === "toggle") { F.open = F.open === b.dataset.id ? null : b.dataset.id; return drawFin(); }
    if (a === "provtoggle") { F.openProv = F.openProv === b.dataset.id ? null : b.dataset.id; return drawFin(); }
    if (a === "trip") return finTripModal(b.dataset.id);
    if (a === "photo") { try { window.open(await db.finPhotoUrl(b.dataset.path), "_blank", "noopener"); } catch (err) { toast(explainError(err), "bad"); } return; }
    if (a === "csv") return finExport();
    if (a === "liq") return finLiquidacion();
    if (a === "seen") { try { await state.supabase.rpc("fin_mark_seen"); } catch (err) { } return renderFin(); }
    if (!D.S.can_edit) return;
    if (a === "cobro") return finMoveModal("cobro", { client_id: b.dataset.id });
    if (a === "devol") return finMoveModal("devolucion", { client_id: b.dataset.id });
    if (a === "pagoProv") return finMoveModal("pago_proveedor", { provider_id: b.dataset.id });
    if (a === "pagoDrv") return finMoveModal("pago_chofer", { driver_id: b.dataset.id });
    if (a === "pagoCom") return finMoveModal("pago_comision", { user_id: b.dataset.id });
    if (a === "gasto") return finMoveModal("gasto_general", {});
    if (a === "retiro") return finMoveModal("retiro", { partner: b.dataset.p });
    if (a === "aporte") return finMoveModal("aporte", { partner: b.dataset.p });
    if (a === "ajuste") return finMoveModal("ajuste", {});
    if (a === "pase") return finPaseModal();
    if (a === "cuentas") return finAccountsModal();
    if (a === "rates") return finRatesModal();
    if (a === "socios") return finPartnersModal();
    if (a === "cost") return finCostModal(b.dataset.client, b.dataset.key);
    if (a === "propose") return finPropose();
    if (a === "approve" || a === "reject" || a === "cancelreq") return finDecide(a);
    if (a === "assign") return finAssign(b.dataset.id ? [b.dataset.id] : D.S.unassigned.map(x => x.id));
    if (a === "void") {
      const m = F.moves.find(x => x.id === b.dataset.id); if (!m) return;
      const r = await askModal({ title: "Anular movimiento", text: FIN_KIND[m.kind] + " de " + fCur(m.amount, (finAcc(m.account_id) || {}).currency) + " del " + dShort(m.day) + ". No se borra: queda a la vista, tachado, con el motivo y tu nombre.", input: "Motivo de la anulación", ok: "Anular movimiento", cancel: "Volver", danger: true });
      if (!r) return;
      try { await db.rpcOk("fin_void_move", { p_id: m.id, p_reason: r }); toast("Movimiento anulado.", "ok"); } catch (err) { toast(explainError(err), "bad"); }
      return renderFin();
    }
  }

  /* ---------- piezas ---------- */
  function finMoveText(m) {
    const S = state.fin.S;
    if (m.kind === "cobro" || m.kind === "devolucion") return FIN_KIND[m.kind] + " · " + finClientName(m.client_id);
    if (m.kind === "pago_proveedor") return "Pago a " + ((provById(m.provider_id) || {}).name || (S.providers.find(p => p.id === m.provider_id) || {}).name || "proveedor");
    if (m.kind === "pago_comision") return "Comisión a " + userName(m.user_id);
    if (m.kind === "pago_chofer") return "Pago a " + ((driverById(m.driver_id) || {}).name || (S.drivers.find(d => d.id === m.driver_id) || {}).name || "chofer");
    if (m.kind === "gasto_general") return m.category || "Gasto general";
    if (m.kind === "retiro" || m.kind === "aporte") return FIN_KIND[m.kind] + " de " + (S.partners[m.partner - 1] || "socio");
    if (m.kind === "pase") { const o = state.fin.moves.find(x => x.pair_id === m.pair_id && x.id !== m.id); return (m.dir < 0 ? "Transferencia a " : "Transferencia desde ") + ((finAcc(o && o.account_id) || {}).name || "otra cuenta"); }
    return m.note || FIN_KIND[m.kind];
  }

  function finMoveHTML(m, opt) {
    opt = opt || {};
    const S = state.fin.S, ac = finAcc(m.account_id) || { name: "Cuenta", currency: "USD" }, sign = m.dir > 0 ? "+ " : "− ";
    const native = ac.currency !== "USD" && m.kind !== "pase" ? `${fCur(m.amount, ac.currency)} a ${nf(m.fx)} · ` : "";
    const main = m.kind === "pase" ? sign + fCur(m.amount, ac.currency) : sign + fUsd(m.usd).replace("− ", "");
    return `<div class="fn-li ${m.voided ? "voided" : ""}"><div class="ic ${m.dir > 0 ? "in" : "out"}">${m.dir > 0 ? "＋" : "－"}</div>
      <div class="tx"><b>${esc(dShort(m.day))} · ${esc(opt.short ? (FIN_KIND[m.kind] || "") : finMoveText(m))}</b>
        <small>${esc(ac.name)} · ${esc(native)}registró ${esc(whoName(m.created_by))}${m.note && m.kind !== "ajuste" ? " · “" + esc(m.note) + "”" : ""}</small>
        ${m.voided ? `<small class="bad">ANULADO por ${esc(whoName(m.voided_by))}: “${esc(m.void_reason || "")}”</small>` : ""}</div>
      <div class="am ${m.voided ? "" : m.dir > 0 ? "ok" : ""}">${esc(main)}</div>
      <div class="bt">${m.photo_path ? `<button class="btn sm" data-act="photo" data-path="${esc(m.photo_path)}">Comprobante</button>` : ""}${S.can_edit && !m.voided && !opt.noVoid ? `<button class="btn sm ghost danger" data-act="void" data-id="${m.id}">Anular</button>` : ""}</div></div>`;
  }

  function finLine(l, v, cls) { return `<div class="fn-tot ${cls || ""}"><span>${l}</span><b>${v}</b></div>`; }

  /* ---------- Resumen ---------- */
  function finHeroHTML(D) {
    const S = D.S, mo = S.month, c = mo.calc, lab = periodLabel(state.fin.month), P = D.partners;
    if (!c) return `<div class="fn-hero"><div class="lbl">${esc(cap1(lab))}</div><p style="margin:8px 0 0">Este mes quedó incluido en el cierre de ${esc(periodLabel(String(mo.covered_by || "").slice(0, 7)))}.</p></div>`;
    const g = Number(c.ganancia), p1 = Number(c.p1), p2 = Number(c.p2), p3 = 100 - p1 - p2, n = c.trips.length;
    const names = c.partners || S.partners;
    return `<div class="fn-hero"><div class="lbl">Ganancia de ${esc(lab)} · 100% ${mo.closed ? `<span class="fn-pill g">✓ Repartida</span>` : `<span class="fn-pill y">Sin cerrar</span>`}</div>
      <div class="big">${fUsd(g)}</div>
      <p>${n} viaje${n === 1 ? "" : "s"} ${mo.closed || mo.can_close ? "terminado" + (n === 1 ? "" : "s") : "que termina" + (n === 1 ? "" : "n") + " en el mes"} · vendido ${fUsd(c.vendido)} − costos ${fUsd(Number(c.costos) + Number(c.loose_total))}${Number(c.g_adj) ? " · ajustes " + fUsd(c.g_adj) : ""}</p>
      <div class="fn-bar"><i class="s1" style="width:${p1}%"></i><i class="s2" style="width:${p2}%"></i><i class="s3" style="width:${p3}%"></i></div>
      <div class="fn-split"><div><small><i class="s1"></i>${esc(names[0])}</small><b>${fUsd(c.share1)}</b><em>${nf(p1)}%</em></div><div><small><i class="s2"></i>${esc(names[1])}</small><b>${fUsd(c.share2)}</b><em>${nf(p2)}%</em></div><div><small><i class="s3"></i>Empresa</small><b>${fUsd(c.company)}</b><em>${nf(p3)}%</em></div></div>
      ${!mo.closed ? `<button class="btn gold" data-act="tab" data-t="rep" style="margin-top:12px;width:100%">${mo.can_close ? "Revisar y cerrar " + esc(lab) + " →" : "Ver el detalle del reparto →"}</button>` : ""}</div>`;
  }
  function finResumenHTML(D) {
    const S = D.S, f = S.flow, lab = periodLabel(state.fin.month), c = S.month.calc, news = D.news;
    const late = c && !S.month.closed ? c.trips.filter(t => t.late) : [];
    const rates = ["BRL", "ARS", "USDT"].filter(k => D.acc.some(a => a.currency === k)).map(k => "1 US$ = " + (D.rate(k) ? fCur(D.rate(k), k) : "sin cotización"));
    return `${late.length ? `<div class="lg-alert warn">Hay ${late.length} viaje${late.length > 1 ? "s" : ""} de meses anteriores sin repartir. Se suman a este cierre, o se puede cerrar primero ese mes. <button class="btn sm" data-act="gomonth" data-t="rep" data-m="${esc(late[0].end.slice(0, 7))}">Ir a ${esc(periodLabel(late[0].end.slice(0, 7)))}</button></div>` : ""}
      ${S.unassigned.length && S.can_edit ? `<div class="lg-alert warn">${S.unassigned.length} gasto${S.unassigned.length > 1 ? "s" : ""} de logística pagado${S.unassigned.length > 1 ? "s" : ""} por Jeito todavía no indica${S.unassigned.length > 1 ? "n" : ""} de qué cuenta salió. <button class="btn sm" data-act="tab" data-t="pag">Asignar</button></div>` : ""}
      ${D.noRate.length ? `<div class="lg-alert">Falta la cotización de ${esc(D.noRate.map(a => FIN_CUR_NAME[a.currency]).join(", "))}: sin eso no se puede convertir a dólares. ${S.can_edit ? `<button class="btn sm" data-act="rates">Cargarla</button>` : ""}</div>` : ""}
      ${news.length ? `<div class="card fn-card amber" id="fnNews"><h3>Novedades desde tu última visita <span>${news.length}</span></h3>${news.slice(0, 8).map(m => finMoveHTML(m, { noVoid: true })).join("")}
        ${news.length > 8 ? `<p class="fn-note">y ${news.length - 8} más: están todas en Movimientos.</p>` : ""}<div class="fn-acts"><button class="btn" data-act="seen">Marcar como visto</button></div></div>` : ""}
      <div class="fn-grid"><div>
        ${finHeroHTML(D)}
        <div class="fn-g2"><div class="fn-mini"><span class="lbl">Cobrado</span><b class="ok">${fUsd(f.in)}</b><small>a clientes en ${esc(lab)}</small></div>
          <div class="fn-mini"><span class="lbl">Pagado</span><b class="bad">${fUsd(f.out)}</b><small>a proveedores, choferes y gastos</small></div>
          <div class="fn-mini link" data-act="tab" data-t="cob"><span class="lbl">Por cobrar</span><b class="${D.dueTotal ? "warnc" : ""}">${fUsd(D.dueTotal)}</b><small>${D.due.length ? D.due.length + " cliente" + (D.due.length > 1 ? "s" : "") + " con saldo" : "todo cobrado ✓"}</small></div>
          <div class="fn-mini link" data-act="tab" data-t="pag"><span class="lbl">Por pagar</span><b class="${D.provDue + D.drvDue + D.comDue ? "warnc" : ""}">${fUsd(D.provDue + D.drvDue + D.comDue)}</b><small>proveedores ${nf(D.provDue)} · choferes ${nf(D.drvDue)}${D.comDue ? " · comisiones " + nf(D.comDue) : ""}</small></div></div>
      </div><div>
        <div class="card fn-card"><h3>Saldos por cuenta <span>al día de hoy</span></h3>
          ${D.acc.filter(a => a.active || a.balance).map(a => `<div class="fn-li"><div class="ic">${esc(FIN_CUR[a.currency] === "USDT" ? "₮" : FIN_CUR[a.currency])}</div><div class="tx"><b>${esc(a.name)}</b>${a.active ? "" : `<small>inactiva</small>`}</div>
            <div class="am ${a.balance < -0.005 ? "bad" : ""}">${esc(fCur(a.balance, a.currency))}${a.currency !== "USD" ? `<small>${a.usd == null ? "sin cotización" : "≈ " + fUsd(a.usd)}</small>` : ""}</div></div>`).join("") || `<div class="empty">Todavía no hay cuentas.</div>`}
          ${finLine("Total en dólares", "≈ " + fUsd(D.cash), "l")}
          <p class="fn-note">${rates.length ? esc(rates.join(" · ")) + ". " : ""}${S.can_edit ? `<button class="linkbtn" data-act="rates">Cambiar cotizaciones</button> · <button class="linkbtn" data-act="cuentas">Cuentas</button> · <button class="linkbtn" data-act="pase">Transferencia entre cuentas</button>` : ""}</p></div>
        <div class="card fn-card"><h3>A quién corresponde</h3>
          ${finLine(`Socios <span class="muted">(saldo sin retirar)</span>`, fUsd(D.partners[0].balance + D.partners[1].balance))}
          ${finLine(`Empresa <span class="muted">(cuenta común)</span>`, fUsd(D.company.balance))}
          ${finLine(`Adelantos de clientes <span class="muted">(viajes sin repartir)</span>`, fUsd(D.advances))}
          ${finLine(D.reserved >= 0 ? "Reservado para pagar costos" : `Costos pagados por adelantado`, fUsd(D.reserved))}
          ${Math.abs(D.dueRep) > 0.005 ? finLine(`Por cobrar de viajes ya repartidos`, fUsd(-D.dueRep)) : ""}
          ${finLine("Total", "≈ " + fUsd(D.cash), "l")}
          <p class="fn-note">Los adelantos de clientes no se reparten hasta que el viaje se realiza, para garantizar el pago a los proveedores.</p></div>
      </div></div>`;
  }

  /* ---------- Cobros ---------- */
  function finCobListHTML(D) {
    const F = state.fin, q = (F.q || "").trim().toLowerCase(), ed = D.S.can_edit;
    let list = D.trips.filter(t => (F.cobF || "due") === "all" ? true : t.falta > 0.005 || t.vendido == null);
    if (q) list = D.trips.filter(t => (t.name + " " + t.number).toLowerCase().includes(q));
    list = list.slice().sort((a, b) => (b.falta > 0.005) - (a.falta > 0.005) || String(a.start || "9").localeCompare(String(b.start || "9")));
    if (!list.length) return `<div class="placeholder"><b>${q ? "Nadie con ese nombre" : "No hay clientes con saldo pendiente"}</b>${q ? "Probá con el número de cliente." : "Los clientes aparecen acá cuando se cierra su itinerario o cuando se les anota una seña. Tocá “Todos” para ver también los que ya pagaron."}</div>`;
    const cnt = { n: 0, v: 0, c: 0, g: 0, cob: 0, f: 0 };
    const rows = list.map(t => {
      const mv = F.moves.filter(m => (m.kind === "cobro" || m.kind === "devolucion") && m.client_id === t.client_id && !m.voided), open = F.open === t.client_id, sold = t.vendido != null;
      const gan = sold ? r2(t.vendido - t.costo) : null, pct = sold && t.vendido ? Math.round(gan / t.vendido * 100) : null;
      cnt.n++; cnt.cob += t.cobrado; if (sold) { cnt.v += t.vendido; cnt.c += t.costo; cnt.g += gan; cnt.f += Math.max(0, t.falta); }
      const saldo = !sold ? `<span class="fn-pill b">Seña ${nf(t.cobrado)}</span>` : t.falta > 0.005 ? `<span class="fn-pill y">Debe ${nf(t.falta)}</span>` : t.falta < -0.005 ? `<span class="fn-pill b">A favor ${nf(-t.falta)}</span>` : `<span class="fn-pill g">Saldado ✓</span>`;
      const warn = sold && (t.no_cost > 0) ? ` <span class="warnc" title="Hay servicios sin costo cargado: la ganancia todavía no es la real">⚠</span>` : "";
      return `<tr class="row fn-tr ${open ? "sel" : ""}" data-act="${sold ? "trip" : "toggle"}" data-id="${esc(t.client_id)}" title="${sold ? "Ver costos y ganancia" : "Ver pagos"}">
          <td class="num hm">${esc(t.number)}</td>
          <td class="fn-cl"><span class="name">${esc(t.name)}</span><span class="sub"><span class="om">Nº ${esc(t.number)} · </span>${t.start ? esc(dShort(t.start)) + " → " + esc(dShort(t.end)) : "sin itinerario cerrado"}</span></td>
          <td class="r hm">${sold ? fUsd(t.vendido) : "—"}</td>
          <td class="r hm">${sold ? fUsd(t.costo) : "—"}</td>
          <td class="r">${sold ? `<b class="${gan >= 0 ? "pos" : "neg"}">${fUsd(gan)}</b>${warn}<span class="sub">${pct}%</span>` : "—"}</td>
          <td class="r hm">${fUsd(t.cobrado)}${mv.length ? `<button type="button" class="linkbtn fn-pg" data-act="toggle" data-id="${esc(t.client_id)}">${open ? "ocultar" : mv.length + " pago" + (mv.length === 1 ? "" : "s")}</button>` : ""}</td>
          <td class="r">${saldo}</td>
          <td class="r fn-act">${ed && (t.falta > 0.005 || !sold) ? `<button type="button" class="btn sm primary" data-act="cobro" data-id="${esc(t.client_id)}">Cobrar</button>` : ""}</td></tr>
        ${open ? `<tr class="fn-subrow"><td colspan="8"><div class="fn-sub0">${F.moves.filter(m => (m.kind === "cobro" || m.kind === "devolucion") && m.client_id === t.client_id).map(m => finMoveHTML(m, { short: true })).join("") || `<div class="empty" style="padding:12px">Todavía no pagó nada.</div>`}
          ${ed && t.cobrado > 0 ? `<div class="fn-acts" style="margin-top:6px"><button class="btn sm ghost danger" data-act="devol" data-id="${esc(t.client_id)}">Registrar devolución</button></div>` : ""}</div></td></tr>` : ""}`;
    }).join("");
    return `<div class="card fn-plan"><div class="tablewrap"><table class="money fn-t">
      <thead><tr><th class="hm">Nº</th><th>Cliente</th><th class="r hm">Vendido</th><th class="r hm">Costos</th><th class="r">Ganancia</th><th class="r hm">Cobrado</th><th class="r">Saldo</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td class="hm"></td><td><b>Total</b><span class="sub">${cnt.n} cliente${cnt.n === 1 ? "" : "s"}</span></td><td class="r hm"><b>${fUsd(cnt.v)}</b></td><td class="r hm"><b>${fUsd(cnt.c)}</b></td>
        <td class="r"><b class="${cnt.g >= 0 ? "pos" : "neg"}">${fUsd(cnt.g)}</b></td><td class="r hm"><b>${fUsd(cnt.cob)}</b></td><td class="r"><b class="${cnt.f > 0.005 ? "warnc" : ""}">${cnt.f > 0.005 ? "Debe " + nf(cnt.f) : "—"}</b></td><td></td></tr></tfoot>
    </table></div><p class="fn-note fn-plan-n">Tocá un cliente para ver sus costos y la ganancia. ⚠ = hay servicios sin costo cargado.</p></div>`;
  }
  function finCobrosHTML(D) {
    const F = state.fin, chip = (v, l) => `<span class="chip ${(F.cobF || "due") === v ? "on" : ""}" data-act="filter" data-k="cobF" data-v="${v}">${l}</span>`;
    const tot = D.trips.filter(t => t.vendido != null);
    return `<div class="pv-head lg-head"><div><h3>Cobros a clientes</h3><small>Cada pago se registra en su moneda, con la cotización del día, y el sistema lo convierte a dólares.</small></div>
        <div class="lg-tools fn-tools"><div class="chips">${chip("due", "Con saldo")}${chip("all", "Todos")}</div><input id="fnQ" class="fn-q" placeholder="Buscar cliente o Nº…" value="${esc(F.q || "")}">${D.S.can_edit ? `<button class="btn gold" data-act="cobro">+ Registrar cobro</button>` : ""}</div></div>
      <div class="kpis lg-kpis"><div class="kpi"><small>Vendido (viajes cerrados)</small><b>${fUsd(tot.reduce((s, t) => s + t.vendido, 0))}</b></div><div class="kpi"><small>Cobrado</small><b>${fUsd(D.trips.reduce((s, t) => s + t.cobrado, 0))}</b></div>
        <div class="kpi ${D.dueTotal ? "bad" : ""}"><small>Por cobrar</small><b>${fUsd(D.dueTotal)}</b></div><div class="kpi"><small>Clientes con saldo</small><b>${D.due.length}</b></div></div>
      <div id="fnCobList">${finCobListHTML(D)}</div>`;
  }

  /* ---------- Pagos ---------- */
  function finPagosHTML(D) {
    const S = D.S, F = state.fin, ed = S.can_edit, ym = F.month;
    const st = x => `<div class="am ${x.falta > 0.005 ? "warnc" : "ok"}">${x.falta > 0.005 ? "Por pagar " + fUsd(x.falta) : x.falta < -0.005 ? "A favor " + fUsd(-x.falta) : "Al día ✓"}</div>`;
    const itemRow = i => `<div class="fn-li"><div class="ic">${fIcon("servicio")}</div><div class="tx"><b>${esc(dShort(i.day))} · ${esc(i.name || "")}</b><small>Nº ${esc(i.number)} · ${esc(i.client || "")} · ${i.pax} pasajero${i.pax === 1 ? "" : "s"}</small>
        <small>${i.cost == null ? `<span class="warnc">sin costo cargado</span>` : "costo " + fUsd(i.cost) + (i.note ? ` (catálogo ${i.cost_cat == null ? "sin cargar" : fUsd(i.cost_cat)} · “${esc(i.note)}”)` : "")}</small></div>
      <div class="am">${i.cost == null ? "" : i.left <= 0.005 ? `<span class="fn-pill g">✓ Pagado</span>` : i.paid > 0.005 ? `<span class="fn-pill y">Falta ${nf(i.left)}</span>` : `<span class="fn-pill y">Pendiente</span>`}</div>
      <div class="bt">${ed ? `<button class="btn sm" data-act="cost" data-client="${esc(i.client_id)}" data-key="${esc(i.key)}">Costo real</button>` : ""}</div></div>`;
    const provRow = p => {
      const its = D.items.filter(i => i.provider_id === p.id), open = F.openProv === p.id, pend = its.filter(i => i.left > 0.005).length;
      const rents = (S.rentals || []).filter(x => x.provider_id === p.id), rent = Number(p.rent) || 0, onlyRent = rent > 0 && !(Number(p.svc) > 0);
      const credit = rent > 0 ? 0 : p.credit;     // a las rentadoras se les paga a cuenta: no hay reservas para asignar
      const btn = its.length ? `<button class="btn sm ghost" data-act="provtoggle" data-id="${p.id}">${open ? "Ocultar reservas" : "Reservas (" + (pend ? pend + " pendiente" + (pend > 1 ? "s" : "") : its.length) + ")"}</button>`
        : rents.length ? `<button class="btn sm ghost" data-act="provtoggle" data-id="${p.id}">${open ? "Ocultar alquileres" : "Alquileres (" + rents.length + ")"}</button>` : "";
      const rentRow = x => `<div class="fn-li"><div class="ic">${fIcon("traslado")}</div><div class="tx"><b>${esc(dShort(x.day))} · ${esc(x.name || "")}</b><small>${esc(x.vehicle || "vehículo alquilado")} · Nº ${esc(x.number || "—")} ${esc(x.client || "")}</small></div><div class="am">${fUsd(x.rent)}</div><div class="bt"></div></div>`;
      return `<div class="fn-li"><div class="ic">${esc(initials(p.name))}</div><div class="tx"><b>${esc(p.name)}${rent > 0 ? ` <span class="fn-pill y">rentadora</span>` : ""}</b><small>${rent > 0 ? (onlyRent ? "" : "servicios " + fUsd(p.svc) + " + ") + "alquileres " + fUsd(rent) + " (" + p.rent_n + ")" : "confirmado " + fUsd(p.owed)} · pagado ${fUsd(p.paid)}${credit > 0.005 ? " · " + fUsd(credit) + " a cuenta, sin asignar a reservas" : ""}</small></div>${st(p)}
        <div class="bt">${btn}${ed ? `<button class="btn sm" data-act="pagoProv" data-id="${p.id}">Registrar pago</button>` : ""}</div></div>
        ${open ? `<div class="fn-nest">${its.map(itemRow).join("")}${rents.length ? (its.length ? `<div class="fn-sep">Alquileres de vehículos</div>` : "") + rents.map(rentRow).join("") : ""}</div>` : ""}`;
    };
    const drvRow = d => `<div class="fn-li"><div class="ic">${esc(initials(d.name))}</div><div class="tx"><b>${esc(d.name)}</b><small>servicios ${fUsd(d.jobs)} + gastos que pagó ${fUsd(d.expenses)} · pagado ${fUsd(d.paid)}</small></div>${st(d)}
      <div class="bt">${ed ? `<button class="btn sm" data-act="pagoDrv" data-id="${d.id}">Registrar pago</button>` : ""}</div></div>`;
    const usdAcc = D.acc.filter(a => a.active && (a.currency === "USD" || a.currency === "USDT"));
    const gastos = F.moves.filter(m => m.kind === "gasto_general" && String(m.day).slice(0, 7) === ym);
    const noProv = D.items.filter(i => !i.provider_id);
    return `<div class="pv-head lg-head"><div><h3>Pagos</h3><small>Lo que hay que pagar surge de los itinerarios cerrados y de Logística. Acá se registra cuándo y cómo se pagó, reserva por reserva.</small></div>
        <div class="lg-tools fn-tools">${ed ? `<button class="btn" data-act="pagoProv">+ Pago a proveedor</button><button class="btn" data-act="pagoDrv">+ Pago a chofer</button><button class="btn" data-act="pagoCom">+ Pago de comisión</button><button class="btn gold" data-act="gasto">+ Gasto general</button>` : ""}</div></div>
      ${S.unassigned.length ? `<div class="card fn-card amber"><h3>Gastos de logística pagados por Jeito: ¿de qué cuenta salieron? <span>${S.unassigned.length}</span></h3>
        ${S.unassigned.map(x => `<div class="fn-li"><div class="ic">${fIcon("gasto")}</div><div class="tx"><b>${esc(dShort(x.day))} · ${esc((EXP_CAT[x.category] || x.category).replace(/^\S+\s/, ""))}</b><small>${esc(x.method || "")}${x.description ? " · " + esc(x.description) : ""}</small></div><div class="am">${fUsd(x.amount)}</div><div class="bt">${ed ? `<button class="btn sm" data-act="assign" data-id="${x.id}">Asignar</button>` : ""}</div></div>`).join("")}
        ${ed ? `<div class="fn-acts"><select id="fnAssignAcc" class="s">${usdAcc.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select><button class="btn primary" data-act="assign">Asignar todos a esa cuenta</button></div>` : ""}
        <p class="fn-note">Hasta que se asignan, estos gastos cuentan como costo pero no descuentan el saldo de ninguna cuenta.</p></div>` : ""}
      <div class="fn-cols two"><div class="card fn-card"><h3>Proveedores <span>${D.provDue ? "por pagar " + fUsd(D.provDue) : "al día"}</span></h3>
        ${D.provs.map(provRow).join("") || `<div class="empty">Todavía no hay nada para pagar a proveedores.</div>`}
        ${noProv.length ? `<div class="fn-sep">Servicios sin proveedor asignado</div><div class="fn-nest">${noProv.map(itemRow).join("")}</div>` : ""}
        <p class="fn-note">“Confirmado” es el costo de todos los servicios de itinerarios cerrados, realizados o por realizar. Si el proveedor cobra distinto al catálogo, se corrige con “Costo real”.</p></div>
      <div class="card fn-card"><h3>Choferes <span>${D.drvDue ? "por pagar " + fUsd(D.drvDue) : "al día"}</span></h3>
        ${D.drvs.map(drvRow).join("") || `<div class="empty">Todavía no hay nada para pagar a choferes.</div>`}
        <p class="fn-note">Incluye los servicios terminados y los gastos que el chofer pagó por su cuenta.</p></div></div>
      <div class="card fn-card" id="fnComs"><h3>Comisiones de venta <span>${D.comDue ? "por pagar " + fUsd(D.comDue) : D.coms.length ? "al día" : ""}</span></h3>
        ${D.coms.map(c => `<div class="fn-li"><div class="ic">${esc(initials(c.name))}</div><div class="tx"><b>${esc(c.name)}</b><small>${c.n_earned} venta${c.n_earned === 1 ? "" : "s"} cobrada${c.n_earned === 1 ? "" : "s"} · ${fUsd(c.earned)} · pagado ${fUsd(c.paid)}</small>${c.n_pending ? `<small>${c.n_pending} venta${c.n_pending === 1 ? "" : "s"} esperando que el cliente termine de pagar (${fUsd(c.pending)})</small>` : ""}</div>${st(c)}
          <div class="bt">${ed ? `<button class="btn sm" data-act="pagoCom" data-id="${c.id}">Registrar pago</button>` : ""}</div></div>`).join("") || `<div class="empty">Todavía no hay comisiones. La comisión de cada vendedor se carga en Administración → Usuarios.</div>`}
        <p class="fn-note">La comisión de cada venta queda fija al cerrar el itinerario, y se le debe al vendedor recién cuando el cliente terminó de pagar.</p></div>
      <div class="card fn-card"><h3>Gastos generales de ${esc(periodLabel(ym))} <span>${fUsd(gastos.filter(m => !m.voided).reduce((s, m) => s + Number(m.usd), 0))}</span></h3>
        ${gastos.map(m => finMoveHTML(m)).join("") || `<div class="empty">Ningún gasto general en este mes.</div>`}
        <p class="fn-note">Publicidad, sistema, contador… Se pagan con la cuenta común de la empresa (su ${nf(D.company.pct)}%); no reducen la ganancia que se reparte.</p></div>`;
  }

  async function finAssign(ids) {
    const sel = $("#fnAssignAcc"); if (!sel || !sel.value) return toast("Primero creá una cuenta en dólares.", "bad");
    try { const n = await db.rpcOk("fin_assign_expenses", { p_ids: ids, p_account: sel.value }); toast(n + " gasto" + (n === 1 ? "" : "s") + " asignado" + (n === 1 ? "" : "s") + ".", "ok"); } catch (err) { toast(explainError(err), "bad"); }
    renderFin();
  }

  /* ---------- Reparto ---------- */
  function finRepartoHTML(D) {
    const S = D.S, F = state.fin, mo = S.month, c = mo.calc, lab = periodLabel(F.month), ed = S.can_edit, P = D.partners;
    let top = "";
    if (!c) top = `<div class="placeholder"><b>${esc(cap1(lab))} no tiene cierre propio</b>Quedó incluido en el cierre de ${esc(periodLabel(String(mo.covered_by || "").slice(0, 7)))}.</div>`;
    else {
      const names = c.partners || S.partners, p3 = 100 - Number(c.p1) - Number(c.p2);
      const flags = t => [t.late ? "terminó el " + fmtDate(t.end) : "", Number(t.no_cost) ? t.no_cost + " servicio" + (t.no_cost > 1 ? "s" : "") + " sin costo cargado" : "", !mo.closed && Number(t.jobs_open) ? t.jobs_open + " traslado" + (t.jobs_open > 1 ? "s" : "") + " sin terminar" : "", !mo.closed && r2(t.vendido - t.cobrado) > 0.005 ? "por cobrar " + fUsd(t.vendido - t.cobrado) : ""].filter(Boolean);
      const checks = [];
      if (!mo.closed) {
        const unpaid = c.trips.filter(t => r2(t.vendido - t.cobrado) > 0.005), open = c.trips.filter(t => Number(t.jobs_open)), nocost = c.trips.filter(t => Number(t.no_cost));
        checks.push(unpaid.length ? ["w", unpaid.length + " viaje" + (unpaid.length > 1 ? "s" : "") + " sin cobrar del todo (faltan " + fUsd(unpaid.reduce((s, t) => s + t.vendido - t.cobrado, 0)) + ")"] : ["o", c.trips.length ? "Los viajes están cobrados completos" : "No hay viajes terminados en este mes"]);
        if (open.length) checks.push(["w", open.length + " viaje" + (open.length > 1 ? "s" : "") + " con traslados sin marcar como terminados en Logística"]);
        if (nocost.length) checks.push(["w", nocost.length + " viaje" + (nocost.length > 1 ? "s" : "") + " con servicios sin costo cargado: la ganancia puede estar sobrestimada"]);
        if (D.provDue + D.drvDue + D.comDue > 0.005) checks.push(["i", "Quedan por pagar " + fUsd(D.provDue + D.drvDue + D.comDue) + " a proveedores, choferes y vendedores: ese importe queda reservado, no se reparte"]);
        if (S.unassigned.length) checks.push(["w", S.unassigned.length + " gasto" + (S.unassigned.length > 1 ? "s" : "") + " de logística sin cuenta asignada"]);
      }
      top = `<div class="fn-cols two"><div>
        <div class="card fn-card"><h3>${mo.closed || mo.can_close ? "Viajes terminados en" : "Viajes que terminan en"} ${esc(lab)} <span>${c.trips.length}</span></h3>
          ${c.trips.map(t => `<div class="fn-li link" data-act="trip" data-id="${esc(t.client_id)}"><div class="ic">${esc(String(t.number || "").slice(-2))}</div><div class="tx"><b>${esc(t.name)}</b><small>vendido ${nf(t.vendido)} · costos ${nf(t.costo)}</small>${flags(t).map(x => `<small class="warnc">⚠ ${esc(x)}</small>`).join("")}</div><div class="am ${t.ganancia >= 0 ? "ok" : "bad"}">${t.ganancia >= 0 ? "+ " : ""}${fUsd(t.ganancia)}</div></div>`).join("") || `<div class="empty">Ningún viaje terminó en ${esc(lab)}.</div>`}
          ${c.trips.length ? `<p class="fn-note">Tocando un viaje se ve el detalle: lo que pagó el cliente y el costo de cada servicio, chofer y gasto.</p>` : ""}</div>
        ${c.adjustments.length ? `<div class="card fn-card"><h3>Ajustes de viajes ya repartidos <span>${fUsd(c.g_adj)}</span></h3>
          ${c.adjustments.map(x => `<div class="fn-li link" data-act="trip" data-id="${esc(x.client_id)}"><div class="ic">±</div><div class="tx"><b>${esc(x.name || "Cliente")}</b><small>${x.gone ? "ya no tiene itinerario cerrado" : "antes: vendido " + nf(x.v0) + " · costos " + nf(x.c0) + " → ahora: " + nf(x.v1) + " · " + nf(x.c1)}</small></div><div class="am ${x.delta >= 0 ? "ok" : "bad"}">${x.delta >= 0 ? "+ " : ""}${fUsd(x.delta)}</div></div>`).join("")}
          <p class="fn-note">Algo cambió después de repartir (un gasto cargado tarde, un costo real). El mes cerrado no se modifica: la diferencia entra acá.</p></div>` : ""}
        ${c.loose.length || Number(c.loose_adj) ? `<div class="card fn-card"><h3>Gastos de logística sin viaje asignado <span>${fUsd(-Number(c.loose_total))}</span></h3>
          ${c.loose.map(x => `<div class="fn-li"><div class="ic">${fIcon("gasto")}</div><div class="tx"><b>${esc(dShort(x.day))} · ${esc((EXP_CAT[x.category] || x.category).replace(/^\S+\s/, ""))}</b><small>pagó ${x.paid_by === "jeito" ? "Jeito" : "el chofer"}${x.description ? " · " + esc(x.description) : ""}</small></div><div class="am">${fUsd(-x.amount)}</div></div>`).join("")}
          ${Number(c.loose_adj) ? `<div class="fn-li"><div class="ic">±</div><div class="tx"><b>Gastos de meses ya cerrados</b><small>cargados o anulados después del cierre</small></div><div class="am">${fUsd(-Number(c.loose_adj))}</div></div>` : ""}
          <p class="fn-note">Combustible, lavado, taller… que no corresponden a un viaje en particular: reducen la ganancia del mes.</p></div>` : ""}
      </div><div>
        <div class="card fn-card"><h3>Cuenta del reparto ${mo.closed ? `<span class="fn-pill g">✓ Cerrado el ${esc(fmtDateLong(mo.closed_at).slice(0, 10))}</span>` : `<span class="fn-pill y">Sin cerrar</span>`}</h3>
          ${mo.closed ? `<p class="fn-note" style="margin:0 0 8px">${mo.requested_by ? "Lo preparó " + esc(whoName(mo.requested_by)) + " y lo aprobó " + esc(whoName(mo.closed_by)) + "." : "Lo cerró " + esc(whoName(mo.closed_by)) + "."}</p>` : ""}
          ${finLine("Vendido", fUsd(c.vendido))}${finLine("Costos de los viajes", fUsd(-Number(c.costos)))}
          ${Number(c.g_adj) ? finLine("Ajustes de viajes ya repartidos", fUsd(c.g_adj)) : ""}${Number(c.loose_total) ? finLine("Gastos de logística sin viaje asignado", fUsd(-Number(c.loose_total))) : ""}
          ${finLine("<b>Ganancia · 100%</b>", fUsd(c.ganancia), "l")}
          ${finLine(esc(names[0]) + " · " + nf(c.p1) + "%", fUsd(c.share1))}${finLine(esc(names[1]) + " · " + nf(c.p2) + "%", fUsd(c.share2))}${finLine("Empresa (cuenta común) · " + nf(p3) + "%", fUsd(c.company))}
          ${mo.closed ? `<div class="fn-acts"><button class="btn primary" data-act="liq">Liquidación del mes (PDF)</button></div>` : ""}</div>
        ${!mo.closed ? `<div class="card fn-card amber"><h3>Antes de cerrar</h3>${checks.map(x => `<div class="fn-chk ${x[0]}">${x[0] === "o" ? "✓" : x[0] === "w" ? "⚠" : "·"} ${esc(x[1])}</div>`).join("")}
          <p class="fn-note">Se puede cerrar igual. Lo que cambie después entra como ajuste en el mes siguiente, a la vista de los dos socios.</p></div>${finCloseBoxHTML(D)}` : ""}
      </div></div>`;
    }
    const mvP = k => F.moves.filter(m => (m.kind === "retiro" || m.kind === "aporte") && m.partner === k && !m.voided).map(m => ({ day: m.day, html: finMoveHTML(m, { short: true }) }))
      .concat((S.closings || []).map(x => ({ day: monthEnd(x.month.slice(0, 7)), html: `<div class="fn-li"><div class="ic in">＋</div><div class="tx"><b>Reparto de ${esc(periodLabel(x.month.slice(0, 7)))}</b></div><div class="am ok">${Number(x["share" + k]) >= 0 ? "+ " : ""}${fUsd(x["share" + k])}</div></div>` })))
      .sort((a, b) => String(b.day).localeCompare(String(a.day))).slice(0, 5).map(x => x.html).join("");
    const gastos = F.moves.filter(m => m.kind === "gasto_general" && !m.voided).slice(0, 4);
    return `${top}
      <div class="pv-head lg-head" style="margin-top:22px"><div><h3>Cuenta de cada socio y de la empresa</h3><small>Acumulado desde el primer cierre: lo que le corresponde, lo que retiró y su saldo a favor.</small></div>
        <div class="lg-tools fn-tools">${ed ? `<button class="btn" data-act="socios">Socios y porcentajes</button>` : ""}</div></div>
      <div class="fn-cols three">${P.map(p => `<div class="card fn-card"><div class="fn-who"><div class="av">${esc(initials(p.name))}</div><div class="grow"><b>${esc(p.name)}</b><small>Socio · ${nf(p.pct)}%</small></div></div>
          ${finLine("Le corresponde", fUsd(p.entitled))}${finLine(p.withdrawn >= 0 ? "Retiró" : "Aportó", fUsd(-p.withdrawn))}${finLine("<b>Saldo a favor</b>", `<span class="${p.balance >= 0 ? "ok" : "bad"}">${fUsd(p.balance)}</span>`, "l")}
          <div class="fn-sub">${mvP(p.k) || `<div class="empty" style="padding:12px">Sin movimientos todavía.</div>`}</div>
          ${ed ? `<div class="fn-acts"><button class="btn" data-act="retiro" data-p="${p.k}">Registrar retiro</button><button class="btn ghost" data-act="aporte" data-p="${p.k}">Registrar aporte</button></div>` : ""}</div>`).join("")}
        <div class="card fn-card"><div class="fn-who"><div class="av co">JM</div><div class="grow"><b>Empresa · cuenta común</b><small>${nf(D.company.pct)}% de cada mes</small></div></div>
          ${finLine("Ingresó por repartos", fUsd(D.company.inn))}${finLine("Gastos generales", fUsd(-D.company.gastos))}
          ${Math.abs(D.company.ajustes) > 0.005 ? finLine("Saldos iniciales y ajustes", fUsd(D.company.ajustes)) : ""}${Math.abs(D.company.fx) > 0.005 ? finLine(`Diferencia por cotización <span class="muted">(monedas que no son dólares)</span>`, fUsd(D.company.fx)) : ""}
          ${finLine("<b>Saldo de la cuenta común</b>", `<span class="${D.company.balance >= 0 ? "ok" : "bad"}">${fUsd(D.company.balance)}</span>`, "l")}
          <div class="fn-sub">${gastos.map(m => finMoveHTML(m, { noVoid: true })).join("") || `<div class="empty" style="padding:12px">Sin gastos generales todavía.</div>`}</div>
          ${ed ? `<div class="fn-acts"><button class="btn" data-act="gasto">Registrar gasto general</button></div>` : ""}</div></div>
      ${(S.closings || []).length ? `<div class="card fn-card" style="margin-top:14px"><h3>Meses cerrados</h3>${S.closings.map(x => `<div class="fn-li link" data-act="gomonth" data-t="rep" data-m="${esc(x.month.slice(0, 7))}"><div class="ic">✓</div><div class="tx"><b>${esc(cap1(periodLabel(x.month.slice(0, 7))))}</b><small>${x.requested_by ? "preparó " + esc(whoName(x.requested_by)) + " · aprobó " + esc(whoName(x.closed_by)) : "cerró " + esc(whoName(x.closed_by))} · ${esc(fmtDateLong(x.closed_at).slice(0, 10))}</small></div><div class="am">${fUsd(x.ganancia)}</div></div>`).join("")}
        <p class="fn-note">Entrando a un mes cerrado se puede imprimir su liquidación.</p></div>` : ""}
      <p class="fn-note">Los dos socios ven exactamente lo mismo. Cada movimiento indica quién lo registró y cuándo, y no se puede borrar.</p>`;
  }
  // preparar / aprobar / rechazar el cierre (uno lo prepara, otro usuario de Dirección lo aprueba)
  function finCloseBoxHTML(D) {
    const S = D.S, F = state.fin, mo = S.month, lab = periodLabel(F.month), rq = S.request, rj = S.rejected, ed = S.can_edit;
    let h = "";
    if (rj && !rq && rj.month.slice(0, 7) === F.month) h += `<div class="lg-alert">${esc(userName(rj.by))} rechazó el cierre de ${esc(lab)} el ${esc(fmtDateLong(rj.at).slice(0, 10))}: “${esc(rj.note || "")}”. Corregí lo que haga falta y preparalo de nuevo.</div>`;
    if (rq && rq.month.slice(0, 7) === F.month) {
      h += `<div class="card fn-card fn-req"><h3>Cierre preparado <span class="fn-pill y">Esperando aprobación</span></h3>
        <p class="fn-note" style="margin-top:0">Lo preparó <b>${esc(userName(rq.requested_by))}</b> el ${esc(fmtDateLong(rq.requested_at))}. ${rq.mine ? "Lo tiene que aprobar " + esc(finApproverNames(rq.requested_by) || "otro usuario de Dirección") + "." : ed ? "Revisá los números de esta pantalla y, si están bien, aprobalo." : ""}</p>
        ${ed ? `<div class="fn-acts">${rq.mine ? `<button class="btn ghost danger" data-act="cancelreq">Cancelar el cierre preparado</button>` : `<button class="btn gold" data-act="approve" style="flex:1">Aprobar y repartir</button><button class="btn ghost danger" data-act="reject">Rechazar</button>`}</div>` : ""}</div>`;
    } else if (rq) h += `<div class="lg-alert warn">Hay un cierre preparado de ${esc(periodLabel(rq.month.slice(0, 7)))} esperando aprobación. Hasta que se resuelva no se puede preparar otro.</div>`;
    else if (ed && mo.can_close) h += (D.approvers.length < 2 ? `<div class="lg-alert">Para cerrar un mes hacen falta dos usuarios de Dirección activos: uno lo prepara y el otro lo aprueba.</div>` : "")
      + `<button class="btn gold fn-close" data-act="propose">Preparar el cierre de ${esc(lab)}</button><p class="fn-note" style="margin-top:0">Vos lo preparás y ${esc(finApproverNames(S.me) || "otro usuario de Dirección")} lo aprueba. Recién entonces se reparte.</p>`;
    else if (ed) h += `<div class="lg-alert warn">${esc(cap1(lab))} todavía no terminó: se puede cerrar a partir del 1 de ${esc(MESES[(+F.month.slice(5) % 12)])}.</div>`;
    return h;
  }
  async function finPropose() {
    const F = state.fin, S = F.S, c = S.month.calc, lab = periodLabel(F.month); if (!c || S.month.closed) return;
    const names = c.partners || S.partners;
    const ok = await askModal({ title: "Preparar el cierre de " + lab, ok: "Preparar el cierre",
      html: `<p>Queda a la espera de la aprobación de ${esc(finApproverNames(S.me) || "otro usuario de Dirección")}. Recién cuando lo apruebe se reparte.</p>
        ${finLine("<b>Ganancia del mes</b>", fUsd(c.ganancia))}${finLine(esc(names[0]) + " · " + nf(c.p1) + "%", fUsd(c.share1))}${finLine(esc(names[1]) + " · " + nf(c.p2) + "%", fUsd(c.share2))}${finLine("Empresa (cuenta común)", fUsd(c.company))}<div style="height:14px"></div>` });
    if (!ok) return;
    try { await db.rpcOk("fin_propose_close", { p_month: F.month + "-01" }); toast("Cierre preparado. Falta la aprobación.", "ok"); } catch (err) { toast(explainError(err), "bad"); }
    renderFin();
  }
  async function finDecide(a) {
    const F = state.fin, S = F.S, rq = S.request; if (!rq) return;
    const lab = periodLabel(rq.month.slice(0, 7)), action = a === "approve" ? "aprobar" : a === "reject" ? "rechazar" : "cancelar"; let note = null;
    if (a === "approve") {
      const ok = await askModal({ title: "Aprobar el cierre de " + lab, ok: "Aprobar y repartir",
        html: `<p>Lo preparó ${esc(userName(rq.requested_by))}. Al aprobarlo el mes queda fijo y se le acredita a cada uno su parte. Si después cambia algo, entra como ajuste en el mes siguiente.</p>
          ${finLine("<b>Ganancia del mes</b>", fUsd(rq.ganancia))}${finLine(esc(S.partners[0]), fUsd(rq.share1))}${finLine(esc(S.partners[1]), fUsd(rq.share2))}${finLine("Empresa (cuenta común)", fUsd(rq.company))}<div style="height:14px"></div>` });
      if (!ok) return;
    } else if (a === "reject") {
      note = await askModal({ title: "Rechazar el cierre de " + lab, input: "¿Qué hay que corregir? Lo ve quien lo preparó.", long: true, ok: "Rechazar el cierre", cancel: "Volver", danger: true });
      if (!note) return;
    } else {
      const ok = await askModal({ title: "Cancelar el cierre preparado", text: "El cierre de " + lab + " deja de estar a la espera de aprobación. Se puede preparar de nuevo en cualquier momento.", ok: "Cancelar el cierre", cancel: "Volver", danger: true });
      if (!ok) return;
    }
    try {
      const r = await db.rpcOk("fin_decide_close", { p_id: rq.id, p_action: action, p_note: note });
      if (r && r.ok === false) toast("Los números cambiaron después de prepararlo (antes " + fUsd(r.before) + ", ahora " + fUsd(r.now) + "). Hay que prepararlo de nuevo.", "bad");
      else toast(a === "approve" ? cap1(lab) + " cerrado y repartido." : a === "reject" ? "Cierre rechazado." : "Cierre cancelado.", "ok");
    } catch (err) { toast(explainError(err), "bad"); }
    renderFin();
  }

  /* ---------- liquidación mensual (para imprimir o guardar en PDF) ---------- */
  function finLiquidacion() {
    const F = state.fin, D = F.D, S = D.S, mo = S.month, c = mo.calc; if (!mo.closed || !c) return;
    const ym = F.month, first = ym + "-01", end = monthEnd(ym), names = c.partners || S.partners, p3 = 100 - Number(c.p1) - Number(c.p2);
    const prev = (S.closings || []).map(x => x.month).filter(m => m < first).sort().pop();           // cierre anterior, si hubo
    const from = prev ? addDays(monthEnd(prev.slice(0, 7)), 1) : "0000-00-00";
    const sum = (l, f) => l.reduce((s, x) => s + (Number(f(x)) || 0), 0), u = n => { const r = r2(n); return (r < 0 ? "− " : "") + nf(Math.abs(r)); }, dl = ymd => { const p = ymd.split("-"); return p[2] + "/" + p[1] + "/" + p[0]; };
    const mv = F.moves.filter(m => !m.voided), inP = m => m.day >= from && m.day <= end, before = m => m.day < from, old = (S.closings || []).filter(x => x.month < first);
    const P = [1, 2].map(k => {
      const w = mv.filter(m => (m.kind === "retiro" || m.kind === "aporte") && m.partner === k);
      const prevBal = sum(old, x => x["share" + k]) + sum(w.filter(before), m => m.usd * m.dir), ret = sum(w.filter(m => inP(m) && m.kind === "retiro"), m => m.usd), apo = sum(w.filter(m => inP(m) && m.kind === "aporte"), m => m.usd), share = Number(c["share" + k]);
      return { name: names[k - 1], prevBal, share, ret, apo, bal: prevBal + share + apo - ret };
    });
    const gas = mv.filter(m => m.kind === "gasto_general"), aj = mv.filter(m => m.kind === "ajuste");
    const coPrev = sum(old, x => x.company) - sum(gas.filter(before), m => m.usd) + sum(aj.filter(before), m => m.usd * m.dir);
    const coGas = sum(gas.filter(inP), m => m.usd), coAj = sum(aj.filter(inP), m => m.usd * m.dir), coBal = coPrev + Number(c.company) - coGas + coAj;
    const byDay = (a, b) => String(a.day).localeCompare(String(b.day)) || a.seq - b.seq;
    const wd = mv.filter(m => (m.kind === "retiro" || m.kind === "aporte") && inP(m)).sort(byDay), gl = gas.filter(inP).sort(byDay);
    const tr = (cells, nr, total) => `<tr class="${total ? "t" : ""}">${cells.map((x, i) => `<td class="${String(x).startsWith("@") ? "x " : ""}${i >= cells.length - nr ? "r" : ""}">${String(x).replace(/^@/, "")}</td>`).join("")}</tr>`;
    const el = document.createElement("div"); el.id = "printArea";
    el.innerHTML = `<div class="pr-bar"><button class="btn" id="prClose">Cerrar</button><button class="btn gold" id="prGo">Imprimir o guardar en PDF</button></div>
      <div class="pr-sheet">
        <div class="pr-head"><div class="pr-brand"><b>JEITO <span>MIAMI</span></b><small>Liquidación mensual entre socios</small></div><div class="pr-title"><h1>${esc(cap1(periodLabel(ym)))}</h1><small>Importes en dólares estadounidenses (US$)</small></div></div>
        <div class="pr-meta">Período: ${prev ? "del " + dl(from) + " al " + dl(end) : "hasta el " + dl(end)} · ${mo.requested_by ? "Preparó: " + esc(whoName(mo.requested_by)) + " · Aprobó: " + esc(whoName(mo.closed_by)) : "Cerró: " + esc(whoName(mo.closed_by))} el ${esc(fmtDateLong(mo.closed_at))}</div>
        <h2>1. Resultado del período</h2>
        <table><thead><tr><th>Nº</th><th>Cliente</th><th class="x">Viaje</th><th class="r">Vendido</th><th class="r">Costos</th><th class="r">Ganancia</th></tr></thead><tbody>
          ${c.trips.map(t => tr([esc(t.number), esc(t.name), "@" + esc(fmtDate(t.start)) + " al " + esc(fmtDate(t.end)), u(t.vendido), u(t.costo), u(t.ganancia)], 3)).join("") || `<tr><td colspan="6">Sin viajes terminados en el período.</td></tr>`}
          ${c.adjustments.map(x => tr([esc(x.number || ""), esc(x.name || "") + " · ajuste de un viaje ya liquidado", "@", u(x.v1 - x.v0), u(x.c1 - x.c0), u(x.delta)], 3)).join("")}
          ${Number(c.loose_total) ? tr(["", "Gastos de logística sin viaje asignado (" + c.loose.length + ")", "@", "", u(c.loose_total), u(-Number(c.loose_total))], 3) : ""}
          ${tr(["", "Ganancia del período", "@", "", "", u(c.ganancia)], 3, true)}</tbody></table>
        <h2>2. Distribución de la ganancia</h2>
        <table><tbody>${tr([esc(names[0]), nf(c.p1) + "%", u(c.share1)], 2)}${tr([esc(names[1]), nf(c.p2) + "%", u(c.share2)], 2)}${tr(["Empresa (cuenta común)", nf(p3) + "%", u(c.company)], 2)}${tr(["Total", "100%", u(c.ganancia)], 2, true)}</tbody></table>
        <h2>3. Cuenta de cada socio al ${dl(end)}</h2>
        <table><thead><tr><th>Concepto</th><th class="r">${esc(P[0].name)}</th><th class="r">${esc(P[1].name)}</th></tr></thead><tbody>
          ${tr(["Saldo anterior", u(P[0].prevBal), u(P[1].prevBal)], 2)}${tr(["Participación del período", u(P[0].share), u(P[1].share)], 2)}
          ${P[0].apo || P[1].apo ? tr(["Aportes", u(P[0].apo), u(P[1].apo)], 2) : ""}${tr(["Retiros", u(-P[0].ret), u(-P[1].ret)], 2)}${tr(["Saldo a favor", u(P[0].bal), u(P[1].bal)], 2, true)}</tbody></table>
        <h2>4. Cuenta común de la empresa al ${dl(end)}</h2>
        <table><tbody>${tr(["Saldo anterior", u(coPrev)], 1)}${tr(["Participación del período", u(c.company)], 1)}${tr(["Gastos generales", u(-coGas)], 1)}${coAj ? tr(["Saldos iniciales y ajustes", u(coAj)], 1) : ""}${tr(["Saldo", u(coBal)], 1, true)}</tbody></table>
        <p class="pr-note">No incluye diferencias por cotización de las cuentas en otras monedas, que se calculan al día.</p>
        ${wd.length ? `<h2>5. Retiros y aportes del período</h2><table><thead><tr><th>Fecha</th><th>Socio</th><th class="x">Cuenta</th><th class="x">Registró</th><th class="r">Importe</th></tr></thead><tbody>
          ${wd.map(m => tr([dl(m.day), esc(names[m.partner - 1]) + " · " + (m.kind === "retiro" ? "retiro" : "aporte"), "@" + esc((finAcc(m.account_id) || {}).name || ""), "@" + esc(whoName(m.created_by)), u(m.usd * m.dir)], 1)).join("")}</tbody></table>` : ""}
        ${gl.length ? `<h2>${wd.length ? 6 : 5}. Gastos generales del período</h2><table><thead><tr><th>Fecha</th><th>Concepto</th><th class="x">Cuenta</th><th class="x">Registró</th><th class="r">Importe</th></tr></thead><tbody>
          ${gl.map(m => tr([dl(m.day), esc(m.category || "") + (m.note ? " · " + esc(m.note) : ""), "@" + esc((finAcc(m.account_id) || {}).name || ""), "@" + esc(whoName(m.created_by)), u(m.usd)], 1)).join("")}</tbody></table>` : ""}
        <div class="pr-sign"><div>${esc(names[0])}</div><div>${esc(names[1])}</div></div>
        <div class="pr-foot">Emitido el ${esc(fmtDateLong(new Date().toISOString()))} por ${esc(state.me.display_name)} desde el sistema interno de Jeito Miami. Documento de uso interno entre socios; no reemplaza la contabilidad ni tiene validez fiscal.</div>
      </div>`;
    document.body.appendChild(el); document.body.classList.add("printing");
    const close = () => { el.remove(); document.body.classList.remove("printing"); };
    $("#prClose").addEventListener("click", close);
    $("#prGo").addEventListener("click", () => window.print());
  }

  /* ---------- Movimientos ---------- */
  function finMovsHTML(D) {
    const F = state.fin, S = D.S, ed = S.can_edit, g = F.movG || "", ym = F.month;
    const chip = (v, l) => `<span class="chip ${g === v ? "on" : ""}" data-act="filter" data-k="movG" data-v="${v}">${l}</span>`;
    let list = F.moves.filter(m => F.movAll === "1" || String(m.day).slice(0, 7) === ym);
    if (g === "void") list = list.filter(m => m.voided); else if (g) list = list.filter(m => FIN_GROUPS[g].includes(m.kind));
    if (F.movAcc) list = list.filter(m => m.account_id === F.movAcc);
    list = list.slice().sort((a, b) => String(b.day).localeCompare(String(a.day)) || b.seq - a.seq);
    F.movList = list;
    const exp = (S.exp_paid || []).filter(x => (F.movAll === "1" || String(x.day).slice(0, 7) === ym) && (!F.movAcc || x.account_id === F.movAcc) && (!g || g === "gas"));
    return `<div class="pv-head lg-head"><div><h3>Movimientos</h3><small>${F.movAll === "1" ? "Todos los meses" : cap1(periodLabel(ym))} · todos los ingresos y egresos, con quién los registró. Nada se borra: se anula con el motivo.</small></div>
        <div class="lg-tools fn-tools">${ed ? `<button class="btn" data-act="pase">Transferencia entre cuentas</button><button class="btn" data-act="ajuste">Saldo inicial / ajuste</button><button class="btn" data-act="cuentas">Cuentas</button>` : ""}<button class="btn" data-act="csv">Exportar a Excel</button></div></div>
      <div class="fn-filters"><div class="chips">${chip("", "Todos")}${chip("cob", "Cobros")}${chip("pag", "Pagos")}${chip("gas", "Gastos")}${chip("soc", "Socios")}${chip("pas", "Transferencias y ajustes")}${chip("void", "Anulados")}</div>
        <select id="fnMovAcc" class="s"><option value="">Todas las cuentas</option>${D.acc.map(a => `<option value="${a.id}" ${F.movAcc === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>
        <span class="chip ${F.movAll === "1" ? "on" : ""}" data-act="filter" data-k="movAll" data-v="${F.movAll === "1" ? "" : "1"}">Todos los meses</span></div>
      <div class="card fn-card">${list.map(m => finMoveHTML(m)).join("") || `<div class="empty">No hay movimientos ${g || F.movAcc ? "con este filtro " : ""}en ${F.movAll === "1" ? "ningún mes" : esc(periodLabel(ym))}.</div>`}
        ${exp.length ? `<div class="fn-sep">Gastos de logística pagados por Jeito (se cargan en Logística)</div>${exp.map(x => `<div class="fn-li"><div class="ic out">－</div><div class="tx"><b>${esc(dShort(x.day))} · ${esc((EXP_CAT[x.category] || x.category).replace(/^\S+\s/, ""))}</b><small>${esc((finAcc(x.account_id) || {}).name || "")}${x.description ? " · " + esc(x.description) : ""}</small></div><div class="am">− ${fUsd(x.amount)}</div><div class="bt"></div></div>`).join("")}` : ""}</div>`;
  }
  function finExport() {
    const F = state.fin, rows = (F.movList || F.moves).slice().reverse();
    const lines = [["Fecha", "Tipo", "Detalle", "Cuenta", "Moneda", "Entra/Sale", "Monto", "Cotización", "US$", "Nota", "Registró", "Anulado", "Motivo"]].concat(rows.map(m => {
      const ac = finAcc(m.account_id) || {};
      return [m.day, FIN_KIND[m.kind], finMoveText(m), ac.name || "", ac.currency || "", m.dir > 0 ? "entra" : "sale", Number(m.amount), Number(m.fx), m.kind === "pase" ? "" : Number(m.usd) * m.dir, m.note || "", whoName(m.created_by), m.voided ? "sí" : "", m.void_reason || ""];
    }));
    const csv = "﻿" + lines.map(r => r.map(x => `"${String(x == null ? "" : x).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "movimientos-" + (F.movAll === "1" ? "todos" : F.month) + ".csv"; a.click();
  }

  /* ---------- formularios ---------- */
  function finMoveModal(kind, pre) {
    pre = pre || {};
    const F = state.fin, D = F.D, S = D.S, today = miamiToday(), accs = D.acc.filter(a => a.active), isIn = kind === "cobro" || kind === "aporte";
    if (!accs.length) return toast("Primero creá una cuenta (Movimientos → Cuentas).", "bad");
    const T = { cobro: ["Registrar cobro", "Lo que pagó el cliente, en la moneda en que lo pagó."], devolucion: ["Devolución a cliente", "Sale de una cuenta y reduce lo cobrado a ese cliente."], pago_proveedor: ["Pago a proveedor", "Reduce lo que se le debe a ese proveedor. Se puede indicar qué reservas se pagan."], pago_chofer: ["Pago a chofer", "Reduce lo que se le debe a ese chofer."], pago_comision: ["Pago de comisión", "Reduce lo que se le debe a ese vendedor por sus ventas cobradas."],
      gasto_general: ["Gasto general", "Se paga con la cuenta común de la empresa (su parte del reparto)."], retiro: ["Retiro de socio", "Reduce el saldo a favor de ese socio."], aporte: ["Aporte de socio", "Dinero que aporta un socio: aumenta su saldo a favor."], ajuste: ["Saldo inicial / ajuste", "Para registrar el saldo que ya había en una cuenta al empezar, o corregir una diferencia. Se imputa a la cuenta común de la empresa."] }[kind];
    let who = "";
    if (kind === "cobro" || kind === "devolucion") {
      const withTrip = D.trips.slice().sort((a, b) => (b.falta > 0.005) - (a.falta > 0.005) || b.number - a.number), ids = new Set(withTrip.map(t => t.client_id));
      const others = state.clients.filter(c => !c.deleted_at && !ids.has(String(c.id))).sort((a, b) => b.number - a.number);
      who = `<div class="field"><label>Cliente</label><select name="client_id" required><option value="">Elegí…</option><optgroup label="Con itinerario cerrado o seña">${withTrip.map(t => `<option value="${esc(t.client_id)}" ${pre.client_id === t.client_id ? "selected" : ""}>Nº ${esc(t.number)} · ${esc(t.name)}${t.falta > 0.005 ? " — falta " + fUsd(t.falta) : ""}</option>`).join("")}</optgroup><optgroup label="Otros clientes (seña)">${others.map(c => `<option value="${esc(c.id)}">Nº ${esc(c.number)} · ${esc(fullName(c))}</option>`).join("")}</optgroup></select></div>`;
    } else if (kind === "pago_proveedor") {
      const list = ((state.cat || {}).providers || []).filter(p => p.active || p.id === pre.provider_id);
      who = `<div class="field"><label>Proveedor</label><select name="provider_id" required><option value="">Elegí…</option>${list.map(p => { const x = D.provs.find(y => y.id === p.id); return `<option value="${p.id}" ${pre.provider_id === p.id ? "selected" : ""}>${esc(p.name)}${x && x.falta > 0.005 ? " — por pagar " + fUsd(x.falta) : ""}</option>`; }).join("")}</select></div><div id="fmItems"></div>`;
    } else if (kind === "pago_chofer") {
      const list = ((state.fleet || {}).drivers || []).filter(d => d.active || d.id === pre.driver_id);
      who = `<div class="field"><label>Chofer</label><select name="driver_id" required><option value="">Elegí…</option>${list.map(d => { const x = D.drvs.find(y => y.id === d.id); return `<option value="${d.id}" ${pre.driver_id === d.id ? "selected" : ""}>${esc(d.name)}${x && x.falta > 0.005 ? " — por pagar " + fUsd(x.falta) : ""}</option>`; }).join("")}</select></div>`;
    } else if (kind === "pago_comision") {
      const ids = new Set(D.coms.map(c => c.id).concat(pre.user_id ? [pre.user_id] : []));
      const list = state.users.filter(u => ids.has(u.id) || (u.active && u.role === "ventas"));
      who = `<div class="field"><label>Vendedor</label><select name="user_id" required><option value="">Elegí…</option>${list.map(u => { const x = D.coms.find(c => c.id === u.id); return `<option value="${u.id}" ${pre.user_id === u.id ? "selected" : ""}>${esc(u.display_name)}${x && x.falta > 0.005 ? " — por pagar " + fUsd(x.falta) : ""}</option>`; }).join("")}</select></div>`;
    } else if (kind === "retiro" || kind === "aporte") {
      who = `<div class="field"><label>Socio</label><select name="partner">${D.partners.map(p => `<option value="${p.k}" ${String(pre.partner) === String(p.k) ? "selected" : ""}>${esc(p.name)} — saldo a favor ${fUsd(p.balance)}</option>`).join("")}</select></div>`;
    } else if (kind === "gasto_general") {
      who = `<div class="field"><label>Tipo de gasto</label><select name="category">${FIN_CATS.map(x => `<option>${esc(x)}</option>`).join("")}</select></div>`;
    } else if (kind === "ajuste") {
      who = `<div class="field"><label>¿Ingresa o sale dinero de la cuenta?</label><select name="dir"><option value="1">Ingresa (saldo inicial, diferencia a favor)</option><option value="-1">Sale (diferencia en contra)</option></select></div>`;
    }
    openModal(`<h3>${T[0]}</h3><p>${T[1]}</p><form id="fmForm">${who}
      <div class="grid2"><div class="field"><label>${isIn || kind === "ajuste" ? "¿En qué cuenta?" : "¿De qué cuenta salió?"}</label><select name="account_id">${accs.map(a => `<option value="${a.id}">${esc(a.name)} (${esc(FIN_CUR[a.currency])})</option>`).join("")}</select></div>
        <div class="field"><label>Fecha</label><input type="date" name="day" value="${today}" max="${addDays(today, 1)}" required></div></div>
      <div class="grid2"><div class="field"><label id="fmAmtL">Monto</label><input name="amount" inputmode="decimal" required placeholder="0" autocomplete="off"></div>
        <div class="field" id="fmFxBox"><label id="fmFxL">Cotización del día</label><input name="fx" inputmode="decimal" autocomplete="off"></div></div>
      <div class="fn-eq hidden" id="fmEq"></div>
      <div class="field"><label>${kind === "ajuste" ? "Motivo (obligatorio)" : "Nota (opcional)"}</label><input name="note" maxlength="300" ${kind === "ajuste" ? "required" : ""} placeholder="${kind === "ajuste" ? "Ej.: saldo inicial al empezar a usar el sistema" : kind === "gasto_general" ? "Ej.: Instagram, dominio, contador…" : ""}"></div>
      ${photoBoxHTML(null, true).replace("Foto para el cliente", "Comprobante (opcional)").replace("La ve al lado del servicio en su itinerario. JPG o PNG; la achicamos sola.", "Foto o captura. Solo la ve Dirección.")}
      <div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button><button class="btn primary" type="submit">Guardar</button></div></form>`);
    const f = $("#fmForm"), photo = wirePhotoBox(f); let fxTouched = false, amtTouched = false, lastCur = null, lastProv = null;
    const picked = () => $$("input[name=it]:checked", f), pickedSum = () => picked().reduce((s, x) => s + Number(x.dataset.usd), 0);
    const upd = () => {
      const ac = accs.find(a => a.id === f.account_id.value) || accs[0], cur = ac.currency, eq = $("#fmEq");
      $("#fmAmtL").textContent = "Monto en " + FIN_CUR_NAME[cur] + " (" + FIN_CUR[cur] + ")";
      $("#fmFxBox").classList.toggle("hidden", cur === "USD");
      $("#fmFxL").textContent = "Cotización del día (1 US$ = … " + FIN_CUR[cur] + ")";
      if (cur !== lastCur) { lastCur = cur; if (cur !== "USD" && (!fxTouched || !f.fx.value)) { f.fx.value = D.rate(cur) ? String(D.rate(cur)).replace(".", ",") : ""; fxTouched = false; } }
      const fx = cur === "USD" ? 1 : numMoney(f.fx.value);
      if (kind === "pago_proveedor") {
        if (f.provider_id.value !== lastProv) {
          lastProv = f.provider_id.value;
          const its = D.items.filter(i => i.provider_id === lastProv && i.left > 0.005);
          $("#fmItems").innerHTML = its.length ? `<div class="field"><label>¿Qué reservas se pagan? (opcional)</label><div class="fn-checks">${its.map(i => `<label><input type="checkbox" name="it" value="${esc(i.client_id + "|" + i.key)}" data-usd="${i.left}"><span><b>${esc(dShort(i.day))} · ${esc(i.name || "")}</b><small>Nº ${esc(i.number)} · ${esc(i.client || "")}</small></span><em>${fUsd(i.left)}</em></label>`).join("")}</div>
            <span class="help">Al tildar se completa el monto. Si se paga de más, la diferencia queda a cuenta del proveedor.</span></div>` : "";
        }
        if (!amtTouched && picked().length && fx > 0) f.amount.value = String(r2(pickedSum() * fx)).replace(".", ",");
      }
      const amt = numMoney(f.amount.value), usd = amt > 0 && fx > 0 ? r2(amt / fx) : null;
      const parts = [];
      if (cur !== "USD" && usd != null) parts.push(fCur(amt, cur) + " a " + nf(fx) + " = <b>" + fUsd(usd) + "</b>"); else if (usd != null && amt >= 1000) parts.push("<b>" + fUsd(usd) + "</b>");
      if (kind === "cobro" && f.client_id.value) {
        const t = D.trips.find(x => x.client_id === f.client_id.value);
        if (t && t.vendido != null) {
          const left = r2(t.falta - (usd || 0));
          if (usd == null) parts.push(t.falta > 0.005 ? `Le falta pagar ${fUsd(t.falta)}. <button type="button" class="linkbtn" id="fmFill">Completar ese monto</button>` : "Ya tiene todo pagado.");
          else parts.push(left > 0.005 ? "le quedan debiendo " + fUsd(left) : left < -0.005 ? "queda con " + fUsd(-left) + " a favor" : "queda saldado ✓");
        } else if (!t || t.vendido == null) parts.push("Sin itinerario cerrado: queda como seña.");
      }
      if (kind === "retiro" && usd != null) { const p = D.partners.find(x => String(x.k) === f.partner.value); if (p && usd > p.balance + 0.005) parts.push(`<span class="bad">Retira más que su saldo a favor (${fUsd(p.balance)}): le va a quedar saldo en contra.</span>`); }
      if (kind === "pago_proveedor" && picked().length && usd != null) {
        const s = r2(pickedSum());
        parts.push(usd > s + 0.005 ? "cubre las reservas tildadas y " + fUsd(usd - s) + " quedan a cuenta" : usd < s - 0.005 ? "alcanza para " + fUsd(usd) + " de los " + fUsd(s) + " tildados: se imputa en orden" : "cubre " + (picked().length === 1 ? "la reserva tildada" : "las " + picked().length + " reservas tildadas") + " ✓");
      } else if ((kind === "pago_proveedor" || kind === "pago_chofer" || kind === "pago_comision") && usd == null) {
        const x = kind === "pago_proveedor" ? D.provs.find(y => y.id === f.provider_id.value) : kind === "pago_comision" ? D.coms.find(y => y.id === f.user_id.value) : D.drvs.find(y => y.id === f.driver_id.value);
        if (x && x.falta > 0.005) parts.push(`Se le debe ${fUsd(x.falta)}. <button type="button" class="linkbtn" id="fmFill" data-usd="${x.falta}">Completar ese monto</button>`);
      }
      eq.innerHTML = parts.join(" · "); eq.classList.toggle("hidden", !parts.length);
      const fill = $("#fmFill"); if (fill) fill.addEventListener("click", () => {
        const t = kind === "cobro" ? D.trips.find(x => x.client_id === f.client_id.value) : null, v = t ? t.falta : Number(fill.dataset.usd), k = cur === "USD" ? 1 : numMoney(f.fx.value);
        if (!(k > 0)) return toast("Primero poné la cotización.", "bad");
        f.amount.value = String(r2(v * k)).replace(".", ","); amtTouched = true; upd();
      });
    };
    f.addEventListener("input", e => { if (e.target.name === "fx") fxTouched = true; if (e.target.name === "amount") amtTouched = !!f.amount.value.trim(); if (e.target.name !== "it") upd(); });
    f.addEventListener("change", upd); upd();
    $("#mCancel").addEventListener("click", closeModal);
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const ac = accs.find(a => a.id === f.account_id.value), amt = numMoney(f.amount.value), fx = ac.currency === "USD" ? 1 : numMoney(f.fx.value);
      if (!(amt > 0)) return toast("El monto tiene que ser mayor a 0.", "bad");
      if (!(fx > 0)) return toast("Poné la cotización del día.", "bad");
      const btn = $("button[type=submit]", f); btn.disabled = true;
      try {
        await assertCanSave();
        const p = { kind, day: f.day.value, account_id: ac.id, amount: amt, fx, note: f.note.value.trim() || null };
        ["client_id", "provider_id", "driver_id", "user_id", "partner", "category", "dir"].forEach(k => { if (f.elements[k]) p[k] = f.elements[k].value; });
        if (kind === "pago_proveedor") p.items = picked().map(x => { const i = x.value.indexOf("|"); return { client_id: x.value.slice(0, i), key: x.value.slice(i + 1) }; });
        if (photo.mode === "new" && photo.blob) p.photo_path = await db.finUpload(photo.blob);
        await db.rpcOk("fin_add_move", { p });
        closeModal(); toast("Guardado: " + T[0].toLowerCase() + " de " + fUsd(amt / fx) + ".", "ok"); renderFin();
      } catch (err) { toast(explainError(err), "bad"); btn.disabled = false; }
    });
  }

  function finPaseModal() {
    const D = state.fin.D, today = miamiToday(), accs = D.acc.filter(a => a.active);
    if (accs.length < 2) return toast("Hacen falta al menos dos cuentas.", "bad");
    const opts = sel => accs.map((a, i) => `<option value="${a.id}" ${i === sel ? "selected" : ""}>${esc(a.name)} — tiene ${esc(fCur(a.balance, a.currency))}</option>`).join("");
    openModal(`<h3>Transferencia entre cuentas</h3><p>Por ejemplo, cambiar reales por USDT o depositar efectivo. No es ganancia ni gasto: el dinero solo cambia de cuenta.</p><form id="fpForm">
      <div class="grid2"><div class="field"><label>Sale de</label><select name="a">${opts(0)}</select></div><div class="field"><label>Entra en</label><select name="b">${opts(1)}</select></div></div>
      <div class="grid2"><div class="field"><label id="fpAL">Cuánto salió</label><input name="amount" inputmode="decimal" required autocomplete="off"></div><div class="field" id="fpBBox"><label id="fpBL">Cuánto llegó</label><input name="amount_to" inputmode="decimal" autocomplete="off"></div></div>
      <div class="fn-eq hidden" id="fpEq"></div>
      <div class="grid2"><div class="field"><label>Fecha</label><input type="date" name="day" value="${today}" max="${addDays(today, 1)}" required></div><div class="field"><label>Nota (opcional)</label><input name="note" maxlength="300"></div></div>
      <div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button><button class="btn primary" type="submit">Guardar transferencia</button></div></form>`);
    const f = $("#fpForm"), acc = id => accs.find(a => a.id === id);
    const upd = () => {
      const a = acc(f.a.value), b = acc(f.b.value), same = a.currency === b.currency, eq = $("#fpEq");
      $("#fpAL").textContent = "Cuánto salió (" + FIN_CUR[a.currency] + ")"; $("#fpBL").textContent = "Cuánto llegó (" + FIN_CUR[b.currency] + ")";
      $("#fpBBox").classList.toggle("hidden", same);
      const x = numMoney(f.amount.value), y = numMoney(f.amount_to.value);
      const txt = a.id === b.id ? `<span class="bad">Elegí dos cuentas distintas.</span>` : !same && x > 0 && y > 0 ? "Cambio: 1 " + FIN_CUR[x >= y ? b.currency : a.currency] + " = " + nf(x >= y ? x / y : y / x) + " " + FIN_CUR[x >= y ? a.currency : b.currency] : "";
      eq.innerHTML = txt; eq.classList.toggle("hidden", !txt);
    };
    f.addEventListener("input", upd); f.addEventListener("change", upd); upd();
    $("#mCancel").addEventListener("click", closeModal);
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const a = acc(f.a.value), b = acc(f.b.value), x = numMoney(f.amount.value), y = a.currency === b.currency ? x : numMoney(f.amount_to.value);
      if (a.id === b.id) return toast("Elegí dos cuentas distintas.", "bad");
      if (!(x > 0) || !(y > 0)) return toast("Poné cuánto salió y cuánto llegó.", "bad");
      const btn = $("button[type=submit]", f); btn.disabled = true;
      try { await db.rpcOk("fin_add_move", { p: { kind: "pase", day: f.day.value, account_id: a.id, account_to: b.id, amount: x, amount_to: y, note: f.note.value.trim() || null } }); closeModal(); toast("Transferencia guardada.", "ok"); renderFin(); }
      catch (err) { toast(explainError(err), "bad"); btn.disabled = false; }
    });
  }

  function finAccountsModal() {
    const D = state.fin.D;
    openModal(`<h3>Cuentas</h3><p>Dónde está el dinero: bancos, billeteras, efectivo. Las cuentas no se borran: se desactivan.</p>
      <div id="faList">${D.acc.map(a => `<div class="fn-li"><div class="ic">${esc(FIN_CUR[a.currency] === "USDT" ? "₮" : FIN_CUR[a.currency])}</div><div class="tx"><b>${esc(a.name)}</b><small>${esc(cap1(FIN_CUR_NAME[a.currency]))} · saldo ${esc(fCur(a.balance, a.currency))}${a.active ? "" : " · inactiva"}</small></div>
        <div class="bt"><button class="btn sm" data-a="ren" data-id="${a.id}">Renombrar</button><button class="btn sm ghost ${a.active ? "danger" : ""}" data-a="act" data-id="${a.id}">${a.active ? "Desactivar" : "Activar"}</button></div></div>`).join("") || `<div class="empty">Todavía no hay cuentas.</div>`}</div>
      <form id="faForm" style="margin-top:14px"><div class="grid2"><div class="field"><label>Cuenta nueva</label><input name="name" maxlength="60" required placeholder="Ej.: Wise, Mercado Pago…"></div>
        <div class="field"><label>Moneda</label><select name="currency">${Object.keys(FIN_CUR).map(k => `<option value="${k}">${esc(cap1(FIN_CUR_NAME[k]))} (${esc(FIN_CUR[k])})</option>`).join("")}</select></div></div>
        <div class="acts"><button type="button" class="btn" id="mCancel">Cerrar</button><button class="btn primary" type="submit">Agregar cuenta</button></div></form>`);
    const back = () => { if (state.view === "fin") finAccountsModal(); };
    const done = async (fn, msg) => { try { await fn(); toast(msg, "ok"); } catch (err) { toast(err.conflict ? "Otra persona cambió esa cuenta recién. Probá de nuevo." : explainError(err), "bad"); } await renderFin(); back(); };
    $("#mCancel").addEventListener("click", closeModal);
    $("#faList").addEventListener("click", async e => {
      const b = e.target.closest("button[data-a]"); if (!b) return; const a = D.S.accounts.find(x => x.id === b.dataset.id); if (!a) return;
      if (b.dataset.a === "ren") {
        const n = await askModal({ title: "Renombrar cuenta", input: "Nombre de la cuenta", value: a.name, ok: "Guardar" });
        if (!n || n === a.name) return back();
        return done(() => db.saveRow("fin_accounts", a, { name: n.slice(0, 60) }), "Cuenta renombrada.");
      }
      if (a.active && Math.abs(Number(a.balance)) > 0.005) {
        const ok = await askModal({ title: "Desactivar una cuenta con saldo", text: "“" + a.name + "” todavía tiene " + fCur(a.balance, a.currency) + ". Si se desactiva sigue figurando en el total hasta quedar en cero, pero no se le pueden registrar movimientos nuevos.", ok: "Desactivar", cancel: "Volver", danger: true });
        if (!ok) return back();
      }
      done(() => db.saveRow("fin_accounts", a, { active: !a.active }), a.active ? "Cuenta desactivada." : "Cuenta activada.");
    });
    $("#faForm").addEventListener("submit", e => {
      e.preventDefault(); const f = e.target, name = f.elements.name.value.trim(); if (!name) return;
      done(() => db.saveRow("fin_accounts", null, { name, currency: f.currency.value, sort: D.acc.reduce((m, a) => Math.max(m, a.sort || 0), 0) + 1 }), "Cuenta agregada.");
    });
  }

  function finRatesModal() {
    const D = state.fin.D, curs = ["BRL", "ARS", "USDT"];
    openModal(`<h3>Cotizaciones de hoy</h3><p>Se usan para mostrar en dólares los saldos que están en otra moneda. Cada vez que se registra un cobro o una transferencia, la cotización usada queda guardada acá automáticamente.</p><form id="frForm">
      ${curs.map(k => `<div class="field"><label>1 US$ = … ${esc(FIN_CUR_NAME[k])} (${esc(FIN_CUR[k])})</label><input name="${k}" inputmode="decimal" value="${D.rate(k) ? esc(String(D.rate(k)).replace(".", ",")) : ""}"></div>`).join("")}
      <div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button><button class="btn primary" type="submit">Guardar</button></div></form>`);
    $("#mCancel").addEventListener("click", closeModal);
    $("#frForm").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target, out = {};
      for (const k of curs) { const v = numMoney(f[k].value); if (!(v > 0)) return toast("Poné la cotización de " + FIN_CUR_NAME[k] + ".", "bad"); out[k] = v; }
      try { await db.setSetting("fin_rates", JSON.stringify(out)); closeModal(); toast("Cotizaciones guardadas.", "ok"); renderFin(); } catch (err) { toast(explainError(err), "bad"); }
    });
  }

  function finPartnersModal() {
    const D = state.fin.D, P = D.partners;
    openModal(`<h3>Socios y porcentajes</h3><p>Cómo se parte la ganancia de cada mes. Lo que no va a los socios queda en la cuenta común de la empresa. Un cambio de porcentajes vale para los meses que se cierren de ahora en adelante.</p><form id="fsForm">
      ${P.map((p, i) => `<div class="grid2"><div class="field"><label>Socio ${i + 1}</label><input name="n${i}" maxlength="40" required value="${esc(p.name)}"></div><div class="field"><label>Le toca (%)</label><input name="p${i}" inputmode="decimal" required value="${esc(String(p.pct).replace(".", ","))}"></div></div>`).join("")}
      <div class="fn-eq" id="fsEq"></div>
      <div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button><button class="btn primary" type="submit">Guardar</button></div></form>`);
    const f = $("#fsForm"), vals = () => [numOrNull(f.p0.value), numOrNull(f.p1.value)];
    const upd = () => { const [a, b] = vals(), ok = a >= 0 && b >= 0 && a + b <= 100; $("#fsEq").innerHTML = ok ? "Empresa (cuenta común): <b>" + nf(100 - a - b) + "%</b>" : `<span class="bad">Los dos porcentajes juntos no pueden pasar de 100.</span>`; return ok; };
    f.addEventListener("input", upd); upd();
    $("#mCancel").addEventListener("click", closeModal);
    f.addEventListener("submit", async e => {
      e.preventDefault(); if (!upd()) return; const [a, b] = vals();
      try {
        await db.setSetting("fin_partners", JSON.stringify([f.n0.value.trim(), f.n1.value.trim()]));
        await db.setSetting("fin_split", JSON.stringify([a, b]));
        closeModal(); toast("Socios guardados.", "ok"); renderFin();
      } catch (err) { toast(explainError(err), "bad"); }
    });
  }

  async function finTripModal(clientId) {
    const F = state.fin, D = F.D, t = D.trips.find(x => x.client_id === String(clientId)), ed = D.S.can_edit;
    openModal(`<div class="empty">Cargando el detalle…</div>`); $("#modal .box").classList.add("wide", "fn-trip");
    let d; try { d = await db.rpcRead("fin_trip_detail", { p_client: String(clientId) }); } catch (err) { closeModal(); return toast(explainError(err), "bad"); }
    if (!$("#modal")) return;
    const cob = F.moves.filter(m => (m.kind === "cobro" || m.kind === "devolucion") && m.client_id === String(clientId));
    const sum = (l, f) => l.reduce((s, x) => s + (Number(f(x)) || 0), 0);
    const items = d.items || [], jobs = d.jobs || [], exps = d.expenses || [], rents = d.rentals || [], com = d.commission, ad = d.ad, adj = Number(d.adjustment) || 0;
    const svcs = items.filter(x => x.kind !== "transfer");
    const cProv = sum(items, x => x.cost), cDrv = sum(jobs, x => x.pay), cRent = sum(rents, x => x.rent), cGas = sum(exps, x => x.amount), cFuel = sum(jobs.filter(j => !j.fuel_real), j => j.fuel_est), cToll = sum(jobs.filter(j => !j.toll_real), j => j.toll_est);
    const cCom = com ? Number(com.amount) || 0 : 0, cAd = ad ? Number(ad.amount) || 0 : 0;
    const vendido = r2(sum(items, x => x.public) + adj), costo = r2(cProv + cDrv + cRent + cGas + cFuel + cToll + cCom + cAd), gan = r2(vendido - costo);
    const pctOf = v => vendido > 0 ? Math.round(v / vendido * 100) : 0;
    const cobrado = sum(cob.filter(m => !m.voided), m => m.usd * m.dir);
    F.tripItems = items.filter(x => x.key).map(x => ({ client_id: String(clientId), number: finClientNum(clientId), client: finClientName(clientId), key: x.key, day: x.day, name: x.name, cost: x.cost == null ? null : Number(x.cost), cost_cat: x.cost_cat == null ? null : Number(x.cost_cat), note: x.note, paid: Number(x.paid) || 0 }));
    const uniq = l => Array.from(new Set(l.filter(Boolean)));
    const names = l => { const u = uniq(l); return u.length > 2 ? u.slice(0, 2).join(", ") + " y " + (u.length - 2) + " más" : u.join(", "); };
    const noCost = svcs.filter(x => x.cost == null).length, noPay = jobs.filter(j => j.pay == null).length;
    const gasTxt = Object.entries(exps.reduce((o, x) => { const k = (EXP_CAT[x.category] || x.category || "Otros").replace(/^\S+\s/, ""); o[k] = (o[k] || 0) + Number(x.amount); return o; }, {})).map(([k, v]) => k + " " + nf(v)).join(" · ");
    const showCom = com && (Number(com.amount) > 0 || !com.auto || (com.seller_id && (state.users.find(u => u.id === com.seller_id) || {}).role === "ventas"));
    const estTag = '<span class="tg-est">estimado</span>', rentEst = rents.filter(x => x.est);
    const grp = (ic, cls, title, sub, v, extra) => `<div class="tg"><div class="ic ${cls}">${fIcon(ic)}</div><div class="tx"><b>${title}</b><small>${sub}</small><div class="tg-bar"><i style="width:${Math.min(100, pctOf(v))}%"></i></div></div>
        <div class="am">${v ? fUsd(v) : `<span class="muted">US$ 0</span>`}<small>${pctOf(v)}%</small></div>${extra ? `<div class="bt">${extra}</div>` : ""}</div>`;
    const P = D.partners, cp = D.company.pct, endYm = t && t.end ? String(t.end).slice(0, 7) : null;
    const shares = P.map(p => ({ name: p.name, pct: p.pct, v: r2(gan * p.pct / 100) })).concat([{ name: "Empresa", pct: cp, v: r2(gan * cp / 100) }]);
    const svcLine = x => { const left = x.cost == null ? 0 : r2(Number(x.cost) - Number(x.paid));
      return `<div class="fn-li"><div class="ic">${fIcon(x.kind === "transfer" ? "traslado" : "servicio")}</div><div class="tx"><b>${esc(dShort(x.day))} · ${esc(x.name || "")}</b><small>${x.kind === "transfer" ? "traslado · el costo es el pago al chofer" : esc(x.provider || "sin proveedor") + " · " + (x.cost == null ? `<span class="warnc">sin costo cargado</span>` : "costo " + fUsd(x.cost) + (x.note ? " (catálogo " + (x.cost_cat == null ? "sin cargar" : fUsd(x.cost_cat)) + " · “" + esc(x.note) + "”)" : "") + " · " + (left <= 0.005 ? "pagado ✓" : Number(x.paid) > 0.005 ? "falta pagar " + fUsd(left) : "sin pagar"))}</small></div>
        <div class="am">${fUsd(x.public)}<small>vendido</small></div><div class="bt">${ed && x.key ? `<button class="btn sm" data-act="cost" data-client="${esc(String(clientId))}" data-key="${esc(x.key)}">Costo real</button>` : ""}</div></div>`; };
    $("#modal .box").innerHTML = `<div class="tg-head"><div><h3>${esc(finClientName(clientId))} · Nº ${esc(finClientNum(clientId))}</h3>
        <p>${t && t.start ? esc(dShort(t.start)) + " → " + esc(dShort(t.end)) + " · " : ""}${Number(d.pax) ? d.pax + " pasajero" + (d.pax === 1 ? "" : "s") : ""}</p></div><button type="button" class="x" id="mX" title="Cerrar">×</button></div>
      <div class="tg-hero"><div class="lbl">Ganancia del viaje</div><div class="big ${gan < 0 ? "neg" : ""}">${fUsd(gan)}</div><p>${vendido > 0 ? pctOf(gan) + "% de lo vendido" : ""}${noCost || noPay ? ` · <span class="tg-w">⚠ ${[noCost ? noCost + " servicio" + (noCost > 1 ? "s" : "") + " sin costo" : "", noPay ? noPay + " sin pago al chofer" : ""].filter(Boolean).join(" y ")}: la ganancia todavía no es la final</span>` : ""}</p>
        <div class="tg-kp"><div><small>Vendido</small><b>${fUsd(vendido)}</b></div><div><small>Costos</small><b>${fUsd(costo)}</b></div><div class="g"><small>Ganancia</small><b>${fUsd(gan)}</b></div></div></div>
      <div class="tg-card"><div class="tg-h"><b>Costos del viaje</b><span>% sobre lo vendido</span></div>
        ${grp("servicio", "c1", "Excursiones · valor agencia", svcs.length ? esc(names(svcs.map(x => x.name))) + (noCost ? ` · <span class="warnc">${noCost} sin costo</span>` : "") : "sin excursiones", cProv)}
        ${grp("traslado", "c2", "Chofer", jobs.length ? jobs.length + " servicio" + (jobs.length > 1 ? "s" : "") + (uniq(jobs.map(j => j.driver)).length ? " · " + esc(names(jobs.map(j => j.driver))) : "") + (noPay ? ` · <span class="warnc">${noPay} sin pago</span>` : "") : "sin traslados", cDrv)}
        ${grp("llave", "c3", "Alquiler del auto" + (rentEst.length ? estTag : ""), rents.length ? esc(names(rents.filter(x => !x.est).map(x => (x.vehicle || "vehículo") + " · " + (x.provider || "rentadora")))) + (rentEst.length ? (rents.some(x => !x.est) ? " · " : "") + rentEst.length + " estimado" + (rentEst.length > 1 ? "s" : "") + " hasta asignar el vehículo" : "") : "sin vehículos alquilados", cRent)}
        ${grp("nafta", "c4", "Combustible, peajes y gastos" + (cFuel > 0 || cToll > 0 ? estTag : ""), [exps.length ? esc(gasTxt) : "", cFuel > 0 ? "combustible estimado " + nf(cFuel) : "", cToll > 0 ? "peajes estimados " + nf(cToll) : ""].filter(Boolean).join(" · ") + (cFuel > 0 || cToll > 0 ? " (hasta que se cargue el real)" : "") || "sin gastos cargados", cGas + cFuel + cToll)}
        ${grp("pct", "c5", "Costo de venta", com && com.seller_id ? esc(userName(com.seller_id)) + (com.n_exp != null && com.unit != null ? " · " + com.n_exp + " experiencia" + (com.n_exp === 1 ? "" : "s") + " × " + fUsd(com.unit) : "") + (com.auto ? "" : " · corregida: “" + esc(com.note || "") + "”") : "sin vendedor", cCom, ed && com ? `<button class="btn sm ghost" data-act="comfix" data-client="${esc(String(clientId))}" data-amount="${cCom}">Corregir</button>` : "")}
        ${grp("mega", "c6", "Publicidad", ad ? "fija por venta" : "sin publicidad cargada", cAd)}
        <div class="tg-sum"><span>Total costos</span><span>${fUsd(costo)}</span></div></div>
      <div class="tg-rep"><div class="lbl">${t && t.dist ? "Así se repartió esta ganancia" : "Así se reparte esta ganancia"}</div>
        <div class="tg-rbar">${shares.map((x, k) => `<i class="r${k}" style="width:${Math.max(0, x.pct)}%"></i>`).join("")}</div>
        <div class="tg-split">${shares.map((x, k) => `<div><small><i class="r${k}"></i>${esc(x.name)} · ${nf(x.pct)}%</small><b>${fUsd(x.v)}</b></div>`).join("")}</div>
        <p>${gan < 0 ? "Este viaje da pérdida: resta de la ganancia del mes. " : ""}${t && t.dist ? "Ya entró en un cierre de mes (Finanzas → Reparto)." : "Se reparte cuando se cierra " + (endYm ? "el mes de " + esc(periodLabel(endYm)) : "el mes del viaje") + ", junto con los demás viajes de ese mes."}</p></div>
      <details class="tg-det"><summary>Ver cada costo en detalle</summary>
        <div class="fn-sec">Vendido al cliente <b>${fUsd(vendido)}</b></div>
        ${items.map(svcLine).join("") || `<div class="empty" style="padding:12px">Sin servicios.</div>`}
        ${adj ? `<div class="fn-li"><div class="ic">±</div><div class="tx"><b>Ajuste del itinerario</b></div><div class="am">${fUsd(adj)}</div></div>` : ""}
        ${jobs.length ? `<div class="fn-sec">Chofer <b>${fUsd(cDrv)}</b></div>` + jobs.map(j => `<div class="fn-li"><div class="ic">${fIcon("traslado")}</div><div class="tx"><b>${esc(dShort(j.day))} ${esc(j.time || "")} · ${esc(j.name || "")}</b><small>${esc(j.driver || "sin chofer")} · ${esc(JOB_ST[j.status] || j.status)}${Number(j.fuel_est) > 0 ? " · combustible " + (j.fuel_real ? "real (ver gastos)" : "estimado " + fUsd(j.fuel_est)) : ""}${Number(j.toll_est) > 0 ? " · peajes " + (j.toll_real ? "reales (ver gastos)" : "estimados " + fUsd(j.toll_est)) : ""}</small></div><div class="am">${j.pay == null ? `<span class="warnc">sin pago</span>` : fUsd(j.pay)}</div></div>`).join("") : ""}
        ${rents.length ? `<div class="fn-sec">Alquiler del auto <b>${fUsd(cRent)}</b></div>` + rents.map(x => `<div class="fn-li"><div class="ic">${fIcon("llave")}</div><div class="tx"><b>${esc(dShort(x.day))} ${esc(x.time || "")} · ${esc(x.name || "")}</b><small>${x.est ? "estimado: todavía no tiene vehículo asignado" : esc(x.vehicle || "vehículo alquilado") + " · " + esc(x.provider || "rentadora")}</small></div><div class="am">${fUsd(x.rent)}</div></div>`).join("") : ""}
        ${exps.length ? `<div class="fn-sec">Combustible, peajes y gastos reales <b>${fUsd(cGas)}</b></div>` + exps.map(x => `<div class="fn-li"><div class="ic">${fIcon("nafta")}</div><div class="tx"><b>${esc(dShort(x.day))} · ${esc((EXP_CAT[x.category] || x.category).replace(/^\S+\s/, ""))}</b><small>pagó ${x.paid_by === "jeito" ? "Jeito" : "el chofer"}${x.description ? " · " + esc(x.description) : ""}</small></div><div class="am">${fUsd(x.amount)}</div></div>`).join("") : ""}
      </details>
      <details class="tg-det"><summary>Cobrado al cliente: ${fUsd(cobrado)} ${cobrado >= vendido - 0.005 ? "✓" : `· falta ${fUsd(vendido - cobrado)}`}</summary>
        ${cob.map(m => finMoveHTML(m, { short: true, noVoid: true })).join("") || `<div class="empty" style="padding:12px">Todavía no pagó nada.</div>`}
      </details>
      <div class="acts">${ed && cobrado < vendido - 0.005 ? `<button type="button" class="btn" data-act="cobro2" data-id="${esc(String(clientId))}">Registrar cobro</button>` : ""}<button type="button" class="btn primary" id="mCancel">Cerrar</button></div>`;
    $("#mCancel").addEventListener("click", closeModal); $("#mX").addEventListener("click", closeModal);
    $("#modal .box").addEventListener("click", async e => {
      const b = e.target.closest("[data-act]"); if (!b) return;
      if (b.dataset.act === "cost") return finCostModal(b.dataset.client, b.dataset.key);
      if (b.dataset.act === "comfix") return finComFix(b.dataset.client, Number(b.dataset.amount));
      if (b.dataset.act === "cobro2") { closeModal(); return finMoveModal("cobro", { client_id: b.dataset.id }); }
      if (b.dataset.act === "photo") { try { window.open(await db.finPhotoUrl(b.dataset.path), "_blank", "noopener"); } catch (err) { toast(explainError(err), "bad"); } }
    });
  }
  // corregir la comisión de una venta (queda el motivo)
  function finComFix(clientId, cur) {
    openModal(`<h3>Corregir la comisión</h3><p>Venta de ${esc(finClientName(clientId))} (Nº ${esc(finClientNum(clientId))}). Queda en el historial con el motivo y tu nombre.</p>
      <form id="fxForm"><div class="grid2"><div class="field"><label>Comisión (US$)</label><input name="amount" inputmode="decimal" required autocomplete="off" value="${esc(String(cur).replace(".", ","))}"></div>
        <div class="field"><label>Motivo</label><input name="note" maxlength="300" required placeholder="Ej.: venta compartida con otro vendedor"></div></div>
      <div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button><button class="btn primary" type="submit">Guardar</button></div></form>`);
    $("#mCancel").addEventListener("click", closeModal);
    $("#fxForm").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target, v = numMoney(f.amount.value);
      if (!(v >= 0)) return toast("Poné la comisión (0 o más).", "bad");
      try { await db.rpcOk("fin_set_commission", { p_client: String(clientId), p_amount: v, p_note: f.note.value.trim() }); closeModal(); toast("Comisión corregida: " + fUsd(v) + ".", "ok"); renderFin(); } catch (err) { toast(explainError(err), "bad"); }
    });
  }
  // costo real de un servicio, cuando el proveedor cobra distinto al catálogo
  function finCostModal(clientId, key) {
    const F = state.fin, i = F.D.items.find(x => x.client_id === String(clientId) && x.key === key) || (F.tripItems || []).find(x => x.client_id === String(clientId) && x.key === key); if (!i) return;
    openModal(`<h3>Costo real del servicio</h3><p>${esc(dShort(i.day))} · ${esc(i.name || "")} · Nº ${esc(i.number)} ${esc(i.client || "")}. Para cuando el proveedor cobra distinto al catálogo. Queda en el historial con el motivo.</p>
      <form id="fcForm">${finLine("Costo según el catálogo", i.cost_cat == null ? "sin cargar" : fUsd(i.cost_cat))}${i.paid > 0.005 ? finLine("Ya pagado", fUsd(i.paid)) : ""}<div style="height:12px"></div>
      <div class="grid2"><div class="field"><label>Costo real (US$)</label><input name="cost" inputmode="decimal" required autocomplete="off" value="${i.cost == null ? "" : esc(String(i.cost).replace(".", ","))}"></div>
        <div class="field"><label>Motivo</label><input name="note" maxlength="300" required placeholder="Ej.: descuento, cambio de tarifa" value="${esc(i.note || "")}"></div></div>
      <div class="acts">${i.note ? `<button type="button" class="btn ghost danger" id="fcBack">Volver al costo del catálogo</button>` : ""}<button type="button" class="btn" id="mCancel">Cancelar</button><button class="btn primary" type="submit">Guardar</button></div></form>`);
    const f = $("#fcForm"), send = async (cost, note, msg) => { try { await db.rpcOk("fin_set_cost", { p_client: String(clientId), p_key: key, p_cost: cost, p_note: note }); closeModal(); toast(msg, "ok"); renderFin(); } catch (err) { toast(explainError(err), "bad"); } };
    $("#mCancel").addEventListener("click", closeModal);
    if ($("#fcBack")) $("#fcBack").addEventListener("click", () => send(null, null, "Volvió al costo del catálogo."));
    f.addEventListener("submit", e => { e.preventDefault(); const v = numMoney(f.cost.value); if (!(v >= 0)) return toast("Poné el costo real.", "bad"); send(v, f.note.value.trim(), "Costo real guardado: " + fUsd(v) + "."); });
  }

  /* ==========================================================================
     6a8. ESTADÍSTICAS (1.10) — solo Dirección. Los números los calcula la base
     (stats_data); acá solo se muestran.
     ========================================================================== */
  const ST_TABS = [["ven", "Ventas"], ["com", "Comercial"], ["ori", "Origen"], ["svc", "Servicios"]];
  function stN(x) { return Number(x) || 0; }
  function stUsd(n) { const r = Math.round(stN(n)); return (r < 0 ? "− " : "") + "US$ " + Math.abs(r).toLocaleString("es-AR"); }
  function stInt(n) { return Math.round(stN(n)).toLocaleString("es-AR"); }
  function stCompact(n) {
    const v = stN(n), a = Math.abs(v), s = v < 0 ? "− " : "";
    if (a >= 1e6) return s + (Math.round(a / 1e5) / 10).toLocaleString("es-AR") + " M";
    if (a >= 1000) return s + (Math.round(a / 100) / 10).toLocaleString("es-AR") + " mil";
    return s + Math.round(a).toLocaleString("es-AR");
  }
  function stPct(a, b) { return stN(b) ? Math.round(stN(a) / stN(b) * 100) : 0; }
  function stNice(v) {                       // tope "redondo" para el eje
    if (!(v > 0)) return 1000;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const k of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (k * p >= v) return k * p;
    return 10 * p;
  }
  // comparación con el año anterior (o con el mismo período, si es el año en curso)
  function stDelta(cur, prev, base, pts, same) {
    const y = state.stats.d.year - 1;
    if (!stN(base)) return `<em class="st-d none">Sin datos de ${y} para comparar</em>`;
    const lbl = "vs. " + y + (same ? "*" : "");
    const d = pts ? Math.round(stN(cur) - stN(prev)) : Math.round((stN(cur) - stN(prev)) / Math.abs(stN(prev) || 1) * 100);
    if (!d) return `<em class="st-d eq">= igual ${lbl}</em>`;
    return `<em class="st-d ${d > 0 ? "up" : "dn"}">${d > 0 ? "▲" : "▼"} ${Math.abs(d)}${pts ? (Math.abs(d) === 1 ? " punto" : " puntos") : "%"} <span>${lbl}</span></em>`;
  }
  function stSameNote(same, base) {
    if (!same || !stN(base)) return "";
    const t = miamiToday(), y = state.stats.d.year - 1;
    return `<p class="st-note st-cmp">* Comparado con el mismo período de ${y}: del 1 de enero al ${+t.slice(8, 10)} de ${MESES[+t.slice(5, 7) - 1]}.</p>`;
  }
  function stKpi(label, value, delta, sub) { return `<div class="st-kpi"><small>${label}</small><b>${value}</b>${delta || ""}${sub ? `<span class="st-sub">${sub}</span>` : ""}</div>`; }
  function stCard(title, aside, body, cls) { return `<section class="st-card ${cls || ""}"><header><h3>${title}</h3>${aside ? `<span>${aside}</span>` : ""}</header>${body}</section>`; }
  function stBars(rows, opt) {               // barras horizontales: una sola serie, valor en la punta
    opt = opt || {};
    if (!rows.length) return `<div class="st-empty">${opt.empty || "Sin datos en este período."}</div>`;
    const mx = Math.max(...rows.map(r => stN(r.v)), 0) || 1;
    return `<div class="st-hbs">${rows.map(r => `<div class="st-hb" title="${esc(r.title || (r.name + ": " + r.label))}"><div class="nm"><b>${esc(r.name)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</div>
      <div class="tr"><i style="width:${Math.max(1.5, stN(r.v) / mx * 100)}%"></i></div><div class="v">${esc(r.label != null ? r.label : stInt(r.v))}</div></div>`).join("")}</div>`;
  }
  function stInsight(t) { return t ? `<p class="st-insight"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/></svg><span>${t}</span></p>` : ""; }

  async function renderStats() {
    const c = $("#content"), S = state.stats;
    if (!can("verEstadisticas")) { c.innerHTML = `<div class="placeholder"><b>Sin acceso</b>Estadísticas es solo para Dirección.</div>`; return; }
    if (!S.year) S.year = +miamiToday().slice(0, 4);
    if (!S.d) c.innerHTML = `<div class="empty">Cargando estadísticas…</div>`;
    else { const r = $("#stRoot"); if (r) r.classList.add("st-busy"); }
    try {
      const d = await db.rpcRead("stats_data", { p_year: S.year, p_basis: S.basis });
      if (!d || !d.months) throw new Error("La base no devolvió los datos.");
      S.d = d;
    } catch (err) {
      S.d = null;
      c.innerHTML = `<div class="placeholder"><b>No se pudieron cargar las estadísticas</b>${esc(explainError(err))}<br><br>¿Ya se corrió el SQL de la entrega 1.10 en Supabase?</div>`; return;
    }
    if (state.view !== "stats") return;
    drawStats();
  }

  function drawStats() {
    const c = $("#content"), S = state.stats, d = S.d;
    const years = (d.years || []).includes(S.year) ? d.years : [S.year].concat(d.years || []);
    const body = S.tab === "com" ? stComHTML(d) : S.tab === "ori" ? stOriHTML(d) : S.tab === "svc" ? stSvcHTML(d) : stVenHTML(d);
    const basisOn = S.tab === "ven" || S.tab === "svc";
    c.innerHTML = `<div id="stRoot" class="stx"><div class="st-top">
        <div class="subtabs st-tabs" role="tablist">${ST_TABS.map(([k, l]) => `<button role="tab" aria-selected="${S.tab === k}" data-t="${k}" class="${S.tab === k ? "on" : ""}">${l}</button>`).join("")}</div>
        <div class="st-filters"><select id="stYear" aria-label="Año">${years.map(y => `<option value="${y}" ${y === S.year ? "selected" : ""}>Año ${y}</option>`).join("")}</select>
          ${basisOn ? `<select id="stBasis" aria-label="Cómo se cuentan las ventas"><option value="venta" ${S.basis === "venta" ? "selected" : ""}>Por fecha de venta</option><option value="viaje" ${S.basis === "viaje" ? "selected" : ""}>Por fecha del viaje</option></select>` : ""}
          <button class="btn" id="stCsv">Exportar a Excel</button></div></div>
      ${body}</div>`;
    const root = $("#stRoot");
    root.addEventListener("click", stClick);
    $("#stYear").addEventListener("change", e => { S.year = +e.target.value; renderStats(); });
    if ($("#stBasis")) $("#stBasis").addEventListener("change", e => { S.basis = e.target.value; renderStats(); });
    $("#stCsv").addEventListener("click", stExport);
    stWireChart();
  }
  function stClick(e) {
    const S = state.stats, t = e.target.closest("[data-t]");
    if (t && t.closest(".st-tabs")) { S.tab = t.dataset.t; return drawStats(); }
    if (e.target.closest("#stTable")) { S.table = !S.table; return drawStats(); }
  }

  /* ---------- Ventas ---------- */
  function stVenHTML(d) {
    const S = state.stats, T = d.totals, P = d.prev, y = d.year, cur = +miamiToday().slice(0, 4), mNow = +miamiToday().slice(5, 7);
    const sp = d.sales_same_period, ticket = T.viajes ? T.vendido / T.viajes : 0, pTicket = P.viajes ? P.vendido / P.viajes : 0;
    const marg = stPct(T.ganancia, T.vendido), pMarg = stPct(P.ganancia, P.vendido);
    const ms = d.months, mx = stNice(Math.max(...ms.map(m => stN(m.vendido)), 0)), imax = ms.reduce((b, m, i) => stN(m.vendido) > stN(ms[b].vendido) ? i : b, 0);
    const h = v => Math.max(0, stN(v)) / mx * 100;
    const best = stN(ms[imax].vendido) > 0 ? ms[imax] : null;
    const chart = `<div class="st-legend"><span><i style="background:var(--s1)"></i>Vendido</span><span><i style="background:var(--s2)"></i>Ganancia</span></div>
      <div class="st-chart" id="stChart"><div class="st-yax" aria-hidden="true">${[1, .5, 0].map(k => `<span style="bottom:${k * 100}%">${stCompact(mx * k)}</span>`).join("")}</div>
        <div class="st-plot">${[0, .5, 1].map(k => `<i class="gl" style="bottom:${k * 100}%"></i>`).join("")}
          <div class="st-cols">${ms.map((m, i) => `<button type="button" class="st-col" data-i="${i}" aria-label="${esc(cap1(MESES[i]))}: vendido ${esc(stUsd(m.vendido))}, ganancia ${esc(stUsd(m.ganancia))}, ${m.viajes} viaje${m.viajes === 1 ? "" : "s"}">
            <span class="st-b a" style="height:${h(m.vendido)}%"></span><span class="st-b b" style="height:${h(m.ganancia)}%"></span>${best && i === imax ? `<em class="st-lbl" style="bottom:${h(m.vendido)}%">${stCompact(m.vendido)}</em>` : ""}</button>`).join("")}</div></div>
        <div class="st-tip" id="stTip" hidden></div></div>
      <div class="st-xax" aria-hidden="true">${ms.map((m, i) => `<span class="${y === cur && i + 1 === mNow ? "now" : ""}">${MESES[i].slice(0, 3)}</span>`).join("")}</div>`;
    const table = `<div class="st-twrap"><table class="st-t"><thead><tr><th>Mes</th><th>Viajes</th><th>Vendido</th><th>Ganancia</th><th class="hm">Margen</th></tr></thead><tbody>
      ${ms.map((m, i) => `<tr><td>${esc(cap1(MESES[i]))}</td><td>${m.viajes}</td><td>${stUsd(m.vendido)}</td><td>${stUsd(m.ganancia)}</td><td class="hm">${m.vendido ? stPct(m.ganancia, m.vendido) + "%" : "—"}</td></tr>`).join("")}
      <tr class="tot"><td>Total ${y}</td><td>${T.viajes}</td><td>${stUsd(T.vendido)}</td><td>${stUsd(T.ganancia)}</td><td class="hm">${T.vendido ? marg + "%" : "—"}</td></tr></tbody></table></div>`;
    const empty = !T.viajes;
    return `<div class="st-kpis">${stKpi("Vendido", stUsd(T.vendido), stDelta(T.vendido, P.vendido, P.vendido, false, sp))}${stKpi("Ganancia", stUsd(T.ganancia), stDelta(T.ganancia, P.ganancia, P.vendido, false, sp))}
        ${stKpi("Ticket promedio", stUsd(ticket), stDelta(ticket, pTicket, P.viajes, false, sp), `${T.viajes} viaje${T.viajes === 1 ? "" : "s"}`)}${stKpi("Margen", T.vendido ? marg + "%" : "—", stDelta(marg, pMarg, P.vendido, true, sp))}</div>${stSameNote(sp, P.vendido)}
      ${T.no_cost ? `<div class="lg-alert warn">${T.no_cost} servicio${T.no_cost > 1 ? "s" : ""} sin costo cargado: la ganancia puede estar sobrestimada.</div>` : ""}
      ${stCard("Vendido y ganancia por mes", "US$ · " + (d.basis === "viaje" ? "por fecha del viaje" : "por fecha de venta"),
        (empty ? `<div class="st-empty">Todavía no hay viajes vendidos en ${y}.</div>` : chart + (S.table ? table : "")) +
        `<div class="st-foot">${empty ? "" : `<button class="linkbtn" id="stTable">${S.table ? "Ocultar la tabla" : "Ver como tabla"}</button>`}<span>${d.basis === "viaje" ? "Cada viaje cuenta en el mes en que llega el pasajero." : "Cada viaje cuenta en el mes en que se cerró su itinerario."}</span></div>`)}
      ${best ? stInsight(`<b>${esc(cap1(MESES[imax]))}</b> fue el mejor mes de ${y}: ${stUsd(best.vendido)} vendidos en ${best.viajes} viaje${best.viajes === 1 ? "" : "s"}, con ${stUsd(best.ganancia)} de ganancia.`) : ""}
      <p class="st-note">Ganancia de los viajes: lo vendido menos lo que se paga a proveedores y choferes y los gastos cargados a cada viaje. No descuenta gastos generales ni la logística sin viaje asignado (eso está en Finanzas).</p>`;
  }
  function stWireChart() {
    const ch = $("#stChart"); if (!ch) return;
    const tip = $("#stTip"), ms = state.stats.d.months;
    const show = b => {
      const i = +b.dataset.i, m = ms[i]; $$(".st-col", ch).forEach(x => x.classList.toggle("on", x === b));
      tip.innerHTML = `<b>${esc(cap1(MESES[i]))} ${state.stats.d.year}</b><div><span><i style="background:var(--s1)"></i>Vendido</span><span>${esc(stUsd(m.vendido))}</span></div>
        <div><span><i style="background:var(--s2)"></i>Ganancia</span><span>${esc(stUsd(m.ganancia))}</span></div><div><span>Margen</span><span>${m.vendido ? stPct(m.ganancia, m.vendido) + "%" : "—"}</span></div><div><span>Viajes</span><span>${m.viajes}</span></div>`;
      tip.hidden = false;
      // al costado del mes (a la derecha, o a la izquierda si no entra), sin tapar sus barras
      const cr = ch.getBoundingClientRect(), br = b.getBoundingClientRect(), w = tip.offsetWidth;
      let x = br.right - cr.left + 6; if (x + w > cr.width) x = br.left - cr.left - w - 6; if (x < 0) x = Math.max(0, (cr.width - w) / 2);
      tip.style.left = x + "px";
    };
    const hide = () => { tip.hidden = true; $$(".st-col", ch).forEach(x => x.classList.remove("on")); };
    $$(".st-col", ch).forEach(b => {
      b.addEventListener("pointerenter", () => show(b)); b.addEventListener("focus", () => show(b));
      b.addEventListener("click", () => show(b)); b.addEventListener("blur", hide);
    });
    ch.addEventListener("pointerleave", hide);
  }

  /* ---------- Comercial ---------- */
  function stComHTML(d) {
    const sp = d.leads_same_period, L = d.leads, PL = d.prev_leads, rate = stPct(L.cerradas, L.total), pRate = stPct(PL.cerradas, PL.total), nc = L.no_cerradas;
    const sellers = (d.sellers || []).map(s => ({ name: s.id ? userName(s.id) : "Sin vendedor", ...s }));
    const fun = stBars([
      { name: "Consultas", sub: "todas las que entraron", v: L.total },
      { name: "Atendidas", sub: stPct(L.atendidas, L.total) + "% · salieron de Ingreso", v: L.atendidas },
      { name: "Cerradas", sub: rate + "% de las consultas", v: L.cerradas }], { empty: "Todavía no entraron consultas." });
    const reasons = stBars((d.reasons || []).map(r => ({ name: r.reason, sub: stPct(r.n, nc) + "% de las no cerradas", v: r.n })), { empty: `Ninguna consulta de ${d.year} quedó como no cerrada.` });
    const top = (d.reasons || [])[0];
    const tbl = sellers.length ? `<div class="st-twrap"><table class="st-t"><thead><tr><th>Vendedor</th><th>Consultas</th><th>Cerradas</th><th>Vendido</th></tr></thead><tbody>
      ${sellers.map(s => `<tr><td>${esc(s.name)}</td><td>${s.consultas}</td><td>${s.cerradas}<small>${s.consultas ? stPct(s.cerradas, s.consultas) + "% de cierre" : ""}</small></td><td>${stUsd(s.vendido)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="st-empty">Sin datos en este período.</div>`;
    return `<div class="st-kpis">${stKpi("Consultas", stInt(L.total), stDelta(L.total, PL.total, PL.total, false, sp))}${stKpi("Cerradas", stInt(L.cerradas), stDelta(L.cerradas, PL.cerradas, PL.total, false, sp))}
        ${stKpi("Tasa de cierre", L.total ? rate + "%" : "—", stDelta(rate, pRate, PL.total, true, sp))}${stKpi("En curso", stInt(L.abiertas), "", "todavía sin resultado")}</div>${stSameNote(sp, PL.total)}
      <div class="st-grid">${stCard("Embudo", d.year, fun)}${stCard("Por qué no se cerraron", nc ? nc + " consulta" + (nc === 1 ? "" : "s") : "", reasons + (top && nc >= 5 ? stInsight(`<b>${esc(top.reason)}</b> explica el ${stPct(top.n, nc)}% de las consultas que no se cerraron.`) : ""))}</div>
      ${stCard("Por vendedor", "", tbl + `<p class="st-note">Consultas por vendedor asignado en el Acta. “Vendido” suma los viajes del año de sus clientes.</p>`)}
      <p class="st-note">Las consultas se cuentan por la fecha en que se cargaron en el Acta de clientes.</p>`;
  }

  /* ---------- Origen ---------- */
  function stOriHTML(d) {
    const src = d.sources || [], tot = src.reduce((s, x) => s + x.n, 0);
    const bySrc = stBars(src.map(s => ({ name: s.source || "Sin dato", sub: `cierra ${stPct(s.cerradas, s.n)}% · ${s.cerradas} cerrada${s.cerradas === 1 ? "" : "s"}`, v: s.n })), { empty: "Todavía no entraron consultas." });
    const big = src.filter(s => s.source && s.n >= Math.max(5, tot * 0.1));
    const best = big.slice().sort((a, b) => stPct(b.cerradas, b.n) - stPct(a.cerradas, a.n) || b.n - a.n)[0], most = src.find(s => s.source);
    const ins = best && most && big.length > 1 ? (best === most ? `<b>${esc(best.source)}</b> es el medio que más consultas trae y el que mejor cierra (${stPct(best.cerradas, best.n)}%).`
      : `<b>${esc(best.source)}</b> trae menos consultas que ${esc(most.source)}, pero cierra el ${stPct(best.cerradas, best.n)}% (contra ${stPct(most.cerradas, most.n)}%): es el medio que más rinde.`) : "";
    const cs = (d.countries || []).slice(), top = cs.slice(0, 6), rest = cs.slice(6);
    if (rest.length) top.push({ country: "__otros", n: rest.reduce((s, x) => s + x.n, 0), vendido: rest.reduce((s, x) => s + stN(x.vendido), 0), count: rest.length });
    const byCtry = stBars(top.filter(x => x.n || stN(x.vendido)).map(x => ({ name: x.country === "__otros" ? `Otros (${x.count} países)` : x.country ? countryName(x.country) : "Sin dato", sub: "vendido " + stUsd(x.vendido), v: x.n })), { empty: "Todavía no entraron consultas." });
    const noSrc = src.find(s => !s.source);
    return `<div class="st-grid">${stCard("Por medio", "consultas", bySrc + stInsight(ins) + (noSrc ? `<p class="st-note">${noSrc.n} consulta${noSrc.n === 1 ? "" : "s"} sin el medio cargado en el Acta.</p>` : ""))}
        ${stCard("Por país", "consultas", byCtry)}</div>
      <p class="st-note">Consultas de ${d.year} por la fecha en que se cargaron en el Acta. “Cierra” es el porcentaje de esas consultas que terminaron en venta.</p>`;
  }

  /* ---------- Servicios ---------- */
  function stSvcHTML(d) {
    const sv = d.services || [], pv = d.providers || [];
    const kind = s => s.kind === "transfer" ? "traslado" : "paseo";
    const most = stBars(sv.slice(0, 8).map(s => ({ name: s.name, sub: `${kind(s)} · ${stInt(s.pax)} pasajero${stN(s.pax) === 1 ? "" : "s"}`, v: s.n })), { empty: `Todavía no hay servicios vendidos en ${d.year}.` });
    const rich = sv.slice().sort((a, b) => stN(b.ganancia) - stN(a.ganancia)).slice(0, 8);
    const tbl = stBars(rich.filter(x => stN(x.ganancia) > 0).map(x => ({ name: x.name, sub: `${kind(x)} · vendido ${stUsd(x.vendido)} · margen ${stPct(x.ganancia, x.vendido)}%${x.no_cost ? " · sin costo cargado" : ""}`, v: x.ganancia, label: stInt(x.ganancia) })), { empty: "Sin datos en este período." });
    const prov = stBars(pv.slice(0, 8).map(p => ({ name: p.name, sub: `${p.reservas} reserva${p.reservas === 1 ? "" : "s"}`, v: p.comprado, label: stInt(p.comprado) })), { empty: "Sin compras a proveedores en este período." });
    return `<div class="st-grid">${stCard("Más vendidos", "veces vendido", most)}${stCard("Proveedores", "US$ comprados", prov)}</div>
      ${stCard("Lo que más deja", "US$ de ganancia", tbl + `<p class="st-note">Ganancia: precio de venta menos lo que se le paga al proveedor y al chofer.</p>`)}
      <p class="st-note">Servicios de los viajes de ${d.year} (${d.basis === "viaje" ? "por fecha del viaje" : "por fecha de venta"}). Los traslados que hace Jeito no tienen proveedor: su costo es el pago al chofer.</p>`;
  }

  function stExport() {
    const d = state.stats.d, n = x => Math.round(stN(x)), L = d.leads;
    const rows = [["Jeito Miami · Estadísticas " + d.year], ["Ventas contadas " + (d.basis === "viaje" ? "por fecha del viaje" : "por fecha de venta")], [],
      ["VENTAS POR MES"], ["Mes", "Viajes", "Vendido US$", "Ganancia US$"]]
      .concat(d.months.map((m, i) => [cap1(MESES[i]), m.viajes, n(m.vendido), n(m.ganancia)]))
      .concat([["Total", d.totals.viajes, n(d.totals.vendido), n(d.totals.ganancia)], [],
        ["COMERCIAL"], ["Consultas", L.total], ["Atendidas", L.atendidas], ["Cerradas", L.cerradas], ["No cerradas", L.no_cerradas], ["En curso", L.abiertas], [],
        ["Motivo de no cierre", "Consultas"]]).concat((d.reasons || []).map(r => [r.reason, r.n]))
      .concat([[], ["Vendedor", "Consultas", "Cerradas", "Vendido US$"]]).concat((d.sellers || []).map(s => [s.id ? userName(s.id) : "Sin vendedor", s.consultas, s.cerradas, n(s.vendido)]))
      .concat([[], ["ORIGEN"], ["Medio", "Consultas", "Cerradas"]]).concat((d.sources || []).map(s => [s.source || "Sin dato", s.n, s.cerradas]))
      .concat([[], ["País", "Consultas", "Vendido US$"]]).concat((d.countries || []).map(c => [c.country ? countryName(c.country) : "Sin dato", c.n, n(c.vendido)]))
      .concat([[], ["SERVICIOS"], ["Servicio", "Tipo", "Veces", "Pasajeros", "Vendido US$", "Ganancia US$"]]).concat((d.services || []).map(s => [s.name, s.kind === "transfer" ? "traslado" : "paseo", s.n, s.pax, n(s.vendido), n(s.ganancia)]))
      .concat([[], ["Proveedor", "Reservas", "Comprado US$"]]).concat((d.providers || []).map(p => [p.name, p.reservas, n(p.comprado)]));
    const csv = "﻿" + rows.map(r => r.map(x => `"${String(x == null ? "" : x).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "estadisticas-" + d.year + ".csv"; a.click();
  }

  /* ==========================================================================
     6b. ADMINISTRACIÓN
     ========================================================================== */
  const PERMS = [
    ["Acta de clientes", "y", "y", "y", "r"], ["Itinerarios", "y", "y", "y", "r"], ["Banco de reservas", "y", "y", "y", "r"],
    ["Proveedores y servicios", "y", "n", "y", "r"], ["Logística", "y", "n", "y", "r"], ["Choferes y flota", "y", "n", "y", "r"],
    ["Finanzas (cobros, pagos, reparto)", "y", "n", "n", "r"], ["Estadísticas", "y", "n", "n", "n"], ["Administración", "y", "n", "n", "n"]
  ];
  async function renderAdmin() {
    if (!can("admin")) { $("#content").innerHTML = `<div class="placeholder"><b>Solo dirección</b></div>`; return; }
    const c = $("#content");
    c.innerHTML = `<div class="two">
      <div class="stack">
        <div class="card" id="usersCard"></div>
        <div class="card" id="fixedCard"></div>
        <div class="card"><h3 class="t">Qué puede hacer cada rol</h3>
          <div class="perm"><div class="h">Módulo</div><div class="h">Dirección</div><div class="h">Ventas</div><div class="h">Operac.</div><div class="h">Financ.</div>
          ${PERMS.map(r => `<div>${r[0]}</div>` + r.slice(1).map(x => `<div class="${x}">${x === "y" ? "✓" : x === "r" ? "ver" : "—"}</div>`).join("")).join("")}</div>
          <div class="note">"ver" = puede mirar pero no cambiar. Estas reglas viven en la base de datos (RLS), no solo en la pantalla. Los choferes no son usuarios del equipo: se cargan en Choferes y flota y solo ven sus propios servicios.</div></div>
      </div>
      <div class="stack">
        <div class="card" id="zonesCard"></div>
        <div class="card" id="typesCard"></div>
        <div class="card" id="methodsCard"></div>
        <div class="card" id="settingsCard"></div>
        <div class="card" id="systemCard"></div>
      </div></div>`;
    renderUsersCard(); db.loadFleet().then(() => { if (state.view === "admin") renderUsersCard(); }).catch(() => { });
    db.rpcRead("fin_commission_rates", {}).then(r => { state.comRates = {}; (r || []).forEach(x => { state.comRates[x.user_id] = Number(x.amount); }); if (state.view === "admin") { renderUsersCard(); renderFixedCard(); } }).catch(() => { state.comRates = null; }); renderListCard("zonesCard", "zones", "Zonas de Miami", state.zones, "Se usan para las tarifas de choferes y para sugerir la zona de cada servicio en Logística.");
    renderListCard("typesCard", "service_types", "Tipos de servicio", state.serviceTypes, "Clasifican los servicios de los proveedores (etapa 3).");
    renderMethodsCard(); renderSettingsCard(); renderSystemCard(); renderFixedCard();
  }

  // costos fijos de cada venta (publicidad); la comisión de cada vendedor se cambia en Usuarios
  async function renderFixedCard() {
    const el = $("#fixedCard"); if (!el) return;
    el.innerHTML = `<h3 class="t">Costos fijos de cada venta</h3><div class="empty">Cargando…</div>`;
    let cur; try { cur = await db.rpcRead("fin_ad_rate", {}); } catch (err) { el.innerHTML = `<h3 class="t">Costos fijos de cada venta</h3><div class="note">${esc(/fin_ad_rate/.test(err.message || "") ? "Falta correr el SQL de la versión 1.12 en Supabase." : explainError(err))}</div>`; return; }
    if (!el.isConnected) return;
    const amt = cur && cur.amount != null ? Number(cur.amount) : 0;
    const sellers = state.users.filter(u => u.active && state.comRates && state.comRates[u.id] > 0);
    el.innerHTML = `<h3 class="t">Costos fijos de cada venta</h3>
      <form id="adForm" class="pad">
        <div class="field" style="max-width:240px"><label>Publicidad por venta (US$)</label><input name="ad" inputmode="decimal" autocomplete="off" value="${esc(String(amt).replace(".", ","))}"></div>
        <p class="help" style="margin:-4px 0 10px">Se suma a los costos de cada cliente que cierra su itinerario y queda fija en ese momento: si después la cambiás, las ventas ya cerradas no cambian.${cur && cur.at ? ` Último cambio: ${esc(userName(cur.by))} · ${esc(fmtDateLong(cur.at))}.` : ""}</p>
        <label class="toggle" style="margin:0 0 12px"><input type="checkbox" name="apply_open" ${amt === 0 ? "checked" : ""}> Aplicarla también a las ventas ya cerradas que todavía no se repartieron</label>
        <div class="acts"><button class="btn primary" type="submit">Guardar</button></div>
      </form>
      <div class="note">Costo de venta: se carga en cada vendedor (Usuarios → Editar) y se paga por experiencia vendida.${sellers.length ? " Hoy: " + sellers.map(u => esc(u.display_name) + " " + money(state.comRates[u.id]) + " por experiencia").join(" · ") + "." : ""} Solo Dirección ve y cambia estos valores.</div>`;
    $("#adForm").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target, v = numMoney(f.ad.value);
      if (!(v >= 0)) return toast("Poné el valor de publicidad (0 o más).", "bad");
      if (v === amt && !f.apply_open.checked) return toast("No había cambios.");
      try {
        const n = await db.rpcOk("fin_set_ad_rate", { p_amount: v, p_apply_open: f.apply_open.checked });
        toast("Publicidad por venta: " + money(v) + "." + (n ? " Se aplicó a " + n + " venta" + (n === 1 ? "" : "s") + " sin repartir." : ""), "ok");
        renderFixedCard();
      } catch (err) { toast(explainError(err), "bad"); }
    });
  }

  function renderUsersCard() {
    const el = $("#usersCard"); if (!el) return;
    el.innerHTML = `<h3 class="t">Usuarios <button class="btn sm gold" id="btnNewUser">+ Nuevo usuario</button></h3>
      <ul class="list">${state.users.filter(u => !((state.fleet || {}).drivers || []).some(d => d.user_id === u.id)).map(u => `<li class="${u.active ? "" : "off"}" data-id="${u.id}"><div class="grow"><b>${esc(u.display_name)}</b><small> · ${esc(u.username)}${u.id === state.me.id ? " · sos vos" : ""}${state.comRates && state.comRates[u.id] ? " · costo de venta " + money(state.comRates[u.id]) + " por experiencia" : ""}</small></div><span class="role ${u.role} ${u.active ? "" : "off"}">${esc(ROLES[u.role] || u.role)}${u.active ? "" : " · inactivo"}</span><button class="btn sm" data-act="edit">Editar</button>${u.id === state.me.id ? "" : `<button class="btn sm" data-act="toggle">${u.active ? "Desactivar" : "Activar"}</button>`}</li>`).join("")}</ul>
      <div class="note">Al crear un usuario acá se crea también su acceso real (usuario y contraseña). Si alguien olvida la contraseña, dirección la reinicia desde el panel de Supabase → Authentication → Users → "…" → Reset password (o le manda una nueva desde "Send password recovery"); ver la guía.</div>`;
    $("#btnNewUser").addEventListener("click", () => userModal(null));
    el.querySelector("ul").addEventListener("click", async e => {
      const b = e.target.closest("button[data-act]"); if (!b) return;
      const u = state.users.find(x => x.id === b.closest("li").dataset.id);
      if (b.dataset.act === "edit") return userModal(u);
      try { const saved = await db.updateUser(u.id, { active: !u.active }); Object.assign(u, saved); renderUsersCard(); toast(saved.active ? "Usuario activado." : "Usuario desactivado.", "ok"); } catch (err) { toast(explainError(err), "bad"); }
    });
  }
  function userModal(u) {
    const isNew = !u;
    openModal(`<h3>${isNew ? "Nuevo usuario" : "Editar usuario"}</h3><p>${isNew ? "Se crea el acceso y queda activo enseguida." : "El nombre de usuario no se puede cambiar."}</p>
      <form id="uForm">
        <div class="grid2">
          <div class="field"><label>Usuario (para entrar)</label><input name="username" value="${esc(u ? u.username : "")}" ${isNew ? 'required pattern="[a-zA-Z0-9._\\-]{3,}" placeholder="carla"' : "disabled"}><span class="help">Letras, números, punto o guion. Sin espacios.</span></div>
          <div class="field"><label>Nombre que se muestra</label><input name="display_name" value="${esc(u ? u.display_name : "")}" required placeholder="Carla"></div>
          <div class="field"><label>Rol</label><select name="role">${Object.entries(ROLES).filter(([k]) => k !== "chofer").map(([k, v]) => `<option value="${k}" ${u && u.role === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
          ${state.comRates ? `<div class="field"><label>Costo de venta por experiencia (US$)</label><input name="commission" inputmode="decimal" autocomplete="off" value="${u && state.comRates[u.id] ? esc(String(state.comRates[u.id]).replace(".", ",")) : "0"}"><span class="help">Se le paga por cada experiencia que vende (los traslados no cuentan). Si alguien no cobra por vender, dejalo en 0.</span></div>` : ""}
          ${isNew ? `<div class="field"><label>Contraseña inicial</label><input name="password" type="text" required minlength="${PASSWORD_MIN}" placeholder="mínimo ${PASSWORD_MIN} caracteres"><span class="help">Pasásela a la persona por un canal privado; la puede cambiar desde "mi usuario".</span></div>` : ""}
        </div>
        ${state.comRates && !isNew ? `<label class="toggle" style="margin:2px 0 12px"><input type="checkbox" name="apply_open"> Si cambia, aplicarlo también a sus ventas ya cerradas que todavía no se repartieron</label>` : ""}
        <div class="acts"><button type="button" class="btn" id="mCancel">Cancelar</button><button type="submit" class="btn primary">${isNew ? "Crear usuario" : "Guardar"}</button></div>
      </form>`);
    $("#mCancel").addEventListener("click", closeModal);
    $("#uForm").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target; const btn = $("button[type=submit]", f); btn.disabled = true;
      try {
        let com = null;
        if (f.commission) { com = numMoney(f.commission.value); if (com == null) com = 0; if (!(com >= 0)) { btn.disabled = false; return toast("La comisión tiene que ser un número (0 o más).", "bad"); } }
        let uid = u && u.id, msg = "Guardado.";
        if (isNew) { await db.createUser({ username: f.username.value, display_name: f.display_name.value.trim(), role: f.role.value, password: f.password.value }); msg = "Usuario creado y activado."; }
        else { const saved = await db.updateUser(u.id, { display_name: f.display_name.value.trim(), role: f.role.value }); Object.assign(u, saved); }
        await db.loadBase();
        if (isNew) uid = (state.users.find(x => x.username === cleanUsername(f.username.value)) || {}).id;
        if (com != null && uid && com !== (state.comRates[uid] || 0)) {
          const n = await db.rpcOk("fin_set_commission_rate", { p_user: uid, p_amount: com, p_apply_open: !!(f.apply_open && f.apply_open.checked) });
          state.comRates[uid] = com; if (n) msg = "Guardado. La comisión nueva se aplicó a " + n + " venta" + (n === 1 ? "" : "s") + " sin repartir.";
        }
        toast(msg, "ok"); closeModal(); renderUsersCard();
      } catch (err) { toast(explainError(err), "bad"); btn.disabled = false; }
    });
  }

  function renderListCard(elId, table, title, list, note) {
    const el = $("#" + elId); if (!el) return;
    el.innerHTML = `<h3 class="t">${title}</h3>
      <ul class="list">${list.map(z => `<li class="${z.active ? "" : "off"}" data-id="${z.id}"><div class="grow"><b>${esc(z.name)}</b>${z.detail ? `<small> · ${esc(z.detail)}</small>` : ""}</div><button class="btn sm" data-act="edit">✎</button><button class="btn sm" data-act="toggle">${z.active ? "Ocultar" : "Mostrar"}</button></li>`).join("") || `<li class="muted">Sin datos.</li>`}</ul>
      <form class="inline-form" id="${elId}Form"><input name="name" placeholder="Nombre" required><input name="detail" placeholder="Detalle (opcional)"><button class="btn sm gold" type="submit">+ Agregar</button></form>
      ${note ? `<div class="note">${note}</div>` : ""}`;
    const reload = async () => { await db.loadBase(); renderListCard(elId, table, title, table === "zones" ? state.zones : state.serviceTypes, note); };
    $("#" + elId + "Form").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target;
      try { await db.upsertConfig(table, { name: f.name.value.trim(), detail: f.detail.value.trim() || null, sort_order: list.length + 1 }); toast("Agregado.", "ok"); await reload(); } catch (err) { toast(explainError(err), "bad"); }
    });
    el.querySelector("ul").addEventListener("click", async e => {
      const b = e.target.closest("button[data-act]"); if (!b) return;
      const z = list.find(x => x.id === b.closest("li").dataset.id);
      try {
        if (b.dataset.act === "toggle") { await db.upsertConfig(table, { id: z.id, active: !z.active }); }
        else { const name = prompt("Nombre", z.name); if (name == null) return; const detail = prompt("Detalle", z.detail || ""); if (detail == null) return; await db.upsertConfig(table, { id: z.id, name: name.trim(), detail: detail.trim() || null }); }
        await reload();
      } catch (err) { toast(explainError(err), "bad"); }
    });
  }
  function renderMethodsCard() {
    const el = $("#methodsCard"); if (!el) return;
    el.innerHTML = `<h3 class="t">Medios de pago</h3>
      <ul class="list">${state.paymentMethods.map(m => `<li class="${m.active ? "" : "off"}" data-id="${m.id}"><div class="grow"><b>${esc(m.name)}</b><small> · ${m.currency}${+m.fee_pct ? " · comisión " + m.fee_pct + " %" : ""}</small></div><button class="btn sm" data-act="edit">✎</button><button class="btn sm" data-act="toggle">${m.active ? "Ocultar" : "Mostrar"}</button></li>`).join("")}</ul>
      <form class="inline-form" id="mForm"><input name="name" placeholder="Nombre" required><select name="currency"><option value="USD">USD</option><option value="BRL">BRL</option></select><input name="fee_pct" type="number" step="0.01" min="0" placeholder="% comisión" style="flex:0 1 110px"><button class="btn sm gold" type="submit">+ Agregar</button></form>`;
    const reload = async () => { await db.loadBase(); renderMethodsCard(); };
    $("#mForm").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target;
      try { await db.upsertConfig("payment_methods", { name: f.name.value.trim(), currency: f.currency.value, fee_pct: +f.fee_pct.value || 0, sort_order: state.paymentMethods.length + 1 }); toast("Agregado.", "ok"); await reload(); } catch (err) { toast(explainError(err), "bad"); }
    });
    el.querySelector("ul").addEventListener("click", async e => {
      const b = e.target.closest("button[data-act]"); if (!b) return;
      const m = state.paymentMethods.find(x => x.id === b.closest("li").dataset.id);
      try {
        if (b.dataset.act === "toggle") await db.upsertConfig("payment_methods", { id: m.id, active: !m.active });
        else { const name = prompt("Nombre", m.name); if (name == null) return; const fee = prompt("Comisión %", m.fee_pct); if (fee == null) return; await db.upsertConfig("payment_methods", { id: m.id, name: name.trim(), fee_pct: +fee || 0 }); }
        await reload();
      } catch (err) { toast(explainError(err), "bad"); }
    });
  }
  function waNumber() { const n = String(state.settings.whatsapp_number == null ? "" : state.settings.whatsapp_number).replace(/\D/g, ""); return n.length >= 8 && n.length <= 15 ? n : ""; }
  function renderSettingsCard() {
    const el = $("#settingsCard"); if (!el) return;
    const s = state.settings;
    el.innerHTML = `<h3 class="t">Moneda e idioma</h3>
      <ul class="list">
        <li><div class="grow">Moneda de cotización</div><b>${esc(s.quote_currency || "USD")}</b></li>
        <li><div class="grow">Cotización de referencia (reales por dólar)</div><b id="fxVal">${esc(s.fx_brl_usd)}</b><button class="btn sm" id="btnFx">✎</button></li>
        <li><div class="grow">Idioma al pasajero</div><b>${s.passenger_language === "pt" ? "Portugués" : esc(s.passenger_language)}</b></li>
        <li><div class="grow">WhatsApp del botón del itinerario<small style="display:block">Con código de país, solo números. Vacío = el botón no aparece.</small></div><b id="waVal">${waNumber() ? "+" + esc(waNumber()) : "—"}</b><button class="btn sm" id="btnWa">✎</button></li>
      </ul>`;
    $("#btnWa").addEventListener("click", async () => {
      const v = prompt("Número de WhatsApp al que escribe el pasajero desde su itinerario (con código de país, ej. 5521972072811). Dejalo vacío para sacar el botón.", waNumber()); if (v == null) return;
      const n = String(v).replace(/\D/g, "");
      if (n && (n.length < 8 || n.length > 15)) return toast("Tiene que tener entre 8 y 15 números, con el código de país.", "bad");
      try { await db.setSetting("whatsapp_number", n); renderSettingsCard(); toast(n ? "WhatsApp guardado." : "Se sacó el botón de WhatsApp.", "ok"); } catch (err) { toast(explainError(err), "bad"); }
    });
    $("#btnFx").addEventListener("click", async () => {
      const v = prompt("Cotización de referencia (reales por dólar)", s.fx_brl_usd); if (v == null) return;
      const n = parseFloat(String(v).replace(",", ".")); if (!(n > 0)) return toast("Poné un número mayor a 0.", "bad");
      try { await db.setSetting("fx_brl_usd", n); renderSettingsCard(); toast("Cotización guardada.", "ok"); } catch (err) { toast(explainError(err), "bad"); }
    });
  }
  async function renderSystemCard() {
    const el = $("#systemCard"); if (!el) return;
    el.innerHTML = `<h3 class="t">Sistema</h3><div class="empty">Cargando…</div>`;
    let backups = [], ledger = null;
    try { [backups, ledger] = await Promise.all([db.backups(), db.ledgerCount()]); } catch (err) { el.innerHTML = `<h3 class="t">Sistema</h3><div class="note">${esc(explainError(err))}</div>`; return; }
    if (!el.isConnected) return;   // el usuario cambió de pantalla mientras cargaba
    el.innerHTML = `<h3 class="t">Sistema <button class="btn sm" id="btnBackup">Hacer backup ahora</button></h3>
      <ul class="list">
        <li><div class="grow">Versión publicada (la que exige la base; se actualiza sola cuando alguien de Dirección abre la nueva)</div><b>${esc(state.remoteVersion || "?")}</b><button class="btn sm" id="btnVer">✎</button></li>
        <li><div class="grow">Versión de esta pestaña</div><b>${APP_VERSION}</b></li>
        <li><div class="grow">Libro de movimientos de dinero</div><small>${ledger == null ? "—" : ledger + " asientos"}</small></li>
      </ul>
      <h3 class="t" style="border-top:1px solid var(--line)">Backups guardados</h3>
      <ul class="list" id="bkList">${backups.map(b => `<li data-id="${b.id}"><div class="grow"><b>${fmtDateLong(b.taken_at)}</b><small> · ${esc(b.note || "")} · ${Math.round((b.size_bytes || 0) / 1024)} KB</small></div><button class="btn sm" data-act="dl">Descargar</button><button class="btn sm" data-act="rs">Restaurar</button></li>`).join("") || `<li class="muted">Todavía no hay backups. El automático corre todos los días a las 04:00 (si pg_cron está activado).</li>`}</ul>
      <div class="note">Restaurar vuelve a poner los datos de ese momento por encima de los actuales; lo cargado después del backup no se pierde. Antes de restaurar se hace un backup automático del estado actual.</div>`;
    $("#btnBackup", el).addEventListener("click", async () => { try { await db.takeBackup(); toast("Backup hecho.", "ok"); renderSystemCard(); } catch (err) { toast(explainError(err), "bad"); } });
    $("#btnVer", el).addEventListener("click", async () => {
      const v = prompt("Versión publicada. Solo cambiala cuando subiste un app.js nuevo con ese número; todas las pestañas más viejas van a tener que recargar.", state.remoteVersion); if (v == null) return;
      if (!/^\d+\.\d+\.\d+$/.test(v.trim())) return toast("Formato: 1.0.0", "bad");
      try { await db.setSetting("app_version", v.trim()); await checkVersion(); renderSystemCard(); toast("Versión publicada actualizada.", "ok"); } catch (err) { toast(explainError(err), "bad"); }
    });
    $("#bkList", el).addEventListener("click", async e => {
      const b = e.target.closest("button[data-act]"); if (!b) return; const id = +b.closest("li").dataset.id;
      try {
        if (b.dataset.act === "dl") { const p = await db.backupPayload(id); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(p, null, 1)], { type: "application/json" })); a.download = "jeito-backup-" + id + ".json"; a.click(); }
        else { if (!confirm("¿Restaurar el backup " + id + "? Primero se guarda un backup del estado actual.")) return; await db.takeBackup(); const msg = await db.restoreBackup(id); let msg2 = ""; try { msg2 = await db.restoreCatalog(id); } catch (e2) { } toast(msg + (msg2 ? " · " + msg2 : ""), "ok"); state.cat = null; await db.loadClients(); await db.loadBase(); renderSystemCard(); }
      } catch (err) { toast(explainError(err), "bad"); }
    });
  }

  /* ---------- mi usuario ---------- */
  function renderPerfil() {
    $("#content").innerHTML = `<div class="card" style="max-width:520px"><h3 class="t">Mi usuario</h3>
      <ul class="list"><li><div class="grow">Usuario</div><b>${esc(state.me.username)}</b></li><li><div class="grow">Nombre</div><b>${esc(state.me.display_name)}</b></li><li><div class="grow">Rol</div><span class="role ${state.me.role}">${esc(ROLES[state.me.role])}</span></li></ul>
      <form class="inline-form" id="pwForm" style="flex-direction:column;align-items:stretch"><label class="muted" style="font-size:12px">Cambiar mi contraseña</label><input name="p1" type="password" minlength="${PASSWORD_MIN}" required autocomplete="new-password" placeholder="Nueva contraseña (mínimo ${PASSWORD_MIN})"><input name="p2" type="password" minlength="${PASSWORD_MIN}" required autocomplete="new-password" placeholder="Repetir"><span class="help" style="font-size:11.5px;color:var(--muted)">Consejo: una frase corta es fácil de recordar y difícil de adivinar (ej. "mate con medialunas 7").</span><button class="btn primary" type="submit">Cambiar</button></form></div>`;
    $("#pwForm").addEventListener("submit", async e => {
      e.preventDefault(); const f = e.target;
      if (f.p1.value.length < PASSWORD_MIN) return toast("La contraseña tiene que tener al menos " + PASSWORD_MIN + " caracteres.", "bad");
      if (f.p1.value !== f.p2.value) return toast("Las contraseñas no coinciden.", "bad");
      try { await db.changeMyPassword(f.p1.value); toast("Contraseña cambiada.", "ok"); f.reset(); state.weakPassword = false; renderBanner(); } catch (err) { toast(explainError(err), "bad"); }
    });
  }

  /* ---------- modal ---------- */
  function openModal(html) { closeModal(); const m = document.createElement("div"); m.className = "modal"; m.id = "modal"; m.innerHTML = `<div class="box">${html}</div>`; document.body.appendChild(m); }
  function closeModal() { const m = $("#modal"); if (m) m.remove(); }

  /* ---------- cierre de sesión por inactividad ---------- */
  let _lastWrite = 0;
  function readActivity() { try { return +localStorage.getItem(IDLE_KEY) || 0; } catch (e) { return state._lastActivity || 0; } }
  function touchActivity(force) {
    const now = Date.now();
    state._lastActivity = now;
    if (!force && now - _lastWrite < 30000) return;   // no escribir en cada movimiento
    _lastWrite = now;
    try { localStorage.setItem(IDLE_KEY, String(now)); } catch (e) { }
    hideIdleWarn();
  }
  function hideIdleWarn() { const w = $("#idleWarn"); if (w) w.remove(); }
  function showIdleWarn(msLeft) {
    let w = $("#idleWarn");
    if (!w) { w = document.createElement("div"); w.id = "idleWarn"; w.className = "idle-warn"; document.body.appendChild(w); }
    const min = Math.max(1, Math.ceil(msLeft / 60000));
    w.innerHTML = `<span>🔒 Por seguridad, la sesión se cierra en <b>${min} min</b> porque no se está usando.</span> <button class="btn sm gold" type="button">Seguir conectado</button>`;
    w.querySelector("button").onclick = () => touchActivity(true);
  }
  function idleCheck() {
    if (!state.session) return;
    const last = Math.max(readActivity(), state._lastActivity || 0);
    if (!last) { touchActivity(true); return; }
    const idle = Date.now() - last;
    if (idle >= IDLE_MS) { clearInterval(state.idleTimer); logout("Por seguridad, la sesión se cerró porque no se usó por " + Math.round(IDLE_MS / 3600000) + " horas. Volvé a entrar."); return; }
    if (idle >= IDLE_MS - IDLE_WARN_MS) showIdleWarn(IDLE_MS - idle); else hideIdleWarn();
  }
  function startIdleWatch() {
    if (state.idleWired) return; state.idleWired = true;
    ["pointerdown", "keydown", "touchstart", "wheel"].forEach(ev => document.addEventListener(ev, () => { if (state.session) touchActivity(); }, { passive: true, capture: true }));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) idleCheck(); });
    clearInterval(state.idleTimer); state.idleTimer = setInterval(idleCheck, 30000);
  }

  /* ==========================================================================
     7. ARRANQUE
     ========================================================================== */
  async function afterLogin() {
    setSync("busy", "Cargando…");
    try {
      await loadProfile();
      if (!state.me) {
        // ¿es un chofer? (los choferes no son usuarios del equipo: solo ven lo suyo)
        try { state.driver = { home: await loadDriverHome(), tab: "jobs", day: "hoy" }; } catch (e) { state.driver = null; }
        render(); setSync("ok", "Conectado"); renderUpdateBar(); return;
      }
      await db.loadBase();
      if (can("verClientes")) await db.loadClients();
      if (can("editarFinanzas")) { try { const r = await state.supabase.from("fin_close_requests").select("id, requested_by").eq("status", "pendiente"); state.finPending = (r.data || []).some(x => x.requested_by !== state.me.id); } catch (e) { } }
      if (!can("verClientes")) state.view = can("admin") ? "admin" : "perfil";
      // la primera persona de Dirección que abre una versión nueva la deja como "publicada": las pestañas viejas tienen que actualizar
      if (can("admin") && state.remoteVersion && cmpVersion(APP_VERSION, state.remoteVersion) > 0) {
        try { await db.setSetting("app_version", APP_VERSION); state.remoteVersion = APP_VERSION; state.codeStale = false; } catch (e) { }
      }
      render();
      setSync("ok", "Conectado");
      clearInterval(state.versionTimer);
      state.versionTimer = setInterval(checkVersion, 60000);
      renderUpdateBar();
    } catch (err) {
      $("#app").innerHTML = `<div class="splash"><div class="box"><h3>No se pudo cargar el sistema</h3><p>${esc(explainError(err))}</p><p class="muted" style="font-size:12px">Si es la primera vez: ¿corriste 01-modifica.sql en Supabase?</p><button class="btn" id="btnRetry">Reintentar</button> <button class="btn ghost" id="btnOut2">Salir</button></div></div>`;
      $("#btnRetry").addEventListener("click", afterLogin); $("#btnOut2").addEventListener("click", () => logout());
    }
  }
  async function boot() {
    // siempre por conexión segura (el candadito): si alguien entra por http, se pasa a https
    if (location.protocol === "http:" && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { location.replace("https://" + location.host + location.pathname + location.search + location.hash); return; }
    if (!configOk() || !window.supabase) { render(); return; }
    const c = window.JEITO_CONFIG;
    state.supabase = window.supabase.createClient(cleanUrl(c.SUPABASE_URL), c.SUPABASE_ANON_KEY);
    const { data } = await state.supabase.auth.getSession();
    state.session = data.session || null;
    state.supabase.auth.onAuthStateChange((event, session) => {
      const had = !!state.session; state.session = session || null;
      if (event === "SIGNED_IN" && !had) afterLogin();
      if (event === "SIGNED_OUT") { state.me = null; if (state.driver) clearInterval(state.driver.timer); state.driver = null; render(); }
    });
    if (state.session) {
      const last = readActivity();
      if (last && Date.now() - last >= IDLE_MS) {           // quedó abierta y sin uso: se cierra
        state.loginNote = "Por seguridad, la sesión se cerró porque no se usó por " + Math.round(IDLE_MS / 3600000) + " horas. Volvé a entrar.";
        await state.supabase.auth.signOut(); state.session = null; render(); startIdleWatch(); return;
      }
      touchActivity(true); afterLogin();
    } else render();
    startIdleWatch(); startUpdateWatch();
  }
  // para pruebas y depuración desde la consola del navegador
  window.JEITO = { state, db, APP_VERSION, checkVersion, idleCheck };
  boot();
})();
