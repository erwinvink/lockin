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

    struct Week: Codable, Equatable {
        var monday: String
        /// loading, easier, taper, race or after_race.
        var kind: String
        var focus: String
        var events: [Event]
        var km: Amount?
        /// Nil when a timed 5K or the race takes its place.
        var longestRunKm: Double?
        /// Strict reps in all sets together, and seconds for the plank.
        var pullUps: Amount?
        var pushUps: Amount?
        var plankSeconds: Amount?

        /// The events that get a flag: the ones this version of the app knows.
        var tests: [Event] { events.filter { [SketchDay.timedFiveK, SketchDay.race, Event.strengthTest].contains($0.kind) } }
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

    /// What it was written for.
    struct Basis: Codable, Equatable {
        struct Race: Codable, Equatable {
            var day: String?
            var distanceKm: Double
        }

        /// Where the athlete was: its days were read in this time zone.
        var timeZone: String?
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
        guard let race, let season, let written = season.outline.basis.race, written.distanceKm == race.distanceKm else { return nil }
        // The day it was written for, where the athlete was at the time: somewhere else the same moment can be another day.
        var calendar = calendar
        if let zone = season.outline.basis.timeZone.flatMap(TimeZone.init(identifier:)) { calendar.timeZone = zone }
        guard let day = written.day.flatMap(calendar.day), calendar.isDate(race.raceDate, inSameDayAs: day) else { return nil }
        return season
    }

    /// Keeps the half year that came with a plan. A plan without one clears it.
    func keepSeason(of plan: AutoPlanGeneratedPlan) {
        let season = plan.seasonOutline.map { SeasonPlan(outline: $0, sketch: plan.sketch ?? []) }
        if self.season != season { self.season = season }
    }

    /// The day the plan started on. The training weeks count from it, so the day
    /// the half year was written for stays when the athlete travels.
    func planStartDay(calendar: Calendar = .current) -> Date {
        season?.outline.basis.planStartedOn.flatMap(calendar.day) ?? calendar.startOfDay(for: planBlockStartedAt)
    }
}

extension RaceGoal {
    /// Its day as it was chosen at home, which the half year for this race knows:
    /// on a trip its moment can read as the day before or after it.
    func day(in season: SeasonPlan?, calendar: Calendar = .current) -> Date {
        season?.outline.basis.race?.day.flatMap(calendar.day) ?? calendar.startOfDay(for: raceDate)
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

    init(wrappedValue: Value?) {
        self.wrappedValue = wrappedValue
    }

    init(from decoder: Decoder) {
        wrappedValue = try? Value(from: decoder)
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

/// What the half year counts per week: kilometres, strict reps in all sets
/// together, and seconds of plank.
enum SeasonTrack: CaseIterable {
    case running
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

    var title: String {
        switch self {
        case .running: "Running"
        case .pushUps: "Push-ups"
        case .pullUps: "Pull-ups"
        case .plank: "Plank"
        }
    }

    func amount(in week: SeasonOutline.Week) -> SeasonOutline.Amount? {
        switch self {
        case .running: week.km
        case .pushUps: week.pushUps
        case .pullUps: week.pullUps
        case .plank: week.plankSeconds
        }
    }

    /// "16–18 km", "145–175", "4:00–4:50"
    func text(_ amount: SeasonOutline.Amount) -> String {
        rangeText(amount, number) + (self == .running ? " km" : "")
    }

    func number(_ value: Double) -> String {
        self == .plank ? format(seconds: Int(value)) : kmNumber(value)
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
        guard self != .running else {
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
