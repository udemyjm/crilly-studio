const $ = (id) => document.getElementById(id);
let job = null, clip = null, settings = {}, steps = [], source = null, loadToken = 0;

async function api(path, options = {}) {
  if (options.json) {
    options = { ...options, body: JSON.stringify(options.json), headers: { "Content-Type": "application/json" } };
  }
  const res = await fetch("/api" + path, options);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = typeof data?.detail === "string" ? data.detail
      : data?.detail?.map?.((d) => `${d.loc?.join(".")} : ${d.msg}`).join("\n");
    throw new Error(detail || `Erreur ${res.status} ${res.statusText} sur ${path}`);
  }
  return data;
}

function show(view) {
  for (const id of ["viewImport", "viewProgress", "viewEditor"]) $(id).hidden = id !== view;
}

function banner(text) { $("banner").textContent = text || ""; $("banner").hidden = !text; }

async function askKey() {
  const key = prompt("Clé API Gemini (aistudio.google.com/apikey). Elle reste dans le fichier .env local.");
  if (!key) return;
  try { await api("/key", { method: "POST", json: { key } }); banner(""); }
  catch (e) { alert(e.message); }
}

/* Titre, conseil et détail technique repliable avec bouton de copie. */
function showError(box, error) {
  box.hidden = !error;
  if (!error) { box.replaceChildren(); delete box.dataset.shown; return; }
  const info = typeof error === "string" ? { title: error, hint: "", detail: "" } : error;
  const signature = JSON.stringify(info);
  if (box.dataset.shown === signature) return; // ne pas refermer le détail ouvert
  box.dataset.shown = signature;
  const nodes = [el("strong", info.step ? `${info.step} : ${info.title}` : info.title)];
  if (info.hint) nodes.push(el("p", info.hint, "hint"));
  if (info.detail) {
    const details = document.createElement("details");
    const button = el("button", "Copier le détail", "ghost");
    button.type = "button";
    button.onclick = () => copy(button, `${info.title}\n\n${info.detail}`);
    details.append(el("summary", "Détail technique"), button, el("pre", info.detail));
    nodes.push(details);
  }
  box.replaceChildren(...nodes);
}

/* ---------- Accueil ---------- */

async function home() {
  source?.close();
  job = clip = null;
  $("video").pause();
  location.hash = "";
  show("viewImport");
  const jobs = await api("/jobs");
  const labels = { done: "prêt", error: "en échec", running: "en cours", queued: "en attente" };
  $("history").replaceChildren(...jobs.map((j) => {
    const row = el("div", "", "project");
    const open = el("button", "", "open");
    open.append(el("span", j.title), el("span", j.status === "done" ? `${j.clips} clips` : labels[j.status], "muted"));
    open.onclick = () => openJob(j.id);
    const remove = el("button", "✕", "danger");
    remove.title = "Supprimer";
    remove.setAttribute("aria-label", `Supprimer ${j.title}`);
    remove.onclick = () => deleteProject(j.id);
    row.append(open, remove);
    return row;
  }));
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text ?? "";
  if (className) node.className = className;
  return node;
}

function chosenFile(file) {
  const transfer = new DataTransfer();
  if (file) transfer.items.add(file);
  $("file").files = transfer.files;
  $("dropText").textContent = file ? file.name : "ou dépose un fichier .mp4 .mov .mkv .webm";
}

$("drop").ondragover = (e) => { e.preventDefault(); $("drop").classList.add("over"); };
$("drop").ondragleave = () => $("drop").classList.remove("over");
$("drop").ondrop = (e) => { e.preventDefault(); $("drop").classList.remove("over"); chosenFile(e.dataTransfer.files[0]); };
$("file").onchange = () => chosenFile($("file").files[0]);

