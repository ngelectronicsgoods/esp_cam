const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

let camSocket = null;
const viewers = new Set();

wss.on('connection', (ws, req) => {
  const url = req.url || '/';

  if (url.startsWith('/cam')) {
    console.log('[CAM] ESP32-CAM Connected');
    if (camSocket && camSocket.readyState === WebSocket.OPEN) {
      camSocket.terminate();
    }
    camSocket = ws;

    ws.on('message', (data, isBinary) => {
      // ESP32 -> Viewers (Video/Mic Binary & Heartbeat Text)
      viewers.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(data, { binary: isBinary });
        }
      });
    });

    ws.on('close', () => {
      console.log('[CAM] ESP32-CAM Disconnected');
      if (camSocket === ws) camSocket = null;
    });

    ws.on('error', (err) => console.error('[CAM Error]', err.message));
  } else {
    console.log('[VIEW] Viewer Connected');
    viewers.add(ws);

    ws.on('message', (data, isBinary) => {
      // Viewer -> ESP32 (Talk/MP3 Binary & BEEP/SET Text)
      if (camSocket && camSocket.readyState === WebSocket.OPEN) {
        camSocket.send(data, { binary: isBinary });
      }
    });

    ws.on('close', () => {
      console.log('[VIEW] Viewer Disconnected');
      viewers.delete(ws);
    });

    ws.on('error', (err) => console.error('[VIEW Error]', err.message));
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`ESP32-CAM Relay Server running on port ${PORT}`);
});
