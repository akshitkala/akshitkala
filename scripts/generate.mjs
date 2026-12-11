// Generates the four profile cards (identity, city, population, landmarks) as SVGs.
// Zero dependencies. Node 20+.
//   node scripts/generate.mjs          -> live data from GitHub
//   node scripts/generate.mjs --mock   -> fake data, for local preview

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "assets");
const cfg = JSON.parse(await readFile(path.join(ROOT, "profile.config.json"), "utf8"));
const T = cfg.theme;
const MOCK = process.argv.includes("--mock");
const TOKEN = process.env.GH_PAT || process.env.GITHUB_TOKEN;
const USER = process.env.GITHUB_REPOSITORY_OWNER || cfg.username;

// Seconds after the image loads before the big animations begin (buildings, bars, rings, car).
// An SVG shown in <img> can't see the page's load event, so "image loaded" is the closest trigger.
const START = Number(cfg.animation?.startDelay ?? 1.5);

const W = 900;
const SANS = "Inter,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "'JetBrains Mono','SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace";

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------------------------------------------------------------- data

async function gql(query) {
  const r = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "profile-cards" },
    body: JSON.stringify({ query }),
  });
  const j = await r.json();
  if (!r.ok || !j.data) throw new Error(`GitHub API error ${r.status}: ${JSON.stringify(j.errors || j).slice(0, 300)}`);
  return j.data;
}

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mockData() {
  const rnd = mulberry32(7);
  const weeks = [];
  const start = new Date(Date.UTC(2025, 11, 14));
  for (let w = 0; w < 53; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getTime() + (w * 7 + d) * 86400000).toISOString().slice(0, 10);
      const burst = Math.sin(w / 5) > 0.2 ? 1 : 0.25;
      const r = rnd();
      const count = r < 0.55 ? 0 : Math.floor(rnd() * 14 * burst) + (rnd() > 0.96 ? 12 : 0);
      days.push({ date, contributionCount: count, weekday: d });
    }
    weeks.push({ contributionDays: days });
  }
  const projects = cfg.projects.map((p, i) => ({ ...p, lang: ["TypeScript", "JavaScript", "TypeScript", "JavaScript"][i % 4], pct: [82, 74, 68, 91][i % 4] }));
  return { name: cfg.displayName, avatar: null, repos: 17, weeks, projects };
}

async function liveData() {
  if (!TOKEN) throw new Error("No GITHUB_TOKEN / GH_PAT in the environment.");
  const u = await gql(`{ user(login: ${JSON.stringify(USER)}) {
      name avatarUrl
      repositories(ownerAffiliations: OWNER, privacy: PUBLIC) { totalCount }
      contributionsCollection { contributionCalendar { weeks { contributionDays { date contributionCount weekday } } } }
  } }`);
  const user = u.user;

  const owner = JSON.stringify(USER);
  const aliases = cfg.projects
    .map((p, i) => `r${i}: repository(owner: ${owner}, name: ${JSON.stringify(p.repo)}) {
        languages(first: 6, orderBy: { field: SIZE, direction: DESC }) { totalSize edges { size node { name } } } }`)
    .join("\n");
  const rd = await gql(`{ ${aliases} }`);
  const projects = cfg.projects.map((p, i) => {
    const l = rd[`r${i}`]?.languages;
    if (!l || !l.totalSize || !l.edges.length) return { ...p, lang: null, pct: null };
    const top = l.edges[0];
    return { ...p, lang: top.node.name, pct: Math.round((top.size / l.totalSize) * 100) };
  });

  let avatar = null;
  try {
    const ar = await fetch(user.avatarUrl + (user.avatarUrl.includes("?") ? "&" : "?") + "s=240");
    const buf = Buffer.from(await ar.arrayBuffer());
    avatar = `data:${ar.headers.get("content-type") || "image/png"};base64,${buf.toString("base64")}`;
  } catch {
    /* falls back to initials */
  }
  return {
    name: cfg.displayName || user.name || USER,
    avatar,
    repos: user.repositories.totalCount,
    weeks: user.contributionsCollection.contributionCalendar.weeks,
    projects,
  };
}

