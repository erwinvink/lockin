import SwiftUI

// MARK: - The picture of a run

/// A run with repetitions as a mountain ridge, from the laps the watch
/// measured. Every repetition is a summit, as high as it was fast; the jogs
/// between them are the valleys, warm-up and cool-down the level ground on
/// either side. The summits stand evenly apart: the picture compares them and
/// is not to scale in time.
struct RunRidge: Equatable {
    struct Point: Equatable {
        /// 0 is the left edge of the picture, 1 the right edge.
        var x: Double
        /// 0 is the foot of the picture, 1 the fastest pace in it.
        var height: Double
    }

    /// The line of the ridge, from left to right.
    private(set) var line: [Point] = []
    /// One per repetition, in the order they were run.
    private(set) var summits: [Point] = []
    /// The index of the fastest repetition.
    private(set) var fastest = 0
    /// Where the planned pace runs through the picture.
    private(set) var planned: ClosedRange<Double>?

    /// The part of the width that warm-up and cool-down each take.
    static let levelGround = 0.19
    /// How far the shoulders of a single block lean out.
    private static let shoulder = 0.1
    /// The slowest part of the run stands this high, above the captions.
    private static let lowest = 0.24

    /// Nil without a repetition to draw.
    init?(laps: [RunLap], plannedPace: ClosedRange<Int>? = nil, levelGround: Double = Self.levelGround) {
        guard let first = laps.firstIndex(where: \.isRepetition), let last = laps.lastIndex(where: \.isRepetition) else { return nil }
        let main = laps[first...last]
        let repetitions = main.filter(\.isRepetition).map { Self.speed(of: [$0]) }
        let warmup = Self.speed(of: laps[..<first])
        let cooldown = Self.speed(of: laps[(last + 1)...])
        // The jogs after each repetition but the last; 0 where none was recorded.
        var jogs = Array(repeating: [RunLap](), count: repetitions.count)
        var index = -1
        for lap in main {
            if lap.isRepetition { index += 1 } else { jogs[index].append(lap) }
        }

        let plannedSpeeds = plannedPace.map { 1_000 / Double($0.upperBound)...1_000 / Double($0.lowerBound) }
        let top = max(repetitions.max() ?? 0, plannedSpeeds?.upperBound ?? 0)
        let moving = (repetitions + jogs.map(Self.speed(of:)) + [warmup, cooldown]).filter { $0 > 0 }
        // A few seconds between repetitions must not look like a cliff.
        let bottom = min(moving.min() ?? 0, plannedSpeeds?.lowerBound ?? top, top * 0.65)
        func height(_ speed: Double) -> Double {
            Self.lowest + (1 - Self.lowest) * min(1, max(0, (speed - bottom) / (top - bottom)))
        }

        let left = warmup > 0 ? levelGround : levelGround / 3
        let right = 1 - (cooldown > 0 ? levelGround : levelGround / 3)
        let slot = (right - left) / Double(repetitions.count)
        line = warmup > 0
            ? [Point(x: 0, height: height(warmup)), Point(x: left, height: height(warmup))]
            : [Point(x: left, height: 0)]
        for (index, speed) in repetitions.enumerated() {
            let summit = Point(x: left + slot * (Double(index) + 0.5), height: height(speed))
            summits.append(summit)
            if repetitions.count == 1 {
                line.append(Point(x: left + Self.shoulder, height: summit.height))
                line.append(Point(x: right - Self.shoulder, height: summit.height))
            } else {
                line.append(summit)
            }
            if index < repetitions.count - 1, !jogs[index].isEmpty {
                line.append(Point(x: left + slot * Double(index + 1), height: height(Self.speed(of: jogs[index]))))
            }
        }
        line += cooldown > 0
            ? [Point(x: right, height: height(cooldown)), Point(x: 1, height: height(cooldown))]
            : [Point(x: right, height: 0)]

        fastest = repetitions.firstIndex(of: repetitions.max() ?? 0) ?? 0
        planned = plannedSpeeds.map { height($0.lowerBound)...height($0.upperBound) }
    }

    /// Metres per second over all laps together; 0 when nobody moved.
    private static func speed(of laps: some Sequence<RunLap>) -> Double {
        let (meters, seconds) = laps.reduce(into: (0.0, 0.0)) { $0.0 += Double($1.meters); $0.1 += $1.seconds }
        return seconds > 0 ? meters / seconds : 0
    }
}

