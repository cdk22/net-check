const $ = id => document.getElementById(id);
const start = $("start");
const historyKey = "netcheck-history-v1";
const SERVER = "https://net-check-server.c-dekervizic.workers.dev";
const DOWNLOAD_STREAMS = 4;
const UPLOAD_STREAMS = 3;
const TEST_MS = 4000;
const LATENCY_SAMPLES = 5;
const DOWNLOAD_GRACE_MS = 1500;
const UPLOAD_GRACE_MS = 4000;

let running = false;

function setProgress(progress, label) {
  $("progressBar").style.width = `${Math.max(0, Math.min(100, progress))}%`;
  $("phase").textContent = label;
}

function fmt(value) {
  return Number.isFinite(value)
    ? (value < 10 ? value.toFixed(2) : value.toFixed(1))
    : "—";
}

function loadHistory() {
  let items = [];
  try {
    items = JSON.parse(localStorage.getItem(historyKey) || "[]");
  } catch {}

  const history = $("history");
  history.replaceChildren();
  if (!items.length) {
    history.textContent = "Aucun test enregistré.";
    history.className = "history-empty";
    return;
  }

  history.className = "";
  items.slice(0, 5).forEach(item => {
    const row = document.createElement("div");
    row.className = "history-item";
    const left = document.createElement("div");
    const date = document.createElement("small");
    date.textContent = item.date;
    const label = document.createElement("strong");
    label.textContent = `${item.down} Mbps ↓ · ${item.up} Mbps ↑`;
    left.append(label, date);
    const ping = document.createElement("strong");
    ping.textContent = `${item.ping} ms`;
    row.append(left, ping);
    history.append(row);
  });
}

function requestId() {
  return globalThis.crypto?.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;
}

function randomData(bytes) {
  const data = new Uint8Array(bytes);
  for (let offset = 0; offset < bytes; offset += 65536) {
    crypto.getRandomValues(data.subarray(offset, Math.min(offset + 65536, bytes)));
  }
  return data;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function pingRequest(timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const response = await fetch(`${SERVER}/ping?nc=${requestId()}`, {
      signal: controller.signal,
      cache: "no-store"
    });
    if (!response.ok) throw new Error(`Ping HTTP ${response.status}`);
    await response.arrayBuffer();
    return performance.now() - started;
  } finally {
    clearTimeout(timer);
  }
}

async function latencyTest() {
  // Une requête d’échauffement ouvre la connexion; elle n’entre pas dans le résultat.
  await pingRequest();
  const samples = [];
  for (let i = 0; i < LATENCY_SAMPLES; i++) {
    samples.push(await pingRequest());
    setProgress(2 + ((i + 1) / LATENCY_SAMPLES) * 10, "Mesure de la latence HTTP…");
  }
  const changes = samples.slice(1).map((value, i) => Math.abs(value - samples[i]));
  return {
    ping: median(samples),
    jitter: changes.length ? median(changes) : 0
  };
}

function errorText(error) {
  if (error?.name === "AbortError") return "Délai dépassé pendant la mesure.";
  return error?.message || "Erreur réseau inconnue.";
}

async function downloadWorker(index, deadline, counter, controllers) {
  while (performance.now() < deadline) {
    const controller = new AbortController();
    controllers.add(controller);
    const timeoutMs = Math.max(
      1000,
      deadline - performance.now() + DOWNLOAD_GRACE_MS
    );
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(
        `${SERVER}/download?bytes=16000000&nc=${Date.now()}-${index}-${requestId()}`,
        { signal: controller.signal, cache: "no-store" }
      );
      if (!response.ok) {
        throw new Error(`Téléchargement HTTP ${response.status}.`);
      }
      if (!response.body) {
        throw new Error("Le Worker n’a pas fourni de flux de téléchargement.");
      }

      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          counter.bytes += value.byteLength;
          if (performance.now() >= deadline) {
            await reader.cancel().catch(() => {});
            return;
          }
        }
      } finally {
        reader.releaseLock();
      }
    } catch (error) {
      // L’annulation à la fin de la fenêtre est normale; une panne avant celle-ci ne l’est pas.
      if (performance.now() >= deadline) return;
      throw new Error(`Téléchargement interrompu : ${errorText(error)}`);
    } finally {
      clearTimeout(timer);
      controllers.delete(controller);
      controller.abort();
    }
  }
}

