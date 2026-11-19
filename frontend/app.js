"use strict";

const ZONA = "America/Bogota";
const MAX_HORAS = 72;           // coincide con MAX_HORAS_PREDICCION de la API
const REFRESCO_MS = 5 * 60 * 1000;

const $ = (id) => document.getElementById(id);
const estado = { horas: 12, historia: 48, confianza: 0.95, datos: null, grafica: null, timer: null, cargando: false };

/* ---------- Formato (hora de Colombia) ---------- */
const fHora = new Intl.DateTimeFormat("es-CO", { timeZone: ZONA, hour: "numeric", minute: "2-digit", hour12: true });
const fDia = new Intl.DateTimeFormat("es-CO", { timeZone: ZONA, weekday: "short", day: "numeric", month: "short" });
const fClave = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" });
const fNum = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 });
const fNumSigno = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1, signDisplay: "exceptZero" });

const aFecha = (iso) => new Date(iso);
const hora = (iso) => fHora.format(aFecha(iso)).replace(/\s/g, " ").replace("a. m.", "a. m.").replace("p. m.", "p. m.");
const dia = (iso) => fDia.format(aFecha(iso)).replace(".", "");
const num = (v) => fNum.format(v);

function haceCuanto(iso) {
  const min = Math.round((Date.now() - aFecha(iso).getTime()) / 60000);
  if (min < 1) return "justo ahora";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.floor(h / 24)} días`;
}

/* ---------- Estado de la UI ---------- */
function mostrarError(titulo, detalle) {
  $("alerta-titulo").textContent = titulo;
  $("alerta-detalle").textContent = detalle;
  $("alerta").hidden = false;
}
const ocultarError = () => { $("alerta").hidden = true; };

function setCargando(v) {
  estado.cargando = v;
  $("cargando").classList.toggle("oculto", !v);
  $("btn-refrescar").classList.toggle("girando", v);
}

async function api(ruta) {
  let resp;
  try {
    resp = await fetch(ruta, { headers: { Accept: "application/json" } });
  } catch (e) {
    throw new Error("No hay conexión con el servidor. Verifica que la API esté en ejecución.");
  }
  let cuerpo = null;
  try { cuerpo = await resp.json(); } catch { /* sin JSON */ }
  if (!resp.ok) {
    let d = cuerpo && cuerpo.detail;
    if (Array.isArray(d)) d = d.map((x) => x.msg).join("; ");
    const e = new Error(d || `La API respondió con el código ${resp.status}.`);
    e.status = resp.status;
    throw e;
  }
  return cuerpo;
}

/* ---------- Carga principal ---------- */
async function cargar() {
  if (estado.cargando) return;
  setCargando(true);
  try {
    const url = `/api/prediccion?horas=${estado.horas}&historia=${estado.historia}&confianza=${estado.confianza}`;
    const datos = await api(url);
    estado.datos = datos;
    ocultarError();
    pintarKpis(datos);
    pintarGrafica(datos);
    pintarTabla(datos);
    $("subtitulo").textContent =
      `Pronóstico de las próximas ${datos.prediccion.length} h · actualizado ${new Intl.DateTimeFormat("es-CO", { timeZone: ZONA, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date())}`;
    $("leyenda-conf").textContent = `IC ${Math.round(datos.confianza * 100)} %`;
  } catch (e) {
    const titulos = { 503: "Servicio no disponible", 502: "Error consultando InfluxDB", 404: "Sin datos", 422: "Parámetros no válidos" };
    mostrarError(titulos[e.status] || "No se pudo obtener el pronóstico", e.message);
    $("subtitulo").textContent = "Sin conexión con el pronóstico";
  } finally {
    setCargando(false);
  }
}

async function cargarSalud() {
  const chip = $("chip-salud");
  try {
    const s = await api("/api/salud");
    chip.className = "chip " + (!s.modelo_cargado ? "error" : s.modo_demo ? "demo" : "ok");
    chip.lastElementChild.textContent = !s.modelo_cargado ? "Sin modelo" : s.modo_demo ? "Modo demo" : "Servicio activo";
    if (s.field) {
      $("subtitulo").dataset.serie = s.field;
    }
    $("pie-servidor").textContent = s.atendido_por ? `· atendido por ${s.atendido_por}` : "";
    chip.title = `Modelo cargado: ${s.modelo_cargado ? "sí" : "no"} · InfluxDB configurado: ${s.influx_configurado ? "sí" : "no"}`;
  } catch {
    chip.className = "chip error";
    chip.lastElementChild.textContent = "Sin conexión";
  }
}

async function cargarModelo() {
  const caja = $("modelo");
  try {
    const m = await api("/api/modelo");
    const fmt = (a) => (a ? `(${a.join(", ")})` : "—");
    const t = m.metricas_test, ing = m.metricas_ingenua;
    let metricas = "";
    if (t && ing && ing.MAE) {
      const mejora = (1 - t.MAE / ing.MAE) * 100;
      const max = Math.max(t.MAE, ing.MAE);
      metricas = `
        <div class="metricas">
          <h3>Error en el conjunto de prueba (MAE)</h3>
          <div class="met-fila">
            <div><span>SARIMA</span><b>${num(t.MAE)}</b></div>
            <div class="met-barra"><i class="met-sarima" style="width:${(t.MAE / max) * 100}%"></i></div>
          </div>
          <div class="met-fila">
            <div><span>Línea base ingenua</span><b>${num(ing.MAE)}</b></div>
            <div class="met-barra"><i class="met-ing" style="width:${(ing.MAE / max) * 100}%"></i></div>
          </div>
          <span class="mejora ${mejora < 0 ? "peor" : ""}">${mejora >= 0 ? "▼" : "▲"} ${num(Math.abs(mejora))} % ${mejora >= 0 ? "menos" : "más"} error que la base</span>
        </div>`;
    }
    const filas = [
      ["Serie", [m.measurement, m.field].filter(Boolean).join(" · ") || "—"],
      ["Orden (p,d,q)", fmt(m.order)],
      ["Estacional (P,D,Q,s)", fmt(m.seasonal_order)],
      ["Observaciones", m.n_observaciones ?? "—"],
      ["RMSE", t ? num(t.RMSE) : "—"],
      ["MAPE", t ? `${num(t["MAPE_%"])} %` : "—"],
      ["Entrenado", m.entrenado_en || "—"],
    ];
    caja.innerHTML = `
      <div>
        <div class="modelo-nombre">SARIMA${fmt(m.order)}${fmt(m.seasonal_order)}</div>
        <div class="modelo-sub">Estacionalidad de ${m.seasonal_order ? m.seasonal_order[3] : "—"} horas</div>
      </div>
      <dl>${filas.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
      ${metricas}`;
    if (m.field) $("subtitulo").dataset.serie = m.field;
  } catch (e) {
    caja.innerHTML = `<p class="vacio">No se pudo leer el modelo: ${e.message}</p>`;
  }
}

/* ---------- KPIs ---------- */
function pintarKpis(d) {
  const p = d.prediccion;
  const ultimoReal = d.historico.length ? d.historico[d.historico.length - 1].valor : null;
  const prox = p[0];
  $("kpi-proxima").textContent = num(prox.prediccion);

  if (ultimoReal !== null) {
    const delta = prox.prediccion - ultimoReal;
    const el = $("kpi-proxima-pie");
    el.textContent = `${delta > 0 ? "▲" : delta < 0 ? "▼" : "■"} ${fNumSigno.format(delta)} vs. último dato · ${hora(prox.tiempo)}`;
    el.className = "kpi-pie " + (delta > 0 ? "sube" : delta < 0 ? "baja" : "");
  } else {
    $("kpi-proxima-pie").textContent = hora(prox.tiempo);
  }

  const max = p.reduce((a, b) => (b.prediccion > a.prediccion ? b : a));
  const min = p.reduce((a, b) => (b.prediccion < a.prediccion ? b : a));
  $("kpi-max").textContent = num(max.prediccion);
  $("kpi-max-pie").textContent = `${dia(max.tiempo)} · ${hora(max.tiempo)}`;
  $("kpi-min").textContent = num(min.prediccion);
  $("kpi-min-pie").textContent = `${dia(min.tiempo)} · ${hora(min.tiempo)}`;

  const prom = p.reduce((s, x) => s + x.prediccion, 0) / p.length;
  $("kpi-prom").textContent = num(prom);
  $("kpi-prom-pie").textContent = `${p.length} h pronosticadas`;

  $("kpi-ultimo").textContent = hora(d.ultima_observacion);
  const relleno = d.horas_rellenadas ? ` · ${d.horas_rellenadas} h rellenadas` : "";
  $("kpi-ultimo-pie").textContent = `${dia(d.ultima_observacion)} · ${haceCuanto(d.ultima_observacion)}${relleno}`;
}

/* ---------- Gráfica ---------- */
const pluginAhora = {
  id: "lineaAhora",
  afterDatasetsDraw(chart) {
    const idx = chart.$ultimoReal;
    if (idx == null) return;
    const { ctx, chartArea, scales } = chart;
    const x = scales.x.getPixelForValue(idx);
    const estilo = getComputedStyle(document.documentElement);
    ctx.save();
    ctx.strokeStyle = estilo.getPropertyValue("--texto-3").trim();
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(x, chartArea.top); ctx.lineTo(x, chartArea.bottom); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = estilo.getPropertyValue("--texto-2").trim();
    ctx.font = "500 11px Space Grotesk, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("último dato real →", x + 8, chartArea.top + 12);
    ctx.restore();
  },
};

function colores() {
  const s = getComputedStyle(document.documentElement);
  const g = (v) => s.getPropertyValue(v).trim();
  return { hist: g("--hist"), pred: g("--pred"), ic: g("--ic"), rejilla: g("--rejilla"), texto: g("--texto-2"), panel: g("--bg-2"), t1: g("--texto") };
}

function pintarGrafica(d) {
  const c = colores();
  const h = d.historico, p = d.prediccion;
  const etiquetas = [...h.map((x) => x.tiempo), ...p.map((x) => x.tiempo)];
  const nH = h.length;
  const vacio = (n) => Array(n).fill(null);

  const ultimo = nH ? h[nH - 1].valor : null;
  const hist = [...h.map((x) => x.valor), ...vacio(p.length)];
  // la predicción arranca en el último punto real para que las líneas se unan
  const pred = [...vacio(Math.max(nH - 1, 0)), ...(nH ? [ultimo] : []), ...p.map((x) => x.prediccion)];
  const inf = [...vacio(Math.max(nH - 1, 0)), ...(nH ? [ultimo] : []), ...p.map((x) => x.limite_inferior)];
  const sup = [...vacio(Math.max(nH - 1, 0)), ...(nH ? [ultimo] : []), ...p.map((x) => x.limite_superior)];

  const datasets = [
    { label: "Histórico", data: hist, borderColor: c.hist, backgroundColor: c.hist, borderWidth: 2.2, pointRadius: 0, pointHoverRadius: 5, tension: .25, order: 2 },
    { label: "Límite inferior", data: inf, borderColor: "transparent", backgroundColor: "transparent", pointRadius: 0, pointHoverRadius: 0, fill: false, order: 4 },
    { label: "Límite superior", data: sup, borderColor: "transparent", backgroundColor: c.ic, pointRadius: 0, pointHoverRadius: 0, fill: "-1", order: 4 },
    { label: "Pronóstico", data: pred, borderColor: c.pred, backgroundColor: c.pred, borderWidth: 2.6, borderDash: [7, 5], pointRadius: 0, pointHoverRadius: 5, tension: .25, order: 1 },
  ];

  const opciones = {
    responsive: true, maintainAspectRatio: false, animation: { duration: 500 },
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: c.panel, titleColor: c.t1, bodyColor: c.texto, borderColor: c.rejilla, borderWidth: 1, padding: 12, cornerRadius: 10,
        filter: (it) => it.dataset.label === "Histórico" || it.dataset.label === "Pronóstico",
        callbacks: {
          title: (it) => { const t = etiquetas[it[0].dataIndex]; return `${dia(t)} · ${hora(t)}`; },
          label: (it) => (it.parsed.y == null ? null : ` ${it.dataset.label}: ${num(it.parsed.y)}`),
          afterBody: (it) => {
            const i = it[0].dataIndex;
            if (i < nH || inf[i] == null) return "";
            return ` Rango ${Math.round(d.confianza * 100)} %: ${num(inf[i])} – ${num(sup[i])}`;
          },
        },
      },
    },
    scales: {
      x: {
        grid: { color: c.rejilla, drawTicks: false },
        border: { display: false },
        ticks: {
          color: c.texto, maxRotation: 0, autoSkip: true, maxTicksLimit: 9, padding: 8,
          callback(v) {
            const t = etiquetas[v];
            if (!t) return "";
            const nuevoDia = v === 0 || fClave.format(aFecha(t)) !== fClave.format(aFecha(etiquetas[v - 1]));
            return nuevoDia ? [hora(t), dia(t)] : hora(t);
          },
        },
      },
      y: { grid: { color: c.rejilla }, border: { display: false }, ticks: { color: c.texto, padding: 8, callback: (v) => num(v) }, grace: "8%" },
    },
  };

  if (estado.grafica) estado.grafica.destroy();
  estado.grafica = new Chart($("grafica"), { type: "line", data: { labels: etiquetas, datasets }, options: opciones, plugins: [pluginAhora] });
  estado.grafica.$ultimoReal = nH ? nH - 1 : null;
}

/* ---------- Tabla ---------- */
function pintarTabla(d) {
  const p = d.prediccion;
  const lo = Math.min(...p.map((x) => x.limite_inferior));
  const hi = Math.max(...p.map((x) => x.limite_superior));
  const span = hi - lo || 1;
  $("filas").innerHTML = p.map((x) => {
    const izq = ((x.limite_inferior - lo) / span) * 100;
    const ancho = ((x.limite_superior - x.limite_inferior) / span) * 100;
    const marca = ((x.prediccion - lo) / span) * 100;
    return `<tr>
      <td class="hora">${hora(x.tiempo)}<small>${dia(x.tiempo)}</small></td>
      <td class="num"><strong>${num(x.prediccion)}</strong></td>
      <td class="num">${num(x.limite_inferior)}</td>
      <td class="num">${num(x.limite_superior)}</td>
      <td><div class="barra-rango"><i style="left:${izq}%;width:${ancho}%"></i><b style="left:calc(${marca}% - 1px)"></b></div></td>
    </tr>`;
  }).join("");
}

function descargarCsv() {
  if (!estado.datos) return;
  const filas = ["hora_colombia,tiempo_utc,prediccion,limite_inferior,limite_superior"];
  estado.datos.prediccion.forEach((x) => {
    const local = new Intl.DateTimeFormat("sv-SE", { timeZone: ZONA, dateStyle: "short", timeStyle: "medium" }).format(aFecha(x.tiempo));
    filas.push([local, x.tiempo, x.prediccion, x.limite_inferior, x.limite_superior].join(","));
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([filas.join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = "pronostico.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------- Controles ---------- */
function fijarHoras(v, recargar = true) {
  estado.horas = Math.min(Math.max(+v, 1), MAX_HORAS);
  $("rango-horas").value = estado.horas;
  $("out-horas").textContent = `${estado.horas} h`;
  document.querySelectorAll("#seg-horas button").forEach((b) => b.classList.toggle("activo", +b.dataset.v === estado.horas));
  if (recargar) cargar();
}

function iniciarControles() {
  document.querySelectorAll("#seg-horas button").forEach((b) => b.addEventListener("click", () => fijarHoras(b.dataset.v)));

  let espera;
  $("rango-horas").addEventListener("input", (e) => {
    fijarHoras(e.target.value, false);
    clearTimeout(espera);
    espera = setTimeout(cargar, 350);
  });
  $("sel-historia").addEventListener("change", (e) => { estado.historia = +e.target.value; cargar(); });
  $("sel-conf").addEventListener("change", (e) => { estado.confianza = +e.target.value; cargar(); });
  $("btn-refrescar").addEventListener("click", () => { cargar(); cargarSalud(); });
  $("btn-reintentar").addEventListener("click", () => { cargar(); cargarSalud(); cargarModelo(); });
  $("btn-csv").addEventListener("click", descargarCsv);

  $("chk-auto").addEventListener("change", (e) => {
    clearInterval(estado.timer);
    if (e.target.checked) estado.timer = setInterval(cargar, REFRESCO_MS);
  });

  $("btn-tema").addEventListener("click", () => {
    const raiz = document.documentElement;
    const nuevo = raiz.dataset.tema === "claro" ? "oscuro" : "claro";
    raiz.dataset.tema = nuevo;
    try { localStorage.setItem("tema", nuevo); } catch { /* ignorar */ }
    if (estado.datos) pintarGrafica(estado.datos);
  });
}

function iniciarTema() {
  let t = null;
  try { t = localStorage.getItem("tema"); } catch { /* ignorar */ }
  if (!t) t = window.matchMedia("(prefers-color-scheme: light)").matches ? "claro" : "oscuro";
  document.documentElement.dataset.tema = t;
}

document.addEventListener("DOMContentLoaded", () => {
  iniciarTema();
  iniciarControles();
  cargarSalud();
  cargarModelo();
  // Chart.js se carga con "defer": ya está disponible aquí si el CDN respondió
  if (typeof Chart === "undefined") {
    setCargando(false);
    mostrarError("No se pudo cargar la librería de gráficas", "Chart.js viene de un CDN (jsdelivr). Revisa tu conexión a internet y recarga la página.");
    return;
  }
  cargar();
});
