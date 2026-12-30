import Foundation

/// One line of a day in the calendar: a session of the plan with what became of
/// it, or a run that was not in the plan.
struct CalendarEntry: Identifiable {
    enum State {
        case open
        case done
        case missed
    }

    var session: WorkoutSession?
    var runLog: RunLog?
    var strengthLog: PerformanceLog?

    var id: UUID { session?.id ?? runLog?.id ?? RunLog.unattachedSessionId }
    var isRun: Bool { session?.isRun ?? true }
    var title: String { session?.title ?? "Extra run" }

    var state: State {
        switch session?.status {
        case .planned?: .open
        case .missed?: .missed
        case .completed?, .partial?, .deload?, nil: .done
        }
    }

    /// What was run, or else what is planned; 0 for strength.
    var distanceKm: Double { runLog?.distanceKm ?? session?.plannedDistanceKm ?? 0 }
}

/// How heavy a day is for this athlete, from 1 to 5: everything on it together,
/// compared with the training days of the six weeks before it. The fitter they
/// get, the less the same training weighs.
struct DayIntensity: Equatable {
    static let highest = 5
    /// One for each step: what is done first, then what is still open. A day that
    /// was missed altogether has the steps it would have had.
    var steps: [CalendarEntry.State]
    var level: Int { steps.count }
}

struct CalendarDay: Identifiable {
    /// The start of the day.
    var date: Date
    var entries: [CalendarEntry]
    /// Nil on a day without training.
    var intensity: DayIntensity?
    var race: RaceGoal?
    /// Everything run that day, in the plan or not.
    var ranKm: Double

    var id: Date { date }
    var isEmpty: Bool { entries.isEmpty && race == nil }
}

struct CalendarWeek: Identifiable {
    var start: Date
    var days: [CalendarDay]
    var ranKm: Double
    /// In sessions that are still open.
    var openKm: Double

    var id: Date { start }
}

/// Everything the athlete did and still has to do, by day. The month and the
/// list both read it, so they can never disagree.
struct TrainingCalendar {
    let today: Date
    /// The last day the coach planned. An empty day until then is a rest day;
    /// after it nobody knows yet. Nil when there is no plan.
    let plannedThrough: Date?
    /// The first day with training; today when there is none yet.
    let firstDay: Date
    let race: RaceGoal?

    private let calendar: Calendar
    private let prescriptionsBySession: [UUID: [SetPrescription]]
    private let entriesByDay: [Date: [CalendarEntry]]
    private let intensityByDay: [Date: DayIntensity]
    private let ranKmByDay: [Date: Double]
    private let raceDay: Date?

    /// How far one plan reaches past the day it was made for.
    static let plannedDaysAhead = 6

    init(
        sessions: [WorkoutSession],
        prescriptions: [SetPrescription] = [],
        runLogs: [RunLog] = [],
        strengthLogs: [PerformanceLog] = [],
        race: RaceGoal? = nil,
        planStart: Date? = nil,
        today: Date = Date(),
        calendar: Calendar = .current
    ) {
        let startOfToday = calendar.startOfDay(for: today)
        func latest<Log>(_ logs: [Log], of session: (Log) -> UUID, at date: (Log) -> Date) -> [UUID: Log] {
            Dictionary(logs.map { (session($0), $0) }) { date($0) >= date($1) ? $0 : $1 }
        }
        let runLogsBySession = latest(runLogs, of: \.sessionId, at: \.completedAt)
        let strengthLogsBySession = latest(strengthLogs, of: \.sessionId, at: \.completedAt)
        let sessionIds = Set(sessions.map(\.id))
        let ran = confirmedRunLogs(from: runLogs, calendar: calendar)

        var entries: [Date: [CalendarEntry]] = [:]
        for session in sessions {
            entries[calendar.startOfDay(for: session.scheduledDate), default: []].append(CalendarEntry(
                session: session,
                runLog: session.isRun ? runLogsBySession[session.id] : nil,
                strengthLog: session.isRun ? nil : strengthLogsBySession[session.id]
            ))
        }
        for log in ran where !sessionIds.contains(log.sessionId) {
            entries[calendar.startOfDay(for: log.completedAt), default: []].append(CalendarEntry(runLog: log))
        }

        self.today = startOfToday
        self.calendar = calendar
        let prescriptionsBySession = Dictionary(grouping: prescriptions, by: \.sessionId)
        self.prescriptionsBySession = prescriptionsBySession
        intensityByDay = Self.intensities(of: entries, calendar: calendar) { session in
            estimatedWorkoutDurationMinutes(for: session, prescriptions: prescriptionsBySession[session.id] ?? [])
        }
        // Runs first, as on Today.
        entriesByDay = entries.mapValues { day in
            day.sorted { lhs, rhs in
                if lhs.isRun != rhs.isRun { return lhs.isRun }
                if (lhs.session == nil) != (rhs.session == nil) { return lhs.session != nil }
                return lhs.title < rhs.title
            }
        }
        ranKmByDay = ran.reduce(into: [:]) { $0[calendar.startOfDay(for: $1.completedAt), default: 0] += $1.distanceKm }
        firstDay = min(entries.keys.min() ?? startOfToday, startOfToday)

        let lastOpenDay = sessions
            .filter { $0.status == .planned }
            .map { calendar.startOfDay(for: $0.scheduledDate) }
            .max()
        let planEnd = planStart.flatMap { calendar.date(byAdding: .day, value: Self.plannedDaysAhead, to: calendar.startOfDay(for: $0)) }
        plannedThrough = [lastOpenDay, planEnd].compactMap { $0 }.filter { $0 >= startOfToday }.max()

        self.race = race
        raceDay = race.map { calendar.startOfDay(for: $0.raceDate) }
    }

