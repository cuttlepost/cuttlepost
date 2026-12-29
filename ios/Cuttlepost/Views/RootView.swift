import SwiftUI

struct RootView: View {
    private enum Screen { case launching, login, mfa, main }

    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var winking = false

    private var screen: Screen {
        switch app.phase {
        case .loggedOut: app.restoring ? .launching : .login
        case .awaitingMFA: .mfa
        case .loggedIn: .main
        }
    }

    var body: some View {
        Group {
            switch screen {
            case .launching:
                LoadingView(size: 120, launching: true)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.canvas.ignoresSafeArea())
            case .login:
                LoginView()
            case .mfa:
                MFAView()
            case .main:
                MainTabView()
            }
        }
        // Covers the aliases while they load, so the wink adds no waiting of its own.
        .overlay {
            if winking {
                Mascot(size: 120, mood: .wink)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.canvas.ignoresSafeArea())
                    .transition(.opacity)
            }
        }
        .onChange(of: screen) { old, new in
            // A restored session goes straight to the aliases.
            winking = new == .main && old != .launching && !reduceMotion
        }
        .task(id: winking) {
            guard winking, (try? await Task.sleep(for: .seconds(0.8))) != nil else { return }
            withAnimation(.easeOut(duration: 0.2)) { winking = false }
        }
    }
}
