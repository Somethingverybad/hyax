import Foundation
import AVFoundation
import Capacitor
import UIKit
import WebKit

/// Почему был белый экран (баг-репорты 4108eb14, 33a55eea): процесс WebView
/// iOS убивает сам — чаще всего за память, — Capacitor молча перезагружает
/// страницу, и журнал веб-части обрывается на полуслове. Узнать, что это
/// было, можно только здесь, в нативной части: момент гибели, было ли
/// приложение на экране, сколько памяти оставалось у приложения, были ли
/// перед этим предупреждения о нехватке памяти, нагрев. Пишем в
/// UserDefaults, веб-часть после перезапуска забирает (lib/crashGuard) и
/// прикладывает к автоотчёту о падении.
enum WebDiag {
    private static let key = "hyax.webdiag"
    private static let snapKey = "hyax.webdiag.snap"
    private static let keep = 5
    private static let maxSnapLogBytes = 256 * 1024
    private static let snapQueue = DispatchQueue(label: "hyax.webdiag.snap", qos: .utility)
    private static var snapLogURL: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("hyax_crash_snapshot.log")
    }

    /// Последние предупреждения о памяти (время, мс) — от них до гибели обычно секунды.
    private static var warnings: [Double] = []
    private static var terminations = 0
    private static var observing = false

    private static func now() -> Double { Date().timeIntervalSince1970 * 1000 }

    static func startObserving() {
        guard !observing else { return }
        observing = true
        NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { _ in
            warnings.append(now())
            if warnings.count > 10 { warnings.removeFirst(warnings.count - 10) }
        }
    }

    /// Вызывается с главного потока из делегата навигации.
    static func recordTermination(_ webView: WKWebView) {
        terminations += 1
        let t = now()
        let state: String
        switch UIApplication.shared.applicationState {
        case .active: state = "active"
        case .inactive: state = "inactive"
        case .background: state = "background"
        @unknown default: state = "unknown"
        }
        var rec: [String: Any] = [
            "kind": "terminated",
            "t": t,
            "state": state,
            "thermal": thermalName(),
            "n": terminations,
            "uptimeS": Int(ProcessInfo.processInfo.systemUptime),
            "path": webView.url?.path ?? "",
            // Предупреждения о памяти за последнюю минуту: сколько и за сколько секунд до гибели последнее.
            "memWarnings": warnings.filter { t - $0 < 60_000 }.count,
        ]
        if let last = warnings.last { rec["lastWarningAgoS"] = Int((t - last) / 1000) }
        // Свободно приложению до лимита (сам WebView — отдельный процесс, но
        // давление на память у них общее).
        if #available(iOS 13.0, *) { rec["availMB"] = Int(os_proc_available_memory() / 1_048_576) }
        rec["lowPower"] = ProcessInfo.processInfo.isLowPowerModeEnabled
        var list = UserDefaults.standard.array(forKey: key) as? [[String: Any]] ?? []
        list.append(rec)
        if list.count > keep { list.removeFirst(list.count - keep) }
        UserDefaults.standard.set(list, forKey: key)
        // Процесс приложения может умереть следом — записываем сразу.
        UserDefaults.standard.synchronize()
    }

    static func thermalName() -> String {
        switch ProcessInfo.processInfo.thermalState {
        case .nominal: return "nominal"
        case .fair: return "fair"
        case .serious: return "serious"
        case .critical: return "critical"
        @unknown default: return "unknown"
        }
    }

    static func recentMemoryWarningsCount() -> Int {
        let t = now()
        return warnings.filter { t - $0 < 60_000 }.count
    }

    static func take() -> [[String: Any]] {
        let list = UserDefaults.standard.array(forKey: key) as? [[String: Any]] ?? []
        UserDefaults.standard.removeObject(forKey: key)
        return list
    }

    static func peek() -> [[String: Any]] {
        UserDefaults.standard.array(forKey: key) as? [[String: Any]] ?? []
    }

    /// Сохранить журнал, токены и версию из JS для аварийного отчёта по кнопкам громкости ↑→↓.
    static func saveSnapshot(
        log: String?,
        accessToken: String?,
        refreshToken: String?,
        appVersion: String?,
        appBuild: String?,
        route: String?
    ) {
        snapQueue.async {
            var meta = UserDefaults.standard.dictionary(forKey: snapKey) ?? [:]
            if let accessToken { meta["accessToken"] = accessToken }
            if let refreshToken { meta["refreshToken"] = refreshToken }
            if let appVersion { meta["appVersion"] = appVersion }
            if let appBuild { meta["appBuild"] = appBuild }
            if let route { meta["route"] = route }
            meta["updatedAt"] = Date().timeIntervalSince1970
            UserDefaults.standard.set(meta, forKey: snapKey)

            if let log, let raw = log.data(using: .utf8) {
                let slice: Data
                if raw.count > maxSnapLogBytes {
                    slice = raw.subdata(in: (raw.count - maxSnapLogBytes)..<raw.count)
                } else {
                    slice = raw
                }
                try? slice.write(to: snapLogURL, options: .atomic)
            }
        }
    }

    static func saveRefreshedAccessToken(_ access: String) {
        guard !access.isEmpty else { return }
        snapQueue.async {
            var meta = UserDefaults.standard.dictionary(forKey: snapKey) ?? [:]
            meta["accessToken"] = access
            UserDefaults.standard.set(meta, forKey: snapKey)
        }
    }

    static func readSnapshot() -> (meta: [String: Any], log: String) {
        snapQueue.sync {
            let meta = UserDefaults.standard.dictionary(forKey: snapKey) ?? [:]
            let log = (try? String(contentsOf: snapLogURL, encoding: .utf8)) ?? ""
            return (meta, log)
        }
    }
}

