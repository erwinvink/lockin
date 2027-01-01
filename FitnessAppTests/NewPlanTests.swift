import SwiftData
import SwiftUI
import XCTest
@testable import FitnessApp

/// "Start a new plan": history stays, the open plan goes, the coach gets the
/// new inputs and the block start.
@MainActor
final class NewPlanTests: XCTestCase {
    private let calendar = Calendar.current
    private var now: Date!
    private var queueDefaults: UserDefaults!
    private var queueSuiteName: String!

    override func setUp() {
        super.setUp()
        // Mid-morning, so "earlier today" and "later today" are both today.
        now = calendar.date(bySettingHour: 10, minute: 0, second: 0, of: Date())
        queueSuiteName = "NewPlanTests-\(UUID().uuidString)"
        queueDefaults = UserDefaults(suiteName: queueSuiteName)
    }

    override func tearDown() {
        queueDefaults.removePersistentDomain(forName: queueSuiteName)
        super.tearDown()
    }

    func testStartNewPlanKeepsHistoryAndReplacesTheOpenPlan() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let profile = profileFixture()
        modelContext.insert(profile)
        let rank = RankState(consistencyScore: 42, streak: 3, bestStreak: 5)
        modelContext.insert(rank)

        let completed = insertSession("Pull Capacity", day: -3, status: .completed, in: modelContext)
        let missed = insertSession("Mixed Session", day: -2, status: .missed, in: modelContext)
        let overdue = insertSession("Core Control", day: -1, status: .planned, in: modelContext)
        let doneToday = insertSession("Easy Run", day: 0, status: .completed, discipline: .running, in: modelContext)
        let openToday = insertSession("Push Volume", day: 0, status: .planned, in: modelContext)
        let pushedRun = insertSession("Long Run", day: 2, status: .planned, discipline: .running, garminWorkoutId: "garmin-123", in: modelContext)
        let unpushedRun = insertSession("Easy Run", day: 3, status: .planned, discipline: .running, in: modelContext)
        let futureStrength = insertSession("Pull Capacity", day: 4, status: .planned, in: modelContext)

        let log = PerformanceLog(sessionId: completed.id, completedAt: day(-3), pullUps: 8, pushUps: 28, plankSeconds: 95, rpe: 7, painLevel: 0, fatigueLevel: 5, notes: "Kept")
        modelContext.insert(log)
        modelContext.insert(RunLog(sessionId: doneToday.id, completedAt: day(0), distanceKm: 8, movingSeconds: 2_800))
        modelContext.insert(GarminDailySnapshot(date: calendar.startOfDay(for: now), sleepScore: 80))
        modelContext.insert(CoachChatMessage(role: .user, text: "How is my week?"))
        let plan = CoachPlan(weekStart: calendar.startOfDay(for: now), summary: "Old plan", source: .ai)
        modelContext.insert(plan)
        modelContext.insert(CoachDecision(planId: plan.id, rationale: "Old plan", safetyFlags: []))
        modelContext.insert(CoachVerdict(sourceLogId: log.id, headline: "Back on track", summary: "", latestChange: "", recommendation: "", shouldUpdatePlan: false, contextState: "building", safetyFlags: []))
        let raceGoal = RaceGoal(name: "Eiger Ultra 51K", raceDate: day(98), distanceKm: 51, elevationGainM: 3_100, baselineWeeklyKm: 35, longestRecentRunKm: 16.4)
        modelContext.insert(raceGoal)
        try modelContext.save()

        var inputs = PlanInputs(profile: profile, raceGoal: raceGoal, current: StrengthNumbers(pullUps: 8, pushUps: 28, plankSeconds: 95))
        inputs.goalPullUps = 30
        inputs.targetDate = day(200)
        inputs.trainingDays = [.monday, .thursday, .saturday]
        inputs.sessionMinutes = 45
        inputs.equipment = [.pullUpBar, .resistanceBand]
        inputs.painNotes = "  Left knee after long descents.  "
        inputs.raceName = "Lavaredo 80K"
        inputs.raceDate = day(140)
        inputs.raceDistanceKm = 80
        inputs.raceElevationGainM = 4_600
        inputs.runningDays = [.wednesday, .sunday]
        inputs.longRunDay = .saturday // not a running day: moves to Sunday

