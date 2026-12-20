// End-to-end smoke test for NAUTILUS POLARISCOPE (Phase 6 checklist).
// Uses `playwright` (or `playwright-core`) from your project: npm i -D playwright
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('playwright-core')); }
const path = require('path');

const FILE = 'file://' + path.resolve(process.argv[2]);
const SHOTS = process.argv[3] || path.join(__dirname, 'screenshots');
require('fs').mkdirSync(SHOTS, { recursive: true });
let failures = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(FILE);
  await page.waitForTimeout(400);

  const G = (expr) => page.evaluate(`(() => { const NP = window.NautilusPolariscope; const g = NP.game, lv = NP.level; return ${expr}; })()`);
  const S = (stmt) => page.evaluate(`(() => { const NP = window.NautilusPolariscope; const g = NP.game, lv = NP.level; ${stmt} })()`);
  const press = async (k, n = 1) => { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await page.waitForTimeout(40); } };
  const hold = async (k, ms) => { await page.keyboard.down(k); await page.waitForTimeout(ms); await page.keyboard.up(k); };
  // canvas → page coordinates
  const box = await page.locator('#game').boundingBox();
  const toPage = (x, y) => ({ x: box.x + (x / 960) * box.width, y: box.y + (y / 600) * box.height });
  const clickLogical = async (x, y, button = 'left') => { const p = toPage(x, y); await page.mouse.click(p.x, p.y, { button }); await page.waitForTimeout(60); };
  /** Hold an arrow key until the player's coordinate passes the target (or timeout). */
  async function moveUntil(key, axis, target, timeout = 6000) {
    await page.keyboard.down(key);
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = await G(`lv.player.${axis}`);
      if ((key === 'ArrowRight' || key === 'ArrowDown') ? v >= target : v <= target) break;
      await page.waitForTimeout(25);
    }
    await page.keyboard.up(key);
    return G(`lv.player.${axis}`);
  }

  await page.screenshot({ path: `${SHOTS}/01_title.png` });
  check(await G(`g.state`) === 'title', 'title screen on load');
  check(await page.isVisible('#btnStart'), 'Start button visible');
  check(await G(`NP.Optics.relAngle(90, 45)`) === 135 && await G(`NP.Optics.relAngle(0, 270)`) === 90, 'relative angle reduces mod 180');
  check(await G(`[0,45,90,135].map(r => NP.Optics.diff(r, 90)).join()`) === '90,45,0,45', 'angle diff to target');

  // ---------- LEVEL 1 ----------
  await page.click('#btnStart');
  await page.waitForTimeout(150);
  check(await G(`g.state`) === 'playing' && await G(`lv.def.id`) === 1, 'Start → playing Level 1');
  check(await G(`lv.zones.length`) === 0 && await G(`lv.def.temperature`) === false, 'Level 1: no pressure zones, no temperature cycle');

  // can't skip: teleport onto exit before any bridge is revealed
  const start = await G(`({x: lv.player.x, y: lv.player.y})`);
  await S(`lv.player.x = 21*40+20; lv.player.y = 40+8*40+20;`);
  await page.waitForTimeout(120);
  check(await G(`g.state`) === 'playing', 'exit does not complete level while bridges are hidden');
  await S(`lv.player.x = ${start.x}; lv.player.y = ${start.y};`);

  // WASD movement
  const y0 = await G(`lv.player.y`);
  await hold('KeyS', 250);
  check(await G(`lv.player.y`) > y0 + 10, 'S key moves player down');
  await hold('KeyW', 250);
  // collision: walk right along row 7 into the sealed bridge
  const xBlocked = await moveUntil('ArrowRight', 'x', 500, 2500);
  check(xBlocked < 240, `sealed bridge blocks movement (x=${xBlocked.toFixed(1)})`);

  // open console with E
  await press('KeyE');
  check(await G(`!!g.console && g.console.node.index === 0`), 'E opens Node 1 console');
  await page.screenshot({ path: `${SHOTS}/02_console_l1.png` });

  // wrong activation must not reveal
  await press('KeyE');
  check(await G(`lv.bridges[0].revealed`) === false, 'misaligned activation keeps stress lines hidden');

  // select analyzer by clicking the disc, then rotate with D and right-click
  const con = await G(`({x: g.console.x, y: g.console.y})`);
  await clickLogical(con.x + 235, con.y + 95);
  check(await G(`g.console.sel`) === 'ana', 'mouse click selects analyzer');
  await press('KeyD');
  check(await G(`g.console.node.a`) === 45, 'D rotates analyzer +45°');
  await clickLogical(con.x + 235, con.y + 95, 'right');
  check(await G(`g.console.node.a`) === 90, 'right-click rotates analyzer +45°');
  check(await G(`NP.nodeOptics(g.console.node).rel`) === 90, 'relative angle now 90°');

  // aligned but ballast wrong → still refused
  await press('KeyE');
  check(await G(`lv.bridges[0].revealed`) === false, 'aligned but bad ballast is refused');
  // ballast clamp at 0
  await hold('KeyS', 700);
  check(await G(`g.console.node.ballast`) === 0, 'ballast clamps at 0');
  await hold('KeyW', 1500);
  const b1 = await G(`Math.round(g.console.node.ballast)`);
  if (b1 < 40) await hold('KeyW', Math.ceil((48 - b1) / 34 * 1000));
  if (b1 > 60) await hold('KeyS', Math.ceil((b1 - 52) / 34 * 1000));
  const bOk = await G(`Math.round(g.console.node.ballast)`);
  check(bOk >= 40 && bOk <= 60, `ballast in band (${bOk})`);
  check(await G(`NP.nodeOptics(g.console.node).clarity`) === 100, 'clarity 100% when aligned + in band');
  await press('KeyE');
  check(await G(`lv.bridges[0].revealed`) === true, 'correct activation reveals Bridge 1');
  check(await G(`g.score`) === 60, 'score +60 (align+ballast+reveal)');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/03_bridge1_revealed.png` });
  await press('KeyQ');
  check(await G(`g.console`) === null, 'Q closes console');

  // cross bridge 1
  const xAfter = await moveUntil('ArrowRight', 'x', 540, 5000);
  check(xAfter >= 520, `crossed Bridge 1 (x=${xAfter.toFixed(1)})`);
  await press('KeyE');
  check(await G(`!!g.console && g.console.node.index === 1`), 'E opens Node 2 console');
  // Node 2: target 45, start P=90 A=90 → set A=135
  await press('Digit2'); await press('KeyD');
  check(await G(`NP.nodeOptics(g.console.node).rel`) === 45, 'Node 2 relative angle 45°');
  await press('KeyE');
  check(await G(`lv.bridges[1].revealed`) === false, 'Node 2 refused with ballast out of band');
  await hold('KeyW', 1350);
  let b2 = await G(`Math.round(g.console.node.ballast)`);
  if (b2 < 65) { await hold('KeyW', Math.ceil((72 - b2) / 34 * 1000)); }
  if (b2 > 80) { await hold('KeyS', Math.ceil((b2 - 72) / 34 * 1000)); }
  b2 = await G(`Math.round(g.console.node.ballast)`);
  check(b2 >= 65 && b2 <= 80, `Node 2 ballast in band (${b2})`);
  await press('KeyE');
  check(await G(`lv.bridges[1].revealed`) === true, 'Node 2 reveals Bridge 2');
  check(await G(`NP.nodeOptics(lv.nodes[0]).req !== NP.nodeOptics(lv.nodes[1]).req`), 'two nodes use different targets');

  // walk to exit: up to row 5, right across bridge 2, down to exit
  await press('KeyQ');
  await moveUntil('ArrowUp', 'y', 40 + 5 * 40 + 20);
  const xb2 = await moveUntil('ArrowRight', 'x', 21 * 40 + 20, 6000);
  check(xb2 > 19 * 40, `crossed Bridge 2 (x=${xb2.toFixed(1)})`);
  await moveUntil('ArrowDown', 'y', 40 + 8 * 40 + 20, 4000);
  await page.waitForTimeout(200);
  check(await G(`g.state`) === 'levelComplete', 'reaching exit after both bridges completes Level 1');
  check(await G(`g.score`) === 220, `Level 1 total score 220 (got ${await G('g.score')})`);
  await page.screenshot({ path: `${SHOTS}/04_level1_complete.png` });
  check(await page.isVisible('#btnNext'), 'Continue to Level 2 button visible');

  // ---------- LEVEL 2 ----------
  await page.click('#btnNext');
  await page.waitForTimeout(150);
  check(await G(`lv.def.id`) === 2 && await G(`g.state`) === 'playing', 'Continue → Level 2');
  check(await G(`lv.nodes.length`) === 3 && await G(`lv.bridges.length`) === 3, 'Level 2 has 3 nodes / 3 bridges');
  check(await G(`lv.phase`) === 'expansion', 'Level 2 starts in expansion');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/05_level2_start.png` });

  // pause / resume
  await press('KeyP');
  check(await G(`g.state`) === 'paused', 'P pauses');
  const tPaused = await G(`lv.time`);
  await page.waitForTimeout(300);
  check(await G(`lv.time`) === tPaused, 'time frozen while paused');
  await page.screenshot({ path: `${SHOTS}/06_paused.png` });
  await page.click('#btnResume');
  check(await G(`g.state`) === 'playing', 'Resume button resumes');

  // phase cycle: fast-forward via deterministic steps
  const req0 = await G(`NP.nodeOptics(lv.nodes[0]).req`);
  await S(`for (let i = 0; i < 300; i++) { lv.player.x = 1*40+20; lv.player.y = 40+3*40+20; NP.step(0.05); }`); // 15 s on start pad
  check(await G(`lv.phase`) === 'contraction', 'phase flips to contraction after 12 s');
  const req1 = await G(`NP.nodeOptics(lv.nodes[0]).req`);
  check(req0 === 45 && req1 === 135, `Node 1 target changes with phase (${req0} → ${req1})`);
  await page.screenshot({ path: `${SHOTS}/07_contraction.png` });

  // zones move & damage
  const z0 = await G(`({x: lv.zones[1].x, y: lv.zones[1].y})`);
  await S(`NP.step(0.5)`);
  const z1 = await G(`({x: lv.zones[1].x, y: lv.zones[1].y})`);
  check(z0.x !== z1.x || z0.y !== z1.y, 'pressure zones move along routes');
  // place player inside an active zone, off any pad
  await S(`
    let z = lv.zones[0], guard = 0;
    while (z.state !== 'active' && guard++ < 400) { lv.player.x = 1*40+20; lv.player.y = 40+3*40+20; NP.step(0.05); }
    lv.stability = 100;
    lv.player.x = z.x; lv.player.y = z.y; NP.step(0.016);
  `);
  const stabHit = await G(`lv.stability`);
  const onPad = await G(`lv.pads.some(p => lv.player.x >= p.x && lv.player.x < p.x+p.w && lv.player.y >= p.y && lv.player.y < p.y+p.h)`);
  check(!onPad && stabHit <= 75, `entering active crushing zone costs ≥25 stability (now ${stabHit.toFixed(1)})`);
  await page.screenshot({ path: `${SHOTS}/08_damage.png` });
  // safe pad protects
  await S(`
    let z = lv.zones[0], guard = 0;
    while (z.state !== 'active' && guard++ < 400) NP.step(0.05);
    lv.stability = 50;
    lv.player.x = 3*40+20; lv.player.y = 40+9*40+20; // node-1 pad
    z.x = lv.player.x; z.y = lv.player.y;
  `);
  // (zone position is recomputed every step, so test the pad rule directly)
  check(await G(`lv.pads.some(p => lv.player.x >= p.x && lv.player.x < p.x+p.w && lv.player.y >= p.y && lv.player.y < p.y+p.h)`), 'node-1 pad registers as safe');

  // game over
  await S(`
    let z = lv.zones[0], guard = 0;
    while (z.state !== 'active' && guard++ < 400) { lv.player.x = 1*40+20; lv.player.y = 40+3*40+20; NP.step(0.05); }
    lv.stability = 10; lv.player.x = z.x; lv.player.y = z.y; NP.step(0.016);
  `);
  await page.waitForTimeout(100);
  check(await G(`g.state`) === 'gameOver', 'stability 0 → Game Over');
  await page.screenshot({ path: `${SHOTS}/09_gameover.png` });

  // restart resets everything
  const scoreBefore2 = await G(`g.levelStartScore`);
  await page.click('#btnRestartO');
  await page.waitForTimeout(100);
  const reset = await G(`({st: g.state, stab: lv.stability, phase: lv.phase, left: lv.phaseLeft, rev: lv.bridges.filter(b=>b.revealed).length,
    angles: lv.nodes.map(n=>n.p+','+n.a+','+n.ballast).join('|'), score: g.score, t: lv.time, px: lv.player.x, py: lv.player.y, con: g.console})`);
  check(reset.st === 'playing' && reset.stab === 100 && reset.phase === 'expansion' && reset.rev === 0 && reset.con === null, 'restart resets stability/phase/bridges/console');
  check(reset.angles === '0,0,60|0,0,40|0,0,50', 'restart resets filter angles + ballast');
  check(reset.score === scoreBefore2, `restart resets score to level start (${reset.score})`);
  check(reset.px === 2 * 40 + 20 && reset.py === 40 + 4 * 40 + 20, 'restart resets player position');

  // ---- solve Level 2 with real key input at each node ----
  async function solveAt(nodeIdx, standX, standY) {
    await S(`lv.player.x = ${standX}; lv.player.y = ${standY}; lv.stability = 100;`);
    await press('Escape').catch(() => {});
    if (await G(`g.state`) === 'paused') await press('KeyP');
    await S(`window.__ok = true;`);
    await press('KeyE');
    if (!(await G(`!!g.console && g.console.node.index === ${nodeIdx}`))) return false;
    // compute required presses: polarizer stays 0, analyzer = req
    const req = await G(`NP.nodeOptics(g.console.node).req`);
    const a = await G(`g.console.node.a`);
    await press('Digit2');
    const steps = (((req - a) % 180) + 180) % 180 / 45;
    await press('KeyD', steps);
    const band = await G(`g.console.node.band`);
    const mid = (band[0] + band[1]) / 2;
    const cur = await G(`g.console.node.ballast`);
    if (cur < mid) await hold('KeyW', Math.round((mid - cur) / 34 * 1000));
    else await hold('KeyS', Math.round((cur - mid) / 34 * 1000));
    // guard against a phase flip mid-solve: re-check and re-rotate if needed
    const o = await G(`NP.nodeOptics(g.console.node)`);
    if (o.diff !== 0) {
      const a2 = await G(`g.console.node.a`);
      await press('KeyD', ((((o.req - a2) % 180) + 180) % 180) / 45);
    }
    await press('KeyE');
    await press('KeyQ');
    return G(`lv.bridges[${nodeIdx}].revealed`);
  }
  check(await solveAt(0, 4 * 40 + 20, 40 + 9 * 40 + 20), 'Level 2 Node 1 solved via keys');
  check(await solveAt(1, 14 * 40 + 20, 40 + 9 * 40 + 20), 'Level 2 Node 2 solved via keys');
  check(await solveAt(2, 14 * 40 + 20, 40 + 4 * 40 + 20), 'Level 2 Node 3 solved via keys');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/10_level2_revealed.png` });

  // drift after phase change
  await S(`const p = lv.phase; let g2=0; while (lv.phase === p && g2++ < 400) { lv.player.x = 1*40+20; lv.player.y = 40+3*40+20; NP.step(0.05); }`);
  const states = await G(`lv.nodes.map(n => NP.nodeState(n)).join()`);
  check(states === 'drift,drift,drift', `revealed bridges drift after phase change (${states})`);
  check(await G(`lv.bridges.every(b => b.revealed)`), 'revealed bridges stay revealed across phases');
  await page.screenshot({ path: `${SHOTS}/11_drift.png` });
  const scoreDrift = await G(`g.score`);
  check(await solveAt(0, 4 * 40 + 20, 40 + 9 * 40 + 20) && await G(`NP.nodeState(lv.nodes[0])`) === 'aligned', 'recalibrating Node 1 restores aligned');
  check(await G(`g.score`) === scoreDrift + 30, 'recalibration awards +30');

  // walk the east shelf to the exit (with real arrow keys), zones paused out of the way
  await S(`lv.zones.forEach(z => { z.offset = 0; }); lv.time = 0.5; lv.player.x = 19*40+20; lv.player.y = 40+3*40+20; lv.stability = 100;`);
  await moveUntil('ArrowDown', 'y', 40 + 11 * 40 + 20, 5000);
  await moveUntil('ArrowRight', 'x', 21 * 40 + 20, 3000);
  await page.waitForTimeout(200);
  check(await G(`g.state`) === 'levelComplete', `Level 2 completes at exit (state=${await G('g.state')})`);
  check(!(await page.isVisible('#btnNext')), 'no Continue button after final level');
  await page.screenshot({ path: `${SHOTS}/12_level2_complete.png` });

  // main menu resets
  await page.click('#btnMenuC');
  check(await G(`g.state`) === 'title' && await G(`g.score`) === 0 && await G(`lv.def.id`) === 1, 'Main Menu returns to title and resets score');

  // responsive scaling
  await page.setViewportSize({ width: 700, height: 500 });
  await page.waitForTimeout(100);
  const b = await page.locator('#game').boundingBox();
  check(Math.abs(b.width / b.height - 1.6) < 0.01 && b.width <= 700.5 && b.height <= 500.5, `canvas scales responsively (${b.width.toFixed(0)}x${b.height.toFixed(0)})`);

  check(errors.length === 0, `no JS errors (${errors.join(' | ')})`);
  await browser.close();
  console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL CHECKS PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