    func day(_ date: Date) -> CalendarDay {
        let start = calendar.startOfDay(for: date)
        return CalendarDay(
            date: start, entries: entriesByDay[start] ?? [], intensity: intensityByDay[start],
            race: start == raceDay ? race : nil, ranKm: ranKmByDay[start] ?? 0
        )
    }

    func prescriptions(of session: WorkoutSession) -> [SetPrescription] {
        prescriptionsBySession[session.id] ?? []
    }

    func isPlanned(_ date: Date) -> Bool {
        plannedThrough.map { date <= $0 } ?? false
    }

    func days(from start: Date, to end: Date) -> Int {
        calendar.dateComponents([.day], from: calendar.startOfDay(for: start), to: calendar.startOfDay(for: end)).day ?? 0
    }

    // MARK: How heavy a day is

    private static func intensities(
        of entries: [Date: [CalendarEntry]], calendar: Calendar, plannedMinutes: (WorkoutSession) -> Int
    ) -> [Date: DayIntensity] {
        let loads = entries.mapValues { day in
            day.reduce(into: [CalendarEntry.State: Double]()) { $0[$1.state, default: 0] += load(of: $1, plannedMinutes: plannedMinutes) }
        }
        let doneLoads = loads.compactMapValues { $0[.done] }
        return loads.reduce(into: [:]) { intensities, day in
            let done = day.value[.done] ?? 0
            let open = day.value[.open] ?? 0
            let missed = done + open == 0
            let load = missed ? day.value[.missed] ?? 0 : done + open
            let level = level(of: load, on: day.key, doneLoads: doneLoads, calendar: calendar)
            intensities[day.key] = DayIntensity(steps: (0..<level).map { step in
                if missed { return .missed }
                return (Double(step) + 0.5) / Double(level) * load < done ? .done : .open
            })
        }
    }

    /// Minutes times effort, the same for running and strength. Once it is done
    /// with the athlete's own rating and the time they ran, before that as the
    /// coach planned it.
    private static func load(of entry: CalendarEntry, plannedMinutes: (WorkoutSession) -> Int) -> Double {
        var minutes = Double(entry.runLog?.movingSeconds ?? 0) / 60
        if minutes == 0 { minutes = Double(entry.session.map(plannedMinutes) ?? 0) }
        if minutes == 0 { minutes = entry.isRun ? entry.distanceKm * 6.5 : 30 }
        let rating = entry.runLog?.rpe ?? entry.strengthLog?.rpe ?? 0
        let effort = rating > 0 ? rating : entry.session.map(initialLoggedRPE) ?? 4
        return max(1, minutes * Double(effort))
    }

    private static func level(of load: Double, on day: Date, doneLoads: [Date: Double], calendar: Calendar) -> Int {
        let start = calendar.date(byAdding: .day, value: -42, to: day) ?? day
        let before = doneLoads.filter { (start..<day).contains($0.key) }.values
        // Four days of 40 minutes at RPE 6 count along: in the first weeks there
        // is little of their own to compare with, later they hardly matter.
        let normal = (before.reduce(0, +) + 4 * 240) / Double(before.count + 4)
        return 1 + [0.5, 0.85, 1.25, 1.75].filter { load >= $0 * normal }.count
    }