function stats(weeks) {
  const days = weeks.flatMap((w) => w.contributionDays).sort((a, b) => a.date.localeCompare(b.date));
  const total = days.reduce((s, d) => s + d.contributionCount, 0);
  const active = days.filter((d) => d.contributionCount > 0).length;
  const busiest = days.reduce((m, d) => Math.max(m, d.contributionCount), 0);
  let longest = 0, run = 0;
  for (const d of days) {
    run = d.contributionCount > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return { total, active, busiest, longest };
}

// ---------------------------------------------------------------- svg helpers

const open = (w, h, label) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
<style>
  .sans{font-family:${SANS}} .mono{font-family:${MONO}}
  @keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}} .cur{animation:blink 1.1s steps(1) infinite}
  @keyframes fadeUp{0%{opacity:0;transform:translateY(14px)}100%{opacity:1;transform:translateY(0)}} .fade{animation:fadeUp .65s cubic-bezier(.22,1,.36,1) both}
  @keyframes grow{0%{opacity:0;transform:scaleY(0)}35%{opacity:1}100%{opacity:1;transform:scaleY(1)}} .bldg{animation:grow .9s cubic-bezier(.22,1,.36,1) both;cursor:pointer}
  .bldg>g{transition:transform .18s ease,filter .18s ease} .bldg:hover>g{transform:translateY(-4px);filter:brightness(1.42) drop-shadow(0 4px 8px rgba(52,211,153,.45))}
  @keyframes growX{0%{transform:scaleX(0)}100%{transform:scaleX(1)}} .bar{transform-box:fill-box;transform-origin:left center;animation:growX 1.4s cubic-bezier(.22,1,.36,1) both}
  @keyframes pulse{0%,100%{filter:brightness(.92)}50%{filter:brightness(1.35)}} .glow{animation:pulse 3.2s ease-in-out infinite}
  @keyframes pulseAmber{0%,100%{filter:brightness(.95) drop-shadow(0 0 4px rgba(251,191,36,.45))}50%{filter:brightness(1.35) drop-shadow(0 0 9px rgba(251,191,36,.85))}} .glow-amber{animation:pulseAmber 3.2s ease-in-out infinite}
  @keyframes twinkle{0%,100%{opacity:.28}50%{opacity:.95}} .win1{animation:twinkle 2.8s ease-in-out infinite} .win2{animation:twinkle 3.7s ease-in-out 1.2s infinite}
</style>
<defs>
  <radialGradient id="wash" cx="0" cy="0" r="1" gradientTransform="translate(${w * 0.1} 0) scale(${w * 0.7} ${h * 1.6})" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="${T.green}" stop-opacity="0.13"/><stop offset="1" stop-color="${T.green}" stop-opacity="0"/>
  </radialGradient>
</defs>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="14" fill="${T.surface}" stroke="${T.border}"/>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="14" fill="url(#wash)"/>`;

const strip = (y, h) => `<rect x="1" y="${y}" width="${W - 2}" height="${h}" fill="${T.strip}" opacity="0.7"/>
<line x1="1" y1="${y}" x2="${W - 1}" y2="${y}" stroke="${T.border}"/>`;

const header = (title, tag, right) => `
<text x="28" y="36" class="sans" font-size="20" font-weight="700" fill="${T.text}">${esc(title)}</text>
${tag ? `<text x="${28 + title.length * 11.2 + 14}" y="36" class="mono" font-size="11" letter-spacing="1" fill="${T.green}">${esc(tag)}</text>` : ""}
<text x="${W - 28}" y="36" text-anchor="end" class="mono" font-size="12" fill="${T.green}">${esc(right || "")}</text>
<line x1="1" y1="56" x2="${W - 1}" y2="56" stroke="${T.border}"/>`;

// ---------------------------------------------------------------- cards

function identityCard(d) {
  const H = 200;
  const initials = esc(d.name.split(/\s+/).map((s) => s[0]).join("").slice(0, 2).toUpperCase());
  const photo = d.avatar
    ? `<image href="${d.avatar}" x="34" y="28" width="104" height="104" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="86" cy="80" r="52" fill="${T.strip}"/><text x="86" y="92" text-anchor="middle" class="sans" font-size="34" font-weight="700" fill="${T.green}">${initials}</text>`;
  const cw = W / cfg.facts.length;
  const cells = cfg.facts
    .map((f, i) => {
      const x = i * cw;
      const last = i === cfg.facts.length - 1;
      return `${i > 0 ? `<line x1="${x}" y1="150" x2="${x}" y2="${H - 1}" stroke="${T.border}"/>` : ""}
