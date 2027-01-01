import SwiftUI

// MARK: - The blocks of a run

/// One block in the picture of a run, the way runners know it from Garmin and
/// TrainingPeaks: as wide as it lasts and as high as it is fast.
struct RunBlock: Equatable {
    /// The same kinds as `RunStep`.
    var kind: String
    var seconds: Double
    /// Metres per second; an estimate where the plan gives no pace.
    var speed: Double
    /// The part the run is about: at target, or strides. The rest is easy. Nil when
    /// the watch did not say which part of a quality run it was.
    var isHard: Bool? = false

    /// Seconds per kilometre; only for a block that moved.
    var pace: Int { Int((1_000 / speed).rounded()) }
}

/// A run in one part, a block per kilometre. The last one is the rest, unless
/// that is only some metres.
private func kilometreBlocks(meters: Double, speed: Double, isHard: Bool?) -> [RunBlock] {
    guard meters > 0, speed > 0 else { return [] }
    var lengths = Array(repeating: 1_000.0, count: Int(meters / 1_000))
    let rest = meters - Double(lengths.count) * 1_000
    if lengths.isEmpty || rest >= 100 {
        lengths.append(rest)
    } else {
        lengths[lengths.count - 1] += rest
    }
    return lengths.map { RunBlock(kind: "run", seconds: $0 / speed, speed: speed, isHard: isHard) }
}

/// Whether a run without separate parts was hard. Nil when it should have had
/// them: nobody knows which kilometres were the hard ones.
private func isHardThroughout(_ kind: RunKind?) -> Bool? {
    switch kind {
    case .race?: true
    case .easy?, .long?, .recovery?: false
    case .tempo?, .intervals?, .hills?, nil: nil
    }
}

/// A planned run, one block per step, or per kilometre of a steady run. The plan
/// only has a pace for the main part; the easy running around it fills the time
/// planned for the whole run.
func plannedRunBlocks(for session: WorkoutSession) -> [RunBlock] {
    let isQuality = session.runKind?.isQuality ?? false
    let target = plannedPace(of: session).map { 2_000 / Double($0.lowerBound + $0.upperBound) }
    let plannedSeconds = Double(session.estimatedDurationMinutes * 60)
    let steps = session.runSteps
    guard steps.count > 1 else {
        let meters = session.plannedDistanceKm * 1_000
        let speed = target ?? (plannedSeconds > 0 && meters > 0 ? meters / plannedSeconds : usualEasySpeed)
        if !isQuality, meters > 0 {
            return kilometreBlocks(meters: meters, speed: speed, isHard: isHardThroughout(session.runKind))
        }
        let seconds = plannedSeconds > 0 ? plannedSeconds : meters / speed
        return seconds > 0 ? [RunBlock(kind: isQuality ? "work" : "run", seconds: seconds, speed: speed, isHard: isQuality)] : []
    }

    /// The pace of a step, as a share of the easy running, where the plan has none.
    func effort(_ step: RunStep) -> Double {
        switch step.kind {
        case "recover": 0.8
        case "work": 1.25
        case "stride": 1.6
        default: 1
        }
    }
    func targetSpeed(_ step: RunStep) -> Double? { ["work", "run"].contains(step.kind) ? target : nil }

    var easy = target.map { isQuality ? $0 * 0.8 : $0 } ?? usualEasySpeed
    if isQuality || target == nil {
        var known = 0.0
        var easyMeters = 0.0
        for step in steps {
            if let seconds = step.seconds {
                known += Double(seconds)
            } else if let speed = targetSpeed(step) {
                known += Double(step.meters) / speed
            } else {
                easyMeters += Double(step.meters) / effort(step)
            }
        }
        if plannedSeconds > known, easyMeters > 0 {
            easy = easyMeters / (plannedSeconds - known)
        }
        // A planned time that cannot be right must not turn the picture around.
        easy = target.map { min(max(easy, $0 * 0.5), $0 * 0.95) } ?? min(max(easy, 1.4), 5)
    }
    return steps.map { step in
        let speed = targetSpeed(step) ?? easy * effort(step)
        return RunBlock(
            kind: step.kind, seconds: step.seconds.map(Double.init) ?? Double(step.meters) / speed, speed: speed,
            isHard: step.kind == "work" || step.kind == "stride"
        )
    }
}

/// 6:40 /km, for a planned run without a pace, a time or a distance to go by.
private let usualEasySpeed = 2.5

