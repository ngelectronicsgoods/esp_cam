const express = require('express');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

// Serve index.html directly when opening the Render URL
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

let camSocket = null;
const viewers = new Set();

function broadcastStatus() {
  const statusMsg = JSON.stringify({
    type: 'status',
    cameraOnline: camSocket !== null && camSocket.readyState === WebSocket.OPEN,
    viewersCount: viewers.size
  });
  for (const client of viewers) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(statusMsg);
    }
  }
}

wss.on('connection', (ws, req) => {
  const urlPath = req.url || '/';
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  if (urlPath.startsWith('/cam')) {
    console.log('ESP32-CAM connected');
    if (camSocket && camSocket !== ws) {
      try { camSocket.terminate(); } catch (e) {}
    }
    camSocket = ws;
    broadcastStatus();

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        for (const client of viewers) {
          // Drop frame for slow clients to avoid buffering lag
          if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 120000) {
            client.send(data, { binary: true });
          }
        }
      }
    });

    ws.on('close', () => {
      console.log('ESP32-CAM disconnected');
      if (camSocket === ws) {
        camSocket = null;
        broadcastStatus();
      }
    });

    ws.on('error', (err) => {
      console.error('Camera socket error:', err.message);
    });
  } else {
    // Browser viewer connected (/view or /)
    console.log('Viewer connected');
    viewers.add(ws);
    broadcastStatus();

    ws.on('message', (message) => {
      // Forward text commands (e.g., FLASH_ON, FLASH_OFF) to ESP32-CAM
      if (camSocket && camSocket.readyState === WebSocket.OPEN) {
        camSocket.send(message.toString());
      }
    });

    ws.on('close', () => {
      console.log('Viewer disconnected');
      viewers.delete(ws);
      broadcastStatus();
    });

    ws.on('error', (err) => {
      console.error('Viewer socket error:', err.message);
    });
  }
});

// Keep-alive ping every 25 seconds
const interval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);

wss.on('close', () => {
  clearInterval(interval);
});

server.listen(PORT, () => {
  console.log(`ESP32-CAM Relay Server running on port ${PORT}`);
});