        let queue = GarminStaleWorkoutQueue(defaults: queueDefaults)
        let reset = try startNewPlan(with: inputs, profile: profile, in: modelContext, staleWorkoutQueue: queue, now: now)

        // The open plan from today on is gone, with its blocks and sets.
        let removedIds: Set<UUID> = [openToday.id, pushedRun.id, unpushedRun.id, futureStrength.id]
        XCTAssertEqual(reset.removedSessionCount, 4)
        let sessionIds = Set(try modelContext.fetch(FetchDescriptor<WorkoutSession>()).map(\.id))
        XCTAssertEqual(sessionIds, [completed.id, missed.id, overdue.id, doneToday.id])
        let blocks = try modelContext.fetch(FetchDescriptor<WorkoutBlock>())
        let prescriptions = try modelContext.fetch(FetchDescriptor<SetPrescription>())
        XCTAssertTrue(blocks.allSatisfy { !removedIds.contains($0.sessionId) })
        XCTAssertTrue(prescriptions.allSatisfy { !removedIds.contains($0.sessionId) })
        XCTAssertEqual(Set(blocks.map(\.sessionId)), [completed.id, missed.id, overdue.id, doneToday.id])
        XCTAssertEqual(Set(prescriptions.map(\.sessionId)), [completed.id, missed.id, overdue.id, doneToday.id])

        // Only the pushed watch workout needs deleting on Garmin.
        XCTAssertEqual(reset.stalePushedGarminIds, ["garmin-123"])
        XCTAssertEqual(queue.pending, ["garmin-123"])