extension RunLog {
    /// Empty for a run the watch only gave the average of.
    fileprivate var timedLaps: [RunLap] { laps.filter { $0.seconds > 0 } }
}

/// A finished run as the watch measured it: one block per leg of a structured
/// run, one per kilometre of a steady run. Without laps every kilometre has the
/// average of the run.
func finishedRunBlocks(of log: RunLog, plannedKind: RunKind?) -> [RunBlock] {
    let laps = log.timedLaps
    guard !laps.isEmpty else {
        let pace = averagePaceSecPerKm(of: log)
        guard log.movingSeconds > 0, pace > 0 else { return [] }
        return kilometreBlocks(meters: log.distanceKm * 1_000, speed: 1_000 / Double(pace), isHard: isHardThroughout(plannedKind))
    }
    func speed(of laps: [RunLap]) -> Double { laps.reduce(0) { $0 + Double($1.meters) } / laps.reduce(0) { $0 + $1.seconds } }
    let hasLegs = laps.contains { $0.kind == "work" }
    // The watch calls easy running "work" too. In an easy run the strides are clearly faster than the
    // rest of it. A run that was not in the plan has its own measure of easy when it has a warm-up or
    // a cool-down; what is between the repetitions can be walking.
    let around = plannedKind == nil ? laps.filter { ["warmup", "cooldown"].contains($0.kind) } : []
    let hardFrom = plannedKind?.isQuality == true ? 0 : around.isEmpty ? speed(of: laps) * 1.2 : speed(of: around) * 1.1
    return laps.map { lap in
        let speed = speed(of: [lap])
        return RunBlock(
            kind: lap.kind, seconds: lap.seconds, speed: speed,
            isHard: lap.kind == "run" && !hasLegs ? isHardThroughout(plannedKind) : lap.kind == "work" && speed >= hardFrom
        )
    }
}

/// The planned pace in seconds per kilometre; nil for a run on heart rate or feel.
func plannedPace(of session: WorkoutSession?) -> ClosedRange<Int>? {
    guard let session, session.runTargetType == .pace, session.runTargetLow > 0, session.runTargetHigh > 0 else { return nil }
    return min(session.runTargetLow, session.runTargetHigh)...max(session.runTargetLow, session.runTargetHigh)
}

/// From pace to height, the same for every run: 4:00 /km fills the picture, so
/// an easy run is as low on its own as it is next to a fast one. Only a run with
/// something faster than that has its own top.
struct RunBlocksScale {
    /// Slower than this is standing still; it leaves the paces of a run room to differ.
    private static let ground = 1.0
    private let top: Double
    /// How much of the full height this run needs, so that no empty space stands above it.
    private(set) var tallest = 0.0

    init(_ blocks: [RunBlock], plannedPace: ClosedRange<Int>? = nil) {
        let fastest = max(blocks.map(\.speed).max() ?? 0, plannedPace.map { 1_000 / Double($0.lowerBound) } ?? 0)
        top = max(1_000 / 240, fastest)
        tallest = height(of: fastest)
    }

    /// As a share of the full height. Someone who stood still leaves a low block, not a hole.
    func height(of speed: Double) -> Double {
        max(0.06, (speed - Self.ground) / (top - Self.ground))
    }
}

/// A name above the blocks it is about: "Warm-up", "6 × 400 m".
struct RunBlocksName: Equatable {
    var blocks: Range<Int>
    var text: String
    var isHard = false
}

/// The parts of a planned run, named as in the list of its steps. None for a run
/// in one part.
func plannedRunNames(for session: WorkoutSession, locale: Locale = .current) -> [RunBlocksName] {
    runWorkoutLines(for: session, locale: locale).compactMap { line in
        switch session.runSteps[line.steps.lowerBound].kind {
        case "recover": nil
        case "warmup", "cooldown": RunBlocksName(blocks: line.steps, text: line.title)
        default: RunBlocksName(blocks: line.steps, text: line.isHard ? line.amount : "Easy \(line.amount)", isHard: line.isHard)
        }
    }
}