$("importForm").onsubmit = async (e) => {
  e.preventDefault();
  const file = $("file").files[0], url = $("url").value.trim();
  if (!file && !url) return alert("Ajoute un lien ou un fichier.");
  const form = new FormData();
  if (file) form.append("file", file); else form.append("url", url);
  form.append("options", JSON.stringify({
    mode: document.querySelector("[name=mode]:checked").value,
    clip_count: Number($("count").value), language: $("lang").value, content: $("content").value,
  }));
  $("submit").disabled = true;
  $("submit").textContent = file ? "Envoi du fichier…" : "Démarrage…";
  try {
    const { id } = await api("/jobs", { method: "POST", body: form });
    chosenFile(null); $("url").value = "";
    openJob(id);
  } catch (err) { alert(err.message); }
  $("submit").disabled = false;
  $("submit").textContent = "Générer les clips";
};

/* ---------- Progression ---------- */

async function openJob(id) {
  source?.close();
  location.hash = id;
  try { job = await api(`/jobs/${id}`); } catch { return home(); }
  if (job.status === "done") return openEditor();
  renderProgress();
  if (job.status === "error") return;
  source = new EventSource(`/api/jobs/${id}/events`);
  source.onmessage = (e) => {
    job = JSON.parse(e.data);
    if (job.status === "done") { source.close(); openEditor(); }
    else { renderProgress(); if (job.status === "error") source.close(); }
  };
}

function renderProgress() {
  show("viewProgress");
  $("progressTitle").textContent = job.title;
  $("steps").replaceChildren(...steps.map((s) => {
    const value = job.progress[s.key] || 0;
    const li = el("li", `${s.label} ${value >= 1 ? "✓" : value > 0 ? Math.round(value * 100) + " %" : ""}`,
      job.step === s.key || value >= 1 ? "on" : "");
    const bar = el("div", "", "bar"), fill = el("i");
    fill.style.width = `${value * 100}%`;
    bar.append(fill); li.append(bar);
    return li;
  }));
  const failed = job.status === "error";
  $("errorActions").hidden = !failed;
  showError($("progressError"), failed ? job.error : null);
}

$("retry").onclick = async () => { await api(`/jobs/${job.id}/retry`, { method: "POST" }); openJob(job.id); };
async function deleteProject(id) {
  if (!confirm("Supprimer ce projet, sa vidéo source et ses clips exportés ?")) return;
  $("video").removeAttribute("src"); $("video").load(); // libère le fichier (Windows)
  try { await api(`/jobs/${id}`, { method: "DELETE" }); await home(); }
  catch (e) { alert(e.message); }
}
$("remove").onclick = () => deleteProject(job.id);
$("removeProject").onclick = () => deleteProject(job.id);

/* ---------- Éditeur ---------- */

function openEditor() {
  show("viewEditor");
  settings = {};
  $("clips").replaceChildren(...[...job.clips].sort((a, b) => b.viral_score - a.viral_score).map((c) => {
    const b = document.createElement("button");
    b.dataset.id = c.id;
    b.title = c.viral_reason;
    const text = el("span");
    text.append(el("strong", c.hook_title), el("small", c.summary));
    b.append(el("span", c.viral_score, "score"), text);
    b.onclick = () => selectClip(c);
    return b;
  }));
  if (job.analysis_note) $("clips").append(el("p", job.analysis_note, "muted"));
  if (job.approximate) $("clips").prepend(el("p", "Horodatages approximatifs (modèle de repli) : vérifie la synchro.", "stale"));
  selectClip([...job.clips].sort((a, b) => b.viral_score - a.viral_score)[0]);
}

function settingsFor(c) {
  settings[c.id] ??= {
    start: c.start_time, end: c.end_time, mode: job.options.mode, facecam: job.options.facecam,
    style: "hormozi", position: job.options.mode === "gaming_split" ? "middle" : "bottom",
    silences: false, normalize: true, preview: null, hd: null, stale: false, running: null, error: null,
  };
  return settings[c.id];
}

function selectClip(c) {
  clip = c;
  const s = settingsFor(c);
  for (const b of $("clips").querySelectorAll("button")) b.classList.toggle("active", b.dataset.id === c.id);
  $("mode").value = s.mode;
  $("silences").checked = s.silences;
  $("normalize").checked = s.normalize;
  syncTimes(); syncChoices(); syncFacecam(); refreshStage(); loadWords();
  $("pickerImg").src = `/api/jobs/${job.id}/frame?t=${s.start + 2}`;
}

