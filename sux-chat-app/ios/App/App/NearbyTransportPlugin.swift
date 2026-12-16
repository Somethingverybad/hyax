import Foundation
import Capacitor
import MultipeerConnectivity
import CoreBluetooth
import Darwin

@objc(NearbyTransportPlugin)
public class NearbyTransportPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NearbyTransportPlugin"
    public let jsName = "NearbyTransport"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startDiscovery", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopDiscovery", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendPacket", returnType: CAPPluginReturnPromise)
    ]

    private let serviceType = "wyx-nearby"
    private let bleServiceUUID = CBUUID(string: "E20A39F4-73F5-4BC4-A12F-17D1AD07A961")
    private let udpPort: UInt16 = 41234
    private let multicastGroup = "239.255.42.99"

    private var localPeerId: String = ""
    private var localName: String = ""
    private var currentMode: String = "auto"

    // MultipeerConnectivity (P2P)
    private var myPeerId: MCPeerID?
    private var session: MCSession?
    private var advertiser: MCNearbyServiceAdvertiser?
    private var browser: MCNearbyServiceBrowser?
    private var connectedPeers: [String: MCPeerID] = [:]

    // CoreBluetooth (BLE discovery)
    private var centralManager: CBCentralManager?
    private var peripheralManager: CBPeripheralManager?

    // UDP LAN discovery (Wi-Fi — interoperable with Mac Electron)
    private var udpFd: Int32 = -1
    private var udpReadSource: DispatchSourceRead?
    private var udpTimer: DispatchSourceTimer?
    private let udpQueue = DispatchQueue(label: "com.hyax.nearby.udp")

    @objc func startDiscovery(_ call: CAPPluginCall) {
        let peerId = call.getString("peerId") ?? UUID().uuidString
        let name = call.getString("name") ?? UIDevice.current.name
        let mode = call.getString("mode") ?? "auto"

        DispatchQueue.main.async {
            self.stopInternal()
            self.localPeerId = peerId
            self.localName = name
            self.currentMode = mode

            if mode == "auto" || mode == "p2p" {
                self.startMultipeer(peerId: peerId, name: name)
            }
            if mode == "auto" || mode == "wifi" {
                self.startUdpDiscovery(peerId: peerId, name: name)
            }
            if mode == "auto" || mode == "ble" {
                self.startBleDiscovery()
            }
            call.resolve()
        }
    }

    @objc func stopDiscovery(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.stopInternal()
            call.resolve()
        }
    }

    @objc func sendPacket(_ call: CAPPluginCall) {
        guard let packet = call.getString("packet"),
              let data = packet.data(using: .utf8) else {
            call.reject("Invalid packet")
            return
        }
        let targetPeerId = call.getString("targetPeerId") ?? "room"
        guard let session = session else {
            call.resolve(["transport": "wifi"])
            return
        }
        let targets: [MCPeerID]
        if targetPeerId == "room" {
            targets = session.connectedPeers
        } else if let specific = connectedPeers[targetPeerId] {
            targets = [specific]
        } else {
            targets = []
        }

        if !targets.isEmpty {
            do {
                try session.send(data, toPeers: targets, with: .reliable)
            } catch {
                call.reject("Send failed: \(error.localizedDescription)")
                return
            }
        }
        call.resolve(["transport": "p2p"])
    }

    // MARK: - MultipeerConnectivity

    private func startMultipeer(peerId: String, name: String) {
        let mcPeer = MCPeerID(displayName: "\(name)|\(peerId)")
        myPeerId = mcPeer
        let mcSession = MCSession(peer: mcPeer, securityIdentity: nil, encryptionPreference: .none)
        mcSession.delegate = self
        session = mcSession

        let adv = MCNearbyServiceAdvertiser(
            peer: mcPeer,
            discoveryInfo: ["peerId": peerId, "name": name],
            serviceType: serviceType
        )
        adv.delegate = self
        adv.startAdvertisingPeer()
        advertiser = adv

        let br = MCNearbyServiceBrowser(peer: mcPeer, serviceType: serviceType)
        br.delegate = self
        br.startBrowsingForPeers()
        browser = br
    }

    // MARK: - BLE Discovery

    private func startBleDiscovery() {
        centralManager = CBCentralManager(delegate: self, queue: .main)
        peripheralManager = CBPeripheralManager(delegate: self, queue: .main)
    }

    // MARK: - UDP LAN Discovery (Wi-Fi / Mac Electron interop)

    private func startUdpDiscovery(peerId: String, name: String) {
        udpQueue.async {
            let fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
            guard fd >= 0 else { return }

            var reuse: Int32 = 1
            setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
            setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &reuse, socklen_t(MemoryLayout<Int32>.size))
            setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &reuse, socklen_t(MemoryLayout<Int32>.size))

            var addr = sockaddr_in()
            addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_port = self.udpPort.bigEndian
            addr.sin_addr.s_addr = INADDR_ANY.bigEndian

            let bound = withUnsafePointer(to: &addr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
            if bound < 0 {
                Darwin.close(fd)
                return
            }

            // Join multicast group
            var mreq = ip_mreq()
            inet_pton(AF_INET, self.multicastGroup, &mreq.imr_multiaddr)
            mreq.imr_interface.s_addr = INADDR_ANY.bigEndian
            setsockopt(fd, IPPROTO_IP, IP_ADD_MEMBERSHIP, &mreq, socklen_t(MemoryLayout<ip_mreq>.size))

            self.udpFd = fd

            let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: self.udpQueue)
            source.setEventHandler { [weak self] in
                guard let self = self, self.udpFd >= 0 else { return }
                var buf = [UInt8](repeating: 0, count: 4096)
                var fromAddr = sockaddr_in()
                var fromLen = socklen_t(MemoryLayout<sockaddr_in>.size)
                let count = withUnsafeMutablePointer(to: &fromAddr) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        recvfrom(self.udpFd, &buf, buf.count, 0, $0, &fromLen)
                    }
                }
                guard count > 0 else { return }
                let data = Data(buf[0..<count])
                guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let remoteId = obj["peerId"] as? String,
                      remoteId != self.localPeerId else { return }

                let remoteName = (obj["name"] as? String) ?? "Устройство"
                let platform = (obj["platform"] as? String) ?? "macos"
                let wsUrl = obj["wsUrl"] as? String
                var payload: [String: Any] = [
                    "id": remoteId,
                    "name": remoteName,
                    "platform": platform,
                    "capabilities": ["wifi": true, "ble": false, "p2p": false],
                    "activeTransport": "wifi",
                    "lastSeen": Int(Date().timeIntervalSince1970 * 1000),
                    "connected": false
                ]
                if let wsUrl = wsUrl {
                    payload["wsUrl"] = wsUrl
                }
                DispatchQueue.main.async {
                    self.notifyListeners("peerFound", data: payload)
                }
            }
            source.resume()
            self.udpReadSource = source

            let timer = DispatchSource.makeTimerSource(queue: self.udpQueue)
            timer.schedule(deadline: .now(), repeating: 2.5)
            timer.setEventHandler { [weak self] in
                self?.sendUdpBeacon(peerId: peerId, name: name)
            }
            timer.resume()
            self.udpTimer = timer
        }
    }

    private func sendUdpBeacon(peerId: String, name: String) {
        guard udpFd >= 0 else { return }
        let beaconObj: [String: Any] = [
            "type": "hello",
            "peerId": peerId,
            "name": name,
            "platform": "ios",
            "capabilities": ["wifi": true, "ble": true, "p2p": true]
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: beaconObj) else { return }
        for targetIp in [multicastGroup, "255.255.255.255"] {
            var dest = sockaddr_in()
            dest.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            dest.sin_family = sa_family_t(AF_INET)
            dest.sin_port = udpPort.bigEndian
            inet_pton(AF_INET, targetIp, &dest.sin_addr)
            data.withUnsafeBytes { rawBuf in
                guard let base = rawBuf.baseAddress else { return }
                withUnsafePointer(to: &dest) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        _ = sendto(udpFd, base, data.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
                    }
                }
            }
        }
    }

    private func stopInternal() {
        advertiser?.stopAdvertisingPeer()
        browser?.stopBrowsingForPeers()
        session?.disconnect()
        advertiser = nil
        browser = nil
        session = nil
        connectedPeers.removeAll()

        centralManager?.stopScan()
        peripheralManager?.stopAdvertising()
        centralManager = nil
        peripheralManager = nil

        udpTimer?.cancel()
        udpTimer = nil
        udpReadSource?.cancel()
        udpReadSource = nil
        if udpFd >= 0 {
            Darwin.close(udpFd)
            udpFd = -1
        }
    }

    private func parsePeer(_ peerID: MCPeerID) -> (name: String, id: String) {
        let parts = peerID.displayName.split(separator: "|", maxSplits: 1)
        let name = String(parts.first ?? "")
        let id = parts.count > 1 ? String(parts[1]) : peerID.displayName
        return (name, id)
    }
}

