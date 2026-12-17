const dgram = require('dgram');
const http = require('http');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const DISCOVERY_PORT = 41234;
const WS_PORT = 8765;
const MULTICAST_ADDR = '239.255.42.99';

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
};

function isVirtualInterfaceName(name) {
  return /^(utun|tun|tap|ppp|ipsec|gif|stf|awdl|llw|anpi|feth|vmenet|vmnet|vboxnet|bridge|tailscale|wg)/i.test(
    String(name || ''),
  );
}

function isPrivateLanIPv4(ip) {
  if (/^192\.168\./.test(ip)) return true;
  if (/^10\./.test(ip)) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const second = parseInt(m[1], 10);
    return second >= 16 && second <= 31;
  }
  return false;
}

function computeBroadcastAddress(address, netmask) {
  if (!address || !netmask) return null;
  const ipParts = address.split('.').map(Number);
  const maskParts = netmask.split('.').map(Number);
  if (ipParts.length !== 4 || maskParts.length !== 4) return null;
  if (ipParts.some((n) => Number.isNaN(n)) || maskParts.some((n) => Number.isNaN(n))) return null;
  return ipParts.map((ip, i) => (ip | (~maskParts[i] & 0xff)) >>> 0).join('.');
}

function listLanIPv4Interfaces() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (/^198\.1[89]\./.test(iface.address) || /^169\.254\./.test(iface.address)) continue;
      const virtual = isVirtualInterfaceName(name);
      const preferredPhysical = /^(en0|en1|eth0|wlan0|wi-fi|ethernet)/i.test(name);
      const priv = isPrivateLanIPv4(iface.address);
      const score = (virtual ? 0 : 100) + (preferredPhysical ? 40 : 0) + (priv ? 20 : 0);
      candidates.push({
        name,
        address: iface.address,
        netmask: iface.netmask,
        broadcast: computeBroadcastAddress(iface.address, iface.netmask),
        score,
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

function getLocalIPv4() {
  const list = listLanIPv4Interfaces();
  return list[0]?.address || '127.0.0.1';
}

function sanitizeFileName(name) {
  const raw = String(name || 'file').trim() || 'file';
  return raw.replace(/[\\/:\0]+/g, '_').replace(/\.\.+/g, '_');
}

function safeDecode(val, fallback) {
  if (!val) return fallback;
  try {
    return decodeURIComponent(String(val));
  } catch {
    return String(val);
  }
}

function mimeOf(fileName, fallback = 'application/octet-stream') {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  return MIME_BY_EXT[ext] || fallback;
}

function encodeWsTextFrame(text) {
  const buf = Buffer.from(text, 'utf8');
  const len = buf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, buf]);
}

