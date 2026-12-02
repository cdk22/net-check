const $ = id => document.getElementById(id);
const start = $("start");
const historyKey = "netcheck-history-v1";
let running = false;

function setProgress(p, label) {
  $("progressBar").style.width = `${p}%`;
  $("phase").textContent = label;
}
function fmt(n) { return Number.isFinite(n) ? (n < 10 ? n.toFixed(2) : n.toFixed(1)) : "—"; }
function loadHistory() {
  let items = [];
  try { items = JSON.parse(localStorage.getItem(historyKey) || "[]"); } catch {}
  $("history").innerHTML = "";
  if (!items.length) { $("history").textContent = "Aucun test enregistré."; $("history").className = "history-empty"; return; }
  $("history").className = "";
  items.slice(0,5).forEach(item => {
    const row = document.createElement("div"); row.className = "history-item";
    const left = document.createElement("div");
    const date = document.createElement("small"); date.textContent = item.date;
    const label = document.createElement("strong"); label.textContent = `${item.down} Mbps ↓  ·  ${item.up} Mbps ↑`;
    left.append(label,date);
    const ping = document.createElement("strong"); ping.textContent = `${item.ping} ms`;
    row.append(left,ping); $("history").append(row);
  });
}
async function timedFetch(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try { return await fetch(url, {...options, signal: controller.signal, cache:"no-store", mode:"cors"}); }
  finally { clearTimeout(timer); }
}
async function latencyTest() {
  const values = [];
  for (let i=0;i<8;i++) {
    const t = performance.now();
    const response = await timedFetch(`https://speed.cloudflare.com/__down?bytes=0?nc=${Date.now()}-${i}`);
    if (!response.ok) throw new Error("Serveur de test momentanément indisponible.");
    await response.text();
    values.push(performance.now()-t);
    setProgress(5+i*2, "Mesure de la latence…");
  }
  const sorted = [...values].sort((a,b)=>a-b);
  const ping = sorted[Math.floor(sorted.length/2)];
  const diffs = values.slice(1).map((v,i)=>Math.abs(v-values[i]));
  const jitter = diffs.reduce((a,b)=>a+b,0)/diffs.length;
  return {ping,jitter};
}
async function downloadTest() {
  const sizes = [8_000_000, 20_000_000, 35_000_000];
  const samples = [];
  for (let i=0;i<sizes.length;i++) {
    const bytes = sizes[i], t = performance.now();
    const response = await timedFetch(`https://speed.cloudflare.com/__down?bytes=${bytes}&nc=${Date.now()}`, {method:"GET"});
    if (!response.ok) throw new Error("Échec du test descendant.");
    const data = await response.arrayBuffer();
    const seconds = (performance.now()-t)/1000;
    samples.push((data.byteLength*8/seconds)/1e6);
    setProgress(25+(i+1)*15, "Mesure du débit descendant…");
  }
  return samples[samples.length-1];
}
async function uploadTest() {
  const sizes = [2_000_000, 5_000_000, 8_000_000];
  const samples = [];
  for (let i=0;i<sizes.length;i++) {
    const bytes = sizes[i], payload = new Uint8Array(bytes);
    crypto.getRandomValues(payload.subarray(0, Math.min(bytes, 65536)));
    // Fill the remainder with non-compressible pseudo-random data.
    for(let p=65536;p<bytes;p+=65536) crypto.getRandomValues(payload.subarray(p,Math.min(p+65536,bytes)));
    const t = performance.now();
    const response = await timedFetch(`https://speed.cloudflare.com/__up?nc=${Date.now()}`, {
      method:"POST", headers:{"Content-Type":"application/octet-stream"}, body:payload
    });
    if (!response.ok) throw new Error("Échec du test montant.");
    await response.arrayBuffer();
    const seconds = (performance.now()-t)/1000;
    samples.push((bytes*8/seconds)/1e6);
    setProgress(70+(i+1)*9, "Mesure du débit montant…");
  }
  return samples[samples.length-1];
}
async function runTest() {
  if (running) return;
  running = true; start.disabled = true; start.textContent = "TEST EN COURS…";
  $("status").textContent = "Connexion au serveur…";
  ["download","upload","ping","jitter"].forEach(id => $(id).textContent="—");
  try {
    const latency = await latencyTest();
    $("ping").textContent = fmt(latency.ping);
    $("jitter").textContent = fmt(latency.jitter);
    const down = await downloadTest();
    $("download").textContent = fmt(down);
    const up = await uploadTest();
    $("upload").textContent = fmt(up);
    setProgress(100,"Test terminé.");
    $("status").textContent = "Test terminé avec succès";
    const item = {down:fmt(down),up:fmt(up),ping:fmt(latency.ping),date:new Date().toLocaleString("fr-FR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})};
    let items=[]; try{items=JSON.parse(localStorage.getItem(historyKey)||"[]")}catch{}
    localStorage.setItem(historyKey,JSON.stringify([item,...items].slice(0,20)));
    loadHistory();
  } catch (error) {
    $("status").textContent = "Test interrompu";
    setProgress(0,error.name==="AbortError"?"Délai dépassé. Réessaie avec une connexion stable.":(error.message||"Erreur réseau."));
  } finally {
    running=false; start.disabled=false; start.innerHTML='RELANCER LE SPEEDTEST <span>→</span>';
  }
}
start.addEventListener("click",runTest);
$("clear").addEventListener("click",()=>{localStorage.removeItem(historyKey);loadHistory()});
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
}
loadHistory();
