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
        guard let icons = Bundle.main.infoDictionary?["CFBundleIcons"] as? [String: Any],
              let alt = icons["CFBundleAlternateIcons"] as? [String: Any] else {
            return []
        }
        return alt.keys.sorted()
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

        DispatchQueue.main.async {
            guard UIApplication.shared.supportsAlternateIcons else {
                call.reject("Alternate icons not supported (declared=\(declared))")
                return
            }
            UIApplication.shared.setAlternateIconName(targetName) { error in
                if let error = error {
                    let nsErr = error as NSError
                    call.reject("[\(nsErr.domain):\(nsErr.code)] \(nsErr.localizedDescription) (target=\(targetName ?? "default"), declared=\(declared))")
                } else {
                    call.resolve([
                        "value": targetName as Any,
                    ])
                }
            }
        }
    }
}
