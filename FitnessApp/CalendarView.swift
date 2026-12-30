import SwiftData
import SwiftUI

enum CalendarStyle: String, CaseIterable {
    case month
    case list
    case halfYear

    var title: String {
        switch self {
        case .month: "Month"
        case .list: "List"
        case .halfYear: "Half year"
        }
    }

    var icon: String {
        switch self {
        case .month: "calendar"
        case .list: "list.bullet"
        case .halfYear: "chart.bar.fill"
        }
    }
}

/// What was done and what is planned: by day as a month or as one list that runs
/// from the first training to the end of the plan, and by week as the half year.
struct CalendarView: View {
    @Environment(\.currentDay) private var today
    @Query(sort: \WorkoutSession.scheduledDate) private var sessions: [WorkoutSession]
    @Query(sort: \WorkoutBlock.orderIndex) private var blocks: [WorkoutBlock]
    @Query(sort: \SetPrescription.orderIndex) private var prescriptions: [SetPrescription]
    @Query(sort: \PerformanceLog.completedAt, order: .reverse) private var logs: [PerformanceLog]
    @Query(sort: \RunLog.completedAt, order: .reverse) private var runLogs: [RunLog]
    @Query(sort: \RaceGoal.createdAt) private var raceGoals: [RaceGoal]
    @Query(sort: \CoachPlan.generatedAt, order: .reverse) private var plans: [CoachPlan]
    @Query(sort: \UserProfile.createdAt) private var profiles: [UserProfile]
    @State private var openEntry: CalendarEntry?
    /// Goes up when the tab is tapped while it is open.
    var tabTaps = 0

    var body: some View {
        let profile = profiles.first
        let season = profile?.season(for: raceGoals.first)
        let words = CalendarWords(training: TrainingCalendar(
            sessions: sessions,
            prescriptions: prescriptions,
            runLogs: runLogs,
            strengthLogs: logs,
            race: raceGoals.first,
            season: season,
            planStart: latestAIPlan(from: plans)?.weekStart,
            today: today
        ))
        CalendarScreen(
            words: words,
            results: profile.flatMap { profile in
                season.map { ExpectedResult.all($0.outline.expectations, profile: profile, race: raceGoals.first, logs: logs) }
            } ?? [],
            tabTaps: tabTaps,
            onOpen: { openEntry = $0 }
        )
        .sheet(item: $openEntry) { entry in
            if let log = entry.runLog, let profile = profiles.first {
                LogRunView(mode: .rate(log, entry.session), profile: profile)
            } else if let session = entry.session {
                WorkoutDetailsSheet(
                    session: session,
                    blocks: blocks.filter { $0.sessionId == session.id },
                    prescriptions: prescriptions.filter { $0.sessionId == session.id },
                    log: entry.strengthLog
                )
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
        }
    }
}

/// The landscape of the month in sight, with its name in the sky. The training
/// lies over it on a sheet: below the mountains in the month, up to the sky in
/// the list and when the month is scrolled.
private struct CalendarScreen: View {
    @AppStorage("calendarStyle") private var style = CalendarStyle.month
    @State private var month: Date?
    private let words: CalendarWords
    private let results: [ExpectedResult]
    private let tabTaps: Int
    private let onOpen: (CalendarEntry) -> Void

    private static let headerHeight: CGFloat = 82
    /// How far the landscape goes on under the edge of the sheet.
    private static let overlap: CGFloat = 54

    init(words: CalendarWords, results: [ExpectedResult], tabTaps: Int, onOpen: @escaping (CalendarEntry) -> Void) {
        self.words = words
        self.results = results
        self.tabTaps = tabTaps
        self.onOpen = onOpen
        _month = State(initialValue: words.training.month(of: words.training.today))
    }

    var body: some View {
        let training = words.training
        let thisMonth = training.month(of: training.today)
        // The coach only draws a half year toward a race.
        let styles = CalendarStyle.allCases.filter { $0 != .halfYear || training.race != nil }
        let style = styles.contains(style) ? style : .month
        // The half year has the landscape of the month it ends in.
        let month = style == .halfYear ? training.month(of: words.lastSeasonDay ?? training.today) : month ?? thisMonth
        GeometryReader { screen in
            // The same share of a small phone as of a large one.
            let sky = min(200, screen.size.height * 0.275)
            ZStack(alignment: .top) {
                CalendarLandscape(month: month, isSkyOnly: style == .list, height: screen.safeAreaInsets.top + sky + Self.overlap)
                    .ignoresSafeArea(edges: .top)
                VStack(spacing: 0) {
                    CalendarHeader(
                        title: style == .halfYear ? style.title : month.formatted(.dateTime.month(.wide)),
                        year: style == .halfYear || training.isThisYear(month) ? nil : month.formatted(.dateTime.year()),
                        summary: style == .halfYear ? words.seasonDates ?? "" : words.summary(ofMonth: month),
                        styles: styles,
                        style: style
                    ) { style in
                        self.month = thisMonth
                        self.style = style
                    }
                    .frame(height: Self.headerHeight, alignment: .top)
                    switch style {
                    case .month:
                        CalendarMonth(
                            words: words, mountains: sky - Self.headerHeight, tabTaps: tabTaps, onOpen: onOpen, visibleMonth: $month
                        )
                    case .list:
                        CalendarList(words: words, tabTaps: tabTaps, onOpen: onOpen, visibleMonth: $month)
                    case .halfYear:
                        CalendarHalfYear(words: words, results: results, mountains: sky - Self.headerHeight, tabTaps: tabTaps)
                    }
                }
            }
        }
        .background(AppTheme.background.ignoresSafeArea())
    }
}

/// Fades from one month into the next. The sheet of the list comes up to the
/// sky; tips of mountains above it would only be in the way.
private struct CalendarLandscape: View {
    var month: Date
    var isSkyOnly: Bool
    var height: CGFloat

    var body: some View {
        let look = MonthLook.of(month: Calendar.current.component(.month, from: month))
        VStack(spacing: 0) {
            MonthLandscape(look: look, isSkyOnly: isSkyOnly)
                .frame(height: height)
            // In sight when the sheet is pulled down.
            look.ground
                .frame(height: 240)
        }
        .id(look.seed)
        .transition(.opacity)
        .animation(.easeInOut(duration: 0.45), value: look.seed)
        .accessibilityHidden(true)
    }
}

/// The name of the month in its sky, what the month adds up to, and the views.
private struct CalendarHeader: View {
    var title: String
    var year: String?
    var summary: String
    var styles: [CalendarStyle]
    var style: CalendarStyle
    var onStyle: (CalendarStyle) -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: -3) {
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Text(title)
                        .font(.trail(42, .bold, relativeTo: .largeTitle, maximum: 46))
                    if let year {
                        Text(year)
                            .font(.trail(22, .semibold, relativeTo: .title2, maximum: 24))
                    }
                }
                Text(summary)
                    .font(.trail(16, .semibold, relativeTo: .subheadline, maximum: 19).monospacedDigit())
            }
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .foregroundStyle(.white)
            .shadow(color: .black.opacity(0.35), radius: 6)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)

            Spacer(minLength: 0)
            HStack(spacing: 2) {
                ForEach(styles, id: \.self) { option in
                    let isSelected = option == style
                    Button { onStyle(option) } label: {
                        Image(systemName: option.icon)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(isSelected ? AppTheme.text : .white)
                            .frame(width: 42, height: 38)
                            .background {
                                if isSelected {
                                    RoundedRectangle(cornerRadius: 10, style: .continuous).fill(.white)
                                }
                            }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(option.title)
                    .accessibilityAddTraits(isSelected ? .isSelected : [])
                }
            }
            .padding(3)
            .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(.black.opacity(0.28)))
            .padding(.top, 5)
        }
        .padding(.horizontal, AppTheme.screenMargin)
    }
}

