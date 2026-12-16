import Foundation
import UIKit
import Capacitor
import MultipeerConnectivity
import CoreBluetooth
import PhotosUI
import UniformTypeIdentifiers
import UserNotifications
import Darwin

@objc(NearbyTransportPlugin)
public class NearbyTransportPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NearbyTransportPlugin"
    public let jsName = "NearbyTransport"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startDiscovery", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopDiscovery", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendPacket", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelTransfer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notifyLocal", returnType: CAPPluginReturnPromise),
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

    // Active file transfers (sendResource / receiveResource)
    private let transferLock = NSLock()
    private var activeProgress: [String: [Progress]] = [:]
    private var progressObservers: [String: [NSKeyValueObservation]] = [:]
    private var lastProgressEmit: [String: TimeInterval] = [:]

    private var pendingPickCall: CAPPluginCall?

    // CoreBluetooth (BLE discovery)
    private var centralManager: CBCentralManager?
    private var peripheralManager: CBPeripheralManager?

    // UDP LAN discovery (Wi-Fi — interoperable with Mac Electron)
    private var udpFd: Int32 = -1
    private var udpReadSource: DispatchSourceRead?
    private var udpTimer: DispatchSourceTimer?
    private let udpQueue = DispatchQueue(label: "com.hyax.nearby.udp")

    private func nearbyDir() -> URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let dir = base.appendingPathComponent("wyx-nearby", isDirectory: true)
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

    private func detectKind(mimeType: String, url: URL) -> String {
        if mimeType.hasPrefix("image/") { return "image" }
        if mimeType.hasPrefix("video/") { return "video" }
        let ext = url.pathExtension.lowercased()
        if let ut = UTType(filenameExtension: ext) {
            if ut.conforms(to: .image) { return "image" }
            if ut.conforms(to: .movie) || ut.conforms(to: .video) { return "video" }
        }
        return "file"
    }

    private func mimeTypeFor(url: URL, fallback: String = "application/octet-stream") -> String {
        let ext = url.pathExtension.lowercased()
        if !ext.isEmpty, let ut = UTType(filenameExtension: ext), let mime = ut.preferredMIMEType {
            return mime
        }
        return fallback
    }

    private func observe(progress: Progress, transferId: String, direction: String, totalBytesHint: Int64) {
        let obs = progress.observe(\.fractionCompleted, options: [.new]) { [weak self] prog, _ in
            guard let self = self else { return }
            let fraction = min(1.0, max(0.0, prog.fractionCompleted))
            let now = CACurrentMediaTime()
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
            DispatchQueue.main.async {
                self.notifyListeners("fileProgress", data: [
                    "transferId": transferId,
                    "direction": direction,
                    "progress": fraction,
                    "completedBytes": completed,
                    "totalBytes": total,
                ])
            }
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

    @objc func sendFile(_ call: CAPPluginCall) {
        guard let localPath = call.getString("localPath"), !localPath.isEmpty else {
            call.reject("Missing localPath")
            return
        }
        let fileURL = URL(fileURLWithPath: localPath)
        guard FileManager.default.fileExists(atPath: localPath) else {
            call.reject("File not found")
            return
        }

        let transferId = call.getString("transferId") ?? UUID().uuidString
        let targetPeerId = call.getString("targetPeerId") ?? "room"
        let chatId = call.getString("chatId") ?? "room"
        let senderId = call.getString("senderId") ?? localPeerId
        let senderName = call.getString("senderName") ?? localName
        let kind = call.getString("kind") ?? "file"
        let mimeType = call.getString("mimeType") ?? mimeTypeFor(url: fileURL)
        let rawName = call.getString("fileName") ?? fileURL.lastPathComponent
        let truncatedName = String(rawName.prefix(120))
        let attrSize = (try? FileManager.default.attributesOfItem(atPath: localPath)[.size] as? NSNumber)?.int64Value ?? 0
        let fileSize = max(attrSize, Int64(call.getInt("fileSize") ?? 0))

        guard let session = session else {
            call.resolve(["transport": "none", "sentPeers": 0])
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

        if targets.isEmpty {
            call.resolve(["transport": "none", "sentPeers": 0])
            return
        }

        let meta: [String: Any] = [
            "id": transferId,
            "c": chatId,
            "s": senderId,
            "sn": senderName,
            "k": kind,
            "m": mimeType,
            "n": truncatedName,
            "z": fileSize,
        ]
        let metaData = (try? JSONSerialization.data(withJSONObject: meta)) ?? Data()
        let resourceName = String(data: metaData, encoding: .utf8) ?? truncatedName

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
                    DispatchQueue.main.async {
                        if let err = errToEmit {
                            self.notifyListeners("fileError", data: [
                                "transferId": transferId,
                                "error": err.localizedDescription,
                            ])
                        } else {
                            self.notifyListeners("fileComplete", data: [
                                "transferId": transferId,
                                "transport": "p2p",
                            ])
                        }
                    }
                }
            }
            if let progress = progress {
                observe(progress: progress, transferId: transferId, direction: "sending", totalBytesHint: fileSize)
            }
        }

        call.resolve(["transport": "p2p", "sentPeers": targets.count])
    }

    @objc func cancelTransfer(_ call: CAPPluginCall) {
        if let transferId = call.getString("transferId"), !transferId.isEmpty {
            clearTransferTracking(transferId, cancel: true)
        }
        call.resolve()
    }

    @objc func pickFile(_ call: CAPPluginCall) {
        let kind = call.getString("kind") ?? "file"
        DispatchQueue.main.async {
            if let prev = self.pendingPickCall {
                prev.resolve(["cancelled": true])
                self.pendingPickCall = nil
            }
            guard let vc = self.bridge?.viewController else {
                call.reject("No active view controller")
                return
            }
            self.pendingPickCall = call

            if kind == "media" {
                var config = PHPickerConfiguration(photoLibrary: .shared())
                config.filter = .any(of: [.images, .videos])
                config.selectionLimit = 1
                config.preferredAssetRepresentationMode = .current
                let picker = PHPickerViewController(configuration: config)
                picker.delegate = self
                vc.present(picker, animated: true)
            } else {
                let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
                picker.allowsMultipleSelection = false
                picker.delegate = self
                vc.present(picker, animated: true)
            }
        }
    }

    @objc func shareFile(_ call: CAPPluginCall) {
        guard let localPath = call.getString("localPath"),
              FileManager.default.fileExists(atPath: localPath) else {
            call.reject("File not found")
            return
        }
        let fileURL = URL(fileURLWithPath: localPath)
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else {
                call.reject("No active view controller")
                return
            }
            let activity = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
            if let popover = activity.popoverPresentationController {
                popover.sourceView = vc.view
                popover.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.maxY - 60, width: 1, height: 1)
            }
            vc.present(activity, animated: true)
            call.resolve()
        }
    }

    @objc func notifyLocal(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "WYX Рядом"
        let body = call.getString("body") ?? ""
        let chatId = call.getString("chatId") ?? "room"
        let force = call.getBool("force") ?? false

        DispatchQueue.main.async {
            if !force && UIApplication.shared.applicationState == .active {
                call.resolve()
                return
            }
            self.postLocalNotification(title: title, body: body, chatId: chatId)
            call.resolve()
        }
    }

    private func postLocalNotification(title: String, body: String, chatId: String) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            if settings.authorizationStatus == .notDetermined {
                center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                    if granted { self.enqueueNotification(title: title, body: body, chatId: chatId) }
                }
            } else if settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional {
                self.enqueueNotification(title: title, body: body, chatId: chatId)
            }
        }
    }

    private func enqueueNotification(title: String, body: String, chatId: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.userInfo = ["nearbyChatId": chatId]
        let req = UNNotificationRequest(identifier: "nearby_\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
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
                let httpBase = obj["httpBase"] as? String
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
                if let httpBase = httpBase {
                    payload["httpBase"] = httpBase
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
        transferLock.lock()
        let ids = Array(activeProgress.keys)
        transferLock.unlock()
        for id in ids { clearTransferTracking(id, cancel: true) }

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

    public func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, with progress: Progress) {
        let meta = parseResourceMeta(resourceName, fromPeer: peerID)
        let normalizedChatId = meta.chatId == "room" ? "room" : meta.senderId
        observe(progress: progress, transferId: meta.transferId, direction: "receiving", totalBytesHint: meta.fileSize)
        DispatchQueue.main.async {
            self.notifyListeners("fileIncoming", data: [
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
    }

    public func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {
        let meta = parseResourceMeta(resourceName, fromPeer: peerID)
        let normalizedChatId = meta.chatId == "room" ? "room" : meta.senderId

        // Синхронно переносим файл до возврата: iOS удаляет временный файл сразу после выхода из делегата.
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
            copyError = NSError(domain: "NearbyTransport", code: -1, userInfo: [NSLocalizedDescriptionKey: "Файл не получен"])
        }

        clearTransferTracking(meta.transferId, cancel: false)

        let actualSize: Int64 = {
            if let dest = savedURL,
               let attrSize = (try? FileManager.default.attributesOfItem(atPath: dest.path)[.size] as? NSNumber)?.int64Value {
                return attrSize
            }
            return meta.fileSize
        }()

        DispatchQueue.main.async {
            if let err = copyError {
                self.notifyListeners("fileError", data: [
                    "transferId": meta.transferId,
                    "error": err.localizedDescription,
                ])
                return
            }
            guard let dest = savedURL else { return }
            self.notifyListeners("fileReceived", data: [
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
            if UIApplication.shared.applicationState != .active {
                self.postLocalNotification(
                    title: meta.senderName,
                    body: "📎 \(meta.fileName)",
                    chatId: normalizedChatId
                )
            }
        }
    }
}

extension NearbyTransportPlugin: PHPickerViewControllerDelegate, UIDocumentPickerDelegate {
    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let call = pendingPickCall else { return }
        pendingPickCall = nil
        guard let result = results.first else {
            call.resolve(["cancelled": true])
            return
        }
        let provider = result.itemProvider
        let isVideo = provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier)
        let typeId: String
        if isVideo {
            typeId = UTType.movie.identifier
        } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            typeId = UTType.image.identifier
        } else {
            typeId = provider.registeredTypeIdentifiers.first ?? UTType.item.identifier
        }

        provider.loadFileRepresentation(forTypeIdentifier: typeId) { [weak self] url, error in
            guard let self = self else { return }
            if let error = error {
                call.reject(error.localizedDescription)
                return
            }
            guard let src = url else {
                call.reject("Не удалось открыть выбранный файл")
                return
            }
            let safeName = self.sanitizeFileName(src.lastPathComponent)
            let dest = self.nearbyDir().appendingPathComponent("pick_\(UUID().uuidString.prefix(8))_\(safeName)")
            try? FileManager.default.removeItem(at: dest)
            do {
                try FileManager.default.copyItem(at: src, to: dest)
            } catch {
                call.reject("Не удалось подготовить файл: \(error.localizedDescription)")
                return
            }
            let fileSize = (try? FileManager.default.attributesOfItem(atPath: dest.path)[.size] as? NSNumber)?.int64Value ?? 0
            let mimeType = self.mimeTypeFor(url: dest, fallback: isVideo ? "video/mp4" : "image/jpeg")
            let kind = isVideo ? "video" : self.detectKind(mimeType: mimeType, url: dest)
            call.resolve([
                "localPath": dest.path,
                "fileName": safeName,
                "fileSize": fileSize,
                "mimeType": mimeType,
                "kind": kind,
            ])
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pendingPickCall else { return }
        pendingPickCall = nil
        guard let src = urls.first else {
            call.resolve(["cancelled": true])
            return
        }
        let scoped = src.startAccessingSecurityScopedResource()
        defer { if scoped { src.stopAccessingSecurityScopedResource() } }

        let safeName = sanitizeFileName(src.lastPathComponent)
        let dest = nearbyDir().appendingPathComponent("pick_\(UUID().uuidString.prefix(8))_\(safeName)")
        try? FileManager.default.removeItem(at: dest)
        do {
            try FileManager.default.copyItem(at: src, to: dest)
        } catch {
            call.reject("Не удалось скопировать файл: \(error.localizedDescription)")
            return
        }
        let fileSize = (try? FileManager.default.attributesOfItem(atPath: dest.path)[.size] as? NSNumber)?.int64Value ?? 0
        let mimeType = mimeTypeFor(url: dest)
        let kind = detectKind(mimeType: mimeType, url: dest)
        call.resolve([
            "localPath": dest.path,
            "fileName": safeName,
            "fileSize": fileSize,
            "mimeType": mimeType,
            "kind": kind,
        ])
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let call = pendingPickCall else { return }
        pendingPickCall = nil
        call.resolve(["cancelled": true])
    }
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
