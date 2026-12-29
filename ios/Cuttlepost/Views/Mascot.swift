import SwiftUI

/// The cuttlefish from the logo, drawn in code so it can move.
/// The shapes match `peeking()` in `website/scripts/icons.mjs`; change both together.
struct Mascot: View {
    enum Mood {
        case still
        /// Blinks every few seconds.
        case idle
        /// Eyes shut, for while a passphrase is typed.
        case shy
        case wink
        /// Looks from side to side.
        case loading
    }

    private struct Trigger: Equatable {
        let mood: Mood
        let reduceMotion: Bool
    }

    private let size: CGFloat
    private let mood: Mood
    @State private var pose: MascotPose
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// `peeks` makes it pop up from behind the letter when it first appears.
    init(size: CGFloat, mood: Mood = .still, peeks: Bool = false) {
        self.size = size
        self.mood = mood
        _pose = State(initialValue: peeks ? .hidden : .rest)
    }

    var body: some View {
        MascotDrawing(pose: pose)
            // Room for the hop and the spring, without taking up more layout space.
            .frame(width: size * MascotDrawing.canvasScale, height: size * MascotDrawing.canvasScale)
            .padding(-size * (MascotDrawing.canvasScale - 1) / 2)
            .accessibilityHidden(true)
            .task(id: Trigger(mood: mood, reduceMotion: reduceMotion)) { try? await act() }
    }

    private func act() async throws {
        var target = MascotPose.rest
        if mood == .shy { target.leftEye = 0; target.rightEye = 0 }

        if reduceMotion {
            if mood == .wink { target.rightEye = 0 }
            pose = target
            return
        }
        if pose.rise < 1 { try await peek() }
        withAnimation(.easeOut(duration: 0.18)) { pose = target }

        switch mood {
        case .still, .shy:
            break
        case .idle:
            while true {
                try await Task.sleep(for: .seconds(.random(in: 2.5...4.5)))
                try await blink()
            }
        case .wink:
            withAnimation(.spring(duration: 0.3, bounce: 0.4)) { pose.rightEye = 0; pose.hop = 1 }
            try await Task.sleep(for: .seconds(0.45))
            withAnimation(.easeOut(duration: 0.2)) { pose.rightEye = 1; pose.hop = 0 }
        case .loading:
            while true {
                for side in [1.0, -1.0, 1.0, -1.0] {
                    withAnimation(.easeInOut(duration: 0.6)) { pose.gaze = side; pose.ripple = side }
                    try await Task.sleep(for: .seconds(0.7))
                }
                try await blink()
            }
        }
    }

    private func peek() async throws {
        try await Task.sleep(for: .seconds(0.1))
        withAnimation(.spring(duration: 0.5, bounce: 0.3)) { pose.rise = 1 }
        try await Task.sleep(for: .seconds(0.25))
        withAnimation(.easeOut(duration: 0.15)) { pose.arms = 1 }
        try await Task.sleep(for: .seconds(0.25))
    }

    private func blink() async throws {
        withAnimation(.easeIn(duration: 0.08)) { pose.leftEye = 0; pose.rightEye = 0 }
        try await Task.sleep(for: .seconds(0.12))
        withAnimation(.easeOut(duration: 0.12)) { pose.leftEye = 1; pose.rightEye = 1 }
    }
}

/// Everything about the mascot that moves, as one value SwiftUI can animate.
struct MascotPose: VectorArithmetic {
    private var values: SIMD8<Double>

    /// 0 is hidden behind the letter, 1 is up.
    var rise: Double { get { values[0] } set { values[0] = newValue } }
    var arms: Double { get { values[1] } set { values[1] = newValue } }
    /// 0 is shut, 1 is open.
    var leftEye: Double { get { values[2] } set { values[2] = newValue } }
    var rightEye: Double { get { values[3] } set { values[3] = newValue } }
    /// -1 looks left, 1 looks right.
    var gaze: Double { get { values[4] } set { values[4] = newValue } }
    var ripple: Double { get { values[5] } set { values[5] = newValue } }
    var hop: Double { get { values[6] } set { values[6] = newValue } }

    static let zero = MascotPose(values: .zero)
    static let rest = MascotPose(values: [1, 1, 1, 1, 0, 0, 0, 0])
    static let hidden = MascotPose(values: [0, 0, 1, 1, 0, 0, 0, 0])

    static func + (a: Self, b: Self) -> Self { MascotPose(values: a.values + b.values) }
    static func - (a: Self, b: Self) -> Self { MascotPose(values: a.values - b.values) }
    mutating func scale(by factor: Double) { values *= factor }
    var magnitudeSquared: Double { (values * values).sum() }
}

/// One frame of the mascot, on the logo's 100 by 100 grid.
struct MascotDrawing: View, Animatable {
    static let canvasScale: CGFloat = 1.2

    var pose: MascotPose

    var animatableData: MascotPose {
        get { pose }
        set { pose = newValue }
    }

    private static let ink = Color(hex: 0x1a1205)
    private static let cream = Color(hex: 0xfff8e6)
    private static let fin = Color(hex: 0xffd566)
    private static let flap = Color(hex: 0xe09600)

