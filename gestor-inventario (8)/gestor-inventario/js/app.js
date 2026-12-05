"use strict";
/* Rouge · gestor de inventario de maquillaje. Los datos viven en MySQL (api.php). */
const $ = id => document.getElementById(id);
const money = n => new Intl.NumberFormat("es-CO", {style:"currency", currency:"COP", maximumFractionDigits:0}).format(n);
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const icon = n => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmtDate = s => new Intl.DateTimeFormat("es-CO", {dateStyle:"short", timeStyle:"short"}).format(new Date(s.replace(" ", "T")));

/* Tonos de maquillaje: el nombre del tono pinta la muestra; los que no conozco reciben un color propio */
const COLORS = {blanco:"#fbf7f4", negro:"#1d1416", gris:"#9a9094", rojo:"#c8102e", rosado:"#f4a5c0", rosa:"#f4a5c0", fucsia:"#d6218a", coral:"#ff7f6b",
  durazno:"#ffbf9f", nude:"#d9a98b", natural:"#e8c3a4", beige:"#e7c9a9", canela:"#b9714a", café:"#6b3a24", cafe:"#6b3a24", vinotinto:"#7f1d3a",
  borgoña:"#6d1230", ciruela:"#5b2a55", malva:"#b58bc7", morado:"#7c3aed", azul:"#2563eb", verde:"#16a34a", dorado:"#d4af37", plateado:"#c0c0c0", bronce:"#b0773a"};
