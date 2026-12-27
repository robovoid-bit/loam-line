// Online multiplayer. Uses the game's globals (P, cfg, bike, model, riders...).
(() => {
const peers = new Map();
let ws = null, room = '', sentCfg = '', timer = 0, pop = null;

const panel = document.createElement('div');
panel.className = 'panel';
panel.innerHTML = '<label>Name <input id="mpName" maxlength="14" size="14"></label>' +
  '<label>Room code <input id="mpRoom" maxlength="8" size="14" placeholder="blank = new"></label>' +
  '<button id="mpGo">Play online</button> <button id="mpCopy" hidden>Copy invite</button><p id="mpStat">Offline</p>';
$('main').before(panel);
const nameBox = $('mpName'), roomBox = $('mpRoom'), stat = s => $('mpStat').textContent = s;
try { nameBox.value = localStorage.getItem('bd-name') || ''; } catch (e) {}
roomBox.value = new URLSearchParams(location.search).get('room') || '';
const status = () => room && stat('Room ' + room + ': ' + (peers.size + 1) + ' riding. Pick the same trail to see each other.');

function drop(id) {
  const p = peers.get(id);
  if (p && p.bike) scene.remove(p.bike, p.rider.root, p.tag);
  peers.delete(id);
}
function leave(text) {
  const old = ws; ws = null; room = '';
  if (old) old.close();
  [...peers.keys()].forEach(drop);
  $('mpGo').textContent = 'Play online'; $('mpCopy').hidden = true; stat(text || 'Offline');
}
function join() {
  room = roomBox.value.toUpperCase().replace(/[^A-Z0-9]/g, '') || Math.random().toString(36).slice(2, 7).toUpperCase();
  if (room.length < 3) { room = ''; return stat('Code needs 3 to 8 letters or numbers'); }
  roomBox.value = room; stat('Connecting...');
  try { localStorage.setItem('bd-name', nameBox.value); } catch (e) {}
  const s = ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?room=' + room);
  $('mpGo').textContent = 'Leave room';
  s.onclose = e => { if (ws === s) leave(e.code === 4000 ? 'Room is full' : 'Disconnected. Press Play online to rejoin.'); };
  s.onmessage = e => {
    if (ws !== s) return;
    const m = JSON.parse(e.data);
    if (m.t === 'hi') { m.peers.forEach(id => peers.set(id, {})); sentCfg = ''; $('mpCopy').hidden = false; }
    if (m.t === 'join') { peers.set(m.id, {}); sentCfg = ''; }
    if (m.t === 'leave') drop(m.id);
    const p = peers.get(m.id);
    if (p && m.t === 'c') { p.cfg = { ...cfg, ...m.cfg }; p.name = String(m.name).slice(0, 14); p.stale = true; }
    if (p && m.t === 's') p.s = m;
    status();
  };
}
$('mpGo').onclick = () => ws ? leave() : join();
$('mpCopy').onclick = () => {
  const link = location.origin + '/?room=' + room;
  navigator.clipboard.writeText(link).then(() => stat('Invite copied'), () => stat(link));
};

function label(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = '34px monospace'; g.textAlign = 'center';
  g.lineWidth = 6; g.strokeText(text, 128, 44); g.fillStyle = '#fff'; g.fillText(text, 128, 44);
  const s = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(c) }));
  s.scale.set(1.8, .45, 1); return s;
}

