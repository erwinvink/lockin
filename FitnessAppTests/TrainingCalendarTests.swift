import SwiftData
import XCTest
@testable import FitnessApp

/// Which training belongs to which day, week and month, and what the calendar
/// says about it. Today is Wednesday 30 December 2026.
@MainActor
final class TrainingCalendarTests: XCTestCase {
    private var calendar: Calendar!
    private var today: Date!

    override func setUp() {
        super.setUp()
        calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Amsterdam")!
        calendar.firstWeekday = 2
        today = date(2026, 12, 30)
    }

    func testADayHasItsSessionsWithWhatBecameOfThem() {
        let strength = session("Pull strength", on: 28, status: .completed)
        let easy = session("Easy Run", on: 28, status: .partial, km: 8)
        let missed = session("Core", on: 29, status: .missed)
        let training = make(
            [strength, missed, easy],
            runs: [run(easy, on: 28, km: 5), run(nil, on: 28, km: 3)],
            strength: [log(strength, rpe: 8)]
        )

        let monday = training.day(date(2026, 12, 28, hour: 18)).entries
        XCTAssertEqual(monday.map(\.title), ["Easy Run", "Extra run", "Pull strength"])
        XCTAssertEqual(monday.map(\.state), [.done, .done, .done])
        XCTAssertEqual(monday.map(\.distanceKm), [5, 3, 0], "What was run, not what was planned")
        XCTAssertEqual(monday.last?.strengthLog?.rpe, 8)
        XCTAssertEqual(training.day(date(2026, 12, 29)).entries.map(\.state), [.missed])
        XCTAssertEqual(Set(monday.map(\.id)).count, 3)
    }

    func testTheListRunsForwardToTheEndOfThePlan() {
        let training = make([
            session("Later", on: 34, status: .planned, km: 12),
            session("Now", on: 30, status: .planned),
            session("First", on: 8, status: .completed),
            session("Missed", on: 21, status: .missed)
        ], planStart: today)

        let weeks = training.weeks
        XCTAssertEqual(weeks.map(\.start), [7, 14, 21, 28, 35].map { date(2026, 12, $0) })
        XCTAssertEqual(weeks.map { $0.days.map { day($0.date) } }, [
            [8], [], [21],
            [30, 31, 1, 2, 3], // From today on every day has a line.
            [4, 5] // The plan ends on Tuesday.
        ])
        XCTAssertEqual(training.plannedThrough, date(2026, 12, 36))
        XCTAssertEqual(training.firstDay, date(2026, 12, 8))

        XCTAssertEqual(make([]).weeks.map { $0.days.map(\.date) }, [[today]], "Without any training there is still today")
    }

    func testAnEmptyDayIsOnlyARestDayInsideThePlan() {
        let training = make([session("Now", on: 30, status: .planned)], planStart: today)
        let words = CalendarWords(training: training)
        XCTAssertEqual(words.emptyText(on: date(2026, 12, 31)), "Rest day")
        XCTAssertEqual(words.emptyText(on: date(2026, 12, 36)), "Rest day", "The last day of the plan")
        XCTAssertEqual(words.emptyText(on: date(2026, 12, 37)), "Not planned yet. The coach plans 6 days ahead.")
        XCTAssertEqual(words.emptyText(on: date(2026, 12, 29)), "No training", "Nobody knows whether that was the plan")
        XCTAssertEqual(words.listEnd, "The coach plans 6 days ahead and adds a day every night.")

        let noPlan = "Nothing planned yet. Your coach plans the week from Coach."
        let empty = CalendarWords(training: make([]))
        XCTAssertEqual(empty.emptyText(on: today), noPlan)
        XCTAssertNil(empty.listEnd, "An empty today says it already")
        XCTAssertEqual(CalendarWords(training: make([session("Now", on: 30, status: .completed)])).listEnd, noPlan)
        XCTAssertNil(make([], planStart: date(2026, 12, 20)).plannedThrough, "A plan that ran out plans nothing")
    }

    func testAWeekCountsEveryRunOnce() {
        let easy = session("Easy Run", on: 28, status: .completed, km: 8)
        let training = make(
            [easy, session("Long Run", on: 33, status: .planned, km: 12), session("Hills", on: 29, status: .missed, km: 6)],
            runs: [
                run(easy, on: 28, km: 8.2, activity: "a"), run(easy, on: 28, km: 8.2, activity: "a"),
                run(easy, on: 28, km: 8, activity: "", source: .manual), run(nil, on: 29, km: 4, activity: "b")
            ]
        )
        let week = training.weeks.last
        XCTAssertEqual(week?.ranKm ?? 0, 12.2, accuracy: 0.001)
        XCTAssertEqual(week?.openKm, 12, "A missed run is not open any more")
        XCTAssertEqual(training.day(date(2026, 12, 28)).entries.count, 1)
    }