/// Встаёт делегатом навигации вместо делегата Capacitor и отдаёт ему всё,
/// кроме гибели процесса WebView: её сперва записывает, потом тоже отдаёт —
/// Capacitor перезагружает страницу как раньше. WKWebView держит делегата
/// слабой ссылкой, поэтому этот объект держит контроллер.
final class WebProcessWatch: NSObject, WKNavigationDelegate {
    private let target: NSObject & WKNavigationDelegate

    init(_ target: NSObject & WKNavigationDelegate) {
        self.target = target
        super.init()
    }

    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || target.responds(to: aSelector)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        target.responds(to: aSelector) ? target : super.forwardingTarget(for: aSelector)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        WebDiag.recordTermination(webView)
        target.webViewWebContentProcessDidTerminate?(webView)
    }
}

/// Аварийная фоновая отправка баг-репорта комбинацией кнопок громкости «вверх → вниз».
///
/// Наблюдает за AVAudioSession.outputVolume через KVO, поэтому работает нативно,
/// даже когда WKWebView завис или остался на белом экране — без модальных окон:
///   1) Даём короткий тактильный отклик и до 0.45 с пробуем забрать самый свежий
///      журнал из памяти через window.__hyaxGrabLog().
///   2) Если WebView не ответил — сразу берём последний сохранённый снимок из WebDiag.
///   3) Тихо отправляем отчёт + диагностику iOS фоном через URLSession и
///      показываем лёгкую неблокирующую плашку-уведомление вверху экрана.
final class VolumeBugReport: NSObject {
    static let shared = VolumeBugReport()

    private static let comboWindow: TimeInterval = 0.85
    private static let cooldown: TimeInterval = 3.0
    private static let jsProbeTimeout: TimeInterval = 0.45
    private static let origins = [
        "https://huyax.e-tree.su",
        "https://hyax.ru",
        "https://cdn.hyax.ru",
    ]

    private weak var controller: CAPBridgeViewController?
    private weak var toastView: UIView?
    private var volumeObs: NSKeyValueObservation?
    private var started = false
    private var lastVolUpAt: TimeInterval = 0
    private var lastTriggerAt: TimeInterval = 0
    private var ignoreUntil: TimeInterval = 0
    private var sending = false

