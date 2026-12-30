import SwiftUI

/// The half year in outline: what it may bring, how much every week holds, and
/// what comes first when. A direction, not workouts: those come with the plan.
struct CalendarHalfYear: View {
    let words: CalendarWords
    let results: [ExpectedResult]
    /// How much of the landscape stays in sight between the sky and the sheet.
    let mountains: CGFloat
    let tabTaps: Int
    @State private var tappedWeek: Date?

    var body: some View {
        let weeks = words.training.seasonWeeks
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let outline = words.training.season?.outline, let last = words.lastSeasonDay {
                    let now = weeks.current(on: words.training.today)
                    let chosen = weeks.firstIndex { $0.start == tappedWeek } ?? now ?? 0
                    if let change = words.seasonChange {
                        ChangeCard(text: change)
                    }
                    SeasonSection("What to expect by \(last.formatted(.dateTime.day().month(.wide)))") {
                        ExpectedResults(results: results)
                    }
                    VStack(alignment: .leading, spacing: 10) {
                        QuietText("You never have to catch up on a missed workout.")
                        RunningWeeks(words: words, weeks: weeks, now: now, chosen: chosen) { tappedWeek = weeks[$0].start }
                        StrengthWeeks(words: words, weeks: weeks, now: now, chosen: chosen) { tappedWeek = weeks[$0].start }
                    }
                    .sensoryFeedback(.selection, trigger: chosen)
                    SeasonSection("The way there") {
                        SeasonProse(outline.summary)
                        SeasonParts(parts: words.seasonParts, today: words.training.today)
                    }
                    if !outline.later.isEmpty {
                        SeasonSection("After that") { SeasonProse(outline.later) }
                    }
                    let sources = results.compactMap(\.source) + outline.assumptions
                    SeasonSection("What it is based on") {
                        VStack(alignment: .leading, spacing: 7) {
                            ForEach(sources, id: \.self) { NoteText($0) }
                            NoteText(words.seasonNote)
                        }
                    }
                } else {
                    QuietText("Your coach writes the half year with the next plan, tonight at the latest.")
                }
            }
            .padding(.horizontal, AppTheme.screenMargin)
            .padding(.top, 20)
            .padding(.bottom, 48)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(CalendarSheet().fill(AppTheme.background))
            .padding(.top, mountains)
        }
        .scrollIndicators(.hidden)
        .clipShape(CalendarSheet())
        .onChange(of: tabTaps) { tappedWeek = nil }
    }
}

private struct SeasonSection<Content: View>: View {
    var title: String
    @ViewBuilder var content: Content

    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(title)
                .font(.trail(18, .bold, relativeTo: .headline))
                .foregroundStyle(AppTheme.text)
                .accessibilityAddTraits(.isHeader)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Something the coach wrote.
private struct SeasonProse: View {
    var text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.lockinBody)
            .foregroundStyle(AppTheme.bodyText)
            .lineSpacing(2)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// What is different in a half year that was written again.
private struct ChangeCard: View {
    var text: String

    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            Image(systemName: "arrow.triangle.branch")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(AppTheme.text)
                .frame(width: 24, height: 22)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text("Changed")
                    .font(.lockinRowTitle)
                    .foregroundStyle(AppTheme.text)
                SeasonProse(text)
            }
            Spacer(minLength: 0)
        }
        .card(padding: 14)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - What to expect

/// A result the athlete may have at the end of the half year, next to where
/// they are now.
struct ExpectedResult: Equatable {
    var title: String
    /// The charts count a whole week, this is one set.
    var unit = ""
    var now: Int
    var goal: Int
    var expected: SeasonOutline.Expectation
    var isTime = false
    /// Nobody measured `now` yet.
    var isEstimate = false

    /// The race first, then the three exercises with their best since the plan started.
    static func all(_ expected: SeasonOutline.Expectations, profile: UserProfile, race: RaceGoal?, logs: [PerformanceLog], calendar: Calendar = .current) -> [Self] {
        let logs = logs.filter { $0.completedAt >= calendar.startOfDay(for: profile.planBlockStartedAt) }
        func best(_ baseline: Int, _ value: KeyPath<PerformanceLog, Int>, _ isLogged: KeyPath<PerformanceLog, Bool>) -> Int {
            logs.filter { $0[keyPath: isLogged] }.map { $0[keyPath: value] }.reduce(baseline, max)
        }
        var results = [
            Self(title: "Push-ups", unit: "in one set", now: best(profile.baselinePushUps, \.pushUps, \.loggedPushUps), goal: profile.goalPushUps, expected: expected.pushUps),
            Self(title: "Pull-ups", unit: "in one set", now: best(profile.baselinePullUps, \.pullUps, \.loggedPullUps), goal: profile.goalPullUps, expected: expected.pullUps),
            Self(
                title: "Plank", unit: "in one hold", now: best(profile.baselinePlankSeconds, \.plankSeconds, \.loggedPlankSeconds),
                goal: profile.goalPlankSeconds, expected: expected.plankSeconds, isTime: true
            )
        ]
        if let race, race.currentSeconds > 0 {
            let km = race.distanceKm
            results.insert(Self(
                title: km == km.rounded() ? "\(Int(km))K" : runDistanceText(km: km), now: race.currentSeconds, goal: race.goalSeconds,
                expected: expected.raceSeconds, isTime: true, isEstimate: race.currentMeasuredAt == nil
            ), at: 0)
        }
        return results
    }

