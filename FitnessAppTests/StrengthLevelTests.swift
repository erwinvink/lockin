import SwiftData
import XCTest
@testable import FitnessApp

/// What the athlete can do now: the last test, and any better set since. The
/// proxy counts the same way (strength-level.test.ts) with the results it gets here.
@MainActor
final class StrengthLevelTests: XCTestCase {
    private let calendar = Calendar.current
    private var profile: UserProfile!
    private var sessions: [WorkoutSession] = []
    private var prescriptions: [SetPrescription] = []
    private var logs: [PerformanceLog] = []

    override func setUp() {
        super.setUp()
        // The plan started 200 days ago with 5 pull-ups, 30 push-ups and a minute of plank.
        profile = UserProfile(
            createdAt: day(-200), targetDate: day(300), weeklySessions: 4, equipment: [.pullUpBar],
            baselinePullUps: 5, baselinePushUps: 30, baselinePlankSeconds: 60
        )
    }

    func testATestCountsUntilTheNextOneHoweverLongAgoItWas() {
        train(day(-150), pushUps: 45, isTest: true)
        train(day(-20), pushUps: 30)
        train(day(-5), pushUps: 32)
        XCTAssertEqual(level.now, StrengthNumbers(pullUps: 5, pushUps: 45, plankSeconds: 60))
    }

    func testALowerTestCountsAtOnce() {
        train(day(-60), pushUps: 45, isTest: true)
        train(day(-3), pushUps: 40, isTest: true)
        train(day(-1), pushUps: 28)
        XCTAssertEqual(level.now.pushUps, 40)
    }

    func testABetterSetCountsUntilTheNextTest() {
        train(day(-150), pushUps: 45, isTest: true)
        train(day(-120), pushUps: 48)
        train(day(-110), pushUps: 46)
        XCTAssertEqual(level.now.pushUps, 48)
        train(day(-40), pushUps: 44, isTest: true)
        XCTAssertEqual(level.now.pushUps, 44)
    }

    /// Yesterday's session can still be logged today.
    func testASetCountsOnTheDayItWasTrained() {
        train(day(-10), pushUps: 48, loggedAt: day(-9))
        train(day(-9), pushUps: 40, isTest: true)
        XCTAssertEqual(level.now.pushUps, 40, "Trained the day before the test")
        train(day(-9), pushUps: 41)
        XCTAssertEqual(level.now.pushUps, 41, "Trained after the test that day")
        logs.reverse()
        XCTAssertEqual(level.now.pushUps, 41, "In any order")
    }

    func testThePlanStartsAtItsOwnNumbers() {
        // Done for the plan before: the athlete started this one lower on purpose.
        train(day(-230), pushUps: 60, isTest: true)
        train(day(-210), pullUps: 12)
        train(day(-190), pullUps: 3, pushUps: 12)
        XCTAssertEqual(level.now, StrengthNumbers(pullUps: 5, pushUps: 30, plankSeconds: 60), "An easy session never lowers it")
        train(day(-180), pushUps: 34)
        XCTAssertEqual(level.now.pushUps, 34)
    }

    /// The first session of a new plan is the day after: what was trained that day came before it.
    func testANewPlanOnTheDayOfATestStartsAtItsOwnNumbers() {
        train(day(-200), pushUps: 45, isTest: true)
        train(day(-200), pullUps: 12)
        XCTAssertEqual(level.now, StrengthNumbers(pullUps: 5, pushUps: 30, plankSeconds: 60))
        XCTAssertNil(level.testsText(.pushUps))
        XCTAssertEqual(level.tests(.pushUps).map(\.value), [45], "The test is kept")
        train(day(-199), pushUps: 31, isTest: true)
        XCTAssertEqual(level.now.pushUps, 31)
    }

    func testOnlyAFinishedTestHasAResult() {
        train(day(-60), pullUps: 9, pushUps: 45, isTest: true)
        // Stopped with pain, one exercise skipped, and one still to do.
        train(day(-10), pushUps: 20, isTest: true, status: .deload)
        train(day(-8), pullUps: 0, pushUps: 41, isTest: true)
        train(day(2), pushUps: 0, isTest: true, status: .planned, isLogged: false)
        XCTAssertEqual(level.now, StrengthNumbers(pullUps: 9, pushUps: 41, plankSeconds: 60))
        XCTAssertEqual(level.tests(.pushUps).map(\.value), [45, 41])
        XCTAssertEqual(level.tests(.pullUps).map(\.value), [9])
    }