// Make this rider's own bike and body
function makePeer(p) {
  p.stale = false; p.loading = true;
  const who = p.cfg.rider === 'female' ? 'female' : 'male';
  parseGlb(RG[who], g => {
    p.loading = false;
    if (![...peers.values()].includes(p)) return;
    if (p.bike) scene.remove(p.bike, p.rider.root, p.tag);

    const key = 'net';
    const mine = { ...riders };
    makeRider(key, g.scene);
    const r = riders[key];
    for (const k in riders) delete riders[k];
    riders[key] = r;
    const myCfg = cfg; cfg = p.cfg; dress(); cfg = myCfg;
    delete riders[key]; Object.assign(riders, mine);
    r.root.traverse(o => {
      if (o.isMesh && !o.isSkinnedMesh) {
        o.material = o.material.clone();
        const c = o.material.color, lum = o.material.userData.lum ?? c.r + c.g + c.b;
        if (lum < .6) c.set(p.cfg.helmet);
      }
    });

    const extra = model.userData.x; model.remove(extra); delete model.userData.x;
    const m = model.clone(true);
    model.userData.x = extra; model.add(extra);
    const rad = p.cfg.wheel * .0127 + .02;
    m.position.y = rad + .178;
    p.parts = {};
    m.traverse(o => {
      if (o.name) p.parts[o.name] = o;
      if (o.userData.y !== undefined) o.scale.set(p.cfg.tyre / 2.4, rad / .34, rad / .34);
      if (o.isMesh && o.userData.c !== undefined) {
        const c = o.userData.c;
        o.material = o.material.clone();
        o.material.color.set(typeof c === 'number' ? c : new T.Color(c.r, c.g, c.b));
        if (o.material.name === 'M_Frame') o.material.color.multiply(new T.Color(p.cfg.frame));
      }
    });
    p.parts.shock.visible = p.cfg.shock !== 'Hardtail';
    p.bike = new T.Group(); p.bike.add(m);
    p.rider = r; p.tag = label(p.name || 'Rider'); p.cur = null;
    scene.add(p.bike, p.tag);
  });
}

function show(p, dt) {
  if (p.cfg && p.stale && !p.loading && model && helmet) makePeer(p);
  if (!p.bike) return;
  const s = p.s, on = playing && s && s.m === mode;
  p.bike.visible = p.rider.root.visible = p.tag.visible = !!on;
  if (!on) { p.cur = null; return; }
  const goal = [...s.b, ...s.a, ...s.p];
  if (!p.cur || Math.hypot(goal[0] - p.cur[0], goal[2] - p.cur[2]) > 8) p.cur = goal.slice();
  const k = 1 - Math.exp(-dt * 14), c = p.cur;
  goal.forEach((v, i) => c[i] += (v - c[i]) * k);
  p.bike.position.fromArray(c, 0);
  p.bike.quaternion.slerp(new T.Quaternion().fromArray(s.b, 3), k);
  const q = p.parts, [wf, wr, fork, crank] = s.a;
  const spin = s.v * dt / (p.cfg.wheel * .0127 + .02);
  q.wf.parent.position.y = wf; q.wf.parent.rotation.x -= spin;
  q.wr.parent.position.y = wr; q.wr.parent.rotation.x -= spin;
  q.fork.position.y = fork; q.crank.parent.rotation.x = -crank;
  for (const [n, o, z] of [['pl', Math.PI, .38], ['pr', 0, 0]])
    q[n].position.set(0, -Math.sin(crank + o) * .19, .19 - Math.cos(crank + o) * .19 - z);
  const pts = [];
  for (let i = 0; i < 9; i++) pts.push(new T.Vector3().fromArray(c, 11 + i * 3));
  pose0(p.rider, pts, new T.Quaternion().fromArray(s.q), true);
  p.tag.position.copy(pts[0]); p.tag.position.y += .6;
}

// Hook into the game: record my rider's pose, then draw and send after each frame
const pose0 = pose, draw0 = draw, r3 = v => Math.round(v * 1000) / 1000;
pose = (R, pts, q, grip) => {
  if (R === riders[cfg.rider]) pop = { p: pts.flatMap(v => v.toArray()), q: q.toArray() };
  pose0(R, pts, q, grip);
};
draw = dt => {
  draw0(dt);
  for (const p of peers.values()) show(p, dt);
  timer += dt;
  if (!ws || ws.readyState !== 1 || !peers.size || timer < 1 / 15) return;
  timer = 0;
  const c = JSON.stringify({ t: 'c', cfg, name: nameBox.value || 'Rider' });
  if (c !== sentCfg) ws.send(sentCfg = c);
  if (!playing) return ws.send('{"t":"s","m":-1}');
  if (!pop || !model) return;
  ws.send(JSON.stringify({ t: 's', m: mode, v: r3(P.v),
    b: [...bike.position.toArray(), ...bike.quaternion.toArray()].map(r3),
    a: [parts.wfh.position.y, parts.wrh.position.y, parts.fork.position.y, P.crank % (Math.PI * 2)].map(r3),
    p: pop.p.map(r3), q: pop.q.map(r3) }));
};
})();