    private override init() { super.init() }

    func start(controller: CAPBridgeViewController) {
        self.controller = controller
        guard !started else { return }
        started = true

        ignoreUntil = ProcessInfo.processInfo.systemUptime + 1.0
        activateSessionIfIdle()

        volumeObs = AVAudioSession.sharedInstance().observe(\.outputVolume, options: [.old, .new]) { [weak self] _, change in
            guard let oldV = change.oldValue, let newV = change.newValue else { return }
            let delta = newV - oldV
            guard abs(delta) >= 0.001 else { return }
            DispatchQueue.main.async {
                self?.handleVolumeDelta(delta)
            }
        }

        let nc = NotificationCenter.default
        nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in
            // Смена Bluetooth/наушников часто меняет громкость сама — не считаем это комбинацией.
            self?.lastVolUpAt = 0
            self?.ignoreUntil = ProcessInfo.processInfo.systemUptime + 1.0
        }
        nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: raw),
                  type == .ended else { return }
            self?.lastVolUpAt = 0
            self?.ignoreUntil = ProcessInfo.processInfo.systemUptime + 0.8
            self?.activateSessionIfIdle()
        }
        nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.lastVolUpAt = 0
            self?.ignoreUntil = ProcessInfo.processInfo.systemUptime + 0.8
            self?.activateSessionIfIdle()
        }
        nc.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.lastVolUpAt = 0
        }
    }

    /// Активируем .ambient, только если сейчас не идёт звонок или воспроизведение:
    /// без активной аудио-сессии iOS не присылает KVO по outputVolume. Категория
    /// .ambient по умолчанию смешивается с фоновой музыкой других приложений.
    private func activateSessionIfIdle() {
        let session = AVAudioSession.sharedInstance()
        if session.category == .soloAmbient || session.category == .ambient {
            try? session.setCategory(.ambient)
            try? session.setActive(true)
        }
    }

    private func handleVolumeDelta(_ delta: Float) {
        guard UIApplication.shared.applicationState == .active else { return }
        let now = ProcessInfo.processInfo.systemUptime
        guard now >= ignoreUntil else { return }

        if delta > 0 {
            lastVolUpAt = now
            return
        }
        let hit = lastVolUpAt > 0 && (now - lastVolUpAt) <= Self.comboWindow
        lastVolUpAt = 0
        if hit && !sending && (now - lastTriggerAt) >= Self.cooldown {
            lastTriggerAt = now
            trigger()
        }
    }

    private func trigger() {
        sending = true
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()

        let currentUrl = controller?.webView?.url?.absoluteString
        guard let webView = controller?.webView else {
            sendInBackground(liveLog: nil, liveRoute: nil, liveVersion: nil, liveBuild: nil, webUnresponsive: true, currentUrl: currentUrl)
            return
        }

        var handled = false
        let timeout = DispatchWorkItem { [weak self] in
            guard !handled else { return }
            handled = true
            self?.sendInBackground(liveLog: nil, liveRoute: nil, liveVersion: nil, liveBuild: nil, webUnresponsive: true, currentUrl: currentUrl)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.jsProbeTimeout, execute: timeout)

        webView.evaluateJavaScript("window.__hyaxGrabLog ? window.__hyaxGrabLog() : ''") { [weak self] result, error in
            guard !handled else { return }
            handled = true
            timeout.cancel()
            var liveLog: String?
            var liveRoute: String?
            var liveVersion: String?
            var liveBuild: String?
            if error == nil, let str = result as? String, !str.isEmpty,
               let data = str.data(using: .utf8),
               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                liveLog = obj["log"] as? String
                liveRoute = obj["route"] as? String
                liveVersion = obj["appVersion"] as? String
                liveBuild = obj["appBuild"] as? String
            }
            self?.sendInBackground(
                liveLog: liveLog,
                liveRoute: liveRoute,
                liveVersion: liveVersion,
                liveBuild: liveBuild,
                webUnresponsive: error != nil,
                currentUrl: currentUrl
            )
        }
    }

    private func activeWindow() -> UIWindow? {
        if let w = controller?.view.window { return w }
        return UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow })
    }

    private func sendInBackground(
        liveLog: String?,
        liveRoute: String?,
        liveVersion: String?,
        liveBuild: String?,
        webUnresponsive: Bool,
        currentUrl: String?
    ) {
        let screen = controller?.view.window?.screen ?? UIScreen.main
        let bounds = screen.bounds
        let scale = screen.scale
        let screenDesc = "\(Int(bounds.width))×\(Int(bounds.height)) @\(Int(scale))"
        let deviceDesc = "\(Self.deviceIdentifier(fallback: UIDevice.current.model)) (iOS \(UIDevice.current.systemVersion))"

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let err = Self.upload(
                liveLog: liveLog,
                liveRoute: liveRoute,
                liveVersion: liveVersion,
                liveBuild: liveBuild,
                webUnresponsive: webUnresponsive,
                currentUrl: currentUrl,
                screenDesc: screenDesc,
                deviceDesc: deviceDesc
            )
            DispatchQueue.main.async {
                guard let self else { return }
                self.sending = false
                self.lastTriggerAt = ProcessInfo.processInfo.systemUptime
                UINotificationFeedbackGenerator().notificationOccurred(err == nil ? .success : .error)
                self.showToast(error: err)
            }
        }
    }

    /// Лёгкая неблокирующая плашка вверху экрана (без модалок и перехвата касаний).
    private func showToast(error: String?) {
        guard let window = activeWindow() else { return }
        toastView?.removeFromSuperview()

        let text = error == nil
            ? AppLang.t("bug.sent", "Отчёт отправлен, спасибо!")
            : AppLang.t("bug.failed", "Не удалось отправить отчёт")

        let pill = UIView()
        pill.isUserInteractionEnabled = false
        pill.backgroundColor = error == nil
            ? UIColor(white: 0.12, alpha: 0.92)
            : UIColor(red: 0.65, green: 0.14, blue: 0.14, alpha: 0.94)
        pill.layer.cornerRadius = 18
        pill.layer.shadowColor = UIColor.black.cgColor
        pill.layer.shadowOpacity = 0.25
        pill.layer.shadowRadius = 8
        pill.layer.shadowOffset = CGSize(width: 0, height: 3)
        pill.alpha = 0
        pill.translatesAutoresizingMaskIntoConstraints = false

        let label = UILabel()
        label.text = text
        label.textColor = .white
        label.font = .systemFont(ofSize: 13, weight: .semibold)
        label.numberOfLines = 2
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false

        pill.addSubview(label)
        window.addSubview(pill)
        toastView = pill

        NSLayoutConstraint.activate([
            label.topAnchor.constraint(equalTo: pill.topAnchor, constant: 9),
            label.bottomAnchor.constraint(equalTo: pill.bottomAnchor, constant: -9),
            label.leadingAnchor.constraint(equalTo: pill.leadingAnchor, constant: 16),
            label.trailingAnchor.constraint(equalTo: pill.trailingAnchor, constant: -16),
            pill.centerXAnchor.constraint(equalTo: window.centerXAnchor),
            pill.topAnchor.constraint(equalTo: window.safeAreaLayoutGuide.topAnchor, constant: 10),
            pill.widthAnchor.constraint(lessThanOrEqualTo: window.widthAnchor, constant: -32),
        ])

        UIView.animate(withDuration: 0.2) {
            pill.alpha = 1
        } completion: { _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) { [weak pill] in
                guard let pill else { return }
                UIView.animate(withDuration: 0.28, animations: {
                    pill.alpha = 0
                }, completion: { _ in
                    pill.removeFromSuperview()
                })
            }
        }
    }

    private static func upload(
        liveLog: String?,
        liveRoute: String?,
        liveVersion: String?,
        liveBuild: String?,
        webUnresponsive: Bool,
        currentUrl: String?,
        screenDesc: String,
        deviceDesc: String
    ) -> String? {
        let snap = WebDiag.readSnapshot()
        let metaSnap = snap.meta
        var access = (metaSnap["accessToken"] as? String) ?? ""
        let refresh = (metaSnap["refreshToken"] as? String) ?? ""
        let jsVersion = (liveVersion?.isEmpty == false ? liveVersion : nil) ?? (metaSnap["appVersion"] as? String) ?? ""
        let jsBuild = (liveBuild?.isEmpty == false ? liveBuild : nil) ?? (metaSnap["appBuild"] as? String) ?? ""
        let route = (liveRoute?.isEmpty == false ? liveRoute : nil) ?? (metaSnap["route"] as? String) ?? ""
        let updatedAt = (metaSnap["updatedAt"] as? TimeInterval) ?? 0

        let info = Bundle.main.infoDictionary
        let nativeVersion = (info?["CFBundleShortVersionString"] as? String) ?? "?"
        let nativeBuild = (info?["CFBundleVersion"] as? String) ?? "?"
        let appVersion = !jsVersion.isEmpty ? jsVersion : nativeVersion
        let appBuild = !jsBuild.isEmpty ? jsBuild : nativeBuild

        var logParts: [String] = []
        if let liveLog, !liveLog.isEmpty {
            logParts.append("=== журнал страницы (живой) ===\n\(liveLog)")
        } else if !snap.log.isEmpty {
            logParts.append("=== журнал страницы (последний сохранённый) ===\n\(snap.log)")
        }
        var diagLines: [String] = [
            "=== нативная диагностика iOS (кнопки громкости ↑↓, фон) ===",
            "time=\(ISO8601DateFormatter().string(from: Date()))",
            "webUnresponsive=\(webUnresponsive)",
            "device=\(deviceDesc)",
            "thermal=\(WebDiag.thermalName())",
            "lowPower=\(ProcessInfo.processInfo.isLowPowerModeEnabled)",
            "memWarnings60s=\(WebDiag.recentMemoryWarningsCount())",
        ]
        if #available(iOS 13.0, *) {
            diagLines.append("availMB=\(Int(os_proc_available_memory() / 1_048_576))")
        }
        if let currentUrl { diagLines.append("webUrl=\(currentUrl)") }
        if !route.isEmpty { diagLines.append("lastRoute=\(route)") }
        if updatedAt > 0 { diagLines.append("snapshotAgeSec=\(max(0, Int(Date().timeIntervalSince1970 - updatedAt)))") }
        let pending = WebDiag.peek()
        if !pending.isEmpty,
           let d = try? JSONSerialization.data(withJSONObject: pending),
           let s = String(data: d, encoding: .utf8) {
            diagLines.append("webdiag=\(s)")
        }
        logParts.append(diagLines.joined(separator: "\n"))
        let fullLog = logParts.joined(separator: "\n\n")

        let description = webUnresponsive
            ? "Отчёт по кнопкам громкости (↑↓): экран WYX не отвечал (фоновая отправка iOS)"
            : "Отчёт по кнопкам громкости (↑↓): фоновая отправка iOS"

        var metaObj: [String: Any] = [
            "platform": "ios",
            "via": "volume-combo-silent",
            "hotkey": true,
            "web_unresponsive": webUnresponsive,
            "app_version": appVersion,
            "app_build": appBuild,
            "native_build": nativeBuild,
            "device": deviceDesc,
            "screen": screenDesc,
        ]
        if !route.isEmpty { metaObj["route"] = route }
        if let currentUrl { metaObj["web_url"] = currentUrl }
        let metaJson = (try? JSONSerialization.data(withJSONObject: metaObj)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"

        var needRefresh = (access.isEmpty || isJwtExpired(access)) && !refresh.isEmpty
        var lastErr = "network"

        for origin in origins {
            if needRefresh, let fresh = refreshAccessToken(origin: origin, refresh: refresh), !fresh.isEmpty {
                access = fresh
                needRefresh = false
                WebDiag.saveRefreshedAccessToken(fresh)
            }
            let (status, err) = postMultipart(
                endpoint: "\(origin)/api/bugreports/",
                token: access,
                description: description,
                log: fullLog,
                metaJson: metaJson
            )
            if let status {
                if (200..<300).contains(status) { return nil }
                lastErr = "HTTP \(status)"
                if (400..<500).contains(status) && status != 408 && status != 429 { break }
            } else if let err {
                lastErr = err
            }
        }
        return lastErr
    }

    private static func isJwtExpired(_ jwt: String) -> Bool {
        let parts = jwt.split(separator: ".")
        guard parts.count >= 2 else { return true }
        var b64 = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let rem = b64.count % 4
        if rem > 0 { b64 += String(repeating: "=", count: 4 - rem) }
        guard let data = Data(base64Encoded: b64),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let exp = json["exp"] as? TimeInterval else { return true }
        return exp <= Date().timeIntervalSince1970 + 30
    }

    private static func refreshAccessToken(origin: String, refresh: String) -> String? {
        guard let url = URL(string: "\(origin)/api/token/refresh/"),
              let body = try? JSONSerialization.data(withJSONObject: ["refresh": refresh]) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 12
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = body

        var result: String?
        let sem = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: req) { data, resp, _ in
            defer { sem.signal() }
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200,
                  let data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            result = json["access"] as? String
        }.resume()
        _ = sem.wait(timeout: .now() + 14)
        return result
    }

    private static func postMultipart(
        endpoint: String,
        token: String,
        description: String,
        log: String,
        metaJson: String
    ) -> (Int?, String?) {
        guard let url = URL(string: endpoint) else { return (nil, "bad url") }
        let boundary = "----WyxNativeBug\(UUID().uuidString.replacingOccurrences(of: "-", with: ""))"
        var body = Data()
        func appendField(_ name: String, _ value: String) {
            body.append(Data("--\(boundary)\r\n".utf8))
            body.append(Data("Content-Disposition: form-data; name=\"\(name)\"\r\n".utf8))
            body.append(Data("Content-Type: text/plain; charset=utf-8\r\n\r\n".utf8))
            body.append(Data(value.utf8))
            body.append(Data("\r\n".utf8))
        }
        appendField("description", description)
        appendField("log", log)
        appendField("meta", metaJson)
        body.append(Data("--\(boundary)--\r\n".utf8))

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 25
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        if !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        req.httpBody = body

        var statusCode: Int?
        var errMsg: String?
        let sem = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: req) { _, resp, error in
            defer { sem.signal() }
            if let http = resp as? HTTPURLResponse {
                statusCode = http.statusCode
            } else if let error {
                errMsg = error.localizedDescription
            }
        }.resume()
        _ = sem.wait(timeout: .now() + 27)
        return (statusCode, errMsg)
    }

    private static func deviceIdentifier(fallback: String) -> String {
        var sys = utsname()
        uname(&sys)
        let id = withUnsafePointer(to: &sys.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(validatingUTF8: $0) }
        }
        return id ?? fallback
    }
}

/// `take` — записи о гибели WebView с прошлого раза (и стереть их).
/// `syncSnapshot` — сохранить журнал и токены для аварийного отчёта по кнопкам громкости ↑→↓.
@objc(WebDiagPlugin)
public class WebDiagPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WebDiagPlugin"
    public let jsName = "WebDiag"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "take", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncSnapshot", returnType: CAPPluginReturnPromise),
    ]

    @objc func take(_ call: CAPPluginCall) {
        call.resolve(["items": WebDiag.take()])
    }

    @objc func syncSnapshot(_ call: CAPPluginCall) {
        WebDiag.saveSnapshot(
            log: call.getString("log"),
            accessToken: call.getString("accessToken"),
            refreshToken: call.getString("refreshToken"),
            appVersion: call.getString("appVersion"),
            appBuild: call.getString("appBuild"),
            route: call.getString("route")
        )
        call.resolve()
    }
}
