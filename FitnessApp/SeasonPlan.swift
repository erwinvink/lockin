import Foundation

/// The half year in outline as the coach wrote it, and a light sketch of the
/// weeks after the exact days (season-outline.ts and season-sketch.ts in the
/// proxy). Days are "2026-12-28" and weeks start on Monday. Words this version
/// of the app does not know are left out of sight, never refused.
struct SeasonPlan: Codable, Equatable {
    var outline: SeasonOutline
    var sketch: [SketchDay]
}

/// What a day will probably hold. Not a workout: the exact plan takes its
/// place day by day.
struct SketchDay: Codable, Equatable {
    var date: String
    /// easy, quality, long, timed_5k or race.
    var run: String?
    /// What a quality day will probably be.
    var hardRun: SeasonOutline.HardRun?
    var strength: Bool?

    static let timedFiveK = "timed_5k"
    static let race = "race"

    /// The days the weeks before them work toward.
    var isTest: Bool { run == Self.timedFiveK || run == Self.race }
}

struct SeasonOutline: Codable, Equatable {
    struct Amount: Codable, Equatable {
        var low: Double
        var high: Double
    }

    struct Event: Codable, Equatable {
        static let strengthTest = "strength_test"

        /// timed_5k, strength_test or race. Of a strength test only the week is known.
        var kind: String
        var date: String?
        var name: String?
        var metrics: [String]?

        /// Or else of running: a timed 5K or the race.
        var isOfStrength: Bool { kind == Self.strengthTest }
    }

    /// The repetitions of a hard run, without the easy running around them.
    struct HardRun: Codable, Equatable {
        /// fast, hills, five_k, threshold or steady; of a run in the plan also intervals.
        var effort: String
        var repeats: Int
        /// How long each one is; the other of the two is 0.
        var meters: Int
        var seconds: Int

        /// "4 × 1 km", "8 × 30 sec", "25 min": written as in the workout itself (runWorkoutLines).
        var amount: String {
            (repeats > 1 ? "\(repeats) × " : "") + (meters > 0 ? runStepLength(meters: meters) : runStepLength(seconds: seconds))
        }

        /// Empty for a word of a later version of the coach.
        var kind: String {
            ["fast": "fast", "hills": "uphill", "five_k": "at 5K effort", "intervals": "intervals", "threshold": "tempo", "steady": "steady"][effort] ?? ""
        }

        /// "4 × 1 km tempo"
        var text: String { kind.isEmpty ? amount : "\(amount) \(kind)" }

        /// How it grew: "3 to 4 × 1 km tempo", "3 × 5 min to 3 × 7 min tempo".
        func text(from first: Self) -> String {
            if (first.repeats, first.meters, first.seconds) == (repeats, meters, seconds) { return text }
            return (first.meters, first.seconds) == (meters, seconds) && repeats > 1 ? "\(first.repeats) to \(text)" : "\(first.amount) to \(text)"
        }

        /// The hard parts of a run in the plan. One without steps is hard from its first to its last kilometre.
        static func all(of session: WorkoutSession) -> [Self] {
            let steps = session.runSteps
            let effort = switch session.runKind {
            case .intervals?: "intervals"
            case .hills?: "hills"
            case .tempo?: "threshold"
            default: "steady"
            }
            guard steps.count > 1 else {
                return session.runKind?.isQuality == true ? [.init(effort: effort, repeats: 1, meters: Int(session.plannedDistanceKm * 1_000), seconds: 0)] : []
            }
            return runWorkoutLines(for: session).filter(\.isHard).map { line in
                let step = steps[line.steps.lowerBound]
                return .init(effort: step.kind == "stride" ? "fast" : effort, repeats: (line.steps.count + 1) / 2, meters: step.seconds == nil ? step.meters : 0, seconds: step.seconds ?? 0)
            }
        }
    }

    struct Week: Codable, Equatable {
        var monday: String
        /// loading, easier, taper, race or after_race.
        var kind: String
        var focus: String
        var events: [Event]
        var km: Amount?
        /// Nil when a timed 5K or the race takes its place.
        var longestRunKm: Double?
        var runs: Int?
        /// Beside the long run. Nil around a race, in a half year of before the coach planned them,
        /// and in this week when only a run outside the plan was hard.
        var hardRuns: [HardRun]?
        /// Their repetitions together, as the coach counts them.
        var hardKm: Double?
        /// Strict reps in all sets together, and seconds for the plank.
        var pullUps: Amount?
        var pushUps: Amount?
        var plankSeconds: Amount?