<text x="${x + 28}" y="180" class="mono" font-size="12" fill="${T.green}">${esc(f.label)}:</text>
<text x="${x + cw - 28}" y="180" text-anchor="end" class="mono" font-size="12" font-weight="600" fill="${last ? T.amber : T.text}">${esc(f.value)}</text>`;
    })
    .join("\n");
  return `${open(W, H, `${d.name} — ${cfg.tagline}`)}
<defs><clipPath id="av"><circle cx="86" cy="80" r="52"/></clipPath></defs>
<g class="fade" style="animation-delay:0.05s">
<circle cx="86" cy="80" r="58" fill="none" stroke="${T.amber}" stroke-width="3"/>
${photo}
<text x="170" y="74" class="sans" font-size="42" font-weight="800" fill="${T.text}">${esc(d.name)}</text>
<text x="170" y="104" class="sans" font-size="19" fill="${T.text}" opacity="0.92">${esc(cfg.tagline)}</text>
<text x="170" y="132" class="mono" font-size="13" fill="${T.green}">${esc(cfg.status)}</text>
</g>
${strip(150, 50)}
<g class="fade" style="animation-delay:0.20s">
${cells}
</g>
</svg>`;
}

function cityCard(d, s) {
  const tw = 28, th = 13, maxH = 100, k = 0.86;
  const a = (tw / 2) * k, b = (th / 2) * k;
  const proj = (i, j) => ({ x: ((i - j) * tw) / 2, y: ((i + j) * th) / 2 });
  const pt = (arr) => arr.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const P = (i, j, z = 0) => {
    const p = proj(i, j);
    return [p.x, p.y - z];
  };

  // ---- layout: pure contribution grid; empty days (c === 0) are the track for cars.
  const cols = d.weeks.length, rowsN = 7;
  const cells = [];
  d.weeks.forEach((wk, w) => wk.contributionDays.forEach((day) => cells.push({ i: w, j: day.weekday, c: day.contributionCount, date: day.date })));
  const nz = cells.map((c) => c.c).filter((c) => c > 0).sort((x, y) => x - y);
  const q = (p) => (nz.length ? nz[Math.min(nz.length - 1, Math.floor(p * nz.length))] : 0);
  const [q1, q2, q3, p96] = [q(0.25), q(0.5), q(0.75), q(0.96)];
  const max = nz.length ? nz[nz.length - 1] : 1;

  const minX = proj(0, rowsN - 1).x - a, maxX = proj(cols - 1, 0).x + a;
  const minY = -maxH - b, maxY = proj(cols - 1, rowsN - 1).y + th;
  const bw = maxX - minX, bh = maxY - minY;
  const sc = Math.min(1, 840 / bw);
  const cityH = Math.round(bh * sc) + 30;
  const H = 56 + cityH + 56;
  const ox = (W - bw * sc) / 2 - minX * sc;
  const oy = 56 + 18 - minY * sc;

  // ---- flat tiles first (empty days), then buildings + cars sorted back to front
  const under = [];
  const over = [];

  for (const cell of cells) {
    const { x, y } = proj(cell.i, cell.j);
    if (cell.c === 0) {
      under.push(`<polygon points="${pt([[x, y - b], [x + a, y], [x, y + b], [x - a, y]])}" fill="${T.floor}" stroke="${T.floorLine}" stroke-width="0.6"/>`);
      continue;
    }
    const h = Math.max(7, Math.round(Math.pow(cell.c / max, 0.75) * maxH));
    const level = cell.c <= q1 ? 0 : cell.c <= q2 ? 1 : cell.c <= q3 ? 2 : 3;
    const amber = level === 3 && cell.c >= p96 && cell.c >= 4;
    const top = amber ? "#fbbf24" : T.levels[level];
    const left = amber ? "#b45309" : shade(T.levels[level], 0.58);
    const right = amber ? "#78350f" : shade(T.levels[level], 0.38);
    const cy = y - h;
    const delay = (START + cell.i * 0.025 + cell.j * 0.02).toFixed(2);
    const gdelay = ((cell.i * 0.09 + cell.j * 0.17) % 3.2).toFixed(2);
    let g = `<g class="bldg" style="animation-delay:${delay}s;transform-origin:${x.toFixed(1)}px ${y.toFixed(1)}px"><title>${esc(cell.date)} · ${cell.c} contribution${cell.c === 1 ? "" : "s"}</title><g class="${amber ? "glow-amber" : "glow"}" style="animation-delay:${gdelay}s">`;
    g += `<polygon points="${pt([[x - a, cy], [x, cy + b], [x, cy + b + h], [x - a, cy + h]])}" fill="${left}"/>`;
    g += `<polygon points="${pt([[x, cy + b], [x + a, cy], [x + a, cy + h], [x, cy + b + h]])}" fill="${right}"/>`;
    g += `<polygon points="${pt([[x, cy - b], [x + a, cy], [x, cy + b], [x - a, cy]])}" fill="${top}"/>`;
    if (h >= 26) {
      const wc = amber ? "#fde68a" : "#cfe6ff";
      for (let v = 9, n = 0; v < h - 5; v += 9, n++) {
        for (const [side, u0, u1] of [["L", 0.2, 0.42], ["L", 0.58, 0.8], ["R", 0.2, 0.42], ["R", 0.58, 0.8]]) {
          const seed = cell.i * 7 + cell.j * 13 + n * 5 + Math.round(u0 * 10) + (side === "L" ? 0 : 1);
          if (seed % 3 === 0) continue;
          const xa = side === "L" ? x - a + u0 * a : x + u0 * a;
          const xb = side === "L" ? x - a + u1 * a : x + u1 * a;
          const ya = side === "L" ? cy + u0 * b : cy + b - u0 * b;
          const yb = side === "L" ? cy + u1 * b : cy + b - u1 * b;
          const wcls = seed % 5 === 0 ? ' class="win1"' : seed % 7 === 0 ? ' class="win2"' : "";
          g += `<polygon points="${pt([[xa, ya + v], [xb, yb + v], [xb, yb + v + 3], [xa, ya + v + 3]])}" fill="${wc}" opacity="${side === "L" ? 0.5 : 0.7}"${wcls}/>`;
        }
      }
    }
    g += `</g></g>`;
    over.push({ key: cell.i + cell.j, i: cell.i, svg: g });
  }

  // ---- cars: they drive loops on the roads. A car is drawn once per road step and is only visible
  // while it is on that step, so each copy sits at the right depth: buildings in front hide it.
  const box = (i0, i1, j0, j1, z0, z1, top, left, right) =>
    `<polygon points="${pt([P(i0, j1, z0), P(i1, j1, z0), P(i1, j1, z1), P(i0, j1, z1)])}" fill="${left}"/>` +
    `<polygon points="${pt([P(i1, j0, z0), P(i1, j1, z0), P(i1, j1, z1), P(i1, j0, z1)])}" fill="${right}"/>` +
    `<polygon points="${pt([P(i0, j0, z1), P(i1, j0, z1), P(i1, j1, z1), P(i0, j1, z1)])}" fill="${top}"/>`;

  const L = 0.44, Wd = 0.22; // car half length / half width, sized to fit 1-cell empty-day tracks
  const sprite = (axis, dir, body) => {
    const hi = axis === "i" ? L : Wd, hj = axis === "i" ? Wd : L;
    const ca = dir > 0 ? [-0.28, 0.16] : [-0.16, 0.28]; // cabin sits toward the back
    const cab = axis === "i" ? [ca[0], ca[1], -Wd + 0.04, Wd - 0.04] : [-Wd + 0.04, Wd - 0.04, ca[0], ca[1]];
    const lc = dir > 0 ? "#fde68a" : "#f87171"; // the visible end is the front going +, the rear going -
    const f = dir * L, e = Wd - 0.03;
    const beam =
      axis === "i"
        ? [P(f, -0.14), P(f + dir * 1.35, -0.42), P(f + dir * 1.35, 0.42), P(f, 0.14)]
        : [P(-0.14, f), P(-0.42, f + dir * 1.35), P(0.42, f + dir * 1.35), P(0.14, f)];
    const lights =
      axis === "i"
        ? box(L, L + 0.04, -e, -0.06, 3.5, 6, lc, lc, lc) + box(L, L + 0.04, 0.06, e, 3.5, 6, lc, lc, lc)
        : box(-e, -0.06, L, L + 0.04, 3.5, 6, lc, lc, lc) + box(0.06, e, L, L + 0.04, 3.5, 6, lc, lc, lc);
    return [
      `<polygon points="${pt(beam)}" fill="#fde68a" opacity="0.16"/>`,
      `<polygon points="${pt([P(-hi - 0.06, -hj - 0.04), P(hi + 0.06, -hj - 0.04), P(hi + 0.06, hj + 0.04), P(-hi - 0.06, hj + 0.04)])}" fill="#000" opacity="0.45"/>`,
      box(-hi + 0.08, hi - 0.08, -hj + 0.03, hj - 0.03, 0, 2.5, "#0b0f0e", "#0b0f0e", "#0b0f0e"),
      box(-hi, hi, -hj, hj, 2.5, 7.5, body, shade(body, 0.62), shade(body, 0.42)),
      box(cab[0], cab[1], cab[2], cab[3], 7.5, 12.5, shade(body, 0.85), "#12303f", "#0b1f2b"),
      lights,
    ].join("");
  };

  // Discover up to 3 routes on empty days (c === 0): prefer closed cycles, fall back to out-and-back paths.
  const empty = new Set(cells.filter((c) => c.c === 0).map((c) => `${c.i},${c.j}`));
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const nbrs = (i, j, pdi = 0, pdj = 0) => {
    const out_ = [];
    for (const [di, dj] of DIRS) if (empty.has(`${i + di},${j + dj}`)) out_.push([i + di, j + dj, di, dj]);
    out_.sort((u, v) => ((v[2] === pdi && v[3] === pdj) ? 1 : 0) - ((u[2] === pdi && u[3] === pdj) ? 1 : 0));
    return out_;
  };
  const findRoute = (si, sj, used) => {
    const path = [[si, sj]], vis = new Set([`${si},${sj}`]);
    let visits = 0, cycle = null;
    const dfsCycle = (i, j, pdi, pdj) => {
      if (cycle || ++visits > 250) return;
      for (const [ni, nj, di, dj] of nbrs(i, j, pdi, pdj)) {
        if (ni === si && nj === sj && path.length >= 6) { cycle = path.slice(); return; }
        const k_ = `${ni},${nj}`;
        if (!vis.has(k_) && path.length < 28) {
          vis.add(k_); path.push([ni, nj]);
          dfsCycle(ni, nj, di, dj);
          if (cycle) return;
          path.pop(); vis.delete(k_);
        }
      }
    };
    dfsCycle(si, sj, 0, 0);
    if (cycle) return cycle;

    const line = [[si, sj]], seen = new Set([`${si},${sj}`]);
    let ci = si, cj = sj, pdi = 0, pdj = 0;
    for (let step = 0; step < 14; step++) {
      const cand = nbrs(ci, cj, pdi, pdj).filter(([ni, nj]) => !seen.has(`${ni},${nj}`) && !used.has(`${ni},${nj}`));
      const pick = cand[0] || nbrs(ci, cj, pdi, pdj).find(([ni, nj]) => !seen.has(`${ni},${nj}`));
      if (!pick) break;
      [ci, cj, pdi, pdj] = pick;
      seen.add(`${ci},${cj}`);
      line.push([ci, cj]);
    }
    if (line.length < 3) return null;
    return [...line, ...line.slice(1, -1).reverse()];
  };

  const carColors = [T.green, "#e2e8f0", "#38bdf8"];
  const used = new Set();
  const routes = [];
  for (let band = 0; band < 3; band++) {
    const iMin = Math.floor((band * cols) / 3), iMax = Math.floor(((band + 1) * cols) / 3);
    const seed = cells.find((c) => c.c === 0 && c.i >= iMin && c.i < iMax && !used.has(`${c.i},${c.j}`) && nbrs(c.i, c.j).length >= 2)
      || cells.find((c) => c.c === 0 && c.i >= iMin && c.i < iMax && !used.has(`${c.i},${c.j}`) && nbrs(c.i, c.j).length >= 1);
    if (!seed) continue;
    const loop = findRoute(seed.i, seed.j, used);
    if (!loop) continue;
    loop.forEach(([i, j]) => used.add(`${i},${j}`));
    routes.push({ color: carColors[routes.length], loop });
  }

  const STEP = 0.35; // seconds per grid cell
  const defs = [], css = [];
  routes.forEach((r, ri) => {
    for (const axis of ["i", "j"])
      for (const dir of [1, -1]) defs.push(`<g id="car${ri}${axis}${dir > 0 ? "p" : "n"}">${sprite(axis, dir, r.color)}</g>`);

    const steps = r.loop.map((A, n) => {
      const B = r.loop[(n + 1) % r.loop.length];
      return { i: A[0], j: A[1], di: Math.sign(B[0] - A[0]), dj: Math.sign(B[1] - A[1]) };
    });
    const N = steps.length;
    css.push(
      `.car${ri}{animation-duration:${(N * STEP).toFixed(2)}s;animation-delay:${(-(ri * 2.5 + 1.5)).toFixed(2)}s;animation-timing-function:linear;animation-iteration-count:infinite;animation-fill-mode:both}`,
    );
    steps.forEach((st, n) => {
      const s0 = (100 * n) / N, e0 = (100 * (n + 1)) / N;
      const dx = (((st.di - st.dj) * tw) / 2).toFixed(1), dy = (((st.di + st.dj) * th) / 2).toFixed(1);
      const T0 = "translate(0px,0px)", T1 = `translate(${dx}px,${dy}px)`;
      const f = (v) => v.toFixed(3);
      let kf = "";
      if (s0 > 0) kf += `0%{opacity:0;transform:${T0}}${f(s0 - 0.001)}%{opacity:0;transform:${T0}}`;
      kf += `${f(s0)}%{opacity:1;transform:${T0}}${f(e0)}%{opacity:1;transform:${T1}}`;
      if (e0 < 100) kf += `${f(e0 + 0.001)}%{opacity:0;transform:${T1}}100%{opacity:0;transform:${T1}}`;
      css.push(`@keyframes c${ri}_${n}{${kf}}`);
      const axis = st.di !== 0 ? "i" : "j";
      const dir = st.di !== 0 ? st.di : st.dj;
      const p0 = proj(st.i, st.j);
      over.push({
        key: st.i + st.j + (st.di + st.dj) / 2, // half-way between the two cells it travels between
        i: st.i,
        svg: `<g transform="translate(${p0.x.toFixed(1)} ${p0.y.toFixed(1)})"><g class="car${ri}" style="animation-name:c${ri}_${n}"><use href="#car${ri}${axis}${dir > 0 ? "p" : "n"}"/></g></g>`,
      });
    });
  });

  over.sort((p, q2_) => p.key - q2_.key || p.i - q2_.i);

  const gcx = (minX + maxX) / 2, gcy = (minY + maxY) / 2 + maxH * 0.3;
  const fog = `<ellipse cx="${gcx.toFixed(1)}" cy="${gcy.toFixed(1)}" rx="${(bw * 0.5).toFixed(1)}" ry="${(bh * 0.3).toFixed(1)}" fill="url(#fog)"/>`;

  return `${open(W, H, `Contribution city: ${s.total} contributions in the last year`)}