    func testTheRunningAtTheEndOfAWeek() {
        let past = session("Easy Run", on: 22, status: .completed, km: 10)
        let monday = session("Easy Run", on: 28, status: .completed, km: 8)
        let training = make([
            session("Core", on: 2, status: .completed),
            session("Hills", on: 8, status: .missed, km: 6),
            past, monday,
            session("Long Run", on: 33, status: .planned, km: 12),
            session("Easy Run", on: 36, status: .planned, km: 10)
        ], runs: [run(past, on: 22, km: 9), run(nil, on: 24, km: 3), run(monday, on: 28, km: 8)])
        let words = CalendarWords(training: training)

        // From 30 November to 10 January. The days before the 1st count as well.
        let totals = training.weeks(ofMonth: date(2026, 12, 1)).map(words.distance(of:))
        XCTAssertEqual(totals.map { $0?.text }, [
            nil, // Only strength.
            "0 km", // The run was missed.
            nil, "12 km", "8 of 20 km", "10 km planned so far"
        ])
        XCTAssertEqual(totals.map { $0?.km }, [nil, "0", nil, "12", "8", "10"])
        XCTAssertEqual(totals.map { $0?.note }, [nil, "", nil, "", "of 20", "planned"])

        let nothingRunYet = make([session("Long Run", on: 33, status: .planned, km: 12)])
        XCTAssertEqual(words.distance(of: nothingRunYet.weeks[0])?.text, "0 of 12 km")
    }

    func testAMonthIsSixWholeWeeks() {
        let training = make([session("First", on: -20, status: .completed)], race: RaceGoal(name: "5K", raceDate: date(2027, 4, 11, hour: 9)))
        XCTAssertEqual(training.months, [date(2026, 11, 1), date(2026, 12, 1), date(2027, 1, 1), date(2027, 2, 1), date(2027, 3, 1), date(2027, 4, 1)])
        XCTAssertEqual(make([]).months, [date(2026, 12, 1), date(2027, 1, 1)])

        for month in training.months {
            let weeks = training.weeks(ofMonth: month)
            XCTAssertEqual(weeks.map(\.days.count), Array(repeating: 7, count: 6))
            let dates = weeks.flatMap(\.days).map(\.date)
            // The clocks change in March: a day is not always 24 hours.
            XCTAssertEqual(dates, dates.map { calendar.startOfDay(for: $0) })
            XCTAssertEqual(zip(dates, dates.dropFirst()).filter { calendar.dateComponents([.day], from: $0, to: $1).day != 1 }.count, 0)
            XCTAssertEqual(calendar.component(.weekday, from: dates[0]), 2)
            XCTAssertEqual(training.days(ofMonth: month).count, calendar.range(of: .day, in: .month, for: month)?.count)
        }
        XCTAssertEqual(training.weeks(ofMonth: date(2026, 12, 1)).last?.days.last?.date, date(2027, 1, 10), "The plan of the coming days is in it")
        XCTAssertEqual(training.day(date(2027, 4, 11)).race?.name, "5K")
        XCTAssertFalse(training.day(date(2027, 4, 11)).isEmpty)
    }

    func testTheLinesUnderAWorkoutThatIsOpen() {
        let easy = session("Easy Run", on: 31, status: .planned, km: 8, minutes: 50, effort: .light("Easy."))
        let pull = session("Pull strength", on: 31, status: .planned, minutes: 30, effort: .hard("Strong."))
        let late = session("Core", on: 29, status: .planned, minutes: 20)
        let words = CalendarWords(training: make([easy, pull, late], prescriptions: [
            SetPrescription(sessionId: pull.id, blockId: UUID(), orderIndex: 0, exercise: .shoulderMobility, sets: 2, targetReps: 8, restSeconds: 30, intensity: "", plannedEffort: .light("Warm-up.")),
            SetPrescription(sessionId: pull.id, blockId: UUID(), orderIndex: 1, exercise: .pullUp, sets: 5, targetReps: 4, restSeconds: 90, intensity: "", plannedEffort: .hard("Strong.")),
            SetPrescription(sessionId: pull.id, blockId: UUID(), orderIndex: 2, exercise: .plank, sets: 3, targetSeconds: 85, restSeconds: 60, intensity: "", plannedEffort: .medium("Core."))
        ]))
        XCTAssertEqual(words.lines(for: CalendarEntry(session: easy)), ["8 km, 50 min, light, RPE \(easy.plannedEffortTargetRPE)"])
        XCTAssertEqual(words.lines(for: CalendarEntry(session: pull)), [
            "30 min, hard, RPE \(pull.plannedEffortTargetRPE)", "Pull-up 5 x 4, Plank 3 x 1:25"
        ], "Without the warm-up")
        XCTAssertEqual(words.lines(for: CalendarEntry(session: late)), ["Not logged yet", "20 min"])
    }

