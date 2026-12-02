const $ = id => document.getElementById(id);
const start = $("start");
const historyKey = "netcheck-history-v1";
const SERVER = "https://net-check-server.c-dekervizic.workers.dev";
const DOWNLOAD_STREAMS = 4;
const UPLOAD_STREAMS = 3;
const TEST_MS = 8000;
const LATENCY_SAMPLES = 15;

let running = false;

function setProgress(p, label) {
  $("progressBar").style.width = `${p}%`;
  $("phase").textContent = label;
}

function fmt(n) {
  return Number.isFinite(n)
    ? (n < 10 ? n.toFixed(2) : n.toFixed(1))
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

function fetchTimed(url, options = {}, timeout = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  return fetch(url, {
    ...options,
    signal: controller.signal,
    cache: "no-store"
  }).finally(() => clearTimeout(timer));
}

function randomData(bytes) {
  const data = new Uint8Array(bytes);

  for (let i = 0; i < bytes; i += 65536) {
    crypto.getRandomValues(
      data.subarray(i, Math.min(i + 65536, bytes))
    );
  }

  return data;
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(
    sorted.length - 1,
    Math.floor((sorted.length - 1) * p)
  )];
}

async function latencyTest() {
  const values = [];

  for (let i = 0; i < LATENCY_SAMPLES; i++) {
    const t = performance.now();
    const id = crypto.randomUUID?.() || `${Date.now()}-${i}`;

    const response = await fetchTimed(
      `${SERVER}/ping?nc=${id}`,
      {},
      10000
    );

    if (!response.ok) {
      throw new Error("Erreur serveur pendant le test ping.");
    }

    await response.arrayBuffer();
    values.push(performance.now() - t);

    setProgress(
      3 + ((i + 1) / LATENCY_SAMPLES) * 12,
      "Mesure de la latence…"
    );
  }

  const deltas = values.slice(1).map(
    (value, i) => Math.abs(value - values[i])
  );

  return {
    ping: percentile(values, 0.5),
    jitter: percentile(deltas, 0.5),
    latencyP95: percentile(values, 0.95)
  };
}

async function downloadWorker(index, deadline, counter) {
  while (performance.now() < deadline) {
    const remaining = Math.max(
      1000,
      deadline - performance.now() + 3000
    );

    const response = await fetchTimed(
      `${SERVER}/download?bytes=16000000&nc=${Date.now()}-${index}-${Math.random()}`,
      {},
      remaining
    );

    if (!response.ok || !response.body) {
      throw new Error("Échec du test descendant.");
    }

    const reader = response.body.getReader();

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        counter.bytes += value.byteLength;

        if (performance.now() >= deadline) {
          await reader.cancel();
          break;
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}

async function downloadTest() {
  const counter = { bytes: 0 };
  const startAt = performance.now();
  const deadline = startAt + TEST_MS;

  setProgress(
    18,
    `Téléchargement parallèle (${DOWNLOAD_STREAMS} flux)…`
  );

  const tasks = Array.from(
    { length: DOWNLOAD_STREAMS },
    (_, index) => downloadWorker(index, deadline, counter)
  );

  const timer = setInterval(() => {
    const progress = Math.min(
      42,
      18 + ((performance.now() - startAt) / TEST_MS) * 24
    );

    setProgress(
      progress,
      `Téléchargement parallèle… ${DOWNLOAD_STREAMS} flux`
    );
  }, 250);

  try {
    await Promise.all(tasks);
  } finally {
    clearInterval(timer);
  }

  const seconds = (performance.now() - startAt) / 1000;

  if (!counter.bytes || seconds < 1) {
    throw new Error("Mesure de téléchargement trop courte.");
  }

  return (counter.bytes * 8) / seconds / 1e6;
}

async function uploadWorker(index, deadline, counter) {
  while (performance.now() < deadline) {
    const bytes = 2_000_000;
    const payload = randomData(bytes);

    const response = await fetchTimed(
      `${SERVER}/upload?nc=${Date.now()}-${index}-${Math.random()}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream"
        },
        body: payload
      },
      60000
    );

    if (!response.ok) {
      throw new Error(`Échec de l’envoi (HTTP ${response.status}).`);
    }

    const result = await response.json();

    if (result.received !== bytes) {
      throw new Error(
        "Le Worker n’a pas confirmé tous les octets envoyés."
      );
    }

    counter.bytes += bytes;
  }
}

async function uploadTest() {
  const counter = { bytes: 0 };
  const startAt = performance.now();
  const deadline = startAt + TEST_MS;

  setProgress(
    55,
    `Envoi parallèle (${UPLOAD_STREAMS} flux)…`
  );

  const tasks = Array.from(
    { length: UPLOAD_STREAMS },
    (_, index) => uploadWorker(index, deadline, counter)
  );

  const timer = setInterval(() => {
    const progress = Math.min(
      88,
      55 + ((performance.now() - startAt) / TEST_MS) * 33
    );

    setProgress(
      progress,
      `Envoi parallèle… ${UPLOAD_STREAMS} flux`
    );
  }, 250);

  try {
    await Promise.all(tasks);
  } finally {
    clearInterval(timer);
  }

  const seconds = (performance.now() - startAt) / 1000;

  if (!counter.bytes || seconds < 1) {
    throw new Error("Mesure d’envoi trop courte.");
  }

  return (counter.bytes * 8) / seconds / 1e6;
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
    const check = await fetchTimed(
      `${SERVER}/ping?nc=${Date.now()}`,
      {},
      10000
    );

    if (!check.ok) {
      throw new Error("Serveur de test inaccessible.");
    }

    await check.arrayBuffer();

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
      localStorage.setItem(
        historyKey,
        JSON.stringify([item, ...items].slice(0, 20))
      );
    } catch {}

    loadHistory();
  } catch (error) {
    console.error(error);
    $("status").textContent = "Test interrompu";

    setProgress(
      0,
      error.name === "AbortError"
        ? "Délai dépassé. Réessaie."
        : error.message || "Erreur réseau."
    );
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