<style>${css.join("\n")}</style>
<defs><radialGradient id="fog"><stop offset="0" stop-color="#3b82f6" stop-opacity="0.22"/><stop offset="1" stop-color="#3b82f6" stop-opacity="0"/></radialGradient>
${defs.join("\n")}</defs>
<g class="fade" style="animation-delay:0.25s">
${header("The City I Built This Year", "CONTRIBUTION CITY", `${s.active} active days · Busiest day: ${s.busiest}`)}
</g>
<g transform="translate(${ox.toFixed(1)} ${oy.toFixed(1)}) scale(${sc.toFixed(4)})">
${fog}
${under.join("\n")}
${over.map((o) => o.svg).join("\n")}
</g>
${strip(H - 56, 56)}
<g class="fade" style="animation-delay:0.45s">
<text x="28" y="${H - 20}" class="sans" font-size="30" font-weight="800" fill="${T.text}">${s.total}</text>
<text x="${28 + String(s.total).length * 17 + 12}" y="${H - 20}" class="sans" font-size="14" fill="${T.text}" opacity="0.85">contributions in the last year</text>
<text x="${W - 28}" y="${H - 20}" text-anchor="end" class="sans" font-size="14" fill="${T.green}">Every building is a day I showed up; taller means more contributions.</text>
</g>
</svg>`;
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * f));
  return "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
}

function populationCard(d, s) {
  const H = 210;
  const g = cfg.goals;
  const tiles = [
    { label: "Contributions", val: String(s.total), ratio: s.total / g.contributions, amber: true },
    { label: "Active Days", val: String(s.active), ratio: s.active / g.activeDays },
    { label: "Repos", val: String(d.repos), ratio: d.repos / g.repos },
    { label: "Longest Streak", val: `${s.longest}d`, ratio: s.longest / g.streak },
  ];
  const cw = W / tiles.length;
  const body = tiles
    .map((t, i) => {
      const x = i * cw, bw = cw - 56, fill = Math.max(0.03, Math.min(1, t.ratio)) * bw;
      return `${i > 0 ? `<line x1="${x}" y1="57" x2="${x}" y2="${H - 1}" stroke="${T.border}"/>` : ""}