/// Snow with round corners at the top. It goes on under the tab bar.
struct CalendarSheet: Shape {
    func path(in rect: CGRect) -> Path {
        UnevenRoundedRectangle(topLeadingRadius: 28, topTrailingRadius: 28, style: .continuous)
            .path(in: CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: rect.height + 200))
    }
}

// MARK: - List

/// One timeline, a card per week. It opens at today: what was done is above it,
/// what comes is below it.
private struct CalendarList: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    private let weeks: [CalendarWeek]
    private let today: Date
    private let words: CalendarWords
    private let tabTaps: Int
    private let onOpen: (CalendarEntry) -> Void
    @Binding private var visibleMonth: Date?

    /// The day at the anchor. Only to read which way today is, and which month.
    @State private var position: Date?
    @State private var isTodayInSight = true
    @State private var isOpen = false

    /// Today stands a little below the top, so that the day before it shows
    /// that the list goes on upwards. Very large text leaves no room for that.
    private var anchor: UnitPoint { dynamicTypeSize.isAccessibilitySize ? .top : UnitPoint(x: 0.5, y: 0.22) }
    private var pinnedViews: PinnedScrollableViews { dynamicTypeSize.isAccessibilitySize ? [] : .sectionHeaders }

    init(words: CalendarWords, tabTaps: Int, onOpen: @escaping (CalendarEntry) -> Void, visibleMonth: Binding<Date?>) {
        weeks = words.training.weeks
        today = words.training.today
        self.words = words
        self.tabTaps = tabTaps
        self.onOpen = onOpen
        _visibleMonth = visibleMonth
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0, pinnedViews: pinnedViews) {
                    ForEach(weeks) { week in
                        Section {
                            ForEach(week.days) { day in
                                CalendarDayRow(day: day, isToday: day.date == today, words: words, onOpen: onOpen)
                                    .modifier(CardSlice(isFirst: day.id == week.days.first?.id, isLast: day.id == week.days.last?.id))
                                    .id(day.date)
                                    .onAppear { if day.date == today { isTodayInSight = true } }
                                    .onDisappear { if day.date == today { isTodayInSight = false } }
                            }
                            if week.days.isEmpty {
                                QuietText("No training")
                                    .padding(.vertical, 6)
                            }
                        } header: {
                            CalendarWeekHeader(week: week, today: today, distance: words.distance(of: week)?.text ?? "")
                        }
                    }
                    if let end = words.listEnd {
                        QuietText(end)
                            .padding(.top, 14)
                    }
                }
                .scrollTargetLayout()
                .padding(.horizontal, AppTheme.screenMargin)
                .padding(.bottom, 64)
            }
            .scrollPosition(id: $position, anchor: anchor)
            .scrollIndicators(.hidden)
            .background(CalendarSheet().fill(AppTheme.background))
            .clipShape(CalendarSheet())
            .onChange(of: position) {
                let month = words.training.month(of: position ?? today)
                if month != visibleMonth { visibleMonth = month }
            }
            .overlay(alignment: .bottom) {
                if !isTodayInSight {
                    TodayButton(icon: (position ?? today) < today ? "arrow.down" : "arrow.up") { glideToToday(proxy) }
                    .padding(.bottom, 12)
                }
            }
            .onAppear { proxy.scrollTo(today, anchor: anchor) }
            // Back from another tab, or a second tap on this one. Then iOS scrolls
            // to the top; this comes after it.
            .task(id: tabTaps) {
                if isOpen { glideToToday(proxy) }
                isOpen = true
            }
            .onChange(of: today) { glideToToday(proxy) }
            // Older training came in above it, from Garmin for one.
            .onChange(of: weeks.first?.start) { glideToToday(proxy) }
        }
    }

    /// Always with an animation, however short: without one, a list that is still
    /// coasting just goes on. Setting the position does stop it, but then the rows
    /// of different heights make it land a few hundred points off now and then.
    private func glideToToday(_ proxy: ScrollViewProxy) {
        withAnimation(.smooth(duration: reduceMotion ? 0.01 : 0.4)) { proxy.scrollTo(today, anchor: anchor) }
        // The position is only kept up to date while a finger scrolls.
        visibleMonth = words.training.month(of: today)
    }
}

/// "This week, 28 Dec – 3 Jan": which week, and the running in it.
private struct CalendarWeekHeader: View {
    var week: CalendarWeek
    var today: Date
    var distance: String

    var body: some View {
        let name = relativeWeekName(week.start, today: today)
        let range = weekRangeText(week.start)
        ViewThatFits(in: .horizontal) {
            line(name ?? range, dates: name == nil ? nil : range)
            line(name ?? range, dates: nil)
        }
        .lineLimit(1)
        .padding(.horizontal, 2)
        .padding(.top, 18)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppTheme.background.padding(.horizontal, -AppTheme.screenMargin))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func line(_ title: String, dates: String?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(title)
                .font(.trail(18, .bold, relativeTo: .headline))
                .foregroundStyle(AppTheme.text)
            if let dates {
                Text(dates)
                    .font(.lockinMeta.monospacedDigit())
                    .foregroundStyle(AppTheme.muted)
            }
            Spacer(minLength: 8)
            Text(distance)
                .font(.lockinMeta.monospacedDigit())
                .foregroundStyle(AppTheme.muted)
        }
    }
}

/// A day of the list: its date once, and everything on it.
private struct CalendarDayRow: View {
    var day: CalendarDay
    var isToday: Bool
    var words: CalendarWords
    var onOpen: (CalendarEntry) -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(spacing: 5) {
                DayPlate(date: day.date, isToday: isToday, isQuiet: day.isEmpty)
                if let intensity = day.intensity {
                    IntensitySteps(intensity: intensity)
                }
            }
            .padding(.vertical, 10)
            if day.isEmpty {
                QuietText(words.emptyText(on: day.date))
                    .frame(maxHeight: .infinity)
            } else {
                CalendarDayEntries(day: day, words: words, onOpen: onOpen)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 10)
    }
}

/// "Wed" over "30". Today is on a yellow plate: you are here.
private struct DayPlate: View {
    @ScaledMetric(relativeTo: .title3) private var width = 42
    var date: Date
    var isToday: Bool
    var isQuiet: Bool

