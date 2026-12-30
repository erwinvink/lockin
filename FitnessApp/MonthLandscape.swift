import SwiftUI

/// A morning in the mountains for every month: its light, its trees, its weather,
/// and somebody out running. It is there for the mood. Nothing in it stands for a
/// number.
struct MonthLandscape: View {
    var look: MonthLook
    /// Without the land and the sun above it, for a strip that only shows the top.
    var isSkyOnly = false

    var body: some View {
        Canvas { context, size in
            var painter = LandscapePainter(look: look, size: size)
            painter.paint(context, isSkyOnly: isSkyOnly)
        }
        .accessibilityHidden(true)
    }
}

/// What a month looks like. Places are fractions of the picture. Colours go from
/// top to bottom, and for the mountains from far to near.
struct MonthLook {
    enum Tree {
        case pine
        case snowyPine
        case leafy
        case bare
    }

    struct Sun {
        var color: UInt32
        var x: CGFloat
        var y: CGFloat
        var radius: CGFloat
    }

    struct Cloud {
        var x: CGFloat
        var y: CGFloat
        var width: CGFloat
        var color: UInt32
        var opacity: Double
    }

    /// The same seed always draws the same mountains and trees.
    var seed: UInt64
    var sky: [UInt32]
    /// Nil when it is behind the clouds.
    var sun: Sun?
    var sunnySides: [UInt32]
    var shadySides: [UInt32]
    var haze: UInt32
    var hazeOpacity = 0.45
    var hill: [UInt32]
    var climbsToTheRight = true
    var tree: Tree
    var treeColors: [UInt32]
    /// Where the big mountain stands.
    var summit: CGPoint
    var clouds: [Cloud] = []
    var fog = 0.0
    var snowflakes = 0
    var raindrops = 0
    var stars = 0
    /// Leaves or blossom in the air.
    var leaves: [UInt32] = []
    var hasRainbow = false
    /// Where the birds fly.
    var birds: CGPoint?
    var isWheatField = false

    /// Goes on under the picture when the page is pulled down.
    var ground: Color { Color(trailHex: hill[hill.count - 1]) }
    fileprivate var runnerX: CGFloat { climbsToTheRight ? 0.70 : 0.30 }

    /// 1 is January.
    static func of(month: Int) -> MonthLook { year[(month - 1) % year.count] }

    private static let year = [january, february, march, april, may, june, july, august, september, october, november, december]