/// The parts of the run as it was run. A part keeps its planned name when the
/// watch went through it from start to end: three repetitions are not "4 × 400 m".
func finishedRunNames(of log: RunLog, session: WorkoutSession?, locale: Locale = .current) -> [RunBlocksName] {
    let laps = log.timedLaps
    guard !laps.isEmpty else {
        let blocks = finishedRunBlocks(of: log, plannedKind: session?.runKind).indices
        return blocks.isEmpty ? [] : [RunBlocksName(blocks: blocks, text: "Average only")]
    }
    let ends = laps.enumerated().compactMap { index, lap in
        switch lap.kind {
        case "warmup": RunBlocksName(blocks: index..<(index + 1), text: "Warm-up")
        case "cooldown": RunBlocksName(blocks: index..<(index + 1), text: "Cool-down")
        default: nil
        }
    }
    guard let session else { return ends }
    let steps = session.runSteps
    let isRunning = { (step: RunStep) in ["run", "stride", "work"].contains(step.kind) }
    // The watch calls easy running and strides "work" too.
    let followed = zip(steps, laps).prefix { step, lap in lap.kind == (isRunning(step) ? "work" : step.kind) }.count
    let parts = plannedRunNames(for: session, locale: locale).filter { name in
        isRunning(steps[name.blocks.lowerBound]) && name.blocks.upperBound <= followed && name.blocks.allSatisfy { index in
            let step = steps[index], lap = laps[index]
            // GPS makes a sprint up to a quarter longer than it was.
            let share = step.seconds.map { lap.seconds / Double($0) } ?? Double(lap.meters) / Double(step.meters)
            return !isRunning(step) || (0.9...1.25).contains(share)
        }
    }
    return (ends + parts).sorted { $0.blocks.lowerBound < $1.blocks.lowerBound }
}

/// Where the labels start on their one line: each in the middle of its span. A
/// label may be wider than that, but where two would touch the main one stays
/// and the other goes.
func runLabelPositions(
    _ labels: [(span: ClosedRange<CGFloat>, width: CGFloat, isMain: Bool)], in width: CGFloat, spacing: CGFloat
) -> [CGFloat?] {
    var taken: [ClosedRange<CGFloat>] = []
    var positions = [CGFloat?](repeating: nil, count: labels.count)
    for index in labels.indices.filter({ labels[$0].isMain }) + labels.indices.filter({ !labels[$0].isMain }) {
        let label = labels[index]
        guard label.width <= width else { continue }
        let middle = (label.span.lowerBound + label.span.upperBound) / 2
        let start = min(max(0, middle - label.width / 2), width - label.width)
        let end = start + label.width
        guard taken.allSatisfy({ end + spacing <= $0.lowerBound || start >= $0.upperBound + spacing }) else { continue }
        taken.append(start...end)
        positions[index] = start
    }
    return positions
}

/// Where the blocks stand in a picture of a given width: in proportion to
/// their time, with a thin gap between them.
struct RunBlocksLayout {
    /// The left and right edge of each block.
    private(set) var spans: [ClosedRange<CGFloat>] = []
    private let seconds: [Double]

    /// A block narrower than `narrowest` is drawn that wide, so that a sprint
    /// stays visible in a long run; the other blocks make room for it.
    init(seconds: [Double], width: CGFloat, gap: CGFloat, narrowest: CGFloat) {
        self.seconds = seconds
        guard !seconds.isEmpty, width > 0 else {
            spans = seconds.map { _ in 0...0 }
            return
        }
        let count = CGFloat(seconds.count)
        let gap = min(gap, width / count / 3)
        let room = width - gap * (count - 1)
        let narrowest = min(narrowest, room / count)
        var widths = seconds.map { _ in narrowest }
        var wide = Array(seconds.indices)
        while true {
            let time = wide.reduce(0) { $0 + seconds[$1] }
            let share = room - narrowest * CGFloat(seconds.count - wide.count)
            for index in wide {
                widths[index] = share * CGFloat(seconds[index] / time)
            }
            let narrow = wide.filter { widths[$0] < narrowest }
            guard !narrow.isEmpty else { break }
            for index in narrow { widths[index] = narrowest }
            wide.removeAll(where: narrow.contains)
        }
        var left: CGFloat = 0
        for width in widths {
            spans.append(left...(left + width))
            left += width + gap
        }
    }

    /// Where a moment of the run is in the picture.
    func x(at time: Double) -> CGFloat {
        var start = 0.0
        for (span, length) in zip(spans, seconds) {
            if time <= start + length {
                return span.lowerBound + (span.upperBound - span.lowerBound) * CGFloat((time - start) / length)
            }
            start += length
        }
        return spans.last?.upperBound ?? 0
    }
}