    func testTheLinesUnderAWorkoutThatIsDone() {
        let pull = session("Pull strength", on: 28, status: .completed)
        let sore = session("Push volume", on: 28, status: .deload)
        let easy = session("Easy Run", on: 28, status: .completed, km: 8)
        let fast = session("Intervals", on: 29, status: .completed, km: 6, kind: .intervals)
        let words = CalendarWords(training: make([]))
        func lines(_ session: WorkoutSession?, _ run: RunLog? = nil, _ log: PerformanceLog? = nil) -> [String] {
            words.lines(for: CalendarEntry(session: session, runLog: run, strengthLog: log))
        }

        XCTAssertEqual(lines(pull, nil, log(pull, rpe: 8, planned: 6)), ["8 pull-ups", "RPE 8, 2 harder than planned"])
        XCTAssertEqual(lines(pull, nil, log(pull, rpe: 6, planned: 6)), ["8 pull-ups", "RPE 6, as planned"])
        XCTAssertEqual(lines(sore, nil, log(sore, rpe: 5, planned: 6)), ["8 pull-ups", "RPE 5, 1 easier than planned, deload"])

        let ran = run(easy, on: 28, km: 8, pace: 380, hr: 142, rpe: 5)
        XCTAssertEqual(lines(easy, ran), ["8 of 8 km, 6:20 /km, 142 bpm, RPE 5"])
        XCTAssertEqual(lines(nil, run(nil, on: 28, km: 5, pace: 400)), ["5 km, 6:40 /km"])
        XCTAssertEqual(lines(easy), ["8 km planned"], "Done, but the run itself is gone")
        let repetitions = run(fast, on: 29, km: 6, pace: 380, hr: 150, rpe: 8)
        repetitions.laps = [
            RunLap(kind: "warmup", meters: 1_500, seconds: 600, averageHr: 150), RunLap(kind: "work", meters: 1_000, seconds: 240, averageHr: 150),
            RunLap(kind: "recover", meters: 400, seconds: 200, averageHr: 150), RunLap(kind: "work", meters: 1_000, seconds: 244, averageHr: 150)
        ]
        XCTAssertEqual(lines(fast, repetitions), ["6 km, reps 4:02 /km, RPE 8"])
        XCTAssertEqual(lines(session("Core", on: 27, status: .missed)), ["Missed"])
    }

    func testARunWithoutARatingAsksForOne() {
        let goal = RaceGoal(name: "5K", raceDate: date(2027, 4, 11), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_500, createdAt: date(2026, 12, 1))
        let words = CalendarWords(training: make([], race: goal))
        let easy = session("Easy Run", on: 28, status: .completed, km: 8)
        XCTAssertTrue(words.needsRating(CalendarEntry(session: easy, runLog: run(easy, on: 28, km: 8))))
        XCTAssertFalse(words.needsRating(CalendarEntry(session: easy, runLog: run(easy, on: 28, km: 8, rpe: 5))))
        XCTAssertFalse(words.needsRating(CalendarEntry(session: easy)))

        let test = session("5K test", on: 28, status: .completed, km: 8, kind: .tempo)
        let rated = CalendarEntry(session: test, runLog: run(test, on: 28, km: 8, rpe: 9))
        XCTAssertTrue(words.needsRating(rated), "The time of the test is still missing")
        goal.currentMeasuredAt = date(2026, 12, 28, hour: 10)
        XCTAssertFalse(words.needsRating(rated))
    }

    // MARK: How heavy a day is