    private var range: SeasonOutline.Amount? {
        guard let low = expected.low, let high = expected.high else { return nil }
        return .init(low: low, high: high)
    }

    /// Still open: only a test can tell.
    var isOpen: Bool { range == nil }

    var value: String { range.map { rangeText($0) { text(Int($0)) } } ?? "After a test" }

    var caption: String {
        "now \(isEstimate ? "about " : "")\(text(now))" + (goal > 0 ? ", goal \(text(goal))" : "")
    }

    /// Where the coach has it from.
    var source: String? { expected.note.isEmpty ? nil : "\(title): \(expected.note)" }

    private func text(_ value: Int) -> String {
        isTime ? movingTimeText(seconds: value) : "\(value)"
    }
}

private struct ExpectedResults: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    var results: [ExpectedResult]

    var body: some View {
        let column = GridItem(.flexible(), spacing: 14, alignment: .topLeading)
        LazyVGrid(columns: dynamicTypeSize.isAccessibilitySize ? [column] : [column, column], alignment: .leading, spacing: 13) {
            ForEach(results, id: \.title) { result in
                VStack(alignment: .leading, spacing: 0) {
                    (Text(result.title).font(.trail(14, .semibold, relativeTo: .subheadline))
                        + Text(result.unit.isEmpty ? "" : " \(result.unit)").font(.trail(14, .regular, relativeTo: .subheadline)))
                        .foregroundStyle(AppTheme.muted)
                    Text(result.value)
                        .font(.trail(22, .bold, relativeTo: .title3).monospacedDigit())
                        .foregroundStyle(result.isOpen ? AppTheme.muted : AppTheme.text)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                    Text(result.caption)
                        .font(.lockinMeta.monospacedDigit())
                        .foregroundStyle(AppTheme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .card(padding: 14)
    }
}

// MARK: - The weeks

private let atLeastTint = Color(trailHex: 0x84909A)
private let atMostTint = Color(trailHex: 0xCBD3D8)

private struct RunningWeeks: View {
    var words: CalendarWords
    var weeks: [SeasonWeek]
    var now: Int?
    var chosen: Int
    var onChoose: (Int) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Fitting {
                WeeksTitle(icon: "figure.run", title: "Running", unit: "km a week")
                Spacer(minLength: 0)
                key
            }
            VStack(alignment: .leading, spacing: 0) {
                Fitting {
                    AmountText(track: .running, week: weeks[chosen], size: 22)
                    DoneText(track: .running, week: weeks[chosen])
                }
                Text(words.about(weeks[chosen], .running))
                    .font(.lockinMeta.monospacedDigit())
                    .foregroundStyle(AppTheme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityHidden(true)
            SeasonChart(track: .running, words: words, weeks: weeks, chosen: chosen, height: 92, onChoose: onChoose)
            MonthNames(weeks: weeks, now: now, onChoose: onChoose)
        }
        .card(padding: 14)
    }

    private var key: some View {
        HStack(spacing: 9) {
            ForEach([("from", atLeastTint), ("up to", atMostTint)], id: \.0) { text, tint in
                HStack(spacing: 4) {
                    RoundedRectangle(cornerRadius: 2, style: .continuous).fill(tint).frame(width: 9, height: 9)
                    Text(text)
                        .font(.trail(12.5, .regular, relativeTo: .caption1, maximum: 18))
                        .foregroundStyle(AppTheme.muted)
                }
            }
        }
        .accessibilityHidden(true)
    }
}

/// The strict work of a week, by exercise: each has its own aim.
private struct StrengthWeeks: View {
    var words: CalendarWords
    var weeks: [SeasonWeek]
    var now: Int?
    var chosen: Int
    var onChoose: (Int) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 1) {
                WeeksTitle(icon: "dumbbell.fill", title: "Strength", unit: "weekly total of all sets")
                Text(words.about(weeks[chosen], .pushUps))
                    .font(.lockinMeta.monospacedDigit())
                    .foregroundStyle(AppTheme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityHidden(true)
            }
            TestFlags(weeks: weeks, title: "Tests") { week in week.tests.contains(where: \.isOfStrength) }
            ForEach([SeasonTrack.pushUps, .pullUps, .plank], id: \.self) { track in
                if weeks.contains(where: { track.amount(in: $0.outline) != nil }) {
                    Fitting {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(track.title)
                                .font(.trail(15, .semibold, relativeTo: .subheadline))
                                .foregroundStyle(AppTheme.text)
                            Text(track.aim(of: weeks[chosen]).lowercased())
                                .font(.trail(14, .regular, relativeTo: .subheadline))
                                .foregroundStyle(AppTheme.muted)
                        }
                        Spacer(minLength: 0)
                        HStack(alignment: .firstTextBaseline, spacing: 9) {
                            DoneText(track: track, week: weeks[chosen])
                            AmountText(track: track, week: weeks[chosen], size: 17)
                        }
                    }
                    // Nearer to its own bars than to those of the exercise above it.
                    .padding(.top, track == .pushUps ? 3 : 13)
                    .accessibilityHidden(true)
                    SeasonChart(track: track, words: words, weeks: weeks, chosen: chosen, height: 52, onChoose: onChoose)
                }
            }
            MonthNames(weeks: weeks, now: now, onChoose: onChoose)
        }
        .card(padding: 14)
    }
}

