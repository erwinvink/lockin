import SwiftData
import XCTest
@testable import FitnessApp

@MainActor
final class PersistenceResetTests: XCTestCase {
    func testDefaultCurrentUserNamesNormalizeToErwinVink() throws {
        XCTAssertEqual(LockinCurrentUser.normalizedProfileName(""), "Erwin vink")
        XCTAssertEqual(LockinCurrentUser.normalizedProfileName("Athlete"), "Erwin vink")
        XCTAssertEqual(LockinCurrentUser.normalizedProfileName("Erwin"), "Erwin vink")
        XCTAssertEqual(LockinCurrentUser.normalizedProfileName("Edwin Fink"), "Erwin vink")
        XCTAssertEqual(LockinCurrentUser.normalizedProfileName("Custom Athlete"), "Custom Athlete")
    }

    func testEnsureCurrentUserProfileRenamesOnlyDefaultLocalProfile() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let profile = UserProfile(
            name: "Erwin",
            targetDate: Date(),
            weeklySessions: 4,
            equipment: [.pullUpBar],
            baselinePullUps: 5,
            baselinePushUps: 20,
            baselinePlankSeconds: 60
        )
        modelContext.insert(profile)
        try modelContext.save()

        ensureCurrentUserProfile(profile, in: modelContext)

