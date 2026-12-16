import "./style.css";

const settings = window.raffleConfig;
const byId = (id) => document.getElementById(id);
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const confirmationRef = /^NZ-[A-F0-9]{16}$/;
const numbers = Array.from({ length: settings.max }, (_, index) => index + 1);
const PIN_STORAGE_KEY = "neetz_host_pin";

let state = null;
let ticket = null;
let checking = false;
let reserving = false;
let hostBusy = false;
let hostAuthorized = false;
let drawing = false;
let hostEntries = [];
let savedPin = sessionStorage.getItem(PIN_STORAGE_KEY) || "";

byId("app").innerHTML = `
  <aside id="demo" class="demo" hidden><strong>Private rehearsal.</strong> Use sample details. No real transfers, tickets, or prizes.</aside>
  <header class="intro"><div><p class="eyebrow">One winner · 25 numbers</p><h1>Neetz Raffle</h1><p class="muted">Confirm your entry. Leave the spin to the host.</p></div><div class="price">${escape(settings.fee)}<small>One entry</small></div></header>
  <div class="layout">
    <section class="card wheel-card" aria-labelledby="wheel-title">
      <h2 id="wheel-title">The wheel</h2><p class="muted">The host spins once all 25 spots are confirmed.</p>
      <canvas id="wheel" width="720" height="720" role="img" aria-label="Raffle wheel numbered 1 through 25"></canvas>
      <div id="result" class="result" aria-live="polite" hidden></div>
      <div class="progress"><strong id="count">— / 25</strong><span id="availability" class="muted" role="status">Checking availability…</span></div>
      <progress id="progress" max="25" aria-label="Confirmed entries"></progress><div class="slots" id="slots" aria-label="Slot status"></div>
    </section>
    <div class="stack">
      <section class="card" aria-labelledby="buy-title"><h2 id="buy-title">Get an entry</h2>
        <p id="buyer-note" class="muted">Reserve a spot before sending money. Your number is assigned after the host verifies your payment.</p>
        <form id="reserve" hidden>
          <label for="buyer-name">Name</label><input id="buyer-name" name="name" maxlength="80" autocomplete="name" required>
          <label for="buyer-handle">Snapchat handle</label><input id="buyer-handle" name="handle" maxlength="41" autocomplete="off" autocapitalize="off" required>
          <button id="reserve-button" type="submit">Reserve a spot</button>
        </form>
        <div id="ticket" aria-live="polite" hidden></div><p class="status" id="buyer-status" role="status"></p>
      </section>
      <section class="card" aria-labelledby="lookup-title"><h2 id="lookup-title">Check your entry</h2><p class="muted">Use the reference from your reservation to see if your payment has been confirmed.</p>
        <form id="lookup"><label for="lookup-reference">Entry reference</label><input id="lookup-reference" name="reference" placeholder="NZ-…" maxlength="19" autocapitalize="characters" autocomplete="off" required><button class="alt" type="submit">Check status</button></form>
        <p class="status" id="lookup-status" role="status"></p>
      </section>
    </div>
  </div>
  <details class="card" id="host"><summary>Host controls</summary>
    <p class="status" id="host-status" role="status"></p>
    <form id="host-auth" class="host-auth" hidden>
      <p class="muted" id="auth-note">Enter your Host PIN to manage payments and spin the wheel. Buyers do not need a PIN.</p>
      <label for="host-pin" id="password-label">Host PIN</label>
      <input id="host-pin" name="pin" type="password" placeholder="Enter Host PIN" autocomplete="current-password" required>
      <div class="actions"><button type="submit" id="host-sign-in">Unlock host controls</button></div>
    </form>
    <div id="host-tools" hidden>
      <p>Verify each transfer before confirming it. Confirmations assign the next number automatically.</p>
      <div class="actions">
        <button id="host-spin" type="button" disabled>Spin the wheel</button>
        <button id="host-refresh" class="alt" type="button">Refresh payments</button>
        <button id="host-reset" class="alt" type="button">Reset raffle</button>
        <button id="host-logout" class="alt" type="button">Lock</button>
      </div>
      <div id="host-queue"></div>
    </div>
  </details>`;

const canvas = byId("wheel");
const pen = canvas.getContext("2d");
const arc = Math.PI * 2 / numbers.length;
const top = -Math.PI / 2;