        // History stays.
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<PerformanceLog>()).map(\.id), [log.id])
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<RunLog>()).count, 1)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<GarminDailySnapshot>()).count, 1)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<CoachChatMessage>()).map(\.text), ["How is my week?"])
        let ranks = try modelContext.fetch(FetchDescriptor<RankState>())
        XCTAssertEqual(ranks.map(\.consistencyScore), [42])
        XCTAssertEqual(ranks.map(\.bestStreak), [5])

        // The old plan, its decisions and the read that judged it are cleared.
        XCTAssertTrue(try modelContext.fetch(FetchDescriptor<CoachPlan>()).isEmpty)
        XCTAssertTrue(try modelContext.fetch(FetchDescriptor<CoachDecision>()).isEmpty)
        XCTAssertTrue(try modelContext.fetch(FetchDescriptor<CoachVerdict>()).isEmpty)

        // The profile carries the new inputs and a new block start.
        XCTAssertEqual(profile.baselinePullUps, 8)
        XCTAssertEqual(profile.baselinePushUps, 28)
        XCTAssertEqual(profile.baselinePlankSeconds, 95)
        XCTAssertEqual(profile.goalPullUps, 30)
        XCTAssertEqual(profile.targetDate, day(200))
        XCTAssertEqual(profile.trainingDays, [.monday, .thursday, .saturday])
        XCTAssertEqual(profile.weeklySessions, 3)
        XCTAssertEqual(profile.sessionMinutes, 45)
        XCTAssertEqual(profile.equipment, [.pullUpBar, .resistanceBand])
        XCTAssertEqual(profile.painNotes, "Left knee after long descents.")
        XCTAssertEqual(profile.runningDays, [.wednesday, .sunday])
        XCTAssertEqual(profile.longRunDay, .sunday)
        XCTAssertEqual(profile.planBlockStartedAt, now)

        // The race goal is edited in place; run-history baselines stay.
        let goals = try modelContext.fetch(FetchDescriptor<RaceGoal>())
        XCTAssertEqual(goals.map(\.id), [raceGoal.id])
        XCTAssertEqual(raceGoal.name, "Lavaredo 80K")
        XCTAssertEqual(raceGoal.day(), calendar.startOfDay(for: day(140)))
        XCTAssertEqual(raceGoal.distanceKm, 80)
        XCTAssertEqual(raceGoal.elevationGainM, 4_600)
        XCTAssertEqual(raceGoal.baselineWeeklyKm, 35)
        XCTAssertEqual(raceGoal.longestRecentRunKm, 16.4)
    }

    func testStartNewPlanWithoutARaceRemovesTheRaceGoal() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let profile = profileFixture()
        modelContext.insert(profile)
        let raceGoal = RaceGoal(name: "Eiger Ultra 51K", raceDate: day(98), distanceKm: 51)
        modelContext.insert(raceGoal)
        try modelContext.save()

        var inputs = PlanInputs(profile: profile, raceGoal: raceGoal, current: StrengthNumbers(pullUps: 5, pushUps: 20, plankSeconds: 60))
        inputs.isTrainingForRace = false
        let reset = try startNewPlan(with: inputs, profile: profile, in: modelContext, staleWorkoutQueue: GarminStaleWorkoutQueue(defaults: queueDefaults), now: now)

        XCTAssertEqual(reset, NewPlanReset(removedSessionCount: 0, stalePushedGarminIds: []))
        XCTAssertTrue(try modelContext.fetch(FetchDescriptor<RaceGoal>()).isEmpty)
        XCTAssertTrue(GarminStaleWorkoutQueue(defaults: queueDefaults).pending.isEmpty)
    }

    func testStartNewPlanAddsARaceGoalWhenThereWasNone() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let profile = profileFixture()
        profile.runningDays = []
        modelContext.insert(profile)
        try modelContext.save()

        var inputs = PlanInputs(profile: profile, raceGoal: nil, current: StrengthNumbers(pullUps: 5, pushUps: 20, plankSeconds: 60))
        XCTAssertFalse(inputs.isTrainingForRace)
        XCTAssertEqual(inputs.runningDays, [.tuesday, .thursday, .saturday])
        inputs.isTrainingForRace = true
        inputs.raceName = " Zugspitz Trail "
        inputs.raceDate = day(70)
        try startNewPlan(with: inputs, profile: profile, in: modelContext, staleWorkoutQueue: GarminStaleWorkoutQueue(defaults: queueDefaults), now: now)

        let goal = try XCTUnwrap(try modelContext.fetch(FetchDescriptor<RaceGoal>()).first)
        XCTAssertEqual(goal.name, "Zugspitz Trail")
        XCTAssertEqual(goal.day(), calendar.startOfDay(for: day(70)))
        XCTAssertEqual(goal.distanceKm, 5, "A new race starts as the 5K goal")
        XCTAssertEqual(goal.goalSeconds, 1_050)
        XCTAssertEqual(profile.runningDays, [.tuesday, .thursday, .saturday])
        XCTAssertEqual(profile.longRunDay, .saturday)
    }

    func testPlanBlockStartReadsAsCreationDateUntilANewPlanStarts() {
        let createdAt = day(-40)
        let profile = profileFixture(createdAt: createdAt)

        XCTAssertNil(profile.planBlockStartedAtRaw)
        XCTAssertEqual(profile.planBlockStartedAt, createdAt)

        profile.planBlockStartedAt = now
        XCTAssertEqual(profile.planBlockStartedAtRaw, now)
        XCTAssertEqual(profile.planBlockStartedAt, now)
    }

    func testPlanInputsPrefillFromProfileAndRaceGoal() {
        let profile = profileFixture()
        profile.sessionMinutes = 60
        let raceGoal = RaceGoal(name: "Eiger Ultra 51K", raceDate: day(98), distanceKm: 51.4, elevationGainM: 3_100)

        let inputs = PlanInputs(profile: profile, raceGoal: raceGoal, current: StrengthNumbers(pullUps: 8, pushUps: 28, plankSeconds: 95))

        XCTAssertEqual(inputs.pullUps, 8)
        XCTAssertEqual(inputs.pushUps, 28)
        XCTAssertEqual(inputs.plankSeconds, 95)
        XCTAssertEqual(inputs.goalPullUps, 50)
        XCTAssertEqual(inputs.targetDate, profile.targetDate)
        XCTAssertEqual(inputs.trainingDays, [.monday, .wednesday, .friday, .saturday])
        XCTAssertEqual(inputs.sessionMinutes, 60)
        XCTAssertEqual(inputs.equipment, [.pullUpBar, .yogaMat])
        XCTAssertEqual(inputs.painNotes, "Keep shoulders warm before pull work.")
        XCTAssertTrue(inputs.isTrainingForRace)
        XCTAssertEqual(inputs.raceName, "Eiger Ultra 51K")
        XCTAssertEqual(inputs.raceDistanceKm, 51)
        XCTAssertEqual(inputs.raceElevationGainM, 3_100)
        XCTAssertEqual(inputs.runningDays, [.tuesday, .thursday, .saturday])
        XCTAssertEqual(inputs.longRunDay, .saturday)
        XCTAssertNil(inputs.blockingReason)
        XCTAssertEqual(
            inputs.applyingStrengthNumbers(StrengthNumbers(pullUps: 1, pushUps: 2, plankSeconds: 3)).pullUps,
            1
        )
    }

    func testCoachRequestSendsPlanBlockStartAsLocalMidnight() throws {
        let profile = profileFixture(createdAt: day(-40))
        let blockStart = day(-9).addingTimeInterval(13 * 3_600)
        profile.planBlockStartedAt = blockStart

        let request = makeCoachRequest(profile: profile, modelID: "gpt-5-mini", logs: [], sessions: [], weekStart: calendar.startOfDay(for: now))
        let data = try JSONEncoder.coachEncoder.encode(request)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])

        let midnight = calendar.startOfDay(for: blockStart)
        XCTAssertEqual(request.planBlockStartedAt, midnight)
        XCTAssertEqual(object["planBlockStartedAt"] as? String, ISO8601DateFormatter().string(from: midnight))
        XCTAssertEqual(object["planBlockId"] as? String, profile.planBlockId)
        // Two plans can start on the same day.
        profile.planBlockStartedAt = blockStart.addingTimeInterval(60)
        XCTAssertNotEqual(profile.planBlockId, request.planBlockId)

        // A profile from before new plans existed counts from its creation.
        let legacy = profileFixture(createdAt: day(-40))
        let legacyRequest = makeCoachRequest(profile: legacy, modelID: "gpt-5-mini", logs: [], sessions: [])
        XCTAssertEqual(legacyRequest.planBlockStartedAt, calendar.startOfDay(for: day(-40)))
    }

    func testCoachProfileNotesCarryTheSessionLength() {
        let profile = profileFixture()
        XCTAssertEqual(coachProfileNotes(for: profile), "Keep shoulders warm before pull work.")

        profile.sessionMinutes = 45
        XCTAssertEqual(
            coachProfileNotes(for: profile),
            "Keep shoulders warm before pull work. Keep each strength session within 45 minutes."
        )
        XCTAssertEqual(
            makeCoachRequest(profile: profile, modelID: "gpt-5-mini", logs: [], sessions: []).profileNotes,
            "Keep shoulders warm before pull work. Keep each strength session within 45 minutes."
        )

        profile.painNotes = ""
        XCTAssertEqual(coachProfileNotes(for: profile), "Keep each strength session within 45 minutes.")
    }

    // MARK: Speed goal

    func testPastRaceMakesRoomForTheFiveKGoal() {
        let past = RaceGoal(name: "Trail 45K", raceDate: day(-54), distanceKm: 45, elevationGainM: 1_800, baselineWeeklyKm: 22)
        let numbers = StrengthNumbers(pullUps: 8, pushUps: 28, plankSeconds: 95)

        let inputs = PlanInputs(profile: profileFixture(), raceGoal: past, current: numbers, now: now)

        XCTAssertTrue(inputs.isTrainingForRace)
        XCTAssertEqual(inputs.raceDistanceKm, 5)
        XCTAssertEqual(inputs.raceElevationGainM, 0)
        XCTAssertEqual(inputs.raceGoalSeconds, 1_050)
        XCTAssertGreaterThan(inputs.raceDate, day(700))
        XCTAssertEqual(inputs.targetDate, inputs.raceDate)
        XCTAssertNil(inputs.blockingReason)

        // On race day itself the race still stands.
        let today = RaceGoal(name: "Trail 45K", raceDate: calendar.startOfDay(for: now), distanceKm: 45)
        XCTAssertEqual(PlanInputs(profile: profileFixture(), raceGoal: today, current: numbers, now: now).raceDistanceKm, 45)

        inputs.apply(to: past)
        XCTAssertEqual(past.distanceKm, 5)
        XCTAssertEqual(past.currentSeconds, 1_725)
        XCTAssertEqual(past.baselineWeeklyKm, 22, "Run history stays")
    }

    func testApplyingInputsKeepsAMeasuredTimeUntilItIsEdited() {
        let goal = RaceGoal(name: "5K", raceDate: day(300), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_500, currentMeasuredAt: day(-3))
        var inputs = PlanInputs(profile: profileFixture(), raceGoal: goal, current: StrengthNumbers(pullUps: 5, pushUps: 20, plankSeconds: 60))

        inputs.apply(to: goal)
        XCTAssertEqual(goal.currentMeasuredAt, day(-3))

        inputs.raceCurrentSeconds = 1_450
        inputs.apply(to: goal)
        XCTAssertEqual(goal.currentSeconds, 1_450)
        XCTAssertNil(goal.currentMeasuredAt)

        inputs.raceDistanceKm = 10
        XCTAssertNotNil(inputs.blockingReason, "17:30 can't be a 10K time")

        inputs.raceDistanceKm = 50
        XCTAssertNil(inputs.blockingReason)
        inputs.apply(to: goal)
        XCTAssertEqual(goal.goalSeconds, 0)
    }

    func testCoachRequestSendsTimesOnlyForSpeedGoals() throws {
        let measured = day(-3)
        let goal = RaceGoal(name: "5K", raceDate: day(300), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_500, currentMeasuredAt: measured)
        func raceGoal(_ goal: RaceGoal) throws -> [String: Any] {
            let request = makeCoachRequest(profile: profileFixture(), modelID: "gpt-5-mini", logs: [], sessions: [], raceGoal: goal)
            let object = try JSONSerialization.jsonObject(with: JSONEncoder.coachEncoder.encode(request)) as? [String: Any]
            return try XCTUnwrap((object?["running"] as? [String: Any])?["raceGoal"] as? [String: Any])
        }

        let speed = try raceGoal(goal)
        XCTAssertEqual(speed["goalSeconds"] as? Int, 1_050)
        XCTAssertEqual(speed["currentSeconds"] as? Int, 1_500)
        XCTAssertEqual(speed["currentMeasuredAt"] as? String, ISO8601DateFormatter().string(from: measured))

        goal.distanceKm = 50
        let ultra = try raceGoal(goal)
        XCTAssertNil(ultra["goalSeconds"])
        XCTAssertNil(ultra["currentSeconds"])
        XCTAssertNil(ultra["currentMeasuredAt"])
    }

    /// One list of steps: what the coach planned is what the app keeps, what
    /// the watch gets and what the coach reads back.
    func testARunHasTheSameStepsInTheAppOnTheWatchAndForTheCoach() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let json = """
        {"summary":"","safetyFlags":[],"sessions":[
        {"title":"5K effort","dayOffset":1,"kind":"intervals","purpose":"Speed","distanceKm":3.5,"durationMinutes":22,"elevationMeters":0,
        "target":{"type":"pace","low":300,"high":310},"zone":"Z4","notes":["Stay relaxed.","Stop when your form goes."],
        "steps":[{"kind":"warmup","meters":1500},{"kind":"work","meters":400},{"kind":"recover","meters":200},{"kind":"work","meters":400},{"kind":"cooldown","meters":1000}]},
        {"title":"Easy run with strides","dayOffset":2,"kind":"easy","purpose":"Base","distanceKm":3.6,"durationMinutes":25,"elevationMeters":0,
        "target":{"type":"pace","low":390,"high":430},"zone":"Zone 2","notes":[],
        "steps":[{"kind":"run","meters":2100},{"kind":"stride","meters":92,"seconds":20},{"kind":"recover","meters":192,"seconds":80},{"kind":"stride","meters":48,"seconds":20},{"kind":"run","meters":1168}]},
        {"title":"Easy","dayOffset":3,"kind":"easy","purpose":"Base","distanceKm":5,"durationMinutes":35,"elevationMeters":0,
        "target":{"type":"hr","low":130,"high":145},"zone":"Zone 2","notes":[]}]}
        """
        let week = try JSONDecoder().decode(RunningWeekResponse.self, from: Data(json.utf8))
        let planned = week.sessions.map(\.steps)
        XCTAssertEqual(planned[1]?.map(\.seconds), [nil, 20, 80, 20, nil])
        try persist(runningWeek: week, weekStart: now, in: modelContext)

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>(sortBy: [SortDescriptor(\.scheduledDate)]))
        XCTAssertEqual(sessions.map(\.runSteps), planned.map { $0 ?? [] })
        XCTAssertEqual(sessions.map(\.coachNotes), ["Stay relaxed.\nStop when your form goes.", "", ""])

        let onWatch = garminSyncWorkouts(from: sessions)
        XCTAssertEqual(onWatch.map(\.steps), planned)
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(onWatch[1])) as? [String: Any])
        let steps = try XCTUnwrap(sent["steps"] as? [[String: Any]])
        XCTAssertEqual(steps.map { $0["seconds"] as? Int }, [nil, 20, 80, 20, nil])

        let request = makeCoachRequest(profile: profileFixture(), modelID: "gpt-5-mini", logs: [], sessions: sessions)
        XCTAssertEqual(request.plannedSessions.map(\.steps), planned)
    }

    func testTheAppListsARunTheWayTheWatchWalksThroughIt() {
        func lines(_ kind: RunKind, _ steps: [RunStep], title: String = "Run", target: RunTargetType = .pace) -> [String] {
            let session = WorkoutSession(
                scheduledDate: now, title: title, weekIndex: 0, focus: .mixed, summary: "", discipline: .running,
                runKind: kind, runTargetType: target, runTargetLow: 150, runTargetHigh: 160, runSteps: steps
            )
            // The star marks the hard part, the one that stands out in the list.
            return runWorkoutLines(for: session, locale: Locale(identifier: "en_US"))
                .map { [$0.isHard ? "\($0.title)*" : $0.title, $0.amount, $0.detail].compactMap(\.self).joined(separator: " | ") }
        }
        func step(_ kind: String, _ meters: Int, _ seconds: Int? = nil) -> RunStep { RunStep(kind: kind, meters: meters, seconds: seconds) }

        // The estimated metres of the first stride differ; to the athlete they are the same.
        XCTAssertEqual(
            lines(.easy, [step("run", 2_100), step("stride", 92, 20), step("recover", 192, 80), step("stride", 48, 20), step("run", 700)]),
            ["Run | 2.1 km", "Strides* | 2 × 20 sec | Fast but relaxed. Easy jog 80 sec between.", "Run | 700 m"]
        )
        let fourHundreds = [step("work", 400), step("recover", 200), step("work", 400), step("recover", 200), step("work", 400)]
        XCTAssertEqual(
            lines(.intervals, [step("warmup", 1_500)] + fourHundreds + [step("cooldown", 1_000)]),
            ["Warm-up | 1.5 km", "Intervals* | 3 × 400 m | At target pace. Easy jog 200 m between.", "Cool-down | 1 km"]
        )
        XCTAssertEqual(
            lines(.hills, [step("warmup", 2_000), step("work", 250, 90), step("recover", 300, 120), step("work", 250, 90), step("cooldown", 1_000)], target: .hr)[1],
            "Hills* | 2 × 90 sec | At target heart rate. Easy jog 2 min between."
        )
        XCTAssertEqual(
            lines(.tempo, [step("warmup", 2_000), step("work", 4_000), step("recover", 1_000), step("work", 3_000), step("cooldown", 1_000)]),
            ["Warm-up | 2 km", "Tempo* | 4 km | At target pace", "Easy jog | 1 km", "Tempo* | 3 km | At target pace", "Cool-down | 1 km"]
        )
        XCTAssertEqual(lines(.intervals, [step("warmup", 2_000), step("work", 5_000), step("cooldown", 1_000)], title: "5K test")[1], "Test* | 5 km")
        XCTAssertEqual(lines(.easy, [step("run", 5_000)]), [], "The distance says it all")
        XCTAssertEqual(lines(.easy, []), [])
    }

    func testFiveKTestSetsTheCurrentTime() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let goal = RaceGoal(name: "5K", raceDate: day(300), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_725, createdAt: day(-30))
        modelContext.insert(goal)
        let test = insertSession("5K test", day: 0, status: .planned, discipline: .running, in: modelContext)

        try recordManualRun(
            RunLogEntry(distanceKm: 8, movingSeconds: 3_000, rpe: 9, howFelt: 3, notes: "", testSeconds: 1_600),
            for: test, in: modelContext, now: now
        )
        XCTAssertEqual(goal.currentSeconds, 1_600)
        XCTAssertEqual(goal.currentMeasuredAt, now)

        // Garmin completed an older test: rating it late changes nothing.
        let older = insertSession("5K test", day: -5, status: .completed, discipline: .running, in: modelContext)
        let olderLog = RunLog(sessionId: older.id, completedAt: day(-5), distanceKm: 8, movingSeconds: 3_100)
        modelContext.insert(olderLog)
        XCTAssertFalse(needsFiveKResult(session: older, runLog: olderLog, goal: goal))
        try rateRun(olderLog, rpe: 9, howFelt: 3, testSeconds: 1_700, session: older, in: modelContext)
        XCTAssertEqual(goal.currentSeconds, 1_600)

        // A 10K goal gets the equivalent time.
        goal.distanceKm = 10
        try applyFiveKResult(seconds: 1_500, ranAt: day(1), in: modelContext)
        XCTAssertEqual(goal.currentSeconds, 3_127, accuracy: 2)
    }

    /// The race goal only has the latest time, and the runs the coach gets go back ten weeks.
    func testEveryTimedFiveKStaysWithItsRunAndGoesToTheCoach() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let goal = RaceGoal(name: "5K", raceDate: day(300), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_725, createdAt: day(-200))
        modelContext.insert(goal)
        func timed5Ks() throws -> [CoachTimedFiveK]? {
            makeCoachRequest(
                profile: profileFixture(), modelID: "gpt-5-mini", logs: [], sessions: [], raceGoal: goal,
                runLogs: try modelContext.fetch(FetchDescriptor<RunLog>())
            ).running?.raceGoal.timed5Ks
        }
        XCTAssertNil(try timed5Ks(), "Nothing timed yet")

        let test = insertSession("5K test", day: 0, status: .planned, discipline: .running, in: modelContext)
        try recordManualRun(
            RunLogEntry(distanceKm: 8, movingSeconds: 3_000, rpe: 9, howFelt: 3, notes: "", testSeconds: 1_600),
            for: test, in: modelContext, now: now
        )
        // One of long ago that gets its time today. The goal keeps the latest.
        let older = insertSession("5K test", day: -120, status: .completed, discipline: .running, in: modelContext)
        let olderRun = RunLog(sessionId: older.id, completedAt: day(-120), distanceKm: 8, movingSeconds: 3_100)
        modelContext.insert(olderRun)
        try rateRun(olderRun, rpe: 9, howFelt: 3, testSeconds: 1_700, session: older, in: modelContext)
        XCTAssertEqual(goal.currentSeconds, 1_600)
        XCTAssertEqual(try timed5Ks(), [CoachTimedFiveK(date: day(-120), seconds: 1_700), CoachTimedFiveK(date: now, seconds: 1_600)])

        // Another rating is no new time.
        try rateRun(olderRun, rpe: 8, howFelt: 4, session: older, in: modelContext)
        XCTAssertEqual(try timed5Ks()?.count, 2)
        // Of no use for a race that is not about speed.
        goal.distanceKm = 50
        XCTAssertNil(try timed5Ks())
    }

    /// Until this version the time was on the race goal only, where the next test takes its place.
    func testATimedFiveKFromBeforeGetsItsTimeWhenTheAppOpens() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let goal = RaceGoal(name: "5K", raceDate: day(300), distanceKm: 5, goalSeconds: 1_050, currentSeconds: 1_600, createdAt: day(-30))
        modelContext.insert(goal)
        func run(_ title: String, at date: Date) -> RunLog {
            let session = insertSession(title, day: -3, status: .completed, discipline: .running, in: modelContext)
            let run = RunLog(sessionId: session.id, completedAt: date, distanceKm: 8, movingSeconds: 3_000)
            modelContext.insert(run)
            return run
        }
        let easy = run("Easy run", at: day(-3))
        // Logged by hand first: the watch gave the run another time that day.
        let test = run("5K test", at: day(-3).addingTimeInterval(1_800))

        keepFiveKTime(in: modelContext)
        XCTAssertEqual(test.testSeconds, 0, "An estimate belongs to no run")
        goal.currentMeasuredAt = day(-3)
        keepFiveKTime(in: modelContext)
        XCTAssertEqual([easy.testSeconds, test.testSeconds], [0, 1_600])
        XCTAssertFalse(modelContext.hasChanges)

        // A goal over 10 km has the equivalent time.
        test.testSeconds = 0
        goal.distanceKm = 10
        goal.currentSeconds = 3_127
        keepFiveKTime(in: modelContext)
        XCTAssertEqual(test.testSeconds, 1_500, accuracy: 1)
    }

    // MARK: Fixtures

    private func day(_ offset: Int) -> Date {
        calendar.date(byAdding: .day, value: offset, to: now) ?? now
    }

    private func profileFixture(createdAt: Date? = nil) -> UserProfile {
        let profile = UserProfile(
            createdAt: createdAt ?? day(-30),
            name: LockinCurrentUser.displayName,
            targetDate: day(365),
            weeklySessions: 4,
            trainingDays: [.monday, .wednesday, .friday, .saturday],
            equipment: [.pullUpBar, .yogaMat],
            baselinePullUps: 5,
            baselinePushUps: 20,
            baselinePlankSeconds: 60,
            painNotes: "Keep shoulders warm before pull work."
        )
        profile.runningDays = [.tuesday, .thursday, .saturday]
        profile.longRunDay = .saturday
        return profile
    }

    @discardableResult
    private func insertSession(
        _ title: String,
        day offset: Int,
        status: SessionStatus,
        discipline: Discipline = .strength,
        garminWorkoutId: String = "",
        in modelContext: ModelContext
    ) -> WorkoutSession {
        let session = WorkoutSession(
            scheduledDate: day(offset),
            title: title,
            weekIndex: 0,
            focus: .mixed,
            status: status,
            summary: "AI: \(title)",
            discipline: discipline,
            garminWorkoutId: garminWorkoutId
        )
        modelContext.insert(session)
        let block = WorkoutBlock(sessionId: session.id, orderIndex: 0, name: "Main", detail: title)
        modelContext.insert(block)
        modelContext.insert(SetPrescription(
            sessionId: session.id,
            blockId: block.id,
            orderIndex: 0,
            exercise: .pullUp,
            sets: 3,
            targetReps: 5,
            restSeconds: 90,
            intensity: "Moderate"
        ))
        return session
    }
}