    func testADayIsTimeTimesEffortComparedWithTheSixWeeksBefore() {
        // Every training day before it was 40 minutes at RPE 6.
        func level(minutes: Int, rpe: Int) -> Int? {
            let now = session("Now", on: 30, status: .planned, minutes: minutes, rpe: rpe)
            return make(normalWeeks() + [now]).day(today).intensity?.level
        }
        XCTAssertEqual(level(minutes: 20, rpe: 5), 1)
        XCTAssertEqual(level(minutes: 30, rpe: 6), 2)
        XCTAssertEqual(level(minutes: 40, rpe: 6), 3)
        XCTAssertEqual(level(minutes: 60, rpe: 4), 3, "Longer but easier is as heavy")
        XCTAssertEqual(level(minutes: 45, rpe: 8), 4)
        XCTAssertEqual(level(minutes: 90, rpe: 6), 5)
        XCTAssertNil(make(normalWeeks()).day(today).intensity, "A day without training has no score")
    }

    func testRunningAndStrengthOfADayCountTogether() {
        let run = session("Easy Run", on: 30, status: .planned, km: 5, minutes: 35, rpe: 4)
        let strength = session("Core", on: 30, status: .planned, minutes: 30, rpe: 7)
        XCTAssertEqual(make(normalWeeks() + [run]).day(today).intensity?.level, 2)
        XCTAssertEqual(make(normalWeeks() + [strength]).day(today).intensity?.level, 3)
        XCTAssertEqual(make(normalWeeks() + [run, strength]).day(today).intensity?.level, 4)
    }

    func testAfterTrainingYourOwnRatingAndTimeCount() {
        let easy = session("Easy Run", on: 29, status: .completed, km: 6, minutes: 42, rpe: 3)
        func level(_ log: RunLog?) -> Int? {
            make(normalWeeks() + [easy], runs: [log].compactMap { $0 }).day(date(2026, 12, 29)).intensity?.level
        }
        XCTAssertEqual(level(nil), 2, "As planned")
        XCTAssertEqual(level(run(easy, on: 29, km: 6, minutes: 40, rpe: 6)), 3, "It was harder than planned")
        XCTAssertEqual(level(run(easy, on: 29, km: 12, minutes: 80, rpe: 6)), 5, "And twice as long")
        XCTAssertEqual(level(run(easy, on: 29, km: 6, minutes: 42)), 2, "Not rated yet: the effort of the plan")

        let core = session("Core", on: 29, status: .completed, minutes: 40, rpe: 6)
        let hard = make(normalWeeks() + [core], strength: [log(core, rpe: 8)])
        XCTAssertEqual(hard.day(date(2026, 12, 29)).intensity?.level, 4)
    }

    func testTheSameTrainingWeighsLessTheMoreYouHaveDone() {
        func level(after minutes: Int) -> Int? {
            let now = session("Now", on: 30, status: .planned, minutes: 45, rpe: 6)
            return make(normalWeeks(minutes: minutes) + [now]).day(today).intensity?.level
        }
        XCTAssertEqual([20, 40, 65, 120].map(level(after:)), [5, 3, 2, 1])

        // What was missed made nobody fitter, and what is older than six weeks no longer counts.
        let now = session("Now", on: 30, status: .planned, minutes: 40, rpe: 6)
        let missed = (1...20).map { session("Missed", on: 30 - $0 * 2, status: .missed, minutes: 200, rpe: 9) }
        let longAgo = (43...70).map { session("Long ago", on: 30 - $0, status: .completed, minutes: 200, rpe: 9) }
        XCTAssertEqual(make(missed + longAgo + [now]).day(today).intensity?.level, 3)
        XCTAssertEqual(make([now]).day(today).intensity?.level, 3, "The very first day has something to compare with")
    }

    func testTheStepsSayWhatIsDoneAndWhatIsStillToCome() {
        let ran = session("Easy Run", on: 30, status: .completed, km: 6, minutes: 40, rpe: 4)
        let open = session("Core", on: 30, status: .planned, minutes: 40, rpe: 5)
        XCTAssertEqual(make(normalWeeks() + [ran, open]).day(today).intensity?.steps, [.done, .done, .open, .open])

        let missed = session("Core", on: 29, status: .missed, minutes: 40, rpe: 6)
        XCTAssertEqual(make(normalWeeks() + [missed]).day(date(2026, 12, 29)).intensity?.steps, [.missed, .missed, .missed], "What it would have been")
        let alsoRan = session("Easy Run", on: 29, status: .completed, km: 6, minutes: 45, rpe: 4)
        XCTAssertEqual(make(normalWeeks() + [missed, alsoRan]).day(date(2026, 12, 29)).intensity?.steps, [.done, .done], "Only what was done")
    }