extension RunLap {
    /// A work leg with a pace.
    var isRepetition: Bool { kind == "work" && meters > 0 && seconds > 0 }
}

/// The one number a run with repetitions is about.
struct RepetitionsHeadline: Equatable {
    var value: String
    var unit: String
    var caption: String
}

/// The average pace of the repetitions; for a timed 5K its time. Where the plan
/// asked for a heart rate, the one that was run stands beside it.
func repetitionsHeadline(_ repetitions: [RunLap], isTest: Bool, plannedOnHeartRate: Bool = false) -> RepetitionsHeadline {
    let pace = averagePaceSecPerKm(of: repetitions)
    let heartRate = plannedOnHeartRate ? averageHeartRate(of: repetitions) : 0
    let heartRateText = heartRate > 0 ? ", \(heartRate) bpm" : ""
    guard repetitions.count == 1, let block = repetitions.first else {
        return RepetitionsHeadline(
            value: format(seconds: pace), unit: "/km", caption: "Average of \(repetitions.count) repetitions\(heartRateText)"
        )
    }
    let distance = runDistanceText(km: Double(block.meters) / 1_000)
    let time = format(seconds: Int(block.seconds.rounded()))
    return isTest
        ? RepetitionsHeadline(value: time, unit: "", caption: "\(distance) at \(runPaceText(secondsPerKm: pace))")
        : RepetitionsHeadline(value: format(seconds: pace), unit: "/km", caption: "\(distance) in \(time)\(heartRateText)")
}

/// What the watch measured in a 5K test: the one timed block, when it is 5 km.
func timedFiveKSeconds(of laps: [RunLap]) -> Int? {
    let blocks = laps.filter(\.isRepetition)
    guard blocks.count == 1, let block = blocks.first, (4_950...5_050).contains(block.meters) else { return nil }
    return Int(block.seconds.rounded())
}

/// How the repetitions went against the planned pace: "All 6 faster than
/// planned". Neutral, because faster is not always better.
func plannedPaceVerdict(paces: [Int], planned: ClosedRange<Int>) -> String {
    // Closer than this, a watch cannot tell the difference.
    let margin = 3
    let faster = paces.count { $0 < planned.lowerBound - margin }
    let slower = paces.count { $0 > planned.upperBound + margin }
    let met = paces.count - faster - slower
    func all(_ text: String) -> String {
        switch paces.count {
        case 1: text.prefix(1).uppercased() + text.dropFirst()
        case 2: "Both \(text)"
        default: "All \(paces.count) \(text)"
        }
    }
    if met == paces.count { return all("at the planned pace") }
    if faster == paces.count { return all("faster than planned") }
    if slower == paces.count { return all("slower than planned") }
    if met == 0 { return "\(faster) faster and \(slower) slower than planned" }
    return ["\(met) at the planned pace", faster > 0 ? "\(faster) faster" : nil, slower > 0 ? "\(slower) slower" : nil]
        .compactMap { $0 }
        .joined(separator: ", ")
}

/// "22.6 sec", and "1:38" from a minute on. Over 100 m a tenth is a second per kilometre.
func repetitionTimeText(seconds: Double, locale: Locale = .current) -> String {
    let tenths = (seconds * 10).rounded() / 10
    return tenths < 60
        ? "\(tenths.formatted(.number.precision(.fractionLength(1)).locale(locale))) sec"
        : format(seconds: Int(seconds.rounded()))
}

/// Over the time of each lap; 0 when the watch had no heart rate.
func averageHeartRate(of laps: [RunLap]) -> Int {
    let measured = laps.filter { $0.averageHr > 0 && $0.seconds > 0 }
    let seconds = measured.reduce(0) { $0 + $1.seconds }
    guard seconds > 0 else { return 0 }
    return Int((measured.reduce(0) { $0 + Double($1.averageHr) * $1.seconds } / seconds).rounded())
}

/// The run with repetitions that was finished today, for the Today tab.
func finishedRepetitionRun(
    from sessions: [WorkoutSession], runLogs: [RunLog], now: Date
) -> (session: WorkoutSession, log: RunLog)? {
    for session in sessions
    where session.isRun && [.completed, .partial].contains(session.status) && isDay(session.scheduledDate, daysFrom: now) {
        if let log = runLogs.first(where: { $0.sessionId == session.id }),
           !repetitionLaps(log.laps, plannedKind: session.runKind).isEmpty {
            return (session, log)
        }
    }
    return nil
}

