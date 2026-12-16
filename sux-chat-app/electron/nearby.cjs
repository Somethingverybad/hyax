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

function getLocalIPv4() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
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
  const clients = new Set();
  let localPeer = { peerId: '', name: 'Mac' };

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
            const win = getMainWindow();
            if (!win || win.isDestroyed()) continue;
            if (msg.event === 'peerFound' && msg.peer) {
              win.webContents.send('nearby-peer', msg.peer);
            } else if (msg.event === 'packet' && msg.packet) {
              win.webContents.send('nearby-packet', {
                packet: msg.packet,
                transport: msg.transport || 'p2p',
              });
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

    if (mode === 'auto' || mode === 'wifi') {
      // 1. WebSocket server with proper multi-chunk frame buffering (supports large files/photos)
      httpServer = http.createServer((_req, res) => {
        res.writeHead(200);
        res.end('WYX Nearby Relay');
      });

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
              const win = getMainWindow();
              if (win && !win.isDestroyed()) {
                win.webContents.send('nearby-packet', { packet: text, transport: 'wifi' });
              }
            }
          }
        });

        socket.on('close', () => clients.delete(socket));
        socket.on('error', () => clients.delete(socket));
      });

      httpServer.listen(WS_PORT, '0.0.0.0', () => {});

      // 2. UDP multicast + broadcast discovery
      udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      udpSocket.on('message', (msg) => {
        try {
          const data = JSON.parse(msg.toString('utf8'));
          if (data.peerId === localPeer.peerId) return;
          const win = getMainWindow();
          if (win && !win.isDestroyed()) {
            win.webContents.send('nearby-peer', data);
          }
        } catch {}
      });
      udpSocket.bind(DISCOVERY_PORT, () => {
        try {
          udpSocket.setBroadcast(true);
        } catch {}
        try {
          udpSocket.addMembership(MULTICAST_ADDR);
        } catch {}
        const sendBeacon = () => {
          if (!udpSocket) return;
          const beacon = JSON.stringify({
            type: 'hello',
            peerId: localPeer.peerId,
            name: localPeer.name,
            platform: 'macos',
            capabilities: { wifi: true, ble: false, p2p: process.platform === 'darwin' },
            wsUrl: `ws://${getLocalIPv4()}:${WS_PORT}`,
          });
          udpSocket.send(beacon, DISCOVERY_PORT, MULTICAST_ADDR);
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
        mpcProc.stdin.write(JSON.stringify({ packet, targetPeerId }) + '\n');
      } catch {}
    }
  }

  return { start, stop, sendPacket };
}

module.exports = { createNearbyBridge };