<g class="fade" style="animation-delay:${(0.50 + i * 0.08).toFixed(2)}s">
<text x="${x + 28}" y="96" class="mono" font-size="12" font-weight="600" fill="${T.green}">${esc(t.label)}</text>
<text x="${x + 28}" y="142" class="sans" font-size="40" font-weight="800" fill="${T.text}">${esc(t.val)}</text>
<rect x="${x + 28}" y="164" width="${bw}" height="6" rx="3" fill="#16241f"/>
<rect class="bar" style="animation-delay:${(START + 0.3 + i * 0.15).toFixed(2)}s" x="${x + 28}" y="164" width="${fill.toFixed(1)}" height="6" rx="3" fill="${t.amber ? T.amber : T.green}"/>
</g>`;
    })
    .join("\n");
  return `${open(W, H, "Profile signal")}
<g class="fade" style="animation-delay:0.45s">
${header("Population", "", "PROFILE SIGNAL")}
</g>
${body}
</svg>`;
}

function landmarksCard(d) {
  const rowH = 88, headH = 56, stealthH = 52;
  const ringCss = [];
  const H = headH + d.projects.length * rowH + stealthH;
  const rows = d.projects
    .map((p, i) => {
      const y = headH + i * rowH;
      let x = 28;
      const nameW = p.name.length * 12.4 + 14;
      let chips = "";
      let cx = x + nameW + 8;
      const tags = [...(p.featured ? ["Featured"] : []), ...(p.tags || [])];
      for (const t of tags) {
        const w = t.length * 7.4 + 18;
        const isF = t === "Featured", isL = t === "Live";
        const fill = isF ? T.amber : T.strip;
        const stroke = isF ? T.amber : isL ? T.green : T.border;
        const col = isF ? "#1a1204" : isL ? T.green : T.text;
        chips += `<rect x="${cx}" y="${y + 17}" width="${w}" height="22" rx="4" fill="${fill}" stroke="${stroke}"/>