private struct WeeksTitle: View {
    var icon: String
    var title: String
    var unit: String

    var body: some View {
        Fitting(spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 14, weight: .semibold))
                    .accessibilityHidden(true)
                Text(title)
                    .font(.lockinRowTitle)
            }
            Text(unit)
                .font(.trail(14, .regular, relativeTo: .subheadline))
                .foregroundStyle(AppTheme.muted)
        }
        .foregroundStyle(AppTheme.text)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// Next to each other, or below each other where the text is too large for that.
private struct Fitting<Content: View>: View {
    var spacing: CGFloat = 9
    @ViewBuilder var content: Content

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: spacing) { content }
            VStack(alignment: .leading, spacing: 2) { content }
        }
    }
}

/// "16–18 km"
private struct AmountText: View {
    var track: SeasonTrack
    var week: SeasonWeek
    var size: CGFloat

    var body: some View {
        Text(track.amount(in: week.outline).map(track.text) ?? "–")
            .font(.trail(size, .bold, relativeTo: .headline).monospacedDigit())
            .foregroundStyle(AppTheme.text)
    }
}

/// How much of it is done, once there is something.
private struct DoneText: View {
    var track: SeasonTrack
    var week: SeasonWeek

    var body: some View {
        if let done = week.done[track], done > 0 {
            HStack(spacing: 4) {
                RoundedRectangle(cornerRadius: 2, style: .continuous).fill(AppTheme.markerGreen).frame(width: 9, height: 9)
                Text("\(track.number(done)) done")
                    .font(.trail(14, .regular, relativeTo: .subheadline).monospacedDigit())
                    .foregroundStyle(AppTheme.muted)
            }
        }
    }
}

/// A flag over every week with a test, and what they are in the room of the axis.
private struct TestFlags: View {
    var weeks: [SeasonWeek]
    var title = ""
    var isTested: (SeasonOutline.Week) -> Bool

    var body: some View {
        let tested = weeks.indices.filter { isTested(weeks[$0].outline) }
        WeekLayout(count: weeks.count) {
            ForEach(tested, id: \.self) { index in
                RaceIcon(size: 17)
                    .frame(maxWidth: .infinity)
                    .over(index..<index + 1)
            }
        }
        .frame(height: 17)
        .padding(.trailing, SeasonChart.axisWidth)
        .overlay(alignment: .trailing) {
            if !tested.isEmpty {
                Text(title)
                    .font(.trail(12, .regular, relativeTo: .caption1, maximum: 13))
                    .foregroundStyle(AppTheme.muted)
                    .fixedSize()
            }
        }
        .accessibilityHidden(true)
    }
}

/// The aims, the tests and a bar for every week. A tap or a finger that slides
/// over it chooses a week in all charts.
private struct SeasonChart: View {
    static let axisWidth: CGFloat = 34
    var track: SeasonTrack
    var words: CalendarWords
    var weeks: [SeasonWeek]
    var chosen: Int
    var height: CGFloat
    var onChoose: (Int) -> Void

