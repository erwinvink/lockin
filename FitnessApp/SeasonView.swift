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
                        if weeks.contains(where: \.outline.hasStrength) {
                            StrengthWeeks(words: words, weeks: weeks, now: now, chosen: chosen) { tappedWeek = weeks[$0].start }
                        }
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
                        ForEach(outline.evidence ?? [], id: \.text) { EvidenceText(evidence: $0) }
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

/// What the coach found about the goals, with the pages to read it on.
private struct EvidenceText: View {
    var evidence: SeasonOutline.Evidence

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            SeasonProse(evidence.text)
            Fitting(spacing: 14) {
                ForEach(evidence.sources, id: \.url) { source in
                    if let page = source.page {
                        Link(destination: page) {
                            HStack(spacing: 4) {
                                Text(source.site).underline()
                                Image(systemName: "arrow.up.right").imageScale(.small).accessibilityHidden(true)
                            }
                            .font(.lockinMeta.weight(.semibold))
                            .foregroundStyle(AppTheme.text)
                            .frame(minHeight: 30)
                            .contentShape(Rectangle().inset(by: -7))
                        }
                        .accessibilityLabel("\(source.title), \(source.site)")
                    }
                }
            }
        }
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
    /// "on 16 Jan", "in February"
    var nextTest: String?

    /// The race first, then the three exercises.
    static func all(
        _ expected: SeasonOutline.Expectations, profile: UserProfile, now: StrengthNumbers, race: RaceGoal?, nextTest: (SeasonTrack) -> String? = { _ in nil }
    ) -> [Self] {
        var results = [
            Self(title: "Push-ups", unit: "in one set", now: now.pushUps, goal: profile.goalPushUps, expected: expected.pushUps, nextTest: nextTest(.pushUps)),
            Self(title: "Pull-ups", unit: "in one set", now: now.pullUps, goal: profile.goalPullUps, expected: expected.pullUps, nextTest: nextTest(.pullUps)),
            Self(title: "Plank", unit: "in one hold", now: now.plankSeconds, goal: profile.goalPlankSeconds, expected: expected.plankSeconds, isTime: true, nextTest: nextTest(.plank))
        ]
        if let race, race.currentSeconds > 0 {
            let km = race.distanceKm
            results.insert(Self(
                title: km == km.rounded() ? "\(Int(km))K" : runDistanceText(km: km), now: race.currentSeconds, goal: race.goalSeconds,
                expected: expected.raceSeconds, isTime: true, isEstimate: race.currentMeasuredAt == nil, nextTest: race.isSpeedGoal ? nextTest(.running) : nil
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

    var value: String { range.map { rangeText($0) { text(wholeNumber($0)) } } ?? nextTest.map { "Test \($0)" } ?? "After a test" }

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
            ChosenWeek(weeks: weeks, chosen: chosen) { week in
                VStack(alignment: .leading, spacing: 0) {
                    Fitting {
                        AmountText(track: .running, week: week, size: 22)
                        DoneText(track: .running, week: week)
                    }
                    WeekText(words: words, week: week, track: .running)
                }
            }
            SeasonChart(track: .running, words: words, weeks: weeks, chosen: chosen, height: 92, onChoose: onChoose)
            MonthNames(weeks: weeks, now: now, onChoose: onChoose)
            ForEach(words.distanceNotes, id: \.self) { NoteText($0) }
            if weeks.contains(where: { $0.outline.hardRuns != nil }) {
                ChosenWeek(weeks: weeks, chosen: chosen, alignment: .bottomLeading) { week in
                    let hardRuns = week.outline.hardRunTexts
                    Fitting {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(hardRuns.count > 1 ? "Hard runs" : "Hard run")
                                .font(.trail(15, .semibold, relativeTo: .subheadline))
                                .foregroundStyle(AppTheme.text)
                            Text("km a week")
                                .font(.trail(14, .regular, relativeTo: .subheadline))
                                .foregroundStyle(AppTheme.muted)
                        }
                        Spacer(minLength: 0)
                        // Around a race the half year leaves them open.
                        Text(hardRuns.isEmpty ? week.outline.hardRuns == nil ? "–" : "none" : hardRuns.joined(separator: "\n"))
                            .font(.trail(17, .bold, relativeTo: .headline).monospacedDigit())
                            .foregroundStyle(hardRuns.isEmpty ? AppTheme.muted : AppTheme.text)
                            .multilineTextAlignment(.trailing)
                    }
                }
                .padding(.top, 13)
                SeasonChart(track: .hardRuns, words: words, weeks: weeks, chosen: chosen, height: 52, onChoose: onChoose)
                MonthNames(weeks: weeks, now: now, onChoose: onChoose)
            }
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
                ChosenWeek(weeks: weeks, chosen: chosen) { WeekText(words: words, week: $0, track: .pushUps) }
            }
            TestFlags(weeks: weeks, title: "Tests", areOfStrength: true)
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

/// What belongs to the chosen week, in the room of the week that takes the most:
/// the charts under it stay where they are when a finger slides over the weeks.
private struct ChosenWeek<Content: View>: View {
    var weeks: [SeasonWeek]
    var chosen: Int
    var alignment = Alignment.topLeading
    @ViewBuilder var content: (SeasonWeek) -> Content

    var body: some View {
        ZStack(alignment: alignment) {
            ForEach(weeks.indices, id: \.self) { index in
                content(weeks[index]).opacity(index == chosen ? 1 : 0)
            }
        }
        // The charts say it.
        .accessibilityHidden(true)
    }
}

/// Where a week stands, and under it what is in it.
private struct WeekText: View {
    var words: CalendarWords
    var week: SeasonWeek
    var track: SeasonTrack

    var body: some View {
        let contents = words.contents(of: week, track)
        VStack(alignment: .leading, spacing: 0) {
            Text(words.name(of: week)).foregroundStyle(AppTheme.muted)
            if !contents.isEmpty { Text(keepingAmountsTogether(contents)).foregroundStyle(AppTheme.text) }
        }
        .font(.lockinMeta.monospacedDigit())
        .fixedSize(horizontal: false, vertical: true)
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
    var areOfStrength: Bool

    var body: some View {
        let tested = weeks.indices.filter { !weeks[$0].outline.tests(ofStrength: areOfStrength).isEmpty }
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
            // The hard runs have the aims of the running above them.
            if track != .hardRuns {
                WeekLayout(count: weeks.count) {
                    ForEach(track.phases(in: weeks), id: \.weeks.lowerBound) { phase in
                        PhaseLine(title: phase.title, isChosen: phase.weeks.contains(chosen))
                            .over(phase.weeks)
                    }
                }
                .padding(.trailing, Self.axisWidth)
            }
            VStack(spacing: 3) {
                // The strength tests have one row for the three exercises.
                if track == .running {
                    TestFlags(weeks: weeks, areOfStrength: false)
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
                        // A timed 5K is a test and no heavy week.
                        Rectangle().fill(AppTheme.sign).frame(height: high(track.tested(in: weeks[index].outline)))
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

    /// "3 building weeks, 1 easier"; around a race only how many weeks it takes.
    var cycleText: String {
        let building = weeks.filter { $0.outline.kind == "loading" }.count
        func count(_ weeks: Int, _ kind: String = "") -> String { "\(weeks) \(kind)\(weeks == 1 ? "week" : "weeks")" }
        guard building > 0 else { return count(weeks.count) }
        return count(building, "building ") + (building < weeks.count ? ", \(weeks.count - building) easier" : "")
    }

    /// How far it goes and how its hard runs grow: "Up to 22 km a week, 3 to 5 × 1 km tempo".
    var runningText: String? {
        let building = weeks.map(\.outline).filter { $0.kind == "loading" }
        let own = building.isEmpty ? weeks.map(\.outline) : building
        let hardRuns = own.compactMap(\.hardRuns).filter { !$0.isEmpty }
        var texts: [String] = []
        if let most = own.compactMap(\.km?.high).max() { texts.append("Up to \(SeasonTrack.running.text(.init(low: most, high: most))) a week") }
        if var before = hardRuns.first, let last = hardRuns.last {
            texts.append(listText(last.map { run in
                before.firstIndex { $0.effort == run.effort }.map { run.text(from: before.remove(at: $0)) } ?? run.text
            }))
        }
        return texts.isEmpty ? nil : texts.joined(separator: ", ")
    }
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
                Group {
                    Text(dates(of: part))
                    // Open, its table says it week by week.
                    if !isOpen, let running = part.runningText { Text(keepingAmountsTogether(running)) }
                }
                .font(.lockinMeta.monospacedDigit())
                .foregroundStyle(AppTheme.muted)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, 8)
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
        let first = part.weeks[0].start.formatted(.dateTime.day().month(.abbreviated))
        let last = lastDay(of: part.weeks[part.weeks.count - 1]).formatted(.dateTime.day().month(.abbreviated))
        return "\(first) – \(last), \(part.cycleText)"
    }
}

private struct SeasonPartDetails: View {
    var part: SeasonPart
    var today: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if let choice = part.choice {
                line("figure.run", choice.runningPurpose, says: "Running")
            }
            WeekTable(weeks: part.weeks, today: today, columns: WeekColumn.running, isOfStrength: false)
                .padding(.vertical, 5)
            if let choice = part.choice, part.weeks.contains(where: \.outline.hasStrength) {
                line("dumbbell.fill", choice.strengthPurpose, says: "Strength")
            }
            WeekTable(weeks: part.weeks, today: today, columns: WeekColumn.strength, isOfStrength: true)
                .padding(.vertical, 5)
            if let choice = part.choice {
                line("signpost.right.fill", "What shows you are ready: \(choice.readyWhen.prefix(1).lowercased() + choice.readyWhen.dropFirst())", says: "")
            }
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

/// One thing the half year says about every week.
struct WeekColumn {
    struct Cell: Equatable {
        var text: String
        /// Small under it.
        var note = ""
    }

    var title: String
    /// None where the week has nothing of it.
    var cells: (SeasonOutline.Week) -> [Cell]
    /// The same on a line of its own, for large text: "16–18 km", "4 runs".
    var line: (SeasonOutline.Week) -> String?

    static let running = [
        amount("km", of: .running, line: SeasonTrack.running.text),
        WeekColumn(title: "Runs") { $0.runs.map { [Cell(text: "\($0)")] } ?? [] } line: { $0.runs.map(runCount) },
        WeekColumn(title: "Longest") { $0.longestRunKm.map { [Cell(text: kmNumber($0))] } ?? [] } line: { $0.longestRunKm.map { "Longest \(runDistanceText(km: $0))" } },
        WeekColumn(title: "Hard run") { week in
            guard let hardRuns = week.hardRuns else { return [] }
            return (week.isTimed ? [Cell(text: "5K", note: "timed")] : []) + hardRuns.map { Cell(text: $0.amount, note: $0.kind) }
        } line: { week in
            week.hardRuns == nil || week.hardRunTexts.isEmpty ? nil : week.hardRunTexts.joined(separator: ", ")
        }
    ]
    static let strength = [SeasonTrack.pushUps, .pullUps, .plank].map { track in amount(track.title, of: track) { "\(track.title) \(track.text($0))" } }

    private static func amount(_ title: String, of track: SeasonTrack, line: @escaping (SeasonOutline.Amount) -> String) -> Self {
        WeekColumn(title: title) { week in track.amount(in: week).map { [Cell(text: rangeText($0, track.number))] } ?? [] } line: { track.amount(in: $0).map(line) }
    }
}

/// The same amounts as the bars, in numbers.
private struct WeekTable: View {
    var weeks: [SeasonWeek]
    var today: Date
    var columns: [WeekColumn]
    var isOfStrength: Bool

    var body: some View {
        let columns = columns.filter { column in weeks.contains { !column.cells($0.outline).isEmpty } }
        if !columns.isEmpty {
            ViewThatFits(in: .horizontal) {
                table(of: columns, size: 12.5, spacing: 11)
                // For a narrow phone.
                table(of: columns, size: 11.5, spacing: 7)
                list(of: columns)
            }
            .foregroundStyle(AppTheme.bodyText)
        }
    }

    private func table(of columns: [WeekColumn], size: CGFloat, spacing: CGFloat) -> some View {
        Grid(alignment: .trailingFirstTextBaseline, horizontalSpacing: spacing, verticalSpacing: 6) {
            GridRow {
                Text("Week")
                    .frame(maxWidth: .infinity, alignment: .leading)
                ForEach(columns, id: \.title) { Text($0.title) }
            }
            .foregroundStyle(AppTheme.muted)
            ForEach(weeks) { week in
                SoftLine()
                GridRow {
                    name(of: week, size: size)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    ForEach(columns, id: \.title) { column in
                        let cells = column.cells(week.outline)
                        VStack(alignment: .trailing, spacing: 1) {
                            if cells.isEmpty { Text("–") }
                            ForEach(Array(cells.enumerated()), id: \.offset) { _, cell in
                                Text(cell.text)
                                if !cell.note.isEmpty { small(cell.note) }
                            }
                        }
                        .fixedSize()
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .font(.trail(size, .regular, relativeTo: .footnote).monospacedDigit())
    }

    /// For large text.
    private func list(of columns: [WeekColumn]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(weeks) { week in
                VStack(alignment: .leading, spacing: 2) {
                    name(of: week, size: 13)
                    ForEach(columns.compactMap { $0.line(week.outline) }, id: \.self) { Text($0) }
                }
            }
        }
        .font(.lockinMeta.monospacedDigit())
    }

    private func small(_ text: String) -> some View {
        Text(text)
            .font(.trail(11, .regular, relativeTo: .caption2))
            .foregroundStyle(AppTheme.muted)
    }

    private func name(of week: SeasonWeek, size: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(week.start, format: .dateTime.day().month(.abbreviated))
                    .font(.trail(size, week.contains(today) ? .bold : .regular, relativeTo: .footnote).monospacedDigit())
                    .foregroundStyle(AppTheme.text)
                if !week.outline.tests(ofStrength: isOfStrength).isEmpty {
                    RaceIcon(size: 14)
                        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + size / 3 }
                        .accessibilityHidden(false)
                        .accessibilityLabel("Test")
                }
            }
            if let kind = weekKindText(week.outline.kind) { small(kind) }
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

private func runCount(_ runs: Int) -> String { "\(runs) \(runs == 1 ? "run" : "runs")" }

private func lastDay(of week: SeasonWeek) -> Date {
    Calendar.current.date(byAdding: .day, value: -1, to: week.days.upperBound) ?? week.start
}

/// "pull-ups and push-ups", "pull-ups, push-ups and the plank"
private func testedText(_ metrics: [String]) -> String {
    let names = metrics.compactMap { ["pullUps": "pull-ups", "pushUps": "push-ups", "plankSeconds": "the plank"][$0] }
    return names.isEmpty ? "your strength" : listText(names)
}

/// "a, b and c"
private func listText(_ parts: [String]) -> String {
    guard let last = parts.last, parts.count > 1 else { return parts.first ?? "" }
    return "\(parts.dropLast().joined(separator: ", ")) and \(last)"
}

/// So that no line ends inside "3 to 4 × 800 m".
func keepingAmountsTogether(_ text: String) -> String {
    text.replacingOccurrences(
        of: "(?<=[0-9]) (?=×|k?m\\b|sec\\b|min\\b|to [0-9]+ ×)|(?<=×) |(?<=\\bto) (?=[0-9]+ ×)", with: "\u{00A0}", options: .regularExpression
    )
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

    /// "This week, building week 1 of 3"
    func name(of week: SeasonWeek) -> String {
        [relativeWeekName(week.start, today: training.today) ?? weekRangeText(week.start), cycleText(week)].compactMap { $0 }.joined(separator: ", ")
    }

    /// What is in it: "5 runs, longest 9 km, hard run 4 × 1 km tempo", "Test of pull-ups".
    func contents(of week: SeasonWeek, _ track: SeasonTrack) -> String {
        let outline = week.outline
        let tests = outline.tests(ofStrength: track.isStrength)
        var parts = tests.map { event in
            if event.isOfStrength { return "test of \(testedText(event.metrics ?? []))" }
            let day = event.date.flatMap(Calendar.current.day).map { " on \($0.formatted(.dateTime.weekday(.wide)))" } ?? ""
            return (event.kind == SketchDay.timedFiveK ? "timed 5K" : event.name ?? "race") + day
        }
        if track == .running {
            if outline.runs == 0 { return "No runs" }
            if let runs = outline.runs { parts.insert(runCount(runs), at: 0) }
            if tests.isEmpty, let longest = outline.longestRunKm { parts.append("longest \(runDistanceText(km: longest))") }
        }
        if !track.isStrength, let hardRuns = outline.hardRuns, !(hardRuns.isEmpty && outline.isTimed) {
            let texts = listText(hardRuns.map(\.text))
            // The chart of the hard runs says itself what it is about.
            let name = track == .hardRuns ? "" : hardRuns.count > 1 ? "hard runs " : "hard run "
            parts.append(hardRuns.isEmpty ? track == .hardRuns ? "none" : "no hard run" : name + texts)
        }
        let text = parts.joined(separator: ", ")
        return text.prefix(1).uppercased() + text.dropFirst()
    }

    /// Where a week stands between the last easier week and the next one:
    /// "building week 2 of 3", "easier week".
    private func cycleText(_ week: SeasonWeek) -> String? {
        if let kind = weekKindText(week.outline.kind) { return "\(kind) week" }
        let building = training.seasonWeeks.filter { $0.block != nil && $0.block == week.block && $0.outline.kind == "loading" }
        guard building.count > 1, let index = building.firstIndex(of: week) else { return nil }
        return "building week \(index + 1) of \(building.count)"
    }

    /// Of a strength test only the week is known: the month most of it is in.
    func nextTest(of track: SeasonTrack) -> String? {
        if track == .running { return training.nextTimedFiveK.map { "on \($0.formatted(.dateTime.day().month(.abbreviated)))" } }
        let week = training.seasonWeeks.first { week in
            week.days.upperBound > training.today && !training.isBehind(testOf: track, in: week)
                && week.outline.tests(ofStrength: true).contains { $0.metrics?.compactMap(SeasonTrack.init(metric:)).contains(track) == true }
        }
        return week.flatMap { Calendar.current.date(byAdding: .day, value: 3, to: $0.start) }.map { "in \($0.formatted(.dateTime.month(.wide)))" }
    }

    /// What the distance is measured against, and what keeps it low for now.
    var distanceNotes: [String] {
        let outline = training.season?.outline
        return [outline?.usualWeekKm.map { "Runners with your goal usually run \(SeasonTrack.running.text($0)) a week." }, outline?.heldBackBy].compactMap { $0 }
    }

    /// The chosen week, read aloud.
    func spokenText(_ week: SeasonWeek, _ track: SeasonTrack) -> String {
        var parts = [name(of: week), contents(of: week, track)]
        parts.append(track.amount(in: week.outline).map { track.text($0).replacingOccurrences(of: "–", with: " to ") } ?? "")
        parts.append(week.done[track].map { "\(track.text(.init(low: $0, high: $0))) done" } ?? "")
        let aim = track == .hardRuns ? "" : track.aim(of: week)
        parts.append(aim.isEmpty ? "" : "aim: \(aim.lowercased())")
        return parts.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    var seasonParts: [SeasonPart] {
        let weeks = Dictionary(grouping: training.seasonWeeks) { $0.block?.from }
        return (training.season?.outline.blocks ?? []).compactMap { block in
            guard let own = weeks[block.from], let first = own.first, let last = own.last else { return nil }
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
        let choice = kind.isEmpty ? training.seasonWeeks.first { $0.outline.monday == outline.monday }?.block?.choice : nil
        var rows: [WeekSketch.Row] = []
        if let km = outline.km {
            // As many as there are on the days above it, once those are sketched.
            let isSketched = week.days.contains { $0.sketch?.run != nil && $0.sketch?.isTest == false }
            let runs = isSketched ? week.days.filter { $0.sketch?.run != nil || $0.entries.contains(where: \.isRun) }.count : outline.runs
            let count = runs.map(runCount)
            let longest = !outline.tests(ofStrength: false).isEmpty ? nil : outline.longestRunKm.map { runDistanceText(km: $0) }
            let line = switch (count, longest) {
            case let (count?, longest?): "\(count), the longest about \(longest)"
            case let (count?, nil): count
            case let (nil, longest?): "Longest run about \(longest)"
            case (nil, nil): ""
            }
            rows.append(.init(
                icon: .run, title: SeasonTrack.running.text(km), lines: (line.isEmpty ? [] : [line]) + hardRunLines(of: week), note: choice?.runningPurpose ?? ""
            ))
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

    /// "Hard run on Thursday: 4 × 1 km tempo", without a day as long as that is not known.
    private func hardRunLines(of week: CalendarWeek) -> [String] {
        let sketched = week.days.compactMap { day in day.sketch?.hardRun.map { (day: " on \(day.date.formatted(.dateTime.weekday(.wide)))", run: $0) } }
        let runs = sketched.isEmpty ? (week.outline?.hardRuns ?? []).map { (day: "", run: $0) } : sketched
        return runs.map { "Hard run\($0.day): \($0.run.text)" }
    }

    /// "Probably an easy run and strength"
    func spokenText(_ sketch: SketchDay) -> String? {
        let run = sketch.hardRun?.text ?? sketch.run.flatMap {
            ["easy": "an easy run", "quality": "a faster run", "long": "a long run", SketchDay.timedFiveK: "the timed 5K", SketchDay.race: "the race"][$0]
        }
        let parts = [run, sketch.strength == true ? "strength" : nil].compactMap { $0 }
        return parts.isEmpty ? nil : "Probably \(parts.joined(separator: " and "))"
    }
}
