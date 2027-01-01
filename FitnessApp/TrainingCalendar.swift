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
    /// What it will probably hold; only on a day the coach has yet to plan.
    var sketch: SketchDay?

    var id: Date { date }
    var isEmpty: Bool { entries.isEmpty && race == nil }
}

/// What a day shows in the month.
enum DayMark: Equatable {
    /// A race, or a test on the way to it.
    case flag
    /// Without a state on a day the coach has yet to plan.
    case workout(isRun: Bool, state: CalendarEntry.State?)
}

extension CalendarDay {
    /// Three at most: there is no room for more.
    var marks: [DayMark] {
        var marks: [DayMark] = race != nil || sketch?.isTest == true ? [.flag] : []
        marks += entries.map { entry in
            entry.state == .open && entry.session?.isFiveKTest == true ? .flag : .workout(isRun: entry.isRun, state: entry.state)
        }
        if let sketch {
            if sketch.run != nil && !sketch.isTest { marks.append(.workout(isRun: true, state: nil)) }
            if sketch.strength == true { marks.append(.workout(isRun: false, state: nil)) }
        }
        return Array(marks.prefix(3))
    }
}

struct CalendarWeek: Identifiable {
    var start: Date
    var days: [CalendarDay]
    var ranKm: Double
    /// In sessions that are still open.
    var openKm: Double
    /// What the half year has for it.
    var outline: SeasonOutline.Week?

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
    let raceDay: Date?
    let season: SeasonPlan?
    /// From the start of the part that is under way to the end of the half year.
    /// None once it is over.
    private(set) var seasonWeeks: [SeasonWeek] = []

    private let calendar: Calendar
    private let prescriptionsBySession: [UUID: [SetPrescription]]
    private let entriesByDay: [Date: [CalendarEntry]]
    private let intensityByDay: [Date: DayIntensity]
    private let ranKmByDay: [Date: Double]
    private let outlineByMonday: [Date: SeasonOutline.Week]
    private let sketchByDay: [Date: SketchDay]

    /// How far one plan reaches past the day it was made for.
    static let plannedDaysAhead = 6

    init(
        sessions: [WorkoutSession],
        prescriptions: [SetPrescription] = [],
        runLogs: [RunLog] = [],
        strengthLogs: [PerformanceLog] = [],
        race: RaceGoal? = nil,
        season: SeasonPlan? = nil,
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
        raceDay = race?.day(calendar: calendar)
        self.season = season
        let outlined = season?.outline.weeks ?? []
        outlineByMonday = byDay(outlined, \.monday, in: calendar)
        // Behind the sketch the days of the timed 5Ks are known already.
        let timed = outlined.flatMap(\.events).filter { $0.kind == SketchDay.timedFiveK }.compactMap(\.date)
        sketchByDay = byDay(timed.map { SketchDay(date: $0, run: SketchDay.timedFiveK) } + (season?.sketch ?? []), \.date, in: calendar)
        seasonWeeks = weeksOfSeason()
    }