function paint(rotation = 0, winner = null) {
  const center = canvas.width / 2;
  const radius = center - 23;
  pen.clearRect(0, 0, canvas.width, canvas.height);
  pen.save();
  pen.translate(center, center);
  pen.rotate(rotation);
  for (const number of numbers) {
    const middle = top + (number - 1) * arc;
    const gold = number % 2 === 0 || number === winner;
    pen.beginPath();
    pen.moveTo(0, 0);
    pen.arc(0, 0, radius, middle - arc / 2, middle + arc / 2);
    pen.closePath();
    pen.fillStyle = number === winner ? "#ffe39d" : gold ? "#d0ab62" : "#343426";
    pen.fill();
    pen.strokeStyle = "#171711";
    pen.lineWidth = 2;
    pen.stroke();
    pen.save();
    pen.rotate(middle);
    pen.font = "bold 31px Trebuchet MS, sans-serif";
    pen.textAlign = "right";
    pen.textBaseline = "middle";
    pen.fillStyle = gold ? "#201a10" : "#f9ead0";
    pen.fillText(String(number), radius - 16, 0);
    pen.restore();
  }
  pen.restore();
  pen.beginPath();
  pen.arc(center, center, 55, 0, Math.PI * 2);
  pen.lineWidth = 5;
  pen.strokeStyle = "#e7c578";
  pen.fillStyle = "#201f17";
  pen.fill();
  pen.stroke();
  pen.fillStyle = "#e7c578";
  pen.font = "bold 25px Georgia, serif";
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText("NZ", center, center);
  pen.beginPath();
  pen.moveTo(center - 18, 5);
  pen.lineTo(center + 18, 5);
  pen.lineTo(center, 54);
  pen.closePath();
  pen.fill();
  pen.strokeStyle = "#171711";
  pen.stroke();
}

function status(id, text = "", error = false) {
  const element = byId(id);
  element.textContent = text;
  element.classList.toggle("error", error);
}

function renderBoard() {
  const confirmed = state?.confirmed ?? 0;
  const available = state ? settings.max - state.confirmed - state.pending : 0;
  const winner = state?.winner ?? null;
  byId("demo").hidden = !state?.preview;
  byId("count").textContent = state ? `${confirmed} / ${settings.max} confirmed` : "— / 25";
  byId("availability").textContent = !state ? "Checking availability…" : winner ? "Draw complete"
    : confirmed === settings.max ? "Sold out" : !state.accepting ? "Entries closed"
    : available ? `${available} open` : "All remaining spots held";
  if (state) byId("progress").value = confirmed;
  byId("slots").innerHTML = numbers.map((number) => `<span class="${number === winner ? "winning" : number <= confirmed ? "paid" : ""}" aria-label="Slot ${number}: ${number === winner ? "winner" : number <= confirmed ? "confirmed" : "unassigned"}">${number}</span>`).join("");
  byId("reserve").hidden = !state?.accepting || Boolean(winner || ticket?.status === "pending" || ticket?.status === "confirmed") || available === 0;
  byId("buyer-note").textContent = !state ? "Checking whether entries are open."
    : winner ? "The draw is complete. No more entries are available."
    : confirmed === settings.max ? "All 25 spots are confirmed. Do not send a payment for a new entry."
    : !state.accepting ? "Entries are not open. Do not send a payment."
    : available === 0 ? "All remaining spots are held. If you do not have a reservation, do not send payment."
    : "Reserve a spot first. Your number is assigned after the host verifies your payment.";
  byId("host-spin").disabled = hostBusy || drawing || !hostAuthorized || confirmed !== settings.max || winner !== null;
  byId("host-spin").textContent = winner ? "Draw complete" : drawing ? "Spinning…" : "Spin the wheel";
  const result = byId("result");
  result.hidden = !drawing && winner === null;
  result.innerHTML = drawing ? "<p>The host is spinning the wheel…</p>"
    : winner === null ? "" : `<strong class="selection">Slot ${winner} wins</strong><p>The official draw is complete.</p>`;
  if (!drawing) paint(winner === null ? 0 : -(winner - 1) * arc, winner);
}

async function api(action, payload = {}) {
  const path = action === "host" ? "/api/raffle?host=1" : "/api/raffle";
  const headers = {};
  if (savedPin) headers["x-host-pin"] = savedPin;

  const response = await fetch(path, action === "state" || action === "host" ? {
    cache: "no-store",
    headers,
  } : {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ action, ...payload }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || "The raffle is temporarily unavailable. Try again shortly."), { status: response.status });
  return result;
}

async function refreshBoard() {
  try {
    state = await api("state");
    renderBoard();
  } catch {
    if (!state) byId("availability").textContent = "Unable to load the raffle. Refresh and try again.";
  }
}

