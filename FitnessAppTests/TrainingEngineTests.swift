import XCTest
@testable import FitnessApp

final class TrainingEngineTests: XCTestCase {
    func testGeneratesExactWeeklySessionsFromPreferences() {
        let engine = TrainingEngine()
        let plan = engine.generateWeek(
            start: Date(timeIntervalSince1970: 0),
            weekIndex: 1,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(
                weeklySessions: 4,
                equipment: [.pullUpBar, .yogaMat],
                targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
            )
        )

        XCTAssertEqual(plan.sessions.count, 4)
        XCTAssertTrue(plan.sessions.allSatisfy { !$0.blocks.isEmpty })
        XCTAssertTrue(plan.sessions.allSatisfy { $0.estimatedDurationMinutes > 0 })
        XCTAssertTrue(plan.sessions.flatMap(\.blocks).flatMap(\.sets).contains { $0.exercise == .pullUp })
    }

    func testWorkoutDurationEstimateIncludesTimedWorkRepWorkAndRests() {
        let sessionId = UUID()
        let blockId = UUID()
        let prescriptions = [
            SetPrescription(
                sessionId: sessionId,
                blockId: blockId,
                orderIndex: 0,
                exercise: .pushUp,
                sets: 3,
                targetReps: 20,
                restSeconds: 60,
                intensity: "Hard"
            ),
            SetPrescription(
                sessionId: sessionId,
                blockId: blockId,
                orderIndex: 1,
                exercise: .plank,
                sets: 2,
                targetSeconds: 45,
                restSeconds: 30,
                intensity: "Moderate"
            )
        ]

        XCTAssertEqual(estimatedWorkoutDurationMinutes(for: prescriptions), 9)
    }

    func testFallbackProgressesPullAndPushWithinThreeWeeks() {
        let engine = TrainingEngine()
        let preferences = TrainingPreferences(
            weeklySessions: 4,
            equipment: [.pullUpBar, .yogaMat],
            targetDate: Date(timeIntervalSinceNow: 365 * 24 * 60 * 60)
        )
        let baseline = Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60)

        let firstBuildWeek = engine.generateWeek(
            start: Date(timeIntervalSince1970: 0),
            weekIndex: 1,
            baseline: baseline,
            preferences: preferences
        )
        let thirdBuildWeek = engine.generateWeek(
            start: Date(timeIntervalSince1970: 14 * 24 * 60 * 60),
            weekIndex: 3,
            baseline: baseline,
            preferences: preferences
        )

