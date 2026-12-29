import SwiftUI

extension View {
    /// Puts the logo and name at the leading edge of a main screen's top bar.
    func brandedTopBar() -> some View {
        toolbar {
            if #available(iOS 26.0, *) {
                // Otherwise iOS draws it inside a glass button.
                ToolbarItem(placement: .topBarLeading) { BrandMark() }
                    .sharedBackgroundVisibility(.hidden)
            } else {
                ToolbarItem(placement: .topBarLeading) { BrandMark() }
            }
        }
    }
}

private struct BrandMark: View {
    var body: some View {
        HStack(spacing: 8) {
            Mascot(size: 30)
            Text("Cuttlepost")
                .font(Theme.display(18, .bold))
                .foregroundStyle(Theme.textPrimary)
        }
        .fixedSize()
        .accessibilityElement(children: .combine)
    }
}
