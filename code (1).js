let ws, lastUrl = null;
let isTalking = false, isListening = false;
let talkCtx, micStream, processor;
let playCtx = null, nextPlayTime = 0;
let frameCount = 0, byteCount = 0, txBytes = 0;
let lastDeviceSeen = 0;
let fileTimer = null;

setInterval(() => {
  document.getElementById('liveStats').textContent =
    'FPS: ' + frameCount + ' | ' + (byteCount / 1024).toFixed(1) + ' KB/s';
  frameCount = 0;
  byteCount = 0;

  const devEl = document.getElementById('devSt');
  if (Date.now() - lastDeviceSeen < 6000) {
    devEl.textContent = 'Device: ONLINE';
    devEl.className = 'badge ok';
  } else {
    devEl.textContent = 'Device: OFFLINE';
    devEl.className = 'badge';
  }
}, 1000);

function connectCloud() {
  if (ws) ws.close();
  const url = document.getElementById('wsUrl').value.trim();
  const st = document.getElementById('cloudSt');
  st.textContent = 'Cloud: Connecting...';
  st.className = 'badge warn';

  ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';

  ws.onopen = () => {
    st.textContent = 'Cloud: Connected';
    st.className = 'badge ok';
  };

  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      if (e.data.indexOf('ONLINE') !== -1) lastDeviceSeen = Date.now();
      return;
    }
    if (e.data instanceof ArrayBuffer && e.data.byteLength > 1) {
      lastDeviceSeen = Date.now();
      const view = new Uint8Array(e.data);
      const payload = e.data.slice(1);

      if (view[0] === 0x01) {
        frameCount++;
        byteCount += payload.byteLength;
        const blob = new Blob([payload], { type: 'image/jpeg' });
        const objUrl = URL.createObjectURL(blob);
        document.getElementById('stream').src = objUrl;
        if (lastUrl) URL.revokeObjectURL(lastUrl);
        lastUrl = objUrl;
      } else if (view[0] === 0x02 && isListening) {
        playIncomingPcm(payload);
      }
    }
  };

  ws.onclose = () => {
    st.textContent = 'Cloud: Disconnected';
    st.className = 'badge';
  };
}

function playIncomingPcm(buffer) {
  if (!playCtx) {
    playCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    nextPlayTime = playCtx.currentTime;
  }
  if (playCtx.state === 'suspended') playCtx.resume();

  const pcm16 = new Int16Array(buffer);
  const audioBuf = playCtx.createBuffer(1, pcm16.length, 16000);
  const ch = audioBuf.getChannelData(0);
  for (let i = 0; i < pcm16.length; i++) ch[i] = pcm16[i] / 32768.0;

  const src = playCtx.createBufferSource();
  src.buffer = audioBuf;
  src.connect(playCtx.destination);
  if (nextPlayTime < playCtx.currentTime) nextPlayTime = playCtx.currentTime + 0.04;
  src.start(nextPlayTime);
  nextPlayTime += audioBuf.duration;
}

function toggleListen() {
  isListening = !isListening;
  const b = document.getElementById('btnListen');
  b.classList.toggle('on', isListening);
  b.textContent = isListening ? '🔊 Listening' : '🔊 Listen';
  if (isListening && !playCtx) {
    playCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
  }
  sendSet('listen', isListening ? 1 : 0);
}

async function toggleTalk() {
  const btn = document.getElementById('btnTalk');
  if (!isTalking) {
    stopPhoneAudio();
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      talkCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
      const src = talkCtx.createMediaStreamSource(micStream);
      processor = talkCtx.createScriptProcessor(512, 1, 1);
      txBytes = 0;

      processor.onaudioprocess = (e) => {
        if (!isTalking || !ws || ws.readyState !== WebSocket.OPEN) return;
        const input = e.inputBuffer.getChannelData(0);
        const pcm16 = new Int16Array(input.length);
        for (let i = 0; i < input.length; i++) {
          let s = Math.max(-1, Math.min(1, input[i]));
          pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        ws.send(pcm16.buffer);
        txBytes += pcm16.byteLength;
        document.getElementById('txLog').textContent = '🎤 Mic TX: ' + (txBytes / 1024).toFixed(1) + ' KB sent';
      };

      src.connect(processor);
      processor.connect(talkCtx.destination);
      isTalking = true;
      btn.textContent = '🔴 Stop';
      btn.classList.add('on');
    } catch (err) {
      alert('மொபைல் மைக் அனுமதி இல்லை! HTTPS (Render URL) வழியாகத் திறக்கவும்.');
    }
  } else {
    isTalking = false;
    if (processor) processor.disconnect();
    if (talkCtx) talkCtx.close();
    if (micStream) micStream.getTracks().forEach(t => t.stop());
    btn.textContent = '🎤 Talk';
    btn.classList.remove('on');
    document.getElementById('txLog').textContent = 'Audio TX: Idle';
  }
}

async function playPhoneAudio() {
  const file = document.getElementById('audioFile').files[0];
  if (!file) { alert('முதலில் ஒரு MP3 அல்லது WAV ஃபைலைத் தேர்ந்தெடுக்கவும்.'); return; }
  if (!ws || ws.readyState !== WebSocket.OPEN) { alert('Cloud கனெக்ட் ஆகவில்லை!'); return; }
  stopPhoneAudio();

  document.getElementById('txLog').textContent = '⏳ Converting audio to 16kHz PCM...';
  const arrayBuf = await file.arrayBuffer();
  const tmpCtx = new (window.AudioContext || window.webkitAudioContext)();
  const decoded = await tmpCtx.decodeAudioData(arrayBuf);
  tmpCtx.close();

  const offCtx = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
  const src = offCtx.createBufferSource();
  src.buffer = decoded;
  src.connect(offCtx.destination);
  src.start(0);
  const rendered = await offCtx.startRendering();
  const floatData = rendered.getChannelData(0);

  const pcm16 = new Int16Array(floatData.length);
  for (let i = 0; i < floatData.length; i++) {
    let s = Math.max(-1, Math.min(1, floatData[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }

  let offset = 0;
  const chunkSamples = 512;
  fileTimer = setInterval(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN || offset >= pcm16.length) {
      stopPhoneAudio();
      return;
    }
    const slice = pcm16.slice(offset, offset + chunkSamples);
    ws.send(slice.buffer);
    offset += chunkSamples;
    const pct = Math.min(100, Math.round((offset / pcm16.length) * 100));
    document.getElementById('txLog').textContent = '🎵 Playing on ESP32: ' + pct + '%';
  }, 32);
}

function stopPhoneAudio() {
  if (fileTimer) { clearInterval(fileTimer); fileTimer = null; }
  document.getElementById('txLog').textContent = 'Audio TX: Stopped';
}

function sendCmd(c) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(c); }
function sendSet(k, v) { sendCmd('SET:' + k + ':' + v); }
function upd(k, v, suf = '') { document.getElementById('v_' + k).textContent = v + suf; sendSet(k, v); }

window.onload = () => {
  if (location.protocol === 'https:') {
    document.getElementById('wsUrl').value = 'wss://' + location.host + '/view';
  }
  connectCloud();
};