    var body: some View {
        VStack(spacing: -2) {
            Text(date, format: .dateTime.weekday(.abbreviated))
                .font(.trail(12, .semibold, relativeTo: .caption1))
                .foregroundStyle(isToday ? AppTheme.text : AppTheme.muted)
            Text(date, format: .dateTime.day())
                .font(.trail(21, .bold, relativeTo: .title3).monospacedDigit())
                .foregroundStyle(isQuiet && !isToday ? AppTheme.muted : AppTheme.text)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .frame(width: width)
        .padding(.vertical, 3)
        .background {
            if isToday {
                RoundedRectangle(cornerRadius: 8, style: .continuous).fill(AppTheme.sign)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel((isToday ? "Today, " : "") + longDayText(date))
    }
}

// MARK: - Month

/// Six weeks at a time, and under them the workouts of the chosen day.
private struct CalendarMonth: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let training: TrainingCalendar
    private let months: [Date]
    private let thisMonth: Date
    private let words: CalendarWords
    /// How much of the landscape stays in sight between the sky and the sheet.
    private let mountains: CGFloat
    private let tabTaps: Int
    private let onOpen: (CalendarEntry) -> Void

    @Binding private var visibleMonth: Date?
    @State private var tappedDay: Date?

    init(
        words: CalendarWords, mountains: CGFloat, tabTaps: Int, onOpen: @escaping (CalendarEntry) -> Void, visibleMonth: Binding<Date?>
    ) {
        training = words.training
        months = training.months
        thisMonth = training.month(of: training.today)
        self.words = words
        self.mountains = mountains
        self.tabTaps = tabTaps
        self.onOpen = onOpen
        _visibleMonth = visibleMonth
    }

    private var month: Date { visibleMonth ?? thisMonth }

    var body: some View {
        let weeks = training.weeks(ofMonth: month)
        let chosenDay = chosenDay(in: weeks)
        // Of a day the coach has yet to plan only its week is known.
        let sketched = words.sketch(on: chosenDay)
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 0) {
                    if month != thisMonth {
                        TodayButton(action: showToday)
                    } else if let countdown = words.countdown {
                        HStack(spacing: 10) {
                            RaceIcon()
                            Text(countdown)
                                .font(.trail(16, .semibold, relativeTo: .headline))
                                .foregroundStyle(AppTheme.text)
                                .lineLimit(2)
                                .minimumScaleFactor(0.7)
                        }
                        .accessibilityElement(children: .combine)
                    }
                    Spacer(minLength: 8)
                    monthButton("chevron.left", label: "Previous month", offset: -1)
                    monthButton("chevron.right", label: "Next month", offset: 1)
                }
                .frame(minHeight: 44)
                .padding(.leading, AppTheme.screenMargin)
                .padding(.trailing, 6)
                .padding(.top, 7)

                WeekdayNames(days: weeks.first?.days.map(\.date) ?? [])
                    .padding(.horizontal, MonthGrid.margin)

                ScrollView(.horizontal) {
                    LazyHStack(spacing: 0) {
                        ForEach(months, id: \.self) { page in
                            MonthGrid(month: page, chosenDay: chosenDay, chosenWeek: sketched?.week.start, words: words) { tappedDay = $0 }
                                .padding(.horizontal, MonthGrid.margin)
                                .containerRelativeFrame(.horizontal)
                                // The months next to it have some of the same days.
                                .accessibilityHidden(page != month)
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollTargetBehavior(.paging)
                .scrollPosition(id: $visibleMonth)
                .scrollIndicators(.hidden)

                Group {
                    if let sketched {
                        SketchedWeek(week: sketched.week, sketch: sketched.sketch, today: training.today)
                    } else if let chosenDay {
                        ChosenDay(day: training.day(chosenDay), words: words, onOpen: onOpen)
                    } else if let lastDay = training.days(ofMonth: month).last, training.days(ofMonth: month).allSatisfy(\.isEmpty) {
                        QuietText(words.emptyText(on: lastDay.date))
                    }
                }
                .padding(.horizontal, AppTheme.screenMargin)
                .padding(.top, 14)
            }
            .padding(.bottom, 48)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(CalendarSheet().fill(AppTheme.background))
            .padding(.top, mountains)
        }
        .scrollIndicators(.hidden)
        .clipShape(CalendarSheet())
        .onChange(of: training.today, showToday)
        .onChange(of: tabTaps, showToday)
        .onDisappear {
            // The next time it opens at today, like the list.
            tappedDay = nil
            visibleMonth = thisMonth
        }
    }

    /// The tapped day as long as it is in sight.
    private func chosenDay(in weeks: [CalendarWeek]) -> Date? {
        if let tappedDay, weeks.contains(where: { $0.days.contains { $0.date == tappedDay } }) { return tappedDay }
        return training.firstChoice(ofMonth: month)
    }

    private func show(_ month: Date) {
        withAnimation(reduceMotion ? nil : .smooth(duration: 0.3)) { visibleMonth = month }
    }

    private func showToday() {
        tappedDay = nil
        show(thisMonth)
    }

    private func monthButton(_ icon: String, label: String, offset: Int) -> some View {
        let target = months.firstIndex(of: month).map { $0 + offset }.flatMap { months.indices.contains($0) ? months[$0] : nil }
        return Button {
            target.map(show)
        } label: {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(target == nil ? AppTheme.post : AppTheme.text)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(target == nil)
        .accessibilityLabel(label)
    }
}

private struct WeekdayNames: View {
    var days: [Date]

    var body: some View {
        HStack(spacing: 0) {
            ForEach(days, id: \.self) { day in
                Text(day, format: .dateTime.weekday(.abbreviated))
                    .frame(maxWidth: .infinity)
            }
            Text("km")
                .frame(width: WeekTotal.width)
        }
        .font(.trail(12, .semibold, relativeTo: .caption1, maximum: 14))
        .foregroundStyle(AppTheme.muted)
        .padding(.bottom, 2)
        .accessibilityHidden(true)
    }
}

/// The days of six weeks, and at the end of each week its running.
private struct MonthGrid: View {
    static let margin: CGFloat = 14
    var month: Date
    var chosenDay: Date?
    /// The start of a week that is chosen as a whole.
    var chosenWeek: Date?
    var words: CalendarWords
    var onTap: (Date) -> Void

    var body: some View {
        let training = words.training
        let weeks = training.weeks(ofMonth: month)
        // Where the calendar does not start on Monday no row is a training week.
        let isRowChosen = weeks.contains { $0.start == chosenWeek }
        VStack(spacing: 0) {
            ForEach(weeks) { week in
                HStack(spacing: 0) {
                    ForEach(week.days) { day in
                        MonthCell(
                            day: day,
                            isInMonth: training.month(of: day.date) == month,
                            isToday: day.date == training.today,
                            isChosen: day.date == chosenDay && !isRowChosen,
                            onTap: { onTap(day.date) }
                        )
                        .accessibilityLabel(words.spokenText(day))
                    }
                    WeekTotal(distance: words.distance(of: week))
                }
                .background(alignment: .top) {
                    if training.isWithoutDays(week) {
                        DaysToCome(isNamed: week.start == weeks.first(where: training.isWithoutDays)?.start)
                    }
                }
                .overlay {
                    if week.start == chosenWeek {
                        RoundedRectangle(cornerRadius: 11, style: .continuous)
                            .strokeBorder(AppTheme.text, lineWidth: 2)
                            .padding(.horizontal, -6)
                            // Not against the steps of the days it is around.
                            .padding(.bottom, -3)
                            .allowsHitTesting(false)
                    }
                }
            }
        }
    }
}

/// In the place of the icons of a week whose days are not known yet: seven empty
/// days would be seven rest days.
private struct DaysToCome: View {
    /// Once a month is enough.
    var isNamed: Bool

    var body: some View {
        TrailLine(axis: .horizontal)
            .stroke(AppTheme.divider, style: StrokeStyle(lineWidth: 2.5, dash: [6, 6]))
            .overlay {
                if isNamed {
                    Text("The days come later")
                        .font(.trail(13, .regular, relativeTo: .footnote, maximum: 16))
                        .foregroundStyle(AppTheme.muted)
                        .fixedSize()
                        .padding(.horizontal, 8)
                        .background(AppTheme.background)
                }
            }
            .frame(height: MonthCell.iconHeight)
            .padding(.top, MonthCell.iconTop)
            .padding(.leading, 16)
            .padding(.trailing, WeekTotal.width + 16)
            .accessibilityHidden(true)
    }
}

/// A day of the month: its number, a runner or a dumbbell for what is on it, and
/// how heavy it is.
private struct MonthCell: View {
    static let height: CGFloat = 56
    static let iconHeight: CGFloat = 19
    /// Below the number of the day.
    static let iconTop: CGFloat = 24
    var day: CalendarDay
    var isInMonth: Bool
    var isToday: Bool
    var isChosen: Bool
    var onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            VStack(spacing: 2) {
                Text(day.date, format: .dateTime.day())
                    .font(.trail(13, isToday ? .bold : .semibold, relativeTo: .footnote, maximum: 16).monospacedDigit())
                    .foregroundStyle(isInMonth || isToday ? AppTheme.text : AppTheme.faint)
                    .frame(minWidth: 24, minHeight: 18)
                    .background {
                        if isToday {
                            RoundedRectangle(cornerRadius: 5, style: .continuous).fill(AppTheme.sign)
                        }
                    }
                HStack(spacing: 1) {
                    // Two next to each other fit inside the line around a chosen day.
                    let marks = day.marks
                    let isFull = marks.count > 2
                    ForEach(marks.indices, id: \.self) { index in
                        switch marks[index] {
                        case .flag: RaceIcon(size: isFull ? 13 : 19)
                        case let .workout(isRun, state): TrainingIcon(isRun: isRun, state: state, size: isFull ? 11 : 18)
                        }
                    }
                }
                .frame(height: Self.iconHeight)
                if let intensity = day.intensity {
                    IntensitySteps(intensity: intensity)
                        .padding(.top, 1)
                }
                Spacer(minLength: 0)
            }
            .padding(.top, 4)
            .frame(maxWidth: .infinity)
            .frame(height: Self.height)
            .overlay {
                // Today has its yellow plate.
                if isChosen && !isToday {
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .strokeBorder(AppTheme.text, lineWidth: 2)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
    }
}

/// What was run in a week, or what the plan has for it, at the end of its row.
private struct WeekTotal: View {
    static let width: CGFloat = 50
    var distance: WeekDistance?

    var body: some View {
        VStack(spacing: -1) {
            if let distance {
                Text(distance.km)
                    .font(.trail(16, .bold, relativeTo: .subheadline, maximum: 18).monospacedDigit())
                    .foregroundStyle(distance.isPlanned ? AppTheme.muted : AppTheme.text)
                if !distance.note.isEmpty {
                    Text(distance.note)
                        .font(.trail(11, .regular, relativeTo: .caption2, maximum: 13).monospacedDigit())
                        .foregroundStyle(AppTheme.muted)
                }
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .frame(width: Self.width, height: MonthCell.height)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(distance.map { "Week total, \($0.text)" } ?? "")
        .accessibilityHidden(distance == nil)
    }
}

/// The day under the month, with the same rows as the list.
private struct ChosenDay: View {
    var day: CalendarDay
    var words: CalendarWords
    var onOpen: (CalendarEntry) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                let name = relativeDayName(day.date, today: words.training.today)
                Text(name ?? longDayText(day.date))
                    .font(.trail(18, .bold, relativeTo: .headline))
                    .foregroundStyle(AppTheme.text)
                if name != nil {
                    Text(longDayText(day.date))
                        .font(.lockinMeta)
                        .foregroundStyle(AppTheme.muted)
                }
            }
            .padding(.horizontal, 2)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)

            if day.isEmpty {
                QuietText(words.emptyText(on: day.date))
            } else {
                CalendarDayEntries(day: day, words: words, onOpen: onOpen)
                    .padding(.leading, 14)
                    .card(padding: 0)
            }
        }
    }
}

// MARK: - Intensity

/// Five small steps, filled as far as the day is heavy: green is done, grey is
/// still to come, red was missed.
private struct IntensitySteps: View {
    var intensity: DayIntensity

    var body: some View {
        HStack(spacing: 1.5) {
            ForEach(0..<DayIntensity.highest, id: \.self) { step in
                RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                    .fill(step < intensity.level ? intensity.steps[step].stepTint : AppTheme.divider)
                    .frame(width: 6, height: 6.5)
            }
        }
        .accessibilityHidden(true)
    }
}

// MARK: - Workouts

/// Everything on one day, the race first.
private struct CalendarDayEntries: View {
    var day: CalendarDay
    var words: CalendarWords
    var onOpen: (CalendarEntry) -> Void

    var body: some View {
        VStack(spacing: 0) {
            if let race = day.race {
                HStack(alignment: .top, spacing: 10) {
                    RaceIcon()
                    WorkoutText(title: words.raceName(race), lines: [words.raceLine(race)])
                }
                .padding(.vertical, 12)
                .padding(.trailing, 12)
                .accessibilityElement(children: .combine)
            }
            ForEach(Array(day.entries.enumerated()), id: \.element.id) { index, entry in
                if index > 0 || day.race != nil {
                    SoftLine()
                }
                CalendarEntryRow(entry: entry, date: day.date, words: words, onOpen: { onOpen(entry) })
            }
        }
    }
}

/// What it is, how much, and what became of it.
private struct CalendarEntryRow: View {
    var entry: CalendarEntry
    var date: Date
    var words: CalendarWords
    var onOpen: () -> Void

    private var blocks: [RunBlock] {
        guard entry.isRun, entry.state != .missed else { return [] }
        if let log = entry.runLog { return finishedRunBlocks(of: log, plannedKind: entry.session?.runKind) }
        return entry.session.map(plannedRunBlocks) ?? []
    }

    var body: some View {
        let lines = words.lines(for: entry)
        let needsRating = words.needsRating(entry)
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 7) {
                HStack(alignment: .top, spacing: 10) {
                    TrainingIcon(isRun: entry.isRun, state: entry.state)
                    WorkoutText(title: entry.title, lines: lines, isProblem: entry.state == .missed)
                    if needsRating {
                        Text("Rate")
                            .font(.trail(14, .semibold, relativeTo: .subheadline))
                            .foregroundStyle(AppTheme.text)
                            .padding(.horizontal, 12)
                            .frame(minHeight: 32)
                            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(AppTheme.text, lineWidth: 2))
                    } else {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(AppTheme.post)
                            .frame(width: 22, height: TrainingIcon.rowSize)
                    }
                }
                if !blocks.isEmpty {
                    RunBlocksStrip(blocks: blocks)
                        .padding(.leading, TrainingIcon.rowSize + 10)
                }
            }
            .padding(.vertical, 12)
            .padding(.trailing, 12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(needsRating ? "Rate \(entry.title)" : entry.title)
        .accessibilityValue(([longDayText(date), entry.state.title] + lines).joined(separator: ", "))
        .accessibilityHint(entry.runLog == nil ? "Open workout details" : "Open the run")
        .accessibilityIdentifier(entry.state == .open ? "week-plan-row-\(entry.title)" : "calendar-row-\(entry.title)")
    }
}

struct WorkoutText: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    var title: String
    /// Facts with commas between them.
    var lines: [String]
    /// A sentence of the coach.
    var note = ""
    var isProblem = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(.lockinRowTitle)
                .foregroundStyle(AppTheme.text)
            ForEach(lines, id: \.self) { line in
                Text(dynamicTypeSize.isAccessibilitySize ? line : wrappingAtCommas(line))
                    .font(.lockinMeta.monospacedDigit())
                    .foregroundStyle(isProblem ? AppTheme.markerRedText : AppTheme.muted)
            }
            if !note.isEmpty {
                Text(note)
                    .font(.lockinMeta)
                    .foregroundStyle(AppTheme.muted)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Keeps "Push-up 5 x 18" on one line, also at its hyphen.
    private func wrappingAtCommas(_ line: String) -> String {
        line.components(separatedBy: ", ")
            .map { $0.replacingOccurrences(of: " ", with: "\u{A0}").replacingOccurrences(of: "-", with: "-\u{2060}") }
            .joined(separator: ", ")
    }
}

/// A runner or a dumbbell says what it is, the colour what became of it. Only a
/// missed one is on a disc, so that it is the first thing to see.
struct TrainingIcon: View {
    static let rowSize: CGFloat = 26
    var isRun: Bool
    /// Nil on a day the coach has yet to plan: lighter than everything that is.
    var state: CalendarEntry.State?
    var size = rowSize