    var body: some View {
        Canvas { context, size in
            var context = context
            let unit = size.width / Self.canvasScale / 100
            let margin = size.width * (1 - 1 / Self.canvasScale) / 2
            context.translateBy(x: margin, y: margin)
            context.scaleBy(x: unit, y: unit)

            // The hop leans around the bottom of the letter.
            context.translateBy(x: 50, y: 95 - 6 * pose.hop)
            context.rotate(by: .degrees(4 * pose.hop))
            context.translateBy(x: -50, y: -95)

            drawBody(in: context)
            drawLetter(in: context)
        }
    }

    private func drawBody(in context: GraphicsContext) {
        var fish = context
        // Below this line it would show under the letter.
        fish.clip(to: Path(CGRect(x: -20, y: -30, width: 140, height: 110)))
        fish.translateBy(x: 0, y: 66 * (1 - pose.rise))

        var frill = fish
        frill.translateBy(x: 50, y: 42)
        frill.scaleBy(x: 1 + 0.045 * pose.ripple, y: 1 - 0.035 * pose.ripple)
        frill.translateBy(x: -50, y: -42)
        frill.fill(Self.frillPath, with: .color(Self.fin))

        fish.fill(Self.bodyPath, with: .color(Theme.accent))
        var skin = fish
        skin.clip(to: Self.bodyPath)
        skin.fill(Self.flapPath, with: .color(Self.flap))

        drawEye(x: 33.5, open: pose.leftEye, in: fish)
        drawEye(x: 66.5, open: pose.rightEye, in: fish)
    }

    private func drawEye(x: Double, open: Double, in context: GraphicsContext) {
        let open = min(max(open, 0), 1)
        if open > 0.05 {
            var eye = context
            eye.translateBy(x: x, y: 45)
            eye.scaleBy(x: 1, y: open)
            eye.fill(Path(ellipseIn: CGRect(x: -13, y: -13, width: 26, height: 26)), with: .color(Self.cream))
            eye.translateBy(x: 4 * pose.gaze, y: 0)
            eye.stroke(Self.pupilPath, with: .color(Self.ink), style: Self.line(4.7))
        }
        if open < 0.3 {
            var lid = context
            lid.opacity = 1 - open / 0.3
            lid.translateBy(x: x, y: 45)
            lid.stroke(Self.lidPath, with: .color(Self.ink), style: Self.line(4.7))
        }
    }

    private func drawLetter(in context: GraphicsContext) {
        let letter = Path(roundedRect: CGRect(x: 8, y: 62, width: 84, height: 33), cornerRadius: 7, style: .circular)
        context.fill(letter, with: .color(Self.cream))
        context.stroke(letter, with: .color(Theme.canvas), style: Self.line(4))
        context.stroke(Self.foldPath, with: .color(Theme.canvas), style: Self.line(4))

        var arms = context
        arms.opacity = min(max(pose.arms, 0), 1)
        arms.translateBy(x: 0, y: 7 * (1 - pose.arms))
        arms.stroke(Self.armsPath, with: .color(Theme.accent), style: Self.line(10))
    }

    // MARK: - Shapes

    private static func line(_ width: CGFloat) -> StrokeStyle {
        StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round)
    }

    private static func point(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: x, y: y) }

    private static let frillPath = Path { path in
        for degrees in stride(from: 0.0, to: 360, by: 3) {
            let angle = degrees * .pi / 180
            let wave = 2.6 * sin(angle * 9)
            let next = point(50 + (40 + wave) * cos(angle), 42 + (36 + wave) * sin(angle))
            if degrees == 0 { path.move(to: next) } else { path.addLine(to: next) }
        }
        path.closeSubpath()
    }

    private static let bodyPath = Path { path in
        path.move(to: point(50, 10))
        path.addCurve(to: point(82, 50), control1: point(70, 10), control2: point(82, 28))
        path.addCurve(to: point(76, 70), control1: point(82, 58), control2: point(80, 65))
        path.addLine(to: point(24, 70))
        path.addCurve(to: point(18, 50), control1: point(20, 65), control2: point(18, 58))
        path.addCurve(to: point(50, 10), control1: point(18, 28), control2: point(30, 10))
        path.closeSubpath()
    }

    private static let flapPath = Path { path in
        path.move(to: point(0, 0))
        path.addLine(to: point(100, 0))
        path.addLine(to: point(100, 15))
        path.addLine(to: point(53, 34))
        path.addQuadCurve(to: point(47, 34), control: point(50, 35.5))
        path.addLine(to: point(0, 15))
        path.closeSubpath()
    }

    /// Cuttlefish pupils are shaped like a W. Drawn around the centre of the eye.
    private static let pupilPath = Path { path in
        path.move(to: point(-7.5, -1.4))
        path.addCurve(to: point(0, 0.5), control1: point(-6.9, 6.2), control2: point(-1.9, 6.2))
        path.addCurve(to: point(7.5, -1.4), control1: point(1.9, 6.2), control2: point(6.9, 6.2))
    }

    private static let lidPath = Path { path in
        path.move(to: point(-8, 0))
        path.addQuadCurve(to: point(8, 0), control: point(0, 7))
    }

    private static let foldPath = Path { path in
        path.move(to: point(12, 66))
        path.addLine(to: point(46, 81))
        path.addQuadCurve(to: point(54, 81), control: point(50, 83))
        path.addLine(to: point(88, 66))
    }

    private static let armsPath = Path { path in
        for (x, top, bottom) in [(14.0, 62.0, 68.0), (26, 63, 70), (74, 63, 70), (86, 62, 68)] {
            path.move(to: point(x, top))
            path.addLine(to: point(x, bottom))
        }
    }
}