/// The minutes to write under a run: round numbers, at most seven.
func runTimeMarks(totalSeconds: Double) -> [Int] {
    let minutes = Int(totalSeconds / 60)
    let step = [5, 10, 20, 30, 60, 120].first { minutes / $0 <= 6 } ?? 240
    return Array(stride(from: 0, through: minutes, by: step))
}

extension RunLap {
    /// A work leg with a pace.
    var isRepetition: Bool { kind == "work" && meters > 0 && seconds > 0 }
}

/// The one number a finished run is about.
struct RunHeadline: Equatable {
    var value: String
    var unit: String
    var caption: String
}

/// The average pace of the repetitions, of a timed 5K its time, and of any other
/// run its average pace. Where the plan asked for a heart rate, the one that was
/// run stands beside it.
func runHeadline(of log: RunLog, session: WorkoutSession?) -> RunHeadline {
    let repetitions = repetitionLaps(log.laps, plannedKind: session?.runKind)
    let pace = repetitions.isEmpty ? averagePaceSecPerKm(of: log) : averagePaceSecPerKm(of: repetitions)
    let heartRate = repetitions.isEmpty ? log.averageHr : averageHeartRate(of: repetitions)
    let heartRateText = session?.runTargetType == .hr && heartRate > 0 ? ", \(heartRate) bpm" : ""
    if repetitions.count > 1 {
        return RunHeadline(value: format(seconds: pace), unit: "/km", caption: "Average of \(repetitions.count) repetitions\(heartRateText)")
    }
    let block = repetitions.first
    let distance = runDistanceText(km: block.map { Double($0.meters) / 1_000 } ?? log.distanceKm)
    let time = movingTimeText(seconds: block.map { Int($0.seconds.rounded()) } ?? log.movingSeconds)
    return block != nil && session?.isFiveKTest == true
        ? RunHeadline(value: time, unit: "", caption: "\(distance) at \(runPaceText(secondsPerKm: pace))")
        : RunHeadline(value: format(seconds: pace), unit: "/km", caption: "\(distance) in \(time)\(heartRateText)")
}

/// The target of a quality run is meant for its repetitions: next to the pace of
/// the whole run, warm-up and jogs included, it would only mislead.
func isRunComparableWithPlan(_ log: RunLog, session: WorkoutSession?) -> Bool {
    guard let session else { return false }
    return session.runKind?.isQuality != true || !repetitionLaps(log.laps, plannedKind: session.runKind).isEmpty
}

/// The planned pace and the blocks it was meant for.
func runTarget(of log: RunLog, session: WorkoutSession?) -> (pace: ClosedRange<Int>, blocks: ClosedRange<Int>)? {
    guard let pace = plannedPace(of: session), isRunComparableWithPlan(log, session: session) else { return nil }
    let blocks = finishedRunBlocks(of: log, plannedKind: session?.runKind)
    let isQuality = session?.runKind?.isQuality ?? false
    let meant = blocks.indices.filter { !isQuality || blocks[$0].isHard == true }
    guard let first = meant.first, let last = meant.last else { return nil }
    return (pace, first...last)
}

/// How the run went against its planned pace: each repetition, or each whole
/// kilometre of a steady run. Strides and the jogs between them say nothing about
/// the pace of an easy run, so with those there is no verdict.
func runVerdict(of log: RunLog, session: WorkoutSession?) -> String? {
    guard let planned = plannedPace(of: session), isRunComparableWithPlan(log, session: session) else { return nil }
    let repetitions = repetitionLaps(log.laps, plannedKind: session?.runKind)
    if !repetitions.isEmpty {
        return plannedPaceVerdict(paces: repetitions.map { averagePaceSecPerKm(of: [$0]) }, planned: planned)
    }
    let blocks = finishedRunBlocks(of: log, plannedKind: session?.runKind)
    let pace = averagePaceSecPerKm(of: log)
    guard pace > 0, !blocks.contains(where: { $0.kind == "work" && $0.isHard == true }) else { return nil }
    if !log.timedLaps.isEmpty, let kilometres = wholeKilometres(of: blocks), kilometres > 1 {
        return plannedPaceVerdict(paces: blocks.prefix(kilometres).map(\.pace), planned: planned, areKilometres: true)
    }
    return plannedPaceVerdict(paces: [pace], planned: planned)
}

/// The watch's own average, or the one that follows from distance and time; 0 without those.
func averagePaceSecPerKm(of log: RunLog) -> Int {
    if log.averagePaceSecPerKm > 0 { return log.averagePaceSecPerKm }
    guard log.distanceKm > 0, log.movingSeconds > 0 else { return 0 }
    return Int((Double(log.movingSeconds) / log.distanceKm).rounded())
}