    var body: some View {
        let isMissed = state == .missed
        Image(systemName: isRun ? "figure.run" : "dumbbell.fill")
            .font(.system(size: size * (isRun ? 0.84 : 0.66) * (isMissed ? 0.74 : 1), weight: .semibold))
            .foregroundStyle(isMissed ? .white : state?.tint ?? AppTheme.post)
            .frame(width: size, height: size)
            .background {
                if isMissed {
                    Circle().fill(AppTheme.markerRed)
                }
            }
            .accessibilityHidden(true)
    }
}

/// A race, or a test on the way to it.
struct RaceIcon: View {
    var size = TrainingIcon.rowSize

    var body: some View {
        Image(systemName: "flag.checkered")
            .font(.system(size: size / 2, weight: .semibold))
            .foregroundStyle(AppTheme.text)
            .frame(width: size, height: size)
            .background(RoundedRectangle(cornerRadius: size * 0.27, style: .continuous).fill(AppTheme.sign))
            .accessibilityHidden(true)
    }
}

// MARK: - Small parts

/// Rows of a card that is drawn piece by piece, so that a long list only makes
/// the days in sight.
private struct CardSlice: ViewModifier {
    var isFirst: Bool
    var isLast: Bool

    func body(content: Content) -> some View {
        let top = isFirst ? AppTheme.cardRadius : 0
        let bottom = isLast ? AppTheme.cardRadius : 0
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: top, bottomLeadingRadius: bottom, bottomTrailingRadius: bottom, topTrailingRadius: top,
            style: .continuous
        )
        content
            .background(shape.fill(AppTheme.surface))
            .overlay(shape.strokeBorder(AppTheme.divider, lineWidth: 1))
            // Two borders that meet are one line.
            .padding(.top, isFirst ? 0 : -1)
    }
}