        /// The events that get a flag: the ones this version of the app knows.
        var tests: [Event] { events.filter { [SketchDay.timedFiveK, SketchDay.race, Event.strengthTest].contains($0.kind) } }
        func tests(ofStrength: Bool) -> [Event] { tests.filter { $0.isOfStrength == ofStrength } }

        /// A timed 5K is the hard run of its week.
        var isTimed: Bool { events.contains { $0.kind == SketchDay.timedFiveK } }

        var hasStrength: Bool { pullUps != nil || pushUps != nil || plankSeconds != nil || !tests(ofStrength: true).isEmpty }

        /// The hard runs in words, one for each. A timed 5K comes first.
        var hardRunTexts: [String] { (isTimed ? ["Timed 5K"] : []) + (hardRuns ?? []).map(\.text) }
    }

    /// What the coach decided about a block; nil for the weeks around a race,
    /// which follow the race rules.
    struct Choice: Codable, Equatable {
        /// strength, volume, density, long_sets or hold.
        struct Focus: Codable, Equatable {
            var pullUps: String
            var pushUps: String
            var plankSeconds: String
        }

        /// running_distance, running_speed, pull_ups or push_ups.
        var leads: String
        var runningPurpose: String
        var strengthPurpose: String
        var readyWhen: String
        var strengthFocus: Focus
    }

    struct Block: Codable, Equatable {
        /// The Mondays of its first and its last week.
        var from: String
        var to: String
        var choice: Choice?
    }

    /// A result at the end of the half year, or only what will tell.
    struct Expectation: Codable, Equatable {
        var low: Double?
        var high: Double?
        var note: String
    }

    struct Expectations: Codable, Equatable {
        var raceSeconds: Expectation
        var pullUps: Expectation
        var pushUps: Expectation
        var plankSeconds: Expectation
    }

    /// Something the coach found about the goals, in the coach's words, and the pages it comes from.
    struct Evidence: Codable, Equatable {
        struct Source: Codable, Equatable {
            var title: String
            var url: String

            var page: URL? { URL(string: url).flatMap { ["https", "http"].contains($0.scheme) ? $0 : nil } }
            /// "halhigdon.com"
            var site: String {
                let host = page?.host() ?? ""
                return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
            }
        }

        var text: String
        var sources: [Source]
    }

    /// What it was written for.
    struct Basis: Codable, Equatable {
        struct Race: Codable, Equatable {
            var day: String?
            var distanceKm: Double
        }

        var planStartedOn: String?
        var race: Race?
    }

    var writtenOn: String
    var basis: Basis
    var summary: String
    var whatChanged: String
    var later: String
    var assumptions: [String]
    var expectations: Expectations
    /// What runners with this goal usually run in a week.
    var usualWeekKm: Amount?
    /// What in the athlete's body keeps the distance low for now.
    var heldBackBy: String?
    var evidence: [Evidence]?
    /// A few weeks that are over, as they were planned, and the weeks ahead.
    var weeks: [Week]
    var blocks: [Block]
}

/// A half year with the plan block it came with (`UserProfile.planBlockId`).
private struct StoredSeason: Codable {
    var planBlockId: String
    var season: SeasonPlan
}

extension UserProfile {
    /// The half year of the plan that runs now. One that came with an earlier plan does not count.
    var season: SeasonPlan? {
        get {
            guard let stored = seasonData.flatMap({ try? JSONDecoder().decode(StoredSeason.self, from: $0) }), stored.planBlockId == planBlockId else { return nil }
            return stored.season
        }
        set { seasonData = newValue.flatMap { try? JSONEncoder().encode(StoredSeason(planBlockId: planBlockId, season: $0)) } }
    }

    /// The half year as long as it leads to this race. One for a race that was
    /// changed or taken out would only mislead until the next plan.
    func season(for race: RaceGoal?, calendar: Calendar = .current) -> SeasonPlan? {
        guard let race, let season, let written = season.outline.basis.race, written.distanceKm == race.distanceKm,
              written.day.flatMap(calendar.day) == race.day(calendar: calendar) else { return nil }
        return season
    }