        XCTAssertGreaterThan(maxReps(for: .pullUp, in: thirdBuildWeek), maxReps(for: .pullUp, in: firstBuildWeek))
        XCTAssertGreaterThan(maxReps(for: .pushUp, in: thirdBuildWeek), maxReps(for: .pushUp, in: firstBuildWeek))
    }

    func testPainSignalTriggersDeloadScoring() {
        let outcome = TrainingEngine().score(
            log: SessionLogInput(completed: true, pullUps: 4, pushUps: 15, plankSeconds: 45, rpe: 6, painLevel: 5, fatigueLevel: 6),
            plannedSession: nil
        )

        XCTAssertTrue(outcome.didTriggerDeload)
        XCTAssertGreaterThanOrEqual(outcome.consistencyDelta, 0)
        XCTAssertEqual(outcome.penaltyDelta, 0)
    }

    func testMissedSessionCreatesScorePenaltyWithoutExtraLoad() {
        let outcome = TrainingEngine().score(
            log: SessionLogInput(completed: false, pullUps: 0, pushUps: 0, plankSeconds: 0, rpe: 1, painLevel: 0, fatigueLevel: 1),
            plannedSession: nil
        )

        XCTAssertLessThan(outcome.consistencyDelta, 0)
        XCTAssertEqual(outcome.penaltyDelta, TrainingEngine.missedSessionPenaltyPoints)
        XCTAssertFalse(outcome.didTriggerDeload)
    }

    func testMissedSessionResetsConsistencyStreakImmediately() {
        let rank = RankState(consistencyScore: 40, streak: 6, bestStreak: 6)
        let outcome = TrainingEngine().score(
            log: SessionLogInput(completed: false, pullUps: 0, pushUps: 0, plankSeconds: 0, rpe: 1, painLevel: 0, fatigueLevel: 1),
            plannedSession: nil
        )

        applyScoreOutcome(outcome, to: rank)

        XCTAssertEqual(rank.streak, 0)
        XCTAssertEqual(rank.penaltyPoints, TrainingEngine.missedSessionPenaltyPoints)
        XCTAssertEqual(rank.consistencyScore, 28)
    }

    func testDisplayedBestStreakNeverTrailsCurrentStreak() {
        let rank = RankState(streak: 5, bestStreak: 2)

        XCTAssertEqual(rank.displayedBestStreak, 5)
    }

    func testTrainingStreakCountsUniqueTrainingDaysNotSessions() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 28, hour: 12)))
        let today = calendar.startOfDay(for: now)
        let yesterday = try XCTUnwrap(calendar.date(byAdding: .day, value: -1, to: today))
        let threeDaysAgo = try XCTUnwrap(calendar.date(byAdding: .day, value: -3, to: today))

        let missed = WorkoutSession(scheduledDate: threeDaysAgo, title: "Missed", weekIndex: 0, focus: .mixed, status: .missed, summary: "Missed")
        let firstYesterday = WorkoutSession(scheduledDate: yesterday, title: "Strength", weekIndex: 0, focus: .pull, status: .completed, summary: "Done")
        let secondYesterday = WorkoutSession(scheduledDate: yesterday.addingTimeInterval(3_600), title: "Run", weekIndex: 0, focus: .mixed, status: .completed, summary: "Done", discipline: .running)
        let todayDone = WorkoutSession(scheduledDate: today, title: "Core", weekIndex: 0, focus: .core, status: .deload, summary: "Done")

        let snapshot = trainingStreakSnapshot(
            from: [todayDone, missed, secondYesterday, firstYesterday],
            now: now,
            calendar: calendar
        )

        XCTAssertEqual(snapshot.current, 2)
        XCTAssertEqual(snapshot.best, 2)
    }

    func testTodayOnlyTreatsCurrentDaySessionsAsDue() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 5, day: 22, hour: 12)))
        let today = calendar.startOfDay(for: now)
        let yesterday = try XCTUnwrap(calendar.date(byAdding: .day, value: -1, to: today))
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now)))

        let overdue = WorkoutSession(scheduledDate: yesterday, title: "Overdue", weekIndex: 1, focus: .pull, summary: "Past")
        let dueToday = WorkoutSession(scheduledDate: today, title: "Today", weekIndex: 1, focus: .mixed, summary: "Current")
        let future = WorkoutSession(scheduledDate: tomorrow, title: "Tomorrow", weekIndex: 1, focus: .push, summary: "Future")

        XCTAssertTrue(duePlannedSessions(from: [future], now: now, calendar: calendar).isEmpty)
        XCTAssertEqual(nextFuturePlannedSession(from: [future], now: now, calendar: calendar)?.id, future.id)
        XCTAssertTrue(duePlannedSessions(from: [overdue], now: now, calendar: calendar).isEmpty)
        XCTAssertEqual(overduePlannedSessions(from: [future, dueToday, overdue], runLogs: [], now: now, calendar: calendar).map(\.id), [overdue.id])
        XCTAssertEqual(duePlannedSessions(from: [future, dueToday, overdue], now: now, calendar: calendar).map(\.id), [dueToday.id])
    }

    func testCompletedRunLogInputScoresPositiveConsistencyAndStreak() {
        let outcome = TrainingEngine().score(
            log: SessionLogInput(
                completed: true,
                pullUps: 0,
                pushUps: 0,
                plankSeconds: 0,
                loggedPullUps: false,
                loggedPushUps: false,
                loggedPlankSeconds: false,
                rpe: 6,
                painLevel: 0,
                fatigueLevel: 5
            ),
            plannedSession: nil
        )

        XCTAssertGreaterThan(outcome.consistencyDelta, 0)
        XCTAssertEqual(outcome.streakDelta, 1)
        XCTAssertEqual(outcome.penaltyDelta, 0)
        XCTAssertFalse(outcome.didTriggerDeload)
    }

    func testVeryWeakRunFeelTriggersDeloadScoring() {
        let outcome = TrainingEngine().score(
            log: SessionLogInput(
                completed: true,
                pullUps: 0,
                pushUps: 0,
                plankSeconds: 0,
                loggedPullUps: false,
                loggedPushUps: false,
                loggedPlankSeconds: false,
                rpe: 6,
                painLevel: 0,
                fatigueLevel: 9
            ),
            plannedSession: nil
        )

        XCTAssertTrue(outcome.didTriggerDeload)
        XCTAssertEqual(outcome.streakDelta, 1)
        XCTAssertGreaterThanOrEqual(outcome.consistencyDelta, 0)
    }

    func testHowFeltMapsToExactFatigueLevels() {
        XCTAssertEqual(ReadinessScale.fatigueLevel(fromHowFelt: 1), 10)
        XCTAssertEqual(ReadinessScale.fatigueLevel(fromHowFelt: 2), 8)
        XCTAssertEqual(ReadinessScale.fatigueLevel(fromHowFelt: 3), 5)
        XCTAssertEqual(ReadinessScale.fatigueLevel(fromHowFelt: 4), 2)
        XCTAssertEqual(ReadinessScale.fatigueLevel(fromHowFelt: 5), 0)
    }

    func testRunDistanceTextIsLocaleAwareAndStripsTrailingZero() {
        XCTAssertEqual(runDistanceText(km: 12.5, locale: Locale(identifier: "en_US")), "12.5 km")
        XCTAssertEqual(runDistanceText(km: 52.5, locale: Locale(identifier: "nl_NL")), "52,5 km")
        XCTAssertEqual(runDistanceText(km: 12.0, locale: Locale(identifier: "en_US")), "12 km")
        XCTAssertEqual(runDistanceText(km: 28.0, locale: Locale(identifier: "nl_NL")), "28 km")
    }

    func testRunPaceTextFormatsSecondsPerKilometre() {
        XCTAssertEqual(runPaceText(secondsPerKm: 330), "5:30 /km")
        XCTAssertEqual(runPaceText(secondsPerKm: 605), "10:05 /km")
    }

    func testRunTargetTextCombinesZoneWithPaceOrHeartRate() {
        let paceRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Tempo",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Tempo",
            discipline: .running,
            runKind: .tempo,
            runTargetType: .pace,
            runTargetLow: 330,
            runTargetHigh: 360,
            runZone: "Z3"
        )
        let hrRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Easy",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Easy",
            discipline: .running,
            runKind: .easy,
            runTargetType: .hr,
            runTargetLow: 140,
            runTargetHigh: 150,
            runZone: "Z2"
        )
        let zoneRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Recovery",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Recovery",
            discipline: .running,
            runKind: .recovery,
            runZone: "Z1"
        )
        let bareRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Easy",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Easy",
            discipline: .running,
            runKind: .easy
        )

        // The zone is athlete-facing language, the target the watch-facing
        // number: both show when both exist.
        XCTAssertEqual(runTargetText(session: paceRun), "Z3 \u{B7} 5:30\u{2013}6:00 /km")
        XCTAssertEqual(runTargetText(session: hrRun), "Z2 \u{B7} 140\u{2013}150 bpm")
        XCTAssertEqual(runTargetText(session: zoneRun), "Z1")
        XCTAssertEqual(runTargetText(session: bareRun), "Easy")

        // Next to what was run only the numbers compare.
        XCTAssertEqual(runTargetRangeText(session: paceRun), "5:30\u{2013}6:00 /km")
        XCTAssertEqual(runTargetRangeText(session: hrRun), "140\u{2013}150 bpm")
        XCTAssertNil(runTargetRangeText(session: zoneRun))
    }

    func testRunTargetTextIgnoresEmptyRanges() {
        let zeroRangePaceRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Easy",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Easy",
            discipline: .running,
            runKind: .easy,
            runTargetType: .pace,
            runTargetLow: 0,
            runTargetHigh: 0,
            runZone: "Z2"
        )

        XCTAssertEqual(runTargetText(session: zeroRangePaceRun), "Z2")
    }

    func testDuePlannedSessionsReturnsAllOfTodaySortedRunsFirst() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 12)))
        let today = calendar.startOfDay(for: now)
        let laterToday = try XCTUnwrap(calendar.date(byAdding: .hour, value: 9, to: today))
        let yesterday = try XCTUnwrap(calendar.date(byAdding: .day, value: -1, to: today))
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: today))

        let strengthToday = WorkoutSession(scheduledDate: today, title: "Strength", weekIndex: 0, focus: .pull, summary: "AI: Strength")
        let runToday = WorkoutSession(
            scheduledDate: laterToday,
            title: "Easy run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Easy aerobic run",
            discipline: .running,
            runKind: .easy,
            plannedDistanceKm: 8
        )
        let completedToday = WorkoutSession(scheduledDate: today, title: "Done", weekIndex: 0, focus: .push, status: .completed, summary: "AI: Done")
        let overdue = WorkoutSession(scheduledDate: yesterday, title: "Past", weekIndex: 0, focus: .pull, summary: "AI: Past")
        let future = WorkoutSession(scheduledDate: tomorrow, title: "Future", weekIndex: 0, focus: .push, summary: "AI: Future")

        let due = duePlannedSessions(
            from: [strengthToday, future, runToday, overdue, completedToday],
            now: now,
            calendar: calendar
        )

        XCTAssertEqual(due.map(\.id), [runToday.id, strengthToday.id])
        XCTAssertTrue(duePlannedSessions(from: [overdue, future], now: now, calendar: calendar).isEmpty)
    }

    func testWorkoutReminderDateUsesSelectedTimeOnWorkoutDay() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 5, hour: 12)))
        let scheduledDate = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 6, hour: 9)))
        let selectedTime = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 5, hour: 18, minute: 30)))

        let reminderDate = try XCTUnwrap(workoutReminderDate(for: scheduledDate, at: selectedTime, now: now, calendar: calendar))
        let components = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: reminderDate)

        XCTAssertEqual(components.year, 2026)
        XCTAssertEqual(components.month, 6)
        XCTAssertEqual(components.day, 6)
        XCTAssertEqual(components.hour, 18)
        XCTAssertEqual(components.minute, 30)
    }

    func testWorkoutReminderDateSkipsPastReminderTimes() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 5, hour: 12)))
        let scheduledDate = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 5, hour: 9)))
        let selectedTime = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 5, hour: 8)))

        XCTAssertNil(workoutReminderDate(for: scheduledDate, at: selectedTime, now: now, calendar: calendar))
    }

    func testWorkoutTimerPhasesIncludeManualRepSetsAndFinalRest() {
        let prescription = SetPrescription(
            sessionId: UUID(),
            blockId: UUID(),
            orderIndex: 0,
            exercise: .pushUp,
            sets: 3,
            targetReps: 20,
            restSeconds: 60,
            intensity: "Hard"
        )

        let phases = workoutTimerPhases(for: prescription)

        XCTAssertEqual(phases.map(\.kind), [.work, .rest, .work, .rest, .work, .rest])
        XCTAssertEqual(phases.map(\.target), [.reps(20), .seconds(60), .reps(20), .seconds(60), .reps(20), .seconds(60)])
        XCTAssertTrue(phases[0].isManual)
        XCTAssertFalse(phases[1].isManual)
        XCTAssertEqual(phases.last?.setNumber, 3)
    }

    func testWorkoutTimerPhasesKeepTimedWorkForHolds() {
        let prescription = SetPrescription(
            sessionId: UUID(),
            blockId: UUID(),
            orderIndex: 0,
            exercise: .plank,
            sets: 2,
            targetSeconds: 45,
            restSeconds: 30,
            intensity: "Moderate"
        )

        let phases = workoutTimerPhases(for: prescription)

        XCTAssertEqual(phases.map(\.kind), [.work, .rest, .work, .rest])
        XCTAssertEqual(phases.map(\.target), [.seconds(45), .seconds(30), .seconds(45), .seconds(30)])
        XCTAssertTrue(phases.allSatisfy { !$0.isManual })
    }

    private func maxReps(for exercise: ExerciseKind, in plan: WeeklyPlan) -> Int {
        plan.sessions
            .flatMap(\.blocks)
            .flatMap(\.sets)
            .filter { $0.exercise == exercise }
            .map(\.reps)
            .max() ?? 0
    }
}