/// Back to today. Over the list it is dark, with an arrow that says which way.
private struct TodayButton: View {
    var icon: String?
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 13, weight: .bold))
                        .accessibilityHidden(true)
                }
                Text("Today")
                    .font(.trail(15, .semibold, relativeTo: .subheadline))
            }
            .foregroundStyle(icon == nil ? AppTheme.text : .white)
            .padding(.horizontal, 14)
            .frame(minHeight: icon == nil ? 32 : 44)
            .background(Capsule().fill(icon == nil ? AppTheme.surface : AppTheme.text))
            .overlay(Capsule().strokeBorder(icon == nil ? AppTheme.divider : .clear, lineWidth: 1))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("calendar-today-button")
    }
}

struct SoftLine: View {
    var body: some View {
        Rectangle().fill(AppTheme.dividerSoft).frame(height: 1)
    }
}

struct QuietText: View {
    var text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.lockinBody)
            .foregroundStyle(AppTheme.muted)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 2)
    }
}

// MARK: - Words

func longDayText(_ date: Date) -> String {
    date.formatted(.dateTime.weekday(.wide).day().month(.wide))
}

private func relativeDayName(_ date: Date, today: Date) -> String? {
    if isDay(date, daysFrom: today) { return "Today" }
    if isDay(date, daysFrom: today, offset: 1) { return "Tomorrow" }
    if isDay(date, daysFrom: today, offset: -1) { return "Yesterday" }
    return nil
}

/// Of the seven days from `start` on, whatever day the calendar starts its weeks.
func relativeWeekName(_ start: Date, today: Date, calendar: Calendar = .current) -> String? {
    let days = calendar.dateComponents([.day], from: start, to: calendar.startOfDay(for: today)).day ?? 0
    switch days {
    case 0..<7: return "This week"
    case -7..<0: return "Next week"
    case 7..<14: return "Last week"
    default: return nil
    }
}

/// "14 – 20 Dec", "28 Dec – 3 Jan".
func weekRangeText(_ start: Date, calendar: Calendar = .current) -> String {
    let end = calendar.date(byAdding: .day, value: 6, to: start) ?? start
    if calendar.isDate(start, equalTo: end, toGranularity: .month) {
        return (start..<end).formatted(.interval.day().month(.abbreviated))
    }
    // An interval into the next year would get two years in it.
    let style = Date.FormatStyle.dateTime.day().month(.abbreviated)
    return "\(start.formatted(style)) – \(end.formatted(style))"
}

extension CalendarEntry.State {
    var title: String {
        switch self {
        case .open: "planned"
        case .done: "done"
        case .missed: "missed"
        }
    }