function changed() {
  const s = settingsFor(clip);
  s.stale = !!(s.preview || s.hd);
  s.dirty = s.stale;
  refreshStage();
}

function syncTimes() {
  const s = settingsFor(clip), max = job.media.duration;
  for (const [key, range, input] of [["start", $("startRange"), $("start")], ["end", $("endRange"), $("end")]]) {
    range.min = Math.max(0, clip[key + "_time"] - 30).toFixed(1);
    range.max = Math.min(max, clip[key + "_time"] + 30).toFixed(1);
    range.value = s[key];
    input.value = s[key].toFixed(1);
  }
  $("length").textContent = `Durée : ${(s.end - s.start).toFixed(1)} s`;
  $("srt").href = `/api/jobs/${job.id}/clips/${clip.id}/srt?start=${s.start}&end=${s.end}`;
}

function setTime(key, value) {
  const s = settingsFor(clip), max = job.media.duration;
  if (!Number.isFinite(value)) return syncTimes();
  value = Math.round(value * 10) / 10;
  s[key] = key === "start" ? Math.min(Math.max(0, value), s.end - 1)
                           : Math.max(Math.min(max, value), s.start + 1);
  syncTimes(); changed();
}

for (const [id, key] of [["start", "start"], ["end", "end"], ["startRange", "start"], ["endRange", "end"]]) {
  $(id).onchange = () => { setTime(key, parseFloat($(id).value)); loadWords(); };
  if (id.endsWith("Range")) $(id).oninput = () => setTime(key, parseFloat($(id).value));
}

async function loadWords() {
  const s = settingsFor(clip), token = ++loadToken;
  const words = await api(`/jobs/${job.id}/words?start=${s.start}&end=${s.end}`);
  if (token !== loadToken) return;
  $("words").replaceChildren(...words.map((w) => {
    const input = document.createElement("input");
    input.value = w.word;
    input.title = `${w.start.toFixed(1)} s`;
    input.size = Math.max(2, w.word.length);
    input.oninput = () => { input.size = Math.max(2, input.value.length); };
    input.onchange = () => {
      pendingEdit = api(`/jobs/${job.id}/words`, { method: "PATCH", json: { edits: { [w.i]: input.value } } })
        .then(changed).catch((e) => alert(e.message));
    };
    return input;
  }));
}
let pendingEdit = Promise.resolve();

function syncChoices() {
  const s = settingsFor(clip);
  for (const b of $("styles").children) b.classList.toggle("active", b.dataset.style === s.style);
  for (const b of $("position").children) b.classList.toggle("active", b.dataset.pos === s.position);
}

$("styles").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  settingsFor(clip).style = b.dataset.style; syncChoices(); changed();
};
$("position").onclick = (e) => {
  if (!e.target.dataset.pos) return;
  settingsFor(clip).position = e.target.dataset.pos; syncChoices(); changed();
};
$("mode").onchange = () => { settingsFor(clip).mode = $("mode").value; syncFacecam(); changed(); };
$("silences").onchange = () => { settingsFor(clip).silences = $("silences").checked; changed(); };
$("normalize").onchange = () => { settingsFor(clip).normalize = $("normalize").checked; changed(); };

/* Sélection de la facecam */
function syncFacecam() {
  const s = settingsFor(clip), r = s.facecam;
  $("facecamBox").hidden = s.mode !== "gaming_split";
  $("rect").hidden = !r;
  if (r) Object.assign($("rect").style, { left: r.x * 100 + "%", top: r.y * 100 + "%", width: r.w * 100 + "%", height: r.h * 100 + "%" });
}

let drag = null;
const point = (e) => {
  const box = $("pickerImg").getBoundingClientRect();
  const clamp = (v) => Math.min(1, Math.max(0, v));
  return [clamp((e.clientX - box.left) / box.width), clamp((e.clientY - box.top) / box.height)];
};
$("picker").onpointerdown = (e) => { drag = point(e); $("picker").setPointerCapture(e.pointerId); };
$("picker").onpointermove = (e) => {
  if (!drag) return;
  const [x, y] = point(e);
  const rect = { x: Math.min(x, drag[0]), y: Math.min(y, drag[1]), w: Math.abs(x - drag[0]), h: Math.abs(y - drag[1]) };
  if (rect.w > 0.03 && rect.h > 0.03) { settingsFor(clip).facecam = rect; syncFacecam(); }
};
$("picker").onpointerup = () => { drag = null; changed(); };