function showTicket(entry) {
  if (ticket?.reference === entry.reference && ticket?.status === entry.status) return;
  ticket = entry;
  const preview = entry.preview === true;
  const panel = byId("ticket");
  panel.hidden = false;
  const reference = `<strong class="code">${escape(entry.reference)}</strong>`;
  let instructions;
  if (entry.status === "confirmed") {
    instructions = `<strong class="selection">Slot ${entry.slot}</strong><p>Your ${preview ? "sample payment" : "payment"} is confirmed. You’re in. The host runs the draw; there is nothing else you need to do.</p>${reference}`;
  } else if (entry.status === "cancelled") {
    instructions = `<h3>Reservation cancelled</h3>${reference}<p>Do not pay for this reservation. If you already paid, contact the host using your proof of payment.</p>`;
  } else {
    instructions = `<h3>Reserved · Awaiting payment confirmation</h3>${reference}
      <p>Send ${escape(settings.fee)} once to <strong>${escape(settings.acctNo)}</strong> (${escape(settings.bank)} · ${escape(settings.acctName)}). Include your entry reference if your bank allows a narration.</p>
      <p>DM your receipt and this entry reference to <a href="https://instagram.com/${escape(settings.ig)}" target="_blank" rel="noopener noreferrer">@${escape(settings.ig)}</a>. Keep your reference or bookmark this page to check your slot.</p>`;
  }
  panel.innerHTML = `<div class="entry-status">${instructions}</div>`;
  byId("lookup-reference").value = entry.reference;
  history.replaceState(null, "", `#ticket=${entry.reference}`);
  renderBoard();
}

byId("reserve").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (reserving) return;
  reserving = true;
  const form = new FormData(event.currentTarget);
  byId("reserve-button").disabled = true;
  status("buyer-status", "Reserving your spot…");
  try {
    const entry = await api("reserve", { name: form.get("name"), handle: form.get("handle") });
    showTicket(entry);
    status("buyer-status");
    await refreshBoard();
  } catch (error) {
    status("buyer-status", error.message, true);
    await refreshBoard();
  } finally {
    reserving = false;
    byId("reserve-button").disabled = false;
  }
});

async function lookup(reference, manual = false) {
  if (checking) return;
  checking = true;
  if (manual) status("lookup-status", "Checking your entry…");
  try {
    showTicket(await api("lookup", { reference }));
    if (manual) status("lookup-status", "Entry status updated above.");
  } catch (error) {
    if (manual) status("lookup-status", error.message, true);
  } finally {
    checking = false;
  }
}

byId("lookup").addEventListener("submit", (event) => {
  event.preventDefault();
  lookup(byId("lookup-reference").value.trim().toUpperCase(), true);
});

function renderQueue() {
  const pending = hostEntries.filter((entry) => entry.slot === null);
  const confirmed = hostEntries.filter((entry) => entry.slot !== null).sort((first, second) => first.slot - second.slot);
  byId("host-queue").innerHTML = `<h3 class="host-row">Awaiting confirmation (${pending.length})</h3>${pending.length ? pending.map((entry) => `<article class="host-row">
    <p><strong>${escape(entry.name)}</strong> · @${escape(entry.handle)}</p><span class="code">${escape(entry.reference)}</span>
    <form data-reference="${escape(entry.reference)}"><label>Verified bank transfer reference<input name="transfer" maxlength="128" required autocomplete="off"></label>
    <div class="actions"><button type="submit">Confirm payment</button><button class="alt" type="button" data-cancel="${escape(entry.reference)}">Cancel unpaid reservation</button></div></form>
  </article>`).join("") : '<p class="muted">No reservations awaiting payment confirmation.</p>'}
  ${confirmed.length ? `<details><summary>Confirmed slots (${confirmed.length})</summary>${confirmed.map((entry) => `<p><strong>${entry.slot}</strong> · ${escape(entry.name)} <small>@${escape(entry.handle)} · ${escape(entry.reference)}</small></p>`).join("")}</details>` : ""}`;
}

async function loadHost(silent = false) {
  if (!savedPin) {
    hostAuthorized = false;
    byId("host-tools").hidden = true;
    byId("host-auth").hidden = false;
    renderBoard();
    return;
  }
  try {
    const result = await api("host");
    hostEntries = result.entries;
    hostAuthorized = true;
    sessionStorage.setItem(PIN_STORAGE_KEY, savedPin);
    byId("host-auth").hidden = true;
    byId("host-tools").hidden = false;
    renderQueue();
  } catch (error) {
    hostAuthorized = false;
    savedPin = "";
    sessionStorage.removeItem(PIN_STORAGE_KEY);
    byId("host-tools").hidden = true;
    byId("host-auth").hidden = false;
    if (!silent) status("host-status", error.message, true);
  }
  renderBoard();
}