    /// Green is done, red is missed, grey is still to come.
    var tint: Color {
        switch self {
        case .open: AppTheme.faint
        case .done: AppTheme.markerGreen
        case .missed: AppTheme.markerRed
        }
    }

    /// As full blocks the grey has to be lighter to stay behind the green.
    var stepTint: Color { self == .open ? AppTheme.post : tint }
}

/// The running of one week.
struct WeekDistance: Equatable {
    /// "35,6", or "15–17" for a week the half year has an amount for.
    var km: String
    /// "of 51,5" while the week has runs to come, "planned" or "easier" in a later week.
    var note = ""
    /// "30 of 51,5 km"
    var text: String
    var isPlanned = false
}

/// What the calendar says about a day and the workouts on it.
struct CalendarWords {
    let training: TrainingCalendar

    /// Under the name of the month: "134,7 km, 15 runs, 11 strength". What was
    /// done, or what a week holds in a month that has yet to begin. Empty for a
    /// month without training: the text under its days says why.
    func summary(ofMonth month: Date) -> String {
        if month > training.today {
            let weeks = training.weeks(ofMonth: month).filter { training.month(of: $0.start) == month }.compactMap(\.outline?.km)
            if let low = weeks.map(\.low).min(), let high = weeks.map(\.high).max() {
                return "\(rangeText(.init(low: low, high: high))) km a week"
            }
        }
        let days = training.days(ofMonth: month)
        let done = days.flatMap(\.entries).filter { $0.state == .done }
        let shown = done.isEmpty ? days.flatMap(\.entries).filter { $0.state == .open } : done
        guard !shown.isEmpty else { return "" }
        let km = done.isEmpty ? shown.reduce(0) { $0 + $1.distanceKm } : days.reduce(0) { $0 + $1.ranKm }
        let runs = shown.filter(\.isRun).count
        let strength = shown.count - runs
        let parts = [
            km > 0 ? runDistanceText(km: km) : "", runs > 0 ? "\(runs) \(runs == 1 ? "run" : "runs")" : "",
            strength > 0 ? "\(strength) strength" : ""
        ]
        return parts.filter { !$0.isEmpty }.joined(separator: ", ") + (done.isEmpty ? " planned" : "")
    }

    /// "17 days to your first timed 5K", or to the race of somebody who trains
    /// for a longer one. Nil when there is no day to count to.
    var countdown: String? {
        guard let race = training.race else { return nil }
        let day = race.isSpeedGoal ? training.nextTimedFiveK : training.raceDay
        let name = race.isSpeedGoal ? "your \(race.currentMeasuredAt == nil ? "first" : "next") timed 5K" : raceName(race)
        switch day.map({ training.days(from: training.today, to: $0) }) {
        case .some(0): return "Today: \(name)"
        case .some(1): return "Tomorrow: \(name)"
        case .some(let days) where days > 1: return "\(days) days to \(name)"
        default: return nil
        }
    }

    private static let nothingPlanned = "Nothing planned yet. Your coach plans the week from Coach."

    /// Under the last day of the list. Nil when an empty today says it already.
    var listEnd: String? {
        guard training.plannedThrough == nil else {
            return "The coach plans \(TrainingCalendar.plannedDaysAhead) days ahead and adds a day every night."
        }
        return training.day(training.today).isEmpty ? nil : Self.nothingPlanned
    }

    func emptyText(on date: Date) -> String {
        if date < training.today { return "No training" }
        if training.plannedThrough == nil { return Self.nothingPlanned }
        return training.isPlanned(date) ? "Rest day" : "Not planned yet. The coach plans \(TrainingCalendar.plannedDaysAhead) days ahead."
    }

    /// Nil for a week without runs. 0 when all of them were missed.
    func distance(of week: CalendarWeek) -> WeekDistance? {
        // Some planned days say little about a week that is not planned to its end.
        if week.start > training.today, let last = week.days.last, !training.isPlanned(last.date), let outline = week.outline, let km = outline.km {
            let kind = weekKindText(outline.kind)
            return WeekDistance(
                km: rangeText(km), note: kind ?? "", text: "\(rangeText(km)) km expected" + (kind.map { ", \($0) week" } ?? ""), isPlanned: true
            )
        }
        let all = week.ranKm + week.openKm
        guard all > 0 || week.days.contains(where: { $0.entries.contains { $0.isRun && $0.state == .missed } }) else { return nil }
        if week.start > training.today {
            return WeekDistance(km: kmNumber(all), note: "planned", text: "\(runDistanceText(km: all)) planned so far", isPlanned: true)
        }
        guard week.openKm > 0 else { return WeekDistance(km: kmNumber(all), text: runDistanceText(km: all)) }
        return WeekDistance(km: kmNumber(week.ranKm), note: "of \(kmNumber(all))", text: "\(kmNumber(week.ranKm)) of \(runDistanceText(km: all))")
    }

    func raceName(_ race: RaceGoal) -> String {
        race.name.isEmpty ? "Race" : race.name
    }

    func raceLine(_ race: RaceGoal) -> String {
        var parts = ["Race day"]
        if race.distanceKm > 0 { parts.append(runDistanceText(km: race.distanceKm)) }
        if race.goalSeconds > 0 { parts.append("goal \(movingTimeText(seconds: race.goalSeconds))") }
        return parts.joined(separator: ", ")
    }

    /// A run without an RPE (Garmin completed it), or a 5K test without its time.
    func needsRating(_ entry: CalendarEntry) -> Bool {
        guard let log = entry.runLog else { return false }
        return log.rpe == 0 || entry.session.map { needsFiveKResult(session: $0, runLog: log, goal: training.race) } == true
    }

    /// A day of the month, read aloud.
    func spokenText(_ day: CalendarDay) -> String {
        var parts = [(day.date == training.today ? "Today, " : "") + longDayText(day.date)]
        if let race = day.race { parts.append(raceName(race)) }
        parts += day.entries.map { "\($0.title), \($0.state.title)" }
        if let intensity = day.intensity { parts.append("Intensity \(intensity.level) of \(DayIntensity.highest)") }
        if let sketch = day.sketch.flatMap(spokenText) { parts.append(sketch) }
        if day.isEmpty { parts.append(emptyText(on: day.date)) }
        return parts.joined(separator: ". ")
    }

    /// The lines under the title of a workout.
    func lines(for entry: CalendarEntry) -> [String] {
        switch entry.state {
        case .missed: ["Missed"]
        case .open: openLines(entry)
        case .done: entry.isRun ? [ranText(entry)] : trainedLines(entry)
        }
    }