/// What the watch measured in a 5K test: the one timed block, when it is 5 km.
func timedFiveKSeconds(of laps: [RunLap]) -> Int? {
    let blocks = laps.filter(\.isRepetition)
    guard blocks.count == 1, let block = blocks.first, (4_950...5_050).contains(block.meters) else { return nil }
    return Int(block.seconds.rounded())
}

/// How the repetitions or kilometres went against the planned pace: "All 6 faster
/// than planned". Neutral, because faster is not always better.
func plannedPaceVerdict(paces: [Int], planned: ClosedRange<Int>, areKilometres: Bool = false) -> String {
    let unit = areKilometres ? " km" : ""
    // Closer than this, a watch cannot tell the difference.
    let margin = 3
    let faster = paces.count { $0 < planned.lowerBound - margin }
    let slower = paces.count { $0 > planned.upperBound + margin }
    let met = paces.count - faster - slower
    func all(_ text: String) -> String {
        switch paces.count {
        case 1: text.prefix(1).uppercased() + text.dropFirst()
        case 2: "Both\(unit) \(text)"
        default: "All \(paces.count)\(unit) \(text)"
        }
    }
    if met == paces.count { return all("at the planned pace") }
    if faster == paces.count { return all("faster than planned") }
    if slower == paces.count { return all("slower than planned") }
    if met == 0 { return "\(faster)\(unit) faster and \(slower) slower than planned" }
    return ["\(met)\(unit) at the planned pace", faster > 0 ? "\(faster) faster" : nil, slower > 0 ? "\(slower) slower" : nil]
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

/// The run that was finished last today, for the Today tab. One logged by hand
/// without a distance and a time has nothing to show.
func finishedRun(
    from sessions: [WorkoutSession], runLogs: [RunLog], now: Date
) -> (session: WorkoutSession, log: RunLog)? {
    sessions
        .filter { $0.isRun && [.completed, .partial].contains($0.status) && isDay($0.scheduledDate, daysFrom: now) }
        .compactMap { session in runLogs.first { $0.sessionId == session.id }.map { (session, $0) } }
        .filter { !finishedRunBlocks(of: $0.1, plannedKind: $0.0.runKind).isEmpty }
        .max { $0.1.completedAt < $1.1.completedAt }
}

// MARK: - Drawing

private func pixels(_ value: CGFloat, _ displayScale: CGFloat) -> CGFloat {
    (value * displayScale).rounded() / displayScale
}

/// The blocks on whole pixels, so that every line between them is as thin.
private func runBlockFrames(
    _ layout: RunBlocksLayout, _ blocks: [RunBlock], scale: RunBlocksScale, fullHeight: CGFloat, ground: CGFloat, displayScale: CGFloat
) -> [CGRect] {
    let spans = layout.spans
    return spans.indices.map { index in
        let left = pixels(spans[index].lowerBound, displayScale)
        var right = pixels(spans[index].upperBound, displayScale)
        if index + 1 < spans.count {
            let gap = spans[index + 1].lowerBound - spans[index].upperBound
            right = pixels(spans[index + 1].lowerBound, displayScale) - max(1 / displayScale, pixels(gap, displayScale))
        }
        let height = pixels(fullHeight * CGFloat(scale.height(of: blocks[index].speed)), displayScale)
        return CGRect(x: left, y: ground - height, width: max(1 / displayScale, right - left), height: height)
    }
}

private extension GraphicsContext {
    func fill(_ blocks: [RunBlock], in frames: [CGRect]) {
        for (block, frame) in zip(blocks, frames) {
            fill(Path(frame), with: .color(block.isHard.map { $0 ? AppTheme.runHard : AppTheme.runEasy } ?? AppTheme.runUnknown))
        }
    }
}

/// A run as a strip of blocks, for a row of the plan or the history.
struct RunBlocksStrip: View {
    @Environment(\.displayScale) private var displayScale
    var blocks: [RunBlock]

    private static let fullHeight: CGFloat = 30

    var body: some View {
        let scale = RunBlocksScale(blocks)
        Canvas { context, size in
            let layout = RunBlocksLayout(seconds: blocks.map(\.seconds), width: size.width, gap: 1, narrowest: 2)
            context.fill(blocks, in: runBlockFrames(
                layout, blocks, scale: scale, fullHeight: Self.fullHeight, ground: size.height, displayScale: displayScale
            ))
        }
        .frame(height: (Self.fullHeight * CGFloat(scale.tallest)).rounded(.up))
        .accessibilityHidden(true)
    }
}

/// A run in blocks, as in TrainingPeaks and on the watch: the names above them,
/// a thin line between them and the minutes or kilometres under them.
struct RunBlocksChart: View {
    @Environment(\.displayScale) private var displayScale
    @ScaledMetric(relativeTo: .caption) private var textLine: CGFloat = 18

    private let blocks: [RunBlock]
    private let names: [RunBlocksName]
    /// The planned pace to hold a finished run against, as a band.
    private let target: (pace: ClosedRange<Int>, blocks: ClosedRange<Int>)?
    /// Whether the watch measured every block on its own.
    private let hasPaces: Bool
    private let spoken: String

    private static let fullHeight: CGFloat = 104
    static let targetColor = AppTheme.text.opacity(0.18)

    init(planned session: WorkoutSession) {
        blocks = plannedRunBlocks(for: session)
        names = plannedRunNames(for: session)
        target = nil
        hasPaces = false
        let whole = session.plannedDistanceKm > 0 ? runDistanceText(km: session.plannedDistanceKm) : "\(session.estimatedDurationMinutes) min"
        spoken = names.isEmpty ? whole : names.map(\.text).joined(separator: ", ")
    }

    init(finished log: RunLog, session: WorkoutSession?) {
        blocks = finishedRunBlocks(of: log, plannedKind: session?.runKind)
        names = finishedRunNames(of: log, session: session)
        target = runTarget(of: log, session: session)
        hasPaces = !log.timedLaps.isEmpty
        let paces = blocks.filter { $0.speed > 0 }.map { format(seconds: $0.pace) }
        spoken = (names.isEmpty ? paces : names.map(\.text)).joined(separator: ", ")
    }

    var body: some View {
        let scale = RunBlocksScale(blocks, plannedPace: target?.pace)
        let sky = names.isEmpty ? 1 : textLine
        let ground = sky + (Self.fullHeight * CGFloat(scale.tallest)).rounded(.up)
        Canvas { context, size in
            let layout = RunBlocksLayout(seconds: blocks.map(\.seconds), width: size.width, gap: 1.5, narrowest: 3)
            let frames = runBlockFrames(
                layout, blocks, scale: scale, fullHeight: Self.fullHeight, ground: ground, displayScale: displayScale
            )
            context.fill(blocks, in: frames)
            drawTarget(in: context, frames: frames, scale: scale, ground: ground, width: size.width)
            context.fill(Path(CGRect(x: 0, y: ground, width: size.width, height: 1)), with: .color(AppTheme.post))
            drawNames(in: context, frames: frames, width: size.width)
            // The minutes, or the kilometres when every block is one.
            let kilometres = runKilometreMarks(blocks, layout: layout)
            drawScale(kilometres ?? runTimeMarks(blocks, layout: layout), in: context, y: ground + 4, width: size.width)
            if hasPaces {
                drawPaces(in: context, frames: frames, kilometres: kilometres, top: sky)
            }
        }
        .frame(height: ground + 4 + textLine)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isImage)
        .accessibilityLabel("Run in blocks")
        .accessibilityValue(spoken)
    }

    private func text(_ text: String, _ weight: TrailFont.Weight, _ color: Color) -> Text {
        Text(text).font(.trail(12, weight, relativeTo: .caption1)).foregroundStyle(color)
    }

    /// A band over the blocks the pace was meant for: at target a block ends inside
    /// it. It sticks out a little, to be seen next to a block that is higher.
    private func drawTarget(in context: GraphicsContext, frames: [CGRect], scale: RunBlocksScale, ground: CGFloat, width: CGFloat) {
        guard let target else { return }
        func y(_ pace: Int) -> CGFloat {
            pixels(ground - Self.fullHeight * CGFloat(scale.height(of: 1_000 / Double(pace))), displayScale)
        }
        let left = max(0, frames[target.blocks.lowerBound].minX - 6)
        let right = min(width, frames[target.blocks.upperBound].maxX + 6)
        let top = y(target.pace.lowerBound)
        let height = max(2, y(target.pace.upperBound) - top)
        context.fill(Path(CGRect(x: left, y: top, width: right - left, height: height)), with: .color(Self.targetColor))
    }

    private func drawNames(in context: GraphicsContext, frames: [CGRect], width: CGFloat) {
        drawLine(of: names.map { name in
            (
                text: text(name.text, name.isHard ? .semibold : .medium, name.isHard ? AppTheme.text : AppTheme.bodyText),
                span: frames[name.blocks.lowerBound].minX...frames[name.blocks.upperBound - 1].maxX, isMain: name.isHard
            )
        }, in: context, y: textLine - 4, anchor: .bottomLeading, width: width, spacing: 8)
    }

    private func drawScale(_ marks: [RunScaleMark], in context: GraphicsContext, y: CGFloat, width: CGFloat) {
        // The last one has the unit.
        drawLine(of: marks.map { mark in
            (text: text(mark.text, .regular, AppTheme.muted), span: mark.x...mark.x, isMain: mark == marks.last)
        }, in: context, y: y, anchor: .topLeading, width: width, spacing: 3)
    }

    private func drawLine(
        of labels: [(text: Text, span: ClosedRange<CGFloat>, isMain: Bool)],
        in context: GraphicsContext, y: CGFloat, anchor: UnitPoint, width: CGFloat, spacing: CGFloat
    ) {
        let texts = labels.map { context.resolve($0.text) }
        let widths = texts.map { $0.measure(in: CGSize(width: CGFloat.infinity, height: .infinity)).width }
        let positions = runLabelPositions(zip(labels, widths).map { (span: $0.span, width: $1, isMain: $0.isMain) }, in: width, spacing: spacing)
        for (text, start) in zip(texts, positions) {
            if let start {
                context.draw(text, at: CGPoint(x: start, y: y), anchor: anchor)
            }
        }
    }

    /// The pace of every block that has room for it; the jogs go without. In a very
    /// long run only the kilometres with a number under them have one.
    private func drawPaces(in context: GraphicsContext, frames: [CGRect], kilometres: [RunScaleMark]?, top: CGFloat) {
        let isSteady = blocks.allSatisfy { $0.kind == "run" }
        let isCrowded = (frames.last?.maxX ?? 0) / CGFloat(max(1, frames.count)) < 20
        let paces = zip(blocks, frames).filter { block, frame in
            guard block.kind != "recover", block.speed > 0 else { return false }
            return !isCrowded || (kilometres?.contains { frame.minX...frame.maxX ~= $0.x } ?? true)
        }.map { block, frame in
            let isMain = isSteady || block.isHard == true
            func label(_ color: Color) -> Text { text(format(seconds: block.pace), isMain ? .semibold : .medium, color) }
            return (
                inside: label(block.isHard == true ? .white : isMain ? AppTheme.text : AppTheme.bodyText),
                above: label(isMain ? AppTheme.text : AppTheme.bodyText), frame: frame
            )
        }
        let sizes = paces.map { context.resolve($0.inside).measure(in: CGSize(width: CGFloat.infinity, height: .infinity)) }
        for (pace, spot) in zip(paces, runPaceSpots(sizes: sizes, frames: paces.map(\.frame), isSteady: isSteady, top: top)) {
            guard let spot else { continue }
            var context = context
            context.translateBy(x: pace.frame.midX, y: spot.y)
            if spot.isUpright {
                context.rotate(by: .degrees(-90))
            }
            context.draw(spot.isInside ? pace.inside : pace.above, at: .zero, anchor: spot.isUpright ? .leading : .bottom)
        }
    }
}