    private static let january = MonthLook(
        seed: 11, sky: [0x1D4A78, 0x5188B9, 0xBBD9EA, 0xEDF5F8], sun: Sun(color: 0xFFFFFF, x: 0.90, y: 0.46, radius: 13),
        sunnySides: [0xD5E3EE, 0xE9F2F8, 0xFFFFFF], shadySides: [0xA9C3DA, 0x8FB2D2, 0x6F9AC4], haze: 0xEDF5F8,
        hill: [0xF6FAFD, 0xC5D8E8], climbsToTheRight: false, tree: .snowyPine, treeColors: [0x2B5674, 0x1E4562],
        summit: CGPoint(x: 0.66, y: 0.42), snowflakes: 26
    )
    private static let february = MonthLook(
        seed: 5, sky: [0x465B73, 0x6A8097, 0xB4C3D0, 0xDCE4EA],
        sunnySides: [0xC3CFDA, 0xD3DDE6, 0xEEF3F7], shadySides: [0xA3B3C3, 0x8A9EB3, 0x6F87A1], haze: 0xE3E9EE, hazeOpacity: 0.6,
        hill: [0xF3F7FA, 0xC3D0DC], tree: .snowyPine, treeColors: [0x3D566D, 0x2E465C],
        summit: CGPoint(x: 0.34, y: 0.45),
        clouds: [Cloud(x: 0.2, y: 0.13, width: 230, color: 0xDDE5EC, opacity: 0.35), Cloud(x: 0.85, y: 0.2, width: 260, color: 0xDDE5EC, opacity: 0.35)],
        fog: 0.35, snowflakes: 210
    )
    private static let march = MonthLook(
        seed: 19, sky: [0x2B5B83, 0x4A88AC, 0xC9DFDD, 0xF1EFD6], sun: Sun(color: 0xFFFBE6, x: 0.80, y: 0.45, radius: 15),
        sunnySides: [0xC9D6DC, 0xD6DDD2, 0xF7F8F4], shadySides: [0x9FB5C2, 0x8CA5A3, 0x6E8D97], haze: 0xF1EFD6,
        hill: [0x9BA45A, 0x5F6D38], tree: .bare, treeColors: [0x4E4A36, 0x3D3B2C],
        summit: CGPoint(x: 0.24, y: 0.44),
        clouds: [Cloud(x: 0.52, y: 0.16, width: 150, color: 0xFFFFFF, opacity: 0.55), Cloud(x: 0.55, y: 0.52, width: 100, color: 0xFFFFFF, opacity: 0.6)],
        birds: CGPoint(x: 0.64, y: 0.43)
    )
    private static let april = MonthLook(
        seed: 21, sky: [0x37566F, 0x5984A0, 0xB5D0CF, 0xE9F0D8],
        sunnySides: [0xB9CBD2, 0xBFD4B6, 0xEFF3E9], shadySides: [0x8EA9BA, 0x7B9F8E, 0x5F8790], haze: 0xE9F0D8,
        hill: [0x74AE4C, 0x3C7A3C], climbsToTheRight: false, tree: .leafy, treeColors: [0x8CC152, 0x6BA544, 0x4F8F3E],
        summit: CGPoint(x: 0.62, y: 0.46),
        clouds: [Cloud(x: 0.88, y: 0.16, width: 250, color: 0xE6EDF2, opacity: 0.3), Cloud(x: 0.45, y: 0.07, width: 240, color: 0xD5E0E8, opacity: 0.25)],
        raindrops: 120, hasRainbow: true
    )
    private static let may = MonthLook(
        seed: 33, sky: [0x1B65A4, 0x3989C4, 0xC3E6EE, 0xF6F8E2], sun: Sun(color: 0xFFFDEB, x: 0.78, y: 0.42, radius: 16),
        sunnySides: [0xC6DAE2, 0xBFDBAA, 0xF1F5EA], shadySides: [0x96B8CB, 0x82AE90, 0x5E94A0], haze: 0xF2F8E4,
        hill: [0x7CC24F, 0x3E8A3F], tree: .leafy, treeColors: [0xF6B7CB, 0xF19DB9, 0xFBD3DF],
        summit: CGPoint(x: 0.36, y: 0.45),
        clouds: [Cloud(x: 0.56, y: 0.15, width: 150, color: 0xFFFFFF, opacity: 0.65)],
        leaves: [0xF6B7CB, 0xFBD3DF, 0xF19DB9], birds: CGPoint(x: 0.67, y: 0.44)
    )
    private static let june = MonthLook(
        seed: 44, sky: [0x115E93, 0x2189B5, 0xB4E3DC, 0xFFF3C4], sun: Sun(color: 0xFFFAE0, x: 0.90, y: 0.45, radius: 18),
        sunnySides: [0xBFD4D2, 0xC4DB9A, 0xEAF0D0], shadySides: [0x86B0BB, 0x66A383, 0x44868C], haze: 0xFFF3C4,
        hill: [0x5DB04A, 0x2A7A3E], climbsToTheRight: false, tree: .leafy, treeColors: [0x3E9147, 0x2F7D3F, 0x59A84F],
        summit: CGPoint(x: 0.70, y: 0.44),
        clouds: [Cloud(x: 0.52, y: 0.17, width: 170, color: 0xFFFFFF, opacity: 0.6)],
        birds: CGPoint(x: 0.50, y: 0.46)
    )
    private static let july = MonthLook(
        seed: 40, sky: [0x0E4F86, 0x2387B8, 0xA6DDD2, 0xFFE59A], sun: Sun(color: 0xFFF6CF, x: 0.82, y: 0.48, radius: 22),
        sunnySides: [0xCFC79D, 0xDCC981, 0xF4E1A4], shadySides: [0x7FA8AC, 0x5C9288, 0x3F7A7E], haze: 0xFFE59A,
        hill: [0x4FA24A, 0x226B3C], tree: .pine, treeColors: [0x1C6340, 0x145136],
        summit: CGPoint(x: 0.22, y: 0.46)
    )
    private static let august = MonthLook(
        seed: 52, sky: [0x1F4E80, 0x4382B0, 0xF3D79B, 0xFFC97A], sun: Sun(color: 0xFFF1C2, x: 0.86, y: 0.46, radius: 20),
        sunnySides: [0xD2BC98, 0xDDB878, 0xF5D79A], shadySides: [0x93A0A6, 0x7D9082, 0x5E7C80], haze: 0xFFD795,
        hill: [0xE9B949, 0xB67B25], climbsToTheRight: false, tree: .leafy, treeColors: [0x5E8A3C, 0x4B7433, 0x7A9C45],
        summit: CGPoint(x: 0.60, y: 0.44),
        clouds: [Cloud(x: 0.50, y: 0.17, width: 160, color: 0xFFFFFF, opacity: 0.6)],
        birds: CGPoint(x: 0.40, y: 0.47), isWheatField: true
    )
    private static let september = MonthLook(
        seed: 28, sky: [0x374F73, 0x65779A, 0xEBC3A0, 0xFBE0B8], sun: Sun(color: 0xFFF6DD, x: 0.74, y: 0.49, radius: 17),
        sunnySides: [0xD2BDB4, 0xDDB993, 0xF3D7B2], shadySides: [0x9C9DB0, 0x84889D, 0x667089], haze: 0xFBE6CB, hazeOpacity: 0.75,
        hill: [0x8A9A4B, 0x55662F], tree: .leafy, treeColors: [0xC98A35, 0x8E8B3A, 0x6E7D35],
        summit: CGPoint(x: 0.32, y: 0.43), fog: 0.85
    )
    private static let october = MonthLook(
        seed: 63, sky: [0x33284F, 0x7A4668, 0xD9745A, 0xFFB765], sun: Sun(color: 0xFFF0C4, x: 0.84, y: 0.46, radius: 18),
        sunnySides: [0xC98E86, 0xE39A67, 0xF9C283], shadySides: [0x85607F, 0x6D4A70, 0x533F66], haze: 0xFFBE7C,
        hill: [0xA65A2A, 0x5E2C18], tree: .leafy, treeColors: [0xE0672C, 0xC94F25, 0xF09A3A],
        summit: CGPoint(x: 0.40, y: 0.44), leaves: [0xF09A3A, 0xE0672C, 0xF7C25C]
    )
    private static let november = MonthLook(
        seed: 72, sky: [0x22313D, 0x46596A, 0x7F9098, 0xB4BCBB],
        sunnySides: [0x9AA7AE, 0x9EA9A8, 0xC3CCCC], shadySides: [0x7A8A95, 0x667782, 0x4C5E6B], haze: 0xB9C1C1, hazeOpacity: 0.6,
        hill: [0x5C5A41, 0x34352A], climbsToTheRight: false, tree: .bare, treeColors: [0x2B2A24, 0x3A382E],
        summit: CGPoint(x: 0.68, y: 0.45),
        clouds: [
            Cloud(x: 0.15, y: 0.1, width: 280, color: 0x2C3B48, opacity: 0.5), Cloud(x: 0.62, y: 0.15, width: 320, color: 0x2C3B48, opacity: 0.45),
            Cloud(x: 0.98, y: 0.07, width: 240, color: 0x3A4B59, opacity: 0.5)
        ],
        fog: 0.3, raindrops: 230, leaves: [0xB5702E, 0x8E5326]
    )
    private static let december = MonthLook(
        seed: 7, sky: [0x142C4B, 0x3C5F88, 0xC98F93, 0xFBD3A4], sun: Sun(color: 0xFFF3D6, x: 0.80, y: 0.50, radius: 17),
        sunnySides: [0xC7A7B4, 0xF6CDB8, 0xFFEBDC], shadySides: [0x8A93B2, 0x6E84AA, 0x4C6A94], haze: 0xFFDDBB,
        hill: [0xDCE4F0, 0x8FA3C2], tree: .snowyPine, treeColors: [0x1E3C5C, 0x16304C],
        summit: CGPoint(x: 0.29, y: 0.43), snowflakes: 60, stars: 60
    )
}