    private func openLines(_ entry: CalendarEntry) -> [String] {
        guard let session = entry.session else { return [] }
        let prescriptions = training.prescriptions(of: session)
        let minutes = session.isRun ? session.estimatedDurationMinutes : estimatedWorkoutDurationMinutes(for: session, prescriptions: prescriptions)
        var parts: [String] = []
        if session.isRun, session.plannedDistanceKm > 0 { parts.append(runDistanceText(km: session.plannedDistanceKm)) }
        if minutes > 0 { parts.append(signDurationText(minutes: minutes)) }
        if let effort = session.plannedEffortLabel {
            parts.append(effort.title.lowercased())
            if session.plannedEffortTargetRPE > 0 { parts.append("RPE \(session.plannedEffortTargetRPE)") }
        }
        let work = prescriptions.filter { $0.plannedEffortLabel != .light }
        let sets = (work.isEmpty ? prescriptions : work).map { "\($0.exercise.title) \(prescriptionText($0))" }
        let isLate = session.scheduledDate < training.today
        return [isLate ? "Not logged yet" : "", parts.joined(separator: ", "), sets.joined(separator: ", ")].filter { !$0.isEmpty }
    }

    private func trainedLines(_ entry: CalendarEntry) -> [String] {
        guard let log = entry.strengthLog else { return entry.session?.status == .deload ? ["Deload"] : [] }
        var best: [String] = []
        if log.loggedPullUps { best.append("\(log.pullUps) pull-ups") }
        if log.loggedPushUps { best.append("\(log.pushUps) push-ups") }
        if log.loggedPlankSeconds { best.append("\(format(seconds: log.plankSeconds)) plank") }
        var effort = "RPE \(log.rpe)"
        if let planned = plannedRPE(of: entry) {
            let delta = log.rpe - planned
            effort += delta == 0 ? ", as planned" : ", \(abs(delta)) \(delta > 0 ? "harder" : "easier") than planned"
        }
        if entry.session?.status == .deload { effort += ", deload" }
        return [best.joined(separator: ", "), effort].filter { !$0.isEmpty }
    }

    /// As it was when the session was logged, or else as it is in the plan.
    private func plannedRPE(of entry: CalendarEntry) -> Int? {
        if let log = entry.strengthLog, log.hasPlannedRPESnapshot { return log.plannedRPE }
        guard let session = entry.session else { return nil }
        return session.plannedEffortTargetRPE > 0 ? session.plannedEffortTargetRPE : session.plannedEffortLabel?.defaultTargetRPE
    }

    private func ranText(_ entry: CalendarEntry) -> String {
        let planned = entry.session?.plannedDistanceKm ?? 0
        guard let log = entry.runLog else { return planned > 0 ? "\(runDistanceText(km: planned)) planned" : "Run" }
        // Over the warm-up, the jogs and the cool-down the run's own pace and
        // heart rate say little; the pace of the repetitions does.
        let repetitions = repetitionLaps(log.laps, plannedKind: entry.session?.runKind)
        var parts: [String] = []
        if repetitions.count > 1 {
            parts = [runDistanceText(km: log.distanceKm), "reps \(runPaceText(secondsPerKm: averagePaceSecPerKm(of: repetitions)))"]
        } else {
            let ran = log.distanceKm.formatted(.number.precision(.fractionLength(0...1)))
            parts.append(planned > 0 ? "\(ran) of \(runDistanceText(km: planned))" : "\(ran) km")
            if log.averagePaceSecPerKm > 0 { parts.append(runPaceText(secondsPerKm: log.averagePaceSecPerKm)) }
            if log.averageHr > 0 { parts.append("\(log.averageHr) bpm") }
        }
        if log.rpe > 0 { parts.append("RPE \(log.rpe)") }
        if entry.session?.status == .deload { parts.append("deload") }
        return parts.joined(separator: ", ")
    }
}

// MARK: - Session preview

/// Read-only session detail, from the calendar and Today's week trail: a sign
/// with the day, what was logged, then the planned work block by block.
struct WorkoutDetailsSheet: View {
    var session: WorkoutSession
    var blocks: [WorkoutBlock]
    var prescriptions: [SetPrescription]
    /// Set once a strength session is done.
    var log: PerformanceLog?

    @Environment(\.dismiss) private var dismiss

    private var durationMinutes: Int {
        session.isRun
            ? session.estimatedDurationMinutes
            : estimatedWorkoutDurationMinutes(for: session, prescriptions: prescriptions)
    }

    private var summaryText: String {
        var summary = session.summary
        if summary.hasPrefix("AI: ") {
            summary = String(summary.dropFirst(4))
        }
        return summary.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Signpost(
                        eyebrow: session.scheduledDate.formatted(.dateTime.weekday(.wide).day().month(.wide)),
                        title: session.title,
                        trailing: signDurationText(minutes: durationMinutes),
                        grade: session.plannedEffortLabel.map(TrailGrade.init)
                    )

                    if session.status != .completed || log == nil {
                        AvailabilityNote(session: session)
                    }
                    if let log {
                        LoggedStrength(log: log)
                    }

                    if !summaryText.isEmpty {
                        Text(summaryText)
                            .font(.trail(17, .regular, relativeTo: .body))
                            .foregroundStyle(AppTheme.text)
                            .lineSpacing(2)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    if session.isRun {
                        RunPreviewDetails(session: session)
                    } else if prescriptions.isEmpty {
                        EmptyWorkoutPreview()
                    } else {
                        VStack(alignment: .leading, spacing: 18) {
                            ForEach(blocks) { block in
                                let blockPrescriptions = prescriptionsForBlock(block)
                                if !blockPrescriptions.isEmpty {
                                    WorkoutPreviewBlock(block: block, prescriptions: blockPrescriptions)
                                }
                            }
                            let ungroupedPrescriptions = prescriptionsWithoutBlock
                            if !ungroupedPrescriptions.isEmpty {
                                WorkoutPreviewBlock(
                                    title: "Work",
                                    detail: "",
                                    prescriptions: ungroupedPrescriptions
                                )
                            }
                        }
                    }
                }
                .padding(.horizontal, AppTheme.screenMargin)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .background(AppTheme.background)
            .navigationTitle("Workout details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") {
                        dismiss()
                    }
                    .font(.trail(17, .semibold, relativeTo: .headline))
                }
            }
        }
        .presentationBackground(AppTheme.background)
    }

    private var prescriptionsWithoutBlock: [SetPrescription] {
        let blockIds = Set(blocks.map(\.id))
        return prescriptions.filter { !blockIds.contains($0.blockId) }
    }

    private func prescriptionsForBlock(_ block: WorkoutBlock) -> [SetPrescription] {
        prescriptions
            .filter { $0.blockId == block.id }
            .sorted { $0.orderIndex < $1.orderIndex }
    }
}

/// When this session can be logged, or how it ended.
private struct AvailabilityNote: View {
    @Environment(\.currentDay) private var today
    var session: WorkoutSession

    private var content: (icon: String, text: String, isProblem: Bool) {
        let calendar = Calendar.current
        switch session.status {
        case .completed:
            return ("checkmark.circle", "Logged.", false)
        case .partial:
            return ("checkmark.circle", "Logged as partial.", false)
        case .deload:
            return ("arrow.down.circle", "Deloaded by the coach.", false)
        case .missed:
            let isYesterday = isDay(session.scheduledDate, daysFrom: today, offset: -1)
            return ("xmark.circle", isYesterday ? "Missed. If you did train, log it from Today." : "Missed.", true)
        case .planned:
            if isDay(session.scheduledDate, daysFrom: today) {
                return ("calendar", "Due today. Check it off and log it from Today.", false)
            }
            if session.scheduledDate < calendar.startOfDay(for: today) {
                return ("clock", "Not logged yet. Log it from Today.", false)
            }
            let weekday = session.scheduledDate.formatted(.dateTime.weekday(.wide))
            return ("lock", "Opens on \(weekday). You can check it off and log it then.", false)
        }
    }

