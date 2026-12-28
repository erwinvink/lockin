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

    // MARK: The picture of a run with repetitions

    private func lap(_ kind: String, _ meters: Int, _ seconds: Double) -> RunLap {
        RunLap(kind: kind, meters: meters, seconds: seconds, averageHr: 0)
    }

    func testRidgeRaisesAFasterRepetitionHigher() throws {
        let ridge = try XCTUnwrap(RunRidge(laps: [
            lap("warmup", 1_500, 630),
            lap("work", 100, 24), lap("recover", 150, 75),
            lap("work", 100, 27), lap("recover", 150, 75),
            lap("work", 100, 22),
            lap("cooldown", 900, 400)
        ]))

        XCTAssertEqual(ridge.summits.count, 3)
        XCTAssertEqual(ridge.fastest, 2)
        XCTAssertEqual(ridge.summits[2].height, 1, accuracy: 0.001)
        XCTAssertGreaterThan(ridge.summits[2].height, ridge.summits[0].height)
        XCTAssertGreaterThan(ridge.summits[0].height, ridge.summits[1].height)
        XCTAssertEqual(ridge.summits.map(\.x), ridge.summits.map(\.x).sorted())
        XCTAssertTrue(ridge.line.allSatisfy { (0...1).contains($0.x) && (0...1).contains($0.height) })
    }

    func testRidgePutsTheJogBetweenTwoRepetitionsInTheValley() throws {
        let ridge = try XCTUnwrap(RunRidge(laps: [
            lap("work", 400, 100), lap("recover", 200, 80),
            lap("work", 400, 100), lap("recover", 200, 110),
            lap("work", 400, 100)
        ]))
        func valley(after index: Int) -> Double? {
            ridge.line.first { ridge.summits[index].x < $0.x && $0.x < ridge.summits[index + 1].x }?.height
        }
        let quickJog = try XCTUnwrap(valley(after: 0))
        let slowJog = try XCTUnwrap(valley(after: 1))

        XCTAssertLessThan(quickJog, 1)
        XCTAssertLessThan(slowJog, quickJog)
    }

    func testRidgeKeepsAStandingRestInThePicture() throws {
        let ridge = try XCTUnwrap(RunRidge(laps: [
            lap("warmup", 1_500, 600), lap("work", 400, 100), lap("recover", 0, 60), lap("work", 400, 100)
        ]))
        let valley = try XCTUnwrap(ridge.line.first { ridge.summits[0].x < $0.x && $0.x < ridge.summits[1].x })

        XCTAssertGreaterThan(valley.height, 0)
        XCTAssertLessThan(valley.height, ridge.line[0].height + 0.001)
    }

    func testRidgeDrawsNoValleyWhereNoJogWasRecorded() throws {
        let ridge = try XCTUnwrap(RunRidge(laps: [
            lap("warmup", 1_500, 600), lap("work", 1_000, 250), lap("work", 1_000, 245)
        ]))

        XCTAssertFalse(ridge.line.contains { ridge.summits[0].x < $0.x && $0.x < ridge.summits[1].x })
    }

    func testRidgeKeepsASmallDifferenceSmall() throws {
        // 4:11 and 4:24 per km, with nothing slower to compare them with.
        let ridge = try XCTUnwrap(RunRidge(laps: [lap("work", 1_000, 251), lap("work", 1_000, 264)]))

        XCTAssertGreaterThan(ridge.summits[1].height, 0.85)
        XCTAssertLessThan(ridge.summits[1].height, 1)
    }

    func testRidgeDrawsThePlannedPaceBetweenTheRepetitionsThatMissedIt() throws {
        let ridge = try XCTUnwrap(RunRidge(
            laps: [lap("work", 1_000, 240), lap("work", 1_000, 255), lap("work", 1_000, 280)],
            plannedPace: 250...260
        ))
        let planned = try XCTUnwrap(ridge.planned)

        XCTAssertGreaterThan(ridge.summits[0].height, planned.upperBound)
        XCTAssertTrue(planned.contains(ridge.summits[1].height))
        XCTAssertLessThan(ridge.summits[2].height, planned.lowerBound)
    }

    func testRidgeKeepsAPlannedPaceNobodyReachedInThePicture() throws {
        let ridge = try XCTUnwrap(RunRidge(laps: [lap("warmup", 1_000, 400), lap("work", 1_000, 300)], plannedPace: 230...240))
        let planned = try XCTUnwrap(ridge.planned)

        XCTAssertEqual(planned.upperBound, 1, accuracy: 0.001)
        XCTAssertLessThan(ridge.summits[0].height, planned.lowerBound)
    }

    func testRidgeOfOneBlockHasALevelTop() throws {
        let ridge = try XCTUnwrap(RunRidge(laps: [lap("warmup", 2_000, 780), lap("work", 5_000, 1_690), lap("cooldown", 1_000, 400)]))
        let top = ridge.line.filter { $0.height == ridge.summits[0].height }

        XCTAssertEqual(ridge.summits.count, 1)
        XCTAssertGreaterThan(try XCTUnwrap(top.last).x - (try XCTUnwrap(top.first).x), 0.3)
    }

    func testRidgeNeedsARepetition() {
        XCTAssertNil(RunRidge(laps: []))
        XCTAssertNil(RunRidge(laps: [lap("warmup", 1_500, 600), lap("cooldown", 1_000, 400)]))
        XCTAssertNil(RunRidge(laps: [lap("warmup", 1_500, 600), lap("work", 0, 0)]))
    }

    func testRepetitionsHeadlineNamesWhatTheRunWasAbout() {
        let sprints = [lap("work", 100, 22.6), lap("work", 104, 24.1)]
        XCTAssertEqual(
            repetitionsHeadline(sprints, isTest: false),
            RepetitionsHeadline(value: "3:49", unit: "/km", caption: "Average of 2 repetitions")
        )

        let block = [lap("work", 4_100, 1_201)]
        XCTAssertEqual(
            repetitionsHeadline(block, isTest: false),
            RepetitionsHeadline(value: "4:53", unit: "/km", caption: "\(runDistanceText(km: 4.1)) in 20:01")
        )

        // A test is about its time.
        let test = [lap("work", 5_000, 1_690)]
        XCTAssertEqual(
            repetitionsHeadline(test, isTest: true),
            RepetitionsHeadline(value: "28:10", unit: "", caption: "\(runDistanceText(km: 5)) at 5:38 /km")
        )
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
        let american = Locale(identifier: "en_US")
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
        XCTAssertEqual(repetitionsHeadline(hills, isTest: false, plannedOnHeartRate: true).caption, "Average of 3 repetitions, 166 bpm")
        XCTAssertEqual(repetitionsHeadline(hills, isTest: false).caption, "Average of 3 repetitions")
        XCTAssertEqual(repetitionsHeadline([lap("work", 300, 90)], isTest: false, plannedOnHeartRate: true).caption, "\(runDistanceText(km: 0.3)) in 1:30")
    }

    func testTheWatchGivesTheTimeOfAFiveKTest() {
        let warmup = lap("warmup", 2_000, 800)
        let cooldown = lap("cooldown", 1_000, 430)
        XCTAssertEqual(timedFiveKSeconds(of: [warmup, lap("work", 5_000, 1_690.4), cooldown]), 1_690)
        XCTAssertEqual(timedFiveKSeconds(of: [warmup, lap("work", 5_030, 1_690.4), cooldown]), 1_690)
        XCTAssertNil(timedFiveKSeconds(of: []))
        XCTAssertNil(timedFiveKSeconds(of: [warmup, lap("work", 3_000, 960), cooldown]), "a 3 km time trial")
        XCTAssertNil(timedFiveKSeconds(of: [warmup, lap("work", 4_200, 1_500), cooldown]), "stopped early")
        XCTAssertNil(timedFiveKSeconds(of: [warmup, lap("work", 5_000, 1_690), lap("work", 5_000, 1_700)]), "not one timed 5 km")
    }

    func testTodayShowsTheRepetitionsOfTheRunThatWasFinishedToday() {
        let today = Date()
        let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: today) ?? today
        let laps = [lap("warmup", 1_500, 600), lap("work", 400, 100), lap("work", 400, 98), lap("cooldown", 900, 380)]
        func run(_ day: Date, status: SessionStatus = .completed, laps: [RunLap], kind: RunKind = .intervals) -> (WorkoutSession, RunLog) {
            let session = WorkoutSession(
                scheduledDate: day, title: "Run", weekIndex: 1, focus: .mixed, status: status, summary: "", discipline: .running, runKind: kind
            )
            return (session, RunLog(sessionId: session.id, completedAt: day, distanceKm: 3, laps: laps))
        }
        func shown(_ runs: [(WorkoutSession, RunLog)]) -> UUID? {
            finishedRepetitionRun(from: runs.map(\.0), runLogs: runs.map(\.1), now: today)?.session.id
        }
        let sprints = run(today, laps: laps)
        let earlier = run(yesterday, laps: laps)
        let easy = run(today, laps: [], kind: .easy)

        XCTAssertEqual(shown([earlier, easy, sprints]), sprints.0.id)
        XCTAssertNil(shown([earlier, easy]))
        XCTAssertNil(shown([run(today, status: .planned, laps: laps)]))
    }
}