        let stored = try XCTUnwrap(
            modelContext.fetch(FetchDescriptor<UserProfile>()).first { $0.id == profile.id }
        )
        XCTAssertEqual(stored.name, "Erwin vink")
    }

    func testWipeAllDataDeletesEveryModel() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext

        let profile = UserProfile(
            targetDate: Date(),
            weeklySessions: 4,
            equipment: [.pullUpBar, .yogaMat],
            baselinePullUps: 0,
            baselinePushUps: 0,
            baselinePlankSeconds: 0
        )
        let session = WorkoutSession(
            scheduledDate: Date(),
            title: "Reset test",
            weekIndex: 1,
            focus: .pull,
            summary: "Temporary"
        )
        let block = WorkoutBlock(sessionId: session.id, orderIndex: 0, name: "Main", detail: "Temporary")
        let prescription = SetPrescription(
            sessionId: session.id,
            blockId: block.id,
            orderIndex: 0,
            exercise: .pullUp,
            sets: 1,
            targetReps: 1,
            restSeconds: 30,
            intensity: "Easy"
        )
        let log = PerformanceLog(
            sessionId: session.id,
            pullUps: 0,
            pushUps: 0,
            plankSeconds: 0,
            rpe: 5,
            painLevel: 0,
            fatigueLevel: 5,
            notes: "Temporary"
        )
        let rank = RankState(consistencyScore: 10)
        let plan = CoachPlan(weekStart: Date(), summary: "Temporary", source: .rules, validationStatus: .accepted)
        let decision = CoachDecision(planId: plan.id, rationale: "Temporary", safetyFlags: ["temporary"])
        let verdict = CoachVerdict(
            sourceLogId: log.id,
            headline: "Temporary",
            summary: "Temporary",
            latestChange: "Temporary",
            recommendation: "Temporary",
            shouldUpdatePlan: false,
            contextState: "building",
            safetyFlags: ["temporary"]
        )

        modelContext.insert(profile)
        modelContext.insert(session)
        modelContext.insert(block)
        modelContext.insert(prescription)
        modelContext.insert(log)
        modelContext.insert(rank)
        modelContext.insert(plan)
        modelContext.insert(decision)
        modelContext.insert(verdict)
        try modelContext.save()

        try wipeAllData(in: modelContext)
        try modelContext.save()

        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<UserProfile>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<WorkoutSession>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<WorkoutBlock>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<SetPrescription>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<PerformanceLog>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<RankState>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<CoachPlan>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<CoachDecision>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<CoachVerdict>()).count, 0)
    }

    func testCoachChatHistoryPrunesToTheNewestMessages() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        for index in 0..<205 {
            modelContext.insert(CoachChatMessage(
                createdAt: start.addingTimeInterval(TimeInterval(index)),
                role: index.isMultiple(of: 2) ? .user : .coach,
                text: "Message \(index)"
            ))
        }
        try modelContext.save()

        try CoachChatHistory.prune(in: modelContext)

        let remaining = try modelContext.fetch(FetchDescriptor<CoachChatMessage>(sortBy: [SortDescriptor(\.createdAt)]))
        XCTAssertEqual(remaining.count, CoachChatHistory.maxStoredMessages)
        XCTAssertEqual(remaining.first?.text, "Message 5")
        XCTAssertEqual(remaining.last?.text, "Message 204")

        try CoachChatHistory.prune(in: modelContext)
        XCTAssertEqual(try modelContext.fetchCount(FetchDescriptor<CoachChatMessage>()), CoachChatHistory.maxStoredMessages)
    }

    func testClearingTheCoachChatKeepsTrainingData() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        modelContext.insert(CoachChatMessage(role: .user, text: "Am I working well?"))
        modelContext.insert(CoachChatMessage(role: .coach, text: "Yes.", followUpPrompts: ["What next?"], usedModel: false))
        modelContext.insert(WorkoutSession(scheduledDate: Date(), title: "Pull", weekIndex: 1, focus: .pull, summary: ""))
        try modelContext.save()

        try CoachChatHistory.clear(in: modelContext)

        XCTAssertEqual(try modelContext.fetchCount(FetchDescriptor<CoachChatMessage>()), 0)
        XCTAssertEqual(try modelContext.fetchCount(FetchDescriptor<WorkoutSession>()), 1)
    }

    func testCoachChatMessageKeepsFollowUpsAndQuickAnswerFlag() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let answer = CoachChatMessage(
            role: .coach,
            text: "Hold the plan.",
            evidence: ["Pain 4/10 on 21 Jun"],
            followUpPrompts: ["How hard should it feel?", "Can I run tomorrow?"],
            usedModel: false
        )
        modelContext.insert(answer)
        modelContext.insert(CoachChatMessage(role: .user, text: "Older question"))
        try modelContext.save()

        let stored = try XCTUnwrap(modelContext.fetch(FetchDescriptor<CoachChatMessage>()).first { $0.id == answer.id })
        XCTAssertEqual(stored.followUpPrompts, ["How hard should it feel?", "Can I run tomorrow?"])
        XCTAssertFalse(stored.usedModel)
        XCTAssertTrue(CoachChatMessage(role: .coach, text: "Legacy answer").usedModel)
        XCTAssertEqual(CoachChatMessage(role: .coach, text: "No suggestions").followUpPrompts, [])
    }

    func testRetryingAFailedQuestionResendsTheSameBubble() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        let first = CoachChatMessage(createdAt: start, role: .user, text: "Am I working well?")
        let firstAnswer = CoachChatMessage(createdAt: start.addingTimeInterval(1), role: .coach, text: "Yes, broadly.")
        let failed = CoachChatMessage(createdAt: start.addingTimeInterval(2), role: .user, text: "What about my knee?", status: .failed)
        let error = CoachChatMessage(createdAt: start.addingTimeInterval(3), role: .coach, text: "I could not reach coach chat right now.", status: .failed)
        [first, firstAnswer, failed, error].forEach { modelContext.insert($0) }
        try modelContext.save()

        // Failed pairs stay out of the turns sent with a new question.
        let next = CoachChatMessage(createdAt: start.addingTimeInterval(4), role: .user, text: "What should I do today?")
        XCTAssertEqual(
            CoachChatHistory.turns(from: [first, firstAnswer, failed, error], including: next).map(\.text),
            ["Am I working well?", "Yes, broadly.", "What should I do today?"]
        )

        let messages = try modelContext.fetch(FetchDescriptor<CoachChatMessage>(sortBy: [SortDescriptor(\.createdAt)]))
        CoachChatHistory.prepareRetry(of: failed, in: messages, modelContext: modelContext, now: start.addingTimeInterval(10))
        try modelContext.save()

        let afterRetry = try modelContext.fetch(FetchDescriptor<CoachChatMessage>(sortBy: [SortDescriptor(\.createdAt)]))
        XCTAssertEqual(afterRetry.map(\.text), ["Am I working well?", "Yes, broadly.", "What about my knee?"])
        XCTAssertEqual(afterRetry.last?.id, failed.id)
        XCTAssertEqual(afterRetry.last?.status, .sent)
        XCTAssertEqual(
            CoachChatHistory.turns(from: afterRetry, including: failed).map(\.text),
            ["Am I working well?", "Yes, broadly.", "What about my knee?"]
        )
    }

    func testPersistAIPlanReplacesOnlyFuturePlannedSessions() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let weekStart = calendar.startOfDay(for: Date())
        let futureDate = try XCTUnwrap(calendar.date(byAdding: .day, value: 2, to: weekStart))

        let planned = WorkoutSession(
            scheduledDate: futureDate,
            title: "Old planned",
            weekIndex: 0,
            focus: .pull,
            summary: "Should be replaced"
        )
        let plannedBlock = WorkoutBlock(sessionId: planned.id, orderIndex: 0, name: "Old", detail: "Old")
        let plannedPrescription = SetPrescription(
            sessionId: planned.id,
            blockId: plannedBlock.id,
            orderIndex: 0,
            exercise: .pullUp,
            sets: 1,
            targetReps: 1,
            restSeconds: 30,
            intensity: "Easy"
        )
        let completed = WorkoutSession(
            scheduledDate: futureDate,
            title: "Completed keeper",
            weekIndex: 0,
            focus: .push,
            status: .completed,
            summary: "Must survive"
        )
        let completedLog = PerformanceLog(
            sessionId: completed.id,
            pullUps: 5,
            pushUps: 20,
            plankSeconds: 60,
            rpe: 7,
            painLevel: 0,
            fatigueLevel: 5,
            notes: "History"
        )

        modelContext.insert(planned)
        modelContext.insert(plannedBlock)
        modelContext.insert(plannedPrescription)
        modelContext.insert(completed)
        modelContext.insert(completedLog)
        try modelContext.save()

        let aiPlan = CoachPlanResponse.balancedFixture().weeklyPlan(weekStart: weekStart)
        try persist(plan: aiPlan, in: modelContext, source: .ai, replacingFuturePlannedSessions: true)
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        let blocks = try modelContext.fetch(FetchDescriptor<WorkoutBlock>())
        let prescriptions = try modelContext.fetch(FetchDescriptor<SetPrescription>())

        XCTAssertFalse(sessions.contains { $0.id == planned.id })
        XCTAssertTrue(sessions.contains { $0.id == completed.id })
        XCTAssertEqual(sessions.filter { $0.summary.contains("AI:") }.count, 4)
        let firstAISession = try XCTUnwrap(sessions.first { $0.title == "Full-body base" })
        XCTAssertEqual(firstAISession.estimatedDurationMinutes, 40)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<PerformanceLog>()).count, 1)
        XCTAssertFalse(blocks.contains { $0.sessionId == planned.id })
        XCTAssertFalse(prescriptions.contains { $0.sessionId == planned.id })
    }

    func testPersistAIPlanKeepsTodayPlannedSessionBeforeTrainingIsDone() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: Date())

        let todayPlanned = WorkoutSession(
            scheduledDate: today,
            title: "Today planned",
            weekIndex: 0,
            focus: .pull,
            summary: "AI: Keep until the athlete has trained"
        )
        modelContext.insert(todayPlanned)
        try modelContext.save()

        let aiPlan = CoachPlanResponse.balancedFixture().weeklyPlan(weekStart: today)
        try persist(plan: aiPlan, in: modelContext, source: .ai, replacingFuturePlannedSessions: true)
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertTrue(sessions.contains { $0.id == todayPlanned.id })
    }

    func testDeleteNonAIPlannedSessionsKeepsAIAndHistory() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext

        let legacyPlanned = WorkoutSession(
            scheduledDate: Date(),
            title: "Legacy rules",
            weekIndex: 1,
            focus: .mixed,
            summary: "Rules-generated plan"
        )
        let legacyBlock = WorkoutBlock(sessionId: legacyPlanned.id, orderIndex: 0, name: "Legacy", detail: "Delete")
        let legacyPrescription = SetPrescription(
            sessionId: legacyPlanned.id,
            blockId: legacyBlock.id,
            orderIndex: 0,
            exercise: .pullUp,
            sets: 2,
            targetReps: 3,
            restSeconds: 60,
            intensity: "Moderate"
        )
        let aiPlanned = WorkoutSession(
            scheduledDate: Date(),
            title: "AI keeper",
            weekIndex: 1,
            focus: .pull,
            summary: "AI: Keep this session"
        )
        let completedLegacy = WorkoutSession(
            scheduledDate: Date(),
            title: "Completed history",
            weekIndex: 0,
            focus: .push,
            status: .completed,
            summary: "Rules-generated history"
        )

        modelContext.insert(legacyPlanned)
        modelContext.insert(legacyBlock)
        modelContext.insert(legacyPrescription)
        modelContext.insert(aiPlanned)
        modelContext.insert(completedLegacy)
        try modelContext.save()

        let deleted = try deleteNonAIPlannedSessions(from: [legacyPlanned, aiPlanned, completedLegacy], in: modelContext)

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        let blocks = try modelContext.fetch(FetchDescriptor<WorkoutBlock>())
        let prescriptions = try modelContext.fetch(FetchDescriptor<SetPrescription>())

        XCTAssertEqual(deleted, 1)
        XCTAssertFalse(sessions.contains { $0.id == legacyPlanned.id })
        XCTAssertTrue(sessions.contains { $0.id == aiPlanned.id })
        XCTAssertTrue(sessions.contains { $0.id == completedLegacy.id })
        XCTAssertFalse(blocks.contains { $0.sessionId == legacyPlanned.id })
        XCTAssertFalse(prescriptions.contains { $0.sessionId == legacyPlanned.id })
    }

    func testOverduePlannedSessionsAreAutomaticallyMarkedMissed() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 5, day: 22, hour: 12)))
        let today = calendar.startOfDay(for: now)
        let yesterday = try XCTUnwrap(calendar.date(byAdding: .day, value: -1, to: today))
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: today))
        let profile = UserProfile(
            targetDate: tomorrow,
            weeklySessions: 4,
            equipment: [.pullUpBar, .yogaMat],
            baselinePullUps: 3,
            baselinePushUps: 12,
            baselinePlankSeconds: 45
        )
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let overdue = WorkoutSession(scheduledDate: yesterday, title: "Past work", weekIndex: 1, focus: .pull, summary: "Past")
        let dueToday = WorkoutSession(scheduledDate: today, title: "Today work", weekIndex: 1, focus: .mixed, summary: "Today")
        let future = WorkoutSession(scheduledDate: tomorrow, title: "Future work", weekIndex: 1, focus: .push, summary: "Future")

        modelContext.insert(profile)
        modelContext.insert(rank)
        modelContext.insert(overdue)
        modelContext.insert(dueToday)
        modelContext.insert(future)
        try modelContext.save()

        let processed = try markOverduePlannedSessionsMissed(
            from: [future, overdue, dueToday],
            runLogs: [],
            logs: [],
            profile: profile,
            ranks: [rank],
            in: modelContext,
            now: now,
            calendar: calendar
        )

        XCTAssertEqual(processed, 1)
        XCTAssertEqual(overdue.status, .missed)
        XCTAssertEqual(dueToday.status, .planned)
        XCTAssertEqual(future.status, .planned)
        XCTAssertEqual(rank.penaltyPoints, TrainingEngine.missedSessionPenaltyPoints)
        XCTAssertEqual(rank.streak, 0)
        XCTAssertEqual(rank.consistencyScore, 18)
    }

    func testOverduePlannedRunningSessionIsMarkedMissedWithSameRankPenalty() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 12)))
        let today = calendar.startOfDay(for: now)
        // Past the one-day Garmin sync grace window, so the run is truly missed.
        let twoDaysAgo = try XCTUnwrap(calendar.date(byAdding: .day, value: -2, to: today))
        let profile = UserProfile(
            targetDate: now,
            weeklySessions: 4,
            equipment: [.pullUpBar, .yogaMat],
            baselinePullUps: 3,
            baselinePushUps: 12,
            baselinePlankSeconds: 45
        )
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let overdueRun = WorkoutSession(
            scheduledDate: twoDaysAgo,
            title: "Skipped easy run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Easy aerobic run",
            discipline: .running,
            runKind: .easy,
            plannedDistanceKm: 8
        )

        modelContext.insert(profile)
        modelContext.insert(rank)
        modelContext.insert(overdueRun)
        try modelContext.save()

        let processed = try markOverduePlannedSessionsMissed(
            from: [overdueRun],
            runLogs: [],
            logs: [],
            profile: profile,
            ranks: [rank],
            in: modelContext,
            now: now,
            calendar: calendar
        )

        XCTAssertEqual(processed, 1)
        XCTAssertEqual(overdueRun.status, .missed)
        XCTAssertEqual(rank.streak, 0)
        XCTAssertEqual(rank.penaltyPoints, TrainingEngine.missedSessionPenaltyPoints)
        XCTAssertEqual(rank.consistencyScore, 30 + TrainingEngine.missedSessionConsistencyDelta)
    }

    func testUnloggedRunningSessionGetsOneGraceDayBeforeMissed() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 12)))
        let today = calendar.startOfDay(for: now)
        let yesterday = try XCTUnwrap(calendar.date(byAdding: .day, value: -1, to: today))
        let twoDaysAgo = try XCTUnwrap(calendar.date(byAdding: .day, value: -2, to: today))
        let profile = UserProfile(
            targetDate: now,
            weeklySessions: 4,
            equipment: [.pullUpBar, .yogaMat],
            baselinePullUps: 3,
            baselinePushUps: 12,
            baselinePlankSeconds: 45
        )
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let yesterdayRun = plannedRunFixture(scheduledDate: yesterday, distanceKm: 8, title: "Yesterday run")
        let twoDaysAgoRun = plannedRunFixture(scheduledDate: twoDaysAgo, distanceKm: 10, title: "Two days ago run")
        let yesterdayStrength = WorkoutSession(
            scheduledDate: yesterday,
            title: "Yesterday strength",
            weekIndex: 0,
            focus: .pull,
            summary: "AI: Strength session"
        )

        modelContext.insert(profile)
        modelContext.insert(rank)
        modelContext.insert(yesterdayRun)
        modelContext.insert(twoDaysAgoRun)
        modelContext.insert(yesterdayStrength)
        try modelContext.save()

        let processed = try markOverduePlannedSessionsMissed(
            from: [yesterdayRun, twoDaysAgoRun, yesterdayStrength],
            runLogs: [],
            logs: [],
            profile: profile,
            ranks: [rank],
            in: modelContext,
            now: now,
            calendar: calendar
        )

        XCTAssertEqual(processed, 2)
        XCTAssertEqual(yesterdayRun.status, .planned, "An unlogged run keeps one grace day for the overnight Garmin sync")
        XCTAssertEqual(twoDaysAgoRun.status, .missed, "Past the grace day, an unlogged run is missed")
        XCTAssertEqual(yesterdayStrength.status, .missed, "Strength sessions are still missed at start of the next day")
    }

    func testSameDayGarminRunLogIsNotBlindlyMarkedMissed() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 12)))
        let today = calendar.startOfDay(for: now)
        let threeDaysAgo = try XCTUnwrap(calendar.date(byAdding: .day, value: -3, to: today))
        let profile = UserProfile(
            targetDate: now,
            weeklySessions: 4,
            equipment: [.pullUpBar, .yogaMat],
            baselinePullUps: 3,
            baselinePushUps: 12,
            baselinePlankSeconds: 45
        )
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let pendingLoggedRun = plannedRunFixture(scheduledDate: threeDaysAgo, distanceKm: 8, title: "Pending run")
        let confirmedLoggedRun = plannedRunFixture(scheduledDate: threeDaysAgo, distanceKm: 12, title: "Confirmed run")
        let pendingLog = RunLog(sessionId: pendingLoggedRun.id, completedAt: threeDaysAgo, distanceKm: 8.1, source: .garmin, needsConfirmation: true)
        let confirmedLog = RunLog(sessionId: confirmedLoggedRun.id, completedAt: threeDaysAgo, distanceKm: 12.2, source: .garmin, needsConfirmation: false)

        modelContext.insert(profile)
        modelContext.insert(rank)
        modelContext.insert(pendingLoggedRun)
        modelContext.insert(confirmedLoggedRun)
        modelContext.insert(pendingLog)
        modelContext.insert(confirmedLog)
        try modelContext.save()

        let processed = try markOverduePlannedSessionsMissed(
            from: [pendingLoggedRun, confirmedLoggedRun],
            runLogs: [pendingLog, confirmedLog],
            logs: [],
            profile: profile,
            ranks: [rank],
            in: modelContext,
            now: now,
            calendar: calendar
        )

        XCTAssertEqual(processed, 0)
        XCTAssertEqual(pendingLoggedRun.status, .planned, "Foreground reconciliation owns the transition; the missed sweep must not penalize real Garmin history")
        XCTAssertEqual(confirmedLoggedRun.status, .planned, "A same-day Garmin log shields the session from the blind missed sweep")
        XCTAssertEqual(rank.penaltyPoints, 0)
        XCTAssertEqual(rank.consistencyScore, 30)
        XCTAssertEqual(rank.streak, 4)
    }

    func testReconcileAttachedGarminRunLogMarksLegacyPlannedRunPartialExactlyOnce() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 27, hour: 8)))
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let plannedRun = plannedRunFixture(
            scheduledDate: calendar.startOfDay(for: runDay),
            distanceKm: 15,
            title: "Saturday long hilly aerobic run"
        )
        let legacyLog = RunLog(
            sessionId: plannedRun.id,
            completedAt: runDay,
            distanceKm: 8.65,
            movingSeconds: 3_601,
            garminActivityId: "23392909489",
            source: .garmin,
            needsConfirmation: true
        )
        modelContext.insert(rank)
        modelContext.insert(plannedRun)
        modelContext.insert(legacyLog)
        try modelContext.save()

        let first = try reconcileAttachedGarminRunLogs(
            sessions: [plannedRun],
            runLogs: [legacyLog],
            ranks: [rank],
            in: modelContext,
            calendar: calendar
        )
        let second = try reconcileAttachedGarminRunLogs(
            sessions: [plannedRun],
            runLogs: [legacyLog],
            ranks: [rank],
            in: modelContext,
            calendar: calendar
        )

        XCTAssertEqual(first.partialRuns, 1)
        XCTAssertEqual(first.changedCount, 1)
        XCTAssertEqual(second.changedCount, 0, "A reconciled session must not be scored twice on the next foreground refresh")
        XCTAssertEqual(plannedRun.status, .partial)
        XCTAssertEqual(plannedRun.scoreImpact, 6)
        XCTAssertEqual(legacyLog.sessionId, plannedRun.id)
        XCTAssertFalse(legacyLog.needsConfirmation)
        XCTAssertEqual(rank.consistencyScore, 36)
        XCTAssertEqual(rank.streak, 4)
    }

    func testReconcileAttachedGarminRunLogsRequiresExactSessionAndCalendarDay() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 27, hour: 8)))
        let nextDay = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: runDay))
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 15)
        let anotherSessionLog = RunLog(
            sessionId: UUID(),
            completedAt: runDay,
            distanceKm: 15,
            garminActivityId: "different-session",
            source: .garmin,
            needsConfirmation: true
        )
        let wrongDayLog = RunLog(
            sessionId: plannedRun.id,
            completedAt: nextDay,
            distanceKm: 15,
            garminActivityId: "wrong-day",
            source: .garmin,
            needsConfirmation: true
        )
        modelContext.insert(rank)
        modelContext.insert(plannedRun)
        modelContext.insert(anotherSessionLog)
        modelContext.insert(wrongDayLog)
        try modelContext.save()

        let result = try reconcileAttachedGarminRunLogs(
            sessions: [plannedRun],
            runLogs: [anotherSessionLog, wrongDayLog],
            ranks: [rank],
            in: modelContext,
            calendar: calendar
        )

        XCTAssertEqual(result.changedCount, 0)
        XCTAssertEqual(plannedRun.status, .planned)
        XCTAssertTrue(anotherSessionLog.needsConfirmation)
        XCTAssertTrue(wrongDayLog.needsConfirmation)
        XCTAssertEqual(rank.consistencyScore, 30)
    }

    func testWrongDayGarminLogDoesNotShieldOverduePlannedRun() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 12)))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 7, hour: 8)))
        let nextDay = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: runDay))
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 15)
        let wrongDayLog = RunLog(
            sessionId: plannedRun.id,
            completedAt: nextDay,
            distanceKm: 15,
            garminActivityId: "wrong-day",
            source: .garmin,
            needsConfirmation: true
        )

        let overdue = overduePlannedSessions(
            from: [plannedRun],
            runLogs: [wrongDayLog],
            now: now,
            calendar: calendar
        )

        XCTAssertEqual(overdue.map(\.id), [plannedRun.id])
    }

    func testReconcileAttachedTinyGarminRunDetachesItSoOldPlanCanBecomeMissed() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 12)))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 7, hour: 8)))
        let profile = UserProfile(targetDate: now, weeklySessions: 4, equipment: [.pullUpBar], baselinePullUps: 3, baselinePushUps: 12, baselinePlankSeconds: 45)
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 15)
        let tinyLog = RunLog(
            sessionId: plannedRun.id,
            completedAt: runDay,
            distanceKm: 2,
            garminActivityId: "tiny-legacy-run",
            source: .garmin,
            needsConfirmation: true
        )
        modelContext.insert(profile)
        modelContext.insert(rank)
        modelContext.insert(plannedRun)
        modelContext.insert(tinyLog)
        try modelContext.save()

        let reconciliation = try reconcileAttachedGarminRunLogs(
            sessions: [plannedRun],
            runLogs: [tinyLog],
            ranks: [rank],
            in: modelContext,
            calendar: calendar
        )
        let missed = try markOverduePlannedSessionsMissed(
            from: [plannedRun],
            runLogs: [tinyLog],
            logs: [],
            profile: profile,
            ranks: [rank],
            in: modelContext,
            now: now,
            calendar: calendar
        )

        XCTAssertEqual(reconciliation.detachedLogs, 1)
        XCTAssertEqual(tinyLog.sessionId, RunLog.unattachedSessionId)
        XCTAssertFalse(tinyLog.needsConfirmation)
        XCTAssertEqual(missed, 1)
        XCTAssertEqual(plannedRun.status, .missed)
    }

    func testLegacyManualRunLogDoesNotBlockGarminSourceOfTruth() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 12)))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 9)))
        let profile = UserProfile(
            targetDate: now,
            weeklySessions: 4,
            equipment: [.pullUpBar, .yogaMat],
            baselinePullUps: 3,
            baselinePushUps: 12,
            baselinePlankSeconds: 45
        )
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        let manualLog = RunLog(
            sessionId: plannedRun.id,
            completedAt: runDay,
            distanceKm: 12,
            garminActivityId: "",
            source: .manual,
            needsConfirmation: false
        )
        modelContext.insert(profile)
        modelContext.insert(rank)
        modelContext.insert(plannedRun)
        modelContext.insert(manualLog)
        try modelContext.save()

        let processed = try markOverduePlannedSessionsMissed(
            from: [plannedRun],
            runLogs: [manualLog],
            logs: [],
            profile: profile,
            ranks: [rank],
            in: modelContext,
            now: now,
            calendar: calendar
        )
        XCTAssertEqual(processed, 1, "Legacy manual rows do not satisfy Garmin-owned run completion")
        XCTAssertEqual(plannedRun.status, .missed)

        let matched = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-08 07:01:33")],
            sessions: [plannedRun],
            existingRunLogs: [manualLog],
            in: modelContext,
            calendar: calendar
        )

        XCTAssertEqual(matched.completedRuns, 1)
        XCTAssertEqual(plannedRun.status, .completed)
        let garminLog = try XCTUnwrap(modelContext.fetch(FetchDescriptor<RunLog>()).first { $0.source == .garmin })
        XCTAssertEqual(garminLog.sessionId, plannedRun.id)
        XCTAssertEqual(garminLog.garminActivityId, "19519498613")
    }

    func testMatchGarminActivitiesMatchesMissedRunningSessionOnSameDay() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 9)))
        let missedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        missedRun.status = .missed
        modelContext.insert(missedRun)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-08 07:01:33")],
            sessions: [missedRun],
            existingRunLogs: [],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(matched.completedRuns, 1, "A late sync still completes a session the missed sweep already processed")
        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        XCTAssertEqual(logs.count, 1)
        let log = try XCTUnwrap(logs.first)
        XCTAssertEqual(log.sessionId, missedRun.id)
        XCTAssertFalse(log.needsConfirmation)
        XCTAssertEqual(missedRun.status, .completed, "Garmin matching, not feedback, completes the session")
    }

    func testGarminCompletionOnMissedSessionRefundsMissAndScoresNormally() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        // Monday-run-synced-on-Wednesday trace: the sweep marks Monday's run
        // missed, the late Garmin sync completes it and refunds the miss.
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 8)))
        let monday = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 18)))
        let profile = UserProfile(
            targetDate: now,
            weeklySessions: 4,
            equipment: [.pullUpBar, .yogaMat],
            baselinePullUps: 3,
            baselinePushUps: 12,
            baselinePlankSeconds: 45
        )
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let mondayRun = plannedRunFixture(scheduledDate: monday, distanceKm: 12, title: "Monday easy run")
        modelContext.insert(profile)
        modelContext.insert(rank)
        modelContext.insert(mondayRun)
        try modelContext.save()

        let processed = try markOverduePlannedSessionsMissed(
            from: [mondayRun],
            runLogs: [],
            logs: [],
            profile: profile,
            ranks: [rank],
            in: modelContext,
            now: now,
            calendar: calendar
        )
        XCTAssertEqual(processed, 1)
        XCTAssertEqual(mondayRun.status, .missed)
        XCTAssertEqual(rank.penaltyPoints, TrainingEngine.missedSessionPenaltyPoints)
        XCTAssertEqual(rank.consistencyScore, 18)
        XCTAssertEqual(rank.streak, 0)

        let matched = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-08 18:05:00")],
            sessions: [mondayRun],
            existingRunLogs: [],
            in: modelContext,
            calendar: calendar
        )
        XCTAssertEqual(matched.completedRuns, 1)
        let log = try XCTUnwrap(modelContext.fetch(FetchDescriptor<RunLog>()).first)

        XCTAssertEqual(mondayRun.status, .completed)
        XCTAssertFalse(log.needsConfirmation)
        XCTAssertEqual(log.rpe, 0)
        XCTAssertNil(log.ratedFeel)
        XCTAssertEqual(rank.penaltyPoints, 0, "The miss penalty is refunded exactly")
        XCTAssertEqual(rank.consistencyScore, 40, "Refund restores 30, then normal completion adds 10")
        XCTAssertEqual(rank.streak, 1, "Streak history is not rewritten; completion adds one from the reset")
        XCTAssertEqual(rank.bestStreak, 4)
        XCTAssertEqual(mondayRun.scoreImpact, 10)
    }

    func testGarminCompletionOnPlannedSessionScoresImmediately() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 9)))
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        let pendingLog = RunLog(
            sessionId: plannedRun.id,
            completedAt: runDay,
            distanceKm: 12.2,
            garminActivityId: "555",
            source: .garmin,
            needsConfirmation: true
        )
        modelContext.insert(rank)
        modelContext.insert(plannedRun)
        modelContext.insert(pendingLog)
        try modelContext.save()

        try completeRunFromGarmin(session: plannedRun, log: pendingLog, ranks: [rank], in: modelContext)

        XCTAssertEqual(plannedRun.status, .completed)
        XCTAssertFalse(pendingLog.needsConfirmation)
        XCTAssertEqual(pendingLog.rpe, 0)
        XCTAssertNil(pendingLog.ratedFeel)
        XCTAssertEqual(rank.penaltyPoints, 0)
        XCTAssertEqual(rank.consistencyScore, 40, "Garmin completion earns base completion credit immediately")
        XCTAssertEqual(rank.streak, 5)
        XCTAssertEqual(rank.bestStreak, 5)
        XCTAssertEqual(plannedRun.scoreImpact, 10)
    }

    func testGarminCompletionOnShortPlannedRunMarksPartial() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 17, hour: 9)))
        let rank = RankState(consistencyScore: 30, streak: 4, bestStreak: 4)
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        let shortLog = RunLog(
            sessionId: plannedRun.id,
            completedAt: runDay,
            distanceKm: 5.0,
            movingSeconds: 1_761,
            garminActivityId: "23279129314",
            source: .garmin,
            needsConfirmation: true
        )
        modelContext.insert(rank)
        modelContext.insert(plannedRun)
        modelContext.insert(shortLog)
        try modelContext.save()

        let status = try completeRunFromGarmin(session: plannedRun, log: shortLog, ranks: [rank], in: modelContext)

        XCTAssertEqual(status, .partial)
        XCTAssertEqual(plannedRun.status, .partial)
        XCTAssertFalse(shortLog.needsConfirmation)
        XCTAssertEqual(rank.penaltyPoints, 0)
        XCTAssertEqual(rank.consistencyScore, 34, "A 42% run gets partial credit, not full completion credit")
        XCTAssertEqual(rank.streak, 4, "Partial keeps the existing streak alive but does not increment it")
        XCTAssertEqual(rank.bestStreak, 4)
        XCTAssertEqual(plannedRun.scoreImpact, 4)
    }

    func testWipeAllDataDeletesRunningModels() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext

        let raceGoal = RaceGoal(
            name: "Temporary 100K",
            raceDate: Date(),
            distanceKm: 100,
            elevationGainM: 4500,
            baselineWeeklyKm: 40,
            longestRecentRunKm: 25
        )
        let runLog = RunLog(
            sessionId: UUID(),
            distanceKm: 12.5,
            movingSeconds: 4200,
            elevationGainM: 180,
            averageHr: 152,
            averagePaceSecPerKm: 336,
            rpe: 6,
            feelScore: 4,
            notes: "Temporary"
        )
        let snapshot = GarminDailySnapshot(
            date: Calendar.current.startOfDay(for: Date()),
            sleepScore: 82,
            sleepSeconds: 27000,
            hrvStatus: "balanced",
            hrvMs: 52,
            bodyBattery: 70,
            trainingReadiness: 65,
            restingHr: 48
        )

        modelContext.insert(raceGoal)
        modelContext.insert(runLog)
        modelContext.insert(snapshot)
        try modelContext.save()

        try wipeAllData(in: modelContext)
        try modelContext.save()

        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<RaceGoal>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<RunLog>()).count, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<GarminDailySnapshot>()).count, 0)
    }

    func testDefaultWorkoutSessionDisciplineIsStrength() throws {
        let session = WorkoutSession(
            scheduledDate: Date(),
            title: "Strength default",
            weekIndex: 1,
            focus: .pull,
            summary: "No discipline specified"
        )

        XCTAssertEqual(session.discipline, .strength)
        XCTAssertFalse(session.isRun)
        XCTAssertNil(session.runKind)
    }

    func testRunningSessionRoundTripsRunFields() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext

        let session = WorkoutSession(
            scheduledDate: Date(),
            title: "Long run",
            weekIndex: 1,
            focus: .mixed,
            summary: "Aerobic endurance",
            discipline: .running,
            runKind: .long,
            plannedDistanceKm: 28.5,
            plannedElevationM: 950,
            runTargetType: .pace,
            runTargetLow: 315,
            runTargetHigh: 345,
            runZone: "Z2"
        )
        modelContext.insert(session)
        try modelContext.save()

        let fetched = try XCTUnwrap(
            modelContext.fetch(FetchDescriptor<WorkoutSession>()).first { $0.id == session.id }
        )
        XCTAssertEqual(fetched.discipline, .running)
        XCTAssertTrue(fetched.isRun)
        XCTAssertEqual(fetched.runKind, .long)
        XCTAssertEqual(fetched.plannedDistanceKm, 28.5)
        XCTAssertEqual(fetched.plannedElevationM, 950)
        XCTAssertEqual(fetched.runTargetTypeRaw, RunTargetType.pace.rawValue)
        XCTAssertEqual(fetched.runTargetType, .pace)
        XCTAssertEqual(fetched.runTargetLow, 315)
        XCTAssertEqual(fetched.runTargetHigh, 345)
        XCTAssertEqual(fetched.runZone, "Z2")
    }

    func testPersistRunningWeekCreatesRunningSessions() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let weekStart = Date()
        let week = RunningWeekResponse.ultraFixture()

        try persist(runningWeek: week, weekStart: weekStart, in: modelContext)
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertEqual(sessions.count, week.sessions.count)

        for run in week.sessions {
            let session = try XCTUnwrap(sessions.first { $0.title == run.title })
            let expectedDate = try XCTUnwrap(
                calendar.date(byAdding: .day, value: run.dayOffset, to: calendar.startOfDay(for: weekStart))
            )
            XCTAssertEqual(session.discipline, .running)
            XCTAssertTrue(session.isRun)
            XCTAssertEqual(session.status, .planned)
            XCTAssertEqual(session.scheduledDate, expectedDate)
            XCTAssertNotNil(session.runKind)
            XCTAssertEqual(session.runKind, RunKind(rawValue: run.kind))
            XCTAssertEqual(session.plannedDistanceKm, run.distanceKm)
            XCTAssertEqual(session.plannedElevationM, run.elevationMeters)
            XCTAssertNotNil(session.runTargetType)
            XCTAssertEqual(session.runTargetType, RunTargetType(rawValue: run.target.type))
            XCTAssertEqual(session.runTargetLow, run.target.low)
            XCTAssertEqual(session.runTargetHigh, run.target.high)
            XCTAssertEqual(session.runZone, run.zone)
            XCTAssertTrue(session.summary.hasPrefix("AI: "))
            XCTAssertEqual(session.summary, "AI: \(run.purpose)")
            XCTAssertEqual(session.estimatedDurationMinutes, run.durationMinutes)
        }
    }

    func testPersistRunningWeekReplacesOnlyFuturePlannedRunningSessions() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: Date())
        let weekStart = try XCTUnwrap(calendar.date(byAdding: .day, value: -3, to: today))
        let yesterday = try XCTUnwrap(calendar.date(byAdding: .day, value: -1, to: today))
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: today))

        let overduePlannedRun = WorkoutSession(
            scheduledDate: yesterday,
            title: "Overdue run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Overdue easy run",
            discipline: .running,
            runKind: .easy
        )
        let completedTodayRun = WorkoutSession(
            scheduledDate: today,
            title: "Completed today run",
            weekIndex: 0,
            focus: .mixed,
            status: .completed,
            summary: "AI: Logged easy run",
            discipline: .running,
            runKind: .easy
        )
        let futurePlannedRun = WorkoutSession(
            scheduledDate: tomorrow,
            title: "Stale future run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Stale future run",
            discipline: .running,
            runKind: .long
        )
        let futurePlannedStrength = WorkoutSession(
            scheduledDate: tomorrow,
            title: "Strength keeper",
            weekIndex: 0,
            focus: .pull,
            summary: "AI: Strength session"
        )

        modelContext.insert(overduePlannedRun)
        modelContext.insert(completedTodayRun)
        modelContext.insert(futurePlannedRun)
        modelContext.insert(futurePlannedStrength)
        try modelContext.save()

        let week = RunningWeekResponse.ultraFixture()
        try persist(runningWeek: week, weekStart: weekStart, in: modelContext, replacingFuturePlannedSessions: true)
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertTrue(sessions.contains { $0.id == overduePlannedRun.id }, "Planned sessions before today are locked history")
        XCTAssertTrue(sessions.contains { $0.id == completedTodayRun.id }, "Completed sessions must never be deleted")
        XCTAssertFalse(sessions.contains { $0.id == futurePlannedRun.id }, "Future planned running sessions are replaced")
        XCTAssertTrue(sessions.contains { $0.id == futurePlannedStrength.id }, "Running re-persist must not delete strength sessions")
        let refreshedRunTitles = Set(sessions.filter { ["Easy aerobic run", "Hill strides", "Hilly long run"].contains($0.title) }.map(\.title))
        XCTAssertEqual(refreshedRunTitles, ["Hilly long run"], "Refreshes must not add newly generated sessions for today or earlier")
        XCTAssertEqual(sessions.count, 4, "Exactly one stale future session should be replaced by one future generated run")
    }

    func testPersistStrengthPlanKeepsPlannedRunningSessions() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let weekStart = calendar.startOfDay(for: Date())
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: weekStart))

        let plannedRun = WorkoutSession(
            scheduledDate: tomorrow,
            title: "Run keeper",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Easy aerobic run",
            discipline: .running,
            runKind: .easy
        )
        let plannedStrength = WorkoutSession(
            scheduledDate: tomorrow,
            title: "Stale strength",
            weekIndex: 0,
            focus: .pull,
            summary: "AI: Stale strength session"
        )
        modelContext.insert(plannedRun)
        modelContext.insert(plannedStrength)
        try modelContext.save()

        let aiPlan = CoachPlanResponse.balancedFixture().weeklyPlan(weekStart: weekStart)
        try persist(plan: aiPlan, in: modelContext, source: .ai, replacingFuturePlannedSessions: true)
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertTrue(sessions.contains { $0.id == plannedRun.id }, "Strength re-persist must not delete planned running sessions")
        XCTAssertFalse(sessions.contains { $0.id == plannedStrength.id }, "Future planned strength sessions are replaced")
    }

    func testPersistStrengthPlanKeepsPlannedSessionScheduledToday() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let weekStart = calendar.startOfDay(for: Date())

        let plannedToday = WorkoutSession(
            scheduledDate: weekStart,
            title: "Today strength keeper",
            weekIndex: 0,
            focus: .pull,
            summary: "AI: Today strength session"
        )
        modelContext.insert(plannedToday)
        try modelContext.save()

        let aiPlan = CoachPlanResponse.balancedFixture().weeklyPlan(weekStart: weekStart)
        try persist(plan: aiPlan, in: modelContext, source: .ai, replacingFuturePlannedSessions: true)
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertTrue(sessions.contains { $0.id == plannedToday.id }, "A planned session scheduled today is locked and must survive a replan")
    }

    func testPersistStrengthPlanDoesNotAddGeneratedSessionScheduledTodayDuringRefresh() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: Date())
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: today))
        let block = WorkoutBlockPlan(
            name: "AI Coach Plan",
            detail: "Keep the refresh future-only.",
            sets: [
                ExerciseSetPlan(
                    exercise: .pullUp,
                    sets: 3,
                    reps: 3,
                    seconds: 0,
                    restSeconds: 90,
                    intensity: "Moderate"
                )
            ]
        )
        let plan = WeeklyPlan(
            weekStart: today,
            weekIndex: 0,
            sessions: [
                TrainingSessionPlan(date: today, title: "Generated today strength", focus: .mixed, weekIndex: 0, summary: "AI: Today should stay locked.", blocks: [block]),
                TrainingSessionPlan(date: tomorrow, title: "Generated tomorrow strength", focus: .mixed, weekIndex: 0, summary: "AI: Future work is allowed.", blocks: [block])
            ],
            summary: "Refresh plan",
            shouldTest: false
        )

        try persist(plan: plan, in: modelContext, source: .ai, replacingFuturePlannedSessions: true)
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertFalse(sessions.contains { $0.title == "Generated today strength" })
        XCTAssertTrue(sessions.contains { $0.title == "Generated tomorrow strength" })
    }

    func testPersistRunningWeekKeepsPlannedRunningSessionScheduledToday() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let weekStart = calendar.startOfDay(for: Date())
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: weekStart))

        let plannedTodayRun = WorkoutSession(
            scheduledDate: weekStart,
            title: "Today run keeper",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Today easy run",
            discipline: .running,
            runKind: .easy
        )
        let plannedTomorrowRun = WorkoutSession(
            scheduledDate: tomorrow,
            title: "Stale tomorrow run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Stale tomorrow run",
            discipline: .running,
            runKind: .long
        )
        modelContext.insert(plannedTodayRun)
        modelContext.insert(plannedTomorrowRun)
        try modelContext.save()

        let week = RunningWeekResponse.ultraFixture()
        try persist(runningWeek: week, weekStart: weekStart, in: modelContext, replacingFuturePlannedSessions: true)
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertTrue(sessions.contains { $0.id == plannedTodayRun.id }, "A planned run scheduled today is locked and must survive a replan")
        XCTAssertFalse(sessions.contains { $0.id == plannedTomorrowRun.id }, "Planned runs scheduled after today are still replaced")
    }

    func testPersistRunningWeekDoesNotAddGeneratedRunScheduledTodayDuringRefresh() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: Date())
        let yesterday = try XCTUnwrap(calendar.date(byAdding: .day, value: -1, to: today))

        let week = RunningWeekResponse(
            summary: "Refresh running week",
            safetyFlags: [],
            sessions: [
                .runFixture(title: "Generated today run", dayOffset: 1, kind: "easy"),
                .runFixture(title: "Generated future run", dayOffset: 2, kind: "hills")
            ]
        )

        try persist(runningWeek: week, weekStart: yesterday, in: modelContext, replacingFuturePlannedSessions: true)
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertFalse(sessions.contains { $0.title == "Generated today run" })
        XCTAssertTrue(sessions.contains { $0.title == "Generated future run" })
    }

    func testPersistRunningWeekReturnsGarminWorkoutIdsOfDeletedPushedRuns() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let weekStart = calendar.startOfDay(for: Date())
        let tomorrow = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: weekStart))
        let dayAfter = try XCTUnwrap(calendar.date(byAdding: .day, value: 2, to: weekStart))

        let pushedFutureRun = WorkoutSession(
            scheduledDate: tomorrow,
            title: "Stale pushed run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Stale pushed run",
            discipline: .running,
            runKind: .long
        )
        pushedFutureRun.garminWorkoutId = "garmin-101"
        pushedFutureRun.pushedToGarminAt = Date()

        let unpushedFutureRun = WorkoutSession(
            scheduledDate: dayAfter,
            title: "Stale unpushed run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Stale unpushed run",
            discipline: .running,
            runKind: .easy
        )

        let pushedTodayRun = WorkoutSession(
            scheduledDate: weekStart,
            title: "Today pushed run",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Today pushed run",
            discipline: .running,
            runKind: .easy
        )
        pushedTodayRun.garminWorkoutId = "garmin-locked"

        modelContext.insert(pushedFutureRun)
        modelContext.insert(unpushedFutureRun)
        modelContext.insert(pushedTodayRun)
        try modelContext.save()

        let week = RunningWeekResponse.ultraFixture()
        let staleIds = try persist(runningWeek: week, weekStart: weekStart, in: modelContext, replacingFuturePlannedSessions: true)
        try modelContext.save()

        XCTAssertEqual(staleIds, ["garmin-101"], "Only deleted runs that were pushed report their Garmin workout id")

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertFalse(sessions.contains { $0.id == pushedFutureRun.id })
        XCTAssertFalse(sessions.contains { $0.id == unpushedFutureRun.id })
        XCTAssertTrue(sessions.contains { $0.id == pushedTodayRun.id }, "A locked today run keeps its Garmin workout")
    }

    func testPersistRunningWeekWithoutReplacementReturnsNoStaleIds() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext

        let staleIds = try persist(runningWeek: RunningWeekResponse.ultraFixture(), weekStart: Date(), in: modelContext)
        try modelContext.save()

        XCTAssertTrue(staleIds.isEmpty)
    }

    func testDeleteNonAIPlannedSessionsKeepsAIRunningSessions() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext

        let aiPlannedRun = WorkoutSession(
            scheduledDate: Date(),
            title: "AI run keeper",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Easy aerobic run",
            discipline: .running,
            runKind: .easy
        )
        let legacyPlannedRun = WorkoutSession(
            scheduledDate: Date(),
            title: "Legacy run",
            weekIndex: 0,
            focus: .mixed,
            summary: "Rules-generated run",
            discipline: .running,
            runKind: .easy
        )
        modelContext.insert(aiPlannedRun)
        modelContext.insert(legacyPlannedRun)
        try modelContext.save()

        let deleted = try deleteNonAIPlannedSessions(from: [aiPlannedRun, legacyPlannedRun], in: modelContext)

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertEqual(deleted, 1)
        XCTAssertTrue(sessions.contains { $0.id == aiPlannedRun.id })
        XCTAssertFalse(sessions.contains { $0.id == legacyPlannedRun.id })
    }

    func testRunningDaysEmptySetRoundTripsThroughPersistence() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext

        let profile = UserProfile(
            targetDate: Date(),
            weeklySessions: 3,
            equipment: [.pullUpBar],
            baselinePullUps: 0,
            baselinePushUps: 0,
            baselinePlankSeconds: 0
        )
        profile.runningDays = []
        modelContext.insert(profile)
        try modelContext.save()

        let fetched = try XCTUnwrap(
            modelContext.fetch(FetchDescriptor<UserProfile>()).first { $0.id == profile.id }
        )
        XCTAssertEqual(fetched.runningDaysRaw, "")
        XCTAssertEqual(fetched.runningDays, [])
    }

    func testRunningDaysCanonicalizeToAllCasesOrder() throws {
        let profile = UserProfile(
            targetDate: Date(),
            weeklySessions: 3,
            equipment: [.pullUpBar],
            baselinePullUps: 0,
            baselinePushUps: 0,
            baselinePlankSeconds: 0
        )

        profile.runningDays = [.saturday, .monday, .wednesday]

        XCTAssertEqual(profile.runningDaysRaw, "monday,wednesday,saturday")
        XCTAssertEqual(profile.runningDays, [.monday, .wednesday, .saturday])
    }

    func testLongRunDayNilRoundTripsThroughPersistence() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext

        let profile = UserProfile(
            targetDate: Date(),
            weeklySessions: 3,
            equipment: [.pullUpBar],
            baselinePullUps: 0,
            baselinePushUps: 0,
            baselinePlankSeconds: 0
        )
        profile.longRunDay = .sunday
        profile.longRunDay = nil
        modelContext.insert(profile)
        try modelContext.save()

        let fetched = try XCTUnwrap(
            modelContext.fetch(FetchDescriptor<UserProfile>()).first { $0.id == profile.id }
        )
        XCTAssertEqual(fetched.longRunDayRaw, "")
        XCTAssertNil(fetched.longRunDay)
    }

    func testUnknownDisciplineRawFallsBackToStrength() throws {
        let session = WorkoutSession(
            scheduledDate: Date(),
            title: "Mystery discipline",
            weekIndex: 0,
            focus: .mixed,
            summary: "Unknown raw value"
        )

        session.disciplineRaw = "cycling"

        XCTAssertEqual(session.discipline, .strength)
        XCTAssertFalse(session.isRun)
    }

    func testIngestWellnessUpsertsOneSnapshotPerCalendarDay() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))

        try ingest(
            wellness: [
                wellnessDayFixture(date: "2026-06-08", sleepScore: 70),
                wellnessDayFixture(date: "2026-06-09", sleepScore: 80)
            ],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        let firstPass = try modelContext.fetch(FetchDescriptor<GarminDailySnapshot>())
        XCTAssertEqual(firstPass.count, 2, "Days missing from the response stay absent instead of being zero-filled")
        let monday = try XCTUnwrap(firstPass.first { calendar.component(.day, from: $0.date) == 8 })
        XCTAssertEqual(monday.date, try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8))))
        XCTAssertEqual(monday.sleepScore, 70)
        XCTAssertEqual(monday.sleepSeconds, 27_360)
        XCTAssertEqual(monday.hrvStatus, "BALANCED")
        XCTAssertEqual(monday.hrvMs, 52)
        XCTAssertEqual(monday.bodyBattery, 71)
        XCTAssertEqual(monday.trainingReadiness, 64)
        XCTAssertEqual(monday.restingHr, 47)

        let beforeSecondIngest = Date()
        try ingest(
            wellness: [wellnessDayFixture(date: "2026-06-08T00:00:00Z", sleepScore: 75, restingHr: 51)],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        let secondPass = try modelContext.fetch(FetchDescriptor<GarminDailySnapshot>())
        XCTAssertEqual(secondPass.count, 2, "Re-ingesting an existing day updates it instead of duplicating it")
        let updatedMonday = try XCTUnwrap(secondPass.first { calendar.component(.day, from: $0.date) == 8 })
        XCTAssertEqual(updatedMonday.id, monday.id)
        XCTAssertEqual(updatedMonday.sleepScore, 75)
        XCTAssertEqual(updatedMonday.restingHr, 51)
        XCTAssertGreaterThanOrEqual(updatedMonday.fetchedAt, beforeSecondIngest)
    }

    func testMatchGarminActivitiesCompletesSameDayPlannedRun() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 9)))
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        modelContext.insert(plannedRun)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-08 07:01:33")],
            sessions: [plannedRun],
            existingRunLogs: [],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(matched.completedRuns, 1)
        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        XCTAssertEqual(logs.count, 1)
        let log = try XCTUnwrap(logs.first)
        XCTAssertEqual(log.sessionId, plannedRun.id)
        XCTAssertEqual(log.garminActivityId, "19519498613")
        XCTAssertEqual(log.source, .garmin)
        XCTAssertFalse(log.needsConfirmation)
        XCTAssertEqual(log.distanceKm, 12.03)
        XCTAssertEqual(log.movingSeconds, 4_480)
        XCTAssertEqual(log.elevationGainM, 156)
        XCTAssertEqual(log.averageHr, 148)
        XCTAssertEqual(log.averagePaceSecPerKm, 374)
        XCTAssertEqual(log.rpe, 0)
        XCTAssertNil(log.ratedFeel, "Nobody rated this run")
        XCTAssertEqual(
            log.completedAt,
            try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 7, minute: 1, second: 33)))
        )
        XCTAssertEqual(plannedRun.status, .completed, "Garmin sync flips the session to completed")
    }

    func testMatchGarminActivitiesMarksSameDayShortRunPartial() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 17, hour: 7)))
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        modelContext.insert(plannedRun)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [garminActivityFixture(id: "23279129314", startTime: "2026-06-17 09:07:10", distanceKm: 5.0, movingSeconds: 1_761, elevationGainM: 11, averageHr: 141, averagePaceSecPerKm: 352)],
            sessions: [plannedRun],
            existingRunLogs: [],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(matched.completedRuns, 0)
        XCTAssertEqual(matched.partialRuns, 1)
        XCTAssertEqual(matched.importedRuns, 0)
        let log = try XCTUnwrap(modelContext.fetch(FetchDescriptor<RunLog>()).first)
        XCTAssertEqual(log.sessionId, plannedRun.id)
        XCTAssertEqual(log.garminActivityId, "23279129314")
        XCTAssertEqual(log.distanceKm, 5.0)
        XCTAssertEqual(plannedRun.status, .partial)
        XCTAssertEqual(plannedRun.scoreImpact, 4)
    }

    func testMatchGarminActivitiesLeavesTinyRunStandalone() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 17, hour: 7)))
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        modelContext.insert(plannedRun)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [garminActivityFixture(id: "tiny", startTime: "2026-06-17 09:07:10", distanceKm: 2.0)],
            sessions: [plannedRun],
            existingRunLogs: [],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(matched.completedRuns, 0)
        XCTAssertEqual(matched.partialRuns, 0)
        XCTAssertEqual(matched.importedRuns, 1)
        let log = try XCTUnwrap(modelContext.fetch(FetchDescriptor<RunLog>()).first)
        XCTAssertEqual(log.sessionId, RunLog.unattachedSessionId)
        XCTAssertEqual(plannedRun.status, .planned)
    }

    func testMatchGarminActivitiesReplacesPreviewMatchWithRealPartialRun() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 17, hour: 7)))
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        plannedRun.status = .completed
        let previewLog = RunLog(
            sessionId: plannedRun.id,
            completedAt: runDay,
            distanceKm: 5.5,
            garminActivityId: "preview-easy-run",
            source: .garmin
        )
        let existingStandalone = RunLog(
            sessionId: RunLog.unattachedSessionId,
            completedAt: runDay,
            distanceKm: 5.0,
            garminActivityId: "23279129314",
            source: .garmin
        )
        modelContext.insert(plannedRun)
        modelContext.insert(previewLog)
        modelContext.insert(existingStandalone)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [garminActivityFixture(id: "23279129314", startTime: "2026-06-17 09:07:10", distanceKm: 5.0, movingSeconds: 1_761, elevationGainM: 11, averageHr: 141, averagePaceSecPerKm: 352)],
            sessions: [plannedRun],
            existingRunLogs: [previewLog, existingStandalone],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(matched.completedRuns, 0)
        XCTAssertEqual(matched.partialRuns, 1)
        XCTAssertEqual(matched.importedRuns, 0)
        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        XCTAssertEqual(logs.count, 1)
        let log = try XCTUnwrap(logs.first)
        XCTAssertEqual(log.id, existingStandalone.id)
        XCTAssertEqual(log.sessionId, plannedRun.id)
        XCTAssertEqual(log.garminActivityId, "23279129314")
        XCTAssertEqual(log.distanceKm, 5.0)
        XCTAssertEqual(plannedRun.status, .partial)
    }

    func testMatchGarminActivitiesSkipsAlreadyIngestedActivityIds() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 9)))
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        // The earlier ingest may have matched a different (since replanned) session;
        // the activity id alone must block a duplicate log.
        let alreadyIngested = RunLog(
            sessionId: UUID(),
            completedAt: runDay,
            distanceKm: 12.03,
            garminActivityId: "19519498613",
            source: .garmin,
            needsConfirmation: true
        )
        modelContext.insert(plannedRun)
        modelContext.insert(alreadyIngested)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-08 07:01:33")],
            sessions: [plannedRun],
            existingRunLogs: [alreadyIngested],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<RunLog>()).count, 1)
        XCTAssertEqual(plannedRun.status, .planned)
    }

    func testMatchGarminActivitiesMatchesClosestPlannedDistance() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 9)))
        let shortRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 8, title: "Easy shakeout")
        let longRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 21, title: "Long run")
        modelContext.insert(shortRun)
        modelContext.insert(longRun)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-08 07:01:33", distanceKm: 20.5)],
            sessions: [shortRun, longRun],
            existingRunLogs: [],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(matched.completedRuns, 1)
        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        XCTAssertEqual(logs.count, 1)
        XCTAssertEqual(logs.first?.sessionId, longRun.id, "The closest planned distance wins")
        XCTAssertEqual(shortRun.status, .planned)
        XCTAssertEqual(longRun.status, .completed)
    }

    func testMatchGarminActivitiesPrefersSyncedGarminWorkoutOverUnpushedDuplicate() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 30, hour: 9)))
        let hillRun = WorkoutSession(
            scheduledDate: runDay,
            title: "Controlled hill session with smooth descents",
            weekIndex: 0,
            focus: .mixed,
            summary: "AI: Hill work.",
            discipline: .running,
            runKind: .hills,
            plannedDistanceKm: 5.5,
            plannedElevationM: 130,
            garminWorkoutId: "1613865865",
            pushedToGarminAt: runDay,
            garminSyncStatus: .synced
        )
        let duplicateEasyRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 4.8, title: "Easy aerobic run")
        modelContext.insert(hillRun)
        modelContext.insert(duplicateEasyRun)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-30 15:01:07", distanceKm: 5.09, elevationGainM: 151)],
            sessions: [duplicateEasyRun, hillRun],
            existingRunLogs: [],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(matched.completedRuns, 1)
        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        XCTAssertEqual(logs.first?.sessionId, hillRun.id, "The synced Garmin workout beats a closer unpushed duplicate")
        XCTAssertEqual(hillRun.status, .completed)
        XCTAssertEqual(duplicateEasyRun.status, .planned)
    }

    func testUnmatchedGarminActivityImportsAsStandaloneConfirmedRun() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let activityDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 9)))
        let dayAfter = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: activityDay))
        let strengthToday = WorkoutSession(
            scheduledDate: activityDay,
            title: "Pull day",
            weekIndex: 0,
            focus: .pull,
            summary: "AI: Strength session"
        )
        let runTomorrow = plannedRunFixture(scheduledDate: dayAfter, distanceKm: 12)
        modelContext.insert(strengthToday)
        modelContext.insert(runTomorrow)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-08 07:01:33", distanceKm: 9.36)],
            sessions: [strengthToday, runTomorrow],
            existingRunLogs: [],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        // A run with no plannable session that day is real training history:
        // imported as a standalone, already-confirmed log.
        XCTAssertEqual(matched.importedRuns, 1)
        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        XCTAssertEqual(logs.count, 1)
        let log = try XCTUnwrap(logs.first)
        XCTAssertEqual(log.sessionId, RunLog.unattachedSessionId)
        XCTAssertFalse(log.needsConfirmation)
        XCTAssertEqual(log.source, .garmin)
        XCTAssertEqual(log.distanceKm, 9.36, accuracy: 0.001)
        XCTAssertEqual(runTomorrow.status, .planned)
    }

    func testStandaloneImportIsNotDuplicatedOnNextSync() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let activity = garminActivityFixture(startTime: "2026-06-08 07:01:33")

        _ = try matchGarminActivities([activity], sessions: [], existingRunLogs: [], in: modelContext, calendar: calendar)
        try modelContext.save()
        let existing = try modelContext.fetch(FetchDescriptor<RunLog>())
        let second = try matchGarminActivities([activity], sessions: [], existingRunLogs: existing, in: modelContext, calendar: calendar)
        try modelContext.save()

        XCTAssertEqual(second.importedRuns, 0)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<RunLog>()).count, 1)
    }

    func testUpdateRaceGoalBaselinesFromConfirmedRunHistory() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let now = Date()
        let goal = RaceGoal(name: "Test Ultra", raceDate: now.addingTimeInterval(86_400 * 70), distanceKm: 50, elevationGainM: 2_000, baselineWeeklyKm: 35, longestRecentRunKm: 16.4)
        modelContext.insert(goal)
        func log(_ km: Double, daysAgo: Int, pending: Bool = false) -> RunLog {
            let entry = RunLog(
                sessionId: RunLog.unattachedSessionId,
                completedAt: calendar.date(byAdding: .day, value: -daysAgo, to: now) ?? now,
                distanceKm: km,
                movingSeconds: Int(km * 360),
                source: .garmin,
                needsConfirmation: pending
            )
            modelContext.insert(entry)
            return entry
        }
        _ = log(10, daysAgo: 2)
        _ = log(20, daysAgo: 10)
        _ = log(30, daysAgo: 50)            // outside both windows
        _ = log(25, daysAgo: 1, pending: true) // legacy pending row still counts as Garmin history
        try modelContext.save()

        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        updateRaceGoalBaselines(goal: goal, logs: logs, now: now, calendar: calendar)

        // Legacy pending rows still represent real Garmin distance: 10 + 20 + 25 km
        // over the full 28-day window = 13.75 km/week (shown as 13.8). It used to
        // divide by the 10 days the runs covered (38.5), overstating the base.
        XCTAssertEqual(goal.baselineWeeklyKm, 13.8, accuracy: 0.01)
        XCTAssertEqual(goal.longestRecentRunKm, 25, accuracy: 0.01)
    }

    func testUpdateRaceGoalBaselinesReadsABreakAsNoRecentVolume() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let now = Date()
        let goal = RaceGoal(name: "Test Ultra", raceDate: now.addingTimeInterval(86_400 * 70), distanceKm: 50, elevationGainM: 2_000, baselineWeeklyKm: 45, longestRecentRunKm: 24)
        modelContext.insert(goal)
        for daysAgo in [50, 53, 56] {
            modelContext.insert(RunLog(
                sessionId: RunLog.unattachedSessionId,
                completedAt: calendar.date(byAdding: .day, value: -daysAgo, to: now) ?? now,
                distanceKm: 15,
                movingSeconds: 5_400,
                source: .garmin
            ))
        }
        try modelContext.save()

        updateRaceGoalBaselines(goal: goal, logs: try modelContext.fetch(FetchDescriptor<RunLog>()), now: now, calendar: calendar)

        // Seven weeks off: no stale pre-break base for the coach to build on.
        XCTAssertEqual(goal.baselineWeeklyKm, 0, accuracy: 0.01)
        XCTAssertEqual(goal.longestRecentRunKm, 0, accuracy: 0.01)
    }

    func testUpdateRaceGoalBaselinesDeduplicatesGarminActivityIds() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let now = Date()
        let goal = RaceGoal(name: "Test Ultra", raceDate: now.addingTimeInterval(86_400 * 70), distanceKm: 50, elevationGainM: 2_000, baselineWeeklyKm: 35, longestRecentRunKm: 16.4)
        let runDate = calendar.date(byAdding: .day, value: -7, to: now) ?? now
        let staleStandalone = RunLog(
            sessionId: RunLog.unattachedSessionId,
            completedAt: runDate,
            distanceKm: 35,
            movingSeconds: 12_600,
            garminActivityId: "garmin-35k",
            source: .garmin
        )
        let matchedLog = RunLog(
            completedAt: runDate,
            distanceKm: 35,
            movingSeconds: 12_600,
            averageHr: 142,
            garminActivityId: "garmin-35k",
            source: .garmin
        )
        modelContext.insert(goal)
        modelContext.insert(staleStandalone)
        modelContext.insert(matchedLog)
        // Two more runs, so the history is rich enough to replace the manual base.
        for daysAgo in [14, 21] {
            modelContext.insert(RunLog(
                sessionId: RunLog.unattachedSessionId,
                completedAt: calendar.date(byAdding: .day, value: -daysAgo, to: now) ?? now,
                distanceKm: 10,
                movingSeconds: 3_600,
                garminActivityId: "garmin-10k-\(daysAgo)",
                source: .garmin
            ))
        }
        try modelContext.save()

        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        updateRaceGoalBaselines(goal: goal, logs: logs, now: now, calendar: calendar)

        // The 35 km run counts once: (35 + 10 + 10) / 4 weeks = 13.75 (13.8), not 22.5.
        XCTAssertEqual(goal.baselineWeeklyKm, 13.8, accuracy: 0.01)
        XCTAssertEqual(goal.longestRecentRunKm, 35, accuracy: 0.01)
    }

    func testUpdateRaceGoalBaselinesKeepsTheManualBaseWhileHistoryIsThin() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let now = Date()
        let goal = RaceGoal(name: "Test Ultra", raceDate: now.addingTimeInterval(86_400 * 70), distanceKm: 50, elevationGainM: 2_000, baselineWeeklyKm: 45, longestRecentRunKm: 24)
        modelContext.insert(goal)
        modelContext.insert(RunLog(
            sessionId: RunLog.unattachedSessionId,
            completedAt: calendar.date(byAdding: .day, value: -20, to: now) ?? now,
            distanceKm: 5,
            movingSeconds: 1_800,
            garminActivityId: "first-watch-run",
            source: .garmin
        ))
        try modelContext.save()

        updateRaceGoalBaselines(goal: goal, logs: try modelContext.fetch(FetchDescriptor<RunLog>()), now: now, calendar: calendar)

        // One 5 km run on a new watch is not a weekly base of 1.3 km.
        XCTAssertEqual(goal.baselineWeeklyKm, 45, accuracy: 0.01)
        XCTAssertEqual(goal.longestRecentRunKm, 24, accuracy: 0.01)
    }

    func testUpdateRaceGoalBaselinesLeavesGoalUntouchedWithoutConfirmedRuns() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let goal = RaceGoal(name: "Test Ultra", raceDate: Date(), distanceKm: 50, elevationGainM: 2_000, baselineWeeklyKm: 35, longestRecentRunKm: 16.4)
        modelContext.insert(goal)
        try modelContext.save()

        updateRaceGoalBaselines(goal: goal, logs: [], now: Date(), calendar: .current)

        XCTAssertEqual(goal.baselineWeeklyKm, 35, accuracy: 0.01)
        XCTAssertEqual(goal.longestRecentRunKm, 16.4, accuracy: 0.01)
    }

    func testMatchGarminActivitiesClaimsEachSessionOnceAndSkipsNonRunningTypes() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 9)))
        let plannedRun = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        modelContext.insert(plannedRun)
        try modelContext.save()

        let matched = try matchGarminActivities(
            [
                garminActivityFixture(id: "111", startTime: "2026-06-08 06:00:00", activityType: "cycling"),
                garminActivityFixture(id: "222", startTime: "2026-06-08 07:01:33"),
                garminActivityFixture(id: "333", startTime: "2026-06-08 18:30:00", distanceKm: 5.1)
            ],
            sessions: [plannedRun],
            existingRunLogs: [],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(matched.completedRuns, 1)
        // The second same-day run cannot claim the session again, but it is
        // still real history: imported standalone (double-run days happen).
        XCTAssertEqual(matched.importedRuns, 1)
        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        XCTAssertEqual(logs.count, 2)
        let completed = try XCTUnwrap(logs.first(where: { $0.sessionId == plannedRun.id }))
        XCTAssertEqual(completed.garminActivityId, "222")
        XCTAssertFalse(completed.needsConfirmation)
        let imported = try XCTUnwrap(logs.first(where: { $0.sessionId == RunLog.unattachedSessionId }))
        XCTAssertEqual(imported.garminActivityId, "333")
        XCTAssertFalse(imported.needsConfirmation)

        // A session already holding a Garmin log is not a candidate on later
        // syncs either; the new activity imports standalone instead.
        let rematch = try matchGarminActivities(
            [garminActivityFixture(id: "444", startTime: "2026-06-08 19:00:00")],
            sessions: [plannedRun],
            existingRunLogs: logs,
            in: modelContext,
            calendar: calendar
        )

        XCTAssertEqual(rematch.importedRuns, 1)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<RunLog>()).count, 3)
    }

    func testZeroBaselineThreeWeekJourneyWithMissesAndCompletedDaysUpdatesRewards() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let calendar = Calendar.current
        let weekStart = currentWeekStart()
        let profile = UserProfile(
            name: "ZeroPlan",
            targetDate: try XCTUnwrap(calendar.date(byAdding: .day, value: 21, to: weekStart)),
            weeklySessions: 4,
            equipment: [.pullUpBar, .yogaMat],
            baselinePullUps: 0,
            baselinePushUps: 0,
            baselinePlankSeconds: 0,
            goalPullUps: 10,
            goalPushUps: 30,
            goalPlankSeconds: 120
        )
        let rank = RankState()
        modelContext.insert(profile)
        modelContext.insert(rank)

        let engine = TrainingEngine()
        for weekIndex in 1...3 {
            let start = try XCTUnwrap(calendar.date(byAdding: .day, value: (weekIndex - 1) * 7, to: weekStart))
            let plan = engine.generateWeek(
                start: start,
                weekIndex: weekIndex,
                baseline: Baseline(pullUps: 0, pushUps: 0, plankSeconds: 0),
                goals: GoalTargets(pullUps: 10, pushUps: 30, plankSeconds: 120),
                preferences: TrainingPreferences(
                    weeklySessions: 4,
                    equipment: [.pullUpBar, .yogaMat],
                    targetDate: profile.targetDate
                )
            )
            try persist(plan: plan, in: modelContext, source: .rules)
        }
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
            .sorted { $0.scheduledDate < $1.scheduledDate }
        XCTAssertEqual(sessions.count, 12)

        for session in sessions.prefix(3) {
            session.status = .missed
            let outcome = engine.score(
                log: SessionLogInput(completed: false, pullUps: 0, pushUps: 0, plankSeconds: 0, rpe: 1, painLevel: 0, fatigueLevel: 1),
                plannedSession: nil
            )
            applyScoreOutcome(outcome, to: rank)
        }

        for (index, session) in sessions.dropFirst(3).enumerated() {
            session.status = .completed
            let log = PerformanceLog(
                sessionId: session.id,
                pullUps: min(10, index + 1),
                pushUps: min(30, 8 + index * 2),
                plankSeconds: min(120, 30 + index * 10),
                rpe: 7,
                painLevel: 0,
                fatigueLevel: 5,
                notes: "Completed day \(index + 1)"
            )
            modelContext.insert(log)
            let outcome = engine.score(
                log: SessionLogInput(
                    completed: true,
                    pullUps: log.pullUps,
                    pushUps: log.pushUps,
                    plankSeconds: log.plankSeconds,
                    rpe: log.rpe,
                    painLevel: log.painLevel,
                    fatigueLevel: log.fatigueLevel
                ),
                plannedSession: nil
            )
            applyScoreOutcome(outcome, to: rank)
        }
        try modelContext.save()

        let updatedSessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertFalse(updatedSessions.contains { $0.status == .planned })
        XCTAssertEqual(updatedSessions.filter { $0.status == .missed }.count, 3)
        XCTAssertEqual(updatedSessions.filter { $0.status == .completed }.count, 9)
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<PerformanceLog>()).count, 9)
        XCTAssertEqual(rank.penaltyPoints, 75)
        XCTAssertEqual(rank.streak, 9)
        XCTAssertEqual(rank.consistencyScore, 90)
        XCTAssertEqual(rank.bestStreak, 9)
    }
}