    func day(_ date: Date) -> CalendarDay {
        let start = calendar.startOfDay(for: date)
        let entries = entriesByDay[start] ?? []
        return CalendarDay(
            date: start, entries: entries, intensity: intensityByDay[start], race: start == raceDay ? race : nil, ranKm: ranKmByDay[start] ?? 0,
            sketch: entries.isEmpty && start > today && !isPlanned(start) ? sketchByDay[start] : nil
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
        // The training days of the six weeks before the day, the oldest first.
        var before: [(day: Date, load: Double)] = []
        return entries.sorted { $0.key < $1.key }.reduce(into: [:]) { intensities, day in
            let loads = day.value.reduce(into: [CalendarEntry.State: Double]()) { $0[$1.state, default: 0] += Self.load(of: $1, plannedMinutes: plannedMinutes) }
            let done = loads[.done] ?? 0
            let open = loads[.open] ?? 0
            let missed = done + open == 0
            let load = missed ? loads[.missed] ?? 0 : done + open
            if let start = calendar.date(byAdding: .day, value: -42, to: day.key) { before.removeAll { $0.day < start } }
            let level = level(of: load, after: before.map(\.load))
            intensities[day.key] = DayIntensity(steps: (0..<level).map { step in
                if missed { return .missed }
                return (Double(step) + 0.5) / Double(level) * load < done ? .done : .open
            })
            if done > 0 { before.append((day.key, done)) }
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

    private static func level(of load: Double, after before: [Double]) -> Int {
        // Four days of 40 minutes at RPE 6 count along: in the first weeks there
        // is little of their own to compare with, later they hardly matter.
        let normal = (before.reduce(0, +) + 4 * 240) / Double(before.count + 4)
        return 1 + [0.5, 0.85, 1.25, 1.75].filter { load >= $0 * normal }.count
    }

    // MARK: The half year

    /// What the half year has for the training week a day is in.
    func outline(on date: Date) -> SeasonOutline.Week? {
        outlineByMonday[calendar.monday(of: date)]
    }

    /// Only the half year says something about it: the coach has yet to plan the
    /// day, and there is nothing of its own on it.
    func isOutlined(_ day: CalendarDay) -> Bool {
        day.isEmpty && day.date > today && !isPlanned(day.date) && outline(on: day.date) != nil
    }

    /// The half year has the week, but nobody has sketched its days yet. At most
    /// the day of a test is known.
    func isWithoutDays(_ week: CalendarWeek) -> Bool {
        week.days.allSatisfy { isOutlined($0) && $0.sketch?.isTest != false }
    }

    /// The last day the half year says something about.
    private var lastOutlinedDay: Date? { outlineByMonday.keys.max().map { add(6, to: $0) } }

    private func weeksOfSeason() -> [SeasonWeek] {
        guard let outline = season?.outline, let first = outline.blocks.first?.from, let last = lastOutlinedDay, today <= last else { return [] }
        return outline.weeks.filter { $0.monday >= first }.compactMap { week in
            guard let monday = calendar.day(week.monday) else { return nil }
            return SeasonWeek(
                days: monday..<add(7, to: monday), outline: week, block: outline.blocks.first { $0.from <= week.monday && week.monday <= $0.to },
                done: monday > today ? [:] : done(from: monday)
            )
        }
    }

    /// Kilometres as they were run. Of a finished session the strict work it was
    /// planned with, half of it when it was done in part: the coach counts the same way.
    private func done(from monday: Date) -> [SeasonTrack: Double] {
        (0..<7).map { day(add($0, to: monday)) }.reduce(into: [.running: 0, .pushUps: 0, .pullUps: 0, .plank: 0]) { done, day in
            done[.running, default: 0] += day.ranKm
            for session in day.entries.filter({ $0.state == .done }).compactMap(\.session) {
                for work in prescriptions(of: session) {
                    guard let track = SeasonTrack(work.exercise) else { continue }
                    let amount = Double(work.sets * (track == .plank ? work.targetSeconds : work.targetReps))
                    done[track, default: 0] += session.status == .partial ? (amount / 2).rounded() : amount
                }
            }
        }
    }

    /// As the plan has it, or else as the half year has it.
    var nextTimedFiveK: Date? {
        let planned = entriesByDay.filter { day in
            day.key >= today && day.value.contains { $0.state == .open && $0.session?.isFiveKTest == true }
        }
        return planned.keys.min() ?? sketchByDay.filter { $0.key > today && !isPlanned($0.key) && $0.value.run == SketchDay.timedFiveK }.keys.min()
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
        let nextMonth = calendar.date(byAdding: .month, value: 1, to: today)
        let last = [today, nextMonth, raceDay, lastOutlinedDay].compactMap { $0 }.max() ?? today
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

    /// The day a month opens with: today in its own month, and in another one the
    /// race, a timed 5K or the first day of the half year.
    func firstChoice(ofMonth month: Date) -> Date? {
        guard month != self.month(of: today) else { return today }
        let days = days(ofMonth: month)
        return (days.first { $0.race != nil } ?? days.first { $0.sketch?.isTest == true } ?? days.first(where: isOutlined))?.date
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

    /// From Monday to Sunday, whatever day the calendar starts on.
    func trainingWeek(of date: Date) -> CalendarWeek {
        week(from: calendar.monday(of: date))
    }

    private func week(from start: Date) -> CalendarWeek {
        let days = (0..<7).map { day(add($0, to: start)) }
        return CalendarWeek(
            start: start,
            days: days,
            ranKm: days.reduce(0) { $0 + $1.ranKm },
            openKm: days.flatMap(\.entries).filter { $0.state == .open }.reduce(0) { $0 + $1.distanceKm },
            // Its middle day is in the same training week, whatever day the calendar starts on.
            outline: outline(on: days[3].date)
        )
    }

    private func add(_ days: Int, to date: Date) -> Date {
        calendar.startOfDay(for: calendar.date(byAdding: .day, value: days, to: date) ?? date)
    }
}

/// By the start of their day; of two on the same day the last one counts.
private func byDay<Value>(_ values: [Value], _ day: (Value) -> String, in calendar: Calendar) -> [Date: Value] {
    Dictionary(values.compactMap { value in calendar.day(day(value)).map { ($0, value) } }) { $1 }
}
