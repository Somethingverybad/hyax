import Foundation
import MultipeerConnectivity

// Standalone macOS MultipeerConnectivity bridge for WYX Electron.
// Protocol: newline-delimited JSON on stdin/stdout.
// Args: nearby-mpc <peerId> <displayName>

let args = CommandLine.arguments
let localPeerId = args.count > 1 ? args[1] : UUID().uuidString
let localName = args.count > 2 ? args[2] : (Host.current().localizedName ?? "Mac")

let emitQueue = DispatchQueue(label: "com.hyax.nearby.mpc.emit")

func emit(_ obj: [String: Any]) {
    emitQueue.async {
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let line = String(data: data, encoding: .utf8) else { return }
        FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
    }
}

func emitSync(_ obj: [String: Any]) {
    emitQueue.sync {
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let line = String(data: data, encoding: .utf8) else { return }
        FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
    }
}

class MPCBridge: NSObject, MCSessionDelegate, MCNearbyServiceAdvertiserDelegate, MCNearbyServiceBrowserDelegate {
    let serviceType = "wyx-nearby"
    let myPeerId: MCPeerID
    let session: MCSession
    let advertiser: MCNearbyServiceAdvertiser
    let browser: MCNearbyServiceBrowser
    var connectedPeers: [String: MCPeerID] = [:]

    private let transferLock = NSLock()
    private var activeProgress: [String: [Progress]] = [:]
    private var progressObservers: [String: [NSKeyValueObservation]] = [:]
    private var lastProgressEmit: [String: TimeInterval] = [:]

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

