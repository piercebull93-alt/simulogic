let k1Latched = false;
const canvas = document.getElementById("sim-canvas");
if (canvas) canvas.style.touchAction = "none";
const ctx = canvas ? canvas.getContext("2d") : null;
const statusBar = document.getElementById("status-bar");
const editBar = document.getElementById("edit-bar");

let isPlaying = false;
let wireMode = false;
let wireStartId = null;
let wireStartPort = null; // "top" | "bot"

function getPortLabel(comp, port) {
  if (!comp) return "";
  const defs = typeof getDefaultPins === "function" ? getDefaultPins(comp.type) : { top: "", bot: "" };
  if (port === "top") {
    return comp.pinTop || defs.top || (comp.type === "SOURCE_L1" ? "L1" : comp.type === "SOURCE_3P" ? "R/S/T" : "ATAS");
  }
  return comp.pinBot || defs.bot || (comp.type === "SINK_N" ? "N" : "BAWAH");
}

function getPortWorldPos(comp, port) {
  const px = comp.x + comp.w / 2;
  const py = port === "top" ? comp.y : comp.y + comp.h;
  return [px, py];
}


function detectLaneFromClick(comp, wx) {
  if (!comp || typeof is3PComp !== "function" || !is3PComp(comp)) return null;
  const cx = comp.x + comp.w / 2;
  const dx = wx - cx;
  if (dx < -7) return 0; // R
  if (dx > 7) return 2;  // T
  return 1;              // S
}

function detectPortFromClick(comp, wy) {
  return wy <= comp.y + comp.h / 2 ? "top" : "bot";
}
let selectedId = null;
let dragId = null;
    dragConnObj = null;
let dragOffsetX = 0;
let dragOffsetY = 0;
let panActive = false;
let panStartX = 0;
let panStartY = 0;

let zoom = 1;
let panX = 0;
let panY = 0;
let idCounter = 100;

const historyStack = [];
const redoStack = [];

function setStatus(msg) {
  if (statusBar) statusBar.textContent = msg;
}

function nextId(prefix) {
  idCounter += 1;
  return `${prefix}_${idCounter}`;
}

function getDefaultPins(type) {
  if (type === "NO" || type === "SENSOR_NO") return { top: "13", bot: "14" };
  if (type === "NC") return { top: "21", bot: "22" };
  if (type === "PB_NO") return { top: "3", bot: "4" };
  if (type === "PB_NC") return { top: "1", bot: "2" };
  if (type === "TIMER_NO") return { top: "57", bot: "58" };
  if (type === "TIMER_NC") return { top: "55", bot: "56" };
  return { top: "", bot: "" };
}

function isAuxContact(typeOrComp) {
  const t = typeof typeOrComp === "string" ? typeOrComp : (typeOrComp && typeOrComp.type);
  return t === "NO" || t === "NC" || t === "TIMER_NO" || t === "TIMER_NC" || t === "SENSOR_NO";
}

function isPushButton(typeOrComp) {
  const t = typeof typeOrComp === "string" ? typeOrComp : (typeOrComp && typeOrComp.type);
  return t === "PB_NO" || t === "PB_NC";
}

function isTimerCoil(typeOrComp) {
  const t = typeof typeOrComp === "string" ? typeOrComp : (typeOrComp && typeOrComp.type);
  return t === "TIMER_TON" || t === "TIMER_TOFF";
}

function extractTag(label) {
  if (!label) return "";
  const clean = String(label).trim().toUpperCase().replace(/^-+/, "");
  const m = clean.match(/[A-Z]+\d+/);
  return m ? m[0] : clean.split(/\s+/)[0];
}