/// Paints from far to near. All that is left to chance comes from one row of
/// numbers, so a step in between gives every later one another shape.
private struct LandscapePainter {
    private let look: MonthLook
    private let width: CGFloat
    private let height: CGFloat
    private var dice: SeededDice

    init(look: MonthLook, size: CGSize) {
        self.look = look
        width = size.width
        height = size.height
        dice = SeededDice(state: look.seed)
    }

    mutating func paint(_ context: GraphicsContext, isSkyOnly: Bool) {
        paintSky(context, hasSunDisc: !isSkyOnly)
        for cloud in look.clouds { paint(cloud, context) }
        if !isSkyOnly {
            if let birds = look.birds { paintBirds(context, around: birds) }
            paintMountains(context)
            if look.hasRainbow { paintRainbow(context) }
            paintTrees(context)
            paintHill(context)
        }
        paintWeather(context)
        if !isSkyOnly { paintRunner(context) }
    }

    // MARK: The sky

    private mutating func paintSky(_ context: GraphicsContext, hasSunDisc: Bool) {
        let stops = zip(look.sky, [0, 0.48, 0.70, 0.90]).map { Gradient.Stop(color: Color(trailHex: $0), location: $1) }
        context.fill(
            Path(CGRect(x: 0, y: 0, width: width, height: height)),
            with: .linearGradient(Gradient(stops: stops), startPoint: .zero, endPoint: CGPoint(x: 0, y: height * 0.8))
        )
        for _ in 0..<look.stars {
            let size = roll(0.7, 2)
            let star = circle(at: CGPoint(x: roll(0, 1) * width, y: roll(0, 0.42) * height), size: size)
            context.fill(star, with: .color(.white.opacity(roll(0.3, 0.9))))
        }
        if let sun = look.sun {
            let center = CGPoint(x: sun.x * width, y: sun.y * height)
            let color = Color(trailHex: sun.color)
            let glow = sun.radius * 9.5
            context.fill(disc(center, radius: glow), with: .radialGradient(
                Gradient(colors: [color.opacity(0.85), color.opacity(0.22), color.opacity(0)]),
                center: center, startRadius: sun.radius * 0.4, endRadius: glow
            ))
            if hasSunDisc { context.fill(disc(center, radius: sun.radius), with: .color(color)) }
        }
    }

