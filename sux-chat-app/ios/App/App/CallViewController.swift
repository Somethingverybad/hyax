import AVFoundation
import UIKit
import WebKit
import Capacitor

/// Корневой контроллер WebView: регистрирует локальный плагин Voip —
/// плагины вне npm Capacitor сам не находит.
class CallViewController: CAPBridgeViewController {
    /// Выделен ли текст в поле ввода сообщения. Сообщает веб-часть
    /// (ChatWindow, selectionchange) через обработчик hyaxComposeSel.
    fileprivate var composeHasSelection = false {
        didSet {
            guard oldValue != composeHasSelection else { return }
            if #available(iOS 16.0, *) { UIMenuSystem.context.setNeedsRebuild() }
        }
    }

    /// Перехват гибели процесса WebView для диагностики (WebDiagPlugin).
    private var webProcessWatch: WebProcessWatch?

    override open func capacitorDidLoad() {
        // Клавиатура прячется жестом вниз, как в мессенджерах.
        webView?.scrollView.keyboardDismissMode = .interactive
        WebDiag.startObserving()
        VolumeBugReport.shared.start(controller: self)
        if let wv = webView, let original = wv.navigationDelegate as? (NSObject & WKNavigationDelegate) {
            let watch = WebProcessWatch(original)
            webProcessWatch = watch
            wv.navigationDelegate = watch
        }
        bridge?.registerPluginInstance(WebDiagPlugin())
        bridge?.registerPluginInstance(VoipPlugin())
        bridge?.registerPluginInstance(NativeCallPlugin())
        bridge?.registerPluginInstance(PushSecretPlugin())
        bridge?.registerPluginInstance(ChatNotificationsPlugin())
        bridge?.registerPluginInstance(KeyboardSyncPlugin())
        bridge?.registerPluginInstance(ShareInboxPlugin())
        bridge?.registerPluginInstance(NativeLangPlugin())
        bridge?.registerPluginInstance(MusicUploadPlugin())
        bridge?.registerPluginInstance(ScreenAwakePlugin())
        bridge?.registerPluginInstance(CameraFocusPlugin())
        bridge?.registerPluginInstance(NativeSocketPlugin())
        bridge?.registerPluginInstance(NearbyTransportPlugin())
        bridge?.registerPluginInstance(NativeAppIconPlugin())
        // «Ответить» под пушем — перед обработчиком Firebase (PushSecretPlugin.swift).
        if let router = bridge?.notificationRouter { PushReply.install(router) }
        webView?.configuration.userContentController.add(ComposeSelectionHandler(owner: self), name: "hyaxComposeSel")
    }

    /// Пункт «Форматирование» в системном меню выделения (как в Telegram и
    /// «Заметках»): Вырезать · Скопировать · Вставить · Форматирование ›.
    /// Веб-панель над полем здесь не видна — меню iOS ложится ровно на неё.
    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        guard #available(iOS 16.0, *), builder.system == .context, composeHasSelection else { return }
        // Подписи — на языке приложения (AppLang): меню собирается заново
        // при каждом показе, так что смена языка видна сразу.
        let items: [(String, String, String)] = [
            (AppLang.t("format.bold", "Жирный"), "bold", "bold"),
            (AppLang.t("format.italic", "Курсив"), "italic", "italic"),
            (AppLang.t("format.underline", "Подчёркнутый"), "underline", "underline"),
            (AppLang.t("format.strike", "Зачёркнутый"), "strike", "strikethrough"),
            (AppLang.t("format.code", "Моноширинный"), "code", "chevron.left.forwardslash.chevron.right"),
            (AppLang.t("format.spoiler", "Спойлер"), "spoiler", "eye.slash"),
            (AppLang.t("format.zalgo", "Зальго"), "zalgo", "waveform.path"),
            (AppLang.t("format.scramble", "Перемешать буквы"), "scramble", "shuffle"),
        ]
        let actions = items.map { title, type, icon in
            UIAction(title: title, image: UIImage(systemName: icon)) { [weak self] _ in
                self?.applyFormat(type)
            }
        }
        let menu = UIMenu(title: AppLang.t("format.menu", "Форматирование"), image: UIImage(systemName: "textformat"),
                          identifier: UIMenu.Identifier("com.hyax.format"), children: actions)
        if builder.menu(for: .standardEdit) != nil {
            builder.insertSibling(menu, afterMenu: .standardEdit)
        } else {
            builder.insertChild(menu, atEndOfMenu: .root)
        }
    }

    /// Применяет формат к выделению в поле ввода (lib/format.tsx через ChatWindow).
    private func applyFormat(_ type: String) {
        webView?.evaluateJavaScript("window.__hyaxFormat && window.__hyaxFormat('\(type)')", completionHandler: nil)
    }
}

/// Отдельный объект-обработчик: userContentController держит его сильной
/// ссылкой, а контроллер — слабой, без цикла.
private final class ComposeSelectionHandler: NSObject, WKScriptMessageHandler {
    weak var owner: CallViewController?
    init(owner: CallViewController) { self.owner = owner }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.composeHasSelection = (message.body as? NSNumber)?.boolValue ?? false
    }
}

/// Настройка фокуса уже открытой камеры. Не запускает второй AVCaptureSession.
@objc(CameraFocusPlugin)
final class CameraFocusPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "CameraFocusPlugin"
    let jsName = "CameraFocus"
    let pluginMethods = [CAPPluginMethod(name: "focus", returnType: CAPPluginReturnPromise)]
    private let queue = DispatchQueue(label: "wyx.video.focus")

    @objc func focus(_ call: CAPPluginCall) {
        guard let x = call.getDouble("x"), let y = call.getDouble("y"),
              (0...1).contains(x), (0...1).contains(y),
              AVCaptureDevice.authorizationStatus(for: .video) == .authorized else {
            call.resolve(["applied": false])
            return
        }
        let front = call.getBool("front") ?? false
        DispatchQueue.main.async {
            let orientation = self.bridge?.viewController?.view.window?.windowScene?.interfaceOrientation
            // Веб-часть уже сняла зеркало фронтальной камеры и цифровой зум.
            let point: CGPoint
            switch orientation {
            case .landscapeLeft: point = CGPoint(x: 1 - x, y: 1 - y)
            case .landscapeRight: point = CGPoint(x: x, y: y)
            case .portraitUpsideDown: point = CGPoint(x: 1 - y, y: x)
            default: point = CGPoint(x: y, y: 1 - x)
            }
            self.queue.async {
                guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video,
                                                           position: front ? .front : .back),
                      camera.isFocusPointOfInterestSupported,
                      camera.isFocusModeSupported(.continuousAutoFocus) else {
                    call.resolve(["applied": false])
                    return
                }
                do {
                    try camera.lockForConfiguration()
                    defer { camera.unlockForConfiguration() }
                    camera.focusPointOfInterest = point
                    camera.focusMode = .continuousAutoFocus
                    call.resolve(["applied": true])
                } catch {
                    call.resolve(["applied": false])
                }
            }
        }
    }
}