/// Where the pace of a block stands.
struct RunPaceSpot: Equatable {
    var y: CGFloat
    var isInside: Bool
    var isUpright: Bool
}

/// On the foot of its block, or just above a block that is too low for it, like a
/// kilometre with a stop in it. Nil for a block without room. The kilometres of a
/// steady run all have theirs, upright when they are narrow, or none has.
func runPaceSpots(sizes: [CGSize], frames: [CGRect], isSteady: Bool, top: CGFloat) -> [RunPaceSpot?] {
    let labels = Array(zip(sizes, frames))
    // The last kilometre is often a short one: it does not decide for the others.
    let isUpright = isSteady && !labels.dropLast().allSatisfy { size, frame in size.width + 7 <= frame.width }
    let spots = labels.map { size, frame -> RunPaceSpot? in
        // Digits are lower than their line.
        let (width, height) = isUpright ? (size.height * 0.75, size.width + 8) : (size.width + 7, size.height + 6)
        guard width <= frame.width else { return nil }
        if height <= frame.height {
            return RunPaceSpot(y: frame.maxY - (isUpright ? 5 : 3), isInside: true, isUpright: isUpright)
        }
        let foot = frame.minY - (isUpright ? 4 : 1)
        return foot - (isUpright ? size.width : size.height) >= top
            ? RunPaceSpot(y: foot, isInside: false, isUpright: isUpright)
            : nil
    }
    return isSteady && spots.dropLast().contains(nil) ? spots.map { _ in nil } : spots
}