/// The app stays in memory overnight: every screen must move to the new day.
@MainActor
final class CurrentDayTests: XCTestCase {
    private final class Clock {
        var now = Date()
        var shownDays: [Date] = []
    }

    private struct DayProbe: View {
        @Environment(\.currentDay) private var today
        let clock: Clock

        var body: some View {
            clock.shownDays.append(today)
            return Text(today, format: .dateTime.weekday(.wide))
        }
    }

    func testAScreenMovesToTheNewDayAtMidnight() throws {
        let calendar = Calendar.current
        let wednesday = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 23, hour: 21)))
        let thursday = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 24, hour: 7)))

        for notification in [Notification.Name.NSCalendarDayChanged, UIApplication.significantTimeChangeNotification] {
            let clock = Clock()
            clock.now = wednesday
            let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
            let window = UIWindow(windowScene: scene)
            window.rootViewController = UIHostingController(
                rootView: DayProbe(clock: clock).modifier(CurrentDayModifier(now: { clock.now }))
            )
            window.isHidden = false
            RunLoop.main.run(until: Date().addingTimeInterval(0.3))
            XCTAssertEqual(clock.shownDays.last, calendar.startOfDay(for: wednesday))

            clock.now = thursday
            NotificationCenter.default.post(name: notification, object: nil)
            RunLoop.main.run(until: Date().addingTimeInterval(0.3))
            XCTAssertEqual(clock.shownDays.last, calendar.startOfDay(for: thursday), "\(notification.rawValue)")
            window.isHidden = true
        }
    }

    func testDaysAreCountedFromTheGivenToday() throws {
        let calendar = Calendar.current
        let today = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 24)))
        let lastNight = today.addingTimeInterval(-60)
        XCTAssertFalse(isDay(lastNight, daysFrom: today))
        XCTAssertTrue(isDay(lastNight, daysFrom: today, offset: -1))
        XCTAssertTrue(isDay(today.addingTimeInterval(25 * 3600), daysFrom: today, offset: 1))
    }
}
