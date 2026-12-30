import SwiftUI

/// The opening screen: the record of the app icon comes up like the sun
/// behind the mountains. iOS shows plain `OpeningBlue` while the app loads
/// (`UILaunchScreen`), so this picks up on the same colour.
struct OpeningView: View {
    /// How long it stays, from the first frame to the start of the fade.
    static let duration: Duration = .milliseconds(1_300)

    /// UI tests start at the first screen, unless they ask for the opening.
    static var isShownAtLaunch: Bool {
        let arguments = ProcessInfo.processInfo.arguments
        return !arguments.contains("UITesting") || arguments.contains("ShowOpening")
    }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isUp = false

    private static let sky = Color("OpeningBlue")
    private static let artwork = CGSize(width: 390, height: 844)

    var body: some View {
        GeometryReader { proxy in
            let scale = max(proxy.size.width / Self.artwork.width, proxy.size.height / Self.artwork.height)
            ZStack {
                Self.sky
                ZStack {
                    RecordSun(gap: Self.sky)
                        .frame(width: 310, height: 310)
                        .position(x: 195, y: 452)
                        .offset(y: isUp || reduceMotion ? 0 : 230)
                    ridge([(0, 612), (92, 540), (150, 582), (262, 494), (390, 590)])
                        .fill(Color(trailHex: 0x33505F))
                    ridge([(0, 690), (70, 640), (190, 716), (300, 632), (390, 694)])
                        .fill(AppTheme.text)
                    Text(verbatim: "Groove")
                        .font(Font(TrailFont.uiFont(size: 84, weight: .bold)))
                        .foregroundStyle(.white)
                        .fixedSize()
                        .position(x: 195, y: 170)
                }
                .frame(width: Self.artwork.width, height: Self.artwork.height)
                .scaleEffect(scale)
                .frame(width: proxy.size.width, height: proxy.size.height)
            }
        }
        .ignoresSafeArea()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Groove")
        .accessibilityIdentifier("opening-screen")
        .onAppear {
            withAnimation(.easeOut(duration: 0.8)) { isUp = true }
        }
    }

    private func ridge(_ points: [(CGFloat, CGFloat)]) -> Path {
        Path { path in
            path.addLines(points.map { CGPoint(x: $0.0, y: $0.1) })
            path.addLine(to: CGPoint(x: Self.artwork.width, y: Self.artwork.height))
            path.addLine(to: CGPoint(x: 0, y: Self.artwork.height))
            path.closeSubpath()
        }
    }
}

/// The record from the app icon, in the icon's proportions.
private struct RecordSun: View {
    var gap: Color

    var body: some View {
        GeometryReader { proxy in
            let unit = proxy.size.width / 660
            ZStack {
                Circle().fill(AppTheme.sign)
                ForEach([264, 191, 118], id: \.self) { radius in
                    Circle()
                        .stroke(gap, lineWidth: 25 * unit)
                        .frame(width: CGFloat(radius) * 2 * unit)
                }
                Circle().fill(gap).frame(width: 64 * unit)
            }
        }
    }
}