// MARK: - Drawing

private extension RunRidge.Point {
    func position(in rect: CGRect) -> CGPoint {
        CGPoint(x: rect.minX + rect.width * x, y: rect.maxY - rect.height * height)
    }
}

/// The line of the ridge, or the land under it.
private struct RidgeShape: Shape {
    var ridge: RunRidge
    var isFilled = false

    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.addLines(ridge.line.map { $0.position(in: rect) })
        if isFilled, let first = ridge.line.first, let last = ridge.line.last {
            path.addLine(to: RunRidge.Point(x: last.x, height: 0).position(in: rect))
            path.addLine(to: RunRidge.Point(x: first.x, height: 0).position(in: rect))
            path.closeSubpath()
        }
        return path
    }
}

/// The far slope of a summit, in the shade: the light comes from the left, as
/// on a Swiss map. The shade fades out toward the valley.
private struct RidgeShade: View {
    var top: RunRidge.Point
    var foot: RunRidge.Point

    /// From one summit straight to the next there is no slope to shade.
    static func slopes(of ridge: RunRidge) -> [(top: RunRidge.Point, foot: RunRidge.Point)] {
        zip(ridge.line, ridge.line.dropFirst())
            .filter { top, foot in foot.height < top.height && !ridge.summits.contains(foot) }
            .map { (top: $0, foot: $1) }
    }

    var body: some View {
        GeometryReader { proxy in
            Path { path in
                let width = foot.x - top.x
                let drop = top.height - foot.height
                // A crease winds down from the summit to the valley floor.
                path.addLines([
                    top,
                    foot,
                    RunRidge.Point(x: top.x + width * 0.24, height: foot.height),
                    RunRidge.Point(x: top.x + width * 0.02, height: foot.height + drop * 0.30),
                    RunRidge.Point(x: top.x + width * 0.17, height: foot.height + drop * 0.52),
                    RunRidge.Point(x: top.x - width * 0.02, height: foot.height + drop * 0.74)
                ].map { $0.position(in: proxy.frame(in: .local)) })
            }
            .fill(LinearGradient(
                colors: [AppTheme.post.opacity(0.6), AppTheme.post.opacity(0)],
                startPoint: UnitPoint(x: 0.5, y: 1 - top.height),
                endPoint: UnitPoint(x: 0.5, y: 1 - foot.height)
            ))
        }
    }
}

/// The "you are here" mark of the trail charts, on the fastest repetition.
private struct SummitMark: View {
    var size: CGFloat

    var body: some View {
        Circle()
            .fill(AppTheme.sign)
            .overlay(Circle().strokeBorder(AppTheme.text, lineWidth: size * 0.16))
            .frame(width: size, height: size)
    }
}