    private mutating func paint(_ cloud: MonthLook.Cloud, _ context: GraphicsContext) {
        let left = cloud.x * width - cloud.width / 2
        let middle = cloud.y * height
        var shape = Path(
            roundedRect: CGRect(x: left, y: middle - cloud.width * 0.03, width: cloud.width, height: cloud.width * 0.08),
            cornerRadius: cloud.width * 0.04
        )
        for puff in 0..<6 {
            let place = (CGFloat(puff) + 0.5) / 6
            let radius = cloud.width * (0.06 + 0.075 * sin(place * .pi)) * roll(0.85, 1.25)
            shape.addEllipse(in: CGRect(x: left + place * cloud.width - radius, y: middle - radius, width: radius * 2, height: radius * 1.7))
        }
        // On a low screen they are behind the white name of the month.
        context.fill(shape, with: .color(Color(trailHex: cloud.color).opacity(height < 280 ? cloud.opacity * 0.35 : cloud.opacity)))
    }

    private mutating func paintBirds(_ context: GraphicsContext, around center: CGPoint) {
        for _ in 0..<5 {
            let body = CGPoint(x: (center.x + roll(-0.10, 0.10)) * width, y: (center.y + roll(-0.04, 0.04)) * height)
            let wing = roll(3.5, 6)
            var bird = Path()
            bird.move(to: CGPoint(x: body.x - wing, y: body.y - wing * 0.4))
            bird.addQuadCurve(to: body, control: CGPoint(x: body.x - wing * 0.4, y: body.y - wing * 0.7))
            bird.addQuadCurve(to: CGPoint(x: body.x + wing, y: body.y - wing * 0.4), control: CGPoint(x: body.x + wing * 0.4, y: body.y - wing * 0.7))
            context.stroke(bird, with: .color(Color(trailHex: 0x1F3A4D).opacity(0.55)), lineWidth: 1.2)
        }
    }

    private func paintRainbow(_ context: GraphicsContext) {
        for (band, color) in ([0xE4572E, 0xF29E38, 0xF7DB4F, 0x5DB55B, 0x3F8FD2, 0x7A5CB8] as [UInt32]).enumerated() {
            var arc = Path()
            arc.addArc(
                center: CGPoint(x: width * 0.80, y: height * 0.90), radius: width * 0.40 - CGFloat(band) * 4.5,
                startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false
            )
            context.stroke(arc, with: .color(Color(trailHex: color).opacity(0.42)), lineWidth: 4.8)
        }
    }

