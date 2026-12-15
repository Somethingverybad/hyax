import Foundation
import MultipeerConnectivity

// Standalone macOS MultipeerConnectivity bridge for WYX Electron.
// Protocol: newline-delimited JSON on stdin/stdout.
// Args: nearby-mpc <peerId> <displayName>

let args = CommandLine.arguments
let localPeerId = args.count > 1 ? args[1] : UUID().uuidString
let localName = args.count > 2 ? args[2] : (Host.current().localizedName ?? "Mac")

func emit(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj),
          let line = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
}

class MPCBridge: NSObject, MCSessionDelegate, MCNearbyServiceAdvertiserDelegate, MCNearbyServiceBrowserDelegate {
    let serviceType = "wyx-nearby"
    let myPeerId: MCPeerID
    let session: MCSession
    let advertiser: MCNearbyServiceAdvertiser
    let browser: MCNearbyServiceBrowser
    var connectedPeers: [String: MCPeerID] = [:]

    override init() {
        self.myPeerId = MCPeerID(displayName: "\(localName)|\(localPeerId)")
        self.session = MCSession(peer: myPeerId, securityIdentity: nil, encryptionPreference: .none)
        self.advertiser = MCNearbyServiceAdvertiser(
            peer: myPeerId,
            discoveryInfo: ["peerId": localPeerId, "name": localName, "platform": "macos"],
            serviceType: serviceType
        )
        self.browser = MCNearbyServiceBrowser(peer: myPeerId, serviceType: serviceType)
        super.init()
        self.session.delegate = self
        self.advertiser.delegate = self
        self.browser.delegate = self
    }

    func start() {
        advertiser.startAdvertisingPeer()
        browser.startBrowsingForPeers()
    }

    func send(packet: String, targetPeerId: String) {
        guard let data = packet.data(using: .utf8) else { return }
        let targets: [MCPeerID]
        if targetPeerId == "room" {
            targets = session.connectedPeers
        } else if let specific = connectedPeers[targetPeerId] {
            targets = [specific]
        } else {
            targets = session.connectedPeers
        }
        guard !targets.isEmpty else { return }
        try? session.send(data, toPeers: targets, with: .reliable)
    }

    private func parsePeer(_ peerID: MCPeerID) -> (name: String, id: String) {
        let parts = peerID.displayName.split(separator: "|", maxSplits: 1)
        let name = String(parts.first ?? "")
        let id = parts.count > 1 ? String(parts[1]) : peerID.displayName
        return (name, id)
    }

    func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        let parsed = parsePeer(peerID)
        if state == .connected {
            connectedPeers[parsed.id] = peerID
            emit([
                "event": "peerFound",
                "peer": [
                    "type": "hello",
                    "peerId": parsed.id,
                    "name": parsed.name,
                    "platform": "ios",
                    "capabilities": ["wifi": true, "ble": true, "p2p": true],
                    "activeTransport": "p2p",
                    "connected": true
                ]
            ])
        } else if state == .notConnected {
            connectedPeers.removeValue(forKey: parsed.id)
        }
    }

    func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        if let text = String(data: data, encoding: .utf8) {
            emit(["event": "packet", "packet": text, "transport": "p2p"])
        }
    }

    func session(_ session: MCSession, didReceive stream: InputStream, withName streamName: String, fromPeer peerID: MCPeerID) {}
    func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, with progress: Progress) {}
    func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {}

    func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didReceiveInvitationFromPeer peerID: MCPeerID, withContext context: Data?, invitationHandler: @escaping (Bool, MCSession?) -> Void) {
        invitationHandler(true, session)
    }

    func browser(_ browser: MCNearbyServiceBrowser, foundPeer peerID: MCPeerID, withDiscoveryInfo info: [String: String]?) {
        let parsed = parsePeer(peerID)
        let id = info?["peerId"] ?? parsed.id
        let name = info?["name"] ?? parsed.name
        guard id != localPeerId else { return }

        emit([
            "event": "peerFound",
            "peer": [
                "type": "hello",
                "peerId": id,
                "name": name,
                "platform": info?["platform"] ?? "ios",
                "capabilities": ["wifi": true, "ble": true, "p2p": true],
                "activeTransport": "p2p",
                "connected": connectedPeers[id] != nil
            ]
        ])

        if localPeerId < id {
            browser.invitePeer(peerID, to: session, withContext: nil, timeout: 15)
        }
    }

    func browser(_ browser: MCNearbyServiceBrowser, lostPeer peerID: MCPeerID) {}
}

let bridge = MPCBridge()
bridge.start()

DispatchQueue.global(qos: .userInitiated).async {
    while let line = readLine() {
        guard let data = line.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let packet = obj["packet"] as? String else { continue }
        let target = (obj["targetPeerId"] as? String) ?? "room"
        bridge.send(packet: packet, targetPeerId: target)
    }
    exit(0)
}

RunLoop.main.run()
