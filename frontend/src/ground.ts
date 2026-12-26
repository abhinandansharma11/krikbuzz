import * as T from "three";
export function mount(el: HTMLElement) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true }),
    scene = new T.Scene(),
    camera = new T.PerspectiveCamera(36, 1, 0.1, 100);
  renderer.setPixelRatio(Math.min(1.5, devicePixelRatio));
  el.append(renderer.domElement);
  scene.add(new T.HemisphereLight(0xffffff, 0x6a8599, 2));
  let light = new T.DirectionalLight(0xffffff, 2);
  light.position.set(4, 8, 4);
  scene.add(light);
  function mesh(
    g: T.BufferGeometry,
    c: number,
    x: number,
    y: number,
    z: number,
  ) {
    let m = new T.Mesh(
      g,
      new T.MeshStandardMaterial({ color: c, side: T.DoubleSide }),
    );
    m.position.set(x, y, z);
    scene.add(m);
    return m;
  }
  // Bake seating, floodlights and turf into small local textures once.
  const tau = Math.PI * 2;
  let seed = 417;
  function rnd() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  function paint(
    w: number,
    h: number,
    fn: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  ) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    fn(c.getContext("2d")!, w, h);
    const map = new T.CanvasTexture(c);
    map.colorSpace = T.SRGBColorSpace;
    return map;
  }
  function surface(g: T.BufferGeometry, map: T.Texture, y: number) {
    const o = new T.Mesh(
      g,
      new T.MeshBasicMaterial({ map, side: T.DoubleSide }),
    );
    o.position.y = y;
    scene.add(o);
    return o;
  }
  const turf = paint(1024, 1024, (c, w, h) => {
    for (let i = 0; i < 20; i++) {
      c.fillStyle = i % 2 ? "#388948" : "#419850";
      c.fillRect(i * 52, 0, 52, h);
    }
    for (let i = 0; i < 95000; i++) {
      c.fillStyle = rnd() > 0.5 ? "#183d231c" : "#d9ec821c";
      c.fillRect(rnd() * w, rnd() * h, 1, 3);
    }
    let shade = c.createRadialGradient(512, 512, 40, 512, 512, 512);
    shade.addColorStop(0, "#ecff982a");
    shade.addColorStop(0.74, "#04281e06");
    shade.addColorStop(1, "#0227189a");
    c.fillStyle = shade;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#fffadb";
    c.lineWidth = 3;
    c.beginPath();
    c.arc(512, 512, 484, 0, tau);
    c.stroke();
    c.setLineDash([6, 8]);
    c.lineWidth = 2;
    c.beginPath();
    c.ellipse(512, 512, 198, 270, 0, 0, tau);
    c.stroke();
    c.setLineDash([]);
    c.fillStyle = "#9ca455";
    c.fillRect(438, 373, 148, 278);
    c.fillStyle = "#d8b97c";
    c.fillRect(481, 377, 62, 270);
    for (let y of [400, 624]) {
      c.fillStyle = "white";
      c.fillRect(470, y, 84, 3);
      c.strokeRect(486, y - 20, 52, 40);
    }
  });
  surface(new T.CircleGeometry(5, 128), turf, 0.05).rotation.x = -Math.PI / 2;
  const fans = paint(2048, 128, (c, w, h) => {
    c.fillStyle = "#13223c";
    c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 6)
      for (let x = 0; x < w; x += 4) {
        c.fillStyle =
          x % 128 < 8
            ? "#85909d"
            : [
                "#3687e1",
                "#e5be67",
                "#d9edff",
                "#527da6",
                "#11203a",
                "#22519f",
                "#172740",
                "#c23d49",
              ][Math.floor(rnd() * 8)];
        c.fillRect(x, y, 3, 4);
      }
    for (let i = 0; i < 16; i++) {
      c.fillStyle = "#080f1e";
      c.fillRect(i * 128 + 55, 93, 16, 35);
    }
  });
  fans.wrapS = T.RepeatWrapping;
  fans.repeat.x = 2;
  const leds = paint(1024, 32, (c, w, h) => {
    c.font = "bold italic 20px sans-serif";
    for (let i = 0; i < 8; i++) {
      c.fillStyle = i % 2 ? "#305de4" : "#baff48";
      c.fillRect(i * 128, 0, 128, h);
      c.fillStyle = i % 2 ? "white" : "#0b1e37";
      c.fillText("KRIKBUZZ", i * 128 + 12, 24);
    }
  });
  leds.wrapS = T.RepeatWrapping;
  leds.repeat.x = 4;
  function wall(a: number, b: number, y: number, h: number, map: T.Texture) {
    return surface(
      new T.CylinderGeometry(b, a, h, 128, 1, true),
      map,
      y + h / 2,
    );
  }
  wall(5, 5, 0, 0.16, leds);
  for (let j = 0; j < 2; j++) {
    let r = 5 + j * 0.85,
      y = 0.16 + j * 0.78;
    wall(r, r + 0.85, y, 0.6, fans);
    wall(r + 0.85, r + 0.85, y + 0.6, 0.18, leds);
  }
  let roof = mesh(new T.RingGeometry(6.2, 7, 128), 0x526883, 0, 1.76, 0);
  roof.rotation.x = -Math.PI / 2;
  const lamp = paint(256, 96, (c, w, h) => {
    c.fillStyle = "#6e9fd0";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#fff";
    for (let x = 0; x < 256; x += 16)
      for (let y = 0; y < 96; y += 16) c.fillRect(x + 1, y + 1, 14, 14);
  });
  const halo = paint(128, 128, (c) => {
    let g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "#fbffff");
    g.addColorStop(0.25, "#9bdcff88");
    g.addColorStop(1, "#478cff00");
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  let glow = new T.SpriteMaterial({
    map: halo,
    blending: T.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  for (let i = 0; i < 8; i++) {
    let a = (i * tau) / 8,
      x = Math.sin(a) * 6.42,
      z = Math.cos(a) * 6.42;
    let mast = mesh(new T.BoxGeometry(0.08, 1.45, 0.08), 0x95afc5, x, 2.42, z);
    let panel = surface(new T.BoxGeometry(1.46, 0.52, 0.084), lamp, 3.15);
    panel.position.set(x, 3.15, z);
    panel.rotation.y = a;
    let flare = new T.Sprite(glow);
    flare.position.set(x, 3.2, z);
    flare.scale.set(4.2, 2.8, 1);
    scene.add(flare);
  }
  for (let i = 0; i < 13; i++) {
    let a = i * 2.4,
      r = i < 2 ? 1.62 : i % 2 ? 3 : 4.29,
      x = i >= 11 ? 0.14 : Math.cos(a) * r,
      z = i >= 11 ? (i === 11 ? 1 : -1) : Math.sin(a) * r;
    mesh(
      new T.CapsuleGeometry(0.065, 0.13, 3, 6),
      i >= 11 ? 0x3296ff : 0xffc52f,
      x,
      0.18,
      z,
    );
    mesh(new T.SphereGeometry(0.062, 8, 6), 0x1b2c48, x, 0.34, z);
    const shadow = mesh(
      new T.CircleGeometry(0.1, 10),
      0x163828,
      x,
      0.063,
      z + 0.09,
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.y = 1.7;
  }
  for (let z of [-1.18, 1.18])
    for (let x of [-0.07, 0, 0.07])
      mesh(new T.BoxGeometry(0.026, 0.22, 0.026), 0xffffff, x, 0.16, z);
  let ball = mesh(new T.SphereGeometry(0.112), 0xffffcc, 0, 0.25, 0),
    trail: T.Line<T.BufferGeometry, T.LineBasicMaterial> | undefined,
    angle = 0.4,
    top = false,
    start = 0,
    visible = false;
  let frame = 0;
  function draw() {
    cancelAnimationFrame(frame);
    let t = start === 0 ? 1 : Math.min(1, (performance.now() - start) / 1100);
    camera.position.set(
      Math.sin(angle) * (top ? 0.01 : 14),
      top ? 20 : 12,
      Math.cos(angle) * (top ? 0.01 : 14),
    );
    camera.lookAt(0, 0.4, 0);
    if (trail) {
      let k = Math.floor(60 * t);
      ball.position.fromBufferAttribute(trail.geometry.attributes.position, k);
      trail.geometry.setDrawRange(0, k + 1);
    }
    renderer.render(scene, camera);
    if (visible && t < 1)
      frame = requestAnimationFrame(draw);
  }
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible) draw();
  }).observe(el);
  let width = 0, height = 0;
  new ResizeObserver(() => {
    let w = el.clientWidth,
      h = el.clientHeight;
    if (!h || !w || (w === width && h === height)) return;
    width = w;
    height = h;
    camera.aspect = w / h;
    camera.fov = Math.max(39, 54 / camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    draw();
  }).observe(el);
  el.onpointerdown = (e) => {
    let x = e.clientX;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (e) => {
      angle -= (e.clientX - x) * 0.012;
      x = e.clientX;
      draw();
    };
  };
  el.onlostpointercapture = () => (el.onpointermove = null);
  return {
    draw,
    toggle() {
      top = !top;
      draw();
      return top;
    },
    play(b?: { seq: number; runs: number }) {
      if (!b) return;
      if (trail) {
        scene.remove(trail);
        trail.geometry.dispose();
        trail.material.dispose();
      }
      let a = b.seq * 2.4,
        d = b.runs === 6 ? 5.8 : b.runs === 4 ? 4.9 : b.runs ? 2.7 : 0.45;
      let points = Array.from({ length: 61 }, (_, i) => {
        let t = i / 60;
        return new T.Vector3(
          Math.sin(a) * d * t,
          0.18 + Math.sin(t * Math.PI) * (b.runs === 6 ? 3 : 0.5),
          Math.cos(a) * d * t,
        );
      });
      trail = new T.Line(
        new T.BufferGeometry().setFromPoints(points),
        new T.LineBasicMaterial({ color: 0xf4ff85 }),
      );
      scene.add(trail);
      start = matchMedia("(prefers-reduced-motion: reduce)").matches
        ? 0
        : performance.now();
      if (visible) draw();
    },
  };
}