/// The planned run on top of the card with its numbers.
struct PlannedRunBlocks: View {
    var session: WorkoutSession

    var body: some View {
        if !plannedRunBlocks(for: session).isEmpty {
            RunBlocksChart(planned: session)
                .padding(.top, 14)
                .padding(.bottom, 8)
            Hairline()
        }
    }
}

/// A number under the blocks.
struct RunScaleMark: Equatable {
    var text: String
    var x: CGFloat
}

/// Round numbers of minutes, at most seven: "0", "10", "20", "30 min".
func runTimeMarks(_ blocks: [RunBlock], layout: RunBlocksLayout) -> [RunScaleMark] {
    let minutes = runTimeMarks(totalSeconds: blocks.reduce(0) { $0 + $1.seconds })
    return minutes.map { RunScaleMark(text: $0 == minutes.last ? "\($0) min" : "\($0)", x: layout.x(at: Double($0) * 60)) }
}

/// How many whole kilometres there are when every block is one. The last one may
/// have the last metres of the run in it, or be shorter and not count. Nil for any
/// other run.
private func wholeKilometres(of blocks: [RunBlock]) -> Int? {
    let meters = blocks.map { $0.speed * $0.seconds }
    guard blocks.count > 1, blocks.allSatisfy({ $0.kind == "run" }), let last = meters.last, last < 1_150,
          meters.dropLast().allSatisfy((950...1_050).contains) else { return nil }
    return last >= 900 ? blocks.count : blocks.count - 1
}