    /// Keeps the half year that came with a plan. A plan without one clears it; one this version
    /// of the app cannot read leaves the last one it could.
    func keepSeason(of plan: AutoPlanGeneratedPlan) {
        guard !plan.$seasonOutline.isUnreadable else { return }
        let season = plan.seasonOutline.map { SeasonPlan(outline: $0, sketch: plan.sketch ?? []) }
        if self.season != season { self.season = season }
    }

    /// The day the plan started on. The training weeks count from it, so the day
    /// the half year was written for stays when the athlete travels.
    func planStartDay(calendar: Calendar = .current) -> Date {
        season?.outline.basis.planStartedOn.flatMap(calendar.day) ?? calendar.startOfDay(for: planBlockStartedAt)
    }
}

extension Calendar {
    /// The start of a day that is written as "2026-12-28", in this time zone.
    func day(_ text: String) -> Date? {
        let parts = text.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = timeZone
        return gregorian.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])).map(startOfDay)
    }

    /// The other way round.
    func text(of date: Date) -> String {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = timeZone
        let parts = gregorian.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// The first day of its training week, whatever day the calendar starts on.
    func monday(of date: Date) -> Date {
        startOfDay(for: self.date(byAdding: .day, value: -((component(.weekday, from: date) + 5) % 7), to: date) ?? date)
    }
}

/// A part of an answer the app can do without: when it is missing or cannot be
/// read, the rest of the answer still counts.
@propertyWrapper
struct IfReadable<Value: Codable & Equatable>: Codable, Equatable {
    var wrappedValue: Value?
    /// There was something, in a form this version of the app does not know.
    private(set) var isUnreadable = false
    var projectedValue: Self { self }

    init(wrappedValue: Value?) {
        self.wrappedValue = wrappedValue
    }

    init(from decoder: Decoder) {
        wrappedValue = try? Value(from: decoder)
        isUnreadable = wrappedValue == nil
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(wrappedValue)
    }
}

extension KeyedDecodingContainer {
    func decode<Value>(_ type: IfReadable<Value>.Type, forKey key: Key) throws -> IfReadable<Value> {
        try decodeIfPresent(type, forKey: key) ?? IfReadable(wrappedValue: nil)
    }
}

// MARK: - Weeks and what they hold

/// A week of the half year, with what was done in it.
struct SeasonWeek: Identifiable, Equatable {
    /// From its Monday to the next one.
    var days: Range<Date>
    var outline: SeasonOutline.Week
    var block: SeasonOutline.Block?
    /// Nothing for a week ahead.
    var done: [SeasonTrack: Double]

    var start: Date { days.lowerBound }
    var id: Date { start }
    func contains(_ date: Date) -> Bool { days.contains(date) }
}

extension [SeasonWeek] {
    /// The one the athlete is in. Nil before the first: a plan that starts from
    /// Friday on counts its weeks from the next Monday.
    func current(on today: Date) -> Int? {
        firstIndex { $0.contains(today) }
    }

    /// The weeks a month starts in, as far as its name has room next to "Now".
    func monthStarts(now: Int?, calendar: Calendar = .current) -> [Int] {
        indices.dropFirst().filter { index in
            !calendar.isDate(self[index].start, equalTo: self[index - 1].start, toGranularity: .month) && now.map { abs(index - $0) > 2 } ?? true
        }
    }
}

/// Weeks in a row with the same aim.
struct SeasonPhase: Equatable {
    var title: String
    var weeks: Range<Int>
}

/// What the half year counts per week: kilometres, and those of the hard runs
/// among them, strict reps in all sets together, and seconds of plank.
enum SeasonTrack: CaseIterable {
    case running
    case hardRuns
    case pushUps
    case pullUps
    case plank

    init?(_ exercise: ExerciseKind) {
        switch exercise {
        case .pushUp: self = .pushUps
        case .pullUp: self = .pullUps
        case .plank: self = .plank
        default: return nil
        }
    }

    /// As a test names it.
    init?(metric: String) {
        switch metric {
        case "pushUps": self = .pushUps
        case "pullUps": self = .pullUps
        case "plankSeconds": self = .plank
        default: return nil
        }
    }