private func wellnessDayFixture(
    date: String,
    sleepScore: Int = 82,
    sleepSeconds: Int = 27_360,
    hrvStatus: String = "BALANCED",
    hrvMs: Int = 52,
    bodyBattery: Int = 71,
    trainingReadiness: Int = 64,
    restingHr: Int = 47
) -> GarminWellnessDayResponse {
    GarminWellnessDayResponse(
        date: date,
        sleepScore: sleepScore,
        sleepSeconds: sleepSeconds,
        hrvStatus: hrvStatus,
        hrvMs: hrvMs,
        bodyBattery: bodyBattery,
        trainingReadiness: trainingReadiness,
        restingHr: restingHr
    )
}

private func garminActivityFixture(
    id: String = "19519498613",
    startTime: String,
    activityType: String = "running",
    distanceKm: Double = 12.03,
    movingSeconds: Int = 4_480,
    elevationGainM: Int = 156,
    averageHr: Int = 148,
    averagePaceSecPerKm: Int = 374,
    name: String = "Utrecht Hardlopen",
    rpe: Int? = nil,
    feel: Int? = nil,
    laps: [RunLap]? = nil
) -> GarminActivityResponse {
    GarminActivityResponse(
        garminActivityId: id,
        startTime: startTime,
        activityType: activityType,
        distanceKm: distanceKm,
        movingSeconds: movingSeconds,
        elevationGainM: elevationGainM,
        averageHr: averageHr,
        averagePaceSecPerKm: averagePaceSecPerKm,
        name: name,
        rpe: rpe,
        feel: feel,
        laps: laps
    )
}