    // MARK: The next timed 5K

    /// When the coach plans a timed 5K. The same numbers as SPEED_GOAL in the
    /// proxy; a test there compares them.
    private enum FiveKTests {
        static let weeksInBlock = 12
        /// Only as long as the athlete's 5K time is an estimate.
        static let firstTestWeeks = [4, 5]
        static let testWeek = 12
        static let testRepeatDays = 21
        static let measuredForDays = 84
    }

    /// The day it is planned on. Before the plan reaches it: the long run day of
    /// the next week the coach will have one in.
    func nextTimedFiveK(blockStart: Date, longRunDay: TrainingWeekday?) -> Date? {
        func testDays(_ state: CalendarEntry.State) -> [Date] {
            entriesByDay.filter { $0.value.contains { $0.state == state && $0.session?.isFiveKTest == true } }.map(\.key)
        }
        if let planned = testDays(.open).filter({ $0 >= today }).min() { return planned }
        guard let longRunDay, let plannedThrough else { return nil }
        let lastTest = testDays(.done).max()
        let measuredAt = race.flatMap { $0.currentSeconds > 0 ? $0.currentMeasuredAt : nil }

        return (1...FiveKTests.weeksInBlock * 7 * 2).lazy.map { add($0, to: plannedThrough) }.first { day in
            guard calendar.component(.weekday, from: day) == longRunDay.calendarWeekday else { return false }
            if let lastTest, days(from: lastTest, to: day) <= FiveKTests.testRepeatDays { return false }
            let week = days(from: blockStart, to: day) / 7 % FiveKTests.weeksInBlock + 1
            let isMeasured = measuredAt.map { days(from: $0, to: day) <= FiveKTests.measuredForDays } ?? false
            return week == FiveKTests.testWeek || (!isMeasured && FiveKTests.firstTestWeeks.contains(week))
        }
    }

    // MARK: The list

    /// From the first training to the end of the plan, in one direction. With the
    /// days worth a line: every day from today until the plan ends, and the days
    /// before today with something on them.
    var weeks: [CalendarWeek] {
        let last = plannedThrough ?? today
        var weeks: [CalendarWeek] = []
        var start = weekStart(of: firstDay)
        while start <= last {
            var week = week(from: start)
            week.days.removeAll { $0.isEmpty && !(today...last).contains($0.date) }
            weeks.append(week)
            start = add(7, to: start)
        }
        return weeks
    }

    // MARK: The month

    /// The first day of every month there is something to see in, and of the next one.
    var months: [Date] {
        let last = max(raceDay ?? today, calendar.date(byAdding: .month, value: 1, to: today) ?? today)
        var months: [Date] = []
        var month = self.month(of: firstDay)
        while month <= last {
            months.append(month)
            guard let next = calendar.date(byAdding: .month, value: 1, to: month) else { break }
            month = next
        }
        return months
    }

    /// Six whole weeks from the one the month starts in, so every month is as high
    /// and the plan stays in sight on the last day of the month.
    func weeks(ofMonth month: Date) -> [CalendarWeek] {
        let start = weekStart(of: month)
        return (0..<6).map { week(from: add($0 * 7, to: start)) }
    }

    /// Only the days of the month itself.
    func days(ofMonth month: Date) -> [CalendarDay] {
        weeks(ofMonth: month).flatMap(\.days).filter { self.month(of: $0.date) == month }
    }

    func month(of date: Date) -> Date {
        calendar.dateInterval(of: .month, for: date)?.start ?? calendar.startOfDay(for: date)
    }

    func isThisYear(_ date: Date) -> Bool {
        calendar.isDate(date, equalTo: today, toGranularity: .year)
    }

    func weekStart(of date: Date) -> Date {
        calendar.dateInterval(of: .weekOfYear, for: date)?.start ?? calendar.startOfDay(for: date)
    }

    private func week(from start: Date) -> CalendarWeek {
        let days = (0..<7).map { day(add($0, to: start)) }
        return CalendarWeek(
            start: start,
            days: days,
            ranKm: days.reduce(0) { $0 + $1.ranKm },
            openKm: days.flatMap(\.entries).filter { $0.state == .open }.reduce(0) { $0 + $1.distanceKm }
        )
    }

    private func add(_ days: Int, to date: Date) -> Date {
        calendar.startOfDay(for: calendar.date(byAdding: .day, value: days, to: date) ?? date)
    }
}