/// The ridge with its paces: every summit is a repetition, the dashed trail
/// across it is the planned pace.
private struct RidgePicture: View {
    var ridge: RunRidge
    /// The pace of each repetition, "3:49".
    var paces: [String]

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .caption) private var textScale: CGFloat = 1
    @State private var drawn = false

    /// The picture grows with the text up to a point; the rows under it carry
    /// the numbers at any size.
    private var scale: CGFloat { min(max(textScale, 0.9), 1.4) }
    /// Room above the ridge for the pace of the highest summit.
    private var sky: CGFloat { (ridge.summits.count > 1 ? 36 : 14) * scale }
    private var landHeight: CGFloat { (ridge.summits.count > 1 ? 132 : 96) * scale }

    private func font(_ size: CGFloat, _ weight: TrailFont.Weight) -> Font {
        Font(TrailFont.uiFont(size: size * scale, weight: weight) as CTFont).monospacedDigit()
    }

    var body: some View {
        GeometryReader { proxy in
            let land = CGRect(x: 0, y: sky, width: proxy.size.width, height: proxy.size.height - sky)
            ZStack(alignment: .topLeading) {
                landscape(in: land)
                    .mask(alignment: .leading) {
                        Rectangle().frame(width: drawn ? proxy.size.width : 0)
                    }
                    .animation(reduceMotion ? nil : .smooth(duration: 0.9), value: drawn)
                if ridge.summits.count > 1 {
                    fastestSummit(in: land)
                }
            }
        }
        .frame(height: landHeight + sky)
        .onAppear { drawn = true }
    }

    private func landscape(in land: CGRect) -> some View {
        let slot = land.width * (ridge.summits.count > 1 ? ridge.summits[1].x - ridge.summits[0].x : 1)
        return ZStack(alignment: .topLeading) {
            Group {
                RidgeShape(ridge: ridge, isFilled: true).fill(AppTheme.post.opacity(0.26))
                ForEach(Array(RidgeShade.slopes(of: ridge).enumerated()), id: \.offset) { _, slope in
                    RidgeShade(top: slope.top, foot: slope.foot)
                }
            }
            .frame(width: land.width, height: land.height)
            .offset(y: land.minY)
            plannedTrail(in: land)
            RidgeShape(ridge: ridge)
                .stroke(AppTheme.text, style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                .frame(width: land.width, height: land.height)
                .offset(y: land.minY)

            ForEach(Array(ridge.summits.enumerated()), id: \.offset) { index, summit in
                let top = summit.position(in: land)
                if ridge.summits.count > 1, index != ridge.fastest, slot >= 34 * scale {
                    pace(at: index, font: font(13, .medium), color: AppTheme.bodyText)
                        .position(x: top.x, y: paceHeight(top.y - 13 * scale, in: land))
                }
                if ridge.summits.count > 1, slot >= 20 * scale {
                    Text("\(index + 1)")
                        .font(font(12, .medium))
                        .foregroundStyle(AppTheme.bodyText)
                        .position(x: top.x, y: land.maxY - 11 * scale)
                }
            }
            if ridge.line.first?.x == 0 {
                groundCaption("Warm-up", alignment: .leading, in: land)
            }
            if ridge.line.last?.x == 1 {
                groundCaption("Cool-down", alignment: .trailing, in: land)
            }
        }
        .frame(width: land.width, height: land.maxY, alignment: .topLeading)
    }

    /// The planned pace runs through the picture as a dashed trail.
    @ViewBuilder
    private func plannedTrail(in land: CGRect) -> some View {
        if let planned = ridge.planned {
            let top = land.maxY - land.height * planned.upperBound
            let bottom = land.maxY - land.height * planned.lowerBound
            let isBand = bottom - top >= 5
            if isBand {
                Rectangle()
                    .fill(AppTheme.post.opacity(0.28))
                    .frame(width: land.width, height: bottom - top)
                    .offset(y: top)
            }
            Path { path in
                for y in isBand ? [top, bottom] : [(top + bottom) / 2] {
                    path.move(to: CGPoint(x: 0, y: y))
                    path.addLine(to: CGPoint(x: land.width, y: y))
                }
            }
            .stroke(AppTheme.post, style: PlannedPaceKey.stroke)
        }
    }

    private func fastestSummit(in land: CGRect) -> some View {
        let top = ridge.summits[ridge.fastest].position(in: land)
        let mark = 16 * scale
        return ZStack {
            SummitMark(size: mark)
                .position(top)
            pace(at: ridge.fastest, font: font(15, .bold), color: AppTheme.text)
                .position(x: top.x, y: paceHeight(top.y - mark / 2 - 11 * scale, in: land))
        }
        .scaleEffect(drawn ? 1 : 0.6, anchor: UnitPoint(x: top.x / land.width, y: top.y / land.maxY))
        .opacity(drawn ? 1 : 0)
        .animation(reduceMotion ? nil : .spring(duration: 0.4, bounce: 0.35).delay(0.7), value: drawn)
    }

    /// Where the pace would cover the planned trail, it stands just above it.
    private func paceHeight(_ y: CGFloat, in land: CGRect) -> CGFloat {
        guard let planned = ridge.planned else { return y }
        let top = land.maxY - land.height * planned.upperBound
        let bottom = land.maxY - land.height * planned.lowerBound
        return y + 10 * scale > top && y - 10 * scale < bottom ? min(y, top - 12 * scale) : y
    }

    /// The pace keeps its own patch of sky where the ridge runs behind it.
    private func pace(at index: Int, font: Font, color: Color) -> some View {
        Text(paces[index])
            .font(font)
            .foregroundStyle(color)
            .fixedSize()
            .padding(.horizontal, 2)
            .background(AppTheme.surface.opacity(0.85), in: RoundedRectangle(cornerRadius: 3, style: .continuous))
    }

    /// Fits inside the level ground it names, so it never runs into a number.
    private func groundCaption(_ text: String, alignment: Alignment, in land: CGRect) -> some View {
        Text(text)
            .font(font(12, .regular))
            .foregroundStyle(AppTheme.bodyText)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(width: land.width * RunRidge.levelGround - 14, alignment: alignment)
            .padding(.horizontal, 14)
            .frame(width: land.width, alignment: alignment)
            .position(x: land.midX, y: land.maxY - 11 * scale)
    }
}