extension NearbyTransportPlugin: MCSessionDelegate {
    public func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        let parsed = parsePeer(peerID)
        DispatchQueue.main.async {
            if state == .connected {
                self.connectedPeers[parsed.id] = peerID
                self.notifyListeners("peerFound", data: [
                    "id": parsed.id,
                    "name": parsed.name,
                    "platform": "ios",
                    "capabilities": ["wifi": true, "ble": true, "p2p": true],
                    "activeTransport": "p2p",
                    "lastSeen": Int(Date().timeIntervalSince1970 * 1000),
                    "connected": true
                ])
            } else if state == .notConnected {
                self.connectedPeers.removeValue(forKey: parsed.id)
                self.notifyListeners("peerLost", data: ["peerId": parsed.id])
            }
        }
    }

    public func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        if let text = String(data: data, encoding: .utf8) {
            DispatchQueue.main.async {
                self.notifyListeners("packetReceived", data: ["packet": text, "transport": "p2p"])
            }
        }
    }

    public func session(_ session: MCSession, didReceive stream: InputStream, withName streamName: String, fromPeer peerID: MCPeerID) {}
    public func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, with progress: Progress) {}
    public func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {}
}

extension NearbyTransportPlugin: MCNearbyServiceAdvertiserDelegate, MCNearbyServiceBrowserDelegate {
    public func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didReceiveInvitationFromPeer peerID: MCPeerID, withContext context: Data?, invitationHandler: @escaping (Bool, MCSession?) -> Void) {
        invitationHandler(true, session)
    }

    public func browser(_ browser: MCNearbyServiceBrowser, foundPeer peerID: MCPeerID, withDiscoveryInfo info: [String: String]?) {
        let parsed = parsePeer(peerID)
        let id = info?["peerId"] ?? parsed.id
        let name = info?["name"] ?? parsed.name
        guard id != localPeerId else { return }

        // Report peer immediately so UI shows it even while connecting
        DispatchQueue.main.async {
            self.notifyListeners("peerFound", data: [
                "id": id,
                "name": name,
                "platform": "ios",
                "capabilities": ["wifi": true, "ble": true, "p2p": true],
                "activeTransport": "p2p",
                "lastSeen": Int(Date().timeIntervalSince1970 * 1000),
                "connected": self.connectedPeers[id] != nil
            ])
        }

        // Deterministic invitation: only smaller peerId invites to prevent MPC deadlock
        if let session = session, localPeerId < id {
            browser.invitePeer(peerID, to: session, withContext: nil, timeout: 15)
        }
    }

    public func browser(_ browser: MCNearbyServiceBrowser, lostPeer peerID: MCPeerID) {
        let parsed = parsePeer(peerID)
        DispatchQueue.main.async {
            self.notifyListeners("peerLost", data: ["peerId": parsed.id])
        }
    }
}

extension NearbyTransportPlugin: CBCentralManagerDelegate, CBPeripheralManagerDelegate {
    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn {
            central.scanForPeripherals(withServices: [bleServiceUUID], options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        }
    }

    public func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let rawName = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? "BLE-устройство"
        let id = "ble_\(peripheral.identifier.uuidString.prefix(8))"
        notifyListeners("peerFound", data: [
            "id": id,
            "name": rawName,
            "platform": "ios",
            "capabilities": ["wifi": false, "ble": true, "p2p": false],
            "activeTransport": "ble",
            "rssi": RSSI.intValue,
            "lastSeen": Int(Date().timeIntervalSince1970 * 1000),
            "connected": false
        ])
    }

    public func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if peripheral.state == .poweredOn {
            peripheral.startAdvertising([
                CBAdvertisementDataServiceUUIDsKey: [bleServiceUUID],
                CBAdvertisementDataLocalNameKey: String(localName.prefix(16))
            ])
        }
    }
}