    var body: some View {
        VStack(spacing: 5) {
            WeekLayout(count: weeks.count) {
                ForEach(track.phases(in: weeks), id: \.weeks.lowerBound) { phase in
                    PhaseLine(title: phase.title, isChosen: phase.weeks.contains(chosen))
                        .over(phase.weeks)
                }
            }
            .padding(.trailing, Self.axisWidth)
            VStack(spacing: 3) {
                // The strength tests have one row for the three exercises.
                if track == .running {
                    TestFlags(weeks: weeks) { week in week.tests.contains { !$0.isOfStrength } }
                }
                bars
            }
            .overlay {
                SlideArea { x in onChoose(min(weeks.count - 1, max(0, Int(x * CGFloat(weeks.count))))) }
                    .padding(.trailing, Self.axisWidth)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(track.title) by week")
        .accessibilityValue(words.spokenText(weeks[chosen], track))
        .accessibilityAdjustableAction { direction in
            let next = chosen + (direction == .increment ? 1 : -1)
            if weeks.indices.contains(next) { onChoose(next) }
        }
        .accessibilityIdentifier("season-chart-\(track)")
    }

    private var bars: some View {
        let highest = weeks.map { max(track.amount(in: $0.outline)?.high ?? 0, $0.done[track] ?? 0) }.max() ?? 0
        let lines = [0] + track.axis(highest)
        let top = max(highest, lines.last ?? 1)
        func high(_ value: Double) -> CGFloat { CGFloat(value / top) * height }
        return ZStack(alignment: .bottom) {
            ForEach(lines, id: \.self) { line in
                Rectangle()
                    .fill(AppTheme.divider)
                    .frame(height: 1)
                    .padding(.trailing, Self.axisWidth)
                    .overlay(alignment: .trailing) {
                        Text(track.number(line))
                            .font(.trail(12, .regular, relativeTo: .caption1, maximum: 13).monospacedDigit())
                            .foregroundStyle(AppTheme.muted)
                            .fixedSize()
                    }
                    .offset(y: -high(line))
            }
            WeekLayout(count: weeks.count) {
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(AppTheme.text.opacity(0.09))
                    .over(chosen..<chosen + 1)
                ForEach(weeks.indices, id: \.self) { index in
                    let amount = track.amount(in: weeks[index].outline)
                    ZStack(alignment: .bottom) {
                        Rectangle().fill(atMostTint).frame(height: high(amount?.high ?? 0))
                        Rectangle().fill(index == chosen ? AppTheme.text : atLeastTint).frame(height: high(amount?.low ?? 0))
                        Rectangle().fill(AppTheme.markerGreen).frame(height: high(weeks[index].done[track] ?? 0))
                    }
                    .clipShape(UnevenRoundedRectangle(topLeadingRadius: 3, topTrailingRadius: 3, style: .continuous))
                    .padding(.horizontal, 1.75)
                    .frame(maxHeight: .infinity, alignment: .bottom)
                    .over(index..<index + 1)
                }
            }
            .padding(.trailing, Self.axisWidth)
        }
        .frame(height: height)
    }
}

/// Where a finger taps or slides sideways, from 0 to 1. Up and down stays
/// scrolling: a drag gesture of SwiftUI holds the scroll view back.
private struct SlideArea: UIViewRepresentable {
    var onTouch: (CGFloat) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        let slide = UIPanGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.touch))
        slide.delegate = context.coordinator
        view.addGestureRecognizer(slide)
        view.addGestureRecognizer(UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.touch)))
        return view
    }

    func updateUIView(_ view: UIView, context: Context) {
        context.coordinator.onTouch = onTouch
    }

    @MainActor final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var onTouch: (CGFloat) -> Void = { _ in }

        @objc func touch(_ recognizer: UIGestureRecognizer) {
            guard let view = recognizer.view, view.bounds.width > 0 else { return }
            onTouch(recognizer.location(in: view).x / view.bounds.width)
        }

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let speed = (recognizer as? UIPanGestureRecognizer)?.velocity(in: recognizer.view) else { return true }
            return abs(speed.x) > abs(speed.y)
        }
    }
}

/// What a few weeks aim at, over a line as long as they last. Two or three weeks
/// can be too short for a name.
private struct PhaseLine: View {
    var title: String
    var isChosen: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            ViewThatFits(in: .horizontal) {
                Text(title).font(.trail(12, .semibold, relativeTo: .caption1, maximum: 13))
                Text(title.replacingOccurrences(of: " ", with: "\n")).font(.trail(11, .semibold, relativeTo: .caption1, maximum: 11))
                Color.clear.frame(width: 1, height: 1)
            }
            .foregroundStyle(isChosen ? AppTheme.text : AppTheme.muted)
            Capsule()
                .fill(isChosen ? AppTheme.text : AppTheme.divider)
                .frame(height: 3)
        }
        .padding(.horizontal, 1.75)
    }
}

/// The months under the weeks they start in, and where the athlete is. That one
/// leads back to this week.
private struct MonthNames: View {
    var weeks: [SeasonWeek]
    var now: Int?
    var onChoose: (Int) -> Void