/// The dashed line beside "Planned": the same trail that crosses the ridge.
private struct PlannedPaceKey: View {
    static let stroke = StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: [3, 5])

    var body: some View {
        TrailLine(axis: .horizontal)
            .stroke(AppTheme.post, style: StrokeStyle(lineWidth: 2.5, lineCap: .round, dash: [3, 4]))
            .frame(width: 18, height: 3)
    }
}

/// A run with repetitions at the size of a history row: only the silhouette.
/// Outlined peaks this small read as a heart rate.
struct RunRidgeThumbnail: View {
    var ridge: RunRidge

    init?(laps: [RunLap]) {
        guard let ridge = RunRidge(laps: laps, levelGround: 0.1) else { return nil }
        self.ridge = ridge
    }

    var body: some View {
        GeometryReader { proxy in
            let land = CGRect(x: 0, y: 4, width: proxy.size.width, height: proxy.size.height - 4)
            RidgeShape(ridge: ridge, isFilled: true)
                .fill(AppTheme.post)
                .frame(width: land.width, height: land.height)
                .offset(y: land.minY)
            if ridge.summits.count > 1 {
                SummitMark(size: 8)
                    .position(ridge.summits[ridge.fastest].position(in: land))
            }
        }
        .frame(width: 58, height: 30)
        .accessibilityHidden(true)
    }
}

// MARK: - The repetitions of a finished run

/// What the athlete ran per repetition. The run's own pace mixes in the
/// warm-up, the jogs and the cool-down, so it says nothing about these.
struct RepetitionsCard: View {
    /// All legs of the run; the card counts its work legs.
    var laps: [RunLap]
    var session: WorkoutSession?
    /// On Today: the picture and the way to the run, without the rows.
    var isSummary = false

    private var repetitions: [RunLap] { laps.filter(\.isRepetition) }

    /// Only a planned pace fits in the picture; a heart rate target stands beside it.
    private var plannedPace: ClosedRange<Int>? {
        guard let session, session.runTargetType == .pace, session.runTargetLow > 0, session.runTargetHigh > 0 else { return nil }
        return min(session.runTargetLow, session.runTargetHigh)...max(session.runTargetLow, session.runTargetHigh)
    }