const tone = n => { n = (n || "").trim(); if (!n) return ""; if (COLORS[n.toLowerCase()]) return COLORS[n.toLowerCase()]; let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 50% 58%)`; };
$("dl-tones").innerHTML = Object.keys(COLORS).filter(k => !["cafe", "rosa"].includes(k)).map(k => `<option value="${k[0].toUpperCase() + k.slice(1)}">`).join("");

/* Sesión */
let user = null;
const isAdmin = () => user?.role === "admin";
const api = async (a, body) => {
  const r = await fetch("api.php?a=" + a, body ? {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)} : {});
  const d = await r.json().catch(() => ({error:"El servidor no respondió con datos válidos."}));
  if (r.status === 401) {
    const e = new Error(d.error || "Sesión vencida."); e.auth = true;
    if (a !== "login" && a !== "me") showLogin("Tu sesión terminó. Ingresa de nuevo.");
    throw e;
  }
  if (!r.ok) throw new Error(d.error || "Error del servidor.");
  return d;
};

let items = [], view = "panel", statusF = "", histF = "", editId = null, delId = null, uEdit = null, users = [];
const state = p => p.qty <= 0 ? "bad" : p.qty <= p.min ? "warn" : "ok";
const label = {ok:"En stock", warn:"Stock bajo", bad:"Agotado"};
const rank = {bad:0, warn:1, ok:2};

function toast(msg){
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2600);
}
const shown = {};
function tween(id, to, fmt = String){
  const el = $(id), from = shown[id] ?? 0; shown[id] = to;
  if (reduceMotion || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = t => { const k = Math.min(1, (t - t0) / 600), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(Math.round(from + (to - from) * e)); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function openDlg(d){ d.classList.remove("closing"); d.showModal(); }
function closeDlg(d){
  if (!d.open) return;
  if (reduceMotion) return d.close();
  d.classList.add("closing"); setTimeout(() => { d.close(); d.classList.remove("closing"); }, 160);
}
document.querySelectorAll("dialog").forEach(d => d.addEventListener("click", e => { if (e.target === d) closeDlg(d); }));

/* ---------- Sesión y navegación ---------- */
function showLogin(msg){
  user = null; items = [];
  document.querySelectorAll("dialog[open]").forEach(d => d.close());
  ["app", "tabs", "top-r"].forEach(id => $(id).hidden = true); $("login").hidden = false;
  $("login-err").hidden = !msg; $("login-err").textContent = msg || ""; $("l-user").focus();
}
function enter(){
  $("login").hidden = true; ["app", "tabs", "top-r"].forEach(id => $(id).hidden = false);
  $("who-name").textContent = user.name; $("who-role").textContent = isAdmin() ? "Administrador" : "Empleado";
  document.querySelectorAll("[data-admin]").forEach(el => el.hidden = !isAdmin());
  $("p-hello").textContent = "Hola, " + user.name.split(" ")[0];
  $("p-date").textContent = new Intl.DateTimeFormat("es-CO", {weekday:"long", day:"numeric", month:"long"}).format(new Date());
  load(); go(location.hash.slice(1));
}
async function boot(){ try { user = await api("me"); enter(); } catch (e) { showLogin(e.auth ? "" : e.message); } }
$("login-form").addEventListener("submit", async e => {
  e.preventDefault(); const b = $("login-go"); b.disabled = true;
  try { user = await api("login", {usuario:$("l-user").value.trim(), clave:$("l-pass").value}); $("l-pass").value = ""; $("login-err").hidden = true; enter(); }
  catch (err) { $("login-err").textContent = err.message; $("login-err").hidden = false; $("l-pass").select(); }
  finally { b.disabled = false; }
});
$("logout").onclick = async () => { try { await api("logout", {}); } catch {} showLogin(""); };

const VIEWS = ["panel", "productos", "movimientos", "usuarios"];
function go(v){
  if (!VIEWS.includes(v) || (v === "usuarios" && !isAdmin())) v = "panel";
  view = v; history.replaceState(null, "", "#" + v);
  document.querySelectorAll("[data-view]").forEach(s => s.hidden = s.dataset.view !== v);
  document.querySelectorAll("#tabs button").forEach(b => b.setAttribute("aria-current", String(b.dataset.v === v)));
  if (v === "panel") loadRecent(); if (v === "movimientos") loadHistory(); if (v === "usuarios") loadUsers();
  scrollTo(0, 0);
}
$("tabs").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) go(b.dataset.v); });
document.addEventListener("click", e => { const b = e.target.closest("[data-go]"); if (b) go(b.dataset.go); });

/* ---------- Inventario ---------- */
async function load(){
  try { items = await api("list"); $("err").hidden = true; }
  catch (e) { if (e.auth) return; items = []; $("err").hidden = false; $("err-text").textContent = e.message; }
  render();
}
function render(){
  const c = $("cat").value, cats = [...new Set(items.map(p => p.cat))].sort();
  $("cat").innerHTML = '<option value="">Todas las categorías</option>' + cats.map(x => `<option${x === c ? " selected" : ""}>${esc(x)}</option>`).join("");
  $("dl-cats").innerHTML = cats.map(x => `<option value="${esc(x)}">`).join("");
  $("dl-sups").innerHTML = [...new Set(items.map(p => p.supplier).filter(Boolean))].map(x => `<option value="${esc(x)}">`).join("");
  renderGrid(); renderPanel();
}
function renderGrid(){
  const q = $("q").value.trim().toLowerCase(), c = $("cat").value, s = $("sort").value;
  const list = items.filter(p => (!q || [p.name, p.sku, p.color, p.size].some(x => x.toLowerCase().includes(q))) && (!c || p.cat === c) && (!statusF || state(p) === statusF));
  list.sort((a, b) => s === "low" ? rank[state(a)] - rank[state(b)] || a.qty - b.qty : s === "price" ? b.price - a.price : s === "value" ? b.qty * b.price - a.qty * a.price : a.name.localeCompare(b.name, "es"));
  $("grid").innerHTML = list.map(p => {
    const st = state(p), cap = Math.max(p.min * 2, p.qty, 1), nm = esc(p.name), t = tone(p.color);
    return `<article class="card ${st}">
      <div class="pan${t ? "" : " none"}" style="--sw:${t || "transparent"}"><span class="badge ${st}">${label[st]}</span><i role="img" aria-label="${p.color ? "Tono " + esc(p.color) : "Sin tono"}"></i></div>
      <div class="card-b">
        <p class="cat">${esc(p.cat)}${p.size ? " · " + esc(p.size) : ""}</p>
        <h3>${nm}</h3>
        <p class="meta">${[p.color, p.sku || "Sin SKU", p.supplier].filter(Boolean).map(esc).join(" · ")}</p>
        <div class="lvl"><div class="gauge" role="img" aria-label="${p.qty} en bodega, mínimo ${p.min}"><i class="${st}" style="--w:${Math.min(100, p.qty / cap * 100)}%"></i><u style="left:${Math.min(100, p.min / cap * 100)}%"></u></div><span><b>${p.qty}</b> uds · mín. ${p.min}</span></div>
        <div class="price"><b>${money(p.price)}</b><span>${money(p.qty * p.price)} en stock</span></div>
      </div>
      <div class="card-f">
        <button class="btn sm" data-a="in" data-id="${p.id}" aria-label="Registrar entrada de ${nm}">${icon("plus")}Entrada</button>
        <button class="btn sm" data-a="out" data-id="${p.id}" aria-label="Registrar salida de ${nm}">${icon("minus")}Salida</button>
        <span class="sp"></span>
        <button class="icon-btn" data-a="edit" data-id="${p.id}" aria-label="Editar ${nm}">${icon("edit")}</button>
        ${isAdmin() ? `<button class="icon-btn danger" data-a="del" data-id="${p.id}" aria-label="Eliminar ${nm}">${icon("trash")}</button>` : ""}
      </div></article>`;
  }).join("");
  $("empty").hidden = list.length > 0;
}
function renderPanel(){
  const low = items.filter(p => state(p) !== "ok").length;
  tween("k-value", items.reduce((a, p) => a + p.qty * p.price, 0), money);
  tween("k-count", items.length); tween("k-units", items.reduce((a, p) => a + p.qty, 0)); tween("k-low", low);
  $("k-low-box").classList.toggle("alert", low > 0);
  const recs = items.filter(p => p.suggest > 0).sort((a, b) => (a.days_left ?? 1e9) - (b.days_left ?? 1e9));
  $("recs-list").innerHTML = recs.length ? recs.map(p => {
    const why = p.days_left === null ? "Sin ventas en los últimos 30 días." : p.days_left <= 0 ? "Ya se agotó." : `Alcanza para unos ${p.days_left} días al ritmo de ${p.daily} por día.`;
    return `<li class="row"><span class="dot" style="--sw:${tone(p.color) || "var(--line)"}"></span><div class="t"><b>${esc(p.name)}</b><span>${p.supplier ? esc(p.supplier) + ". " : ""}${why}</span></div><span class="pill">Pedir ${p.suggest}</span></li>`;
  }).join("") : '<li class="mv-empty">Todo en orden: nada por reponer por ahora.</li>';
  const by = {}; items.forEach(p => by[p.cat] = (by[p.cat] || 0) + p.qty);
  const rows = Object.entries(by).sort((a, b) => b[1] - a[1]), max = Math.max(1, ...rows.map(r => r[1]));
  $("cats-list").innerHTML = rows.map(([k, n]) => `<li><span>${esc(k)}</span><div class="bar"><i style="--w:${n / max * 100}%"></i></div><b>${n}</b></li>`).join("");
}

/* Filtros de productos */
["q", "cat", "sort"].forEach(id => $(id).addEventListener("input", renderGrid));
$("seg").addEventListener("click", e => {
  const b = e.target.closest("button[data-s]"); if (!b) return;
  statusF = b.dataset.s; $("seg").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b))); renderGrid();
});

/* ---------- Producto: agregar, editar, eliminar ---------- */
function openForm(p){
  editId = p ? p.id : null; $("dtitle").textContent = p ? "Editar producto" : "Agregar producto";
  $("f-name").value = p?.name ?? ""; $("f-sku").value = p?.sku ?? ""; $("f-cat").value = p?.cat ?? ""; $("f-sup").value = p?.supplier ?? "";
  $("f-size").value = p?.size ?? ""; $("f-color").value = p?.color ?? ""; $("f-qty").value = p?.qty ?? 0; $("f-min").value = p?.min ?? 5; $("f-price").value = p?.price ?? 0;
  openDlg($("dlg")); $("f-name").focus();
}
$("add").onclick = () => openForm();
$("cancel").onclick = () => closeDlg($("dlg"));
$("form").addEventListener("submit", async e => {
  e.preventDefault();
  const data = {name:$("f-name").value.trim(), sku:$("f-sku").value.trim(), cat:$("f-cat").value.trim() || "General", supplier:$("f-sup").value.trim(), size:$("f-size").value.trim(), color:$("f-color").value.trim(),
    qty:Math.max(0, Math.floor(+$("f-qty").value)), min:Math.max(0, Math.floor(+$("f-min").value)), price:Math.max(0, +$("f-price").value)};
  if (!data.name) return;
  try { await api("save", {...data, id:editId}); } catch (err) { return toast(err.message); }
  toast(editId ? "Producto actualizado" : "Producto agregado"); closeDlg($("dlg")); load();
});
$("grid").addEventListener("click", e => {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  const p = items.find(x => String(x.id) === b.dataset.id); if (!p) return;
  const a = b.dataset.a;
  if (a === "edit") return openForm(p);
  if (a === "in" || a === "out") return openMove(p, a === "in" ? "entrada" : "salida");
  delId = p.id; $("del-text").textContent = `“${p.name}” saldrá del inventario. Su historial de movimientos se conserva.`; openDlg($("del"));
});
$("del-no").onclick = () => closeDlg($("del"));
$("del-yes").onclick = async () => {
  try { await api("delete", {id:delId}); } catch (err) { return toast(err.message); }
  closeDlg($("del")); load(); toast("Producto eliminado");
};

/* ---------- Entradas y salidas ---------- */
const mvType = () => document.querySelector('input[name="m-type"]:checked').value;
function mvSync(){
  const p = items.find(x => String(x.id) === $("m-prod").value), ent = mvType() === "entrada";
  $("m-hint").textContent = p ? `En bodega: ${p.qty} uds` : "";
  ent || !p ? $("m-qty").removeAttribute("max") : $("m-qty").setAttribute("max", p.qty);
  $("mv-go").textContent = ent ? "Registrar entrada" : "Registrar salida";
  $("m-note").placeholder = ent ? "Compra a proveedor, devolución…" : "Venta, muestra, producto dañado…";
}
function openMove(p, type = "entrada"){
  if (!items.length) return toast("Primero agrega un producto");
  $("m-prod").innerHTML = [...items].sort((a, b) => a.name.localeCompare(b.name, "es")).map(x => `<option value="${x.id}">${esc(x.name)}${x.color ? " · " + esc(x.color) : ""}</option>`).join("");
  $("m-prod").value = (p || items[0]).id; document.querySelector(`input[name="m-type"][value="${type}"]`).checked = true;
  $("m-qty").value = 1; $("m-note").value = ""; mvSync(); openDlg($("mv")); $("m-qty").select();
}
$("m-prod").onchange = mvSync; document.querySelectorAll('input[name="m-type"]').forEach(r => r.onchange = mvSync);
$("quick").onclick = $("mv-new").onclick = () => openMove(null);
$("mv-cancel").onclick = () => closeDlg($("mv"));
$("mv-form").addEventListener("submit", async e => {
  e.preventDefault();
  const q = Math.floor(+$("m-qty").value), type = mvType(), p = items.find(x => String(x.id) === $("m-prod").value);
  if (!p || !(q >= 1)) return;
  if (type === "salida" && q > p.qty) return toast(`Solo hay ${p.qty} unidades de “${p.name}”`);
  try { await api("move", {id:p.id, tipo:type, cantidad:q, nota:$("m-note").value.trim()}); } catch (err) { return toast(err.message); }
  toast(type === "entrada" ? `Entrada registrada: +${q} de ${p.name}` : `Salida registrada: −${q} de ${p.name}`);
  closeDlg($("mv")); await load();
  if (view === "movimientos") loadHistory(); if (view === "panel") loadRecent();
});

/* ---------- Historial ---------- */
const mvLabel = {entrada:"Entrada", salida:"Salida", ajuste:"Ajuste"}, mvCls = {entrada:"ok", salida:"out", ajuste:"warn"};
const mvRow = m => {
  const n = m.type === "salida" ? "−" + m.qty : m.qty < 0 ? "−" + Math.abs(m.qty) : "+" + Math.abs(m.qty);
  return `<li class="row mv"><span class="badge ${mvCls[m.type]}">${mvLabel[m.type]}</span><div class="t"><b>${esc(m.product)}</b><span>${[m.note, m.user].filter(Boolean).map(esc).join(" · ")}</span></div><div class="mv-r"><b>${n}</b><time>${fmtDate(m.date)}</time></div></li>`;
};
async function loadHistory(){
  try { const rows = await api("history&t=" + histF); $("h-list").innerHTML = rows.length ? rows.map(mvRow).join("") : '<li class="mv-empty">Todavía no hay movimientos.</li>'; }
  catch (e) { if (!e.auth) $("h-list").innerHTML = `<li class="mv-empty">${esc(e.message)}</li>`; }
}
async function loadRecent(){
  try { const rows = await api("history&t="); $("recent-list").innerHTML = rows.length ? rows.slice(0, 6).map(mvRow).join("") : '<li class="mv-empty">Todavía no hay movimientos.</li>'; } catch {}
}
$("h-seg").addEventListener("click", e => {
  const b = e.target.closest("button[data-t]"); if (!b) return;
  histF = b.dataset.t; $("h-seg").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b))); loadHistory();
});

/* ---------- Usuarios (administrador) ---------- */
async function loadUsers(){
  try {
    users = await api("users");
    $("u-list").innerHTML = users.map(u => `<li class="row"><span class="avatar">${esc(u.name.trim()[0] || "?").toUpperCase()}</span><div class="t"><b>${esc(u.name)}</b><span>@${esc(u.user)} · ${u.role === "admin" ? "Administrador" : "Empleado"}</span></div>
      <span class="badge ${u.active ? "ok" : "bad"}">${u.active ? "Activo" : "Inactivo"}</span><button class="icon-btn" data-uid="${u.id}" aria-label="Editar a ${esc(u.name)}">${icon("edit")}</button></li>`).join("");
  } catch (e) { if (!e.auth) toast(e.message); }
}
function openUserForm(u){
  uEdit = u ? u.id : null; $("ud-title").textContent = u ? "Editar usuario" : "Nuevo usuario";
  $("u-name").value = u?.name ?? ""; $("u-user").value = u?.user ?? ""; $("u-pass").value = ""; $("u-pass").required = !u;
  $("u-pass").placeholder = u ? "Vacía para no cambiarla" : ""; $("u-role").value = u?.role ?? "empleado"; $("u-active").checked = u ? u.active : true;
  const me = u && u.id === user.id; $("u-role").disabled = me; $("u-active").disabled = me;
  openDlg($("ud")); $("u-name").focus();
}
$("u-new").onclick = () => openUserForm();
$("u-cancel").onclick = () => closeDlg($("ud"));
$("u-list").addEventListener("click", e => { const b = e.target.closest("button[data-uid]"); if (b) openUserForm(users.find(u => String(u.id) === b.dataset.uid)); });
$("u-form").addEventListener("submit", async e => {
  e.preventDefault();
  try { await api("user_save", {id:uEdit, name:$("u-name").value.trim(), user:$("u-user").value.trim(), password:$("u-pass").value, role:$("u-role").value, active:$("u-active").checked}); } catch (err) { return toast(err.message); }
  toast(uEdit ? "Usuario actualizado" : "Usuario creado"); closeDlg($("ud")); loadUsers();
});

/* ---------- Mi contraseña ---------- */
$("who").onclick = () => { $("pw-form").reset(); openDlg($("pw")); $("p-old").focus(); };
$("pw-cancel").onclick = () => closeDlg($("pw"));
$("pw-form").addEventListener("submit", async e => {
  e.preventDefault();
  try { await api("password", {actual:$("p-old").value, nueva:$("p-new").value}); } catch (err) { return toast(err.message); }
  toast("Contraseña actualizada"); closeDlg($("pw"));
});

boot();