    var body: some View {
        WeekLayout(count: weeks.count) {
            if let now {
                Button {
                    onChoose(now)
                } label: {
                    Text("Now")
                        .foregroundStyle(AppTheme.text)
                        .padding(.horizontal, 5)
                        .background(RoundedRectangle(cornerRadius: 4, style: .continuous).fill(AppTheme.sign))
                        .fixedSize()
                        .contentShape(Rectangle().inset(by: -12))
                }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityLabel("Back to this week")
                .accessibilityIdentifier("season-now")
                .over(now..<now + 1)
            }
            ForEach(weeks.monthStarts(now: now), id: \.self) { index in
                Text(weeks[index].start, format: .dateTime.month(.abbreviated))
                    .fixedSize()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityHidden(true)
                    .over(index..<index + 1)
            }
        }
        .font(.trail(12.5, .regular, relativeTo: .caption1, maximum: 13))
        .foregroundStyle(AppTheme.muted)
        .padding(.trailing, SeasonChart.axisWidth)
    }
}

/// Puts everything over the weeks it is about, so that aims, tests, bars and
/// months stand right above each other.
private struct WeekLayout: Layout {
    struct Weeks: LayoutValueKey {
        static let defaultValue = 0..<1
    }

    var count: Int

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let size = proposal.replacingUnspecifiedDimensions()
        let slot = size.width / CGFloat(max(1, count))
        let heights = subviews.map { $0.sizeThatFits(ProposedViewSize(width: CGFloat($0[Weeks.self].count) * slot, height: proposal.height)).height }
        return CGSize(width: size.width, height: heights.max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let slot = bounds.width / CGFloat(max(1, count))
        for subview in subviews {
            let weeks = subview[Weeks.self]
            subview.place(
                at: CGPoint(x: bounds.minX + CGFloat(weeks.lowerBound) * slot, y: bounds.maxY), anchor: .bottomLeading,
                proposal: ProposedViewSize(width: CGFloat(weeks.count) * slot, height: bounds.height)
            )
        }
    }
}

private extension View {
    func over(_ weeks: Range<Int>) -> some View {
        layoutValue(key: WeekLayout.Weeks.self, value: weeks)
    }
}

// MARK: - The parts

/// A part of the half year: a few weeks in which one thing comes first.
struct SeasonPart: Identifiable, Equatable {
    var title: String
    var state: WaypointState
    var weeks: [SeasonWeek]
    var choice: SeasonOutline.Choice?

    var id: Date { weeks[0].start }
}

