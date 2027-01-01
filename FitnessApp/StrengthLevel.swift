import Foundation

/// The exercises with a goal, by the names the coach's request gives them.
enum StrengthMetric: String, CaseIterable, Codable {
    case pullUps
    case pushUps
    case plankSeconds

    var exercise: ExerciseKind {
        switch self {
        case .pullUps: .pullUp
        case .pushUps: .pushUp
        case .plankSeconds: .plank
        }
    }

    /// The best set of a session; nil when it had none of this exercise.
    func value(in log: PerformanceLog) -> Int? {
        switch self {
        case .pullUps: log.loggedPullUps ? log.pullUps : nil
        case .pushUps: log.loggedPushUps ? log.pushUps : nil
        case .plankSeconds: log.loggedPlankSeconds ? log.plankSeconds : nil
        }
    }
}

struct StrengthNumbers: Equatable {
    var pullUps: Int
    var pushUps: Int
    var plankSeconds: Int

    subscript(metric: StrengthMetric) -> Int {
        get {
            switch metric {
            case .pullUps: pullUps
            case .pushUps: pushUps
            case .plankSeconds: plankSeconds
            }
        }
        set {
            switch metric {
            case .pullUps: pullUps = newValue
            case .pushUps: pushUps = newValue
            case .plankSeconds: plankSeconds = newValue
            }
        }
    }
}

/// A result that says what the athlete can do.
struct StrengthResult: Codable, Equatable {
    enum Kind: String, Codable {
        case test
        case set
    }

    var metric: StrengthMetric
    /// The start of the day it was trained.
    var date: Date
    var value: Int
    var kind: Kind
}

/// What the athlete can do now, per exercise: the last test, or the number the
/// plan started with when there was none since, and any better set after it.
/// Nothing expires: ordinary training never lowers it, a newer test does. A
/// result counts on the day of its session, because a workout can be logged the
/// morning after. The proxy counts the same way (strength-level.ts) from the
/// results it is sent.
struct StrengthLevel {
    private(set) var now: StrengthNumbers
    /// Every finished test, and per exercise the set that is better than the
    /// last one. The oldest first.
    private(set) var results: [StrengthResult] = []
    /// Noon on the day the plan was made. Its first session is the day after, so
    /// what was trained on the day itself came before it.
    private let planStart: Date

    init(profile: UserProfile, logs: [PerformanceLog], sessions: [WorkoutSession], prescriptions: [SetPrescription], calendar: Calendar = .current) {
        planStart = profile.planStartDay(calendar: calendar).addingTimeInterval(12 * 3_600)
        let sessionsById = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let tests = Self.finishedTests(logs: logs, sessionsById: sessionsById, prescriptions: prescriptions)
        now = StrengthNumbers(pullUps: profile.baselinePullUps, pushUps: profile.baselinePushUps, plankSeconds: profile.baselinePlankSeconds)
        for metric in StrengthMetric.allCases {
            let sets = logs.compactMap { log in
                metric.value(in: log).map {
                    let day = sessionsById[log.sessionId]?.scheduledDate ?? calendar.startOfDay(for: log.completedAt)
                    return StrengthResult(metric: metric, date: day, value: $0, kind: .set)
                }
            }
            // A 0 from an athlete who can do more is an exercise they skipped.
            let canDoOne = now[metric] > 0 || sets.contains { $0.value > 0 }
            let tests = tests.filter { $0.metric == metric && ($0.value > 0 || !canDoOne) }
            let lastTest = tests.last { $0.date >= planStart }
            now[metric] = lastTest?.value ?? now[metric]
            results += tests
            let since = lastTest?.date ?? planStart
            if let best = sets.filter({ $0.date >= since }).max(by: { $0.value < $1.value }), best.value > now[metric] {
                now[metric] = best.value
                results.append(best)
            }
        }
        results.sort { $0.date < $1.date }
    }

    func tests(_ metric: StrengthMetric) -> [StrengthResult] {
        results.filter { $0.metric == metric && $0.kind == .test }
    }

    /// "Tests: 38 on 4 Feb, 45 on 18 Mar. Best set since: 47." Nil before the first test of this plan.
    func testsText(_ metric: StrengthMetric) -> String? {
        func text(_ value: Int) -> String { metric == .plankSeconds ? format(seconds: value) : "\(value)" }
        let tests = tests(metric).filter { $0.date >= planStart }
        guard let last = tests.last else { return nil }
        let since = now[metric] > last.value ? " Best set since: \(text(now[metric]))." : ""
        return "Tests: \(testListText(tests.map { (text($0.value), $0.date) }))." + since
    }

    /// A test that was stopped with pain is no test: its session is a deload.
    private static func finishedTests(logs: [PerformanceLog], sessionsById: [UUID: WorkoutSession], prescriptions: [SetPrescription]) -> [StrengthResult] {
        let tested = Dictionary(grouping: prescriptions.filter(\.isTest), by: \.sessionId).mapValues { Set($0.map(\.exercise)) }
        return logs.flatMap { log -> [StrengthResult] in
            guard let exercises = tested[log.sessionId], let session = sessionsById[log.sessionId],
                  session.status == .completed || session.status == .partial else { return [] }
            return StrengthMetric.allCases.filter { exercises.contains($0.exercise) }.compactMap { metric in
                metric.value(in: log).map { StrengthResult(metric: metric, date: session.scheduledDate, value: $0, kind: .test) }
            }
        }
        .sorted { $0.date < $1.date }
    }
}

/// "38 on 4 Feb, 45 on 18 Mar": the last three.
func testListText(_ tests: [(result: String, day: Date)]) -> String {
    tests.suffix(3).map { "\($0.result) on \($0.day.formatted(.dateTime.day().month(.abbreviated)))" }.joined(separator: ", ")
}