    private func nearbyDir() -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("wyx-nearby", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func sanitizeFileName(_ name: String) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let base = trimmed.isEmpty ? "file" : trimmed
        return base
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: ":", with: "_")
            .replacingOccurrences(of: "..", with: "_")
    }

    func start() {
        advertiser.startAdvertisingPeer()
        browser.startBrowsingForPeers()
    }

    private func resolveTargets(_ targetPeerId: String) -> [MCPeerID] {
        if targetPeerId == "room" {
            return session.connectedPeers
        } else if let specific = connectedPeers[targetPeerId] {
            return [specific]
        }
        return session.connectedPeers
    }

    private func observe(progress: Progress, transferId: String, direction: String, totalBytesHint: Int64) {
        let obs = progress.observe(\.fractionCompleted, options: [.new]) { [weak self] prog, _ in
            guard let self = self else { return }
            let fraction = min(1.0, max(0.0, prog.fractionCompleted))
            let now = ProcessInfo.processInfo.systemUptime
            var shouldEmit = fraction >= 1.0
            self.transferLock.lock()
            let prev = self.lastProgressEmit[transferId] ?? 0
            if !shouldEmit && now - prev >= 0.12 {
                shouldEmit = true
            }
            if shouldEmit {
                self.lastProgressEmit[transferId] = now
            }
            self.transferLock.unlock()

            guard shouldEmit else { return }
            let total = max(totalBytesHint, prog.totalUnitCount)
            let completed = total > 0 ? Int64(Double(total) * fraction) : prog.completedUnitCount
            emit([
                "event": "fileProgress",
                "transferId": transferId,
                "direction": direction,
                "progress": fraction,
                "completedBytes": completed,
                "totalBytes": total,
            ])
        }

        transferLock.lock()
        activeProgress[transferId, default: []].append(progress)
        progressObservers[transferId, default: []].append(obs)
        transferLock.unlock()
    }

    private func clearTransferTracking(_ transferId: String, cancel: Bool) {
        transferLock.lock()
        let progs = activeProgress.removeValue(forKey: transferId) ?? []
        let obs = progressObservers.removeValue(forKey: transferId) ?? []
        lastProgressEmit.removeValue(forKey: transferId)
        transferLock.unlock()

        for o in obs { o.invalidate() }
        if cancel {
            for p in progs { p.cancel() }
        }
    }

    func send(packet: String, targetPeerId: String) {
        guard let data = packet.data(using: .utf8) else { return }
        let targets = resolveTargets(targetPeerId)
        guard !targets.isEmpty else { return }
        try? session.send(data, toPeers: targets, with: .reliable)
    }

    func sendResource(filePath: String, resourceName: String, transferId: String, targetPeerId: String, totalBytes: Int64) {
        let fileURL = URL(fileURLWithPath: filePath)
        guard FileManager.default.fileExists(atPath: filePath) else {
            emit(["event": "fileError", "transferId": transferId, "error": "Файл не найден"])
            return
        }
        let targets = resolveTargets(targetPeerId)
        guard !targets.isEmpty else { return }

        let stateLock = NSLock()
        var remaining = targets.count
        var firstError: Error?

        for peer in targets {
            let progress = session.sendResource(at: fileURL, withName: resourceName, toPeer: peer) { [weak self] error in
                guard let self = self else { return }
                stateLock.lock()
                if let error = error, firstError == nil {
                    firstError = error
                }
                remaining -= 1
                let done = remaining <= 0
                let errToEmit = firstError
                stateLock.unlock()

                if done {
                    self.clearTransferTracking(transferId, cancel: false)
                    if let err = errToEmit {
                        emit(["event": "fileError", "transferId": transferId, "error": err.localizedDescription])
                    } else {
                        emit(["event": "fileComplete", "transferId": transferId, "transport": "p2p"])
                    }
                }
            }
            if let progress = progress {
                observe(progress: progress, transferId: transferId, direction: "sending", totalBytesHint: totalBytes)
            }
        }
    }

    func cancelTransfer(transferId: String) {
        clearTransferTracking(transferId, cancel: true)
    }

    private func parsePeer(_ peerID: MCPeerID) -> (name: String, id: String) {
        let parts = peerID.displayName.split(separator: "|", maxSplits: 1)
        let name = String(parts.first ?? "")
        let id = parts.count > 1 ? String(parts[1]) : peerID.displayName
        return (name, id)
    }

    private func parseResourceMeta(_ resourceName: String, fromPeer peerID: MCPeerID) -> (
        transferId: String,
        chatId: String,
        senderId: String,
        senderName: String,
        kind: String,
        mimeType: String,
        fileName: String,
        fileSize: Int64
    ) {
        let parsed = parsePeer(peerID)
        if let data = resourceName.data(using: .utf8),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let id = obj["id"] as? String {
            let chatId = (obj["c"] as? String) ?? parsed.id
            let senderId = (obj["s"] as? String) ?? parsed.id
            let senderName = (obj["sn"] as? String) ?? parsed.name
            let kind = (obj["k"] as? String) ?? "file"
            let mimeType = (obj["m"] as? String) ?? "application/octet-stream"
            let fileName = (obj["n"] as? String) ?? "file"
            let fileSize = (obj["z"] as? NSNumber)?.int64Value ?? 0
            return (id, chatId, senderId, senderName, kind, mimeType, fileName, fileSize)
        }
        return (
            "rx_\(abs(resourceName.hashValue))_\(parsed.id)",
            parsed.id,
            parsed.id,
            parsed.name,
            "file",
            "application/octet-stream",
            resourceName,
            0
        )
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

    func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, with progress: Progress) {
        let meta = parseResourceMeta(resourceName, fromPeer: peerID)
        let normalizedChatId = meta.chatId == "room" ? "room" : meta.senderId
        observe(progress: progress, transferId: meta.transferId, direction: "receiving", totalBytesHint: meta.fileSize)
        emit([
            "event": "fileIncoming",
            "transferId": meta.transferId,
            "chatId": normalizedChatId,
            "senderId": meta.senderId,
            "senderName": meta.senderName,
            "kind": meta.kind,
            "mimeType": meta.mimeType,
            "fileName": meta.fileName,
            "fileSize": max(meta.fileSize, progress.totalUnitCount),
            "transport": "p2p",
        ])
    }

    func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {
        let meta = parseResourceMeta(resourceName, fromPeer: peerID)
        let normalizedChatId = meta.chatId == "room" ? "room" : meta.senderId

        // Синхронно переносим полученный ресурс до возврата из делегата.
        var savedURL: URL?
        var copyError: Error? = error
        if copyError == nil, let src = localURL {
            let safeName = sanitizeFileName(meta.fileName)
            let dest = nearbyDir().appendingPathComponent("\(meta.transferId)_\(safeName)")
            try? FileManager.default.removeItem(at: dest)
            do {
                try FileManager.default.moveItem(at: src, to: dest)
                savedURL = dest
            } catch {
                do {
                    try FileManager.default.copyItem(at: src, to: dest)
                    savedURL = dest
                } catch {
                    copyError = error
                }
            }
        } else if copyError == nil {
            copyError = NSError(domain: "NearbyMPC", code: -1, userInfo: [NSLocalizedDescriptionKey: "Файл не получен"])
        }

        clearTransferTracking(meta.transferId, cancel: false)

        if let err = copyError {
            emitSync(["event": "fileError", "transferId": meta.transferId, "error": err.localizedDescription])
            return
        }
        guard let dest = savedURL else { return }
        let actualSize = (try? FileManager.default.attributesOfItem(atPath: dest.path)[.size] as? NSNumber)?.int64Value ?? meta.fileSize
        emitSync([
            "event": "fileReceived",
            "transferId": meta.transferId,
            "chatId": normalizedChatId,
            "senderId": meta.senderId,
            "senderName": meta.senderName,
            "kind": meta.kind,
            "mimeType": meta.mimeType,
            "fileName": meta.fileName,
            "fileSize": actualSize,
            "localPath": dest.path,
            "transport": "p2p",
        ])
    }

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
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
        let action = (obj["action"] as? String) ?? "packet"
        let target = (obj["targetPeerId"] as? String) ?? "room"
        if action == "sendResource" {
            if let filePath = obj["filePath"] as? String,
               let resourceName = obj["resourceName"] as? String,
               let transferId = obj["transferId"] as? String {
                let totalBytes = (obj["fileSize"] as? NSNumber)?.int64Value ?? 0
                bridge.sendResource(filePath: filePath, resourceName: resourceName, transferId: transferId, targetPeerId: target, totalBytes: totalBytes)
            }
        } else if action == "cancelTransfer" {
            if let transferId = obj["transferId"] as? String {
                bridge.cancelTransfer(transferId: transferId)
            }
        } else if let packet = obj["packet"] as? String {
            bridge.send(packet: packet, targetPeerId: target)
        }
    }
    exit(0)
}

RunLoop.main.run()