/// Along a trail, the part that is under way or comes next opened up.
private struct SeasonParts: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var parts: [SeasonPart]
    var today: Date
    @State private var toggled: Set<Date> = []

    var body: some View {
        let opened = parts.first { $0.state != .done }?.id
        VStack(alignment: .leading, spacing: 0) {
            ForEach(parts) { part in
                // Tapping turns it over: one starts open, the others closed.
                let isOpen = (part.id == opened) != toggled.contains(part.id)
                VStack(alignment: .leading, spacing: 10) {
                    Button {
                        withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) {
                            if toggled.remove(part.id) == nil { toggled.insert(part.id) }
                        }
                    } label: {
                        header(part, isOpen: isOpen)
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityValue(isOpen ? "open" : "closed")
                    .accessibilityIdentifier("season-part")
                    if isOpen {
                        SeasonPartDetails(part: part, today: today)
                            .padding(.leading, 38)
                            .padding(.bottom, 12)
                            .transition(.opacity)
                    }
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .background(alignment: .topLeading) {
            TrailLine()
                .stroke(AppTheme.post, style: StrokeStyle(lineWidth: 3, dash: [6, 6]))
                .frame(width: 3)
                .padding(.vertical, 34)
                .padding(.leading, 14 + 11.5)
                .accessibilityHidden(true)
        }
        .card(padding: 0)
    }

    private func header(_ part: SeasonPart, isOpen: Bool) -> some View {
        HStack(spacing: 12) {
            WaypointMarker(state: part.state, size: 26)
            VStack(alignment: .leading, spacing: 1) {
                Text(part.title)
                    .font(.lockinRowTitle)
                    .foregroundStyle(AppTheme.text)
                Text(dates(of: part))
                    .font(.lockinMeta.monospacedDigit())
                    .foregroundStyle(AppTheme.muted)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.down")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(AppTheme.post)
                .rotationEffect(.degrees(isOpen ? 180 : 0))
                .accessibilityHidden(true)
        }
        .frame(minHeight: 56)
        .contentShape(Rectangle())
    }

    private func dates(of part: SeasonPart) -> String {
        let count = part.weeks.count
        let first = part.weeks[0].start.formatted(.dateTime.day().month(.abbreviated))
        let last = lastDay(of: part.weeks[count - 1]).formatted(.dateTime.day().month(.abbreviated))
        return "\(first) – \(last), \(count) \(count == 1 ? "week" : "weeks")"
    }
}

private struct SeasonPartDetails: View {
    var part: SeasonPart
    var today: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if let choice = part.choice {
                line("figure.run", choice.runningPurpose, says: "Running")
                line("dumbbell.fill", choice.strengthPurpose, says: "Strength")
                line("signpost.right.fill", "What shows you are ready: \(choice.readyWhen.prefix(1).lowercased() + choice.readyWhen.dropFirst())", says: "")
            }
            WeekTable(weeks: part.weeks, today: today)
                .padding(.top, 5)
        }
    }

    @ViewBuilder private func line(_ icon: String, _ text: String, says: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            Image(systemName: icon)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(AppTheme.faint)
                .frame(width: 18)
                .accessibilityLabel(says)
                .accessibilityHidden(says.isEmpty)
            SeasonProse(text)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The same amounts as the bars, in numbers.
private struct WeekTable: View {
    var weeks: [SeasonWeek]
    var today: Date

    var body: some View {
        let tracks = SeasonTrack.allCases.filter { track in weeks.contains { track.amount(in: $0.outline) != nil } }
        ViewThatFits(in: .horizontal) {
            table(of: tracks, size: 12.5, spacing: 11)
            // For a narrow phone.
            table(of: tracks, size: 11.5, spacing: 7)
            list(of: tracks)
        }
        .foregroundStyle(AppTheme.bodyText)
    }

    private func table(of tracks: [SeasonTrack], size: CGFloat, spacing: CGFloat) -> some View {
        Grid(alignment: .trailingFirstTextBaseline, horizontalSpacing: spacing, verticalSpacing: 6) {
            GridRow {
                Text("Week")
                    .frame(maxWidth: .infinity, alignment: .leading)
                ForEach(tracks, id: \.self) { Text($0 == .running ? "km" : $0.title) }
            }
            .foregroundStyle(AppTheme.muted)
            ForEach(weeks) { week in
                SoftLine()
                GridRow {
                    name(of: week, size: size)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    ForEach(tracks, id: \.self) { track in
                        Text(track.amount(in: week.outline).map { rangeText($0, track.number) } ?? "–")
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .font(.trail(size, .regular, relativeTo: .footnote).monospacedDigit())
    }

    /// For large text.
    private func list(of tracks: [SeasonTrack]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(weeks) { week in
                VStack(alignment: .leading, spacing: 2) {
                    name(of: week, size: 13)
                    ForEach(tracks, id: \.self) { track in
                        Text("\(track.title) \(track.amount(in: week.outline).map(track.text) ?? "–")")
                    }
                }
            }
        }
        .font(.lockinMeta.monospacedDigit())
    }

    private func name(of week: SeasonWeek, size: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(week.start, format: .dateTime.day().month(.abbreviated))
                    .font(.trail(size, week.contains(today) ? .bold : .regular, relativeTo: .footnote).monospacedDigit())
                    .foregroundStyle(AppTheme.text)
                if !week.outline.tests.isEmpty {
                    RaceIcon(size: 14)
                        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + size / 3 }
                        .accessibilityHidden(false)
                        .accessibilityLabel("Test")
                }
            }
            if let kind = weekKindText(week.outline.kind) {
                Text(kind)
                    .font(.trail(11, .regular, relativeTo: .caption2))
                    .foregroundStyle(AppTheme.muted)
            }
        }
        .fixedSize()
    }
}

// MARK: - A week in the month

/// What is known about a week the coach has yet to plan day by day.
struct WeekSketch: Equatable {
    enum Icon: Equatable {
        case run
        case strength
        case flag
    }

    struct Row: Equatable {
        var icon: Icon
        var title: String
        var lines: [String]
        /// What the coach wants with it.
        var note = ""
    }

    /// "easier week, sketch from Wednesday"
    var detail: String
    var rows: [Row]
    /// When the rest comes.
    var note: String
}

/// Under the month, in the place of the workouts of a day.
struct SketchedWeek: View {
    var week: CalendarWeek
    var sketch: WeekSketch
    var today: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Fitting(spacing: 8) {
                Text(relativeWeekName(week.start, today: today) ?? "Week of \(week.start.formatted(.dateTime.day().month(.wide)))")
                    .font(.trail(18, .bold, relativeTo: .headline))
                    .foregroundStyle(AppTheme.text)
                if !sketch.detail.isEmpty {
                    Text(sketch.detail)
                        .font(.lockinMeta)
                        .foregroundStyle(AppTheme.muted)
                }
            }
            .padding(.horizontal, 2)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)

            VStack(spacing: 0) {
                ForEach(Array(sketch.rows.enumerated()), id: \.offset) { index, row in
                    if index > 0 {
                        SoftLine()
                    }
                    HStack(alignment: .top, spacing: 10) {
                        switch row.icon {
                        case .run: TrainingIcon(isRun: true, state: .open)
                        case .strength: TrainingIcon(isRun: false, state: .open)
                        case .flag: RaceIcon()
                        }
                        WorkoutText(title: row.title, lines: row.lines, note: row.note)
                    }
                    .padding(.vertical, 12)
                    .padding(.trailing, 12)
                    .accessibilityElement(children: .combine)
                }
            }
            .padding(.leading, 14)
            .card(padding: 0)

            QuietText(sketch.note)
        }
    }
}

