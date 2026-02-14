import './style.css';

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

// ---------------------------
// Data + API
// ---------------------------

const apiBase = `${location.protocol}//${location.host}`;
const apiBaseEl = document.getElementById('apiBase');
const connStateEl = document.getElementById('connState');
const deviceListEl = document.getElementById('deviceList');

apiBaseEl.textContent = apiBase;

/** @type {{type:string,id:number,name:string,room:string,status:boolean}[]} */
let devices = [];

function keyOf(d) {
  return `${d.type}:${d.id}`;
}

function setConn(text, ok) {
  connStateEl.textContent = text;
  connStateEl.style.opacity = ok ? '1' : '0.7';
}

async function getDevices() {
  const res = await fetch('/api/devices');
  if (!res.ok) throw new Error(`GET /api/devices failed: ${res.status}`);
  const json = await res.json();
  return json.devices;
}

async function setDeviceStatus(type, id, desiredStatus) {
  const url = `/${encodeURIComponent(type)}/${encodeURIComponent(id)}?status=${desiredStatus}`;
  const res = await fetch(url);
  const json = await res.json().catch(() => null);

  if (!res.ok) {
    const msg = json?.error || `Request failed (${res.status})`;
    throw new Error(msg);
  }

  return json.device;
}

function upsertDevice(updated) {
  const k = keyOf(updated);
  const idx = devices.findIndex((d) => keyOf(d) === k);
  if (idx >= 0) devices[idx] = updated;
  else devices.push(updated);

  // Stable order (same as server)
  devices.sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id);
}

// ---------------------------
// UI list
// ---------------------------

function renderList() {
  deviceListEl.innerHTML = '';

  for (const d of devices) {
    const card = document.createElement('div');
    card.className = 'deviceCard';

    const title = document.createElement('div');
    title.className = 'deviceCard__title';

    const name = document.createElement('div');
    name.className = 'deviceName';
    name.textContent = d.name;

    const badge = document.createElement('div');
    badge.className = `badge ${d.status ? 'badge--on' : 'badge--off'}`;
    badge.textContent = d.status ? 'ON' : 'OFF';

    title.appendChild(name);
    title.appendChild(badge);

    const meta = document.createElement('div');
    meta.className = 'deviceMeta';
    meta.innerHTML = `
      <div><span class="label">Type</span><div class="mono">${d.type}/${d.id}</div></div>
      <div><span class="label">Room</span><div class="mono">${d.room}</div></div>
    `;

    const actions = document.createElement('div');
    actions.className = 'actions';

    const btnOn = document.createElement('button');
    btnOn.className = 'primary';
    btnOn.textContent = 'Turn ON';
    btnOn.disabled = d.status;
    btnOn.addEventListener('click', async () => {
      await safeToggle(d.type, d.id, true);
    });

    const btnOff = document.createElement('button');
    btnOff.className = 'danger';
    btnOff.textContent = 'Turn OFF';
    btnOff.disabled = !d.status;
    btnOff.addEventListener('click', async () => {
      await safeToggle(d.type, d.id, false);
    });

    actions.appendChild(btnOn);
    actions.appendChild(btnOff);

    card.appendChild(title);
    card.appendChild(meta);
    card.appendChild(actions);

    deviceListEl.appendChild(card);
  }
}

async function safeToggle(type, id, desired) {
  try {
    const updated = await setDeviceStatus(type, id, desired);
    upsertDevice(updated);
    renderList();
    sync3DFromDevices();
  } catch (e) {
    // eslint-disable-next-line no-alert
    alert(`Failed to update ${type}/${id}: ${e.message}`);
  }
}

// ---------------------------
// SSE sync (so UI updates when you toggle via Bruno/curl)
// ---------------------------

function connectSSE() {
  const ev = new EventSource('/events');

  setConn('Connecting…', false);

  ev.onopen = () => {
    setConn('Connected (SSE)', true);
  };

  ev.onerror = () => {
    setConn('Disconnected (retrying…) ', false);
  };

  ev.onmessage = (msg) => {
    try {
      const payload = JSON.parse(msg.data);
      if (Array.isArray(payload.devices)) {
        devices = payload.devices;
        renderList();
        sync3DFromDevices();
      }
    } catch {
      // ignore parse errors
    }
  };

  return ev;
}