function createNearbyBridge(getMainWindow) {
  let udpSocket = null;
  let httpServer = null;
  let announceTimer = null;
  let mpcProc = null;
  let boundPort = WS_PORT;
  const clients = new Set();
  const sharedFiles = new Map();
  const rxDir = path.join(os.tmpdir(), 'wyx-nearby');
  let localPeer = { peerId: '', name: 'Mac' };

  function emitToRenderer(channel, payload) {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }

  function setCors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-File-Name, X-Chat-Id, X-Sender-Id, X-Sender-Name, X-Kind, X-Mime-Type, Range',
    );
  }

  function localHttpUrl(transferId) {
    return `http://127.0.0.1:${boundPort}/nearby-file/${encodeURIComponent(transferId)}`;
  }

  function lanHttpUrl(transferId) {
    return `http://${getLocalIPv4()}:${boundPort}/nearby-file/${encodeURIComponent(transferId)}`;
  }

  function handleHttpRequest(req, res) {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${boundPort}`);
    if (!reqUrl.pathname.startsWith('/nearby-file/')) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('WYX Nearby Relay');
      return;
    }

    const transferId = safeDecode(reqUrl.pathname.slice('/nearby-file/'.length), '');
    if (!transferId || transferId.includes('/') || transferId.includes('..')) {
      res.writeHead(400);
      res.end('Bad transferId');
      return;
    }

    if (req.method === 'GET') {
      const entry = sharedFiles.get(transferId);
      if (!entry || !entry.filePath || !fs.existsSync(entry.filePath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const stat = fs.statSync(entry.filePath);
      const total = stat.size;
      const headers = {
        'Content-Type': entry.mimeType || mimeOf(entry.fileName),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=3600',
      };
      if (reqUrl.searchParams.get('download') === '1') {
        headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(entry.fileName || 'file')}`;
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
        if (m) {
          let start = m[1] ? parseInt(m[1], 10) : 0;
          let end = m[2] ? parseInt(m[2], 10) : total - 1;
          if (!m[1] && m[2]) {
            start = Math.max(0, total - parseInt(m[2], 10));
            end = total - 1;
          }
          if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
            res.writeHead(416, { 'Content-Range': `bytes */${total}` });
            res.end();
            return;
          }
          end = Math.min(end, total - 1);
          res.writeHead(206, {
            ...headers,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': end - start + 1,
          });
          fs.createReadStream(entry.filePath, { start, end }).pipe(res);
          return;
        }
      }

      res.writeHead(200, { ...headers, 'Content-Length': total });
      fs.createReadStream(entry.filePath).pipe(res);
      return;
    }

    if (req.method === 'PUT') {
      fs.mkdirSync(rxDir, { recursive: true });
      const fileName = sanitizeFileName(safeDecode(req.headers['x-file-name'], `file_${transferId}`));
      const chatId = safeDecode(req.headers['x-chat-id'], 'room');
      const senderId = safeDecode(req.headers['x-sender-id'], 'wifi-peer');
      const senderName = safeDecode(req.headers['x-sender-name'], 'Собеседник');
      const mimeType = safeDecode(req.headers['x-mime-type'], mimeOf(fileName));
      const kindHeader = safeDecode(req.headers['x-kind'], '');
      const kind =
        kindHeader === 'image' || kindHeader === 'video' || kindHeader === 'file'
          ? kindHeader
          : mimeType.startsWith('image/')
            ? 'image'
            : mimeType.startsWith('video/')
              ? 'video'
              : 'file';

      const destPath = path.join(rxDir, `${sanitizeFileName(transferId)}_${fileName}`);
      const ws = fs.createWriteStream(destPath);
      let written = 0;

      req.on('data', (chunk) => {
        written += chunk.length;
      });

      req.on('error', () => {
        ws.destroy();
        try {
          fs.rmSync(destPath, { force: true });
        } catch {}
        if (!res.headersSent) {
          res.writeHead(500);
          res.end('Stream error');
        }
      });

      ws.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(500);
          res.end('Write error');
        }
      });

      ws.on('finish', () => {
        sharedFiles.set(transferId, { filePath: destPath, fileName, mimeType, fileSize: written });
        const urlForLan = lanHttpUrl(transferId);
        const urlForLocal = localHttpUrl(transferId);
        if (senderId !== localPeer.peerId) {
          emitToRenderer('nearby-file-received', {
            transferId,
            chatId: chatId === 'room' ? 'room' : senderId,
            senderId,
            senderName,
            kind,
            fileName,
            mimeType,
            fileSize: written,
            localPath: destPath,
            httpUrl: urlForLocal,
            transport: 'wifi',
          });
          broadcastWs(
            JSON.stringify({
              type: 'file-offer',
              transferId,
              chatId,
              senderId,
              senderName,
              kind,
              fileName,
              mimeType,
              fileSize: written,
              httpUrl: urlForLan,
              timestamp: Date.now(),
            }),
            null,
          );
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            ok: true,
            transferId,
            httpUrl: urlForLan,
            localHttpUrl: urlForLocal,
            localPath: destPath,
            fileSize: written,
          }),
        );
      });

      req.pipe(ws);
      return;
    }

    res.writeHead(405);
    res.end('Method not allowed');
  }

  function broadcastWs(data, exceptSocket) {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);
    const frame = encodeWsTextFrame(payload);
    for (const sock of clients) {
      if (sock !== exceptSocket && !sock.destroyed) {
        sock.write(frame);
      }
    }
  }

  function startMpcHelper({ peerId, name }) {
    if (process.platform !== 'darwin') return;
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'bin', 'nearby-mpc') : null,
      path.join(__dirname, 'macos', 'nearby-mpc'),
    ].filter(Boolean);
    const binPath = candidates.find((p) => fs.existsSync(p));
    if (!binPath) return;

    try {
      mpcProc = spawn(binPath, [peerId || 'mac', name || 'Mac'], {
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      let lineBuf = '';
      mpcProc.stdout.on('data', (chunk) => {
        lineBuf += chunk.toString('utf8');
        let nl;
        while ((nl = lineBuf.indexOf('\n')) !== -1) {
          const line = lineBuf.slice(0, nl).trim();
          lineBuf = lineBuf.slice(nl + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.event === 'peerFound' && msg.peer) {
              emitToRenderer('nearby-peer', msg.peer);
            } else if (msg.event === 'packet' && msg.packet) {
              emitToRenderer('nearby-packet', {
                packet: msg.packet,
                transport: msg.transport || 'p2p',
              });
            } else if (msg.event === 'fileIncoming') {
              emitToRenderer('nearby-file-incoming', msg);
            } else if (msg.event === 'fileProgress') {
              emitToRenderer('nearby-file-progress', msg);
            } else if (msg.event === 'fileComplete') {
              emitToRenderer('nearby-file-complete', msg);
            } else if (msg.event === 'fileError') {
              emitToRenderer('nearby-file-error', msg);
            } else if (msg.event === 'fileReceived') {
              if (msg.transferId && msg.localPath) {
                sharedFiles.set(msg.transferId, {
                  filePath: msg.localPath,
                  fileName: msg.fileName || path.basename(msg.localPath),
                  mimeType: msg.mimeType || mimeOf(msg.fileName || msg.localPath),
                  fileSize: Number(msg.fileSize) || 0,
                });
                msg.httpUrl = localHttpUrl(msg.transferId);
              }
              emitToRenderer('nearby-file-received', msg);
            }
          } catch {}
        }
      });
      mpcProc.on('exit', () => {
        mpcProc = null;
      });
    } catch {
      mpcProc = null;
    }
  }

  function start({ peerId, name, mode = 'auto' }) {
    stop();
    localPeer = { peerId, name: name || 'Mac' };

    if (mode === 'auto' || mode === 'p2p') {
      startMpcHelper(localPeer);
    }

    if (mode === 'auto' || mode === 'wifi' || mode === 'p2p') {
      // HTTP + WebSocket server (serves /nearby-file/:id with Range + PUT streaming + WS packets)
      httpServer = http.createServer(handleHttpRequest);

      httpServer.on('upgrade', (req, socket) => {
        const key = req.headers['sec-websocket-key'];
        if (!key) return socket.destroy();
        const accept = crypto
          .createHash('sha1')
          .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
          .digest('base64');
        socket.write(
          'HTTP/1.1 101 Switching Protocols\r\n' +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
        );
        clients.add(socket);

        let rxBuf = Buffer.alloc(0);

        socket.on('data', (chunk) => {
          rxBuf = Buffer.concat([rxBuf, chunk]);
          while (rxBuf.length >= 2) {
            const opcode = rxBuf[0] & 0x0f;
            const masked = (rxBuf[1] & 0x80) !== 0;
            let len = rxBuf[1] & 0x7f;
            let offset = 2;
            if (len === 126) {
              if (rxBuf.length < 4) break;
              len = rxBuf.readUInt16BE(2);
              offset = 4;
            } else if (len === 127) {
              if (rxBuf.length < 10) break;
              len = Number(rxBuf.readBigUInt64BE(2));
              offset = 10;
            }
            const maskLen = masked ? 4 : 0;
            if (rxBuf.length < offset + maskLen + len) break;

            const payload = Buffer.alloc(len);
            if (masked) {
              const mask = rxBuf.subarray(offset, offset + 4);
              for (let i = 0; i < len; i++) {
                payload[i] = rxBuf[offset + 4 + i] ^ mask[i % 4];
              }
            } else {
              rxBuf.copy(payload, 0, offset, offset + len);
            }
            rxBuf = rxBuf.subarray(offset + maskLen + len);

            if (opcode === 0x8) {
              socket.end();
              return;
            }
            if (opcode === 0x1 || opcode === 0x2) {
              const text = payload.toString('utf8');
              broadcastWs(text, socket);
              emitToRenderer('nearby-packet', { packet: text, transport: 'wifi' });
            }
          }
        });

        socket.on('close', () => clients.delete(socket));
        socket.on('error', () => clients.delete(socket));
      });

      const listenHost = mode === 'p2p' ? '127.0.0.1' : '0.0.0.0';
      httpServer.listen(WS_PORT, listenHost, () => {
        const addr = httpServer && httpServer.address();
        if (addr && typeof addr === 'object' && addr.port) boundPort = addr.port;
      });
    }

    if (mode === 'auto' || mode === 'wifi') {
      // 2. UDP multicast + broadcast discovery
      udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      udpSocket.on('message', (msg) => {
        try {
          const data = JSON.parse(msg.toString('utf8'));
          if (data.peerId === localPeer.peerId) return;
          emitToRenderer('nearby-peer', data);
        } catch {}
      });
      udpSocket.bind(DISCOVERY_PORT, () => {
        try {
          udpSocket.setBroadcast(true);
        } catch {}
        const lanIfaces = listLanIPv4Interfaces();
        if (lanIfaces.length > 0) {
          for (const item of lanIfaces) {
            try {
              udpSocket.addMembership(MULTICAST_ADDR, item.address);
            } catch {}
          }
          try {
            udpSocket.setMulticastInterface(lanIfaces[0].address);
          } catch {}
        } else {
          try {
            udpSocket.addMembership(MULTICAST_ADDR);
          } catch {}
        }
        const sendBeacon = () => {
          if (!udpSocket) return;
          const activeIfaces = listLanIPv4Interfaces();
          const primary = activeIfaces[0];
          const ip = primary?.address || '127.0.0.1';
          if (primary?.address) {
            try {
              udpSocket.setMulticastInterface(primary.address);
            } catch {}
          }
          const beacon = JSON.stringify({
            type: 'hello',
            peerId: localPeer.peerId,
            name: localPeer.name,
            platform: process.platform === 'darwin' ? 'macos' : 'web',
            capabilities: { wifi: true, ble: false, p2p: process.platform === 'darwin' },
            wsUrl: `ws://${ip}:${boundPort}`,
            httpBase: `http://${ip}:${boundPort}`,
          });
          udpSocket.send(beacon, DISCOVERY_PORT, MULTICAST_ADDR);
          for (const item of activeIfaces) {
            if (item.broadcast && item.broadcast !== '255.255.255.255') {
              try {
                udpSocket.send(beacon, DISCOVERY_PORT, item.broadcast);
              } catch {}
            }
          }
          try {
            udpSocket.send(beacon, DISCOVERY_PORT, '255.255.255.255');
          } catch {}
        };
        sendBeacon();
        announceTimer = setInterval(sendBeacon, 2500);
      });
    }
  }

  function stop() {
    if (announceTimer) {
      clearInterval(announceTimer);
      announceTimer = null;
    }
    if (udpSocket) {
      try {
        udpSocket.close();
      } catch {}
      udpSocket = null;
    }
    if (mpcProc) {
      try {
        mpcProc.kill();
      } catch {}
      mpcProc = null;
    }
    for (const sock of clients) {
      try {
        sock.destroy();
      } catch {}
    }
    clients.clear();
    if (httpServer) {
      try {
        httpServer.close();
      } catch {}
      httpServer = null;
    }
  }

  function sendPacket(packet, targetPeerId = 'room') {
    broadcastWs(packet, null);
    if (mpcProc && mpcProc.stdin && !mpcProc.stdin.destroyed) {
      try {
        mpcProc.stdin.write(JSON.stringify({ action: 'packet', packet, targetPeerId }) + '\n');
      } catch {}
    }
  }

  function sendFile(opts = {}) {
    const filePath = String(opts.filePath || '');
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, error: 'Файл не найден' };
    }
    const stat = fs.statSync(filePath);
    const fileSize = Number(opts.fileSize) || stat.size;
    const transferId = String(opts.transferId || `tr_${Date.now()}`);
    const fileName = String(opts.fileName || path.basename(filePath));
    const mimeType = String(opts.mimeType || mimeOf(fileName));
    const kind = String(opts.kind || (mimeType.startsWith('image/') ? 'image' : mimeType.startsWith('video/') ? 'video' : 'file'));
    const chatId = String(opts.chatId || 'room');
    const senderId = String(opts.senderId || localPeer.peerId);
    const senderName = String(opts.senderName || localPeer.name);
    const targetPeerId = String(opts.targetPeerId || chatId || 'room');

    sharedFiles.set(transferId, { filePath, fileName, mimeType, fileSize });

    const localUrl = localHttpUrl(transferId);
    const lanUrl = lanHttpUrl(transferId);

    broadcastWs(
      JSON.stringify({
        type: 'file-offer',
        transferId,
        chatId,
        senderId,
        senderName,
        kind,
        fileName,
        mimeType,
        fileSize,
        httpUrl: lanUrl,
        timestamp: Date.now(),
      }),
      null,
    );

    const hasP2P = !!(mpcProc && mpcProc.stdin && !mpcProc.stdin.destroyed);
    if (hasP2P) {
      const resourceName = JSON.stringify({
        id: transferId,
        c: chatId,
        s: senderId,
        sn: senderName,
        k: kind,
        m: mimeType,
        n: fileName.slice(0, 120),
        z: fileSize,
      });
      try {
        mpcProc.stdin.write(
          JSON.stringify({
            action: 'sendResource',
            filePath,
            resourceName,
            transferId,
            targetPeerId,
            fileSize,
          }) + '\n',
        );
      } catch {}
    }

    return {
      ok: true,
      transferId,
      httpUrl: localUrl,
      lanHttpUrl: lanUrl,
      fileSize,
      hasP2P,
    };
  }

  function cancelTransfer(transferId) {
    if (!transferId) return;
    if (mpcProc && mpcProc.stdin && !mpcProc.stdin.destroyed) {
      try {
        mpcProc.stdin.write(JSON.stringify({ action: 'cancelTransfer', transferId }) + '\n');
      } catch {}
    }
  }

  return { start, stop, sendPacket, sendFile, cancelTransfer };
}

module.exports = { createNearbyBridge };