// MARK: - Words

private func lastDay(of week: SeasonWeek) -> Date {
    Calendar.current.date(byAdding: .day, value: -1, to: week.days.upperBound) ?? week.start
}

/// "pull-ups and push-ups", "pull-ups, push-ups and the plank"
private func testedText(_ metrics: [String]) -> String {
    let names = metrics.compactMap { ["pullUps": "pull-ups", "pushUps": "push-ups", "plankSeconds": "the plank"][$0] }
    guard let last = names.last, names.count > 1 else { return names.first ?? "your strength" }
    return "\(names.dropLast().joined(separator: ", ")) and \(last)"
}

extension CalendarWords {
    /// "28 December to 27 June"
    var seasonDates: String? {
        guard let first = training.seasonWeeks.first?.start, let last = lastSeasonDay else { return nil }
        let style = Date.FormatStyle.dateTime.day().month(.wide)
        return "\(first.formatted(style)) to \(last.formatted(style))"
    }

    var lastSeasonDay: Date? { training.seasonWeeks.last.map(lastDay) }

    /// What is different since the coach wrote it again, for two weeks.
    var seasonChange: String? {
        guard let outline = training.season?.outline, !outline.whatChanged.isEmpty, let written = Calendar.current.day(outline.writtenOn),
              training.days(from: written, to: training.today) < 14
        else { return nil }
        return outline.whatChanged
    }

    var seasonNote: String {
        let written = (training.season?.outline.writtenOn).flatMap(Calendar.current.day)?.formatted(.dateTime.day().month(.wide))
        return "\(written.map { "Written on \($0). " } ?? "")It changes after a test, with a new goal, or when your training turns out different."
    }

    /// Under the amount of the chosen week: "This week, longest run about 8 km".
    func about(_ week: SeasonWeek, _ track: SeasonTrack) -> String {
        var parts = [relativeWeekName(week.start, today: training.today) ?? weekRangeText(week.start)]
        if let kind = weekKindText(week.outline.kind) { parts.append("\(kind) week") }
        // Next to the range the kilometres of the plan, once it has the whole week.
        let planned = training.trainingWeek(of: week.start)
        if track == .running, planned.openKm > 0, planned.days.last.map({ training.isPlanned($0.date) }) == true {
            parts.append("\(runDistanceText(km: planned.ranKm + planned.openKm)) planned")
        }
        let tests = week.outline.tests.filter { $0.isOfStrength == (track != .running) }
        parts += tests.map { event in
            if event.isOfStrength { return "test of \(testedText(event.metrics ?? []))" }
            let day = event.date.flatMap(Calendar.current.day).map { " on \($0.formatted(.dateTime.weekday(.wide)))" } ?? ""
            return (event.kind == SketchDay.timedFiveK ? "timed 5K" : event.name ?? "race") + day
        }
        if track == .running, tests.isEmpty, let longest = week.outline.longestRunKm { parts.append("longest run about \(runDistanceText(km: longest))") }
        return parts.joined(separator: ", ")
    }

    /// The chosen week, read aloud.
    func spokenText(_ week: SeasonWeek, _ track: SeasonTrack) -> String {
        let amount = track.amount(in: week.outline).map { track.text($0).replacingOccurrences(of: "–", with: " to ") }
        let done = week.done[track].map { "\(track.number($0)) done" }
        let aim = track.phases(in: [week]).first?.title ?? ""
        return [about(week, track), amount ?? "", done ?? "", aim.isEmpty ? "" : "aim: \(aim.lowercased())"].filter { !$0.isEmpty }.joined(separator: ", ")
    }