// ---------------------------
// 3D Prototype Home (Three.js)
// ---------------------------

const canvas = document.getElementById('homeCanvas');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0f1115);

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
camera.position.set(7, 7, 10);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 1, 0);

const ambient = new THREE.AmbientLight(0xffffff, 0.55);
scene.add(ambient);

const dir = new THREE.DirectionalLight(0xffffff, 0.8);
dir.position.set(5, 10, 6);
scene.add(dir);

// Floor
const floorGeo = new THREE.PlaneGeometry(18, 12);
const floorMat = new THREE.MeshStandardMaterial({ color: 0x1a1f2a, roughness: 0.95, metalness: 0 });
const floor = new THREE.Mesh(floorGeo, floorMat);
floor.rotation.x = -Math.PI / 2;
floor.position.y = 0;
scene.add(floor);

// Walls (simple outline)
const wallMat = new THREE.MeshStandardMaterial({ color: 0x222a38, roughness: 0.9, metalness: 0 });
function makeWall(w, h, d, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
  mesh.position.set(x, y, z);
  scene.add(mesh);
}
// perimeter
makeWall(18, 3, 0.2, 0, 1.5, -6);
makeWall(18, 3, 0.2, 0, 1.5, 6);
makeWall(0.2, 3, 12, -9, 1.5, 0);
makeWall(0.2, 3, 12, 9, 1.5, 0);

// simple room divider
makeWall(0.2, 3, 12, 0, 1.5, 0);
makeWall(18, 3, 0.2, 0, 1.5, 0);

// Room anchors
const roomAnchors = {
  'Living Room': new THREE.Vector3(-4.2, 0, -2.8),
  Bedroom: new THREE.Vector3(4.2, 0, -2.8),
  Kitchen: new THREE.Vector3(-4.2, 0, 2.8),
  Study: new THREE.Vector3(4.2, 0, 2.8)
};

// Clickable device meshes
/** @type {Map<string, {root:THREE.Object3D, light?:THREE.Light, material?:THREE.MeshStandardMaterial}>} */
const deviceNodes = new Map();
const clickableMeshes = [];

function makeLabelSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'white';
  ctx.font = '24px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 10, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;

  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
  sprite.scale.set(2.2, 0.55, 1);
  return sprite;
}