    // MARK: The mountains

    /// Three ranges, with the air in between.
    private mutating func paintMountains(_ context: GraphicsContext) {
        typealias Mountain = (x: CGFloat, y: CGFloat, halfWidth: CGFloat)
        let shift = CGFloat(look.seed % 9) / 100
        let ranges: [[Mountain]] = [
            [(0.08 + shift, 0.51, 0.30), (0.44 - shift, 0.48, 0.26), (0.68 + shift, 0.53, 0.24), (0.99, 0.50, 0.30)],
            [(-0.03, 0.51, 0.34), (look.summit.x > 0.5 ? 0.24 : 0.66, 0.52, 0.30), (1.06, 0.55, 0.30)],
            [(look.summit.x, look.summit.y, 0.42)]
        ]
        let haze = Color(trailHex: look.haze)
        for (depth, range) in ranges.enumerated() {
            for mountain in range {
                paintMountain(
                    context, peak: CGPoint(x: mountain.x * width, y: mountain.y * height), halfWidth: mountain.halfWidth * width,
                    sunny: Color(trailHex: look.sunnySides[depth]), shady: Color(trailHex: look.shadySides[depth])
                )
            }
            context.fill(
                Path(CGRect(x: 0, y: height * 0.45, width: width, height: height * 0.55)),
                with: .linearGradient(
                    Gradient(colors: [haze.opacity(0), haze.opacity(look.hazeOpacity)]),
                    startPoint: CGPoint(x: 0, y: height * 0.52), endPoint: CGPoint(x: 0, y: height * 0.90)
                )
            )
            paintFog(context, y: height * (0.62 + 0.07 * CGFloat(depth)), opacity: look.fog * 0.8)
        }
    }

    /// The crest runs down from the peak and parts the sunny side from the shady one.
    private mutating func paintMountain(_ context: GraphicsContext, peak: CGPoint, halfWidth: CGFloat, sunny: Color, shady: Color) {
        let steps = 9
        let drop = height * 0.98 - peak.y
        var sides: [[CGPoint]] = []
        for direction in [CGFloat(-1), 1] {
            sides.append((1...steps).map { step in
                let along = CGFloat(step) / CGFloat(steps)
                let out = pow(along, 0.92) + roll(-0.5, 0.5) * 0.10
                return CGPoint(x: peak.x + direction * halfWidth * out, y: peak.y + drop * (along + roll(-0.5, 0.5) * 0.05))
            })
        }
        let crest = (1...steps).map { step in
            let along = CGFloat(step) / CGFloat(steps)
            let bend = (step.isMultiple(of: 2) ? 1 : -1) * 0.09 * roll(0.4, 1.2)
            return CGPoint(x: peak.x + halfWidth * (0.10 * along + bend), y: peak.y + drop * along)
        }
        for (side, color) in zip(sides, [shady, sunny]) {
            var face = Path()
            face.addLines([peak] + side + crest.reversed())
            face.closeSubpath()
            context.fill(face, with: .color(color))
        }
    }

    private func paintFog(_ context: GraphicsContext, y: CGFloat, opacity: Double) {
        guard opacity > 0 else { return }
        context.drawLayer { layer in
            layer.addFilter(.blur(radius: 11))
            for bank in 0..<4 {
                let place = CGRect(x: width * (CGFloat(bank) * 0.3 - 0.25), y: y + CGFloat(bank % 2) * 13, width: width * 0.62, height: 20)
                layer.fill(Path(ellipseIn: place), with: .color(.white.opacity(opacity)))
            }
        }
    }

    // MARK: The hill

    private func hillTop(at x: CGFloat) -> CGFloat {
        let along = look.climbsToTheRight ? x : 1 - x
        return height * (0.80 - 0.075 * sin(along * 2.6 - 0.75) - 0.010 * sin(along * 9))
    }