    var seasonParts: [SeasonPart] {
        let weeks = training.seasonWeeks
        return (training.season?.outline.blocks ?? []).compactMap { block in
            let own = weeks.filter { $0.block == block }
            guard let first = own.first, let last = own.last else { return nil }
            let aim = SeasonTrack.running.aim(of: first)
            let title = switch block.choice?.leads {
            case nil: first.outline.kind == "after_race" ? "After the race" : "Up to the race"
            // Running has the lead most of the time; only when it has not, the title says so.
            case "running_distance", "running_speed": aim.isEmpty ? "Running first" : aim
            case "pull_ups": aim.isEmpty ? "Pull-ups first" : "\(aim), pull-ups first"
            case "push_ups": aim.isEmpty ? "Push-ups first" : "\(aim), push-ups first"
            default: "Running and strength"
            }
            let state: WaypointState = last.days.upperBound <= training.today ? .done : first.start <= training.today ? .current : .planned
            return SeasonPart(title: title, state: state, weeks: own, choice: block.choice)
        }
    }

    /// Of a day without anything of its own that the coach has yet to plan: the
    /// training week it is in.
    func sketch(on day: Date?) -> (week: CalendarWeek, sketch: WeekSketch)? {
        guard let day, training.isOutlined(training.day(day)) else { return nil }
        let week = training.trainingWeek(of: day)
        return sketch(of: week).map { (week, $0) }
    }

    /// Nil when the half year has nothing for the week.
    func sketch(of week: CalendarWeek) -> WeekSketch? {
        guard let outline = week.outline else { return nil }
        let kind = weekKindText(outline.kind).map { "\($0) week" } ?? ""
        // An easier week is easier on purpose; what the coach aims at counts for the others.
        let choice = kind.isEmpty ? training.seasonWeeks.first { $0.outline == outline }?.block?.choice : nil
        var rows: [WeekSketch.Row] = []
        if let km = outline.km {
            let isSketched = week.days.contains { $0.sketch?.run != nil && $0.sketch?.isTest == false }
            let runs = week.days.filter { $0.sketch?.run != nil || $0.entries.contains(where: \.isRun) }.count
            let count = isSketched ? "\(runs) \(runs == 1 ? "run" : "runs")" : nil
            let longest = outline.tests.contains { !$0.isOfStrength } ? nil : outline.longestRunKm.map { runDistanceText(km: $0) }
            let line = switch (count, longest) {
            case let (count?, longest?): "\(count), the longest about \(longest)"
            case let (count?, nil): count
            case let (nil, longest?): "Longest run about \(longest)"
            case (nil, nil): ""
            }
            rows.append(.init(icon: .run, title: SeasonTrack.running.text(km), lines: line.isEmpty ? [] : [line], note: choice?.runningPurpose ?? ""))
        }
        rows += outline.tests.map { event in
            guard !event.isOfStrength else {
                return .init(icon: .flag, title: "Test of \(testedText(event.metrics ?? []))", lines: ["On a day you are fresh"])
            }
            let isTimed = event.kind == SketchDay.timedFiveK
            let day = event.date.flatMap(Calendar.current.day).map(longDayText)
            let line = [day, isTimed ? "in place of the long run" : nil].compactMap { $0 }.joined(separator: ", ")
            return .init(icon: .flag, title: isTimed ? "Timed 5K" : event.name ?? "Race", lines: line.isEmpty ? [] : [line])
        }
        let reps = [SeasonTrack.pushUps, .pullUps].compactMap { track in track.amount(in: outline).map { "\(track.text($0)) \(track.title.lowercased())" } }
        let plank = outline.plankSeconds.map(SeasonTrack.plank.text)
        if !reps.isEmpty || plank != nil {
            rows.append(.init(
                icon: .strength, title: reps.isEmpty ? "\(plank ?? "") plank" : reps.joined(separator: ", "),
                lines: reps.isEmpty ? [] : plank.map { ["Plank \($0) in all"] } ?? [], note: choice?.strengthPurpose ?? ""
            ))
        }
        guard !rows.isEmpty else { return nil }
        let hasDays = !training.isWithoutDays(week)
        let first = week.days.first(where: training.isOutlined)?.date ?? week.start
        let from = first > week.start ? " from \(first.formatted(.dateTime.weekday(.wide)))" : ""
        return WeekSketch(
            detail: [kind, hasDays ? "sketch\(from)" : ""].filter { !$0.isEmpty }.joined(separator: ", "), rows: rows,
            note: (hasDays ? "The days can still change. " : "") + "You'll see each workout \(TrainingCalendar.plannedDaysAhead) days before it starts."
        )
    }

    /// "Probably an easy run and strength"
    func spokenText(_ sketch: SketchDay) -> String? {
        let run = sketch.run.flatMap {
            ["easy": "an easy run", "quality": "a faster run", "long": "a long run", SketchDay.timedFiveK: "the timed 5K", SketchDay.race: "the race"][$0]
        }
        let parts = [run, sketch.strength == true ? "strength" : nil].compactMap { $0 }
        return parts.isEmpty ? nil : "Probably \(parts.joined(separator: " and "))"
    }
}