    func testADayAlwaysHasAScoreWhenThereIsTraining() {
        // No time in the plan: from the sets, or else from the distance.
        let sets = session("Pull strength", on: 30, status: .planned, rpe: 6)
        let prescription = SetPrescription(sessionId: sets.id, blockId: UUID(), orderIndex: 0, exercise: .pullUp, sets: 20, targetReps: 10, restSeconds: 90, intensity: "")
        XCTAssertEqual(make(normalWeeks() + [sets], prescriptions: [prescription]).day(today).intensity?.level, 3)
        XCTAssertNotNil(make(normalWeeks() + [session("Core", on: 30, status: .completed)]).day(today).intensity)
        XCTAssertEqual(make(normalWeeks() + [session("Long Run", on: 30, status: .planned, km: 18, rpe: 5)]).day(today).intensity?.level, 5)
        // A run outside the plan that nobody rated counts as an easy one.
        XCTAssertEqual(make(normalWeeks(), runs: [run(nil, on: 30, km: 7, minutes: 45)]).day(today).intensity?.level, 2)
        XCTAssertEqual(make(normalWeeks(), runs: [run(nil, on: 30, km: 7, minutes: 45, rpe: 10)]).day(today).intensity?.level, 5)
    }

    func testWhatTheScoreMeans() {
        let ran = session("Easy Run", on: 30, status: .completed, km: 6, minutes: 40, rpe: 6)
        let missed = session("Core", on: 29, status: .missed, minutes: 90, rpe: 6)
        let words = CalendarWords(training: make(normalWeeks() + [ran, missed]))
        XCTAssertEqual(words.training.day(today).intensity.map(words.meaning(of:)), "a normal day for you")
        XCTAssertEqual(words.training.day(date(2026, 12, 29)).intensity.map(words.meaning(of:)), "missed")
        XCTAssertTrue(words.spokenText(words.training.day(today)).hasSuffix("Easy Run, done. Intensity 3 of 5"))
    }

    // MARK: The top of the month

    func testTheLineUnderTheNameOfTheMonth() {
        let easy = session("Easy Run", on: 8, status: .completed, km: 8)
        let training = make([
            easy, session("Hills", on: 9, status: .missed, km: 6), session("Core", on: 10, status: .completed),
            session("Pull strength", on: 30, status: .planned),
            session("Long Run", on: 33, status: .planned, km: 12), session("Core", on: 34, status: .planned)
        ], runs: [run(easy, on: 8, km: 8), run(nil, on: 13, km: 4)], race: RaceGoal(name: "5K", raceDate: date(2027, 2, 11)), planStart: today)
        let words = CalendarWords(training: training)
        XCTAssertEqual(words.summary(ofMonth: date(2026, 12, 1)), "12 km, 2 runs, 1 strength", "Only what was done")
        XCTAssertEqual(words.summary(ofMonth: date(2027, 1, 1)), "12 km, 1 run, 1 strength planned")
        // Nothing for an empty month: the text under its days says so already.
        XCTAssertEqual(words.summary(ofMonth: date(2027, 2, 1)), "")
        XCTAssertEqual(words.summary(ofMonth: date(2026, 11, 1)), "")
    }

