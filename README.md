# Home IoT Prototype (Vite + Node/Express + Three.js)

A rapid prototyping web app that shows a list of home devices (bulbs, fans, computers, etc.) and lets you turn each ON/OFF either:

- from the UI (buttons + 3D click), **or**
- from an external API call (Bruno / curl), e.g. `GET /bulb/1?status=false`

Both stay **synchronized** using **SSE (Server‑Sent Events)**.

## 1) Run

```bash
npm install
npm run dev
```

Open:

- UI: `http://localhost:4040`

## 2) API

### List all devices

```bash
curl http://localhost:4040/api/devices
```

### Set a device state (your requested format)

```bash
curl "http://localhost:4040/bulb/1?status=false"
curl "http://localhost:4040/fan/2?status=true"
```

- `status` supports: `true/false`, `1/0`, `on/off`, `yes/no`
- If you omit `status`, it toggles:

```bash
curl "http://localhost:4040/bulb/1"
```

### Same endpoint, under /api

```bash
curl "http://localhost:4040/api/device/bulb/1?status=false"
```

### Sync stream (SSE)

```bash
curl http://localhost:4040/events
```

## 3) Notes

- Device state is stored **in memory** (prototype). Restarting the server resets states.
- The 3D house is a lightweight mock using basic shapes; clicking a device toggles it.

