'use strict';
// web_mods.js — โมดูลของ World ฝั่ง JS (เว็บ + node): device, supabase, game, game3d
// แต่ละฟังก์ชันต้องอยู่ได้ด้วยตัวเอง (ถูก toString() ฝังลงในไฟล์ที่ build)

// use device (บนเว็บ): กล้อง/รูป, ตำแหน่ง, แจ้งเตือน
function makeDevice(W) {
  const hasDoc = typeof document !== 'undefined';
  const need = () => { if (!hasDoc) throw new Error('use device works in apps: node world.js web file.w  or  node world.js flutter file.w'); };
  const pick = (capture) => new Promise((resolve) => {
    need();
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    if (capture) inp.capture = 'environment';
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      resolve(f ? URL.createObjectURL(f) : null);
    };
    inp.click();
  });
  const rad = (d) => (d * Math.PI) / 180;
  return {
    photo: () => pick(true),
    gallery: () => pick(false),
    location: () => new Promise((resolve) => {
      need();
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        () => resolve(null), { enableHighAccuracy: true, timeout: 15000 });
      return undefined;
    }),
    distance: (a, b) => { // เมตร (haversine)
      const R = 6371000, dl = rad(b.lat - a.lat), dg = rad(b.lng - a.lng);
      const x = Math.sin(dl / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dg / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(x));
    },
    notify: async (title, body, secs) => {
      need();
      if (typeof Notification === 'undefined') return null;
      if (Notification.permission !== 'granted') await Notification.requestPermission();
      if (Notification.permission !== 'granted') return null;
      const show = () => new Notification(String(title), { body: body == null ? '' : String(body) });
      if (secs > 0) setTimeout(show, secs * 1000); else show();
      return 1;
    },
    platform: () => (hasDoc ? 'web' : 'node'),
  };
}

// use supabase: let db = await supabase.connect(url, key)
function makeSupabase(W, req) {
  const load = async () => {
    if (typeof document === 'undefined') {
      try { return req('@supabase/supabase-js'); }
      catch (e) { throw new Error('install it first:  node world.js add @supabase/supabase-js'); }
    }
    return import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  };
  const check = (r) => { if (r.error) throw new Error('supabase: ' + (r.error.message || r.error)); return r.data; };
  const eq = (q, where) => { for (const k of Object.keys(where || {})) q = q.eq(k, where[k]); return q; };
  const user = (u) => (u ? { id: u.id, email: u.email, data: u.user_metadata || {} } : null);
  return {
    connect: async (url, key) => {
      const lib = await load();
      const c = lib.createClient(String(url), String(key));
      return {
        select: async (t, where, o) => {
          o = o || {};
          let q = eq(c.from(t).select(o.columns || '*'), where);
          if (o.order) q = q.order(o.order, { ascending: !o.desc });
          if (o.limit) q = q.limit(o.limit);
          return check(await q);
        },
        insert: async (t, row) => check(await c.from(t).insert(row).select()),
        update: async (t, where, values) => check(await eq(c.from(t).update(values), where).select()),
        delete: async (t, where) => check(await eq(c.from(t).delete(), where).select()),
        rpc: async (fn, args) => check(await c.rpc(fn, args || {})),
        signUp: async (email, pw) => user(check(await c.auth.signUp({ email, password: pw })).user),
        signIn: async (email, pw) => user(check(await c.auth.signInWithPassword({ email, password: pw })).user),
        signOut: async () => { await c.auth.signOut(); return null; },
        user: async () => user((await c.auth.getUser()).data.user),
        upload: async (bucket, p, file) => {
          const b = c.storage.from(bucket);
          const body = typeof file === 'string' && typeof document !== 'undefined' ? await (await fetch(file)).blob() : file;
          check(await b.upload(p, body, { upsert: true }));
          return b.getPublicUrl(p).data.publicUrl;
        },
        listen: (t, fn) => {
          c.channel('world-' + t + '-' + Date.now())
            .on('postgres_changes', { event: '*', schema: 'public', table: t }, (p) => {
              const r = fn({ type: String(p.eventType).toLowerCase(), new: p.new, old: p.old });
              if (W.uiRefresh) W.uiRefresh();
              return r;
            })
            .subscribe();
          return null;
        },
      };
    },
  };
}