    var title: String {
        switch self {
        case .running: "Running"
        case .hardRuns: "Hard runs"
        case .pushUps: "Push-ups"
        case .pullUps: "Pull-ups"
        case .plank: "Plank"
        }
    }

    func amount(in week: SeasonOutline.Week) -> SeasonOutline.Amount? {
        switch self {
        case .running: week.km
        case .hardRuns: hardKm(of: week)
        case .pushUps: week.pushUps
        case .pullUps: week.pullUps
        case .plank: week.plankSeconds
        }
    }

    private func hardKm(of week: SeasonOutline.Week) -> SeasonOutline.Amount? {
        let km = tested(in: week) + (week.hardKm ?? 0)
        return km > 0 ? .init(low: km, high: km) : nil
    }

    /// How much of it is a test: the five kilometres of a timed 5K.
    func tested(in week: SeasonOutline.Week) -> Double { self == .hardRuns && week.isTimed ? 5 : 0 }

    var isStrength: Bool { self != .running && self != .hardRuns }

    /// "16–18 km", "145–175", "4:00–4:50"
    func text(_ amount: SeasonOutline.Amount) -> String {
        rangeText(amount, number) + (isStrength ? "" : " km")
    }

    func number(_ value: Double) -> String {
        self == .plank ? format(seconds: wholeNumber(value)) : kmNumber(value)
    }

    /// Two round numbers to read the bars by, the second one near the top.
    func axis(_ highest: Double) -> [Double] {
        let most = highest * 1.15 / 2
        let steps: [Double]
        if self == .plank {
            steps = [15, 30, 60, 90, 120, 150, 180, 240, 300, 450, 600, 900]
        } else {
            let power = pow(10, floor(log10(max(most, 1))))
            steps = [1, 1.5, 2, 2.5, 3, 4, 5].map { $0 * power }
        }
        let step = steps.last { $0 <= most } ?? steps[0]
        return [step, step * 2]
    }

    /// The parts of the half year this one goes through.
    func phases(in weeks: [SeasonWeek]) -> [SeasonPhase] {
        weeks.enumerated().reduce(into: []) { phases, week in
            let title = aim(of: week.element)
            if phases.last?.title == title {
                phases[phases.count - 1].weeks = phases[phases.count - 1].weeks.lowerBound..<(week.offset + 1)
            } else {
                phases.append(SeasonPhase(title: title, weeks: week.offset..<(week.offset + 1)))
            }
        }
    }

    /// In a word or two; empty when there is none, or one this version does not
    /// know. The words are short: they stand over three or four narrow bars.
    func aim(of week: SeasonWeek) -> String {
        guard isStrength else {
            switch week.outline.focus {
            case "aerobic_base", "general_preparation", "base": return "Base"
            case "threshold": return "Tempo"
            // The timed 5K closes the fast weeks.
            case "speed", "test": return "Speed"
            case "build": return "Build"
            case "peak": return "Peak"
            case "taper": return "Taper"
            case "transition": return "Recover"
            default: return ""
            }
        }
        let focus = week.block?.choice?.strengthFocus
        switch self == .pullUps ? focus?.pullUps : self == .pushUps ? focus?.pushUps : focus?.plankSeconds {
        case "strength": return self == .plank ? "Hard holds" : "Hard sets"
        case "volume": return self == .plank ? "More time" : "More reps"
        case "density": return "Short rests"
        case "long_sets": return self == .plank ? "Long holds" : "Long sets"
        case "hold": return "Keep up"
        default: return ""
        }
    }
}

// MARK: - Words

/// A number of the coach without what is behind the comma. `Int` itself stops the app on one that is too large for it.
func wholeNumber(_ value: Double) -> Int {
    Int(exactly: value.rounded(.towardZero)) ?? 0
}

/// "16–18", or one number when both ends are the same.
func rangeText(_ amount: SeasonOutline.Amount, _ text: (Double) -> String = { kmNumber($0) }) -> String {
    amount.low == amount.high ? text(amount.high) : "\(text(amount.low))–\(text(amount.high))"
}

/// What is special about a week, before the word "week". Nil for a normal one.
func weekKindText(_ kind: String) -> String? {
    switch kind {
    case "easier", "after_race": "easier"
    case "taper": "taper"
    case "race": "race"
    default: nil
    }
}