byId("host").addEventListener("toggle", () => {
  if (byId("host").open) loadHost(true);
});

byId("host-auth").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submitter = byId("host-sign-in");
  const form = new FormData(event.currentTarget);
  const pin = String(form.get("pin") || "").trim();
  submitter.disabled = true;
  status("host-status");
  try {
    if (!pin) throw new Error("Enter your Host PIN.");
    savedPin = pin;
    await loadHost(false);
    byId("host-pin").value = "";
  } catch (error) {
    status("host-status", error.message || "Could not unlock host controls.", true);
  } finally {
    submitter.disabled = false;
  }
});

function animate(winner) {
  return new Promise((resolve) => {
    const laps = Math.PI * 2 * 6 - (winner - 1) * arc;
    const started = performance.now();
    const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 5500;
    function frame(time) {
      const progress = duration ? Math.min(1, (time - started) / duration) : 1;
      paint(laps * (1 - Math.pow(1 - progress, 4)));
      if (progress < 1) requestAnimationFrame(frame);
      else resolve();
    }
    frame(started);
  });
}

async function hostAction(action, payload = {}, button = null) {
  if (hostBusy || !hostAuthorized) return;
  hostBusy = true;
  if (button) button.disabled = true;
  status("host-status");
  try {
    if (action === "spin") {
      drawing = true;
      renderBoard();
    }
    const result = await api(action, payload);
    if (action === "spin") {
      await animate(result.winner);
      state.winner = result.winner;
      status("host-status", `The saved winner is slot ${result.winner}.`);
    } else if (action === "approve") status("host-status", `Payment confirmed. Slot ${result.slot} assigned.`);
    else if (action === "cancel") status("host-status", "Unpaid reservation cancelled.");
    else if (action === "reset-raffle") {
      ticket = null;
      byId("ticket").hidden = true;
      byId("lookup-reference").value = "";
      history.replaceState(null, "", location.pathname);
      status("host-status", "Raffle reset for a new round.");
    }
    await refreshBoard();
    if (action !== "spin") await loadHost(true);
    if (ticket?.status === "pending") await lookup(ticket.reference);
  } catch (error) {
    status("host-status", error.message, true);
  } finally {
    hostBusy = false;
    drawing = false;
    if (button) button.disabled = false;
    renderBoard();
  }
}

byId("host-queue").addEventListener("submit", (event) => {
  event.preventDefault();
  hostAction("approve", { reference: event.target.dataset.reference, transfer: new FormData(event.target).get("transfer") }, event.submitter);
});
byId("host-queue").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-cancel]");
  if (button && confirm("Cancel only if you have checked that no payment was received. Cancel this unpaid reservation?")) hostAction("cancel", { reference: button.dataset.cancel }, button);
});
byId("host-spin").addEventListener("click", () => {
  if (confirm("Run the one official draw for all 25 confirmed slots?")) hostAction("spin");
});
byId("host-refresh").addEventListener("click", async () => {
  status("host-status");
  await refreshBoard();
  await loadHost(false);
});
byId("host-reset").addEventListener("click", (event) => {
  if (confirm("Clear all entries and reset the wheel for a brand-new raffle?")) hostAction("reset-raffle", {}, event.currentTarget);
});
byId("host-logout").addEventListener("click", () => {
  savedPin = "";
  sessionStorage.removeItem(PIN_STORAGE_KEY);
  hostAuthorized = false;
  byId("host-tools").hidden = true;
  byId("host-auth").hidden = false;
  status("host-status", "Host controls locked.");
  renderBoard();
});

async function initialize() {
  renderBoard();
  await refreshBoard();
  const reference = new URLSearchParams(location.hash.slice(1)).get("ticket");
  if (reference && confirmationRef.test(reference)) await lookup(reference, true);

  const params = new URLSearchParams(location.search);
  const urlHost = params.get("host");
  if (urlHost) {
    if (urlHost !== "1") {
      savedPin = urlHost.trim();
      history.replaceState(null, "", location.pathname + location.hash);
    }
    byId("host").open = true;
    await loadHost(urlHost === "1");
  } else if (savedPin) {
    await loadHost(true);
  }

  setInterval(async () => {
    if (document.hidden || drawing) return;
    await refreshBoard();
    if (ticket?.status === "pending") await lookup(ticket.reference);
  }, 6000);
}

initialize();