/// "1", "2", "3 km" when every block is a kilometre. Nil for any other run.
func runKilometreMarks(_ blocks: [RunBlock], layout: RunBlocksLayout) -> [RunScaleMark]? {
    guard let whole = wholeKilometres(of: blocks) else { return nil }
    let pitch = (layout.spans.last?.upperBound ?? 0) / CGFloat(blocks.count)
    let step = [1, 2, 5, 10].first { pitch * CGFloat($0) >= 28 } ?? 20
    let numbers = Array(stride(from: step, through: whole, by: step))
    return numbers.map { number in
        let span = layout.spans[number - 1]
        return RunScaleMark(text: number == numbers.last ? "\(number) km" : "\(number)", x: (span.lowerBound + span.upperBound) / 2)
    }
}

// MARK: - The result of a finished run

/// What became of a run: its one number against the plan, the run in blocks and
/// a row for every repetition. The run's own pace mixes in the warm-up, the jogs
/// and the cool-down, so with repetitions the number is theirs.
struct RunResultCard: View {
    var log: RunLog
    var session: WorkoutSession?
    /// On Today: the picture and the way to the run, without the rows.
    var isSummary = false

    var body: some View {
        let repetitions = repetitionLaps(log.laps, plannedKind: session?.runKind)
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 0) {
                header(runHeadline(of: log, session: session), verdict: runVerdict(of: log, session: session))
                    .padding(.horizontal, 14)
                    .padding(.top, 14)
                    .padding(.bottom, 12)
                RunBlocksChart(finished: log, session: session)
                    .accessibilityHidden(isSummary)
                    .padding(.horizontal, 14)
                    .padding(.bottom, 10)
                if isSummary {
                    Hairline()
                    openRow
                } else if repetitions.count > 1 {
                    let paces = repetitions.map { averagePaceSecPerKm(of: [$0]) }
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

    private func header(_ headline: RunHeadline, verdict: String?) -> some View {
        let planned = isRunComparableWithPlan(log, session: session) ? session.flatMap(runTargetRangeText(session:)) : nil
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

    private func result(_ headline: RunHeadline) -> some View {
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
                // The key to the band; a heart rate has none.
                if session?.runTargetType == .pace {
                    RunBlocksChart.targetColor
                        .frame(width: 18, height: 8)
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
                if isFastest, namesFastest {
                    Text("Fastest")
                        .font(.trail(14, .regular, relativeTo: .subheadline))
                        .foregroundStyle(AppTheme.muted)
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
}