    private func paintHill(_ context: GraphicsContext) {
        var hill = Path()
        hill.move(to: CGPoint(x: 0, y: height + 1))
        for step in 0...100 {
            let x = CGFloat(step) / 100
            hill.addLine(to: CGPoint(x: x * width, y: hillTop(at: x)))
        }
        hill.addLine(to: CGPoint(x: width, y: height + 1))
        hill.closeSubpath()
        context.fill(hill, with: .linearGradient(
            Gradient(colors: look.hill.map { Color(trailHex: $0) }),
            startPoint: CGPoint(x: 0, y: height * 0.72), endPoint: CGPoint(x: 0, y: height * 0.98)
        ))
        if look.isWheatField {
            context.drawLayer { layer in
                layer.clip(to: hill)
                for row in 0..<16 {
                    let x = width * (CGFloat(row) / 9 - 0.3)
                    var furrow = Path()
                    furrow.move(to: CGPoint(x: width * 0.42 + (x - width * 0.42) * 0.35, y: height * 0.70))
                    furrow.addLine(to: CGPoint(x: x, y: height))
                    layer.stroke(furrow, with: .color(Color(trailHex: 0x9A6218).opacity(0.28)), lineWidth: 2)
                }
            }
        }
        if look.fog > 0.5 { paintFog(context, y: height * 0.80, opacity: look.fog * 0.5) }
    }

    private func paintRunner(_ context: GraphicsContext) {
        let x = look.runnerX
        let slope = atan2(hillTop(at: x + 0.02) - hillTop(at: x - 0.02), 0.04 * width)
        var context = context
        context.addFilter(.shadow(color: .black.opacity(0.35), radius: 1.5, y: 0.5))
        context.translateBy(x: x * width, y: hillTop(at: x) - 12)
        context.rotate(by: .radians(slope * 0.7))
        context.draw(Text(Image(systemName: "figure.run")).font(.system(size: 25, weight: .bold)).foregroundStyle(AppTheme.sign), at: .zero)
    }

    // MARK: The trees

    private mutating func paintTrees(_ context: GraphicsContext) {
        let isForest = look.tree == .pine || look.tree == .snowyPine
        let places = (0..<(isForest ? 70 : 24)).map { _ in roll(-0.02, 1.02) }
            // Room for the runner.
            .filter { abs($0 - look.runnerX) > 0.13 }
            .sorted { hillTop(at: $0) < hillTop(at: $1) }
        for place in places {
            let foot = CGPoint(x: place * width, y: hillTop(at: place) + 5)
            let color = Color(trailHex: look.treeColors[Int(dice.next() * Double(look.treeColors.count) * 0.999)])
            switch look.tree {
            case .pine, .snowyPine: paintPine(context, foot: foot, color: color, hasSnow: look.tree == .snowyPine)
            case .leafy: paintLeafyTree(context, foot: foot, color: color)
            case .bare: paintBareTree(context, foot: foot, color: color)
            }
        }
    }

    private mutating func paintPine(_ context: GraphicsContext, foot: CGPoint, color: Color, hasSnow: Bool) {
        let tall = roll(13, 34)
        let layers = (0..<3).map { layer in
            (top: foot.y - tall * (1 - CGFloat(layer) * 0.26), half: tall * (0.17 + CGFloat(layer) * 0.075))
        }
        var branches = Path()
        for layer in layers {
            branches.addLines([
                CGPoint(x: foot.x, y: layer.top), CGPoint(x: foot.x + layer.half, y: layer.top + tall * 0.44),
                CGPoint(x: foot.x - layer.half, y: layer.top + tall * 0.44)
            ])
            branches.closeSubpath()
        }
        context.fill(branches, with: .color(color))
        guard hasSnow else { return }
        for layer in layers {
            let half = layer.half * 0.52
            var snow = Path()
            snow.addLines([
                CGPoint(x: foot.x, y: layer.top), CGPoint(x: foot.x + half, y: layer.top + tall * 0.21),
                CGPoint(x: foot.x + half * 0.2, y: layer.top + tall * 0.16), CGPoint(x: foot.x - half, y: layer.top + tall * 0.21)
            ])
            snow.closeSubpath()
            context.fill(snow, with: .color(.white.opacity(0.88)))
        }
    }