async function downloadTest() {
  const counter = { bytes: 0 };
  const controllers = new Set();
  const started = performance.now();
  const deadline = started + TEST_MS;
  setProgress(12, `Téléchargement parallèle (${DOWNLOAD_STREAMS} flux)…`);

  const tasks = Array.from(
    { length: DOWNLOAD_STREAMS },
    (_, index) => downloadWorker(index, deadline, counter, controllers)
  );

  const timer = setInterval(() => {
    const elapsed = Math.max(0.1, (performance.now() - started) / 1000);
    const liveMbps = counter.bytes * 8 / elapsed / 1e6;
    $("download").textContent = fmt(liveMbps);
    const progress = 12 + Math.min(1, (performance.now() - started) / TEST_MS) * 38;
    setProgress(progress, `Téléchargement parallèle… ${DOWNLOAD_STREAMS} flux`);
  }, 250);

  try {
    await Promise.all(tasks);
  } finally {
    clearInterval(timer);
    controllers.forEach(controller => controller.abort());
  }

  const seconds = (performance.now() - started) / 1000;
  if (!counter.bytes || seconds < 1) {
    throw new Error("Aucune donnée de téléchargement reçue.");
  }
  return counter.bytes * 8 / seconds / 1e6;
}

async function uploadWorker(index, deadline, counter, controllers) {
  while (performance.now() < deadline) {
    const bytes = 1_000_000;
    const payload = randomData(bytes);
    const controller = new AbortController();
    controllers.add(controller);
    const timeoutMs = Math.max(
      1000,
      deadline - performance.now() + UPLOAD_GRACE_MS
    );
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(
        `${SERVER}/upload?nc=${Date.now()}-${index}-${requestId()}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: payload,
          signal: controller.signal,
          cache: "no-store"
        }
      );
      if (!response.ok) throw new Error(`Envoi HTTP ${response.status}.`);
      const result = await response.json();
      if (result.received !== bytes) {
        throw new Error("Le Worker n’a pas confirmé tous les octets envoyés.");
      }
      counter.bytes += bytes;
    } catch (error) {
      if (performance.now() >= deadline) return;
      throw new Error(`Envoi interrompu : ${errorText(error)}`);
    } finally {
      clearTimeout(timer);
      controllers.delete(controller);
      controller.abort();
    }
  }
}

async function uploadTest() {
  const counter = { bytes: 0 };
  const controllers = new Set();
  const started = performance.now();
  const deadline = started + TEST_MS;
  setProgress(50, `Envoi parallèle (${UPLOAD_STREAMS} flux)…`);

  const tasks = Array.from(
    { length: UPLOAD_STREAMS },
    (_, index) => uploadWorker(index, deadline, counter, controllers)
  );

  const timer = setInterval(() => {
    const elapsed = Math.max(0.1, (performance.now() - started) / 1000);
    const liveMbps = counter.bytes * 8 / elapsed / 1e6;
    $("upload").textContent = fmt(liveMbps);
    const progress = 50 + Math.min(1, (performance.now() - started) / TEST_MS) * 45;
    setProgress(progress, `Envoi parallèle… ${UPLOAD_STREAMS} flux`);
  }, 250);

  try {
    await Promise.all(tasks);
  } finally {
    clearInterval(timer);
    controllers.forEach(controller => controller.abort());
  }

  const seconds = (performance.now() - started) / 1000;
  if (!counter.bytes || seconds < 1) {
    throw new Error("Aucune donnée d’envoi confirmée par le Worker.");
  }
  return counter.bytes * 8 / seconds / 1e6;
}

async function runTest() {
  if (running) return;
  running = true;
  start.disabled = true;
  start.textContent = "TEST EN COURS…";
  $("status").textContent = "Connexion au serveur…";
  ["download", "upload", "ping", "jitter"].forEach(id => {
    $(id).textContent = "—";
  });
  setProgress(0, "Connexion au serveur de test…");

  try {
    const latency = await latencyTest();
    $("ping").textContent = fmt(latency.ping);
    $("jitter").textContent = fmt(latency.jitter);

    const down = await downloadTest();
    $("download").textContent = fmt(down);

    const up = await uploadTest();
    $("upload").textContent = fmt(up);

    setProgress(100, "Test terminé.");
    $("status").textContent = "Test terminé avec succès";

    const item = {
      down: fmt(down),
      up: fmt(up),
      ping: fmt(latency.ping),
      jitter: fmt(latency.jitter),
      date: new Date().toLocaleString("fr-FR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      })
    };

    let items = [];
    try {
      items = JSON.parse(localStorage.getItem(historyKey) || "[]");
    } catch {}
    try {
      localStorage.setItem(historyKey, JSON.stringify([item, ...items].slice(0, 20)));
    } catch {}
    loadHistory();
  } catch (error) {
    console.error(error);
    $("status").textContent = "Test interrompu";
    setProgress(0, errorText(error));
  } finally {
    running = false;
    start.disabled = false;
    start.innerHTML = 'RELANCER LE SPEEDTEST <span>→</span>';
  }
}

start.addEventListener("click", runTest);

$("clear").addEventListener("click", () => {
  localStorage.removeItem(historyKey);
  loadHistory();
});

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

loadHistory();