private func plannedRunFixture(scheduledDate: Date, distanceKm: Double, title: String = "Easy run") -> WorkoutSession {
    WorkoutSession(
        scheduledDate: scheduledDate,
        title: title,
        weekIndex: 0,
        focus: .mixed,
        summary: "AI: Easy aerobic run",
        discipline: .running,
        runKind: .easy,
        plannedDistanceKm: distanceKm
    )
}

// MARK: - Garmin rating and laps

extension PersistenceResetTests {
    private static let runDay = "2026-06-08 07:01:33"
    private static let laps = [
        RunLap(kind: "warmup", meters: 1_200, seconds: 470, averageHr: 134),
        RunLap(kind: "work", meters: 100, seconds: 22.6, averageHr: 156),
        RunLap(kind: "recover", meters: 100, seconds: 52, averageHr: 150),
        RunLap(kind: "work", meters: 100, seconds: 24.1, averageHr: 158),
        RunLap(kind: "cooldown", meters: 1_100, seconds: 480, averageHr: 144)
    ]

    /// One planned run on 8 June, synced from Garmin as often as the test calls `sync`.
    private func garminRunFixture() throws -> (run: WorkoutSession, sync: (GarminActivityResponse) throws -> GarminActivityIngest, log: () throws -> RunLog, context: ModelContext) {
        let container = try ModelContainerFactory.make(inMemory: true)
        let context = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let day = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 9)))
        let run = plannedRunFixture(scheduledDate: day, distanceKm: 12)
        context.insert(RankState())
        context.insert(run)
        try context.save()
        let sync = { (activity: GarminActivityResponse) in
            _ = container
            let logs = try context.fetch(FetchDescriptor<RunLog>())
            let ingest = try matchGarminActivities([activity], sessions: [run], existingRunLogs: logs, in: context, calendar: calendar)
            try context.save()
            return ingest
        }
        let log = {
            let logs = try context.fetch(FetchDescriptor<RunLog>())
            XCTAssertEqual(logs.count, 1)
            return try XCTUnwrap(logs.first)
        }
        return (run, sync, log, context)
    }

    func testNewGarminRunBringsItsRatingAndLaps() throws {
        let fixture = try garminRunFixture()

        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 2, laps: Self.laps))

        let log = try fixture.log()
        XCTAssertEqual(log.rpe, 8)
        XCTAssertEqual(log.feelScore, 2)
        XCTAssertEqual(log.laps, Self.laps)
        XCTAssertEqual(fixture.run.status, .completed)
    }

    /// The athlete often rates the run after the watch already sent it.
    func testRunAlreadyInTheAppGetsItsGarminRatingAndLapsOnce() throws {
        let fixture = try garminRunFixture()
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay))
        XCTAssertEqual(try fixture.log().rpe, 0)

        let rated = garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 3, laps: Self.laps)
        let update = try fixture.sync(rated)

        XCTAssertEqual(update, GarminActivityIngest(updatedRuns: 1))
        XCTAssertTrue(update.hasNews, "The coach must hear about the rating")
        let log = try fixture.log()
        XCTAssertEqual(log.rpe, 8)
        XCTAssertEqual(log.feelScore, 3)
        XCTAssertEqual(log.laps, Self.laps)
        XCTAssertEqual(log.sessionId, fixture.run.id)
        XCTAssertFalse(try fixture.sync(rated).hasNews, "Nothing new, nothing to report")
    }

    /// The kilometres of a steady run are only a picture: the coach reads its
    /// distance, time and pace, and must not make a new plan for them.
    func testKilometreLapsArriveWithoutBeingNewsForTheCoach() throws {
        let fixture = try garminRunFixture()
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 5, feel: 3))
        let kilometres = [400.0, 398, 402].map { RunLap(kind: "run", meters: 1_000, seconds: $0, averageHr: 141) }

        let update = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 5, feel: 3, laps: kilometres))

        XCTAssertEqual(try fixture.log().laps, kilometres)
        XCTAssertFalse(update.hasNews)
    }

    /// Before the kilometres, a steady run from the plan came as one leg.
    func testKilometresInPlaceOfOneLegAreNoNewsForTheCoach() throws {
        let fixture = try garminRunFixture()
        let oneLeg = [RunLap(kind: "work", meters: 3_000, seconds: 1_200, averageHr: 141)]
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 5, feel: 3, laps: oneLeg))
        let kilometres = Array(repeating: RunLap(kind: "run", meters: 1_000, seconds: 400, averageHr: 141), count: 3)

        XCTAssertFalse(try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 5, feel: 3, laps: kilometres)).hasNews)
        XCTAssertEqual(try fixture.log().laps, kilometres)
    }

    func testRunningOnAfterTheLastStepIsNoNewsForTheCoach() throws {
        let fixture = try garminRunFixture()
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 5, feel: 3, laps: Self.laps))
        let ranOn = Self.laps + [RunLap(kind: "run", meters: 1_000, seconds: 420, averageHr: 141)]

        let update = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 5, feel: 3, laps: ranOn))

        XCTAssertEqual(try fixture.log().laps, ranOn)
        XCTAssertFalse(update.hasNews, "The same repetitions")
    }

    func testStandaloneRunAlreadyInTheAppGetsItsGarminRating() throws {
        let fixture = try garminRunFixture()
        let standalone = "2026-06-09 07:01:33"
        _ = try fixture.sync(garminActivityFixture(startTime: standalone))

        let update = try fixture.sync(garminActivityFixture(startTime: standalone, rpe: 4, feel: 5))

        XCTAssertEqual(update, GarminActivityIngest(updatedRuns: 1))
        XCTAssertEqual(try fixture.log().rpe, 4)
        XCTAssertEqual(try fixture.log().feelScore, 5)
        XCTAssertEqual(try fixture.log().sessionId, RunLog.unattachedSessionId)
    }

    func testRatingCorrectedInGarminReplacesTheEarlierOne() throws {
        let fixture = try garminRunFixture()
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 6, feel: 4))

        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 9, feel: 2))

        XCTAssertEqual(try fixture.log().rpe, 9)
        XCTAssertEqual(try fixture.log().feelScore, 2)
    }

    /// The proxy leaves out what it could not read.
    func testSyncWithoutRatingOrLapsKeepsWhatTheRunHas() throws {
        let fixture = try garminRunFixture()
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 2, laps: Self.laps))

        let update = try fixture.sync(garminActivityFixture(startTime: Self.runDay))

        XCTAssertEqual(update, GarminActivityIngest())
        XCTAssertEqual(try fixture.log().rpe, 8)
        XCTAssertEqual(try fixture.log().feelScore, 2)
        XCTAssertEqual(try fixture.log().laps, Self.laps)
    }

    func testRatingChangedInTheAppStaysAfterTheNextSync() throws {
        let fixture = try garminRunFixture()
        let rated = garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 2)
        _ = try fixture.sync(rated)

        try rateRun(try fixture.log(), rpe: 6, howFelt: 4, session: fixture.run, in: fixture.context)
        let update = try fixture.sync(rated)

        XCTAssertEqual(update, GarminActivityIngest())
        XCTAssertEqual(try fixture.log().rpe, 6)
        XCTAssertEqual(try fixture.log().feelScore, 4)
    }

    /// Saving a note does not turn Garmin's rating into the athlete's own correction.
    func testSavingARunWithTheSameRatingKeepsFollowingGarmin() throws {
        let fixture = try garminRunFixture()
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 2))
        try rateRun(try fixture.log(), rpe: 8, howFelt: 2, notes: "Cold morning.", session: fixture.run, in: fixture.context)

        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 7, feel: 3))

        XCTAssertEqual(try fixture.log().rpe, 7)
        XCTAssertEqual(try fixture.log().feelScore, 3)
        XCTAssertEqual(try fixture.log().notes, "Cold morning.")
    }

    func testGarminRatingCountsOverTheManualLogItReplaces() throws {
        let fixture = try garminRunFixture()
        fixture.run.status = .completed
        fixture.run.scoreImpact = 10
        fixture.context.insert(RunLog(sessionId: fixture.run.id, completedAt: fixture.run.scheduledDate, distanceKm: 11, rpe: 7, feelScore: 4, notes: "Calf tight", source: .manual))
        try fixture.context.save()

        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 3))

        let log = try fixture.log()
        XCTAssertEqual(log.source, .garmin)
        XCTAssertEqual(log.rpe, 8)
        XCTAssertEqual(log.feelScore, 3)
        XCTAssertEqual(log.notes, "Calf tight")
    }

    /// Garmin's "very weak" is a rating, not a request for an easier session.
    /// Only choosing it in the app is.
    func testVeryWeakGarminFeelKeepsTheRunCompleted() throws {
        let fixture = try garminRunFixture()

        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 9, feel: 1))
        let asksDeload = try rateRun(try fixture.log(), rpe: 9, howFelt: 1, notes: "Slept badly.", session: fixture.run, in: fixture.context)

        XCTAssertFalse(asksDeload)
        XCTAssertEqual(try fixture.log().feelScore, 1)
        XCTAssertEqual(try fixture.log().notes, "Slept badly.")
        XCTAssertEqual(fixture.run.status, .completed)
    }

    /// The same when Garmin shows that a run logged as partly done was a full one.
    func testVeryWeakGarminFeelGivesACorrectedPartialRunItsFullCredit() throws {
        let fixture = try garminRunFixture()
        fixture.run.status = .partial
        fixture.run.scoreImpact = 5
        fixture.context.insert(RunLog(sessionId: fixture.run.id, completedAt: fixture.run.scheduledDate, distanceKm: 5, rpe: 7, feelScore: 3, source: .manual))
        try fixture.context.save()

        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 5, feel: 1))

        XCTAssertEqual(fixture.run.status, .completed)
        XCTAssertEqual(fixture.run.scoreImpact, 10)
    }

    /// The rating screen used to start at the planned effort, and saving stored it.
    func testSavingAnUnratedRunWithoutChoosingARatingKeepsItUnrated() throws {
        let fixture = try garminRunFixture()
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay))

        try rateRun(try fixture.log(), rpe: nil, howFelt: nil, notes: "Headwind.", session: fixture.run, in: fixture.context)

        XCTAssertEqual(try fixture.log().rpe, 0)
        XCTAssertNil(try fixture.log().ratedFeel)
        XCTAssertEqual(try fixture.log().notes, "Headwind.")
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 3))
        XCTAssertEqual(try fixture.log().rpe, 8, "Garmin's rating still counts")
        XCTAssertEqual(try fixture.log().ratedFeel, 3)
    }

    func testEffortWithoutAFeelLeavesTheFeelUnknown() throws {
        let fixture = try garminRunFixture()

        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8))
        XCTAssertEqual(try fixture.log().rpe, 8)
        XCTAssertNil(try fixture.log().ratedFeel)

        try rateRun(try fixture.log(), rpe: 7, howFelt: nil, session: fixture.run, in: fixture.context)
        XCTAssertEqual(try fixture.log().rpe, 7)
        XCTAssertNil(try fixture.log().ratedFeel)
    }

    /// Runs from before this rule all start with feel 3, rated or not.
    func testOlderUnratedRunCountsAsUnrated() throws {
        let fixture = try garminRunFixture()
        let old = RunLog(sessionId: fixture.run.id, completedAt: fixture.run.scheduledDate, distanceKm: 12, feelScore: 3, garminActivityId: "19519498613", source: .garmin)
        fixture.context.insert(old)
        XCTAssertNil(old.ratedFeel)

        try rateRun(old, rpe: nil, howFelt: nil, notes: "Headwind.", session: fixture.run, in: fixture.context)
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 3))

        XCTAssertEqual(try fixture.log().rpe, 8)
        XCTAssertEqual(try fixture.log().ratedFeel, 3)
    }

    func testEffortAloneDoesNotMakeAnOlderUnratedRunFeelNormal() throws {
        let fixture = try garminRunFixture()
        fixture.context.insert(RunLog(sessionId: fixture.run.id, completedAt: fixture.run.scheduledDate, distanceKm: 12, feelScore: 3, garminActivityId: "19519498613", source: .garmin))

        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8))

        XCTAssertEqual(try fixture.log().rpe, 8)
        XCTAssertNil(try fixture.log().ratedFeel)
    }

    /// Garmin's rating can arrive while the run screen is open. What the
    /// athlete did not touch there is not theirs to save.
    func testSavingOnlyANoteKeepsARatingThatArrivedMeanwhile() throws {
        let fixture = try garminRunFixture()
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 2))

        let asksDeload = try rateRun(try fixture.log(), rpe: nil, howFelt: nil, notes: "Headwind.", session: fixture.run, in: fixture.context)

        XCTAssertFalse(asksDeload)
        XCTAssertEqual(try fixture.log().rpe, 8)
        XCTAssertEqual(try fixture.log().ratedFeel, 2)
        XCTAssertEqual(try fixture.log().notes, "Headwind.")
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 7, feel: 3))
        XCTAssertEqual(try fixture.log().rpe, 7, "Garmin's rating still counts")
    }

    func testChangingOnlyTheEffortKeepsTheFeel() throws {
        let fixture = try garminRunFixture()
        _ = try fixture.sync(garminActivityFixture(startTime: Self.runDay, rpe: 8, feel: 2))

        try rateRun(try fixture.log(), rpe: 6, howFelt: nil, session: fixture.run, in: fixture.context)

        XCTAssertEqual(try fixture.log().rpe, 6)
        XCTAssertEqual(try fixture.log().ratedFeel, 2)
    }

    func testRepetitionLapsAreTheWorkLegsOfAStructuredRun() {
        let repetitions = repetitionLaps(Self.laps, plannedKind: .intervals)
        XCTAssertEqual(repetitions, [Self.laps[1], Self.laps[3]])
        // 46.7 s over 200 m; the whole run averages far slower.
        XCTAssertEqual(averagePaceSecPerKm(of: repetitions), 234)
        XCTAssertEqual(averagePaceSecPerKm(of: [Self.laps[1]]), 226)
        XCTAssertEqual(averagePaceSecPerKm(of: []), 0)

        XCTAssertEqual(repetitionLaps([], plannedKind: .intervals), [])
        let ranOn = [("work", 2_000), ("work", 2_000), ("run", 1_000)].map { RunLap(kind: $0, meters: $1, seconds: 720, averageHr: 141) }
        XCTAssertEqual(repetitionLaps(ranOn, plannedKind: nil), [], "Ran on after a workout of two equal steps")
        XCTAssertEqual(
            repetitionLaps([RunLap(kind: "work", meters: 8_000, seconds: 3_100, averageHr: 141)], plannedKind: .tempo), [],
            "A run in one block has no repetitions"
        )
    }

    /// The watch names the easy running and the strides of an easy run "work" too.
    func testOnlyQualityRunsHaveRepetitions() {
        for kind in RunKind.allCases {
            let expected = [.tempo, .intervals, .hills].contains(kind) ? 2 : 0
            XCTAssertEqual(repetitionLaps(Self.laps, plannedKind: kind).count, expected, kind.rawValue)
        }
        XCTAssertEqual(repetitionLaps(Self.laps, plannedKind: nil).count, 2, "The athlete's own workout, outside the plan")
    }
}