function createDeviceNode(device, indexInRoom) {
  const group = new THREE.Group();
  const k = keyOf(device);

  const anchor = roomAnchors[device.room] || new THREE.Vector3(0, 0, 0);
  const spread = 1.4;

  // A simple per-room layout: stack items along x/z so they don't overlap too much
  const localX = ((indexInRoom % 2) - 0.5) * spread;
  const localZ = (Math.floor(indexInRoom / 2) - 0.5) * spread;

  // Default sizes / heights per type
  let y = 0.7;
  let geom;
  let light;

  const mat = new THREE.MeshStandardMaterial({
    color: 0x8c98b5,
    roughness: 0.6,
    metalness: 0.05,
    emissive: 0x000000,
    emissiveIntensity: 0.0
  });

  const t = device.type.toLowerCase();
  if (t === 'bulb') {
    y = 2.4;
    geom = new THREE.SphereGeometry(0.18, 24, 24);
    light = new THREE.PointLight(0xfff2c9, 0, 4);
    light.position.set(0, 0, 0);
  } else if (t === 'fan') {
    y = 2.2;
    // hub
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.18, 20), mat);
    hub.rotation.x = Math.PI / 2;
    group.add(hub);
    // blades
    const bladeMat = mat.clone();
    bladeMat.color.setHex(0x6e7b9a);
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.04, 0.12), bladeMat);
      blade.rotation.y = (i * Math.PI) / 2;
      group.add(blade);
    }
    // clickable proxy (invisible)
    const proxy = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 12), new THREE.MeshBasicMaterial({ visible: false }));
    proxy.userData.deviceKey = k;
    proxy.userData.deviceType = device.type;
    proxy.userData.deviceId = device.id;
    group.add(proxy);
    clickableMeshes.push(proxy);

    const label = makeLabelSprite(device.type);
    label.position.set(0, 0.55, 0);
    group.add(label);

    group.position.copy(anchor).add(new THREE.Vector3(localX, y, localZ));
    return { root: group, material: mat };
  } else if (t === 'computer') {
    y = 0.9;
    geom = new THREE.BoxGeometry(0.7, 0.45, 0.25);
  } else if (t === 'tv') {
    y = 1.1;
    geom = new THREE.BoxGeometry(0.9, 0.55, 0.08);
  } else if (t === 'ac') {
    y = 2.0;
    geom = new THREE.BoxGeometry(0.8, 0.25, 0.3);
  } else if (t === 'fridge') {
    y = 1.0;
    geom = new THREE.BoxGeometry(0.6, 1.4, 0.6);
  } else {
    y = 0.8;
    geom = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  }

  const mesh = new THREE.Mesh(geom, mat);
  mesh.userData.deviceKey = k;
  mesh.userData.deviceType = device.type;
  mesh.userData.deviceId = device.id;

  group.add(mesh);
  clickableMeshes.push(mesh);

  if (light) group.add(light);

  const label = makeLabelSprite(`${device.type}/${device.id}`);
  label.position.set(0, 0.75, 0);
  group.add(label);

  group.position.copy(anchor).add(new THREE.Vector3(localX, y, localZ));

  return { root: group, light, material: mat };
}

function build3DFromDevices() {
  // Remove existing device nodes
  for (const node of deviceNodes.values()) scene.remove(node.root);
  deviceNodes.clear();
  clickableMeshes.length = 0;

  // Group by room so layout is deterministic per room
  const byRoom = new Map();
  for (const d of devices) {
    const arr = byRoom.get(d.room) || [];
    arr.push(d);
    byRoom.set(d.room, arr);
  }

  for (const [room, arr] of byRoom.entries()) {
    arr.sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id);
    arr.forEach((d, idx) => {
      const node = createDeviceNode(d, idx);
      deviceNodes.set(keyOf(d), node);
      scene.add(node.root);
    });
  }

  sync3DFromDevices();
}

function sync3DFromDevices() {
  for (const d of devices) {
    const node = deviceNodes.get(keyOf(d));
    if (!node) continue;

    if (node.material) {
      // On = green-ish glow, Off = red-ish glow
      node.material.emissive.setHex(d.status ? 0x1db954 : 0x9b1c1c);
      node.material.emissiveIntensity = d.status ? 0.55 : 0.25;
    }

    if (node.light) {
      node.light.intensity = d.status ? 1.2 : 0;
    }
  }
}

// Click to toggle in 3D
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function onPointerDown(ev) {
  const rect = renderer.domElement.getBoundingClientRect();
  const x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  const y = -(((ev.clientY - rect.top) / rect.height) * 2 - 1);
  pointer.set(x, y);

  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(clickableMeshes, true);
  if (!hits.length) return;

  const obj = hits[0].object;
  const type = obj.userData.deviceType;
  const id = obj.userData.deviceId;

  const current = devices.find((d) => d.type === type && d.id === id);
  if (!current) return;

  safeToggle(type, id, !current.status);
}

renderer.domElement.addEventListener('pointerdown', onPointerDown);

function resize() {
  const { clientWidth: w, clientHeight: h } = renderer.domElement;
  if (w === 0 || h === 0) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function animate() {
  resize();
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

// ---------------------------
// Boot
// ---------------------------

(async function boot() {
  try {
    devices = await getDevices();
    renderList();
    build3DFromDevices();
  } catch (e) {
    setConn(`Failed initial load: ${e.message}`, false);
  }

  // SSE keeps everything synced (especially if you hit the API from Bruno/curl)
  connectSSE();

  animate();
})();