function formatOriginCode(label) {
  const raw = String(label || "").trim();
  if (/timer/i.test(raw) && !/-?t\d+/i.test(raw.replace(/timer/gi, ""))) return "T";
  const cleaned = raw
    .replace(/\b(KONTAK|TIMER|NO|NC|RELAY|AUX|BANTU|SENSOR|PUSH|BUTTON|PB)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const m = cleaned.match(/-?[A-Za-z]+\d*/);
  return m ? m[0].replace(/^-/, "").toUpperCase() : cleaned.replace(/^-/, "");
}

function createInitialState() {
  return {
    components: [
      { id: "SRC_L1", type: "SOURCE_L1", label: "L1", x: 180, y: 80, w: 36, h: 36, active: false, energized: false },
      { id: "PB_NC1", type: "PB_NC", label: "STOP -S0", pinTop: "1", pinBot: "2", x: 180, y: 165, w: 36, h: 52, active: false, energized: false },
      { id: "PB_NO1", type: "PB_NO", label: "START -S1", pinTop: "3", pinBot: "4", x: 180, y: 270, w: 36, h: 52, active: false, energized: false },
      { id: "K1_NO", type: "NO", label: "K1", pinTop: "13", pinBot: "14", x: 275, y: 270, w: 36, h: 52, active: false, energized: false },
      { id: "K1_COIL", type: "COIL", label: "-K1", x: 180, y: 390, w: 36, h: 54, active: false, energized: false },
      { id: "SINK_N1", type: "SINK_N", label: "N", x: 180, y: 505, w: 36, h: 36, active: false, energized: false }
    ],
    connections: [
      { from: "SRC_L1", to: "PB_NC1", phase: "L1" },
      { from: "PB_NC1", to: "PB_NO1", phase: "L1" },
      { from: "PB_NC1", to: "K1_NO", phase: "L1" },
      { from: "PB_NO1", to: "K1_COIL", phase: "L1" },
      { from: "K1_NO", to: "K1_COIL", phase: "L1" },
      { from: "K1_COIL", to: "SINK_N1", phase: "N" }
    ]
  };
}

let state = createInitialState();

function pushHistory() {
  historyStack.push(JSON.stringify(state));
  if (historyStack.length > 35) historyStack.shift();
  redoStack.length = 0;
}

function resizeCanvas() {
  if (!canvas || !ctx || !canvas.parentElement) return;
  const rect = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(rect.width * dpr));
  canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

window.addEventListener("resize", resizeCanvas);
resizeCanvas();

function toScreen(wx, wy) {
  return [wx * zoom + panX, wy * zoom + panY];
}

function toWorld(sx, sy) {
  return [(sx - panX) / zoom, (sy - panY) / zoom];
}

// Menentukan apakah kontak berada di posisi tertutup (menyambung) pada saat ini:
// - NO / PB_NO / TIMER_NO: before (aktif=false) -> terbuka; after (aktif=true) -> tertutup siku
// - NC / PB_NC / TIMER_NC: before (aktif=false) -> tertutup siku; after (aktif=true) -> terbuka
function isContactClosed(comp, energizedTags, activeTimers) {
  if (!comp) return false;
  const tag = extractTag(comp.label);
  const t = String(comp.type || "");
  const isNC = t.includes("NC") || (String(comp.pinTop) === "1" && String(comp.pinBot) === "2");

  if (isPushButton(t)) {
    return isNC ? !comp.active : Boolean(comp.active);
  }
  if (t === "SELECTOR" || t === "MCB_1P" || t === "MCB_3P") {
    return Boolean(comp.active);
  }
  if (t === "TIMER_NO" || t === "TIMER_NC") {
    const tDone = Boolean(tag && activeTimers && activeTimers.has(tag));
    return t === "TIMER_NC" ? !tDone : tDone;
  }
  if (t === "TOR_1P" || t === "TOR_3P") {
    return !comp.tripped && !comp.active;
  }
  if (t === "CONTACTOR_3P") {
    const kOn = Boolean(tag && energizedTags && energizedTags.has(tag));
    return isNC ? !kOn : kOn;
  }
  if (isAuxContact(t) || comp.id === "K1_NO") {
    const kOn = Boolean(tag && energizedTags && energizedTags.has(tag));
    const torTripped = Boolean(
      tag &&
      typeof state !== "undefined" &&
      Array.isArray(state.components) &&
      state.components.some(
        (x) => (x.type === "TOR_1P" || x.type === "TOR_3P") && extractTag(x.label) === tag && x.tripped
      )
    );
    if (torTripped) return isNC ? false : true;
    return isNC ? !kOn : kOn;
  }
  return !isNC;
}
function isConducting(comp, energizedTags, activeTimers) {
  if (
    comp.type === "SOURCE_L1" ||
    comp.type === "SOURCE_3P" ||
    comp.type === "SINK_N" ||
    comp.type === "COIL" ||
    isTimerCoil(comp.type) ||
    comp.type === "LAMP"
  ) {
    return true;
  }
  return isContactClosed(comp, energizedTags, activeTimers);
}

function getLampColorFromLabel(label, fallbackColor, comp) {
  const txt = String(label || "").toUpperCase().trim();

  if (fallbackColor && /^#[0-9a-f]{6}$/i.test(String(fallbackColor).trim())) {
    return fallbackColor.trim();
  }

  if (/(?:^|[-_\s:])(MERAH|RED|R)(?:$|[-_\s:0-9])/.test(txt)) return "#ff6b6b";
  if (/(?:^|[-_\s:])(KUNING|YELLOW|Y)(?:$|[-_\s:0-9])/.test(txt)) return "#ffd166";
  if (/(?:^|[-_\s:])(HIJAU|GREEN|G)(?:$|[-_\s:0-9])/.test(txt)) return "#4be07a";
  if (/(?:^|[-_\s:])(BIRU|BLUE|B)(?:$|[-_\s:0-9])/.test(txt)) return "#4da6ff";

  return "#4be07a";
}
function isLoadComponent(comp) {
  return comp.type === "COIL" || isTimerCoil(comp.type) || comp.type === "LAMP" || comp.type === "MOTOR_3P" || comp.type === "MOTOR_1P" || comp.type === "BELL_1P";
}

function getNeutralReachableSet(energizedTags, activeTimers) {
  const reachable = new Set();
  const queue = [];

  state.components.forEach((c) => {
    if (c.type === "SINK_N") {
      reachable.add(c.id);
      queue.push(c.id);
    }
  });

  let guard = 0;
  const maxIter = Math.max(64, (state.components.length + state.connections.length) * 6 + 32);
  while (queue.length > 0 && guard < maxIter) {
    guard += 1;
    const currId = queue.shift();
    const curr = state.components.find((x) => x.id === currId);
    if (!curr) continue;

    const canPass =
      curr.type === "SINK_N" ||
      (!isLoadComponent(curr) && isConducting(curr, energizedTags, activeTimers));
    if (!canPass) continue;

    state.connections.forEach((conn) => {
      if (conn.from === curr.id || conn.to === curr.id) {
        const nxtId = conn.from === curr.id ? conn.to : conn.from;
        const nxt = state.components.find((x) => x.id === nxtId);
        if (!nxt || nxt.type === "SOURCE_L1" || nxt.type === "SOURCE_3P") return;
        if (!reachable.has(nxt.id)) {
          reachable.add(nxt.id);
          queue.push(nxt.id);
        }
      }
    });
  }

  return reachable;
}

function evaluateCircuit() {
  const liveConnections = new Set();
  const neutralConnections = new Set();

  state.components.forEach((c) => {
    c.energized = false;
    c.hasPhase = false;
    c.hasNeutral = false;
    if (isTimerCoil(c.type)) c.timerInput = false;
  });

  if (!isPlaying) {
    if (typeof k1Latched !== "undefined") k1Latched = false;
    return { liveConnections, neutralConnections, energizedTags: new Set(), activeTimers: new Set() };
  }

  const compById = new Map(state.components.map((c) => [c.id, c]));
  const portKey = (compId, port, lane) => {
    const p = port || "bot";
    return typeof lane === "number" ? `${compId}:${lane}:${p}` : `${compId}:${p}`;
  };

  const stopComp = state.components.find(
    (c) => c.id === "PB_NC1" || (/NC/i.test(String(c.type || "")) && isPushButton(c.type))
  );
  const stopPressed = Boolean(stopComp && stopComp.active);
  if (stopPressed && typeof k1Latched !== "undefined") {
    k1Latched = false;
  }

  let energizedTags = new Set();
  let activeTimers = new Set();

  state.components.forEach((c) => {
    const tag = extractTag(c.label);
    if (isTimerCoil(c.type) && c.timerDone && tag) {
      activeTimers.add(tag);
    }
  });

  if (!stopPressed && typeof k1Latched !== "undefined" && k1Latched) {
    energizedTags.add("K1");
  }

  let phaseNodes = new Set();
  let neutralNodes = new Set();

  const maxOuter = 12;
  for (let pass = 0; pass < maxOuter; pass++) {
    phaseNodes = new Set();
    neutralNodes = new Set();
    const phaseQueue = [];
    const neutralQueue = [];

    liveConnections.clear();
    neutralConnections.clear();

    // Seed sumber Fasa & Netral per kutub
    state.components.forEach((c) => {
      if (c.type === "SOURCE_L1") {
        [portKey(c.id, "bot"), portKey(c.id, "top")].forEach((k) => {
          if (!phaseNodes.has(k)) {
            phaseNodes.add(k);
            phaseQueue.push(k);
          }
        });
      } else if (c.type === "SOURCE_3P") {
        [0, 1, 2].forEach((ln) => {
          const k = portKey(c.id, "bot", ln);
          if (!phaseNodes.has(k)) {
            phaseNodes.add(k);
            phaseQueue.push(k);
          }
        });
      } else if (c.type === "SINK_N") {
        [portKey(c.id, "top"), portKey(c.id, "bot")].forEach((k) => {
          if (!neutralNodes.has(k)) {
            neutralNodes.add(k);
            neutralQueue.push(k);
          }
        });
      }
    });

    const propagate = (nodeSet, queue, isPhaseMode) => {
      let steps = 0;
      const limit = Math.max(128, (state.components.length * 4 + state.connections.length * 4) * 4 + 64);
      while (queue.length > 0 && steps < limit) {
        steps += 1;
        const currKey = queue.shift();
        const parts = currKey.split(":");
        const compId = parts[0];
        const hasLane = parts.length === 3;
        const lane = hasLane ? Number(parts[1]) : undefined;
        const port = hasLane ? parts[2] : parts[1];
        const comp = compById.get(compId);
        if (!comp) continue;

        // 1) Propagasi lewat kabel yang terhubung ke kutub ini
        state.connections.forEach((conn, idx) => {
          const aKey = portKey(conn.from, conn.fromPort || "bot", conn.lane);
          const bKey = portKey(conn.to, conn.toPort || "top", conn.lane);


          if (aKey === currKey || bKey === currKey) {
            const nxtKey = aKey === currKey ? bKey : aKey;
            if (isPhaseMode) {
              liveConnections.add(idx);
              if (!nodeSet.has(nxtKey)) {
                nodeSet.add(nxtKey);
                queue.push(nxtKey);
              }
            } else {
              neutralConnections.add(idx);
              if (!nodeSet.has(nxtKey)) {
                nodeSet.add(nxtKey);
                queue.push(nxtKey);
              }
            }
          }
        });

        // 2) Propagasi internal saklar/kontak jika sedang menghantarkan
        if (!isLoadComponent(comp) && comp.type !== "SINK_N" && comp.type !== "SOURCE_L1" && comp.type !== "SOURCE_3P") {
          if (isConducting(comp, energizedTags, activeTimers)) {
            const otherPort = port === "top" ? "bot" : "top";
            const otherKey = portKey(comp.id, otherPort, lane);
            if (!nodeSet.has(otherKey)) {
              nodeSet.add(otherKey);
              queue.push(otherKey);
            }
          }
        }
      }
    };

    propagate(phaseNodes, phaseQueue, true);
    propagate(neutralNodes, neutralQueue, false);

    const nextEnergizedTags = new Set();
    const nextActiveTimers = new Set();

    state.components.forEach((c) => {
      const topP = portKey(c.id, "top");
      const botP = portKey(c.id, "bot");

      if (c.type === "SOURCE_L1" || c.type === "SOURCE_3P") {
        c.hasPhase = true;
        c.energized = true;
        return;
      }
      if (c.type === "SINK_N") {
        c.hasNeutral = neutralNodes.has(topP) || neutralNodes.has(botP);
        c.hasPhase = phaseNodes.has(topP) || phaseNodes.has(botP);
        c.energized = false;
        return;
      }

      if (isLoadComponent(c)) {
        if (c.type === "MOTOR_3P") {
          const p0 = phaseNodes.has(portKey(c.id, "top", 0)) || phaseNodes.has(portKey(c.id, "bot", 0));
          const p1 = phaseNodes.has(portKey(c.id, "top", 1)) || phaseNodes.has(portKey(c.id, "bot", 1));
          const p2 = phaseNodes.has(portKey(c.id, "top", 2)) || phaseNodes.has(portKey(c.id, "bot", 2));
          c.hasPhase = p0 || p1 || p2;
          c.energized = p0 && p1 && p2;
        } else {
          const topHasL = phaseNodes.has(topP);
          const botHasL = phaseNodes.has(botP);
          const topHasN = neutralNodes.has(topP);
          const botHasN = neutralNodes.has(botP);

          const canReachAcrossLoads = (startPortKey, targetNodeSet) => {
            if (targetNodeSet.has(startPortKey)) return true;
            const visited = new Set([startPortKey]);
            const queue = [startPortKey];
            let guard = 0;
            const limit = Math.max(64, (state.components.length + state.connections.length) * 6 + 32);

            while (queue.length > 0 && guard < limit) {
              guard += 1;
              const currKey = queue.shift();
              if (targetNodeSet.has(currKey)) return true;

              const parts = currKey.split(":");
              const cId = parts[0];
              const cPort = parts[1] || "bot";
              const cObj = compById.get(cId);

              // Lewat kabel penghubung
              state.connections.forEach((conn) => {
                if (conn.phase === "N" && targetNodeSet === phaseNodes) return;
                if (conn.phase === "L1" && targetNodeSet === neutralNodes) return;
                const aK = portKey(conn.from, conn.fromPort || "bot", conn.lane);
                const bK = portKey(conn.to, conn.toPort || "top", conn.lane);
                if (aK === currKey && !visited.has(bK)) {
                  visited.add(bK);
                  queue.push(bK);
                } else if (bK === currKey && !visited.has(aK)) {
                  visited.add(aK);
                  queue.push(aK);
                }
              });

              // Lewat kutub lain pada komponen beban (terutama rantai lampu seri)
              if (cObj && isLoadComponent(cObj) && cObj.type !== "MOTOR_3P") {
                const otherP = cPort === "top" ? "bot" : "top";
                const otherK = portKey(cObj.id, otherP);
                if (!visited.has(otherK)) {
                  visited.add(otherK);
                  queue.push(otherK);
                }
              }
            }
            return false;
          };

          const findChainToTarget = (startPortKey, targetNodeSet) => {
            if (targetNodeSet.has(startPortKey)) return { ok: true, connIndices: [], lampIds: [] };
            const visited = new Set([startPortKey]);
            const queue = [{ key: startPortKey, conns: [], lamps: [] }];
            let guard = 0;
            const limit = Math.max(128, (state.components.length + state.connections.length) * 8 + 64);

            while (queue.length > 0 && guard < limit) {
              guard += 1;
              const curr = queue.shift();
              if (targetNodeSet.has(curr.key)) {
                return { ok: true, connIndices: curr.conns, lampIds: curr.lamps };
              }

              const parts = curr.key.split(":");
              const cId = parts[0];
              const cPort = parts[1] || "bot";
              const cObj = compById.get(cId);

              state.connections.forEach((conn, cIdx) => {
                const aK = portKey(conn.from, conn.fromPort || "bot", conn.lane);
                const bK = portKey(conn.to, conn.toPort || "top", conn.lane);
                if (aK === curr.key && !visited.has(bK)) {
                  visited.add(bK);
                  queue.push({ key: bK, conns: [...curr.conns, cIdx], lamps: curr.lamps });
                } else if (bK === curr.key && !visited.has(aK)) {
                  visited.add(aK);
                  queue.push({ key: aK, conns: [...curr.conns, cIdx], lamps: curr.lamps });
                }
              });

              // Telusuri lampu lain sebagai bagian dari jalur seri
              if (cObj && cObj.type === "LAMP" && cObj.id !== c.id) {
                const otherP = cPort === "top" ? "bot" : "top";
                const otherK = portKey(cObj.id, otherP);
                if (!visited.has(otherK)) {
                  visited.add(otherK);
                  const nextLamps = curr.lamps.includes(cObj.id)
                    ? curr.lamps
                    : [...curr.lamps, cObj.id];
                  queue.push({
                    key: otherK,
                    conns: curr.conns,
                    lamps: nextLamps
                  });
                }
              }
            }
            return { ok: false, connIndices: [], lampIds: [] };
          };

          let seriesChain = null;
          if (c.type === "LAMP") {
            if (topHasL) {
              const res = findChainToTarget(botP, neutralNodes);
              if (res.ok) seriesChain = { ...res, dir: "L_TO_N" };
            } else if (botHasL) {
              const res = findChainToTarget(topP, neutralNodes);
              if (res.ok) seriesChain = { ...res, dir: "L_TO_N" };
            } else if (topHasN) {
              const res = findChainToTarget(botP, phaseNodes);
              if (res.ok) seriesChain = { ...res, dir: "N_TO_L" };
            } else if (botHasN) {
              const res = findChainToTarget(topP, phaseNodes);
              if (res.ok) seriesChain = { ...res, dir: "N_TO_L" };
            }
          }

          if (seriesChain) {
            seriesChain.connIndices.forEach((cIdx) => {
              const wire = state.connections[cIdx];
              if (wire && wire.phase !== "N") liveConnections.add(cIdx);
            });
            seriesChain.lampIds.forEach((lId) => {
              const chainLamp = compById.get(lId);
              if (chainLamp) {
                chainLamp.energized = true;
                chainLamp.hasPhase = true;
                chainLamp.hasNeutral = true;
              }
            });
          }

          const seriesActive = Boolean(seriesChain);
          c.hasPhase = Boolean(topHasL || botHasL || seriesActive);
          c.hasNeutral = Boolean(topHasN || botHasN || seriesActive);
          c.energized = Boolean(
            (topHasL && botHasN) ||
            (botHasL && topHasN) ||
            seriesActive
          );
        }

        if (isTimerCoil(c.type)) c.timerInput = c.energized;
        if (c.type === "COIL" && c.energized) {
          const tag = extractTag(c.label);
          if (tag) nextEnergizedTags.add(tag);
        }
        if (isTimerCoil(c.type) && c.timerDone) {
          const tag = extractTag(c.label);
          if (tag) nextActiveTimers.add(tag);
        }
      } else {
        const topHasL = phaseNodes.has(topP);
        const botHasL = phaseNodes.has(botP);
        const topHasN = neutralNodes.has(topP);
        const botHasN = neutralNodes.has(botP);

        c.hasPhase = topHasL || botHasL;
        c.hasNeutral = topHasN || botHasN;
        const cond = isConducting(c, energizedTags, activeTimers);
        c.closed = cond;
        c.energized = Boolean((topHasL || botHasL) && cond);
      }
    });

    // Tandai semua kabel fasa yang menyentuh kutub berfasa aktif
    state.connections.forEach((conn, idx) => {
      if (conn.phase === "N") return;
      const aKey = portKey(conn.from, conn.fromPort || "bot", conn.lane);
      const bKey = portKey(conn.to, conn.toPort || "top", conn.lane);
      const aComp = compById.get(conn.from);
      const bComp = compById.get(conn.to);
      if (phaseNodes.has(aKey) && (!bComp || bComp.type !== "SINK_N")) {
        liveConnections.add(idx);
      }
      if (phaseNodes.has(bKey) && (!aComp || aComp.type !== "SINK_N")) {
        liveConnections.add(idx);
      }
    });

    const tagsChanged =
      nextEnergizedTags.size !== energizedTags.size ||
      [...nextEnergizedTags].some((t) => !energizedTags.has(t));
    const timersChanged =
      nextActiveTimers.size !== activeTimers.size ||
      [...nextActiveTimers].some((t) => !activeTimers.has(t));

    energizedTags = nextEnergizedTags;
    activeTimers = nextActiveTimers;

    if (!tagsChanged && !timersChanged && pass >= 2) break;
  }

  // Perbarui status pengunci K1 berdasarkan apakah koil/tag K1 benar-benar bertegangan
  const k1Coil = state.components.find((c) => c.id === "K1_COIL" || (c.type === "COIL" && extractTag(c.label) === "K1"));
  if (typeof k1Latched !== "undefined") {
    if (stopPressed) {
      k1Latched = false;
    } else if ((k1Coil && k1Coil.energized) || energizedTags.has("K1")) {
      k1Latched = true;
    } else {
      k1Latched = false;
    }
  }

  return { liveConnections, neutralConnections, energizedTags, activeTimers };
}

let lastTime = performance.now();
function stepTimers(dt) {
  if (!isPlaying) return;
  state.components.forEach((c) => {
    if (!isTimerCoil(c.type)) return;
    const delay = Math.max(0.5, Number(c.delay) || 3);
    c.elapsed = Number(c.elapsed) || 0;
    if (c.type === "TIMER_TON") {
      if (c.timerInput) {
        c.elapsed = Math.min(delay, c.elapsed + dt);
        c.timerDone = c.elapsed >= delay;
      } else {
        c.elapsed = 0;
        c.timerDone = false;
      }
    } else {
      if (c.timerInput) {
        c.elapsed = delay;
        c.timerDone = true;
      } else if (c.timerDone) {
        c.elapsed = Math.max(0, c.elapsed - dt);
        if (c.elapsed <= 0) c.timerDone = false;
      }
    }
  });
}

function drawGrid() {
  if (!canvas || !ctx || !canvas.parentElement) return;
  const rect = canvas.parentElement.getBoundingClientRect();
  ctx.fillStyle = "#0e1412";
  ctx.fillRect(0, 0, rect.width, rect.height);

  const step = 24 * zoom;
  if (step < 6) return;
  const sx = ((panX % step) + step) % step;
  const sy = ((panY % step) + step) % step;

  ctx.strokeStyle = "#17211d";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = sx; x < rect.width; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, rect.height);
  }
  for (let y = sy; y < rect.height; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(rect.width, y);
  }
  ctx.stroke();
}