    var body: some View {
        let repetitions = repetitions
        let paces = repetitions.map { averagePaceSecPerKm(of: [$0]) }
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 0) {
                header(
                    repetitionsHeadline(
                        repetitions, isTest: session?.isFiveKTest ?? false, plannedOnHeartRate: session?.runTargetType == .hr
                    ),
                    verdict: plannedPace.map { plannedPaceVerdict(paces: paces, planned: $0) }
                )
                .padding(.horizontal, 14)
                .padding(.top, 14)
                .padding(.bottom, 8)
                if let ridge = RunRidge(laps: laps, plannedPace: plannedPace) {
                    RidgePicture(ridge: ridge, paces: paces.map { format(seconds: $0) })
                        .accessibilityElement(children: .ignore)
                        .accessibilityAddTraits(.isStaticText)
                        .accessibilityLabel("Fastest: repetition \(ridge.fastest + 1), \(runPaceText(secondsPerKm: paces[ridge.fastest]))")
                        .accessibilityHidden(repetitions.count == 1)
                }
                if isSummary {
                    Hairline()
                    openRow
                } else if repetitions.count > 1 {
                    let fastest = paces.firstIndex(of: paces.min() ?? 0)
                    ForEach(Array(repetitions.enumerated()), id: \.offset) { index, lap in
                        Hairline().padding(.leading, index == 0 ? 0 : 14)
                        row(index: index, lap: lap, pace: runPaceText(secondsPerKm: paces[index]), isFastest: index == fastest)
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: AppTheme.cardRadius, style: .continuous))
            .card(padding: 0)

            if !isSummary, repetitions.count > 1, repetitions.reduce(0, { $0 + $1.meters }) < 300 * repetitions.count {
                NoteText("GPS is less exact over short repetitions, so look at the average.")
            }
        }
    }

    private func header(_ headline: RepetitionsHeadline, verdict: String?) -> some View {
        let planned = session.flatMap(runTargetRangeText(session:))
        let spoken = "\(headline.value) \(headline.unit)".trimmingCharacters(in: .whitespaces) + ", \(headline.caption)"
        return VStack(alignment: .leading, spacing: 3) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 12) {
                    result(headline)
                    Spacer(minLength: 12)
                    if let planned {
                        plan(planned, alignment: .trailing)
                            .padding(.top, 5)
                    }
                }
                VStack(alignment: .leading, spacing: 10) {
                    result(headline)
                    if let planned {
                        plan(planned, alignment: .leading)
                    }
                }
            }
            if let verdict {
                Text(verdict)
                    .font(.trail(15, .semibold, relativeTo: .subheadline))
                    .foregroundStyle(AppTheme.text)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isStaticText)
        .accessibilityLabel([spoken, planned.map { "Planned: \($0)" }, verdict].compactMap { $0 }.joined(separator: ". "))
    }

    private func result(_ headline: RepetitionsHeadline) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(headline.value)
                    .font(.trail(34, .bold, relativeTo: .title1))
                if !headline.unit.isEmpty {
                    Text(headline.unit)
                        .font(.trail(17, .semibold, relativeTo: .headline))
                }
            }
            .foregroundStyle(AppTheme.text)
            Text(headline.caption)
                .font(.trail(14, .regular, relativeTo: .subheadline))
                .foregroundStyle(AppTheme.muted)
        }
        .fixedSize()
    }

    private func plan(_ text: String, alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 1) {
            Text(text)
                .font(.trail(17, .semibold, relativeTo: .headline).monospacedDigit())
                .foregroundStyle(AppTheme.text)
            HStack(spacing: 6) {
                if plannedPace != nil {
                    PlannedPaceKey()
                }
                Text("Planned")
                    .font(.trail(14, .regular, relativeTo: .subheadline))
                    .foregroundStyle(AppTheme.muted)
            }
        }
        .fixedSize()
    }

    /// The whole card is the button; this row says so.
    private var openRow: some View {
        HStack {
            Text("See the run")
                .font(.trail(16, .semibold, relativeTo: .body))
                .foregroundStyle(AppTheme.text)
            Spacer(minLength: 8)
            Image(systemName: "chevron.right")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(AppTheme.post)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 44)
    }

    private func row(index: Int, lap: RunLap, pace: String, isFastest: Bool) -> some View {
        let distance = lap.meters >= 1_000 ? runDistanceText(km: Double(lap.meters) / 1_000) : "\(lap.meters) m"
        let time = repetitionTimeText(seconds: lap.seconds)
        func font(_ weight: TrailFont.Weight) -> Font { .trail(16, weight, relativeTo: .body).monospacedDigit() }
        func run(namesFastest: Bool) -> some View {
            HStack(spacing: 12) {
                Text("\(index + 1)")
                    .font(font(.medium))
                    .foregroundStyle(AppTheme.muted)
                    .frame(minWidth: 18, alignment: .leading)
                Text(distance)
                    .font(font(.medium))
                if isFastest {
                    fastestKey(named: namesFastest)
                }
            }
        }
        let result = HStack(spacing: 12) {
            Text(time)
                .font(font(.bold))
            Text(pace)
                .font(font(.medium))
                .foregroundStyle(AppTheme.muted)
                .frame(minWidth: 76, alignment: .trailing)
        }
        // On a small phone the word goes first; with large text the result gets its own line.
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) {
                run(namesFastest: true)
                Spacer(minLength: 12)
                result
            }
            HStack(spacing: 0) {
                run(namesFastest: false)
                Spacer(minLength: 12)
                result
            }
            VStack(alignment: .leading, spacing: 2) {
                run(namesFastest: true)
                result
            }
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .foregroundStyle(AppTheme.text)
        .lineLimit(1)
        .padding(.horizontal, 14)
        .frame(minHeight: 36)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isStaticText)
        .accessibilityLabel("Repetition \(index + 1), \(distance), \(time), \(pace)")
    }

    /// Says in the list what the mark on the ridge stands for.
    private func fastestKey(named: Bool) -> some View {
        HStack(spacing: 5) {
            SummitMark(size: 11)
            if named {
                Text("Fastest")
                    .font(.trail(14, .regular, relativeTo: .subheadline))
                    .foregroundStyle(AppTheme.muted)
            }
        }
    }
}