// MARK: - Bug audit 2026-10 regressions

extension TrainingEngineTests {
    /// W9: done sessions get no reminder, and a double day gets one reminder.
    func testWorkoutReminderRequestsSkipDoneSessionsAndMergeSameDay() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 6)))
        let reminderTime = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 1, day: 1, hour: 9)))
        let today = calendar.startOfDay(for: now)
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: today))

        let done = WorkoutSession(scheduledDate: today, title: "Done pull", weekIndex: 0, focus: .pull, status: .completed, summary: "AI: x")
        let run = WorkoutSession(scheduledDate: tomorrow, title: "Easy run", weekIndex: 0, focus: .mixed, summary: "AI: x", estimatedDurationMinutes: 45, discipline: .running, runKind: .easy, plannedDistanceKm: 8)
        let strength = WorkoutSession(scheduledDate: tomorrow, title: "Push", weekIndex: 0, focus: .push, summary: "AI: x", estimatedDurationMinutes: 30)

        let requests = workoutReminderRequests(for: [done, run, strength], at: reminderTime, now: now, calendar: calendar)

        XCTAssertEqual(requests.count, 1)
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.title, "Easy run + Push today")
        XCTAssertEqual(calendar.component(.day, from: request.fireDate), 11)
        XCTAssertEqual(calendar.component(.hour, from: request.fireDate), 9)
    }

    /// L2: the local planner never schedules on a rest day.
    func testGenerateWeekWithOneSelectedDayPlansOnlyThatDay() throws {
        let start = try XCTUnwrap(Calendar.current.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let plan = TrainingEngine().generateWeek(
            start: start,
            weekIndex: 0,
            baseline: Baseline(pullUps: 5, pushUps: 20, plankSeconds: 60),
            preferences: TrainingPreferences(weeklySessions: 1, trainingDays: [.wednesday], equipment: [.pullUpBar], targetDate: start)
        )
        XCTAssertEqual(plan.sessions.count, 1)
        XCTAssertEqual(plan.sessions.map { Calendar.current.component(.weekday, from: $0.date) }, [TrainingWeekday.wednesday.calendarWeekday])
    }

    // MARK: The blocks of a run

    private func lap(_ kind: String, _ meters: Int, _ seconds: Double) -> RunLap {
        RunLap(kind: kind, meters: meters, seconds: seconds, averageHr: 0)
    }

    private func plannedRun(
        _ kind: RunKind, km: Double, minutes: Int, pace: ClosedRange<Int>? = nil, steps: [RunStep] = []
    ) -> WorkoutSession {
        WorkoutSession(
            scheduledDate: Date(), title: "Run", weekIndex: 1, focus: .mixed, summary: "", estimatedDurationMinutes: minutes,
            discipline: .running, runKind: kind, plannedDistanceKm: km, runTargetType: pace == nil ? nil : .pace,
            runTargetLow: pace?.lowerBound ?? 0, runTargetHigh: pace?.upperBound ?? 0, runSteps: steps
        )
    }

    private func repeated(_ count: Int, _ steps: RunStep...) -> [RunStep] {
        Array(Array(repeating: steps, count: count).flatMap { $0 }.dropLast())
    }

    func testAPlannedRunHasABlockForEveryStep() throws {
        let intervals = plannedRun(.intervals, km: 6, minutes: 40, pace: 325...335, steps:
            [RunStep(kind: "warmup", meters: 1_500)]
                + repeated(6, RunStep(kind: "work", meters: 400), RunStep(kind: "recover", meters: 200))
                + [RunStep(kind: "cooldown", meters: 1_100)]
        )
        let blocks = plannedRunBlocks(for: intervals)

        XCTAssertEqual(blocks.map(\.kind), intervals.runSteps.map(\.kind))
        XCTAssertEqual(blocks.filter { $0.isHard == true }.count, 6)
        // 400 m at the middle of the target, 5:30 /km.
        XCTAssertEqual(blocks[1].seconds, 132, accuracy: 0.01)
        XCTAssertEqual(blocks[1].speed, 1_000 / 330, accuracy: 0.001)
        // The easy parts fill the rest of the planned time, a jog slower than the warm-up.
        XCTAssertEqual(blocks.reduce(0) { $0 + $1.seconds }, 2_400, accuracy: 1)
        XCTAssertLessThan(blocks[0].speed, blocks[1].speed)
        XCTAssertLessThan(blocks[2].speed, blocks[0].speed)
        XCTAssertEqual(try XCTUnwrap(blocks.last).speed, blocks[0].speed, accuracy: 0.001)
    }

    func testAPlannedSteadyRunHasABlockPerKilometre() {
        for steps in [[], [RunStep(kind: "run", meters: 8_500)]] {
            let blocks = plannedRunBlocks(for: plannedRun(.easy, km: 8.5, minutes: 53, pace: 360...390, steps: steps))

            XCTAssertEqual(blocks.count, 9)
            XCTAssertTrue(blocks.allSatisfy { $0.kind == "run" && $0.isHard == false && $0.speed == blocks[0].speed })
            XCTAssertEqual(blocks[0].seconds, 375, accuracy: 0.01, "The middle of the target")
            XCTAssertEqual(blocks[8].seconds, blocks[0].seconds / 2, accuracy: 0.01, "The last half kilometre")
        }
        let withoutPace = plannedRunBlocks(for: plannedRun(.long, km: 12, minutes: 80))
        XCTAssertEqual(withoutPace.count, 12)
        XCTAssertEqual(withoutPace.reduce(0) { $0 + $1.seconds }, 80 * 60, accuracy: 0.01)
        // Some metres more than 5 km are no block of their own.
        XCTAssertEqual(plannedRunBlocks(for: plannedRun(.easy, km: 5.05, minutes: 30)).count, 5)
        XCTAssertEqual(plannedRunBlocks(for: plannedRun(.easy, km: 0.6, minutes: 4)).count, 1)
        XCTAssertEqual(plannedRunBlocks(for: plannedRun(.easy, km: 0, minutes: 30)).count, 1, "Only a time")
        XCTAssertEqual(plannedRunBlocks(for: plannedRun(.easy, km: 0, minutes: 0)), [])
        // The hard part of a quality run is one block, whatever its length.
        XCTAssertEqual(plannedRunBlocks(for: plannedRun(.tempo, km: 8, minutes: 40)).map(\.isHard), [true])
    }

    func testEveryKilometreOfARaceIsHard() {
        let race = plannedRun(.race, km: 10, minutes: 50, pace: 290...300)
        let laps = (1...10).map { lap("run", 1_000, $0 < 9 ? 295 : 280) }
        let log = RunLog(distanceKm: 10, movingSeconds: 2_920, laps: laps)

        XCTAssertEqual(plannedRunBlocks(for: race).map(\.isHard), Array(repeating: true, count: 10))
        XCTAssertEqual(finishedRunBlocks(of: log, plannedKind: .race).map(\.isHard), Array(repeating: true, count: 10))
        XCTAssertEqual(finishedRunBlocks(of: RunLog(distanceKm: 10, movingSeconds: 2_920), plannedKind: .race).map(\.isHard), Array(repeating: true, count: 10))
        XCTAssertEqual(runVerdict(of: log, session: race), "8 km at the planned pace, 2 faster")
    }

    func testPlannedStridesStandOutInAnEasyRun() {
        // The metres of a timed step are an estimate: they do not count.
        let blocks = plannedRunBlocks(for: plannedRun(.easy, km: 3.5, minutes: 24, pace: 390...430, steps:
            [RunStep(kind: "run", meters: 2_000)]
                + repeated(4, RunStep(kind: "stride", meters: 50, seconds: 20), RunStep(kind: "recover", meters: 260, seconds: 80))
                + [RunStep(kind: "run", meters: 700)]
        ))

        XCTAssertEqual(blocks.filter { $0.isHard == true }.map(\.seconds), [20, 20, 20, 20])
        XCTAssertEqual(blocks[0].speed, 1_000 / 410, accuracy: 0.001)
        XCTAssertGreaterThan(blocks[1].speed, blocks[0].speed * 1.4)
        XCTAssertLessThan(blocks[2].speed, blocks[0].speed)
    }

    func testAPlannedRunWithoutAPaceTakesItsPlannedTime() {
        let test = plannedRun(.tempo, km: 8, minutes: 50, steps: [
            RunStep(kind: "warmup", meters: 2_000), RunStep(kind: "work", meters: 5_000), RunStep(kind: "cooldown", meters: 1_000)
        ])
        let blocks = plannedRunBlocks(for: test)

        XCTAssertEqual(blocks.map(\.isHard), [false, true, false])
        XCTAssertEqual(blocks.reduce(0) { $0 + $1.seconds }, 3_000, accuracy: 1)
        XCTAssertGreaterThan(blocks[1].speed, blocks[0].speed * 1.15)
    }

    func testAPlannedTimeThatCannotBeRightStillGivesEasyPartsThatLookEasy() {
        for minutes in [0, 15, 200] {
            let blocks = plannedRunBlocks(for: plannedRun(.intervals, km: 6, minutes: minutes, pace: 325...335, steps: [
                RunStep(kind: "warmup", meters: 1_500), RunStep(kind: "work", meters: 3_000), RunStep(kind: "cooldown", meters: 1_500)
            ]))

            XCTAssertLessThan(blocks[0].speed, blocks[1].speed * 0.96, "\(minutes) min")
            XCTAssertGreaterThan(blocks[0].speed, blocks[1].speed * 0.49, "\(minutes) min")
        }
    }

    func testAFinishedRunHasABlockForEveryLeg() {
        let laps = [lap("warmup", 2_000, 780), lap("work", 5_000, 1_690), lap("recover", 0, 60), lap("cooldown", 1_000, 400), lap("cooldown", 0, 0)]
        let blocks = finishedRunBlocks(of: RunLog(distanceKm: 8, movingSeconds: 2_930, laps: laps), plannedKind: .tempo)

        XCTAssertEqual(blocks.map(\.kind), ["warmup", "work", "recover", "cooldown"])
        XCTAssertEqual(blocks.map(\.seconds), [780, 1_690, 60, 400])
        XCTAssertEqual(blocks[1].speed, 5_000 / 1_690, accuracy: 0.001)
        XCTAssertEqual(blocks[2].speed, 0, "Standing still")
        XCTAssertEqual(blocks.map(\.isHard), [false, true, false, false])
    }

    func testAFinishedSteadyRunHasABlockPerKilometre() {
        let laps = [lap("run", 1_000, 405), lap("run", 1_000, 398), lap("run", 1_000, 410)]
        func blocks(_ kind: RunKind, _ laps: [RunLap]) -> [RunBlock] {
            finishedRunBlocks(of: RunLog(distanceKm: 3, movingSeconds: 1_213, laps: laps), plannedKind: kind)
        }
        XCTAssertEqual(blocks(.easy, laps).map(\.seconds), [405, 398, 410])
        XCTAssertEqual(blocks(.easy, laps).map(\.isHard), [false, false, false])
        // Run without its steps on the watch: which kilometres were the hard ones is not known.
        XCTAssertEqual(blocks(.tempo, laps).map(\.isHard), [nil, nil, nil])
        XCTAssertEqual(blocks(.tempo, [lap("work", 5_000, 1_690), lap("run", 1_300, 560)]).map(\.isHard), [true, false], "Ran on after the last step")
        XCTAssertEqual(blocks(.tempo, [lap("warmup", 1_800, 720)]).map(\.isHard), [false], "Stopped in the warm-up")
    }

    func testAFinishedRunWithoutLapsHasItsAverageInEveryKilometre() {
        func blocks(_ kind: RunKind?) -> [RunBlock] {
            finishedRunBlocks(of: RunLog(distanceKm: 8, movingSeconds: 3_000), plannedKind: kind)
        }
        XCTAssertEqual(blocks(.easy), Array(repeating: RunBlock(kind: "run", seconds: 375, speed: 1_000 / 375), count: 8))
        XCTAssertEqual(finishedRunNames(of: RunLog(distanceKm: 8, movingSeconds: 3_000), session: nil).map(\.text), ["Average only"])
        // Nobody knows where the hard part of a quality run was: it must not look easy.
        XCTAssertEqual(blocks(.tempo).map(\.isHard), Array(repeating: nil, count: 8))
        XCTAssertEqual(finishedRunBlocks(of: RunLog(distanceKm: 8), plannedKind: .easy), [])
        // As high as the pace above it says: Garmin's, with the time spent standing still.
        let paused = finishedRunBlocks(of: RunLog(distanceKm: 5, movingSeconds: 1_800, averagePaceSecPerKm: 400), plannedKind: .easy)
        XCTAssertEqual(paused.map(\.pace), Array(repeating: 400, count: 5))
    }

    /// The watch names the easy running of an easy run "work" too.
    func testOnlyTheStridesOfAFinishedEasyRunStandOut() {
        let stride = [lap("work", 82, 20), lap("recover", 190, 80)]
        let laps = [lap("work", 5_000, 2_050)] + stride + stride + [lap("work", 700, 290)]
        func hard(_ kind: RunKind?) -> [Bool] {
            finishedRunBlocks(of: RunLog(distanceKm: 6.2, movingSeconds: 2_540, laps: laps), plannedKind: kind).map { $0.isHard == true }
        }
        XCTAssertEqual(hard(.easy), [false, true, false, true, false, false])
        XCTAssertEqual(hard(.long), hard(.easy))
        XCTAssertEqual(hard(.intervals), [true, true, false, true, false, true])
    }

    func testABlockIsAsWideAsItLasts() {
        let layout = RunBlocksLayout(seconds: [600, 300, 300], width: 124, gap: 2, narrowest: 3)

        XCTAssertEqual(layout.spans.map(\.lowerBound), [0, 62, 94])
        XCTAssertEqual(layout.spans.map(\.upperBound), [60, 92, 124])
    }

    func testAShortSprintStaysVisibleInALongRun() {
        let seconds = [3_000.0, 10, 60, 10, 1_200]
        let layout = RunBlocksLayout(seconds: seconds, width: 300, gap: 2, narrowest: 3)
        let widths = layout.spans.map { $0.upperBound - $0.lowerBound }

        XCTAssertEqual(widths[1], 3, accuracy: 0.001)
        XCTAssertEqual(widths[3], 3, accuracy: 0.001)
        XCTAssertGreaterThan(widths[2], 3)
        XCTAssertEqual(widths[0] / widths[4], 2.5, accuracy: 0.001)
        XCTAssertEqual(widths.reduce(0, +), 292, accuracy: 0.001)
        XCTAssertEqual(layout.spans.last?.upperBound ?? 0, 300, accuracy: 0.001)
    }

    func testMoreBlocksThanFitShareTheWidth() {
        let layout = RunBlocksLayout(seconds: Array(repeating: 300, count: 100), width: 200, gap: 2, narrowest: 3)

        XCTAssertEqual(layout.spans.count, 100)
        XCTAssertEqual(layout.spans.last?.upperBound ?? 0, 200, accuracy: 0.001)
        XCTAssertTrue(layout.spans.allSatisfy { $0.upperBound - $0.lowerBound > 1 })
    }

    /// A screen that is still opening can ask for a picture of no width.
    func testAStopInOneKilometreHidesNoPaces() {
        // The third kilometre has a stop in it: its block is too low for the text.
        let frames = [
            CGRect(x: 0, y: 40, width: 40, height: 60), CGRect(x: 41, y: 42, width: 40, height: 58),
            CGRect(x: 82, y: 84, width: 72, height: 16), CGRect(x: 155, y: 44, width: 40, height: 56),
            CGRect(x: 196, y: 40, width: 9, height: 60)
        ]
        let spots = runPaceSpots(sizes: frames.map { _ in CGSize(width: 27, height: 14) }, frames: frames, isSteady: true, top: 1)

        XCTAssertEqual(spots.map { $0?.isInside }, [true, true, false, true, nil], "Only the last metres are too narrow for a pace")
        XCTAssertEqual(spots.compactMap { $0?.isUpright }, [false, false, false, false])
        XCTAssertLessThanOrEqual(spots[2]?.y ?? .infinity, 84, "Above the low block, not over its edge")
    }

    func testNarrowKilometresHaveUprightPacesAlsoAfterAStop() {
        let frames = [
            CGRect(x: 0, y: 40, width: 22, height: 60), CGRect(x: 23, y: 42, width: 22, height: 58),
            CGRect(x: 46, y: 80, width: 44, height: 20), CGRect(x: 91, y: 44, width: 22, height: 56)
        ]
        let spots = runPaceSpots(sizes: frames.map { _ in CGSize(width: 27, height: 14) }, frames: frames, isSteady: true, top: 1)

        XCTAssertEqual(spots.map { $0?.isInside }, [true, true, false, true])
        XCTAssertEqual(spots.map { $0?.isUpright }, [true, true, true, true], "All paces of a run read the same way")
    }

    func testTheKilometresOfASteadyRunAllHaveAPaceOrNoneHas() {
        // Large text: the second kilometre is a little too low for it, without room above it.
        let sizes = Array(repeating: CGSize(width: 54, height: 28), count: 3)
        let frames = [
            CGRect(x: 0, y: 1, width: 40, height: 64), CGRect(x: 41, y: 9, width: 44, height: 56),
            CGRect(x: 86, y: 2, width: 40, height: 63)
        ]

        XCTAssertEqual(runPaceSpots(sizes: sizes, frames: frames, isSteady: true, top: 1), [nil, nil, nil])
    }

    func testAPaceAboveALowBlockStaysUnderTheNames() {
        let low = CGRect(x: 0, y: 30, width: 60, height: 10)

        XCTAssertNil(runPaceSpots(sizes: [CGSize(width: 27, height: 14)], frames: [low], isSteady: false, top: 18)[0])
        XCTAssertEqual(runPaceSpots(sizes: [CGSize(width: 27, height: 14)], frames: [low], isSteady: false, top: 12)[0]?.isInside, false)
    }

    func testAPictureWithoutAWidthStillHasAPlaceForEveryBlock() {
        XCTAssertEqual(RunBlocksLayout(seconds: [600, 300], width: 0, gap: 1.5, narrowest: 3).spans, [0...0, 0...0])
        XCTAssertEqual(RunBlocksLayout(seconds: [], width: 0, gap: 1.5, narrowest: 3).spans, [])
    }

    func testTheTimeScaleFollowsTheBlocks() {
        let layout = RunBlocksLayout(seconds: [600, 10, 600], width: 246, gap: 2, narrowest: 12)

        XCTAssertEqual(layout.x(at: 0), 0, accuracy: 0.001)
        XCTAssertEqual(layout.x(at: 300), 57.5, accuracy: 0.001)
        // Halfway through the sprint, that is drawn wider than it lasted.
        XCTAssertEqual(layout.x(at: 605), 123, accuracy: 0.001)
        XCTAssertEqual(layout.x(at: 1_210), 246, accuracy: 0.001)
        XCTAssertEqual(runTimeMarks(totalSeconds: 22 * 60), [0, 5, 10, 15, 20])
        XCTAssertEqual(runTimeMarks(totalSeconds: 40 * 60), [0, 10, 20, 30, 40])
        XCTAssertEqual(runTimeMarks(totalSeconds: 95 * 60), [0, 20, 40, 60, 80])
        XCTAssertEqual(runTimeMarks(totalSeconds: 6 * 3_600), [0, 60, 120, 180, 240, 300, 360])
    }

    func testAFasterBlockIsHigherOnAScaleThatIsTheSameForEveryRun() {
        let easy = RunBlock(kind: "run", seconds: 400, speed: 2.5)
        let tempo = RunBlock(kind: "work", seconds: 400, speed: 3.2, isHard: true)
        let sprint = RunBlock(kind: "work", seconds: 20, speed: 5, isHard: true)

        // Alone, an easy run stays as low as it is next to a faster one.
        XCTAssertEqual(RunBlocksScale([easy]).tallest, RunBlocksScale([easy, tempo]).height(of: easy.speed), accuracy: 0.001)
        XCTAssertLessThan(RunBlocksScale([easy]).tallest, RunBlocksScale([easy, tempo]).tallest * 0.75)
        XCTAssertLessThan(RunBlocksScale([easy, tempo]).tallest, 1)
        // Only something faster than 4:00 /km raises the top, a planned pace too.
        XCTAssertEqual(RunBlocksScale([easy, sprint]).tallest, 1, accuracy: 0.001)
        XCTAssertEqual(RunBlocksScale([easy], plannedPace: 180...200).tallest, 1, accuracy: 0.001)
        XCTAssertGreaterThan(RunBlocksScale([easy]).height(of: 0), 0, "Standing still is a low block, not a hole")
    }

    private var american: Locale { Locale(identifier: "en_US") }

    private var fourHundreds: WorkoutSession {
        plannedRun(.intervals, km: 4.5, minutes: 30, pace: 325...335, steps:
            [RunStep(kind: "warmup", meters: 1_500)]
                + repeated(3, RunStep(kind: "work", meters: 400), RunStep(kind: "recover", meters: 200))
                + [RunStep(kind: "cooldown", meters: 1_400)]
        )
    }

    func testThePartsOfAPlannedRunHaveTheirNameAboveTheirBlocks() {
        XCTAssertEqual(plannedRunNames(for: fourHundreds, locale: american), [
            RunBlocksName(blocks: 0..<1, text: "Warm-up"),
            RunBlocksName(blocks: 1..<6, text: "3 × 400 m", isHard: true),
            RunBlocksName(blocks: 6..<7, text: "Cool-down")
        ])
        let strides = plannedRun(.easy, km: 3, minutes: 20, steps:
            [RunStep(kind: "run", meters: 2_000)]
                + repeated(2, RunStep(kind: "stride", meters: 80, seconds: 20), RunStep(kind: "recover", meters: 140, seconds: 80))
                + [RunStep(kind: "recover", meters: 140, seconds: 80), RunStep(kind: "run", meters: 700)]
        )
        XCTAssertEqual(plannedRunNames(for: strides, locale: american).map(\.text), ["Easy 2 km", "2 × 20 sec", "Easy 700 m"])
        XCTAssertEqual(plannedRunNames(for: strides, locale: american).map(\.blocks), [0..<1, 1..<4, 5..<6], "A jog has no name")
        XCTAssertEqual(plannedRunNames(for: plannedRun(.easy, km: 8, minutes: 50), locale: american), [], "A run in one part needs no names")
    }

    func testAPartOfAFinishedRunHasItsPlannedNameWhenAllOfItWasRun() {
        let work = [lap("work", 401, 131), lap("recover", 205, 90)]
        let complete = [lap("warmup", 1_502, 640)] + work + work + [lap("work", 400, 129), lap("cooldown", 1_380, 590)]
        let cutShort = [lap("warmup", 1_502, 640)] + work + [lap("cooldown", 900, 380)]
        func names(_ laps: [RunLap], _ session: WorkoutSession?) -> [String] {
            finishedRunNames(of: RunLog(laps: laps), session: session, locale: american).map(\.text)
        }
        XCTAssertEqual(finishedRunNames(of: RunLog(laps: complete), session: fourHundreds, locale: american), plannedRunNames(for: fourHundreds, locale: american))
        XCTAssertEqual(names(complete + [lap("run", 1_300, 560)], fourHundreds), ["Warm-up", "3 × 400 m", "Cool-down"], "Ran on after the last step")
        XCTAssertEqual(names(cutShort, fourHundreds), ["Warm-up", "Cool-down"])
        let lastOneStopped = [lap("warmup", 1_502, 640)] + work + work + [lap("work", 80, 26), lap("cooldown", 1_380, 590)]
        XCTAssertEqual(names(lastOneStopped, fourHundreds), ["Warm-up", "Cool-down"], "Not 3 × 400 m")
        XCTAssertEqual(names(complete.dropLast(), fourHundreds), ["Warm-up", "3 × 400 m"], "Stopped before the cool-down")
        let early = finishedRunNames(of: RunLog(laps: [lap("run", 500, 210)] + complete), session: fourHundreds, locale: american)
        XCTAssertEqual(early.map(\.blocks), [1..<2, 7..<8], "Above their own blocks, also after a lap before the first step")
        XCTAssertEqual(names(complete, nil), ["Warm-up", "Cool-down"])

        // The watch calls easy running and strides "work" too.
        let strides = plannedRun(.easy, km: 3, minutes: 20, steps: [
            RunStep(kind: "run", meters: 2_000), RunStep(kind: "stride", meters: 80, seconds: 20), RunStep(kind: "recover", meters: 200, seconds: 80),
            RunStep(kind: "stride", meters: 80, seconds: 20), RunStep(kind: "run", meters: 700)
        ])
        let run = [lap("work", 2_000, 820), lap("work", 84, 20), lap("recover", 190, 80), lap("work", 88, 20), lap("work", 700, 290)]
        XCTAssertEqual(names(run, strides), ["Easy 2 km", "2 × 20 sec", "Easy 700 m"])
        XCTAssertEqual(names(run.dropLast() + [lap("work", 300, 125)], strides), ["Easy 2 km", "2 × 20 sec"], "Home before the end")
        XCTAssertEqual(names(run.dropLast(), strides), ["Easy 2 km", "2 × 20 sec"])
        XCTAssertEqual(names(run.dropLast(2) + [lap("work", 700, 290)], strides), ["Easy 2 km"], "The easy end is not the stride that was skipped")
        XCTAssertEqual(names([lap("run", 1_000, 400), lap("run", 1_000, 410)], plannedRun(.easy, km: 2, minutes: 14)), [])
    }

    func testLabelsOnOneLineNeverTouch() {
        func positions(_ labels: [(span: ClosedRange<CGFloat>, width: CGFloat, isMain: Bool)]) -> [CGFloat?] {
            runLabelPositions(labels, in: 300, spacing: 8)
        }
        // Each in the middle of its span, and never outside the picture.
        XCTAssertEqual(positions([(0...100, 40, false), (100...200, 40, true), (200...300, 40, false)]), [30, 130, 230])
        XCTAssertEqual(positions([(0...20, 40, false), (22...278, 40, true), (280...300, 40, false)]), [0, 130, 260])
        // Where two would touch, the main one stays: the hard part, or the number with the unit.
        XCTAssertEqual(positions([(0...60, 50, false), (60...100, 60, true), (100...300, 60, false)]), [nil, 50, 170])
        XCTAssertEqual(positions([(200...200, 60, false), (300...300, 80, true)]), [nil, 220])
        XCTAssertEqual(positions([(0...300, 340, true)]), [nil])
    }

    func testTheKilometresOfASteadyRunAreCounted() {
        func marks(_ meters: [Double], kind: String = "run", width: CGFloat = 320) -> [String]? {
            let blocks = meters.map { RunBlock(kind: kind, seconds: $0 / 2.5, speed: 2.5) }
            let layout = RunBlocksLayout(seconds: blocks.map(\.seconds), width: width, gap: 1.5, narrowest: 3)
            return runKilometreMarks(blocks, layout: layout)?.map(\.text)
        }
        XCTAssertEqual(marks([1_000, 1_000, 1_000, 240]), ["1", "2", "3 km"], "The rest is no kilometre")
        XCTAssertEqual(marks([1_000, 1_000, 960]), ["1", "2", "3 km"])
        XCTAssertEqual(marks(Array(repeating: 1_000, count: 21)), ["2", "4", "6", "8", "10", "12", "14", "16", "18", "20 km"])
        XCTAssertEqual(marks([1_000, 1_000, 1_090]), ["1", "2", "3 km"], "With the last metres in it")
        XCTAssertNil(marks([1_600, 1_600, 900]), "Laps of another length")
        XCTAssertNil(marks([1_000, 2_000]), "The lap button only once")
        XCTAssertNil(marks([5_000]))
        XCTAssertNil(marks([1_000, 1_000], kind: "work"))
    }

    func testTheHeadlineNamesWhatTheRunWasAbout() {
        func headline(_ laps: [RunLap], _ kind: RunKind = .intervals, title: String = "Run", target: RunTargetType? = nil) -> RunHeadline {
            let session = WorkoutSession(
                scheduledDate: Date(), title: title, weekIndex: 1, focus: .mixed, summary: "", discipline: .running, runKind: kind, runTargetType: target
            )
            return runHeadline(of: RunLog(distanceKm: 8.2, movingSeconds: 3_120, averageHr: 141, averagePaceSecPerKm: 380, laps: laps), session: session)
        }
        let warmup = lap("warmup", 1_500, 600)
        XCTAssertEqual(
            headline([warmup, lap("work", 100, 22.6), lap("work", 104, 24.1)]),
            RunHeadline(value: "3:49", unit: "/km", caption: "Average of 2 repetitions")
        )
        XCTAssertEqual(
            headline([warmup, lap("work", 4_100, 1_201)], .tempo),
            RunHeadline(value: "4:53", unit: "/km", caption: "\(runDistanceText(km: 4.1)) in 20:01")
        )
        // A test is about its time.
        XCTAssertEqual(
            headline([warmup, lap("work", 5_000, 1_690)], .tempo, title: "5K test"),
            RunHeadline(value: "28:10", unit: "", caption: "\(runDistanceText(km: 5)) at 5:38 /km")
        )
        // A steady run is about the whole run, with or without its kilometres.
        let steady = RunHeadline(value: "6:20", unit: "/km", caption: "\(runDistanceText(km: 8.2)) in 52:00")
        XCTAssertEqual(headline([], .easy), steady)
        XCTAssertEqual(headline([lap("run", 1_000, 380), lap("run", 1_000, 380)], .long), steady)
        XCTAssertEqual(headline([], .easy, target: .hr).caption, steady.caption + ", 141 bpm")
    }

    func testARunIsOnlyHeldAgainstATargetThatWasMeantForIt() {
        func verdict(_ kind: RunKind, _ laps: [RunLap], pace: Int = 370) -> String? {
            runVerdict(
                of: RunLog(distanceKm: 8, movingSeconds: pace * 8, averagePaceSecPerKm: pace, laps: laps),
                session: plannedRun(kind, km: 8, minutes: 50, pace: 360...390)
            )
        }
        XCTAssertEqual(verdict(.easy, []), "At the planned pace")
        // Every whole kilometre counts, as in the picture.
        let kilometres = [350.0, 362, 371, 380, 389].map { lap("run", 1_000, $0) } + [lap("run", 300, 90)]
        XCTAssertEqual(verdict(.long, kilometres), "4 km at the planned pace, 1 faster")
        XCTAssertEqual(verdict(.easy, Array(kilometres[1...4])), "All 4 km at the planned pace")
        XCTAssertEqual(verdict(.easy, [lap("run", 1_000, 380), lap("run", 300, 90)]), "At the planned pace")
        XCTAssertEqual(verdict(.intervals, [lap("warmup", 1_500, 700), lap("work", 400, 148), lap("work", 400, 150)]), "Both at the planned pace")
        XCTAssertNil(verdict(.intervals, []), "The pace of the whole run says nothing about its repetitions")
        let strides = [lap("work", 5_000, 1_850), lap("work", 82, 20), lap("recover", 190, 80), lap("work", 82, 20), lap("work", 700, 260)]
        XCTAssertNil(verdict(.easy, strides, pace: 400), "Strides and jogs are in that average")
        XCTAssertNil(runVerdict(of: RunLog(distanceKm: 8, movingSeconds: 2_960), session: nil))
    }

    func testThePlannedPaceStandsOverThePartItWasMeantFor() throws {
        func target(_ kind: RunKind, _ laps: [RunLap]) -> (pace: ClosedRange<Int>, blocks: ClosedRange<Int>)? {
            runTarget(
                of: RunLog(distanceKm: 6, movingSeconds: 2_300, laps: laps), session: plannedRun(kind, km: 6, minutes: 40, pace: 360...390)
            )
        }
        let repetitions = [lap("warmup", 1_500, 700), lap("work", 400, 148), lap("recover", 200, 90), lap("work", 400, 150), lap("cooldown", 900, 400)]
        XCTAssertEqual(try XCTUnwrap(target(.intervals, repetitions)).blocks, 1...3)
        XCTAssertNil(target(.intervals, []), "Without its repetitions a quality run has nothing to hold against it")
        // An easy run: the easy running around the strides, not the strides.
        let strides = [lap("work", 5_000, 1_900), lap("work", 82, 20), lap("recover", 190, 80), lap("work", 82, 20), lap("work", 700, 270)]
        XCTAssertEqual(try XCTUnwrap(target(.easy, strides)).blocks, 0...4)
        XCTAssertEqual(try XCTUnwrap(target(.easy, [])).blocks, 0...5)
        XCTAssertEqual(try XCTUnwrap(target(.easy, [])).pace, 360...390)
    }

    func testRepetitionsAreComparedWithThePlannedPaceInWords() {
        func verdict(_ paces: [Int], _ planned: ClosedRange<Int> = 240...260) -> String {
            plannedPaceVerdict(paces: paces, planned: planned)
        }
        XCTAssertEqual(verdict([226, 231, 229, 235, 230, 232]), "All 6 faster than planned")
        XCTAssertEqual(verdict([270, 281, 275]), "All 3 slower than planned")
        XCTAssertEqual(verdict([240, 250, 260]), "All 3 at the planned pace")
        XCTAssertEqual(verdict([230, 231]), "Both faster than planned")
        XCTAssertEqual(verdict([245, 250, 252, 230]), "3 at the planned pace, 1 faster")
        XCTAssertEqual(verdict([245, 230, 280, 281]), "1 at the planned pace, 1 faster, 2 slower")
        XCTAssertEqual(verdict([230, 280, 281]), "1 faster and 2 slower than planned")
        // One block.
        XCTAssertEqual(verdict([230]), "Faster than planned")
        XCTAssertEqual(verdict([250]), "At the planned pace")
        XCTAssertEqual(verdict([280]), "Slower than planned")
    }

    func testAFewSecondsPerKilometreStillMeetThePlannedPace() {
        XCTAssertEqual(plannedPaceVerdict(paces: [237, 263], planned: 240...260), "Both at the planned pace")
        XCTAssertEqual(plannedPaceVerdict(paces: [236, 264], planned: 240...260), "1 faster and 1 slower than planned")
        XCTAssertEqual(plannedPaceVerdict(paces: [243, 247], planned: 245...245), "Both at the planned pace")
    }

    func testTheTimeOfAShortRepetitionHasTenths() {
        XCTAssertEqual(repetitionTimeText(seconds: 22.64, locale: american), "22.6 sec")
        XCTAssertEqual(repetitionTimeText(seconds: 23, locale: american), "23.0 sec")
        XCTAssertEqual(repetitionTimeText(seconds: 22.64, locale: Locale(identifier: "nl_NL")), "22,6 sec")
        XCTAssertEqual(repetitionTimeText(seconds: 59.94, locale: american), "59.9 sec")
        XCTAssertEqual(repetitionTimeText(seconds: 59.96, locale: american), "1:00")
        XCTAssertEqual(repetitionTimeText(seconds: 98.4, locale: american), "1:38")
    }

    func testRepetitionsPlannedOnHeartRateShowTheHeartRateThatWasRun() {
        let hills = [
            RunLap(kind: "work", meters: 300, seconds: 90, averageHr: 160),
            RunLap(kind: "work", meters: 300, seconds: 90, averageHr: 0),
            RunLap(kind: "work", meters: 600, seconds: 180, averageHr: 169)
        ]
        XCTAssertEqual(averageHeartRate(of: hills), 166)
        XCTAssertEqual(averageHeartRate(of: [lap("work", 300, 90)]), 0)
        func caption(_ repetitions: [RunLap], target: RunTargetType?) -> String {
            let session = WorkoutSession(
                scheduledDate: Date(), title: "Hills", weekIndex: 1, focus: .mixed, summary: "", discipline: .running, runKind: .hills, runTargetType: target
            )
            return runHeadline(of: RunLog(averageHr: 140, laps: [lap("warmup", 1_500, 600)] + repetitions), session: session).caption
        }
        XCTAssertEqual(caption(hills, target: .hr), "Average of 3 repetitions, 166 bpm")
        XCTAssertEqual(caption(hills, target: nil), "Average of 3 repetitions")
        XCTAssertEqual(caption([lap("work", 300, 90)], target: .hr), "\(runDistanceText(km: 0.3)) in 1:30")
    }

    func testTheWatchGivesTheTimeOfAFiveKTest() {
        let warmup = lap("warmup", 2_000, 800)
        let cooldown = lap("cooldown", 1_000, 430)
        XCTAssertEqual(timedFiveKSeconds(of: [warmup, lap("work", 5_000, 1_690.4), cooldown]), 1_690)
        XCTAssertEqual(timedFiveKSeconds(of: [warmup, lap("work", 5_030, 1_690.4), cooldown]), 1_690)
        XCTAssertNil(timedFiveKSeconds(of: []))
        let kilometres = [335.0, 338, 341, 339, 336.6].map { lap("run", 1_000, $0) }
        XCTAssertNil(timedFiveKSeconds(of: kilometres), "5 km without the steps of the test")
        XCTAssertNil(timedFiveKSeconds(of: [warmup, lap("work", 3_000, 960), cooldown]), "a 3 km time trial")
        XCTAssertNil(timedFiveKSeconds(of: [warmup, lap("work", 4_200, 1_500), cooldown]), "stopped early")
        XCTAssertNil(timedFiveKSeconds(of: [warmup, lap("work", 5_000, 1_690), lap("work", 5_000, 1_700)]), "not one timed 5 km")
    }

    func testTodayShowsTheRunThatWasFinishedToday() {
        let today = Date()
        let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: today) ?? today
        let laps = [lap("warmup", 1_500, 600), lap("work", 400, 100), lap("work", 400, 98), lap("cooldown", 900, 380)]
        func run(_ day: Date, status: SessionStatus = .completed, laps: [RunLap]?, kind: RunKind = .intervals) -> (WorkoutSession, RunLog) {
            let session = WorkoutSession(
                scheduledDate: day, title: "Run", weekIndex: 1, focus: .mixed, status: status, summary: "", discipline: .running, runKind: kind
            )
            return (session, RunLog(sessionId: session.id, completedAt: day, distanceKm: 3, movingSeconds: laps == nil ? 0 : 1_200, laps: laps ?? []))
        }
        func shown(_ runs: [(WorkoutSession, RunLog)]) -> UUID? {
            finishedRun(from: runs.map(\.0), runLogs: runs.map(\.1), now: today)?.session.id
        }
        let sprints = run(today, laps: laps)
        let earlier = run(yesterday, laps: laps)
        let easy = run(today, laps: [], kind: .easy)

        XCTAssertEqual(shown([earlier, sprints]), sprints.0.id)
        XCTAssertEqual(shown([earlier, easy]), easy.0.id, "A steady run too")
        XCTAssertNil(shown([earlier]))
        XCTAssertNil(shown([run(today, status: .planned, laps: laps)]))
        XCTAssertNil(shown([run(today, laps: nil, kind: .easy)]), "Logged by hand without a time: nothing to show")
    }
}