function drawMcbSymbol(cx, pTopY, pBotY, closed, z, scale = 1) {
  const span = pBotY - pTopY;
  const topLineEndY = pTopY + span * 0.24;
  const bendY = pTopY + span * 0.72;
  const leverX = cx - 7 * z * scale;
  const leverTopY = pTopY + span * 0.34;

  ctx.save();
  // Batang vertikal atas & bawah
  ctx.beginPath();
  ctx.moveTo(cx, pTopY);
  ctx.lineTo(cx, topLineEndY);
  ctx.moveTo(cx, bendY);
  ctx.lineTo(cx, pBotY);
  ctx.stroke();

  // Bilah kontak: miring terbuka saat OFF, lurus menyambung saat ON
  ctx.beginPath();
  if (closed) {
    ctx.moveTo(cx, topLineEndY);
    ctx.lineTo(cx, bendY);
  } else {
    ctx.moveTo(leverX, leverTopY);
    ctx.lineTo(cx, bendY);
  }
  ctx.stroke();

  // Elemen termal (kotak persegi menjorok ke kiri) di bagian atas tuas
  const midX = closed ? cx : (leverX + cx) * 0.5;
  const termY = pTopY + span * 0.44;
  const bw = 5.5 * z * scale;
  const bh = 4.2 * z * scale;
  const bx = midX - 11 * z * scale;
  ctx.beginPath();
  ctx.moveTo(midX, termY);
  ctx.lineTo(bx + bw, termY);
  ctx.lineTo(bx + bw, termY - bh * 0.5);
  ctx.lineTo(bx, termY - bh * 0.5);
  ctx.lineTo(bx, termY + bh * 0.5);
  ctx.lineTo(bx + bw, termY + bh * 0.5);
  ctx.lineTo(bx + bw, termY);
  ctx.stroke();

  // Elemen magnetik (tanda panah menunjuk ke kiri) di bagian bawah tuas
  const magY = pTopY + span * 0.60;
  const magBaseX = closed ? cx : (leverX + cx) * 0.5 + (cx - leverX) * 0.22;
  const tipX = magBaseX - 12 * z * scale;
  const headLen = 5.2 * z * scale;
  const headHalf = 3.2 * z * scale;

  ctx.beginPath();
  ctx.moveTo(magBaseX, magY);
  ctx.lineTo(tipX + headLen, magY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(tipX, magY);
  ctx.lineTo(tipX + headLen, magY - headHalf);
  ctx.lineTo(tipX + headLen, magY + headHalf);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBentuk1Open(cx, pTopY, pBotY, z) {
  const span = pBotY - pTopY;
  const topEndY = pTopY + span * 0.32;
  const gapStartY = topEndY + 6 * z;
  const bendY = pTopY + span * 0.72;
  const leftX = cx - 8 * z;

  ctx.beginPath();
  // Batang vertikal atas (terputus sebelum celah)
  ctx.moveTo(cx, pTopY);
  ctx.lineTo(cx, topEndY);

  // Garis miring dari kiri-atas menuju titik tekuk, lalu vertikal ke bawah
  ctx.moveTo(leftX, gapStartY);
  ctx.lineTo(cx, bendY);
  ctx.lineTo(cx, pBotY);
  ctx.stroke();
}

function drawBentuk2Closed(cx, pTopY, pBotY, z) {
  const span = pBotY - pTopY;
  const elbowY = pTopY + span * 0.44;
  const rightX = cx + 9 * z;
  const bendY = pTopY + span * 0.72;

  ctx.beginPath();
  // Turun ke siku, belok kanan, lalu garis miring ke kiri-bawah menuju titik tekuk & turun
  ctx.moveTo(cx, pTopY);
  ctx.lineTo(cx, elbowY);
  ctx.lineTo(rightX, elbowY);
  ctx.lineTo(cx, bendY);
  ctx.lineTo(cx, pBotY);
  ctx.stroke();
}

function drawComponent(c, energizedTags, activeTimers) {
  const [sx, sy] = toScreen(c.x, c.y);
  const sw = c.w * zoom;
  const sh = c.h * zoom;
  const cx = sx + sw * 0.5;
  const topY = sy;
  const botY = sy + sh;

  ctx.save();
  ctx.strokeStyle = c.energized ? "#4be07a" : "#cfd8d3";
  ctx.fillStyle = c.energized ? "#4be07a" : "#cfd8d3";
  ctx.lineWidth = Math.max(1.8, 2.3 * zoom);

  if (c.type === "SOURCE_L1") {
    ctx.beginPath();
    ctx.arc(cx, sy + sh * 0.5, 13 * zoom, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = `bold ${11 * zoom}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("L1", cx, sy + sh * 0.5);
  } else if (c.type === "SOURCE_3P") {
    const lanes = [-14, 0, 14];
    const names = ["R", "S", "T"];
    ctx.font = `bold ${8.5 * zoom}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    lanes.forEach((dx, i) => {
      const lx = cx + dx * zoom;
      const ly = sy + sh * 0.42;
      ctx.beginPath();
      ctx.arc(lx, ly, 7 * zoom, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillText(names[i], lx, ly);
      ctx.beginPath();
      ctx.moveTo(lx, ly + 7 * zoom);
      ctx.lineTo(lx, botY);
      ctx.stroke();
    });
  } else if (c.type === "MCB_3P") {
    const closed = isContactClosed(c, energizedTags, activeTimers);
    const pTopY = sy + sh * 0.24;
    const pBotY = sy + sh * 0.78;
    const lanes = [-14, 0, 14];
    const topPins = ["1", "3", "5"];
    const botPins = ["2", "4", "6"];
    ctx.font = `${8 * zoom}px sans-serif`;
    ctx.textAlign = "center";

    lanes.forEach((dx, i) => {
      const lx = cx + dx * zoom;
      ctx.beginPath();
      ctx.moveTo(lx, topY);
      ctx.lineTo(lx, pTopY);
      ctx.moveTo(lx, pBotY);
      ctx.lineTo(lx, botY);
      ctx.stroke();

      // Kontak NO berjejer tiga: engsel atas bersih, bilah terbuka (OFF) / menyambung (ON)
      ctx.beginPath();
      ctx.arc(lx, pTopY, 2 * zoom, 0, Math.PI * 2);
      ctx.fillStyle = closed ? "#4be07a" : "#dce6e1";
      ctx.fill();

      drawMcbSymbol(lx, pTopY, pBotY, closed, zoom, 0.55);

      ctx.fillStyle = "#dce6e1";
      ctx.fillText(topPins[i], lx - 6.5 * zoom, pTopY - 4 * zoom);
      ctx.fillText(botPins[i], lx - 6.5 * zoom, pBotY + 6 * zoom);
    });

    // Garis hubung mekanis antar 3 kontak NO
    ctx.save();
    ctx.setLineDash([3 * zoom, 2.5 * zoom]);
    const linkY = sy + sh * 0.52;
    ctx.beginPath();
    ctx.moveTo(cx - 16 * zoom, linkY);
    ctx.lineTo(cx + 16 * zoom, linkY);
    ctx.stroke();
    ctx.restore();
    } else if (c.type === "TOR_3P") {
    const closed = isContactClosed(c, energizedTags, activeTimers);
    const pTopY = sy + sh * 0.24;
    const pBotY = sy + sh * 0.78;
    const lanes = [-14, 0, 14];
    const topPins = ["L1", "L2", "L3"];
    const botPins = ["T1", "T2", "T3"];
    ctx.font = `${7.5 * zoom}px sans-serif`;
    ctx.textAlign = "center";

    lanes.forEach((dx, i) => {
      const lx = cx + dx * zoom;
      ctx.beginPath();
      ctx.moveTo(lx, topY);
      ctx.lineTo(lx, pTopY);
      ctx.moveTo(lx, pBotY);
      ctx.lineTo(lx, botY);
      ctx.stroke();

      // Elemen thermal / bimetal pada tiap fasa
      ctx.beginPath();
      ctx.moveTo(lx, pTopY);
      if (closed) {
        ctx.lineTo(lx, pBotY);
      } else {
        ctx.lineTo(lx + 4.5 * zoom, pBotY - 2 * zoom);
      }
      ctx.stroke();

      ctx.fillStyle = closed ? "#dce6e1" : "#ff8a80";
      ctx.fillText(topPins[i], lx, pTopY - 5 * zoom);
      ctx.fillText(botPins[i], lx, pBotY + 8 * zoom);
    });

    // Garis penghubung trip mekanis 3 fasa
    ctx.save();
    ctx.setLineDash([3 * zoom, 2.5 * zoom]);
    const linkY = sy + sh * 0.5;
    ctx.beginPath();
    ctx.moveTo(cx - 16 * zoom, linkY);
    ctx.lineTo(cx + 16 * zoom, linkY);
    ctx.stroke();
    ctx.restore();
  } else if (c.type === "TOR_1P") {
    const closed = isContactClosed(c, energizedTags, activeTimers);
    const pTopY = sy + sh * 0.25;
    const pBotY = sy + sh * 0.75;
    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.lineTo(cx, pTopY);
    ctx.moveTo(cx, pBotY);
    ctx.lineTo(cx, botY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx, pTopY);
    if (closed) {
      ctx.lineTo(cx, pBotY);
    } else {
      ctx.lineTo(cx + 5 * zoom, pBotY - 2 * zoom);
    }
    ctx.stroke();

    ctx.font = `${7.5 * zoom}px sans-serif`;
    ctx.textAlign = "center";
    ctx.fillStyle = closed ? "#dce6e1" : "#ff8a80";
    ctx.fillText(c.pinTop || "L1", cx + 10 * zoom, pTopY + 3 * zoom);
    ctx.fillText(c.pinBot || "T1", cx + 10 * zoom, pBotY + 3 * zoom);
} else if (c.type === "CONTACTOR_3P") {
    const closed = isContactClosed(c, energizedTags, activeTimers);
    const pTopY = sy + sh * 0.24;
    const pBotY = sy + sh * 0.78;
    const lanes = [-14, 0, 14];
    const topPins = ["1", "3", "5"];
    const botPins = ["2", "4", "6"];
    ctx.font = `${8 * zoom}px sans-serif`;
    ctx.textAlign = "center";

    lanes.forEach((dx, i) => {
      const lx = cx + dx * zoom;
      ctx.beginPath();
      ctx.moveTo(lx, topY);
      ctx.lineTo(lx, pTopY);
      ctx.moveTo(lx, pBotY);
      ctx.lineTo(lx, botY);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(lx, pBotY);
      if (closed) {
        ctx.lineTo(lx, pTopY);
      } else {
        ctx.lineTo(lx - 4.5 * zoom, pTopY + 3 * zoom);
      }
      ctx.stroke();

      ctx.fillStyle = "#dce6e1";
      ctx.fillText(topPins[i], lx - 6 * zoom, pTopY - 4 * zoom);
      ctx.fillText(botPins[i], lx - 6 * zoom, pBotY + 6 * zoom);
      ctx.fillStyle = c.energized ? "#4be07a" : "#cfd8d3";
    });

    // Garis penghubung mekanis antar 3 kontak utama NO
    ctx.save();
    ctx.setLineDash([3 * zoom, 2.5 * zoom]);
    const linkY = sy + sh * 0.52;
    ctx.beginPath();
    ctx.moveTo(cx - 16 * zoom, linkY);
    ctx.lineTo(cx + 16 * zoom, linkY);
    ctx.stroke();
    ctx.restore();
  } else if (c.type === "MOTOR_3P") {
    const r = Math.min(sw, sh) * 0.36;
    const mcy = sy + sh * 0.62;
    const lanes = [-12, 0, 12];
    const names = ["U1", "V1", "W1"];
    ctx.font = `${7.5 * zoom}px sans-serif`;
    ctx.textAlign = "center";

    lanes.forEach((dx, i) => {
      const lx = cx + dx * zoom;
      ctx.beginPath();
      ctx.moveTo(lx, topY);
      ctx.lineTo(lx, mcy - r);
      ctx.stroke();
      ctx.fillStyle = "#dce6e1";
      ctx.fillText(names[i], lx, mcy - r - 4 * zoom);
      ctx.fillStyle = c.energized ? "#4be07a" : "#cfd8d3";
    });

    const motorOn = Boolean(c.energized);
    ctx.save();
    if (motorOn) {
      ctx.strokeStyle = "#ffd54f";
      ctx.fillStyle = "rgba(255, 213, 79, 0.24)";
    }
    ctx.beginPath();
    ctx.arc(cx, mcy, r, 0, Math.PI * 2);
    if (motorOn) ctx.fill();
    ctx.stroke();
    ctx.fillStyle = motorOn ? "#ffeb3b" : "#dce6e1";
    ctx.font = `bold ${10 * zoom}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("M", cx, mcy - 3 * zoom);
    ctx.font = `${7.5 * zoom}px sans-serif`;
    ctx.fillText("3~", cx, mcy + 6 * zoom);
    ctx.restore();
  
  } else if (c.type === "MOTOR_1P") {
    const r = Math.min(sw, sh) * 0.36;
    const mcy = sy + sh * 0.62;
    const motorOn = Boolean(c.energized);

    ctx.save();
    if (motorOn) {
      ctx.strokeStyle = "#ffd54f";
      ctx.fillStyle = "rgba(255, 213, 79, 0.24)";
    }

    ctx.beginPath();
    ctx.arc(cx, mcy, r, 0, Math.PI * 2);
    if (motorOn) ctx.fill();
    ctx.stroke();

    ctx.fillStyle = motorOn ? "#ffeb3b" : "#dce6e1";
    ctx.font = `bold ${10 * zoom}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("M", cx, mcy - 3 * zoom);

    ctx.font = `${7.5 * zoom}px sans-serif`;
    ctx.fillText("1~", cx, mcy + 6 * zoom);
    ctx.restore();

  } else if (c.type === "BELL_1P") {
    const bellOn = Boolean(c.energized);

    ctx.save();
    ctx.strokeStyle = bellOn ? "#ffd54f" : "#dce6e1";
    ctx.fillStyle = bellOn
      ? "rgba(255, 213, 79, 0.35)"
      : "rgba(220, 230, 225, 0.12)";

    ctx.beginPath();
    ctx.moveTo(cx - 10 * zoom, sy + sh * 0.66);
    ctx.lineTo(cx + 10 * zoom, sy + sh * 0.66);
    ctx.quadraticCurveTo(
      cx + 7 * zoom, sy + sh * 0.55,
      cx + 7 * zoom, sy + sh * 0.43
    );
    ctx.quadraticCurveTo(
      cx + 7 * zoom, sy + sh * 0.27,
      cx, sy + sh * 0.27
    );
    ctx.quadraticCurveTo(
      cx - 7 * zoom, sy + sh * 0.27,
      cx - 7 * zoom, sy + sh * 0.43
    );
    ctx.quadraticCurveTo(
      cx - 7 * zoom, sy + sh * 0.55,
      cx - 10 * zoom, sy + sh * 0.66
    );

    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, sy + sh * 0.69, 2 * zoom, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
} else if (c.type === "SINK_N") {
    ctx.strokeStyle = "#4da6ff";
    ctx.fillStyle = "#7cc0ff";
    ctx.beginPath();
    ctx.arc(cx, sy + sh * 0.5, 13 * zoom, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = `bold ${11 * zoom}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("N", cx, sy + sh * 0.5);
  } else if (c.type === "LAMP") {
    const lampOn = Boolean(c.energized);
    const lampColor = getLampColorFromLabel(c.label, c.color, c);
    const cy = sy + sh * 0.5;
    const r = 13 * zoom;

    // Kabel penghubung atas & bawah ke lingkaran lampu
    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.lineTo(cx, cy - r);
    ctx.moveTo(cx, cy + r);
    ctx.lineTo(cx, botY);
    ctx.strokeStyle = lampOn ? lampColor : "#dce6e1";
    ctx.stroke();

    ctx.save();
    if (lampOn) {
      ctx.shadowColor = lampColor;
      ctx.shadowBlur = 12 * zoom;
      ctx.fillStyle = lampColor;
    } else {
      ctx.fillStyle = "#151d1a";
    }

    // Badan lingkaran lampu indikator
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.lineWidth = Math.max(1.6, 2 * zoom);
    ctx.strokeStyle = lampOn ? "#ffffff" : "#9fb0a8";
    ctx.stroke();

    // Tanda silang (X) khas simbol lampu indikator
    const d = r * 0.52;
    ctx.strokeStyle = lampOn ? "#0b110e" : "#8b9d94";
    ctx.lineWidth = Math.max(1.4, 1.7 * zoom);
    ctx.beginPath();
    ctx.moveTo(cx - d, cy - d);
    ctx.lineTo(cx + d, cy + d);
    ctx.moveTo(cx + d, cy - d);
    ctx.lineTo(cx - d, cy + d);
    ctx.stroke();

    // Titik pusat lensa
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2 * zoom, 0, Math.PI * 2);
    ctx.fillStyle = lampOn ? "#ffffff" : "#8b9d94";
    ctx.fill();
    ctx.restore();
  } else if (c.type === "COIL" || isTimerCoil(c.type)) {
    const bw = 20 * zoom;
    const bh = 28 * zoom;
    const bx = cx - bw / 2;
    const by = sy + (sh - bh) / 2;
    const coilOn = Boolean(c.energized);
    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.lineTo(cx, by);
    ctx.moveTo(cx, by + bh);
    ctx.lineTo(cx, botY);
    ctx.stroke();

    ctx.save();
    if (coilOn) {
      ctx.strokeStyle = "#ffd54f";
      ctx.fillStyle = "rgba(255, 213, 79, 0.24)";
      ctx.fillRect(bx, by, bw, bh);
    }
    ctx.strokeRect(bx, by, bw, bh);

    if (isTimerCoil(c.type)) {
      const mode = c.type === "TIMER_TON" ? "TON" : "TOFF";
      ctx.fillStyle = coilOn ? "#ffeb3b" : "#dce6e1";
      ctx.font = `bold ${8.5 * zoom}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(mode, cx, by + bh * 0.55);
      const d = Number(c.delay) || 3;
      const eTime = Number(c.elapsed) || 0;
      ctx.fillStyle = coilOn ? "#ffd54f" : "#dce6e1";
      ctx.font = `${10.5 * zoom}px sans-serif`;
      ctx.textAlign = "right";
      ctx.fillText(`${mode} ${eTime.toFixed(1)}/${d}s`, sx - 10 * zoom, sy + sh * 0.68);
    }
    ctx.restore();

    ctx.fillStyle = "#dce6e1";
    ctx.font = `${9.5 * zoom}px sans-serif`;
    ctx.textAlign = "left";
    ctx.fillText("A1", bx + bw + 3 * zoom, by + 6 * zoom);
    ctx.fillText("A2", bx + bw + 3 * zoom, by + bh);
  } else {
    const closed = isContactClosed(c, energizedTags, activeTimers);
    const pTopY = sy + sh * 0.18;
    const pBotY = sy + sh * 0.82;

    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.lineTo(cx, pTopY);
    ctx.moveTo(cx, pBotY);
    ctx.lineTo(cx, botY);
    ctx.stroke();

    if (c.type === "MCB_1P") {
        drawMcbSymbol(cx, pTopY, pBotY, closed, zoom, 1);
      } else if (closed) {
        drawBentuk2Closed(cx, pTopY, pBotY, zoom);
      } else {
        drawBentuk1Open(cx, pTopY, pBotY, zoom);
      }

    if (isPushButton(c.type)) {
      const actY = sy + sh * 0.52;
      ctx.beginPath();
      ctx.moveTo(cx - 14 * zoom, actY);
      ctx.lineTo(cx - 8 * zoom, actY);
      ctx.moveTo(cx - 14 * zoom, actY - 4 * zoom);
      ctx.lineTo(cx - 14 * zoom, actY + 4 * zoom);
      ctx.stroke();
    }

    const defs = getDefaultPins(c.type);
    const pTop = c.pinTop || defs.top;
    const pBot = c.pinBot || defs.bot;
    ctx.fillStyle = "#dce6e1";
    ctx.font = `${9.5 * zoom}px sans-serif`;
    ctx.textAlign = "left";
    if (pTop) ctx.fillText(pTop, cx + 12 * zoom, pTopY + 3 * zoom);
    if (pBot) ctx.fillText(pBot, cx + 12 * zoom, pBotY + 3 * zoom);
  }

  if (!isPushButton(c.type)) {
    const labelText = c.type === "LAMP" ? "" : (isAuxContact(c.type) ? formatOriginCode(c.label) : c.label);
    if (labelText) {
      ctx.fillStyle = "#dce6e1";
      ctx.font = `${11 * zoom}px sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(labelText, sx + sw + 22 * zoom, sy + sh * 0.5);
    }
  }

  if (selectedId === c.id) {
    ctx.strokeStyle = "#4be07a";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(sx - 4, sy - 4, sw + 8, sh + 8);
    ctx.setLineDash([]);
  }

  
  // Titik bulat tanda ujung atas & bawah simbol
  const _dotX = sx + sw * 0.5;
  const _dotTopY = sy + Math.max(3, 4 * zoom);
  const _dotBotY = sy + sh - Math.max(3, 4 * zoom);
  const _dotR = Math.max(4.2, 5.2 * zoom);
  ctx.save();
  ctx.lineWidth = Math.max(1.6, 2 * zoom);
  let _portPts = [[_dotX, _dotTopY], [_dotX, _dotBotY]];
  if (typeof is3PComp === "function" && is3PComp(c)) {
    const _lanes = [-14, 0, 14];
    if (c.type === "SOURCE_3P") {
      _portPts = _lanes.map((lx) => [_dotX + lx * zoom, _dotBotY]);
    } else if (c.type === "MOTOR_3P") {
      _portPts = _lanes.map((lx) => [_dotX + lx * zoom, _dotTopY]);
    } else {
      _portPts = [
        ..._lanes.map((lx) => [_dotX + lx * zoom, _dotTopY]),
        ..._lanes.map((lx) => [_dotX + lx * zoom, _dotBotY]),
      ];
    }
  } else if (c.type === "SOURCE_L1") {
    _portPts = [[_dotX, _dotBotY]];
  } else if (c.type === "SINK_N") {
    _portPts = [[_dotX, _dotTopY]];
  }
  _portPts.forEach(([dx, dy]) => {
    ctx.beginPath();
    ctx.arc(dx, dy, _dotR, 0, Math.PI * 2);
    ctx.fillStyle = c.energized ? "#4be07a" : "#ffd166";
    ctx.fill();
    ctx.strokeStyle = "#0b110e";
    ctx.stroke();
  });
  ctx.restore();

  ctx.restore();
}

function draw() {
  if (!canvas || !ctx) return;
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;
  stepTimers(dt);

  const { liveConnections, neutralConnections, energizedTags, activeTimers } = evaluateCircuit();
  drawGrid();

  // Gambar jalur koneksi (kedua ujung menempel ke komponen, jalur tengah bisa digeser)
  getEffectiveConnections().forEach((conn, idx) => {
    const a = state.components.find((x) => x.id === conn.from);
    const b = state.components.find((x) => x.id === conn.to);
    if (!a || !b) return;

    const isNeutral = neutralConnections.has(typeof conn._rawIdx === "number" ? conn._rawIdx : idx) || conn.phase === "N" || a.type === "SINK_N" || b.type === "SINK_N";
    const isLive = liveConnections.has(typeof conn._rawIdx === 'number' ? conn._rawIdx : idx);
    const p = _getWirePtsWorld(conn, a, b);
    const [ax, ay] = toScreen(p.awx, p.awy);
    const [e1x, e1y] = toScreen(p.e1x, p.midY);
    const [e2x, e2y] = toScreen(p.e2x, p.midY);
    const [bx, by] = toScreen(p.bwx, p.bwy);

    ctx.save();
    const pName = conn.phaseName || (typeof conn.lane === "number" ? THREE_P_NAMES[conn.lane] : null);
    if (isNeutral) {
      ctx.strokeStyle = isLive ? "#7cc0ff" : "#3b82f6";
      ctx.lineWidth = Math.max(1.6, 2.2 * zoom);
    } else if (conn.phase === "3P" || pName) {
      ctx.strokeStyle = isLive ? "#4be07a" : (pName === "R" ? "#ff7b7b" : (pName === "S" ? "#ffd166" : "#7cc0ff"));
      ctx.lineWidth = Math.max(1.5, 2 * zoom);
    } else {
      ctx.strokeStyle = isLive ? "#4be07a" : "#8fa098";
      ctx.lineWidth = Math.max(1.5, 2 * zoom);
    }
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(e1x, e1y);
    ctx.lineTo(e2x, e2y);
    ctx.lineTo(bx, by);
    ctx.stroke();

    const midX = (e1x + e2x) * 0.5;
    if (typeof selectedConnRef !== 'undefined' && selectedConnRef === conn) {
      ctx.save();
      ctx.strokeStyle = "#ffd166";
      ctx.lineWidth = Math.max(2.6, 3.6 * zoom);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(e1x, e1y);
      ctx.lineTo(e2x, e2y);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(midX, e1y, Math.max(3.2, 4 * zoom), 0, Math.PI * 2);
    ctx.fillStyle = !isPlaying ? "#ffffff" : (dragConnObj === conn ? "#ffd166" : (isNeutral ? "#7cc0ff" : "#4be07a"));
    ctx.fill();
    ctx.restore();
  });

  state.components.forEach((c) => drawComponent(c, energizedTags, activeTimers));
  if (wireMode && wireStartId && typeof state !== 'undefined' && state && Array.isArray(state.components)) {
    const sComp = state.components.find((x) => x.id === wireStartId);
    if (sComp) {
      const [pwx, pwy] = getPortWorldPos(sComp, wireStartPort || 'bot');
      const [psx, psy] = toScreen(pwx, pwy);
      ctx.save();
      ctx.strokeStyle = "#ffd166";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(psx, psy, Math.max(7, 8.5 * zoom), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
  requestAnimationFrame(draw);
}

function hitTest(wx, wy) {
  for (let i = state.components.length - 1; i >= 0; i--) {
    const c = state.components[i];
    const padX = isPushButton(c.type) ? 20 : 12;
    const padY = isPushButton(c.type) ? 14 : 10;
    if (wx >= c.x - padX && wx <= c.x + c.w + padX && wy >= c.y - padY && wy <= c.y + c.h + padY) {
      return c;
    }
  }
  return null;
}

function selectComponent(comp) {
  if (comp && typeof selectedConnRef !== "undefined") {
    selectedConnRef = null;
    if (typeof syncWireDeleteBtn === "function") syncWireDeleteBtn();
  }
  if (!comp) {
    selectedId = null;
    if (editBar) editBar.classList.add("hidden");
    return;
  }
  selectedId = comp.id;
  if (editBar) editBar.classList.remove("hidden");
  const lInp = document.getElementById("edit-label-input");
  const tInp = document.getElementById("edit-pin-top");
  const bInp = document.getElementById("edit-pin-bot");
  const dInp = document.getElementById("edit-delay-input");if (dInp) {
  dInp.classList.toggle("hidden", !isTimerCoil(comp.type));
}
  const defs = getDefaultPins(comp.type);
  if (lInp) lInp.value = comp.label || "";
  if (tInp) tInp.value = comp.pinTop || defs.top;
  if (bInp) bInp.value = comp.pinBot || defs.bot;
  if (dInp && isTimerCoil(comp.type)) {
    dInp.value = comp.delay ?? 3;
  }
}

let activePushButtonId = null;
let activePointerId = null;

function releaseActivePushButton() {
  if (activePushButtonId) {
    const pb = state.components.find((x) => x.id === activePushButtonId);
    if (pb) pb.active = false;
    activePushButtonId = null;
  }
  activePointerId = null;
}

if (canvas) {
  
let dragConnObj = null;
let selectedConnRef = null;

function syncWireDeleteBtn() {
  const wBtn = document.getElementById("btn-delete-wire");
  const cBtn = document.getElementById("btn-delete-comp");
  const activeWire = Boolean(
    selectedConnRef && state && Array.isArray(state.connections) && state.connections.includes(selectedConnRef)
  );
  if (!activeWire) selectedConnRef = null;
  if (wBtn) wBtn.classList.toggle("hidden", !selectedConnRef);
  if (cBtn) cBtn.classList.toggle("hidden", Boolean(selectedConnRef));
}

function deleteSelectedWireNow() {
  if (!selectedConnRef || !state || !Array.isArray(state.connections)) return;
  const i = state.connections.indexOf(selectedConnRef);
  if (i === -1) return;
  pushHistory();
  state.connections.splice(i, 1);
  selectedConnRef = null;
  syncWireDeleteBtn();
  if (editBar) editBar.classList.add("hidden");
  setStatus("Kabel dihapus");
}

const wireDelBtnEl = document.getElementById("btn-delete-wire");
if (wireDelBtnEl) {
  wireDelBtnEl.addEventListener("click", (ev) => {
    ev.preventDefault();
    deleteSelectedWireNow();
  });
}

window.addEventListener("keydown", (ev) => {
  if ((ev.key === "Delete" || ev.key === "Backspace") && selectedConnRef) {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
      ev.preventDefault();
      deleteSelectedWireNow();
    }
  }
});
let dragConnStartWx = 0;
let dragConnStartWy = 0;
let dragConnOrigDx = 0;
let dragConnOrigDy = 0;

function _distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

const THREE_P_TYPES = new Set(["SOURCE_3P", "MCB_3P", "CONTACTOR_3P", "MOTOR_3P", "TOR_3P"]);
const THREE_P_LANES = [-14, 0, 14];
const THREE_P_NAMES = ["R", "S", "T"];

function is3PComp(comp) {
  return Boolean(comp && THREE_P_TYPES.has(comp.type));
}

function getLaneOffsetWorld(comp, laneIdx) {
  if (!is3PComp(comp)) return 0;
  const idx = Math.max(0, Math.min(2, Number(laneIdx || 0)));
  return THREE_P_LANES[idx];
}


function getEffectiveConnections() {
  const conns = Array.isArray(state.connections) ? state.connections : [];
  const out = [];
  conns.forEach((conn, rawIdx) => {
    const a = state.components.find((x) => x.id === conn.from);
    const b = state.components.find((x) => x.id === conn.to);
    if (a && b && typeof is3PComp === "function" && is3PComp(a) && is3PComp(b) && conn.phase !== "3P" && typeof conn.lane !== "number") {
      const names = typeof THREE_P_NAMES !== "undefined" ? THREE_P_NAMES : ["R", "S", "T"];
      [0, 1, 2].forEach((laneIdx) => {
        out.push({
          ...conn,
          phase: "3P",
          lane: laneIdx,
          phaseName: names[laneIdx],
          _parentConn: conn,
          _rawIdx: rawIdx,
        });
      });
    } else {
      out.push({ ...conn, _rawIdx: rawIdx });
    }
  });
  return out;
}

function _getWirePtsWorld(conn, a, b) {
  const aPort = conn.fromPort || "bot";
  const bPort = conn.toPort || "top";
  const [baseAx, awy] = getPortWorldPos(a, aPort);
  const [baseBx, bwy] = getPortWorldPos(b, bPort);
  const laneOffA = getLaneOffsetWorld(a, conn.lane);
  const laneOffB = getLaneOffsetWorld(b, conn.lane);
  const awx = baseAx + laneOffA;
  const bwx = baseBx + laneOffB;
  const dx = Number(conn.bendDx || 0);
  const dy = Number(conn.bendDy || 0);
  const midY = (awy + bwy) / 2 + dy;
  return { awx, awy, e1x: awx + dx, e2x: bwx + dx, midY, bwx, bwy };
}

function _hitWireWorld(wx, wy, tol) {
  if (!state || !Array.isArray(state.connections)) return null;
  for (let i = state.connections.length - 1; i >= 0; i--) {
    const conn = state.connections[i];
    const a = state.components.find((x) => x.id === conn.from);
    const b = state.components.find((x) => x.id === conn.to);
    if (!a || !b) continue;
    const p = _getWirePtsWorld(conn, a, b);
    const d1 = _distSeg(wx, wy, p.awx, p.awy, p.e1x, p.midY);
    const d2 = _distSeg(wx, wy, p.e1x, p.midY, p.e2x, p.midY);
    const d3 = _distSeg(wx, wy, p.e2x, p.midY, p.bwx, p.bwy);
    if (Math.min(d1, d2, d3) <= tol) return conn;
  }
  return null;
}

canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const [wx, wy] = toWorld(e.clientX - rect.left, e.clientY - rect.top);
    const hit = hitTest(wx, wy);

    if (wireMode) {
      if (!hit) return;
      const pickedPort = detectPortFromClick(hit, wy);
      const pickedPinLabel = getPortLabel(hit, pickedPort);
      if (!wireStartId) {
        wireStartId = hit.id;
        wireStartPort = pickedPort;
        selectComponent(hit);
        setStatus(`Asal kabel: ${hit.label} kutub ${pickedPinLabel} (${pickedPort === "top" ? "Atas" : "Bawah"}) — ketuk kutub tujuan`);
      } else {
        const startComp = state.components.find((x) => x.id === wireStartId);
        const startPort = wireStartPort || "bot";
        if (startComp && !(startComp.id === hit.id && startPort === pickedPort)) {
          pushHistory();
          if (typeof is3PComp === "function" && is3PComp(startComp) && is3PComp(hit)) {
            const names = typeof THREE_P_NAMES !== "undefined" ? THREE_P_NAMES : ["R", "S", "T"];
            [0, 1, 2].forEach((laneIdx) => {
              state.connections.push({
                from: startComp.id,
                fromPort: startPort,
                to: hit.id,
                toPort: pickedPort,
                phase: "3P",
                lane: laneIdx,
                phaseName: names[laneIdx],
              });
            });
            setStatus(`Terhubung 3 Kabel (R, S, T): ${startComp.label} → ${hit.label}`);
          } else {
            const ph = (startComp.type === "SINK_N" || hit.type === "SINK_N") ? "N" : "L1";
            state.connections.push({
              from: startComp.id,
              fromPort: startPort,
              to: hit.id,
              toPort: pickedPort,
              phase: ph,
            });
            const fromPin = getPortLabel(startComp, startPort);
            setStatus(`Terhubung: ${startComp.label}[${fromPin}] → ${hit.label}[${pickedPinLabel}]`);
          }
                } else if (startComp && startComp.id === hit.id && startPort === pickedPort) {
          setStatus("Kutub asal dan tujuan sama — pilih kutub lain");
        }
        wireStartId = null;
        wireStartPort = null;
      }
      return;
    }

    if (hit) {
      selectComponent(hit);
      const isSwitchComp = hit.type === "MCB_1P" || hit.type === "MCB_3P" || hit.type === "SELECTOR";
      if (isSwitchComp) {
        pushHistory();
        hit.active = !Boolean(hit.active);
        setStatus(`${hit.label}: ${hit.active ? "ON (Tertutup)" : "OFF (Terbuka)"}`);
      } else if (hit.type === "TOR_1P" || hit.type === "TOR_3P") {
        pushHistory();
        hit.tripped = !Boolean(hit.tripped);
        setStatus(`${hit.label}: ${hit.tripped ? "TRIP! (Klik lagi untuk RESET)" : "NORMAL / RESET"}`);
      } else if (isPushButton(hit.type)) {
        hit.active = true;
        activePushButtonId = hit.id;
        activePointerId = e.pointerId;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        setStatus(`Menekan: ${hit.label} (${hit.pinTop || ""}-${hit.pinBot || ""})`);
      } else {
        setStatus(`Terpilih: ${hit.label}`);
      }

      const isInteractivePlayControl = isPushButton(hit.type) || isSwitchComp || hit.type === "TOR_1P" || hit.type === "TOR_3P";
      if (!(isPlaying && isInteractivePlayControl)) {
        pushHistory();
        dragId = hit.id;
        dragOffsetX = wx - hit.x;
        dragOffsetY = wy - hit.y;
        activePointerId = e.pointerId;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      }
    } else {
      selectComponent(null);
      const hitW = _hitWireWorld(wx, wy, 18 / Math.max(0.35, zoom));
      if (hitW) {
        selectedConnRef = hitW;
        if (editBar) editBar.classList.remove("hidden");
        syncWireDeleteBtn();
        dragConnObj = hitW;
        dragConnStartWx = wx;
        dragConnStartWy = wy;
        dragConnOrigDx = Number(hitW.bendDx || 0);
        dragConnOrigDy = Number(hitW.bendDy || 0);
        activePointerId = e.pointerId;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        pushHistory();
        setStatus("Menggeser jalur kabel (kedua ujung tetap menempel)");
      } else {
        panActive = true;
        panStartX = e.clientX - panX;
        panStartY = e.clientY - panY;
      }
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (dragId) {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const [wx, wy] = toWorld(e.clientX - rect.left, e.clientY - rect.top);
      const comp = state.components.find((x) => x.id === dragId);
      if (comp) {
        comp.x = Math.round((wx - dragOffsetX) / 12) * 12;
        comp.y = Math.round((wy - dragOffsetY) / 12) * 12;
      }
    } else if (dragConnObj) {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const [wx, wy] = toWorld(e.clientX - rect.left, e.clientY - rect.top);
      dragConnObj.bendDx = Math.round((dragConnOrigDx + (wx - dragConnStartWx)) / 6) * 6;
      dragConnObj.bendDy = Math.round((dragConnOrigDy + (wy - dragConnStartWy)) / 6) * 6;
    } else if (panActive) {
      e.preventDefault();
      panX = e.clientX - panStartX;
      panY = e.clientY - panStartY;
    }
  });

  const onPointerFinish = (e) => {
    if (activePointerId === null || e.pointerId === activePointerId) {
      const wasPb = activePushButtonId;
      releaseActivePushButton();
      if (wasPb && isPlaying) {
        const k1Energized = state.components.some(
          (c) => c.type === "COIL" && c.energized && extractTag(c.label) === "K1"
        );
        if (k1Energized) {
          setStatus("K1 TERKUNCI (13-14 aktif)");
        }
      }
    }
    dragId = null;
    dragConnObj = null;
    panActive = false;
  };

  canvas.addEventListener("pointerup", onPointerFinish);
  canvas.addEventListener("pointercancel", onPointerFinish);
  canvas.addEventListener("lostpointercapture", onPointerFinish);
  window.addEventListener("pointerup", onPointerFinish);
}

const byId = (id) => document.getElementById(id);
const btnPlay = byId("btn-play");
const btnWire = byId("btn-wire");
const btnUndo = byId("btn-undo");
const btnRedo = byId("btn-redo");
const btnZoomIn = byId("btn-zoom-in");
const btnZoomOut = byId("btn-zoom-out");
const btnLibrary = byId("btn-library");
const btnMenu = byId("btn-menu");
const libPanel = byId("library-panel");
const menuPanel = byId("menu-panel");
const closeLib = byId("close-library");
const closeMenu = byId("close-menu");

if (btnPlay) {
  btnPlay.addEventListener("click", () => {
    isPlaying = !isPlaying;
    btnPlay.textContent = isPlaying ? "■ STOP" : "▶ PLAY";
    btnPlay.classList.toggle("active", isPlaying);
    setStatus(isPlaying ? "Simulasi berjalan — tekan tombol/kontak untuk menguji" : "Simulasi dihentikan");
  });
}
if (btnWire) {
  btnWire.addEventListener("click", () => {
    wireMode = !wireMode;
    wireStartId = null;
    wireStartPort = null;
    btnWire.classList.toggle("active", wireMode);
    setStatus(wireMode ? "Mode KABEL aktif" : "Mode KABEL nonaktif");
  });
}
if (btnUndo) {
  btnUndo.addEventListener("click", () => {
    if (!historyStack.length) return;
    redoStack.push(JSON.stringify(state));
    state = JSON.parse(historyStack.pop());
    selectComponent(null);
    setStatus("Undo");
  });
}
if (btnRedo) {
  btnRedo.addEventListener("click", () => {
    if (!redoStack.length) return;
    historyStack.push(JSON.stringify(state));
    state = JSON.parse(redoStack.pop());
    selectComponent(null);
    setStatus("Redo");
  });
}
if (btnZoomIn) btnZoomIn.addEventListener("click", () => { zoom = Math.min(2.2, +(zoom + 0.15).toFixed(2)); });
if (btnZoomOut) btnZoomOut.addEventListener("click", () => { zoom = Math.max(0.5, +(zoom - 0.15).toFixed(2)); });

if (btnLibrary && libPanel) {
  btnLibrary.addEventListener("click", () => {
    libPanel.classList.toggle("hidden");
    if (menuPanel) menuPanel.classList.add("hidden");
  });
}
if (closeLib && libPanel) closeLib.addEventListener("click", () => libPanel.classList.add("hidden"));
if (btnMenu && menuPanel) {
  btnMenu.addEventListener("click", () => {
    menuPanel.classList.toggle("hidden");
    if (libPanel) libPanel.classList.add("hidden");
  });
}
if (closeMenu && menuPanel) closeMenu.addEventListener("click", () => menuPanel.classList.add("hidden"));

const btnSaveEdit = byId("btn-save-edit");
const btnDelComp = byId("btn-delete-comp");
if (btnSaveEdit) {
  btnSaveEdit.addEventListener("click", () => {
    const comp = state.components.find((x) => x.id === selectedId);
    if (!comp) return;
    pushHistory();
    const lInp = byId("edit-label-input");
    const tInp = byId("edit-pin-top");
    const bInp = byId("edit-pin-bot");
    const dInp = byId("edit-delay-input");
    if (lInp) comp.label = lInp.value;
    if (tInp) comp.pinTop = tInp.value;
    if (bInp) comp.pinBot = bInp.value;
    if (dInp && dInp.value !== "") comp.delay = Math.max(0.5, Number(dInp.value) || 3);
    if (editBar) editBar.classList.add("hidden");
    setStatus(`Tersimpan: ${comp.label}`);
  });
}
if (btnDelComp) {
  btnDelComp.addEventListener("click", () => {
    if (!selectedId) return;
    pushHistory();
    state.components = state.components.filter((x) => x.id !== selectedId);
    state.connections = state.connections.filter((x) => x.from !== selectedId && x.to !== selectedId);
    selectComponent(null);
    setStatus("Komponen dihapus");
  });
}

const btnSaveJson = byId("menu-save-json");
const btnLoadJson = byId("menu-load-json");
const btnResetDef = byId("menu-reset-default");
const btnClearWires = byId("menu-clear-wires");
const btnClearAllMenu = byId("menu-clear-all");
const fileJsonInput = byId("file-json-input");
const schemeTitleInput = byId("scheme-title-input");
const savedSchemesList = byId("saved-schemes-list");

const STORAGE_SCHEMES_KEY = "simurelay_saved_schemes_v1";

function getSavedSchemes() {
  try {
    const raw = localStorage.getItem(STORAGE_SCHEMES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function setSavedSchemes(list) {
  try {
    localStorage.setItem(STORAGE_SCHEMES_KEY, JSON.stringify(list));
  } catch (e) {}
}

function sanitizeFileName(name) {
  const clean = String(name || "simurelay-skema")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return clean || "simurelay-skema";
}

function applyLoadedState(parsed, titleLabel) {
  if (!parsed || !Array.isArray(parsed.components) || !Array.isArray(parsed.connections)) {
    setStatus("Format skema tidak valid");
    return false;
  }
  pushHistory();
  state = JSON.parse(JSON.stringify(parsed));
  selectComponent(null);
  if (schemeTitleInput && titleLabel) {
    schemeTitleInput.value = titleLabel;
  }
  if (typeof render === "function") {
    try { render(); } catch (e) {}
  }
  setStatus(`Skema dimuat: ${titleLabel || "Tanpa Judul"}`);
  return true;
}

function renderSavedSchemesList() {
  if (!savedSchemesList) return;
  const list = getSavedSchemes();
  savedSchemesList.innerHTML = "";
  if (list.length === 0) {
    const empty = document.createElement("div");
    empty.style.fontSize = "11px";
    empty.style.opacity = "0.7";
    empty.textContent = "Belum ada skema tersimpan.";
    savedSchemesList.appendChild(empty);
    return;
  }
  list.forEach((item, index) => {
    const row = document.createElement("div");
    row.style.display = "flex";
    row.style.gap = "4px";
    row.style.alignItems = "center";

    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.style.flex = "1";
    loadBtn.style.textAlign = "left";
    loadBtn.style.overflow = "hidden";
    loadBtn.style.textOverflow = "ellipsis";
    loadBtn.style.whiteSpace = "nowrap";
    loadBtn.textContent = `📂 ${item.title}`;
    loadBtn.addEventListener("click", () => {
      if (applyLoadedState(item.data, item.title)) {
        if (menuPanel) menuPanel.classList.add("hidden");
      }
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.textContent = "🗑";
    delBtn.title = "Hapus skema tersimpan";
    delBtn.style.width = "36px";
    delBtn.style.padding = "6px 0";
    delBtn.addEventListener("click", () => {
      const current = getSavedSchemes();
      current.splice(index, 1);
      setSavedSchemes(current);
      renderSavedSchemesList();
      setStatus(`Dihapus: ${item.title}`);
    });

    row.appendChild(loadBtn);
    row.appendChild(delBtn);
    savedSchemesList.appendChild(row);
  });
}

(function migrateLegacyScheme() {
  try {
    const legacy = localStorage.getItem("simurelay_saved_json");
    if (legacy && getSavedSchemes().length === 0) {
      const parsed = JSON.parse(legacy);
      if (Array.isArray(parsed.components) && Array.isArray(parsed.connections)) {
        setSavedSchemes([{ title: "Skema Tersimpan 1", updatedAt: Date.now(), data: parsed }]);
      }
    }
  } catch (e) {}
  renderSavedSchemesList();
})();

if (btnMenu) {
  btnMenu.addEventListener("click", () => {
    renderSavedSchemesList();
  });
}

if (btnSaveJson) {
  btnSaveJson.addEventListener("click", () => {
    const existing = getSavedSchemes();
    const rawTitle = schemeTitleInput ? schemeTitleInput.value.trim() : "";
    const title = rawTitle || `Skema ${existing.length + 1}`;
    if (schemeTitleInput && !rawTitle) {
      schemeTitleInput.value = title;
    }

    const snapshot = JSON.parse(JSON.stringify(state));
    const rawJson = JSON.stringify({ title, ...snapshot }, null, 2);

    try { localStorage.setItem("simurelay_saved_json", rawJson); } catch (e) {}

    const idx = existing.findIndex((x) => x.title.toLowerCase() === title.toLowerCase());
    const entry = { title, updatedAt: Date.now(), data: snapshot };
    if (idx >= 0) {
      existing[idx] = entry;
    } else {
      existing.unshift(entry);
    }
    setSavedSchemes(existing);
    renderSavedSchemesList();

    const isNativeCapacitor = Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    if (!isNativeCapacitor) {
      try {
        const blob = new Blob([rawJson], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${sanitizeFileName(title)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (e) {}
    }

    setStatus(`Tersimpan: "${title}"`);
    if (menuPanel) menuPanel.classList.add("hidden");
  });
}
if (btnLoadJson) {
  btnLoadJson.addEventListener("click", () => {
    if (fileJsonInput) fileJsonInput.click();
  });
}
if (fileJsonInput) {
  fileJsonInput.addEventListener("change", (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const parsed = JSON.parse(String(r.result || "{}"));
        const titleFromFile = parsed.title || f.name.replace(/\.json$/i, "");
        if (applyLoadedState(parsed, titleFromFile)) {
          const existing = getSavedSchemes();
          const idx = existing.findIndex((x) => x.title.toLowerCase() === titleFromFile.toLowerCase());
          const entry = {
            title: titleFromFile,
            updatedAt: Date.now(),
            data: { components: parsed.components, connections: parsed.connections }
          };
          if (idx >= 0) existing[idx] = entry;
          else existing.unshift(entry);
          setSavedSchemes(existing);
          renderSavedSchemesList();
        }
      } catch (e) { setStatus("File JSON tidak valid"); }
      if (menuPanel) menuPanel.classList.add("hidden");
      fileJsonInput.value = "";
    };
    r.readAsText(f);
  });
}
if (btnResetDef) {
  btnResetDef.addEventListener("click", () => {
    pushHistory();
    state = createInitialState();
    selectComponent(null);
    setStatus("Skema direset ke awal");
    if (menuPanel) menuPanel.classList.add("hidden");
  });
}
if (btnClearWires) {
  btnClearWires.addEventListener("click", () => {
    pushHistory();
    state.connections = [];
    setStatus("Semua kabel dihapus");
    if (menuPanel) menuPanel.classList.add("hidden");
  });
}
if (btnClearAllMenu) {
  btnClearAllMenu.addEventListener("click", () => {
    pushHistory();
    state.components = [];
    state.connections = [];
    selectComponent(null);
    setStatus("Kanvas dikosongkan");
    if (menuPanel) menuPanel.classList.add("hidden");
  });
}

document.querySelectorAll("#library-panel button[data-type]").forEach((btn) => {
  btn.addEventListener("click", () => {
    pushHistory();
    const type = btn.getAttribute("data-type");
    const label = btn.getAttribute("data-label") || type;
    const defs = getDefaultPins(type);
    const comp = {
      id: nextId(type),
      type,
      label,
      color: btn.getAttribute("data-color") || undefined,
      pinTop: btn.getAttribute("data-pin-top") || defs.top,
      pinBot: btn.getAttribute("data-pin-bot") || defs.bot,
      x: 220,
      y: 220,
      w: 36,
      h: type === "COIL" || isTimerCoil(type) ? 54 : 52,
      active: false,
      energized: false,
      delay: 3,
      elapsed: 0,
      timerDone: false
    };
    state.components.push(comp);
    selectComponent(comp);
    if (libPanel) libPanel.classList.add("hidden");
    setStatus(`Ditambahkan: ${label}`);
  });
});

requestAnimationFrame(draw);