    func testTheCountdownToTheNextTimedFiveK() {
        let goal = RaceGoal(name: "5K", raceDate: date(2028, 12, 23), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_725, createdAt: date(2026, 12, 23))
        func countdown(_ sessions: [WorkoutSession] = [], blockStart: Date, race: RaceGoal?) -> String? {
            CalendarWords(training: make(sessions, race: race, planStart: today)).countdown(blockStart: blockStart, longRunDay: .saturday)
        }
        // The fourth week of the block runs from 14 to 20 January, and the long run is on Saturday.
        let block = date(2026, 12, 24, hour: 15)
        XCTAssertEqual(countdown(blockStart: block, race: goal), "17 days to your first timed 5K")

        // Once the coach has planned it, the plan knows best.
        func test(on day: Int, _ status: SessionStatus = .planned) -> WorkoutSession { session("5K test", on: day, status: status, km: 8, kind: .tempo) }
        XCTAssertEqual(countdown([test(on: 33)], blockStart: block, race: goal), "3 days to your first timed 5K")
        XCTAssertEqual(countdown([test(on: 31)], blockStart: block, race: goal), "Tomorrow: your first timed 5K")
        XCTAssertEqual(countdown([test(on: 30)], blockStart: block, race: goal), "Today: your first timed 5K")
        // Its week is planned without one: then it is a week later.
        XCTAssertEqual(countdown(blockStart: date(2026, 12, 9), race: goal), "10 days to your first timed 5K")

        // Measured on 19 December: the next one ends the block of twelve weeks.
        goal.currentMeasuredAt = date(2026, 12, 19)
        XCTAssertEqual(countdown([test(on: 19, .completed)], blockStart: date(2026, 11, 28), race: goal), "45 days to your next timed 5K")

        // Any other race has its own day.
        let trail = RaceGoal(name: "Trail 50", raceDate: date(2027, 4, 11, hour: 9), distanceKm: 50)
        XCTAssertEqual(countdown(blockStart: block, race: trail), "102 days to Trail 50")
        trail.raceDate = date(2026, 12, 1)
        XCTAssertNil(countdown(blockStart: block, race: trail), "It is behind you")
        XCTAssertNil(countdown(blockStart: block, race: nil))
        XCTAssertNil(CalendarWords(training: make([], race: goal)).countdown(blockStart: block, longRunDay: .saturday), "Without a plan nothing is certain")
    }

    // MARK: Fixtures

    private func make(
        _ sessions: [WorkoutSession], prescriptions: [SetPrescription] = [], runs: [RunLog] = [], strength: [PerformanceLog] = [],
        race: RaceGoal? = nil, planStart: Date? = nil
    ) -> TrainingCalendar {
        TrainingCalendar(
            sessions: sessions, prescriptions: prescriptions, runLogs: runs, strengthLogs: strength, race: race, planStart: planStart,
            today: today.addingTimeInterval(9 * 3_600), calendar: calendar
        )
    }

    /// Every other day of the six weeks before 29 December: 40 minutes at RPE 6.
    private func normalWeeks(minutes: Int = 40) -> [WorkoutSession] {
        (1...20).map { session("Strength", on: 28 - $0 * 2, status: .completed, minutes: minutes, rpe: 6) }
    }

    private func date(_ year: Int, _ month: Int, _ day: Int, hour: Int = 0) -> Date {
        calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour))!
    }

    private func day(_ date: Date) -> Int { calendar.component(.day, from: date) }

    /// On a day of December 2026; 34 is 3 January.
    private func session(
        _ title: String, on day: Int, status: SessionStatus, km: Double = 0, kind: RunKind = .easy, minutes: Int = 0, rpe: Int = 0, effort: PlannedEffort? = nil
    ) -> WorkoutSession {
        let effort = effort ?? (rpe > 0 ? PlannedEffort(label: .fromRPE(rpe), targetRPE: rpe, targetRIR: 3, stimulus: .volume, reason: "Test.") : nil)
        return WorkoutSession(
            scheduledDate: date(2026, 12, day, hour: 7), title: title, weekIndex: 0, focus: .mixed, status: status, summary: "AI: Test.",
            plannedEffort: effort, estimatedDurationMinutes: minutes, discipline: km > 0 ? .running : .strength,
            runKind: km > 0 ? kind : nil, plannedDistanceKm: km
        )
    }

    private func run(
        _ session: WorkoutSession?, on day: Int, km: Double, minutes: Int = 0, pace: Int = 0, hr: Int = 0, rpe: Int = 0,
        activity: String = UUID().uuidString, source: RunLogSource = .garmin
    ) -> RunLog {
        RunLog(
            sessionId: session?.id ?? RunLog.unattachedSessionId, completedAt: date(2026, 12, day, hour: 8), distanceKm: km,
            movingSeconds: minutes * 60, averageHr: hr, averagePaceSecPerKm: pace, rpe: rpe, garminActivityId: activity, source: source
        )
    }

    private func log(_ session: WorkoutSession, rpe: Int, planned: Int = 0) -> PerformanceLog {
        PerformanceLog(
            sessionId: session.id, completedAt: session.scheduledDate, pullUps: 8, pushUps: 20, plankSeconds: 60,
            loggedPushUps: false, loggedPlankSeconds: false, rpe: rpe, plannedRPE: planned, painLevel: 0, fatigueLevel: 5, notes: ""
        )
    }
}