    var body: some View {
        Label {
            Text(content.text)
                .fixedSize(horizontal: false, vertical: true)
        } icon: {
            Image(systemName: content.icon)
        }
        .font(.trail(14, .regular, relativeTo: .subheadline))
        .foregroundStyle(content.isProblem ? AppTheme.markerRedText : AppTheme.muted)
    }
}

/// What the athlete filled in after a strength session.
private struct LoggedStrength: View {
    var log: PerformanceLog

    private var rows: [(title: String, value: String)] {
        var rows: [(String, String)] = []
        if log.loggedPullUps { rows.append(("Pull-ups, best set", "\(log.pullUps)")) }
        if log.loggedPushUps { rows.append(("Push-ups, best set", "\(log.pushUps)")) }
        if log.loggedPlankSeconds { rows.append(("Plank, best hold", format(seconds: log.plankSeconds))) }
        rows.append(("Effort", "RPE \(log.rpe)" + (log.hasPlannedRPESnapshot ? ", planned \(log.plannedRPE)" : "")))
        if log.painLevel > 0 { rows.append(("Pain", "\(log.painLevel), \(ReadinessScale.pain(log.painLevel).label.lowercased())")) }
        if let feel = (1...5).first(where: { ReadinessScale.fatigueLevel(fromHowFelt: $0) == log.fatigueLevel }) {
            rows.append(("Felt", ReadinessScale.howIFelt(feel).label.lowercased()))
        }
        return rows
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Logged")
                .font(.trail(15, .semibold, relativeTo: .subheadline))
                .foregroundStyle(AppTheme.muted)
                .padding(.horizontal, 2)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                    if index > 0 {
                        Hairline()
                    }
                    PreviewInfoRow(title: row.title, value: row.value)
                }
                if !log.notes.isEmpty {
                    Hairline()
                    Text(log.notes)
                        .font(.lockinBody)
                        .foregroundStyle(AppTheme.bodyText)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.vertical, 14)
                }
            }
            .padding(.horizontal, 16)
            .card(padding: 0)
        }
    }
}

private struct RunPreviewDetails: View {
    var session: WorkoutSession

    var body: some View {
        VStack(spacing: 0) {
            PlannedRunBlocks(session: session)
            PreviewInfoRow(title: "Target", value: runTargetText(session: session))
            Hairline()
            PreviewInfoRow(title: "Distance", value: runDistanceText(km: session.plannedDistanceKm))
            RunStepList(session: session)
            if session.plannedElevationM > 0 {
                Hairline()
                PreviewInfoRow(title: "Climb", value: "\(session.plannedElevationM) m")
            }
            if session.estimatedDurationMinutes > 0 {
                Hairline()
                PreviewInfoRow(title: "Time", value: signDurationText(minutes: session.estimatedDurationMinutes))
            }
            RunCoachNotes(session: session)
        }
        .padding(.horizontal, 16)
        .card(padding: 0)
    }
}

private struct PreviewInfoRow: View {
    var title: String
    var value: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(title)
                .font(.trail(16, .regular, relativeTo: .body))
                .foregroundStyle(AppTheme.muted)
            Spacer(minLength: 8)
            Text(value)
                .font(.trail(17, .semibold, relativeTo: .headline).monospacedDigit())
                .foregroundStyle(AppTheme.text)
                .multilineTextAlignment(.trailing)
        }
        .padding(.vertical, 14)
        .accessibilityElement(children: .combine)
    }
}

private struct EmptyWorkoutPreview: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("No exercise details yet")
                .font(.trail(17, .semibold, relativeTo: .headline))
                .foregroundStyle(AppTheme.text)
            Text("This session has no saved exercises. The coach adds them when it plans the week.")
                .font(.lockinBody)
                .foregroundStyle(AppTheme.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct WorkoutPreviewBlock: View {
    var block: WorkoutBlock?
    var title: String
    var detail: String
    var prescriptions: [SetPrescription]

    init(block: WorkoutBlock, prescriptions: [SetPrescription]) {
        self.block = block
        self.title = block.name
        self.detail = block.detail
        self.prescriptions = prescriptions
    }

    init(title: String, detail: String, prescriptions: [SetPrescription]) {
        self.block = nil
        self.title = title
        self.detail = detail
        self.prescriptions = prescriptions
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                // Block names render verbatim ("Warm-up") — tests assert them.
                Text(title)
                    .font(.trail(15, .semibold, relativeTo: .subheadline))
                    .foregroundStyle(AppTheme.muted)
                if !detail.isEmpty {
                    Text(detail)
                        .font(.lockinMeta)
                        .foregroundStyle(AppTheme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.horizontal, 2)

            VStack(spacing: 0) {
                ForEach(Array(prescriptions.enumerated()), id: \.element.id) { index, item in
                    if index > 0 {
                        Hairline()
                    }
                    WorkoutPreviewPrescriptionRow(item: item, block: block)
                }
            }
            .padding(.leading, 14)
            .card(padding: 0)
        }
    }
}

private struct WorkoutPreviewPrescriptionRow: View {
    var item: SetPrescription
    var block: WorkoutBlock?

    var body: some View {
        WorkoutInfoPopover(prescription: item, block: block, onDone: {}) {
            HStack(alignment: .center, spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.exercise.title)
                        .font(.trail(16, .semibold, relativeTo: .headline))
                        .foregroundStyle(AppTheme.text)
                        .lineLimit(1)
                    if let effortLabel = item.plannedEffortLabel {
                        EffortPill(
                            label: effortLabel,
                            targetRPE: item.plannedEffortTargetRPE > 0 ? item.plannedEffortTargetRPE : nil
                        )
                    }
                }

                Spacer(minLength: 8)

                VStack(alignment: .trailing, spacing: 2) {
                    Text(prescriptionText(item))
                        .font(.trail(17, .bold, relativeTo: .headline).monospacedDigit())
                        .foregroundStyle(AppTheme.text)
                        .lineLimit(1)
                        .minimumScaleFactor(0.72)
                    if item.restSeconds > 0 {
                        Text("\(durationText(seconds: item.restSeconds)) rest")
                            .font(.trail(12, .regular, relativeTo: .caption1).monospacedDigit())
                            .foregroundStyle(AppTheme.muted)
                            .lineLimit(1)
                    }
                }

                Image(systemName: "info.circle")
                    .font(.system(size: 18, weight: .regular))
                    .foregroundStyle(AppTheme.muted)
            }
            .padding(.vertical, 10)
            .padding(.trailing, 12)
            .frame(minHeight: 58)
            .contentShape(Rectangle())
        }
    }
}