/* Lecteur et rendus */
function refreshStage() {
  const s = settingsFor(clip);
  const file = s.preview && (!s.hd || s.preview.at > s.hd.at) ? s.preview.file : s.hd?.file;
  const video = $("video"), url = file ? `/api/jobs/${job.id}/files/${file}` : "";
  if (video.getAttribute("src") !== url) {
    video.pause();
    if (url) video.src = url; else video.removeAttribute("src");
  }
  video.hidden = !file;
  $("poster").hidden = !!file;
  if (!file) $("poster").src = `/api/jobs/${job.id}/frame?t=${(s.start + 1).toFixed(1)}`;
  $("stale").hidden = !s.stale;
  $("rendering").hidden = !s.running;
  $("renderStage").textContent = s.running || "";
  showError($("renderError"), s.error);
  $("previewBtn").disabled = $("exportBtn").disabled = !!s.running;
  $("download").hidden = !s.hd || s.stale;
  if (s.hd) $("download").href = `/api/jobs/${job.id}/files/${s.hd.file}?download=true`;
}

async function render(quality) {
  const c = clip, s = settingsFor(c), jobId = job.id;
  if (s.mode === "gaming_split" && !s.facecam) return alert("Sélectionne d'abord la zone facecam.");
  const update = () => { if (clip === c && job?.id === jobId) refreshStage(); };
  s.running = "En attente"; s.error = null; update();
  await pendingEdit;
  try {
    const task = await api(`/jobs/${jobId}/clips/${c.id}/render`, { method: "POST", json: {
      start_time: s.start, end_time: s.end, mode: s.mode, facecam: s.facecam, style: s.style,
      position: s.position, remove_silences: s.silences, normalize_audio: s.normalize, quality,
    } });
    s.stale = false;
    const events = new EventSource(`/api/renders/${task.id}/events`);
    events.onmessage = (e) => {
      const r = JSON.parse(e.data);
      s.running = `${r.stage} ${r.progress ? Math.round(r.progress * 100) + " %" : ""}`;
      if (r.status === "done") {
        s[quality] = { file: r.file, at: Date.now() };
        // Un nouveau rendu après modification rend l'ancien export périmé.
        const other = quality === "hd" ? "preview" : "hd";
        if (s.dirty) s[other] = null;
        s.dirty = false;
        s.running = null; events.close();
      } else if (r.status === "error") { s.error = r.error; s.running = null; events.close(); }
      update();
    };
    events.onerror = () => { events.close(); s.running = null; s.error = { title: "Connexion perdue avec le serveur", hint: "Vérifie que la fenêtre qui lance Crilly Studio est toujours ouverte, puis regarde le fichier crilly.log.", detail: "" }; update(); };
  } catch (err) { s.running = null; s.error = err.message; update(); }
}

$("previewBtn").onclick = () => render("preview");
$("exportBtn").onclick = () => render("hd");
$("safeToggle").onchange = () => { $("safe").hidden = !$("safeToggle").checked; };

async function copy(button, text) {
  await navigator.clipboard.writeText(text);
  const label = button.textContent;
  button.textContent = "Copié";
  setTimeout(() => { button.textContent = label; }, 1200);
}
$("copyHook").onclick = () => copy($("copyHook"), clip.hook_title);
$("copyDesc").onclick = () => copy($("copyDesc"), clip.description);

$("home").onclick = home;
$("keyBtn").onclick = askKey;

(async () => {
  const status = await api("/status");
  steps = status.steps;
  if (status.missing_tools.length) banner(`${status.missing_tools.join(", ")} introuvable : installe FFmpeg (voir README).`);
  else if (!status.has_key) banner("Ajoute ta clé Gemini avec le bouton « Clé Gemini » en haut à droite.");
  if (location.hash.length > 1) openJob(location.hash.slice(1)); else home();
})();
