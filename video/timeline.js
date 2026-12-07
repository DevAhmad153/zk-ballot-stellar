// Deterministic timeline: every visual is a pure function of time t (seconds),
// so the renderer can step frame by frame and the film is perfectly smooth.
(() => {
  const D = window.DATA;
  const $ = (s) => document.querySelector(s);
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, p) => a + (b - a) * p;
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

  // ---------------------------------------------------------------- easings
  const EASE = {
    // damped spring: overshoots ~25% then settles
    spring: (p) => 1 - Math.exp(-6.5 * p) * Math.cos(15 * p),
    // bigger, slower wobble for stamps and pops
    pop: (p) => 1 - Math.exp(-5 * p) * Math.cos(19 * p),
    // gentle spring with a small overshoot
    soft: (p) => 1 - Math.exp(-8 * p) * Math.cos(9 * p),
    out: (p) => 1 - Math.pow(1 - p, 3),
    inout: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    lin: (p) => p,
  };

  // ----------------------------------------------------------------- tracks
  const DEF = { x: 0, y: 0, s: 1, sx: 1, sy: 1, r: 0, o: 1, wdth: null, blur: 0 };
  const byEl = new Map();
  function T(target, start, dur, from, to, ease = "spring") {
    const el = typeof target === "string" ? $(target) : target;
    if (!el) throw new Error(`no element ${target}`);
    if (!byEl.has(el)) byEl.set(el, []);
    byEl.get(el).push({ start, dur, from, to, ease: EASE[ease] });
    byEl.get(el).sort((a, b) => a.start - b.start);
  }
  const hooks = [];
  const onFrame = (fn) => hooks.push(fn);

  function applyEl(el, tracks, t) {
    const st = { ...DEF, ...tracks[0].from };
    for (const tr of tracks) {
      if (t < tr.start) break;
      const p = tr.dur <= 0 ? 1 : clamp((t - tr.start) / tr.dur);
      const e = p >= 1 ? 1 : tr.ease(p);
      for (const k of Object.keys(tr.to)) {
        const a = k in tr.from ? tr.from[k] : st[k];
        st[k] = lerp(a, tr.to[k], e);
      }
    }
    el.style.transform = `translate(${st.x}px, ${st.y}px) rotate(${st.r}deg) scale(${st.s * st.sx}, ${st.s * st.sy})`;
    el.style.opacity = clamp(st.o);
    if (st.wdth !== null) el.style.fontVariationSettings = `"wdth" ${clamp(st.wdth, 50, 100)}`;
    el.style.filter = st.blur > 0.05 ? `blur(${st.blur}px)` : "none";
  }

  // shared entrances
  const popIn = (sel, at, d = 0.9) => T(sel, at, d, { o: 0, s: 0.4 }, { o: 1, s: 1 }, "pop");
  const riseIn = (sel, at, d = 1.0, dy = 70) => T(sel, at, d, { o: 0, y: dy }, { o: 1, y: 0 }, "spring");
  const slideIn = (sel, at, d = 1.0, dx = -120) => T(sel, at, d, { o: 0, x: dx }, { o: 1, x: 0 }, "spring");
  const squash = (sel, at) => {
    // headline lands: width squashes wide then springs back
    T(sel, at, 1.3, { o: 0, y: 60, wdth: 55, sy: 1.25 }, { o: 1, y: 0, wdth: 100, sy: 1 }, "spring");
  };

  // ----------------------------------------------------------------- scenes
  const SCENES = [
    ["#s1", 0, 12], ["#s2", 12, 25], ["#s3", 25, 52], ["#s4", 52, 68], ["#s5", 68, 82],
    ["#s6", 82, 140], ["#s7", 140, 154], ["#s8", 154, 162], ["#s9", 162, 172], ["#s10", 172, 178],
  ];
  const DURATION = 178;
  for (const [sel, a, b] of SCENES) {
    T(sel, a, 0.6, { o: 0, s: 1.04 }, { o: 1, s: 1 }, "out");
    if (b < DURATION) T(sel, b - 0.55, 0.55, { o: 1, s: 1, y: 0, blur: 0 }, { o: 0, s: 0.97, y: -30, blur: 6 }, "inout");
  }

  // --------------------------------------------------- backdrop thorn lines
  (() => {
    const g = $("#thorns");
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const paths = [];
    for (let i = 0; i < 9; i++) {
      let x = rnd() * 1920, y = 1080 + 20, a = -Math.PI / 2 + (rnd() - 0.5) * 0.9;
      let d = `M${x.toFixed(0)} ${y}`;
      for (let k = 0; k < 7; k++) {
        const len = 60 + rnd() * 90;
        x += Math.cos(a) * len; y += Math.sin(a) * len;
        d += ` L${x.toFixed(0)} ${y.toFixed(0)}`;
        // small thorns
        const ta = a + (rnd() > 0.5 ? 1 : -1) * (0.9 + rnd() * 0.4);
        d += ` M${x.toFixed(0)} ${y.toFixed(0)} l${(Math.cos(ta) * 26).toFixed(0)} ${(Math.sin(ta) * 26).toFixed(0)} M${x.toFixed(0)} ${y.toFixed(0)}`;
        a += (rnd() - 0.5) * 0.7;
      }
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", d);
      g.appendChild(p);
      paths.push({ p, phase: rnd() * 6.28, amp: 4 + rnd() * 6 });
    }
    onFrame((t) => {
      for (const { p, phase, amp } of paths) {
        p.setAttribute("transform", `translate(${(Math.sin(t * 0.25 + phase) * amp).toFixed(2)} 0)`);
      }
    });
  })();

  // ======================================================= 1. ballot hero
  T("#title", 0.3, 1.6, { o: 0, y: -80, wdth: 50, sy: 1.4 }, { o: 1, y: 0, wdth: 100, sy: 1 }, "spring");
  riseIn("#tagline", 1.2, 1.1);
  riseIn("#stack", 1.6, 1.1);
  T("#ballot", 2.2, 1.4, { o: 0, y: 500, r: -10 }, { o: 1, y: 0, r: -2 }, "spring");
  T("#redact", 4.6, 0.9, { sx: 0, o: 1 }, { sx: 1 }, "soft");
  T("#stamp", 6.4, 1.1, { o: 0, s: 2.6, r: 14 }, { o: 1, s: 1, r: -8 }, "pop");
  T("#ballot", 6.45, 0.6, { y: 0 }, { y: 8 }, "pop"); // the stamp hits
  T("#ballot", 7.05, 0.8, { y: 8 }, { y: 0 }, "spring");

  // ========================================================== 2. promises
  slideIn("#p1", 12.7, 1.1);
  slideIn("#p2", 15.2, 1.1);
  slideIn("#p3", 17.7, 1.1);
  for (const [sel, at] of [["#p1 .icon", 12.9], ["#p2 .icon", 15.4], ["#p3 .icon", 17.9]]) popIn(sel, at, 1.1);

  // ===================================================== 3. vote journey
  squash("#s3h", 25.3);
  (() => {
    const tree = $("#tree");
    const LEAF_Y = 560, GAP = 112, SIZE = 58;
    const levels = [8, 4, 2, 1];
    const pos = []; // pos[level][i] = {x,y}
    levels.forEach((n, L) => {
      pos[L] = [];
      for (let i = 0; i < n; i++) {
        const x = L === 0 ? i * GAP : (pos[L - 1][2 * i].x + pos[L - 1][2 * i + 1].x) / 2;
        pos[L].push({ x, y: LEAF_Y - L * 165 });
      }
    });
    const path = [2, 1, 0, 0]; // alice is leaf 2
    const base = 28.5;
    // edges first so nodes sit on top
    for (let L = 0; L < 3; L++) {
      pos[L].forEach((c, i) => {
        const p = pos[L + 1][i >> 1];
        const x1 = c.x + SIZE / 2, y1 = c.y + SIZE / 2, x2 = p.x + SIZE / 2, y2 = p.y + SIZE / 2;
        const len = Math.hypot(x2 - x1, y2 - y1), ang = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
        for (const hl of [false, true]) {
          if (hl && path[L] !== i) continue;
          const e = document.createElement("div");
          e.className = "edge el";
          Object.assign(e.style, { left: `${x1}px`, top: `${y1 - 2}px`, width: `${len}px` });
          if (hl) Object.assign(e.style, { background: "var(--ipe)", height: "7px", opacity: "1", top: `${y1 - 3.5}px` });
          tree.appendChild(e);
          const at = hl ? base + 5.2 + L * 0.7 : base + 0.6 + L * 0.55 + i * 0.05;
          T(e, at, 0.7, { r: ang, sx: 0, o: hl ? 1 : 0.6 }, { sx: 1 }, "soft");
        }
      });
    }
    pos.forEach((row, L) =>
      row.forEach((c, i) => {
        for (const hl of [false, true]) {
          if (hl && path[L] !== i) continue;
          const n = document.createElement("div");
          n.className = `node el${L === 0 ? " leaf" : ""}`;
          Object.assign(n.style, { left: `${c.x}px`, top: `${c.y}px` });
          if (hl) Object.assign(n.style, { background: "var(--ipe)", borderColor: "var(--ipe)", boxShadow: "0 0 0 10px rgba(246,196,69,0.18)" });
          tree.appendChild(n);
          const at = hl ? base + 4.8 + L * 0.7 : base + L * 0.55 + i * 0.07;
          popIn(n, at, 0.9);
        }
      }),
    );
    const tag = (text, x, y, at, color) => {
      const d = document.createElement("div");
      d.className = "tag el";
      d.textContent = text;
      Object.assign(d.style, { left: `${x}px`, top: `${y}px`, color: color ?? "" });
      tree.appendChild(d);
      riseIn(d, at, 0.9, 30);
    };
    tag("Alice's commitment", pos[0][2].x - 70, LEAF_Y + 76, base + 4.6, "var(--ipe)");
    tag("root, stored by the contract", pos[3][0].x + 80, pos[3][0].y + 12, base + 7.2);
  })();
  slideIn("#st1", 27.2, 1.0);
  slideIn("#st2", 30.2, 1.0);
  slideIn("#st3", 36.5, 1.0, 120);
  slideIn("#st4", 40.5, 1.0, 120);
  slideIn("#st5", 44.5, 1.0, 120);

  // ========================================================= 4. circuit
  squash("#s4h", 52.3);
  (() => {
    const code = [
      ["kw", "template Ballot(DEPTH, CHOICE_BITS) {"],
      ["", "    signal input secret;               <c>// private</c>"],
      ["", "    signal input pathElements[DEPTH];  <c>// private</c>"],
      ["", "    signal input root, pollId, choice; <c>// public</c>"],
      ["", "    signal output nullifier;"],
      ["", ""],
      ["", "    leaf = H(1, secret, 0)             <c>// the commitment</c>"],
      ["", "    walk 10 levels up the tree ..."],
      ["", "    root === cur[DEPTH];               <c>// must be the stored root</c>"],
      ["", ""],
      ["", "    nullifier <== H(3, secret, pollId);<c>// one per voter per poll</c>"],
      ["", "    lc === choice;                     <c>// 2 bits, bound to the proof</c>"],
      ["kw", "}"],
    ];
    const box = $("#code");
    box.innerHTML =
      `<div class="hl el" id="codehl"></div>` +
      code
        .map(([cls, l], i) => `<div class="cl el ${cls}" id="cl${i}" style="position:relative">${esc(l).replace(/&lt;c>(.*?)&lt;\/c>/, '<span class="c">$1</span>') || "&nbsp;"}</div>`)
        .join("");
    riseIn("#code", 53.0, 1.1, 120);
    code.forEach((_, i) => T(`#cl${i}`, 53.4 + i * 0.12, 0.6, { o: 0, x: -30 }, { o: 1, x: 0 }, "soft"));
    const LH = 25 * 1.62;
    const hlAt = [[56.2, 6], [58.6, 8], [61.0, 10], [63.4, 11]];
    T("#codehl", hlAt[0][0], 0.6, { o: 0, y: 34 + hlAt[0][1] * LH - 34 }, { o: 1 }, "soft");
    for (let k = 1; k < hlAt.length; k++) {
      T("#codehl", hlAt[k][0], 0.8, { y: hlAt[k - 1][1] * LH }, { y: hlAt[k][1] * LH }, "spring");
    }
    const counters = [["#k1", 55.0], ["#k2", 56.0], ["#k3", 57.0]];
    for (const [sel, at] of counters) {
      popIn(sel, at, 1.0);
      const n = $(`${sel} .n`);
      const target = Number(n.dataset.count);
      onFrame((t) => {
        const p = clamp((t - at) / 1.4);
        n.textContent = Math.round(target * EASE.out(p)).toLocaleString("en-US");
      });
    }
  })();

  // ========================================================= 5. caatinga
  squash("#s5h", 68.3);
  (() => {
    const cmds = [
      ["circom main.circom", "Ballot circuit, Poseidon over BLS12-381"],
      ["groth16 setup --embed-vk", "Verifying key baked into the Soroban contract"],
      ["groth16 prove", "Voter proves eligibility off-chain"],
      ["stellar contract build", "Soroban WASM"],
      ["stellar contract deploy", "Verifier live on Stellar testnet"],
      ["cast_vote(proof, …)", "Checked on-chain with Soroban's BLS12-381 host functions"],
    ];
    const rail = $("#rail");
    cmds.forEach(([c, what], i) => {
      const row = document.createElement("div");
      row.className = "cmd";
      row.style.top = `${300 + i * 118}px`;
      row.innerHTML = `<div class="tick el"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"><path d="M4 12.5l5 5L20 6.5"/></svg></div><div class="pill mono el">${esc(c)}</div><div class="what el">${esc(what)}</div>`;
      rail.appendChild(row);
      const at = 69.6 + i * 1.75;
      slideIn(row.querySelector(".pill"), at, 1.0, -160);
      riseIn(row.querySelector(".what"), at + 0.35, 0.9, 24);
      popIn(row.querySelector(".tick"), at + 0.8, 1.0);
    });
  })();

  // ============================================================ 6. live
  squash("#s6h", 82.3);
  riseIn("#term", 82.8, 1.1, 100);
  slideIn("#side", 83.4, 1.1, 160);
  $("#replay").textContent = `Replay of a real run on ${D.recordedAt}. Verifier ${D.contractId}`;
  riseIn("#replay", 84.0, 1.0, 20);
  T("#side", 83.4, 1.1, { o: 0, x: 160 }, { o: 1, x: 0 }, "spring");
  (() => {
    const START = 84.5, END = 137.0;
    const weight = (l) => (!l.text.trim() ? 0.3 : l.cls === "hd" ? 1.3 : l.event ? 1.9 : l.cls === "ok" ? 1.4 : 0.9);
    const total = D.lines.reduce((a, l) => a + weight(l), 0);
    const scale = (END - START) / total;
    let t0 = START;
    const sched = D.lines.map((l) => {
      const d = weight(l) * scale;
      const s = { ...l, start: t0, type: Math.min(d * 0.7, 0.18 + l.text.length * 0.012) };
      t0 += d;
      return s;
    });
    const body = $("#termbody");
    const MAXL = 21;
    let lastKey = "";
    onFrame((t) => {
      const shown = [];
      let caretLine = -1;
      sched.forEach((l, i) => {
        if (t < l.start) return;
        const p = clamp((t - l.start) / l.type);
        const chars = Array.from(l.text);
        shown.push({ cls: l.cls, text: chars.slice(0, Math.ceil(chars.length * p)).join("") });
        if (p < 1) caretLine = shown.length - 1;
      });
      if (caretLine < 0 && shown.length) caretLine = shown.length - 1;
      const tail = shown.slice(-MAXL);
      const off = shown.length - tail.length;
      const blink = Math.floor(t * 2.2) % 2 === 0;
      const html = tail
        .map((l, i) => `<span class="${l.cls}">${esc(l.text)}</span>${i + off === caretLine && blink ? '<span id="caret"></span>' : ""}`)
        .join("\n");
      if (html !== lastKey) { body.innerHTML = html; lastKey = html; }
    });
    // tally bars and rejection counter react to the real events
    const votes = [0, 0, 0];
    let rejects = 0;
    const PER = 1 / 2.3;
    const cnt = [$("#c0"), $("#c1"), $("#c2")];
    const voteTimes = [[], [], []], rejTimes = [];
    for (const l of sched) {
      const at = l.start + l.type;
      if (l.event === "reject") {
        rejects++;
        rejTimes.push(at);
        T("#rejn", at, 0.9, { s: 1.6, r: -6 }, { s: 1, r: 0 }, "pop");
      } else if (l.event?.startsWith("vote:")) {
        const k = Number(l.event.split(":")[1]);
        const before = votes[k]++;
        voteTimes[k].push(at);
        T(`#b${k}`, at, 1.1, { sy: before * PER }, { sy: votes[k] * PER }, "spring");
        T(`#c${k}`, at, 1.1, { y: -before * PER * 360 - 6, s: 1.5 }, { y: -votes[k] * PER * 360 - 6, s: 1 }, "spring");
      }
    }
    [0, 1, 2].forEach((k) => {
      T(`#b${k}`, 0, 0, { sy: 0 }, { sy: 0 }, "lin");
      T(`#c${k}`, 0, 0, { y: -6 }, { y: -6 }, "lin");
    });
    onFrame((t) => {
      cnt.forEach((c, k) => (c.textContent = voteTimes[k].filter((x) => t >= x).length));
      $("#rejn").textContent = rejTimes.filter((x) => t >= x).length;
    });
  })();

  // ========================================================== 7. attacks
  squash("#s7h", 140.3);
  (() => {
    const short = `${D.failTx.slice(0, 8)}…${D.failTx.slice(-4)}`;
    const cards = [
      ["Change the vote after proving", "The choice is a public input of the proof.", "InvalidProof"],
      ["Corrupt the proof", "Swap two of its curve points.", "InvalidProof"],
      ["Vote without being listed", "Mallory proves a tree she built herself.", "InvalidProof"],
      ["Vote twice", "Same voter, same poll, same nullifier.", "NullifierAlreadyUsed"],
      ["Sneak in nullifier + r", "Same field element under a new storage key.", "NotAFieldElement"],
      ["Force it onto the ledger", `Transaction ${short} failed in ledger ${D.failLedger}.`, "invokeHostFunctionTrapped"],
    ];
    const wrap = $("#atks");
    cards.forEach(([t, s, err], i) => {
      const c = document.createElement("div");
      c.className = "atk el";
      c.style.left = `${150 + (i % 3) * 560}px`;
      c.style.top = `${300 + Math.floor(i / 3) * 340}px`;
      c.innerHTML = `<div class="t">${esc(t)}</div><div class="s">${esc(s)}</div><div class="err mono">${esc(err)}</div><div class="rstamp el">Rejected</div>`;
      wrap.appendChild(c);
      const at = 141.0 + i * 0.55;
      riseIn(c, at, 1.0, 90);
      const stampAt = 145.0 + i * 0.95;
      T(c.querySelector(".rstamp"), stampAt, 1.0, { o: 0, s: 2.8, r: 18 }, { o: 1, s: 1, r: -9 }, "pop");
        T(c, stampAt + 0.05, 0.6, { x: -16 }, { x: 0 }, "pop"); // shake on impact
    });
  })();

  // ============================================================ 8. tests
  T("#testnum", 154.3, 1.5, { o: 0, s: 0.3, wdth: 50 }, { o: 1, s: 1, wdth: 75 }, "pop");
  onFrame((t) => ($("#testnum").textContent = Math.round(36 * EASE.out(clamp((t - 154.4) / 1.8)))));
  squash("#s8h", 155.0);
  riseIn("#s8l", 155.8, 1.0);

  // =========================================================== 9. limits
  squash("#s9h", 162.3);
  slideIn("#l1", 163.4, 1.0);
  slideIn("#l2", 165.6, 1.0);
  slideIn("#l3", 167.8, 1.0);

  // ============================================================ 10. outro
  T("#outro-title", 172.2, 1.6, { o: 0, s: 0.6, wdth: 50 }, { o: 1, s: 1, wdth: 100 }, "pop");
  $("#o2").textContent = `Testnet verifier ${D.contractId}`;
  riseIn("#o1", 173.0, 1.0);
  riseIn("#o2", 173.5, 1.0);
  riseIn("#o3", 174.0, 1.0);

  // ---------------------------------------------------------------- driver
  function seek(t) {
    for (const [el, tracks] of byEl) applyEl(el, tracks, t);
    for (const fn of hooks) fn(t);
  }
  window.DURATION = DURATION;
  window.seek = seek;
  seek(0);

  const params = new URLSearchParams(location.search);
  if (!params.has("render")) {
    const from = Number(params.get("t") ?? 0);
    const t0 = performance.now();
    const loop = (now) => {
      const t = from + (now - t0) / 1000;
      seek(t % DURATION);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
})();