<text x="${cx + w / 2}" y="${y + 32}" text-anchor="middle" class="mono" font-size="11" font-weight="600" fill="${col}">${esc(t)}</text>`;
        cx += w + 6;
      }
      let donut = "";
      if (p.pct != null) {
        const r = 17, C = 2 * Math.PI * r, dash = (p.pct / 100) * C;
        const dx = W - 130, dy = y + rowH / 2;
        const col = i === 0 ? T.amber : T.green;
        ringCss.push(
          `@keyframes ring${i}{0%{stroke-dasharray:0 ${C.toFixed(1)};opacity:0}5%{opacity:1}100%{stroke-dasharray:${dash.toFixed(1)} ${C.toFixed(1)};opacity:1}}`,
        );
        donut = `<circle cx="${dx}" cy="${dy}" r="${r}" fill="none" stroke="#16241f" stroke-width="5"/>
<circle style="animation:ring${i} 1.6s cubic-bezier(.22,1,.36,1) ${(START + 0.4 + i * 0.18).toFixed(2)}s both" cx="${dx}" cy="${dy}" r="${r}" fill="none" stroke="${col}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 ${dx} ${dy})"/>
<text x="${W - 28}" y="${dy - 2}" text-anchor="end" class="mono" font-size="13" font-weight="700" fill="${col}">${p.pct}%</text>
<text x="${W - 28}" y="${dy + 14}" text-anchor="end" class="mono" font-size="10" fill="${T.muted}">${esc(p.lang)}</text>`;
      }
      return `<line x1="1" y1="${y}" x2="${W - 1}" y2="${y}" stroke="${T.border}"/>
