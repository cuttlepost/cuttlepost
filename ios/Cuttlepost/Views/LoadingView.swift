import SwiftUI

/// The mascot looking around above a moving bar, for a screen with nothing to show yet.
struct LoadingView: View {
    private let size: CGFloat
    private let launching: Bool
    @State private var visible: Bool

    /// `launching` shows it at once and makes the mascot pop up. Elsewhere it waits a
    /// moment, so a quick load doesn't flash.
    init(size: CGFloat = 96, launching: Bool = false) {
        self.size = size
        self.launching = launching
        _visible = State(initialValue: launching)
    }

    var body: some View {
        VStack(spacing: 16) {
            Mascot(size: size, mood: .loading, peeks: launching)
            LoadingBar()
            Text("Loading…")
                .font(Theme.body(15, .medium))
                .foregroundStyle(Theme.textSecondary)
        }
        .padding()
        .opacity(visible ? 1 : 0)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading")
        .task {
            guard !visible, (try? await Task.sleep(for: .seconds(0.3))) != nil else { return }
            withAnimation(.easeOut(duration: 0.15)) { visible = true }
        }
    }
}

/// An amber segment sliding along a track. With Reduce Motion on, it fades instead.
struct LoadingBar: View {
    private static let track: CGFloat = 140
    private static let segment: CGFloat = 52

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var moved = false

    var body: some View {
        Capsule()
            .fill(Theme.surface3)
            .frame(width: Self.track, height: 5)
            .overlay(alignment: .leading) {
                Capsule()
                    .fill(Theme.accent)
                    .frame(width: reduceMotion ? Self.track : Self.segment)
                    .offset(x: moved && !reduceMotion ? Self.track - Self.segment : 0)
                    .opacity(moved && reduceMotion ? 0.35 : 1)
                    .animation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true), value: moved)
            }
            .onAppear { moved = true }
            .accessibilityHidden(true)
    }
}