    private mutating func paintLeafyTree(_ context: GraphicsContext, foot: CGPoint, color: Color) {
        let tall = roll(20, 37)
        let crown = tall * 0.30
        var trunk = Path()
        trunk.addLines([foot, CGPoint(x: foot.x, y: foot.y - tall * 0.6)])
        context.stroke(trunk, with: .color(Color(trailHex: 0x4A3A2C)), lineWidth: max(1.6, tall * 0.075))
        for (dx, dy, scale) in [(-0.62, 0.55, 0.78), (0.62, 0.55, 0.78), (0, 0, 1)] as [(CGFloat, CGFloat, CGFloat)] {
            let radius = crown * scale
            let leaves = CGRect(
                x: foot.x + crown * dx - radius, y: foot.y - tall + crown * dy - radius * 0.4, width: radius * 2, height: radius * 1.9
            )
            context.fill(Path(ellipseIn: leaves), with: .color(color))
        }
        let light = CGRect(x: foot.x - crown * 0.55, y: foot.y - tall - crown * 0.15, width: crown, height: crown * 0.8)
        context.fill(Path(ellipseIn: light), with: .color(.white.opacity(0.18)))
    }

    private mutating func paintBareTree(_ context: GraphicsContext, foot: CGPoint, color: Color) {
        let lean = (dice.next() - 0.5) * 0.15
        paintBranch(context, from: foot, angle: -.pi / 2 + lean, length: roll(9, 14), forks: 4, color: color)
    }

    private mutating func paintBranch(_ context: GraphicsContext, from start: CGPoint, angle: Double, length: CGFloat, forks: Int, color: Color) {
        let end = CGPoint(x: start.x + cos(angle) * length, y: start.y + sin(angle) * length)
        var branch = Path()
        branch.addLines([start, end])
        context.stroke(branch, with: .color(color), lineWidth: 0.55 + CGFloat(forks) * 0.5)
        guard forks > 0 else { return }
        let left = angle - 0.32 - dice.next() * 0.25
        paintBranch(context, from: end, angle: left, length: length * 0.72, forks: forks - 1, color: color)
        let right = angle + 0.32 + dice.next() * 0.25
        paintBranch(context, from: end, angle: right, length: length * 0.72, forks: forks - 1, color: color)
    }

    // MARK: The weather

    private mutating func paintWeather(_ context: GraphicsContext) {
        for drop in 0..<look.raindrops {
            let top = CGPoint(x: roll(-0.05, 1.05) * width, y: roll(0, 0.92) * height)
            let length = roll(9, 17)
            // It is dry where the rainbow stands.
            if look.hasRainbow && top.x > width * 0.62 { continue }
            var rain = Path()
            rain.addLines([top, CGPoint(x: top.x - length * 0.28, y: top.y + length)])
            context.stroke(rain, with: .color(.white.opacity(drop.isMultiple(of: 3) ? 0.5 : 0.26)), lineWidth: 1.1)
        }
        for flake in 0..<look.snowflakes {
            let size = roll(1, flake.isMultiple(of: 6) ? 4.2 : 2.6)
            let snow = circle(at: CGPoint(x: roll(0, 1) * width, y: roll(0, 0.95) * height), size: size)
            context.fill(snow, with: .color(.white.opacity(roll(0.45, 0.95))))
        }
        for leaf in 0..<(look.leaves.isEmpty ? 0 : 26) {
            var context = context
            context.translateBy(x: roll(0, 1) * width, y: roll(0.40, 0.95) * height)
            context.rotate(by: .degrees(roll(0, 180)))
            let size = roll(3.5, 6.5)
            let color = Color(trailHex: look.leaves[leaf % look.leaves.count])
            context.fill(Path(ellipseIn: CGRect(x: -size / 2, y: -size / 4, width: size, height: size / 2)), with: .color(color.opacity(0.9)))
        }
    }

    // MARK: Small parts

    private mutating func roll(_ low: Double, _ high: Double) -> CGFloat {
        CGFloat(low + dice.next() * (high - low))
    }

    private func circle(at corner: CGPoint, size: CGFloat) -> Path {
        Path(ellipseIn: CGRect(origin: corner, size: CGSize(width: size, height: size)))
    }

    private func disc(_ center: CGPoint, radius: CGFloat) -> Path {
        circle(at: CGPoint(x: center.x - radius, y: center.y - radius), size: radius * 2)
    }
}

/// The same numbers between 0 and 1 for the same start.
private struct SeededDice {
    var state: UInt64

    mutating func next() -> Double {
        state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
        return Double((state >> 33) & 0x7FFF_FFFF) / Double(0x7FFF_FFFF)
    }
}