<g class="fade" style="animation-delay:${(0.70 + i * 0.08).toFixed(2)}s">
<text x="${x}" y="${y + 35}" class="mono" font-size="20" font-weight="700" fill="${T.text}">${esc(p.name)}<tspan class="cur" fill="${T.green}">_</tspan></text>
${chips}
<text x="${x}" y="${y + 64}" class="sans" font-size="14" fill="${T.text}" opacity="0.9">${esc(p.desc)}</text>
${donut}
</g>`;
    })
    .join("\n");
  const sy = headH + d.projects.length * rowH;
  return `${open(W, H, "Landmarks: selected projects")}
<style>${ringCss.join("\n")}</style>
<g class="fade" style="animation-delay:0.65s">
<text x="28" y="36" class="sans" font-size="20" font-weight="700" fill="${T.text}">Landmarks</text>
<text x="146" y="36" class="mono" font-size="12" fill="${T.green}">projects.list</text>
<text x="244" y="36" class="mono" font-size="12" fill="${T.muted}">./projects.sh --all</text>
<text x="${W - 28}" y="36" text-anchor="end" class="mono" font-size="12" fill="${T.green}">${d.projects.length} projects</text>
</g>
<line x1="1" y1="56" x2="${W - 1}" y2="56" stroke="${T.border}"/>
${rows}
${strip(sy, stealthH)}
<g class="fade" style="animation-delay:${(0.70 + d.projects.length * 0.08).toFixed(2)}s">
<g transform="translate(28 ${sy + 18})" fill="none" stroke="${T.muted}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
  <rect x="1" y="7" width="12" height="9" rx="2"/><path d="M4 7V5a3 3 0 0 1 6 0v2"/>
</g>
<text x="52" y="${sy + 31}" class="mono" font-size="13" font-weight="600" fill="${T.muted}">${esc(cfg.stealth.name)}</text>
<text x="${W - 28}" y="${sy + 31}" text-anchor="end" class="mono" font-size="12" fill="${T.muted}">${esc(cfg.stealth.note)}</text>
</g>
</svg>`;
}

// ---------------------------------------------------------------- main

const data = MOCK ? mockData() : await liveData();
const s = stats(data.weeks);
await mkdir(OUT, { recursive: true });
const files = {
  "identity.svg": identityCard(data),
  "city.svg": cityCard(data, s),
  "population.svg": populationCard(data, s),
  "landmarks.svg": landmarksCard(data),
};
for (const [name, svg] of Object.entries(files)) await writeFile(path.join(OUT, name), svg + "\n");
console.log(`${MOCK ? "[mock] " : ""}wrote ${Object.keys(files).join(", ")} | contributions=${s.total} active=${s.active} streak=${s.longest} busiest=${s.busiest}`);