    func testZeroIsAResultForWhoCannotDoOneYet() {
        profile.baselinePullUps = 0
        train(day(-10), pullUps: 0, isTest: true)
        XCTAssertEqual(level.now.pullUps, 0)
        XCTAssertEqual(level.tests(.pullUps).count, 1, "Tested: not again next week")
    }

    /// The logs go back three months and the sessions two. The results do not end.
    func testTheCoachGetsEveryTestAndTheBestSetSince() throws {
        train(day(-230), pushUps: 60, isTest: true)
        train(day(-150), pullUps: 8, pushUps: 45, isTest: true)
        train(day(-120), pushUps: 48)
        train(day(-5), pullUps: 6, pushUps: 30)
        let request = makeCoachRequest(profile: profile, modelID: CoachModelCatalog.defaultModelID, logs: logs, sessions: sessions, prescriptions: prescriptions)
        XCTAssertEqual(request.trainingLogs.count, 1)

        let data = try JSONEncoder.coachEncoder.encode(request)
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let results = try XCTUnwrap(json["strengthResults"] as? [[String: Any]])
        let sent = results.map { "\($0["metric"]!) \($0["kind"]!) \($0["value"]!)" }
        XCTAssertEqual(sent, ["pushUps test 60", "pullUps test 8", "pushUps test 45", "pushUps set 48"], "The oldest first")
        let days = [results[1], results[3]].map { $0["date"] as? String }
        XCTAssertEqual(days, [-150, -120].map { ISO8601DateFormatter().string(from: calendar.startOfDay(for: day($0))) }, "The day it was trained")
    }

    func testProgressShowsTheTestsOfThisPlanAndWhatCameAfter() {
        func shown(_ offset: Int) -> String { day(offset).formatted(.dateTime.day().month(.abbreviated)) }
        train(day(-230), pushUps: 60, isTest: true)
        XCTAssertNil(level.testsText(.pushUps), "The plan before had other numbers")
        train(day(-150), pushUps: 38, isTest: true)
        train(day(-100), pushUps: 45, isTest: true)
        train(day(-5), pushUps: 30)
        XCTAssertEqual(level.testsText(.pushUps), "Tests: 38 on \(shown(-150)), 45 on \(shown(-100)).")
        train(day(-4), pushUps: 47)
        XCTAssertEqual(level.testsText(.pushUps), "Tests: 38 on \(shown(-150)), 45 on \(shown(-100)). Best set since: 47.")
        train(day(-3), pushUps: 44, isTest: true)
        train(day(-2), pushUps: 46, isTest: true)
        XCTAssertEqual(level.testsText(.pushUps), "Tests: 45 on \(shown(-100)), 44 on \(shown(-3)), 46 on \(shown(-2)).", "The last three")
        XCTAssertNil(level.testsText(.plankSeconds))
    }

    // MARK: Fixtures

    private var level: StrengthLevel { StrengthLevel(profile: profile, logs: logs, sessions: sessions, prescriptions: prescriptions) }

    private func day(_ offset: Int) -> Date {
        calendar.date(byAdding: .day, value: offset, to: calendar.date(bySettingHour: 10, minute: 0, second: 0, of: Date())!)!
    }

    /// A session with its log, by default from that evening.
    private func train(
        _ day: Date, pullUps: Int? = nil, pushUps: Int? = nil, isTest: Bool = false, status: SessionStatus = .completed, isLogged: Bool = true, loggedAt: Date? = nil
    ) {
        let session = WorkoutSession(scheduledDate: calendar.startOfDay(for: day), title: "Strength", weekIndex: 0, focus: .mixed, status: status, summary: "")
        sessions.append(session)
        for (exercise, value) in [(ExerciseKind.pullUp, pullUps), (.pushUp, pushUps)] where value != nil {
            prescriptions.append(SetPrescription(
                sessionId: session.id, blockId: UUID(), orderIndex: 0, exercise: exercise, sets: isTest ? 1 : 4, targetReps: 10, restSeconds: 90, intensity: "",
                plannedEffort: isTest ? PlannedEffort(label: .maxOutput, targetRPE: 10, targetRIR: 0, stimulus: .test, reason: "") : .medium()
            ))
        }
        guard isLogged else { return }
        logs.append(PerformanceLog(
            sessionId: session.id, completedAt: loggedAt ?? day.addingTimeInterval(8 * 3_600), pullUps: pullUps ?? 0, pushUps: pushUps ?? 0, plankSeconds: 0,
            loggedPullUps: pullUps != nil, loggedPushUps: pushUps != nil, loggedPlankSeconds: false, rpe: 7, painLevel: 0, fatigueLevel: 5, notes: ""
        ))
    }
}