// MARK: - Bug audit 2026-10 regressions

extension PersistenceResetTests {
    /// D1: README rule "keep today locked during week refreshes" holds even
    /// after the athlete already trained today.
    func testPersistAIPlanKeepsTodayPlannedSessionAfterTrainingIsDone() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let today = Calendar.current.startOfDay(for: Date())

        let completedStrength = WorkoutSession(
            scheduledDate: today,
            title: "Morning strength",
            weekIndex: 0,
            focus: .pull,
            status: .completed,
            summary: "AI: Done"
        )
        let plannedRun = plannedRunFixture(scheduledDate: today, distanceKm: 8, title: "Evening run")
        plannedRun.garminWorkoutId = "watch-today"
        let plannedStrength = WorkoutSession(
            scheduledDate: today,
            title: "Second strength block",
            weekIndex: 0,
            focus: .push,
            summary: "AI: Planned double day"
        )
        modelContext.insert(completedStrength)
        modelContext.insert(plannedRun)
        modelContext.insert(plannedStrength)
        try modelContext.save()

        let aiPlan = CoachPlanResponse.balancedFixture().weeklyPlan(weekStart: today)
        try persist(plan: aiPlan, in: modelContext, source: .ai, replacingFuturePlannedSessions: true)
        let stale = try persist(
            runningWeek: RunningWeekResponse(summary: "", safetyFlags: [], sessions: []),
            weekStart: today,
            in: modelContext,
            replacingFuturePlannedSessions: true
        )
        try modelContext.save()