// use game: เกม 2D บน canvas (ขนาดตรรกะ w×h ย่อขยายให้พอดีจอ)
function makeGame(W) {
  const hasDoc = typeof document !== 'undefined';
  const KEY = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', ' ': 'space', Enter: 'enter', Escape: 'escape' };
  const keys = new Set();
  const touch = { x: 0, y: 0, down: false };
  const imgs = {};
  let cv = null, ctx = null, update = null, running = false, t = 0, W0 = 360, H0 = 640;
  const g = {
    get width() { return W0; },
    get height() { return H0; },
    start: (w, h, fn) => {
      if (!hasDoc) throw new Error('this is a game — build it:  node world.js web file.w --serve  (or flutter)');
      W0 = w || 360; H0 = h || 640; update = fn; running = true;
      document.body.style.cssText = 'margin:0;background:#000;overflow:hidden;touch-action:none';
      cv = document.createElement('canvas');
      cv.width = W0; cv.height = H0;
      cv.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);image-rendering:pixelated';
      const fit = () => { const s = Math.min(innerWidth / W0, innerHeight / H0); cv.style.width = W0 * s + 'px'; cv.style.height = H0 * s + 'px'; };
      fit(); addEventListener('resize', fit);
      document.body.appendChild(cv);
      ctx = cv.getContext('2d');
      addEventListener('keydown', (e) => { keys.add(KEY[e.key] || e.key.toLowerCase()); if (KEY[e.key]) e.preventDefault(); });
      addEventListener('keyup', (e) => keys.delete(KEY[e.key] || e.key.toLowerCase()));
      const pt = (e, d) => { const r = cv.getBoundingClientRect(); touch.x = ((e.clientX - r.left) / r.width) * W0; touch.y = ((e.clientY - r.top) / r.height) * H0; touch.down = d; };
      cv.addEventListener('pointerdown', (e) => pt(e, true));
      addEventListener('pointermove', (e) => pt(e, touch.down));
      addEventListener('pointerup', (e) => pt(e, false));
      let last = 0;
      const frame = (ms) => {
        const dt = last ? Math.min(0.1, (ms - last) / 1000) : 1 / 60;
        last = ms;
        if (running) {
          t += dt;
          try { const r = update(dt); if (r && r.then) r.then(undefined, W.fatal); }
          catch (e) { running = false; W.fatal(e); }
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      return null;
    },
    stop: () => { running = false; return null; },
    clear: (c) => { ctx.fillStyle = c || '#000'; ctx.fillRect(0, 0, W0, H0); return null; },
    rect: (x, y, w, h, c) => { ctx.fillStyle = c || '#fff'; ctx.fillRect(x, y, w, h); return null; },
    circle: (x, y, r, c) => { ctx.fillStyle = c || '#fff'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); return null; },
    line: (x1, y1, x2, y2, c, w) => { ctx.strokeStyle = c || '#fff'; ctx.lineWidth = w || 2; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); return null; },
    text: (s, x, y, size, c) => { ctx.fillStyle = c || '#fff'; ctx.font = (size || 20) + 'px system-ui, sans-serif'; ctx.textBaseline = 'top'; ctx.fillText(W.show(s), x, y); return null; },
    image: (src, x, y, w, h) => {
      let im = imgs[src];
      if (!im) { im = imgs[src] = new Image(); im.src = src; }
      if (im.complete && im.naturalWidth) ctx.drawImage(im, x, y, w || 32, h || 32);
      return null;
    },
    key: (k) => keys.has(String(k).toLowerCase()),
    touch: () => ({ x: touch.x, y: touch.y, down: touch.down }),
    time: () => t,
    random: () => Math.random(),
  };
  return g;
}

// use game3d: เกม/ฉาก 3D บนเว็บด้วย three.js
//   await game3d.init()   let b = game3d.box(1, 1, 1, "orange")   game3d.start(dt => { b.ry = b.ry + dt })
function makeGame3D(W) {
  let THREE = null, scene = null, camera = null, renderer = null;
  const keys = new Set();
  const KEY = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', ' ': 'space' };
  const wrap = (mesh) => ({
    get x() { return mesh.position.x; }, set x(v) { mesh.position.x = v; },
    get y() { return mesh.position.y; }, set y(v) { mesh.position.y = v; },
    get z() { return mesh.position.z; }, set z(v) { mesh.position.z = v; },
    get rx() { return mesh.rotation.x; }, set rx(v) { mesh.rotation.x = v; },
    get ry() { return mesh.rotation.y; }, set ry(v) { mesh.rotation.y = v; },
    get rz() { return mesh.rotation.z; }, set rz(v) { mesh.rotation.z = v; },
    get scale() { return mesh.scale.x; }, set scale(v) { mesh.scale.set(v, v, v); },
    color: (c) => { mesh.material.color.set(c); return null; },
    remove: () => { scene.remove(mesh); return null; },
    $mesh: mesh,
  });
  const add = (geo, color) => {
    if (!THREE) throw new Error('call  await game3d.init()  first');
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: color || '#ffffff' }));
    scene.add(m);
    return wrap(m);
  };
  return {
    init: async () => {
      if (typeof document === 'undefined') throw new Error('game3d works on the web:  node world.js web file.w --serve');
      THREE = await import('https://cdn.jsdelivr.net/npm/three@0.160.0/+esm');
      scene = new THREE.Scene();
      scene.background = new THREE.Color('#101018');
      camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 1000);
      camera.position.set(0, 3, 8);
      camera.lookAt(0, 0, 0);
      renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(innerWidth, innerHeight);
      renderer.setPixelRatio(devicePixelRatio);
      document.body.style.margin = '0';
      document.body.appendChild(renderer.domElement);
      scene.add(new THREE.AmbientLight('#ffffff', 0.5));
      const sun = new THREE.DirectionalLight('#ffffff', 1.2);
      sun.position.set(5, 10, 7);
      scene.add(sun);
      addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
      addEventListener('keydown', (e) => keys.add(KEY[e.key] || e.key.toLowerCase()));
      addEventListener('keyup', (e) => keys.delete(KEY[e.key] || e.key.toLowerCase()));
      return null;
    },
    box: (w, h, d, c) => add(new THREE.BoxGeometry(w || 1, h || 1, d || 1), c),
    sphere: (r, c) => add(new THREE.SphereGeometry(r || 0.5, 32, 16), c),
    plane: (w, h, c) => { const o = add(new THREE.PlaneGeometry(w || 10, h || 10), c); o.rx = -Math.PI / 2; return o; },
    camera: (x, y, z, lx, ly, lz) => { camera.position.set(x, y, z); camera.lookAt(lx || 0, ly || 0, lz || 0); return null; },
    background: (c) => { scene.background = new THREE.Color(c); return null; },
    key: (k) => keys.has(String(k).toLowerCase()),
    start: (fn) => {
      let last = 0;
      const frame = (ms) => {
        const dt = last ? Math.min(0.1, (ms - last) / 1000) : 1 / 60;
        last = ms;
        try { fn(dt); } catch (e) { W.fatal(e); return; }
        renderer.render(scene, camera);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      return null;
    },
  };
}

module.exports = { makeDevice, makeSupabase, makeGame, makeGame3D };
