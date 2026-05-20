// ==UserScript==
// @name         Sinarm CAC
// @namespace    sinarm-cac
// @version      1.0.0
// @description  Floating UI that groups processos by status, stores status locally, and shows change badge
// @match        *://servicos.pf.gov.br/*
// @grant        GM_notification
// ==/UserScript==

(() => {
  const ENDPOINT =
    "https://servicos.pf.gov.br/sisgcorpregistro/api/solicitacao-servico/listagem?page=0&size=20&sort=dtEntradaSolicitacaoSeg,ASC";
  const CLICK_URL =
    "https://servicos.pf.gov.br/sisgcorp-cliente-web-externo/#/listar-processos";
  const LS_KEY = "pf_process_monitor_v2";
  const UI_ID = "pf-process-monitor-ui";
  const LS_COLLAPSE_KEY = "pf_process_monitor_collapsed_groups_v1";

  function getAuthorizationFromSessionStorage() {
    const commonKeys = ["Authorization", "authorization", "token", "access_token"];
    for (const k of commonKeys) {
      const v = sessionStorage.getItem(k);
      if (!v) continue;
      if (v.startsWith("Bearer ")) return v;
      return `Bearer ${v}`;
    }

    for (let i = 0; i < sessionStorage.length; i++) {
      const val = sessionStorage.getItem(sessionStorage.key(i));
      if (!val) continue;
      if (val.startsWith?.("Bearer ")) return val;
      try {
        const p = JSON.parse(val);
        if (p?.Authorization?.startsWith?.("Bearer ")) return p.Authorization;
        if (p?.authorization?.startsWith?.("Bearer ")) return p.authorization;
        if (p?.access_token) return `Bearer ${p.access_token}`;
        if (p?.token) return p.token.startsWith("Bearer ") ? p.token : `Bearer ${p.token}`;
      } catch (_) {}
    }
    return null;
  }

  async function waitForAuthorization(timeoutMs = 120000, pollMs = 500) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const token = getAuthorizationFromSessionStorage();
      if (token) return token;
      await new Promise((r) => setTimeout(r, pollMs));
    }
    return null;
  }

  function loadStored() {
    try {
      const data = JSON.parse(localStorage.getItem(LS_KEY)) || {};
      return {
        updatedAt: data.updatedAt || null,
        processes: Array.isArray(data.processes) ? data.processes : [],
        statusById: data.statusById || {}
      };
    } catch {
      return { updatedAt: null, processes: [], statusById: {} };
    }
  }

  function saveStored(processes) {
    const statusById = {};
    for (const p of processes) statusById[String(p.idSolicitacao)] = p.situacaoProcessoSolicitacao || "";
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({ updatedAt: Date.now(), processes, statusById })
    );
    return statusById;
  }

  function loadCollapsedGroups() {
    try {
      return JSON.parse(localStorage.getItem(LS_COLLAPSE_KEY)) || {};
    } catch {
      return {};
    }
  }

  function saveCollapsedGroups(map) {
    localStorage.setItem(LS_COLLAPSE_KEY, JSON.stringify(map));
  }

  function groupByStatus(processes) {
    return processes.reduce((acc, p) => {
      const s = p.situacaoProcessoSolicitacao || "Sem status";
      (acc[s] ||= []).push(p);
      return acc;
    }, {});
  }

  function makeDraggable(root, handle) {
    let d = false, sx = 0, sy = 0, sl = 0, st = 0;
    handle.addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return;
      d = true;
      const r = root.getBoundingClientRect();
      sl = r.left; st = r.top; sx = e.clientX; sy = e.clientY;
      root.style.left = `${sl}px`; root.style.top = `${st}px`; root.style.right = "auto";
      handle.style.cursor = "grabbing";
      e.preventDefault();
    });
    document.addEventListener("mousemove", (e) => {
      if (!d) return;
      const left = Math.max(0, Math.min(sl + (e.clientX - sx), window.innerWidth - root.offsetWidth));
      const top = Math.max(0, Math.min(st + (e.clientY - sy), window.innerHeight - root.offsetHeight));
      root.style.left = `${left}px`; root.style.top = `${top}px`;
    });
    document.addEventListener("mouseup", () => {
      d = false; handle.style.cursor = "move";
    });
  }

  function createUI() {
    if (document.getElementById(UI_ID)) return document.getElementById(UI_ID);
    const root = document.createElement("div");
    root.id = UI_ID;
    root.innerHTML = `
      <div class="pf-header">
        <strong>Processos PF</strong>
        <div class="pf-actions">
          <span id="pf-badge" class="pf-badge" style="display:none">0</span>
          <button id="pf-refresh">Atualizar</button>
          <button id="pf-toggle">_</button>
        </div>
      </div>
      <div id="pf-body" class="pf-body">
        <div id="pf-status">Inicializando...</div>
        <div id="pf-list"></div>
      </div>
    `;
    const style = document.createElement("style");
    style.textContent = `
      #${UI_ID}{position:fixed;top:16px;right:16px;width:380px;max-height:80vh;background:#111;color:#f5f5f5;z-index:999999;border:1px solid #333;border-radius:10px;font:13px/1.4 Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);overflow:hidden}
      #${UI_ID} .pf-header{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#1b1b1b;border-bottom:1px solid #333;cursor:move;user-select:none}
      #${UI_ID} .pf-actions{display:flex;gap:6px;align-items:center}
      #${UI_ID} button{background:#2b2b2b;color:#fff;border:1px solid #444;border-radius:6px;padding:4px 8px;cursor:pointer}
      #${UI_ID} .pf-badge{min-width:18px;height:18px;border-radius:999px;background:#e53935;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:11px;padding:0 6px}
      #${UI_ID} .pf-body{padding:10px;overflow:auto;max-height:calc(80vh - 48px)}
      #${UI_ID} .pf-group{margin-bottom:10px;border:1px solid #333;border-radius:8px;overflow:hidden}
      #${UI_ID} .pf-group-title{padding:8px;background:#222;font-weight:700;display:flex;align-items:center;justify-content:space-between;cursor:pointer;user-select:none}
      #${UI_ID} .pf-group-title:hover{background:#2a2a2a}
      #${UI_ID} .pf-caret{font-size:12px;color:#bbb}
      #${UI_ID} .pf-group-items{display:block}
      #${UI_ID} .pf-group-items.is-collapsed{display:none}
      #${UI_ID} .pf-item-link{display:block;padding:8px;border-top:1px solid #2f2f2f;color:#f5f5f5;text-decoration:none}
      #${UI_ID} .pf-item-link:hover{background:#202020}
      #${UI_ID} .pf-muted{color:#bbb;font-size:12px}
      #${UI_ID} .pf-empty{color:#aaa}
    `;
    document.head.appendChild(style);
    document.body.appendChild(root);

    const body = root.querySelector("#pf-body");
    root.querySelector("#pf-toggle").addEventListener("click", () => {
      body.style.display = body.style.display === "none" ? "block" : "none";
    });
    makeDraggable(root, root.querySelector(".pf-header"));
    return root;
  }

  async function fetchProcesses(auth) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({})
    });
    if (!res.ok) {
      const e = new Error(`HTTP ${res.status}`);
      e.status = res.status;
      throw e;
    }
    const data = await res.json();
    return Array.isArray(data?.content) ? data.content : [];
  }

  async function fetchProcessesWithRetry(auth, maxGatewayRetries = 5) {
    let attempt = 0;
    while (true) {
      try {
        return await fetchProcesses(auth);
      } catch (err) {
        if (err?.status !== 504 || attempt >= maxGatewayRetries) throw err;
        attempt++;
        await new Promise((r) => setTimeout(r, 1200 * attempt));
      }
    }
  }

  function render(groups, changedCount, statusText) {
    const ui = createUI();
    const statusEl = ui.querySelector("#pf-status");
    const listEl = ui.querySelector("#pf-list");
    const badge = ui.querySelector("#pf-badge");
    const collapsedMap = loadCollapsedGroups();

    badge.style.display = changedCount > 0 ? "inline-flex" : "none";
    badge.textContent = String(changedCount);
    statusEl.textContent = statusText;
    listEl.innerHTML = "";

    const statuses = Object.keys(groups);
    if (!statuses.length) {
      listEl.innerHTML = `<div class="pf-empty">Nenhum processo com protocolo encontrado.</div>`;
      return;
    }

    statuses.forEach((status) => {
      const section = document.createElement("div");
      section.className = "pf-group";

      const title = document.createElement("div");
      title.className = "pf-group-title";
      const collapsed = collapsedMap[status] === true;
      title.innerHTML = `
        <span>${status} (${groups[status].length})</span>
        <span class="pf-caret">${collapsed ? "▸" : "▾"}</span>
      `;

      const items = document.createElement("div");
      items.className = `pf-group-items${collapsed ? " is-collapsed" : ""}`;

      title.addEventListener("click", () => {
        const isCollapsed = items.classList.toggle("is-collapsed");
        title.querySelector(".pf-caret").textContent = isCollapsed ? "▸" : "▾";
        const nextMap = loadCollapsedGroups();
        nextMap[status] = isCollapsed;
        saveCollapsedGroups(nextMap);
      });

      groups[status].forEach((p) => {
        const link = document.createElement("a");
        link.className = "pf-item-link";
        link.href = CLICK_URL;
        link.innerHTML = `
          <div><strong>ID:</strong> ${p.idSolicitacao}</div>
          <div><strong>Protocolo:</strong> ${p.protocoloNroSolicitacao}</div>
          <div><strong>Posição na fila:</strong> ${p.posicaoFilaSolicitacao ?? "-"}</div>
          <div><strong>Situação GRU:</strong> ${p.situacaoGruSolicitacao || "-"}</div>
          <div class="pf-muted">${p.tipoServicoSolicitacao || ""}</div>
        `;
        items.appendChild(link);
      });

      section.appendChild(title);
      section.appendChild(items);
      listEl.appendChild(section);
    });
  }

  async function run() {
    const stored = loadStored();

    if (stored.processes.length) {
      const ts = stored.updatedAt ? new Date(stored.updatedAt).toLocaleString() : "cache";
      render(groupByStatus(stored.processes), 0, `Mostrando cache (${ts}). Aguardando token...`);
    } else {
      render({}, 0, "Aguardando token de autorização...");
    }

    const auth = await waitForAuthorization(120000, 500);
    if (!auth) {
      const ui = createUI();
      ui.querySelector("#pf-status").textContent = "Token não encontrado (timeout de 120s).";
      return;
    }

    try {
      const all = await fetchProcessesWithRetry(auth, 5);
      const filtered = all.filter(
        (p) => p && typeof p.protocoloNroSolicitacao === "string" && p.protocoloNroSolicitacao.trim() !== ""
      );

      const prev = stored.statusById || {};
      const currentStatusById = saveStored(filtered);

      let changedCount = 0;
      for (const id of Object.keys(currentStatusById)) {
        if (prev[id] !== undefined && prev[id] !== currentStatusById[id]) changedCount++;
      }

      render(
        groupByStatus(filtered),
        changedCount,
        `Última atualização: ${new Date().toLocaleString()}`
      );
    } catch (err) {
      const ui = createUI();
      ui.querySelector("#pf-status").textContent = `Erro ao buscar processos: ${err.message}`;
    }
  }

  createUI().querySelector("#pf-refresh").addEventListener("click", run);
  run();
})();