        let sessions = try modelContext.fetch(FetchDescriptor<WorkoutSession>())
        XCTAssertTrue(sessions.contains { $0.id == plannedRun.id })
        XCTAssertTrue(sessions.contains { $0.id == plannedStrength.id })
        XCTAssertFalse(stale.contains("watch-today"), "Today's run must never be sent to Garmin as stale")
    }

    /// S2: a metric the sidecar failed to fetch must not wipe a stored value,
    /// and a zero never overwrites a real reading.
    func testIngestWellnessSkipsUnavailableMetricsAndKeepsStoredValues() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))

        try ingest(wellness: [wellnessDayFixture(date: "2026-06-08")], in: modelContext, calendar: calendar)
        var degraded = wellnessDayFixture(date: "2026-06-08", sleepScore: 0, sleepSeconds: 0, bodyBattery: 0, restingHr: 49)
        degraded.unavailableMetrics = ["sleepScore", "sleepSeconds"]
        try ingest(wellness: [degraded], in: modelContext, calendar: calendar)

        let snapshot = try XCTUnwrap(try modelContext.fetch(FetchDescriptor<GarminDailySnapshot>()).first)
        XCTAssertEqual(snapshot.sleepScore, 82)
        XCTAssertEqual(snapshot.sleepSeconds, 27_360)
        XCTAssertEqual(snapshot.bodyBattery, 71, "A zero must not overwrite a stored reading")
        XCTAssertEqual(snapshot.restingHr, 49, "Real new values still update")
    }

    /// W1: runs can be completed without Garmin.
    func testRecordManualRunCompletesPlannedRunAndScores() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let rank = RankState(consistencyScore: 20, streak: 2, bestStreak: 2)
        let run = plannedRunFixture(scheduledDate: Calendar.current.startOfDay(for: Date()), distanceKm: 10)
        modelContext.insert(rank)
        modelContext.insert(run)
        try modelContext.save()

        let status = try recordManualRun(
            RunLogEntry(distanceKm: 9.5, movingSeconds: 3_300, rpe: 5, howFelt: 4, notes: "Steady"),
            for: run,
            in: modelContext
        )

        XCTAssertEqual(status, .completed)
        XCTAssertEqual(run.status, .completed)
        let log = try XCTUnwrap(try modelContext.fetch(FetchDescriptor<RunLog>()).first)
        XCTAssertEqual(log.source, .manual)
        XCTAssertEqual(log.sessionId, run.id)
        XCTAssertEqual(log.rpe, 5)
        XCTAssertEqual(log.feelScore, 4)
        XCTAssertEqual(log.averagePaceSecPerKm, 347)
        XCTAssertEqual(rank.streak, 3)
        XCTAssertGreaterThan(rank.consistencyScore, 20)
        XCTAssertEqual(confirmedRunLogs(from: [log]).count, 1, "Manual runs count as real running volume")
    }

    func testRecordManualRunWithVeryWeakFeelDeloadsAndRefundsMiss() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let rank = RankState(
            consistencyScore: 8,
            streak: 0,
            bestStreak: 3,
            penaltyPoints: TrainingEngine.missedSessionPenaltyPoints
        )
        let yesterday = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: -1, to: Calendar.current.startOfDay(for: Date())))
        let run = plannedRunFixture(scheduledDate: yesterday, distanceKm: 10)
        run.status = .missed
        modelContext.insert(rank)
        modelContext.insert(run)
        try modelContext.save()

        let status = try recordManualRun(
            RunLogEntry(distanceKm: 10, movingSeconds: 3_600, rpe: 8, howFelt: 1, notes: ""),
            for: run,
            in: modelContext
        )

        XCTAssertEqual(status, .deload)
        XCTAssertEqual(rank.penaltyPoints, 0, "Late log refunds the miss penalty")
        XCTAssertThrowsError(try recordManualRun(
            RunLogEntry(distanceKm: 10, movingSeconds: 3_600, rpe: 8, howFelt: 1, notes: ""),
            for: run,
            in: modelContext
        ), "A run can only be logged once")
    }

    func testGarminActivityReplacesManualRunLogAndKeepsAthleteRating() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let run = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        run.status = .completed
        run.scoreImpact = 10
        let manual = RunLog(sessionId: run.id, completedAt: runDay, distanceKm: 11, rpe: 6, feelScore: 4, notes: "Calf tight", source: .manual)
        modelContext.insert(RankState())
        modelContext.insert(run)
        modelContext.insert(manual)
        try modelContext.save()

        let ingest = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-08 07:01:33")],
            sessions: [run],
            existingRunLogs: [manual],
            in: modelContext,
            calendar: calendar
        )
        try modelContext.save()

        XCTAssertEqual(ingest.importedRuns, 0, "Same-day Garmin run must not double count next to the manual log")
        let logs = try modelContext.fetch(FetchDescriptor<RunLog>())
        XCTAssertEqual(logs.count, 1)
        let garminLog = try XCTUnwrap(logs.first)
        XCTAssertEqual(garminLog.source, .garmin)
        XCTAssertEqual(garminLog.sessionId, run.id)
        XCTAssertEqual(garminLog.rpe, 6)
        XCTAssertEqual(garminLog.feelScore, 4)
        XCTAssertEqual(garminLog.notes, "Calf tight")
    }

    func testRateRunStoresRPEAndFeelAndDeloadsOnVeryWeak() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let run = plannedRunFixture(scheduledDate: Date(), distanceKm: 12)
        run.status = .completed
        let log = RunLog(sessionId: run.id, distanceKm: 12, garminActivityId: "1", source: .garmin)
        modelContext.insert(run)
        modelContext.insert(log)
        try modelContext.save()

        try rateRun(log, rpe: 9, howFelt: 1, session: run, in: modelContext)

        XCTAssertEqual(log.rpe, 9)
        XCTAssertEqual(log.feelScore, 1)
        XCTAssertEqual(run.status, .deload)
    }

    func testRateRunStoresTrimmedNotesAndKeepsThemWhenNoneAreGiven() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let run = plannedRunFixture(scheduledDate: Date(), distanceKm: 16)
        run.status = .completed
        let log = RunLog(sessionId: run.id, distanceKm: 16.4, notes: "Old note", garminActivityId: "2", source: .garmin)
        modelContext.insert(run)
        modelContext.insert(log)
        try modelContext.save()

        try rateRun(log, rpe: 6, howFelt: 4, session: run, in: modelContext)
        XCTAssertEqual(log.notes, "Old note")

        try rateRun(log, rpe: 6, howFelt: 4, notes: "  Gel at 40 min, rocky descent.\n", session: run, in: modelContext)
        XCTAssertEqual(log.notes, "Gel at 40 min, rocky descent.")
        XCTAssertEqual(run.status, .completed)
    }

    /// W1 review: a run cut short because the athlete felt terrible is a
    /// deload, not just a partial.
    func testShortManualRunWithVeryWeakFeelIsDeload() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let run = plannedRunFixture(scheduledDate: Calendar.current.startOfDay(for: Date()), distanceKm: 10)
        modelContext.insert(RankState())
        modelContext.insert(run)
        try modelContext.save()

        let status = try recordManualRun(
            RunLogEntry(distanceKm: 3, movingSeconds: 1_200, rpe: 8, howFelt: 1, notes: ""),
            for: run,
            in: modelContext
        )
        XCTAssertEqual(status, .deload)
    }

    /// W1 review: a manual run and a Garmin run on the same day are one run.
    func testConfirmedRunLogsDropManualRowWhenGarminHasThatDay() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let day = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8, hour: 7)))
        let otherDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 9, hour: 7)))
        let manual = RunLog(sessionId: UUID(), completedAt: day, distanceKm: 10, source: .manual)
        let garmin = RunLog(sessionId: RunLog.unattachedSessionId, completedAt: day, distanceKm: 2, garminActivityId: "g1", source: .garmin)
        let manualOtherDay = RunLog(sessionId: UUID(), completedAt: otherDay, distanceKm: 8, source: .manual)

        let confirmed = confirmedRunLogs(from: [manual, garmin, manualOtherDay], calendar: calendar)
        XCTAssertEqual(Set(confirmed.map(\.id)), [garmin.id, manualOtherDay.id])
    }

    /// W1 review: a manual partial that Garmin shows was a full run gets the
    /// full credit and its streak day.
    func testGarminUpgradeOfManualPartialRunAddsMissingCredit() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let runDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))
        let rank = RankState(consistencyScore: 6, streak: 2, bestStreak: 2)
        let run = plannedRunFixture(scheduledDate: runDay, distanceKm: 12)
        run.status = .partial
        run.scoreImpact = 6
        let manual = RunLog(sessionId: run.id, completedAt: runDay, distanceKm: 6, rpe: 5, feelScore: 3, source: .manual)
        modelContext.insert(rank)
        modelContext.insert(run)
        modelContext.insert(manual)
        try modelContext.save()

        _ = try matchGarminActivities(
            [garminActivityFixture(startTime: "2026-06-08 07:01:33")],
            sessions: [run],
            existingRunLogs: [manual],
            in: modelContext,
            calendar: calendar
        )

        XCTAssertEqual(run.status, .completed)
        XCTAssertEqual(run.scoreImpact, 10)
        XCTAssertEqual(rank.consistencyScore, 10)
        XCTAssertEqual(rank.streak, 3)
    }

    /// C1 review: a store that can't be read (file protection, permissions)
    /// is a transient problem, never a reason to move the data aside.
    func testUnreadableStoreFileIsLeftInPlace() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: "lockin-store-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let storeURL = directory.appending(path: "default.store")
        try Data("this is not a sqlite database".utf8).write(to: storeURL)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: storeURL.path(percentEncoded: false))
        defer {
            try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: storeURL.path(percentEncoded: false))
            try? FileManager.default.removeItem(at: directory)
            UserDefaults.standard.removeObject(forKey: ModelContainerFactory.recoveredStoreBackupKey)
        }

        XCTAssertThrowsError(try ModelContainerFactory.make(cloudKitEnabled: false, storeURL: storeURL))
        let files = try FileManager.default.contentsOfDirectory(atPath: directory.path(percentEncoded: false))
        XCTAssertEqual(files, ["default.store"])
    }

    /// W4: a strength session can still be logged the morning after.
    func testLateLoggableSessionsIncludeYesterdaysUnloggedSessions() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 0, minute: 10)))
        let yesterday = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 9)))
        let twoDaysAgo = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 8)))

        let missedYesterday = WorkoutSession(scheduledDate: yesterday, title: "Late pull", weekIndex: 0, focus: .pull, status: .missed, summary: "AI: x")
        let loggedYesterday = WorkoutSession(scheduledDate: yesterday, title: "Logged", weekIndex: 0, focus: .push, status: .completed, summary: "AI: x")
        let plannedYesterdayRun = plannedRunFixture(scheduledDate: yesterday, distanceKm: 6)
        let oldMissed = WorkoutSession(scheduledDate: twoDaysAgo, title: "Old", weekIndex: 0, focus: .core, status: .missed, summary: "AI: x")
        let log = PerformanceLog(sessionId: loggedYesterday.id, pullUps: 0, pushUps: 0, plankSeconds: 0, rpe: 6, painLevel: 0, fatigueLevel: 5, notes: "")

        let late = lateLoggableSessions(
            from: [missedYesterday, loggedYesterday, plannedYesterdayRun, oldMissed],
            logs: [log],
            runLogs: [],
            now: now,
            calendar: calendar
        )
        XCTAssertEqual(late.map(\.id), [plannedYesterdayRun.id, missedYesterday.id])
    }

    func testRecordStrengthLogOnMissedSessionRefundsMissAndRejectsSecondLog() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let rank = RankState(consistencyScore: 18, streak: 0, bestStreak: 4, penaltyPoints: TrainingEngine.missedSessionPenaltyPoints)
        let session = WorkoutSession(
            scheduledDate: Calendar.current.date(byAdding: .day, value: -1, to: Date()) ?? Date(),
            title: "Late pull",
            weekIndex: 0,
            focus: .pull,
            status: .missed,
            summary: "AI: x",
            plannedEffort: .hard()
        )
        modelContext.insert(rank)
        modelContext.insert(session)
        try modelContext.save()

        let entry = StrengthLogEntry(
            pullUps: 8, pushUps: 20, plankSeconds: 60,
            loggedPullUps: true, loggedPushUps: false, loggedPlankSeconds: false,
            rpe: 7, painLevel: 0, howFelt: 3, notes: ""
        )
        let result = try recordStrengthLog(entry, for: session, in: modelContext)

        XCTAssertEqual(session.status, .completed)
        XCTAssertEqual(result.log.plannedRPE, 7)
        XCTAssertEqual(rank.penaltyPoints, 0)
        XCTAssertEqual(rank.consistencyScore, 18 + 12 + result.outcome.consistencyDelta)
        XCTAssertThrowsError(try recordStrengthLog(entry, for: session, in: modelContext))
        XCTAssertEqual(try modelContext.fetch(FetchDescriptor<PerformanceLog>()).count, 1)
        XCTAssertTrue(try modelContext.fetch(FetchDescriptor<CoachPlan>()).isEmpty, "Logging never creates fake coach plans")
    }

    /// W11: a pain log deloads the next planned strength session locally
    /// when the coach could not regenerate the plan.
    func testLocalDeloadScalesNextPlannedStrengthSessionOnce() throws {
        let container = try ModelContainerFactory.make(inMemory: true)
        let modelContext = container.mainContext
        let tomorrow = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: Date())))
        let session = WorkoutSession(scheduledDate: tomorrow, title: "Push", weekIndex: 0, focus: .push, summary: "AI: Push volume", plannedEffort: .hard())
        let block = WorkoutBlock(sessionId: session.id, orderIndex: 0, name: "Main", detail: "")
        let prescription = SetPrescription(
            sessionId: session.id, blockId: block.id, orderIndex: 0, exercise: .pushUp,
            sets: 5, targetReps: 20, restSeconds: 90, intensity: "Hard", plannedEffort: .hard()
        )
        let hold = SetPrescription(
            sessionId: session.id, blockId: block.id, orderIndex: 1, exercise: .plank,
            sets: 4, targetSeconds: 60, restSeconds: 60, intensity: "Hard", plannedEffort: .hard()
        )
        modelContext.insert(session)
        modelContext.insert(block)
        modelContext.insert(prescription)
        modelContext.insert(hold)
        try modelContext.save()

        let deloaded = try applyLocalDeload(in: modelContext)
        XCTAssertEqual(deloaded?.id, session.id)
        XCTAssertEqual(prescription.sets, 3)
        XCTAssertEqual(prescription.targetReps, 13)
        XCTAssertEqual(hold.targetSeconds, 39)
        XCTAssertEqual(prescription.plannedEffortLabel, .light)
        XCTAssertEqual(session.plannedEffortLabel, .light)

        XCTAssertNil(try applyLocalDeload(in: modelContext), "An already deloaded session is not cut twice")
        XCTAssertEqual(prescription.targetReps, 13)
    }

    /// X5: Progress must not present weeks-old wellness as current readiness.
    func testFreshReadinessSnapshotIgnoresStaleDays() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 10, hour: 8)))
        let stale = GarminDailySnapshot(date: try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 1))))
        let yesterday = GarminDailySnapshot(date: try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 6, day: 9))))

        XCTAssertNil(freshReadinessSnapshot(from: [stale], now: now, calendar: calendar))
        XCTAssertEqual(freshReadinessSnapshot(from: [stale, yesterday], now: now, calendar: calendar)?.id, yesterday.id)
    }

    /// C1: an unreadable store is moved aside instead of crashing every launch.
    func testUnreadableStoreIsMovedAsideAndReplaced() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: "lockin-store-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: directory)
            UserDefaults.standard.removeObject(forKey: ModelContainerFactory.recoveredStoreBackupKey)
        }
        let storeURL = directory.appending(path: "default.store")
        try Data("this is not a sqlite database".utf8).write(to: storeURL)

        let container = try ModelContainerFactory.make(cloudKitEnabled: false, storeURL: storeURL)
        container.mainContext.insert(RankState())
        try container.mainContext.save()

        let files = try FileManager.default.contentsOfDirectory(atPath: directory.path(percentEncoded: false))
        XCTAssertTrue(files.contains { $0.hasPrefix("default.store.unreadable-") }, "Backup of the unreadable store is kept: \(files)")
    }
}
