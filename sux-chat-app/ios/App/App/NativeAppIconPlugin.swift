import Foundation
import UIKit
import Capacitor

@objc(NativeAppIconPlugin)
public class NativeAppIconPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeAppIconPlugin"
    public let jsName = "NativeAppIcon"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isSupported", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getName", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setIcon", returnType: CAPPluginReturnPromise),
    ]

    private func declaredAlternateIcons() -> [String] {
        var names = Set<String>()
        for key in ["CFBundleIcons", "CFBundleIcons~ipad"] {
            if let icons = Bundle.main.infoDictionary?[key] as? [String: Any],
               let alt = icons["CFBundleAlternateIcons"] as? [String: Any] {
                for k in alt.keys {
                    names.insert(k)
                }
            }
        }
        return names.sorted()
    }

    private func activeSceneStateSummary() -> (isReady: Bool, summary: String) {
        let appState = UIApplication.shared.applicationState.rawValue
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let fg = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else {
            return (appState == UIApplication.State.active.rawValue, "app=\(appState),scene=none")
        }
        let rootVC = fg.windows.first(where: { $0.isKeyWindow })?.rootViewController ?? fg.windows.first?.rootViewController
        let presented = rootVC?.presentedViewController != nil
        let ready = (UIApplication.shared.applicationState == .active) && (fg.activationState == .foregroundActive) && !presented
        return (ready, "app=\(appState),scene=\(fg.activationState.rawValue),presented=\(presented)")
    }

    @objc func isSupported(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve([
                "value": UIApplication.shared.supportsAlternateIcons,
                "declared": self.declaredAlternateIcons(),
                "current": UIApplication.shared.alternateIconName as Any,
            ])
        }
    }

    @objc func getName(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve([
                "value": UIApplication.shared.alternateIconName as Any,
            ])
        }
    }

    @objc func setIcon(_ call: CAPPluginCall) {
        let raw = call.getString("name")
        let targetName: String? = (raw == nil || raw!.isEmpty) ? nil : raw
        let declared = declaredAlternateIcons()

        if let wanted = targetName, !declared.isEmpty, !declared.contains(wanted) {
            call.reject("Icon \(wanted) is not in CFBundleAlternateIcons (declared=\(declared))")
            return
        }

        let retryDelays: [TimeInterval] = [0.25, 0.6, 1.2, 2.0]

        func attempt(_ step: Int) {
            guard UIApplication.shared.supportsAlternateIcons else {
                call.reject("Alternate icons not supported (declared=\(declared))")
                return
            }

            if UIApplication.shared.alternateIconName == targetName {
                call.resolve([
                    "value": targetName as Any,
                ])
                return
            }

            self.bridge?.webView?.endEditing(true)

            let sceneInfo = self.activeSceneStateSummary()
            if !sceneInfo.isReady && step == 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                    attempt(1)
                }
                return
            }

            UIApplication.shared.setAlternateIconName(targetName) { error in
                if let error = error {
                    let nsErr = error as NSError
                    if nsErr.domain == NSPOSIXErrorDomain && nsErr.code == 35 && step < retryDelays.count {
                        let delay = retryDelays[step]
                        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                            attempt(step + 1)
                        }
                        return
                    }
                    let lsFunc = (nsErr.userInfo["_LSFunction"] as? String) ?? ""
                    let lsLine = nsErr.userInfo["_LSLine"].map { "\($0)" } ?? ""
                    let lsTag = lsFunc.isEmpty ? "" : " ls=\(lsFunc):\(lsLine)"
                    let finalScene = self.activeSceneStateSummary().summary
                    call.reject("[\(nsErr.domain):\(nsErr.code)] \(nsErr.localizedDescription)\(lsTag) (\(finalScene), target=\(targetName ?? "default"), declared=\(declared))")
                } else {
                    call.resolve([
                        "value": targetName as Any,
                    ])
                }
            }
        }

        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
            attempt(0)
        }
    }
}
