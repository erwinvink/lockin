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
}
